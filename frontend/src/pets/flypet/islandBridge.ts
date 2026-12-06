/**
 * Coordinate transformation and walkable-boundary clamping layer between
 * mogaesup's 3D island ground `(x, z)` in metres and `flypet-wasm`'s 2D
 * allocentric meter plane `(x, y)` in `[-4.0, +4.0]`.
 */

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
    const scale = 1 / Math.sqrt(ellip);
    dx *= scale;
    dz *= scale;
  }

  let wx = bounds.originX + dx;
  let wz = bounds.originZ + dz;

  // Push smoothly outside static obstacles (e.g. plant pot and food bowl)
  for (const obs of bounds.obstacles) {
    const ox = wx - obs.x;
    const oz = wz - obs.z;
    const dist = Math.hypot(ox, oz);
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
    const scale = 1 / Math.sqrt(ellipAfter);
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
  return Math.atan2(Math.cos(headingRad), Math.sin(headingRad));
}

/** Shortest signed angle delta in `[-pi, +pi]` for smooth yaw interpolation. */
export function shortestAngleDelta(targetRad: number, currentRad: number): number {
  return Math.atan2(Math.sin(targetRad - currentRad), Math.cos(targetRad - currentRad));
}
