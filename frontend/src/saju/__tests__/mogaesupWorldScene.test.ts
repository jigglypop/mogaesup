import { INST_FLAG_DYNAMIC, INST_FLAG_ROTATED, POS_SCALE, TRI_STRIDE_I32, UNIT_Q14 } from 'thousand/eye';
import { describe, expect, it } from 'vitest';

import { profileOf } from '../profile';
import { buildMogaesupIslandScene, worldSceneKey, type MogaesupSceneInput } from '../scene/mogaesupWorldScene';
import { cruisePose, HOME_BEACH } from '../scene/surfBeach';
import { ISLANDS } from '../scene/terrain';
import { FLAG_SPOT, PLOT_REACH } from '../village';
import { personOf } from './people';

describe('mogaesupWorldScene native 0-Float BLAS/TLAS compiler', () => {
  it('compiles real sol island + 7 neighbours + christmas tree + sprigs cleanly', { timeout: 30_000 }, () => {
    const solProfile = profileOf(personOf('sol').birth);
    const nProfile = profileOf(personOf('noeul').birth);
    const R = PLOT_REACH;
    const homes = [
      { id: 'deck_1309d9', x: 0, z: 0, profile: solProfile },
      { id: 'n1', x: R, z: 0, profile: nProfile },
      { id: 'n2', x: -R, z: 0, profile: nProfile },
      { id: 'n3', x: 0, z: R, profile: nProfile },
      { id: 'n4', x: 0, z: -R, profile: solProfile },
      { id: 'n5', x: R, z: R, profile: solProfile },
      { id: 'n6', x: -R, z: R, profile: nProfile },
      { id: 'n7', x: R, z: -R, profile: nProfile },
    ];
    const built = buildMogaesupIslandScene({
      homes,
      bridges: [],
      flag: { ...FLAG_SPOT, element: 'wood' },
      christmasTree: {
        season: '2026',
        count: 66,
        own: [],
        gifts: Array.from({ length: 66 }, (_, i) => ({
          id: `g${i}`,
          slot: i,
          wrap: (['box', 'sock', 'bell', 'star', 'cane', 'ball'] as const)[i % 6]!,
          color: (['red', 'green', 'gold', 'blue', 'cream'] as const)[i % 5]!,
          from: `friend${i}`,
          at: '2026-12-10T00:00:00Z',
        })),
      } as unknown as NonNullable<Parameters<typeof buildMogaesupIslandScene>[0]['christmasTree']>,
      activePet: {
        id: 'choco',
        name: '초코',
        modelUrl: '/gltf/pets/golden-retriever.glb',
      },
    });

    console.log('[mogaesupWorldScene stats]', JSON.stringify({
      totalTris: built.stats.totalTris,
      totalInstances: built.stats.totalInstances,
      blasCount: built.blasList.length,
      meshletCount: built.scene.meshletCount,
      buildMs: Number(built.stats.buildMs.toFixed(1)),
      petInstIdx: built.petInstIdx,
      guardianInstIdx: built.guardianInstIdx,
      guardianDogId: built.guardianDogId,
    }));

    expect(built.stats.totalTris).toBeGreaterThan(2000);
    expect(built.stats.totalInstances).toBeGreaterThan(20);
    expect(built.petInstIdx).toBeGreaterThanOrEqual(0);
    expect(built.guardianInstIdx).toBeGreaterThanOrEqual(0);
    expect(built.scene.mogaesupMode).toBe(true);
    expect(built.scene.blasBuffers.allTriWords.length).toBeGreaterThan(0);
    expect(built.scene.blasBuffers.allNodeWords.length).toBeGreaterThan(0);
    expect(built.instances.filter(i => 'floatingHull' in i)).toHaveLength(1);
  });

  it('keeps one local hull at the translated berth with no second mast baked into the island', () => {
    const home = { id: 'sol', x: 7.5, z: -3.75, profile: profileOf(personOf('sol').birth) };
    const input = { homes: [home], bridges: [], flag: null };
    const built = buildMogaesupIslandScene(input);
    const boats = built.instances.filter(i => 'floatingHull' in i);
    expect(boats).toHaveLength(1);
    const boat = boats[0]!;
    const pose = cruisePose(ISLANDS.home, HOME_BEACH, 0);
    const c = Math.round(Math.cos(pose.facing) * UNIT_Q14);
    const s = Math.round(Math.sin(pose.facing) * UNIT_Q14);
    expect(boat).toMatchObject({
      tx: Math.round((home.x + pose.x) * POS_SCALE), ty: Math.round(pose.y * POS_SCALE),
      tz: Math.round((home.z + pose.z) * POS_SCALE),
      flags: INST_FLAG_DYNAMIC | INST_FLAG_ROTATED,
      rotQ14: [c, 0, s, 0, UNIT_Q14, 0, -s, 0, c],
      floatingHull: {
        halfLengthQ10: Math.round((1.48 + 1.58) / 2 * POS_SCALE),
        halfBeamQ10: Math.round(0.72 * 0.82 * 0.27 / 0.285 * POS_SCALE),
      },
    });
    const hull = built.blasList[boat.blasId]!;
    expect(hull.localAabb.minY / POS_SCALE).toBeCloseTo(-0.27, 2);
    expect(hull.localAabb.maxY / POS_SCALE).toBeCloseTo(3.2, 2);
    expect(built.instances.filter(i => i.blasId === boat.blasId)).toHaveLength(1);
    const replicas = built.blasList.filter(({ triWords }) => {
      for (let i = 0; i < triWords.length; i += TRI_STRIDE_I32) {
        for (const j of [i, i + 4, i + 8]) {
          if (Math.abs(triWords[j + 1]! / POS_SCALE - (pose.y + 3.2)) > 0.002) continue;
          if (Math.hypot(triWords[j]! / POS_SCALE - pose.x - 1.08 * Math.sin(pose.facing),
            triWords[j + 2]! / POS_SCALE - pose.z - 1.08 * Math.cos(pose.facing)) < 0.05) return true;
        }
      }
      return false;
    });
    expect(replicas).toHaveLength(0);
    const moved = buildMogaesupIslandScene({ ...input, homes: [{ ...home, x: home.x + 2 }] });
    const movedBoat = moved.instances.find(i => 'floatingHull' in i)!;
    expect(movedBoat.tx).toBe(boat.tx + 2 * POS_SCALE);
    expect(moved.blasList[movedBoat.blasId]).toBe(hull);
    expect(buildMogaesupIslandScene({ ...input, homes: [] }).instances.some(i => 'floatingHull' in i)).toBe(false);
  });
});

