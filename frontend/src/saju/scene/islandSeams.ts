import type { Scene, SkinnedMesh, Object3D } from '../../grain/scene';
import { POS_SCALE, type CustomWorldSceneInput, type WorldCameraFrame } from 'thousand/eye';
import { GrainEye, SeamWorld, seamSize, type SeamView } from 'thousand/grain';
import { readIslandBodies } from './sajuPhysics';

const [W, H, D] = seamSize;
const CELL = 2;
const BASE = 8;
const WORDS = 32;
const HAND_SLOTS = 52;
const index = (x: number, y: number, z: number) => {
  const i = Math.round(x / CELL) + W / 2;
  const j = Math.round(z / CELL) + D / 2;
  const k = Math.floor(y / CELL) + BASE;
  return i < 0 || i >= W || j < 0 || j >= D || k < 0 || k >= H ? -1 : i + W * (j + D * k);
};
type Bindings = { ids: GPUBuffer; ranges: GPUBuffer; contacts: GPUBuffer; particles: GPUBuffer };
const byHeight = (a:number,b:number) => a-b;

// This is a spatial index, never a replacement for the native TLAS or the actor meshes.
// Cells can have many members. Only the index is quantized, not a single scene pose.
export class IslandSeams {
  private readonly view: SeamView;
  private readonly views: SeamView[];
  private readonly ray = { origin: [0,0,0] as [number,number,number], direction: [0,0,0] as WorldCameraFrame['f'] };
  private world?: SeamWorld;
  // A column can have several exact contacts. Keep the order of insertion
  // (bodies, then the scene traversal), even when they occupy the same cell.
  private readonly columns = new Uint32Array(W * D);
  private readonly top = new Uint32Array(W * D);
  private readonly head = new Uint32Array(W * D);
  private readonly tail = new Uint32Array(W * D);
  private next = new Uint32Array(128);
  private contact = new Int32Array(4 * 128);
  private columnCount = 0;
  private count = 0;
  private readonly keys: number[] = [];
  private present?: (encoder:GPUCommandEncoder,buffers:Bindings)=>void;
  private readonly submit = (enc:GPUCommandEncoder) => this.present!(enc,this.bindings!);

  private add(x:number, y:number, z:number, radius:number) {
    const key = index(x,y,z);
    if (key < 0) return;
    const col = key % (W*D);
    const id = ++this.count; // zero terminates a column
    if (id === this.next.length) {
      const next = new Uint32Array(id*2), contact = new Int32Array(id*8);
      next.set(this.next);
      contact.set(this.contact);
      this.next = next;
      this.contact = contact;
    }
    if (!this.head[col]) {
      this.columns[this.columnCount++] = col;
      this.head[col] = id;
      this.top[col] = this.tops[col]!;
    } else this.next[this.tail[col]!] = id;
    this.next[id] = 0;
    this.tail[col] = id;
    this.top[col] = Math.max(this.top[col]!, key);
    this.contact[4*id] = Math.round(x*POS_SCALE);
    this.contact[4*id+1] = Math.round(y*POS_SCALE);
    this.contact[4*id+2] = Math.round(z*POS_SCALE);
    this.contact[4*id+3] = Math.round(radius*POS_SCALE);
  }

  private readonly visit = (node:Object3D) => {
    const skin = (node as SkinnedMesh).isSkinnedMesh;
    if (!skin && !node.userData['decorId']) return;
    const m = node.matrixWorld.elements;
    this.add(m[12]!, m[13]!, m[14]!, skin ? 0.54 : 0.34);
  };
  private source?: CustomWorldSceneInput;
  private readonly terrain = new Set<number>();
  private readonly tops = new Uint32Array(W * D);
  private active: number[] = [];
  private bindings?: Bindings;
  private ranges = new Uint32Array(0);
  private points = new Int32Array(0);

  constructor(private readonly device: GPUDevice) {
    this.view = { eye: new GrainEye(device, W, D),
      camera: { zoom: 1, right: [1, 0, 0], up: [0, 0, -1], center: [-0.5, 0, -0.5] } };
    this.views = [this.view];
  }

