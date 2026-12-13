import type { Object3D } from 'thousand/scene';
import { Q, dotQ, normalizeRotor } from './assets/motion';
import { quotient, seamDelta, seamAt } from './assets/seam';
import {
  captureQ20, captureRate, captureSubticks, captureTicks, displayQ20,
  displayRate, displaySeconds, displaySubticks,
} from './displayAssets';
import { grainBindings, captureRig, presentRig } from './displayRig';
export { clone, grainBindings } from './displayRig';

export const LoopRepeat = 1, LoopOnce = 0;
const RATE=65536;
const HZ=60;

// Input keyframes are quantized once. Cloning preserves every source bit,
// including the in-place edits made to cloned position tracks by the host.
export class VectorKeyframeTrack {
  readonly times: Int32Array;
  readonly values: Int32Array;
  constructor(readonly name:string, times:ArrayLike<number>, values:ArrayLike<number>, stored=false) {
    this.times=stored?Int32Array.from(times):Int32Array.from(times,captureTicks);
    this.values=stored?Int32Array.from(values):Int32Array.from(values,captureQ20);
  }
  clone(){return new VectorKeyframeTrack(this.name,this.times,this.values,true);}
}
export class QuaternionKeyframeTrack extends VectorKeyframeTrack {
  override clone(){return new QuaternionKeyframeTrack(this.name,this.times,this.values,true);}
}
export class AnimationClip {
  readonly ticks:number;
  constructor(public name:string,duration:number,public tracks:VectorKeyframeTrack[]=[],stored=false) {
    this.ticks=stored?duration:captureTicks(duration);
  }
  get duration(){return displaySeconds(this.ticks,HZ);}
  clone(){return new AnimationClip(this.name,this.ticks,this.tracks.map(t=>t.clone()),true);}
}

export type ClockSample = {clip:string; tick:number; loop:boolean};
export type GrainPose = ClockSample & { blend?:ClockSample & { weightQ10:number } };
export type GrainBinding = {
  pose?:GrainPose;
  sample(pose:GrainPose|undefined):void;
  seek?:(clip:string,tick:number)=>void;
  copyTo(other:Object3D,map:Map<Object3D,Object3D>):void;
};

function span(a:number,b:number,h:number,k:number) {
  if(k<=0)return a;
  if(k>=h)return b;
  const {q,r}=seamDelta(b-a,h);
  return a+seamAt(q,r,h,k);
}

export class AnimationAction {
  paused=false;
  enabled=true;
  running=false;
  clampWhenFinished=false;
  loop=LoopRepeat;
  private phase=0;
  private rate=RATE;
  strength=Q;
  private transition?:{ticks:number; elapsed:number; from:number; to:number};
  constructor(readonly clip:AnimationClip,readonly order=0) {}
  get time(){return displaySubticks(this.phase);}
  set time(seconds:number){this.phase=captureSubticks(seconds);}
  get timeScale(){return displayRate(this.rate);}
  set timeScale(value:number){this.rate=captureRate(value);}
  get weight(){return displayQ20(this.strength);}
  set weight(value:number){this.strength=Math.min(Q,Math.max(0,captureQ20(value)));}
  play(){this.running=true;this.enabled=true;return this;}
  reset(){this.paused=false;this.phase=0;this.strength=Q;this.enabled=true;this.transition=undefined;return this;}
  stop(){this.running=false;return this.reset();}
  setLoop(loop:number,_reps:number){this.loop=loop;return this;}
  fadeIn(seconds:number){this.strength=0;return this.fade(seconds,Q);}
  fadeOut(seconds:number){return this.fade(seconds,0);}
  private fade(seconds:number,to:number) {
    const ticks=captureTicks(seconds);
    if(ticks<=0) {
      this.transition=undefined;
      this.strength=to;
      if(!to)this.running=false;
    } else this.transition={ticks,elapsed:0,from:this.strength,to};
    return this;
  }
  crossFadeFrom(other:AnimationAction,duration:number,_warp:boolean){other.fadeOut(duration);return this.fadeIn(duration);}
  crossFadeTo(next:AnimationAction,duration:number,warp:boolean){next.crossFadeFrom(this,duration,warp);return this;}
  isRunning(){return this.running&&!this.paused&&this.enabled;}
  getClip(){return this.clip;}
  setEffectiveTimeScale(v:number){this.timeScale=v;return this;}
  setEffectiveWeight(v:number){this.weight=v;return this;}
  seek(tick:number) {
    const extent=this.clip.ticks;
    this.phase=(this.loop===LoopRepeat && extent>0
      ? ((tick%extent)+extent)%extent : Math.max(0,Math.min(extent,tick))) * RATE;
  }
  advanceTick() {
    if(!this.running||!this.enabled)return false;
    const f=this.transition;
    if(f) {
      this.strength=span(f.from,f.to,f.ticks,++f.elapsed);
      if(f.elapsed===f.ticks){this.transition=undefined;if(!f.to)this.running=false;}
    }
    if(!this.isRunning())return false;
    this.phase+=this.rate;
    const end=this.clip.ticks*RATE;
    if(end>0&&(this.phase>=end||this.phase<0)) {
      if(this.loop===LoopRepeat)this.phase=((this.phase%end)+end)%end;
      else {
        this.phase=this.phase<0?0:end;
        this.paused=true;
        if(!this.clampWhenFinished)this.running=false;
        return true;
      }
    }
    return false;
  }
  tick(){return quotient(this.phase,RATE);}
  sample():ClockSample{return {clip:this.clip.name,tick:this.tick(),loop:this.loop!==LoopOnce};}
}

type HostPose={node:Object3D;rest:Int32Array;value:Int32Array;mask:number};
type Ended=(event:{action:AnimationAction})=>void;

