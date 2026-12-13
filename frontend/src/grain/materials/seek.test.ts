import { describe,expect,it,vi } from 'vitest';
import { replayReference } from './reference';
import { Mat,material,resetMaterial,setMaterial } from './table';
import { windField } from './wind';
import { GrassMotion } from './grass';

const n=128*128, drive=Int32Array.of(0,112,4,1,64,64,87,8,...new Int32Array(72));
const depth=Uint32Array.from({length:n},(_,i)=>i%113===0?240:0);
function pulses(age:number) {
  const v=new Int32Array(48);
  if(age>=0&&age<=180)v.set([
    151,-39,age,65535,64<<16,1,
    40000,51223,age,11063,8<<16,2,
    -2097152,-2097152,age,58000,4<<16,3,
    2000000,2097151,age,58222,4<<16,4,
  ]);
  return v;
}
function mass(state:Int32Array) {
  let total=0;
  for(let i=0;i<n;i++)total+=state[(n+i)*4]!;
  return total;
}

describe('absolute material time',()=>{
  it('restores every lane across the one-hour boundary and conserves sediment at reflected edges',()=>{
    const origin=replayReference(0,drive,pulses(-1),depth);
    const end=replayReference(216000,drive,pulses(56),depth);
    const impact=replayReference(215944,drive,pulses(0),depth);
    expect(mass(end)).toBe(mass(origin));
    expect(mass(impact)).toBe(mass(origin));
    expect(end.some((v,i)=>v!==impact[i])).toBe(true);
    const earlier=replayReference(0,drive,pulses(-1),depth);
    const later=replayReference(216000,drive,pulses(56),depth);
    expect(earlier.every((v,i)=>v===origin[i])).toBe(true);
    expect(later.every((v,i)=>v===end[i])).toBe(true);
    for(const i of [0,1,127,64*128+64,n-1]){
      const x=((i&127)-64)*512+256,z=((i>>7)-64)*512+256;
      expect(windField(x,z,216000,drive,pulses(56))).toBe(end[(2*n+i)*4]);
    }
  });

  it('changes the analytic response with the live LUT and restores all original values',()=>{
    const original=replayReference(120,drive,pulses(20),depth);
    const water=material(Mat.Sea);
    try{
      setMaterial(Mat.Sea,{viscosity:15000});
      setMaterial(Mat.Sand,{cohesion:5000});
      setMaterial(Mat.Grass,{bend_stiffness:400});
      const changed=replayReference(120,drive,pulses(20),depth);
      for(let layer=0;layer<3;layer++) {
        const k=layer*n*4;
        expect(changed.subarray(k,k+n*4).some((v,i)=>v!==original[k+i])).toBe(true);
      }
      expect(mass(changed)).toBe(mass(original));
    } finally {
      resetMaterial(Mat.Sea);
      resetMaterial(Mat.Sand);
      resetMaterial(Mat.Grass);
    }
    expect(material(Mat.Sea)).toEqual(water);
    expect(replayReference(120,drive,pulses(20),depth).every((v,i)=>v===original[i])).toBe(true);
  });

  it('reattaches the authored tuft immediately on a direct seek to tick zero',()=>{
    const grass=new GrassMotion(),scene={},engine={setDynamicInstancePose:vi.fn()};
    const base=[16384,0,0,0,16384,0,0,0,16384] as const;
    const tuft={hidden:false,index:7,pose:{instanceId:7,blasId:0,flags:0,tx:115,ty:312,tz:55,
      rotQ14:base,scaleQ10:1024,invScaleQ14:16384,matId:4}};
    const tufts=[tuft];
    grass.sync(engine,scene,tufts,7,()=>1024,true,new Set([7]));
    expect(engine.setDynamicInstancePose).toHaveBeenCalledWith(7,[115,-2048,55],base);
    grass.sync(engine,scene,tufts,0,()=>-1024,true,new Set());
    expect(engine.setDynamicInstancePose).toHaveBeenLastCalledWith(7,[115,312,55],base);
  });
});
