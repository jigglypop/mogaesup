import { describe, expect, it } from 'vitest';
import { LocalTimeWorld, Q, S } from '../rewind';
import { Mat } from './table';
import {
  HOUR, IMPACT_TICK, MAX_AGE, Particle, ParticleField, Pulse, SLOTS,
  entrySpeed, radialImpulse, windAtTick,
} from './effects';
import { IslandEnvironment, terrainAt } from './environment';

const pondId='fluid:shallow-cove';
const tuft={index:41,pose:{tx:128,ty:32,tz:64},hidden:false};
const crown={index:8,pose:{tx:-128,ty:32,tz:64}};
const emit=(f:ParticleField,kind:Pulse,tick:number,id='',power=19000)=>
  f.event({id,tick},kind,0,0,0,power);

function rows(f:ParticleField,kind:Particle){
  const found:number[]=[];
  for(let j=0;j<f.count;j++)if(f.drawData[j*8+3]===kind)found.push(j);
  return found;
}

// Independent FNV fold over the actual instance words, motion and environmental
// inputs. Include kind counts to distinguish missing particles from zero lanes.
function fingerprint(f:ParticleField){
  const h=new Uint32Array(11).fill(2166136261),n=new Uint32Array(11);
  const add=(kind:number,v:number)=>{h[kind]=Math.imul(h[kind]!^v,16777619);};
  for(let i=0;i<f.count;i++){
    const kind=f.drawData[i*8+3]!;
    n[kind]=n[kind]!+1;
    for(let j=0;j<8;j++)add(kind,f.drawData[i*8+j]!);
    for(let j=0;j<3;j++)add(kind,f.motion[i*3+j]!);
  }
  for(const v of f.pulses)add(0,v);
  for(const v of Array.from(f.detached).sort((a,b)=>a-b))add(0,v);
  add(0,f.count);add(0,f.wind);add(0,Number(f.snow));add(0,f.tick);
  return {counts:Array.from(n),hashes:Array.from(h)};
}

function mixed(reverse=false){
  const f=new ParticleField();
  f.setPlants([tuft],[crown]);
  const start=HOUR-160;
  const streams:[string,Pulse,number][]=[
    ['leaf',Pulse.Gust,0],['water',Pulse.Water,4],['sand',Pulse.Sand,8],
    ['drop',Pulse.DropWater,11],['core',Pulse.Blast,15],['ball',Pulse.DropSand,17],
  ];
  for(const [id,kind,offset] of reverse?streams.reverse():streams)emit(f,kind,start+offset,id);
  emit(f,Pulse.Snow,start+9,'',1);emit(f,Pulse.Snow,start+111,'',0);
  return f;
}

