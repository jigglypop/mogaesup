/**
 * 3D Island environmental affordances, ball physics, terrain zones (shallow water & grass/bush),
 * interactive yard props (stick, cushion, log), and curiosity-driven exploration grid for
 * embodied `gear-cortex` v0.7 island dogs.
 */
import { gearAtan2, gearExp, gearHypot } from 'thousand/gear';
import { clampPetToIsland, type IslandRectObstacle, type IslandRoamLimits } from '../../pets/flypet/islandBridge';
import { CARE_YARD } from './estate/layout';
import { ISLANDS, shoreAt } from './terrain';

export interface IslandPropSpec {
  readonly id: string;
  readonly kind: 1 | 2 | 3; // 1=stick, 2=cushion, 3=log
  readonly label: string;
  readonly x: number;
  readonly z: number;
  readonly radius: number;
}

export interface IslandZoneSpec {
  readonly id: string;
  readonly x: number;
  readonly z: number;
  readonly radius: number;
}

export interface IslandBallState {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  spinX: number;
  spinZ: number;
  lastKickBy: string | null;
  lastKickAt: number;
  lastUiKickSeq: number;
}

export interface PeerWorldEntry {
  readonly id: string;
  readonly idHash: number;
  readonly x: number;
  readonly z: number;
  readonly activity: number;
}

export const ISLAND_BALL_RADIUS = 0.14;
export const ISLAND_BALL_START: readonly [number, number] = [CARE_YARD[0] + 2.25, CARE_YARD[1] + 1.55];

/** Interactive props scattered naturally on the sunny open front meadow (clear of house/bowl/tree). */
export const ISLAND_PROPS: readonly IslandPropSpec[] = [
  { id: 'stick', kind: 1, label: '나뭇가지', x: CARE_YARD[0] + 3.45, z: CARE_YARD[1] + 2.65, radius: 0.42 },
  { id: 'cushion', kind: 2, label: '방석', x: CARE_YARD[0] - 1.45, z: CARE_YARD[1] + 1.48, radius: 0.56 },
  { id: 'log', kind: 3, label: '통나무', x: CARE_YARD[0] + 1.15, z: CARE_YARD[1] + 4.15, radius: 0.52 },
];

/** Dedicated shallow wading cove on the east-south meadow where dogs splash & paddle. */
export const WATER_ZONE: IslandZoneSpec = {
  id: 'shallow-cove',
  x: 4.85,
  z: 6.35,
  radius: 1.95,
};

/** Lush botanical grass & wildflower bush zones triggering olfactory sniffing & rolling. */
export const GRASS_ZONES: readonly IslandZoneSpec[] = [
  { id: 'west-meadow-bush', x: -5.1, z: 6.25, radius: 1.75 },
  { id: 'south-wildflower-bush', x: 2.25, z: 9.25, radius: 1.75 },
];

export function createInitialBallState(): IslandBallState {
  return {
    x: ISLAND_BALL_START[0],
    y: ISLAND_BALL_RADIUS,
    z: ISLAND_BALL_START[1],
    vx: 0,
    vy: 0,
    vz: 0,
    spinX: 0,
    spinZ: 0,
    lastKickBy: null,
    lastKickAt: 0,
    lastUiKickSeq: 0,
  };
}

/** Apply a playful nudge/kick impulse to the rolling island ball. */
export function kickIslandBallState(
  ball: IslandBallState,
  dirX: number,
  dirZ: number,
  speed = 3.2,
  lift = 2.6,
  byId: string | null = null,
  nowSec = 0,
): void {
  const len = gearHypot(dirX, dirZ);
  const nx = len > 1e-4 ? dirX / len : 0.78;
  const nz = len > 1e-4 ? dirZ / len : 0.62;
  ball.vx = nx * speed;
  ball.vz = nz * speed;
  ball.vy = Math.max(ball.vy, lift);
  ball.lastKickBy = byId;
  ball.lastKickAt = nowSec;
}

/**
 * Advance physical rolling + bouncing island ball kinematics under gravity, grass drag,
 * house wall rebound, and island shoreline bounce so the ball stays playable on the island.
 */
