import { Mat, Protection, material } from '../materials/table';
import { DeltaRing } from './history';
import { HourRing, HOT_TICKS } from './archive';
import { LIQUID_WORDS } from './liquid';
import { HZ, Q, positive, word } from './fixed';
import { seamStep } from '../assets/seam';

export enum S {
  X, Y, Z, VX, VY, VZ, QX, QY, QZ, QW, WX, WY, WZ, FLAGS, DAMAGE, DEFORM, PHASE, QTAIL, YAW, ANIM,
  MORPH_Q, MORPH_R, MORPH_H, MORPH_PHASE, MORPH_LEFT,
  DAMAGE_Q, DAMAGE_R, DAMAGE_H, DAMAGE_PHASE, DAMAGE_LEFT,
  PHASE_X, PHASE_Y, PHASE_Z, PHASE_GRAVITY,
  PHASE_QX, PHASE_QY, PHASE_QZ, PHASE_QW,
  RECOIL_X, RECOIL_Y, RECOIL_Z, RECOIL_VX, RECOIL_VY, RECOIL_VZ, RECOIL_H, RECOIL_LEFT,
  RECOIL_FROM_X, RECOIL_FROM_Y, RECOIL_FROM_Z, CELLS,
}

export enum F { DESTROYED = 1, DEFORMED = 2, DAMAGED = 4, DETACHED = 8 }
export type Kind = 'static' | 'dynamic' | 'kinematic' | 'fluid';

export interface Pose {
  x?: number; y?: number; z?: number;
  vx?: number; vy?: number; vz?: number;
  qx?: number; qy?: number; qz?: number; qw?: number;
  wx?: number; wy?: number; wz?: number;
  flags?: number; damage?: number; deform?: number; phase?: number;
  qtail?: number; yaw?: number; anim?: number;
  /** Interleaved Q16 height relative to the surface, vertical speed per tick. */
  cells?: Int32Array;
}
export interface EntitySpec extends Pose {
  id: string;
  kind: Kind;
  matId?: number;
  /** The authored joint, if any. Its broken/restored state lives in F.DETACHED. */
  attachedTo?: string;
  x: number; y: number; z: number;
  /** Position at the object's centre. Dimensions, linear velocity and gravity are Q16 SI. */
  radius?: number;
  halfHeight?: number;
  /** Supply both for a rectangular footprint, e.g. a building. */
  halfX?: number; halfZ?: number;
  floor?: number;
  gravity?: number;
  /** Prevent free integration between calls to drive(), e.g. when the native sim sleeps. */
  external?: boolean;
  solid?: boolean;
  cols?: number; rows?: number; cellSize?: number;
  /** Include the coupled liquid packets in this cluster's time history. */
  liquid?: boolean;
}

export interface SeamReaction {
  id: string;
  sourceId: string;
  type: 'solid' | 'fluid';
  dx: number; dy: number; dz: number;
  dvx: number; dvy: number; dvz: number;
}

export interface Centre {
  x: number; y: number; z: number;
  destroyed: boolean;
}
const fields = [
  'x','y','z','vx','vy','vz','qx','qy','qz','qw','wx','wy','wz',
  'flags','damage','deform','phase','qtail','yaw','anim',
] as const;

export class TimeEntity {
  readonly id: string;
  readonly kind: Kind;
  readonly matId: number;
  readonly attachedTo?: string;
  /** Read-only for consumers. Call world.drive() to journal changes. */
  readonly state: Int32Array;
  readonly ring: DeltaRing | HourRing;
  readonly birthTick: number;
  readonly radius: number;
  readonly halfHeight: number;
  readonly halfX: number;
  readonly halfZ: number;
  readonly box: boolean;
  private readonly contact: boolean;
  private readonly controlled: boolean;
  readonly floor: number;
  readonly gravity: number;
  readonly cols: number;
  readonly rows: number;
  readonly cellSize: number;
  readonly liquid: boolean;
  readonly liquidOffset: number;
  readonly acceleration: Int32Array;
  driven = false;
  lastTick: number;

