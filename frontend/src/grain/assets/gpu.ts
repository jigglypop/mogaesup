import { type GrainAsset, type GrainMaterial, PRIM_WORDS } from './binary.ts';
import { dotQ } from './motion.ts';
import { quotient } from './seam.ts';

export type GrainBlend={clip:string|number;tick:number;loop?:boolean;weightQ10:number};
export type GrainOverrides=ReadonlyMap<number,readonly number[]>;
export type GrainDraw={vertex:GPUBuffer;index:GPUBuffer;first:number;count:number;material:GrainMaterial;matId:number;skinned:boolean};


// Upload only primitive metadata and packed geometry. The GPU expands 96-index
// chunks once, then derives the normals from the live deformed triangles.
const kernel=/* wgsl */ `
struct Params { row:u32, first:u32, morph:u32 }
struct Vertex {
  x:i32, y:i32, z:i32, nx:atomic<i32>, ny:atomic<i32>, nz:atomic<i32>,
  u:i32, v:i32, r:i32, g:i32, b:i32, a:i32,
}
@group(0) @binding(0) var<storage, read> src:array<u32>;
@group(0) @binding(1) var<uniform> args:Params;
@group(0) @binding(2) var<storage, read_write> dst:array<Vertex>;
@group(0) @binding(3) var<storage, read> pose:array<i32>;
@group(0) @binding(4) var<storage, read_write> indices:array<u32>;
@group(0) @binding(5) var<storage, read> morph:array<i32>;

fn byteAt(p:u32)->u32 {return (src[p>>2u]>>((p&3u)*8u))&255u;}
fn at(i:u32)->u32 {return src[args.row+i];}
@compute @workgroup_size(64)
fn unpack(@builtin(global_invocation_id) id:vec3u) {
  let start=id.x*96u;
  if(start>=at(1u)){return;}
  var p=at(0u)+src[(at(20u)>>2u)+id.x];
  var prior=0u;
  for(var i=start;i<min(start+96u,at(1u));i++){
    var word=0u;
    for(var shift=0u;shift<35u;shift+=7u){
      let v=byteAt(p);p++;
      word|=(v&127u)<<shift;
      if(v<128u){break;}
    }
    prior+=(word>>1u)^(0u-(word&1u));
    indices[args.first+i]=prior;
  }
}
fn product(a:vec3i,b:i32)->vec3i {
  let ah=a>>vec3u(10);let bh=b>>10u;
  let al=a&vec3i(1023);let bl=b&1023;
  let mid=ah*bl+al*bh+((al*bl)>>vec3u(10));
  return ah*bh+((mid+vec3i(512))>>vec3u(10));
}
fn apply(slot:u32,p:vec3i)->vec3i {
  let i=slot*12u;
  return product(vec3i(pose[i],pose[i+3u],pose[i+6u]),p.x)
    +product(vec3i(pose[i+1u],pose[i+4u],pose[i+7u]),p.y)
    +product(vec3i(pose[i+2u],pose[i+5u],pose[i+8u]),p.z)
    +vec3i(pose[i+9u],pose[i+10u],pose[i+11u]);
}
fn expand(axis:u32,v:u32,cap:u32)->i32 {
  let span=at(15u+axis);
  return i32(at(12u+axis)+(span/cap)*v+((span%cap)*v+(cap>>1u))/cap);
}
fn position(i:u32)->vec3i {return vec3i(dst[i].x,dst[i].y,dst[i].z);}
@compute @workgroup_size(128)
fn deform(@builtin(global_invocation_id) id:vec3u){
  let i=id.x;
  if(i>=at(3u)){return;}
  let base=(at(2u)>>2u)+i*2u;
  let a=src[base];let b=src[base+1u];
  var p=vec3i(expand(0u,a&2047u,2047u),expand(1u,(a>>11u)&2047u,2047u),expand(2u,a>>22u,1023u));
  if(args.morph!=0u){p+=vec3i(morph[3u*i],morph[3u*i+1u],morph[3u*i+2u]);}
  let first=at(8u);
  let mainJoint=select(0u,(b>>22u)&63u,(at(6u)&1u)!=0u);
  var xyz=apply(first+mainJoint,p);
  if((b&0x20000000u)!=0u){
    let s=src[(at(19u)>>2u)+i];
    let w=vec3i(i32((s>>18u)&31u),i32((s>>23u)&31u),i32(s>>28u));
    let rest=64-w.x-w.y-w.z;
    var upper=(xyz>>vec3u(6))*rest;
    var lower=(xyz&vec3i(63))*rest;
    for(var k=0u;k<3u;k++){
      if(w[k]==0){continue;}
      let other=apply(first+((s>>(k*6u))&63u),p);
      upper+=(other>>vec3u(6))*w[k];
      lower+=(other&vec3i(63))*w[k];
    }
    xyz=upper+((lower+vec3i(32))>>vec3u(6));
  }
  dst[i].x=xyz.x;dst[i].y=xyz.y;dst[i].z=xyz.z;
  atomicStore(&dst[i].nx,0);atomicStore(&dst[i].ny,0);atomicStore(&dst[i].nz,0);
  var uv=vec2i(0);
  if((b&0x10000000u)!=0u){
    let k=at(18u)+3u*i;
    let t=byteAt(k)|(byteAt(k+1u)<<8u)|(byteAt(k+2u)<<16u);
    let xy=vec2i(i32(t&4095u),i32(t>>12u));
    uv=xy*256+(xy*256+vec2i(2047))/vec2i(4095);
  }
  dst[i].u=uv.x;dst[i].v=uv.y;
  let rgb=vec3i(i32((b>>11u)&31u),i32((b>>5u)&63u),i32(b&31u));
  let c=(rgb*1048576+vec3i(15,31,15))/vec3i(31,63,31);
  dst[i].r=c.r;dst[i].g=c.g;dst[i].b=c.b;dst[i].a=1048576;
}
fn magnitude(a:vec3i)->u32 {
  let v=vec3u(abs(a));return max(v.x,max(v.y,v.z));
}
fn addNormal(i:u32,n:vec3i){
  atomicAdd(&dst[i].nx,n.x);atomicAdd(&dst[i].ny,n.y);atomicAdd(&dst[i].nz,n.z);
}
@compute @workgroup_size(128)
fn faces(@builtin(global_invocation_id) id:vec3u){
  let t=id.x*3u;
  if(t>=at(1u)){return;}
  let k=args.first+t;
  let a=indices[k];let b=indices[k+1u];let c=indices[k+2u];
  let o=position(a);let u=position(b)-o;let v=position(c)-o;
  let s=vec3u(u32(max(0,18-i32(countLeadingZeros(max(magnitude(u),magnitude(v)))))));
  let x=u>>s;let y=v>>s;
  let crossQ=x.yzx*y.zxy-x.zxy*y.yzx;
  let largest=magnitude(crossQ);
  if(largest==0u){return;}
  let n=crossQ/i32(max(1u,largest>>13u));
  addNormal(a,n);addNormal(b,n);addNormal(c,n);
}
fn root(n:u32)->u32{
  var r=0u;var x=n;
  for(var bit=0x40000000u;bit!=0u;bit>>=2u){
    let take=x>=r+bit;
    x-=select(0u,r+bit,take);
    r=(r>>1u)+select(0u,bit,take);
  }
  return r;
}

@compute @workgroup_size(128)
fn finish(@builtin(global_invocation_id) id:vec3u){
  let i=id.x;
  if(i>=at(3u)){return;}
  let n=vec3i(atomicLoad(&dst[i].nx),atomicLoad(&dst[i].ny),atomicLoad(&dst[i].nz));
  let shift=vec3u(u32(max(0,18-i32(countLeadingZeros(magnitude(n))))));
  let v=n>>shift;
  let len=max(1,i32(root(u32(dot(v,v)))));
  let scaled=v*1024;
  let norm=(scaled/vec3i(len))*1024+((scaled%vec3i(len))*1024)/vec3i(len);
  atomicStore(&dst[i].nx,norm.x);atomicStore(&dst[i].ny,norm.y);atomicStore(&dst[i].nz,norm.z);

}`;

