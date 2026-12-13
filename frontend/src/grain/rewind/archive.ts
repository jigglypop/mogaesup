import { packMaterial, unpackMaterial, type MaterialGrain } from '../materials/table';
import { clamp, div, HZ, natural, sat, word } from './fixed';
import { S, type TimeEntity } from './entity';
import type { RingMemory } from './history';
import { integrate } from './solid';
import { disturb, finishFluid, startFluid } from './fluid';
import { integrateChannels } from './curves';
import { integrateRecoil } from './materialPhysics';

export const HOUR = 3600 * HZ;
export const HOT_TICKS = 10 * HZ;
export const EVENT_BYTES = 24;
const HOT = HOT_TICKS + 1;
const STRIDE = 6;
const EMPTY = new Int32Array();
const second = (t:number) => t - t % HZ;
const minimum = (a:number,b:number) => a < b ? a : b;

// Keys reference only the immutable birth pose and their absolute frame.
// Storing signed differences makes static coordinates, unit rotations and
// the normal clock increment all zero, without chaining adjacent keys.
function compress(words:Int32Array,initial:Int32Array,frame:number) {
  const base=(i:number)=>i===initial.length?frame:(initial[i]??0);
  const bytes:number[] = [];
  function put(n:number) {
    n >>>= 0;
    while (n >= 128) { bytes.push(128 | (n & 127)); n >>>= 7; }
    bytes.push(n);
  }
  for (let i=0;i<words.length;) {
    const v=(words[i]!-base(i))|0;
    i++;
    if (v) put((v<<1) ^ (v>>31));
    else {
      const start=i-1;
      while (i<words.length && words[i]===base(i)) i++;
      put(0); put(i-start);
    }
  }
  return Uint8Array.from(bytes);
}

function expand(bytes:Uint8Array,words:Int32Array,initial:Int32Array,frame:number) {
  let i=0;
  function read() {
    let n=0;
    for (let shift=0;shift<=28;shift+=7) {
      const b=bytes[i++]!;
      n |= (b&127)<<shift;
      if(b<128) return n>>>0;
    }
    throw Error('Invalid time key');
  }
  words.set(initial);
  words[initial.length]=frame;
  words.fill(0,initial.length+1);
  for(let j=0;j<words.length;) {
    const value=read();
    if (!value) j+=read();
    else {words[j]=words[j]!+((value>>>1) ^ -(value&1));j++;}
  }
}

// Each page belongs to exactly one entity and one second. The event clock
// fits in the low six bits of lane zero. The remaining lanes are a type-
// specific index or mask and four signed parameters. There are no pointers
// to mutable state or variable-length events in this stream.
const CORRECTION=0, IMPULSE=1, SPLASH=2, MATERIAL=3, BOUNDARY=4, HOLD=5, CONTACT_SPLASH=6;
type Material = Readonly<MaterialGrain>;
class Page {
  events = EMPTY;
  end = 0;
  constructor(readonly at:number,readonly key:Uint8Array,readonly grain:Material,readonly held:boolean) {}
  add(phase:number,kind:number,group:number,index:number,a:number,b:number,c:number,d:number) {
    const i=this.end;
    if(i===this.events.length) {
      const next=new Int32Array(i ? i*2 : STRIDE);
      next.set(this.events);
      this.events=next;
    }
    const v=this.events;
    v[i]=(group<<10)|(kind<<6)|phase;
    v[i+1]=index; v[i+2]=a; v[i+3]=b; v[i+4]=c; v[i+5]=d;
    this.end+=STRIDE;
  }
  finish() { if(this.events.length!==this.end) this.events=this.events.slice(0,this.end); }
  prefix(phase:number) {
    const copy=new Page(this.at,this.key,this.grain,this.held);
    let i=0;
    while(i<this.end && (this.events[i]!&63)<=phase)i+=STRIDE;
    copy.events=this.events.slice(0,i);copy.end=i;
    return copy;
  }
}

