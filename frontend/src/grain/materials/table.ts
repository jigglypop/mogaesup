/** Little-endian u32 lanes. Within each lane the first listed field is least significant.
 * A material is exactly two aligned vec4<u32> values, including in WGSL uniform layout. */
export enum Mat { Air, Sea, Sand, WetSand, Grass, Granite, Wood, Glass, Body, Accessory }
export enum Protection { NO_FRACTURE=1, ELASTIC_CLAMP=2, DETACHABLE=4, PINNED=8 }
const U=65535;
export const limits = Object.freeze({
  phase:15, flags:4095, density:U, stiffness:U, restitution:U, friction_static:U, friction_dyn:U,
  fracture_limit:U, cohesion:U, viscosity:U, shear_damping:U, bend_stiffness:U, drag_coeff:U,
  ior_q12:U, roughness:255, metallic:255, absorption_rgb:0xffffff, scatter:255,
});
export type MaterialGrain = { -readonly [K in keyof typeof limits]:number };
export function packMaterial(m:MaterialGrain) {
  for(const key of Object.keys(limits) as (keyof MaterialGrain)[]) {
    if(!Number.isInteger(m[key]) || m[key]<0 || m[key]>limits[key]) throw new RangeError('MaterialGrain.'+key);
  }
  return Uint32Array.of(
    m.phase | m.flags<<4 | m.density<<16, m.stiffness | m.restitution<<16,
    m.friction_static | m.friction_dyn<<16, m.fracture_limit | m.cohesion<<16,
    m.viscosity | m.shear_damping<<16, m.bend_stiffness | m.drag_coeff<<16,
    m.ior_q12 | m.roughness<<16 | m.metallic<<24, m.absorption_rgb | m.scatter<<24,
  );
}
export function unpackMaterial(data:Uint32Array):MaterialGrain {
  if(data.length!==8) throw new RangeError('Expected exactly 32 bytes');
  const [a=0,b=0,c=0,d=0,e=0,f=0,g=0,h=0]=data;
  return {phase:a&15,flags:(a>>>4)&4095,density:a>>>16,stiffness:b&U,restitution:b>>>16,
    friction_static:c&U,friction_dyn:c>>>16,fracture_limit:d&U,cohesion:d>>>16,
    viscosity:e&U,shear_damping:e>>>16,bend_stiffness:f&U,drag_coeff:f>>>16,
    ior_q12:g&U,roughness:(g>>>16)&255,metallic:g>>>24,absorption_rgb:h&0xffffff,scatter:h>>>24};
}
const labels=['공기','바닷물','마른 모래','젖은 모래','풀 · 잔디','화강암','목재','유리','캐릭터 본체','캐릭터 소품','플라즈마','전기 아크','화염','불씨','연기','눈'];
const row=(phase:number,flags:number,density:number,stiffness:number,restitution:number,
  friction_static:number,friction_dyn:number,fracture_limit:number,cohesion:number,
  viscosity:number,shear_damping:number,bend_stiffness:number,drag_coeff:number,ior_q12:number,
  roughness:number,metallic:number,absorption_rgb:number,scatter:number):MaterialGrain=>({
  phase,flags,density,stiffness,restitution,friction_static,friction_dyn,fracture_limit,cohesion,
  viscosity,shear_damping,bend_stiffness,drag_coeff,ior_q12,roughness,metallic,absorption_rgb,scatter});
