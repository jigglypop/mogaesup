/**
 * Per-island interactive yard layout & 60 FPS physical prop simulation for mogaesup.
 *
 * - Persists user-placed Food Bowl position (`bowlPos`), Pee Pad position (`padPos`),
 *   and up to `MAX_YARD_ITEMS` interactive 3D yard objects (`jangdok`, `apple`, `grass`,
 *   `ball`, `toy`, `box`, `cushion`) under `mogaesup.island.yard.v1.${islandId}`.
 * - Drives smooth rolling, bouncing, tumbling, sliding, and wall/shoreline rebound physics
 *   so dogs and players can kick, push, nibble, sniff, and play with every yard prop.
 */
import { gearAtan2, gearCos, gearExp, gearHypot, gearSin } from 'thousand/gear';
import { clampPetToIsland, type IslandRectObstacle, type IslandRoamLimits } from '../../pets/flypet/islandBridge';
import { CARE_YARD } from './estate/layout';

export type YardItemKind = 'jangdok' | 'apple' | 'grass' | 'ball' | 'toy' | 'box' | 'cushion';

export type YardPlacementKind = 'bowl' | 'pad' | YardItemKind;

export interface YardItemSpec {
  readonly id: string;
  readonly kind: YardItemKind;
  readonly x: number;
  readonly z: number;
  readonly variant: number;
}

export interface IslandYardLayout {
  readonly bowlPos: readonly [number, number];
  readonly padPos: readonly [number, number];
  readonly items: readonly YardItemSpec[];
}

export interface YardItemCatalogEntry {
  readonly kind: YardItemKind;
  readonly label: string;
  readonly emoji: string;
  readonly movable: boolean;
  readonly radius: number;
  readonly restY: number;
}

export interface YardBodyState {
  id: string;
  kind: YardItemKind;
  variant: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rotX: number;
  rotY: number;
  rotZ: number;
  wobble: number;
  lastTouchSec: number;
}

export const MAX_YARD_ITEMS = 32;

export const DEFAULT_BOWL_POS: readonly [number, number] = [CARE_YARD[0] + 0.85, CARE_YARD[1] + 0.34];
export const DEFAULT_PAD_POS: readonly [number, number] = [CARE_YARD[0] + 1.32, CARE_YARD[1] - 0.52];

export const YARD_ITEM_CATALOG: readonly YardItemCatalogEntry[] = [
  { kind: 'jangdok', label: '장독', emoji: '🏺', movable: false, radius: 0.36, restY: 0 },
  { kind: 'apple', label: '사과', emoji: '🍎', movable: true, radius: 0.13, restY: 0.13 },
  { kind: 'grass', label: '풀덤불', emoji: '🌿', movable: false, radius: 0.55, restY: 0 },
  { kind: 'ball', label: '굴러가는 공', emoji: '⚽', movable: true, radius: 0.16, restY: 0.16 },
  { kind: 'toy', label: '장난감', emoji: '🦴', movable: true, radius: 0.17, restY: 0.06 },
  { kind: 'box', label: '굴러가는 박스', emoji: '📦', movable: true, radius: 0.24, restY: 0.21 },
  { kind: 'cushion', label: '포근한 방석', emoji: '🛏️', movable: false, radius: 0.48, restY: 0 },
];

export function yardItemMeta(kind: YardItemKind): YardItemCatalogEntry {
  return YARD_ITEM_CATALOG.find((c) => c.kind === kind) ?? YARD_ITEM_CATALOG[0]!;
}

/** Standpoint right in front of the placed food bowl so the dog's snout reaches cleanly into the kibble. */
export function computeBowlEatSpot(bowlPos: readonly [number, number]): readonly [number, number, number] {
  return [bowlPos[0] - 0.3, 0, bowlPos[1] + 0.14];
}

const YARD_STORAGE_PREFIX = 'mogaesup.island.yard.v1.';

export function defaultStarterYardItems(): readonly YardItemSpec[] {
  return [
    { id: 'starter-jangdok-1', kind: 'jangdok', x: CARE_YARD[0] - 2.35, z: CARE_YARD[1] + 0.75, variant: 0 },
    { id: 'starter-jangdok-2', kind: 'jangdok', x: CARE_YARD[0] - 2.95, z: CARE_YARD[1] + 1.15, variant: 1 },
    { id: 'starter-apple-1', kind: 'apple', x: CARE_YARD[0] + 1.65, z: CARE_YARD[1] + 2.35, variant: 0 },
    { id: 'starter-box-1', kind: 'box', x: CARE_YARD[0] - 0.55, z: CARE_YARD[1] + 3.05, variant: 0 },
    { id: 'starter-toy-1', kind: 'toy', x: CARE_YARD[0] + 0.45, z: CARE_YARD[1] + 2.15, variant: 0 },
    { id: 'starter-ball-1', kind: 'ball', x: CARE_YARD[0] + 2.85, z: CARE_YARD[1] + 0.95, variant: 1 },
  ];
}