type Programs = { layout: GPUBindGroupLayout; passes: GPUComputePipeline[] };
const programs=new WeakMap<GPUDevice,Programs>();
function getPrograms(device:GPUDevice) {
  let result=programs.get(device);
  if(!result){
    const module=device.createShaderModule({label:'GRN2 integer topology Q20',code:kernel});
    const layout=device.createBindGroupLayout({entries:([ 'read-only-storage','uniform','storage','read-only-storage','storage','read-only-storage' ] as GPUBufferBindingType[])
      .map((type,binding)=>({binding,visibility:4,buffer:{type}}))});
    const full=device.createPipelineLayout({bindGroupLayouts:[layout]});
    const passes=['unpack','deform','faces','finish'].map(entryPoint=>
      device.createComputePipeline({label:'GRN2 '+entryPoint,layout:full,compute:{module,entryPoint}}));
    programs.set(device,result={layout,passes});
  }
  return result;
}

// queue.writeBuffer snapshots the specified range before returning. No
// asynchronous work runs while staging is borrowed.
let staging=new Int32Array(256);
function reserve(words:number) {
  if(words>staging.length)staging=new Int32Array(Math.max(words,staging.length*2));
  return staging;
}
type Shared={source:GPUBuffer;index:GPUBuffer;count:number;ready:Uint8Array};
const shared=new WeakMap<GPUDevice,WeakMap<GrainAsset,Shared>>();
function upload(device:GPUDevice,asset:GrainAsset){
  let table=shared.get(device);
  if(!table)shared.set(device,table=new WeakMap());
  let data=table.get(asset);
  if(!data){
    const count=asset.primitives.length*PRIM_WORDS;
    const header=reserve(count);
    const start=asset.geometryHeader(header);
    const length=asset.geometryEnd-start;
    const source=device.createBuffer({label:'GRN2 packed model',size:count*4+length,usage:0x88});
    device.queue.writeBuffer(source,0,header,0,count);
    device.queue.writeBuffer(source,count*4,asset.buffer,start,length);
    asset.releaseSource(header);
    const index=device.createBuffer({label:'GRN2 triangle topology',size:asset.indexCount*4,usage:0x94});
    table.set(asset,data={source,index,count:0,ready:new Uint8Array(asset.primitives.length)});
  }
  data.count++;
  return data;
}

