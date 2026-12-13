import { BoxGeometry, BufferAttribute, BufferGeometry, Float32BufferAttribute, Matrix3, Matrix4, Vector3 } from 'thousand/scene';

type Storage = BufferAttribute['array'];
export class Int16BufferAttribute extends BufferAttribute {
  constructor(a: ArrayLike<number>, size: number, normalized = false) { super(new Int16Array(a), size, normalized); }
}

export class InterleavedBuffer {
  version = 0;
  constructor(public array: Storage, public stride: number) {}
  get count() { return this.array.length / this.stride; }
  set needsUpdate(on: boolean) { if (on) this.version++; }
}
export class InstancedInterleavedBuffer extends InterleavedBuffer {
  readonly isInstancedInterleavedBuffer = true;
  constructor(a: Storage, stride: number, readonly meshPerAttribute = 1) { super(a, stride); }
}
// BufferGeometry supplies one context to all attribute and morph clones.
// Preserve aliasing within that copy, never between it and the original.
const interleavedCopies = Symbol('interleaved copies');
type CloneContext = Record<string, unknown> & { [interleavedCopies]?: WeakMap<InterleavedBuffer, InterleavedBuffer> };
export class InterleavedBufferAttribute extends BufferAttribute {
  readonly isInterleavedBufferAttribute = true;
  constructor(readonly data: InterleavedBuffer, size: number, readonly offset: number, normalized = false) {
    super(data.array, size, normalized);
  }
  override clone(shared: CloneContext = {}): this {
    const copies = shared[interleavedCopies] ??= new WeakMap<InterleavedBuffer, InterleavedBuffer>();
    let data = copies.get(this.data);
    if (!data) {
      const array = this.data.array.slice();
      data = this.data instanceof InstancedInterleavedBuffer
        ? new InstancedInterleavedBuffer(array, this.data.stride, this.data.meshPerAttribute)
        : new InterleavedBuffer(array, this.data.stride);
      copies.set(this.data, data);
    }
    const Attribute = this.constructor as typeof InterleavedBufferAttribute;
    const copy = new Attribute(data, this.itemSize, this.offset, this.normalized) as this;
    copy.name = this.name;
    copy.usage = this.usage;
    copy.gpuType = this.gpuType;
    return copy;
  }
  override get count() { return this.data.count; }
  override getComponent(i: number, k: number) { return this.data.array[i * this.data.stride + this.offset + k]!; }
  override setComponent(i: number, k: number, x: number) { this.data.array[i * this.data.stride + this.offset + k] = x; return this; }
  override getX(i: number) { return this.getComponent(i, 0); }
  override getY(i: number) { return this.getComponent(i, 1); }
  override getZ(i: number) { return this.getComponent(i, 2); }
  override getW(i: number) { return this.getComponent(i, 3); }
}
export class InstancedBufferAttribute extends BufferAttribute {
  readonly isInstancedBufferAttribute = true;
  constructor(a: Storage, size: number, normalized = false, readonly meshPerAttribute = 1) { super(a, size, normalized); }
}
export class InstancedBufferGeometry extends BufferGeometry {
  readonly isInstancedBufferGeometry = true;
  instanceCount = Infinity;
}

