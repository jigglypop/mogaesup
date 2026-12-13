import { transferWGSL } from './materials/optics';
import {
  Color, Matrix4, OrthographicCamera, PerspectiveCamera, MeshBasicMaterial, MeshStandardMaterial, WebGLRenderer as EyeRenderer,
  WebGPUCoordinateSystem, type Camera, type Mesh, type Object3D, type Scene,
} from 'thousand/scene';
import { Node, positionLocal, type ComputeNode, type NodeBuilder } from './shading';
import { DepthTexture, FramebufferTexture, RenderTarget } from './targets';

export { PMREMGenerator } from 'thousand/scene';
export type { Node, NodeBuilder, UniformArrayNode, ComputeNode, StorageBufferNode } from './shading';

// Native material leaves keep their texture references. The island supplies
// its own WGSL for the known pose, mote and plant expression graphs.
export class MeshBasicNodeMaterial extends MeshBasicMaterial {
  static get type() { return 'MeshBasicNodeMaterial'; }
  override type = MeshBasicNodeMaterial.type;
  readonly isMeshBasicNodeMaterial = true;
  readonly isNodeMaterial = true;
  colorNode?: Node;
  positionNode?: Node;
  vertexNode?: Node;
  fragmentNode?: Node;
  constructor(params: ConstructorParameters<typeof MeshBasicMaterial>[0] = {}) {
    super(params);
    if (params.blending !== undefined) this.blending = params.blending;
    if (params.vertexColors !== undefined) this.vertexColors = params.vertexColors;
    if (params.toneMapped !== undefined) this.toneMapped = params.toneMapped;
    if (params.fog !== undefined) this.fog = params.fog;
  }
  setupPosition(_builder: NodeBuilder): Node { return this.positionNode ?? positionLocal; }
}
export class MeshStandardNodeMaterial extends MeshStandardMaterial {
  static get type(): string { return 'MeshStandardNodeMaterial'; }
  override type = MeshStandardNodeMaterial.type;
  readonly isMeshStandardNodeMaterial = true;
  readonly isNodeMaterial = true;
  colorNode?: Node;
  normalNode?: Node;
  positionNode?: Node;
  castShadowPositionNode?: Node;
  vertexNode?: Node;
  fragmentNode?: Node;
  constructor(params: ConstructorParameters<typeof MeshStandardMaterial>[0] = {}) {
    super(params);
    if (params.blending !== undefined) this.blending = params.blending;
    if (params.vertexColors !== undefined) this.vertexColors = params.vertexColors;
    if (params.toneMapped !== undefined) this.toneMapped = params.toneMapped;
    if (params.fog !== undefined) this.fog = params.fog;
  }
  setupPosition(_builder: NodeBuilder): Node { return this.positionNode ?? positionLocal; }
}

export class StorageTexture extends FramebufferTexture {
  readonly isStorageTexture = true;
  private device?: GPUDevice;
  private storage?: GPUTexture;
  binding(device: GPUDevice) {
    if (device !== this.device || !this.storage || this.width !== this.storage.width || this.height !== this.storage.height) {
      this.storage?.destroy();
      this.device = device;
      this.storage = device.createTexture({label:'island storage texture',
        size:[this.width,this.height],format:'rgba16float',usage:0x0f,
        mipLevelCount:this.generateMipmaps ? 32 - Math.clz32(Math.max(this.width, this.height)) : 1});
    }
    return this.storage;
  }
  override dispose() {
    this.storage?.destroy();
    this.storage = undefined;
    this.device = undefined;
    super.dispose();
  }
}
export class ViewportDepthTextureNode extends Node<'float'> {
  constructor(uv: Node, level: Node | null, value: DepthTexture) {
    super('viewportDepth',[uv,level]);
    this.value = value;
  }
}

type SurfaceOptions = NonNullable<ConstructorParameters<typeof EyeRenderer>[0]> & {
  depth?: boolean; stencil?: boolean; logarithmicDepthBuffer?: boolean; forceWebGL?: boolean;
};
type Loss = { api:'WebGPU'; message:string; reason:GPUDeviceLostReason };
/** The SDK keeps its previous public renderer class name. Its implementation
 * creates a WebGPU canvas, computes the integer BLAS/TLAS, and traces on GPU. */
