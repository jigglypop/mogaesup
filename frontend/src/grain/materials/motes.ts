import { Q, div, normFromSquare, square } from '../rewind/fixed';

// Positions, directions, dimensions, intensities and turns all use Q16.
// A fixed, quarter-turn direction table and six interpolation bits cover
// every possible heading. Negative and wrapped headings share endpoints.
const quarter = new Int32Array([
  0, 402, 804, 1206, 1608, 2010, 2412, 2814, 3216, 3617, 4019, 4420, 4821, 5222, 5623, 6023,
  6424, 6824, 7224, 7623, 8022, 8421, 8820, 9218, 9616, 10014, 10411, 10808, 11204, 11600, 11996, 12391,
  12785, 13180, 13573, 13966, 14359, 14751, 15143, 15534, 15924, 16314, 16703, 17091, 17479, 17867, 18253, 18639,
  19024, 19409, 19792, 20175, 20557, 20939, 21320, 21699, 22078, 22457, 22834, 23210, 23586, 23961, 24335, 24708,
  25080, 25451, 25821, 26190, 26558, 26925, 27291, 27656, 28020, 28383, 28745, 29106, 29466, 29824, 30182, 30538,
  30893, 31248, 31600, 31952, 32303, 32652, 33000, 33347, 33692, 34037, 34380, 34721, 35062, 35401, 35738, 36075,
  36410, 36744, 37076, 37407, 37736, 38064, 38391, 38716, 39040, 39362, 39683, 40002, 40320, 40636, 40951, 41264,
  41576, 41886, 42194, 42501, 42806, 43110, 43412, 43713, 44011, 44308, 44604, 44898, 45190, 45480, 45769, 46056,
  46341, 46624, 46906, 47186, 47464, 47741, 48015, 48288, 48559, 48828, 49095, 49361, 49624, 49886, 50146, 50404,
  50660, 50914, 51166, 51417, 51665, 51911, 52156, 52398, 52639, 52878, 53114, 53349, 53581, 53812, 54040, 54267,
  54491, 54714, 54934, 55152, 55368, 55582, 55794, 56004, 56212, 56418, 56621, 56823, 57022, 57219, 57414, 57607,
  57798, 57986, 58172, 58356, 58538, 58718, 58896, 59071, 59244, 59415, 59583, 59750, 59914, 60075, 60235, 60392,
  60547, 60700, 60851, 60999, 61145, 61288, 61429, 61568, 61705, 61839, 61971, 62101, 62228, 62353, 62476, 62596,
  62714, 62830, 62943, 63054, 63162, 63268, 63372, 63473, 63572, 63668, 63763, 63854, 63944, 64031, 64115, 64197,
  64277, 64354, 64429, 64501, 64571, 64639, 64704, 64766, 64827, 64884, 64940, 64993, 65043, 65091, 65137, 65180,
  65220, 65259, 65294, 65328, 65358, 65387, 65413, 65436, 65457, 65476, 65492, 65505, 65516, 65525, 65531, 65535,
  65536,
]);
const half = Q >> 1;
const quadrant = Q >> 2;
const mask = Q - 1;

export function wave(heading: number) {
  let arc = heading & (quadrant - 1);
  if (heading & quadrant) arc = quadrant - arc;
  const index = arc >> 6;
  const a = quarter[index]!;
  const b = quarter[index + 1] ?? a;
  const value = a + ((Math.imul(b - a, arc & 63) + 32) >> 6);
  return heading & half ? -value | 0 : value;
}

// Signed high word plus unsigned low word avoids losing the carry for
// products larger than one unit, including a negative world coordinate.
export const mulQ = (a: number, b: number) => Math.imul(a >> 16, b)
  + Math.imul(a & mask, b >> 16) + ((Math.imul(a & mask, b & mask) + half) >>> 16);

// The authored rates are hundredths of a radian per second. Round each
// rate once to a Q32 turn increment at 60 Hz. imul wraps the full turn
// before extracting the high word, so seeking doesn't integrate any error.
const step = (rate: number) => Math.imul(rate, 113927) + ((Math.imul(rate, 35778) + half) >> 16);
const heading = (tick: number, rate: number) => (Math.imul(tick, step(rate)) + half) >>> 16;
const offset = (seed: number, radians: number) =>
  mulQ(seed, Math.imul(radians, 10430) + ((Math.imul(radians, 24796) + half) >> 16));
const cycle = (tick: number, rate: number, seed: number) =>
  (seed + div((Math.imul(tick % 6000, rate) % 6000) * Q, 6000)) & mask;
function fade(low: number, high: number, x: number) {
  if (x <= low) return 0;
  if (x >= high) return Q;
  const f = div((x - low) * Q, high - low);
  return mulQ(mulQ(f, f), 3 * Q - 2 * f);
}

export function clothDepth(tick: number, u: number) {
  const main = wave(heading(tick, 420) - mulQ(u, 57367));
  const ripple = wave(heading(tick, 230) - mulQ(u, 32334));
  return mulQ(u, mulQ(5898, main) + mulQ(2621, ripple));
}
export const clothLift = (depth: number) => mulQ(22938, depth);

function axisSize(m: Int32Array, j: number) {
  return normFromSquare(square(m[j]!) + square(m[j + 1]!) + square(m[j + 2]!));
}

// Three column-major unit axes in the first 12 slots. The final 4 slots
// carry the inverse camera's Z row for fixed-screen-size sprites.
export function normalizeView(view: Int32Array) {
  for (let i = 0; i < 12; i += 4) {
    const length = axisSize(view, i);
    if (length === Q || !length) continue;
    for (let j = i; j < i + 3; j++) view[j] = div(view[j]! * Q, length);
  }
}

