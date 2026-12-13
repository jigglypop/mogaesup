import { describe, expect, it, vi } from 'vitest';
import { Group, Scene } from 'thousand/scene';
import type { WorldCameraFrame } from 'thousand/eye';
import { VisualTime } from '../../grain/rewind/visual';
import { Builder, setHeadlessBuildMode } from './build';
import { keepsake } from './yard';
import { collectFire, movingFire, placeFire, type FireSource } from './fireSources';
import { fireRaster } from './fireRaster';

describe('native brazier transport',()=>{
  it('takes the burner height from the actual iron bowl and translates separate template instances once',()=>{
    setHeadlessBuildMode(true);
    try {
      const builder=new Builder(84);
      keepsake(builder,'fire',[6.7,0,2.45]);
      const built=builder.finish();
      const local:FireSource[]=[], world:FireSource[]=[];
      collectFire(local,built.lives,[1,0,-2]);
      placeFire(world,local,-1,2);
      placeFire(world,local,8,5);
      expect(world).toHaveLength(2);
      expect(world[0]!.x).toBeCloseTo(6.7);
      expect(world[0]!.y).toBeCloseTo(.44);
      expect(world[0]!.z).toBeCloseTo(2.45);
      expect(world[0]!.scale).toBeCloseTo(.36);
      expect(world[1]!.x-world[0]!.x).toBeCloseTo(9);
      for(const {geometry} of built.meshes)geometry.dispose();
    } finally {setHeadlessBuildMode(false);}
  });

  it('follows scaled copper bowls through live movement, hiding, duplication and removal',()=>{
    const scene=new Scene(), visual=new VisualTime();
    const holder=new Group(), marker=new Group();
    holder.position.set(2.22,.4,9.24);holder.scale.setScalar(1.5);
    marker.position.set(0,.565,0);marker.userData['flameScale']=.53;
    holder.add(marker);scene.add(holder);
    const read=()=>{
      scene.updateMatrixWorld();visual.update(scene);
      const sources:FireSource[]=[];movingFire(sources,visual);return sources;
    };
    const p=read()[0]!;
    expect(p.x).toBeCloseTo(2.22);expect(p.z).toBeCloseTo(9.24);
    expect(p.y).toBeCloseTo(.4+.565*1.5);
    expect(p.scale).toBeCloseTo(.53*1.5);
    holder.position.x=4;
    const other=holder.clone();other.position.x=-2;scene.add(other);
    expect(read().map(f=>f.x)).toEqual([4,-2]);
    other.visible=false;expect(read().map(f=>f.x)).toEqual([4]);
    scene.remove(holder);expect(read()).toHaveLength(0);
    visual.dispose();
  });

  it('uses the current volume, clips to the resized depth target and submits no work for offscreen burners',()=>{
    const visual=new VisualTime();
    const cache:GPUBindGroupDescriptor[]=[];
    const buf=()=>({destroy:vi.fn()});
    const texture={createView:vi.fn(()=>({})),destroy:vi.fn()};
    const pipeline=()=>({getBindGroupLayout:()=>({})});
    const d={createShaderModule:vi.fn(),createRenderPipeline:pipeline,createComputePipeline:pipeline,
      createTexture:()=>texture,createSampler:()=>({}),createBuffer:buf,queue:{writeBuffer:vi.fn()},
      createBindGroup:(desc:GPUBindGroupDescriptor)=>{cache.push(desc);return {};}} as unknown as GPUDevice;
    const pass={setPipeline:vi.fn(),setBindGroup:vi.fn(),dispatchWorkgroups:vi.fn(),draw:vi.fn(),end:vi.fn()};
    const enc={beginComputePass:()=>pass,beginRenderPass:()=>pass} as unknown as GPUCommandEncoder;
    const sites={} as GPUBuffer, depth={} as GPUTextureView;
    const camera={posQ10:[0,3000,3000],r:[16384,0,0],u:[0,16384,0],height:1080} as unknown as WorldCameraFrame;
    const clip=new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]);
    const renderer=fireRaster(d,{} as GPUBuffer,'rgba16float');
    const submit=(x:number,z=depth)=>renderer.encode(enc,sites,{} as GPUTextureView,z,camera,81,.235,clip,
      [{x,y:0,z:0,scale:.53}],visual);
    submit(100);
    expect(d.createShaderModule).not.toHaveBeenCalled();
    submit(0);submit(.1);submit(.1,{} as GPUTextureView);
    expect(cache).toHaveLength(3);
    expect((Array.from(cache[0]!.entries)[0]!.resource as GPUBufferBinding).buffer).toBe(sites);
    expect(pass.dispatchWorkgroups.mock.calls).toEqual(Array(3).fill([16,16,16]));
    expect(pass.draw.mock.calls).toEqual(Array(3).fill([6,17]));
    renderer.dispose();expect(texture.destroy).toHaveBeenCalledOnce();
    visual.dispose();
  });
});