  private rebuild(keys: number[], capacity: number) {
    const occupied = new Set(keys);
    const cells = [...keys, ...Array.from(this.terrain).filter(k => !occupied.has(k))];
    // During asynchronous GLB loading the first real terrain record is the
    // only reactive record. Never invoke the SDK's example scene constructor.
    const moving = Math.max(1, keys.length);
    if (!cells.length) throw Error('Island has no registered geometry');
    const particles = new Int32Array((cells.length + HAND_SLOTS) * WORDS);
    for (let i = 0; i < cells.length + HAND_SLOTS; ++i) {
      const o = i * WORDS;
      const k = cells[i];
      if (k === undefined) {
        // The SDK requires 26 inactive tracking samples per hand, outside the grid.
        particles.set([W / 2, -10000, D / 2, 6], o);
      } else {
        particles.set([k % W, Math.floor(k / (W * D)), Math.floor(k / W) % D, i < moving ? 1 : 5], o);
      }
      particles[o + 7] = 360;
      particles[o + 17] = i;
      particles[o + 28] = 1;
    }
    this.release();
    this.active = keys.slice();
    // Hand already integrates gravity, contacts and rotation at its fixed timestep.
    // Applying gravity a second time to the occupancy cells would move their shadows.
    this.world = new SeamWorld(this.device, { particles, moving }, 0);
    this.ranges = new Uint32Array(moving * 2);
    this.points = new Int32Array(4 * Math.max(64, capacity * 2));
    const storage = (label: string, size: number) => this.device.createBuffer({ label, size, usage: 0x88 });
    this.bindings = { ids: this.view.eye.ids, particles: this.world.particles,
      ranges: storage('island seam member ranges', this.ranges.byteLength),
      contacts: storage('island exact contacts', this.points.byteLength) };
  }

  frame(encoder: GPUCommandEncoder, source: CustomWorldSceneInput, scene: Scene, camera: WorldCameraFrame,
        present: (encoder: GPUCommandEncoder, buffers: Bindings) => void) {
    const changed = this.source !== source;
    if (changed) {
      this.source = source;
      this.terrain.clear();
      this.tops.fill(0);
      for (const t of source.instances) {
        const k = index(t.tx / POS_SCALE, t.ty / POS_SCALE, t.tz / POS_SCALE);
        if (k < 0) continue;
        this.terrain.add(k);
        const col = k % (W * D);
        this.tops[col] = Math.max(this.tops[col]!, k);
      }
    }
    for (let i=0;i<this.columnCount;i++) this.head[this.columns[i]!] = 0;
    this.count = this.columnCount = 0;
    const bodies = readIslandBodies();
    for (let i=0;i<bodies.length;i++) {
      const body = bodies[i]!;
      if (body.motion === 'static') continue;
      const p = body.position, h = body.halfExtents;
      this.add(p[0],p[1]-h[1],p[2],Math.min(0.94, Math.max(h[0], h[2]) * 1.45));
    }
    scene.traverseVisible(this.visit);
    let dirty = changed || this.count * 4 > this.points.length || this.columnCount !== this.active.length;
    for (let i=0;!dirty && i<this.active.length;i++) {
      const k = this.active[i]!, col = k % (W*D);
      dirty = !this.head[col] || this.top[col] !== k;
    }
    if (dirty) {
      this.keys.length = this.columnCount;
      for (let i=0;i<this.columnCount;i++) this.keys[i] = this.top[this.columns[i]!]!;
      this.rebuild(this.keys.sort(byHeight),this.count);
    }
    const buffers = this.bindings!;
    let offset = 0;
    for (let i=0;i<this.active.length;i++) {
      this.ranges[i*2] = offset;
      const col = this.active[i]! % (W*D);
      for (let id=this.head[col]!;id;id=this.next[id]!) {
        for (let lane=0;lane<4;lane++) this.points[4*offset+lane] = this.contact[4*id+lane]!;
        ++offset;
      }
      this.ranges[i*2+1] = offset;
    }
    this.device.queue.writeBuffer(buffers.ranges, 0, this.ranges);
    if (offset) this.device.queue.writeBuffer(buffers.contacts, 0, this.points, 0, offset * 4);
    const unit = POS_SCALE * CELL, origin = this.ray.origin;
    origin[0] = camera.posQ10[0] / unit;
    origin[1] = camera.posQ10[1] / unit + BASE;
    origin[2] = camera.posQ10[2] / unit;
    this.ray.direction = camera.f;
    this.present = present;
    try { this.world!.frame(encoder,this.ray,this.views,this.submit); }
    finally { this.present = undefined; }
  }

  private release() {
    this.world?.dispose();
    this.bindings?.ranges.destroy();
    this.bindings?.contacts.destroy();
  }

  dispose() {
    this.release();
    this.view.eye.dispose();
  }
}
