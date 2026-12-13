// Standalone observer for the real island renderer. Install before navigation
// with context.addInitScript(observeSand), then await beachProof(page, out)
// outside the timed windows. The only GPU work added is two sets of copies.
import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';

export function observeSand(){
  if (window!==top || !window.GPUDevice) return;
  const labels=new Map([
    ['Sand position, radius, velocity, saturation by ID','state'],
    ['Beach step','clock'],
    ['Visible beach grains','command'],
    ['Visible beach IDs','visible'],
  ]);
  const create=GPUDevice.prototype.createBuffer;
  const bank={};
  function inspect(descriptor){
    const buffer=create.apply(this,arguments);
    const key=labels.get(descriptor.label);
    if(key){bank[key]=buffer;bank.device=this;}
    return buffer;
  }
  GPUDevice.prototype.createBuffer=inspect;
  window.__islandSand={bank,detach(){
    if(GPUDevice.prototype.createBuffer===inspect)GPUDevice.prototype.createBuffer=create;
  }};
}

async function measure(){
  const observer=window.__islandSand;
  const b=window.__coastBench;
  if(!observer||!b)throw Error('Missing observeSand or coast observer');
  const {state,clock,command,visible,device}=observer.bank;
  const count=1048576,bytes=count*32,listBytes=count*4;
  if(state?.size!==bytes||command?.size!==16||visible?.size!==listBytes||clock?.size!==16)
    throw Error('Beach storage not ready or invalid layout');
  for(const buf of [state,command,visible])if(!(buf.usage&GPUBufferUsage.COPY_SRC))throw Error('Not readable: '+buf.label);
  const previous={shot:b.shot,pause:b.pause,seek:b.seek};
  const write=GPUQueue.prototype.writeBuffer,submit=GPUQueue.prototype.submit;
  const begin=GPUCommandEncoder.prototype.beginComputePass,finish=GPUCommandEncoder.prototype.finish;
  const tagged=new WeakMap(),copies=new WeakMap(),saved=[];
  let stamp=null,timer,warm=0,steps=0,seconds=0;
  try{
    const finished=new Promise((accept,reject)=>{
      timer=setTimeout(()=>reject(Error('No two completed sand dispatches 25 physical ticks apart')),60000);
      GPUQueue.prototype.writeBuffer=function(buffer,offset,data){
        const value=write.apply(this,arguments);
        if(buffer===clock&&offset===0){
          const f=new Float32Array(data.buffer??data,data.byteOffset??0,4);
          stamp={tick:Math.round(f[1]*60),dt:f[0],reset:!!f[2]};
        }
        return value;
      };
      GPUCommandEncoder.prototype.beginComputePass=function(descriptor){
        const pass=begin.apply(this,arguments);
        if(descriptor?.label==='Beach motion and visibility'&&stamp&&b.shot==='sand')tagged.set(this,stamp);
        return pass;
      };
      GPUCommandEncoder.prototype.finish=function(){
        const sample=tagged.get(this);
        let shot;
        if(sample&&saved.length<2&&++warm>=4&&sample.dt>0&&!sample.reset){
          if(saved.length){steps++;seconds+=sample.dt;}
          if(!saved.length||sample.tick-saved[0].tick>=25){
            const buffer=device.createBuffer({label:'Readback of submitted beach state',size:bytes+listBytes+16,
              usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST});
            this.copyBufferToBuffer(state,0,buffer,0,bytes);
            this.copyBufferToBuffer(command,0,buffer,bytes,16);
            this.copyBufferToBuffer(visible,0,buffer,bytes+16,listBytes);
            shot={buffer,tick:sample.tick};
            saved.push(shot);
          }
        }else if(sample?.reset&&saved.length)reject(Error('Beach reset between captures'));
        const result=finish.apply(this,arguments);
        if(shot)copies.set(result,shot);
        return result;
      };
      GPUQueue.prototype.submit=function(buffers){
        const batch=Array.isArray(buffers)?buffers:Array.from(buffers);
        const result=submit.call(this,batch);
        for(const entry of batch){
          const sample=copies.get(entry);
          if(sample&&sample===saved[1])accept();
        }
        return result;
      };
      b.pause=false;b.seek=undefined;b.shot='sand';
    });
    try{await finished;}finally{
      clearTimeout(timer);
      GPUQueue.prototype.writeBuffer=write;GPUQueue.prototype.submit=submit;
      GPUCommandEncoder.prototype.beginComputePass=begin;GPUCommandEncoder.prototype.finish=finish;
      Object.assign(b,previous);observer.detach();
    }
    await Promise.all(saved.map(s=>s.buffer.mapAsync(GPUMapMode.READ)));
    const samples=saved.map(({buffer,tick})=>{
      const data=buffer.getMappedRange();
      return {tick,f:new Float32Array(data,0,count*8),u:new Uint32Array(data,0,count*8),
        args:new Uint32Array(data,bytes,4),ids:new Uint32Array(data,bytes+16,count)};
    });
    // Check exact float bit patterns with an open-addressed typed table.
    // Hash collisions are resolved by comparing the actual components.
    const table=new Uint32Array(count*2),mask=table.length-1;
    const mix=x=>{x=Math.imul(x^(x>>>16),0x7feb352d);return (x^(x>>>15))&mask;};
    const digest=async data=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),
      v=>v.toString(16).padStart(2,'0')).join('');
    async function inspect({tick,f,u,args,ids}){
      let finite=0,distinctXYZ=0,distinctWetness=0,dry=0,wet=0,moving=0,invalid=0;
      let minX=Infinity,maxX=-Infinity,minY=Infinity,maxY=-Infinity,minZ=Infinity,maxZ=-Infinity;
      let minR=Infinity,maxR=-Infinity,minW=Infinity,maxW=-Infinity;
      table.fill(0);
      for(let k=0;k<f.length;k+=8){
        const x=f[k],y=f[k+1],z=f[k+2],r=f[k+3],vx=f[k+4],vy=f[k+5],vz=f[k+6],w=f[k+7];
        if(!Number.isFinite(x+y+z+r+vx+vy+vz+w))continue;
        finite++;
        if(r<=0||w<0||w>1)invalid++;
        minX=Math.min(minX,x);maxX=Math.max(maxX,x);
        minY=Math.min(minY,y);maxY=Math.max(maxY,y);
        minZ=Math.min(minZ,z);maxZ=Math.max(maxZ,z);
        minR=Math.min(minR,r);maxR=Math.max(maxR,r);
        minW=Math.min(minW,w);maxW=Math.max(maxW,w);
        if(w<=.05)dry++;
        if(w>=.95)wet++;
        if(vx!==0||vy!==0||vz!==0)moving++;
        let slot=mix(Math.imul(x===0?0:u[k],0x9e3779b1)^Math.imul(y===0?0:u[k+1],0x85ebca6b)^(z===0?0:u[k+2]));
        while(table[slot]){
          const other=table[slot]-1;
          if(x===f[other]&&y===f[other+1]&&z===f[other+2])break;
          slot=(slot+1)&mask;
        }
        if(!table[slot]){table[slot]=k+1;distinctXYZ++;}
      }
      table.fill(0);
      for(let k=7;k<f.length;k+=8){
        const v=f[k]===0?0:u[k];
        let slot=mix(v);
        while(table[slot]&&table[slot]!==v+1)slot=(slot+1)&mask;
        if(!table[slot]){table[slot]=v+1;distinctWetness++;}
      }
      const n=args[1];
      if(n>count)throw Error('Draw overflow');
      let ordered=0;
      for(let i=0;i<n;i++)if(ids[i]<count&&(i===0||ids[i]>ids[i-1]))ordered++;
      return {tick,stateBytes:f.byteLength,stateSHA256:await digest(u),finite,distinctXYZ,distinctWetness,
        invalid,dryAtMost005:dry,wetAtLeast095:wet,intermediate:count-dry-wet,moving,
        minXYZ:[minX,minY,minZ],maxXYZ:[maxX,maxY,maxZ],radiusMetres:[minR,maxR],saturation:[minW,maxW],
        indirect:Array.from(args),submittedInstances:n,orderedVisibleIDs:ordered,visibleSHA256:await digest(ids.subarray(0,n))};
    }
    const first=await inspect(samples[0]),last=await inspect(samples[1]);
    const a=samples[0].f,c=samples[1].f;
    let moved=0,velocityChanged=0,saturationChanged=0,radiusChanged=0,maxD2=0,sumD2=0,movedByDiameter=0,maxID=0;
    for(let i=0;i<count;i++){
      const k=i*8,dx=c[k]-a[k],dy=c[k+1]-a[k+1],dz=c[k+2]-a[k+2];
      const d2=dx*dx+dy*dy+dz*dz;
      if(d2>0)moved++;
      if(d2>=4*a[k+3]*a[k+3])movedByDiameter++;
      if(d2>maxD2){maxD2=d2;maxID=i;}
      sumD2+=d2;
      if(c[k+3]!==a[k+3])radiusChanged++;
      if(c[k+4]!==a[k+4]||c[k+5]!==a[k+5]||c[k+6]!==a[k+6])velocityChanged++;
      if(c[k+7]!==a[k+7])saturationChanged++;
    }
    const trace=[0,count>>1,count-1,maxID].map(id=>({id,
      before:Array.from(a.subarray(id*8,id*8+8)),after:Array.from(c.subarray(id*8,id*8+8))}));
    return {count,shot:'sand',layout:['x','y','z','radius','vx','vy','vz','saturation'],
      ticks:last.tick-first.tick,steps,seconds,first,last,moved,movedByDiameter,velocityChanged,saturationChanged,radiusChanged,
      displacementMetres:{max:Math.sqrt(maxD2),rms:Math.sqrt(sumD2/count)},trace};
  }finally{
    for(const {buffer} of saved){
      if(buffer.mapState==='mapped')buffer.unmap();
      buffer.destroy();
    }
  }
}

