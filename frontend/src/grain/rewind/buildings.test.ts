// @vitest-environment node
import { readFileSync } from 'node:fs';
import { initFromBytes } from 'thousand/hand';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { compactStaticBlas, INST_FLAG_DYNAMIC, type CustomWorldSceneInput } from 'thousand/eye';
import { profileOf } from '../../saju/profile';
import { personOf } from '../../saju/__tests__/people';
import { buildMogaesupIslandScene, clearMogaesupSceneCaches } from '../../saju/scene/mogaesupWorldScene';
import { BuildingTime } from './buildingTime';
import { buildings } from './buildingLayout';
import { buildingWords } from './buildings';
import { LocalTimeWorld, Q } from './index';
import { IslandEnvironment } from '../materials/environment';
import { ParticleField, Pulse } from '../materials/effects';
import { Mat } from '../materials/table';
import { timeWorld } from './island';

beforeAll(()=>initFromBytes(readFileSync(new URL('thousand_hand_bg.wasm', import.meta.resolve('thousand/hand')))));

function rowHash(scene:CustomWorldSceneInput) {
  const words = scene.blasBuffers.allTriWords;
  let sum = 0, xor = 0;
  for (let i = 0; i < words.length; i += 20) {
    let h = 41;
    for (let j=0; j<20; j++) h = Math.imul(h ^ words[i + j]!,16777619);
    sum = sum + h | 0;
    xor ^= h;
  }
  return [sum,xor,words.length];
}

describe('island building timeline', () => {
  it('only releases the selected native prop under a blast',()=>{
    const world=new LocalTimeWorld();
    const env=new IslandEnvironment(world,new ParticleField());
    try {
      const add=(id:string)=>world.add({id,kind:'static',external:true,matId:Mat.Granite,x:0,y:0,z:0});
      const target=add('bridge:stones:main:0'), nearby=add('bridge:stones:main:1'), lamp=add('lantern:owner:0');
      world.select(target.id);
      env.trigger(Pulse.Blast);
      expect(target.destroyed).toBe(true);
      expect(nearby.destroyed).toBe(false);
      expect(lamp.destroyed).toBe(false);
    }finally{env.remove();}
  });

  it('keeps shared home meshes and native slots intact through fracture, rewind and replay', { timeout:90_000 }, async () => {
    const profile = profileOf(personOf('sol').birth);
    const {scene} = buildMogaesupIslandScene({
      homes:['owner','a','b'].map((id,i) => ({id,profile,x:i*54,z:0})), bridges:[], flag:null,
    });
    clearMogaesupSceneCaches();
    const checksum = rowHash(scene);
    const groups = buildings.get(scene)!;
    const ids = ['building:owner','building:a','building:b'];
    expect(groups.some(g=>g.id.startsWith('building:'))).toBe(false);
    const paths=groups.filter(g=>g.id.startsWith('bridge:stones:'));
    expect(paths.length).toBeGreaterThan(1);
    const slots=new Set<number>();
    const initial=buildingWords(scene,id=>groups.findIndex(g=>g.id===id)+1);
    const { allNodeWords,allTriWords,blases }=scene.blasBuffers;
    for (const [index,group] of groups.entries()) {
      for(const {slot} of group.pieces) {
        expect(slots.has(slot)).toBe(false);
        slots.add(slot);
        const desc=scene.instances[slot]!;
        expect(initial[desc.instanceId]).toBe(index+1);
        expect(desc.flags & INST_FLAG_DYNAMIC).toBe(INST_FLAG_DYNAMIC);
        const b=blases[desc.blasId]!;
        expect(b.triCount).toBeGreaterThan(0);
        compactStaticBlas({...b,buildTimeMs:0,
          nodeWords:allNodeWords.subarray(b.nodeOffset*8,(b.nodeOffset+b.nodeCount)*8),
          triWords:allTriWords.subarray(b.triOffset*20,(b.triOffset+b.triCount)*20)});
      }
    }
    for (const [i,d] of scene.instances.entries()) if (!slots.has(i) && initial[d.instanceId]) {
      throw new Error('Garden triangles incorrectly marked breakable');
    }
    const ref = { current:scene };
    const clock = new BuildingTime();
    const engine = { setDynamicInstancePose:vi.fn(), setCustomScene:vi.fn() };
    const sync = () => clock.sync(engine,ref);
    const {id,pieces}=paths[0]!;
    expect(pieces.length).toBeGreaterThan(0);
    const changed=()=>engine.setDynamicInstancePose.mock.calls.slice(-pieces.length);
    try {
      sync();
      expect(engine.setDynamicInstancePose).not.toHaveBeenCalled();
      for(const house of ids) {
        expect(timeWorld.get(house)).toBeUndefined();
        expect(timeWorld.damage(house)).toBe(false);
        expect(timeWorld.strike(house,65535)).toBe(false);
        expect(timeWorld.morph(house,Q>>1)).toBe(false);
      }
      for(let i=0;i<12;i++)timeWorld.step();
      timeWorld.select(id);
      expect(timeWorld.strike(id,timeWorld.get(id)!.grain.fracture_limit,Q,Q>>2,Q>>1)).toBe(true);
      sync();
      for(let i=0;i<25;i++) timeWorld.step();
      sync();
      const fallen=changed();
      expect(fallen.map(c=>c[0])).toEqual(pieces.map(p=>p.slot));
      expect(fallen.some(c=>c[1][1]!==scene.instances[c[0]]!.ty)).toBe(true);
      expect(fallen.some(c=>c[2][1]!==0)).toBe(true);
      expect(fallen.every(c=>c[1][1]!==-65536)).toBe(true);
      timeWorld.hold(id);
      timeWorld.rewind(30);
      sync();
      for(const [slot,t,r,scale] of changed()) {
        const origin = scene.instances[slot]!;
        expect([t,r,scale]).toEqual([[origin.tx,origin.ty,origin.tz],origin.rotQ14,origin.scaleQ10??1024]);
      }
      timeWorld.play(30);
      sync();
      expect(changed()).toEqual(fallen);
      timeWorld.release();
      expect(timeWorld.get(paths[1]!.id)?.destroyed).toBe(false);
      const moved=new Set(pieces.map(p=>p.slot));
      expect(engine.setDynamicInstancePose.mock.calls.every(c=>moved.has(c[0]))).toBe(true);
      expect(engine.setCustomScene).not.toHaveBeenCalled();
      expect(ref.current).toBe(scene);
      expect(rowHash(scene)).toEqual(checksum);
    } finally { clock.dispose(); }
    expect(timeWorld.get(id)).toBeUndefined();
  });
});