declare module 'thousand/scene' {
  interface BufferGeometry {
    getAttribute(name: string): BufferAttribute;
    toNonIndexed(): BufferGeometry;
    rotateZ(angle: number): this;
    applyMatrix4(matrix: Matrix4): this;
  }
  interface BufferAttribute {
    applyMatrix4(matrix: Matrix4): this;
  }
}
const vertex = new Vector3();
BufferAttribute.prototype.applyMatrix4 = function (matrix) {
  for (let i = 0; i < this.count; ++i) {
    vertex.fromBufferAttribute(this, i).applyMatrix4(matrix);
    this.setXYZ(i, vertex.x, vertex.y, vertex.z);
  }
  this.needsUpdate = true;
  return this;
};
BufferGeometry.prototype.applyMatrix4 = function (matrix) {
  this.attributes.position?.applyMatrix4(matrix);
  const normals = this.attributes.normal;
  if (normals) {
    const normal = new Matrix3().getNormalMatrix(matrix);
    for (let i = 0; i < normals.count; ++i) {
      vertex.fromBufferAttribute(normals, i).applyNormalMatrix(normal);
      normals.setXYZ(i, vertex.x, vertex.y, vertex.z);
    }
    normals.needsUpdate = true;
  }
  if (this.boundingBox) this.computeBoundingBox();
  if (this.boundingSphere) this.computeBoundingSphere();
  return this;
};
BufferGeometry.prototype.rotateZ = function (angle) { return this.applyMatrix4(new Matrix4().makeRotationZ(angle)); };
function subset(g: BufferGeometry, indices: ArrayLike<number>) {
  const result = new BufferGeometry();
  for (const [name,a] of Object.entries(g.attributes)) {
    const dst = new Float32Array(indices.length * a.itemSize);
    for (let i = 0; i < indices.length; ++i) {
      for (let c = 0; c < a.itemSize; ++c) dst[i * a.itemSize + c] = a.getComponent(indices[i]!,c);
    }
    result.setAttribute(name, new Float32BufferAttribute(dst, a.itemSize));
  }
  for (const p of g.groups) result.addGroup(p.start, p.count, p.materialIndex);
  return result;
}
BufferGeometry.prototype.toNonIndexed = function () { return this.index ? subset(this, this.index.array) : this; };
export function mergeVertices(g: BufferGeometry, tolerance = 0.0001) {
  const seen = new Map<string, number>();
  const chosen: number[] = [], order: number[] = [];
  const attrs = Object.values(g.attributes);
  const n = g.index?.count ?? g.getAttribute('position').count;
  for (let i = 0; i < n; ++i) {
    const at = g.index?.getX(i) ?? i;
    let key = '';
    for (const attr of attrs) for (let k = 0; k < attr.itemSize; ++k)
      key += Math.round(attr.getComponent(at, k) / tolerance) + ',';
    let id = seen.get(key);
    if (id === undefined) { id = chosen.length; seen.set(key, id); chosen.push(at); }
    order.push(id);
  }
  return subset(g, chosen).setIndex(order);
}
export function mergeGeometries(gs: BufferGeometry[], groups = false) {
  if (!gs.length) return null;
  const result = new BufferGeometry(), ids: number[] = [];
  const ref = gs[0]!;
  let n = 0;
  for (const [key, a] of Object.entries(ref.attributes)) {
    const attrs = gs.map(g => g.getAttribute(key));
    if (attrs.some(t => !t || t.itemSize !== a.itemSize)) return null;
    const dst = new Float32Array(attrs.reduce((r,t) => r + t.count * t.itemSize, 0));
    let k = 0;
    for (const t of attrs) for (let i = 0; i < t.count; i++)
      for (let j = 0; j < t.itemSize; j++) dst[k++] = t.getComponent(i,j);
    result.setAttribute(key, new BufferAttribute(dst, a.itemSize));
  }
  for (const [i,g] of gs.entries()) {
    const count = g.getAttribute('position').count;
    if (groups) result.addGroup(ref.index ? ids.length : n, g.index?.count ?? count, i);
    if (g.index) for (let j = 0; j < g.index.count; j++) ids.push(n + g.index.getX(j));
    n += count;
  }
  return ids.length ? result.setIndex(ids) : result;
}
export class RoundedBoxGeometry extends BufferGeometry {
  constructor(w = 1, h = 1, d = 1, segments = 2, radius = 0.1) {
    super();
    const side = Math.max(1, segments * 2 + 1);
    const cube = new BoxGeometry(1,1,1,side,side,side).toNonIndexed();
    this.copy(cube);
    const a = this.getAttribute('position'), n = this.getAttribute('normal');
    const r = Math.min(radius,w / 2,h / 2,d / 2);
    const mid = 0.5 / side;
    for (let i = 0; i < a.count; i++) {
      const x = a.getX(i), y = a.getY(i), z = a.getZ(i);
      const edge = (v: number) => Math.sign(v) * Math.max(0, Math.abs(v) - mid);
      const normal = new Vector3(edge(x), edge(y), edge(z)).normalize();
      n.setXYZ(i,normal.x,normal.y,normal.z);
      a.setXYZ(i, Math.sign(x) * (w/2-r) + normal.x*r, Math.sign(y) * (h/2-r) + normal.y*r, Math.sign(z) * (d/2-r) + normal.z*r);
    }
    a.needsUpdate = n.needsUpdate = true;
  }
}
