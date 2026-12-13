import { acquireMaterials, Mat } from './table';

export const SIZE=128;
export const AREA=SIZE*SIZE;
export const layers=4;
export const lutWGSL = /* wgsl */ `
struct MaterialGrain { mechanical:vec4u, response:vec4u };
@group(0) @binding(13) var<uniform> grain:array<MaterialGrain,64>;
`;
export const fieldWGSL = lutWGSL + /* wgsl */ `
@group(0) @binding(14) var<storage,read> matter:array<vec4i>;
fn sampleField(xz:vec2i,layer:i32)->vec4i {
  let p=clamp((xz >> vec2u(9u)) + vec2i(64),vec2i(0),vec2i(127));
  return matter[(layer*128+p.y)*128+p.x];
}
`;

// Every cell reads one frozen time slice. The eight material words are shared by
// contacts, the four mechanical terms and the two visibility pipelines.
export const kernel = lutWGSL + /* wgsl */ `
@group(0) @binding(0) var<storage,read> src:array<vec4i>;
@group(0) @binding(1) var<storage,read_write> dst:array<vec4i>;
@group(0) @binding(2) var<uniform> inputs:array<vec4i,20>;
fn lo(w:u32)->i32{return i32(w&65535u);}
fn hi(w:u32)->i32{return i32(w>>16u);}
fn rnd(v:i32,d:i32)->i32{return sign(v)*((abs(v)+d/2)/d);}
fn clip(v:i32)->i32{return clamp(v,-4096,4096);}
fn slope(id:i32)->i32{
  let m=grain[id].mechanical;
  return (lo(m.z)*4096)/65535+hi(m.w);
}
fn loadAt(coord:vec2i)->i32 {
  let p=clamp(coord,vec2i(0),vec2i(127));
  var total=0;
  for(var j=0;j<inputs[0].w;j++){
    let actor=inputs[1+j];
    let d=clamp(p-actor.xy,vec2i(-6),vec2i(6));
    total+=max(0,9-dot(d,d))*actor.z;
  }
  return total;
}
fn flux(a:i32,b:vec4i,limit:i32,delta:i32)->i32{
  let diff=a-b.x+delta;
  let excess=max(0,abs(diff)-max(limit,slope(b.z)));
  let stock=select(b.x,a,diff>0);
  return sign(diff)*min((excess+7)/8,max(stock,0)/4);
}
fn triangle(t:i32)->i32{return 128-abs((t&511)-256);}
fn breeze(t:i32)->i32{let q=triangle(t);return (q*(49152-q*q)+16384)>>15u;}
fn canopyWave(p:vec2i,t:i32)->i32{
  return (3*breeze(11*p.x+17*p.y+t*2)+breeze(23*p.x-13*p.y+t)+2)>>2u;
}
@compute @workgroup_size(8,8)
fn integrate(@builtin(global_invocation_id) idx:vec3u){
  let p=vec2i(idx.xy);
  let i=i32((idx.z*128u+idx.y)*128u+idx.x);
  let a=src[i];
  let l=src[i-select(0,1,p.x>0)];
  let r=src[i+select(0,1,p.x<127)];
  let u=src[i-select(0,128,p.y>0)];
  let b=src[i+select(0,128,p.y<127)];
  let wet=max(a.w,max(max(l.w,r.w),max(u.w,b.w)))>0;
  let id=select(a.z,3,a.z==2 && wet);
  let m=grain[id];
  let phase=m.mechanical.x&15u;
  let flags=(m.mechanical.x>>4u)&4095u;
  let e=inputs[0];
  // A time-varying integer pressure source is enabled on the island only.
  var pressure=rnd(canopyWave(p,e.x)*e.y,128);
  let impulse=loadAt(p);
  pressure=clamp(pressure+impulse,-4096,4096);
  let velocity=a.y;
  let value=a.x;
  var dv=0;
  var next=vec2i(0);
  // All phases advance a displacement and its signed first difference.
  // Flux is computed from old IDs on *both* sides, even on a wetting tick.
  if(phase==2u){
    let limit=slope(a.z);
    dv= -(flux(value,l,limit,(impulse-loadAt(p-vec2i(1,0)))*12)
          +flux(value,r,limit,(impulse-loadAt(p+vec2i(1,0)))*12)
          +flux(value,u,limit,(impulse-loadAt(p-vec2i(0,1)))*12)
          +flux(value,b,limit,(impulse-loadAt(p+vec2i(0,1)))*12));
    // Incoming and outgoing sand fluxes use the same pressure potential on
    // both sides of an edge. Foot traffic pushes grains out of occupied cells.
    next=vec2i(value+dv,dv);
  }else{
    let lap=l.x+r.x+u.x+b.x-4*value;
    let spring=select(lo(m.mechanical.y),lo(m.response.y),phase==3u);
    let resistance=hi(m.response.x);
    let applied=select(impulse,pressure,phase==3u);
    let elasticity=rnd(clamp(applied,-4096,4096)*hi(m.response.y)-value*spring-velocity*resistance,65536);
    let wind=rnd(triangle(17*p.x+5*p.y+e.x*3)*e.z,128);
    let fluid=rnd((velocity+rnd(lap,8)+wind)*(65535-lo(m.response.x)),65536);
    dv=clip(select(velocity+elasticity,fluid,phase==1u));
    let height=clip(value+dv);
    let stop=(flags&8u)!=0u || (phase!=1u && applied==0 && abs(height)+abs(dv)<=8);
    next=select(vec2i(height,dv),vec2i(0),stop);
  }
  dst[i]=vec4i(next,id,a.w);
}

// Direct replay uses only the immutable shore depth (.w), not the history
// stored in .xy. A workgroup evaluates an 8x8 tile plus its single-cell halo.
// Pairwise flux cancels across adjacent tiles, even on a reflected border.
@group(0) @binding(3) var<storage, read> pulses:array<i32>;
var<workgroup> present:array<vec4i,100>;
var<workgroup> prior:array<vec4i,100>;
var<workgroup> ground:array<vec4i,100>;

fn fields(p:vec2i,load:i32,lag:i32)->vec4i{
  let e=inputs[0];
  let t=e.x-lag;
  if(t<=0){return vec4i(0);}
  var gust=load+rnd(canopyWave(p,t)*e.y,128);
  var ripple=rnd(triangle(17*p.x+5*p.y+t*3)*e.z,128)*32;
  var bed=load;
  var body=load;
  for(var k=0;k<48;k+=6){
    let kind=pulses[k+5];
    let age=pulses[k+2]-lag;
    if(kind==0 || age<0 || age>=180){continue;}
    let r=min(16384,pulses[k+4]>>8u);
    let d=((p-vec2i(64))*32768+vec2i(16384)-vec2i(pulses[k],pulses[k+1]))>>vec2u(8u);
    let a=abs(d);
    if(any(a>vec2i(r))){continue;}
    let d2=dot(d,d);
    if(d2>r*r){continue;}
    // Exact power * 262144 / (262144 + d2), split at 15 bits to
    // stay in range for every supported strength and radius up to 64 m.
    let numerator=u32(pulses[k+3])<<15u;
    let denominator=u32(262144+d2);
    let q=i32(8u*(numerator/denominator)+(8u*(numerator%denominator))/denominator);
    let force=(q*(180-age))/180;
    if(kind==1||kind==2){gust+=select(force,-force,kind==1&&d.x<0);}
    if(kind==1||kind==3){bed+=force;}
    if(kind==1){body+=force;}
    if(kind==1||kind==4){
      let phase=max(a.x,a.y)+((3*min(a.x,a.y))>>3u);
      ripple+=rnd(force*triangle(23*age+256-phase),128);
    }
  }
  let grass=grain[4];
  let sea=grain[1];
  let solid=grain[8];
  let stiffness=max(1,lo(grass.response.y)+hi(grass.response.x));
  let bend=clip((clip(gust)*hi(grass.response.y))/stiffness);
  let water=clip((clip(ripple)*4096)/(4096+lo(sea.response.x)+hi(sea.mechanical.w)));
  let compression=(clip(body)*65535)/(65535+lo(solid.mechanical.y));
  return vec4i(water,min(bed,65535),select(bend,0,(grass.mechanical.x&128u)!=0u),
    select(compression,0,(solid.mechanical.x&128u)!=0u));
}

fn initialGround(p:vec2i)->vec4i{
  let a=16384+128*p.y+p.x;
  let depth=src[a].w;
  let l=src[a-select(0,1,p.x>0)].w;
  let r=src[a+select(0,1,p.x<127)].w;
  let u=src[a-select(0,128,p.y>0)].w;
  let b=src[a+select(0,128,p.y<127)].w;
  let wet=inputs[0].x>0&&max(depth,max(max(l,r),max(u,b)))>0;
  let id=select(2,3,wet);
  return vec4i(8192+((p.x*313+p.y*79)&1023),slope(id),id,depth);
}

fn sandChange(i:i32,j:i32)->vec2i{
  let a=ground[i];
  let b=ground[j];
  let delta=vec2i(present[i].y-present[j].y,prior[i].y-prior[j].y);
  let diff=vec2i(a.x-b.x)+delta*12;
  let excess=max(vec2i(0),abs(diff)-vec2i(max(a.y,b.y)));
  let stock=select(vec2i(b.x),vec2i(a.x),diff>vec2i(0));
  return sign(diff)*min((excess+vec2i(7))/vec2i(8),stock/vec2i(4));
}

@compute @workgroup_size(8,8)
fn replay(@builtin(workgroup_id) block:vec3u,@builtin(local_invocation_index) lane:u32){
  for(var k=lane;k<100u;k+=64u){
    let p=clamp(vec2i(block.xy)*8+vec2i(i32(k%10u),i32(k/10u))-vec2i(1),vec2i(0),vec2i(127));
    let load=loadAt(p);
    present[k]=fields(p,load,0);
    prior[k]=fields(p,load,1);
    ground[k]=initialGround(p);
  }
  workgroupBarrier();
  let x=i32(lane&7u);
  let y=i32(lane>>3u);
  let j=x+1+(y+1)*10;
  let base=i32(block.x*8u+block.y*1024u)+y*128+x;
  let values=present[j];
  let velocity=clamp(values-prior[j],vec4i(-4096),vec4i(4096));
  let soil=ground[j];
  var sand=vec2i(soil.x);
  if(inputs[0].x>0){
    sand-=sandChange(j,j-1)+sandChange(j,j+1)+sandChange(j,j-10)+sandChange(j,j+10);
  }
  dst[base]=vec4i(values.x,velocity.x,1,soil.w);
  dst[base+16384]=vec4i(sand.x,sand.x-sand.y,soil.z,soil.w);
  dst[base+32768]=vec4i(values.z,velocity.z,4,0);
  dst[base+49152]=vec4i(values.w,velocity.w,8,0);
}
`;

