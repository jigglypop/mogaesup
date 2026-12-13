/** The island keeps the original Hand colliders, fixed tick and rolling contacts. */

import type { IslandRectObstacle, IslandRoamLimits } from '../../pets/flypet/islandBridge';
import { bootPhysicsWorld, resolvePhysicsBackend, type IPhysicsWorld, type PhysicsBackendKind } from '../../physics/engine';
import { ISLAND_BALL_RADIUS, ISLAND_BALL_START, ISLAND_PROPS, type IslandBallState } from './petIslandEnv';
import { yardItemMeta, type YardBodyState, type YardItemKind, type YardItemSpec } from './yardPlayground';

import { FixedStepClock } from 'thousand/switch';
import { advanceAxis, compass, contain, dampTurf, kickGain, launch, launchItem, nearBowl, SEGMENTS } from '../../grain/rewind/nativeMotion';
import { authoredWall, q16, readQ16, shoreSamples, writeQ16 } from '../../grain/rewind/bridge';
import { sortedEntries, sortedValues } from '../../grain/rewind/ordering';
import { fromQ16, S } from '../../grain/rewind';
import { IslandTimeline, timeWorld } from '../../grain/rewind/island';
const STAT_WINDOW = 300;
const ISLAND_GRAVITY_Y = -14.2;
const ZERO_VELOCITY = { x: 0, y: 0, z: 0 };

// Only require the destination methods the simulation writes. Both Eye and
// the host's animation graph can consume the same native poses.
type PositionTarget = { set(x: number, y: number, z: number): void };
type RotationTarget = {
  set(x: number, y: number, z: number, w: number): RotationTarget;
  fromArray(values: number[], offset: number): RotationTarget;
  toArray(values: number[], offset: number): void;
  normalize(): RotationTarget;
};

export interface IslandBody {
  readonly islandId: string;
  readonly id: string;
  readonly handle: number;
  readonly rawIndex: number;
  readonly kind: 'floor' | 'house' | 'shore' | 'plant' | 'log' | 'bowl' | 'pet' | 'walker' | YardItemKind;
  readonly motion: 'static' | 'dynamic' | 'kinematic';
  readonly shape: 'box' | 'sphere' | 'capsule';
  /** Local half lengths, including both hemispheres on the capsule's Y axis. */
  readonly halfExtents: readonly [number, number, number];
  readonly position: readonly [number, number, number];
  /** XYZW as submitted by Thousand-Hand. */
  readonly rotation: readonly [number, number, number, number];
}
type BodyBinding = IslandBody & {
  position: [number, number, number];
  rotation: [number, number, number, number];
};

// One CareGarden owns the current island. Retain the binding list across
// frames, but never expose a writable view of the WASM heap to the renderer.
let activeIsland: SajuIslandPhysics | null = null;
const emptyBodies: readonly IslandBody[] = [];
/** Live local poses of existing Hand colliders. Copy values when keeping history. */
export function readIslandBodies(): readonly IslandBody[] {
  return activeIsland?.readBodies() ?? emptyBodies;
}

/** Local preview input. Use the same native impulse path as the garden itself. */
export function kickIslandBody(id: string): boolean {
  if (!activeIsland) return false;
  const gain = fromQ16(kickGain());
  return id === 'island-ball' ? activeIsland.kickBall(0.8, 0.6,3.4 * gain,2.7 * gain)
    : activeIsland.kickYardItem(id, 0.8, 0.6,gain);
}

export interface SajuPhysicsSnapshot {
  readonly ready: boolean;
  readonly backend: PhysicsBackendKind;
  readonly simd128: boolean;
  readonly islandId: string;
  readonly frames: number;
  readonly totalSteps: number;
  readonly stepMeanMs: number;
  readonly stepP99Ms: number;
  readonly syncMeanMs: number;
  readonly sharedBufferReallocs: number;
  readonly bodyCount: number;
  readonly dynamicCount: number;
  readonly digest: string;
  readonly ballPose: readonly [number, number, number, number, number, number, number];
  readonly itemCount: number;
  kickBall: (dirX?: number, dirZ?: number, speed?: number, lift?: number) => boolean;
  kickAll: (strength?: number) => number;
  resetStats: () => void;
  snapshot: () => SajuPhysicsSnapshot;
}

class SphereRoll {
  x?: number;
  z?: number;
}

interface DynamicItemEntry {
  readonly id: string;
  readonly kind: YardItemKind;
  readonly movable: boolean;
  readonly restY: number;
  readonly radius: number;
  readonly handle: number;
  readonly rawIndex: number;
  readonly roll: SphereRoll | null;
  prevX: number;
  prevY: number;
  prevZ: number;
}

