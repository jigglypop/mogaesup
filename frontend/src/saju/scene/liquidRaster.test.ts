import { describe, expect, it, vi } from 'vitest';
import type { WorldSurface } from 'thousand/eye';
import { LocalTimeWorld, q16 } from '../../grain/rewind';
import { LiquidMesh } from '../../grain/rewind/liquidMesh';
import { Mat } from '../../grain/materials/table';
import { liquidRaster } from './liquidRaster';

function fixture(real?:LiquidMesh){
  const buffers:{label?:string;size:number;usage:number;destroy:ReturnType<typeof vi.fn>}[]=[];
  const groups:GPUBindGroupDescriptor[]=[];
  const pipelines:GPURenderPipelineDescriptor[]=[];
  const views:number[][]=[];
  const uploads:number[]=[];
  const frame={} as GPUBuffer,lut={} as GPUBuffer,shadow={} as GPUTextureView;
  const device={
    queue:{writeBuffer(buffer:object,_at:number,source:Int32Array|ArrayBuffer,offset?:number,size?:number){
      if(buffer===buffers[0])views.push(Array.from(source as Int32Array));
      else{expect(offset).toBe(0);uploads.push(size!);}
    }},
    createShaderModule:vi.fn(),
    createSampler:vi.fn(()=>({})),
    createBuffer(desc:GPUBufferDescriptor){
      const b={...desc,destroy:vi.fn()};
      buffers.push(b);
      return b;
    },
    createBindGroup(desc:GPUBindGroupDescriptor){groups.push(desc);return {};},
    createRenderPipeline(desc:GPURenderPipelineDescriptor){
      pipelines.push(desc);
      return {getBindGroupLayout:()=>({})};
    },
  };
  const source:WorldSurface & {rawRgb:GPUBuffer}={
    device:device as unknown as GPUDevice,geometry:{} as GPUBuffer,rawRgb:{} as GPUBuffer,
    color:{} as GPUTexture,sunQ14:[-2280,9856,-12884],
    camera:{posQ10:[0,10240,20000],width:1360,height:820,frameIndex:1,
      r:[16384,0,0],u:[0,14400,-7820],f:[0,-7820,-14400]},
  };
  const mesh={
    vertices:new Int32Array(2048*8),indices:new Uint32Array(12288),
    vertexCount:128,indexCount:384,revision:1,update:vi.fn(),
  };
  const world=new LocalTimeWorld();
  const pond=world.add({id:'fluid:shallow-cove',kind:'fluid',cols:17,rows:17,
    cellSize:15034,liquid:true,gravity:-642253,x:q16(4.85),y:-19648,z:q16(6.35),matId:Mat.Sea});
  const renderer=liquidRaster(source.device,frame,lut,shadow,'rgba16float',real??mesh);
  const pass={setPipeline:vi.fn(),setBindGroup:vi.fn(),setVertexBuffer:vi.fn(),setIndexBuffer:vi.fn(),
    drawIndexed:vi.fn(),draw:vi.fn()};
  const draw=()=>renderer.draw(pass as unknown as GPURenderPassEncoder);
  return {world,buffers,groups,pipelines,views,uploads,frame,lut,shadow,source,mesh,pond,renderer,pass,draw};
}

