import { describe, expect, it } from 'vitest';
import { DeltaRing, F, LocalTimeWorld, Q, S, cellAt, fromQ16, q16, type TimeEntity } from './index';

const origin = { x: 0, y: 0, z: 0 };
function totals(e: TimeEntity) {
  let mass = 0, velocity = 0;
  for (let i = S.CELLS; i < e.liquidOffset; i += 2) {
    mass += e.state[i]!;
    velocity += e.state[i + 1]!;
  }
  return { mass, velocity };
}
const dry = { mass: 0, velocity: 0 };
function advance(w: LocalTimeWorld, ticks: number) { for (let i = 0; i < ticks; i++) w.step(); }

describe('integer delta journal', () => {
  it('restores signed limits, masks with bit 31 and multi-write cancellation', () => {
    const s = new Int32Array(96);
    const ring = new DeltaRing(s);
    ring.set(0, -2147483648);
    ring.set(31, 2147483647);
    ring.set(63, -1);
    ring.set(95, -2147483648);
    ring.set(42, 6574);
    ring.set(42, 0);
    ring.commit();
    const a = s.slice();
    ring.set(31, -2147483648);
    ring.set(63, 2147483647);
    ring.set(95, 2147483647);
    ring.commit();
    const b = s.slice();
    ring.seek(2);
    expect(s).toEqual(new Int32Array(s.length));
    ring.seek(1);
    expect(s).toEqual(a);
    ring.seek(0);
    expect(s).toEqual(b);
    expect(ring.usedBytes).toBeLessThan(s.byteLength);
  });

  it('survives wrap, growth, arbitrary replay, and repeated branching against an independent full-copy oracle', () => {
    let seed = 4112;
    function random() {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      return seed | 0;
    }
    const s = new Int32Array(155);
    const history = new DeltaRing(s, 37);
    const oracle = [s.slice()];
    for (let tick = 0; tick < 3900; tick++) {
      const changes = tick % 73 === 71 ? s.length : Math.abs(random() % 8);
      for (let j = 0; j < changes; j++) history.set(Math.abs(random() % s.length), random());
      history.commit();
      oracle.push(s.slice());
      if (oracle.length > 38) oracle.shift();
      if (tick % 19 === 0) {
        for (let k = 0; k < 6; k++) {
          const age = Math.abs(random() % oracle.length);
          expect(history.seek(age)).toBe(age);
          if (!s.every((v,i) => v === oracle[oracle.length - age - 1]![i])) throw Error('Oracle mismatch at tick ' + tick);
        }
        if (tick % 57) history.seek(0);
        else {
          oracle.splice(oracle.length - history.age);
          history.branch();
        }
        expect(history.available).toBe(oracle.length - 1);
      }
    }
    history.idle(45);
    expect(history.memory().allocatedBytes).toBe(0);
    expect(history.seek(99)).toBe(37);
    expect(s).toEqual(oracle.at(-1));
  });

  it('costs zero ring bytes for static homes and only records the selected edit', () => {
    const w = new LocalTimeWorld();
    for (let i = 0; i < 5406; i++) w.add({ ...origin, id: 'tlas:' + i, kind: 'static' });
    advance(w, 600);
    expect(w.memory().allocatedBytes).toBe(0);
    w.damage('tlas:801');
    w.step();
    expect(w.memory().rings).toBe(1);
    expect(w.memory().usedBytes).toBeLessThan(25);
    w.hold('tlas:801');
    const object = w.get('tlas:801')!;
    expect(object.destroyed).toBe(true);
    expect(w.seek(800)).toBe(600);
    expect(object.destroyed).toBe(false);
    w.play(600);
    expect(object.destroyed).toBe(true);
    w.release();
    advance(w, 600);
    expect(w.memory().allocatedBytes).toBe(0);
  });

  it('rejects non-integer or overflowing writes before partially changing a pose', () => {
    expect(fromQ16(q16(-0.5))).toBe(-0.5);
    expect(() => q16(Infinity)).toThrow();
    const w = new LocalTimeWorld();
    const a = w.add({ ...origin, id:'a', kind:'kinematic' });
    expect(() => w.drive('a', {x: 15, wy: 1.5})).toThrow();
    expect(a.state[S.X]).toBe(0);
    expect(() => w.add({ ...origin, id:'a', kind:'dynamic' })).toThrow();
    expect(() => w.drive('a', { vx: 2147483648 })).toThrow();
  });
});

