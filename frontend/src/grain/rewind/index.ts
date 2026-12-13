import { HZ, Q, absInt, clamp, larger, mulDiv, natural, positive, sat, signInt, smaller, word } from './fixed';
import { Protection } from '../materials/table';
import { HourRing, blankMemory, type ArchiveMemory } from './archive';
export { HOUR, HOT_TICKS, EVENT_BYTES } from './archive';
import { compression, impact, integrateRecoil, massQ16 } from './materialPhysics';
import { byId, EntityOrder, sortedValues } from './ordering';
import { S, TimeEntity, type Centre, type EntitySpec, type Pose, type SeamReaction } from './entity';
import { type FluidSeam, buoyancy, cellAt, displace, disturb, exchangeWater, finishFluid, joinFluids, startFluid } from './fluid';
import { collide, integrate } from './solid';
import { curveMask, integrateChannels, scheduleCurve } from './curves';

export { F, S, TimeEntity, type EntitySpec, type Kind, type Pose, type SeamReaction } from './entity';
export { HZ, Q } from './fixed';
export { q16, fromQ16 } from './bridge';
export { DeltaRing, type RingMemory } from './history';
export { cellAt };

type Segment = { body: TimeEntity; from: Centre; to: Centre };
const different = (a: Centre, b: Centre) => a.x !== b.x || a.y !== b.y || a.z !== b.z || a.destroyed !== b.destroyed;

type BranchListener=(id:string|null,tick:number)=>void;
/** A 60 Hz local timeline per stable ID. Only a global scrub changes the world clock. */
export class LocalTimeWorld {
  readonly entities = new Map<string, TimeEntity>();
  readonly reactions: SeamReaction[] = [];
  private readonly movers = new EntityOrder<TimeEntity>();
  private readonly fixed = new EntityOrder<TimeEntity>();
  private readonly fluids = new EntityOrder<TimeEntity>();
  private readonly joints = new Map<string,EntityOrder<TimeEntity>>();
  private readonly changes = new EntityOrder<TimeEntity>();
  private readonly curves = new EntityOrder<TimeEntity>();
  private readonly before = new Map<TimeEntity, Centre>();
  private readonly path: Segment[] = [];
  private links: FluidSeam[] = [];
  private focus: TimeEntity | undefined;
  private frozen: TimeEntity | undefined;
  tick = 0;
  private globalHead: number | undefined;
  private readonly listeners:BranchListener[]=[];
  get globalHeld() { return this.globalHead!==undefined; }
  get globalAvailable() { return smaller(this.capacity,this.globalHead??this.tick); }
  localTick(id:string) {
    const e=this.get(id);
    if (!e || !(e.ring instanceof HourRing)) return this.tick-(e?.ring.age??0);
    const gap=this.globalHeld || e===this.frozen?0:this.tick-e.lastTick;
    return smaller(this.tick,e.birthTick+e.ring.localClock+gap);
  }
  private readonly contacts:(()=>void)[]=[];
  onContacts(fn:()=>void) {
    this.contacts.push(fn);
    return ()=>{const i=this.contacts.indexOf(fn);if(i>=0)this.contacts.splice(i,1);};
  }
  onBranch(fn:BranchListener) {
    this.listeners.push(fn);
    return ()=>{const i=this.listeners.indexOf(fn);if(i>=0)this.listeners.splice(i,1);};
  }

  constructor(readonly capacity = 600, private readonly onRelease?: (entity: TimeEntity) => void,
      private readonly onImpulse?: (entity: TimeEntity) => void,
      private readonly restoreGlobal?: () => void) {
    positive(capacity);
  }

  get selected() { return this.focus?.id ?? null; }
  get held() { return this.frozen?.id ?? null; }
  get age() { return this.globalHead===undefined?(this.frozen?.ring.age??0):this.globalHead-this.tick; }
  get available() {
    if(this.globalHeld)return this.globalAvailable;
    const e = this.focus;
    if (!e) return 0;
    return smaller(this.capacity, e.ring.available + (e === this.frozen ? 0 : this.tick - e.lastTick));
  }
  get(id: string | null) { return id === null ? undefined : this.entities.get(id); }

