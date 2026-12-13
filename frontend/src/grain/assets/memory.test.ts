import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearGrainCache, expand, loadGrain, parseGrain } from './binary';
import { GrainInstance } from './gpu';
import { normalizeRotor, Q } from './motion';
import { GrainMeshBinding, GrainModelLoader, releaseGrainImage, restoreGrainImage } from '../model';
import { clone, grainBindings } from '../animation';
import { Bone, Euler, Matrix4, type Mesh, type MeshStandardMaterial } from 'thousand/scene';

function source(name='02.grain') {
  return Uint8Array.from(readFileSync(resolve('public/gltf/guardians',name))).buffer;
}

function fakeDevice() {
  const buffers:{label:string;bytes:Uint8Array;destroy:ReturnType<typeof vi.fn>}[]=[];
  const uploads:unknown[]=[];
  const gpu={
    limits:{minUniformBufferOffsetAlignment:256},
    createShaderModule:()=>({}), createBindGroupLayout:()=>({}), createPipelineLayout:()=>({}),
    createComputePipeline:()=>({}), createBindGroup:()=>({}),
    createBuffer:({size,label}:GPUBufferDescriptor)=>{
      const row={label:label??'',bytes:new Uint8Array(size),destroy:vi.fn()};
      buffers.push(row);
      return row;
    },
    queue:{writeBuffer(target:typeof buffers[number],at:number,input:ArrayBuffer|Int32Array,offset=0,size?:number){
      const ints=ArrayBuffer.isView(input);
      const count=size??(ints?input.length:input.byteLength);
      const bytes=ints?new Uint8Array(input.buffer,input.byteOffset+offset*4,count*4):new Uint8Array(input,offset,count);
      if(ints&&target.label==='GRN2 draw ranges')uploads.push(input.buffer);
      target.bytes.set(bytes,at);
    }},
  } as unknown as GPUDevice;
  return {gpu,buffers,uploads};
}
const encoder={beginComputePass:()=>({setPipeline(){},setBindGroup(){},dispatchWorkgroups(){},end(){}})} as unknown as GPUCommandEncoder;

afterEach(()=>{clearGrainCache();vi.unstubAllGlobals();});

