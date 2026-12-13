import { HZ, Q, absInt, clamp, div, larger, length2, mulDiv, normFromSquare, sat, signInt, smaller } from './fixed';
import { Protection } from '../materials/table';
import { S, type Centre, type SeamReaction, type TimeEntity } from './entity';
import { seamDelta, seamStep } from '../assets/seam';

const drag = (x: number, n: number) => x > n ? x - n : x < -n ? x + n : 0;

function carry(e: TimeEntity, phase: number, rate: number, denominator = HZ) {
  if (!rate) return 0;
  const { q, r } = seamDelta(rate, denominator);
  const next = seamStep(q,r,denominator,e.state[phase]!);
  e.ring.set(phase,next.phase);
  return next.delta;
}

function rotate(e: TimeEntity) {
  const s = e.state;
  const ax = BigInt(s[S.WX]!), ay = BigInt(s[S.WY]!), az = BigInt(s[S.WZ]!);
  if (!(ax || ay || az)) return;
  const x = BigInt(s[S.QX]!), y = BigInt(s[S.QY]!), z = BigInt(s[S.QZ]!), w = BigInt(s[S.QW]!);
  // Hamilton product in doubled tick units. Residues survive changes in angular
  // speed, quaternion normalization, and a branch from any historical tick.
  const component = (index: number, value: bigint) => {
    const h = 2 * HZ * Q;
    if (value >= -9007199254740991n && value <= 9007199254740991n) {
      return BigInt(carry(e, index, Number(value), h));
    }
    const d = value + BigInt(s[index]!);
    const divisor = BigInt(h);
    const phase = (d % divisor + divisor) % divisor;
    e.ring.set(index, Number(phase));
    return (d - phase) / BigInt(h);
  };
  const nx = x + component(S.PHASE_QX, ax * w + ay * z - az * y);
  const ny = y + component(S.PHASE_QY, ay * w + az * x - ax * z);
  const nz = z + component(S.PHASE_QZ, az * w + ax * y - ay * x);
  const nw = w + component(S.PHASE_QW, -ax * x - ay * y - az * z);
  const scale = BigInt(normFromSquare(nx * nx + ny * ny + nz * nz + nw * nw));
  if (scale) {
    e.ring.set(S.QX, Number((nx << 16n) / BigInt(scale)));
    e.ring.set(S.QY, Number((ny << 16n) / BigInt(scale)));
    e.ring.set(S.QZ, Number((nz << 16n) / BigInt(scale)));
    e.ring.set(S.QW, Number((nw << 16n) / BigInt(scale)));
  }
}

/** Standalone motion only. The native solver drives Hand objects via drive(). */
export function integrate(e: TimeEntity) {
  const s = e.state;
  const grain = e.grain;
  if (grain.flags & Protection.PINNED) return;
  const ground = sat(e.floor + e.halfHeight);
  const resting = s[S.Y] === ground && !s[S.VY] && e.gravity <= 0;
  let vx = s[S.VX]!, vz = s[S.VZ]!;
  let vy = resting ? 0 : sat(s[S.VY]! + carry(e, S.PHASE_GRAVITY, e.gravity));
  let y = sat(s[S.Y]! + carry(e, S.PHASE_Y, vy));
  if (y <= ground && vy <= 0) {
    y = ground;
    vy = vy < -32768 ? mulDiv(-vy,grain.restitution,65535) : 0;
    e.ring.set(S.PHASE_Y, HZ >> 1);
    e.ring.set(S.PHASE_GRAVITY, HZ >> 1);
    // Rolling resistance at the contact patch. Static capture prevents
    // the final unit from rolling indefinitely when kinetic friction is nonzero.
    const speed = length2(vx,vz);
    const load = div(absInt(e.gravity),HZ * 12);
    const kinetic = grain.friction_dyn ? larger(1,mulDiv(load,grain.friction_dyn,65535)) : 0;
    const hold = mulDiv(load,grain.friction_static,65535);
    const next = speed <= hold ? 0 : larger(0,speed - kinetic);
    vx = next ? mulDiv(vx, next, speed) : 0;
    vz = next ? mulDiv(vz, next, speed) : 0;
    for (let i = S.WX; i <= S.WZ; i++) e.ring.set(i, drag(s[i]!, kinetic));
  }
  e.ring.set(S.X, sat(s[S.X]! + carry(e, S.PHASE_X, vx)));
  e.ring.set(S.Y, y);
  e.ring.set(S.Z, sat(s[S.Z]! + carry(e, S.PHASE_Z, vz)));
  e.ring.set(S.VX, vx);
  e.ring.set(S.VY, vy);
  e.ring.set(S.VZ, vz);
  rotate(e);
}

/** Apply only to the live side; historical states are immutable boundary conditions. */
export function react(target: TimeEntity, source: TimeEntity, kind: SeamReaction['type'],
                      dx: number, dy: number, dz: number, dvx: number, dvy: number, dvz: number) {
  const s = target.state;
  const rx = sat(s[S.X]! + dx) - s[S.X]!;
  const ry = sat(s[S.Y]! + dy) - s[S.Y]!;
  const rz = sat(s[S.Z]! + dz) - s[S.Z]!;
  const rvx = sat(s[S.VX]! + dvx) - s[S.VX]!;
  const rvy = sat(s[S.VY]! + dvy) - s[S.VY]!;
  const rvz = sat(s[S.VZ]! + dvz) - s[S.VZ]!;
  if (!(rx || ry || rz || rvx || rvy || rvz)) return;
  target.ring.set(S.X, s[S.X]! + rx);
  target.ring.set(S.Y, s[S.Y]! + ry);
  target.ring.set(S.Z, s[S.Z]! + rz);
  target.ring.set(S.VX, s[S.VX]! + rvx);
  target.ring.set(S.VY, s[S.VY]! + rvy);
  target.ring.set(S.VZ, s[S.VZ]! + rvz);
  return { id: target.id, sourceId: source.id, type: kind, dx: rx, dy: ry, dz: rz, dvx: rvx, dvy: rvy, dvz: rvz };
}

