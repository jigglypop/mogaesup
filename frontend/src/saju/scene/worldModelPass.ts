import { seaWalker } from './seaWalker';
import {nativeTags} from './nativeTags';
import type {createCoast} from './coast/coast.js';
import type {NativeHabitat} from './mogaesupWorldScene';
import { WATER_LEVEL } from './waterLevel';
import { pickPixel } from '../../grain/islandViewport';
import { MaterialField,fieldWGSL } from '../../grain/materials/kernel';
import { contactWGSL } from '../../grain/materials/contacts';
import { pressure } from '../../grain/materials/pressure';
import { effects } from '../../grain/materials/effects';
import { environment } from '../../grain/materials/environment';
import { transferWGSL, opticsWGSL, environmentWGSL } from '../../grain/materials/optics';
import { buildingWords, buildingWGSL } from '../../grain/rewind/buildings';
import { coveId, VisualTime, pointers } from '../../grain/rewind/visual';
import { mode } from '../../grain/rewind/controls';
import { timeWorld } from '../../grain/rewind/island';
import { Matrix4, OrthographicCamera, WebGPUCoordinateSystem, type Camera, type Scene } from '../../grain/scene';
import type { CustomWorldSceneInput, WorldSurface } from 'thousand/eye';
import { IslandSeams } from './islandSeams';
import { SeamActorGeometry } from './seamActorGeometry';
import { seamActorDraw } from './seamActorDraw';
import { particleRaster } from './particleRaster';
import { fireRaster } from './fireRaster';
import { liquidRaster } from './liquidRaster';
import { LiquidMesh } from '../../grain/rewind/liquidMesh';
import { liquidViewWGSL } from '../../grain/materials/liquidOptics';

