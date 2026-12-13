import { pickPixel } from '../../grain/islandViewport';
import { MaterialField,fieldWGSL } from '../../grain/materials/kernel';
import { contactWGSL } from '../../grain/materials/contacts';
import { pressure } from '../../grain/materials/pressure';
import { effects } from '../../grain/materials/effects';
import { environment } from '../../grain/materials/environment';
import { transferWGSL, opticsWGSL, environmentWGSL } from '../../grain/materials/optics';
import { buildingWords, buildingWGSL } from '../../grain/rewind/buildings';
import { VisualTime, pointers } from '../../grain/rewind/visual';
import { mode } from '../../grain/rewind/controls';
import { timeWorld } from '../../grain/rewind/island';
import { Matrix4, OrthographicCamera, WebGPUCoordinateSystem, type Camera, type Scene } from '../../grain/scene';
import type { CustomWorldSceneInput, WorldSurface } from 'thousand/eye';
import { IslandSeams } from './islandSeams';
import { SeamActorGeometry } from './seamActorGeometry';
import { seamActorDraw } from './seamActorDraw';
import { particleRaster } from './particleRaster';

// The island tracer writes world-space hit positions. Project those hits through the exact
// GLB camera into the multisample depth attachment before drawing any opaque or blended mesh.
// All attachments live on the world's device. No readback or independent presentation.
const shader = /* wgsl */ `
struct Frame {
  clip: mat4x4f,
  light: mat4x4f,
  width: u32, selected: u32, pointer: vec2u,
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

@group(0) @binding(9) var identities:texture_multisampled_2d<f32>;
@group(0) @binding(10) var<storage,read_write> clicked:array<u32>;
@group(0) @binding(11) var<storage,read> waves:array<i32>;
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
  if (((hit.surface.y >> 16u) & 32767u) == 255u) { return Ground(1.0, vec4f(0),vec4f(0)); }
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
  let material=(hit.surface.y >> 16u)&32767u;
  var id=0u;
  if (material!=24u) {id=buildingId(hit.surface.z & 65535u, hit.xyzDepth.xyz);}
  var layer=layerOptics(material,hit.xyzDepth.xyz,shade);
  let pond=pondLight(hit.xyzDepth.xyz,layer);
  if (pond.w>=0) {layer=pond;id=u32(waves[0]);}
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
  return vec4f(displayColor(vec3i(col.rgb*4096.0),i32(col.a*4096.0)))/4096.0;
}`;

const MAP = 1536;
const FORMAT = 'rgba16float';

export function worldModelPass(first: WorldSurface) {
  const { device, color } = first;
  const { format } = color;
  const target = (label: string, w: number, h: number, type: GPUTextureFormat, samples = 1) =>
    device.createTexture({ label, format: type, size: [w, h], sampleCount: samples,
      usage: samples === 1 ? 0x14 : 0x10 });
  const light = new OrthographicCamera(-32, 32, 32, -32, 0.1, 110);
  light.coordinateSystem = WebGPUCoordinateSystem;
  light.position.set(...first.sunQ14).normalize().multiplyScalar(54);
  light.lookAt(0, 0, 0);
  light.updateProjectionMatrix();
  light.updateMatrixWorld();
  const clip = new Matrix4();
  const params = new Float32Array(36);
  new Matrix4().multiplyMatrices(light.projectionMatrix, light.matrixWorldInverse).toArray(params, 16);
  const constants = device.createBuffer({ size: params.byteLength, usage: 0x48 });
  const sampler = device.createSampler({ compare: 'less-equal', minFilter: 'linear', magFilter: 'linear' });
  const shadow = target('island sun', MAP, MAP, 'depth32float');
  const field=new MaterialField(device);
  const inputs=new Int32Array(80);
  let lastField:GPUBuffer|undefined;
  const visual = new VisualTime();
  const waves = device.createBuffer({size:visual.waves.byteLength,usage:0x88});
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
    const surface=device.createBindGroup({layout:output.getBindGroupLayout(0),entries:[
      {binding:0,resource:{buffer:constants}},{binding:4,resource:resolvedView},{binding:9,resource:idView},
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
  let buildingSource:CustomWorldSceneInput|undefined;
  let buildingTable:GPUBuffer|undefined;
  const seams = new IslandSeams(device);
  const meshes = new SeamActorGeometry(device);
  const actors = seamActorDraw(device, constants, FORMAT, lightView, true);
  const fx = particleRaster(device, constants, field.lut.buffer, FORMAT);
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
      control[32]=width;
      control[33]=visual.token(timeWorld.selected);
      if (request) {
        control[34]=pickPixel(request.x,request.cssWidth,width);
        control[35]=pickPixel(request.y,request.cssHeight,height);
      }
      device.queue.writeBuffer(waves,0,visual.waves);
      device.queue.writeBuffer(constants, 0, params);
      const encoder = device.createCommandEncoder({ label: 'island SeamWorld.frame' });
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
            {binding:11,resource:{buffer:waves}}, {binding:12,resource:{buffer:houses}},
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
          depthStencilAttachment: { view: depthView, depthLoadOp: 'clear', depthStoreOp: 'discard', depthClearValue: 1 },
        });
        layer.setPipeline(fill);
        layer.setBindGroup(0, bindings);
        layer.draw(3);
        actors.color(layer, draws, camera);
        fx.draw(layer, frame.camera, effects);
        layer.end();
        const pass = enc.beginRenderPass({ label: 'island presentation',
          colorAttachments: [{ view: frame.color.createView(), loadOp: 'load', storeOp: 'store' }] });
        pass.setPipeline(output);
        pass.setBindGroup(0, surface);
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
      if (read && request) void read.mapAsync(1).then(()=>{
        if (alive && request.serial===pointers.serial) mode.pick(visual.resolve(new Uint32Array(read.getMappedRange())[0]!));
        read.unmap();
      },()=>{}).finally(()=>read.destroy());
    },
    dispose() {
      field.dispose();
      alive=false; buildingTable?.destroy(); visual.dispose(); targets.destroy(); waves.destroy(); clicked.destroy();
      fx.dispose();
      actors.dispose();
      meshes.dispose();
      seams.dispose();
      constants.destroy();
      shadow.destroy();
    },
  };
}
