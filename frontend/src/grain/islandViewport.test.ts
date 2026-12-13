import { pickPixel } from './islandViewport';
import { afterEach, expect, it, vi } from 'vitest';
import { createIslandViewport, islandViewport, pointerRect, type WorldTargets } from './islandViewport';
import { PerspectiveCamera, Raycaster, Vector2, Vector3 } from './scene';
import { syncActorCamera } from '../saju/scene/ActorLayer';

const originalDpr=Object.getOwnPropertyDescriptor(window,'devicePixelRatio');
afterEach(()=>{
  vi.unstubAllGlobals();
  if (originalDpr) Object.defineProperty(window,'devicePixelRatio',originalDpr);
});

function fixture(directCanvasStorage=true) {
  const buffers:{size:number;destroy:ReturnType<typeof vi.fn>}[]=[];
  const views:{destroy:ReturnType<typeof vi.fn>}[]=[];
  const device={
    limits:{maxBufferSize:268435456,maxStorageBufferBindingSize:268435456,maxTextureDimension2D:8192},
    createBuffer({size}:{size:number}) {
      const b={size,destroy:vi.fn()};
      buffers.push(b);
      return b;
    },
    createTexture() {
      const texture={createView:()=>({}),destroy:vi.fn()};
      views.push(texture);
      return texture;
    },
    createBindGroup:vi.fn(layout=>layout),
  };
  const blank=()=>device.createBuffer({size:4});
  const world={
    nativeW:0,nativeH:0,device,hasPrevFrame:true,hdrDepth:2,hdrHistory:{destroy:vi.fn()},
    taaRgbA:blank(),taaRgbB:blank(),hdrCapture:blank(),hdrHistA:blank(),hdrHistB:blank(),
    postTmpRgbBuf:blank(),postSatHBuf:blank(),postSatVBuf:blank(),curRawRgbBuf:blank(),
    worldGBuf:blank(),worldGBufB:blank(),worldAuxBuf:blank(),
    worldUniformBuf:blank(),tlasNodeBuf:blank(),instBuf:blank(),blasNodeBuf:blank(),triBuf:blank(),
    skyEnvLutBuf:blank(),texAtlasBuf:blank(),cameraPostUniformBuf:blank(),particleHdrBuf:blank(),
    autoExpBuf:blank(),displayUniformBuf:blank(),worldTraceLayout:{},worldDisplayLayout:{},
    directCanvasStorage,storageTex:directCanvasStorage ? null : device.createTexture(),
  } as unknown as WorldTargets;
  class History {
    static maskBytes(){return 32;}
    destroy=vi.fn();
  }
  return {world,device,History,buffers,views};
}

