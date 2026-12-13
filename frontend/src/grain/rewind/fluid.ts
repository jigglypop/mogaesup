import { HZ, Q, absInt, clamp, div, larger, mulDiv, sat, shr, signInt, smaller, word } from './fixed';
import { F, S, type Centre, type SeamReaction, type TimeEntity } from './entity';
import { react } from './solid';
import { applyLiquidImpact, stepLiquid } from './liquid';

const at = (i: number) => S.CELLS + 2 * i;
const LIMIT = 64 * Q;

/** Cell centres are spaced symmetrically about the world-space cluster origin. */
export function cellAt(f: TimeEntity, x: number, z: number) {
  const dx = (word(x) - f.state[S.X]!) * 2 + f.cols * f.cellSize;
  const dz = (word(z) - f.state[S.Z]!) * 2 + f.rows * f.cellSize;
  const size = 2 * f.cellSize;
  if (dx < 0 || dz < 0 || dx >= f.cols * size || dz >= f.rows * size) return -1;
  return div(dz, size) * f.cols + div(dx, size);
}

function perturb(f: TimeEntity, i: number, amount: number) {
  const v = at(i) + 1;
  f.ring.set(v, sat(f.state[v]! + amount));
}

/** Move water out of one cell and distribute every integer unit to its neighbours. */
export function disturb(f: TimeEntity, i: number, amount: number) {
  if (!amount || i < 0) return false;
  if ('splash' in f.ring) f.ring.splash(i,amount);
  if (f.liquid) applyLiquidImpact(f,i,amount);
  const left = i % f.cols > 0, right = i % f.cols + 1 < f.cols;
  const up = i >= f.cols, down = i + f.cols < f.cols * f.rows;
  const degree = Number(left) + Number(right) + Number(up) + Number(down);
  const share = div(amount, degree);
  let remainder = absInt(amount - degree * share);
  const split = () => share + (remainder-- > 0 ? signInt(amount) : 0);
  perturb(f, i, -amount);
  if (left) perturb(f, i - 1, split());
  if (right) perturb(f, i + 1, split());
  if (up) perturb(f, i - f.cols, split());
  if (down) perturb(f, i + f.cols, split());
  return true;
}

// One flux per edge, added to exactly one accumulator and subtracted from the
// other. Symmetric truncation is important on a held/live cluster interface.
function coefficients(f:TimeEntity) {
  const m = f.grain;
  const pressure = clamp(2700 + (m.stiffness >> 2) + (m.cohesion >> 3),512,6144);
  const viscosity = div(8000 * m.viscosity,4000 + m.viscosity);
  // Bound the explicit four-neighbour stencil at its highest frequency.
  // 8*(pressure + 2*damping) < 4*Q prevents amplification of a checkerboard.
  const damping = smaller((31744 - pressure) >> 1, 6800 + viscosity + (m.shear_damping >> 1));
  return { pressure, damping };
}

function flux(a: Int32Array, ia: number, b: Int32Array, ib: number, spring:number, drag:number) {
  const dh = clamp(a[ia]! - b[ib]!, -LIMIT, LIMIT);
  const dv = clamp(a[ia + 1]! - b[ib + 1]!, -LIMIT, LIMIT);
  const force=dh*spring+dv*drag;
  // The common bounded value fits an unsigned word. Keep the wide path
  // for peaks so the two opposite edge contributions still cancel exactly.
  return force>=-4294967295 && force<=4294967295 ? shr(force,16) : div(force,Q);
}

function edge(f: TimeEntity, i: number, j: number, spring:number, drag:number) {
  const exchange = flux(f.state, at(i), f.state, at(j),spring,drag);
  f.acceleration[i] = f.acceleration[i]! - exchange;
  f.acceleration[j] = f.acceleration[j]! + exchange;
}

