import { seamDelta } from '../assets/seam';
import { F, S, TimeEntity, integrateCurves } from './entity';
import { Q, positive, word } from './fixed';

/** Instant changes and finite-rate ramps share the same journal and flag words. */
function schedule(e: TimeEntity, index: S.DEFORM | S.DAMAGE, target: number, ticks: number) {
  word(target);
  positive(ticks);
  const base = index === S.DEFORM ? S.MORPH_Q : S.DAMAGE_Q;
  const d = target - e.state[index]!;
  if (ticks === 1 || !d) {
    for (let i = 0; i < 5; i++) e.ring.set(base + i, 0);
    e.ring.set(index, target);
    return;
  }
  const { q, r } = seamDelta(d, ticks);
  e.ring.set(base, q);
  e.ring.set(base + 1, r);
  e.ring.set(base + 2, ticks);
  e.ring.set(base + 3, ticks >>> 1);
  e.ring.set(base + 4, ticks);
}

function updateFlags(e: TimeEntity, mask: number) {
  let flags = e.state[S.FLAGS]!;
  if (mask & 1) flags = e.state[S.DEFORM] ? flags | F.DEFORMED : flags & ~F.DEFORMED;
  if (mask & 2) {
    flags = e.state[S.DAMAGE] ? flags | F.DAMAGED : flags & ~F.DAMAGED;
    if (e.state[S.DAMAGE]! >= Q) flags |= F.DESTROYED;
  }
  e.ring.set(S.FLAGS, flags);
}

export function curveMask(e: TimeEntity) {
  return Number(e.state[S.MORPH_LEFT]! > 0) | (Number(e.state[S.DAMAGE_LEFT]! > 0) << 1);
}

export function scheduleCurve(e: TimeEntity, damage: boolean, target: number, ticks: number) {
  if (damage) schedule(e, S.DAMAGE, target, ticks);
  schedule(e, S.DEFORM, target, ticks);
  updateFlags(e, damage ? 3 : 1);
}

export function integrateChannels(e: TimeEntity) {
  const mask = curveMask(e);
  if (mask) {
    integrateCurves(e.state, mask, false);
    updateFlags(e, mask);
  }
  return mask;
}
