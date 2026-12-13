// Browser-free 60 Hz island workload. Uses the shipped integer simulation,
// GRN2 clip durations and AnimationAction, not a separate benchmark solver.
// Run after grain:prepare with node frontend/scripts/rewind-hour.mjs.
import { strict as assert } from 'node:assert';
import { registerHooks, stripTypeScriptTypes } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';

const root = new URL('../src/grain/', import.meta.url);
const loader = registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.startsWith(root.href) && specifier.startsWith('.')) {
      const file = new URL(specifier + '.ts', context.parentURL);
      if (existsSync(file)) return next(file.href,context);
    }
    return next(specifier,context);
  },
  load(url, context, next) {
    if (url.startsWith(root.href) && url.endsWith('.ts')) {
      const source = stripTypeScriptTypes(readFileSync(new URL(url),'utf8'),{mode:'transform'});
      return {format:'module', source, shortCircuit:true};
    }
    return next(url,context);
  },
});
const {HOUR,HZ,HOT_TICKS,EVENT_BYTES,LocalTimeWorld,Q,S} = await import('../src/grain/rewind/index.ts');
const {LIQUID_CAP,PACKET_VOLUME,liquidBalance,liquidCount}=await import('../src/grain/rewind/liquid.ts');
const {AnimationClip,AnimationAction} = await import('../src/grain/animation.ts');
const {GrainAsset} = await import('../src/grain/assets/binary.ts');
loader.deregister();

function data(name) {
  const buf = readFileSync(new URL('../public/gltf/'+name, import.meta.url));
  return buf.buffer.slice(buf.byteOffset,buf.byteOffset+buf.byteLength);
}
const asset = new GrainAsset(data('guardians/02.grain'),data('guardians/_motion.gseam'));
assert.ok(asset.clips.length);
const clips = asset.clips.map(c=>new AnimationClip(c.name,c.ticks,[],true));
const world = new LocalTimeWorld(HOUR);
const actors = Array.from({length:10},(_,i)=>{
  const id = i===0?'pet:0':'guardian:'+i;
  return world.add({id,kind:'kinematic',external:true,x:-(i+3)*Q,y:0,z:4*Q});
});
const actions = actors.map((_,i)=>new AnimationAction(clips[i%clips.length]).play());
const ball = world.add({id:'ball',kind:'dynamic',x:-Q,y:Q>>2,z:-9*Q});
const decor = Array.from({length:49},(_,i)=>world.add({id:'decor:'+i,kind:'static',external:true,
  x:((i%7)+5)*Q,y:0,z:((i-i%7)-28)*Q}));
