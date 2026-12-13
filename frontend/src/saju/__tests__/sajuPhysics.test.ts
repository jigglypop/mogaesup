import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { Quaternion, Vector3 } from 'three';
import { initFromBytes } from 'thousand/hand';
import { beforeAll, expect, it, vi } from 'vitest';

import { createInitialBallState, kickIslandBallState, stepIslandBallPhysics } from '../scene/petIslandEnv';
import { SajuIslandPhysics } from '../scene/sajuPhysics';
import { createYardBody, impulseYardBody, stepYardBodyPhysics } from '../scene/yardPlayground';

beforeAll(() => {
  // Use the same packaged solver and adapter as CareGarden, without a browser fetch.
  initFromBytes(readFileSync(new URL('thousand_hand_bg.wasm', import.meta.resolve('thousand/hand'))));
});

const limits = { shoreRadiusAt: () => 22, shoreMargin: 2.5, rects: [] };
const spec = { id: 'yard', kind: 'ball', x: 1, z: -4, variant: 0 } as const;

async function setup() {
  const sim = new SajuIslandPhysics({
    islandId: 'ball-check',
    houseRects: [],
    roamLimits: limits,
    plantSpot: [-6, 2],
    bowlPos: [-6, 6],
    initialItems: [spec],
  });
  await vi.waitFor(() => expect(sim.isReady()).toBe(true));
  const ball = createInitialBallState();
  const yard = createYardBody(spec);
  const position = new Vector3();
  const rotation = new Quaternion();
  const yardPosition = new Vector3();
  const yardRotation = new Quaternion();
  let frame = 0;

  function advance(count: number) {
    for (let i = 0; i < count; i++) {
      sim.stepFrame(++frame / 60, 1 / 60);
      sim.syncBallToScene(ball, position, rotation, 1 / 60);
      sim.syncYardItemToScene(yard.id, yard, yardPosition, yardRotation, 1 / 60);
    }
  }

  function expectStill(count: number) {
    const rest = [position.clone(), rotation.clone(), yardPosition.clone(), yardRotation.clone()];
    for (let i = 0; i < count; i++) {
      advance(1);
      expect([position, rotation, yardPosition, yardRotation]).toEqual(rest);
    }
    expect([ball.vx, ball.vy, ball.vz, yard.vx, yard.vy, yard.vz]).toEqual([0, 0, 0, 0, 0, 0]);
  }

  advance(60);
  return { sim, advance, expectStill, position, rotation, yardPosition, yardRotation };
}

it('rolls both balls after one kick, settles completely, and accepts another kick', async () => {
  const { sim, advance, expectStill, position, rotation, yardPosition, yardRotation } = await setup();
  try {
    expect(sim.kickBall(1, 0, 3.7, 2.9)).toBe(true);
    expect(sim.kickYardItem(spec.id, 1, 0, 1.1)).toBe(true);
    advance(60);
    expect(position.x).toBeGreaterThan(0.5);
    expect(yardPosition.x).toBeGreaterThan(spec.x + 0.5);
    expect(rotation.angleTo(new Quaternion())).toBeGreaterThan(0.1);
    expect(yardRotation.angleTo(new Quaternion())).toBeGreaterThan(0.1);
    expect(window.__SAJU_PHYSICS__?.snapshot().ballPose).toEqual([...position.toArray(), ...rotation.toArray()]);
    expectStill(660);

    const before = position.clone();
    const yardBefore = yardPosition.clone();
    sim.kickBall(-1, 0);
    sim.kickYardItem(spec.id, -1, 0);
    advance(120);
    expect(position.x).toBeLessThan(before.x - 0.5);
    expect(yardPosition.x).toBeLessThan(yardBefore.x - 0.5);
    expectStill(120);
  } finally {
    sim.dispose();
  }
});

it.each(['pet', 'walker'])('allows a new %s contact to move a stopped ball and settle again', async (actor) => {
  const { sim, advance, expectStill, position, rotation } = await setup();
  try {
    sim.kickBall(1, 0, 3.7, 2.9);
    advance(120);
    expectStill(60);
    const { x, z } = position;
    const before = rotation.clone();
    for (let i = 0; i < 23; i++) {
      const actorX = x - 0.8 + i * 0.035;
      if (actor === 'pet') sim.syncActorKinematics(new Map([['pet', [actorX, z] as const]]), null);
      else sim.syncActorKinematics(new Map(), [actorX, 0, z]);
      advance(1);
    }
    expect(position.x - x).toBeGreaterThan(0.25);
    expect(rotation.angleTo(before)).toBeGreaterThan(0.1);
    sim.syncActorKinematics(new Map(), null);
    advance(240);
    expectStill(120);
  } finally {
    sim.dispose();
  }
});

it.each([20, 30, 60])('stops both fallback balls at %i fps', (fps) => {
  const ball = createInitialBallState();
  const yard = createYardBody(spec);
  kickIslandBallState(ball, 1, 0, 3.7, 2.9);
  impulseYardBody(yard, 1, 0, 1.1);
  const advance = () => {
    stepIslandBallPhysics(ball, 1 / fps, limits, []);
    stepYardBodyPhysics(yard, 1 / fps, limits, []);
  };
  for (let i = 0; i < fps * 10; i++) advance();
  expect([ball.vx, ball.vy, ball.vz, yard.vx, yard.vy, yard.vz]).toEqual([0, 0, 0, 0, 0, 0]);
  const rest = [{ ...ball }, { ...yard }];
  advance();
  expect([ball, yard]).toEqual(rest);
});