interface KinematicEntry {
  readonly handle: number;
  readonly y: number;
  x: number;
  z: number;
  targetX: number;
  targetZ: number;
}

// The solver derives velocity from a single tick's displacement. Split each
// render-frame move across its ticks and keep the last applied pose on zero-tick frames.
function advanceCapsule(world: IPhysicsWorld, actor: KinematicEntry, remaining: number): void {
  actor.x = fromQ16(advanceAxis(q16(actor.x),q16(actor.targetX),remaining));
  actor.z = fromQ16(advanceAxis(q16(actor.z),q16(actor.targetZ),remaining));
  world.setNextKinematicTranslation(actor.handle, { x: actor.x, y: actor.y, z: actor.z });
}

declare global {
  interface Window {
    __SAJU_PHYSICS__?: SajuPhysicsSnapshot;
  }
}

function percentile(samples: readonly number[], p: number): number {
  if (samples.length === 0) return 0;
  const sorted = [...samples].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)));
  return sorted[idx] ?? 0;
}

function mean(samples: readonly number[]): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i += 1) sum += samples[i]!;
  return sum / samples.length;
}

export class SajuIslandPhysics {
  readonly islandId: string;
  readonly backend: PhysicsBackendKind;
  private world: IPhysicsWorld | null = null;
  private simd128 = false;
  private disposed = false;
  private ready = false;
  private readonly clock = new FixedStepClock();
  private lastStepFrameTime = -1;
  private timeline?: IslandTimeline;

  private ballHandle = -1;
  private ballRawIndex = -1;
  private readonly ballRoll = new SphereRoll();
  private ballPrevX = ISLAND_BALL_START[0];
  private ballPrevY = ISLAND_BALL_RADIUS;
  private ballPrevZ = ISLAND_BALL_START[1];

  private bowlHandle = -1;
  private bowlPos: [number, number];
  private readonly houseRects: readonly IslandRectObstacle[];
  private readonly plantSpot: readonly [number, number];
  private shore: Int32Array;
  private wallInputs: number[];
  private wallMargin: number;
  private margin: number;

  private readonly itemEntries = new Map<string, DynamicItemEntry>();
  private pendingItems: readonly YardItemSpec[] = [];
  private readonly petKinematics = new Map<string, KinematicEntry>();
  private walkerKinematic: KinematicEntry | null = null;

  private sharedView: Float32Array | null = null;
  private readonly bindings: BodyBinding[] = [];
  private readonly bodyPose: [number, number, number, number, number, number, number] = [0, 0, 0, 0, 0, 0, 1];
  private staticBodyCount = 0;
  private frames = 0;
  private totalSteps = 0;
  private readonly stepSamples: number[] = [];
  private readonly syncSamples: number[] = [];
  private readonly ballPoseCache: [number, number, number, number, number, number, number] = [
    ISLAND_BALL_START[0],
    ISLAND_BALL_RADIUS,
    ISLAND_BALL_START[1],
    0,
    0,
    0,
    1,
  ];
  private lastDigest = '0x0';

  constructor(options: {
    islandId: string;
    houseRects: readonly IslandRectObstacle[];
    roamLimits: IslandRoamLimits;
    plantSpot: readonly [number, number];
    bowlPos: readonly [number, number];
    initialItems: readonly YardItemSpec[];
    initialBall?: IslandBallState;
  }) {
    this.islandId = options.islandId;
    this.backend = resolvePhysicsBackend();
    this.houseRects = options.houseRects;
    const samples = shoreSamples(options.roamLimits);
    this.shore = Int32Array.from(samples,q16);
    this.wallInputs = samples;
    this.wallMargin = options.roamLimits.shoreMargin;
    this.margin = q16(options.roamLimits.shoreMargin);
    this.plantSpot = options.plantSpot;
    this.bowlPos = [options.bowlPos[0], options.bowlPos[1]];
    this.pendingItems = options.initialItems;
    if (options.initialBall) {
      this.ballPrevX = options.initialBall.x;
      this.ballPrevY = Math.max(ISLAND_BALL_RADIUS, options.initialBall.y);
      this.ballPrevZ = options.initialBall.z;
    }
    this.publishGlobalSnapshot();
    void this.boot();
  }

