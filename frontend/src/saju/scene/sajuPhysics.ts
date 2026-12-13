/**
 * Unified 3D rigid-body physics controller for `/@username` (`SajuPage` -> `CareGarden`).
 *
 * Runs on `CCE-Physics` (`thousand/hand`, Zero-FPU SIMD128 + Ch39 Cayley integer rotor +
 * Zero-Copy `SharedRenderBuffer`) by default (`?physics=cce`), and switches seamlessly to
 * `@dimforge/rapier3d-compat` when `?physics=rapier` is requested for live A/B comparison.
 */

import type { Quaternion, Vector3 } from 'three';

import type { IslandRectObstacle, IslandRoamLimits } from '../../pets/flypet/islandBridge';
import { bootPhysicsWorld, resolvePhysicsBackend, type IPhysicsWorld, type PhysicsBackendKind } from '../../physics/engine';
import { ISLAND_BALL_RADIUS, ISLAND_BALL_START, ISLAND_PROPS, type IslandBallState } from './petIslandEnv';
import { yardItemMeta, type YardBodyState, type YardItemKind, type YardItemSpec } from './yardPlayground';

import { FixedStepClock } from 'thousand/switch';
const SHORE_SEGMENTS = 24;
const STAT_WINDOW = 300;
const ISLAND_GRAVITY_Y = -14.2;
const REST_SPEED_SQ = 0.03 ** 2;
// Turf resistance (m/s²) takes a finite amount of speed off a rolling ball.
// Multiplicative drag alone can round back to the same fixed-point speed forever.
const BALL_ROLL_DECEL = 0.42;
const ZERO_VELOCITY = { x: 0, y: 0, z: 0 };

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
  x = Number.NaN;
  z = Number.NaN;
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
  actor.x += (actor.targetX - actor.x) / remaining;
  actor.z += (actor.targetZ - actor.z) / remaining;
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
  private roamLimits: IslandRoamLimits;

  private readonly itemEntries = new Map<string, DynamicItemEntry>();
  private pendingItems: readonly YardItemSpec[] = [];
  private readonly petKinematics = new Map<string, KinematicEntry>();
  private walkerKinematic: KinematicEntry | null = null;

  private sharedView: Float32Array | null = null;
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
    this.roamLimits = options.roamLimits;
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
      this.ready = true;
      this.publishGlobalSnapshot();
    } catch {
      // Headless jsdom/test environments without WASM asset serving stay gracefully on fallback kinematics
      this.ready = false;
    }
  }

  private buildStaticIsland(world: IPhysicsWorld): void {
    let statics = 0;

    // 1. Flat island turf floor plane (top surface at y = 0)
    world.addStaticBox({ x: 0, y: -0.5, z: 0 }, { x: 42, y: 0.5, z: 42 }, 0.62, 0.35);
    statics += 1;

    // 2. Main house plinth & walls from exact HOUSE_RECTS footprints
    for (const r of this.houseRects) {
      const cx = (r.minX + r.maxX) * 0.5;
      const cz = (r.minZ + r.maxZ) * 0.5;
      const hx = Math.max(0.2, (r.maxX - r.minX) * 0.5);
      const hz = Math.max(0.2, (r.maxZ - r.minZ) * 0.5);
      world.addStaticBox({ x: cx, y: 1.4, z: cz }, { x: hx, y: 1.4, z: hz }, 0.45, 0.58);
      statics += 1;
    }

    // 3. Curved island shoreline containment ring (24 oriented static wall segments)
    const wallHalfThick = 0.55;
    const halfAngle = Math.PI / SHORE_SEGMENTS;
    const sinHalf = Math.sin(halfAngle);
    for (let i = 0; i < SHORE_SEGMENTS; i += 1) {
      const bearing = (i / SHORE_SEGMENTS) * Math.PI * 2;
      const shoreR = Math.max(3.6, this.roamLimits.shoreRadiusAt(bearing) - Math.max(2.0, this.roamLimits.shoreMargin));
      const wallCenterR = shoreR + wallHalfThick;
      const cx = Math.cos(bearing) * wallCenterR;
      const cz = Math.sin(bearing) * wallCenterR;
      const halfChord = shoreR * sinHalf + 0.48;
      // Rotate local +X outward along (cos(bearing), 0, sin(bearing)): yaw = -bearing around +Y
      const halfYaw = -bearing * 0.5;
      world.addStaticBox(
        { x: cx, y: 1.5, z: cz },
        { x: wallHalfThick, y: 1.5, z: halfChord },
        0.35,
        0.62,
        { x: 0, y: Math.sin(halfYaw), z: 0, w: Math.cos(halfYaw) },
      );
      statics += 1;
    }

    // 4. Plant pot static collider
    world.addStaticBox({ x: this.plantSpot[0], y: 0.36, z: this.plantSpot[1] }, { x: 0.34, y: 0.36, z: 0.34 }, 0.55, 0.4);
    statics += 1;

    // 5. Mossy meadow log static collider (`ISLAND_PROPS[2]`)
    const logProp = ISLAND_PROPS[2];
    if (logProp) {
      world.addStaticBox({ x: logProp.x, y: 0.14, z: logProp.z }, { x: 0.36, y: 0.14, z: 0.16 }, 0.6, 0.35);
      statics += 1;
    }

    // 6. Food bowl static collider
    this.bowlHandle = world.addStaticBox(
      { x: this.bowlPos[0], y: 0.08, z: this.bowlPos[1] },
      { x: 0.16, y: 0.08, z: 0.16 },
      0.55,
      0.35,
    );
    statics += 1;

    this.staticBodyCount = statics;
  }

  private createBallBody(world: IPhysicsWorld): void {
    const handle = world.addDynamicSphere(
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
    this.roamLimits = limits;
  }

  updateBowlPosition(bowlPos: readonly [number, number]): void {
    if (Math.hypot(bowlPos[0] - this.bowlPos[0], bowlPos[1] - this.bowlPos[1]) < 1e-3) return;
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

    for (const [id, entry] of this.itemEntries) {
      if (!validIds.has(id)) {
        world.removeBody(entry.handle);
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
        handle = world.addStaticBox({ x, y: 0.34, z }, { x: 0.3, y: 0.34, z: 0.3 }, 0.6, 0.45);
      } else if (spec.kind === 'ball') {
        handle = world.addDynamicSphere({ x, y: y + 0.01, z }, 0.16, 0.85, { x: 0, y: 0, z: 0 }, 0.46, 0.62);
      } else if (spec.kind === 'apple') {
        handle = world.addDynamicSphere({ x, y: y + 0.01, z }, 0.13, 0.45, { x: 0, y: 0, z: 0 }, 0.54, 0.44);
      } else if (spec.kind === 'toy') {
        handle = world.addDynamicBox(
          { x, y: Math.max(0.06, y) + 0.01, z },
          { x: 0.16, y: 0.055, z: 0.085 },
          0.55,
          { x: 0, y: 0, z: 0 },
          0.58,
          0.44,
          false,
        );
      } else if (spec.kind === 'box') {
        handle = world.addDynamicBox(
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

    // 1. Roaming pet capsules
    for (const [petKey, pos] of petPositions) {
      const existing = this.petKinematics.get(petKey);
      if (!existing) {
        const handle = world.addKinematicCapsule({ x: pos[0], y: 0.28, z: pos[1] }, 0.14, 0.24);
        this.petKinematics.set(petKey, { handle, x: pos[0], y: 0.28, z: pos[1], targetX: pos[0], targetZ: pos[1] });
      } else {
        existing.targetX = pos[0];
        existing.targetZ = pos[1];
      }
    }
    for (const [petKey, entry] of this.petKinematics) {
      if (!petPositions.has(petKey)) {
        world.removeBody(entry.handle);
        this.petKinematics.delete(petKey);
      }
    }

    // 2. Player guardian walker capsule
    if (walkerAt) {
      if (!this.walkerKinematic) {
        const handle = world.addKinematicCapsule({ x: walkerAt[0], y: 0.36, z: walkerAt[2] }, 0.2, 0.28);
        this.walkerKinematic = { handle, x: walkerAt[0], y: 0.36, z: walkerAt[2], targetX: walkerAt[0], targetZ: walkerAt[2] };
      } else {
        this.walkerKinematic.targetX = walkerAt[0];
        this.walkerKinematic.targetZ = walkerAt[2];
      }
    } else if (this.walkerKinematic) {
      world.removeBody(this.walkerKinematic.handle);
      this.walkerKinematic = null;
    }
  }

  /** Advance the unified physics world at fixed 60 Hz, guarded to run at most once per animation frame. */
  stepFrame(elapsedSec: number, frameDeltaSec: number): boolean {
    const world = this.world;
    if (!world || !this.ready || this.disposed) return false;
    if (this.lastStepFrameTime === elapsedSec) return true;
    this.lastStepFrameTime = elapsedSec;

    const substeps = this.clock.advance(frameDeltaSec);
    const t0 = performance.now();
    for (let i = 0; i < substeps; i++) {
      for (const pet of this.petKinematics.values()) advanceCapsule(world, pet, substeps - i);
      if (this.walkerKinematic) advanceCapsule(world, this.walkerKinematic, substeps - i);
      this.applyTurfRollingDamping(world);
      world.step();
      this.sharedView = world.syncSharedRenderBuffer();
      this.enforceIslandBounds(world);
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
    this.dampDynamicHandle(world, this.ballHandle, this.ballRawIndex, ISLAND_BALL_RADIUS, 0.976, true);
    for (const entry of this.itemEntries.values()) {
      if (!entry.movable) continue;
      const groundFactor = entry.kind === 'box' ? 0.968 : entry.kind === 'toy' ? 0.972 : entry.kind === 'apple' ? 0.978 : 0.982;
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
    const speedSq = v.x * v.x + v.z * v.z;
    if (speedSq < 1e-5 && Math.abs(v.y) < 1e-3) return;
    let py: number;
    const view = this.sharedView;
    if (view && rawIndex >= 0 && rawIndex * 8 + 1 < view.length) {
      py = view[rawIndex * 8 + 1]!;
    } else {
      py = world.getBodyPose(handle).pos.y;
    }
    const onGround = py <= restY + 0.04;
    let f = onGround ? groundFactor : 0.996;
    if (ball && onGround && Math.abs(v.y) < 0.5 && speedSq > 0) {
      f = Math.max(0, f - BALL_ROLL_DECEL / (this.clock.hz * Math.sqrt(speedSq)));
    }
    const nx = v.x * f;
    const nz = v.z * f;
    if (onGround && nx * nx + nz * nz < REST_SPEED_SQ && Math.abs(v.y) < 0.04) {
      world.setLinearVelocity(handle, ZERO_VELOCITY);
      world.setAngularVelocity(handle, ZERO_VELOCITY);
    } else {
      world.setLinearVelocity(handle, { x: nx, y: v.y, z: nz });
    }
  }

  /** Safety containment keeping dynamic objects strictly inside the curved island shoreline & above ground. */
  private enforceIslandBounds(world: IPhysicsWorld): void {
    this.clampDynamicHandle(world, this.ballHandle, this.ballRawIndex, ISLAND_BALL_RADIUS, this.ballRoll);
    for (const entry of this.itemEntries.values()) {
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
    const dist = Math.hypot(px, pz);
    let corrected = false;
    let nx = px;
    let ny = py;
    let nz = pz;

    if (py < restY - 0.15) {
      ny = restY + 0.05;
      corrected = true;
    } else if (roll && py <= restY + 0.03) {
      const v = world.getLinearVelocity(handle);
      // Stop the small gravity/restitution cycle at turf contact. The sphere remains
      // dynamic so a moving pet, walker, or another prop can push it on the next step.
      if (Math.abs(v.y) < 0.5 && v.x * v.x + v.z * v.z >= REST_SPEED_SQ) {
        // Settle only the tiny vertical bounce. Keep the solver's tangential
        // velocity and angular momentum until rolling resistance stops both.
        ny = restY;
        corrected = Math.abs(py - restY) > 1e-5;
        if (v.y !== 0) world.setLinearVelocity(handle, { x: v.x, y: 0, z: v.z });
      } else if (Math.abs(v.y) < 0.5) {
        ny = restY;
        // Contact resolution may still move a resting sphere by one fixed-point unit.
        // Undo only sub-threshold creep, preserving larger separation by a collider.
        if ((px - roll.x) ** 2 + (pz - roll.z) ** 2 < REST_SPEED_SQ / (this.clock.hz ** 2)) {
          nx = roll.x;
          nz = roll.z;
        }
        corrected = Math.abs(py - restY) > 1e-5 || nx !== px || nz !== pz;
        if (corrected || v.x !== 0 || v.y !== 0 || v.z !== 0) {
          world.setLinearVelocity(handle, ZERO_VELOCITY);
          world.setAngularVelocity(handle, ZERO_VELOCITY);
        }
      }
    }
    if (dist > 1e-4) {
      const bearing = Math.atan2(pz, px);
      const maxR = Math.max(3.2, this.roamLimits.shoreRadiusAt(bearing) - Math.max(1.85, this.roamLimits.shoreMargin));
      if (dist > maxR + 0.25) {
        const ux = px / dist;
        const uz = pz / dist;
        nx = ux * maxR;
        nz = uz * maxR;
        const v = world.getLinearVelocity(handle);
        const radial = v.x * ux + v.z * uz;
        if (radial > 0) {
          world.setLinearVelocity(handle, {
            x: v.x - 1.55 * radial * ux,
            y: Math.max(v.y, 0.35),
            z: v.z - 1.55 * radial * uz,
          });
        }
        corrected = true;
      }
    }
    if (corrected) {
      world.setTranslation(handle, { x: nx, y: ny, z: nz });
    }
    if (roll) {
      roll.x = nx;
      roll.z = nz;
    }
  }

  /** Zero-Copy pose read from `SharedRenderBuffer` (on `cce`) or `getBodyPose` (on `rapier`). */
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

  /** Sync the island ball's Three.js position & 3D quaternion AND keep `ballState` updated for `gear-cortex` AI. */
  syncBallToScene(ballState: IslandBallState, posTarget: Vector3, quatTarget: Quaternion, _dt: number): boolean {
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
    posTarget: Vector3,
    quatTarget: Quaternion,
    dt: number,
  ): boolean {
    if (!this.isReady()) return false;
    const entry = this.itemEntries.get(id);
    if (!entry || !entry.movable) return false;
    if (!this.readPoseRaw(entry.handle, entry.rawIndex, this.tmpItemPose)) return false;

    const [px, py, pz, qx, qy, qz, qw] = this.tmpItemPose;
    posTarget.set(px, py, pz);
    quatTarget.set(qx, qy, qz, qw).normalize();

    const invDt = dt > 1e-4 ? 1 / Math.min(0.05, dt) : 60;
    bodyState.vx = (px - entry.prevX) * invDt;
    bodyState.vy = (py - entry.prevY) * invDt;
    bodyState.vz = (pz - entry.prevZ) * invDt;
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
    const len = Math.hypot(dirX, dirZ);
    const nx = len > 1e-4 ? dirX / len : 0.78;
    const nz = len > 1e-4 ? dirZ / len : 0.62;
    const cur = world.getLinearVelocity(this.ballHandle);
    world.wakeBody(this.ballHandle);
    world.setLinearVelocity(this.ballHandle, {
      x: nx * speed,
      y: Math.max(cur.y, lift),
      z: nz * speed,
    });
    world.setAngularVelocity(this.ballHandle, ZERO_VELOCITY);
    return true;
  }

  /** Apply a real 3D push/tumble impulse to any movable placed yard prop (`ball`, `apple`, `toy`, `box`). */
  kickYardItem(id: string, dirX: number, dirZ: number, strength = 1.0): boolean {
    const world = this.world;
    if (!world || !this.ready) return false;
    const entry = this.itemEntries.get(id);
    if (!entry || !entry.movable) return false;

    const len = Math.hypot(dirX, dirZ);
    const nx = len > 1e-4 ? dirX / len : 0.75;
    const nz = len > 1e-4 ? dirZ / len : 0.66;
    const cur = world.getLinearVelocity(entry.handle);
    world.wakeBody(entry.handle);

    if (entry.kind === 'ball') {
      const spd = 3.4 * strength;
      world.setLinearVelocity(entry.handle, { x: nx * spd, y: Math.max(cur.y, 2.5 * strength), z: nz * spd });
      world.setAngularVelocity(entry.handle, ZERO_VELOCITY);
    } else if (entry.kind === 'apple') {
      const spd = 2.85 * strength;
      world.setLinearVelocity(entry.handle, { x: nx * spd, y: Math.max(cur.y, 1.95 * strength), z: nz * spd });
      world.setAngularVelocity(entry.handle, ZERO_VELOCITY);
    } else if (entry.kind === 'toy') {
      const spd = 2.5 * strength;
      world.setLinearVelocity(entry.handle, { x: nx * spd, y: Math.max(cur.y, 2.2 * strength), z: nz * spd });
      world.setAngularVelocity(entry.handle, { x: nz * 6.5 * strength, y: 4.8 * strength, z: -nx * 6.5 * strength });
    } else if (entry.kind === 'box') {
      const spd = 2.25 * strength;
      world.setLinearVelocity(entry.handle, { x: nx * spd, y: Math.max(cur.y, 1.65 * strength), z: nz * spd });
      world.setAngularVelocity(entry.handle, { x: nz * 5.2 * strength, y: 1.4 * strength, z: -nx * 5.2 * strength });
    }
    return true;
  }

  private getSnapshot(): SajuPhysicsSnapshot {
    let dynamicCount = this.ballHandle >= 0 ? 1 : 0;
    for (const e of this.itemEntries.values()) {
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
        for (const entry of this.itemEntries.values()) {
          if (!entry.movable) continue;
          const ang = idx * 1.37 + 0.5;
          if (this.kickYardItem(entry.id, Math.cos(ang), Math.sin(ang), strength)) kicked += 1;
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