export class MaterialField {
  readonly buffers:GPUBuffer[];
  readonly lut:ReturnType<typeof acquireMaterials>;
  private readonly env:GPUBuffer;
  private readonly pipeline:GPUComputePipeline;
  private readonly binds:GPUBindGroup[];
  private index=0;
  private readonly events:GPUBuffer;
  private readonly replay:GPUComputePipeline;
  private readonly direct:GPUBindGroup;
  private readonly drive=new Int32Array(80);
  constructor(private device:GPUDevice) {
    this.lut=acquireMaterials(device);
    this.env=device.createBuffer({size:320,usage:0x48,label:'seam pressure'});
    this.buffers=[0,1].map(()=>device.createBuffer({size:AREA*layers*16,usage:0x8c,label:'integer material state'}));
    const module=device.createShaderModule({code:kernel,label:'MaterialGrain seam integrator'});
    this.events=device.createBuffer({size:192,usage:0x88,label:'eight integer field impulses'});
    this.replay=device.createComputePipeline({layout:'auto',compute:{module,entryPoint:'replay'}});
    this.direct=device.createBindGroup({layout:this.replay.getBindGroupLayout(0),entries:[
      {binding:0,resource:{buffer:this.buffers[1]!}}, {binding:1,resource:{buffer:this.buffers[0]!}},
      {binding:2,resource:{buffer:this.env}}, {binding:3,resource:{buffer:this.events}},
      {binding:13,resource:{buffer:this.lut.buffer}},
    ]});
    this.pipeline=device.createComputePipeline({layout:'auto',compute:{module,entryPoint:'integrate'}});
    this.binds=this.buffers.map((buffer,i)=>device.createBindGroup({layout:this.pipeline.getBindGroupLayout(0),entries:[
      {binding:0,resource:{buffer}}, {binding:1,resource:{buffer:this.buffers[i^1]!}},
      {binding:2,resource:{buffer:this.env}}, {binding:13,resource:{buffer:this.lut.buffer}},
    ]}));
  }
  get read(){return this.buffers[this.index]!;}
  /** The field covers 64 metres, aligned with the central 128 cells of the existing half-metre shore map. */
  initialize(shore?:Uint32Array) {
    const state=new Int32Array(AREA*layers*4);
    for(let k=0;k<AREA;k++){
      const x=k%SIZE,z=k>>7;
      const packed=shore?.[(z+192)*512+x+192]??0;
      const depth=(packed>>16)>0?(packed&65535):0;
      state[k*4+2]=Mat.Sea;
      state[k*4+3]=depth;
      state[(AREA+k)*4+2]=Mat.Sand;
      state[(AREA+k)*4+3]=depth;
      // A nonuniform, bounded sediment inventory. Surface is unchanged at rest.
      state[(AREA+k)*4]=8192+((x*313+z*79)&1023);
      state[(2*AREA+k)*4+2]=Mat.Grass;
      state[(3*AREA+k)*4+2]=Mat.Body;
    }
    for(const buf of this.buffers)this.device.queue.writeBuffer(buf,0,state);
  }
  /** One fixed-cost dispatch for an absolute tick in either direction.
   * The caller supplies the actor positions and event ages at that tick. */
  seek(encoder:GPUCommandEncoder,tick:number,drive:Int32Array,pulses:Int32Array<ArrayBuffer>) {
    if(!Number.isSafeInteger(tick)||tick<0||drive.length!==80||drive[3]!<0||drive[3]!>19||pulses.length!==48)
      throw RangeError('Material seek inputs');
    this.drive.set(drive);
    this.drive[0]=tick;
    this.device.queue.writeBuffer(this.env,0,this.drive);
    this.device.queue.writeBuffer(this.events,0,pulses);
    const pass=encoder.beginComputePass({label:'MaterialGrain absolute tick'});
    pass.setPipeline(this.replay);
    pass.setBindGroup(0,this.direct);
    pass.dispatchWorkgroups(16,16);
    pass.end();
    this.index=0;
  }
  step(encoder:GPUCommandEncoder,drive:Int32Array<ArrayBuffer>,steps=1){
    if (drive.length!==80 || drive[3]!<0 || drive[3]!>19) throw RangeError('Material field inputs');
    this.device.queue.writeBuffer(this.env,0,drive);
    for(let n=0;n<steps;n++){
      const pass=encoder.beginComputePass({label:'MaterialGrain integer tick'});
      pass.setPipeline(this.pipeline);
      pass.setBindGroup(0,this.binds[this.index]!);
      pass.dispatchWorkgroups(16,16,4);
      pass.end();
      this.index^=1;
    }
  }
  dispose(){
    this.lut.release();
    for(const b of this.buffers)b.destroy();
    this.env.destroy();
    this.events.destroy();
  }
}