  private async boot(): Promise<void> {
    if (typeof window === 'undefined' || typeof WebAssembly === 'undefined') return;
    try {
      const booted = await bootPhysicsWorld(this.backend, { x: 0, y: ISLAND_GRAVITY_Y, z: 0 });
      if (this.disposed) {
        booted.world.free();
        return;
      }
      this.world = booted.world;
      this.simd128 = booted.simd128;
      // Reserve fixed capacity & disable infinite history ledger so SharedRenderBuffer never reallocates
      this.world.reserveRuntime(160, 0);
      this.world.setRecordHistory(false);

      this.buildStaticIsland(this.world);
      this.createBallBody(this.world);
      this.syncYardItems(this.pendingItems);
      if (booted.cceAdapter) {
        this.timeline = new IslandTimeline(booted.cceAdapter, (body, s) => this.restoreMotionCaches(body, s));
        for (const body of this.bindings) this.timeline.attach(body);
      }
      this.ready = true;
      activeIsland = this;
      this.publishGlobalSnapshot();
    } catch {
      // Headless jsdom/test environments without WASM asset serving stay gracefully on fallback kinematics
      this.ready = false;
    }
  }

  // Rebase roll damping, finite differences and kinematic targets on the restored
  // pose. The next forward frame must not derive an impulse from an abandoned future.
  private restoreMotionCaches(body: IslandBody, state: Int32Array): void {
    const x = fromQ16(state[S.X]!);
    const y = fromQ16(state[S.Y]!);
    const z = fromQ16(state[S.Z]!);
    if (body.handle === this.ballHandle) {
      this.ballRoll.x = this.ballPrevX = x;
      this.ballPrevY = y;
      this.ballRoll.z = this.ballPrevZ = z;
    }
    const prop = this.itemEntries.get(body.id);
    if (prop) {
      prop.prevX = x; prop.prevY = y; prop.prevZ = z;
      if (prop.roll) { prop.roll.x = x; prop.roll.z = z; }
    }
    const actor = body.kind === 'walker' ? this.walkerKinematic : this.petKinematics.get(body.id);
    if (actor) {
      actor.x = actor.targetX = x;
      actor.z = actor.targetZ = z;
    }
  }

  // Register the solver's own creations. Never create a second body or infer
  // collider dimensions from visual bounds.
  private bindBody(
    world: IPhysicsWorld,
    handle: number,
    id: string,
    kind: IslandBody['kind'],
    motion: IslandBody['motion'],
    shape: IslandBody['shape'],
    halfExtents: IslandBody['halfExtents'],
  ): number {
    const { pos, rot } = world.getBodyPose(handle);
    this.bindings.push({
      islandId: this.islandId, id, handle, rawIndex: world.getRawBodyIndex(handle),
      kind, motion, shape, halfExtents, position: [pos.x, pos.y, pos.z], rotation: [rot.x, rot.y, rot.z, rot.w],
    });
    this.timeline?.attach(this.bindings[this.bindings.length - 1]!);
    return handle;
  }

  private addStaticBox(world: IPhysicsWorld, id: string, kind: IslandBody['kind'], ...args: Parameters<IPhysicsWorld['addStaticBox']>) {
    const { x, y, z } = args[1];
    return this.bindBody(world, world.addStaticBox(...args), id, kind, 'static', 'box', [x, y, z]);
  }

  private addBox(world: IPhysicsWorld, id: string, kind: YardItemKind, ...args: Parameters<IPhysicsWorld['addDynamicBox']>) {
    const { x, y, z } = args[1];
    return this.bindBody(world, world.addDynamicBox(...args), id, kind, 'dynamic', 'box', [x, y, z]);
  }

  private addSphere(world: IPhysicsWorld, id: string, kind: YardItemKind, ...args: Parameters<IPhysicsWorld['addDynamicSphere']>) {
    const r = args[1];
    return this.bindBody(world, world.addDynamicSphere(...args), id, kind, 'dynamic', 'sphere', [r, r, r]);
  }

  private addCapsule(world: IPhysicsWorld, id: string, kind: 'pet' | 'walker', ...args: Parameters<IPhysicsWorld['addKinematicCapsule']>) {
    const [, halfHeight, r] = args;
    return this.bindBody(world, world.addKinematicCapsule(...args), id, kind, 'kinematic', 'capsule', [r, halfHeight + r, r]);
  }

  private removeBody(world: IPhysicsWorld, handle: number): void {
    world.removeBody(handle);
    const index = this.bindings.findIndex(b => b.handle === handle);
    if (index >= 0) {
      this.timeline?.detach(this.bindings[index]!.id);
      this.bindings.splice(index, 1);
    }
  }

