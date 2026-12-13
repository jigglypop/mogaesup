// Run with node scripts/preview-island/material-check.mjs. All page requests
// are fulfilled from local source in memory. No Vite instance, network route,
// production scene, or application storage is used.
import { chromium } from 'playwright';
import { stripTypeScriptTypes } from 'node:module';
import { readFile,writeFile,mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

const root=resolve(import.meta.dirname,'../..');
const files=new Map();
for(const module of ['table','kernel','wind','reference']){
  const path=join(root,'frontend/src/grain/materials',module+'.ts');
  const js=stripTypeScriptTypes(await readFile(path,'utf8'),{mode:'transform'});
  files.set('/'+module+'.js',js.replace(/(['"])\.\/(table|kernel|wind|reference)(?:\.ts)?\1/g,"'./$2.js'"));
}
const origin='http://127.0.0.1:19998';
const native=process.argv[2];
const browser=native?null:await chromium.launch({channel:'chrome',args:['--enable-unsafe-webgpu']});
try {
  let page;
  if(browser) {
  page=await browser.newPage();
  await page.route('**/*',async r=>{
    const url=new URL(r.request().url());
    if(url.origin!==origin)return r.abort();
    if(url.pathname==='/')return r.fulfill({contentType:'text/html',body:'<!doctype html><meta charset=utf-8>'});
    const body=files.get(url.pathname);
    return body?r.fulfill({contentType:'application/javascript',body}):r.abort();
  });
  await page.goto(origin);
  }
  const evaluate=async(modules)=>{
    const open=path=>import(modules?.[path]??path);
    const {Mat,material,setMaterial,resetMaterial,Protection}=await open('/table.js');
    const {windStep,waveStep,sandStep,wet,rnd,replayReference}=await open('/reference.js');
    const {windField}=await open('/wind.js');
    const {MaterialField,SIZE,AREA,layers}=await open('/kernel.js');
    const adapter=await navigator.gpu.requestAdapter();
    const device=await adapter.requestDevice();
    const errors=[];
    device.addEventListener('uncapturederror',event=>errors.push(event.error.message));
    device.pushErrorScope('validation');
    const field=new MaterialField(device);
    const initialLut=field.lut.buffer;
    const writes=[];
    const write=device.queue.writeBuffer.bind(device.queue);
    device.queue.writeBuffer=(...args)=>{
      if(args[0]===initialLut)writes.push({offset:args[1],bytes:args[4]*args[2].BYTES_PER_ELEMENT});
      return write(...args);
    };
    const drive=new Int32Array(80),dataSize=AREA*layers*16;
    const stage=device.createBuffer({size:dataSize,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST});
    const start=new Int32Array(dataSize/4);
    let seed=0x55000aad;
    function random(){seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;return seed>>>0;}
    const at=(i,layer)=>(i+layer*AREA)*4;
    const center=SIZE*64+64;
    for(let i=0;i<AREA;i++){
      const depth=i%1051===0?16:0;
      const q=()=>random()%8193-4096;
      start.set([q(),q(),Mat.Sea,depth],at(i,0));
      start.set([i===center?1<<21:random()%20000,0,i%17?Mat.Sand:Mat.WetSand,depth],at(i,1));
      start.set([q(),q(),Mat.Grass,0],at(i,2));
      start.set([q(),q(),i%3?Mat.Body:Mat.Accessory,0],at(i,3));
    }
    function mass(state) {
      let sum=0;
      for(let i=0;i<AREA;i++)sum+=state[at(i,1)];
      return sum;
    }
    function reference(before) {
      const after=before.slice();
      const ids=Uint8Array.from({length:AREA},(_,i)=>before[at(i,1)+2]);
      const pile=Int32Array.from({length:AREA},(_,i)=>before[at(i,1)]);
      const impulse=Int32Array.from({length:AREA},(_,i)=>{
        let pressure=0;
        for(let j=0;j<drive[3];j++){
          const k=(j+1)*4;
          const x=(i%SIZE)-drive[k], y=(i>>7)-drive[k+1];
          pressure+=Math.max(0,9-x*x-y*y)*drive[k+2];
        }
        return pressure;
      });
      const sand=sandStep(pile,SIZE,ids,impulse);
      const triangle=t=>128-Math.abs((t&511)-256);
      const sea=material(Mat.Sea),grass=material(Mat.Grass);
      const solids=[Mat.Body,Mat.Accessory].map(id=>{
        const m=material(id); return {...m,bend_stiffness:m.stiffness};
      });
      for(let i=0;i<AREA;i++) {
        const j=at(i,0), k=at(i,1), g=at(i,2), r=at(i,3);
        const l=i%SIZE?i-1:i, right=(i+1)%SIZE?i+1:i;
        const up=i>=SIZE?i-SIZE:i, down=i+SIZE<AREA?i+SIZE:i;
        const sum=before[at(l,0)]+before[at(right,0)]+before[at(up,0)]+before[at(down,0)];
        const x=i%SIZE,y=i>>7;
        const gust=rnd(triangle(x*13+y*21+drive[0]*5)*drive[1],128);
        const ripple=rnd(triangle(x*17+y*5+drive[0]*3)*drive[2],128);
        after.set(waveStep(before[j],before[j+1],sum,sea,ripple),j);
        const contact=[i,l,right,up,down].some(n=>before[at(n,1)+3]>0);
        after[k]=sand[i];after[k+1]=sand[i]-pile[i];after[k+2]=wet(ids[i],contact);
        after.set(windStep(before[g],before[g+1],gust+impulse[i],grass),g);
        after.set(windStep(before[r],before[r+1],impulse[i],solids[before[r+2]-Mat.Body]),r);
      }
      return after;
    }
    let state=start;
    device.queue.writeBuffer(field.read,0,state);
    const samples=[];
    let ticks=0;
    async function check(stageName,n,mutate) {
      const baseline=mutate?reference(state):undefined;
      if(mutate)mutate();
      const encoder=device.createCommandEncoder();
      field.step(encoder,drive,n);
      encoder.copyBufferToBuffer(field.read,0,stage,0,dataSize);
      device.queue.submit([encoder.finish()]);
      for(let i=0;i<n;i++)state=reference(state);
      ticks+=n;
      await stage.mapAsync(GPUMapMode.READ);
      const actual=new Int32Array(stage.getMappedRange());
      let mismatches=0,wetCells=0;
      const examples=[],changed=[0,0,0,0];
      for(let i=0;i<state.length;i++) {
        if(state[i]!==actual[i]) {
          if(examples.length<4)examples.push({i,cpu:state[i],gpu:actual[i]});
          ++mismatches;
        }
        if(i%4===2 && actual[i]===Mat.WetSand)wetCells++;
        if(baseline && baseline[i]!==actual[i])changed[Math.floor(i/(4*AREA))]++;
      }
      samples.push({stage:stageName,ticks,lanes:state.length,mismatches,examples,wetCells,mass:mass(actual),changed});
      stage.unmap();
    }
    await check('initial',1);
    await check('live preset writes',1,()=>{
      setMaterial(Mat.Sea,{viscosity:15000});
      setMaterial(Mat.Sand,{cohesion:5000});
      setMaterial(Mat.Grass,{bend_stiffness:400});
    });
    await check('sustained',7);
    await check('pin grass',1,()=>setMaterial(Mat.Grass,{flags:Protection.PINNED}));
    await check('restore presets',1,()=>[Mat.Sea,Mat.Sand,Mat.Grass].forEach(resetMaterial));
    await check('post-restore',21);
    await check('pressure at center and edges',1,()=>drive.set([
      81,112,4,4, 0,0,175,Mat.Body, 127,127,138,Mat.Body,
      64,64,146,Mat.Body, 65,64,132,Mat.Wood,
    ]));
    await check('persistent loaded field',5);
    // Seek tests use an authored, nonzero edge depth independent of prior
    // solver state. Snapshot comparisons read every lane, not a sample hash.
    const shore=new Uint32Array(512*512);
    const depth=Uint32Array.from({length:AREA},(_,i)=>i%211===0?32+(i%512):0);
    for(let i=0;i<AREA;i++)if(depth[i])shore[((i>>7)+192)*512+192+(i&127)]=65536+depth[i];
    field.initialize(shore);
    const seeks=[];
    const pulses=new Int32Array(48);
    const saved=new Map();
    const replayMass=Array.from({length:AREA},(_,i)=>8192+(((i&127)*313+(i>>7)*79)&1023)).reduce((a,b)=>a+b);
    const cases=[0,1,61,216000,215999,215967,215915,215846,215823,215822,215821,215820,61,0,215915,216000];
    for(const tick of cases) {
      drive.fill(0);
      drive.set([tick,tick>60?112:0,4,3,0,0,180,8,127,127,138,6,54,28,102,8]);
      pulses.fill(0);
      if(tick>=215822)pulses.set([
        123,-773,tick-215822,65535,4194304,1,
        204800,225280,tick-215822,21000,524288,2,
        -2097152,-2097152,tick-215822,58000,327680,3,
        2015231,2015232,tick-215822,59000,393216,4,
      ]);
      const encoder=device.createCommandEncoder();
      field.seek(encoder,tick,drive,pulses);
      encoder.copyBufferToBuffer(field.read,0,stage,0,dataSize);
      device.queue.submit([encoder.finish()]);
      const expected=replayReference(tick,drive,pulses,depth);
      const noPulse=tick===215846?replayReference(tick,drive,new Int32Array(48),depth):null;
      await stage.mapAsync(GPUMapMode.READ);
      const actual=new Int32Array(stage.getMappedRange());
      let mismatches=0,priorMismatches=0,windMismatches=0;
      const previous=saved.get(tick);
      const examples=[],affected=[0,0,0,0];
      for(let i=0;i<actual.length;++i) {
        if(expected[i]!==actual[i]){
          if(examples.length<4)examples.push({i,cpu:expected[i],gpu:actual[i]});
          ++mismatches;
        }
        if(previous&&previous[i]!==actual[i])priorMismatches++;
        if(noPulse&&noPulse[i]!==actual[i])affected[Math.floor(i/(AREA*4))]++;
      }
      for(let i=0;i<AREA;i++) {
        const x=((i&127)-64)*512+256,z=((i>>7)-64)*512+256;
        if(actual[at(i,2)]!==windField(x,z,tick,drive,pulses))windMismatches++;
      }
      if(!previous&&[0,61,215915,216000].includes(tick))saved.set(tick,actual.slice());
      seeks.push({tick,lanes:actual.length,mismatches,revisited:!!previous,priorMismatches,windMismatches,
        examples,mass:mass(actual),affected});
      stage.unmap();
    }
    const validation=await device.popErrorScope();
    if(validation)errors.push(validation.message);
    const report={gpu:[adapter.info.vendor,adapter.info.architecture],width:SIZE,layers,initialMass:mass(start),ticks,
      lutBytes:initialLut.size,sameBuffer:initialLut===field.lut.buffer,writes,errors,samples,replayMass,seeks};
    field.dispose();
    stage.destroy();
    device.destroy();
    return report;
  };
  let results;
  if(native){
    const {create,globals}=await import(pathToFileURL(resolve(native)).href);
    Object.assign(globalThis,globals);
    Object.defineProperty(navigator,'gpu',{value:create(process.platform==='win32'?['backend=d3d12']:[]),configurable:true});
    const modules={};
    for(const [name,code] of files) {
      const js=code.replace(/'\.(\/\w+\.js)'/g,(_,p)=>"'"+modules[p]+"'");
      modules[name]='data:text/javascript;base64,'+Buffer.from(js).toString('base64');
    }
    try{results=await evaluate(modules);}
    finally{delete navigator.gpu;}
  } else results=await page.evaluate(evaluate);
  const path=join(root,'.data/checks');
  await mkdir(path,{recursive:true});
  await writeFile(join(path,native?'material-native-check.json':'material-check.json'),JSON.stringify({browser:browser?.version()??'native Dawn',...results},null,2));
  console.log(JSON.stringify(results,null,2));
  assert.deepEqual(results.errors,[]);
  assert.equal(results.lutBytes,2048);
  assert(results.sameBuffer);
  assert.deepEqual(results.writes.map(w=>w.offset),[32,64,128,128,32,64,128]);
  assert(results.writes.every(w=>w.bytes===32));
  assert(results.samples.every(row=>!row.mismatches && row.mass===results.initialMass));
  assert(results.samples[1].changed.slice(0,3).every(lanes=>lanes>0));
  assert(results.samples[6].changed.every(lanes=>lanes>0));
  assert(results.samples[0].wetCells>Math.ceil(128*128/17));
  assert(results.seeks.every(s=>!s.mismatches&&!s.priorMismatches&&!s.windMismatches&&s.mass===results.replayMass));
  assert.equal(results.seeks.filter(s=>s.revisited).length,4);
  assert(results.seeks.find(s=>s.tick===215846).affected.every(n=>n>0));
} finally {
  await browser?.close();
}