function billboard(out: Int32Array, view: Int32Array, x: number, y: number, z: number,
    width: number, height: number, angle = 0, cx = half, cy = half) {
  const turn = (Math.imul(angle, 10430) + mulQ(angle, 24796) + half) >>> 16;
  const up = wave(turn), right = wave(turn + quadrant);
  for (let j = 0; j < 3; j++) {
    const a = view[j]!, b = view[4 + j]!;
    const u = mulQ(width, mulQ(a, right) + mulQ(b, up));
    const v = mulQ(height, mulQ(b, right) - mulQ(a, up));
    out[j] = u;
    out[4 + j] = v;
    out[8 + j] = view[8 + j]!;
    out[12 + j] = (j === 0 ? x : j === 1 ? y : z) + mulQ(half - cx, u) + mulQ(half - cy, v);
  }
  out[3] = out[7] = out[11] = 0;
  out[15] = Q;
}

export function spritePose(out: Int32Array, view: Int32Array, world: Int32Array,
    attenuate: boolean, rotation: number, cx: number, cy: number) {
  const x = world[12]!, y = world[13]!, z = world[14]!;
  const scale = attenuate ? Q : -(mulQ(x, view[12]!) + mulQ(y, view[13]!) + mulQ(z, view[14]!) + view[15]!);
  billboard(out, view, x, y, z, mulQ(axisSize(world, 0), scale), mulQ(axisSize(world, 4), scale), rotation, cx, cy);
}

const transform = (m: Int32Array, j: number, x: number, y: number, z: number) =>
  mulQ(m[j]!, x) + mulQ(m[4 + j]!, y) + mulQ(m[8 + j]!, z) + m[12 + j]!;

// aWay and aLook preserve the seven existing kinds and authored seeds.
// Write the full model matrix in place and return its opacity. No scratch
// state is shared across actors or simulation ticks.
export function motePose(out: Int32Array, view: Int32Array, world: Int32Array, tick: number,
    kind: number, seed: number, reach: number, fall: number, size: number, x: number, y: number, z: number) {
  let sx = Q, sy = Q, alpha = Q;
  switch (kind) {
    case 0: // lamp halo
      alpha = 56361 + mulQ(9175, wave(heading(tick, 230) + offset(seed, 40)));
      break;
    case 1: // firefly
      x += mulQ(reach, wave(heading(tick, 37) + offset(seed, 31)));
      y += mulQ(reach, mulQ(29491, wave(heading(tick, 53) + offset(seed, 17))));
      z += mulQ(reach, wave(heading(tick, 29) + offset(seed, 23) + quadrant));
      alpha = fade(16384, 58982, half + (wave(heading(tick, 130) + offset(seed, 50)) >> 1));
      break;
    case 2: { // ember
      const f = cycle(tick, 35, seed);
      x += mulQ(14418, wave(offset(f, 7) + offset(seed, 20)));
      y += mulQ(f, reach);
      z += mulQ(14418, wave(offset(f, 5) + offset(seed, 9) + quadrant));
      size = mulQ(size, Q - mulQ(f, 39322));
      alpha = Q - f;
      break;
    }
    case 3: { // smoke
      const f = cycle(tick, 10, seed);
      x += mulQ(9175, wave(offset(f, 3) + offset(seed, 12))) + mulQ(55706, mulQ(f, f));
      y += mulQ(f, reach);
      z -= mulQ(f, f) >> 1;
      size = mulQ(size, mulQ(f, 111411) + 26214);
      alpha = mulQ(40632, mulQ(fade(0, 7864, f), mulQ(Q - f, Q - f)));
      break;
    }
    case 4: { // petal
      const f = cycle(tick, 6, seed);
      const r = mulQ(reach, mulQ(Math.imul(seed, 7) & mask, 49152) + 16384);
      x += mulQ(wave(offset(seed, 91)), r) + mulQ(f, 98304) + (wave(offset(f, 9) + offset(seed, 30)) >> 2);
      y -= mulQ(f, fall);
      z += mulQ(wave(offset(seed, 57) + quadrant), r) + (wave(offset(f, 7) + offset(seed, 11)) >> 2);
      sy = mulQ(wave(heading(tick, 300) + offset(seed, 70)), 29491) + 36045;
      alpha = mulQ(fade(0, 5243, f), Q - fade(58982, Q, f));
      break;
    }
    case 5: // mist
      x += mulQ(reach, wave(heading(tick, 10) + offset(seed, 20)));
      z += mulQ(reach, wave(heading(tick, 13) + offset(seed, 31) + quadrant));
      sx = 124518;
      sy = 39322;
      alpha = mulQ(wave(heading(tick, 30) + offset(seed, 9)), 13107) + 22938;
      break;
    case 6: // flame
      size = mulQ(size, mulQ(wave(heading(tick, 1300) + offset(seed, 40)), 9175)
        + 55050 + mulQ(wave(heading(tick, 2300) + offset(seed, 11)), 5898));
      x += mulQ(mulQ(wave(heading(tick, 900) + offset(seed, 5)), size), 2621);
      y += size >> 1;
      sx = 39322;
      sy = 85197;
      break;
  }
  billboard(out, view, transform(world, 0, x, y, z), transform(world, 1, x, y, z),
    transform(world, 2, x, y, z), mulQ(size, sx), mulQ(size, sy));
  return alpha;
}