describe('GRN2 resource ownership',()=>{
  it('keeps rotor division exact around powers of two and at both sides of the fast path',()=>{
    const actual=[],expected=[];
    for(let i=-1088;i<=1088;i++){
      const rotor=Int32Array.of(-197,i,137,-Q+i);
      const sum=rotor.reduce((s,x)=>s+x*x,0);
      const length=BigInt(Math.floor(Math.sqrt(sum)));
      for(const n of rotor)expected.push(Number((BigInt(n)*BigInt(Q)+(n<0?-1n:1n)*(length>>1n))/length));
      normalizeRotor(rotor,0);
      actual.push(...rotor);
    }
    expect(actual).toEqual(expected);
  });
  it('decodes picking coordinates exactly at each quantized vertex code',()=>{
    for(const max of [1023,2047])for(const span of [0,1,max-1,max,max+1,1<<20,2147483647,4294967295]) {
      const actual=[],expected=[];
      for(let v=0;v<=max;v++) {
        actual.push(expand(span,v,max));
        expected.push(Number(BigInt(span*v+(max>>>1))/BigInt(max)));
      }
      expect(actual).toEqual(expected);
    }
  });
  it('restores all anchor channels after control overrides, then keeps Euler and quaternion changes linked',async()=>{
    vi.stubGlobal('createImageBitmap',async()=>({width:1,height:1,close(){}}));
    const model=await new GrainModelLoader().parseAsync(source(),'',source('_motion.gseam'));
    const binding=grainBindings.get(model.scene.children[0]!) as GrainMeshBinding;
    const state={clip:'run',tick:17,loop:true};
    const snapshot=()=>binding.anchors.map(node=>[
      ...node.matrix.elements,...node.quaternion.toArray(),node.rotation.x,node.rotation.y,node.rotation.z,
    ]);
    expect(binding.anchors.length).toBeGreaterThan(0);
    const calls=vi.spyOn(Euler.prototype,'setFromQuaternion');
    try {
      binding.sample(state);
      expect(calls).not.toHaveBeenCalled();
    } finally {calls.mockRestore();}
    const reference=snapshot();
    // Check host outputs against the SDK's unmodified decomposition path.
    const asset=binding.asset;
    for(let i=0;i<binding.anchors.length;i++){
      const bone=new Bone(),parent=asset.nodes[i]!.parent;
      const transform=(n:number)=>new Matrix4().fromArray(asset.matrix(n,state.clip,state.tick));
      const m=transform(i);
      if(parent>=0)m.premultiply(transform(parent).invert());
      m.decompose(bone.position,bone.quaternion,bone.scale);
      bone.updateMatrix();
      expect(reference[i]).toEqual([...bone.matrix.elements,...bone.quaternion.toArray(),
        bone.rotation.x,bone.rotation.y,bone.rotation.z]);
    }
    const held=binding.anchors[0]!.rotation;
    binding.sample({clip:'jump',tick:5,loop:true});
    const first=binding.anchors[0]!;
    first.rotation.set(.1,.2,.3);
    first.position.set(1,2,3);
    first.scale.set(4,5,6);
    binding.sample(state);
    expect(snapshot()).toEqual(reference);
    expect(binding.overrides()).toBeUndefined();
    first.rotation.set(.5,.25,0);
    expect(first.quaternion.w).not.toBe(1);
    first.quaternion.identity();
    expect(first.rotation).toBe(held);
    expect(held.x).toBeCloseTo(0);
    first.rotation.order='YXZ';
    binding.sample(state);
    expect(first.rotation.order).toBe('YXZ');
    expect(first.matrix.elements).toEqual(reference[0]!.slice(0,16));
  });
  it('shares complete idle and walk loops across clones while keeping their controller overrides independent',async()=>{
    vi.stubGlobal('createImageBitmap',async()=>({width:1,height:1,close(){}}));
    const {scene}=await new GrainModelLoader().parseAsync(source(),'',source('_motion.gseam'));
    const a=grainBindings.get(scene.children[0]!) as GrainMeshBinding;
    const b=grainBindings.get(clone(scene).children[0]!) as GrainMeshBinding;
    const read=vi.spyOn(a.asset,'worldQ20');
    for(const clip of ['idle','walk']){
      const count=a.asset.clips.find(c=>c.name===clip)!.ticks;
      for(let tick=0;tick<count;tick++)a.sample({clip,tick,loop:true});
    }
    expect(read).toHaveBeenCalledTimes(490);
    read.mockClear();
    a.sample({clip:'idle',tick:17,loop:true});
    const anchor=a.anchors[0]!,ref=anchor.matrix.elements.slice();
    anchor.position.set(1,2,3);
    anchor.updateMatrix();
    b.sample({clip:'idle',tick:257,loop:true});
    expect(b.anchors[0]!.matrix.elements).toEqual(ref);
    expect(anchor.position.toArray()).toEqual([1,2,3]);
    expect(b.overrides()).toBeUndefined();
    b.sample({clip:'walk',tick:5,loop:true});
    expect(read).not.toHaveBeenCalled();
    // Exercise eviction and a cold re-sample after reverse playback.
    for(let tick=80;tick>=0;tick--)b.sample({clip:'jump',tick,loop:true});
    read.mockClear();
    a.sample({clip:'idle',tick:17,loop:true});
    expect(read).toHaveBeenCalledOnce();
    expect(anchor.matrix.elements).toEqual(ref);
  });
  it('drops the full input after upload and preserves first-use picking, animation and device recreation',()=>{
    const raw=source(), dictionary=source('_motion.gseam');
    const asset=parseGrain(raw,dictionary);
    const expected=parseGrain(raw,dictionary);
    const {gpu,buffers,uploads}=fakeDevice();
    const a=new GrainInstance(gpu,asset), b=new GrainInstance(gpu,asset);
    expect(asset.buffer).not.toBe(raw);
    expect(asset.buffer.byteLength).toBeLessThan(raw.byteLength);
    expect(new Uint32Array(raw)[0]).toBe(0x324e5247);
    const models=()=>buffers.filter(b=>b.label==='GRN2 packed model');
    expect(models()).toHaveLength(1);
    expect(models()[0]!.bytes.length).toBeLessThan(raw.byteLength);
    expect(uploads[0]).toBe(uploads[1]);
    for(const name of ['idle','run','jump']) {
      for(const tick of [0,20,11,61]) {
        const key=asset.frame(name,tick);
        expect(asset.integrate(key)).toEqual(expected.integrate(key));
        expect(asset.vertexQ20(0,5,name,tick)).toEqual(expected.vertexQ20(0,5,name,tick));
      }
    }
    expect(asset.primitives[0]!.indices).toEqual(expected.primitives[0]!.indices);
    a.encode(encoder,'idle',10);
    a.dispose();
    expect(models()[0]!.destroy).not.toHaveBeenCalled();
    b.dispose();b.dispose();
    expect(models()[0]!.destroy).toHaveBeenCalledTimes(1);
    const replacement=new GrainInstance(gpu,asset);
    expect(models()[1]!.bytes).toEqual(models()[0]!.bytes);
    replacement.dispose();
    for(const buffer of buffers)expect(buffer.destroy).toHaveBeenCalledTimes(1);
  });

  it('coalesces concurrent fetches and releases loader-owned input without invalidating the live asset',async()=>{
    const raw=source();
    const fetch=vi.fn(async(path:string)=>({
      ok:true,arrayBuffer:async()=>path.endsWith('.gseam')?source('_motion.gseam'):raw,
    }));
    vi.stubGlobal('fetch',fetch);
    const path='/gltf/guardians/02.grain';
    const [a,b]=await Promise.all([loadGrain(path),loadGrain(path)]);
    expect(a).toBe(b);
    const instance=new GrainInstance(fakeDevice().gpu,a);
    expect(a.buffer).not.toBe(raw);
    if('transferToFixedLength' in raw)expect(raw.byteLength).toBe(0);
    expect(await loadGrain(path)).toBe(a);
    expect(fetch.mock.calls.filter(([url])=>url===path)).toHaveLength(1);
    instance.dispose();
  });

  it('keeps CPU indices lazy, closes only uploaded bitmaps and reacquires after eviction',async()=>{
    const bitmaps:{width:number;height:number;close:ReturnType<typeof vi.fn>}[]=[];
    vi.stubGlobal('createImageBitmap',vi.fn(async()=>{
      const bitmap={width:16,height:8,close:vi.fn()};
      bitmaps.push(bitmap);
      return bitmap;
    }));
    const model=await new GrainModelLoader().parseAsync(source(),'',source('_motion.gseam'));
    const mesh=model.scene.children[0] as Mesh;
    const texture=(mesh.material as MeshStandardMaterial).map!;
    const index=mesh.geometry.index!;
    expect(Object.getOwnPropertyDescriptor(index,'array')?.get).toBeTypeOf('function');
    expect(index.count).toBe(30000);
    const binding=grainBindings.get(mesh)!;
    binding.sample({clip:'idle',tick:11,loop:true});
    const original=texture.image;
    expect(original).toBe(bitmaps[0]);
    releaseGrainImage(texture,original);
    expect(bitmaps[0]!.close).toHaveBeenCalledTimes(1);
    expect(texture.image).toBeNull();
    expect(texture.width).toBe(16);
    await Promise.all([restoreGrainImage(texture),restoreGrainImage(texture)]);
    const restored=texture.image;
    expect(restored).not.toBe(original);
    releaseGrainImage(texture,original);
    expect(texture.image).toBe(restored);
    expect(bitmaps[0]!.close).toHaveBeenCalledTimes(1);
    releaseGrainImage(texture,restored);
    expect(bitmaps.at(-1)!.close).toHaveBeenCalledTimes(1);
  });
});