export function startFluid(f: TimeEntity) {
  f.acceleration.fill(0);
  const {pressure,damping} = coefficients(f);
  for (let i = 0; i < f.acceleration.length; i++) {
    if (i % f.cols !== 0) edge(f, i - 1, i,pressure,damping);
    if (i >= f.cols) edge(f, i - f.cols, i,pressure,damping);
  }
}

export interface FluidSeam {
  a: TimeEntity; b: TimeEntity;
  ia: number; ib: number;
  innerA: number; innerB: number;
}

/** Cache matching edge cells of adjacent aligned rectangles. No per-tick grid search. */
export function joinFluids(a: TimeEntity, b: TimeEntity, links: FluidSeam[]) {
  if (a.cellSize !== b.cellSize || a.state[S.Y] !== b.state[S.Y]) return;
  const size = a.cellSize;
  const x = 2 * (b.state[S.X]! - a.state[S.X]!), z = 2 * (b.state[S.Z]! - a.state[S.Z]!);
  const sideX = absInt(x) === (a.cols + b.cols) * size;
  const sideZ = absInt(z) === (a.rows + b.rows) * size;
  if (sideX === sideZ) return;
  const n = sideX ? a.rows : a.cols, m = sideX ? b.rows : b.cols;
  const shift = (sideX ? z : x) + (n - m) * size;
  if (shift % (2 * size)) return;
  const delta = div(shift, 2 * size);
  for (let i = larger(0, delta); i < smaller(n, delta + m); i++) {
    const j = i - delta;
    const ia = sideX ? i * a.cols + (x > 0 ? a.cols - 1 : 0) : i + (z > 0 ? a.cols * (a.rows - 1) : 0);
    const ib = sideX ? j * b.cols + (x < 0 ? b.cols - 1 : 0) : j + (z < 0 ? b.cols * (b.rows - 1) : 0);
    const innerA = ia - (sideX ? signInt(x) : signInt(z) * a.cols);
    const innerB = ib + (sideX ? signInt(x) : signInt(z) * b.cols);
    links.push({ a, b, ia, ib, innerA, innerB });
  }
}

/** A held boundary supplies pressure but cannot leak volume out of the live domain. */
export function exchangeWater(link: FluidSeam, held: TimeEntity | undefined) {
  const { a, b, ia, ib, innerA, innerB } = link;
  if (a.destroyed || b.destroyed) return;
  const aFixed = a === held || a.driven || a.external;
  const bFixed = b === held || b.driven || b.external;
  if (aFixed && bFixed) return;
  const ma = coefficients(a), mb = coefficients(b);
  const flow = flux(a.state, at(ia), b.state, at(ib),
    (ma.pressure + mb.pressure) >> 1, (ma.damping + mb.damping) >> 1);
  if (!aFixed) {
    a.acceleration[ia] = a.acceleration[ia]! - flow;
    if (bFixed) a.acceleration[innerA] = a.acceleration[innerA]! + flow;
  }
  if (!bFixed) {
    b.acceleration[ib] = b.acceleration[ib]! + flow;
    if (aFixed) b.acceleration[innerB] = b.acceleration[innerB]! - flow;
  }
}

export function finishFluid(f: TimeEntity) {
  let crest = 0;
  for (let cell = 0; cell < f.acceleration.length; cell++) {
    const i = at(cell);
    const v = sat(f.state[i + 1]! + f.acceleration[cell]!);
    const h = sat(f.state[i]! + v);
    f.ring.set(i + 1, v);
    f.ring.set(i, h);
    crest = larger(crest, absInt(h));
  }
  if (f.liquid && stepLiquid(f)) {
    // Returned packet volume changes the reservoir after the stencil.
    // Keep deformation and flags on the same tick as the ground contact.
    crest = 0;
    for(let i=S.CELLS;i<f.liquidOffset;i+=2)crest=larger(crest,absInt(f.state[i]!));
  }
  f.ring.set(S.DEFORM, sat(crest));
  f.ring.set(S.FLAGS, crest ? f.state[S.FLAGS]! | F.DEFORMED : f.state[S.FLAGS]! & ~F.DEFORMED);
}