// The replay body borrows the immutable shape and motion configuration.
// Its state, material row, wave scratch and writer are entirely private.
// Reuse the actual integer solvers so an unforced step has no event cost.
class Machine {
  readonly words:Int32Array;
  readonly body:TimeEntity;
  readonly size:number;
  readonly linear:boolean;
  grain:Material;
  held=false;
  constructor(owner:TimeEntity) {
    this.size=owner.state.length;
    this.words=new Int32Array(this.size+5);
    this.words.set(owner.state);
    this.grain=owner.grain;
    this.linear=owner.kind==='kinematic'||owner.external;
    const s=this.words.subarray(0,this.size);
    this.body=Object.create(owner,{
      state:{value:s}, grain:{get:()=>this.grain},
      acceleration:{value:new Int32Array(owner.acceleration.length)},
      ring:{value:{set:(i:number,v:number)=>{s[i]=v;}}},
    }) as TimeEntity;
  }
  advance() {
    if(this.held)return;
    const b=this.body,s=this.words,n=this.size;
    s[n]=s[n]!+1;
    if(this.linear) {
      s[S.X]=s[S.X]!+s[n+1]!;
      s[S.Y]=s[S.Y]!+s[n+2]!;
      s[S.Z]=s[S.Z]!+s[n+3]!;
      s[S.PHASE]=s[S.PHASE]!+s[n+4]!;
    }
    if(!b.destroyed && !b.external) {
      if(b.kind==='dynamic') integrate(b);
      if(b.kind==='fluid') {startFluid(b);finishFluid(b);}
    }
    integrateChannels(b);
    if(s[S.RECOIL_LEFT]) integrateRecoil(b);
  }
  correct(index:number,delta:number) {
    const s=this.words;
    s[index]=s[index]!+delta;
    if(this.linear && (index<=S.Z || index===S.PHASE)) {
      const k=this.size+(index===S.PHASE ? 4 : index+1);
      s[k]=s[k]!+delta;
    }
  }
  input(kind:number,index:number,x:number,y:number,z:number) {
    if(kind===SPLASH || kind===CONTACT_SPLASH) disturb(this.body,index,x);
    if(kind===IMPULSE) {
      const s=this.words;
      s[S.VX]=sat(s[S.VX]!+x);s[S.VY]=sat(s[S.VY]!+y);s[S.VZ]=sat(s[S.VZ]!+z);
    }
  }
  // Authoritative native contact and drive outputs can differ from the
  // isolated solver. Store just the impulse in the predicted derivative,
  // grouping up to four nonzero lanes of one 32-word block per event.
  reconcile(state:Int32Array,clock:number,page:Page|undefined,phase:number,kind=CORRECTION) {
    let group=0, bits=0, count=0, a=0,b=0,c=0,d=0;
    const emit=()=>{
      page?.add(phase,kind,group,bits,a,b,c,d);
      bits=count=a=b=c=d=0;
    };
    for(let j=0;j<=this.size;j++) {
      const change=((j===this.size?clock:state[j]!) - this.words[j]!)|0;
      if(!change)continue;
      this.correct(j,change);
      if(!page)continue;
      if(count && group!==(j>>>5))emit();
      group=j>>>5;
      bits|=1<<(j&31);
      if(!count)a=change;else if(count===1)b=change;else if(count===2)c=change;else d=change;
      if(++count===4)emit();
    }
    if(count)emit();
  }
  forward(page:Page,phase:number,cursor:number) {
    const v=page.events;
    let advanced=false;
    while(cursor<page.end && (v[cursor]!&63)===phase) {
      const code=v[cursor]!, kind=(code>>>6)&15;
      // Contacts sampled after the water solve still belong to this tick.
      // Advance before that impulse (or its material row), exactly once.
      if(!advanced && (kind===CORRECTION || kind===CONTACT_SPLASH || (kind===MATERIAL && (code>>>10)))) {
        this.advance();
        advanced=true;
      }
      if(kind===CORRECTION || kind===BOUNDARY) {
        const base=(code>>>10)<<5;
        let lane=cursor+2;
        for(let bits=v[cursor+1]!;bits;bits&=bits-1)
          this.correct(base+31-Math.clz32(bits&-bits),v[lane++]!);
      } else if(kind===HOLD) {
        this.held=!!v[cursor+1];
      } else if(kind===MATERIAL) {
        const raw=new Uint32Array(8);
        raw.set(v.subarray(cursor+2,cursor+6));cursor+=STRIDE;
        raw.set(v.subarray(cursor+2,cursor+6),4);
        this.grain=unpackMaterial(raw);
      } else this.input(kind,v[cursor+1]!,v[cursor+2]!,v[cursor+3]!,v[cursor+4]!);
      cursor+=STRIDE;
    }
    if(!advanced)this.advance();
    return cursor;
  }
}