describe('World scene upload identity', () => {
  const home = { id: 'sol', x: 0, z: 0, profile: profileOf(personOf('sol').birth) };
  const base: MogaesupSceneInput = { homes: [home], bridges: [], flag: null };
  const key = (edit: Partial<MogaesupSceneInput>) => worldSceneKey({ ...base, ...edit });

  it('tracks edits to existing tiles and blocks without relying on their count', () => {
    const at = { x: 1, z: 4 };
    expect(key({ tiles: [{ ...at, terrain: 'soil' }] })).not.toEqual(key({ tiles: [{ ...at, terrain: 'snow' }] }));
    expect(key({ blocks: [{ ...at, h: 1 }] })).not.toEqual(key({ blocks: [{ ...at, h: 2 }] }));
    expect(key({ treeAt: [1.01, 3] })).not.toEqual(key({ treeAt: [1.03, 3] }));
  });

  it('invalidates gift geometry when the light appears without putting messages into the key', () => {
    const tree = (opened: boolean, message: string): NonNullable<MogaesupSceneInput['christmasTree']> => ({
      season: 2026, phase: 'open', opensAt: '', hangUntil: '', endsAt: '', slots: 1, left: 0,
      gifts: [{ id: 'g', slot: 0, wrap: 'box', color: 'gold', mine: true, opened, message }],
    });
    const closed = key({ christmasTree: tree(false, 'private note') });
    const opened = key({ christmasTree: tree(true, 'private note') });
    expect(opened).not.toEqual(closed);
    expect(opened).not.toContain('private note');
    expect(opened).toEqual(key({ christmasTree: tree(true, 'edited') }));
  });

  it('updates duplicates by position and instance while preserving equivalent input', () => {
    const item = { id: 'a', kind: 'prop' as const, ref: 'same', x: 1, z: 2, turn: 0 };
    const item2 = { ...item, id: 'b', x: 4 };
    const before = key({ decorItems: [item, item2] });
    expect(key({ decorItems: [{ ...item }, { ...item2 }] })).toEqual(before);
    expect(key({ decorItems: [item, { ...item2, x: 3 }] })).not.toEqual(before);
    expect(key({ decorItems: [item, { ...item2, turn: 2 }] })).not.toEqual(before);
  });

  it('refreshes a changed reading or pet model and ignores visibility controls', () => {
    expect(key({ homes: [{ ...home, closed: true }] })).toEqual(key({}));
    const reading = profileOf(personOf('noeul').birth).reading;
    expect(key({ homes: [{ ...home, profile: { ...home.profile, reading } }] })).not.toEqual(key({}));
    const pet = { id: 'pet', name: 'A', modelUrl: 'a.glb' };
    expect(key({ activePet: pet })).not.toEqual(key({ activePet: { ...pet, modelUrl: 'b.glb' } }));
  });
});