function immersion(f: TimeEntity, body: TimeEntity, p: Centre, cell: number) {
  if (cell < 0 || p.destroyed) return 0;
  const surface = f.state[S.Y]! + f.state[at(cell)]!;
  return clamp(surface - p.y + body.halfHeight, 0, 2 * body.halfHeight);
}

/** Swept kinematic displacement into live water. No excitation from a stationary pose. */
export function displace(f: TimeEntity, body: TimeEntity, start: Centre, end: Centre) {
  if (f.destroyed || !body.solid) return;
  const span = larger(absInt(end.x - start.x), absInt(end.z - start.z));
  const steps = clamp(1 + div(2 * span, f.cellSize), 1, 256);
  let p = start;
  let a = cellAt(f, start.x, start.z);
  let depth = immersion(f, body, start, a);
  for (let j = 1; j <= steps; j++) {
    const next = j === steps ? end : {
      x: start.x + mulDiv(end.x - start.x, j, steps),
      y: start.y + mulDiv(end.y - start.y, j, steps),
      z: start.z + mulDiv(end.z - start.z, j, steps), destroyed: start.destroyed,
    };
    const b = cellAt(f, next.x, next.z);
    const level = immersion(f, body, next, b);
    if (a !== b) {
      if (depth) disturb(f, a, -shr(depth, 4));
      if (level) disturb(f, b, shr(level, 4));
    } else if (level || depth) {
      const travel = absInt(next.x - p.x) + absInt(next.z - p.z);
      const wake = mulDiv(smaller(f.cellSize, travel), smaller(level, depth), f.cellSize);
      disturb(f, a, shr(level - depth + wake, 4));
    }
    p = next;
    a = b;
    depth = level;
  }
}

/** Apply buoyancy and the height gradient to the forward rigid body alone. */
export function buoyancy(f: TimeEntity, body: TimeEntity, reactions: SeamReaction[]) {
  if (f.destroyed || body.destroyed || !body.solid || body.kind !== 'dynamic') return;
  const p = body.centre;
  const i = cellAt(f, p.x, p.z);
  const depth = immersion(f, body, p, i);
  if (!depth) return;
  const west = i % f.cols ? i - 1 : i, east = (i + 1) % f.cols ? i + 1 : i;
  const north = i >= f.cols ? i - f.cols : i;
  const south = i + f.cols < f.rows * f.cols ? i + f.cols : i;
  const fluid = f.grain, grain = body.grain;
  const fraction = mulDiv(depth,Q,body.halfHeight * 2);
  const resistance = clamp(((grain.drag_coeff + fluid.drag_coeff) >> 4) + (fluid.viscosity >> 1),0,Q >> 1);
  const drag = mulDiv(fraction,resistance,Q);
  const horizontal = (a:number,b:number) => clamp(mulDiv(f.state[at(a)]! - f.state[at(b)]!,depth,
    4 * f.cellSize) - mulDiv(body.state[a === west && b === east ? S.VX : S.VZ]!,drag,Q),-Q,Q);
  // F_b = ρ_f g V_submerged. Divide by body mass and integrate one true tick.
  const lift = mulDiv(absInt(f.gravity) * fluid.density,fraction,HZ * Q * larger(1,grain.density));
  const still = !body.external && body.state[S.Y] === body.floor + body.halfHeight && !body.state[S.VY];
  const support = still ? larger(0,div(-body.gravity,HZ)) : 0;
  const up = clamp(larger(0,lift - support) + 2 * f.state[at(i)+1]! - mulDiv(body.state[S.VY]!,drag * 2,Q),-Q,Q);
  const correction = react(body, f, 'fluid', 0, 0, 0, horizontal(west, east), up, horizontal(north, south));
  if (correction) reactions.push(correction);
}
