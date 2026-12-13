import {chromium} from 'playwright';
import {mkdirSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {join,resolve} from 'node:path';
import assert from 'node:assert/strict';
// Run against the production preview, with the real island API and model assets.
// node scripts/preview-island/profile-seams.mjs ./results 300 --profile --foam
// --cpu writes a separate CPU sample after timing. --uncapped removes the
// browser FPS ceiling only, preserving the app's RAF, queue and simulation.
const host=process.env.ISLAND_PREVIEW || 'http://127.0.0.1:19168';
const {origin:url,protocol,hostname}=new URL(host);
assert(protocol==='http:'&&hostname==='127.0.0.1','Loopback HTTP only');
assert(process.argv[2]&&!process.argv[2].startsWith('--'),'Output folder required');
const folder=resolve(process.argv[2]);
mkdirSync(folder,{recursive:true});
const n=Number(process.argv[3]||300), diagnostic=process.argv.includes('--profile');
const uncapped=process.argv.includes('--uncapped');
assert(Number.isSafeInteger(n)&&n>=100,'Use at least 100 frames');
const report={uncapped,shots:{},errors:[]}, save=()=>writeFileSync(join(folder,'profile.json'),JSON.stringify(report,null,2));
const browser=await chromium.launch({channel:'chrome',args:[...(uncapped?['--disable-gpu-vsync','--disable-frame-rate-limit']:[]),'--enable-unsafe-webgpu','--ignore-gpu-blocklist','--disable-background-timer-throttling','--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows','--disable-background-networking','--disable-sync','--disable-component-update','--disable-domain-reliability','--disable-extensions','--no-first-run']});
try{
report.browser=browser.version();
const ctx=await browser.newContext({viewport:{width:1920,height:1080},deviceScaleFactor:1,serviceWorkers:'block'});

await ctx.route('**/*',async r=>{let u=new URL(r.request().url());if(u.origin===url||['data:','blob:'].includes(u.protocol))return r.continue();return r.abort()});
await ctx.addInitScript((diagnostic)=>{
if(window!==top)return;
const b=window.__coastBench={shot:'yard',frames:[],pause:false,impact:0};
const m=window.__prof={dt:[],errors:[],gpu:[],log:[],cpu:[],tick:0,profile:false};
let last=0;
m.completions=[];
// A fence for the final island submission already exists in the renderer.
// Observe it without adding a GPU read or waiting in the frame loop.
const fence=GPUQueue.prototype.onSubmittedWorkDone;
GPUQueue.prototype.onSubmittedWorkDone=function(){
 const done=fence.call(this),index=m.tick-1;
 if(index>=0)done.then(()=>{m.completions[index]=performance.now()},e=>m.errors.push(String(e)));
 return done;
};
const seen=new WeakMap,meta=new WeakMap;
const apply=(c,k,f)=>{const g=c.prototype[k];c.prototype[k]=function(...args){return f(this,args,g)}};
if(diagnostic){
apply(GPUAdapter,'requestDevice',(a,r,g)=>{if(a.features.has('timestamp-query')){const d=r[0]||{};r[0]={...d,requiredFeatures:[...new Set([...(d.requiredFeatures||[]),'timestamp-query'])]}}return g.apply(a,r)});
}
let dev,query,labels=[],scratch,read;let active=false;
apply(GPUDevice,'createCommandEncoder',(d,r,g)=>{
 if(!dev){dev=d;d.addEventListener('uncapturederror',e=>m.errors.push(e.error.message));m.gpuInfo={vendor:d.adapterInfo.vendor,arch:d.adapterInfo.architecture};
 if(diagnostic&&d.features.has('timestamp-query')){query=d.createQuerySet({type:'timestamp',count:512});scratch=d.createBuffer({size:4096,usage:GPUBufferUsage.QUERY_RESOLVE|GPUBufferUsage.COPY_SRC});read=d.createBuffer({size:4096,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ})}}
 return g.apply(d,r)});
apply(GPUTexture,'createView',(t,r,g)=>{const v=g.apply(t,r);seen.set(v,[t.label,t.width,t.height,t.sampleCount]);return v});
for(const k of ['createRenderPipeline','createRenderPipelineAsync'])apply(GPUDevice,k,(d,r,g)=>{const x=g.apply(d,r);const set=p=>meta.set(p,r[0].primitive?.topology||'triangle-list');if(x.then)x.then(set);else set(x);return x});
for(const k of ['Render','Compute'])apply(GPUCommandEncoder,'begin'+k+'Pass',(obj,r,g)=>{
 if(!active)return g.apply(obj,r);
 const descriptor=r[0]||{};
 const row={pass:k,label:descriptor.label||'-',draw:0,tri:0,indirect:0,vertices:0,dispatch:0};
 if(k==='Render'){row.targets=[...descriptor.colorAttachments].map(a=>seen.get(a?.view));row.depth=seen.get(descriptor.depthStencilAttachment?.view);row.shadowBuffers=new Set()}
 if(query&&!descriptor.timestampWrites&&labels.length<256){const i=labels.length;labels.push(row);r[0]={...descriptor,timestampWrites:{querySet:query,beginningOfPassWriteIndex:2*i,endOfPassWriteIndex:2*i+1}}}
 const p=g.apply(obj,r);meta.set(p,row);m.log.push(row);return p;
});
for(const c of [GPURenderPassEncoder,GPURenderBundleEncoder]){
 apply(c,'setPipeline',(p,r,g)=>{if(active&&meta.has(p))meta.get(p).top=meta.get(r[0]);return g.apply(p,r)});
 apply(c,'setVertexBuffer',(p,r,g)=>{if(active&&meta.has(p)&&r[0]===1)meta.get(p).shadowBuffers.add(r[1]);return g.apply(p,r)});
 for(const k of ['draw','drawIndexed','drawIndexedIndirect','drawIndirect'])apply(c,k,(p,r,g)=>{
  if(active&&meta.has(p)){
   const s=meta.get(p);s.draw++;
   if(k.endsWith('Indirect')){s.indirect++;s.buffer=r[0].label}
   else{s.vertices+=r[0]*(r[1]??1); s.tri+=(s.top==='triangle-strip'?Math.max(0,r[0]-2):s.top==='triangle-list'?Math.floor(r[0]/3):0)*(r[1]??1)}
  }return g.apply(p,r)
 });
}
apply(GPUComputePassEncoder,'setPipeline',(p,r,g)=>{if(active&&meta.has(p)){const obj=meta.get(p);obj.pipelines??=[];if(obj.pipelines.length<5)obj.pipelines.push(r[0].label)}return g.apply(p,r)});
for(const k of ['dispatchWorkgroups','dispatchWorkgroupsIndirect'])apply(GPUComputePassEncoder,k,(p,r,g)=>{if(active&&meta.has(p))meta.get(p).dispatch++;return g.apply(p,r)});
let busy=false;
function consume(){
 const rows=m.log;m.log=[];
 for(const r of rows)if(r.shadowBuffers){r.meshBuffers=r.shadowBuffers.size;delete r.shadowBuffers}
 const tag=b.shot, queue=dev.queue;
 if(!query||!labels.length){m.gpu.push({tag,rows});return}
 const ids=labels;labels=[];
 const encoder=dev.createCommandEncoder();encoder.resolveQuerySet(query,0,ids.length*2,scratch,0);encoder.copyBufferToBuffer(scratch,0,read,0,ids.length*16);
 queue.submit([encoder.finish()]);busy=true;
 read.mapAsync(GPUMapMode.READ).then(()=>{
  const a=new BigUint64Array(read.getMappedRange());
  for(let i=0;i<ids.length;i++)ids[i].ms=Number(a[i*2+1]-a[i*2])/1000000;
  read.unmap();m.gpu.push({tag,rows});busy=false;
 }).catch(e=>m.errors.push(String(e)))
}
b.frames.push=function(row){
 const i=m.tick++;m.dt.push(row.now-last);last=row.now;
 if(active){active=false;consume()}
 if(m.profile&&!busy&&!active&&i%5===0)active=true;
 return Array.prototype.push.call(this,row)
};
},diagnostic);
const p=await ctx.newPage();p.setDefaultTimeout(120000);p.on('pageerror',e=>report.errors.push(e.message));
p.on('console',msg=>{if(msg.type()==='error')console.error(msg.text().slice(0,500))});
const cdp=await ctx.newCDPSession(p);
await cdp.send('Performance.enable');
const measure=async()=>Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(o=>[o.name,o.value]));
const res=await p.goto(url+'/@ydh2244',{waitUntil:'domcontentloaded'});report.html=createHash('sha256').update(await res.body()).digest('hex');
await p.waitForFunction(()=>window.__prof.tick>3 || window.__prof.errors.length>0);
report.environment=await p.evaluate(()=>{let c=document.querySelector('canvas[data-engine=thousand-eye-world]');return {dpr:devicePixelRatio,size:[c.width,c.height],gpu:__prof.gpuInfo,errors:__prof.errors}});
console.log(report.environment);assert.deepEqual(report.environment.size,[1920,1080]);
const wait=async count=>{const start=await p.evaluate(()=>__prof.tick);await p.waitForFunction(end=>__prof.tick>=end||__prof.errors.length,start+count,{polling:40})};
const mean=a=>a.reduce((n,v)=>n+v,0)/a.length;
for(const [shot,tick] of [['yard',41],['grass-closeup',42],['beach',12],['foam',17]].slice(0,process.argv.includes('--foam')?4:3)){
 await p.evaluate(shot=>{__coastBench.shot=shot;__coastBench.pause=false;__coastBench.seek=undefined},shot);
 await wait(48);
 const a=await measure(), start=await p.evaluate(()=>__prof.tick);
 await p.waitForFunction(x=>__prof.tick>=x,start+n,{polling:50});
 const end=await p.evaluate(()=>__prof.tick),b=await measure();
 await wait(8);
 const metrics=await p.evaluate(([start,n])=>{let rows=__coastBench.frames.slice(-(__prof.tick-start),-(__prof.tick-start)+n||undefined);return {completionTimes:__prof.completions.slice(start-1,start+n),dt:__prof.dt.slice(start,start+n),row:rows[0],sand:rows.map(x=>x.sandDrawn)}},[start,n]);
 // The beach issues one indirect four-vertex triangle strip per visible
 // grain. Screen-space rays do not count as raster triangles. Readback is
 // asynchronous, so collect data after timing the requested n submissions.
 const d=metrics.dt;assert.equal(d.length,n);assert.equal(metrics.sand.length,n);assert(metrics.sand.every(Number.isFinite));assert(d.every(t=>t>0));
 const x=report.shots[shot]={fps:1000/mean(d),low:1000/mean([...d].sort((a,b)=>b-a).slice(0,Math.ceil(n*.01))),ms:mean(d),js:1000*(b.ScriptDuration-a.ScriptDuration)/(end-start),task:1000*(b.TaskDuration-a.TaskDuration)/(end-start),...metrics};
 if(metrics.completionTimes.length===n+1&&metrics.completionTimes.every(Number.isFinite)){
   const delta=metrics.completionTimes.slice(1).map((v,i)=>v-metrics.completionTimes[i]);
   x.completedFps=1000/mean(delta);
   x.completedLow=1000/mean(delta.sort((a,b)=>b-a).slice(0,Math.ceil(n*.01)));
 }
 console.log('TIME',shot,x.fps,x.low,x.ms,x.js,x.task);save();
 await p.evaluate(()=>__prof.profile=true);
 await wait(diagnostic?45:12);
 await p.evaluate(()=>__prof.profile=false);await wait(5);
 x.gpu=await p.evaluate(shot=>__prof.gpu.filter(v=>v.tag===shot),shot);
 assert(x.gpu.length,'Missing WebGPU frame');
 const rows=x.gpu.at(-1).rows, r=rows.filter(s=>s.pass==='Render');
 x.passes=r.length;x.compute=rows.length-r.length;x.draws=r.reduce((n,y)=>n+y.draw,0);x.triangles=r.reduce((n,y)=>n+y.tri,0)+2*mean(metrics.sand);
 x.shadow=r.find(y=>y.label==='island sun visibility');
 console.log('GEOM',shot,x.draws,x.triangles,x.passes,x.compute,x.shadow);save();
 if(diagnostic){
  await cdp.send('HeapProfiler.enable');await cdp.send('HeapProfiler.startSampling',{samplingInterval:16384,includeObjectsCollectedByMajorGC:true,includeObjectsCollectedByMinorGC:true});
  const events=[];const on=e=>events.push(...e.value.filter(v=>v.name==='MinorGC'||v.name==='MajorGC'));
  cdp.on('Tracing.dataCollected',on);
  await cdp.send('Tracing.start',{categories:'devtools.timeline,v8',transferMode:'ReportEvents'});
  const n0=await p.evaluate(()=>__prof.tick);await wait(90);const n1=await p.evaluate(()=>__prof.tick);
  const done=new Promise(r=>cdp.once('Tracing.tracingComplete',r));await cdp.send('Tracing.end');await done;cdp.off('Tracing.dataCollected',on);
  const h=(await cdp.send('HeapProfiler.stopSampling')).profile;
  const visit=node=>node.selfSize+node.children.reduce((n,t)=>n+visit(t),0);
  x.allocSampleBytes=visit(h.head)/(n1-n0);x.gc=events.map(ev=>[ev.name,ev.dur/1000,ev.args]);x.allocFrames=n1-n0;
  writeFileSync(join(folder,shot+'.heap.json'),JSON.stringify(h));console.log('ALLOC',shot,x.allocSampleBytes,x.gc.length);save();
 }
 if(process.argv.includes('--cpu')){
  await cdp.send('Profiler.enable');await cdp.send('Profiler.setSamplingInterval',{interval:250});await cdp.send('Profiler.start');await wait(140);
  const prof=await cdp.send('Profiler.stop');writeFileSync(join(folder,shot+'.cpuprofile'),JSON.stringify(prof.profile));await cdp.send('Profiler.disable');
 }
 await p.evaluate(t=>{__coastBench.pause=true;__coastBench.seek=t},tick);await p.waitForFunction(t=>__coastBench.frames.at(-1).tick===t,tick);
 await wait(3);
 const image=await p.screenshot({path:join(folder,shot+'.png'),type:'png',style:'body * {visibility:hidden!important} canvas[data-engine=thousand-eye-world]{visibility:visible!important}'});
 x.png=createHash('sha256').update(image).digest('hex');
 report.errors.push(...await p.evaluate(()=>__prof.errors));assert.deepEqual(report.errors,[]);save()
}
report.ok=true;save()
}finally{save();await browser.close()}