  readBodies(): readonly IslandBody[] {
    if (!this.isReady()) return emptyBodies;
    const pose = this.bodyPose;
    for (const body of this.bindings) {
      if (body.motion === 'static' && body.handle !== this.bowlHandle) continue;
      if (this.readPoseRaw(body.handle, body.rawIndex, pose)) {
        body.position[0] = pose[0]; body.position[1] = pose[1]; body.position[2] = pose[2];
        body.rotation[0] = pose[3]; body.rotation[1] = pose[4]; body.rotation[2] = pose[5]; body.rotation[3] = pose[6];
      }
    }
    return this.bindings;
  }

  private buildStaticIsland(world: IPhysicsWorld): void {
    let statics = 0;

    // 1. Flat island turf floor plane (top surface at y = 0)
    this.addStaticBox(world, 'floor', 'floor', { x: 0, y: -0.5, z: 0 }, { x: 42, y: 0.5, z: 42 }, 0.62, 0.35);
    statics += 1;

    // 2. Main house plinth & walls from exact HOUSE_RECTS footprints
    for (const [index, r] of this.houseRects.entries()) {
      const cx = (r.minX + r.maxX) * 0.5;
      const cz = (r.minZ + r.maxZ) * 0.5;
      const hx = Math.max(0.2, (r.maxX - r.minX) * 0.5);
      const hz = Math.max(0.2, (r.maxZ - r.minZ) * 0.5);
      this.addStaticBox(world, 'house:' + index, 'house', { x: cx, y: 1.4, z: cz }, { x: hx, y: 1.4, z: hz }, 0.45, 0.58);
      statics += 1;
    }

    // 3. Curved island shoreline containment ring (24 oriented static wall segments)
    for (let i = 0; i < SEGMENTS; i++) {
      const segment = authoredWall(i,this.wallInputs[i]!,this.wallMargin);
      this.addStaticBox(
        world, 'shore:' + i, 'shore',
        { x: segment.x, y: 1.5, z: segment.z },
        { x: 0.55, y: 1.5, z: segment.halfChord },
        0.35,
        0.62,
        { x: 0, y: segment.qy, z: 0, w: segment.qw },
      );
      statics += 1;
    }

    // 4. Plant pot static collider
    this.addStaticBox(world, 'plant', 'plant', { x: this.plantSpot[0], y: 0.36, z: this.plantSpot[1] }, { x: 0.34, y: 0.36, z: 0.34 }, 0.55, 0.4);
    statics += 1;

    // 5. Mossy meadow log static collider (`ISLAND_PROPS[2]`)
    const logProp = ISLAND_PROPS[2];
    if (logProp) {
      this.addStaticBox(world, logProp.id, 'log', { x: logProp.x, y: 0.14, z: logProp.z }, { x: 0.36, y: 0.14, z: 0.16 }, 0.6, 0.35);
      statics += 1;
    }

    // 6. Food bowl static collider
    this.bowlHandle = this.addStaticBox(
      world, 'bowl', 'bowl',
      { x: this.bowlPos[0], y: 0.08, z: this.bowlPos[1] },
      { x: 0.16, y: 0.08, z: 0.16 },
      0.55,
      0.35,
    );
    statics += 1;

    this.staticBodyCount = statics;
  }

  private createBallBody(world: IPhysicsWorld): void {
    const handle = this.addSphere(
      world, 'island-ball', 'ball',
      { x: this.ballPrevX, y: Math.max(ISLAND_BALL_RADIUS + 0.01, this.ballPrevY), z: this.ballPrevZ },
      ISLAND_BALL_RADIUS,
      0.75,
      { x: 0, y: 0, z: 0 },
      0.48,
      0.58,
    );
    this.ballHandle = handle;
    this.ballRawIndex = world.getRawBodyIndex(handle);
  }

  isReady(): boolean {
    return this.ready && this.world !== null && !this.disposed;
  }

  updateRoamLimits(limits: IslandRoamLimits): void {
    const samples = shoreSamples(limits);
    this.shore = Int32Array.from(samples,q16);
    this.wallInputs = samples;
    this.wallMargin = limits.shoreMargin;
    this.margin = q16(limits.shoreMargin);
  }

  updateBowlPosition(bowlPos: readonly [number, number]): void {
    if (nearBowl(q16(bowlPos[0])-q16(this.bowlPos[0]),q16(bowlPos[1])-q16(this.bowlPos[1]))) return;
    this.bowlPos = [bowlPos[0], bowlPos[1]];
    if (this.world && this.bowlHandle >= 0) {
      this.world.setTranslation(this.bowlHandle, { x: bowlPos[0], y: 0.08, z: bowlPos[1] });
    }
  }