export class WebGPURenderer extends EyeRenderer {
  readonly isWebGPURenderer = true;
  readonly coordinateSystem = WebGPUCoordinateSystem;
  readonly backend = {
    isWebGPUBackend:true,
    device: undefined as GPUDevice | undefined,
    createRenderPipeline: (object: {material?:unknown}, promises: Promise<unknown>[] | null) => {
      // All surfaces share the native tracer's compiled pipelines. A material
      // request waits on the same initialization fence as the first frame.
      if (object.material) promises?.push(this.init());
    },
  };
  readonly _renderContexts = { get: (target:unknown, outputs:unknown, depth=0) => ({target,outputs,depth}) };
  autoClear = true;
  onDeviceLost?: (info:Loss) => void;
  private initialized?: Promise<void>;
  private preview?: Awaited<ReturnType<typeof createPreview>>;
  private stopped = false;
  private target: RenderTarget | null = null;
  private outputs: unknown;
  private readonly background = new Color(0);
  private opacity = 1;
  constructor(options: SurfaceOptions = {}) {
    super(options);
    this.opacity = options.alpha ? 0 : 1;
  }
  init():Promise<void> {
    return this.initialized ??= this.waitUntilReady().then(async ()=>{
      if (this.stopped) return;
      const { device, context } = this as unknown as { device: GPUDevice | null; context: GPUCanvasContext | null };
      if (!device) throw Error('Thousand-Eye did not acquire a WebGPU device');
      if (!context) throw Error('The preview needs a WebGPU canvas');
      const preview = await createPreview(device, context);
      if (this.stopped) { preview.dispose(); return; }
      this.preview = preview;
      this.backend.device = device;
      void device.lost.then(info=>{
        if (!this.stopped) this.onDeviceLost?.({api:'WebGPU',message:info.message,reason:info.reason});
      });
    });
  }
  hasInitialized() { return this.backend.device !== undefined && !this.stopped; }
  override setClearColor(color: Parameters<EyeRenderer['setClearColor']>[0], alpha=1) {
    this.background.set(color);
    this.opacity = alpha;
    super.setClearColor(color,alpha);
  }
  getClearColor(out: Color) { return out.copy(this.background); }
  getClearAlpha() { return this.opacity; }
  setRenderTarget(target: RenderTarget | null) { this.target = target; }
  getRenderTarget() { return this.target; }
  setMRT(outputs: unknown) { this.outputs = outputs; }
  getMRT() { return this.outputs; }
  async compileAsync(object:Object3D, camera:Camera, scene:Scene) {
    await this.init();
    if (this.stopped) return;
    scene.updateMatrixWorld();
    camera.updateMatrixWorld();
    const geometry = new Set<LibraryGeometry>();
    object.traverseVisible(node=>{
      const m = node as Mesh;
      if (m.isMesh && m.geometry?.getAttribute('position')) geometry.add(m.geometry);
    });
    // Prepare fixed-coordinate geometry before the first submitted image.
    for (const g of geometry) {
      g.syncAttributes();
      if (!g.boundingBox) g.computeBoundingBox();
      if (!g.boundingSphere) g.computeBoundingSphere();
    }
  }
  compute(nodes: readonly ComputeNode[] | ComputeNode) {
    const device = this.backend.device;
    if (!device || this.stopped) throw Error('Compute requires a live WebGPU surface');
    const jobs = Array.isArray(nodes) ? nodes as readonly ComputeNode[] : [nodes as ComputeNode];
    const encoder = device.createCommandEncoder({label:'native material compute'});
    for (const job of jobs) {
      if (!job.encode) throw Error('The material requires an encoded compute pass');
      job.encode(device,encoder);
    }
    device.queue.submit([encoder.finish()]);
  }
  override render(scene: Scene, camera: Camera) {
    if (this.stopped) return;
    if (!this.target) {
      if (!this.preview) return super.render(scene,camera);
      const color = scene.background instanceof Color ? scene.background : this.background;
      this.preview.draw(scene, camera, color, color === this.background ? this.opacity : 1);
      return;
    }
    const surface = this.target.acquire();
    if (!surface) return;
    surface.setClearColor(this.background,this.opacity);
    surface.shadowMap.enabled = this.shadowMap.enabled;
    surface.toneMapping = this.toneMapping;
    surface.render(scene,camera);
    this.target.texture.needsUpdate = true;
  }
  override dispose() {
    if (this.stopped) return;
    this.stopped = true;
    this.preview?.dispose();
    this.preview = undefined;
    this.backend.device = undefined;
    super.dispose();
  }
}
type LibraryGeometry = Mesh['geometry'];

export class RenderPipeline {
  outputColorTransform = true;
  private source?: { scene:Scene; camera:Camera };
  constructor(private readonly renderer:WebGPURenderer, node:Node) {
    node.traverse(n=>{
      if (!this.source && n.scene && n.camera) this.source = {scene:n.scene,camera:n.camera};
    });
  }
  render() {
    if (!this.source) throw Error('A scene pass is required to render this pipeline');
    this.renderer.render(this.source.scene,this.source.camera);
  }
  dispose() { this.source=undefined; }
}

