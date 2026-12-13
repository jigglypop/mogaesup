import {impactMesh} from './impact-mesh.mjs';
// Run on the real production build of the loopback island. No mock API,
// animation-clock replacement, laboratory iframe or stand-in draw pipeline.
// node scripts/preview-island/optical-bench.mjs --host http://127.0.0.1:19162 --out F:/grain-lab-checks/mogaesup/run-name [--quick] [--frames 180]
import {chromium} from 'playwright';
import {createHash} from 'node:crypto';
import {mkdirSync,writeFileSync,appendFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import assert from 'node:assert/strict';

const flags=process.argv.slice(2);
const get=(k,f)=>flags.includes('--'+k)?flags[flags.indexOf('--'+k)+1]:
  flags.find(v=>v.startsWith('--'+k+'='))?.slice(k.length+3)??f;
const walking=flags.includes('--walk');
const fracture=flags.includes('--fracture');
const probeOnly=flags.includes('--probe')||walking||fracture;
const quick=probeOnly||flags.includes('--quick');
const host=new URL(get('host','http://127.0.0.1:19162'));
assert(host.hostname==='127.0.0.1'&&host.protocol==='http:'&&!host.username&&!host.password,'Loopback HTTP only');
const url=new URL('/@ydh2244',host).href;
const run=get('run',new Date().toISOString().replaceAll(':','-').slice(0,19));
assert(/^[A-Za-z0-9_-]+$/.test(run));
const out=resolve(get('out',join('F:/grain-lab-checks/mogaesup',run)));
const target=Number(get('frames',quick?12:180));
assert(Number.isSafeInteger(target)&&target>=(quick?8:120)&&target<=1800);
const before=flags.includes('--before');
const cozy=before||flags.includes('--cozy');
const poses=before?['yard','blades','beach','foam','bridge:stones:main:4']:['yard','grass-closeup','beach','foam','well'];
const alias=k=>before?(k==='blades'?'grass-closeup':k==='bridge:stones:main:4'?'well':k):k;
const keys=cozy?poses:flags.includes('--shoreline')?['wide','beach','foam','grains','ocean','pond','meadow','brazier']:['wide','medium','close','splash','grove','sand','ocean'];
const descriptions={hull:'요트와 물결',orchard:'매화 화분',bonsai:'소나무 분재',well:'우물과 디딤돌','grass-closeup':'풀잎 근접','bridge:stones:main:4':'우물과 디딤돌',meadow:'초지',brazier:'화로',pond:'연못',wide:'섬 전경',medium:'중거리',close:'근접',splash:'반복 물보라',grove:'나무와 풀숲',sand:'모래',ocean:'연안 바다',yard:'집과 정원',beach:'모래사장',foam:'물가',grains:'모래알',macro:'모래알 확대',stones:'해안 바위',sandLow:'원거리 모래',sandMid:'중거리 모래',sandHigh:'근거리 모래',maple:'단풍나무',canopy:'단풍잎',blades:'풀잎',copper:'구리 화로',lawn:'해안 풀밭',wade:'물가',clear:'맑은 바다'};
const viewport={width:1920,height:1080},canvasSelector='canvas[data-engine="thousand-eye-world"]';
const sha=value=>createHash('sha256').update(value).digest('hex');
const result={url,quick,target,viewport,deviceScaleFactor:1,created:new Date().toISOString(),ok:false,
  measurements:{},screenshots:[],blocked:[],network:[],errors:[],notes:[]};
const file=name=>join(out,name);
const save=()=>writeFileSync(file('results.json'),JSON.stringify(result,null,2)+'\n');
mkdirSync(out,{recursive:true});
writeFileSync(file('raw.ndjson'),'');
const log=x=>appendFileSync(file('raw.ndjson'),JSON.stringify(x)+'\n');

// Attach a ledger to *finished* command buffers and render bundles. Calls on
// abandoned encoders are not submitted draws. A reused bundle counts again
// on every executeBundles. Indirect commands count once per submission,
// including when the GPU resolves them to zero instances.
function observe(){
  if(window!==top)return;
  const bench=window.__coastBench={shot:'wide',frames:[],pause:false,seek:undefined,impact:0};
  const state=window.__islandTrace={rows:[],errors:[],adapters:[],devices:new Set(),size:null};
  if(!window.GPUQueue){state.errors.push('WebGPU is not available');return;}
  const tally=()=>({draw:0,drawIndexed:0,drawIndirect:0,drawIndexedIndirect:0,
    bundles:0,renderPasses:0,computePasses:0,dispatches:0,commandBuffers:0,submits:0});
  const add=(dst,src)=>{for(const field of Object.keys(dst))dst[field]+=src[field];};
  const wrap=(type,method,hook)=>{
    const original=type.prototype[method];
    if(typeof original!=='function')throw Error('Missing GPU hook '+method);
    type.prototype[method]=function(...args){return hook(this,original,args);};
  };
  let pending=tally();
  const handles=new WeakMap();
  const entry=obj=>{
    if(!handles.has(obj))handles.set(obj,tally());
    return handles.get(obj);
  };
  wrap(GPUDevice,'createCommandEncoder',(d,original,args)=>{
    const ret=original.apply(d,args);
    if(!state.devices.has(d)){
      state.devices.add(d);
      const info=d.adapterInfo??{};
      state.adapters.push({vendor:info.vendor,architecture:info.architecture,description:info.description});
      d.addEventListener('uncapturederror',e=>state.errors.push(e.error.message));
      d.lost.then(x=>{if(x.reason!=='destroyed')state.errors.push('GPU lost '+x.message);});
    }
    handles.set(ret,tally());return ret;
  });
  wrap(GPUCanvasContext,'getCurrentTexture',(context,original,args)=>{
    const texture=original.apply(context,args);
    if(context.canvas?.dataset?.engine==='thousand-eye-world')state.size=[texture.width,texture.height];
    return texture;
  });
  for(const pass of ['Render','Compute']){
    wrap(GPUCommandEncoder,'begin'+pass+'Pass',(encoder,original,args)=>{
      const ret=original.apply(encoder,args),bank=entry(encoder);
      bank[pass==='Render'?'renderPasses':'computePasses']++;
      handles.set(ret,bank);return ret;
    });
  }
  for(const type of [GPURenderPassEncoder,GPURenderBundleEncoder]){
    for(const method of ['draw','drawIndexed','drawIndirect','drawIndexedIndirect']){
      wrap(type,method,(p,original,args)=>{
        const ret=original.apply(p,args);entry(p)[method]++;return ret;
      });
    }
  }
  for(const method of ['dispatchWorkgroups','dispatchWorkgroupsIndirect']){
    wrap(GPUComputePassEncoder,method,(p,original,args)=>{
      const ret=original.apply(p,args);entry(p).dispatches++;return ret;
    });
  }
  for(const type of [GPUCommandEncoder,GPURenderBundleEncoder]){
    wrap(type,'finish',(encoder,original,args)=>{
      const ret=original.apply(encoder,args);handles.set(ret,{...entry(encoder)});return ret;
    });
  }
  wrap(GPURenderPassEncoder,'executeBundles',(pass,original,args)=>{
    const list=Array.from(args[0]),ret=original.call(pass,list);
    for(const bundle of list){add(entry(pass),entry(bundle));entry(pass).bundles++;}
    return ret;
  });
  wrap(GPUQueue,'submit',(queue,original,args)=>{
    const list=Array.from(args[0]),ret=original.call(queue,list);
    for(const command of list){
      if(!handles.has(command))state.errors.push('Unobserved command buffer');
      add(pending,entry(command));pending.commandBuffers++;
    }
    pending.submits++;return ret;
  });
  const native=bench.frames.push;
  // Preserve the app's frame object by reference until the asynchronous
  // spray count has returned. Keep the ledger outside the app's frame array.
  bench.frames.push=function(...frames){
    for(const row of frames){
      const calls=pending.draw+pending.drawIndexed+pending.drawIndirect+pending.drawIndexedIndirect;
      state.rows.push({row,counts:{...pending,calls},size:state.size,
        sites:row.sites??bench.sites,photons:row.photons??bench.photons});
      pending=tally();
    }
    return native.apply(this,frames);
  };
  state.drain=async()=>{for(const d of state.devices)await d.queue.onSubmittedWorkDone();};
}

const sum=rows=>rows.reduce((a,b)=>a+b,0),mean=rows=>sum(rows)/rows.length;
function metrics(key,runs){
  const periods=[];
  for(const {rows,impact} of runs){
    assert(rows.length>=2,key+' has no complete interval');
    for(let i=0;i<rows.length;i++){
      const {row,counts,size,sites,photons}=rows[i];
      assert.equal(row.shot,key);
      assert.deepEqual(size,[1920,1080],key+' must present at 1920 × 1080');
      assert(Number.isFinite(row.now)&&Number.isInteger(row.tick)&&row.tick>=0&&row.tick<=96);
      assert(counts.calls>0&&counts.submits>0,key+' no submitted draws at '+row.tick);
      assert(Number.isSafeInteger(row.spray)&&row.spray>=0,'No GPU spray readback at '+key+' '+row.tick);
      assert(Number.isSafeInteger(sites)&&sites>=0&&Number.isSafeInteger(photons)&&photons>=0,'Missing actual physical or optical counts');
      if(key==='splash')assert(row.impactSerial===impact&&row.tick>=26&&row.tick<=53);
      if(!i)continue;
      const dt=row.now-rows[i-1].row.now;
      assert(Number.isFinite(dt)&&dt>0,'Non-increasing frame clock');
      periods.push({dt,calls:counts.calls,indirect:counts.drawIndirect+counts.drawIndexedIndirect,
        dispatches:counts.dispatches,spray:row.spray,sandDrawn:row.sandDrawn,sites,photons});
    }
    log({type:'window',shot:key,impact,rows});
  }
  const range=k=>[Math.min(...periods.map(p=>p[k])),Math.max(...periods.map(p=>p[k]))];
  const ms=periods.map(p=>p.dt),n=ms.length;
  assert(n>=target,'Too few measured intervals for '+key);
  const slow=Math.ceil(n/100);
  const sorted=ms.slice().sort((a,b)=>b-a);
  const data={intervals:n,windows:runs.length,ms:mean(ms),fps:1000/mean(ms),low1FPS:1000/mean(sorted.slice(0,slow)),slowCount:slow,
    p95ms:sorted[n-Math.ceil(n*.95)],maxMs:sorted[0],submittedDraws:sum(periods.map(p=>p.calls)),
    drawsPerFrame:mean(periods.map(p=>p.calls)),drawRange:range('calls'),indirectPerFrame:mean(periods.map(p=>p.indirect)),
    dispatchesPerFrame:mean(periods.map(p=>p.dispatches)),sprayRange:range('spray'),beachRange:range('sandDrawn'),sitesRange:range('sites'),photonRange:range('photons')};
  if(key==='splash'){
    assert(data.sprayRange[1]>0,'No spray particles during timed impact');
    assert(runs.length>=2,'Repeated splash windows required');
  }
  return data;
}

function summary(){
 const fixed=n=>n.toFixed(2);
 const range=([a,b])=>a===b?a.toLocaleString('ko-KR'):a.toLocaleString('ko-KR')+'–'+b.toLocaleString('ko-KR');
 const lines=['# 모개숲 섬 광학 성능 측정'+(quick?' · 단기 진단':''),'',
   '로컬 @ydh2244 화면을 1920 × 1080, DPR 1로 열어 실제 프레임 사이의 시간을 측정했습니다.',
   '평균 FPS는 평균 프레임 시간의 역수입니다. 1% 하위 FPS는 가장 오래 걸린 1% 구간의 평균 시간으로 계산했습니다. 구간 수는 올림했습니다.',
   '화면 저장과 UI 숨김은 시간 측정 바깥에서만 수행했습니다. 모래알 수는 GPU가 각 시점에서 골라 간접 그리기에 제출한 개수입니다.','',
   '| 시점 | 구간 | 평균 FPS | 평균 ms | 하위 1% FPS | 평균 그리기 호출 | 간접 호출 | 해변 모래알 | 물리 지점 | 물보라 | 광자 |',
   '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|'];
 for(const [key,m] of Object.entries(result.measurements)){
    lines.push('| '+[descriptions[key],m.intervals,fixed(m.fps),fixed(m.ms),fixed(m.low1FPS),
      fixed(m.drawsPerFrame),fixed(m.indirectPerFrame),range(m.beachRange),range(m.sitesRange),range(m.sprayRange),range(m.photonRange)].join(' | ')+' |');
 }
 lines.push('','물리 지점·물보라·광자 수는 서로 독립된 계수로 표기했습니다. 그리기 호출은 WebGPU 큐에 실제로 제출한 명령 기준입니다. 간접 명령은 인스턴스 수가 0인 경우에도 호출 한 건으로 계산합니다. 컴퓨트 디스패치는 제외합니다.',
  '프레임 시간은 브라우저의 연속 렌더 제출 완료 시각 차이입니다. GPU 단독 실행 시간이나 모니터 표시 시간과 다를 수 있습니다.','',
  '[원시 프레임](raw.ndjson) · [전체 측정값](results.json)','',
  ...result.screenshots.map(s=>'['+descriptions[s.shot]+' '+s.tick+'틱]('+s.file+')'));
 if(!result.ok)lines.push('','검증 미완료. 오류 내용은 results.json에 기록했습니다.');
 writeFileSync(file('report.md'),lines.join('\n')+'\n');
}

let browser,page;
try{
 browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-webgpu','--ignore-gpu-blocklist',
   '--disable-background-timer-throttling','--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows',
   '--disable-background-networking','--disable-sync','--disable-component-update','--disable-domain-reliability','--disable-extensions','--no-first-run']});
 result.browser=browser.version();
 const context=await browser.newContext({viewport,deviceScaleFactor:1,serviceWorkers:'block'});
 await context.route('**/*',async route=>{
    const u=new URL(route.request().url());
    if((u.origin===host.origin&&u.protocol==='http:')||u.protocol==='data:'||u.protocol==='blob:')return route.continue();
    result.blocked.push(u.origin);await route.abort();
 });
 await context.routeWebSocket('**/*',ws=>{
   const u=new URL(ws.url());
   if(u.protocol==='ws:'&&u.host===host.host)ws.connectToServer();
   else{result.blocked.push(u.origin);void ws.close();}
 });
 await context.addInitScript(observe);
 const sandAudit=flags.includes('--sand-proof')?await import('./beach-proof.mjs'):undefined;
 if(sandAudit)await context.addInitScript(sandAudit.observeSand);
 if(flags.includes('--impact-glb')){
 const stone=impactMesh(get('impact-glb','C:/dev/CCE-Physics/assets/glb/rock_fracture.glb'));

 await context.addInitScript(({vertices,triangles})=>{
   if(window===top){
     const bytes=b64=>Uint8Array.from(atob(b64),ch=>ch.charCodeAt(0)).buffer;
     window.__coastBench.stone={verts:new Float32Array(bytes(vertices)),indices:new Uint32Array(bytes(triangles))};
   }
 },stone);
 }
 if(probeOnly)await context.addInitScript(()=>{if(window===top){addEventListener('DOMContentLoaded',()=>{window.__coastBench.shot='medium';});}});
 page=await context.newPage();
 page.setDefaultTimeout(90000);

 page.on('pageerror',e=>result.errors.push(String(e.stack??e).slice(0,1200)));
 page.on('console',m=>{
    if(m.type()==='error'||m.type()==='warning'){
       const message=m.text().replace(/https?:\/\/[^\s?]+\?[^\s]*/g,'[URL]').slice(0,850);
       if(/validation error|GPUDevice.*lost|invalid shader/i.test(message))result.errors.push(message);
       if(probeOnly&&result.notes.length<3)console.log('NOTE',message);
       if(result.notes.length<50)result.notes.push([m.type(),message]);
    }
 });
 page.on('response',r=>{
   const u=new URL(r.url());
   if(u.origin===host.origin)result.network.push([r.status(),u.pathname]);
 });
 const response=await page.goto(url,{waitUntil:'domcontentloaded'});
 assert(response?.ok(),'Local island unavailable');
 result.entrySha256=sha(await response.body());
 assert.equal(new URL(page.url()).pathname,'/@ydh2244');
 const canvas=page.locator(canvasSelector);
 await canvas.waitFor({state:'visible'});
 assert.equal(await canvas.count(),1);
 await page.waitForFunction(()=>window.__islandTrace?.rows.length>=3||window.__islandTrace?.errors.length>0);
 result.entry=await page.evaluate(selector=>{
   const e=document.querySelector(selector),r=e.getBoundingClientRect();
   return {canvas:[e.width,e.height],rect:[r.x,r.y,r.width,r.height],gpu:window.__islandTrace.adapters,errors:window.__islandTrace.errors};
 },canvasSelector);
 assert.deepEqual(result.entry.errors,[]);
 assert.deepEqual(result.entry.canvas,[1920,1080],'Actual island drawing buffer must be 1080p');
 const at=async condition=>{
   await page.waitForFunction(({start,n,impact,shot,tick})=>{
     const {rows,errors}=window.__islandTrace;
     if(errors.length)return true;
     const last=rows.at(-1)?.row;
     if(!last||last.shot!==shot||rows.length<start+n)return false;
     if(impact!==undefined&&(last.impactSerial!==impact||last.tick<53))return false;
     if(tick!==undefined&&last.tick!==tick)return false;
     return true;
   },condition);
   const errors=await page.evaluate(()=>window.__islandTrace.errors);
   assert.deepEqual(errors,[],'WebGPU errors '+JSON.stringify(errors));
 };
 const select=async shot=>{
   const start=await page.evaluate(shot=>{
      const b=window.__coastBench;
      b.pause=false;b.seek=undefined;b.shot=shot;
      return window.__islandTrace.rows.length;
   },shot);
   await at({start,n:quick?6:36,shot});
 };
 const sample=async(start,end)=>{
   await page.evaluate(()=>window.__islandTrace.drain());
   await page.waitForFunction(([a,b])=>window.__islandTrace.rows.slice(a,b).every(x=>Number.isFinite(x.row.spray)),[start,end],{timeout:16000});
   return page.evaluate(([a,b])=>window.__islandTrace.rows.slice(a,b),[start,end]);
 };
 const oneImpact=async()=>{
   const cmd=await page.evaluate(()=>{
     const b=window.__coastBench;b.pause=false;b.seek=undefined;
     return {shot:'splash',start:window.__islandTrace.rows.length,n:1,impact:++b.impact};
   });
   await at(cmd);
   const stop=await page.evaluate(()=>window.__islandTrace.rows.length);
   const rows=await sample(cmd.start,stop);
   const selected=[];
   for(const item of rows){
     const r=item.row;
     if(r.shot!=='splash'||r.impactSerial!==cmd.impact||r.tick<26)continue;
     if(r.tick>53||r.tick<selected.at(-1)?.row.tick)break;
     selected.push(item);
   }
   assert(selected.length>1,'Too few submitted frames in the splash window');
   return {rows:selected,impact:cmd.impact};
 };
 const shot=async(key,tick,plain=true)=>{
   const start=await page.evaluate(({key,tick})=>{
      const b=window.__coastBench;b.shot=key;b.pause=true;b.seek=tick;
      return window.__islandTrace.rows.length;
   },{key,tick});
   await at({shot:key,tick,n:5,start});
   await page.evaluate(()=>window.__islandTrace.drain());
   const name=alias(key)+'-'+String(tick).padStart(3,'0')+(plain?'':'-ui')+'.png';
   const style=plain?'body * { visibility:hidden !important } '+canvasSelector+' { visibility:visible !important }':undefined;
   const png=await page.screenshot({path:file(name),type:'png',style});
   const row=await page.evaluate(t=>window.__islandTrace.rows.findLast(x=>x.row.tick===t&&Number.isFinite(x.row.spray))?.row,tick);
   assert(row,'Unresolved spray count for '+key);
   assert.equal(row.tick,tick,'Shot drift '+key);
   assert.equal(row.shot,key);
   assert.equal(png.readUInt32BE(16),1920);assert.equal(png.readUInt32BE(20),1080);
   result.screenshots.push({sandDrawn:row.sandDrawn,waterPixels:row.waterPixels,pathPixels:row.pathPixels,sprayPixels:row.sprayPixels,nativeMaterials:row.nativeMaterials,file:name,shot:key,tick,plain,spray:row.spray,sha256:sha(png)});
 };
 if(flags.includes('--motion')){
   const clips=result.clips=[];
   for(const key of ['grass-closeup','brazier','beach']){
     await select(key);
     const clip=await canvas.evaluate(async c=>{
       const stream=c.captureStream(30);
       const type=['video/webm;codecs=vp9','video/webm;codecs=vp8'].find(t=>MediaRecorder.isTypeSupported(t));
       const recorder=new MediaRecorder(stream,{mimeType:type,videoBitsPerSecond:10500000});
       const frames=[];
       const done=new Promise((resolve,reject)=>{recorder.onstop=resolve;recorder.onerror=reject;});
       recorder.ondataavailable=e=>{if(e.data.size)frames.push(e.data);};
       const start=performance.now(),a=window.__coastBench.physicsTick;
       recorder.start();
       await new Promise(resolve=>setTimeout(resolve,4700));
       recorder.stop();await done;
       const ms=performance.now()-start,b=window.__coastBench.physicsTick;
       stream.getTracks().forEach(t=>t.stop());
       const blob=new Blob(frames,{type});
       const video=document.createElement('video');
       video.muted=true;
       video.src=URL.createObjectURL(blob);
       const verify=document.createElement('canvas');verify.width=32;verify.height=18;
       const ctx=verify.getContext('2d',{willReadFrequently:true});
       const grab=()=>{ctx.drawImage(video,0,0,32,18);return ctx.getImageData(0,0,32,18).data;};
       await video.play();
       await new Promise(resolve=>setTimeout(resolve,300));const first=grab();
       await new Promise(resolve=>setTimeout(resolve,620));const next=grab();
       const changed=first.reduce((n,v,i)=>n+Number(i%4!==3&&Math.abs(next[i]-v)>1),0);
       const size=[video.videoWidth,video.videoHeight];video.pause();URL.revokeObjectURL(video.src);
       const bytes=new Uint8Array(await blob.arrayBuffer());
       let str='';for(let i=0;i<bytes.length;i+=32768)str+=String.fromCharCode(...bytes.subarray(i,i+32768));
       return {size,type,ms,a,b,changed,source:btoa(str)};
     });
     const {source,...stats}=clip;
     const video=Buffer.from(source,'base64');
     const name=key+'.webm';
     writeFileSync(file(name),video);
     clips.push({file:name,...stats,bytes:video.length,sha256:sha(video)});save();
     console.log('recorded',name,video.length,JSON.stringify(stats));
     assert(stats.changed>0 && stats.b>stats.a && video.length>8000);
   }
 }
 if(fracture){
   await page.evaluate(()=>{window.__coastBench.fracture=true;});
   await page.waitForFunction(()=>window.__coastBench.structures?.length>0,null,{timeout:15000});
   const catalog=result.structures=await page.evaluate(()=>window.__coastBench.structures);
   console.log('assemblies',JSON.stringify(catalog.map(t=>[t.id,t.pieces,t.bounds])));
   save();
   const changes=result.changes=[];
   const current=id=>page.evaluate(id=>window.__coastBench.structures.find(t=>t.id===id),id);
   const photo=async(id,name)=>{
     const style='body * { visibility:hidden !important } '+canvasSelector+' { visibility:visible !important }';
     const frame=await current(id);
     const png=await page.screenshot({path:file(name+'.png'),type:'png',style});
     changes.push({name,...frame,sha256:sha(png)});save();console.log(name,frame.frame,frame.moved,frame.sleeping);
   };
   const toggle=page.getByTestId('rewind-toggle');
   await toggle.click({timeout:7000});
   for(const kind of ['lantern','stones','bridge']){
     const group=kind==='stones'?catalog.find(t=>t.id==='bridge:stones:main:4'):
        kind==='lantern'?catalog.find(t=>t.id.endsWith(':lantern-3')):
        catalog.filter(t=>t.kind===kind && (kind!=='house'||t.owner)&&!t.id.startsWith('bridge:stones:')).sort((a,b)=>a.id.localeCompare(b.id))[0];
     if(!group)continue;
     const {id}=group;
     await select(id);
     await photo(id,kind+'-01-intact');
     let picked=false;
     for(const [x,y] of [[960,540],[960,468],[960,603],[933,555],[983,555],[960,631],[885,510],[1010,543],[960,500],[940,460],[1010,640],[910,606],[930,705],[940,397],[958,750],[999,412]]){
       await page.mouse.click(x,y);
       try{
         await page.waitForFunction(id=>document.querySelector('.mg-rewind')?.getAttribute('data-entity-id')===id,id,{timeout:700});
         picked=true;break;
       }catch{}
     }
     if(!picked){
       const actual=await page.locator('.mg-rewind').getAttribute('data-entity-id');
       console.log('pick failed',id,actual);
       continue;
     }
     await page.getByTestId('rewind-impact').click({timeout:5000});
     await page.waitForFunction(id=>window.__coastBench.structures.find(t=>t.id===id)?.moved>0,id,{timeout:10000});
     await photo(id,kind+'-02-impact');
     await page.waitForFunction(id=>window.__coastBench.structures.find(t=>t.id===id)?.frame>=24,id,{timeout:10000});
     await photo(id,kind+'-03-falling');
     await page.waitForFunction(id=>{const t=window.__coastBench.structures.find(t=>t.id===id);return t.frame>=117||t.frame>0&&t.sleeping===t.pieces;},id,{timeout:14000});
     await photo(id,kind+'-04-rubble');
     const slider=page.getByTestId('rewind-range');
     await slider.focus();
     await slider.press('Home');
     await page.waitForFunction(id=>!window.__coastBench.structures.find(t=>t.id===id)?.broken,id,{timeout:5000});
     await photo(id,kind+'-05-restored');
   }
   assert(!catalog.some(v=>v.kind==='house'),'House was registered as a destructible');
   assert(changes.some(v=>v.kind==='lantern'&&v.moved>0),'Lamp did not fracture');
   assert(changes.some(v=>v.name==='bridge-04-rubble'&&v.moved>0),'Bridge did not fracture');
   assert(changes.some(v=>v.name==='stones-04-rubble'&&v.moved>0),'Stepping stones did not fracture');
   assert.equal(changes.filter(v=>v.name.endsWith('restored')&&!v.broken&&v.moved===0).length,3,'Unsatisfied rewind');
 }else if(walking){
   const history=result.walk=[];
   const pose=()=>page.evaluate(()=>({...window.__coastBench.walker}));
   await page.evaluate(()=>{const b=window.__coastBench;b.shot='wade';b.walkerStart={x:-7.4,z:27.55,facing:0};});
   await page.waitForFunction(()=>{const b=window.__coastBench;return b.walker?.ready&&!b.walkerStart;},null,{timeout:30000});
   const record=async(name,picture=true)=>{
     const r=await pose();history.push({name,...r});save();console.log(name,JSON.stringify(r));
     if(!picture)return;
     const style='body * { visibility:hidden !important } '+canvasSelector+' { visibility:visible !important }';
     const filename=name+'.png';
     const pictureBytes=await page.screenshot({path:file(filename),type:'png',style});
     result.screenshots.push({shot:name,file:filename,sha256:sha(pictureBytes),plain:true});save();
   };
   const drive=async(key,meters,label,photo=false)=>{
     const a=await pose();
     await page.keyboard.down(key);
     try{
       await page.waitForFunction(({x,z,meters})=>{
         const w=window.__coastBench.walker;return w&&Math.hypot(w.x-x,w.z-z)>meters;
       },{x:a.x,z:a.z,meters},{timeout:18000});
     }finally{await page.keyboard.up(key);}
     const b=await pose();
     const f=(b.x-a.x)*a.forwardX+(b.z-a.z)*a.forwardZ;
     const r=(b.z-a.z)*a.forwardX-(b.x-a.x)*a.forwardZ;
     const expected={w:f,s:-f,a:-r,d:r,ArrowUp:f,ArrowDown:-f,ArrowLeft:-r,ArrowRight:r};
     assert(expected[key]>meters*.65,'Wrong heading '+key+' '+JSON.stringify({a,b,f,r}));
     await record(label,photo);
   };
   await record('01-shore');
   await drive('s',2.81,'02-entry',true);
   await page.evaluate(()=>{window.__coastBench.shot='swimmer';});
   await drive('s',2.52,'03-swim',true);
   await drive('a',.62,'04-left',true);
   await drive('d',.62,'05-right',true);
   await drive('w',.51,'06-forward',true);
   await drive('s',.51,'07-back',true);
   await drive('ArrowLeft',.36,'08-arrow-left');
   await drive('ArrowRight',.36,'09-arrow-right');
   await drive('ArrowDown',.42,'10-arrow-back');
   await drive('ArrowUp',.42,'11-arrow-forward');
   await page.evaluate(()=>{window.__coastBench.shot='swimmer';});
   await at({start:await page.evaluate(()=>window.__islandTrace.rows.length),n:5,shot:'swimmer'});
   await record('12-submerged');
   await drive('w',5.72,'13-exit',true);
   assert(history.some(r=>r.state==='land')&&history.some(r=>r.state==='swim'),'Expected land to swim transition');
   assert(history.at(-1).state==='land','Return to shore failed');
 }else if(probeOnly){
   console.log('live',JSON.stringify(result.entry));save();
   for(const [key,tick] of flags.includes('--look')?[['yard',41],['grass-closeup',42],['beach',12],['foam',17],['well',28],['maple',44],['grove',38],['orchard',47],['bonsai',55],['brazier',29],['pond',35],['hull',32],['stones',25],['wide',34]]:flags.includes('--garden')?[['meadow',8],['meadow',52],['blades',42],['brazier',29],['copper',47],['yard',41],['lawn',61],['wide',34],['beach',12]]:[['beach',12],['foam',17],['grains',21],['macro',24],['stones',25],['sandLow',31],['sandMid',32],['sandHigh',33],['ocean',37],['clear',28],['wide',34],['pond',35],['medium',12],['close',40],['maple',44],['canopy',45],['yard',41],['sand',39]]){
     await shot(key,tick);console.log('preview',key,tick,result.screenshots.at(-1).sandDrawn,result.screenshots.at(-1).pathPixels,result.screenshots.at(-1).waterPixels);save();
   }
 }else{
 if(cozy) {
    await page.evaluate(()=>{window.__coastBench.fracture=true;});
    await page.waitForFunction(()=>window.__coastBench.structures?.length>0,null,{timeout:30000});
    const groups=await page.evaluate(()=>window.__coastBench.structures);
    result.nativeIds=groups.map(g=>g.id);
    assert.equal(groups.some(g=>g.kind==='house'),before);
    assert(groups.some(g=>g.id.startsWith('bridge:stones:')));
    assert(groups.some(g=>g.kind==='lantern'));
    await page.evaluate(()=>{delete window.__coastBench.fracture;});
 }
 if(!cozy&&!flags.includes('--shoreline')){
 // Prove the water event is live prior to including any timing results.
 await select('splash');
 const probe=await oneImpact();
 log({type:'preflight',...probe});
 result.preflight={impact:probe.impact,maxSpray:Math.max(...probe.rows.map(x=>x.row.spray))};
 assert(result.preflight.maxSpray>0,'No emitted spray in preflight');
 save();
 }
 for(const key of keys){
    if(before&&alias(key)==='well')await page.evaluate(()=>{window.__coastBench.fracture=true;});
    await select(key);
    const runs=[];
    if(key==='splash'){
       let n=0;
       do{
          const r=await oneImpact();runs.push(r);n+=r.rows.length-1;
          assert(runs.length<=target,'No splash progress');
       }while(n<target||runs.length<2);
    }else{
       const start=await page.evaluate(()=>window.__islandTrace.rows.length);
       await at({shot:key,start,n:target+1});
       runs.push({rows:await sample(start,start+target+1)});
    }
    const m=result.measurements[key]=metrics(key,runs);
    console.log('TIMED',key,m.intervals,'frames',m.fps.toFixed(2),'FPS',m.low1FPS.toFixed(2),'low',m.drawsPerFrame.toFixed(2),'draws');
    save();
 }
 if(cozy){
    for (const [i,key] of poses.entries())await shot(key,[41,42,12,17,28][i]);
    if(!before) for(const [key,n] of [['maple',44],['grove',38],['orchard',47],['bonsai',55],['pond',35],['brazier',29],['copper',47],['wide',34],['grass-closeup',76],['ocean',37],['hull',32],['stones',25]]) await shot(key,n);
 }else{
 await shot('wide',16,false);
 for(const [key,ticks] of Object.entries(flags.includes('--shoreline')?{meadow:[8,52],blades:[42],brazier:[29],copper:[47],lawn:[61],beach:[12],grains:[21],macro:[24],foam:[17],stones:[25],wide:[34],sandLow:[31],sandMid:[32],sandHigh:[33],pond:[35],close:[40],medium:[12],clear:[28],ocean:[37],maple:[44],yard:[41]}:{wide:[16],medium:[24],close:quick?[24]:[9,24,34,56],splash:quick?[34]:[23,...Array.from({length:18},(_,i)=>i+26),48,53],grove:[38],sand:[39],ocean:[37],yard:[41]})){
   for(const tick of ticks)await shot(key,tick);
 }
 }
 }
 if(sandAudit)result.beachProof=await sandAudit.beachProof(page,out);
 result.errors.push(...await page.evaluate(()=>window.__islandTrace.errors));
 assert.deepEqual(result.errors,[]);
 result.ok=true;
 console.log(quick?'SMOKE':'PASS',out,result.changes?.length??result.screenshots.length,'screenshots');
}catch(error){
 result.failure=String(error.stack??error);
 if(page){
   result.last=await page.evaluate(()=>({frame:window.__islandTrace?.rows.at(-1),n:window.__islandTrace?.rows.length,
      errors:window.__islandTrace?.errors})).catch(()=>null);
   await page.screenshot({path:file('failure.png'),timeout:3000}).catch(()=>{});
 }
 console.error(result.failure,result.last);process.exitCode=1;
}finally{
 save();summary();await browser?.close();
}
