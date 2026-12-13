import type { Scene, SkinnedMesh } from '../../grain/scene';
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
type Point = [number, number, number, number];

// This is a spatial index, never a replacement for the native TLAS or the actor meshes.
// Cells can have many members. Only the index is quantized, not a single scene pose.
export class IslandSeams {
  private readonly view: SeamView;
  private world?: SeamWorld;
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
    this.active = keys;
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
    const columns = new Map<number, Point[]>();
    let count = 0;
    const add = (x: number, y: number, z: number, radius: number) => {
      const key = index(x, y, z);
      if (key < 0) return;
      const col = key % (W * D);
      const entry: Point = [x, y, z, radius];
      const bin = columns.get(col);
      if (bin) bin.push(entry);
      else columns.set(col, [entry]);
      ++count;
    };
    // Only real shapes with visible counterparts can cast a contact shadow.
    for (const body of readIslandBodies()) {
      if (body.motion === 'static') continue;
      const [x, y, z] = body.position;
      const [w, h, d] = body.halfExtents;
      add(x, y - h, z, Math.min(0.94, Math.max(w, d) * 1.45));
    }
    scene.traverseVisible(node => {
      const skin = (node as SkinnedMesh).isSkinnedMesh;
      if (!skin && !node.userData['decorId']) return;
      const m = node.matrixWorld.elements;
      add(m[12]!, m[13]!, m[14]!, skin ? 0.54 : 0.34);
    });
    const keys: number[] = [];
    for (const [col, members] of columns) {
      // The top of each occupied column is the lookup key for all its exact members.
      let cell = this.tops[col]!;
      for (const [x, y, z] of members) cell = Math.max(cell, index(x, y, z));
      keys.push(cell);
    }
    keys.sort((a, b) => a - b);
    if (changed || count * 4 > this.points.length || keys.length !== this.active.length ||
        keys.some((v, i) => v !== this.active[i])) this.rebuild(keys, count);
    const buffers = this.bindings!;
    let offset = 0;
    for (const [i, k] of keys.entries()) {
      this.ranges[i * 2] = offset;
      for (const v of columns.get(k % (W * D))!) {
        const start = 4 * offset++;
        for (let lane = 0; lane < 4; ++lane) this.points[start + lane] = Math.round(v[lane]! * POS_SCALE);
      }
      this.ranges[i * 2 + 1] = offset;
    }
    this.device.queue.writeBuffer(buffers.ranges, 0, this.ranges);
    if (offset) this.device.queue.writeBuffer(buffers.contacts, 0, this.points, 0, offset * 4);
    const [x, y, z] = camera.posQ10;
    const unit = POS_SCALE * CELL;
    this.world!.frame(encoder, { origin: [x / unit, y / unit + BASE, z / unit], direction: camera.f },
      [this.view], enc => present(enc, buffers));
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