type Job={programs:Programs;groups:GPUBindGroup[];asset:GrainAsset;data:Shared;firstPart:number;initialized:boolean};
function dispatch(pass:GPUComputePassEncoder, job:Job, stage:number){
  const {asset,groups}=job;
  for(let i=0;i<groups.length;i++){
    const part=job.firstPart+i;
    const p=asset.primitives[part]!;
    if(stage===0) {
      if(job.data.ready[part])continue;
      job.data.ready[part]=1;
    }
    pass.setBindGroup(0,groups[i]!);
    const work=stage===0?quotient(p.indexCount+6143,6144)
      :stage===2?quotient(p.indexCount+383,384):(p.vertexCount+127)>>>7;
    pass.dispatchWorkgroups(work);
  }
  if(stage===0)job.initialized=true;
}

// Submit one stage across all compatible actors before switching pipelines.
// No scene-wide geometry repack, no command queue synchronization.
export class GrainBatch {
  private jobs: Job[]=[];
  enqueue(job:Job){this.jobs.push(job);}
  flush(encoder:GPUCommandEncoder){
    if(!this.jobs.length)return;
    const pass=encoder.beginComputePass({label:'GRN2 batched integer seam and topology'});
    for(let stage=0;stage<4;stage++){
      let active:GPUComputePipeline|undefined;
      for(const job of this.jobs){
        if(stage===0&&job.initialized)continue;
        const kernel=job.programs.passes[stage]!;
        if(active!==kernel){active=kernel;pass.setPipeline(kernel);}
        dispatch(pass,job,stage);
      }
    }
    this.jobs.length=0;
    pass.end();
  }
}

export class GrainInstance {
  private readonly job:Job;
  private readonly data:Shared;
  private readonly programs:Programs;
  private readonly draws:GrainDraw[];
  private readonly groups:GPUBindGroup[];
  private readonly uniforms:GPUBuffer;
  private readonly palette:GPUBuffer;
  private readonly morphs:GPUBuffer[]=[];
  private lastKey=-1;
  private disposed=false;

