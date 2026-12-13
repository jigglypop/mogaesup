import { AdditiveBlending, BackSide, DoubleSide, FrontSide, NoBlending, type Camera, type Material, type Texture } from '../../grain/scene';
import { acquireMaterials } from '../../grain/materials/table';
import { lutWGSL } from '../../grain/materials/kernel';
import { opticsWGSL } from '../../grain/materials/optics';
import { grainVertexLayouts, actorVertexLayouts, type ActorDraw } from './seamActorGeometry';
import { timeWorld } from '../../grain/rewind/island';
import { ActorBatch, batchLayout, batchShader } from './seamActorBatch';

// The caller owns the depth attachments, encoder and presentation. Both passes read
// the same skin output, placement buffers, wind phase and material coverage.
const source = /* wgsl */ `
${lutWGSL}
${opticsWGSL}
struct Frame { clip: mat4x4f, light: mat4x4f, width: u32 };
struct Surface {
  tint: vec4f, emissionCut: vec4f,
  shading: vec4f, details: vec4f,
  mapU: vec4f, mapV: vec4f, alphaU: vec4f, alphaV: vec4f,
  normalU: vec4f, normalV: vec4f, glowU: vec4f, glowV: vec4f,
};
@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var<uniform> eyeWind: vec4f;
@group(0) @binding(2) var shadowMap: texture_depth_2d;
@group(0) @binding(3) var compareLight: sampler_comparison;
@group(1) @binding(0) var<uniform> surface: Surface;
@group(1) @binding(1) var albedo: texture_2d<f32>;
@group(1) @binding(2) var albedoSampler: sampler;
@group(1) @binding(3) var coverage: texture_2d<f32>;
@group(1) @binding(4) var coverageSampler: sampler;
@group(1) @binding(5) var normals: texture_2d<f32>;
@group(1) @binding(6) var normalSampler: sampler;
@group(1) @binding(7) var glow: texture_2d<f32>;
@group(1) @binding(8) var glowSampler: sampler;

struct Vertex {
  @location(0) local: vec3f, @location(1) norm: vec3f,
  @location(2) uv: vec2f, @location(3) color: vec4f,
  @location(4) m0: vec4f, @location(5) m1: vec4f,
  @location(6) m2: vec4f, @location(7) m3: vec4f,
  @location(8) n0: vec4f, @location(9) n1: vec4f, @location(10) n2: vec4f,
  @location(11) tint: vec4f, @location(12) crown: vec4f,
};

struct Varying {
  @builtin(position) clip: vec4f,
  @location(0) world: vec3f, @location(1) norm: vec3f,
  @location(2) uv: vec2f, @location(3) color: vec4f,
  @location(4) @interpolate(flat) kind: f32,
  @location(5) @interpolate(flat) entity: u32,
};

fn unit(v: vec3f) -> vec3f {
  return vec3f(normQ(vec3i(clamp(v*4096.0,vec3f(-524287),vec3f(524287)))))/4096.0;
}

fn project(v: Vertex, camera: mat4x4f) -> Varying {
  var pos = mat4x4f(v.m0, v.m1, v.m2, v.m3) * vec4f(v.local, 1.0);
  var n = unit(mat3x3f(v.n0.xyz, v.n1.xyz, v.n2.xyz) * v.norm);
  let kind = v.n0.w;
  var color = v.tint * select(vec4f(1.0), v.color, surface.details.z > 0.5);
  if (kind < 0.0) {
    let drift=crownWind(vec2i(pos.xz*1024.0),i32(eyeWind.w),i32(v.local.y*4096.0),i32(v.n2.w*4096.0));
    pos.x += f32(drift.x)/4096.0;
    pos.z += f32(drift.y)/4096.0;
    color = vec4f(v.color.rgb * mix(v.tint.rgb, vec3f(1.0), v.color.a), 1.0);
    n = unit(mix(n, v.crown.xyz, v.crown.w));
  }
  return Varying(camera * pos, pos.xyz, n, v.uv, color, kind, u32(v.n1.w));
}

@vertex fn model(v: Vertex) -> Varying { return project(v, frame.clip); }
@vertex fn caster(v: Vertex) -> Varying { return project(v, frame.light); }

fn coords(uv: vec2f, a: vec4f, b: vec4f) -> vec2f {
  let p = vec3f(uv, 1.0);
  return vec2f(dot(a.xyz, p), dot(b.xyz, p));
}

fn painted(v: Varying) -> vec4f {
  let pigment = textureSample(albedo, albedoSampler, coords(v.uv, surface.mapU, surface.mapV));
  let mask = textureSample(coverage, coverageSampler, coords(v.uv, surface.alphaU, surface.alphaV)).g;
  return surface.tint * v.color * pigment * vec4f(1.0, 1.0, 1.0, mask);
}

@fragment fn depthOnly(v: Varying) {
  if (surface.emissionCut.a > 0.0 && painted(v).a < surface.emissionCut.a) { discard; }
}

// Hardware shadow-map projection and depth comparisons.
fn visibility(p: vec3f, ndl: i32) -> i32 {
  let at = frame.light * vec4f(p, 1.0);
  let uv = at.xy * vec2f(0.5, -0.5) + vec2f(0.5);
  if (any(uv < vec2f(0.001)) || any(uv > vec2f(0.999)) || at.z <= 0.0 || at.z >= 1.0) {
    return 4096;
  }
  let z = at.z - f32(4027 + gain(4096 - ndl,6040)) / 16777216.0;
  let d = 0.56 / f32(textureDimensions(shadowMap).x);
  let lit = textureSampleCompareLevel(shadowMap, compareLight, uv + vec2f(d, d), z)
          + textureSampleCompareLevel(shadowMap, compareLight, uv + vec2f(d, -d), z)
          + textureSampleCompareLevel(shadowMap, compareLight, uv + vec2f(-d, d), z)
          + textureSampleCompareLevel(shadowMap, compareLight, uv - vec2f(d, d), z);
  return 1024 + gain(i32(lit*4096.0),768);
}

@fragment fn color(v: Varying, @builtin(front_facing) front: bool) -> @location(0) vec4f {
  let texel = painted(v);
  let normalUv = coords(v.uv, surface.normalU, surface.normalV);
  let local = textureSample(normals, normalSampler, normalUv).xyz * 2.0 - 1.0;
  let emission = textureSample(glow, glowSampler, coords(v.uv, surface.glowU, surface.glowV)).rgb;
  let dx = dpdx(v.world);
  let dy = dpdy(v.world);
  let du = dpdx(normalUv);
  let dv = dpdy(normalUv);
  var opacity = texel.a;
  if (v.kind > 0.0) {
    opacity *= f32(softMote(i32(v.kind),vec2i(v.uv*8192.0)-vec2i(4096)))/4096.0;
    if (opacity < 0.004) { discard; }
  }
  if (opacity < surface.emissionCut.a) { discard; }
  if (surface.shading.w < 0.5) { opacity = 1.0; }
  var rgb = texel.rgb;
  if (surface.shading.z < 0.5) {
    let facing = select(-1, 1, front || v.kind < 0.0);
    var normalQ = normQ(vec3i(v.norm * 4096.0)) * facing;
    let qx=vec3i(clamp(dx*65536.0,vec3f(-16383),vec3f(16383)));
    let qy=vec3i(clamp(dy*65536.0,vec3f(-16383),vec3f(16383)));
    if (surface.details.w > 0.5 || dot(normalQ,normalQ) < 8388608) { normalQ = normQ(crossQ(qy,qx)); }
    if (any(surface.details.xy != vec2f(0.0))) {
      let qu=vec2i(clamp(du*65536.0,vec2f(-16383),vec2f(16383)));
      let qv=vec2i(clamp(dv*65536.0,vec2f(-16383),vec2f(16383)));
      normalQ=mappedNormal(normalQ,qx,qy,qu,qv,vec3i(local*4096.0),vec2i(clamp(surface.details.xy*4096.0,vec2f(-16383),vec2f(16383))));
    }
    let ndl=clamp(dot(normalQ,vec3i(-570,2464,-3221))>>12u,0,4096);
    let shade=visibility(v.world,ndl);
    let colorQ=illuminate(vec3i(rgb*4096.0),normalQ,vec3i((eyeWind.xyz-v.world)*1024.0),
      shade,i32(surface.shading.x*4096.0),i32(surface.shading.y*4096.0),v.entity&63u);
    rgb=vec3f(colorQ+((vec3i(surface.emissionCut.rgb*4096.0)*vec3i(emission*4096.0))>>vec3u(12u)))/4096.0;
  }
  return vec4f(rgb * opacity, opacity);
}
`;


