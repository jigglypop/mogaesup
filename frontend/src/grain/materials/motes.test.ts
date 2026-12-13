import { describe, expect, it } from 'vitest';
import { Q } from '../rewind/fixed';
import { clothDepth, clothLift, motePose, mulQ, normalizeView, spritePose, wave } from './motes';

const identity = () => new Int32Array([Q,0,0,0, 0,Q,0,0, 0,0,Q,0, 0,0,0,Q]);
const view = new Int32Array([Q,0,0,0, 0,Q,0,0, 0,0,Q,0, 0,0,Q,0]);
const world = identity();
const half = Q >> 1;
function sample(kind: number, tick: number, seed = Q >> 3) {
  const out = new Int32Array(16);
  const alpha = motePose(out, view, world, tick, kind, seed, half, 2 * Q, 3 * Q >> 2, -Q, Q, -3 * Q);
  return [out[12]!, out[13]!, out[14]!, out[0]!, out[5]!, alpha];
}

// Authored animation samples recorded before conversion. Each row stores
// center, width, height and opacity on the same Q16 grid as the kernel.
const reference = [
  [0, [
    [-65536, 65536, -196608, 49152, 49152, 47563],
    [-87471, 78074, -228218, 49152, 49152, 19283],
    [-68871, 69632, -199178, 45466, 45466, 57344],
    [-55912, 69632, -197120, 30106, 30106, 31109],
    [-97000, 49152, -164079, 49152, 40851, 65536],
    [-45925, 65536, -220951, 93389, 29491, 34764],
    [-64623, 85050, -196608, 23417, 50737, 65536],
  ]],
  [317, [
    [-65536, 65536, -196608, 49152, 49152, 47260],
    [-79888, 51123, -206455, 49152, 49152, 57946],
    [-64016, 97457, -182781, 20423, 20423, 1693],
    [-44631, 86944, -210595, 74252, 74252, 4883],
    [-33415, 7602, -192728, 49152, 15800, 65536],
    [-61833, 65536, -201523, 93389, 29491, 28421],
    [-66678, 81976, -196608, 19728, 42744, 65536],
  ]],
] as const;

describe('fixed actor overlays', () => {
  it('keeps the edges of the direction table continuous, signed and periodic', () => {
    expect([0, 16384, 32768, 49152, Q].map(wave)).toEqual([0, Q, 0, -Q, 0]);
    for (let p = 1; p < Q; p += 233) {
      expect(wave(-p) + wave(p)).toBe(0);
      expect(wave(p + Q)).toBe(wave(p));
      expect(Math.abs(wave(p + 1) - wave(p))).toBeLessThanOrEqual(7);
    }
  });

  it('preserves signed products larger than one and halfway rounding', () => {
    for (const a of [-217 * Q, -Q - 1637, -1, 0, half, Q, 3 * Q + 208]) {
      for (const b of [-5 * Q - 3915, -half, -1, 0, half, Q - 1, Q, 17 * Q + 5]) {
        expect(mulQ(a, b)).toBe(Number((BigInt(a) * BigInt(b) + 32768n) >> 16n));
      }
    }
  });

  it('pins cloth to its pole and keeps the authored starting shape and motion', () => {
    for (const [tick, middle, end] of [[0,-2436,4052], [60,3821,-7564], [317,432,-3950]] as const) {
      expect(clothDepth(tick, 0)).toBe(0);
      expect(Math.abs(clothDepth(tick, half) - middle)).toBeLessThan(3);
      expect(Math.abs(clothDepth(tick, Q) - end)).toBeLessThan(3);
    }
    expect(clothLift(0)).toBe(0);
    expect(clothLift(-Q)).toBe(-22938);
  });

  it('keeps all seven effects at their reference pose on first draw and after seeking', () => {
    for (const [tick, rows] of reference) {
      rows.forEach((expected, kind) => {
        const actual = sample(kind, tick);
        actual.forEach((value, i) => expect(Math.abs(value - expected[i]!)).toBeLessThanOrEqual(16));
        sample(kind, 2147483647);
        expect(sample(kind, tick)).toEqual(actual);
      });
    }
  });

  it('returns to the same rising particle state on an exact period with no phase drift', () => {
    for (const tick of [0, 299, 120001]) {
      expect(sample(2, tick)).toEqual(sample(2, tick + 1200));
      expect(sample(3, tick)).toEqual(sample(3, tick + 600));
    }
    expect(sample(2, 0, 0)[5]).toBe(Q);
    expect(sample(3, 0, 0)[5]).toBe(0);
    expect(sample(4, 0, 0)[5]).toBe(0);
    for (let tick = 0; tick <= 600; tick += 19) {
      for (let kind = 0; kind < 7; kind++) {
        const state = sample(kind, tick);
        expect(state.every(Number.isInteger)).toBe(true);
        expect(state[3]).toBeGreaterThan(0);
        expect(state[4]).toBeGreaterThan(0);
        expect(state[5]).toBeGreaterThanOrEqual(0);
        expect(state[5]).toBeLessThanOrEqual(Q);
      }
    }
  });

  it('retains world placement, camera-facing axes, sprite pivot and screen scale', () => {
    const out = new Int32Array(16);
    const camera = new Int32Array([0,2*Q,0,0, -3*Q,0,0,0, 0,0,Q,0, 0,0,Q,0]);
    normalizeView(camera);
    const m = identity();
    m[0] = 2 * Q; m[12] = -Q; m[13] = Q; m[14] = -4 * Q;
    spritePose(out, camera, m, true, 0, 0, half);
    expect(Array.from(out)).toEqual([0,2*Q,0,0, -Q,0,0,0, 0,0,Q,0, -Q,2*Q,-4*Q,Q]);
    spritePose(out, view, m, false, 0, half, half);
    expect(out[0]).toBe(8 * Q);
    expect(out[5]).toBe(4 * Q);
    spritePose(out, view, m, true, 102944, half, half);
    expect(out[0]).toBe(0);
    expect(out[1]).toBe(2 * Q);
    expect(out[4]).toBe(-Q);
    motePose(out, view, m, 0, 0, 0, 0, 0, Q, 3 * Q, -Q, Q);
    expect(Array.from(out.slice(12))).toEqual([5 * Q, 0, -3 * Q, Q]);
  });
});
