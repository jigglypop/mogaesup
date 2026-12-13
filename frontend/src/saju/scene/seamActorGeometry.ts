import type { VisualTime } from '../../grain/rewind/visual';
import type { DecorFragment } from './decorFracture';
import { GrainInstance } from '../../grain/assets';
import { GrainMeshBinding, releaseGrainImage, restoreGrainImage } from '../../grain/model';
import { grainBindings } from '../../grain/animation';
import {
  AdditiveBlending, Frustum, Sphere, LinearFilter, LinearMipmapLinearFilter, Matrix3, Matrix4, MirroredRepeatWrapping, NearestFilter, NearestMipmapLinearFilter,
  NearestMipmapNearestFilter, RepeatWrapping, SRGBColorSpace, Vector3, type BufferAttribute, type BufferGeometry,
  type Camera, type Color, type InstancedBufferGeometry, type InstancedMesh, type InterleavedBufferAttribute,
  type Line, type LineLoop, type LineSegments, type Material, type Mesh, type Object3D, type Points, type Scene,
  type Sprite, type Texture, type Vector2,
} from '../../grain/scene';

import { lampGlow } from './Built';
import { timeWorld } from '../../grain/rewind/island';
import { fromQ16, q16 } from '../../grain/rewind/bridge';
import { clothDepth, clothLift, motePose, mulQ, normalizeView, spritePose } from '../../grain/materials/motes';

// The bundled DOM declarations include WebGPU objects but not the flag globals.
const GPUTextureUsage = { COPY_DST: 0x02, TEXTURE_BINDING: 0x04, RENDER_ATTACHMENT: 0x10 };
const GPUBufferUsage = { COPY_DST: 0x08, INDEX: 0x10, VERTEX: 0x20, STORAGE: 0x80 };

// The existing animation graph is the sole source of meshes, bones and transforms.
// Geometry is kept in its local coordinates. Instances supply an inverse-transpose
// normal matrix in three padded columns, and the untouched world transform.
const instanceFloats = 36;
export const actorVertexLayouts: GPUVertexBufferLayout[] = [
  { arrayStride: 48, attributes: [
    { shaderLocation: 0, offset: 0, format: 'float32x3' },
    { shaderLocation: 1, offset: 12, format: 'float32x3' },
    { shaderLocation: 2, offset: 24, format: 'float32x2' },
    { shaderLocation: 3, offset: 32, format: 'float32x4' },
  ] },
  { arrayStride: 4 * instanceFloats, stepMode: 'instance', attributes: Array.from({ length: 9 }, (_, k) =>
    ({ shaderLocation: k + 4, offset: k * 16, format: 'float32x4' as const })) },
];

type ActorMaterial = Material & {
  map?: Texture | null; alphaMap?: Texture | null; color?: Color; emissive?: Color; emissiveIntensity?: number;
  roughness?: number; metalness?: number; isMeshBasicMaterial?: boolean; isSpriteMaterial?: boolean;
  normalMap?: Texture | null; normalScale?: Vector2; emissiveMap?: Texture | null;
  isMeshBasicNodeMaterial?: boolean; isLineBasicMaterial?: boolean; isPointsMaterial?: boolean;
  positionNode?: unknown; fragmentNode?: unknown; colorNode?: unknown;
};
export const grainVertexLayouts: GPUVertexBufferLayout[] = [
  {arrayStride:48,attributes:[
    {shaderLocation:0,offset:0,format:'sint32x3'}, {shaderLocation:1,offset:12,format:'sint32x3'},
    {shaderLocation:2,offset:24,format:'sint32x2'}, {shaderLocation:3,offset:32,format:'sint32x4'},
  ]},actorVertexLayouts[1]!,
];
export interface ActorDraw {
  batchSource?: StaticVertices;
  placement?: Instances;
  palette?: GPUBindGroup;
  outside?: boolean;
  integer:boolean;
  object: Object3D;
  material: ActorMaterial;
  topology: 'triangle-list' | 'line-list' | 'line-strip' | 'point-list';
  vertex: GPUBuffer;
  index: GPUBuffer;
  first: number;
  count: number;
  instances: GPUBuffer;
  instanceCount: number;
  map: GPUTextureView;
  alphaMap: GPUTextureView;
  normalMap: GPUTextureView;
  emissiveMap: GPUTextureView;
  normalSampler: GPUSampler;
  emissiveSampler: GPUSampler;
  sampler: GPUSampler;
  alphaSampler: GPUSampler;
  castShadow: boolean;
  shadowOnly: boolean;
}

