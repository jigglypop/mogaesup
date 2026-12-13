/** Single source of CSS hit-test space and the matching WebGPU frame dimensions. */
export type ViewportSize = {
  width:number; height:number; cssWidth:number; cssHeight:number; dpr:number;
  rect:DOMRect;
};
const cached = new WeakMap<HTMLElement,ViewportSize>();
export const islandViewport = (node:HTMLElement) => cached.get(node);
export const pointerRect = (node:HTMLElement) => cached.get(node)?.rect ?? node.getBoundingClientRect();

type History = { destroy():void };
type HistoryType = {
  maskBytes(width:number,height:number):number;
  new(device:GPUDevice, pipelines:unknown, width:number, height:number,
    capture:GPUBuffer, sky:GPUBuffer, geometry:GPUBuffer, aux:GPUBuffer, depth:number):History;
};
type Layouts = { History:HistoryType; hdrPipelines:unknown; post:GPUBindGroupLayout };
type Extent = { nativeW:number; nativeH:number };

// Only these buffers scale with the number of island pixels. In island mode
// particle and display history have constant 16/4-byte placeholders.
const strides = {
  worldGBuf:32, worldGBufB:32, worldAuxBuf:16, hdrHistA:8, hdrHistB:8,
  postTmpRgbBuf:4, postSatHBuf:16, postSatVBuf:16, curRawRgbBuf:4,
};
const targets = Object.keys(strides) as (keyof typeof strides)[];
type StableBuffer = 'skyEnvLutBuf'|'cameraPostUniformBuf'|'particleHdrBuf'|'autoExpBuf'|
  'displayUniformBuf'|'taaRgbA'|'taaRgbB'|'worldUniformBuf'|'tlasNodeBuf'|'instBuf'|
  'blasNodeBuf'|'triBuf'|'texAtlasBuf';

/** The versioned SDK integration in vite/resize.ts calls into this interface
 * after init and before any bind groups are read in the engine's existing RAF. */
export type WorldTargets = Extent & Record<keyof typeof strides | StableBuffer | 'hdrCapture',GPUBuffer> & {
  device:GPUDevice;
  hdrHistory:History|null;
  hdrDepth:number;
  hasPrevFrame:boolean;
  directCanvasStorage:boolean;
  storageTex:GPUTexture|null;
  worldTraceLayout:GPUBindGroupLayout;
  worldDisplayLayout:GPUBindGroupLayout;
  worldTraceBGs:GPUBindGroup[];
  cameraPostBGs:GPUBindGroup[];
  displayOffscreenBGs:GPUBindGroup[];
};

function validate(device:GPUDevice,width:number,height:number) {
  const limits=device.limits;
  if (Math.max(width,height)>limits.maxTextureDimension2D ||
      width*height*32 > Math.min(limits.maxStorageBufferBindingSize,limits.maxBufferSize)) {
    throw new RangeError('Island viewport exceeds WebGPU device limits ('+width+' × '+height+')');
  }
}

function resizeTargets(world:WorldTargets, setup:Layouts, width:number, height:number) {
  const {device}=world;
  const {History,hdrPipelines,post}=setup;
  const pixels=width*height;
  const bytes=12*pixels+(hdrPipelines?History.maskBytes(width,height):0);
  // The previous command queue submission has already taken ownership of
  // its frame. Retire these before allocating replacements during live drag.
  world.hdrHistory?.destroy();
  world.hdrHistory=null;
  world.hdrCapture.destroy();
  world.storageTex?.destroy();
  for (const name of targets) world[name].destroy();
  world.hdrCapture=device.createBuffer({label:'island HDR capture', size:bytes, usage:0x8c});
  for (const name of targets) {
    const usage=name==='worldGBuf' || name==='worldGBufB' ? 0x84 : 0x80;
    world[name]=device.createBuffer({label:'island '+name,size:pixels*(name==='worldAuxBuf' && pixels*64<=Math.min(device.limits.maxStorageBufferBindingSize,device.limits.maxBufferSize) ? 64 : strides[name]),usage});
  }
  if (hdrPipelines) world.hdrHistory=new History(device,hdrPipelines,width,height,
    world.hdrCapture,world.skyEnvLutBuf,world.worldGBuf,world.worldAuxBuf,world.hdrDepth);
  const buffers=(list:GPUBuffer[])=>list.map((buffer,binding)=>({binding,resource:{buffer}}));
  const g=[world.worldGBuf,world.worldGBufB];
  const history=[world.hdrHistA,world.hdrHistB];
  world.worldTraceBGs=g.map(buffer=>device.createBindGroup({
    layout:world.worldTraceLayout, entries:buffers([world.worldUniformBuf,world.tlasNodeBuf,world.instBuf,
      world.blasNodeBuf,world.triBuf,world.skyEnvLutBuf,world.texAtlasBuf,buffer,world.hdrCapture,world.worldAuxBuf]),
  }));
  world.cameraPostBGs=g.map((buffer,i)=>device.createBindGroup({
    layout:post,entries:buffers([world.cameraPostUniformBuf,world.hdrCapture,buffer,world.particleHdrBuf,
      world.autoExpBuf,world.curRawRgbBuf,world.postTmpRgbBuf,history[1-i]!,history[i]!,g[1-i]!,
      world.postSatHBuf,world.postSatVBuf]),
  }));
  if (!world.directCanvasStorage) {
    const storage=device.createTexture({size:[width,height],format:'rgba8unorm',usage:0x09});
    world.storageTex=storage;
    const taa=[world.taaRgbA,world.taaRgbB];
    world.displayOffscreenBGs=g.map((buffer,i)=>device.createBindGroup({
      layout:world.worldDisplayLayout,entries:[
        ...buffers([world.displayUniformBuf,buffer,world.curRawRgbBuf,taa[1-i]!,taa[i]!]),
        { binding:5,resource:storage.createView() },
      ],
    }));
  }
  world.hasPrevFrame=false;
}

