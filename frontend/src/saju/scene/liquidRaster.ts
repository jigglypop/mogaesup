import type { WorldSurface } from 'thousand/eye';
import { lutWGSL } from '../../grain/materials/kernel';
import { liquidOpticsWGSL, liquidViewWGSL } from '../../grain/materials/liquidOptics';
import { opticsWGSL } from '../../grain/materials/optics';
import type { TimeEntity } from '../../grain/rewind/entity';

type Surface=WorldSurface & {rawRgb?:GPUBuffer;waterPaths?:GPUBuffer};
type Mesh={
  readonly revision:number;
  readonly vertices:Int32Array;
  readonly indices:Uint32Array;
  readonly vertexCount:number;
  readonly indexCount:number;
  update(f:TimeEntity):void;
};

// The photon map is linear RGB from the same spectral transport pass as the
// coast. Convert only at the texture boundary. During asynchronous startup
// the material still transports light, with unit irradiance and no caustics.
const spectralWGSL=/* wgsl */ `
@group(0) @binding(4) var pondIrradiance:texture_2d<f32>;
@group(0) @binding(5) var pondFilter:sampler;
fn photonAt(bed:vec2i)->vec3i {
  let uv=.1+.8*fract(vec2f(bed)/(vec2f(7.68,5.632)*1024.));
  let light=textureSampleLevel(pondIrradiance,pondFilter,uv,0.).rgb;
  return vec3i(clamp(light*vec3f(1.28,1.13,1.07),vec3f(.21),vec3f(3.1))*4096.+.5);
}
`;
const steadyWGSL='fn photonAt(bed:vec2i)->vec3i{return vec3i(4096);}';
const tracedWGSL=/* wgsl */ `
@group(0) @binding(6) var<storage,read> pondPaths:array<vec4u>;
fn waterPathAt(i:i32)->vec4u{return pondPaths[i];}
`;
const noTraceWGSL='fn waterPathAt(i:i32)->vec4u{return vec4u(0);}';

// Only the raster ABI crosses the integer boundary. Integers are interpolated
// in their native units and quantized back before any shading takes place.
const liquidRasterWGSL=/* wgsl */ `
struct Frame { clip:mat4x4f, light:mat4x4f };
@group(0) @binding(0) var<uniform> frame:Frame;
@group(0) @binding(3) var sunMap:texture_depth_2d;
fn lightExtent()->vec2i {return vec2i(textureDimensions(sunMap));}
fn sunDepth(p:vec2i)->i32 {return i32(textureLoad(sunMap,p,0)*1048576.0);}

struct SurfaceVertex {
  @builtin(position) clip:vec4f,
  @location(0) @interpolate(perspective,centroid) point:vec3f,
  @location(1) @interpolate(perspective,centroid) normalFoam:vec4f,
  @location(2) @interpolate(perspective,centroid) path:f32,
  @location(3) @interpolate(perspective,centroid) light:vec3f,
};
@vertex fn surface(@location(0) a:vec4i,@location(1) b:vec4i)->SurfaceVertex {
  let point=vec3f(a.xyz);
  let world=vec4f(point/65536.0,1);
  let light=frame.light*world;
  return SurfaceVertex(frame.clip*world,point,vec4f(vec4i(a.w,b.xyz)),f32(b.w),light.xyz);
}
struct WaterSample { @location(0) color:vec4f, @location(1) token:vec4f };
@fragment fn shade(v:SurfaceVertex)->WaterSample {
  let uv=(v.light.xy*vec2f(0.5,-0.5)+0.5)*vec2f(lightExtent())*16.0;
  let shadowAt=vec3i(vec2i(uv),i32(v.light.z*1048576.0));
  let rgb=waterLight(vec3i(v.point),vec3i(v.normalFoam.xyz),i32(v.normalFoam.w),i32(v.path),vec2i(v.clip.xy),shadowAt);
  if(rgb.a<=0){discard;}
  return WaterSample(vec4f(rgb)/4096.0,unpack4x8unorm(u32(water.eyeToken.w)));
}
`;

// Grow to a geometric high-water mark. Keep across viewport resizes and
// scrubbing, never reserve the solver's entire worst-case capacity by default.
function stream(device:GPUDevice,label:string,usage:number){
  let storage:GPUBuffer|undefined;
  return {
    upload(words:Int32Array|Uint32Array,length:number){
      const bytes=length*4;
      if(!storage||storage.size<bytes){
        let capacity=4096;
        while(capacity<bytes)capacity*=2;
        capacity=Math.min(capacity,words.byteLength);
        const next=device.createBuffer({label,usage:usage|0x08,size:capacity});
        storage?.destroy();
        storage=next;
      }
      device.queue.writeBuffer(storage,0,words.buffer as ArrayBuffer,words.byteOffset,bytes);
      return storage;
    },
    dispose(){storage?.destroy();storage=undefined;},
  };
}

