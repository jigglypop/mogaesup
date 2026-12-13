// Allocation accounting and image probes are installed by the browser driver only.
import {chromium} from 'playwright';
import {build} from 'vite';
import {readFileSync,writeFileSync,existsSync,readdirSync,mkdirSync} from 'node:fs';
import {resolve,relative} from 'node:path';
import {createHash} from 'node:crypto';
const [variant='after',mode='bulk',rep='1',url='http://127.0.0.1:19162']=process.argv.slice(2);
if(new URL(url).hostname!=='127.0.0.1')throw Error('Loopback only');
const root=resolve(import.meta.dirname,'../..'), prev=resolve(root,'.data/resize-pre');
const out=resolve(root,'.data/checks/resources');
mkdirSync(out,{recursive:true});
const tag=variant+'-'+mode+'-'+rep;
const save=x=>writeFileSync(resolve(out,tag+'.json'),JSON.stringify(x,null,2));
const base=variant==='before'?resolve(prev,'dist'):resolve(root,'frontend/dist');
const publicDir=resolve(root,'frontend/public');
const models=readdirSync(publicDir,{recursive:true}).filter(f=>f.endsWith('.grain')).sort().map(f=>'/'+f.replaceAll('\\','/'));
if(models.length!==140)throw Error('Unexpected inventory '+models.length);
const digest=files=>{const hash=createHash('sha256'); for(const f of files)hash.update(readFileSync(f));return hash.digest('hex');};
const results={variant,mode,rep,models:models.length,assetsHash:digest(models.map(p=>resolve(base,'.'+p))),indexHash:digest([resolve(base,'index.html')]),errors:[],phases:{}};
const js=async()=>{
 const src=resolve(root,'frontend/src').replaceAll('\\','/');
 const loadEntry=`
import { GrainModelLoader } from './grain/model';
import { Scene, PerspectiveCamera } from './grain/scene';
import { SeamActorGeometry } from './saju/scene/seamActorGeometry';
const scene=new Scene(), camera=new PerspectiveCamera();
const loader=new GrainModelLoader();
window.library={
 async load(urls) {
   let meshes=0;
   for(const url of urls){
     const a=await loader.loadAsync(url);
     scene.add(a.scene);
     a.scene.traverse(n=>{if(n.isMesh)meshes++});
     meter.sample();
   }
   scene.updateMatrixWorld();
   return {models:scene.children.length,meshes};
 },
 async upload(device){
   const geometry=window.geometry=new SeamActorGeometry(device);
   const encoder=device.createCommandEncoder();
   const draws=geometry.collect(scene,camera,encoder);
   device.queue.submit([encoder.finish()]);
   await device.queue.onSubmittedWorkDone();
   return {draws:draws.length,models:scene.children.length};
 },
 cleanup(){window.geometry.dispose();}
};`;
 const entry=resolve(out,'probe-entry.ts');
 writeFileSync(entry, loadEntry.replaceAll("from './","from '../../../frontend/src/"));
 const output=await build({configFile:false,define:{'process.env.NODE_ENV':'"production"'},root:resolve(root,'frontend'),logLevel:'error',publicDir:false,
   build:{write:false,target:'esnext',minify:true,lib:{entry,formats:['es'],fileName:'probe'}},
   plugins:[{name:'capture-only',enforce:'pre',
     load(id){
       id=id.replaceAll('\\','/');
       if(variant!=='before')return;
       if(id.startsWith(src+'/grain/')||id.startsWith(src+'/saju/scene/')){
         const file=resolve(prev,id.slice(src.length+1).replace(/^saju\//,''));
         if(existsSync(file))return readFileSync(file,'utf8');
       }
     }}]});
 const bundles=(Array.isArray(output)?output:[output]).flatMap(o=>o.output);
 const parts=Object.fromEntries(bundles.filter(x=>x.type==='chunk').map(x=>['/'+x.fileName,x.code]));
 const main=bundles.find(x=>x.isEntry).fileName;
 return {parts,main};
};
function probe(inspectFrames) {
 const m=window.meter={frames:0,errors:[],gpu:0,gpuPeak:0,models:0,uploads:0,devices:0,heapPeak:0,bitmaps:0,bitmapPeak:0,
    sizeEvents:[],framesInfo:[],births:[],requests:[],changes:[],textureMB:0};
 const sample=()=>{const size=performance.memory.usedJSHeapSize;m.heapPeak=Math.max(size,m.heapPeak);return size;};
 m.sample=sample;m.reset=()=>{m.heapPeak=0;m.gpuPeak=m.gpu;sample()};
 m.info=()=>({js:sample(),jsPeak:m.heapPeak,buffer:m.gpu,bufferPeak:m.gpuPeak,bitmap:m.bitmaps,bitmapPeak:m.bitmapPeak,models:m.models,uploads:m.uploads,frames:m.frames,devices:m.devices});
 setInterval(sample,8);
 const request=globalThis.fetch;globalThis.fetch=function(...args){
   const name=new URL(args[0]?.url??args[0],location.href).pathname;
   if(name.endsWith('.grain')){m.models++;m.requests.push(name);sample()}
   return request.apply(this,args);
 };
 const bitmaps=new WeakMap(),makeBitmap=globalThis.createImageBitmap;
 globalThis.createImageBitmap=async function(...a){const b=await makeBitmap.apply(this,a);
   const bytes=b.width*b.height*4;bitmaps.set(b,bytes);m.bitmaps+=bytes;m.bitmapPeak=Math.max(m.bitmapPeak,m.bitmaps);sample();return b;};
 const close=ImageBitmap.prototype.close;ImageBitmap.prototype.close=function(){
   m.bitmaps-=bitmaps.get(this)??0;bitmaps.delete(this);return close.call(this)};
 const buffers=new WeakMap(),textures=new WeakMap(),contexts=new WeakSet(),target=new Map();
 const api=GPUDevice.prototype,create=api.createBuffer,destroy=GPUBuffer.prototype.destroy;
 api.createBuffer=function(...args){
   if(!contexts.has(this)){contexts.add(this);m.device=this;m.devices++;
     this.addEventListener('uncapturederror',e=>m.errors.push(e.error.message));
     this.lost.then(info=>m.errors.push('device lost '+info.reason));}
   const item=create.apply(this,args);buffers.set(item,item.size);m.gpu+=item.size;m.gpuPeak=Math.max(m.gpuPeak,m.gpu);
   if(item.label==='GRN2 packed model'){sample();m.uploads++;m.lastUpload=performance.now()}
   return item;
 };
 GPUBuffer.prototype.destroy=function(){m.gpu-=buffers.get(this)??0;buffers.delete(this);return destroy.call(this)};
 const alloc=api.createTexture,drop=GPUTexture.prototype.destroy;
 api.createTexture=function(...a){
   const v=alloc.apply(this,a);
   if(['island mesh samples','island shared depth','island visible samples','island entity ids'].includes(v.label)){
     const entry={name:v.label,w:v.width,h:v.height,samples:v.sampleCount,birth:m.frames,death:null};
     m.births.push(entry);textures.set(v,entry);target.set(v.label,entry);
   }
   return v;
 };
 GPUTexture.prototype.destroy=function(){
   const e=textures.get(this);if(e&&e.death===null)e.death=m.frames;
   return drop.call(this);
 };
 const write=GPUQueue.prototype.writeBuffer;
 GPUQueue.prototype.writeBuffer=function(buffer,off,src,...tail){
   if(buffer.label==='particle camera and tick'){
     m.lens=Array.from(src);m.fxTick=src[3];
   }
   if(buffer.label==='particle instance stream'){
     const ints=new Int32Array(src,tail[0],tail[1]/4);
     let hash=0;
     const types={};
     for(let j=0;j<ints.length;j++){
       if((j&7)===3)types[ints[j]]=(types[ints[j]]??0)+1;
       hash=Math.imul(hash^ints[j],16777619);
     }
     m.fxRow={frame:m.frames,tick:m.fxTick,hash,types,count:ints.length/8};
     (m.fx??=[]).push(m.fxRow);
   }
   if(off===0&&src instanceof Float32Array&&src.length===36){
     const u=new Uint32Array(src.buffer,src.byteOffset,36);
     if(u[32]===document.querySelector('canvas')?.width){
       m.clip=Array.from(src.subarray(0,16));
       m.px=[u[34],u[35]];m.selected=u[33];
     }
   }
   return write.call(this,buffer,off,src,...tail);
 };
 const re=GPURenderPassEncoder.prototype,drawing=re.draw,setPipeline=re.setPipeline;
 const fx=new WeakMap();
 re.setPipeline=function(p){fx.set(this,p.label);return setPipeline.call(this,p)};
 re.draw=function(...args){
   if(/^island (solid|translucent) particles/.test(fx.get(this))){
     const logs=m.draws??={};const list=logs[m.frames]??=[];
     list.push([fx.get(this),args[1]]);
   }
   return drawing.apply(this,args)
 };
 const finish=GPUCommandEncoder.prototype.finish;
 let surface;
 const jobs=new WeakMap();
 if(inspectFrames){
   const cc=GPUCanvasContext.prototype,cfg=cc.configure,current=cc.getCurrentTexture;
   cc.configure=function(options){return cfg.call(this,{...options,usage:(options.usage??16)|1})};
   cc.getCurrentTexture=function(){surface=current.call(this);return surface};
   const queue=GPUQueue.prototype.submit;
   GPUQueue.prototype.submit=function(commands){
     const r=queue.call(this,commands);
     for(const command of commands) {
       const t=jobs.get(command);
       if(!t)continue;
       const [buffer,item]=t;
       void buffer.mapAsync(1).then(()=>{
         const words=new Uint32Array(buffer.getMappedRange());
         const pixels=Array.from(words,x=>x&16777215);
         item.variation=new Set(pixels).size;
         item.black=pixels.every(p=>p===0);buffer.unmap();
       }).catch(e=>m.errors.push(String(e))).finally(()=>buffer.destroy());
     }
     return r;
   };
 }
 GPUCommandEncoder.prototype.finish=function(...args){
   if(this.label==='island SeamWorld.frame'){
     m.frames++;const canvas=document.querySelector('canvas');
     if(canvas&&m.inspect&&m.clip){
       const {width,height,left,top}=canvas.getBoundingClientRect();
       const sx=Math.hypot(m.clip[0],m.clip[4],m.clip[8]),sy=Math.hypot(m.clip[1],m.clip[5],m.clip[9]);
       const item={frame:m.frames,time:performance.now(),view:[innerWidth,innerHeight],rect:[left,top,width,height],
         expected:[Math.round(canvas.clientWidth*devicePixelRatio),Math.round(canvas.clientHeight*devicePixelRatio)],
         canvas:[canvas.width,canvas.height],aspect:sy/sx,px:m.px,selected:m.selected,
         targets:Array.from(target.values(),e=>[e.w,e.h,e.samples,e.death]),clip:m.clip};
       if(surface&&surface.width>64&&surface.height>8){
         const buffer=m.device.createBuffer({size:1024,usage:9,label:'test only scanlines'});
         for(let i=0;i<4;i++)this.copyTextureToBuffer({texture:surface,origin:[(surface.width>>1)-32,Math.floor(surface.height*(i+1)/5)]},{buffer,offset:256*i,bytesPerRow:256},[64,1]);
         const cmd=finish.apply(this,args);
         jobs.set(cmd,[buffer,item]);
         m.last=item;if(m.framesInfo.length<3000)m.framesInfo.push(item);
         return cmd;
       }
       m.last=item;
       if(m.framesInfo.length<3000)m.framesInfo.push(item);
     }
   }
   return finish.apply(this,args);
 };
 addEventListener('resize',()=>m.changes.push([performance.now(),innerWidth,innerHeight,m.frames]));
}
const library=mode==='bulk'?await js():null;
const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-webgpu','--ignore-gpu-blocklist','--enable-precise-memory-info','--disable-background-timer-throttling']});
try {
 results.browser=browser.version();
 const page=await browser.newPage({viewport:{width:1360,height:820},deviceScaleFactor:mode==='resize'?+rep:1});
 const cdp=await page.context().newCDPSession(page);
 await cdp.send('Performance.enable');
 page.on('pageerror',err=>results.errors.push(String(err)));
 page.on('console',msg=>{if(msg.type()==='error' || /GPUValidationError|uncaptured GPU|validation error/i.test(msg.text()))results.errors.push(msg.text().slice(0,700))});
 await page.addInitScript(probe,mode==='resize');
 if(variant==='before'||mode==='live'||mode==='bulk'){
   await page.route(url+'/**',async r=>{
     const name=decodeURIComponent(new URL(r.request().url()).pathname);
     if(name.startsWith('/api/')||name.startsWith('/models/'))return r.continue();
     const file=resolve(base,'.'+(name==='/@ydh2244'?'/index.html':name));
     if(name!=='/'&&file.startsWith(base)&&existsSync(file))return r.fulfill({path:file});
     return r.continue();
   });
 }
 const snap=async phase=>{
   const v=await page.evaluate(()=>meter.info());
   const h=await cdp.send('Runtime.getHeapUsage');
   const metrics=(await cdp.send('Performance.getMetrics')).metrics;
   const record={...v,used:h.usedSize,external:h.backingStorageSize,jsHeapUsed:metrics.find(x=>x.name==='JSHeapUsedSize').value};
   console.log(phase,record.js,record.jsPeak,record.buffer,record.bufferPeak,record.models,record.uploads);
   results.phases[phase]=record;
 };
 const idle=async()=>{await page.waitForTimeout(5000);await snap('settled');await cdp.send('HeapProfiler.collectGarbage');await snap('retained')};
 const ready=async()=>page.waitForFunction(()=>meter.frames>12&&meter.uploads>=9,undefined,{timeout:120000});
 if(library){
   await page.route(url+'/__bulk',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><script type="module" src="/'+library.main+'"></script>'}));
   for(const [path,body] of Object.entries(library.parts))await page.route(url+path,r=>r.fulfill({contentType:'text/javascript',body}));
   await page.goto(url+'/__bulk');
   await page.waitForFunction(()=>!!window.library,undefined,{timeout:10000});
   await page.evaluate(async()=>{const adapter=await navigator.gpu.requestAdapter();window.device=await adapter.requestDevice()});
   await cdp.send('HeapProfiler.collectGarbage');await page.evaluate(()=>meter.reset());
   await snap('start');
   results.loaded=await page.evaluate(urls=>library.load(urls),models);await snap('parse');
   results.uploaded=await page.evaluate(()=>library.upload(device));await snap('upload');
   await idle();await page.evaluate(()=>library.cleanup());
 } else {
   let release;
   const pause=new Promise(r=>release=r);
   let reached;
   const first=new Promise(r=>reached=r);
   await page.route(/\.grain(\?|$)/,async r=>{reached();await pause;await r.fallback()});
   await page.goto(url+'/@ydh2244',{waitUntil:'domcontentloaded',timeout:60000});
   await Promise.race([first,page.waitForTimeout(30000)]);
   await page.evaluate(()=>meter.reset());await snap('start');release();
   await ready();await page.evaluate(()=>meter.device.queue.onSubmittedWorkDone());await snap('upload');
   if(mode==='effects')await (await import('./effect-check.mjs')).exercise(page,results,out,tag);
   else if(mode==='resize')await (await import('./resize-check.mjs')).exercise(page,results,out,tag);
   else await idle();
 }
 const details=await page.evaluate(()=>({errors:meter.errors,births:meter.births,gpu:[meter.device.adapterInfo?.vendor,meter.device.adapterInfo?.architecture],
   requests:meter.requests,changes:meter.changes}));
 results.errors.push(...details.errors);delete details.errors;Object.assign(results,details);
 if(results.errors.length)throw Error('Browser errors '+JSON.stringify(results.errors.slice(0,2)));
} catch(e){results.failure=String(e);console.error(e,results.errors.slice(0,2));process.exitCode=1}
finally {save(results);await browser.close()}