  add(spec: EntitySpec) {
    if (!spec.id || this.entities.has(spec.id)) throw new Error('Empty or duplicate local time ID ' + spec.id);
    const e = new TimeEntity(spec, this.capacity, this.tick);
    if (e.kind === 'fluid') {
      this.refreshWaterLinks(e);
      this.fluids.add(e);
    } else if (e.kind === 'static') {
      if (e.solid) this.fixed.add(e);
    } else this.movers.add(e);
    if (e.attachedTo) {
      const group = this.joints.get(e.attachedTo) ?? new EntityOrder<TimeEntity>();
      group.add(e);
      this.joints.set(e.attachedTo,group);
    }
    this.entities.set(e.id, e);
    return e;
  }

  private refreshWaterLinks(e:TimeEntity) {
    this.links = this.links.filter(link => link.a !== e && link.b !== e);
    for (const other of this.fluids) {
      if (other === e) continue;
      if (other.id < e.id) joinFluids(other,e,this.links);
      else joinFluids(e,other,this.links);
    }
    this.links.sort((a,b) => byId(a.a.id,b.a.id) || byId(a.b.id,b.b.id) || a.ia-b.ia || a.ib-b.ib);
  }

  remove(id: string) {
    const e = this.get(id);
    if (!e) return false;
    if (e === this.focus) this.focus = undefined;
    if (e === this.frozen) this.frozen = undefined;
    if (e.attachedTo) {
      const group = this.joints.get(e.attachedTo);
      group?.delete(e);
      if (!group?.size) this.joints.delete(e.attachedTo);
    }
    this.fixed.delete(e);
    this.movers.delete(e);
    this.fluids.delete(e);
    this.changes.delete(e);
    this.curves.delete(e);
    this.before.delete(e);
    for (let i = this.path.length - 1; i >= 0; i--) if (this.path[i]!.body === e) this.path.splice(i, 1);
    this.links = this.links.filter(link => link.a !== e && link.b !== e);
    return this.entities.delete(id);
  }

  select(id: string | null) {
    const target = this.get(id);
    if (target !== this.focus && !this.globalHeld) this.release();
    this.focus = target;
    return target;
  }

  private catchUp(e: TimeEntity) {
    if (e.lastTick < this.tick) {
      e.ring.idle(this.tick - e.lastTick);
      e.lastTick = this.tick;
    }
  }

  private touch(e: TimeEntity) {
    this.catchUp(e);
    this.changes.add(e);
  }

  /** Native Hand and animation poses are integrated exactly once by their own clocks. */
  drive(id: string, pose: Pose) {
    const e = this.get(id);
    if (this.globalHeld || !e || e === this.frozen || e.detached) return false;
    this.touch(e);
    if (!this.before.has(e)) this.before.set(e, e.centre);
    e.writePose(pose);
    e.driven = true;
    if (e.kind === 'fluid' && different(this.before.get(e)!, e.centre)) {
      this.refreshWaterLinks(e);
    }
    return true;
  }

  impulse(id: string, vx: number, vy: number, vz: number) {
    const e = this.get(id);
    if (this.globalHeld || !e || e === this.frozen || e.destroyed || e.kind !== 'dynamic') return false;
    word(vx); word(vy); word(vz);
    this.touch(e);
    if(e.ring instanceof HourRing)e.ring.impulse(vx,vy,vz);
    e.ring.set(S.VX, sat(e.state[S.VX]! + vx));
    e.ring.set(S.VY, sat(e.state[S.VY]! + vy));
    e.ring.set(S.VZ, sat(e.state[S.VZ]! + vz));
    return true;
  }