describe('local solid history and boundary', () => {
  it('restores a moving, damaged and destroyed actor to the exact old integer pose while other objects advance', () => {
    const w = new LocalTimeWorld();
    const a = w.add({ id:'prop', kind:'dynamic', ...origin, external:true });
    const b = w.add({ id:'live', kind:'kinematic', ...origin, z:20*Q });
    const snapshots = [a.state.slice()];
    for (let tick = 1; tick <= 800; tick++) {
      w.drive('prop', { x: tick * 39, y: tick * 75, z: tick * 113, vx: -tick, vy: -tick * 3, vz: tick * 5,
        qx: tick * 2, qy: tick * 3, qz: tick * 4, qw: Q - tick, wx: -tick, wy: tick, wz: -tick * 2,
        phase: tick * 7, anim: 1, yaw: tick * 9, qtail: tick & 15 });
      if (tick === 599 || tick === 720) w.damage(a.id,Q >> 1);
      w.drive('live', {x: tick*500});
      w.step();
      snapshots.push(a.state.slice());
    }
    expect(a.state[S.FLAGS]! & F.DESTROYED).toBe(1);
    expect(w.hold(a.id)).toBe(a);
    expect(w.available).toBe(600);
    for (let n = 1; n <= 600; n++) {
      expect(w.scrub(1)).toBe(n);
      expect(w.drive(a.id, {x: 1})).toBe(false);
      expect(w.damage(a.id)).toBe(false);
      w.drive('live', {x: (800 + n)*500});
      w.step();
      expect(a.state).toEqual(snapshots[800 - n]);
    }
    expect(b.state[S.X]).toBe(700000);
    expect(w.tick).toBe(1400);
    expect(w.play(420)).toBe(180);
    expect(a.state).toEqual(snapshots[620]);
    expect(a.state[S.FLAGS]).toBe(F.DEFORMED | F.DAMAGED);
    w.release();
    expect(w.available).toBe(420);
    w.drive(a.id,{x: 333});
    w.step();
    expect(a.state[S.X]).toBe(333);
    w.hold();
    w.rewind();
    expect(a.state).toEqual(snapshots[620]);
    w.play();
    expect(a.state[S.X]).toBe(333);
    expect(w.remove(a.id)).toBe(true);
    expect(w.held).toBeNull();
    expect(w.selected).toBeNull();
  });

  it('applies swept reactions to live bodies without changing the selected state during a fast scrub', () => {
    const w = new LocalTimeWorld();
    const a = w.add({id:'held',kind:'kinematic',...origin,x:-3*Q,radius:Q>>2});
    const b = w.add({id:'ball',kind:'dynamic',...origin,external:true,radius:Q>>2});
    const expected = a.state.slice();
    w.drive(a.id,{x:3*Q});
    w.step();
    w.hold(a.id);
    w.scrub(1);
    const reactions = w.step();
    expect(a.state).toEqual(expected);
    expect(reactions.length).toBeGreaterThan(0);
    expect(b.state[S.X]).toBeLessThanOrEqual(-3*Q);
    expect(b.state[S.VX]).toBeLessThan(0);
    expect(reactions.reduce((n,r)=>n+r.dvx,0)).toBe(b.state[S.VX]);
    expect(reactions.every(r=>r.id===b.id && r.sourceId===a.id)).toBe(true);
  });

  it('resolves contact at a restored building wall and resumes the native direction on release', () => {
    const w = new LocalTimeWorld();
    const house = w.add({id:'house',kind:'static',...origin,halfX:Q,halfZ:2*Q,halfHeight:2*Q});
    const prop = w.add({id:'prop',kind:'dynamic',...origin,x:Q,external:true,vx:-Q});
    w.damage(house.id);
    w.step();
    w.hold(house.id);
    w.seek(1);
    const collisions = w.step();
    expect(collisions[0]?.id).toBe(prop.id);
    expect(prop.state[S.X]).toBe(Q+prop.radius);
    expect(prop.state[S.VX]).toBeGreaterThan(0);
    expect(house.destroyed).toBe(false);
    const frozen = house.state.slice();
    advance(w,40);
    expect(house.state).toEqual(frozen);
    w.release();
    expect(w.held).toBeNull();
  });

  it('integrates free motion once, replays deterministically, then comes fully to rest', () => {
    const w = new LocalTimeWorld();
    const body = w.add({id:'ball',kind:'dynamic',...origin,y:Q>>2,radius:Q>>2,wz:2*Q});
    w.impulse(body.id,3*Q,2*Q,-Q);
    advance(w,70);
    const past = body.state.slice();
    advance(w,100);
    const future = body.state.slice();
    w.hold(body.id);
    w.seek(100);
    expect(body.state).toEqual(past);
    w.release();
    advance(w,100);
    expect(body.state).toEqual(future);
    advance(w,600);
    expect(body.state.slice(S.VX,S.VZ+1)).toEqual(new Int32Array(3));
    expect(body.state.slice(S.WX,S.WZ+1)).toEqual(new Int32Array(3));
    const rest = body.state.slice();
    advance(w,600);
    expect(body.state).toEqual(rest);
    expect(w.memory().allocatedBytes).toBe(0);
  });
});

