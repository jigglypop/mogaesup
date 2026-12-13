import {
  DepthTexture, DoubleSide, FloatType, Matrix4, MeshBasicMaterial, OrthographicCamera,
  RenderTarget, WebGPUCoordinateSystem, type Camera, type Mesh, type Scene, type Texture,
} from 'three';
import type { WebGPURenderer } from 'three/webgpu';
import type { WorldSurface } from 'thousand/eye';

// The island tracer writes world-space hit positions. Project those hits through the exact
// GLB camera into the multisample depth attachment before drawing any opaque or blended mesh.
// All attachments live on the world's device. No readback or independent presentation.
const shader = /* wgsl */ `
struct Frame {
  clip: mat4x4f,
  light: mat4x4f,
  width: u32,
};
struct Hit { xyzDepth: vec4i, surface: vec4u };
@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var<storage, read> hits: array<Hit>;
@group(0) @binding(2) var shadow: texture_depth_2d;
@group(0) @binding(3) var compareLight: sampler_comparison;
@group(0) @binding(4) var models: texture_2d<f32>;

@vertex fn triangle(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(f32((i << 1u) & 2u) * 2.0 - 1.0, f32(i & 2u) * 2.0 - 1.0, 0, 1);
}

struct Ground { @builtin(frag_depth) depth: f32, @location(0) color: vec4f };
@fragment fn ground(@builtin(position) p: vec4f) -> Ground {
  let hit = hits[u32(p.y) * frame.width + u32(p.x)];
  if (((hit.surface.y >> 16u) & 32767u) == 255u) { return Ground(1.0, vec4f(0)); }
  let ws = vec4f(vec3f(hit.xyzDepth.xyz) / 1024.0, 1.0);
  let clip = frame.clip * ws;
  let light = frame.light * ws;
  let uv = light.xy * vec2f(0.5, -0.5) + vec2f(0.5);
  var shade = 0.0;
  if (all(uv > vec2f(0.001)) && all(uv < vec2f(0.999)) && light.z > 0 && light.z < 1) {
    let step = 0.56 / f32(textureDimensions(shadow).x);
    let z = light.z - 0.00024;
    let lit = textureSampleCompareLevel(shadow, compareLight, uv + vec2f(step, step), z)
            + textureSampleCompareLevel(shadow, compareLight, uv + vec2f(step, -step), z)
            + textureSampleCompareLevel(shadow, compareLight, uv + vec2f(-step, step), z)
            + textureSampleCompareLevel(shadow, compareLight, uv - vec2f(step, step), z);
    shade = (4.0 - lit) * 0.076;
  }
  return Ground(clamp(clip.z / clip.w, 0.0, 1.0), vec4f(0, 0, 0, shade));
}

@fragment fn present(@builtin(position) p: vec4f) -> @location(0) vec4f {
  let col = textureLoad(models, vec2i(p.xy), 0);
  if (col.a <= 0.0) { discard; }
  let linear = max(col.rgb / col.a, vec3f(0.0));
  let srgb = select(1.055 * pow(linear, vec3f(1.0 / 2.4)) - 0.055,
                    linear * 12.92, linear <= vec3f(0.0031308));
  return vec4f(srgb * col.a, col.a);
}`;

const SHADOW_LAYER = 29;
const MAP = 1536;

function target(w: number, h: number, samples: number) {
  return new RenderTarget(w, h, {
    depthTexture: new DepthTexture(w, h, FloatType), samples,
    storeMultisampledColorBuffer: true, storeMultisampledDepthBuffer: true,
  });
}

// Three r186 owns the texture allocations, including MSAA. Borrow the attachment views
// only while the render target is alive. The engine owns the swap chain and GPUDevice.
function attachment(renderer: WebGPURenderer, texture: Texture) {
  const backend = renderer.backend as unknown as { get(t: Texture): { texture: GPUTexture; msaaTexture?: GPUTexture } };
  return backend.get(texture);
}