describe('integer effect trajectories',()=>{
  it('replays per-kind hashes after arbitrary seeks across the one-hour boundary, regardless of channel registration order',()=>{
    const live=mixed(),scrub=mixed(true),start=HOUR-164;
    const expected=Array.from({length:257},(_,i)=>{
      live.sample(start+i);
      return fingerprint(live);
    });
    const peak=expected[22]!;
    for(let kind=Particle.Drop;kind<=Particle.Ball;kind++)expect(peak.counts[kind]).toBeGreaterThan(0);
    expect(peak.counts[Particle.Snow]).toBe(0); // snow is procedural
    for(let i=0;i<expected.length;i++){
      const offset=i*83%expected.length;
      scrub.sample(start+offset);
      expect(fingerprint(scrub)).toEqual(expected[offset]);
    }
    scrub.sample(start);
    expect(scrub.count).toBe(0);
    expect(scrub.snow).toBe(false);
    expect(scrub.drawData.some(Boolean)||scrub.motion.some(Boolean)||scrub.pulses.some(Boolean)).toBe(false);
  });

  it('splices one emitter at its own clock and truncates global, local and weather futures on a global branch',()=>{
    const f=new ParticleField(),reference=new ParticleField();
    for(const field of [f,reference]){
      emit(field,Pulse.Sand,4,'bank');
      emit(field,Pulse.DropWater,2,'lake');
      emit(field,Pulse.Snow,9,'',1);
    }
    emit(f,Pulse.Blast,5,'bank');emit(f,Pulse.Water,15,'lake');emit(f,Pulse.Snow,16,'',0);
    emit(f,Pulse.Gust,18);
    f.sample(20);
    const future=fingerprint(f);
    f.branch('bank',4,()=>20);
    f.sample(20);
    const local=fingerprint(f);
    expect(local.hashes[Particle.Drop]).toBe(future.hashes[Particle.Drop]);
    expect(local.hashes[Particle.Grain]).toBe(future.hashes[Particle.Grain]);
    expect(local.counts[Particle.Core]).toBe(0);
    expect(f.snow).toBe(false);
    const at=(id:string)=>id==='bank'?4:10;
    f.branch(null,15,at);
    expect(f.eventBytes).toBe(3*24);
    for(const field of [f,reference])emit(field,Pulse.Blast,6,'bank');
    for(const t of [23,10,56,190,11,250]){
      f.sample(t);reference.sample(t);
      expect(fingerprint(f)).toEqual(fingerprint(reference));
      expect(f.snow).toBe(true);
    }
  });

  it('retains a snow predecessor across page eviction and drops abandoned toggles when branching',()=>{
    const f=new ParticleField();
    for(let tick=0;tick<256;tick++)emit(f,Pulse.Snow,tick,'',tick&1);
    const next=HOUR+MAX_AGE+500;
    emit(f,Pulse.Snow,next,'',0);
    f.sample(next);expect(f.snow).toBe(false);
    f.sample(next-1);expect(f.snow).toBe(true);
    f.branch(null,next-1,()=>0);
    f.sample(next+30);
    expect(f.snow).toBe(true);
    expect(f.count).toBe(0);
  });

  it('evicts old particle pages, retains the newest event before the hot window and truncates across page boundaries',()=>{
    const f=new ParticleField();
    for(let i=0;i<530;i++)emit(f,Pulse.DropSand,i,'bank');
    expect(f.eventBytes).toBe(530*24);
    f.branch('bank',254,()=>0);
    expect(f.eventBytes).toBe(255*24);
    emit(f,Pulse.DropSand,255,'bank');
    f.sample(255);
    expect(f.count).toBe(172);
    emit(f,Pulse.DropSand,HOUR+MAX_AGE+256,'bank');
    expect(f.eventBytes).toBe(24);
    f.sample(HOUR+MAX_AGE+256);
    expect(f.count).toBe(1);
  });

  it('bounds all writes at pool saturation and never removes a tuft without space for its airborne blade',()=>{
    const f=new ParticleField();
    f.setPlants([tuft],[]);
    const draw=f.drawData,motion=f.motion;
    for(let j=0;j<40;j++)emit(f,Pulse.Sand,j,'bank');
    emit(f,Pulse.Gust,39,'wind',56000);
    f.sample(39);
    expect(f.count).toBe(SLOTS);
    expect(rows(f,Particle.Grain)).toHaveLength(SLOTS);
    expect(f.detached.size).toBe(0);
    expect(f.pulses).toHaveLength(48);
    expect(f.drawData).toBe(draw);expect(f.motion).toBe(motion);
    const peak=fingerprint(f);
    f.sample(39+MAX_AGE);
    expect(f.count).toBe(0);
    expect(draw.some(Boolean)||motion.some(Boolean)||f.pulses.some(Boolean)).toBe(false);
    f.sample(39);
    expect(fingerprint(f)).toEqual(peak);
    f.clear();
    expect(f.eventBytes+f.count+f.detached.size).toBe(0);
  });

  it('uses the same launch tick but separate underwater and rebounding trajectories after impact',()=>{
    const f=new ParticleField();
    emit(f,Pulse.DropWater,0,'a');emit(f,Pulse.DropSand,0,'b');
    f.sample(IMPACT_TICK-1);
    expect(f.drawData[1]).toBe(10485+entrySpeed);
    expect(f.drawData[9]).toBe(f.drawData[1]);
    expect(f.motion[1]).toBeLessThan(0);
    f.sample(IMPACT_TICK);
    expect(f.drawData[1]).toBe(10485);
    expect(f.drawData[9]).toBe(10485);
    f.sample(IMPACT_TICK+1);
    expect(f.drawData[1]).toBeLessThan(10485);
    expect(f.drawData[9]).toBeGreaterThan(10485);
    expect(f.motion[1]).toBeLessThan(0);
    expect(f.motion[4]).toBeGreaterThan(0);
    f.sample(100);
    expect(rows(f,Particle.Ball)).toHaveLength(1);
    expect(f.motion[1]).toBe(0);
  });

  it('scales water spray by impulse and settles dry grains within the allowed pile slope',()=>{
    const weak=new ParticleField(),wet=new ParticleField(),dry=new ParticleField();
    emit(weak,Pulse.Water,0,'',384);
    emit(wet,Pulse.Water,0);emit(dry,Pulse.Sand,0);
    weak.sample(0);wet.sample(0);dry.sample(0);
    expect(weak.count).toBe(8);expect(wet.count).toBe(92);expect(dry.count).toBe(112);
    expect(Math.max(...wet.motion)).toBeGreaterThan(Math.max(...weak.motion));
    const y=wet.drawData[1]!,rise=wet.motion[1]!;
    wet.sample(1);
    expect(wet.motion[1]).toBe(rise-178);
    expect(wet.drawData[1]).toBe(y+wet.motion[1]!);
    wet.sample(120);dry.sample(120);
    expect(wet.count).toBe(0);
    expect(dry.count).toBe(112);
    expect(dry.motion.some(Boolean)).toBe(false);
    for(const j of rows(dry,Particle.Grain)){
      const k=j*8;
      const run=Math.max(0,22528-Math.max(Math.abs(dry.drawData[k]!),Math.abs(dry.drawData[k+2]!)));
      // Fine dry ejecta use a 112-unit contact offset. Water retains 1100.
      const height=dry.drawData[k+1]!-112;
      expect(height).toBe(Math.trunc(run*740/65535));
      expect(height).toBeGreaterThanOrEqual(0);
      expect(height*65535).toBeLessThanOrEqual(run*38000);
    }
    dry.sample(164);expect(dry.count).toBe(0);
  });

  it('maps plasma, arcs, cooling flames and smoke to the emission LUT for each lifetime phase',()=>{
    const f=new ParticleField();
    emit(f,Pulse.Blast,0);
    const materials=(kind:Particle)=>new Set(rows(f,kind).map(k=>f.drawData[k*8+6]));
    f.sample(0);
    expect(f.count).toBe(211);
    expect(materials(Particle.Core)).toEqual(new Set([10]));
    expect(materials(Particle.Arc)).toEqual(new Set([11]));
    expect(materials(Particle.Flame)).toEqual(new Set([10]));
    expect(materials(Particle.Smoke)).toEqual(new Set([14]));
    f.sample(20);expect(materials(Particle.Flame)).toContain(12);
    f.sample(38);
    expect(rows(f,Particle.Core)).toHaveLength(0);expect(rows(f,Particle.Arc)).toHaveLength(0);
    expect(materials(Particle.Flame)).toContain(13);
    f.sample(85);
    expect(rows(f,Particle.Smoke)).toHaveLength(f.count);
    expect(f.count).toBeGreaterThan(0);
    f.sample(160);expect(f.count).toBe(0);
  });

  it('detaches visible nearby blades once, respects crown and blade limits, and restores them by seeking',()=>{
    const f=new ParticleField();
    const tufts=Array.from({length:130},(_,index)=>({...tuft,index:index+100}));
    const crowns=Array.from({length:12},(_,index)=>({...crown,index}));
    f.setPlants([{...tuft,hidden:true},{...tuft,index:42,pose:{tx:30*1024,ty:0,tz:0}},...tufts],crowns);
    emit(f,Pulse.Gust,10,'',56000);
    f.sample(11);
    expect(f.wind).toBe(4096);
    expect(rows(f,Particle.Leaf)).toHaveLength(54);
    expect(rows(f,Particle.Blade)).toHaveLength(96);
    expect(f.detached.size).toBe(96);
    expect(f.detached.has(41)||f.detached.has(42)).toBe(false);
    const live=fingerprint(f);
    f.sample(9);
    expect(f.wind).toBe(windAtTick(9));expect(f.detached.size).toBe(0);
    f.sample(11);expect(fingerprint(f)).toEqual(live);
    emit(f,Pulse.Gust,12,'',56000);
    f.sample(13);
    expect(rows(f,Particle.Blade)).toHaveLength(f.detached.size);
    f.sample(12+MAX_AGE);
    expect(f.detached.size).toBe(0);
    expect(f.wind).toBe(windAtTick(f.tick));
  });
});