describe('local fluid seam', () => {
  it('reverses and replays every cell and flag independently of a second live wave', () => {
    const w = new LocalTimeWorld();
    const cfg = { ...origin, kind:'fluid' as const, cols:8, rows:8, cellSize:Q>>2 };
    const a = w.add({id:'pond',...cfg});
    const b = w.add({id:'sea',...cfg,x:5*Q});
    expect(cellAt(a, -Q, -Q)).toBe(0);
    expect(cellAt(a, Q, Q)).toBe(-1);
    expect(w.splash('pond',20*Q,Q)).toBe(false);
    const rest = a.state.slice();
    expect(w.splash('pond', -Q, -Q, 12345)).toBe(true);
    advance(w,7);
    const crest = a.state.slice();
    const t = w.tick;
    expect(crest[S.DEFORM]).toBeGreaterThan(0);
    expect(totals(a)).toEqual(dry);
    advance(w,19);
    const future = a.state.slice();
    w.hold('pond');
    expect(w.splash('pond',0,0)).toBe(false);
    w.splash('sea', 5*Q, 0);
    w.seek(19);
    expect(a.state).toEqual(crest);
    const other = b.state.slice();
    advance(w,11);
    expect(b.state).not.toEqual(other);
    expect(a.state).toEqual(crest);
    expect(w.tick).toBe(t+30);
    expect(totals(b)).toEqual(dry);
    expect(w.seek(600)).toBe(26);
    expect(a.state).toEqual(rest);
    w.play(26);
    expect(a.state).toEqual(future);
    w.seek(19);
    w.release();
    advance(w,19);
    expect(a.state).toEqual(future);
  });

  it('displaces live water along the historical path and exerts buoyancy from a held cluster', () => {
    const w = new LocalTimeWorld();
    const f = w.add({ id:'pond', kind:'fluid', ...origin, cols:8,rows:8,cellSize:Q>>2 });
    const a = w.add({id:'boat',kind:'kinematic',...origin,x:-2*Q});
    w.drive(a.id,{x:2*Q});
    w.step();
    w.hold(a.id);
    w.seek(1);
    const expected = a.state.slice();
    const baseline = f.state.slice();
    w.step();
    expect(a.state).toEqual(expected);
    expect(f.state).not.toEqual(baseline);
    expect(totals(f)).toEqual(dry);
    w.hold(f.id);
    w.seek(2);
    const lake = f.state.slice();
    const b = w.add({id:'forward',kind:'dynamic',...origin,external:true});
    const reactions = w.step();
    expect(reactions.some(r=>r.id===b.id && r.type==='fluid' && r.dvy>0)).toBe(true);
    expect(f.state).toEqual(lake);
    expect(b.state[S.VY]).toBeGreaterThan(0);
  });

  it.each(['x','z'] as const)('exchanges pressure at a held/live %s boundary without leaking volume', axis => {
    const w = new LocalTimeWorld();
    const spec = { ...origin, kind:'fluid' as const, cols:4, rows:4, cellSize:Q>>2 };
    const a = w.add({ ...spec, id:'a' });
    const b = w.add({ ...spec, id:'b', [axis]:-Q });
    w.splash(a.id,-Q/2,-Q/2,65537);
    w.hold(a.id);
    const held = a.state.slice();
    const baseline = b.state.slice();
    w.step();
    expect(b.state).not.toEqual(baseline);
    expect(a.state).toEqual(held);
    advance(w,6);
    expect(totals(b)).toEqual(dry);
    w.release();
    advance(w,30);
    const ta = totals(a), tb = totals(b);
    expect(ta.mass + tb.mass).toBe(0);
    expect(ta.velocity + tb.velocity).toBe(0);
  });

  it('keeps a bounded history under a sustained 600-tick dense wave and exact sparse pose stream', () => {
    const w = new LocalTimeWorld();
    const f = w.add({id:'pond',kind:'fluid',...origin,cols:16,rows:16,cellSize:Q>>2});
    const a = w.add({id:'actor',kind:'kinematic',...origin,x:10*Q});
    let checkpoint = f.state.slice();
    for (let i=0;i<820;i++) {
      if (i % 13 === 0) w.splash(f.id,(i%5-2)*4096,(i%9-4)*2048,4095);
      w.drive(a.id,{x:10*Q+i*523,phase:i});
      w.step();
      if (i === 219) checkpoint = f.state.slice();
    }
    const latest = f.state.slice();
    const mem = w.memory();
    expect(mem.rings).toBe(2);
    expect(mem.usedBytes).toBeLessThan(mem.stateBytes * w.capacity);
    expect(mem.allocatedBytes).toBeLessThan(2*1024*1024);
    expect(totals(f)).toEqual(dry);
    w.hold(f.id);
    w.rewind(600);
    expect(f.state).toEqual(checkpoint);
    w.play(600);
    expect(f.state).toEqual(latest);
    w.release();
  });
});