const cove = world.add({id:'cove',kind:'fluid',x:0,y:0,z:4*Q,cols:17,rows:17,liquid:true,gravity:-642253});
const all = [ball,cove,...actors,...decor];
const hash = s=>{
  let h=0x811c9dc5;
  for(let j=0;j<s.length;j++)h=Math.imul(h^s[j],16777619);
  return h;
};
// Keep the independent forward oracle outside the measured journal.
const fluidHashes=new Int32Array(HOUR+1);
fluidHashes[0]=hash(cove.state);
const samples=new Map();
for(let s=0;s<3600;s++)samples.set(s*HZ+(s*37)%HZ,null);
for(let s=0;s<=HOT_TICKS;s++)samples.set(HOUR-s,null);
samples.set(0,all.map(body=>hash(body.state)));
globalThis.gc?.();
const start=performance.now(), baseline=process.memoryUsage();
let spin=0,coveActivity=0,actorChanges=0;
let mobileTicks=0, peakPackets=0, lastCount=0, promoted=0, reabsorbed=0;
let completeReturns=0, benign=0, impacts=0;
// Sample both sides of a launch. A returning packet and a new packet in
// one tick must count separately. The moving pet only induces low wakes.
function splash(x,amount){
  assert.ok(world.splash(cove.id,x,4*Q,amount));
  const count=liquidCount(cove);
  assert.ok(count>=lastCount);
  promoted+=count-lastCount;
  peakPackets=Math.max(peakPackets,count);
  lastCount=count;
  if(Math.abs(amount)>1024)impacts++;else benign++;
}
function collectReturns(){
  const count=liquidCount(cove);
  if(count>lastCount)throw Error('Unexpected mobile source at '+world.tick);
  reabsorbed+=lastCount-count;
  if(lastCount && !count)completeReturns++;
  lastCount=count;
}
// Match the island drop callback. It runs after this tick's pressure solve
// and before the journal is committed. The other impacts enter before it.
world.onContacts(()=>{
  const t=world.tick+1;
  if(t<=HOUR && t%1379===11){collectReturns();splash(0,16376);}
});
for(let t=1;t<=HOUR;t++) {
  for(let i=0;i<actors.length;i++) {
    const a=actors[i], action=actions[i];
    action.advanceTick();
    const phase=action.tick();
    if(phase!==a.state[S.PHASE])actorChanges++;
    const pose={phase,anim:i%clips.length+1};
    if(!i) {
      const r=t%1200;
      pose.x=(r<600?r-300:900-r)*655;
      pose.yaw=r<600?102944:-102944;
    }
    world.drive(a.id,pose);
  }
  if(t%3600===13) {
    const direction=t%7200===13?1:-1;
    world.drive(ball.id,{x:-Q,y:Q,vx:direction*2*Q,vy:Q,vz:0,wx:0,wy:direction*Q,wz:12*Q});
  }
  if(t%8191===29)splash(Q>>2,-31000);
  if(t%2003===7)splash(-(Q>>1),1024);
  if(t%1889===21)world.morph(decor[0].id,(t&1)?Q>>4:0,43);
  world.step();
  if(ball.state[S.WZ])spin++;
  if(cove.state[S.DEFORM])coveActivity++;
  collectReturns();
  if(lastCount>0)mobileTicks++;
  if(liquidBalance(cove)!==0)throw Error('Changed water mass at tick '+t);
  fluidHashes[t]=hash(cove.state);
  if(samples.has(t))samples.set(t,all.map(body=>hash(body.state)));
}
const simulated=performance.now();
globalThis.gc?.();
const heap=process.memoryUsage();
assert.equal(world.tick,HOUR);
assert.equal(all.length,61);
assert.ok(spin>0 && coveActivity>0 && actorChanges>=HOUR*9);
assert.ok(mobileTicks>0 && peakPackets<=LIQUID_CAP && completeReturns>0);
assert.equal(promoted-reabsorbed,lastCount);
const memory=world.memory();
assert.equal(memory.events*EVENT_BYTES,memory.eventBytes);
const mismatch=(tick,body)=>{throw Error('State mismatch at tick '+tick+' on '+body.id)};
let maximum=0,globalChecks=0,localChecks=0;
world.holdGlobal();
for(const [tick,expected] of samples) {
  const age=HOUR-tick;
  world.seek(age);
  if(world.tick!==tick)throw Error('Clock mismatch');
  for(let i=0;i<all.length;i++){
    const b=all[i];
    if(hash(b.state)!==expected[i])mismatch(tick,b);
    maximum=Math.max(maximum,b.ring.lastReplay);
    if(age<=HOT_TICKS && b.ring.lastReplay)throw Error('Recent tick replayed');
    globalChecks++;
  }
}
world.seek(0);world.release();
const liquidStart=performance.now();
// Verify every packet lane at every tick through the same public seek path.
// The random offsets above also exercise independent 0..59 step restarts.
world.hold(cove.id);
let fluidChecks=0;
for(let t=0;t<=HOUR;t++){
  const age=HOUR-t;
  world.seek(age);
  if(hash(cove.state)!==fluidHashes[t] || world.localTick(cove.id)!==t)mismatch(t,cove);
  if(liquidBalance(cove)!==0)throw Error('Restored mass changed at tick '+t);
  if(age<=HOT_TICKS && cove.ring.lastReplay)throw Error('Liquid hot-cache miss');
  fluidChecks++;
}
world.release();
const liquidMs=performance.now()-liquidStart;
for(let i=0;i<12;i++){
  const b=all[i];
  world.hold(b.id);
  for(const [tick,expected] of samples) {
    world.seek(HOUR-tick);
    if(hash(b.state)!==expected[i])mismatch(tick,b);
    localChecks++;
  }
  world.seek(0);world.release();
}
assert.equal(maximum,59);
const seeks=performance.now();
const afterRead=world.memory();
world.hold(actors[0].id);
world.seek(HOUR-127);
const held=actors[0].state.slice();
for(let i=0;i<3;i++)world.step();
assert.deepEqual(actors[0].state,held);
assert.equal(world.tick,HOUR+3);
world.release();
assert.equal(world.localTick(actors[0].id),127);
console.log(JSON.stringify({ticks:HOUR,seconds:3600,bodies:60,actorChanges,clipTicks:clips.map(c=>c.ticks),
  spin,coveSize:[17,17],coveActivity,checkpoints:samples.size,globalChecks,localChecks,mismatches:0,
  liquid:{fluidChecks,impacts,benign,mobileTicks,peakPackets,promoted,reabsorbed,completeReturns,
    finalPackets:lastCount,volumePerPacket:PACKET_VOLUME,volumeErrors:0},
  maximum,memory,postSeek:afterRead.allocatedBytes,postLocalBranch:world.memory().allocatedBytes,
  // Heap statistics include the oracle, JIT and transient allocations. The
  // deterministic payload figures above do not include host object headers.
  collected:!!globalThis.gc,heapDelta:heap.heapUsed-baseline.heapUsed,bufferDelta:heap.arrayBuffers-baseline.arrayBuffers,
  simulationMs:Math.round(simulated-start),verifyMs:Math.round(seeks-simulated),
  exhaustiveLiquidMs:Math.round(liquidMs),sampledVerifyMs:Math.round(seeks-simulated-liquidMs)},null,2));