  constructor(spec: EntitySpec, capacity: number, initialTick: number) {
    this.id = spec.id;
    this.kind = spec.kind;
    this.matId = spec.matId ?? (spec.kind === 'fluid' ? Mat.Sea : Mat.Wood);
    material(this.matId);
    if (spec.attachedTo) {
      if (spec.attachedTo === spec.id || spec.kind !== 'dynamic') throw new RangeError('Joint must connect distinct dynamic accessory');
      this.attachedTo = spec.attachedTo;
    }
    this.birthTick=this.lastTick = initialTick;
    this.cols = spec.kind === 'fluid' ? positive(spec.cols ?? 16) : 0;
    this.rows = spec.kind === 'fluid' ? positive(spec.rows ?? 16) : 0;
    this.cellSize = positive(spec.cellSize ?? (Q >> 2));
    if (this.cols * this.rows > 65536 || this.cols === 1 || this.rows === 1) {
      throw new RangeError('Fluid dimensions must be >= 2 and fit in 65536 cells');
    }
    if (spec.liquid && spec.kind !== 'fluid') throw new RangeError('Liquid packets require a fluid cluster');
    this.liquid = !!spec.liquid;
    this.liquidOffset = S.CELLS + this.cols * this.rows * 2;
    this.state = new Int32Array(this.liquidOffset + (this.liquid ? LIQUID_WORDS : 0));
    this.acceleration = spec.kind === 'fluid' ? new Int32Array(this.cols * this.rows) : EMPTY;

    this.state.fill(HZ >> 1, S.PHASE_X, S.PHASE_GRAVITY + 1);
    this.state.fill(HZ * Q, S.PHASE_QX, S.PHASE_QW + 1);
    this.radius = positive(spec.radius ?? (Q >> 2));
    this.box = spec.halfX !== undefined || spec.halfZ !== undefined;
    this.halfX = positive(spec.halfX ?? this.radius);
    this.halfZ = positive(spec.halfZ ?? this.radius);
    this.halfHeight = positive(spec.halfHeight ?? this.radius);
    this.floor = word(spec.floor ?? 0);
    this.gravity = word(spec.gravity ?? -930611);
    this.controlled = !!spec.external || !!spec.attachedTo;
    this.contact = spec.solid ?? (this.kind !== 'fluid' && !spec.attachedTo);
    this.state[S.QW] = Q;
    this.writePose(spec, true);
    this.ring = capacity > HOT_TICKS ? new HourRing(this, capacity) : new DeltaRing(this.state, capacity, integrateCurves);
  }

  get grain() { return material(this.matId); }
  get detached() { return !!(this.state[S.FLAGS]! & F.DETACHED); }
  get external() { return this.controlled && !this.detached; }
  get solid() { return this.contact || this.detached; }
  get protected() { return !!(this.grain.flags & Protection.NO_FRACTURE) || this.grain.fracture_limit === 65535; }
  get destroyed() { return !!(this.state[S.FLAGS]! & F.DESTROYED); }

  get centre(): Centre {
    const s = this.state;
    return { x:s[S.X]! + s[S.RECOIL_X]!, y:s[S.Y]! + s[S.RECOIL_Y]!, z:s[S.Z]! + s[S.RECOIL_Z]!, destroyed:this.destroyed };
  }

  writePose(pose: Pose, initialize = false) {
    const cells = pose.cells;
    if (cells && cells.length !== this.liquidOffset - S.CELLS) throw new RangeError('Fluid size mismatch');
    // Validate before changing anything, including the first component.
    for (const field of fields) if (pose[field] !== undefined) word(pose[field]!);
    for (let i = 0; i < fields.length; i++) {
      const v = pose[fields[i]!];
      if (v === undefined) continue;
      if (i === S.DAMAGE && this.protected || i === S.DEFORM && this.grain.flags & Protection.ELASTIC_CLAMP) continue;
      const value = i === S.FLAGS && this.protected ? v & ~(F.DESTROYED | F.DAMAGED) : v;
      if (initialize) this.state[i] = value;
      else this.ring.set(i, value);
    }
    if (cells) {
      if (initialize) this.state.set(cells, S.CELLS);
      else for (let i = 0; i < cells.length; i++) this.ring.set(i + S.CELLS, cells[i]!);
    }
  }
}

const EMPTY = new Int32Array(0);

// The cursor stores the derivative and current residue. No samples are stored
// inside a prescribed interval. Inverse integration folds the exact carry back.
export function integrateCurves(state: Int32Array, mask: number, reverse: boolean) {
  for (let channel = 0; channel < 2; channel++) {
    if (!(mask & (1 << channel))) continue;
    const base = channel === 0 ? S.MORPH_Q : S.DAMAGE_Q;
    const index = channel === 0 ? S.DEFORM : S.DAMAGE;
    const result = seamStep(state[base]!, state[base + 1]!, state[base + 2]!, state[base + 3]!, reverse);
    state[index] = state[index]! + result.delta;
    state[base + 3] = result.phase;
    state[base + 4] = state[base + 4]! + (reverse ? 1 : -1);
  }
}