type BoundMaterial = {
  data: Float32Array<ArrayBuffer>;
  buffer: GPUBuffer;
  group: GPUBindGroup;
  textures: (GPUTextureView | GPUSampler)[];
  tick: number;
};

const vertexAndFragment = 0x03;
const fragment = 0x02;
const uniformCopy = 0x40 | 0x08;
const normalBlend: GPUBlendComponent = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' };
const additive: GPUBlendComponent = { srcFactor: 'one', dstFactor: 'one' };
const blendOver: GPUBlendState = { color: normalBlend, alpha: normalBlend };
const blendLight: GPUBlendState = { color: additive, alpha: normalBlend };

function uvMatrix(data: Float32Array, i: number, texture?: Texture | null) {
  const m = texture?.matrix.elements;
  data[i] = m?.[0] ?? 1;
  data[i + 1] = m?.[3] ?? 0;
  data[i + 2] = m?.[6] ?? 0;
  data[i + 4] = m?.[1] ?? 0;
  data[i + 5] = m?.[4] ?? 1;
  data[i + 6] = m?.[7] ?? 0;
}

function materialData(data: Float32Array, m: ActorDraw['material']) {
  data[0] = m.color?.r ?? 1;
  data[1] = m.color?.g ?? 1;
  data[2] = m.color?.b ?? 1;
  data[3] = m.opacity;
  const intensity = m.emissiveIntensity ?? 1;
  data[4] = (m.emissive?.r ?? 0) * intensity;
  data[5] = (m.emissive?.g ?? 0) * intensity;
  data[6] = (m.emissive?.b ?? 0) * intensity;
  data[7] = m.alphaTest;
  data[8] = m.roughness ?? 1;
  data[9] = m.metalness ?? 0;
  data[10] = m.isMeshBasicMaterial || m.isMeshBasicNodeMaterial || m.isSpriteMaterial ||
    m.isLineBasicMaterial || m.isPointsMaterial || m.fragmentNode ? 1 : 0;
  data[11] = m.transparent ? 1 : 0;
  data[12] = m.normalMap ? m.normalScale?.x ?? 1 : 0;
  data[13] = m.normalMap ? m.normalScale?.y ?? 1 : 0;
  data[14] = m.vertexColors ? 1 : 0;
  data[15] = 'flatShading' in m && m.flatShading ? 1 : 0;
  uvMatrix(data, 16, m.map);
  uvMatrix(data, 24, m.alphaMap);
  uvMatrix(data, 32, m.normalMap);
  uvMatrix(data, 40, m.emissiveMap);
}

