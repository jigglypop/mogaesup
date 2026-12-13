import { INST_FLAG_DYNAMIC, INST_FLAG_ROTATED, POS_SCALE, TRI_STRIDE_I32, UNIT_Q14 } from 'thousand/eye';
import { describe, expect, it, vi } from 'vitest';

import { profileOf } from '../profile';
import { setHeadlessBuildMode } from '../scene/build';
import { buildHome } from '../scene/homes';
import { estateHomeOf } from '../scene/estateHome';
import { WATER_ZONE } from '../scene/petIslandEnv';
import { getHabitatBlases } from '../scene/worldHabitat';
import { buildMogaesupIslandScene, syncDecorGrass, WMAT_MOGAESUP_STONE, worldSceneKey, type MogaesupSceneInput } from '../scene/mogaesupWorldScene';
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

  it('hands off the tree, gifts, yard and boat independently and restores cached scenery on return', { timeout: 30_000 }, () => {
    const input: MogaesupSceneInput = {
      homes: [{ id: 'sol', x: 0, z: 0, profile: profileOf(personOf('sol').birth) }],
      bridges: [], flag: null, treeAt: [2, 3],
      christmasTree: {
        season: 2026, phase: 'open', opensAt: '', hangUntil: '', endsAt: '', slots: 1, left: 0,
        gifts: [{ id: 'g', slot: 0, wrap: 'box', color: 'gold', mine: true, opened: false, message: '' }],
      },
    };
    const compiled = (tree: boolean, care: boolean, boat: boolean) =>
      buildMogaesupIslandScene({ ...input, actorModels: { tree, care, boat } });
    const { reading, house } = input.homes[0]!.profile!;
    const [x, z] = estateHomeOf(reading, [], house, [2, 3]).tree;
    const treeParts = (world: ReturnType<typeof compiled>) => world.instances.filter(
      i => i.tx === Math.round(x * POS_SCALE) && i.tz === Math.round(z * POS_SCALE) && i.ty === 0);
    function pondFloor(world: ReturnType<typeof compiled>): number {
      // Turf and the submerged rock bank live in separate chunks.
      let floor = Infinity;
      for (const { triWords } of world.blasList) {
        for (let i = 0; i < triWords.length; i += TRI_STRIDE_I32) {
          if (triWords[i + 3] !== world.scene.separateTerrainMatId) continue;
          for (let j = i; j <= i + 8; j += 4) {
            if (Math.hypot(triWords[j]! / POS_SCALE - WATER_ZONE.x,
              triWords[j + 2]! / POS_SCALE - WATER_ZONE.z) < 0.5) {
              floor = Math.min(floor, triWords[j + 1]! / POS_SCALE);
            }
          }
        }
      }
      return floor;
    }
    const boats = (world: ReturnType<typeof compiled>) => world.instances.filter(i => 'floatingHull' in i);
    const cold = buildMogaesupIslandScene({ ...input, christmasTree: null });
    expect(treeParts(cold)).toHaveLength(0);
    const bareTree = buildMogaesupIslandScene({ ...input, christmasTree: { ...input.christmasTree!, gifts: [] } });
    expect(treeParts(bareTree)).toHaveLength(1);
    const original = compiled(false, false, false);
    expect(treeParts(original)).toHaveLength(2); // tree and present
    expect(boats(original)).toHaveLength(1);
    const liveTree = compiled(true, false, false);
    expect(treeParts(liveTree)).toHaveLength(0);
    expect(boats(liveTree)).toHaveLength(1);
    const liveYard = compiled(true, true, false);
    expect(pondFloor(liveTree)).toBe(0);
    expect(pondFloor(liveYard)).toBeLessThan(-0.5);
    expect(boats(liveYard)).toHaveLength(1);
    const cruise = compiled(true, true, true);
    expect(boats(cruise)).toHaveLength(0);
    expect(treeParts(cruise)).toHaveLength(0);
    const restored = buildMogaesupIslandScene(input);
    expect(restored.stats.totalTris).toBe(original.stats.totalTris);
    expect(boats(restored)).toHaveLength(1);
    expect(treeParts(restored)).toHaveLength(2);
  });

  it('keeps the original shore and paths when an unbridged neighbour appears', { timeout: 30_000 }, () => {
    const profile = profileOf(personOf('sol').birth);
    const home = { id: 'sol', x: 0, z: 0, profile };
    const adjacent = { ...home, id: 'guest', x: PLOT_REACH, z: PLOT_REACH };
    const input = { homes: [home], bridges: [], flag: null };
    const alone = buildMogaesupIslandScene(input);
    const together = buildMogaesupIslandScene({ ...input, homes: [home, adjacent] });
    const terrain = (world: typeof together) =>
      world.blasList[world.instances.find(i => i.matId === world.scene.separateTerrainMatId)!.blasId];
    expect(terrain(together)).toBe(terrain(alone));
    const { rock, slab, stack } = getHabitatBlases();
    expect(together.blasList.some(b => b === rock || b === slab || b === stack)).toBe(false);

    // The main island extends past the half-way line. Check every neighbour
    // stone against its original translated placement instead of slicing by X.
    const stones = new Set(together.instances.filter(i => i.matId === WMAT_MOGAESUP_STONE)
      .map(({ tx, ty, tz }) => [tx, ty, tz].join(',')));
    setHeadlessBuildMode(true);
    try {
      const garden = buildHome(profile.house, false, 'neighbour');
      garden.meshes.forEach(m => m.geometry.dispose());
      let checked = 0;
      for (const { kind, matrices, count } of garden.sprigs) {
        if (kind !== 'rock' && kind !== 'pebble') continue;
        for (let i = 0; i < count; i++) {
          const at = i * 16;
          const x = Math.round(matrices[at + 12]! * POS_SCALE) + Math.round(adjacent.x * POS_SCALE);
          const y = Math.round(matrices[at + 13]! * POS_SCALE);
          const z = Math.round(matrices[at + 14]! * POS_SCALE) + Math.round(adjacent.z * POS_SCALE);
          expect(stones.has([x, y, z].join(','))).toBe(true);
          checked++;
        }
      }
      expect(checked).toBeGreaterThan(0);
    } finally {
      setHeadlessBuildMode(false);
    }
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

  it('invalidates each replaced model once and ignores changes hidden by the actor layer', () => {
    const none = { tree: false, care: false, boat: false };
    const christmasTree = {
      season: 2026, phase: 'open' as const, opensAt: '', hangUntil: '', endsAt: '', slots: 1, left: 1, gifts: [],
    };
    const baseline = key({ christmasTree });
    expect(key({ christmasTree: null })).not.toBe(baseline);
    expect(key({ christmasTree, actorModels: none })).toBe(baseline);
    const changed = ['tree', 'care', 'boat'].map(model => key({ christmasTree, actorModels: { ...none, [model]: true } }));
    expect(new Set([baseline, ...changed]).size).toBe(4);
    const actorModels = { tree: true, care: true, boat: false };
    const activePet = { id: 'pet', name: 'A', modelUrl: 'a.glb' };
    expect(key({ actorModels, activePet })).toEqual(key({ actorModels }));
    expect(key({ actorModels, treeAt: [4, -2] })).not.toEqual(key({ actorModels }));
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

  it('keeps the static upload key across adding, moving, recolouring and removing decorations', () => {
    const item = { id: 'a', kind: 'prop' as const, ref: 'same', x: 1, z: 2, turn: 0 };
    const item2 = { ...item, id: 'b', x: 4 };
    const before = key({ decorItems: [item, item2] });
    expect(key({ decorItems: [{ ...item }, { ...item2 }] })).toEqual(before);
    expect(key({ decorItems: [item, { ...item2, x: 3 }] })).toEqual(before);
    expect(key({ decorItems: [item, { ...item2, turn: 2, scale: 2, color: '#fff' }] })).toEqual(before);
    expect(key({ decorItems: [item] })).toEqual(before);
    expect(key({})).toEqual(before);
  });

  it('keeps grass slots stable and restores exact world poses after overlapping decorations leave', { timeout: 30_000 }, () => {
    const input = { ...base, homes: [{ ...home, x: 8, z: -3 }] };
    const bare = buildMogaesupIslandScene(input);
    const { plant, index, pose } = bare.grass[0]!;
    const first = { id: 'a', kind: 'prop' as const, ref: 'same', x: plant.x, z: plant.z, turn: 0 };
    const second = { ...first, id: 'b' };
    const planted = buildMogaesupIslandScene({ ...input, decorItems: [first, second] });
    expect(planted.blasList[0]).toBe(bare.blasList[0]);
    expect(planted.grass[0]!.index).toBe(index);
    expect(planted.instances[index]!.ty).toBeLessThan(-POS_SCALE);
    expect(planted.instances).toHaveLength(bare.instances.length);
    const engine = { setDynamicInstancePose: vi.fn() };
    syncDecorGrass(engine, planted.grass, [second]);
    expect(engine.setDynamicInstancePose).not.toHaveBeenCalled();
    const covered = planted.grass.filter(t => t.hidden);
    syncDecorGrass(engine, planted.grass, []);
    expect(engine.setDynamicInstancePose).toHaveBeenCalledTimes(covered.length);
    expect(engine.setDynamicInstancePose).toHaveBeenCalledWith(index, [pose.tx, pose.ty, pose.tz], pose.rotQ14, pose.scaleQ10);
    expect(pose.tx).toEqual(8 * POS_SCALE + Math.round(plant.x * POS_SCALE));
    expect(pose.tz).toEqual(-3 * POS_SCALE + Math.round(plant.z * POS_SCALE));
    const nearby = { ...first, x: plant.x + 1 + plant.scale * 0.7, scale: 0.5 };
    syncDecorGrass(engine, planted.grass, [nearby]);
    expect(planted.grass[0]!.hidden).toBe(false);
    syncDecorGrass(engine, planted.grass, [{ ...nearby, scale: 1.5 }]);
    expect(planted.grass[0]!.hidden).toBe(true);
  });

  it('refreshes a changed reading or pet model and ignores visibility controls', () => {
    expect(key({ homes: [{ ...home, closed: true }] })).toEqual(key({}));
    const reading = profileOf(personOf('noeul').birth).reading;
    expect(key({ homes: [{ ...home, profile: { ...home.profile, reading } }] })).not.toEqual(key({}));
    const pet = { id: 'pet', name: 'A', modelUrl: 'a.glb' };
    expect(key({ activePet: pet })).not.toEqual(key({ activePet: { ...pet, modelUrl: 'b.glb' } }));
  });
});