  /** One tick of force, in Q16 newtons. */
  force(id: string, fx: number, fy: number, fz: number) {
    const e = this.get(id);
    if (this.globalHeld || !e || e.kind !== 'dynamic' || e === this.frozen || e.destroyed ||
        (e.grain.flags & Protection.PINNED) || (e.attachedTo && !e.detached)) return false;
    const d = HZ * massQ16(e);
    const accel = (f:number) => sat(mulDiv(word(f),Q,d));
    const ok = this.impulse(id,accel(fx),accel(fy),accel(fz));
    if (ok && e.external) this.onImpulse?.(e);
    return ok;
  }

  /** Strike a material boundary. A protected root can shed its own weak joints only. */
  strike(id: string, impulse: number, dx = Q, dy = Q >> 1, dz = 0) {
    const e = this.get(id);
    if (this.globalHeld || !e || e === this.frozen || e.destroyed || e.kind === 'fluid' || !natural(impulse)) return false;
    this.touch(e);
    if (!impact(e,impulse,dx,dy,dz)) return false;
    this.trackCurves(e);
    if (e.external && e.kind === 'dynamic') this.onImpulse?.(e);
    const attached = this.joints.get(id);
    if (attached) for (const a of attached) {
      if (a.detached || a === this.frozen || !(a.grain.flags & Protection.DETACHABLE) ||
          impulse < a.grain.fracture_limit) continue;
      this.touch(a);
      impact(a,impulse,dx,dy,dz);
      this.trackCurves(a);
    }
    return true;
  }

  damage(id: string, amount = Q, ticks = 1) {
    const e = this.get(id);
    if (this.globalHeld || !e || e === this.frozen || e.destroyed || !natural(amount)) return false;
    if (e.protected || e.grain.flags & Protection.DETACHABLE) return this.strike(id,larger(1, amount >> 3));
    this.touch(e);
    const target = clamp(e.state[S.DAMAGE]! + amount, 0, Q);
    scheduleCurve(e, true, target, ticks);
    this.trackCurves(e);
    return true;
  }

  /** Set a signed morph weight, immediately or over an exact number of ticks. */
  morph(id: string, target: number, ticks = 1) {
    const e = this.get(id);
    if (this.globalHeld || !e || e === this.frozen || e.destroyed) return false;
    this.touch(e);
    if (e.grain.flags & Protection.ELASTIC_CLAMP) compression(e,word(target),ticks > 1 ? ticks : undefined);
    else scheduleCurve(e, false, target, ticks);
    this.trackCurves(e);
    return true;
  }

  deform(id: string, amount: number, ticks = 1) { return this.morph(id, amount, ticks); }

  private trackCurves(e: TimeEntity) {
    if (curveMask(e) || e.state[S.RECOIL_LEFT]) this.curves.add(e);
    else this.curves.delete(e);
  }

  splash(id: string, x: number, z: number, amplitude = Q >> 3) {
    const e = this.get(id);
    if (this.globalHeld || !e || e === this.frozen || e.destroyed || e.kind !== 'fluid') return false;
    const i = cellAt(e, x, z);
    if (i < 0) return false;
    this.touch(e);
    return disturb(e, i, word(amplitude));
  }

  private commitPending(e:TimeEntity) {
    if(!e.ring.pending)return;
    if(e.ring instanceof HourRing)e.ring.replaceHead();
    else e.ring.commit();
  }

  holdGlobal() {
    if(this.globalHeld)return;
    this.release();
    for(const e of sortedValues(this.entities)) {
      this.catchUp(e);
      this.commitPending(e);
      e.driven=false;
    }
    this.path.length=this.reactions.length=0;
    this.changes.clear();
    this.before.clear();
    this.globalHead=this.tick;
  }

  private seekGlobal(age:number) {
    const target=clamp(word(age),0,this.globalAvailable);
    this.tick=this.globalHead!-target;
    for(const e of sortedValues(this.entities)) {
      if(e.ring instanceof HourRing)e.ring.seekGlobal(target);
      else e.ring.seek(target);
    }
    this.restoreGlobal?.();
    return target;
  }

