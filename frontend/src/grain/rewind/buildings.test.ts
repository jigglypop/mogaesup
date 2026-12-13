import { describe, expect, it, vi } from 'vitest';
import { compactStaticBlas, type CustomWorldSceneInput } from 'thousand/eye';
import { profileOf } from '../../saju/profile';
import { personOf } from '../../saju/__tests__/people';
import { buildMogaesupIslandScene, clearMogaesupSceneCaches } from '../../saju/scene/mogaesupWorldScene';
import { BuildingTime } from './buildingTime';
import { buildings } from './buildingLayout';
import { buildingWords } from './buildings';
import { Q } from './index';
import { timeWorld } from './island';

function tokenAt(data:Int32Array, instance:number, x:number,y:number,z:number) {
  if (instance > data[0]!) return 0;
  const k = data[instance]!;
  if (k <= 0) return -k;
  const nx = data[k+4]!, ny = data[k+5]!, nz = data[k+6]!;
  x = (x - data[k+1]!) >> 6;
  y = (y - data[k+2]!) >> 6;
  z = (z - data[k+3]!) >> 6;
  if (x<0 || y<0 || z<0 || x>=nx || y>=ny || z>=nz) return 0;
  const bit = (z*ny+y)*nx+x;
  return ((data[data[k+7]! + (bit>>>5)]! >>> (bit&31)) & 1) ? data[k]! : 0;
}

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
  it('selects exact source rows, preserves TLAS poses, separates shared homes once and restores after destruction', { timeout:90_000 }, async () => {
    const profile = profileOf(personOf('sol').birth);
    const {scene} = buildMogaesupIslandScene({
      homes:['owner','a','b'].map((id,i) => ({id,profile,x:i*54,z:0})), bridges:[], flag:null,
    });
    clearMogaesupSceneCaches();
    const checksum = rowHash(scene);
    const groups = buildings.get(scene)!;
    const ids = ['building:owner','building:a','building:b'];
    expect(groups.map(g=>g.id)).toEqual(ids);
    const lookup = (id:string) => ids.indexOf(id) + 1;
    const initial = buildingWords(scene,lookup);
    const raw = scene.blasBuffers;
    let wrong = 0;
    for (const group of groups) for (const piece of group.pieces) {
      const d = scene.instances[piece.slot]!;
      for (const i of piece.rows) {
        const off = (raw.blases[d.blasId]!.triOffset + i) * 20;
        const t = raw.allTriWords;
        if (t[off+3]! >= 128 || tokenAt(initial,d.instanceId,d.tx+t[off]!,d.ty+t[off+1]!,d.tz+t[off+2]!) !== lookup(group.id)) wrong++;
      }
    }
    expect(wrong).toBe(0);
    expect(tokenAt(initial,65534,0,0,0)).toBe(0);
    const ref = { current:scene };
    const clock = new BuildingTime();
    const engine = { setDynamicInstancePose:vi.fn(), setCustomScene:vi.fn() };
    const reconcile = vi.fn();
    const sync = () => clock.sync(engine,ref,reconcile);
    try {
      sync();
      expect(engine.setCustomScene).not.toHaveBeenCalled();
      expect(engine.setDynamicInstancePose).not.toHaveBeenCalled();
      const id = ids[0]!;
      timeWorld.step();
      timeWorld.morph(id,Q>>1,8);
      for (let i=0;i<8;i++) timeWorld.step();
      sync();
      await Promise.resolve();
      const active = ref.current;
      expect(active).not.toBe(scene);
      expect(rowHash(active)).toEqual(checksum);
      expect(rowHash(scene)).toEqual(checksum);
      expect(active.instances.length).toBe(scene.instances.length);
      expect(active.instances.every((d,i) => {
        const a = scene.instances[i]!;
        return d.instanceId === a.instanceId && d.tx === a.tx && d.ty === a.ty && d.tz === a.tz &&
          d.rotQ14 === a.rotQ14 && d.scaleQ10 === a.scaleQ10 && d.blasId === a.blasId;
      })).toBe(true);
      const table = buildingWords(active,lookup);
      const visited = new Set<number>();
      for (const group of groups) {
        const slot = group.pieces[0]!.slot;
        const desc = active.instances[slot]!;
        expect(tokenAt(table,desc.instanceId,0,0,0)).toBe(lookup(group.id));
        expect(active.blasBuffers.blases[desc.blasId]!.triCount).toBe(group.pieces.reduce((n,p)=>n+p.rows.length,0));
        for (const i of [...group.pieces.map(p=>p.slot), group.garden]) {
          if (i < 0 || visited.has(i)) continue;
          visited.add(i);
          const { allNodeWords, allTriWords, blases } = active.blasBuffers;
          const b = blases[active.instances[i]!.blasId]!;
          compactStaticBlas({...b,buildTimeMs:0,
            nodeWords:allNodeWords.subarray(b.nodeOffset*8,(b.nodeOffset+b.nodeCount)*8),
            triWords:allTriWords.subarray(b.triOffset*20,(b.triOffset+b.triCount)*20)});
        }
      }
      const homeSlot = groups[0]!.pieces[0]!.slot;
      expect(engine.setDynamicInstancePose.mock.lastCall?.[0]).toBe(homeSlot);
      expect(engine.setDynamicInstancePose.mock.lastCall?.[3]).toBe(512);
      timeWorld.damage(id,Q,6);
      for(let i=0;i<6;i++) timeWorld.step();
      sync();
      expect(engine.setDynamicInstancePose.mock.lastCall?.[1][1]).toBe(-65536);
      timeWorld.hold(id);
      timeWorld.rewind(14);
      sync();
      const origin = scene.instances[homeSlot]!;
      expect(engine.setDynamicInstancePose.mock.lastCall).toEqual([homeSlot,[origin.tx,origin.ty,origin.tz],origin.rotQ14,1024]);
      timeWorld.release();
      timeWorld.morph(ids[1]!,Q>>2);
      timeWorld.step();
      sync();
      expect(engine.setDynamicInstancePose.mock.lastCall?.[0]).toBe(groups[1]!.pieces[0]!.slot);
      expect(engine.setDynamicInstancePose.mock.lastCall?.[3]).toBe(768);
      expect(engine.setCustomScene).toHaveBeenCalledTimes(1);
      expect(reconcile).toHaveBeenCalledTimes(1);
    } finally { clock.dispose(); }
    expect(timeWorld.get(ids[0]!)).toBeUndefined();
  });
});