  constructor(private readonly device:GPUDevice,readonly asset:GrainAsset,part?:number){
    if(part!==undefined&&!asset.primitives[part])throw RangeError('Invalid GRN2 part');
    const firstPart=part??0;
    const parts=part===undefined?asset.primitives:[asset.primitives[part]!];
    this.programs=getPrograms(device);
    this.data=upload(device,asset);
    const step=Math.max(4,device.limits.minUniformBufferOffsetAlignment>>>2);
    const words=step*(parts.length-1)+4;
    const params=reserve(words);
    params.fill(0,0,words);
    this.uniforms=device.createBuffer({label:'GRN2 draw ranges',size:words*4,usage:0x48});
    this.palette=device.createBuffer({label:'GRN2 integrated pose',size:asset.slots*48,usage:0x88});
    this.groups=[];
    this.draws=parts.map((p,i)=>{
      const vertex=device.createBuffer({label:'GRN2 surface vertices',size:p.vertexCount*48,usage:0xa4});
      params[i*step]=PRIM_WORDS*(firstPart+i);
      params[i*step+1]=p.first;
      params[i*step+2]=Number(!!p.morphs.length);
      const morph=device.createBuffer({label:'GRN2 morph deltas',size:p.morphs.length?p.vertexCount*12:4,usage:0x88});
      this.morphs.push(morph);
      this.groups.push(device.createBindGroup({layout:this.programs.layout,entries:[
        {binding:0,resource:{buffer:this.data.source}},
        {binding:1,resource:{buffer:this.uniforms,offset:step*i*4,size:16}},
        {binding:2,resource:{buffer:vertex}},
        {binding:3,resource:{buffer:this.palette}},
        {binding:4,resource:{buffer:this.data.index}},
        {binding:5,resource:{buffer:morph}},
      ]}));
      return {vertex,index:this.data.index,first:p.first,count:p.indexCount,
        material:asset.materials[p.material]!,matId:p.matId,skinned:p.skinned};
    });
    this.job={programs:this.programs,asset,data:this.data,groups:this.groups,firstPart,initialized:false};
    device.queue.writeBuffer(this.uniforms,0,params,0,words);
  }

  encode(encoder:GPUCommandEncoder,clip:string|number='idle',tick=0,loop=true,
         overrides?:GrainOverrides,blend?:GrainBlend,batch?:GrainBatch):readonly GrainDraw[]{
    if(this.disposed)throw Error('Disposed GrainInstance');
    const key=this.asset.frame(clip,tick,loop);
    const mix=blend?Math.max(0,Math.min(1024,blend.weightQ10|0)):0;
    const custom=!!overrides?.size;
    if(this.lastKey===key&&!mix&&!custom)return this.draws;
    this.lastKey=mix||custom?-1:key;
    const pose=this.asset.integrate(key);
    for(let i=0;i<this.morphs.length;i++){
      const p=this.asset.primitives[this.job.firstPart+i]!;
      if(!p.morphs.length)continue;
      const values=this.asset.morphWeights(p.node)!;
      const length=p.vertexCount*3;
      const deltas=reserve(length);
      deltas.fill(0,0,length);
      for(const [k,m] of p.morphs.entries()){
        const weight=values[k]!;
        if(!weight)continue;
        for(let j=0;j<m.data.length;j+=4)for(let a=0;a<3;a++){
          const address=m.data[j]!*3+a;
          deltas[address]=deltas[address]!+dotQ(m.data[j+1+a]!,weight);
        }
      }
      this.device.queue.writeBuffer(this.morphs[i]!,0,deltas,0,length);
    }
    const state=mix||custom?reserve(pose.length):pose;
    if(state!==pose)state.set(pose);
    if(mix&&blend){
      const target=this.asset.integrate(this.asset.frame(blend.clip,blend.tick,blend.loop??true));
      for(let i=0;i<pose.length;i++){
        const a=state[i]!,b=target[i]!;
        state[i]=a+dotQ(b-a,mix<<10);
      }
    }
    if(overrides)for(const index of [...overrides.keys()].sort((a,b)=>a-b))this.asset.writeOverride(state,index,overrides.get(index)!);
    this.device.queue.writeBuffer(this.palette,0,state,0,pose.length);
    if(batch){batch.enqueue(this.job);return this.draws;}
    const pass=encoder.beginComputePass({label:'GRN2 integer seam and topology'});
    for(let stage=this.job.initialized?1:0;stage<4;stage++){
      pass.setPipeline(this.programs.passes[stage]!);
      dispatch(pass,this.job,stage);
    }
    pass.end();
    return this.draws;
  }

  dispose(){
    if(this.disposed)return;
    this.disposed=true;
    for(const draw of this.draws)draw.vertex.destroy();
    for(const m of this.morphs)m.destroy();
    this.uniforms.destroy();
    this.palette.destroy();
    if(!--this.data.count){
      shared.get(this.device)?.delete(this.asset);
      this.data.index.destroy();
      this.data.source.destroy();
    }
  }
}
