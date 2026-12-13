import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { Quaternion, Vector3 } from '../../grain/scene';
import { initFromBytes } from 'thousand/hand';
import { Quaternion as EyeQuaternion, Vector3 as EyeVector3 } from 'thousand/scene';
import { beforeAll, expect, it, vi } from 'vitest';

import { CARE_YARD } from '../scene/estate/layout';
import { createInitialBallState, kickIslandBallState, stepIslandBallPhysics } from '../scene/petIslandEnv';
import { readIslandBodies, SajuIslandPhysics } from '../scene/sajuPhysics';
import { ISLANDS, shoreAt } from '../scene/terrain';
import { createYardBody, DEFAULT_BOWL_POS, defaultIslandYardLayout, impulseYardBody, stepYardBodyPhysics } from '../scene/yardPlayground';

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
    // Compare every component exactly. A cloned quaternion owns a new change callback.
    const poses = () => [
      position.x, position.y, position.z, rotation.x, rotation.y, rotation.z, rotation.w,
      yardPosition.x, yardPosition.y, yardPosition.z, yardRotation.x, yardRotation.y, yardRotation.z, yardRotation.w,
    ];
    const rest = poses();
    for (let i = 0; i < count; i++) {
      advance(1);
      expect(poses()).toEqual(rest);
    }
    expect([ball.vx, ball.vy, ball.vz, yard.vx, yard.vy, yard.vz]).toEqual([0, 0, 0, 0, 0, 0]);
  }

  advance(60);
  return { sim, advance, expectStill, position, rotation, yardPosition, yardRotation };
}

it('matches the original home island at spawn and every idle tick for five seconds', async () => {
  // Same house footprint, shore and local yard defaults as CareGarden. No scripted actors.
  const rects = [{ minX: -3.7, maxX: 3.7, minZ: -6.2, maxZ: 1 }];
  const sim = new SajuIslandPhysics({
    islandId: 'home-check',
    houseRects: rects,
    roamLimits: { shoreRadiusAt: angle => shoreAt(ISLANDS.home, angle), shoreMargin: 2.6, rects },
    plantSpot: [CARE_YARD[0] - 0.58, CARE_YARD[1]],
    bowlPos: DEFAULT_BOWL_POS,
    initialItems: defaultIslandYardLayout().items,
    initialBall: createInitialBallState(),
  });
  try {
    await vi.waitFor(() => expect(sim.isReady()).toBe(true));
    const bodies = readIslandBodies();
    expect(bodies).toHaveLength(30);
    expect(bodies.filter(body => body.motion === 'static')).toHaveLength(29);
    expect(bodies.filter(body => body.kind === 'shore')).toHaveLength(24);
    expect(bodies[0]).toMatchObject({ id: 'floor', shape: 'box', halfExtents: [42, 0.5, 42] });
    expect(bodies[29]).toMatchObject({
      id: 'island-ball', handle: 29, rawIndex: 29, shape: 'sphere', halfExtents: [0.14, 0.14, 0.14],
    });
    const poses = () => readIslandBodies().map(body => [...body.position, ...body.rotation]);
    const frames = [poses()];
    for (let tick = 1; tick <= 300; tick++) {
      sim.stepFrame(tick / 60, 1 / 60);
      frames.push(poses());
    }
    // Frozen from 5a63829 using getBodyPose(handle) in creation order, XYZ + XYZW.
    expect(createHash('sha256').update(JSON.stringify(frames)).digest('hex'))
      .toBe('f50ead8c3e70e1c08b24c92ffd482b88787f7a1b87357a57f755da3f1a042ae3');
    expect(frames[300]).toEqual(frames[60]);

    const position = new EyeVector3();
    const rotation = new EyeQuaternion();
    expect(sim.syncBallToScene(createInitialBallState(), position, rotation, 1 / 60)).toBe(true);
    expect([...position.toArray(), ...rotation.toArray()]).toEqual(frames[300]![29]);
  } finally {
    sim.dispose();
  }
  expect(readIslandBodies()).toHaveLength(0);
});

