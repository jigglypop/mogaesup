// Loopback-only comparison. The reference reader belongs to a separate,
// unchanged control checkout. It is never part of this app's module graph.
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { readFile, readdir, writeFile, mkdir, stat } from 'node:fs/promises';
import { join, resolve, dirname } from 'node:path';
import { stripTypeScriptTypes } from 'node:module';
import assert from 'node:assert/strict';

const root = resolve(import.meta.dirname, '../..');
const checks = join(root, '.data/checks');
const control = resolve(process.env.MOGAESUP_CONTROL ?? join(root, '../mogaesup-island-control'));
const oldEngine = join(control, 'node_modules/three');
const publicRoot = join(root, 'frontend/public');
const backup = join(root, '.data/gaesup-assets');
const repeats = Number(process.argv[2] ?? 3);
const loadOnly = process.argv.includes('--load-only');
const gpuOnly = process.argv.includes('--gpu-only');
const compareBase = process.argv.includes('--compare-local-base');
assert(Number.isSafeInteger(repeats) && repeats > 0 && repeats <= 20);
await mkdir(checks, { recursive: true });

const names = JSON.parse(await readFile(join(checks, 'island-models.json'), 'utf8'));
const sources = [];
const mapped = new Map();
for (const [group, home] of [['public', publicRoot], ['secondary', backup]]) {
  const files = (await readdir(home, { recursive: true })).filter(p => p.toLowerCase().endsWith('.glb')).sort();
  for (const src of files) {
    const url = '/' + src.replaceAll('\\', '/');
    const index = sources.length;
    const old = join(home, src), grain = old.replace(/\.glb$/i, '.grain');
    mapped.set('/old/' + index, old); mapped.set('/new/' + index, grain);
    const grn1 = group==='public' ? join(root,'.data/grn1/public',src.replace(/\.glb$/i,'.grain')) : null;
    if(grn1)mapped.set('/grn1/' + index,grn1);
    const file=await readFile(grain);
    let dict=null;
    if(file.readUInt32LE(88)){
      const path=join(dirname(grain),'_motion.gseam');
      dict = [...mapped].find(e=>e[1]===path)?.[0] ?? '/dictionary/'+index;
      mapped.set(dict,path);
    }
    sources.push({ group, index, url, dictionary:dict, grn1:grn1?(await stat(grn1)).size:0, used: group === 'public' && names.includes(url),
      glb: (await stat(old)).size, grain: (await stat(grain)).size });
  }
}
assert.equal(sources.filter(s => s.used).length, names.length);
const groups = {
  island: sources.filter(s => s.used), public: sources.filter(s => s.group === 'public'),
  secondary: sources.filter(s => s.group === 'secondary'), all: sources,
};
for (const m of ['build/three.core.js', 'build/three.module.js', 'examples/jsm/loaders/GLTFLoader.js',
  'examples/jsm/utils/BufferGeometryUtils.js', 'examples/jsm/utils/SkeletonUtils.js',
  'examples/jsm/libs/meshopt_decoder.module.js']) mapped.set('/reference/' + m, join(oldEngine, m));
