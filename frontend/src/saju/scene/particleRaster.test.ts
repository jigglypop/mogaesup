import { expect,it,vi } from 'vitest';
import type { WorldCameraFrame } from 'thousand/eye';
import { ParticleField, Pulse, SLOTS } from '../../grain/materials/effects';
import { particleRaster } from './particleRaster';

const camera:WorldCameraFrame={
  width:1360,height:800,frameIndex:1,posQ10:[0,10240,20000],
  r:[16384,0,0],u:[0,14400,-7820],f:[0,-7820,-14400],
};
function fixture(){
  const buffers:{size:number;destroy:ReturnType<typeof vi.fn>}[]=[];
  const pipelines:GPURenderPipelineDescriptor[]=[];
  const groups:GPUBindGroupDescriptor[]=[];
  const axes:number[][]=[];
  const uploads:number[]=[];
  const device={
    queue:{
      writeBuffer(destination:object,_offset:number,source:Int32Array|ArrayBuffer,_start?:number,size?:number) {
        if(destination===buffers[0])axes.push(Array.from(source as Int32Array));
        else uploads.push(size!);
      },
    },
    createShaderModule:vi.fn(),
    createBuffer({size}:{size:number}){
      const b={size,destroy:vi.fn()};
      buffers.push(b);
      return b;
    },
    createBindGroup(desc:GPUBindGroupDescriptor){groups.push(desc);return {};},
    createRenderPipeline(desc:GPURenderPipelineDescriptor){
      pipelines.push(desc);
      return {getBindGroupLayout:()=>({})};
    },
  };
  const calls=vi.fn();
  const pass={setPipeline:vi.fn(),setBindGroup:vi.fn(),draw:calls} as unknown as GPURenderPassEncoder;
  const matrix={} as GPUBuffer,lut={} as GPUBuffer;
  const renderer=particleRaster(device as unknown as GPUDevice,matrix,lut,'rgba16float');
  const effects=new ParticleField();
  return {buffers,groups,pipelines,axes,uploads,calls,renderer,matrix,lut,effects,
    draw:(view=camera)=>renderer.draw(pass,view,effects)};
}

it('leaves picking and the shared resources intact, with no uploads or draws for a quiet scene',()=>{
  const {draw,buffers,pipelines,groups,axes,uploads,calls,renderer,matrix,lut}=fixture();
  draw();
  expect(calls).not.toHaveBeenCalled();
  expect(uploads).toHaveLength(0);
  expect(axes).toHaveLength(0);
  expect(buffers.map(b=>b.size)).toEqual([64,SLOTS*32]);
  expect(pipelines.map(p=>p.depthStencil?.depthWriteEnabled)).toEqual([true,false]);
  for(const pipeline of pipelines){
    expect(pipeline.multisample?.count).toBe(4);
    expect(pipeline.depthStencil).toMatchObject({format:'depth24plus',depthCompare:'less-equal'});
    expect(Array.from(pipeline.fragment!.targets)[1]).toMatchObject({format:'rgba8unorm',writeMask:0});
  }
  for(const group of groups){
    const resources=Array.from(group.entries);
    expect(resources.map(r=>r.binding)).toEqual([0,1,2,13]);
    expect((resources[0]!.resource as GPUBufferBinding).buffer).toBe(matrix);
    expect((resources[3]!.resource as GPUBufferBinding).buffer).toBe(lut);
  }
  renderer.dispose();
  for(const b of buffers)expect(b.destroy).toHaveBeenCalledOnce();
});

it('issues one draw for homogeneous packets and two at most for mixed effects, even at capacity',()=>{
  const {draw,effects,calls,uploads}=fixture();
  effects.event({tick:0,id:''},Pulse.Sand,0,0,0,19000);
  effects.sample(2);
  const grains=effects.count;
  expect(grains).toBeGreaterThan(0);
  draw();
  expect(calls.mock.calls).toEqual([[6,grains]]);
  effects.event({tick:2,id:''},Pulse.Blast,0,0,0,19000);
  effects.sample(3);
  const mixed=effects.count;
  expect(mixed).toBeGreaterThan(grains);
  calls.mockClear();
  draw();
  expect(calls.mock.calls).toEqual([[6,mixed],[6,mixed]]);
  for(let i=0;i<40;++i)effects.event({tick:4,id:''},Pulse.Sand,0,0,0,19000);
  effects.sample(4);
  expect(effects.count).toBe(SLOTS);
  calls.mockClear();
  effects.snow=true;
  draw();
  expect(calls.mock.calls).toEqual([[6,SLOTS],[6,SLOTS+1536]]);
  expect(uploads).toEqual([grains*32,mixed*32,SLOTS*32]);
});

it('generates snow without row traffic and restores the tick, camera and wind across resize and rewind',()=>{
  const {draw,effects,calls,uploads,axes,buffers,pipelines}=fixture();
  effects.event({tick:5,id:''},Pulse.Snow,0,0,0,1);
  effects.sample(110);
  draw();
  const first=[...camera.r,110,...camera.u,effects.wind,...camera.f,0,...camera.posQ10,camera.height];
  expect(axes[0]).toEqual(first);
  effects.sample(700);
  draw({...camera,width:209,height:2100});
  expect(axes[1]![15]).toBe(2100);
  effects.sample(110);
  draw();
  expect(axes[2]).toEqual(first);
  effects.sample(4);
  draw();
  expect(calls.mock.calls).toEqual([[6,1536],[6,1536],[6,1536]]);
  expect(uploads).toEqual([]);
  expect(buffers).toHaveLength(2);
  expect(pipelines).toHaveLength(2);
});

it('does not allocate a draw or upload for retired and unknown particle kinds',()=>{
  const {draw,effects,calls,uploads,axes}=fixture();
  effects.count=3;
  effects.drawData[3]=1;
  effects.drawData[11]=0;
  effects.drawData[19]=99;
  draw();
  expect(calls).not.toHaveBeenCalled();
  expect(uploads).toHaveLength(0);
  expect(axes).toHaveLength(0);
});
