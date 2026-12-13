import { describe, expect, it } from 'vitest';
import { EVENT_BYTES, HOUR, HOT_TICKS, HZ, LocalTimeWorld, Q, S } from './index';
import { HourRing } from './archive';
import { Mat, material, setMaterial } from '../materials/table';

function hash(s:Int32Array) {
  let h=0x811c9dc5;
  for(let i=0;i<s.length;i++) h=Math.imul(h^s[i]!,16777619);
  return h;
}

describe('one-hour integer replay',()=>{
  it('checks every local tick, every second globally and all direct-cache addresses against forward hashes',()=>{
    const w=new LocalTimeWorld(HOUR);
    const actor=w.add({id:'actor',kind:'kinematic',x:0,y:2*Q,z:0,external:true,solid:false});
    const ball=w.add({id:'ball',kind:'dynamic',x:0,y:8*Q,z:0,vx:60,vz:-120,gravity:0});
    const water=w.add({id:'water',kind:'fluid',x:100*Q,y:0,z:100*Q,cols:4,rows:4});
    const h=new Int32Array(3*(HOUR+1));
    const save=(tick:number)=>{
      h[tick*3]=hash(actor.state);
      h[tick*3+1]=hash(ball.state);
      h[tick*3+2]=hash(water.state);
    };
    save(0);
    for(let tick=1;tick<=HOUR;tick++){
      const x=tick*17-((tick>>10)<<13);
      w.drive(actor.id,{x,phase:tick%196,yaw:(tick>>8)&255});
      if(tick%2347===1)w.impulse(ball.id,6,0,5);
      if(tick%593===1)w.splash(water.id,100*Q,100*Q,Q>>4);
      w.step();
      save(tick);
    }
    const ring=actor.ring as HourRing;
    expect(w.globalAvailable).toBe(216000);
    expect(w.hold(actor.id)).toBe(actor);
    expect(w.available).toBe(HOUR);
    let direct=0,cold=0,maxReplay=0;
    for(let tick=0;tick<=HOUR;tick++){
      const age=HOUR-tick;
      w.seek(age);
      if(hash(actor.state)!==h[3*tick] || w.localTick(actor.id)!==tick)throw Error('Local mismatch '+tick);
      if(age<=HOT_TICKS) {
        if(ring.lastReplay)throw Error('Direct cache missed '+tick);
        direct++;
      }else cold++;
      maxReplay=Math.max(maxReplay,ring.lastReplay);
    }
    expect(direct).toBe(601);
    expect(maxReplay).toBe(59);
    expect(w.tick).toBe(HOUR);
    w.release();
    w.holdGlobal();
    let globalChecks=0;
    const check=(tick:number)=>{
      w.seek(HOUR-tick);
      if(w.tick!==tick || hash(actor.state)!==h[3*tick] ||
          hash(ball.state)!==h[3*tick+1] || hash(water.state)!==h[3*tick+2])throw Error('Global mismatch '+tick);
      globalChecks++;
    };
    for(let second=0;second<3600;second++){
      const t=second*HZ;
      check(t);check(t+59);check(t+((second*13)%HZ));
    }
    check(HOUR);
    w.release();
    const m=w.memory();
    expect(m.keyframes).toBeGreaterThanOrEqual(3*3600);
    expect(m.eventBytes).toBe(EVENT_BYTES*m.events);
    expect(m.allocatedBytes).toBeLessThan(12*1024*1024);
    console.info('hour verification',JSON.stringify({ticks:HOUR,direct,cold,maxReplay,globalChecks,...m}));
  },120000);

  it('replays the exact material revision, curve residues, impulses and fluid boundaries after a wrap',()=>{
    const cap=723, w=new LocalTimeWorld(cap);
    const actor=w.add({id:'a',kind:'dynamic',x:0,y:8*Q,z:0,vz:27,wy:69013,matId:Mat.Wood});
    const water=w.add({id:'b',kind:'fluid',x:0,y:Q,z:0,cols:3,rows:4});
    const other=w.add({id:'c',kind:'fluid',x:3*(Q>>2),y:Q,z:0,cols:3,rows:4});
    const dormant=w.add({id:'d',kind:'static',x:39*Q,y:0,z:12*Q});
    const members=[actor,water,other,dormant];
    const initialWater=material(Mat.Sea),initialWood=material(Mat.Wood);
    const snapshots=[members.map(e=>e.state.slice())];
    try {
      for(let tick=1;tick<=2500;tick++) {
        if(tick%167===3)w.force(actor.id,210*Q,80*Q,9*Q);
        if(tick%88===43)w.morph(actor.id,tick%11?Q>>3:-Q,54);
        if(tick%113===19)w.splash(water.id,0,0,Q>>3);
        if(tick===1912)setMaterial(Mat.Sea,{viscosity:1400,stiffness:1543});
        if(tick===2021)setMaterial(Mat.Wood,{friction_dyn:0,restitution:7021});
        if(tick===2000)w.damage(dormant.id,Q,30);
        w.step();
        snapshots.push(members.map(e=>e.state.slice()));
      }
      w.holdGlobal();
      for(let i=0;i<=cap;i++){
        const age=i*37%(cap+1);
        w.seek(age);
        const ref=snapshots[2500-age]!;
        members.forEach((e,k)=>{
          if(!e.state.every((v,j)=>v===ref[k]![j]))throw Error('Mismatch '+e.id+' at '+(2500-age));
        });
        w.step();
        expect(w.tick).toBe(2500-age);
        expect(w.drive(actor.id,{x:0})).toBe(false);
      }
      w.seek(611); w.release();
      expect(w.tick).toBe(1889);
      w.holdGlobal();
      for(let age=0;age<=cap-611;age++){
        w.seek(age);
        expect(actor.state).toEqual(snapshots[1889-age]![0]);
      }
      w.seek(0);w.release();
      w.step();expect(w.tick).toBe(1890);
    } finally {
      setMaterial(Mat.Sea,initialWater);setMaterial(Mat.Wood,initialWood);
    }
  });

  it('keeps the original world path across a local branch, restores either side, then drops only the abandoned future',()=>{
    const w=new LocalTimeWorld(HOUR);
    const actor=w.add({id:'a',kind:'kinematic',x:0,y:0,z:0,solid:false});
    const other=w.add({id:'b',kind:'kinematic',x:0,y:0,z:0,solid:false});
    const calls:Array<[string|null,number]>=[];
    const unsubscribe=w.onBranch((id,t)=>calls.push([id,t]));
    for(let i=1;i<=850;i++){w.drive(actor.id,{x:i});w.drive(other.id,{x:-i});w.step();}
    w.hold(actor.id);w.seek(711);
    for(let i=851;i<=880;i++){w.drive(other.id,{x:-i});w.step();}
    expect(w.localTick(actor.id)).toBe(139);
    expect(w.localTick(other.id)).toBe(880);
    w.release();
    expect(calls).toEqual([['a',139]]);
    for(let i=1;i<=800;i++){w.drive(actor.id,{x:139-i});w.drive(other.id,{x:-880-i});w.step();}
    w.holdGlobal();
    for(const [tick,x,local] of [[120,120,120],[849,849,849],[868,139,139],[881,138,140],[1301,-282,560]] as const) {
      w.seek(1680-tick);
      expect(actor.state[S.X]).toBe(x);
      expect(w.localTick(actor.id)).toBe(local);
      expect(other.state[S.X]).toBe(-tick);
    }
    w.seek(1680-840);
    w.release();
    expect(calls).toEqual([['a',139],[null,840]]);
    expect(w.globalHeld).toBe(false);
    expect(w.localTick(actor.id)).toBe(840);
    w.hold(actor.id);
    expect(w.seek(790)).toBe(790);
    expect(actor.state[S.X]).toBe(50);
    w.seek(0); w.release();
    expect(calls.length).toBe(2);
    unsubscribe();
  });
});