  hold(id: string | null = this.selected) {
    if(this.globalHeld)this.release();
    const e = this.select(id);
    if (!e || e === this.frozen) return e;
    this.catchUp(e);
    // A press between two world ticks must retain a just-applied edit.
    this.commitPending(e);
    this.changes.delete(e);
    this.before.delete(e);
    e.driven = false;
    this.frozen = e;
    return e;
  }

  seek(ticksAgo: number) {
    if(this.globalHeld)return this.seekGlobal(ticksAgo);
    const e = this.frozen ?? this.hold();
    if (!e) return 0;
    const target = clamp(word(ticksAgo), 0, e.ring.available);
    if (e.kind === 'fluid' || !e.solid || !e.ring.hasHistory) return e.ring.seek(target);
    if(e.ring instanceof HourRing) {
      // A distant jump is a single swept boundary, never an hour of fake
      // contacts applied to the other bodies in one forward tick.
      const from=e.centre;
      e.ring.seek(target);
      const to=e.centre;
      const last=this.path[this.path.length-1];
      if(last?.body===e)last.to=to;
      else if(different(from,to))this.path.push({body:e,from,to});
      return e.ring.age;
    }
    // Preserve the actual track of a fast scrub, including non-straight paths.
    // The forward world receives its swept contacts on the next fixed step.
    let from = e.centre;
    while (e.ring.age !== target) {
      e.ring.seek(e.ring.age + signInt(target - e.ring.age));
      const to = e.centre;
      if (different(from, to)) this.path.push({ body: e, from, to });
      from = to;
    }
    return e.ring.age;
  }

  scrub(deltaTicks: number) { return this.seek(this.age + word(deltaTicks)); }
  rewind(ticks = 1) { return this.scrub(natural(ticks)); }
  play(ticks = 1) { return this.scrub(-natural(ticks)); }

  /** Return the exact physical state to seed Hand before its next forward step. */
  release() {
    if(this.globalHeld) {
      const age=this.age;
      this.globalHead=undefined;
      for(const e of sortedValues(this.entities)) {
        if(e.ring instanceof HourRing)e.ring.branchGlobal(age);
        else e.ring.branch();
        e.lastTick=this.tick;
        this.trackCurves(e);
        if(e.kind==='fluid')this.refreshWaterLinks(e);
      }
      this.restoreGlobal?.();
      if(age)for(const fn of this.listeners.slice())fn(null,this.tick);
      return undefined;
    }
    const e = this.frozen;
    if (!e) return undefined;
    const age=e.ring.age;
    e.ring.branch();
    e.lastTick = this.tick;
    this.frozen = undefined;
    this.trackCurves(e);
    this.onRelease?.(e);
    if(age)for(const fn of this.listeners.slice())fn(e.id,this.localTick(e.id));
    return e;
  }

  private solveSolids() {
    for (const body of this.movers) {
      if (body === this.frozen || body.destroyed || body.driven || body.external || body.kind !== 'dynamic') continue;
      if (!this.before.has(body)) this.before.set(body, body.centre);
      integrate(body);
      for (const obstacle of this.fixed) {
        if (obstacle === this.frozen || obstacle.destroyed ||
            absInt(body.state[S.X]! - obstacle.state[S.X]!) >= obstacle.halfX + body.halfX ||
            absInt(body.state[S.Z]! - obstacle.state[S.Z]!) >= obstacle.halfZ + body.halfZ) continue;
        const centre = obstacle.centre;
        collide(body, obstacle, centre, centre, this.reactions);
      }
    }
    const held = this.frozen;
    if (held && held.kind !== 'fluid' && held.solid && !this.path.some(segment => segment.body === held)) {
      const centre = held.centre;
      this.path.push({ body: held, from: centre, to: centre });
    }
    for (const segment of this.path) {
      for (const body of this.movers) {
        if (body === held || body === segment.body || body.destroyed) continue;
        collide(body, segment.body, segment.from, segment.to, this.reactions);
      }
    }
  }