export function worldModelPass(gl: WebGPURenderer, first: WorldSurface) {
  const { device, color } = first;
  const models = target(color.width, color.height, 4);
  const shadow = target(MAP, MAP, 0);
  const light = new OrthographicCamera(-32, 32, 32, -32, 0.1, 110);
  light.coordinateSystem = WebGPUCoordinateSystem;
  light.layers.set(SHADOW_LAYER);
  light.position.set(...first.sunQ14).normalize().multiplyScalar(54);
  light.lookAt(0, 0, 0);
  light.updateProjectionMatrix();
  light.updateMatrixWorld();
  const caster = new MeshBasicMaterial({ colorWrite: false, side: DoubleSide });
  const clip = new Matrix4();
  const params = new Float32Array(36);
  new Matrix4().multiplyMatrices(light.projectionMatrix, light.matrixWorldInverse).toArray(params, 16);
  new Uint32Array(params.buffer)[32] = color.width;
  const constants = device.createBuffer({ size: params.byteLength, usage: 0x40 | 0x08 /* UNIFORM | COPY_DST */ });
  const sampler = device.createSampler({ compare: 'less-equal', minFilter: 'linear', magFilter: 'linear' });
  gl.initRenderTarget(models);
  gl.initRenderTarget(shadow);
  const msaa = attachment(gl, models.texture);
  const depth = attachment(gl, models.depthTexture!).texture;
  const lightView = attachment(gl, shadow.depthTexture!).texture.createView();
  const module = device.createShaderModule({ label: 'island mesh visibility', code: shader });
  const vertex = { module, entryPoint: 'triangle' };
  const fill = device.createRenderPipeline({
    label: 'island depth and cast shadows', layout: 'auto', vertex,
    fragment: { module, entryPoint: 'ground', targets: [{ format: msaa.texture.format }] },
    depthStencil: { format: depth.format, depthWriteEnabled: true, depthCompare: 'always' },
    multisample: { count: models.samples },
  });
  const blend: GPUBlendComponent = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' };
  const output = device.createRenderPipeline({
    label: 'island visible meshes', layout: 'auto', vertex,
    fragment: { module, entryPoint: 'present', targets: [{ format: color.format, blend: { color: blend, alpha: blend } }] },
  });
  const surface = device.createBindGroup({ layout: output.getBindGroupLayout(0),
    entries: [{ binding: 4, resource: msaa.texture.createView() }] });
  const buffers = new WeakMap<GPUBuffer, GPUBindGroup>();
  const colorView = msaa.msaaTexture!.createView();
  const depthView = depth.createView();
  return {
    draw({ geometry, color }: WorldSurface, scene: Scene, camera: Camera) {
      let bindings = buffers.get(geometry);
      if (!bindings) {
        bindings = device.createBindGroup({ layout: fill.getBindGroupLayout(0), entries: [
          { binding: 0, resource: { buffer: constants } }, { binding: 1, resource: { buffer: geometry } },
          { binding: 2, resource: lightView }, { binding: 3, resource: sampler },
        ] });
        buffers.set(geometry, bindings);
      }
      scene.traverseVisible(node => {
        const mesh = node as Mesh;
        if (!mesh.isMesh) return;
        const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
        if (mat && mat.visible && !mat.transparent && mat.depthWrite && !mesh.userData['noShadow']) mesh.layers.enable(SHADOW_LAYER);
        else mesh.layers.disable(SHADOW_LAYER);
      });
      gl.setRenderTarget(shadow);
      gl.autoClear = true;
      const saved = scene.overrideMaterial;
      scene.overrideMaterial = caster;
      try { gl.render(scene, light); } finally { scene.overrideMaterial = saved; }

      clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).toArray(params);
      device.queue.writeBuffer(constants, 0, params);
      const init = device.createCommandEncoder();
      const seed = init.beginRenderPass({
        colorAttachments: [{ view: colorView, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }],
        depthStencilAttachment: { view: depthView, depthLoadOp: 'clear', depthStoreOp: 'store', depthClearValue: 1 },
      });
      seed.setPipeline(fill);
      seed.setBindGroup(0, bindings);
      seed.draw(3);
      seed.end();
      device.queue.submit([init.finish()]);

      gl.setRenderTarget(models);
      gl.autoClear = false;
      gl.render(scene, camera);
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginRenderPass({ colorAttachments: [{ view: color.createView(), loadOp: 'load', storeOp: 'store' }] });
      pass.setPipeline(output);
      pass.setBindGroup(0, surface);
      pass.draw(3);
      pass.end();
      device.queue.submit([encoder.finish()]);
    },
    dispose() {
      constants.destroy();
      caster.dispose();
      shadow.dispose();
      models.dispose();
    },
  };
}