export async function beachProof(page,out){
  const file=join(out,'beach-proof.json');
  const report={ok:false};
  try{
    Object.assign(report,await page.evaluate(measure));
    assert.equal(report.count,1048576);
    for(const s of [report.first,report.last]){
      assert.equal(s.stateBytes,33554432);
      assert.equal(s.finite,report.count);
      assert.equal(s.invalid,0);
      assert.equal(s.distinctXYZ,report.count,'Not all grain centres are distinct at '+s.tick);
      assert(s.distinctWetness>1&&s.wetAtLeast095>0&&s.dryAtMost005>0,'Missing wet or dry sand');
      assert.deepEqual(s.indirect,[4,s.submittedInstances,0,0]);
      assert(s.submittedInstances>0&&s.submittedInstances<=report.count,'No projected grains');
      assert.equal(s.orderedVisibleIDs,s.submittedInstances);
    }
    assert(report.ticks>=25&&report.steps>0&&report.seconds>0);
    assert.notEqual(report.first.stateSHA256,report.last.stateSHA256);
    assert.equal(report.radiusChanged,0,'Grain radii changed at the same IDs');
    assert(report.moved>0&&report.velocityChanged>0&&report.saturationChanged>0,'No physical changes');
    report.ok=true;
    console.log('PASS beach',report.count,'IDs',report.ticks,'ticks',report.moved,'moved',
      report.saturationChanged,'wetness changes',report.last.submittedInstances,'submitted');
    return report;
  }catch(e){report.error=String(e.stack??e);throw e;}
  finally{writeFileSync(file,JSON.stringify(report,null,2)+'\n');}
}