describe('one continuous liquid surface in the island render pass',()=>{
  it('reuses the live spectral map across steps, swaps it on replacement and detaches it on removal',()=>{
    const {renderer,source,pond,groups,uploads,pipelines,views,draw,pass}=fixture();
    const firstView={} as GPUTextureView,secondView={} as GPUTextureView;
    const a={createView:vi.fn(()=>firstView)} as unknown as GPUTexture;
    const b={createView:vi.fn(()=>secondView)} as unknown as GPUTexture;
    const pathA={} as GPUBuffer,pathB={} as GPUBuffer;
    for(const [light,paths] of [[a,pathA],[a,pathA],[b,pathA],[b,pathB],[undefined,undefined]] as const){
      renderer.prepare({...source,waterPaths:paths},pond,211,light,4192);
      draw();
    }
    expect(pipelines).toHaveLength(2);
    expect(groups).toHaveLength(4);
    const bound=(i:number,binding:number)=>Array.from(groups[i]!.entries).find(e=>e.binding===binding)?.resource;
    expect(bound(0,4)).toBe(firstView);
    expect(bound(1,4)).toBe(secondView);
    expect(bound(0,5)).toBeDefined();
    expect(bound(1,5)).toBe(bound(0,5));
    expect((bound(0,6) as GPUBufferBinding).buffer).toBe(pathA);
    expect((bound(2,6) as GPUBufferBinding).buffer).toBe(pathB);
    expect(bound(3,4)).toBeUndefined();
    expect(bound(3,5)).toBeUndefined();
    expect(bound(3,6)).toBeUndefined();
    expect(a.createView).toHaveBeenCalledOnce();
    expect(b.createView).toHaveBeenCalledTimes(2);
    expect(views.every(v=>v[19]===4192)).toBe(true);
    expect(uploads).toHaveLength(2);
    expect(pass.drawIndexed).toHaveBeenCalledTimes(5);
    renderer.dispose();
  });

  it('uploads only populated integer ranges, projects against the submitted camera and writes the pond pick token',()=>{
    const {renderer,pipelines,buffers,groups,uploads,frame,lut,shadow,source,views,pond,mesh,draw,pass}=fixture();
    renderer.prepare(source,undefined,0);
    draw();
    expect(buffers).toHaveLength(1);
    expect(groups).toHaveLength(0);
    expect(pass.drawIndexed).not.toHaveBeenCalled();
    renderer.prepare(source,pond,211);
    draw();
    expect(mesh.update).toHaveBeenCalledWith(pond);
    expect(pipelines).toHaveLength(1);
    expect(pipelines[0]).toMatchObject({
      primitive:{topology:'triangle-list',cullMode:'none'},
      multisample:{count:4},
      depthStencil:{depthWriteEnabled:true,depthCompare:'less-equal',format:'depth24plus'},
      vertex:{buffers:[{arrayStride:32,attributes:[
        {shaderLocation:0,format:'sint32x4',offset:0},{shaderLocation:1,format:'sint32x4',offset:16},
      ]}]},
    });
    expect(Array.from(pipelines[0]!.fragment!.targets)[1]).toEqual({format:'rgba8unorm'});
    const entries=Array.from(groups[0]!.entries);
    const resource=(binding:number)=>entries.find(e=>e.binding===binding)!.resource;
    const buffer=(binding:number)=>(resource(binding) as GPUBufferBinding).buffer;
    expect(buffer(0)).toBe(frame);
    expect(buffer(1)).toBe(source.geometry);
    expect(buffer(2)).toBe(source.rawRgb);
    expect(resource(3)).toBe(shadow);
    expect(buffer(11)).toBe(renderer.view);
    expect(buffer(13)).toBe(lut);
    const cam=source.camera;
    expect(views[0]).toEqual([...cam.posQ10,211,...source.sunQ14,1945,
      ...cam.r,cam.width,...cam.u,cam.height,...cam.f,3850,
      pond.centre.x,-19648,pond.centre.z,Mat.Sea]);
    expect(uploads).toEqual([mesh.vertexCount*32,mesh.indexCount*4]);
    expect(pass.setIndexBuffer).toHaveBeenCalledWith(buffers[2],'uint32');
    expect(pass.drawIndexed).toHaveBeenCalledWith(mesh.indexCount);
    expect(pass.draw).not.toHaveBeenCalled();
  });

  it('retains the high-water buffers through simulation, held frames, camera movement and physical resize',()=>{
    const {renderer,source,mesh,pond,draw,pass,buffers,uploads,groups,views}=fixture();
    const alternate={...source,geometry:{} as GPUBuffer};
    for(let i=0;i<20;i++){
      renderer.prepare(i&1?source:alternate,pond,1025);
      draw();
    }
    expect(pass.drawIndexed).toHaveBeenCalledTimes(20);
    expect(groups).toHaveLength(2);
    expect(buffers.map(b=>b.size)).toEqual([96,4096,4096]);
    expect(uploads).toEqual([4096,1536]);
    mesh.revision++;mesh.vertexCount=320;mesh.indexCount=1368;
    renderer.prepare(source,pond,1025);
    draw();
    expect(uploads.slice(-2)).toEqual([10240,5472]);
    expect(buffers.slice(-2).map(b=>b.size)).toEqual([16384,8192]);
    expect(buffers[1]!.destroy).toHaveBeenCalledOnce();
    expect(buffers[2]!.destroy).toHaveBeenCalledOnce();
    mesh.revision++;mesh.vertexCount=68;mesh.indexCount=132;
    renderer.prepare(source,pond,1025);
    draw();
    const resized={...source,geometry:{} as GPUBuffer,rawRgb:{} as GPUBuffer,
      camera:{...source.camera,width:600,height:1600,posQ10:[100,16000,5000] as const}};
    renderer.prepare(resized,pond,1900);draw();
    expect(views.at(-1)!.slice(0,4)).toEqual([100,16000,5000,1900]);
    expect(views.at(-1)![11]).toBe(600);
    expect(views.at(-1)![15]).toBe(1600);
    expect(buffers).toHaveLength(5);
    expect(uploads).toEqual([4096,1536,10240,5472,2176,528]);
    expect(groups).toHaveLength(3);
    renderer.dispose();
    for(const b of buffers)expect(b.destroy).toHaveBeenCalledOnce();
  });

  it('removes the lake cutout and prevents stale picking when the fluid is empty or absent',()=>{
    const {renderer,source,mesh,pond,draw,pass,views}=fixture();
    renderer.prepare(source,pond,245);draw();
    mesh.indexCount=0;mesh.revision++;
    renderer.prepare(source,pond,245);draw();
    expect(views.at(-1)![3]).toBe(0);
    mesh.indexCount=126;mesh.revision++;
    renderer.prepare(source,pond,345);draw();
    expect(views.at(-1)![3]).toBe(345);
    renderer.prepare(source,undefined,0);draw();
    expect(views.at(-1)![3]).toBe(0);
    expect(pass.drawIndexed.mock.calls).toEqual([[384],[126]]);
  });
});