export function seamActorDraw(device: GPUDevice, constants: GPUBuffer, format: GPUTextureFormat, shadow: GPUTextureView, picking=false) {
  const code = picking ? source
    .replace('@fragment fn color', 'struct Layer { @location(0) rgba:vec4f, @location(1) entity:vec4f }; @fragment fn color')
    .replace('-> @location(0) vec4f {','-> Layer {')
    .replace('return vec4f(rgb * opacity, opacity);','return Layer(vec4f(rgb * opacity, opacity),unpack4x8unorm(v.entity>>6u));') : source;
  const module = device.createShaderModule({ label: 'island meshes', code:code+batchShader });
  const materialTable=acquireMaterials(device);
  // Only the raster interface widens a Q20 vertex to a WebGPU clip coordinate.
  const packedCode=code
    .replace('local: vec3f','local: vec3i').replace('norm: vec3f','norm: vec3i')
    .replace('uv: vec2f','uv: vec2i').replace('color: vec4f','color: vec4i')
    .replace('fn project(v: Vertex','fn project(v: RasterVertex')
    .replace('struct Vertex {','struct RasterVertex {' + code.split('struct Vertex {')[1]!.split('};')[0] + '};\nstruct Vertex {')
    .replaceAll('return project(v,', 'return project(RasterVertex(vec3f(v.local)/1048576.0,vec3f(v.norm)/1048576.0,vec2f(v.uv)/1048576.0,vec4f(v.color)/1048576.0,v.m0,v.m1,v.m2,v.m3,v.n0,v.n1,v.n2,v.tint,v.crown),');
  const packedModule = device.createShaderModule({label:'integer grain vertex input',code:packedCode});
  const eye = new Float32Array(4);
  const cameraData = device.createBuffer({ label: 'actor viewpoint and wind', size: eye.byteLength, usage: uniformCopy });
  const shared: GPUBindGroupLayoutEntry[] = [
    { binding: 0, visibility: vertexAndFragment, buffer: { type: 'uniform' } },
    { binding: 1, visibility: vertexAndFragment, buffer: { type: 'uniform' } },
  ];
  const shadowLayout = device.createBindGroupLayout({ entries: shared });
  const colorLayout = device.createBindGroupLayout({ entries: [
    ...shared,
    { binding:13, visibility:fragment, buffer:{type:'uniform'} },
    { binding: 2, visibility: fragment, texture: { sampleType: 'depth' } },
    { binding: 3, visibility: fragment, sampler: { type: 'comparison' } },
  ] });
  const entries: GPUBindGroupLayoutEntry[] = [
    { binding: 0, visibility: vertexAndFragment, buffer: { type: 'uniform' } },
  ];
  for (let binding = 1; binding < 9; binding += 2) {
    entries.push({ binding, visibility: fragment, texture: { sampleType: 'float' } },
      { binding: binding + 1, visibility: fragment, sampler: { type: 'filtering' } });
  }
  const materialLayout = device.createBindGroupLayout({ entries });
  const depthPass = device.createPipelineLayout({ bindGroupLayouts: [shadowLayout, materialLayout] });
  const colorPass = device.createPipelineLayout({ bindGroupLayouts: [colorLayout, materialLayout] });
  const poseLayout=device.createBindGroupLayout({entries:[
    {binding:0,visibility:1,buffer:{type:'read-only-storage'}},
  ]});
  const batchDepth=device.createPipelineLayout({bindGroupLayouts:[shadowLayout,materialLayout,poseLayout]});
  const batchColor=device.createPipelineLayout({bindGroupLayouts:[colorLayout,materialLayout,poseLayout]});
  const batches=new ActorBatch(device,poseLayout);
  const sharedEntries: GPUBindGroupEntry[] = [
    { binding: 0, resource: { buffer: constants } }, { binding: 1, resource: { buffer: cameraData } },
  ];
  const shadowFrame = device.createBindGroup({ layout: shadowLayout, entries: sharedEntries });
  const colorFrame = device.createBindGroup({ layout: colorLayout, entries: [
    ...sharedEntries, {binding:13,resource:{buffer:materialTable.buffer}}, { binding: 2, resource: shadow },
    { binding: 3, resource: device.createSampler({ compare: 'less-equal', minFilter: 'linear', magFilter: 'linear' }) },
  ] });
  const pipelines = new Map<number | string, GPURenderPipeline>();
  const materials = new Map<Material, BoundMaterial>();
  const staging = new Float32Array(48);
  let tick = 0;

  function material(draw: ActorDraw) {
    const m = draw.material;
    let item = materials.get(m);
    if (item && item.tick === tick) return item.group;
    const old = item?.textures;
    if (!item || !old || old[0] !== draw.map || old[1] !== draw.sampler ||
        old[2] !== draw.alphaMap || old[3] !== draw.alphaSampler ||
        old[4] !== draw.normalMap || old[5] !== draw.normalSampler ||
        old[6] !== draw.emissiveMap || old[7] !== draw.emissiveSampler) {
      const textures = [draw.map, draw.sampler, draw.alphaMap, draw.alphaSampler,
        draw.normalMap, draw.normalSampler, draw.emissiveMap, draw.emissiveSampler];
      const buffer = item?.buffer ?? device.createBuffer({ label: 'island surface', size: staging.byteLength, usage: uniformCopy });
      const group = device.createBindGroup({
        layout: materialLayout, entries: [
          { binding: 0, resource: { buffer } },
          ...textures.map((resource, index) => ({ binding: index + 1, resource })),
        ],
      });
      item = { buffer, group, textures, data: new Float32Array(staging.length), tick: -1 };
      materials.set(m, item);
    }
    materialData(staging, m);
    let changed = item.tick < 0;
    for (let i = 0; !changed && i < staging.length; i++) changed = staging[i] !== item.data[i];
    if (changed) {
      item.data.set(staging);
      device.queue.writeBuffer(item.buffer, 0, item.data);
    }
    item.tick = tick;
    return item.group;
  }

  function pipeline(draw: ActorDraw, depth: boolean, side: number) {
    const { topology, material: m } = draw;
    const blend = depth || !m.transparent || m.blending === NoBlending
      ? undefined : m.blending === AdditiveBlending ? blendLight : blendOver;
    const frontFace = draw.object.matrixWorld.determinant() < 0 ? 'cw' : 'ccw';
    const cullMode = depth || side === DoubleSide ? 'none' : side === BackSide ? 'front' : 'back';
    const bias = !depth && m.polygonOffset ? Math.round(m.polygonOffsetUnits) : 0;
    const slope = !depth && m.polygonOffset ? m.polygonOffsetFactor : 0;
    // Fixed state fits in 13 bits. Only polygon-offset draws need an arbitrary numeric suffix.
    const input = draw.palette ? 2 : draw.integer ? 1 : 0;
    const primitive = topology === 'triangle-list' ? 0 : topology === 'line-list' ? 1 : topology === 'line-strip' ? 2 : 3;
    const state = input | (primitive << 2) | (Number(depth) << 4) | (Number(frontFace === 'cw') << 5) |
      ((cullMode === 'none' ? 0 : cullMode === 'front' ? 1 : 2) << 6) |
      ((!blend ? 0 : blend === blendLight ? 1 : 2) << 8) |
      (Number(depth || m.depthWrite) << 10) | (Number(depth || m.depthTest) << 11) | (Number(!depth && m.colorWrite) << 12);
    const key = bias || slope ? state + '/' + bias + '/' + slope : state;
    let result = pipelines.get(key);
    if (result) return result;
    const label = (draw.palette?'batch':draw.integer) + '/' + (depth ? 'depth/' + topology : [topology, frontFace, cullMode, blend ? m.blending : 0,
      m.depthWrite, m.depthTest, m.colorWrite, bias, slope].join('/'));
    result = device.createRenderPipeline({
      label: 'island ' + label, layout: draw.palette ? (depth?batchDepth:batchColor) : (depth ? depthPass : colorPass),
      vertex: draw.palette ? {module,entryPoint:depth?'batchCaster':'batchModel',buffers:[batchLayout]} :
        { module:draw.integer?packedModule:module, entryPoint: depth ? 'caster' : 'model', buffers: draw.integer?grainVertexLayouts:actorVertexLayouts },
      fragment: depth && draw.palette ? undefined : { module:draw.integer?packedModule:module, entryPoint: depth ? 'depthOnly' : 'color',
        targets: depth ? [] : [{ format, blend, writeMask: m.colorWrite ? 15 : 0 },
          ...(picking ? [{format:'rgba8unorm' as const, writeMask:m.colorWrite?15:0}] : [])] },
      primitive: { topology, frontFace, cullMode, stripIndexFormat: topology === 'line-strip' ? 'uint32' : undefined },
      depthStencil: {
        format: depth ? 'depth32float' : 'depth24plus', depthWriteEnabled: depth || m.depthWrite,
        depthCompare: depth || m.depthTest ? 'less-equal' : 'always', depthBias: bias, depthBiasSlopeScale: slope,
      },
      multisample: { count: depth ? 1 : 4 },
    });
    pipelines.set(key, result);
    return result;
  }

  function submit(pass: GPURenderPassEncoder, draw: ActorDraw, depth: boolean) {
    const m = draw.material;
    const twoPass = !depth && m.side === DoubleSide && m.transparent && !m.forceSinglePass && draw.topology === 'triangle-list';
    pass.setPipeline(pipeline(draw, depth, twoPass ? BackSide : m.side));
    pass.setBindGroup(1, material(draw));
    pass.setVertexBuffer(0, draw.vertex);
    if(draw.palette)pass.setBindGroup(2,draw.palette);
    else pass.setVertexBuffer(1, draw.instances);
    pass.setIndexBuffer(draw.index, 'uint32');
    pass.drawIndexed(draw.count, draw.instanceCount, draw.first);
    if (twoPass) {
      pass.setPipeline(pipeline(draw, false, FrontSide));
      pass.drawIndexed(draw.count, draw.instanceCount, draw.first);
    }
  }

  const opaque: ActorDraw[] = [];
  const translucent: ActorDraw[] = [];
  let zx = 0, zy = 0, zz = 0;
  function distance(draw: ActorDraw) {
    const p = draw.object.matrixWorld.elements;
    return zx * p[12]! + zy * p[13]! + zz * p[14]!;
  }
  function order(a: ActorDraw, b: ActorDraw) { return a.object.renderOrder - b.object.renderOrder; }
  function alphaOrder(a: ActorDraw, b: ActorDraw) { return order(a, b) || distance(a) - distance(b); }
  let frameDraws:readonly ActorDraw[]=[];
  return {
    shadows(pass: GPURenderPassEncoder, draws: readonly ActorDraw[]) {
      tick++;
      pass.setBindGroup(0, shadowFrame);
      frameDraws=batches.prepare(draws);
      for (const draw of frameDraws) if (draw.castShadow) submit(pass, draw, true);
    },
    color(pass: GPURenderPassEncoder, draws: readonly ActorDraw[], camera: Camera) {
      // Both passes are recorded before the caller submits this command buffer.
      const view = camera.matrixWorld.elements;
      eye[0] = view[12]!; eye[1] = view[13]!; eye[2] = view[14]!; eye[3] = timeWorld.tick & 1023;
      device.queue.writeBuffer(cameraData, 0, eye);
      pass.setBindGroup(0, colorFrame);
      opaque.length = translucent.length = 0;
      for (const draw of frameDraws.length ? frameDraws : draws) {
        if (!draw.shadowOnly && !draw.outside) (draw.material.transparent ? translucent : opaque).push(draw);
      }
      const z = camera.matrixWorldInverse.elements;
      zx = z[2]!; zy = z[6]!; zz = z[10]!;
      opaque.sort(order);
      translucent.sort(alphaOrder);
      for (const draw of opaque) submit(pass, draw, false);
      for (const draw of translucent) submit(pass, draw, false);
      if (tick % 60 === 0) for (const [key, item] of materials) if (item.tick < tick - 60) {
        item.buffer.destroy();
        materials.delete(key);
      }
    },
    dispose() {
      batches.dispose();
      materialTable.release();
      cameraData.destroy();
      for (const item of materials.values()) item.buffer.destroy();
      materials.clear();
      pipelines.clear();
      opaque.length = translucent.length = 0;
    },
  };
}
