import { describe,expect,it } from 'vitest';
import { Group } from 'thousand/scene';
import { AnimationClip,AnimationMixer,grainBindings,QuaternionKeyframeTrack,VectorKeyframeTrack,type GrainBinding } from './animation';

function actor() {
  const root=new Group();
  const binding:GrainBinding={sample(value){this.pose=value;},copyTo(){}};
  grainBindings.set(root,binding);
  const mixer=new AnimationMixer(root);
  const idle=mixer.clipAction(new AnimationClip('idle',2)).play();
  const walk=mixer.clipAction(new AnimationClip('walk',1));
  return {binding,mixer,idle,walk};
}

describe('integer animation clock',()=>{
  it('resumes the selected clip at its restored tick, with no residual crossfade or borrowed time',()=>{
    const a=actor(),b=actor();
    a.walk.play().crossFadeFrom(a.idle,1,false);
    a.mixer.advanceTicks(15);
    a.mixer.update(1/120);
    b.mixer.advanceTicks(51);
    expect(a.binding.pose?.blend?.weightQ10).toBe(256);
    expect(a.binding.seek).toBeTypeOf('function');
    a.binding.seek!('idle',37);
    expect(a.binding.pose).toEqual({clip:'idle',tick:37,loop:true});
    a.mixer.update(1/120);
    expect(a.binding.pose?.tick).toBe(37);
    a.mixer.update(1/120);
    expect(a.binding.pose?.tick).toBe(38);
    expect(a.walk.running).toBe(false);
    expect(b.binding.pose?.tick).toBe(51);
    b.mixer.advanceTicks(1);
    expect(b.binding.pose?.tick).toBe(52);
  });
  it('produces the same pose on a fixed tick grid regardless of grouping',()=>{
    const a=actor(),b=actor();
    for(const t of [a,b]) {
      t.walk.setEffectiveTimeScale(1.5).play().crossFadeFrom(t.idle,1,false);
    }
    for(let i=0;i<86;i++)a.mixer.update(1/120);
    b.mixer.advanceTicks(43);
    expect(a.binding.pose).toEqual(b.binding.pose);
    expect(b.binding.pose?.tick).toBe(4);
    expect(b.binding.pose?.blend?.tick).toBe(43);
  });
  it('clones packed procedural tracks exactly and avoids a zero rotation across antipodal endpoints',()=>{
    const root=new Group();
    root.name='test';
    const m=new AnimationMixer(root);
    const clip=new AnimationClip('test',1,[
      new QuaternionKeyframeTrack('test.quaternion',[0,1],[0,0,0,1,0,0,0,-1]),
      new VectorKeyframeTrack('test.position',[0,1],[1,2,3,-1,4,-5]),
    ]);
    const copy=clip.clone();
    expect(copy.tracks[0]!.values).toBeInstanceOf(Int32Array);
    expect(copy.tracks[0]!.values).toEqual(clip.tracks[0]!.values);
    expect(copy.tracks[0]!.values).not.toBe(clip.tracks[0]!.values);
    m.clipAction(copy).play();
    m.advanceTicks(30);
    expect(root.quaternion.toArray()).toEqual([0,0,0,1]);
    expect(root.position.toArray()).toEqual([0,3,-1]);
    m.stopAllAction();
    expect(root.position.toArray()).toEqual([0,0,0]);
  });
});