function island(){
  const world=new LocalTimeWorld(HOUR),field=new ParticleField();
  const env=new IslandEnvironment(world,field);
  const advance=(n:number,shore?:Uint32Array)=>{
    for(let i=0;i<n;i++){world.step();env.frame(shore);}
  };
  const pond=()=>world.add({id:pondId,kind:'fluid',x:0,y:0,z:0,cols:5,rows:5,cellSize:Q>>1});
  return {world,field,env,advance,pond};
}

describe('island environment on the real local and global timelines',()=>{
  it('decodes signed shoreline heights and uses the nearest dry bank, not a sea or deep inland cell',()=>{
    const shore=new Uint32Array(512*512).fill(-1801<<16);
    const cell=(x:number,z:number)=>((z+256)<<9)+x+256;
    shore[cell(-1,0)]=1<<16;
    shore[cell(0,0)]=-1800<<16;
    shore[cell(1,0)]=0;
    expect(terrainAt(shore,-1,0)).toBe(Mat.Sea);
    expect(terrainAt(shore,0,0)).toBe(Mat.Sand);
    expect(terrainAt(shore,Q>>1,0)).toBe(Mat.Sand);
    expect(terrainAt(shore,Q,0)).toBe(Mat.Grass);
    expect(terrainAt(shore,128*Q,0)).toBe(Mat.Grass);
    expect(terrainAt(undefined,0,0)).toBe(Mat.Grass);
    shore[cell(-22,3)]=-1500<<16;
    shore[cell(4,23)]=-820<<16;
    const {env,field}=island();
    env.frame(shore);env.trigger(Pulse.DropSand);
    expect(field.count).toBe(1);
    expect(field.drawData[0]).toBe((4<<15)+16384);
    expect(field.drawData[2]).toBe((23<<15)+16384);
    env.remove();
  });

  it('crosses both impact boundaries exactly once, sends a real cell impulse and replays the hit after a global branch',()=>{
    const {env,field,world,advance,pond}=island();
    const cove=pond();
    env.frame();
    env.trigger(Pulse.DropSand);env.trigger(Pulse.DropWater);
    advance(IMPACT_TICK-1);
    expect(field.count).toBe(2);
    expect(cove.state.subarray(S.CELLS).some(Boolean)).toBe(false);
    advance(1);
    expect(rows(field,Particle.Grain).length).toBeGreaterThan(0);
    expect(rows(field,Particle.Drop).length).toBeGreaterThan(0);
    expect(cove.state.subarray(S.CELLS).some(Boolean)).toBe(true);
    const impact=fingerprint(field),bytes=field.eventBytes;
    expect(bytes).toBe(4*24);
    env.frame();env.present();
    expect(field.eventBytes).toBe(bytes);
    advance(6);
    world.holdGlobal();world.seek(6);env.frame();
    expect(fingerprint(field)).toEqual(impact);
    world.seek(7);env.frame();
    expect(field.count).toBe(2);
    env.trigger(Pulse.Blast);
    expect(field.eventBytes).toBe(bytes);
    world.release();
    expect(field.eventBytes).toBe(2*24);
    advance(1);
    expect(fingerprint(field)).toEqual(impact);
    expect(field.eventBytes).toBe(bytes);
    env.remove();
  });

  it('detects a skipped impact, suppresses duplicate impacts during stationary presentation and clears its journal',()=>{
    const {env,field,world}=island();
    env.frame();env.trigger(Pulse.DropSand);
    for(let t=0;t<IMPACT_TICK+3;t++)world.step();
    env.frame();
    expect(field.eventBytes).toBe(48);
    expect(rows(field,Particle.Grain).length).toBeGreaterThan(0);
    world.step();env.frame();
    expect(field.eventBytes).toBe(48);
    env.remove();
    expect(field.eventBytes).toBe(0);
    expect(field.count).toBe(0);
    expect(field.drawData.some(Boolean)).toBe(false);
  });

  it('emits sand for a moving foot and one splash on entering the pond, with no repeated splash under water',()=>{
    const {env,field,world,pond}=island();
    pond();
    const actor=world.add({id:'walker',kind:'kinematic',x:4*Q,y:Q>>2,z:0,halfHeight:Q>>2,matId:Mat.Sand});
    env.frame();
    world.drive(actor.id,{x:4*Q+512});world.step();env.frame();
    expect(rows(field,Particle.Grain).length).toBeGreaterThan(0);
    expect(field.eventBytes).toBe(24);
    world.drive(actor.id,{x:4*Q+1024});world.step();env.frame();
    expect(field.eventBytes).toBe(24);
    world.drive(actor.id,{x:0});world.step();env.frame();
    expect(rows(field,Particle.Drop).length).toBeGreaterThan(0);
    expect(field.eventBytes).toBe(48);
    world.drive(actor.id,{x:1000});world.step();env.frame();
    expect(field.eventBytes).toBe(48);
    env.remove();
  });

  it('uses bounded radial force, compresses nearby decor temporarily and transfers impulse to protected bodies and fluid',()=>{
    expect(radialImpulse(0,0,12*Q,42000)).toBe(42000);
    expect(radialImpulse(2*Q,0,12*Q,42000)).toBe(21000);
    expect(radialImpulse(0,-2*Q,12*Q,42000)).toBe(21000);
    expect(radialImpulse(12*Q,Q,12*Q,42000)).toBe(0);
    const {env,field,world,pond,advance}=island();
    const cove=pond();
    const body=world.add({id:'guardian',kind:'dynamic',matId:Mat.Body,x:0,y:Q,z:0,external:true});
    const decor=world.add({id:'decor:chair',kind:'static',x:Q,y:0,z:0});
    const remote=world.add({id:'decor:tree',kind:'static',x:15*Q,y:0,z:0});
    world.select(body.id);
    env.frame();env.trigger(Pulse.Blast);
    expect(body.destroyed).toBe(false);
    expect(body.state[S.VY]).toBeGreaterThan(0);
    expect(cove.state.subarray(S.CELLS).some(Boolean)).toBe(true);
    expect(rows(field,Particle.Core)).toHaveLength(1);
    expect(rows(field,Particle.Grain).length).toBeGreaterThan(0);
    expect(rows(field,Particle.Drop).length).toBeGreaterThan(0);
    advance(5);
    expect(decor.state[S.DEFORM]).toBeGreaterThan(0);
    expect(remote.state[S.DEFORM]).toBe(0);
    const compressed=decor.state[S.DEFORM];
    advance(35);
    expect(decor.state[S.DEFORM]).toBe(0);
    world.holdGlobal();world.seek(35);env.frame();
    expect(decor.state[S.DEFORM]).toBe(compressed);
    world.release();env.remove();
  });

  it('freezes only the selected source, lets snow and another emitter advance, and branches at the restored local tick',()=>{
    const {env,field,world,advance}=island();
    field.setPlants([tuft],[crown]);
    const actor=world.add({id:'actor',kind:'kinematic',x:0,y:Q,z:0});
    env.frame();world.select(actor.id);
    advance(5);
    env.trigger(Pulse.Gust);
    advance(10);
    const at15=fingerprint(field);
    expect(at15.counts[Particle.Blade]).toBe(1);
    advance(10);
    env.trigger(Pulse.Gust);env.trigger(Pulse.DropSand);env.trigger(Pulse.Snow);
    advance(5);
    const available=field.eventBytes;
    world.hold(actor.id);
    world.seek(15);env.frame();
    expect(world.localTick(actor.id)).toBe(15);
    expect(fingerprint(field).hashes[Particle.Leaf]).toBe(at15.hashes[Particle.Leaf]);
    const independent=fingerprint(field).hashes[Particle.Ball];
    env.trigger(Pulse.Snow);
    expect(field.eventBytes).toBe(available);
    advance(8);
    expect(world.localTick(actor.id)).toBe(15);
    expect(fingerprint(field).hashes[Particle.Leaf]).toBe(at15.hashes[Particle.Leaf]);
    expect(fingerprint(field).hashes[Particle.Ball]).not.toBe(independent);
    expect(field.snow).toBe(true);
    world.release();
    advance(11);
    expect(world.localTick(actor.id)).toBe(26);
    expect(rows(field,Particle.Leaf)).toHaveLength(9);
    expect(field.snow).toBe(true);
    env.remove();
  });
});