/** ResizeObserver and window signals only invalidate. The engine consumes the
 * newest layout exactly once just before constructing its next camera. This
 * avoids two competing RAFs, clearing the canvas after draw or losing input. */
export function createIslandViewport(canvas:HTMLCanvasElement) {
  let dirty=true, closed=false;
  let metadata:Layouts|undefined;
  const invalidate=()=>{ dirty=true; };
  const observer=typeof ResizeObserver!=='undefined' ? new ResizeObserver(invalidate) : undefined;
  observer?.observe(canvas);
  window.addEventListener('resize',invalidate);
  window.addEventListener('scroll',invalidate,true);

  function measure() {
    if (closed) return;
    // Sampling client size also covers a layout change before observer delivery.
    const cssWidth=canvas.clientWidth, cssHeight=canvas.clientHeight;
    if (!cssWidth || !cssHeight) return;
    // Keep CSS coordinates independent of the capped physical render target.
    const dpr=Math.min(1.5,window.devicePixelRatio || 1);
    const prior=cached.get(canvas);
    if (!dirty && cssWidth===prior?.cssWidth && cssHeight===prior.cssHeight && dpr===prior.dpr) return;
    dirty=false;
    const rect=canvas.getBoundingClientRect();
    if (prior && prior.cssWidth===cssWidth && prior.cssHeight===cssHeight && prior.dpr===dpr &&
        rect.width===prior.rect.width && rect.height===prior.rect.height &&
        rect.left===prior.rect.left && rect.top===prior.rect.top) return;
    const width=Math.max(1,Math.round(cssWidth*dpr)), height=Math.max(1,Math.round(cssHeight*dpr));
    const next={width,height,cssWidth,cssHeight,rect,dpr};
    cached.set(canvas,next);
    return next;
  }

  return {
    initial(world:Extent & {device:GPUDevice}) {
      const size=measure();
      if (!size) return;
      validate(world.device,size.width,size.height);
      world.nativeW=size.width;
      world.nativeH=size.height;
    },
    ready(History:HistoryType,hdrPipelines:unknown,post:GPUBindGroupLayout) {
      if (!closed) metadata={History,hdrPipelines,post};
    },
    frame(world:WorldTargets) {
      if (!metadata || closed) return;
      const next=measure();
      if (!next) return;
      const {width,height}=next;
      if (world.nativeW===width && world.nativeH===height) return;
      validate(world.device,width,height);
      resizeTargets(world,metadata,width,height);
      world.nativeW=width;
      world.nativeH=height;
      if (canvas.width!==width) canvas.width=width;
      if (canvas.height!==height) canvas.height=height;
    },
    dispose() {
      closed=true;
      observer?.disconnect();
      window.removeEventListener('resize',invalidate);
      window.removeEventListener('scroll',invalidate,true);
      cached.delete(canvas);
      metadata=undefined;
    },
  };
}

// Divide last. Normalizing first loses one pixel for exact boundaries such as 210/825.
export function pickPixel(offset:number,cssSize:number,physicalSize:number) {
  return Math.min(physicalSize-1,Math.max(0,Math.floor(offset*physicalSize/cssSize)));
}