export function stepIslandBallPhysics(
  ball: IslandBallState,
  dt: number,
  limits: IslandRoamLimits,
  houseRects: readonly IslandRectObstacle[],
): number {
  const clampedDt = Math.min(0.05, Math.max(0, dt));
  if (clampedDt <= 0) return gearHypot(ball.vx, ball.vz);

  const prevX = ball.x;
  const prevZ = ball.z;
  ball.x += ball.vx * clampedDt;
  ball.z += ball.vz * clampedDt;

  // Vertical bounce physics
  const gravityStep = 14.2 * clampedDt;
  ball.vy -= gravityStep;
  ball.y += ball.vy * clampedDt;
  if (ball.y <= ISLAND_BALL_RADIUS) {
    ball.y = ISLAND_BALL_RADIUS;
    // One frame of gravity alone must never restart a resting bounce at low FPS.
    if (-ball.vy > Math.max(0.42, gravityStep)) {
      ball.vy = -ball.vy * 0.54;
    } else {
      ball.vy = 0;
    }
  }

  // Rolling ground drag (stronger on turf, lighter while airborne)
  const drag = ball.y <= ISLAND_BALL_RADIUS + 0.01 ? gearExp(-clampedDt * 1.45) : gearExp(-clampedDt * 0.25);
  ball.vx *= drag;
  ball.vz *= drag;
  if (gearHypot(ball.vx, ball.vz) < 0.03 && ball.y <= ISLAND_BALL_RADIUS + 0.005) {
    ball.vx = 0;
    ball.vz = 0;
  }

  // Elastic rebound against rectangular house footprint
  for (const r of houseRects) {
    if (ball.x > r.minX - ISLAND_BALL_RADIUS && ball.x < r.maxX + ISLAND_BALL_RADIUS && ball.z > r.minZ - ISLAND_BALL_RADIUS && ball.z < r.maxZ + ISLAND_BALL_RADIUS) {
      const hitX = prevX <= r.minX - ISLAND_BALL_RADIUS || prevX >= r.maxX + ISLAND_BALL_RADIUS;
      const hitZ = prevZ <= r.minZ - ISLAND_BALL_RADIUS || prevZ >= r.maxZ + ISLAND_BALL_RADIUS;
      if (hitX) ball.vx = -ball.vx * 0.65;
      if (hitZ || !hitX) ball.vz = -ball.vz * 0.65;
      const [cx, cz] = clampPetToIsland(ball.x, ball.z, limits);
      ball.x = cx;
      ball.z = cz;
    }
  }

  // Elastic rebound off island shoreline so the ball bounces back onto the meadow
  const dist = gearHypot(ball.x, ball.z);
  if (dist > 1e-4) {
    const bearing = gearAtan2(ball.z, ball.x);
    const maxR = Math.max(3.0, limits.shoreRadiusAt(bearing) - Math.max(1.8, limits.shoreMargin));
    if (dist > maxR) {
      const nx = ball.x / dist;
      const nz = ball.z / dist;
      ball.x = nx * maxR;
      ball.z = nz * maxR;
      const radial = ball.vx * nx + ball.vz * nz;
      if (radial > 0) {
        ball.vx -= 1.65 * radial * nx;
        ball.vz -= 1.65 * radial * nz;
      }
    }
  }

  // Rolling spin integration matching linear displacement
  ball.spinX += (ball.vz * clampedDt) / ISLAND_BALL_RADIUS;
  ball.spinZ -= (ball.vx * clampedDt) / ISLAND_BALL_RADIUS;
  return gearHypot(ball.vx, ball.vz);
}

/** Check whether `(x, z)` is inside the shallow water cove or splashing along the island's sandy shore. */
export function inspectWaterProximity(x: number, z: number): { inWater: boolean; dist: number; targetX: number; targetZ: number } {
  const dCove = gearHypot(x - WATER_ZONE.x, z - WATER_ZONE.z);
  const inCove = dCove <= WATER_ZONE.radius;
  const distFromCenter = gearHypot(x, z);
  const bearing = gearAtan2(z, x);
  const shoreDist = Math.max(0, shoreAt(ISLANDS.home, bearing) - distFromCenter);
  const nearShoreWater = shoreDist <= 3.15;
  return {
    inWater: inCove || nearShoreWater,
    dist: inCove ? 0 : Math.max(0, dCove - WATER_ZONE.radius),
    targetX: WATER_ZONE.x,
    targetZ: WATER_ZONE.z,
  };
}

/** Find the nearest grass/bush patch and whether `(x, z)` is actively inside it. */
export function inspectGrassProximity(x: number, z: number): {
  inGrass: boolean;
  dist: number;
  zoneIndex: number;
  zone: IslandZoneSpec;
} {
  let bestIdx = 0;
  let bestDist = Infinity;
  let inAny = false;
  for (let i = 0; i < GRASS_ZONES.length; i++) {
    const g = GRASS_ZONES[i]!;
    const d = gearHypot(x - g.x, z - g.z);
    if (d <= g.radius) inAny = true;
    const edge = Math.max(0, d - g.radius);
    if (edge < bestDist) {
      bestDist = edge;
      bestIdx = i;
    }
  }
  return {
    inGrass: inAny,
    dist: inAny ? 0 : bestDist,
    zoneIndex: bestIdx,
    zone: GRASS_ZONES[bestIdx]!,
  };
}