it('journals between-frame edits at their actual tick and keeps the hot tail intact after a shallow branch',()=>{
  const w=new LocalTimeWorld(HOUR);
  const body=w.add({id:'a',kind:'kinematic',x:0,y:0,z:0,external:true});
  const still=w.add({id:'still',kind:'static',x:-1,y:0,z:0});
  const pond=w.add({id:'pond',kind:'fluid',x:4*Q,y:0,z:4*Q,cols:3,rows:3});
  for(let i=1;i<=1024;i++){w.drive(body.id,{x:i});w.step();}
  w.drive(body.id,{x:2000,phase:20});
  w.drive(still.id,{x:200});
  w.splash(pond.id,4*Q,4*Q,154);
  const wet=pond.state.slice();
  w.holdGlobal();
  expect(w.localTick(body.id)).toBe(1024);
  w.seek(1);
  expect(body.state[S.X]).toBe(1023);
  expect(still.state[S.X]).toBe(-1);
  expect(pond.state).not.toEqual(wet);
  w.seek(0);
  expect(body.state[S.X]).toBe(2000);
  expect(still.state[S.X]).toBe(200);
  expect(pond.state).toEqual(wet);
  w.seek(9);
  w.release();
  w.hold(body.id);
  for(let age=0;age<=600;age++) {
    w.seek(age);
    expect(body.state[S.X]).toBe(1015-age);
    expect((body.ring as HourRing).lastReplay).toBe(0);
  }
  w.release();
  expect(w.localTick(body.id)).toBe(415);
});