// A studio or profile has no terrain pass. Reuse the island's vertex decoder,
// skinning kernels, material bindings and draw passes on its own canvas device.
async function createPreview(device: GPUDevice, canvas: GPUCanvasContext) {
  const [{ SeamActorGeometry }, { seamActorDraw }] = await Promise.all([
    import('../saju/scene/seamActorGeometry'), import('../saju/scene/seamActorDraw'),
  ]);
  const geometry = new SeamActorGeometry(device);
  const matrices = new Float32Array(36);
  const words = new Uint32Array(matrices.buffer);
  const uniforms = device.createBuffer({ label: 'view camera', size: matrices.byteLength,
    usage: 0x48 /* UNIFORM | COPY_DST */ });
  const clip = new Matrix4();
  const sun = new OrthographicCamera(-14, 14, 14, -14, .1, 130);
  sun.coordinateSystem = WebGPUCoordinateSystem;
  sun.updateProjectionMatrix();
  const shadow = device.createTexture({ size: [1024, 1024], label: 'preview shadow',
    format: 'depth32float', usage: 0x14 /* RENDER_ATTACHMENT | TEXTURE_BINDING */ });
  const shadowView = shadow.createView();
  const actors = seamActorDraw(device, uniforms, 'rgba16float', shadowView);
  const module = device.createShaderModule({
    label: 'preview premultiplied sRGB', code: transferWGSL + /* wgsl */ `
      @group(0) @binding(0) var hdr: texture_2d<f32>;
      @vertex fn triangle(@builtin(vertex_index) id: u32) -> @builtin(position) vec4f {
        let p = vec2f(f32((id << 1u) & 2u), f32(id & 2u));
        return vec4f(p * 2.0 - 1.0, 0.0, 1.0);
      }
      @fragment fn output(@builtin(position) p: vec4f) -> @location(0) vec4f {
        let c = vec4i(round(textureLoad(hdr, vec2i(p.xy), 0) * 4096));
        return vec4f(displayColor(c.rgb, c.a)) * (1.0 / 4096.0);
      }`,
  });
  const blit = device.createRenderPipeline({ label: 'preview display', layout: 'auto',
    vertex: { module, entryPoint: 'triangle' },
    fragment: { module, entryPoint: 'output', targets: [{ format: 'rgba8unorm' }] },
  });
  const allocate = (width: number, height: number) => {
    const size = { width, height };
    const usage = 0x10; // RENDER_ATTACHMENT
    const color = device.createTexture({ size, format: 'rgba16float', sampleCount: 4, usage });
    const depth = device.createTexture({ size, format: 'depth24plus', sampleCount: 4, usage });
    const resolved = device.createTexture({ size, format: 'rgba16float', usage: usage | 0x04 });
    const resolveTarget = resolved.createView();
    const group = device.createBindGroup({ layout: blit.getBindGroupLayout(0), entries: [{ binding: 0, resource: resolveTarget }] });
    return {
      width, height, group, resolveTarget, color: color.createView(), depth: depth.createView(),
      dispose() { color.destroy(); depth.destroy(); resolved.destroy(); },
    };
  };
  let targets: ReturnType<typeof allocate> | undefined;
  return {
    draw(scene: Scene, camera: Camera, background: Color, alpha: number) {
      const frame = canvas.getCurrentTexture();
      if (!targets || targets.width !== frame.width || targets.height !== frame.height) {
        targets?.dispose();
        targets = allocate(frame.width, frame.height);
      }
      const encoder = device.createCommandEncoder({ label: 'preview' });
      if (camera.coordinateSystem !== WebGPUCoordinateSystem &&
          (camera instanceof PerspectiveCamera || camera instanceof OrthographicCamera)) {
        camera.coordinateSystem = WebGPUCoordinateSystem;
        camera.updateProjectionMatrix();
      }
      const draws = geometry.collect(scene, camera, encoder);
      // Keep shadow-space origins aligned to a whole texel as the preview follows its character.
      const x = Math.round(camera.position.x * 1024 / 28) * 28 / 1024;
      const z = Math.round(camera.position.z * 1024 / 28) * 28 / 1024;
      sun.position.set(x - 1.39 * 6, 6.02 * 6, z - 7.87 * 6);
      sun.lookAt(x, 0, z);
      sun.updateMatrixWorld();
      clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).toArray(matrices, 0);
      clip.multiplyMatrices(sun.projectionMatrix, sun.matrixWorldInverse).toArray(matrices, 16);
      words[32] = frame.width;
      device.queue.writeBuffer(uniforms, 0, matrices);
      const visibility = encoder.beginRenderPass({ label: 'preview shadow', colorAttachments: [],
        depthStencilAttachment: { view: shadowView, depthLoadOp: 'clear', depthStoreOp: 'store', depthClearValue: 1 } });
      actors.shadows(visibility, draws);
      visibility.end();
      const color = encoder.beginRenderPass({ label: 'preview models',
        colorAttachments: [{ view: targets.color, resolveTarget: targets.resolveTarget, loadOp: 'clear', storeOp: 'discard',
          clearValue: [background.r * alpha, background.g * alpha, background.b * alpha, alpha] }],
        depthStencilAttachment: { view: targets.depth, depthLoadOp: 'clear', depthStoreOp: 'discard', depthClearValue: 1 },
      });
      actors.color(color, draws, camera);
      color.end();
      const output = encoder.beginRenderPass({ label: 'preview presentation',
        colorAttachments: [{ view: frame.createView(), loadOp: 'clear', storeOp: 'store' }] });
      output.setPipeline(blit);
      output.setBindGroup(0, targets.group);
      output.draw(3);
      output.end();
      device.queue.submit([encoder.finish()]);
    },
    dispose() {
      targets?.dispose();
      geometry.dispose();
      actors.dispose();
      uniforms.destroy();
      shadow.destroy();
    },
  };
}
