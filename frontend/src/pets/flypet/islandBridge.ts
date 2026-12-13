/**
 * Coordinate transformation and walkable-boundary clamping layer between
 * mogaesup's 3D island ground `(x, z)` in metres and `flypet-wasm`'s 2D
 * allocentric meter plane `(x, y)` in `[-4.0, +4.0]`.
 */

import { gearAtan2, gearCos, gearHypot, gearSin, gearSqrt } from 'thousand/gear';
export interface IslandYardBounds {
  /** World-space origin `(x, z)` mapped to FlyPet `(0, 0)`. */
  originX: number;
  originZ: number;
  /** Island metres per 1 FlyPet metre (scales 0.2m dog / 1.1m cat standoff naturally to the yard). */
  worldPerFlyMeter: number;
  /** Semi-axes `(rx, rz)` of the walkable lawn ellipse in world metres. */
  radiusX: number;
  radiusZ: number;
  /** Obstacles `(x, z, keepoutRadius)` in world metres to stay clear of. */
  obstacles: readonly { x: number; z: number; radius: number }[];
}

/** Convert an island world ground point `(wx, wz)` to FlyPet local 2D metres `(fx, fy)`. */
export function islandWorldToFlyPet(
  wx: number,
  wz: number,
  bounds: IslandYardBounds,
): [number, number] {
  const inv = 1 / Math.max(1e-4, bounds.worldPerFlyMeter);
  const fx = (wx - bounds.originX) * inv;
  const fy = (wz - bounds.originZ) * inv;
  return [
    Math.max(-3.6, Math.min(3.6, fx)),
    Math.max(-3.6, Math.min(3.6, fy)),
  ];
}

/**
 * Convert a FlyPet 2D coordinate `(fx, fy)` back to island world `(wx, wz)`,
 * clamping strictly inside the walkable yard ellipse and nudging clear of obstacles.
 */
export function flyPetToIslandWorld(
  fx: number,
  fy: number,
  bounds: IslandYardBounds,
): [number, number] {
  let dx = fx * bounds.worldPerFlyMeter;
  let dz = fy * bounds.worldPerFlyMeter;

  // Clamp smoothly to the elliptical yard boundary
  const rx = Math.max(0.25, bounds.radiusX);
  const rz = Math.max(0.25, bounds.radiusZ);
  const ellip = (dx * dx) / (rx * rx) + (dz * dz) / (rz * rz);
  if (ellip > 1) {
    const scale = 1 / gearSqrt(ellip);
    dx *= scale;
    dz *= scale;
  }

  let wx = bounds.originX + dx;
  let wz = bounds.originZ + dz;

  // Push smoothly outside static obstacles (e.g. plant pot and food bowl)
  for (const obs of bounds.obstacles) {
    const ox = wx - obs.x;
    const oz = wz - obs.z;
    const dist = gearHypot(ox, oz);
    if (dist < obs.radius) {
      if (dist > 1e-4) {
        const push = obs.radius / dist;
        wx = obs.x + ox * push;
        wz = obs.z + oz * push;
      } else {
        wx = obs.x + obs.radius;
      }
    }
  }

  // Re-clamp to yard ellipse after obstacle push
  const cdx = wx - bounds.originX;
  const cdz = wz - bounds.originZ;
  const ellipAfter = (cdx * cdx) / (rx * rx) + (cdz * cdz) / (rz * rz);
  if (ellipAfter > 1) {
    const scale = 1 / gearSqrt(ellipAfter);
    wx = bounds.originX + cdx * scale;
    wz = bounds.originZ + cdz * scale;
  }

  return [wx, wz];
}

/**
 * Convert FlyPet 2D heading (`0` = `+X`, `+pi/2` = `+Y/+Z`) to Three.js yaw
 * about `+Y` (`0` = facing `+Z`, `+pi/2` = facing `+X`).
 */
export function flyPetHeadingToYaw(headingRad: number): number {
  return gearAtan2(gearCos(headingRad), gearSin(headingRad));
}

/** Shortest signed angle delta in `[-pi, +pi]` for smooth yaw interpolation. */
export function shortestAngleDelta(targetRad: number, currentRad: number): number {
  return gearAtan2(gearSin(targetRad - currentRad), gearCos(targetRad - currentRad));
}