/** Find the nearest interactive yard prop (`stick`, `cushion`, or `log`). */
export function inspectNearestProp(x: number, z: number): { prop: IslandPropSpec; dist: number } {
  let best = ISLAND_PROPS[0]!;
  let bestDist = Infinity;
  for (const prop of ISLAND_PROPS) {
    const d = gearHypot(x - prop.x, z - prop.z);
    if (d < bestDist) {
      bestDist = d;
      best = prop;
    }
  }
  return { prop: best, dist: bestDist };
}

/** Find the nearest peer dog on the island (excluding `selfId`). */
export function findNearestPeer(
  selfId: string,
  selfX: number,
  selfZ: number,
  peers: Map<string, PeerWorldEntry>,
): { peer: PeerWorldEntry; dist: number } | null {
  let best: PeerWorldEntry | null = null;
  let bestDist = Infinity;
  for (const [id, entry] of peers) {
    if (id === selfId) continue;
    const d = gearHypot(entry.x - selfX, entry.z - selfZ);
    if (d < bestDist) {
      bestDist = d;
      best = entry;
    }
  }
  return best ? { peer: best, dist: bestDist } : null;
}

const GRID_SIDE = 8;
const GRID_MIN_X = -14;
const GRID_MAX_X = 14;
const GRID_MIN_Z = -4;
const GRID_MAX_Z = 16;

/**
 * 8x8 Epistemic Curiosity Grid over the island meadow:
 * marks visited sectors so dogs autonomously wander toward high-novelty unexplored regions.
 */
export class IslandCuriosityGrid {
  private readonly familiarity = new Float32Array(GRID_SIDE * GRID_SIDE);

  private cellIndex(x: number, z: number): [number, number, number] {
    const cx = Math.max(0, Math.min(GRID_SIDE - 1, Math.floor(((x - GRID_MIN_X) / (GRID_MAX_X - GRID_MIN_X)) * GRID_SIDE)));
    const cz = Math.max(0, Math.min(GRID_SIDE - 1, Math.floor(((z - GRID_MIN_Z) / (GRID_MAX_Z - GRID_MIN_Z)) * GRID_SIDE)));
    return [cx, cz, cz * GRID_SIDE + cx];
  }

  /** Record current pet presence and gently decay older familiarity across the island. */
  observe(x: number, z: number, dt: number): number {
    const decay = gearExp(-dt * 0.025);
    for (let i = 0; i < this.familiarity.length; i++) {
      this.familiarity[i] = this.familiarity[i]! * decay;
    }
    const [, , idx] = this.cellIndex(x, z);
    const cur = this.familiarity[idx]!;
    const next = Math.min(1, cur + dt * 0.22);
    this.familiarity[idx] = next;
    return Math.max(0, Math.min(1, 1 - cur));
  }

  /** Choose a high-novelty unexplored meadow destination clamped inside `limits`. */
  pickCuriousGoal(
    curX: number,
    curZ: number,
    limits: IslandRoamLimits,
    rand: () => number,
  ): [number, number] {
    let bestX = CARE_YARD[0];
    let bestZ = CARE_YARD[1] + 2.0;
    let bestScore = -Infinity;
    for (let attempt = 0; attempt < 14; attempt++) {
      const cx = Math.floor(rand() * GRID_SIDE);
      const cz = Math.floor(rand() * GRID_SIDE);
      const rawX = GRID_MIN_X + ((cx + 0.2 + rand() * 0.6) / GRID_SIDE) * (GRID_MAX_X - GRID_MIN_X);
      const rawZ = GRID_MIN_Z + ((cz + 0.2 + rand() * 0.6) / GRID_SIDE) * (GRID_MAX_Z - GRID_MIN_Z);
      const [wx, wz] = clampPetToIsland(rawX, rawZ, limits);
      const dist = gearHypot(wx - curX, wz - curZ);
      if (dist < 1.8) continue;
      const novelty = 1 - this.familiarity[cz * GRID_SIDE + cx]!;
      const score = novelty * 2.0 + Math.min(1.0, dist / 8.0) * 0.45 + rand() * 0.25;
      if (score > bestScore) {
        bestScore = score;
        bestX = wx;
        bestZ = wz;
      }
    }
    return [bestX, bestZ];
  }
}