// The island tracer writes world-space hit positions. Project those hits through the exact
// GLB camera into the multisample depth attachment before drawing any opaque or blended mesh.
// All attachments live on the world's device. No readback or independent presentation.
const shader = /* wgsl */ `
struct Frame {
  clip: mat4x4f,
  light: mat4x4f,
  width: u32, selected: u32, pointer: vec2u, eye:vec4f,
};
struct Hit { xyzDepth: vec4i, surface: vec4u };
@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var<storage, read> hits: array<Hit>;
@group(0) @binding(2) var shadow: texture_depth_2d;
@group(0) @binding(3) var compareLight: sampler_comparison;
@group(0) @binding(4) var models: texture_2d<f32>;

@group(0) @binding(5) var<storage, read> eyeIds: array<u32>;
@group(0) @binding(6) var<storage, read> ranges: array<vec2u>;
@group(0) @binding(7) var<storage, read> contacts: array<vec4i>;
@group(0) @binding(8) var<storage, read> particles: array<i32>;

${contactWGSL}

@vertex fn triangle(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(f32((i << 1u) & 2u) * 2.0 - 1.0, f32(i & 2u) * 2.0 - 1.0, 0, 1);
}

@group(0) @binding(15) var actorDepth:texture_depth_multisampled_2d;
@group(0) @binding(9) var identities:texture_multisampled_2d<f32>;
@group(0) @binding(10) var<storage,read_write> clicked:array<u32>;
${liquidViewWGSL}
${buildingWGSL}
${fieldWGSL}
${opticsWGSL}
${environmentWGSL}
${transferWGSL}

@compute @workgroup_size(1) fn pick() {
  clicked[0] = pack4x8unorm(textureLoad(identities, vec2i(frame.pointer), 0));
}

fn isSelected(p:vec2i) -> bool {
  return pack4x8unorm(textureLoad(identities, p, 0)) == frame.selected;
}

struct Ground { @builtin(frag_depth) depth: f32, @location(0) color: vec4f, @location(1) id:vec4f };
@fragment fn ground(@builtin(position) p: vec4f) -> Ground {
  let hit = hits[u32(p.y) * frame.width + u32(p.x)];
  let material=(hit.surface.y >> 16u)&32767u;
  if (material==255u || insideReservoir(material,hit.xyzDepth.xyz)) {
    return Ground(1.0,vec4f(0),vec4f(0));
  }
  let ws = vec4f(vec3f(hit.xyzDepth.xyz) / 1024.0, 1.0);
  let clip = frame.clip * ws;
  let light = frame.light * ws;
  let uv = light.xy * vec2f(0.5, -0.5) + vec2f(0.5);
  var occlusion = 0;
  if (all(uv > vec2f(0.001)) && all(uv < vec2f(0.999)) && light.z > 0 && light.z < 1) {
    let step = 0.56 / f32(textureDimensions(shadow).x);
    let z = light.z - 0.00024;
    let lit = textureSampleCompareLevel(shadow, compareLight, uv + vec2f(step, step), z)
            + textureSampleCompareLevel(shadow, compareLight, uv + vec2f(step, -step), z)
            + textureSampleCompareLevel(shadow, compareLight, uv + vec2f(-step, step), z)
            + textureSampleCompareLevel(shadow, compareLight, uv - vec2f(step, step), z);
    occlusion = 16384 - i32(lit * 4096.0);
  }
  let shade = groundShade(hit.xyzDepth.xyz, occlusion);
  if(material==24u){
    // The ocean is transparent to submerged bodies up to its bed. Solid
    // terrain, the hull and the shore still write their own nearer depths.
    let column=max(.08,f32(sampleField(hit.xyzDepth.xz,0).w)/1024.);
    let down=max(.075,frame.eye.y-ws.y);
    let farZ=clip.w*(1.+min(column,2.)/down);
    let bottom=clamp((1.-.05/max(.05,farZ))/(1.-.05/2400.),0.,1.);
    return Ground(bottom,vec4f(0,0,0,clamp(f32(shade)/4096.,0.,.52)),vec4f(0));
  }
  var id=0u;
  if (material!=24u) {id=buildingId(hit.surface.z & 65535u);}
  let layer=layerOptics(material,hit.xyzDepth.xyz,shade);
  return Ground(clamp(clip.z/clip.w,0.0,1.0),vec4f(layer)/4096.0,unpack4x8unorm(id));
}

@fragment fn present(@builtin(position) p: vec4f) -> @location(0) vec4f {
  if (frame.selected != 0u) {
    let px=vec2i(p.xy);
    let same=isSelected(px);
    if (same!=isSelected(px+vec2i(2,0)) || same!=isSelected(px-vec2i(2,0)) ||
        same!=isSelected(px+vec2i(0,2)) || same!=isSelected(px-vec2i(0,2))) {
      return select(vec4f(.025,.46,.48,1),vec4f(.56,1,.89,1),same);
    }
  }
  let col = textureLoad(models, vec2i(p.xy), 0);
  if (col.a <= 0.0) { discard; }
  var lit=col;
  let hit=hits[u32(p.y)*frame.width+u32(p.x)];
  if(((hit.surface.y>>16u)&32767u)==24u&&col.a>.025&&!insideReservoir(24u,hit.xyzDepth.xyz)){
    let k=vec2i(p.xy);
    let d=min(min(textureLoad(actorDepth,k,0),textureLoad(actorDepth,k,1)),min(textureLoad(actorDepth,k,2),textureLoad(actorDepth,k,3)));
    let axial=.05/(1.-d*(1.-.05/2400.));
    let entry=vec3f(hit.xyzDepth.xyz)/1024.;
    let surfaceZ=(frame.clip*vec4f(entry,1)).w;
    // Light attenuation between the original ocean intersection and the
    // actual actor sample. Nothing on the dry side of the wave is tinted.
    let path=max(0.,axial-surfaceZ-.004)*distance(frame.eye.xyz,entry)/max(.05,surfaceZ);
    if(path>0.){
      let trans=exp(-path*vec3f(1.95,.73,.54));
      let haze=vec3f(.025,.27,.305)*col.a*(vec3f(1)-trans);
      lit=vec4f(col.rgb*trans+haze,col.a*mix(1.,.33,smoothstep(0.,1.15,path)));
    }
  }
  let display=vec4f(displayColor(vec3i(lit.rgb*4096.0),i32(lit.a*4096.0)))/4096.0;
  let light=dot(display.rgb,vec3f(.24,.65,.11))/max(display.a,.001);
  let ambient=vec3f(.046,.042,.07)*(1.-smoothstep(.03,.47,light))*display.a;
  return vec4f(display.rgb*vec3f(1.026,1.008,.974)+ambient,display.a);
}`;

