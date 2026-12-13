import { describe, expect, it, vi } from 'vitest';
import { grassBasis, GrassMotion } from './grass';

const base = [0, 0, 16384, 0, 16384, 0, -16384, 0, 0] as const;
const pose = Object.freeze({
  instanceId: 11, blasId: 2, matId: -1,
  tx: 3700, ty: 78, tz: -4088, rotQ14: base, scaleQ10: 945, invScaleQ14: 18123, flags: 17,
});
const scene = {};
const tuft = (index: number) => ({ index, pose, hidden: false });

describe('integer tuft projection', () => {
  it('starts unmodified, writes changed bends once, and restores the exact authored pose', () => {
    const grass = [tuft(11), tuft(1)];
    const field = vi.fn(() => -129);
    const engine = { setDynamicInstancePose: vi.fn() };
    const motion = new GrassMotion();
    const sync = (tick: number) => motion.sync(engine, scene, grass, tick, field);
    sync(0);
    sync(3);
    expect(field).not.toHaveBeenCalled();
    sync(4);
    expect(field).toHaveBeenCalledWith(pose.tx, pose.tz);
    expect(engine.setDynamicInstancePose.mock.calls.map(([slot]) => slot)).toEqual([1,11]);
    expect(engine.setDynamicInstancePose).toHaveBeenCalledWith(1, [3700, 78, -4088], grassBasis(base, -128));
    sync(4);
    sync(8);
    expect(engine.setDynamicInstancePose).toHaveBeenCalledTimes(2);
    field.mockReturnValue(0);
    sync(12);
    expect(engine.setDynamicInstancePose).toHaveBeenLastCalledWith(11, [3700, 78, -4088], base);
    expect(pose.rotQ14).toBe(base);
    expect(pose.scaleQ10).toBe(945);
  });

  it('never moves a covered tuft or reapplies a stale sample when the TLAS is replaced', () => {
    const item = tuft(8);
    const grass = [item];
    const engine = { setDynamicInstancePose: vi.fn() };
    const field = vi.fn(() => 4096);
    const motion = new GrassMotion();
    motion.sync(engine, scene, grass, 0, field);
    item.hidden = true;
    motion.sync(engine, scene, grass, 4, field);
    expect(field).not.toHaveBeenCalled();
    item.hidden = false;
    motion.sync(engine, scene, grass, 8, field);
    expect(engine.setDynamicInstancePose).toHaveBeenCalledTimes(1);
    const restored = {};
    motion.sync(engine, restored, grass, 12, field);
    expect(engine.setDynamicInstancePose).toHaveBeenCalledTimes(1);
    motion.sync(engine, restored, grass, 16, field);
    expect(engine.setDynamicInstancePose).toHaveBeenCalledTimes(2);
  });

  it('bounds the integer squared norm error and holds the heading for all quantized bends', () => {
    for (let bend = -4096; bend <= 4096; bend += 32) {
      const r = grassBasis(base, bend);
      const delta = r[1] * r[1] + r[4] * r[4] - 16384 * 16384;
      expect(Math.abs(delta)).toBeLessThan(32768);
      expect(r[1]).toBe(2 * bend);
      expect(r[2] * r[1] + r[5] * r[4]).toBe(0);
      expect(r.slice(6)).toEqual(base.slice(6));
    }
  });
});