export interface ArchiveMemory extends RingMemory {
  hotBytes:number;
  keyBytes:number;
  keyframes:number;
  eventBytes:number;
  events:number;
}
export function blankMemory():ArchiveMemory {
  return {usedBytes:0,storageBytes:0,indexBytes:0,stagingBytes:0,allocatedBytes:0,
    hotBytes:0,keyBytes:0,keyframes:0,eventBytes:0,events:0};
}

class Archive {
  private readonly live:Machine;
  private reader?:Machine;
  private scanPage?:Page;
  private scanAt=-2;
  private scanEvent=0;
  private isolatedWater=false;
  private advanced=false;
  private readonly hot:Int32Array;
  // Dense grids benefit from one contiguous copy. Most actor frames only
  // change position and clip phase. Allocate each such lane on first use
  // and address its 601 entries directly; no scan through earlier ticks.
  private readonly lanes?:(Int32Array|undefined)[];
  private readonly active?:Uint16Array;
  private activeCount=0;
  private readonly pages:(Page|undefined)[];
  private readonly initial:Int32Array;
  private hotStart:number;
  private idleThrough:number;
  private page:Page;
  private floor:number;
  lastReplay=0;
  constructor(private readonly owner:TimeEntity,readonly capacity:number,public frame:number,initial?:Int32Array) {
    this.live=new Machine(owner);
    this.floor=Math.max(0,frame-capacity);
    this.initial=initial??owner.state.slice();
    this.pages=new Array(div(capacity+HZ-1,HZ)+1);
    this.idleThrough=this.hotStart=frame;
    if(owner.kind!=='fluid') {
      this.lanes=new Array(this.initial.length);
      this.active=new Uint16Array(this.initial.length);
    }
    this.hot=new Int32Array(this.lanes?HOT:HOT*(this.initial.length+1));
    const start=second(frame);
    this.live.words[this.initial.length]=start;
    this.page=this.key(start);
    this.live.words[this.initial.length]=frame;
    this.cache(frame,this.live);
  }
  get available(){return this.frame-this.floor;}
  get clock(){return this.live.words[this.initial.length]!;}
  private index(frame:number) {return div(frame,HZ)%this.pages.length;}
  private key(frame:number) {
    const page=new Page(frame,compress(this.live.words,this.initial,frame),this.live.grain,this.live.held);
    this.pages[this.index(frame)]=page;
    return page;
  }
  // Incoming writes call touch in set and curve commits. Allocate once at
  // the first changed word and initialize its older slots from the birth
  // pose. Subsequent cache writes only touch the few active channels.
  touch(index:number) {
    if(this.lanes && !this.lanes[index]) {
      this.lanes[index]=new Int32Array(HOT).fill(this.initial[index]!);
      this.active![this.activeCount++]=index;
    }
  }
  touchCurves(mask:number) {
    // Prescribed channels advance directly by exact carry, bypassing set.
    if(mask&1){this.touch(S.DEFORM);this.touch(S.MORPH_PHASE);this.touch(S.MORPH_LEFT);}
    if(mask&2){this.touch(S.DAMAGE);this.touch(S.DAMAGE_PHASE);this.touch(S.DAMAGE_LEFT);}
  }
  private cache(frame:number,source:Machine) {
    const n=this.initial.length,slot=frame%HOT;
    if(!this.lanes) {
      this.hot.set(source.words.subarray(0,n+1),slot*(n+1));
      return;
    }
    this.hot[slot]=source.words[n]!;
    for(let i=0;i<this.activeCount;i++) {
      const lane=this.active![i]!;
      this.lanes[lane]![slot]=source.words[lane]!;
    }
  }
  fork() {
    const other=new Archive(this.owner,this.capacity,this.frame,this.initial);
    other.floor=this.floor;
    other.hot.set(this.hot);
    if(this.lanes && other.lanes) {
      other.active!.set(this.active!);
      other.activeCount=this.activeCount;
      for(let i=0;i<this.activeCount;i++) {
        const lane=this.active![i]!;
        other.lanes[lane]=this.lanes[lane]!.slice();
      }
    }
    other.hotStart=this.hotStart;
    other.idleThrough=this.idleThrough;
    other.live.words.set(this.live.words);
    other.live.grain=this.live.grain;
    other.live.held=this.live.held;
    // Completed seconds are immutable. Only the active tail is copied.
    for(let i=0;i<this.pages.length;i++)other.pages[i]=this.pages[i];
    other.page=this.page.prefix(this.frame%HZ);
    other.pages[other.index(this.frame)]=other.page;
    return other;
  }
  input(kind:number,index:number,x:number,y:number,z:number) {
    const phase=(this.frame+1)%HZ;
    // Particle launch can depend on the material active at the impact,
    // before a further table edit or the end of this same fixed tick.
    const contact=kind===CONTACT_SPLASH;
    if(contact && !this.isolatedWater && !this.advanced) {
      this.live.advance();
      this.advanced=true;
    }
    this.syncMaterial(phase,contact);
    if(phase)this.page.add(phase,kind,0,index,x,y,z,0);
    if(!contact || !this.isolatedWater)this.live.input(kind,index,x,y,z);
  }
  // The isolated cove will run its own integer stencil once on this tick.
  // Capture only the impulses delivered across its boundary. Replay runs
  // that same stencil, avoiding a second full simulation while recording.
  beforeWater(state:Int32Array,isolated:boolean) {
    const phase=(this.frame+1)%HZ;
    this.syncHold(phase,false);
    this.syncMaterial(phase);
    if(phase)this.live.reconcile(state,this.clock,this.page,phase,BOUNDARY);
    this.isolatedWater=isolated;
  }
  private syncMaterial(phase:number,afterStep=false) {
    const m=this.owner.grain;
    if(this.live.grain!==m) {
      if(phase) {
        const v=packMaterial(m);
        for(let i=0;i<8;i+=4)this.page.add(phase,MATERIAL,Number(afterStep),i,v[i]!,v[i+1]!,v[i+2]!,v[i+3]!);
      }
      this.live.grain=m;
    }
  }
  private syncHold(phase:number,held:boolean) {
    // A frozen cove is a stationary boundary for the world. Journal a
    // single transition, not fictitious corrections for every liquid lane.
    if(this.live.held!==held) {
      this.live.held=held;
      if(phase)this.page.add(phase,HOLD,0,Number(held),0,0,0,0);
    }
  }
  append(state:Int32Array,clock:number,held=false) {
    const phase=++this.frame%HZ;
    this.syncMaterial(phase,this.advanced||this.isolatedWater);
    this.syncHold(phase,held);
    if(this.isolatedWater) {
      this.live.words.set(state);
      this.live.words[this.initial.length]=clock;
      this.isolatedWater=false;
    } else {
      if(!this.advanced)this.live.advance();
      this.advanced=false;
      this.live.reconcile(state,clock,phase?this.page:undefined,phase);
    }
    if(!phase) {
      this.page.finish();
      this.page=this.key(this.frame);
    }
    this.floor=Math.max(this.floor,this.frame-this.capacity);
    this.hotStart=Math.max(this.hotStart,this.frame-HOT_TICKS);
    this.cache(this.frame,this.live);
  }
  // Input received after the last fixed step belongs to the same instant
  // when a scrub begins. Remove queued next-step impulses before replacing it.
  replaceHead(state:Int32Array) {
    this.page=this.page.prefix(this.frame%HZ);
    this.pages[this.index(this.frame)]=this.page;
    this.replay(this.frame,this.live);
    this.replace(state,this.clock);
  }
  // A local release may replace the pose at this world tick, independently
  // of the selected entity's resumed tick. The global track keeps both.
  replace(state:Int32Array,clock:number) {
    const phase=this.frame%HZ;
    this.live.reconcile(state,clock,phase?this.page:undefined,phase);
    if(!phase)this.page=this.key(this.frame);
    this.cache(this.frame,this.live);
  }
  private replay(frame:number,machine:Machine,cacheFrom=-1) {
    const start=second(frame),page=this.pages[this.index(frame)];
    this.lastReplay=frame-start;
    if(!page || page.at!==start) {
      // Before the entity's first change the immutable initial pose is
      // the key for every idle second. No allocation for static scenery.
      machine.held=false;
      machine.words.fill(0);
      machine.words.set(this.initial);
      for(let t=cacheFrom<0?frame:Math.max(start,cacheFrom);t<=frame;t++){
        machine.words[this.initial.length]=t;
        if(cacheFrom>=0)this.cache(t,machine);
      }
      return;
    }
    // Sequential playback of a coupled liquid page already has the exact
    // preceding state in the private decoder. Never reuse the visible state,
    // skip an event, or continue across a key boundary or changed page.
    const sequential=this.owner.liquid && machine===this.reader;
    if(sequential && this.scanPage===page && this.scanAt+1===frame) {
      this.scanEvent=machine.forward(page,frame-start,this.scanEvent);
      this.scanAt=frame;
      this.lastReplay=1;
      return;
    }
    machine.grain=page.grain;
    machine.held=page.held;
    expand(page.key,machine.words,this.initial,page.at);
    if(cacheFrom>=0 && start>=cacheFrom)this.cache(start,machine);
    let cursor=0;
    for(let i=1;i<=frame-start;i++){
      cursor=machine.forward(page,i,cursor);
      if(cacheFrom>=0 && start+i>=cacheFrom)this.cache(start+i,machine);
    }
    if(sequential) {
      this.scanPage=page;
      this.scanAt=frame;
      this.scanEvent=cursor;
    }
  }
  read(age:number,state:Int32Array) {
    const frame=this.frame-clamp(age,0,this.available);
    if(frame<this.idleThrough) {state.set(this.initial);this.lastReplay=0;return frame;}
    if(frame>=this.hotStart) {
      const n=this.initial.length;
      const slot=frame%HOT;
      this.lastReplay=0;
      if(this.lanes) {
        state.set(this.initial);
        for(let i=0;i<this.activeCount;i++){
          const lane=this.active![i]!;
          state[lane]=this.lanes[lane]![slot]!;
        }
        return this.hot[slot]!;
      }
      const offset=slot*(n+1);
      state.set(this.hot.subarray(offset,offset+n));
      return this.hot[offset+n]!;
    }
    const machine=this.reader??=new Machine(this.owner);
    this.replay(frame,machine);
    state.set(machine.body.state);
    return machine.words[this.initial.length]!;
  }
  truncate(age:number) {
    if(!age)return;
    const frame=this.frame-clamp(age,0,this.available);
    this.scanPage=undefined;
    // Refill the displaced section of the direct address cache once at the
    // branch. Subsequent arbitrary seeks within ten seconds are O(1) in age.
    const first=Math.max(this.floor,frame-HOT_TICKS);
    const last=Math.min(frame,this.hotStart-1);
    for(let t=second(first);t<=last;t+=HZ)this.replay(minimum(t+HZ-1,last),this.live,first);
    this.replay(frame,this.live);
    this.hotStart=first;
    this.idleThrough=minimum(this.idleThrough,frame);
    for(let j=0;j<this.pages.length;j++){
      const p=this.pages[j];
      if(p && p.at>frame)this.pages[j]=undefined;
    }
    this.frame=frame;
    const i=this.index(frame),p=this.pages[i];
    if(p && p.at===second(frame)) this.page=p.prefix(frame%HZ);
    else {
      this.live.words[this.initial.length]=second(frame);
      this.page=this.key(second(frame));
      this.live.words[this.initial.length]=frame;
    }
    this.pages[i]=this.page;
    this.cache(frame,this.live);
  }
  measure(m:ArchiveMemory,seen:Set<object>) {
    m.hotBytes+=this.hot.byteLength;
    if(this.lanes) {
      m.indexBytes+=this.lanes.length*8+this.active!.byteLength+4;
      for(const lane of this.lanes)m.hotBytes+=lane?.byteLength??0;
    }
    m.indexBytes+=this.pages.length*8;
    m.stagingBytes+=this.live.words.byteLength+this.live.body.acceleration.byteLength;
    if(this.reader)m.stagingBytes+=this.reader.words.byteLength+this.reader.body.acceleration.byteLength;
    if(this.owner.liquid && this.reader)m.indexBytes+=16;
    if(!seen.has(this.initial)){seen.add(this.initial);m.stagingBytes+=this.initial.byteLength;}
    for(const page of this.pages) {
      if(!page || seen.has(page))continue;
      seen.add(page);
      if(!seen.has(page.key)) {
        seen.add(page.key);
        m.keyBytes+=page.key.byteLength;
        m.keyframes++;
      }
      m.events+=div(page.end,STRIDE);
      m.eventBytes+=page.end*4;
      m.storageBytes+=page.events.byteLength;
      m.indexBytes+=9; // integer timestamp, used event words and hold flag
    }
  }
}