  syncYardItems(items: readonly YardItemSpec[], existingBodies?: ReadonlyMap<string, YardBodyState>): void {
    this.pendingItems = items;
    const world = this.world;
    if (!world || this.disposed) return;

    const validIds = new Set<string>();
    for (const spec of items) validIds.add(spec.id);

    for (const [id, entry] of sortedEntries(this.itemEntries)) {
      if (!validIds.has(id)) {
        this.removeBody(world, entry.handle);
        this.itemEntries.delete(id);
      }
    }

    for (const spec of items) {
      if (this.itemEntries.has(spec.id)) continue;
      // Soft decorative ground items (`grass`, `cushion`) are pass-through zones, not solid colliders
      if (spec.kind === 'grass' || spec.kind === 'cushion') continue;

      const meta = yardItemMeta(spec.kind);
      const live = existingBodies?.get(spec.id);
      const x = live?.x ?? spec.x;
      const z = live?.z ?? spec.z;
      const y = Math.max(meta.restY, live?.y ?? meta.restY);
      let handle = -1;

      if (spec.kind === 'jangdok') {
        handle = this.addStaticBox(world, spec.id, spec.kind, { x, y: 0.34, z }, { x: 0.3, y: 0.34, z: 0.3 }, 0.6, 0.45);
      } else if (spec.kind === 'ball') {
        handle = this.addSphere(world, spec.id, spec.kind, { x, y: y + 0.01, z }, 0.16, 0.85, { x: 0, y: 0, z: 0 }, 0.46, 0.62);
      } else if (spec.kind === 'apple') {
        handle = this.addSphere(world, spec.id, spec.kind, { x, y: y + 0.01, z }, 0.13, 0.45, { x: 0, y: 0, z: 0 }, 0.54, 0.44);
      } else if (spec.kind === 'toy') {
        handle = this.addBox(
          world, spec.id, spec.kind,
          { x, y: Math.max(0.06, y) + 0.01, z },
          { x: 0.16, y: 0.055, z: 0.085 },
          0.55,
          { x: 0, y: 0, z: 0 },
          0.58,
          0.44,
          false,
        );
      } else if (spec.kind === 'box') {
        handle = this.addBox(
          world, spec.id, spec.kind,
          { x, y: Math.max(0.21, y) + 0.01, z },
          { x: 0.21, y: 0.21, z: 0.21 },
          1.5,
          { x: 0, y: 0, z: 0 },
          0.72,
          0.26,
          false,
        );
      }

      if (handle >= 0) {
        this.itemEntries.set(spec.id, {
          id: spec.id,
          kind: spec.kind,
          movable: meta.movable,
          restY: meta.restY,
          radius: meta.radius,
          handle,
          rawIndex: world.getRawBodyIndex(handle),
          roll: spec.kind === 'ball' || spec.kind === 'apple' ? new SphereRoll() : null,
          prevX: x,
          prevY: y,
          prevZ: z,
        });
      }
    }
  }

  /** Update kinematic capsule colliders for roaming pets & the player walker so they physically bump props. */
  syncActorKinematics(
    petPositions: ReadonlyMap<string, readonly [number, number]>,
    walkerAt: readonly [number, number, number] | null,
  ): void {
    const world = this.world;
    if (!world || !this.ready || this.disposed) return;

    // A global seek owns both the native handles and their restored targets.
    if (this === activeIsland && timeWorld.globalHeld) return;

    // 1. Roaming pet capsules
    for (const [petKey, pos] of sortedEntries(petPositions)) {
      const existing = this.petKinematics.get(petKey);
      if (!existing) {
        const handle = this.addCapsule(world, petKey, 'pet', { x: pos[0], y: 0.28, z: pos[1] }, 0.14, 0.24);
        this.petKinematics.set(petKey, { handle, x: pos[0], y: 0.28, z: pos[1], targetX: pos[0], targetZ: pos[1] });
      } else {
        existing.targetX = pos[0];
        existing.targetZ = pos[1];
      }
    }
    for (const [petKey, entry] of sortedEntries(this.petKinematics)) {
      if (!petPositions.has(petKey)) {
        this.removeBody(world, entry.handle);
        this.petKinematics.delete(petKey);
      }
    }

    // 2. Player guardian walker capsule
    if (walkerAt) {
      if (!this.walkerKinematic) {
        const handle = this.addCapsule(world, 'walker', 'walker', { x: walkerAt[0], y: 0.36, z: walkerAt[2] }, 0.2, 0.28);
        this.walkerKinematic = { handle, x: walkerAt[0], y: 0.36, z: walkerAt[2], targetX: walkerAt[0], targetZ: walkerAt[2] };
      } else {
        this.walkerKinematic.targetX = walkerAt[0];
        this.walkerKinematic.targetZ = walkerAt[2];
      }
    } else if (this.walkerKinematic) {
      this.removeBody(world, this.walkerKinematic.handle);
      this.walkerKinematic = null;
    }
  }