const base=[
  row(1,0,1,0,0,0,0,0,0,1,0,0,160,4096,0,0,0,0),
  row(1,0,1025,4800,512,0,0,0,180,12,850,0,28000,5488,32,0,0xbb5428,76),
  row(2,0,1600,29000,3200,38000,30200,0,0,0,11000,0,3200,6348,231,0,0x142535,31),
  row(2,0,1950,39500,1400,41500,36100,800,4200,40,12500,0,4100,5900,142,0,0x1b2f44,21),
  row(3,Protection.NO_FRACTURE,350,21000,3600,36000,26000,U,1200,0,8000,12000,48000,5734,163,0,0x9c3592,114),
  row(0,0,2700,63700,10000,40000,31000,42000,50000,0,6500,0,1300,6553,192,0,0x212123,7),
  row(0,0,650,44500,14800,32000,24700,18000,28000,0,7200,0,6200,6144,158,0,0x0b2231,12),
  row(0,0,2500,63100,17500,24100,18400,6000,45000,0,1620,0,900,6144,10,0,0x0a0406,1),
  row(0,Protection.NO_FRACTURE|Protection.ELASTIC_CLAMP,950,37800,25100,33200,23000,U,U,0,9100,25300,10500,5650,154,0,0x123536,40),
  row(0,Protection.DETACHABLE,400,27600,13500,30800,20100,1500,12000,0,9600,5800,9800,5900,126,3,0x151617,25),
  // Emission colour and brightness use the same response word as absorption and scatter.
  ...[0xc4faff,0x38e4ff,0xffbc32,0xff4a16,0x423e4c,0xeff8ff].map((rgb,i)=>
    row(1,0,1,0,0,0,0,0,0,1,0,0,160,4096,0,0,rgb,[255,235,240,206,118,229][i]!)),
];
export const MATERIAL_COUNT=64;
export const MATERIAL_BYTES=32;
const defaults=Array.from({length:MATERIAL_COUNT},(_,i)=>Object.freeze({...(base[i]??base[Mat.Wood]!)}));
const rows=defaults.slice();
const bytes=new Uint32Array(MATERIAL_COUNT*8);
rows.forEach((m,i)=>bytes.set(packMaterial(m),i*8));
function checked(id:number) {
  if(!Number.isInteger(id) || id<0 || id>=64) throw new RangeError('Material ID outside [0,63]');
  return id;
}
export const material=(id:number):Readonly<MaterialGrain>=>rows[checked(id)]!;
export const materialName=(id:number)=>labels[checked(id)]??'사용자 재질 '+id;
const listeners:Array<()=>void>=[];
const writers:Array<(index:number)=>void>=[];
export function subscribeMaterials(cb:()=>void) { listeners.push(cb);return ()=>{const index=listeners.indexOf(cb);if(index>=0)listeners.splice(index,1);}; }
export function setMaterial(id:number,patch:Partial<MaterialGrain>) {
  const current=material(id);
  const m={...current,...patch};
  if (id===Mat.Body) {m.flags|=Protection.NO_FRACTURE|Protection.ELASTIC_CLAMP; m.fracture_limit=U;}
  const next=packMaterial(m);
  if(next.every((v,i)=>bytes[8*id+i]===v)) return;
  bytes.set(next,id*8);
  rows[id]=Object.freeze(m);
  for(const write of writers)write(id);
  for(const cb of listeners.slice())cb();
}
export const resetMaterial=(id:number)=>setMaterial(checked(id),defaults[id]!);

/** One live table per device, even when multiple views share it. */
const pool = new WeakMap<GPUDevice,{buffer:GPUBuffer;write:(i:number)=>void;refs:number}>();
export function acquireMaterials(device:GPUDevice) {
  let group=pool.get(device);
  if(!group) {
    const buffer=device.createBuffer({label:'MaterialGrain · 64 x 32',size:bytes.byteLength,usage:0x48});
    device.queue.writeBuffer(buffer,0,bytes);
    const write=(id:number)=>device.queue.writeBuffer(buffer,id*MATERIAL_BYTES,bytes,id*8,8);
    group={buffer,write,refs:0}; pool.set(device,group); writers.push(write);
  }
  group.refs++;
  const entry=group;
  let disposed=false;
  return {buffer:entry.buffer,release(){
    if (disposed) return;
    disposed=true;
    if(--entry.refs===0) { writers.splice(writers.indexOf(entry.write),1); entry.buffer.destroy();pool.delete(device); }
  }};
}
