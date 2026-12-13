// Test-only probes injected into loopback Vite responses. No production traffic.
import { chromium } from 'playwright';
import { stripTypeScriptTypes } from 'node:module';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
const [side='control',host='http://127.0.0.1:19160',frames='60']=process.argv.slice(2);
if(new URL(host).hostname!=='127.0.0.1')throw Error('Loopback only');
const dir=resolve(import.meta.dirname,'../../.data/checks');
mkdirSync(dir,{recursive:true});
const bundled=side==='dist'||side==='fxPerf';
const save=(name,v)=>writeFileSync(resolve(dir,side+'-'+name+'.json'),JSON.stringify(v,null,2));
const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-webgpu','--ignore-gpu-blocklist','--disable-background-timer-throttling']});
const errors=[],requests=[],logs=[];
try{
  const page=await browser.newPage({viewport:{width:1360,height:820},deviceScaleFactor:1});
  page.on('console',m=>{if(m.type()==='error'||m.type()==='warning'){
    const msg=m.text().slice(0,720);if(m.type()==='error')errors.push(msg);if(logs.length<28)console.log(msg);logs.push(msg);
  }});
  page.on('pageerror',e=>{errors.push(e.stack);console.log(e.stack?.slice(0,700))});
  page.on('response',async r=>{
    const u=new URL(r.url());if(r.status()>=400||u.pathname.startsWith('/api')||u.pathname.startsWith('/models')){
      const rs=[r.status(),u.pathname];requests.push(rs);
      if(r.request().method()==='GET'&&r.ok())try{rs.push(createHash('sha256').update(await r.body()).digest('hex'))}catch{}
    }
  });
  await page.addInitScript(bundled=>{
    const probe=window.probe={ticks:0,actorFrames:0,starts:{},errors:[],frames:[],armed:0,stage:null,api:null};
    probe.guardians=new WeakMap();probe.pets=new WeakMap();
    // Observe the live simulator on both builds. Save creation arguments before
    // the first step and extrema from the already-synchronized pose buffer.
    probe.trackPhysics=(sim,world)=>{
      const records=new Map();
      const pose=handle=>{
        const {pos,rot}=world.getBodyPose(handle);
        return [pos.x,pos.y,pos.z,rot.x,rot.y,rot.z,rot.w];
      };
      for(const method of ['addStaticBox','addDynamicBox','addDynamicSphere','addKinematicCapsule']){
        const add=world[method];
        world[method]=function(...args){
          const handle=add.apply(this,args),initial=pose(handle);
          records.set(handle,{method,handle,raw:world.getRawBodyIndex(handle),args:structuredClone(args),initial,
            min:initial.slice(),max:initial.slice(),prev:initial.slice(),changed:0,lastChange:0});
          return handle;
        };
      }
      const remove=world.removeBody;
      world.removeBody=function(handle){records.delete(handle);return remove.call(this,handle)};
      probe.observe=active=>{
        if(active!==sim||!active.sharedView)return;
        const view=active.sharedView;
        for(const rec of records.values()){
          let moved=false;
          for(let j=0;j<7;j++){
            const v=view[rec.raw*8+j];
            if(!Number.isFinite(v))throw Error('Non-finite Hand pose');
            if(v!==rec.prev[j]){moved=true;rec.prev[j]=v}
            if(v<rec.min[j])rec.min[j]=v;
            if(v>rec.max[j])rec.max[j]=v;
          }
          if(moved){rec.changed++;rec.lastChange=sim.totalSteps}
        }
      };
      probe.physics=()=>{
        const ids=new Map([[sim.ballHandle,'ball'],[sim.bowlHandle,'bowl']]);
        for(const [id,entry] of sim.itemEntries)ids.set(entry.handle,'item:'+id);
        for(const [id,entry] of sim.petKinematics)ids.set(entry.handle,'pet:'+id);
        if(sim.walkerKinematic)ids.set(sim.walkerKinematic.handle,'walker');
        return {island:sim.islandId,backend:world.backend,ready:sim.isReady(),steps:sim.totalSteps,
          bodies:Array.from(records.values(),({prev,...rec})=>({...rec,id:ids.get(rec.handle)??null,pose:pose(rec.handle)}))};
      };
    };
    const write=GPUQueue.prototype.writeBuffer;
    probe.lut=[];
    GPUQueue.prototype.writeBuffer=function(buffer,offset,data,start=0,size){
      if(buffer.label.startsWith('MaterialGrain ')) {
        const unit=data.BYTES_PER_ELEMENT||1;
        probe.lut.push([probe.actorFrames,offset,size===undefined?data.byteLength:size*unit]);
      }
      return write.apply(this,arguments);
    };
    const start=GPUDevice.prototype.createCommandEncoder,finish=GPUCommandEncoder.prototype.finish;
    const captured=new WeakMap();
    const presentations=new WeakMap();
    if(bundled){
      // The optimized build needs no Vite source transforms. Time from acquisition
      // of the one canvas through the last native presentation command.
      const acquire=GPUCanvasContext.prototype.getCurrentTexture;
      GPUCanvasContext.prototype.getCurrentTexture=function(){
        const texture=acquire.call(this);
        probe.open({width:texture.width,height:texture.height});
        return texture;
      };
    }
    GPUDevice.prototype.createCommandEncoder=function(...args){
      const enc=start.apply(this,args);
      if(bundled&&args[0]?.label==='island SeamWorld.frame'){
        presentations.set(enc,this);probe.phase='actors';
      }
      const sample=probe.sample;
      if(sample&&this===probe.device){
        const entry={key:probe.phase,label:args[0]?.label??'',start:probe.q++};
        captured.set(enc,entry);
        enc.beginComputePass({timestampWrites:{querySet:probe.query,beginningOfPassWriteIndex:entry.start}}).end();
      }
      return enc;
    };
    GPUCommandEncoder.prototype.finish=function(...args){
      const entry=captured.get(this);
      if(entry&&probe.sample){
        entry.end=probe.q++;
        this.beginComputePass({timestampWrites:{querySet:probe.query,beginningOfPassWriteIndex:entry.end}}).end();
        probe.sample.push(entry);
      }
      const command=finish.apply(this,args);
      if(presentations.has(this)){
        probe.actorFrames++;probe.close({device:presentations.get(this)});
      }
      return command;
    };
    probe.open=cam=>{
      probe.cam=cam;probe.phase='world';
      if(probe.armed>0)probe.sample=[];
    };
    probe.close=s=>{
      if(probe.device!==s.device){
        probe.device=s.device;
        s.device.addEventListener('uncapturederror',e=>{probe.errors.push(e.error.message);if(probe.errors.length<8)console.error(e.error.message)});
      }
      probe.ticks++;
      if(!probe.sample)return;
      probe.frames.push(probe.sample);probe.sample=null;probe.armed--;
    };
    probe.arm=n=>{
      if(!probe.device.features.has('timestamp-query'))throw Error('No WebGPU timestamps');
      probe.query=probe.device.createQuerySet({type:'timestamp',count:4096});probe.q=0;probe.armed=n;
    };
    probe.checkSeams=async()=>{
      const ref=probe.seams;
      if(!ref)return;
      const d=probe.device,world=ref.world,eye=ref.view.eye;
      const size=eye.ids.size+world.particles.size;
      const dst=d.createBuffer({size,usage:9});
      const e=d.createCommandEncoder();
      e.copyBufferToBuffer(eye.ids,0,dst,0,eye.ids.size);
      e.copyBufferToBuffer(world.particles,0,dst,eye.ids.size,world.particles.size);
      d.queue.submit([e.finish()]);
      const keys=ref.active.slice(),terrain=ref.terrain.size;
      const members=ref.ranges.at(-1);
      await dst.mapAsync(1);
      const mapped=dst.getMappedRange();
      const ids=new Uint32Array(mapped.slice(0,eye.ids.size));
      const p=new Int32Array(mapped.slice(eye.ids.size));
      dst.unmap();dst.destroy();
      let matched=0;
      for(const [i,k] of keys.entries()){
        if(p[32*i]===k%64 && p[32*i+1]===Math.floor(k/(64*48)) &&
           p[32*i+2]===Math.floor(k/64)%48 && p[32*i+3]===1 && ids[k%(64*48)]===i+1)matched++;
      }
      const report={frames:probe.seamFrames,worlds:probe.worlds,terrain,members,active:keys.length,
        matched,occupied:ids.filter(Boolean).length,particles:world.count,draws:probe.draws};
      if(!matched||matched!==keys.length||!probe.draws?.skinned)probe.errors.push('Seam projection '+JSON.stringify(report));
      return report;
    };
    probe.read=async()=>{
      const d=probe.device,size=8*probe.q;
      const dst=d.createBuffer({size,usage:9}),tmp=d.createBuffer({size,usage:516});
      const e=d.createCommandEncoder();e.resolveQuerySet(probe.query,0,probe.q,tmp,0);
      e.copyBufferToBuffer(tmp,0,dst,0,size);d.queue.submit([e.finish()]);
      await dst.mapAsync(1);
      const ts=new BigUint64Array(dst.getMappedRange());
      const records=probe.frames.map(sample=>{
        const v={world:0,actors:0,passes:sample.length};
        for(const x of sample)v[x.key]+=Number(ts[x.end]-ts[x.start]);
        v.total=v.world+v.actors;
        v.span=Number(ts[sample.at(-1).end]-ts[sample[0].start]);
        return v;
      });
      dst.unmap();dst.destroy();tmp.destroy();probe.query.destroy();
      return {records,gpu:[d.adapterInfo.vendor,d.adapterInfo.architecture],dimensions:[probe.cam.width,probe.cam.height]};
    };
    probe.actors=(scene,camera)=>{
      probe.actorFrames++;probe.scene=scene;probe.actorCamera=camera;
    };
    probe.capture=async()=>{
      const {stage,inputs,scene}=probe;
      const arr=v=>v?.toArray?v.toArray():v;
      const hash=async x=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',x)),v=>v.toString(16).padStart(2,'0')).join('');
      const arrays={};
      async function scan(x,key){
        if(ArrayBuffer.isView(x)){arrays[key]=[x.byteLength,await hash(x)];return;}
        if(!x||typeof x!=='object')return;
        for(const k of Object.keys(x))await scan(x[k],key+'.'+k);
      }
      const a={ticks:probe.ticks,actors:probe.actorFrames,stats:stage.stats,cam:probe.cam,
        inputs:{homes:inputs.homes.map(h=>[h.id,h.x,h.z,h.place]),bridges:inputs.bridges.map(b=>[b.from.id,b.to.id,b.from.x,b.from.z,b.to.x,b.to.z]),
        terrain:inputs.terrain,tiles:inputs.tiles,blocks:inputs.blocks,tree:inputs.treeAt,items:inputs.decorItems,flags:inputs.decorFlags,flag:inputs.flag},
        tlas:stage.scene.instances.map(x=>[x.blasId,x.tx,x.ty,x.tz,x.scaleQ10??1024,...x.rotQ14,x.matId,x.instanceId,x.flags,x.invScaleQ14??null]),
        seams:await probe.checkSeams(),physics:probe.physics?.(),guardians:[],pets:[],walker:probe.walker??null,
        decor:[],roots:[],nodes:[],objects:0,visible:0,mesh:0,skinned:0,starts:probe.starts,arrays};
      scene.updateMatrixWorld(true);
      function visit(o,path,parentVisible){
        const visible=o.visible&&parentVisible;
        a.objects++;if(visible)a.visible++;
        if(o.isMesh)a.mesh++;if(o.isSkinnedMesh)a.skinned++;
        const p=o.__r3f?.props;
        if(probe.guardians.has(o))a.guardians.push({path:path.join('/'),...probe.guardians.get(o),matrix:[...o.matrixWorld.elements]});
        if(probe.pets.has(o))a.pets.push({path:path.join('/'),...probe.pets.get(o)});
        if(o.userData?.decorId)a.decor.push([o.userData.decorId,...o.matrixWorld.elements]);
        if(p){
          const data=[o.type,o.name,p.userData?.decorId??null,arr(p.position)??null,arr(p.rotation)??null,arr(p.quaternion)??null,arr(p.scale)??null];
          a.nodes.push(data);
        }
        if(o.isSkinnedMesh||o.userData?.moving||path.length<=2||o.userData?.decorId){
          a.roots.push([path.join('/'),o.type,o.name,Object.keys(o.userData??{}),...o.matrixWorld.elements]);
        }
        o.children.forEach((c,i)=>visit(c,path.concat(i),visible));
      }
      visit(scene,[],true);
      await scan(stage.scene.blasBuffers,'blas');await scan(stage.scene.meshletWords,'meshlets');
      await scan(stage.scene.shore,'shore');await scan(stage.scene.atlas,'atlas');
      return a;
    };
  },bundled);
  await page.route('**/*',async r=>{
    const url=new URL(r.request().url());
    if(!['127.0.0.1','localhost'].includes(url.hostname)&&url.protocol.startsWith('http'))return r.abort();
    if(side==='grn1' && /^\/gltf\/[\w.\-/]+\.grain$/.test(url.pathname) && !url.pathname.includes('..')) {
      return r.fulfill({path:resolve(dir,'../grn1/public',url.pathname.slice(1)),contentType:'application/octet-stream'});
    }
    if(side==='grn1' && /^\/src\/grain\/assets\/(gpu|binary|index)\.ts$/.test(url.pathname)){
      const name=url.pathname.split('/').pop();
      let source=readFileSync(resolve(dir,'../grn1/assets',name),'utf8');
      if (name==='binary.ts') source+=`
        GrainAsset.prototype.joint=function(k,i,j){const p=this.primitives[k];return (new Uint32Array(this.buffer)[p.offset+p.stride*i+4]>>>(j*8))&255;};
        GrainAsset.prototype.weight=function(k,i,j){const p=this.primitives[k];return ((new Uint32Array(this.buffer)[p.offset+p.stride*i+5]>>>(j*8))&255)/255;};
        export const needsDictionary=()=>false;`;
      return r.fulfill({body:stripTypeScriptTypes(source,{mode:'transform'}),contentType:'application/javascript'});
    }
    if(!url.pathname.match(/\/saju\/scene\/(Stage|ActorLayer|Walkers|CareGarden|Guardian|sajuPhysics|islandSeams|worldModelPass|seamActorGeometry)\.tsx?$/))return r.continue();
    const response=await r.fetch();
    let text=await response.text();
    if(side==='grn1' && url.pathname.endsWith('/seamActorGeometry.ts'))text=text
      .replace(/integer:\s*!!packed/,'integer:false');
    if(url.pathname.endsWith('/Stage.tsx')){
      text=text.replace('initialScene = initialBuilt.scene;', 'initialScene = initialBuilt.scene;window.probe.stage=initialBuilt;window.probe.inputs=sceneInputsRef.current;')
      .replace('engine.setCustomScene(built.scene);','window.probe.stage=built;window.probe.inputs=sceneInputsRef.current;engine.setCustomScene(built.scene);')
      .replace(/onFrame: \(cam\) => \{/,'$&window.probe.open(cam);')
      .replace('modelFrame.current?.(surface);','window.probe.phase="actors";modelFrame.current?.(surface);window.probe.close(surface);')
      .replace('sceneInputsRef.current = sceneInputs;', '$&window.probe.inputs=sceneInputs;');
    }
    if(url.pathname.endsWith('/islandSeams.ts'))text=text
      .replace('this.world = new SeamWorld(', 'window.probe.worlds=(window.probe.worlds??0)+1;$&')
      .replace('this.world.frame(encoder,', 'window.probe.seams=this;window.probe.seamFrames=(window.probe.seamFrames??0)+1;$&');
    if((side.startsWith('rewind')||side==='tune') && url.pathname.endsWith('/worldModelPass.ts'))text=text
      .replace('visual.update(scene);', '$&window.probe.time=timeWorld;window.probe.visual=visual;window.probe.field=field;window.probe.clip=clip;if(window.probe.armed>0&&timeWorld.held){timeWorld.scrub(window.probe.armed%120<60?1:-1);(window.probe.ages??=[]).push(timeWorld.age);}');
    if(url.pathname.endsWith('/worldModelPass.ts'))text=text
      .replace('actors.color(layer, draws, camera);', '$&window.probe.draws={all:draws.length,skinned:draws.filter(d=>d.object.isSkinnedMesh&&!d.shadowOnly).length};');
    if(url.pathname.endsWith('/ActorLayer.tsx'))text=text.replace(/state\.advance\([^;]+;/,'$&window.probe.actors(state.scene,state.camera);');
    if(url.pathname.endsWith('/sajuPhysics.ts'))text=text
      .replace('this.world = booted.world;', '$&window.probe.trackPhysics(this, this.world);')
      .replace('this.frames += 1;', '$&window.probe.observe(this);');
    if(url.pathname.endsWith('/Guardian.tsx'))text=text
      .replace('if (!rig) return undefined;', 'if(root.current)window.probe.guardians.set(root.current,{dog:guardian.dog,position:[...position],facing,height:DOG_HEIGHT,scale:root.current.scale.toArray()});$&');
    if(url.pathname.endsWith('/Walkers.tsx'))text=text
      .replace(/const mine = useRef\([^;]+;/, '$&window.probe.walker??={own,start:[...start],facing:mine.current.facing};')
      .replace('holder.rotation.y = me.facing;', '$&window.probe.starts.walker??=[...me.position,me.facing,...holder.scale.toArray()];')
      .replace('holder.rotation.y = at.facing;', '$&window.probe.starts["walker-"+id]??=[...holder.position.toArray(),at.facing,...holder.scale.toArray()];');
    if(url.pathname.endsWith('/CareGarden.tsx'))text=text
      .replace(/const sp = spawnSpotForIndex\([^;]+;/, '$&window.probe.starts["pet-"+idx]??=[...sp];')
      .replace('g.rotation.set(0, roam.current.yaw, 0);', '$&window.probe.pets.set(g,{id:pet.id,index:petIndex,position:g.position.toArray(),facing:roam.current.yaw,scale:g.scale.toArray(),targetHeight});');
    await r.fulfill({response,body:text});
  });
  await page.goto(host+'/@ydh2244',{waitUntil:'domcontentloaded',timeout:65000});
  const wait=async fn=>page.waitForFunction(fn,undefined,{timeout:120000});
  if(bundled)await wait(()=>window.probe.actorFrames>30);
  else await wait(()=>window.probe.actorFrames>14&&window.probe.stage&&window.probe.scene);
  await page.waitForTimeout(3800);
  const snap=async label=>{
    const v=await page.evaluate(()=>window.probe.capture());
    console.log(label,v.actors,v.stats,v.decor.length,v.tlas.length,v.objects,v.mesh,v.skinned,v.starts);
    save(label,v);
  };
  if(!bundled)await snap('initial');
  if(side==='tune') await (await import('./tune.mjs')).exercise(page,side,dir,save);
  if(side.startsWith('rewind')) await (await import('./rewind.mjs')).exercise(page,side,dir,save);
  if(side==='fxPerf'){
    await page.getByTestId('rewind-toggle').click();
    await page.getByTestId('effect-snow').click();
    await page.getByTestId('effect-blast').click();
  }
  await page.screenshot({path:resolve(dir,side+'.png')});
  await page.evaluate(n=>window.probe.arm(n),+frames);
  if(side==='fxPerf'){
    for(let f=60;f<+frames;f+=60){
      await page.waitForFunction(n=>window.probe.armed<=n,+frames-f);
      await page.getByTestId('effect-blast').click();
    }
  }
  await wait(()=>window.probe.armed===0);
  const stats=await page.evaluate(()=>window.probe.read());
  for(const key of ['world','actors','total','span']){
    const order=stats.records.map(v=>v[key]).sort((a,b)=>a-b);
    stats[key]=[.5,.95,1].map(q=>order[Math.ceil(order.length*q)-1]/1e6);
  }
  if(side.startsWith('rewind')) {
    const ages=await page.evaluate(()=>window.probe.ages);
    const memory=await page.evaluate(()=>window.probe.time.memory());
    save('scrub',{ages,memory});
    if(!ages || ages.length!==+frames || new Set(ages).size<Math.min(20,+frames)) throw Error('Expected active scrubbing');
  }
  stats.browser=browser.version();
  save('gpu',stats);
  console.log(stats.gpu,stats.dimensions,stats.total,stats.span);
  if(!bundled)await snap('idle');
  else if(side==='dist'){
    if(stats.records.length!==+frames||stats.records.some(v=>!(v.actors>0&&v.world>0&&v.span>0)))throw Error('Missing GPU timings');
    for(let i=0;i<9;i++)await page.locator('button[aria-label="확대"]').first().click();
    await page.waitForTimeout(1800);
    await page.screenshot({path:resolve(dir,'dist-zoom.png')});
    const before=await page.evaluate(()=>window.probe.actorFrames);
    await page.setViewportSize({width:1230,height:790});
    await page.waitForFunction(n=>window.probe.actorFrames>n+50&&window.probe.cam.width===1230,before,{timeout:50000});
    await page.screenshot({path:resolve(dir,'dist-resize.png')});
  }
  if(side==='candidate'){
    const proof=await page.evaluate(()=>window.probe.checkSeams());
    if(!proof)throw Error('SeamWorld instrumentation missing');
    console.log('SeamWorld',proof);
  }
  const canvases=await page.locator('canvas').count();
  console.log('canvas',canvases);if(canvases!==1)throw Error('Canvas count '+canvases);
  errors.push(...await page.evaluate(()=>window.probe.errors));
  if(errors.length)throw Error(errors[0]);
}finally{
  save('trace',{requests,errors,logs});
  await browser.close();
}