// Minkowski sum on the ground plane: two axis-aligned rectangles, two circular
// footprints, or a rectangle rounded by the radius of the other shape.
function resolve(target: TimeEntity, source: TimeEntity, x: number, y: number, z: number,
                 vx: number, vy: number, vz: number) {
  const s = target.state;
  const dx = s[S.X]! - x, dy = s[S.Y]! - y, dz = s[S.Z]! - z;
  const vertical = source.halfHeight + target.halfHeight - absInt(dy);
  if (vertical <= 0 || absInt(dx) >= source.halfX + target.halfX ||
      absInt(dz) >= source.halfZ + target.halfZ) return;
  const radius = (source.box ? 0 : source.radius) + (target.box ? 0 : target.radius);
  const halfX = (source.box ? source.halfX : 0) + (target.box ? target.halfX : 0);
  const halfZ = (source.box ? source.halfZ : 0) + (target.box ? target.halfZ : 0);
  const px = dx - clamp(dx, -halfX, halfX), pz = dz - clamp(dz, -halfZ, halfZ);
  let nx = 0, ny = 0, nz = 0, penetration: number;
  if (px || pz) {
    if (BigInt(px)*BigInt(px) + BigInt(pz)*BigInt(pz) >= BigInt(radius)*BigInt(radius)) return;
    const dist = length2(px, pz);
    penetration = radius - dist;
    if (penetration <= 0) return;
    nx = mulDiv(px, Q, dist);
    nz = mulDiv(pz, Q, dist);
  } else {
    const overlapX = halfX + radius - absInt(dx), overlapZ = halfZ + radius - absInt(dz);
    penetration = smaller(overlapX, overlapZ);
    if (overlapX <= overlapZ) nx = dx ? signInt(dx) * Q : vx >= s[S.VX]! ? Q : -Q;
    else nz = dz ? signInt(dz) * Q : vz >= s[S.VZ]! ? Q : -Q;
  }
  if (target.kind === 'dynamic' && vertical < penetration &&
      (dy >= 0 || s[S.Y]! - vertical >= target.floor + target.halfHeight)) {
    penetration = vertical;
    nx = nz = 0;
    ny = dy >= 0 ? Q : -Q;
  }
  const relative = mulDiv(nx, vx - s[S.VX]!, Q) + mulDiv(ny, vy - s[S.VY]!, Q)
                 + mulDiv(nz, vz - s[S.VZ]!, Q);
  const a = target.grain, b = source.grain;
  const impulse = relative > 0 ? relative + mulDiv(relative,smaller(a.restitution,b.restitution),65535) : 0;
  const tx = vx - s[S.VX]! - mulDiv(nx,relative,Q);
  const ty = vy - s[S.VY]! - mulDiv(ny,relative,Q);
  const tz = vz - s[S.VZ]! - mulDiv(nz,relative,Q);
  const tangent = length2(length2(tx,tz),ty);
  const limit = mulDiv(impulse,smaller(a.friction_static,b.friction_static),65535);
  const friction = tangent <= limit ? tangent : smaller(tangent,mulDiv(impulse,smaller(a.friction_dyn,b.friction_dyn),65535));
  const delta = (n:number,t:number) => mulDiv(n,impulse,Q) + (friction ? mulDiv(t,friction,tangent) : 0);
  // One unit of separation bias for a diagonal normal rounded toward zero.
  const depth = penetration + (nx && nz ? 2 : 0);
  return react(target, source, 'solid', mulDiv(nx, depth, Q), mulDiv(ny, depth, Q), mulDiv(nz, depth, Q),
    delta(nx,tx),delta(ny,ty),delta(nz,tz));
}

export function collide(target: TimeEntity, source: TimeEntity, start: Centre, end: Centre, out: SeamReaction[]) {
  if (!target.solid || !source.solid || target.destroyed || end.destroyed || target === source) return;
  const dx = start.destroyed ? 0 : end.x - start.x;
  const dy = start.destroyed ? 0 : end.y - start.y;
  const dz = start.destroyed ? 0 : end.z - start.z;
  // The moving time boundary uses the scrub velocity, not the old forward velocity.
  const vx = clamp(dx * HZ, -32 * Q, 32 * Q), vy = clamp(dy * HZ, -32 * Q, 32 * Q), vz = clamp(dz * HZ, -32 * Q, 32 * Q);
  const reach = smaller(target.halfX + source.halfX, target.halfZ + source.halfZ, target.halfHeight + source.halfHeight);
  const span = larger(absInt(dx), absInt(dy), absInt(dz));
  const samples = span ? clamp(1 + div(2 * span, reach), 1, 256) : 1;
  for (let k = samples - 1; k >= 0; k--) {
    const reaction = resolve(target, source, end.x - (k ? mulDiv(dx, k, samples) : 0),
      end.y - (k ? mulDiv(dy, k, samples) : 0), end.z - (k ? mulDiv(dz, k, samples) : 0), vx, vy, vz);
    if (reaction) out.push(reaction);
  }
}