// Normalized interpolation on the nearer hemisphere. A fixed-point endpoint
// snap and a phase residual handle the same case in either direction.
function writeTrack(out:HostPose,track:VectorKeyframeTrack,tick:number,weight:number,offset:number) {
  const {times,values}=track;
  let i=0;
  while(i+1<times.length&&times[i+1]!<=tick)i++;
  const j=Math.min(i+1,times.length-1);
  const h=times[j]!-times[i]!, k=tick-times[i]!;
  const rotation=offset===3;
  const width=rotation?4:3;
  const a=i*width,b=j*width;
  let sign=1;
  if(rotation) {
    let dot=0;
    for(let c=0;c<4;c++)dot+=values[a+c]!*values[b+c]!;
    if(dot<0)sign=-1;
  }
  const target=new Int32Array(width);
  for(let c=0;c<width;c++)target[c]=span(values[a+c]!,sign*values[b+c]!,h,k);
  sign=1;
  if(rotation) {
    normalizeRotor(target,0);
    let dot=0;
    for(let c=0;c<4;c++)dot+=out.value[offset+c]!*target[c]!;
    if(dot<0)sign=-1;
  }
  for(let c=0;c<width;c++) {
    const initial=out.value[offset+c]!;
    out.value[offset+c]=initial+dotQ(sign*target[c]!-initial,weight);
  }
  if(rotation&&weight<Q)normalizeRotor(out.value,offset);
  out.mask|=rotation?2:offset===0?1:4;
}

const byStrength=(a:AnimationAction,b:AnimationAction)=>b.strength-a.strength||a.order-b.order;
export class AnimationMixer {
  private readonly actions:AnimationAction[]=[];
  private readonly active:AnimationAction[]=[];
  private readonly finished:Ended[]=[];
  private readonly targets:HostPose[]=[];
  private readonly bindings:GrainBinding[]=[];
  private ticks=0;
  private pending=0;
  get time(){return displaySeconds(this.ticks,HZ);}
  constructor(readonly root:Object3D) {
    root.traverse(node=>{
      const binding=grainBindings.get(node);
      if(!binding||this.bindings.includes(binding))return;
      this.bindings.push(binding);
      binding.seek=(clip,tick)=>this.seek(clip,tick);
    });
  }
  clipAction(c:AnimationClip) {
    let a=this.actions.find(a=>a.clip===c);
    if(!a){a=new AnimationAction(c,this.actions.length);this.actions.push(a);}
    return a;
  }
  addEventListener(_name:'finished',f:Ended){if(!this.finished.includes(f))this.finished.push(f);}
  removeEventListener(_name:'finished',f:Ended){
    const i=this.finished.indexOf(f);
    if(i>=0)this.finished.splice(i,1);
  }
  // A resumed target discards its old crossfade and partial host tick.
  seek(clip:string,tick:number) {
    if(!Number.isSafeInteger(tick))throw RangeError('Invalid animation tick');
    const target=this.actions.find(a=>a.clip.name===clip);
    if(!target)return;
    for(const a of this.actions)if(a!==target)a.stop();
    target.reset().play().seek(tick);
    this.pending=0;
    this.ticks=tick;
    this.present();
  }
  setTime(seconds:number) {
    this.ticks=0;
    this.pending=0;
    for(const a of this.actions)a.seek(0);
    return this.update(seconds);
  }
  // Time conversion at the public host boundary. Animation advances only
  // through explicit integer ticks, with pending fractional ticks carried.
  update(seconds:number) {
    this.pending+=Math.max(0,captureSubticks(seconds));
    const count=quotient(this.pending,RATE);
    this.pending-=count*RATE;
    return this.advanceTicks(count);
  }
  advanceTicks(count:number) {
    if(!Number.isSafeInteger(count)||count<0)throw RangeError('Invalid animation steps');
    for(let i=0;i<count;i++) {
      this.ticks++;
      for(const a of this.actions)if(a.advanceTick())for(const fn of this.finished.slice())fn({action:a});
    }
    this.present();
    return this;
  }
  private present() {
    const active=this.active;
    active.length=0;
    for(let i=0;i<this.actions.length;i++){
      const a=this.actions[i]!;
      if(a.running&&a.enabled&&a.strength>0)active.push(a);
    }
    if(active.length>1)active.sort(byStrength);
    if(this.bindings.length&&active.length) {
      const [a,b]=active;
      const state:GrainPose=a!.sample();
      if(b) {
        const sum=a!.strength+b.strength;
        state.blend={...b.sample(),weightQ10:quotient(b.strength*1024+(sum>>>1),sum)};
      }
      for(const binding of this.bindings)binding.sample(state);
    }
    for(const t of this.targets)t.value.set(t.rest);
    for(const a of active)for(const track of a.clip.tracks) {
      const mark=track.name.lastIndexOf('.');
      const node=this.root.getObjectByName(track.name.slice(0,mark));
      if(!node||!track.times.length)continue;
      let t=this.targets.find(t=>t.node===node);
      if(!t) {
        const rest=captureRig(node);
        t={node,rest,value:rest.slice(),mask:0};
        this.targets.push(t);
      }
      const attr=track.name.slice(mark+1);
      writeTrack(t,track,a.tick(),a.strength,attr==='quaternion'?3:attr==='scale'?7:0);
    }
    for(const t of this.targets)presentRig(t.node,t.value,t.mask);
  }
  stopAllAction() {
    for(const a of this.actions)a.stop();
    for(const t of this.targets)presentRig(t.node,t.rest,t.mask);
    for(const binding of this.bindings)binding.sample(undefined);
    this.pending=0;
    return this;
  }
  uncacheRoot(_root:Object3D){this.actions.length=0;this.active.length=0;this.targets.length=0;}
  getRoot(){return this.root;}
}