type Attribute = BufferAttribute | InterleavedBufferAttribute;
type Drawable = Mesh | Line | Points | Sprite;
type StaticVertices = { vertices: Float32Array; indices: Uint32Array };
type Shape = {
  batch?: StaticVertices;
  source: BufferGeometry; positions: Attribute; vertex: GPUBuffer; index: GPUBuffer; count: number;
  positionVersion?:number; normalVersion?:number; uvVersion?:number; colorVersion?:number;
  channel?:number; flagTick?:number; morph?:number[];
  tick: number;
};
type Instances = {
  rows?: Float32Array;
  revision?: number;
  buffer: GPUBuffer; tick: number;
  world: Matrix4; encodedId?:number; source?: BufferGeometry; count: number; matrixVersion?: number; colorVersion?: number;
};
type ImageBinding = { view: GPUTextureView; sampler: GPUSampler; texture: GPUTexture; version: number; tick: number };
type ActorImage = { width: number; height: number; data?: ArrayBufferView<ArrayBufferLike> };

// Read one mip and draw to the next on the same frame encoder as the models.
const mipSource = /* wgsl */ `
@group(0) @binding(0) var previous: texture_2d<f32>;
@group(0) @binding(1) var linear: sampler;
struct Pixel { @builtin(position) clip: vec4f, @location(0) uv: vec2f };
@vertex fn screen(@builtin(vertex_index) i: u32) -> Pixel {
  let uv = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return Pixel(vec4f(uv * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 0, 1), uv);
}
@fragment fn filterMap(p: Pixel) -> @location(0) vec4f {
  return textureSampleLevel(previous, linear, p.uv, 0.0);
}`;

const address = (wrap: number): GPUAddressMode =>
  wrap === RepeatWrapping ? 'repeat' : wrap === MirroredRepeatWrapping ? 'mirror-repeat' : 'clamp-to-edge';
const versionOf = (a?: Attribute | null) => a ? ('data' in a ? a.data.version : a.version) : undefined;

function releaseShape(shape: Shape) {
  shape.vertex.destroy();
  shape.index.destroy();

}

function textureNode(node: unknown): Texture | undefined {
  // The album screen and garden stones reference the image from their
  // material graph, instead of the conventional .map slot.
  let image: Texture | undefined;
  const graph = node as { traverse?: (callback: (child: { value?: Texture }) => void) => void } | undefined;
  graph?.traverse?.(child => { if (child.value?.isTexture) image ??= child.value; });
  return image;
}

export class SeamActorGeometry {
  // All derived host-side uploads are synchronous. Reuse the same backing
  // store for index, geometry and placement data once the queue has read it.
  private scratch=new Float32Array(0);
  private indices=new Uint32Array(this.scratch.buffer);
  private staging(count:number){
    if(this.scratch.length<count) {
      this.scratch=new Float32Array(count);
      this.indices=new Uint32Array(this.scratch.buffer);
    }
    return this.scratch;
  }
  private readonly packed = new Map<Object3D, { tick: number; instance: GrainInstance }>();
  private readonly shapes = new Map<BufferGeometry | Object3D, Shape>();
  private readonly transforms = new Map<Object3D, Instances>();
  private readonly images = new Map<Texture, ImageBinding>();
  private readonly nodeTextures = new WeakMap<Material, Texture | null>();
  private readonly mipPasses = new Map<GPUTextureFormat, GPURenderPipeline>();
  private readonly mipSampler: GPUSampler;
  private readonly plain: ImageBinding;
  private readonly matrix = new Matrix4();
  private readonly local = new Matrix4();
  private readonly clip = new Matrix4();
  private readonly visible = new Frustum();
  private readonly light?: Frustum;
  private readonly sphere = new Sphere();
  private readonly savedWorld = new Matrix4();
  private readonly normal = new Matrix3();
  private readonly outward = new Vector3();
  private readonly parentNormal = new Matrix3();
  private readonly viewQ = new Int32Array(16);
  private readonly worldQ = new Int32Array(16);
  private readonly poseQ = new Int32Array(16);
  private viewFrame = -1;
  private readonly draws: ActorDraw[] = [];
  private readonly pool: ActorDraw[] = [];
  private readonly columns: Attribute[] = [];
  private tick = 0;

