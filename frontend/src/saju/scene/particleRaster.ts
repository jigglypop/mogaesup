import type { WorldCameraFrame } from 'thousand/eye';
import { SLOTS, Particle, type ParticleField } from '../../grain/materials/effects';
import { lutWGSL } from '../../grain/materials/kernel';
import { particleOpticsWGSL } from '../../grain/materials/particleOptics';

// Raster boundary only. Project with the island's submitted matrix, interpolate
// the local coordinates and convert premultiplied linear Q12 for the attachment.
const particleRasterWGSL=/* wgsl */ `
struct Frame { clip:mat4x4f };
@group(0) @binding(0) var<uniform> frame:Frame;
struct Vertex {
  @builtin(position) clip:vec4f,
  @location(0) uv:vec2f,
  @location(1) @interpolate(flat) style:vec4i,
};
fn project(g:Glyph)->Vertex {
  if(g.style.x==0){return Vertex(vec4f(0,0,-1,1),vec2f(0),vec4i(0));}
  let clip=frame.clip*vec4f(vec3f(g.point)/65536.0,1);
  return Vertex(clip,vec2f(g.uv),g.style);
}
@vertex fn solid(@builtin(vertex_index) v:u32,@builtin(instance_index) i:u32)->Vertex {
  return project(glyphAt(v,i,true));
}
@vertex fn soft(@builtin(vertex_index) v:u32,@builtin(instance_index) i:u32)->Vertex {
  return project(glyphAt(v,i,false));
}
@fragment fn shade(v:Vertex)->@location(0) vec4f {
  let color=particleShade(vec2i(v.uv),v.style);
  if(color.a==0){discard;}
  return vec4f(color)/4096.0;
}
`;

const SNOW_COUNT=1536;
type Source=Pick<ParticleField,'tick'|'wind'|'snow'|'drawData'|'count'>;

export function particleRaster(device:GPUDevice,frame:GPUBuffer,lut:GPUBuffer,format:GPUTextureFormat) {
  const module=device.createShaderModule({label:'island particle optics',
    code:lutWGSL+particleOpticsWGSL+particleRasterWGSL});
  const axes=new Int32Array(16);
  const lens=device.createBuffer({label:'particle camera and tick',size:axes.byteLength,usage:0x48});
  const rows=device.createBuffer({label:'particle instance stream',size:SLOTS*32,usage:0x88});
  const component:GPUBlendComponent={srcFactor:'one',dstFactor:'one-minus-src-alpha'};
  function layer(solid:boolean) {
    const color:GPUColorTargetState=solid?{format}:{format,blend:{color:component,alpha:component}};
    const pipeline=device.createRenderPipeline({
      label:solid?'island solid particles':'island translucent particles',layout:'auto',
      vertex:{module,entryPoint:solid?'solid':'soft'},
      // Effects must never take ownership of the island's pick buffer.
      fragment:{module,entryPoint:'shade',targets:[color,{format:'rgba8unorm',writeMask:0}]},
      depthStencil:{format:'depth24plus',depthCompare:'less-equal',depthWriteEnabled:solid},
      multisample:{count:4},
    });
    const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[
      {binding:0,resource:{buffer:frame}},{binding:1,resource:{buffer:lens}},
      {binding:2,resource:{buffer:rows}},{binding:13,resource:{buffer:lut}},
    ]});
    return (pass:GPURenderPassEncoder,count:number)=>{
      pass.setPipeline(pipeline);
      pass.setBindGroup(0,group);
      pass.draw(6,count);
    };
  }
  const drawSolid=layer(true),drawSoft=layer(false);
  return {
    draw(pass:GPURenderPassEncoder,camera:WorldCameraFrame,source:Source) {
      const {tick,wind,snow,count,drawData}=source;
      if(!count&&!snow)return;
      let solid=false,soft=snow;
      for(let j=3;j<count*8&&!(solid&&soft);j+=8) {
        const kind=drawData[j];
        if(kind===Particle.Grain||kind===Particle.Leaf||kind===Particle.Blade||kind===Particle.Ball)solid=true;
        else if(kind===Particle.Core||kind===Particle.Arc||kind===Particle.Flame||kind===Particle.Smoke)soft=true;
      }
      if(!solid&&!soft)return;
      axes.set(camera.r); axes[3]=tick;
      axes.set(camera.u,4); axes[7]=wind;
      axes.set(camera.f,8); axes[11]=count;
      axes.set(camera.posQ10,12); axes[15]=camera.height;
      device.queue.writeBuffer(lens,0,axes);
      if(count)device.queue.writeBuffer(rows,0,drawData.buffer as ArrayBuffer,drawData.byteOffset,count*32);
      if(solid)drawSolid(pass,count);
      if(soft)drawSoft(pass,count+(snow?SNOW_COUNT:0));
    },
    dispose(){rows.destroy();lens.destroy();},
  };
}
