import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { initFromBytes } from 'thousand/hand';
import type { ThousandHandAdapter } from 'thousand/switch';
import { beforeAll, expect, it, vi } from 'vitest';

import { readIslandBodies, SajuIslandPhysics } from '../../saju/scene/sajuPhysics';
import { Q, S } from './index';
import { releaseIslandTime, stepIslandFallback, timeWorld } from './island';

beforeAll(() => {
  initFromBytes(readFileSync(new URL('thousand_hand_bg.wasm', import.meta.resolve('thousand/hand'))));
});

async function openIsland() {
  const sim = new SajuIslandPhysics({
    islandId: 'native-rewind', houseRects: [{ minX:-3.7, maxX:3.7, minZ:-6.2, maxZ:1 }],
    roamLimits: { shoreRadiusAt: () => 22, shoreMargin: 2.5, rects: [] },
    plantSpot: [-6,2], bowlPos: [-6,6],
    initialItems: [{ id:'yard', kind:'ball', x:-5, z:-4, variant:0 }],
  });
  await vi.waitFor(() => expect(sim.isReady()).toBe(true));
  const adapter = Reflect.get(sim, 'world') as ThousandHandAdapter;
  let elapsed = 0;
  function advance(ticks: number) {
    for (let i=0; i<ticks; i++) {
      elapsed++;
      sim.stepFrame(elapsed / 60, 1 / 60);
    }
  }
  function raw(id: string) {
    const b = readIslandBodies().find(item=>item.id===id)!;
    // Position, quaternion, linear and angular rates exactly as held by WASM.
    return adapter.world._state(b.rawIndex).slice(0,13);
  }
  return { sim, advance, raw };
}

it('keeps native body IDs and records once per actual Hand tick, with no second render tick', async () => {
  const {sim,advance} = await openIsland();
  try {
    const start = timeWorld.tick;
    advance(60);
    expect(timeWorld.tick - start).toBe(60);
    expect(stepIslandFallback(1 / 60)).toBe(0);
    expect(timeWorld.tick - start).toBe(60);
    expect(timeWorld.get('island-ball')).toBeDefined();
    expect(timeWorld.get('yard')).toBeDefined();
    expect(timeWorld.get('house:0')).toBeUndefined();
    expect(timeWorld.get('shore:0')).toBeUndefined();
    expect(timeWorld.get('floor')).toBeUndefined();
    sim.stepFrame(2,3 / 60);
    sim.stepFrame(2,3 / 60);
    expect(timeWorld.tick - start).toBe(63);
    sim.syncActorKinematics(new Map([['pet-id',[2,5]]]), [2,0,3]);
    expect(timeWorld.get('pet-id')!.kind).toBe('kinematic');
    expect(timeWorld.get('walker')!.kind).toBe('kinematic');
    sim.syncActorKinematics(new Map(),null);
    expect(timeWorld.get('pet-id')).toBeUndefined();
    expect(timeWorld.get('walker')).toBeUndefined();
    sim.syncYardItems([]);
    expect(timeWorld.get('yard')).toBeUndefined();
  } finally { sim.dispose(); }
  expect(timeWorld.entities.size).toBe(0);
  expect(stepIslandFallback(1/60)).toBe(1);
});

it('restores exact native Q20 spin and Q16 position, resumes motion and leaves an independent sphere live', async () => {
  const { sim, advance, raw } = await openIsland();
  const id = 'island-ball';
  try {
    advance(15);
    expect(sim.kickBall(0.8,0.6,4.1,1.5)).toBe(true);
    advance(37);
    const entity = timeWorld.get(id)!;
    const expected = raw(id);
    expect(expected.slice(10).some(v=>v!==0n)).toBe(true);
    expect(entity.state[S.QTAIL]).not.toBe(0);
    const state = entity.state.slice();
    advance(43);
    const future = raw(id);
    expect(future).not.toEqual(expected);
    expect(sim.kickYardItem('yard', -1, 0)).toBe(true);
    const otherBefore = raw('yard');
    const tick = timeWorld.tick;
    timeWorld.hold(id);
    expect(timeWorld.seek(43)).toBe(43);
    expect(sim.kickBall(1,0)).toBe(false);
    advance(30);
    expect(entity.state).toEqual(state);
    expect(raw(id)).toEqual(expected);
    expect(timeWorld.tick).toBe(tick+30);
    expect(raw('yard')).not.toEqual(otherBefore);
    timeWorld.play(43);
    advance(1);
    expect(raw(id)).toEqual(future);
    timeWorld.rewind(43);
    releaseIslandTime();
    expect(raw(id)).toEqual(expected);
    expect(timeWorld.held).toBeNull();
    advance(1);
    expect(raw(id)).not.toEqual(expected);
    advance(650);
    expect(raw(id).slice(7)).toEqual(new BigInt64Array(6));
  } finally { sim.dispose(); }
});

