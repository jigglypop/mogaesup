import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearGrainCache, loadGrain, parseGrain } from './binary';
import { GrainInstance } from './gpu';
import { GrainModelLoader, releaseGrainImage, restoreGrainImage } from '../model';
import { grainBindings } from '../animation';
import type { Mesh, MeshStandardMaterial } from 'thousand/scene';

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