export class HourRing {
  private archive?:Archive;
  private global?:Archive;
  private frames=0;
  private cursor=0;
  private globalClock?:number;
  private localStamp?:number;
  private pendingWrite=false;
  private waterStep=false;
  constructor(private readonly owner:TimeEntity,readonly capacity:number) {}
  get state(){return this.owner.state;}
  private activate(){return this.archive??=new Archive(this.owner,this.capacity,this.frames);}
  get age(){return this.cursor;}
  get available(){return this.archive?.available??minimum(this.capacity,this.frames);}
  get hasHistory(){return !!this.archive;}
  get moving(){return this.pendingWrite;}
  get pending(){return this.pendingWrite;}
  get usedBytes(){return this.memory().usedBytes;}
  get lastReplay(){return (this.globalClock===undefined?this.archive:this.global??this.archive)?.lastReplay??0;}
  get localClock(){return this.globalClock??this.localStamp??this.archive?.clock??this.frames;}
  set(i:number,v:number) {
    if(this.cursor)throw Error('Cannot write to held entity');
    if(natural(i)>=this.state.length)throw RangeError('Invalid state word');
    if(this.state[i]===word(v))return;
    const local=this.activate();
    if(this.owner.kind!=='fluid'){
      local.touch(i);
      this.global?.touch(i);
    }
    this.pendingWrite=true;
    this.state[i]=v;
  }
  replaceHead() {
    this.archive?.replaceHead(this.state);
    this.global?.replaceHead(this.state);
    this.pendingWrite=false;
  }
  beforeWater(isolated=true) {
    // All swept wakes have arrived. Subsequent splashes come from the
    // contact callback after finishFluid and before the end-of-tick commit.
    this.waterStep=true;
    this.archive?.beforeWater(this.state,isolated);
    this.global?.beforeWater(this.state,isolated);
  }
  impulse(x:number,y:number,z:number) {
    if(!(x||y||z))return;
    this.pendingWrite=true;
    this.activate().input(IMPULSE,0,x,y,z);
    this.global?.input(IMPULSE,0,x,y,z);
  }
  splash(i:number,v:number) {
    this.pendingWrite=true;
    const kind=this.waterStep?CONTACT_SPLASH:SPLASH;
    this.activate().input(kind,i,v,0,0);
    this.global?.input(kind,i,v,0,0);
  }
  commit(mask=0) {
    if(this.cursor)throw Error('Cannot commit in the past');
    if(mask) {
      this.archive?.touchCurves(mask);
      this.global?.touchCurves(mask);
    }
    const clock=this.localClock+1;
    this.frames++;
    this.archive?.append(this.state,clock);
    this.global?.append(this.state,clock);
    this.waterStep=false;
    this.pendingWrite=false;
  }
  idle(count:number) {
    if(!natural(count))return;
    if(!this.archive){this.frames+=count;return;}
    for(let i=0;i<count;i++)this.commit();
  }
  seek(age:number) {
    if(this.pendingWrite)throw Error('Commit before seek');
    this.cursor=clamp(word(age),0,this.available);
    const clock=this.archive?.read(this.cursor,this.state)??this.frames-this.cursor;
    this.localStamp=this.cursor?clock:undefined;
    return this.cursor;
  }
  follow() {
    // While one clock is scrubbed, the other keeps the actual pose seen
    // by the forward world. Fork only bodies whose clocks diverge.
    const global=this.global??=this.activate().fork();
    global.append(this.state,this.localClock,true);
  }
  branch() {
    if(this.cursor) {
      const local=this.activate();
      const global=this.global??=local.fork();
      global.replace(this.state,this.localClock);
      local.truncate(this.cursor);
      this.frames=local.frame;
      this.cursor=0;
    } else this.global?.replace(this.state,this.localClock);
    this.localStamp=undefined;
  }
  seekGlobal(age:number) {
    const selected=this.global??this.archive;
    this.globalClock=selected?selected.read(age,this.state):Math.max(0,this.frames-age);
  }
  branchGlobal(age:number) {
    const clock=this.globalClock;
    this.globalClock=undefined;
    if(clock===undefined || !age)return;
    const track=this.global??this.archive;
    if(!track){this.frames=clock;return;}
    track.truncate(age);
    if(this.global && this.archive) {
      const local=this.archive,drop=local.clock-clock;
      const check=new Int32Array(this.state.length);
      if(drop>=0 && drop<=local.available && local.read(drop,check)===clock && check.every((x,i)=>x===this.state[i])) {
        local.truncate(drop);
      } else {
        this.archive=track;
        this.global=undefined;
      }
    }
    this.frames=this.archive!.frame;
  }
  memory() {
    const m=blankMemory(),seen=new Set<object>();
    this.archive?.measure(m,seen);
    this.global?.measure(m,seen);
    m.storageBytes+=m.hotBytes+m.keyBytes;
    m.usedBytes=m.hotBytes+m.keyBytes+m.eventBytes;
    m.allocatedBytes=m.storageBytes+m.indexBytes+m.stagingBytes;
    return m;
  }
}
