import { TRI_STRIDE_I32 } from 'thousand/eye';
import { describe, expect, it } from 'vitest';

import { profileOf } from '../profile';
import { Builder, setHeadlessBuildMode } from '../scene/build';
import { EstateSite } from '../scene/estate/site';
import { estateHomeOf } from '../scene/estateHome';
import { buildHome } from '../scene/homes';
import { WATER_LEVEL } from '../scene/mood';
import { WATER_ZONE } from '../scene/petIslandEnv';
import { drawWorldGableCourses } from '../scene/roofFeatures';
import { surfCamp } from '../scene/surfBeach';
import { getHabitatBlases, neighbourBank, withWadingCove, worldConifer, worldHabitat } from '../scene/worldHabitat';
import { personOf } from './people';

describe('World estate planting', () => {
  const profile = profileOf(personOf('sol').birth);
  const original = estateHomeOf(profile.reading, [], profile.house);
  const estate = withWadingCove(original);
  const site = new EstateSite(estate);

  it('sinks the pet pool below lake level while keeping its banks clear and the shared layout intact', () => {
    const { x, z, radius } = WATER_ZONE;
    expect(estate.ponds.length).toBe(original.ponds.length + 1);
    expect(site.height(x, z)).toBeCloseTo(-0.95);
    expect(site.height(x + 0.8 * radius, z)).toBeLessThan(WATER_LEVEL);
    expect(site.height(x + 1.2 * radius, z)).toBeGreaterThan(WATER_LEVEL);
    const plants = worldHabitat(estate, 'default', [], [], []);
    expect(plants.every((p) => Math.hypot(p.x - x, p.z - z) > radius)).toBe(true);
  });

  it('preserves the planned woods and keeps the dry shore, paths and built areas clear', () => {
    const plants = worldHabitat(estate, 'default', [], [], []);
    const trees = plants.filter((p) => p.form === 'pine' || p.form === 'fir');
    expect(trees.map((p) => [p.x, p.z])).toEqual(estate.placements.filter(worldConifer).map((p) => p.at));
    expect(trees.length).toBeGreaterThan(0);
    const grass = plants.filter((p) => p.form === 'grass');
    const rocks = plants.filter((p) => p.form === 'rock');
    console.log('Native World instances', { grass: grass.length, trees: trees.length, rocks: rocks.length });
    expect(grass.length).toBeGreaterThan(100);
    expect(rocks.length).toBeGreaterThan(10);
    expect(grass.every((p) => site.path(p.x, p.z).share === 0 && p.y === site.height(p.x, p.z) && site.pond(p.x, p.z) < 0)).toBe(true);
    expect(rocks.every((p) => estate.coast.share(Math.atan2(p.z, p.x), 'beach') === 0)).toBe(true);
    const heads = rocks.filter(p => p.scale > 1.5);
    expect(heads.length).toBeGreaterThan(0);
    for (const p of heads) {
      const bearing = Math.atan2(p.z, p.x);
      expect(estate.coast.share(bearing, 'point')).toBeGreaterThan(0);
      expect(p.y).toBeLessThan(site.height(p.x, p.z));
      expect(estate.landings.every(d => Math.hypot(d.foot[0] - p.x, d.foot[1] - p.z) > 1.6 + p.scale)).toBe(true);
    }
    expect(worldHabitat(estate, 'default', [], [], [])).toEqual(plants);
  });

  it('respects edits and seasonal terrain without moving unrelated tufts', () => {
    const grass = worldHabitat(estate, 'default', [], [], []).filter((p) => p.form === 'grass');
    const [first, second, third] = grass;
    const revised = worldHabitat(estate, 'default',
      [{ x: Math.floor(first!.x), z: Math.floor(first!.z), terrain: 'snow' }],
      [{ x: Math.floor(second!.x), z: Math.floor(second!.z), h: 1 }],
      [{ id: 'a', ref: 'a', kind: 'prop', x: third!.x, z: third!.z, turn: 0 }]);
    expect(revised).not.toContainEqual(first);
    expect(revised).not.toContainEqual(second);
    expect(revised).not.toContainEqual(third);
    expect(revised).toContainEqual(grass.at(-1));
    for (const terrain of ['snow', 'desert'] as const) {
      expect(worldHabitat(estate, terrain, [], [], []).every((p) => p.form === 'rock')).toBe(true);
    }
  });

  it('shares the World geometry and keeps the original triangle material and UV channels', () => {
    const models = getHabitatBlases();
    expect(getHabitatBlases()).toBe(models);
    const ids = (model: typeof models.pine) => new Set(model.triWords.filter((_, i) => i % TRI_STRIDE_I32 === 3));
    expect(ids(models.pine)).toEqual(new Set([1, 2]));
    expect(ids(models.fir)).toEqual(new Set([1, 2]));
    expect(ids(models.grass)).toEqual(new Set([4]));
    expect(ids(models.rock)).toEqual(new Set([5]));
    expect(ids(models.slab)).toEqual(new Set([5]));
    expect(ids(models.stack)).toEqual(new Set([5]));
    expect(models.slab.localAabb.maxY).toBeLessThan(models.rock.localAabb.maxY);
    for (const model of [models.slab, models.stack, models.fir]) {
      const a = model.localAabb;
      for (let i = 0; i < model.triWords.length; i += TRI_STRIDE_I32) {
        for (const j of [i, i + 4, i + 8]) {
          const x = model.triWords[j]!, y = model.triWords[j + 1]!, z = model.triWords[j + 2]!;
          if (x < a.minX || x > a.maxX || y < a.minY || y > a.maxY || z < a.minZ || z > a.maxZ) {
            throw new Error('Scaled model outside traversal bounds');
          }
        }
      }
    }
    expect(models.grass.triWords.some((v, i) => i % TRI_STRIDE_I32 === 18 && v !== 0)).toBe(true);
    for (const { triWords } of [models.pine, models.fir]) {
      let count = 0;
      for (let i = 0; i < triWords.length; i += TRI_STRIDE_I32) {
        if (triWords[i + 3] !== 2) continue;
        const normalLength = Math.hypot(triWords[i + 12]!, triWords[i + 13]!, triWords[i + 14]!);
        if (Math.abs(normalLength - 16384) > 2 || triWords[i + 13]! <= 0) throw new Error('Invalid spray normal');
        count++;
      }
      expect(count).toBeGreaterThan(600);
    }
  });

  it('joins the four faces of each pine and fir frond at a continuous ridge', () => {
    const { pine, fir } = getHabitatBlases();
    for (const { triWords } of [pine, fir]) {
      const vertices = new Map<string, { count: number; normal: number; uv: number }>();
      for (let i = 0; i < triWords.length; i += TRI_STRIDE_I32) {
        if (triWords[i + 3] !== 2) continue;
        for (let k = 0; k < 3; k++) {
          const j = i + k * 4;
          const key = triWords.subarray(j, j + 3).join(',');
          const normal = triWords[j + 7]! & 0x3fffffff;
          const uv = triWords[i + 16 + k]!;
          const v = vertices.get(key);
          if (v && (normal !== v.normal || uv !== v.uv)) throw new Error('Mismatched normal or UV across frond');
          vertices.set(key, { count: 1 + (v?.count ?? 0), normal, uv });
        }
      }
      // Each folded diamond has four boundary vertices and one shared centre.
      const counts = [...vertices.values()].map(v => v.count);
      expect(new Set(counts)).toEqual(new Set([2, 4]));
      expect(counts.filter(n => n === 4)).toHaveLength(counts.length / 5);
    }
  });

  it('groups neighbouring rocks outside the eight possible bridge approaches', () => {
    setHeadlessBuildMode(true);
    try {
      const garden = buildHome(profile.house, false, 'neighbour');
      const stones = neighbourBank(garden.sprigs);
      expect(stones.length).toBeGreaterThan(3);
      for (const stone of stones) {
        for (const landing of estate.landings) {
          const dx = Math.cos(landing.bearing), dz = Math.sin(landing.bearing);
          expect(Math.abs(stone.x * dz - stone.z * dx)).toBeGreaterThan(0.85 + stone.scale);
        }
      }
      garden.meshes.forEach(m => m.geometry.dispose());
    } finally {
      setHeadlessBuildMode(false);
    }
  });

  it('adds curved clay courses only to twin gables and leaves the other roof profiles unchanged', () => {
    setHeadlessBuildMode(true);
    try {
      const b = new Builder(24);
      drawWorldGableCourses(b, { ...profile.house, roof: 'dome' });
      expect(b.finish().meshes).toHaveLength(0);
      drawWorldGableCourses(b, { ...profile.house, roof: 'gables' });
      const detail = b.finish();
      const tiles = detail.meshes.find(m => m.look && 'finish' in m.look && m.look.finish.surface === 'clay')!;
      const pos = tiles.geometry.getAttribute('position');
      const normal = tiles.geometry.getAttribute('normal');
      expect(pos.array.every(Number.isFinite)).toBe(true);
      expect(normal.array.every(Number.isFinite)).toBe(true);
      expect(tiles.geometry.index!.count / 3).toBeLessThan(3000);
      for (let i = 0; i < pos.count; i += 9) {
        expect(pos.getY(i + 1)).toBeGreaterThan(pos.getY(i));
        expect(normal.getY(i + 1)).toBeGreaterThan(0);
      }
      detail.meshes.forEach(m => m.geometry.dispose());
    } finally {
      setHeadlessBuildMode(false);
    }
  });

  it('keeps the stitched canopy over its existing footprint and leaves the surfboard rack untouched', () => {
    setHeadlessBuildMode(true);
    try {
      const camp = (detailed: boolean) => {
        const b = new Builder(100);
        surfCamp(b, [0, 0, 0], Math.PI / 2, detailed);
        return b.finish().meshes;
      };
      const detail = camp(true);
      const light = camp(false);
      const fabric = detail.find(m => m.look && 'finish' in m.look && m.look.finish.twoSided)!;
      const positions = fabric.geometry.getAttribute('position');
      expect(positions.array.every(Number.isFinite)).toBe(true);
      let radius = 0;
      for (let i = 0; i < positions.count; i++) {
        radius = Math.max(radius, Math.hypot(positions.getX(i) + 3.1, positions.getZ(i) + 0.75));
      }
      expect(radius).toBeGreaterThan(1.15);
      expect(radius).toBeLessThan(1.22);
      const boards = (meshes: typeof detail) =>
        meshes.find(m => m.look && 'finish' in m.look && m.look.finish.rough === 0.45)!.geometry.getAttribute('position').array;
      expect(boards(detail)).toEqual(boards(light));
      [...detail, ...light].forEach(m => m.geometry.dispose());
    } finally {
      setHeadlessBuildMode(false);
    }
  });
});