  /** Advance the unified physics world at fixed 60 Hz, guarded to run at most once per animation frame. */
  stepFrame(elapsedSec: number, frameDeltaSec: number): boolean {
    const world = this.world;
    if (!world || !this.ready || this.disposed) return false;
    if (this === activeIsland && timeWorld.globalHeld) return true;
    if (this.lastStepFrameTime === elapsedSec) return true;
    this.lastStepFrameTime = elapsedSec;

    const substeps = this.clock.advance(frameDeltaSec);
    const t0 = performance.now();
    for (let i = 0; i < substeps; i++) {
      for (const pet of sortedValues(this.petKinematics)) advanceCapsule(world, pet, substeps - i);
      if (this.walkerKinematic) advanceCapsule(world, this.walkerKinematic, substeps - i);
      this.timeline?.prepareHand();
      this.applyTurfRollingDamping(world);
      world.step();
      this.sharedView = world.syncSharedRenderBuffer();
      this.enforceIslandBounds(world);
      this.timeline?.step();
      this.totalSteps += 1;
    }
    const stepMs = performance.now() - t0;

    const s0 = performance.now();
    this.sharedView = world.syncSharedRenderBuffer();
    const syncMs = performance.now() - s0;

    this.frames += 1;
    if (substeps > 0) {
      this.stepSamples.push(stepMs / substeps);
      if (this.stepSamples.length > STAT_WINDOW) this.stepSamples.shift();
    }
    this.syncSamples.push(syncMs);
    if (this.syncSamples.length > STAT_WINDOW) this.syncSamples.shift();

    if (this.frames % 10 === 0 || this.frames <= 5) {
      this.lastDigest = `0x${world.stateDigest().toString(16)}`;
      this.publishGlobalSnapshot();
    }
    return true;
  }

  /**
   * Apply subtle turf rolling drag so balls, apples, toys, and boxes decelerate naturally on grass
   * and come to a clean stop without altering active collisions or waking sleeping bodies.
   */
  private applyTurfRollingDamping(world: IPhysicsWorld): void {
    this.dampDynamicHandle(world, this.ballHandle, this.ballRawIndex, ISLAND_BALL_RADIUS, 63963, true);
    for (const entry of sortedValues(this.itemEntries)) {
      if (!entry.movable) continue;
      const groundFactor = entry.kind === 'box' ? 63439 : entry.kind === 'toy' ? 63701 : entry.kind === 'apple' ? 64094 : 64356;
      this.dampDynamicHandle(world, entry.handle, entry.rawIndex, entry.restY, groundFactor, entry.kind === 'ball');
    }
  }

  private dampDynamicHandle(
    world: IPhysicsWorld,
    handle: number,
    rawIndex: number,
    restY: number,
    groundFactor: number,
    ball: boolean,
  ): void {
    if (handle < 0) return;
    const v = world.getLinearVelocity(handle);
    let py: number;
    const view = this.sharedView;
    if (view && rawIndex >= 0 && rawIndex * 8 + 1 < view.length) {
      py = view[rawIndex * 8 + 1]!;
    } else {
      py = world.getBodyPose(handle).pos.y;
    }
    const result = dampTurf(readQ16(v),q16(py),q16(restY),groundFactor,ball);
    if (!result) return;
    world.setLinearVelocity(handle,writeQ16(result.linear));
    if (result.stop) world.setAngularVelocity(handle,ZERO_VELOCITY);
  }

  /** Safety containment keeping dynamic objects strictly inside the curved island shoreline & above ground. */
  private enforceIslandBounds(world: IPhysicsWorld): void {
    this.clampDynamicHandle(world, this.ballHandle, this.ballRawIndex, ISLAND_BALL_RADIUS, this.ballRoll);
    for (const entry of sortedValues(this.itemEntries)) {
      if (entry.movable) this.clampDynamicHandle(world, entry.handle, entry.rawIndex, entry.restY, entry.roll);
    }
  }