const MAP = 1536;
const FORMAT = 'rgba16float';

export function worldModelPass(first: WorldSurface) {
  const { device, color } = first;
  const { format } = color;
  const target = (label: string, w: number, h: number, type: GPUTextureFormat, samples = 1) =>
    device.createTexture({ label, format: type, size: [w, h], sampleCount: samples,
      usage: samples === 1 || type === 'depth24plus' ? 0x14 : 0x10 });
  const light = new OrthographicCamera(-32, 32, 32, -32, 0.1, 110);
  light.coordinateSystem = WebGPUCoordinateSystem;
  light.position.set(...first.sunQ14).normalize().multiplyScalar(54);
  light.lookAt(0, 0, 0);
  light.updateProjectionMatrix();
  light.updateMatrixWorld();
  const clip = new Matrix4();
  const params = new Float32Array(40);
  new Matrix4().multiplyMatrices(light.projectionMatrix, light.matrixWorldInverse).toArray(params, 16);
  const constants = device.createBuffer({ size: params.byteLength, usage: 0x48 });
  const sampler = device.createSampler({ compare: 'less-equal', minFilter: 'linear', magFilter: 'linear' });
  const shadow = target('island sun', MAP, MAP, 'depth32float');
  const field=new MaterialField(device);
  const inputs=new Int32Array(80);
  let lastField:GPUBuffer|undefined;
  const visual = new VisualTime();
  const clicked = device.createBuffer({ size:4,usage:0x84 });
  const lightView = shadow.createView();
  const module = device.createShaderModule({ label: 'island mesh visibility', code: shader });
  const vertex = { module, entryPoint: 'triangle' };
  const fill = device.createRenderPipeline({
    label: 'island depth and cast shadows', layout: 'auto', vertex,
    fragment: { module, entryPoint: 'ground', targets: [{ format: FORMAT }, { format:'rgba8unorm' }] },
    depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'always' },
    multisample: { count: 4 },
  });
  const blend: GPUBlendComponent = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' };
  const output = device.createRenderPipeline({
    label: 'island visible meshes', layout: 'auto', vertex,
    fragment: { module, entryPoint: 'present', targets: [{ format, blend: { color: blend, alpha: blend } }] },
  });
  const picking=device.createComputePipeline({layout:'auto',compute:{module,entryPoint:'pick'}});
  // These attachments are the entire size-dependent portion of the actor pass.
  // Keep pipelines, GPU meshes, materials, selection IDs and the local clock alive.
  const makeTargets = (width:number,height:number) => {
    const msaa = target('island mesh samples',width,height,FORMAT,4);
    const depth = target('island shared depth',width,height,'depth24plus',4);
    const resolved = target('island visible samples',width,height,FORMAT);
    const labels=device.createTexture({label:'island entity ids',format:'rgba8unorm',size:[width,height],sampleCount:4,usage:0x14});
    const idView=labels.createView(), resolvedView=resolved.createView();
    const surface=(geometry:GPUBuffer)=>device.createBindGroup({layout:output.getBindGroupLayout(0),entries:[
      {binding:0,resource:{buffer:constants}},{binding:1,resource:{buffer:geometry}},
      {binding:4,resource:resolvedView},{binding:9,resource:idView},{binding:15,resource:depth.createView()},{binding:11,resource:{buffer:liquid.view}},
    ]});
    const pickResources=device.createBindGroup({layout:picking.getBindGroupLayout(0),entries:[
      {binding:0,resource:{buffer:constants}},{binding:9,resource:idView},{binding:10,resource:{buffer:clicked}},
    ]});
    return { width,height,idView,resolvedView,surface,pickResources,
      depthView:depth.createView(),colorView:msaa.createView(),
      destroy() { depth.destroy(); msaa.destroy(); labels.destroy(); resolved.destroy(); },
    };
  };
  let targets=makeTargets(color.width,color.height);
  let alive=true;
  let coast:ReturnType<typeof createCoast>|undefined;
  // Keep the island live during the texture fetch. Once ready, shade the
  // tracer hits before compositing characters and selection highlights.
  void import('./coast/coast.js').then(async ({createCoast,loadCoast})=>{
    const maps=await loadCoast();
    if(alive)coast=createCoast(device,maps,Array.from(first.sunQ14),format);
  }).catch(e=>console.error('Native island materials unavailable',e));
  let tags:Uint32Array=new Uint32Array(0);
  let buildingSource:CustomWorldSceneInput|undefined;
  let buildingTable:GPUBuffer|undefined;
  const seams = new IslandSeams(device);
  const meshes = new SeamActorGeometry(device,light);
  const actors = seamActorDraw(device, constants, FORMAT, lightView, true);
  const fx = particleRaster(device, constants, field.lut.buffer, FORMAT);
  const fire = fireRaster(device, constants, FORMAT);
  const liquid = liquidRaster(device, constants, field.lut.buffer, lightView, FORMAT, new LiquidMesh());
  let lastGeometry: GPUBuffer | undefined;
  let lastParticles: GPUBuffer | undefined;
  let bindings: GPUBindGroup | undefined;

  return {
    matches(s: WorldSurface) {
      return s.device === device && s.color.format === format;
    },
    draw(frame: WorldSurface, scene: Scene, camera: Camera, source: CustomWorldSceneInput) {
      if (targets.width!==frame.color.width || targets.height!==frame.color.height) {
        targets.destroy();
        targets=makeTargets(frame.color.width,frame.color.height);
        bindings=undefined;
      }
      const {width,height,colorView,depthView,resolvedView,idView,surface,pickResources}=targets;
      clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).toArray(params);
      scene.updateMatrixWorld();
      visual.update(scene);
      environment.frame(source.shore?.samples);
      if (buildingSource!==source || !buildingTable) {
        if(!buildingSource || buildingSource.shore!==source.shore)field.initialize(source.shore?.samples);
        tags=nativeTags(source);
        const rows=buildingWords(source,id=>visual.token(id));
        buildingTable?.destroy();
        buildingTable=device.createBuffer({size:rows.byteLength,usage:0x88});
        device.queue.writeBuffer(buildingTable,0,rows);
        buildingSource=source;
        bindings=undefined;
      }
      const houses=buildingTable;
      const request = pointers.request;
      pointers.request=null;
      const control = new Uint32Array(params.buffer);
      params[36]=frame.camera.posQ10[0]!/1024;
      params[37]=frame.camera.posQ10[1]!/1024;
      params[38]=frame.camera.posQ10[2]!/1024;
      control[32]=width;
      control[33]=visual.token(timeWorld.selected);
      if (request) {
        control[34]=pickPixel(request.x,request.cssWidth,width);
        control[35]=pickPixel(request.y,request.cssHeight,height);
      }
      const pond=timeWorld.get(coveId);
      liquid.prepare(frame,pond,pond?visual.token(coveId):0,coast?.light,source.tanHalfYQ14??3850);
      device.queue.writeBuffer(constants, 0, params);
      const encoder = device.createCommandEncoder({ label: 'island SeamWorld.frame' });
      coast?.prepareLight(encoder,timeWorld.tick);
      let afterSubmit:(()=>void)|undefined;
      seams.frame(encoder, source, scene, frame.camera, (enc, cells) => {
        pressure(inputs,timeWorld.tick,timeWorld.entities);
        field.seek(enc,timeWorld.tick,inputs,effects.pulses);
        const draws = meshes.collect(scene,camera,enc,visual);
        if (!bindings || lastField!==field.read || lastGeometry !== frame.geometry || lastParticles !== cells.particles) {
          bindings = device.createBindGroup({ layout: fill.getBindGroupLayout(0), entries: [
            { binding: 0, resource: { buffer: constants } }, { binding: 1, resource: { buffer: frame.geometry } },
            { binding: 2, resource: lightView }, { binding: 3, resource: sampler },
            { binding: 5, resource: { buffer: cells.ids } }, { binding: 6, resource: { buffer: cells.ranges } },
            { binding: 7, resource: { buffer: cells.contacts } }, { binding: 8, resource: { buffer: cells.particles } },
             {binding:13,resource:{buffer:field.lut.buffer}}, {binding:14,resource:{buffer:field.read}},
            {binding:11,resource:{buffer:liquid.view}}, {binding:12,resource:{buffer:houses}},
          ] });
          lastField=field.read;
          lastGeometry = frame.geometry;
          lastParticles = cells.particles;
        }
        const sun = enc.beginRenderPass({ label: 'island sun visibility', colorAttachments: [],
          depthStencilAttachment: { view: lightView, depthLoadOp: 'clear', depthStoreOp: 'store', depthClearValue: 1 } });
        actors.shadows(sun, draws);
        sun.end();
        const layer = enc.beginRenderPass({
          label: 'island depth and animated geometry',
          colorAttachments: [{ view: colorView, resolveTarget: resolvedView, loadOp: 'clear', storeOp: 'discard' },
            {view:idView,loadOp:'clear',storeOp:'store'}],
          depthStencilAttachment: { view: depthView, depthLoadOp: 'clear', depthStoreOp: 'store', depthClearValue: 1 },
        });
        layer.setPipeline(fill);
        layer.setBindGroup(0, bindings);
        layer.draw(3);
        actors.color(layer, draws, camera);
        liquid.draw(layer);
        fx.draw(layer, frame.camera, effects);
        layer.end();
        const raw=(frame as WorldSurface & {rawRgb?:GPUBuffer}).rawRgb;
        if(coast&&raw&&source.shore){
          const habitat=(source as typeof source & {nativeHabitat?:NativeHabitat}).nativeHabitat;
          afterSubmit=coast.render(enc,{
            color:frame.color,depth:depthView,raw,paths:(frame as WorldSurface & {waterPaths:GPUBuffer}).waterPaths,geometry:frame.geometry,camera:frame.camera,
            shore:source.shore.samples,tan:(source.tanHalfYQ14??3850)/16384,
            walker:seaWalker,tags,level:WATER_LEVEL,beach:habitat?.beach,entities:timeWorld.entities,
          },timeWorld.tick);
          if(coast.fire)fire.encode(enc,coast.fire,resolvedView,depthView,frame.camera,timeWorld.tick,
            (source.tanHalfYQ14??3850)/16384,params,habitat?.fires,visual);
        }
        const pass = enc.beginRenderPass({ label: 'island presentation',
          colorAttachments: [{ view: frame.color.createView(), loadOp: 'load', storeOp: 'store' }] });
        pass.setPipeline(output);
        pass.setBindGroup(0, surface(frame.geometry));
        pass.draw(3);
        pass.end();
      });
      const read=request && device.createBuffer({size:4,usage:0x09});
      if(read) {
        const pass=encoder.beginComputePass({label:'read one visible entity'});
        pass.setPipeline(picking);
        pass.setBindGroup(0,pickResources);
        pass.dispatchWorkgroups(1);
        pass.end();
        encoder.copyBufferToBuffer(clicked,0,read,0,4);
      }
      device.queue.submit([encoder.finish()]);
      (afterSubmit as (()=>void)|undefined)?.();
      if (read && request) void read.mapAsync(1).then(()=>{
        if (alive && request.serial===pointers.serial) mode.pick(visual.resolve(new Uint32Array(read.getMappedRange())[0]!));
        read.unmap();
      },()=>{}).finally(()=>read.destroy());
    },
    dispose() {
      coast?.dispose();
      field.dispose();
      alive=false; buildingTable?.destroy(); visual.dispose(); targets.destroy(); clicked.destroy();
      liquid.dispose();
      fx.dispose();
      fire.dispose();
      actors.dispose();
      meshes.dispose();
      seams.dispose();
      constants.destroy();
      shadow.destroy();
    },
  };
}