it.each([true,false])('coalesces physical sizes, camera, raycasts and HDR ping-pong in the same RAF (direct=%s)',direct=>{
  let observe=()=>{};
  const disconnect=vi.fn();
  vi.stubGlobal('ResizeObserver',class {
    constructor(callback:()=>void){observe=callback;}
    observe() {}
    disconnect=disconnect;
  });
  let cssWidth=160,cssHeight=91,left=9,top=14;
  const rect=vi.fn(()=>new DOMRect(left,top,cssWidth,cssHeight));
  const canvas=document.createElement('canvas');
  Object.defineProperties(canvas,{clientWidth:{get:()=>cssWidth},clientHeight:{get:()=>cssHeight},getBoundingClientRect:{value:rect}});
  const {world,device,History,buffers,views}=fixture(direct);
  const viewport=createIslandViewport(canvas);
  const dpr=(value:number)=>Object.defineProperty(window,'devicePixelRatio',{value,configurable:true});
  dpr(0.75);
  viewport.initial(world);
  canvas.width=world.nativeW; canvas.height=world.nativeH;
  expect([canvas.width,canvas.height]).toEqual([120,68]); // no legacy min-size stretch
  viewport.ready(History,{},{} as GPUBindGroupLayout);
  const persistent=[world.tlasNodeBuf,world.blasNodeBuf,world.triBuf,world.instBuf,world.autoExpBuf];
  const camera=new PerspectiveCamera(30,1,0.05,2400);
  let frameIndex=0;
  for(const [w,h,r] of [[2048,175,1],[130,1940,1.25],[910,910,1.5],[453,865,2],[1281,211,1.75],
      [89,1780,1],[4000,90,1],[75,1900,2],[375,667,3],[1600,901,1.25],[1360,820,1],[1360,820,2]] as const){
    const before=buffers.length,previous=world.worldGBuf,priorCalls=rect.mock.calls.length;
    cssWidth=292;cssHeight=354;
    observe(); window.dispatchEvent(new Event('resize')); observe();
    cssWidth=w;cssHeight=h;left+=3;top+=2;dpr(r);
    if(frameIndex!==11) observe();
    expect(world.worldGBuf).toBe(previous);
    viewport.frame(world);
    const width=Math.round(w*Math.min(r,1.5)),height=Math.round(h*Math.min(r,1.5));
    expect(islandViewport(canvas)?.dpr).toBe(Math.min(r,1.5));
    expect([world.nativeW,world.nativeH,canvas.width,canvas.height]).toEqual([width,height,width,height]);
    expect(pointerRect(canvas)).toMatchObject({left,top,width:w,height:h});
    expect(rect).toHaveBeenCalledTimes(priorCalls+1);
    expect(previous.destroy).toHaveBeenCalledOnce();
    expect(buffers.length-before).toBe(10);
    expect(world.hdrCapture.size).toBe(width*height*12+32);
    expect(world.worldGBuf.size).toBe(width*height*32);
    expect(world.hasPrevFrame).toBe(false);
    expect(world.worldTraceBGs).toHaveLength(2);
    expect(world.cameraPostBGs).toHaveLength(2);
    if(!direct) {
      expect(world.displayOffscreenBGs).toHaveLength(2);
      expect(views.at(-2)!.destroy).toHaveBeenCalledOnce();
    }
    for (const b of persistent) expect(b.destroy).not.toHaveBeenCalled();
    const frame={width,height,frameIndex:frameIndex++,posQ10:[0,0,10240],r:[16384,0,0],u:[0,16384,0],f:[0,0,-16384]} as const;
    syncActorCamera(camera,frame);
    expect(camera.aspect).toBe(width/height);
    const matrix=camera.projectionMatrix.elements;
    expect(matrix[5]!/matrix[0]!).toBeCloseTo(camera.aspect,9);
    const point=new Vector3(.02,.04,0);
    const ndc=point.clone().project(camera);
    const hit=pointerRect(canvas);
    const clientX=left+(1+ndc.x)*w/2,clientY=top+(1-ndc.y)*h/2;
    const ray=new Raycaster();
    ray.setFromCamera(new Vector2((clientX-hit.left)*2/hit.width-1,1-(clientY-hit.top)*2/hit.height),camera);
    const {origin,direction}=ray.ray;
    const t=(point.z-origin.z)/direction.z;
    expect(origin.x+t*direction.x).toBeCloseTo(point.x,8);
    expect(origin.y+t*direction.y).toBeCloseTo(point.y,8);
    viewport.frame(world);
    expect(buffers.length-before).toBe(10);
  }
  const calls=device.createBindGroup.mock.calls.length;
  top=94;
  window.dispatchEvent(new Event('scroll'));
  viewport.frame(world);
  expect(pointerRect(canvas).top).toBe(94);
  expect(device.createBindGroup).toHaveBeenCalledTimes(calls);
  cssWidth=0;cssHeight=0;
  observe();
  viewport.frame(world);
  expect(canvas.width).toBe(2040);
  viewport.dispose();
  expect(disconnect).toHaveBeenCalledOnce();
  expect(islandViewport(canvas)).toBeUndefined();
});

it('keeps exact CSS pixel boundaries through resize and rounded fractional DPR',()=>{
  expect(pickPixel(210,825,825)).toBe(210);
  for(const width of [410,825,1023,1600]){
    for(let x=0;x<width;x++)expect(pickPixel(x,width,width)).toBe(x);
  }
  expect(pickPixel(210,825,1031)).toBe(262);
  expect(pickPixel(-1,825,1031)).toBe(0);
  expect(pickPixel(825,825,1031)).toBe(1030);
});