it('writes a real swept boundary impulse to Hand without moving the held object', async () => {
  const {sim, advance, raw} = await openIsland();
  const id = 'held-kinematic-test';
  try {
    advance(12);
    const p = raw('island-ball');
    const obj = timeWorld.add({ id, kind:'kinematic', x:Number(p[0])-Q, y:Number(p[1]), z:Number(p[2]) });
    timeWorld.drive(obj.id,{x:Number(p[0])+Q});
    advance(1);
    timeWorld.hold(obj.id);
    timeWorld.seek(1);
    const past = obj.state.slice();
    advance(1);
    expect(timeWorld.reactions.some(r=>r.sourceId===id && r.id==='island-ball' && r.dvx<0)).toBe(true);
    expect(obj.state).toEqual(past);
    const next = raw('island-ball');
    expect(next[0]!).toBeLessThan(p[0]!);
    expect(next[7]!).toBeLessThan(0n);
    expect(timeWorld.get('island-ball')!.state[S.X]).toBe(Number(next[0]));
  } finally { timeWorld.remove(id); sim.dispose(); }
});

it('restores two native spinning bodies during a global seek past the direct cache and restarts Hand on release',async()=>{
  const {sim,advance,raw}=await openIsland();
  const a='island-ball',b='yard';
  try {
    sim.syncActorKinematics(new Map([['pet-present',[4,8]]]),[4,0,9]);
    advance(12);
    expect(sim.kickBall(0.8,0.6,4.1,1.5)).toBe(true);
    expect(sim.kickYardItem(b,-1,0)).toBe(true);
    advance(35);
    const tick=timeWorld.tick;
    const prior=[raw(a),raw(b)];
    expect(prior[0]!.slice(10).some(v=>v!==0n)).toBe(true);
    advance(755);
    const future=[raw(a),raw(b)];
    timeWorld.holdGlobal();
    expect(timeWorld.globalHeld).toBe(true);
    expect(timeWorld.seek(755)).toBe(755);
    expect(timeWorld.tick).toBe(tick);
    expect([raw(a),raw(b)]).toEqual(prior);
    sim.syncActorKinematics(new Map([['pet-new',[2,3]]]),null);
    expect(timeWorld.get('pet-present')).toBeDefined();
    expect(timeWorld.get('walker')).toBeDefined();
    expect(timeWorld.get('pet-new')).toBeUndefined();
    expect(sim.kickBall(1,0)).toBe(false);
    expect(sim.kickYardItem(b,1,0)).toBe(false);
    advance(20);
    expect(timeWorld.tick).toBe(tick);
    expect([raw(a),raw(b)]).toEqual(prior);
    timeWorld.seek(0);
    expect([raw(a),raw(b)]).toEqual(future);
    timeWorld.seek(755);
    timeWorld.release();
    expect([raw(a),raw(b)]).toEqual(prior);
    advance(1);
    expect(timeWorld.tick).toBe(tick+1);
    expect(raw(a)).not.toEqual(prior[0]);
    sim.syncActorKinematics(new Map([['pet-new',[2,3]]]),null);
    expect(timeWorld.get('pet-new')).toBeDefined();
    expect(timeWorld.get('pet-present')).toBeUndefined();
    expect(timeWorld.get('walker')).toBeUndefined();
  } finally { timeWorld.release();sim.dispose(); }
});
