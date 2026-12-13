import { HZ, Q, clamp, div, larger, mulDiv, normFromSquare, sat, square, word } from './fixed';
import { Protection } from '../materials/table';
import { F, S, type TimeEntity } from './entity';
import { scheduleCurve } from './curves';

/** Q16 kg, with a rectangular volume or the ellipsoid of the given radii.
 * The radius-32 integer ball contains 137065 lattice points. */
export function massQ16(e: TimeEntity) {
  const product = BigInt(e.halfX) * BigInt(e.halfHeight) * BigInt(e.halfZ) * BigInt(e.grain.density);
  return clamp(Number(e.box ? (8n * product) >> 32n : (137065n * product) >> 47n),1,2147483647);
}

export function impulseVelocity(e: TimeEntity, n: number) {
  // Thresholds use eighths of a N·s. Bound speed, not the fracture test.
  return clamp(mulDiv(n,Q * Q,8 * massQ16(e)),0,12 * Q);
}

export function responseTicks(e: TimeEntity) {
  return clamp(42 - (e.grain.stiffness >> 11) - (e.grain.shear_damping >> 11),8,42);
}

export function compression(e: TimeEntity, weight: number, ticks = responseTicks(e)) {
  scheduleCurve(e,false,clamp(weight,-(Q>>2),Q>>2),1);
  scheduleCurve(e,false,0,clamp(ticks,2,90));
}

/** Apply one material impulse in a normalized world direction. Kinematic rigs keep
 * their authored path and overlay a recoverable impulse on the root transform. */
export function impact(e: TimeEntity, impulse: number, dx: number, dy: number, dz: number) {
  word(dx); word(dy); word(dz);
  const len = normFromSquare(square(dx)+square(dy)+square(dz));
  if (!len || !impulse || e.destroyed) return false;
  const m = e.grain;
  if (m.flags & Protection.PINNED) return false;
  const breaks = !e.protected && impulse >= m.fracture_limit && m.fracture_limit > 0;
  const joint = !!(m.flags & Protection.DETACHABLE);
  if (joint && !e.detached) {
    if (!breaks) return false;
    e.ring.set(S.FLAGS,e.state[S.FLAGS]! | F.DETACHED);
    e.driven = false;
  } else if (breaks && !joint) {
    if (e.kind==='static' && e.external) {
      // Static bodies have no recoil animation. Journal the incoming direction
      // for replay of the release, even if the display skips the strike tick.
      e.ring.set(S.RECOIL_VX,mulDiv(dx,Q,len));
      e.ring.set(S.RECOIL_VY,mulDiv(dy,Q,len));
      e.ring.set(S.RECOIL_VZ,mulDiv(dz,Q,len));
      e.ring.set(S.RECOIL_H,impulse);
    }
    scheduleCurve(e,true,Q,1);
    return true;
  }

  const elastic = !!(m.flags & Protection.ELASTIC_CLAMP);
  const speed = impulseVelocity(e,impulse);
  const rebound = mulDiv(speed,Q + m.restitution,Q);
  if (elastic) {
    const weight = mulDiv(speed,Q - m.restitution,larger(1,m.stiffness * 8));
    compression(e,clamp(weight,1,Q >> 2));
  }
  if (e.kind === 'kinematic') {
    const length = responseTicks(e);
    e.ring.set(S.RECOIL_H,length);
    e.ring.set(S.RECOIL_LEFT,length);
  }
  for (let axis = 0; axis < 3; axis++) {
    const dv = mulDiv(axis === 0 ? dx : axis === 1 ? dy : dz,rebound,len);
    if (e.kind === 'kinematic') {
      e.ring.set(S.RECOIL_FROM_X + axis,e.state[S.RECOIL_X + axis]!);
      e.ring.set(S.RECOIL_VX + axis,dv);
    } else if (e.kind === 'dynamic') {
      e.ring.set(S.VX + axis,sat(e.state[S.VX + axis]! + dv));
    }
  }
  return true;
}

/** p(t) = (p0 + v·t/Hz)·(h−t)/h, with the same exact endpoints on replay. */
export function integrateRecoil(e: TimeEntity) {
  const s = e.state, h = s[S.RECOIL_H]!, left = s[S.RECOIL_LEFT]! - 1;
  if (left < 0) return;
  for (let axis = 0; axis < 3; axis++) {
    const d = s[S.RECOIL_FROM_X + axis]! * HZ + s[S.RECOIL_VX + axis]! * (h - left);
    e.ring.set(S.RECOIL_X + axis,div(d * left,h * HZ));
    if (!left) {
      e.ring.set(S.RECOIL_VX + axis,0);
      e.ring.set(S.RECOIL_FROM_X + axis,0);
    }
  }
  e.ring.set(S.RECOIL_LEFT,left);
  if (!left) e.ring.set(S.RECOIL_H,0);
}