  constructor(private readonly device: GPUDevice, sun?: Camera) {
    if (sun) this.light=new Frustum().setFromProjectionMatrix(
      this.clip.multiplyMatrices(sun.projectionMatrix,sun.matrixWorldInverse),sun.coordinateSystem);
    this.mipSampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear' });
    const texture = device.createTexture({ size: [1, 1], format: 'rgba8unorm', usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING });
    device.queue.writeTexture({ texture }, new Uint8Array([255, 255, 255, 255]), {}, [1, 1]);
    this.plain = { texture, view: texture.createView(), sampler: device.createSampler(), version: -1, tick: 0 };
  }

  private mipmaps(encoder: GPUCommandEncoder, texture: GPUTexture) {
    const { format } = texture;
    let pipeline = this.mipPasses.get(format);
    if (!pipeline) {
      const module = this.device.createShaderModule({ label: 'island map levels', code: mipSource });
      pipeline = this.device.createRenderPipeline({
        label: 'island map levels', layout: 'auto', vertex: { module, entryPoint: 'screen' },
        fragment: { module, entryPoint: 'filterMap', targets: [{ format }] },
      });
      this.mipPasses.set(format, pipeline);
    }
    const layout = pipeline.getBindGroupLayout(0);
    const viewAt = (baseMipLevel: number) => texture.createView({ baseMipLevel, mipLevelCount: 1 });
    let previous = viewAt(0);
    for (let i = 1; i < texture.mipLevelCount; i++) {
      const view = viewAt(i);
      const pass = encoder.beginRenderPass({ label: 'island map level',
        colorAttachments: [{ view, loadOp: 'clear', storeOp: 'store' }] });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, this.device.createBindGroup({ layout, entries: [
        { binding: 0, resource: previous }, { binding: 1, resource: this.mipSampler },
      ] }));
      pass.draw(3);
      pass.end();
      previous = view;
    }
  }

  private image(encoder: GPUCommandEncoder, source: Texture | null | undefined): ImageBinding {
    if (!source) return this.plain;
    if (source.matrixAutoUpdate) source.updateMatrix();
    let item = this.images.get(source);
    if (item && item.version === source.version) {
      item.tick = this.tick;
      return item;
    }
    const data = source.image as ActorImage | undefined;
    if(!data?.width || !data.height) {
      // Reattach after device loss or visibility-based GPU cache eviction.
      void restoreGrainImage(source)?.catch(()=>{});
      if(item)item.tick=this.tick;
      return item??this.plain;
    }
    const { device } = this;
    const { width, height } = data;
    const format = source.colorSpace === SRGBColorSpace ? 'rgba8unorm-srgb' : 'rgba8unorm';
    const mipLevelCount = source.generateMipmaps && source.minFilter !== NearestFilter && source.minFilter !== LinearFilter
      ? 32 - Math.clz32(Math.max(width, height)) : 1;
    if (!item || item.texture.width !== width || item.texture.height !== height ||
        item.texture.format !== format || item.texture.mipLevelCount !== mipLevelCount) {
      item?.texture.destroy();
      const texture = device.createTexture({
        label: 'island map ' + source.name, size: [width, height], format, mipLevelCount,
        usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
      });
      const sampler = device.createSampler({
        addressModeU: address(source.wrapS), addressModeV: address(source.wrapT),
        magFilter: source.magFilter === NearestFilter ? 'nearest' : 'linear',
        mipmapFilter: source.minFilter === LinearMipmapLinearFilter || source.minFilter === NearestMipmapLinearFilter ? 'linear' : 'nearest',
        maxAnisotropy: source.magFilter === LinearFilter && source.minFilter === LinearMipmapLinearFilter
          ? Math.min(16, Math.max(1, source.anisotropy)) : 1,
        minFilter: [NearestFilter, NearestMipmapNearestFilter, NearestMipmapLinearFilter].some(f => f === source.minFilter) ? 'nearest' : 'linear',
      });
      item = { texture, view: texture.createView(), sampler, version: -1, tick: this.tick };
      this.images.set(source, item);
    }
    if (data.data) {
      const bytes = new Uint8Array(data.data.buffer, data.data.byteOffset, data.data.byteLength);
      const size = width * height, channels = bytes.length / size;
      let pixels: Uint8Array<ArrayBufferLike> = bytes;
      if (channels !== 4 || source.flipY) {
        pixels = new Uint8Array(4 * size);
        for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
          const a = ((source.flipY ? height - y - 1 : y) * width + x) * channels;
          const b = (y * width + x) * 4;
          pixels[b] = bytes[a]!;
          pixels[b + 1] = channels > 1 ? bytes[a + 1]! : 0;
          pixels[b + 2] = channels > 2 ? bytes[a + 2]! : 0;
          pixels[b + 3] = channels > 3 ? bytes[a + 3]! : 255;
        }
      }
      device.queue.writeTexture({ texture: item.texture }, pixels, { bytesPerRow: width * 4 }, [width, height]);
    } else {
      device.queue.copyExternalImageToTexture(
        { source: data as GPUCopyExternalImageSource, flipY: source.flipY },
        { texture: item.texture, premultipliedAlpha: source.premultiplyAlpha }, [width, height],
      );
      releaseGrainImage(source,data);
    }
    if (mipLevelCount > 1) this.mipmaps(encoder, item.texture);
    item.tick = this.tick;
    item.version = source.version;
    return item;
  }

  private vertexData(shape: Shape, object: Drawable, mat: ActorMaterial, flag: boolean) {
    const g = shape.source;
    const p = shape.positions;
    const n = g.getAttribute('normal');
    const channel = mat.map?.channel ?? mat.alphaMap?.channel ?? 0;
    const uv = g.getAttribute(channel === 0 ? 'uv' : 'uv' + channel);
    const tint = g.getAttribute('tint');
    const color = tint ?? g.getAttribute('color');
    const morph = (object as Mesh).morphTargetInfluences;
    const pv=versionOf(p),nv=versionOf(n),uvv=versionOf(uv),cv=versionOf(color),ft=flag?timeWorld.tick:-1;
    let changed=(morph?.length??0)!==(shape.morph?.length??0);
    if(morph)for(let i=0;!changed && i<morph.length;i++)changed=morph[i]!==shape.morph?.[i];
    if (!changed && shape.positionVersion===pv && shape.normalVersion===nv && shape.uvVersion===uvv &&
        shape.colorVersion===cv && shape.channel===channel && shape.flagTick===ft) return;
    const data = this.staging(p.count*12);
    for (let i = 0, j = 0; i < p.count; i++, j += 12) {
      data[j] = p.getX(i); data[j + 1] = p.getY(i); data[j + 2] = p.getZ(i);
      data[j + 3] = n?.getX(i) ?? 0; data[j + 4] = n?.getY(i) ?? 0; data[j + 5] = n?.getZ(i) ?? 1;
      data[j + 6] = uv?.getX(i) ?? p.getX(i) + 0.5;
      data[j + 7] = uv?.getY(i) ?? p.getY(i) + 0.5;
      data[j + 8] = color?.getX(i) ?? 1; data[j + 9] = color?.getY(i) ?? 1; data[j + 10] = color?.getZ(i) ?? 1;
      data[j + 11] = color?.itemSize === 4 ? color.getW(i) : 1;
      if (flag) {
        const depth = clothDepth(timeWorld.tick, q16(data[j + 6]!));
        if (depth) {
          data[j + 1] = fromQ16(q16(p.getY(i)) + clothLift(depth));
          data[j + 2] = fromQ16(q16(p.getZ(i)) + depth);
        }
      }
    }
    if (morph?.length) {
      const add = (base: Attribute | undefined, list: Attribute[] | undefined, offset: number) => {
        if (!base || !list) return;
        for (let k = 0; k < list.length; k++) {
          const weight = morph[k], delta = list[k]!;
          if (!weight) continue;
          for (let i = 0; i < p.count; i++) for (let c = 0; c < Math.min(3, delta.itemSize); c++) {
            const j = i * 12 + offset + c;
            data[j] = data[j]! + weight * (delta.getComponent(i, c) - (g.morphTargetsRelative ? 0 : base.getComponent(i, c)));
          }
        }
      };
      add(p, g.morphAttributes.position, 0);
      add(n, g.morphAttributes.normal, 3);
      add(color, g.morphAttributes.color, 8);
    }
    this.device.queue.writeBuffer(shape.vertex,0,data,0,p.count*12);
    if (shape.batch) shape.batch.vertices=data.slice(0,p.count*12);
    shape.positionVersion=pv; shape.normalVersion=nv; shape.uvVersion=uvv;
    shape.colorVersion=cv; shape.channel=channel; shape.flagTick=ft;
    if(changed) {
      const weights=shape.morph??=[];
      weights.length=morph?.length??0;
      for(let i=0;i<weights.length;i++)weights[i]=morph![i]!;
    }
  }

  private geometry(object: Drawable, mat: ActorMaterial): Shape {
    const { device } = this;
    const g = object.geometry, p = g.getAttribute('position')!;
    const flag = Boolean(mat.positionNode && mat.map && !g.hasAttribute('aM0'));
    const loop = (object as LineLoop).isLineLoop;
    const key = flag || loop || (object as Mesh).morphTargetInfluences?.length ? object : g;
    const count = (g.index?.count ?? p.count) + (loop ? 1 : 0);
    let shape = this.shapes.get(key);
    if (!shape || shape.positions !== p || shape.count !== count || shape.vertex.size !== p.count * 48) {
      if (shape) releaseShape(shape);
      const vertex = device.createBuffer({
        label: 'island actor vertices', size:p.count*48,
        usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
      });
      const index = device.createBuffer({ label: 'island actor indices', size: count * 4, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
      this.staging(count);
      const indices = this.indices;
      for (let i = 0; i < count; i++) indices[i] = g.index?.getX(i) ?? i;
      if (loop) indices[count - 1] = indices[0]!;
      device.queue.writeBuffer(index,0,indices,0,count);
      shape = { vertex, index, source: g, positions: p, count, tick: 0 };
      if (!flag && !loop && !mat.transparent && !mat.alphaTest && (object as Mesh).isMesh &&
          !(object as Mesh).morphTargetInfluences?.length && !g.hasAttribute('aWay') &&
          !g.hasAttribute('manner') && p.count <= 32768) {
        shape.batch={vertices:new Float32Array(0),indices:indices.slice(0,count)};
      }
      this.shapes.set(key, shape);
    }
    if (shape.tick !== this.tick) {
      shape.tick = this.tick;
      this.vertexData(shape, object, mat, flag);

    }
    return shape;
  }

  // Capture camera orientation once per draw list and placement once per
  // object. Only the host reads SDK attributes and packs GPU vertex data.
  private overlayInputs(camera: Camera, object: Drawable) {
    if (this.viewFrame !== this.tick) {
      this.viewFrame = this.tick;
      for (let i = 0; i < 12; i++) this.viewQ[i] = q16(camera.matrixWorld.elements[i]!);
      for (let i = 0; i < 4; i++) this.viewQ[12 + i] = q16(camera.matrixWorldInverse.elements[4 * i + 2]!);
      normalizeView(this.viewQ);
    }
    for (let i = 0; i < 16; i++) this.worldQ[i] = q16(object.matrixWorld.elements[i]!);
  }

  private overlayMatrix() {
    for (let i = 0; i < 16; i++) this.matrix.elements[i] = fromQ16(this.poseQ[i]!);
  }

  private mote(object: Drawable, material: ActorMaterial, i: number, data: Float32Array, offset: number) {
    const g = object.geometry, at = g.getAttribute('aAt')!, look = g.getAttribute('aLook')!, way = g.getAttribute('aWay')!;
    const kind = way.getX(i);
    const alpha = motePose(this.poseQ, this.viewQ, this.worldQ, timeWorld.tick, kind,
      q16(way.getY(i)), q16(way.getZ(i)), q16(way.getW(i)), q16(look.getW(i)),
      q16(at.getX(i)), q16(at.getY(i)), q16(at.getZ(i)));
    this.overlayMatrix();
    const gain = q16(material.blending === AdditiveBlending ? lampGlow.value : 1);
    data[offset + 28] = fromQ16(mulQ(q16(look.getX(i)), gain));
    data[offset + 29] = fromQ16(mulQ(q16(look.getY(i)), gain));
    data[offset + 30] = fromQ16(mulQ(q16(look.getZ(i)), gain));
    data[offset + 31] = fromQ16(alpha);
    return kind + 1;
  }

  private instances(object: Drawable, camera: Camera, material: ActorMaterial, count: number, offset=0, keep=false) {
    const g = object.geometry;
    let slot = this.transforms.get(object);
    if (!slot || slot.buffer.size < count * instanceFloats * 4) {
      slot?.buffer.destroy();
      const buffer = this.device.createBuffer({
        label: 'island actor placements', size:count*instanceFloats*4, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.VERTEX,
      });
      slot = { buffer, tick: 0, world: new Matrix4(), count: 0 };
      this.transforms.set(object, slot);
    }
    slot.tick = this.tick;
    const { buffer } = slot;
    const instanced = (object as InstancedMesh).isInstancedMesh ? object as InstancedMesh : undefined;
    const sprite = (object as Sprite).isSprite ? object as Sprite : undefined;
    const colors = g.getAttribute('aColor');
    const manner = g.getAttribute('manner');
    const mote = g.hasAttribute('aWay');
    if (sprite || mote) this.overlayInputs(camera, object);
    // Built.tsx owns immutable aM0?aM3 columns in a single interleaved buffer.
    // Wind runs on the GPU, so even thousands of leaves need no repeated copies.
    const matrixVersion = instanced ? this.tick : versionOf(g.getAttribute('aM0'));
    const colorVersion = versionOf(colors);
    if (!sprite && !mote && slot.source === g && count === slot.count &&
        slot.matrixVersion === matrixVersion && slot.colorVersion === colorVersion &&
        slot.encodedId===this.pickId && (!keep || slot.rows) && slot.world.equals(object.matrixWorld)) return slot;
    const data=this.staging(count*instanceFloats);
    data.fill(0,0,count*instanceFloats);
    slot.encodedId=this.pickId;
    slot.source = g;
    slot.world.copy(object.matrixWorld);
    slot.count = count;
    slot.matrixVersion = matrixVersion;
    slot.colorVersion = colorVersion;
    const columns = g.hasAttribute('aM0') ? this.columns : undefined;
    if (columns) {
      columns[0]=g.getAttribute('aM0')!; columns[1]=g.getAttribute('aM1')!;
      columns[2]=g.getAttribute('aM2')!; columns[3]=g.getAttribute('aM3')!;
    }
    const out = g.getAttribute('aOut');
    if (out) this.parentNormal.getNormalMatrix(object.matrixWorld);
    for (let i = 0; i < count; i++) {
      const j = instanceFloats * i;
      const row = offset + i;
      data[j + 28] = instanced?.instanceColor?.[3 * row + 0] ?? colors?.getX(row) ?? 1;
      data[j + 29] = instanced?.instanceColor?.[3 * row + 1] ?? colors?.getY(row) ?? 1;
      data[j + 30] = instanced?.instanceColor?.[3 * row + 2] ?? colors?.getZ(row) ?? 1;
      data[j + 31] = 1;
      let kind = 0;
      if (sprite) {
        spritePose(this.poseQ, this.viewQ, this.worldQ, sprite.material.sizeAttenuation,
          q16(sprite.material.rotation), q16(sprite.center.x), q16(sprite.center.y));
        this.overlayMatrix();
      } else if (instanced) {
        instanced.getMatrixAt(i, this.local);
        this.matrix.multiplyMatrices(object.matrixWorld, this.local);
      } else if (columns) {
        for (let c = 0; c < 4; c++) {
          const col = columns[c]!;
          for (let k = 0; k < 4; k++) this.local.elements[4 * c + k] = col.getComponent(row, k);
        }
        this.matrix.multiplyMatrices(object.matrixWorld, this.local);
        if (manner) kind = -1;
      } else if (mote) {
        kind = this.mote(object, material, i, data, j);
      } else {
        this.matrix.copy(object.matrixWorld);
      }
      this.matrix.toArray(data, j);
      const normal = this.normal.getNormalMatrix(this.matrix).elements;
      for (let c = 0; c < 3; c++) {
        data[j + 16 + 4 * c] = normal[c * 3]!;
        data[j + 17 + 4 * c] = normal[c * 3 + 1]!;
        data[j + 18 + 4 * c] = normal[c * 3 + 2]!;
      }
      data[j + 19] = kind;
      data[j + 23] = this.pickId;
      if (manner && out) {
        this.outward.fromBufferAttribute(out, i).applyNormalMatrix(this.parentNormal);
        data[j+32]=this.outward.x; data[j+33]=this.outward.y; data[j+34]=this.outward.z;
        data[j + 35] = manner.getY(0);
      }
      data[j + 27] = manner?.getX(0) ?? 0;
    }
    this.device.queue.writeBuffer(buffer, 0, data, 0, count * instanceFloats);
    if (keep) {
      const length=count*instanceFloats;
      if (slot.rows?.length!==length) slot.rows=new Float32Array(length);
      for(let i=0;i<length;i++)slot.rows[i]=data[i]!;
      slot.revision=(slot.revision??0)+1;
    } else slot.rows=undefined;
    return slot;
  }

  private pickId = 0;
  collect(scene: Scene, camera: Camera, encoder: GPUCommandEncoder, time?:VisualTime): readonly ActorDraw[] {
    this.tick++;
    this.draws.length = 0;
    if (!time && scene.matrixWorldAutoUpdate) scene.updateMatrixWorld();
    if (!camera.parent && camera.matrixWorldAutoUpdate) camera.updateMatrixWorld();
    this.visible.setFromProjectionMatrix(this.clip.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse),camera.coordinateSystem);
    scene.traverseVisible(node=>this.collectNode(node,camera,encoder,time));
    if (this.tick % 60 === 0) {
      this.pool.length=this.draws.length;
      this.trim(this.tick - 60);
    }
    return this.draws;
  }

  private collectNode(node:Object3D,camera:Camera,encoder:GPUCommandEncoder,time?:VisualTime,fragment?:DecorFragment) {
    const object = (fragment?.mesh ?? node) as Drawable;
    const mesh = (node as Mesh).isMesh;
    const topology = (node as LineSegments).isLineSegments ? 'line-list'
      : (node as Line).isLine ? 'line-strip'
      : (node as Points).isPoints ? 'point-list'
      : mesh || (node as Sprite).isSprite ? 'triangle-list' : undefined;
    if (!topology) return;
    const g = object.geometry;
    const firstMaterial = Array.isArray(object.material) ? object.material[0] : object.material;
    if (!firstMaterial || !g.getAttribute('position')?.count) return;
    // Match the existing layer-29 shadow predicate without modifying a single layer.
    let castShadow = !!(mesh && firstMaterial.visible && !firstMaterial.transparent && firstMaterial.depthWrite && !node.userData['noShadow'] && (!g.hasAttribute('manner') || object.castShadow));
    const shadowOnly = !node.layers.test(camera.layers);
    if (shadowOnly && !castShadow) return;
    const instanceCount = fragment ? 1 : (node as InstancedMesh).isInstancedMesh ? (node as InstancedMesh).count
      : (g as InstancedBufferGeometry).isInstancedBufferGeometry ? (g as InstancedBufferGeometry).instanceCount : 1;
    if (instanceCount <= 0) return;
    if (!Number.isSafeInteger(instanceCount)) throw Error('Invalid actor instance count for ' + node.name);
    const link=time?.link(node);
    if(link?.body.destroyed && !fragment) {
      const parts=link.masonry?.fragments(node);
      if(parts)for(const part of parts)this.collectNode(node,camera,encoder,time,part);
      return;
    }

    const binding = grainBindings.get(node);
    let packed: import('../../grain/assets').GrainDraw | undefined;
    if (binding instanceof GrainMeshBinding) {
      let slot = this.packed.get(node);
      if (!slot) {
        slot = { tick: this.tick, instance: new GrainInstance(this.device,binding.asset,binding.part) };
        this.packed.set(node,slot);
      }
      slot.tick=this.tick;
      const pose=time?time.pose(node,binding.pose):binding.pose;
      packed=slot.instance.encode(encoder,pose?.clip??-1,pose?.tick??0,pose?.loop,binding.overrides(),pose?.blend)[0]!;
    }
    const physicsMaterial=packed?.matId ?? link?.body.matId ?? (g.hasAttribute('manner') ? 4 : 6);
    this.pickId=(link?.token??0)*64+physicsMaterial;
    const shape = packed ?? this.geometry(fragment ? node as Drawable : object, firstMaterial);
    const adjustment = !fragment && link?.adjustment;
    const original = adjustment && this.savedWorld.copy(object.matrixWorld);
    if (adjustment) object.matrixWorld.premultiply(adjustment);
    let outside=false;
    // Only cull meshes with reliable world bounds. Animated skins, motes
    // and billboards can extend beyond their original geometry.
    if (mesh && !packed && object.frustumCulled && !(object as InstancedMesh).isInstancedMesh &&
        !(object as Mesh).morphTargetInfluences?.length && !g.hasAttribute('aWay')) {
      if (!g.boundingSphere && !g.hasAttribute('aM0')) g.computeBoundingSphere();
      if(g.boundingSphere && !g.boundingSphere.isEmpty()) {
        const sphere=this.sphere.copy(g.boundingSphere).applyMatrix4(object.matrixWorld);
        sphere.radius+=g.hasAttribute('manner') ? 0.25 : 0.02;
        outside=!this.visible.intersectsSphere(sphere);
        if (castShadow && this.light) {
          const {x,z}=sphere.center;
          castShadow=x*x+z*z<=(32+sphere.radius)**2 && this.light.intersectsSphere(sphere);
        }
      }
    }
    const source='batch' in shape && shape.batch && !fragment && instanceCount<=24 &&
      shape.batch.vertices.length*instanceCount<=32768*12 ? shape.batch : undefined;
    const placement=this.instances(object, camera, firstMaterial, instanceCount, fragment?.instance, !!source);
    const instances=placement.buffer;
    if (original) object.matrixWorld.copy(original);
    const materials=Array.isArray(object.material)?object.material:undefined;
    for(let j=0;j<(materials?g.groups.length:1);j++) {
      const group=materials?g.groups[j]:undefined;
      const start=group?.start??0, length=group?.count??shape.count;
      const material:ActorMaterial|undefined=materials?materials[group?.materialIndex??0]:firstMaterial;
      if (!material?.visible) continue;
      const first = Math.max(g.drawRange.start, start, fragment?.first ?? 0);
      const end = Math.min(g.drawRange.start + g.drawRange.count, start + length, shape.count,
        fragment ? fragment.first+fragment.count : shape.count);
      if (first >= end) continue;
      if (!material.map && (material.fragmentNode || material.colorNode) && !this.nodeTextures.has(material)) {
        this.nodeTextures.set(material, textureNode(material.fragmentNode ?? material.colorNode) ?? null);
      }
      const map = this.image(encoder, material.map ?? this.nodeTextures.get(material));
      const alpha = this.image(encoder, material.alphaMap);
      const normal = this.image(encoder, material.normalMap);
      const emissive = this.image(encoder, material.emissiveMap);
      const draw=this.pool[this.draws.length]??={} as ActorDraw;
      draw.object=object; draw.material=material; draw.topology=topology;
      draw.vertex=shape.vertex; draw.integer=!!packed; draw.index=shape.index;
      draw.first=first+(packed?.first??0); draw.count=end-first;
      draw.instances=instances; draw.instanceCount=instanceCount;
      draw.map=map.view; draw.sampler=map.sampler;
      draw.alphaMap=alpha.view; draw.alphaSampler=alpha.sampler;
      draw.normalMap=normal.view; draw.normalSampler=normal.sampler;
      draw.emissiveMap=emissive.view; draw.emissiveSampler=emissive.sampler;
      draw.castShadow=castShadow; draw.shadowOnly=shadowOnly; draw.outside=outside;
      draw.batchSource=source; draw.placement=placement;
      this.draws.push(draw);
    }
  }

  private trim(before: number) {
    for (const [node, slot] of this.packed) if(slot.tick<before){slot.instance.dispose(); this.packed.delete(node);}
    for (const [key, shape] of this.shapes) if (shape.tick < before) {
      releaseShape(shape);
      this.shapes.delete(key);
    }
    for (const [key, slot] of this.transforms) if (slot.tick < before) {
      slot.buffer.destroy();
      this.transforms.delete(key);
    }
    for (const [key, item] of this.images) if (item.tick < before) {
      item.texture.destroy();
      this.images.delete(key);
    }
  }

  dispose() {
    this.trim(Infinity);
    this.plain.texture.destroy();
    this.mipPasses.clear();
    this.scratch=new Float32Array(0);this.indices=new Uint32Array(this.scratch.buffer);
    this.draws.length = this.pool.length = this.columns.length = 0;
  }
}