it('rolls both balls after one kick, settles completely, and accepts another kick', async () => {
  const { sim, advance, expectStill, position, rotation, yardPosition, yardRotation } = await setup();
  try {
    expect(sim.kickBall(1, 0, 3.7, 2.9)).toBe(true);
    expect(sim.kickYardItem(spec.id, 1, 0, 1.1)).toBe(true);
    advance(12);
    // A kick through the centre supplies no torque until contact.
    expect(rotation.angleTo(new Quaternion())).toBeLessThan(0.001);
    advance(48);
    expect(position.x).toBeGreaterThan(0.5);
    expect(yardPosition.x).toBeGreaterThan(spec.x + 0.5);
    expect(rotation.angleTo(new Quaternion())).toBeGreaterThan(0.1);
    expect(yardRotation.angleTo(new Quaternion())).toBeGreaterThan(0.1);
    expect(window.__SAJU_PHYSICS__?.snapshot().ballPose).toEqual([...position.toArray(), ...rotation.toArray()]);
    const landing = position.clone();
    const atLanding = rotation.clone();
    const yardLanding = yardPosition.clone();
    advance(10);
    expect(position.y).toBeCloseTo(0.14, 3);
    expect(position.x - landing.x).toBeGreaterThan(0.12);
    expect(yardPosition.x - yardLanding.x).toBeGreaterThan(0.12);
    // Over ten ticks the contact speed and physical angular speed must agree.
    const distance = position.x - landing.x;
    expect(Math.abs(rotation.angleTo(atLanding) * 0.14 - distance)).toBeLessThan(0.01);
    advance(170);
    expectStill(660);

    const before = position.clone();
    const yardBefore = yardPosition.clone();
    sim.kickBall(-1, 0);
    sim.kickYardItem(spec.id, -1, 0);
    advance(240);
    expect(position.x).toBeLessThan(before.x - 0.5);
    expect(yardPosition.x).toBeLessThan(yardBefore.x - 0.5);
    expectStill(120);
  } finally {
    sim.dispose();
  }
});

it.each([0.85, 2.45, 4.35, 5.6])('stops both translation and spin after a single diagonal kick at %f rad', async (angle) => {
  const { sim, advance, expectStill, position } = await setup();
  try {
    const start = position.clone();
    sim.kickBall(Math.cos(angle), Math.sin(angle), 3.7, 2.9);
    advance(240);
    expect(position.distanceTo(start)).toBeGreaterThan(2);
    expect(position.distanceTo(start)).toBeLessThan(5);
    expectStill(600);
  } finally {
    sim.dispose();
  }
});

it.each(['pet', 'walker'])('allows a new %s contact to move a stopped ball and settle again', async (actor) => {
  const { sim, advance, expectStill, position, rotation } = await setup();
  try {
    sim.kickBall(1, 0, 3.7, 2.9);
    advance(240);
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
    const bodies = readIslandBodies();
    expect(bodies.find(body => body.id === 'island-ball')?.position).toEqual(position.toArray());
    expect(bodies.find(body => body.id === spec.id)?.kind).toBe('ball');
    expect(bodies.find(body => body.kind === actor)).toMatchObject({
      motion: 'kinematic', shape: 'capsule', id: actor,
      halfExtents: actor === 'pet' ? [0.24, 0.14 + 0.24, 0.24] : [0.28, 0.2 + 0.28, 0.28],
    });
    sim.syncActorKinematics(new Map(), null);
    expect(readIslandBodies().some(body => body.kind === actor)).toBe(false);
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

it.each([
  { actor: 'walking', speed: 4.2 },
  { actor: 'running', speed: 8.5 },
  { actor: 'pet', speed: 2.05 },
])('keeps a single $actor contact consistent across render rates', async ({ actor, speed }) => {
  async function measure(fps: number) {
    const { sim, position } = await setup();
    const { x, z } = position;
    const world = sim['world']!;
    const handle = sim['ballHandle'];
    const step = world.step.bind(world);
    let peakSpeed = 0;
    let distance = 0;
    // Measure every solver tick. Render deltas miss impact peaks at low FPS.
    const probe = vi.spyOn(world, 'step').mockImplementation(() => {
      step();
      const v = world.getLinearVelocity(handle);
      const p = world.getBodyPose(handle).pos;
      peakSpeed = Math.max(peakSpeed, Math.hypot(v.x, v.z));
      distance = Math.max(distance, Math.hypot(p.x - x, p.z - z));
    });
    try {
      // Start behind the ball and approach once. The pet stops exactly at 0.5 s.
      const approach = actor === 'pet' ? speed * 0.5 : 1;
      for (let frame = 0; frame <= fps * 5; frame++) {
        const actorX = x + Math.min(0, speed * frame / fps - approach);
        if (actor === 'pet') sim.syncActorKinematics(new Map([['pet', [actorX, z] as const]]), null);
        else sim.syncActorKinematics(new Map(), [actorX, 0, z]);
        if (frame > 0) sim.stepFrame(1 + frame / fps, 1 / fps);
      }
      return { peakSpeed, distance };
    } finally {
      probe.mockRestore();
      sim.dispose();
    }
  }

  const reference = await measure(60);
  expect(reference.peakSpeed).toBeGreaterThan(0);
  expect(reference.distance).toBeGreaterThan(0.25);
  for (const fps of [20, 30, 120]) {
    const result = await measure(fps);
    expect(result.peakSpeed).toBeCloseTo(reference.peakSpeed, 2);
    expect(result.distance).toBeCloseTo(reference.distance, 2);
  }
});