  private clampDynamicHandle(world: IPhysicsWorld, handle: number, rawIndex: number, restY: number, roll: SphereRoll | null): void {
    if (handle < 0) return;
    let px: number;
    let py: number;
    let pz: number;
    const view = this.sharedView;
    if (view && rawIndex >= 0 && rawIndex * 8 + 2 < view.length) {
      const off = rawIndex * 8;
      px = view[off]!;
      py = view[off + 1]!;
      pz = view[off + 2]!;
    } else {
      const pose = world.getBodyPose(handle);
      px = pose.pos.x;
      py = pose.pos.y;
      pz = pose.pos.z;
    }
    const bound = contain(readQ16({x:px,y:py,z:pz}),readQ16(world.getLinearVelocity(handle)),q16(restY),
      roll ? {x:q16(roll.x ?? px),z:q16(roll.z ?? pz)} : null,this.shore,this.margin);
    if (bound.linear) world.setLinearVelocity(handle,writeQ16(bound.linear));
    if (bound.stop) world.setAngularVelocity(handle,ZERO_VELOCITY);
    if (bound.moved) world.setTranslation(handle,writeQ16(bound));
    if (roll) {
      roll.x = fromQ16(bound.x);
      roll.z = fromQ16(bound.z);
    }
  }

  /** Read the Hand render buffer, falling back to the current pose before the first tick. */
  private readPoseRaw(
    handle: number,
    rawIndex: number,
    out: [number, number, number, number, number, number, number],
  ): boolean {
    const world = this.world;
    if (!world || handle < 0) return false;
    const view = this.sharedView;
    if (view && rawIndex >= 0) {
      const off = rawIndex * 8;
      if (off + 6 < view.length) {
        out[0] = view[off]!;
        out[1] = view[off + 1]!;
        out[2] = view[off + 2]!;
        out[3] = view[off + 3]!;
        out[4] = view[off + 4]!;
        out[5] = view[off + 5]!;
        out[6] = view[off + 6]!;
        return true;
      }
    }
    const pose = world.getBodyPose(handle);
    out[0] = pose.pos.x;
    out[1] = pose.pos.y;
    out[2] = pose.pos.z;
    out[3] = pose.rot.x;
    out[4] = pose.rot.y;
    out[5] = pose.rot.z;
    out[6] = pose.rot.w;
    return true;
  }

  /** Sync the island ball's position & 3D quaternion AND keep `ballState` updated for `gear-cortex` AI. */
  syncBallToScene(ballState: IslandBallState, posTarget: PositionTarget, quatTarget: RotationTarget, _elapsed: number): boolean {
    if (!this.isReady() || this.ballHandle < 0) return false;
    if (!this.readPoseRaw(this.ballHandle, this.ballRawIndex, this.ballPoseCache)) return false;

    const [px, py, pz] = this.ballPoseCache;
    posTarget.set(px, py, pz);
    // Friction spins the rigid body on contact. Read its actual orientation,
    // including airborne spin and changes of axis after an impact.
    quatTarget.fromArray(this.ballPoseCache, 3).normalize();
    quatTarget.toArray(this.ballPoseCache, 3);
    const v = this.world!.getLinearVelocity(this.ballHandle);
    ballState.vx = v.x;
    ballState.vy = v.y;
    ballState.vz = v.z;
    ballState.x = px;
    ballState.y = py;
    ballState.z = pz;
    this.ballPrevX = px;
    this.ballPrevY = py;
    this.ballPrevZ = pz;
    return true;
  }

  private readonly tmpItemPose: [number, number, number, number, number, number, number] = [0, 0, 0, 0, 0, 0, 1];

  /** Sync one movable yard prop's 3D pose & quaternion from the physics engine (returns false for pass-through items). */
  syncYardItemToScene(
    id: string,
    bodyState: YardBodyState,
    posTarget: PositionTarget,
    quatTarget: RotationTarget,
    _elapsed: number,
  ): boolean {
    if (!this.isReady()) return false;
    const entry = this.itemEntries.get(id);
    if (!entry || !entry.movable) return false;
    if (!this.readPoseRaw(entry.handle, entry.rawIndex, this.tmpItemPose)) return false;

    const [px, py, pz, qx, qy, qz, qw] = this.tmpItemPose;
    posTarget.set(px, py, pz);
    quatTarget.set(qx, qy, qz, qw).normalize();

    const velocity = this.world!.getLinearVelocity(entry.handle);
    bodyState.vx = velocity.x;
    bodyState.vy = velocity.y;
    bodyState.vz = velocity.z;
    bodyState.x = px;
    bodyState.y = py;
    bodyState.z = pz;
    entry.prevX = px;
    entry.prevY = py;
    entry.prevZ = pz;
    return true;
  }