describe('shared integer derivative and residue transitions', () => {
  it('retains a constant-rate trajectory after its first transition leaves the window', () => {
    const w = new LocalTimeWorld();
    const e = w.add({id:'rig',kind:'kinematic',...origin});
    for (let i=1; i<=800; i++) {
      w.drive(e.id,{x:39*i, y:23*i, z:-65*i, phase:5*i, anim:2});
      w.step();
    }
    expect(e.ring.usedBytes).toBe(0);
    w.hold(e.id);
    expect(w.seek(600)).toBe(600);
    expect(e.state[S.X]).toBe(39*200);
    expect(e.state[S.PHASE]).toBe(5*200);
    expect(w.play(400)).toBe(200);
    expect(e.state[S.Z]).toBe(-65*600);
    w.release();
    w.drive(e.id,{x:1, y:1, z:1, phase:0});
    w.step();
    w.hold();
    expect(w.rewind(2)).toBe(2);
    expect(e.state[S.X]).toBe(39*599);
    expect(w.play(2)).toBe(0);
    expect(e.state[S.X]).toBe(1);
  });

  it('preserves sub-unit velocity and signed gravity residuals after a branch', () => {
    const w = new LocalTimeWorld();
    const e = w.add({id:'tiny',kind:'dynamic', ...origin, y:3*Q, vx:7, vy:123, vz:-5, gravity:-17});
    advance(w,21);
    const before = e.state.slice();
    advance(w,39);
    expect(e.state[S.X]).toBe(7);
    expect(e.state[S.Z]).toBe(-5);
    expect(e.state[S.VY]).toBe(106);
    expect(e.state[S.PHASE_X]).toBe(30);
    expect(e.state[S.PHASE_Z]).toBe(30);
    const after = e.state.slice();
    w.hold(e.id);
    w.rewind(39);
    expect(e.state).toEqual(before);
    w.release();
    advance(w,39);
    expect(e.state).toEqual(after);
  });

  it('reverses a signed morph ramp with zero retained sample payload across 600 interior ticks', () => {
    const w = new LocalTimeWorld();
    const e = w.add({id:'morph',kind:'static',...origin});
    w.morph(e.id, -Q, 1201);
    advance(w,400);
    const past = e.state.slice();
    advance(w,600);
    const future = e.state.slice();
    expect(e.state[S.DEFORM]).toBe(Number((-65536n * 1000n - 600n) / 1201n));
    expect(e.ring.usedBytes).toBe(0);
    w.hold(e.id);
    w.seek(600);
    expect(e.state).toEqual(past);
    w.play(600);
    expect(e.state).toEqual(future);
    w.seek(600);
    w.release();
    advance(w,600);
    expect(e.state).toEqual(future);
    advance(w,201);
    expect(e.state[S.DEFORM]).toBe(-Q);
    expect(e.state[S.MORPH_LEFT]).toBe(0);
    expect(e.state[S.MORPH_PHASE]).toBe(600);
    w.hold(e.id);
    w.seek(201);
    expect(e.state).toEqual(future);
  });

  it('keeps a destroyed entity, morph flags and independent phase words exact through overlapping commands', () => {
    const w = new LocalTimeWorld();
    const e = w.add({id:'bridge',kind:'static',...origin});
    const saved = [e.state.slice()];
    for (let i=1;i<=163;i++) {
      if (i===3) w.morph(e.id,Q>>1,37);
      if (i===11) w.damage(e.id,Q,101);
      if (i===39) w.morph(e.id,-1354,19);
      if (i===79) w.deform(e.id,0,29);
      w.step();
      saved.push(e.state.slice());
    }
    expect(e.destroyed).toBe(true);
    expect(e.state[S.DAMAGE]).toBe(Q);
    expect(e.state[S.DEFORM]).toBe(0);
    expect(saved[110]![S.FLAGS]! & F.DESTROYED).toBe(0);
    expect(saved[111]![S.FLAGS]! & F.DESTROYED).toBe(F.DESTROYED);
    w.hold(e.id);
    for (let i=163;i>=0;i--) {
      w.seek(163-i);
      expect(e.state).toEqual(saved[i]);
    }
    for (let i=1;i<=163;i++) {
      w.play();
      expect(e.state).toEqual(saved[i]);
    }
    w.seek(163-95);
    w.release();
    advance(w,68);
    expect(e.state).toEqual(saved[163]);
  });
});