describe('global traversal of a locally branched emitter',()=>{
  it('chooses the pre-fork history by world tick, not by the local timestamp shared by both branches',()=>{
    const f=new ParticleField();
    emit(f,Pulse.DropSand,12,'actor');
    emit(f,Pulse.Blast,60,'actor');
    emit(f,Pulse.Snow,40,'',1);
    f.sample(66,()=>66);
    const before=fingerprint(f);
    expect(before.counts[Particle.Core]).toBe(1);
    f.branch('actor',20,()=>20,100);
    emit(f,Pulse.Water,60,'actor');
    f.sample(146,()=>66);
    const after=fingerprint(f);
    expect(after.counts[Particle.Core]).toBe(0);
    expect(after.counts[Particle.Drop]).toBeGreaterThan(0);
    expect(after.hashes[Particle.Ball]).toBe(before.hashes[Particle.Ball]);
    f.sample(66,()=>66);
    expect(fingerprint(f)).toEqual(before);
    f.branch('actor',40,()=>40,150);
    emit(f,Pulse.Sand,60,'actor');
    f.sample(176,()=>66);
    expect(rows(f,Particle.Grain).length).toBeGreaterThan(0);
    expect(rows(f,Particle.Drop)).toHaveLength(0);
    f.sample(146,()=>66);expect(fingerprint(f)).toEqual(after);
    f.sample(66,()=>66);expect(fingerprint(f)).toEqual(before);
    // A global branch before both forks restores the old channel and abandons
    // both the local water and local sand editions, even past their cutovers.
    f.branch(null,66,()=>66);
    const original=new ParticleField();
    emit(original,Pulse.DropSand,12,'actor');
    emit(original,Pulse.Blast,60,'actor');
    emit(original,Pulse.Snow,40,'',1);
    for(const tick of [66,100,146,150,176,230]){
      f.sample(tick);original.sample(tick);
      expect(fingerprint(f)).toEqual(fingerprint(original));
    }
  });

  it('restores a selected source and its effect hash when an actual global scrub crosses the release',()=>{
    const {world,field,advance,env}=island();
    const actor=world.add({id:'actor',kind:'kinematic',x:0,y:Q,z:0});
    field.setPlants([tuft],[crown]);
    world.select(actor.id);
    env.frame();
    advance(60);env.trigger(Pulse.Gust);advance(6);
    const original=fingerprint(field);
    expect(original.counts[Particle.Leaf]).toBeGreaterThan(0);
    advance(34);
    world.hold(actor.id);world.seek(80);world.release();env.frame();
    expect(world.localTick(actor.id)).toBe(20);
    advance(46);
    expect(world.localTick(actor.id)).toBe(66);
    const edited=fingerprint(field);
    expect(edited.counts[Particle.Leaf]).toBe(0);
    world.holdGlobal();world.seek(80);env.frame();
    expect(world.tick).toBe(66);
    expect(world.localTick(actor.id)).toBe(66);
    expect(fingerprint(field)).toEqual(original);
    world.seek(0);env.frame();
    expect(fingerprint(field)).toEqual(edited);
    world.release();env.remove();
  });
});