export function defaultIslandYardLayout(): IslandYardLayout {
  return {
    bowlPos: DEFAULT_BOWL_POS,
    padPos: DEFAULT_PAD_POS,
    items: defaultStarterYardItems(),
  };
}

function isValidKind(raw: unknown): raw is YardItemKind {
  return (
    raw === 'jangdok' ||
    raw === 'apple' ||
    raw === 'grass' ||
    raw === 'ball' ||
    raw === 'toy' ||
    raw === 'box' ||
    raw === 'cushion'
  );
}

function isFinitePair(raw: unknown): raw is readonly [number, number] {
  return (
    Array.isArray(raw) &&
    raw.length === 2 &&
    typeof raw[0] === 'number' &&
    typeof raw[1] === 'number' &&
    Number.isFinite(raw[0]) &&
    Number.isFinite(raw[1])
  );
}

export function loadIslandYardLayout(islandId: string): IslandYardLayout {
  try {
    if (typeof window === 'undefined') return defaultIslandYardLayout();
    const raw = window.localStorage.getItem(`${YARD_STORAGE_PREFIX}${islandId}`);
    if (!raw) return defaultIslandYardLayout();
    const parsed = JSON.parse(raw) as Partial<IslandYardLayout>;
    const bowlPos = isFinitePair(parsed.bowlPos) ? parsed.bowlPos : DEFAULT_BOWL_POS;
    const padPos = isFinitePair(parsed.padPos) ? parsed.padPos : DEFAULT_PAD_POS;
    const items: YardItemSpec[] = Array.isArray(parsed.items)
      ? parsed.items
          .filter(
            (item): item is YardItemSpec =>
              Boolean(item) &&
              typeof item.id === 'string' &&
              isValidKind(item.kind) &&
              typeof item.x === 'number' &&
              typeof item.z === 'number' &&
              Number.isFinite(item.x) &&
              Number.isFinite(item.z),
          )
          .slice(0, MAX_YARD_ITEMS)
          .map((item) => ({
            id: item.id,
            kind: item.kind,
            x: item.x,
            z: item.z,
            variant: typeof item.variant === 'number' && Number.isFinite(item.variant) ? item.variant : 0,
          }))
      : [...defaultStarterYardItems()];
    return { bowlPos, padPos, items };
  } catch {
    return defaultIslandYardLayout();
  }
}

export function saveIslandYardLayout(islandId: string, layout: IslandYardLayout): void {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(`${YARD_STORAGE_PREFIX}${islandId}`, JSON.stringify(layout));
  } catch {
    // Ignore storage quota / privacy errors
  }
}

export function createYardBody(spec: YardItemSpec): YardBodyState {
  const meta = yardItemMeta(spec.kind);
  return {
    id: spec.id,
    kind: spec.kind,
    variant: spec.variant,
    x: spec.x,
    y: meta.restY,
    z: spec.z,
    vx: 0,
    vy: 0,
    vz: 0,
    rotX: 0,
    rotY: (spec.variant % 6) * 0.55,
    rotZ: 0,
    wobble: 0,
    lastTouchSec: -10,
  };
}

/** Kick, nudge, push, or wobble an interactive yard item. */
export function impulseYardBody(
  body: YardBodyState,
  dirX: number,
  dirZ: number,
  strength = 1.0,
  nowSec = 0,
): void {
  const meta = yardItemMeta(body.kind);
  body.lastTouchSec = nowSec;
  body.wobble = 1.0;
  if (!meta.movable) return;

  const len = gearHypot(dirX, dirZ);
  const nx = len > 1e-4 ? dirX / len : gearCos(nowSec * 1.7 + body.variant);
  const nz = len > 1e-4 ? dirZ / len : gearSin(nowSec * 1.7 + body.variant);

  if (body.kind === 'ball') {
    body.vx = nx * 3.4 * strength;
    body.vz = nz * 3.4 * strength;
    body.vy = Math.max(body.vy, 2.5 * strength);
  } else if (body.kind === 'apple') {
    body.vx = nx * 2.75 * strength;
    body.vz = nz * 2.75 * strength;
    body.vy = Math.max(body.vy, 1.85 * strength);
  } else if (body.kind === 'toy') {
    body.vx = nx * 2.4 * strength;
    body.vz = nz * 2.4 * strength;
    body.vy = Math.max(body.vy, 2.2 * strength);
  } else if (body.kind === 'box') {
    body.vx = nx * 2.15 * strength;
    body.vz = nz * 2.15 * strength;
    body.vy = Math.max(body.vy, 1.35 * strength);
  }
}