it('submits one real indexed basin and restores its exact integer vertex and index stream after an impact',()=>{
  const mesh=new LiquidMesh();
  const {world,renderer,source,pond,uploads,draw,pass}=fixture(mesh);
  const submit=()=>{
    renderer.prepare(source,pond,77);
    draw();
    expect(pass.drawIndexed).toHaveBeenLastCalledWith(mesh.indexCount);
  };
  submit();
  expect(mesh.indexCount).toBeGreaterThan(0);
  expect(mesh.indexCount%3).toBe(0);
  expect(uploads).toEqual([mesh.vertexCount*32,mesh.indexCount*4]);
  const rest=mesh.vertices.slice(0,mesh.vertexCount*8);
  const triangles=mesh.indices.slice(0,mesh.indexCount);
  const before=mesh.revision;
  submit();
  expect(mesh.revision).toBe(before);
  expect(uploads).toHaveLength(2);
  expect(world.splash(pond.id,pond.centre.x,pond.centre.z,16376)).toBe(true);
  for(let tick=0;tick<7;tick++)world.step();
  submit();
  expect(mesh.revision).toBeGreaterThan(before);
  expect(mesh.vertices.subarray(0,mesh.vertexCount*8).some((v,i)=>i%8===1&&v>pond.centre.y+3277)).toBe(true);
  expect(uploads.slice(-2)).toEqual([mesh.vertexCount*32,mesh.indexCount*4]);
  world.hold(pond.id);world.seek(7);
  submit();
  expect(mesh.vertexCount*8).toBe(rest.length);
  expect(mesh.indexCount).toBe(triangles.length);
  expect(rest.every((v,i)=>mesh.vertices[i]===v)).toBe(true);
  expect(triangles.every((v,i)=>mesh.indices[i]===v)).toBe(true);
  expect(pass.drawIndexed).toHaveBeenCalledTimes(4);
  expect(pass.draw).not.toHaveBeenCalled();
  world.release();renderer.dispose();
});