const scripts=new Map();
for(const [scope,base,files] of [['grn1','.data/grn1/assets',['binary','gpu']],['new','frontend/src/grain/assets',['binary','gpu','motion','seam']]]){
  for(const file of files)scripts.set('/'+scope+'/'+file+'.ts',stripTypeScriptTypes(await readFile(join(root,base,file+'.ts'),'utf8'),{mode:'transform'}));
}
if(compareBase) for(const file of ['binary','gpu','motion','seam']) {
  const src=await readFile(join(root,'.data/grn2/base/assets',file+'.ts'),'utf8');
  scripts.set('/base/'+file+'.ts',stripTypeScriptTypes(src,{mode:'transform'}));
}
scripts.set('/displayAssets.ts',stripTypeScriptTypes(await readFile(join(root,'frontend/src/grain/displayAssets.ts'),'utf8'),{mode:'transform'}));
const legacyShader = (await readFile(join(root,'.data/before-grain/src/saju/scene/seamActorGeometry.ts'),'utf8'))
  .match(/const skinSource = [^`]*`([^`]+)`/)[1];
const html = '<!doctype html><meta charset="utf-8"><script type="importmap">{"imports":{"three":"/reference/build/three.module.js"}}</script>';

const server = createServer(async (req,res) => {
  const path = req.url;
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
  if (path === '/') {res.writeHead(200, {'Content-Type':'text/html'}); res.end(html); return;}
  if (scripts.has(path)) {res.writeHead(200, {'Content-Type':'application/javascript'});res.end(scripts.get(path));return;}
  if (req.method !== 'GET' || !mapped.has(path)) {res.writeHead(404);res.end();return;}
  try {
    const file = await readFile(mapped.get(path));
    res.writeHead(200, {'Content-Type':path.endsWith('.js')?'application/javascript':'application/octet-stream',
      'Content-Length':file.byteLength});
    res.end(file);
  } catch { res.writeHead(500); res.end(); }
});
server.listen(0, '127.0.0.1');
await once(server,'listening');
let browser;
try {
  browser = await chromium.launch({ channel: 'chrome', args:['--enable-unsafe-webgpu'] });
  const page = await browser.newPage();
  page.on('pageerror',e=>console.error(e.message));
  await page.goto('http://127.0.0.1:' + server.address().port);
  await page.evaluate(async ({dictionaries,compareBase}) => {
    const base = '/reference/examples/jsm/';
    const {GLTFLoader} = await import(base+'loaders/GLTFLoader.js');
    const {MeshoptDecoder} = await import(base+'libs/meshopt_decoder.module.js');
    const lib=globalThis.libs={};
    for(const name of ['grn1','new',...(compareBase?['base']:[])]){
      const source='/'+name+'/';
      lib[name]={...await import(source+'binary.ts'),...await import(source+'gpu.ts')};
    }
    await MeshoptDecoder.ready;
    const old=globalThis.legacyReader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
    globalThis.runAssetRound = async ({ keys, source }) => {
      let bytes=0, primitives=0, vertices=0, indices=0, clips=0, read=0, prepared=0;
      const sidecars=new Map();
      const start=performance.now();
      for(const key of keys) {
        const a=performance.now();
        const response = await fetch('/'+source+'/'+key,{cache:'no-store'});
        if(!response.ok)throw Error(response.url);
        const buffer = await response.arrayBuffer();
        bytes += buffer.byteLength;
        const dict=source==='new'?dictionaries[key]:undefined;
        if(dict&&!sidecars.has(dict)) {
          const data=await (await fetch(dict,{cache:'no-store'})).arrayBuffer();
          sidecars.set(dict,data);bytes+=data.byteLength;
        }
        const b=performance.now();
        read += b-a;
        let images = new Set();
        if(source==='old') {
          const doc = await old.parseAsync(buffer, '');
          doc.scene.traverse(node=>{
            if(!node.isMesh)return;
            ++primitives;
            vertices += node.geometry.attributes.position.count;
            indices += node.geometry.index?.count ?? node.geometry.attributes.position.count;
            for(const mat of Array.isArray(node.material)?node.material:[node.material]) {
              for(const v of Object.values(mat))if(v?.isTexture)images.add(v.image);
            }
          });
          clips += doc.animations.length;
        } else {
          const doc = lib[source].parseGrain(buffer,sidecars.get(dict));
          for(const p of doc.primitives) {
            ++primitives;
            vertices += p.vertexCount;
            indices += p.indices.length;
          }
          clips += doc.clips.length;
          images = new Set(await Promise.all(doc.images.map((_,i)=>doc.image(i))));
        }
        prepared += performance.now()-b;
        for(const img of images)img?.close?.();
      }
      return {bytes,primitives,vertices,indices,clips,read,prepared,total:performance.now()-start};
    };
  },{dictionaries:sources.map(s=>s.dictionary),compareBase});
  const summary={browser:browser.version(),repeats,
    conditions:'Loopback HTTP without content encoding, no-store, one request at a time, initialized readers, all texture decodes included. No GPU upload or rendering. Direct GLB sources, before Vite repacking.',
    groups:{},islandModels:names};
  const run=(keys,source)=>page.evaluate(args=>globalThis.runAssetRound(args),{keys,source});
  if(!gpuOnly)for(const kind of ['old','grn1','new'])await run([groups.island[0].index,groups.island.at(-1).index],kind);
  const median=vs=>{const a=vs.sort((x,y)=>x-y);return Math.round(a[Math.floor(a.length/2)]*1000)/1000;};
  if(!gpuOnly)for(const [name,items] of Object.entries(groups)){
    const keys=items.map(s=>s.index);
    const stats={count:keys.length};
    const rounds={old:[],new:[],grn1:[]};
    const types=items.every(s=>s.grn1)?['old','grn1','new']:['old','new'];
    for(let r=0;r<repeats;r++)for(const kind of [...types.slice(r%types.length),...types.slice(0,r%types.length)]) {
      const sample=await run(keys,kind);
      rounds[kind].push(sample);
    }
    for(const [kind,output] of [['old','glb'],['grn1','grn1'],['new','grain']]) {
      const records=rounds[kind];
      if(!records.length)continue;
      const {bytes,primitives,vertices,indices,clips}=records[0];
      let expected=items.reduce((n,s)=>n+s[output],0);
      if(kind==='new')for(const path of new Set(items.filter(s=>s.dictionary).map(s=>s.dictionary)))expected+=(await stat(mapped.get(path))).size;
      assert.equal(bytes,expected);
      stats[output]={ bytes,primitives,vertices,indices,clips,
        fetchMs:median(records.map(s=>s.read)),decodeMs:median(records.map(s=>s.prepared)),
        totalMs:median(records.map(s=>s.total)), records };
    }
    for(const field of ['primitives','vertices','indices','clips'])assert.equal(stats.glb[field],stats.grain[field],name+' '+field);
    if(stats.grn1)for(const field of ['primitives','vertices','indices','clips'])assert.equal(stats.grn1[field],stats.grain[field],name+' '+field);
    summary.groups[name]=stats;
    console.log(name,stats.count,stats.glb.bytes,stats.grn1?.bytes,stats.grain.bytes,stats.glb.totalMs,stats.grn1?.totalMs,stats.grain.totalMs);
    await writeFile(join(checks,loadOnly?'grn2-material-bench.json':'grn2-asset-bench.json'),JSON.stringify(summary,null,2));
  }
  if (!loadOnly) {
  // Isolate the model processors, using the same number of animated
  // instances, duplicate dog breeds, tick sequence and 48-byte vertex layout. GRN2 sends integer values to vertex fetch.
  const ref=JSON.parse(await readFile(join(checks,'control-initial.json'),'utf8'));
  const ids=ref.guardians.map(g=>'/gltf/guardians/'+g.dog+'.glb');
  ids.push(...names.filter(path=>!path.includes('/guardians/')));
  const gpuReport=await page.evaluate(async ({keys,paths,legacyShader,compareBase})=>{
    const adapter=await navigator.gpu.requestAdapter();
    const device=await adapter.requestDevice({requiredFeatures:['timestamp-query']});
    const errors=[];
    device.addEventListener('uncapturederror',e=>errors.push(e.error.message));
    const contexts={};
    const {AnimationMixer, Matrix4}=await import('/reference/build/three.module.js');
    const legacyPipeline=device.createComputePipeline({layout:'auto',compute:{
      module:device.createShaderModule({code:legacyShader}),entryPoint:'skin'}});
    const bufferOf=data=>{
      const result=device.createBuffer({size:data.byteLength,usage:0x88});
      device.queue.writeBuffer(result,0,data);
      return result;
    };
    const oldModel=async k=>{
      const data=await (await fetch('/old/'+k)).arrayBuffer();
      const gltf=await globalThis.legacyReader.parseAsync(data,'');
      const mixer=new AnimationMixer(gltf.scene);
      const animation=gltf.animations.find(a=>a.name==='idle');
      if(animation)mixer.clipAction(animation).play();
      let mesh;
      gltf.scene.traverse(n=>{if(n.isSkinnedMesh)mesh=n;});
      if(!mesh)return {encode(){}, dispose(){}};
      const a=mesh.geometry.attributes, count=a.position.count;
      const points=new Float32Array(12*count);
      const weights=new Float32Array(8*count), joints=new Uint32Array(weights.buffer);
      for(let i=0;i<count;++i){
        for(let j=0;j<3;j++){
          points[12*i+j]=a.position.getComponent(i,j);
          points[12*i+j+3]=a.normal.getComponent(i,j);
        }
        points[i*12+6]=a.uv.getX(i);
        points[i*12+7]=a.uv.getY(i);
        for(let j=0;j<4;j++){
          points[i*12+8+j]=1;
          joints[i*8+j]=a.skinIndex.getComponent(i,j);
          weights[i*8+4+j]=a.skinWeight.getComponent(i,j);
        }
      }
      const matrices=new Float32Array(mesh.skeleton.bones.length*16);
      const m=new Matrix4();
      const buffers=[bufferOf(points),bufferOf(weights),bufferOf(matrices),bufferOf(points)];
      const group=device.createBindGroup({layout:legacyPipeline.getBindGroupLayout(0),
        entries:buffers.map((buffer,binding)=>({binding,resource:{buffer}}))});
      return {
        encode(enc,name,tick){
          mixer.setTime(tick/60);
          gltf.scene.updateMatrixWorld(true);
          for(const [i,bone] of mesh.skeleton.bones.entries()){
            m.multiplyMatrices(bone.matrixWorld,mesh.skeleton.boneInverses[i])
              .multiply(mesh.bindMatrix).premultiply(mesh.bindMatrixInverse).toArray(matrices,i*16);
          }
          device.queue.writeBuffer(buffers[2],0,matrices);
          const pass=enc.beginComputePass();
          pass.setPipeline(legacyPipeline);pass.setBindGroup(0,group);
          pass.dispatchWorkgroups(Math.ceil(count/128));pass.end();
        },
        dispose(){buffers.forEach(b=>b.destroy());}
      };
    };
    contexts.glb=await Promise.all(keys.map(oldModel));
    const kinds=['glb','grn1',...(compareBase?['base']:[]),'new'];
    if(globalThis.libs.new.GrainBatch)kinds.push('batched');
    const batch=globalThis.libs.new.GrainBatch?new globalThis.libs.new.GrainBatch():null;
    for(const kind of kinds.slice(1)){
      const version=kind==='batched'?'new':kind;
      const lib=globalThis.libs[version], models=new Map(), dicts=new Map();
      for(const k of new Set(keys)){
        const source=await (await fetch('/'+(kind==='grn1'?'grn1':'new')+'/'+k)).arrayBuffer();
        const path=kind==='grn1'?null:paths[k];
        if(path&&!dicts.has(path))dicts.set(path,await (await fetch(path)).arrayBuffer());
        models.set(k,lib.parseGrain(source,dicts.get(path)));
      }
      contexts[kind]=keys.map(k=>version==='new'?new lib.GrainInstance(device,models.get(k)):new lib.GrainInstance(device,models.get(k),'float32'));
    }
    const n=300, stride=kinds.length*2, entries=stride*n;
    const qs=device.createQuerySet({type:'timestamp',count:entries});
    const tmp=device.createBuffer({size:entries*8,usage:516}), dst=device.createBuffer({size:entries*8,usage:9});
    const run=(kind,tick,slot)=>{
      const e=device.createCommandEncoder();
      if(slot>=0)e.beginComputePass({timestampWrites:{querySet:qs,beginningOfPassWriteIndex:slot}}).end();
      for(const [i,model] of contexts[kind].entries())model.encode(e,'idle',tick+i*7,true,undefined,undefined,kind==='batched'?batch:undefined);
      if(kind==='batched')batch.flush(e);
      if(slot>=0)e.beginComputePass({timestampWrites:{querySet:qs,beginningOfPassWriteIndex:slot+1}}).end();
      device.queue.submit([e.finish()]);
    };
    for(let t=0;t<36;t++)for(const kind of kinds)run(kind,t,-1);
    await device.queue.onSubmittedWorkDone();
    for(let t=0;t<n;t++)for(let j=0;j<kinds.length;++j){
      const i=(t+j)%kinds.length;
      run(kinds[i],t,stride*t+2*i);
    }
    const e=device.createCommandEncoder();e.resolveQuerySet(qs,0,entries,tmp,0);
    e.copyBufferToBuffer(tmp,0,dst,0,entries*8);device.queue.submit([e.finish()]);
    await dst.mapAsync(1);
    const q=new BigUint64Array(dst.getMappedRange());
    const samples=offset=>Array.from({length:n},(_,t)=>Number(q[t*stride+offset+1]-q[t*stride+offset])/1e6);
    const report={n,gpu:[adapter.info.vendor,adapter.info.architecture],errors,kinds:{}};
    for(const [i,kind] of kinds.entries()) {
      const times=samples(i*2);
      const ordered=times.slice().sort((a,b)=>a-b);
      report.kinds[kind]={ms:[.5,.95,1].map(r=>ordered[Math.ceil(r*n)-1]),times};
      for(const model of contexts[kind])model.dispose();
    }
    dst.unmap();device.destroy();
    return report;
  },{compareBase,legacyShader,keys:ids.map(path=>sources.find(s=>s.url===path).index),paths:sources.map(s=>s.dictionary)});
  assert.deepEqual(gpuReport.errors,[]);
  console.log('Model compute GPU',gpuReport.gpu,Object.fromEntries(Object.entries(gpuReport.kinds).map(([k,v])=>[k,v.ms])));
  summary.gpu={...gpuReport,models:ids,conditions:'11 instances including 9 guardians, 1 pet, 1 decor. Alternating order per tick. GRN2 outputs Q20 integer lanes. Earlier versions output float lanes. GPU skinning, topology and output only, excludes CPU integration, draw and initial upload.'};
  await writeFile(join(checks,gpuOnly?'grn2-q20-gpu-bench.json':'grn2-asset-bench.json'),JSON.stringify(summary,null,2));
  }
} finally {
  await browser?.close();
  server.close();
}