/** Advance rolling/bouncing/tumbling physics for one placed yard item, keeping it safely on the island. */
export function stepYardBodyPhysics(
  body: YardBodyState,
  dt: number,
  limits: IslandRoamLimits,
  houseRects: readonly IslandRectObstacle[],
): number {
  const clampedDt = Math.min(0.05, Math.max(0, dt));
  if (body.wobble > 0) {
    body.wobble = Math.max(0, body.wobble - clampedDt * 1.5);
  }
  const meta = yardItemMeta(body.kind);
  if (!meta.movable || clampedDt <= 0) return 0;

  const prevX = body.x;
  const prevZ = body.z;
  body.x += body.vx * clampedDt;
  body.z += body.vz * clampedDt;

  const gravity = body.kind === 'box' ? 15.5 : 14.0;
  const bounce = body.kind === 'ball' ? 0.58 : body.kind === 'apple' ? 0.42 : body.kind === 'toy' ? 0.46 : 0.28;
  body.vy -= gravity * clampedDt;
  body.y += body.vy * clampedDt;
  if (body.y <= meta.restY) {
    body.y = meta.restY;
    if (Math.abs(body.vy) > 0.45) {
      body.vy = -body.vy * bounce;
    } else {
      body.vy = 0;
    }
  }

  const groundDragRate = body.kind === 'box' ? 1.65 : body.kind === 'toy' ? 1.45 : body.kind === 'apple' ? 1.15 : 0.95;
  const drag = body.y <= meta.restY + 0.015 ? gearExp(-clampedDt * groundDragRate) : gearExp(-clampedDt * 0.22);
  body.vx *= drag;
  body.vz *= drag;
  const speed = gearHypot(body.vx, body.vz);
  if (speed < 0.03 && body.y <= meta.restY + 0.01) {
    body.vx = 0;
    body.vz = 0;
  }

  // Rebound cleanly against rectangular house footprint
  const rPad = meta.radius;
  for (const r of houseRects) {
    if (body.x > r.minX - rPad && body.x < r.maxX + rPad && body.z > r.minZ - rPad && body.z < r.maxZ + rPad) {
      const hitX = prevX <= r.minX - rPad || prevX >= r.maxX + rPad;
      const hitZ = prevZ <= r.minZ - rPad || prevZ >= r.maxZ + rPad;
      if (hitX) body.vx = -body.vx * 0.62;
      if (hitZ || !hitX) body.vz = -body.vz * 0.62;
      const [cx, cz] = clampPetToIsland(body.x, body.z, limits);
      body.x = cx;
      body.z = cz;
    }
  }

  // Rebound off island shoreline
  const dist = gearHypot(body.x, body.z);
  if (dist > 1e-4) {
    const bearing = gearAtan2(body.z, body.x);
    const maxR = Math.max(3.0, limits.shoreRadiusAt(bearing) - Math.max(1.8, limits.shoreMargin));
    if (dist > maxR) {
      const nx = body.x / dist;
      const nz = body.z / dist;
      body.x = nx * maxR;
      body.z = nz * maxR;
      const radial = body.vx * nx + body.vz * nz;
      if (radial > 0) {
        body.vx -= 1.55 * radial * nx;
        body.vz -= 1.55 * radial * nz;
      }
    }
  }

  // Integrate physical rolling/tumbling spin matching displacement
  if (body.kind === 'ball' || body.kind === 'apple') {
    body.rotX += (body.vz * clampedDt) / meta.radius;
    body.rotZ -= (body.vx * clampedDt) / meta.radius;
  } else if (body.kind === 'box') {
    body.rotX += (body.vz * clampedDt) / (meta.radius * 1.15);
    body.rotZ -= (body.vx * clampedDt) / (meta.radius * 1.15);
    // Settle box flat onto its nearest 90° face when nearly stopped!
    if (speed < 0.14 && body.y <= meta.restY + 0.01) {
      const snapX = Math.round(body.rotX / (Math.PI / 2)) * (Math.PI / 2);
      const snapZ = Math.round(body.rotZ / (Math.PI / 2)) * (Math.PI / 2);
      body.rotX += (snapX - body.rotX) * Math.min(1, clampedDt * 8);
      body.rotZ += (snapZ - body.rotZ) * Math.min(1, clampedDt * 8);
    }
  } else if (body.kind === 'toy') {
    body.rotY += speed * clampedDt * 3.4;
  }

  return gearHypot(body.vx, body.vz);
}