it.each([true,false])('hides a new post-fork emission from earlier world history, existing source = %s',existing=>{
  const f=new ParticleField();
  if(existing)emit(f,Pulse.DropSand,10,'actor');
  f.sample(66,()=>66);
  const original=fingerprint(f);
  f.branch('actor',20,()=>20,100);
  emit(f,Pulse.Blast,30,'actor');
  f.sample(116,()=>36);
  expect(rows(f,Particle.Core)).toHaveLength(1);
  f.sample(66,()=>66);
  expect(fingerprint(f)).toEqual(original);
  f.branch(null,66,()=>66);
  f.sample(116,()=>36);
  expect(rows(f,Particle.Core)).toHaveLength(0);
  expect(rows(f,Particle.Ball)).toHaveLength(Number(existing));
});

it('preserves exact impact ages and water cell history when several fixed ticks elapse between rendered frames',()=>{
  const simulate=(cadence:number)=>{
    const {world,field,env,pond}=island();
    const cove=pond();
    env.trigger(Pulse.DropWater);env.trigger(Pulse.DropSand);
    const frames=[];
    for(let t=1;t<=72;t++){
      world.step();
      if(t%cadence===0)env.frame();
      if(t%12===0){
        frames.push({data:fingerprint(field),cells:cove.state.slice(S.CELLS),events:field.eventBytes});
      }
    }
    env.remove();
    return frames;
  };
  const baseline=simulate(1);
  expect(baseline[3]!.data.counts[Particle.Drop]).toBeGreaterThan(0);
  expect(baseline[3]!.data.counts[Particle.Grain]).toBeGreaterThan(0);
  expect(baseline[3]!.cells.some(Boolean)).toBe(true);
  expect(simulate(3)).toEqual(baseline);
  expect(simulate(12)).toEqual(baseline);
});