  /** Apply a kick to the dynamic sphere. Contact friction supplies angular momentum on landing. */
  kickBall(dirX: number, dirZ: number, speed = 3.4, lift = 2.7): boolean {
    const world = this.world;
    if (!world || !this.ready || this.ballHandle < 0) return false;
    if (this === activeIsland && (timeWorld.globalHeld || timeWorld.held === 'island-ball' || timeWorld.get('island-ball')?.destroyed)) return false;
    const current = world.getLinearVelocity(this.ballHandle);
    const {linear} = launch(q16(dirX),q16(dirZ),q16(current.y),q16(speed),q16(lift));
    world.wakeBody(this.ballHandle);
    world.setLinearVelocity(this.ballHandle,writeQ16(linear));
    world.setAngularVelocity(this.ballHandle, ZERO_VELOCITY);
    return true;
  }

  /** Apply a real 3D push/tumble impulse to any movable placed yard prop (`ball`, `apple`, `toy`, `box`). */
  kickYardItem(id: string, dirX: number, dirZ: number, strength = 1.0): boolean {
    const world = this.world;
    if (!world || !this.ready) return false;
    if (this === activeIsland && (timeWorld.globalHeld || timeWorld.held === id || timeWorld.get(id)?.destroyed)) return false;
    const entry = this.itemEntries.get(id);
    if (!entry || !entry.movable) return false;

    const current = world.getLinearVelocity(entry.handle);
    const {linear,angular} = launchItem(entry.kind,q16(dirX),q16(dirZ),q16(current.y),q16(strength));
    world.wakeBody(entry.handle);
    world.setLinearVelocity(entry.handle,writeQ16(linear));
    world.setAngularVelocity(entry.handle,writeQ16(angular));
    return true;
  }

  private getSnapshot(): SajuPhysicsSnapshot {
    let dynamicCount = this.ballHandle >= 0 ? 1 : 0;
    for (const e of sortedValues(this.itemEntries)) {
      if (e.movable) dynamicCount += 1;
    }
    const bodyCount =
      this.staticBodyCount +
      (this.ballHandle >= 0 ? 1 : 0) +
      this.itemEntries.size +
      this.petKinematics.size +
      (this.walkerKinematic ? 1 : 0);

    return {
      ready: this.ready,
      backend: this.backend,
      simd128: this.simd128,
      islandId: this.islandId,
      frames: this.frames,
      totalSteps: this.totalSteps,
      stepMeanMs: Number(mean(this.stepSamples).toFixed(4)),
      stepP99Ms: Number(percentile(this.stepSamples, 0.99).toFixed(4)),
      syncMeanMs: Number(mean(this.syncSamples).toFixed(4)),
      sharedBufferReallocs: this.world?.sharedBufferReallocs() ?? 0,
      bodyCount,
      dynamicCount,
      digest: this.lastDigest,
      ballPose: [...this.ballPoseCache] as const,
      itemCount: this.itemEntries.size,
      kickBall: (dirX = 0.8, dirZ = 0.6, speed = 3.8, lift = 2.9) => this.kickBall(dirX, dirZ, speed, lift),
      kickAll: (strength = 1.15) => {
        let kicked = this.kickBall(0.82, 0.57, 3.8 * strength, 2.9 * strength) ? 1 : 0;
        let idx = 0;
        for (const entry of sortedValues(this.itemEntries)) {
          if (!entry.movable) continue;
          const dir=compass(idx*11+4);
          if (this.kickYardItem(entry.id, fromQ16(dir.x), fromQ16(dir.z), strength)) kicked += 1;
          idx += 1;
        }
        return kicked;
      },
      resetStats: () => {
        this.frames = 0;
        this.clock.reset();
        this.totalSteps = 0;
        this.stepSamples.length = 0;
        this.syncSamples.length = 0;
      },
      snapshot: () => {
        if (this.world && this.ready) {
          this.lastDigest = `0x${this.world.stateDigest().toString(16)}`;
        }
        return this.getSnapshot();
      },
    };
  }

  private publishGlobalSnapshot(): void {
    if (typeof window === 'undefined') return;
    window.__SAJU_PHYSICS__ = this.getSnapshot();
  }

  dispose(): void {
    if (activeIsland === this) activeIsland = null;
    this.timeline?.dispose();
    this.bindings.length = 0;
    this.disposed = true;
    this.ready = false;
    if (this.world) {
      this.world.free();
      this.world = null;
    }
    this.sharedView = null;
    this.itemEntries.clear();
    this.petKinematics.clear();
    this.walkerKinematic = null;
  }
}