export interface IslandRectObstacle {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

export interface IslandRoamLimits {
  /** Returns shoreline radius (metres from island center `(0, 0)`) at bearing `atan2(z, x)`. */
  readonly shoreRadiusAt: (bearingRad: number) => number;
  /** Keepout margin inside shoreline (metres). */
  readonly shoreMargin: number;
  /** Rectangular building footprints to stay clear of (e.g. main house). */
  readonly rects?: readonly IslandRectObstacle[];
  /** Circular static props (plant pot, bowl) to stay clear of. */
  readonly circles?: readonly { readonly x: number; readonly z: number; readonly radius: number }[];
}

/**
 * Clamp a free-roaming island pet position `(wx, wz)` inside the home island's shoreline
 * while sliding smoothly around buildings and small yard obstacles (no tiny yard cage).
 */
export function clampPetToIsland(
  wx: number,
  wz: number,
  limits: IslandRoamLimits,
): [number, number] {
  let x = wx;
  let z = wz;

  // 1. Keep outside rectangular building footprints (e.g., house plinth/porch)
  if (limits.rects) {
    for (const r of limits.rects) {
      if (x > r.minX && x < r.maxX && z > r.minZ && z < r.maxZ) {
        const dLeft = x - r.minX;
        const dRight = r.maxX - x;
        const dBack = z - r.minZ;
        const dFront = r.maxZ - z;
        const best = Math.min(dLeft, dRight, dBack, dFront);
        if (best === dFront) z = r.maxZ;
        else if (best === dBack) z = r.minZ;
        else if (best === dLeft) x = r.minX;
        else x = r.maxX;
      }
    }
  }

  // 2. Keep clear of small circular yard obstacles (plant pot, food bowl)
  if (limits.circles) {
    for (const obs of limits.circles) {
      const ox = x - obs.x;
      const oz = z - obs.z;
      const dist = gearHypot(ox, oz);
      if (dist < obs.radius) {
        if (dist > 1e-4) {
          const push = obs.radius / dist;
          x = obs.x + ox * push;
          z = obs.z + oz * push;
        } else {
          x = obs.x + obs.radius;
        }
      }
    }
  }

  // 3. Keep safely inside the island shoreline
  const dist = gearHypot(x, z);
  if (dist > 1e-4) {
    const bearing = gearAtan2(z, x);
    const maxR = Math.max(2.0, limits.shoreRadiusAt(bearing) - limits.shoreMargin);
    if (dist > maxR) {
      const scale = maxR / dist;
      x *= scale;
      z *= scale;
    }
  }

  return [x, z];
}

/**
 * If the straight segment from `(ax, az)` to `(bx, bz)` crosses a rectangular building footprint,
 * return an intermediate corner waypoint around the shorter side so a recalled pet steers around the house.
 */
export function steerAroundRects(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  rects: readonly IslandRectObstacle[],
): [number, number] {
  for (const r of rects) {
    // Slab intersection test between segment A->B and rect [minX,maxX] x [minZ,maxZ]
    const dx = bx - ax;
    const dz = bz - az;
    let tMin = 0;
    let tMax = 1;
    if (Math.abs(dx) < 1e-6) {
      if (ax <= r.minX || ax >= r.maxX) continue;
    } else {
      let t1 = (r.minX - ax) / dx;
      let t2 = (r.maxX - ax) / dx;
      if (t1 > t2) [t1, t2] = [t2, t1];
      tMin = Math.max(tMin, t1);
      tMax = Math.min(tMax, t2);
      if (tMin > tMax) continue;
    }
    if (Math.abs(dz) < 1e-6) {
      if (az <= r.minZ || az >= r.maxZ) continue;
    } else {
      let t1 = (r.minZ - az) / dz;
      let t2 = (r.maxZ - az) / dz;
      if (t1 > t2) [t1, t2] = [t2, t1];
      tMin = Math.max(tMin, t1);
      tMax = Math.min(tMax, t2);
      if (tMin > tMax) continue;
    }
    if (tMax < 0.05 || tMin > 0.95) continue;

    // Pick the nearer side corner (west vs east of house) to detour smoothly around it
    const pad = 0.85;
    const westX = r.minX - pad;
    const eastX = r.maxX + pad;
    const midZ = az > r.maxZ && bz < r.minZ ? r.minZ - pad : az < r.minZ && bz > r.maxZ ? r.maxZ + pad : (r.minZ + r.maxZ) * 0.5;
    const westCost = gearHypot(westX - ax, midZ - az) + gearHypot(bx - westX, bz - midZ);
    const eastCost = gearHypot(eastX - ax, midZ - az) + gearHypot(bx - eastX, bz - midZ);
    return westCost <= eastCost ? [westX, midZ] : [eastX, midZ];
  }
  return [bx, bz];
}

/**
 * Push position `(x, z)` cleanly outside a circular personal-space keepout centered at `(cx, cz)`
 * with minimum distance `minRadius`. Used both for player-pet non-overlap and pet-pet separation.
 */
export function separateFromCircle(
  x: number,
  z: number,
  cx: number,
  cz: number,
  minRadius: number,
  fallbackAngle = 0.65,
): [number, number] {
  if (minRadius <= 0) return [x, z];
  const dx = x - cx;
  const dz = z - cz;
  const dist = gearHypot(dx, dz);
  if (dist >= minRadius) return [x, z];
  if (dist > 1e-4) {
    const push = minRadius / dist;
    return [cx + dx * push, cz + dz * push];
  }
  return [cx + gearCos(fallbackAngle) * minRadius, cz + gearSin(fallbackAngle) * minRadius];
}

/**
 * Compute a comfortable standoff destination `standoffDist` metres away from `(targetX, targetZ)`
 * along the ray toward `(petX, petZ)` so a recalled/following pet stops beside the player instead of
 * walking into the player's avatar mesh.
 */
export function computeStandoffTarget(
  petX: number,
  petZ: number,
  targetX: number,
  targetZ: number,
  standoffDist: number,
  fallbackAngle = 0.65,
): [number, number] {
  const dx = petX - targetX;
  const dz = petZ - targetZ;
  const dist = gearHypot(dx, dz);
  if (dist > 1e-4) {
    return [targetX + (dx / dist) * standoffDist, targetZ + (dz / dist) * standoffDist];
  }
  return [
    targetX + gearCos(fallbackAngle) * standoffDist,
    targetZ + gearSin(fallbackAngle) * standoffDist,
  ];
}
