import type { WorldCameraFrame } from 'thousand/eye';
import { HZ } from '../../grain/rewind/fixed';
import type { VisualTime } from '../../grain/rewind/visual';
import { fireVisible, movingFire, type FireSource } from './fireSources';
import code from './fireRaster.wgsl?raw';

function resources(d:GPUDevice, frame:GPUBuffer, format:GPUTextureFormat) {
  const module=d.createShaderModule({label:'Island fire · spectral combustion',code});
  const thermal=d.createComputePipeline({layout:'auto',compute:{module,entryPoint:'emissivity'}});
  const component:GPUBlendComponent={srcFactor:'one',dstFactor:'one-minus-src-alpha'};
  const flames=d.createRenderPipeline({layout:'auto',label:'Lit hearths and rising embers',
    vertex:{module,entryPoint:'project'},
    fragment:{module,entryPoint:'illuminate',targets:[{format,blend:{color:component,alpha:component}}]}});
  const texture=d.createTexture({label:'Live thermal radiation',size:[128,128,64],dimension:'3d',usage:12,format:'rgba16float'});
  const radiation=texture.createView({dimension:'3d'});
  const sampler=d.createSampler({minFilter:'linear',magFilter:'linear'});
  const axes=new Float32Array(12);
  const lens=d.createBuffer({size:axes.byteLength,usage:0x48});
  let rows=new Float32Array(0), burners:GPUBuffer|undefined;
  let last:GPUBuffer|undefined, lastDepth:GPUTextureView|undefined;
  let solve:GPUBindGroup|undefined, draw:GPUBindGroup|undefined;
  return {
    encode(enc:GPUCommandEncoder, sites:GPUBuffer, target:GPUTextureView, depth:GPUTextureView,
           cam:WorldCameraFrame,tick:number,tan:number,fire:readonly FireSource[]) {
      if(fire.length*4>rows.length){
        rows=new Float32Array(Math.max(fire.length*8,32));
        burners?.destroy();
        burners=d.createBuffer({label:'World fire locations',size:rows.byteLength,usage:0x88});
        draw=undefined;
      }
      for(let i=0;i<fire.length;i++){
        const f=fire[i]!, k=i*4;
        rows[k]=f.x;rows[k+1]=f.y;rows[k+2]=f.z;rows[k+3]=f.scale;
      }
      for(let j=0;j<3;j++){
        axes[j]=cam.posQ10[j]!/1024;
        axes[4+j]=cam.r[j]!/16384;
        axes[8+j]=cam.u[j]!/16384;
      }
      axes[3]=tick/HZ;
      axes[7]=2*tan/cam.height;
      d.queue.writeBuffer(lens,0,axes);
      d.queue.writeBuffer(burners!,0,rows.buffer,0,fire.length*16);
      if(!solve || last!==sites){
        solve=d.createBindGroup({layout:thermal.getBindGroupLayout(0),entries:[
          {binding:0,resource:{buffer:sites}},{binding:1,resource:radiation},
        ]});
      }
      if(!draw || last!==sites || lastDepth!==depth){
        draw=d.createBindGroup({layout:flames.getBindGroupLayout(0),entries:[
          {binding:0,resource:{buffer:sites}},{binding:2,resource:{buffer:frame}},
          {binding:3,resource:{buffer:lens}},{binding:4,resource:{buffer:burners!}},
          {binding:5,resource:radiation},{binding:6,resource:sampler},{binding:7,resource:depth},
        ]});
      }
      last=sites;lastDepth=depth;
      const c=enc.beginComputePass({label:'Blackbody radiance from active gas cells'});
      c.setPipeline(thermal);c.setBindGroup(0,solve);c.dispatchWorkgroups(16,16,16);c.end();
      const p=enc.beginRenderPass({label:'Depth-clipped island fire',colorAttachments:[
        {view:target,loadOp:'load',storeOp:'store'},
      ]});
      p.setPipeline(flames);p.setBindGroup(0,draw);p.draw(6,fire.length*17);p.end();
    },
    dispose(){texture.destroy();lens.destroy();burners?.destroy();},
  };
}

export function fireRaster(d:GPUDevice,frame:GPUBuffer,format:GPUTextureFormat) {
  let gpu:ReturnType<typeof resources>|undefined;
  const sources:FireSource[]=[];
  return {
    encode(enc:GPUCommandEncoder, sites:GPUBuffer, target:GPUTextureView, depth:GPUTextureView,
      cam:WorldCameraFrame,tick:number,tan:number,clip:Float32Array,
      fixed:readonly FireSource[]|undefined, visual:VisualTime){
      sources.length=0;
      if(fixed) sources.push(...fixed);
      movingFire(sources,visual);
      let n=0;
      for(const source of sources)if(fireVisible(source,clip))sources[n++]=source;
      if(!n)return;
      sources.length=n;
      const dist=(f:FireSource)=>(f.x*clip[3]!+f.y*clip[7]!+f.z*clip[11]!);
      sources.sort((a,b)=>dist(b)-dist(a));
      gpu??=resources(d,frame,format);
      gpu.encode(enc,sites,target,depth,cam,tick,tan,sources);
    },
    dispose(){gpu?.dispose();},
  };
}