  private solveWater() {
    for (const f of this.fluids) {
      const live = f !== this.frozen && !f.destroyed && !f.driven && !f.external;
      if (live) {
        for (const { body, from, to } of this.path) {
          if (different(from, to)) displace(f, body, from, to);
        }
        for (const body of this.changes) {
          const from = this.before.get(body);
          if (!from) continue;
          if (body === this.frozen || body.kind === 'fluid') continue;
          const to = body.centre;
          if (different(from, to)) displace(f, body, from, to);
        }
        if(!this.links.length && f.ring instanceof HourRing)f.ring.beforeWater();
        startFluid(f);
      }
      for (const body of this.movers) if (body !== this.frozen) buoyancy(f, body, this.reactions);
    }
    for (const link of this.links) exchangeWater(link, this.frozen);
    for (const f of this.fluids) {
      if (f !== this.frozen && !f.destroyed && !f.driven && !f.external) finishFluid(f);
    }
  }

  /** Return all corrections already applied to the forward side this tick. */
  step(): readonly SeamReaction[] {
    this.reactions.length = 0;
    if(this.globalHeld)return this.reactions;
    if(this.frozen?.ring instanceof HourRing)this.frozen.ring.follow();
    // Static scenery has no recurring work or history allocation.
    for (const body of this.movers) if (body !== this.frozen) this.touch(body);
    for (const f of this.fluids) if (f !== this.frozen) this.touch(f);
    for (const e of this.curves) if (e !== this.frozen) this.touch(e);
    this.solveSolids();
    this.solveWater();
    // Stamp each impact into the same archive page as its physical tick,
    // even when a slow display presents multiple substeps in a single frame.
    for(const sample of this.contacts)sample();
    this.tick++;
    for (const e of this.changes) {
      const mask = integrateChannels(e);
      const recoil = e.state[S.RECOIL_LEFT]!;
      if (recoil) integrateRecoil(e);
      if ((mask || recoil) && !curveMask(e) && !e.state[S.RECOIL_LEFT]) this.curves.delete(e);
      e.ring.commit(mask);
      e.lastTick = this.tick;
      e.driven = false;
    }
    this.path.length = 0;
    this.changes.clear();
    this.before.clear();
    return this.reactions;
  }

  memory() {
    const archive=blankMemory();
    let usedBytes = 0, storageBytes = 0, indexBytes = 0, stagingBytes = 0, stateBytes = 0, scratchBytes = 0, rings = 0;
    for (const e of sortedValues(this.entities)) {
      if (!this.globalHeld && e !== this.frozen && e.ring.hasHistory) this.catchUp(e);
      const mem = e.ring.memory();
      if(e.ring instanceof HourRing) {
        const total=mem as ArchiveMemory;
        archive.hotBytes+=total.hotBytes;
        archive.keyBytes+=total.keyBytes;
        archive.keyframes+=total.keyframes;
        archive.eventBytes+=total.eventBytes;
        archive.events+=total.events;
      }
      usedBytes += mem.usedBytes;
      storageBytes += mem.storageBytes;
      indexBytes += mem.indexBytes;
      stagingBytes += mem.stagingBytes;
      stateBytes += e.state.byteLength;
      scratchBytes += e.acceleration.byteLength;
      if (mem.allocatedBytes) rings++;
    }
    return {
      hotBytes:archive.hotBytes,keyBytes:archive.keyBytes,keyframes:archive.keyframes,
      eventBytes:archive.eventBytes,events:archive.events,
      entities: this.entities.size, rings, capacity: this.capacity, usedBytes, storageBytes, indexBytes,
      stagingBytes, allocatedBytes: storageBytes + indexBytes + stagingBytes, stateBytes, scratchBytes,
    };
  }
}