it('releases an authored sprig at its original height once and restores the attachment on a direct seek',()=>{
  const f=new ParticleField();
  const sprig={index:91,sprig:true,pose:{tx:100,ty:3072,tz:-120}};
  f.setPlants([],[sprig]);
  emit(f,Pulse.Gust,50);
  f.sample(50);
  expect(f.detached).toEqual(new Set([sprig.index]));
  expect(rows(f,Particle.Leaf)).toHaveLength(3);
  for(const i of rows(f,Particle.Leaf))expect(f.drawData[i*8+1]).toBe(sprig.pose.ty<<6);
  const start=fingerprint(f);
  emit(f,Pulse.Gust,55);
  f.sample(56);
  expect(rows(f,Particle.Leaf)).toHaveLength(3);
  f.sample(49);
  expect(f.count).toBe(0);expect(f.detached.size).toBe(0);
  f.sample(50);
  expect(fingerprint(f)).toEqual(start);
  f.sample(55+MAX_AGE);
  expect(f.detached.size).toBe(0);
});

it('keeps sealed emission pages intact when a new branch overwrites the tail of another page',()=>{
  const f=new ParticleField();
  for(let i=0;i<545;i++)emit(f,Pulse.DropSand,i,'bank');
  const snapshots=[253,254,255,256,260,511,512,530,549].map(t=>{
    f.sample(t,()=>t);
    return {t,expected:fingerprint(f)};
  });
  f.branch('bank',258,()=>258,550);
  for(let i=259;i<=530;i++)emit(f,Pulse.DropWater,i,'bank');
  f.sample(822,()=>530);
  const newer=fingerprint(f);
  expect(newer.counts[Particle.Ball]).toBe(60);
  f.branch('bank',242,()=>242,830);
  for(let i=243;i<=272;i++)emit(f,Pulse.Gust,i,'bank');
  for(const {t,expected} of snapshots){
    f.sample(t,()=>t);
    expect(fingerprint(f)).toEqual(expected);
  }
  f.sample(822,()=>530);
  expect(fingerprint(f)).toEqual(newer);
  f.branch(null,822,()=>530);
  f.sample(860,()=>568);
  expect(rows(f,Particle.Ball)).toHaveLength(22);
  for(const {t,expected} of snapshots){
    f.sample(t,()=>t);
    expect(fingerprint(f)).toEqual(expected);
  }
});