export function liquidRaster(device:GPUDevice,frame:GPUBuffer,lut:GPUBuffer,
    shadow:GPUTextureView,format:GPUTextureFormat,mesh:Mesh) {
  const blend:GPUBlendComponent={srcFactor:'one',dstFactor:'one-minus-src-alpha'};
  function build(transport:string) {
    const module=device.createShaderModule({label:'island liquid interface',
      code:lutWGSL+opticsWGSL+liquidViewWGSL+transport+liquidOpticsWGSL+liquidRasterWGSL});
    return device.createRenderPipeline({
    label:'island continuous liquid surface',layout:'auto',
    vertex:{module,entryPoint:'surface',buffers:[{arrayStride:32,attributes:[
      {shaderLocation:0,format:'sint32x4',offset:0},
      {shaderLocation:1,format:'sint32x4',offset:16},
    ]}]},
    fragment:{module,entryPoint:'shade',targets:[
      {format,blend:{color:blend,alpha:blend}},{format:'rgba8unorm'},
    ]},
    primitive:{topology:'triangle-list',frontFace:'ccw',cullMode:'none'},
    depthStencil:{format:'depth24plus',depthCompare:'less-equal',depthWriteEnabled:true},
    multisample:{count:4},
    });
  }
  const pipelines:GPURenderPipeline[]=[];
  let filter:GPUSampler|undefined;
  let pipeline:GPURenderPipeline;
  const data=new Int32Array(24);
  const view=device.createBuffer({label:'liquid view and pond id',size:data.byteLength,usage:0x48});
  const vertices=stream(device,'liquid Q16 vertices',0x20);
  const indices=stream(device,'liquid triangle indices',0x10);
  // The two tracer visibility buffers alternate. Both bindings remain valid
  // until the SDK replaces its pixel buffers on a physical resize.
  const groups=new WeakMap<GPUBuffer,{source:GPUBuffer;light?:GPUTexture;paths?:GPUBuffer;group:GPUBindGroup}>();
  let current:GPUBindGroup|undefined;
  let vertex:GPUBuffer|undefined,index:GPUBuffer|undefined;
  let revision=-1;
  let body:TimeEntity|undefined;
  return {
    view,
    prepare(surface:Surface,fluid:TimeEntity|undefined,token:number,light?:GPUTexture,tanHalfYQ14=3850) {
      current=undefined;
      if(!fluid||fluid.destroyed||!token){
        if(data[3]){
          data[3]=0;
          device.queue.writeBuffer(view,0,data);
        }
        return;
      }
      mesh.update(fluid);
      if(!mesh.indexCount||!mesh.vertexCount){
        data[3]=0;
        device.queue.writeBuffer(view,0,data);
        return;
      }
      if(body!==fluid||revision!==mesh.revision){
        vertex=vertices.upload(mesh.vertices,mesh.vertexCount*8);
        index=indices.upload(mesh.indices,mesh.indexCount);
        body=fluid;
        revision=mesh.revision;
      }
      const {camera,sunQ14,geometry,rawRgb,waterPaths}=surface;
      if(!rawRgb)throw new Error('Missing Thousand Eye opaque RGB10 surface');
      const anchor=fluid.centre;
      data.set(camera.posQ10);data[3]=token;
      data.set(sunQ14,4);
      data[7]=Math.max(0,(Math.min(fluid.cols,fluid.rows)*fluid.cellSize>>7)-51);
      data.set(camera.r,8);data[11]=camera.width;
      data.set(camera.u,12);data[15]=camera.height;
      data.set(camera.f,16);data[19]=Math.max(1,tanHalfYQ14);
      data[20]=anchor.x;data[21]=anchor.y;data[22]=anchor.z;data[23]=fluid.matId;
      device.queue.writeBuffer(view,0,data);
      let cached=groups.get(geometry);
      const mode=(light?1:0)+(waterPaths?2:0);
      pipeline=pipelines[mode]??=build((light?spectralWGSL:steadyWGSL)+(waterPaths?tracedWGSL:noTraceWGSL));
      if(!cached||cached.source!==rawRgb||cached.light!==light||cached.paths!==waterPaths){
        const photons:GPUBindGroupEntry[]=[];
        if(light){
          filter??=device.createSampler({minFilter:'linear',magFilter:'linear',addressModeU:'repeat',addressModeV:'repeat'});
          photons.push({binding:4,resource:light.createView()},{binding:5,resource:filter});
        }
        if(waterPaths)photons.push({binding:6,resource:{buffer:waterPaths}});
        const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[
          {binding:0,resource:{buffer:frame}},{binding:1,resource:{buffer:geometry}},
          {binding:2,resource:{buffer:rawRgb}},{binding:3,resource:shadow},
          ...photons,{binding:11,resource:{buffer:view}},{binding:13,resource:{buffer:lut}},
        ]});
        cached={source:rawRgb,light,paths:waterPaths,group};
        groups.set(geometry,cached);
      }
      current=cached.group;
    },
    draw(pass:GPURenderPassEncoder){
      if(!current||!vertex||!index)return;
      pass.setPipeline(pipeline);
      pass.setBindGroup(0,current);
      pass.setVertexBuffer(0,vertex);
      pass.setIndexBuffer(index,'uint32');
      pass.drawIndexed(mesh.indexCount);
    },
    dispose(){vertices.dispose();indices.dispose();view.destroy();},
  };
}
