import { POS_SCALE, TRI_STRIDE_I32 } from 'thousand/eye';
import { expect, it } from 'vitest';
import { profileOf } from '../profile';
import { personOf } from './people';
import { estateHomeOf, lawnOf } from '../scene/estateHome';
import { estateParts } from '../scene/estate/draw';
import { buildMogaesupIslandScene, WMAT_MOGAESUP_FOLIAGE } from '../scene/mogaesupWorldScene';
import { worldConifer } from '../scene/worldHabitat';
import { Builder, setHeadlessBuildMode } from '../scene/build';
import { bush, tree } from '../scene/plants';
import { fillCrownInteriors } from '../scene/worldCrowns';

it('keeps the tree and shrub triangle budget while forming deterministic undulating crowns', () => {
  function generate() {
    const b = new Builder(33);
    bush(b, [1, 0, 2], 0.65, ['#326739']);
    tree(b, [2, 0, 1], { height: 4.1, spread: 3.2, bark: '#624737', leaves: ['#73954a'] });
    const build = b.finish();
    const crown = build.meshes.find(m => m.look && 'finish' in m.look && m.look.finish.surface === 'plain' && m.look.finish.rough === 0.95)!;
    const before = crown.geometry.index!.count;
    const other = build.meshes.filter(m => m !== crown).map(m => m.geometry.index);
    fillCrownInteriors(build);
    const p = crown.geometry.getAttribute('position');
    const n = crown.geometry.getAttribute('normal');
    expect(crown.geometry.index).toBeNull();
    expect(p.count).toBe(before);
    expect(n.count).toBe(before);
    expect(p.array.every(Number.isFinite)).toBe(true);
    for (let i = 0; i < p.count; i += 24) {
      expect(Math.hypot(n.getX(i), n.getY(i), n.getZ(i))).toBeCloseTo(1, 5);
    }
    build.meshes.filter(m => m !== crown).forEach((m, i) => expect(m.geometry.index).toBe(other[i]));
    return p.array;
  }
  expect(generate()).toEqual(generate());
});

it('recognizes generated broadleaf crowns in the estate builder', () => {
  const profile = profileOf(personOf('sol').birth);
  const estate = estateHomeOf(profile.reading, [], profile.house);
  const parts = estateParts({ ...estate, placements: estate.placements.filter(p => !worldConifer(p)) }, {
    lush: false, paint: lawnOf(estate, profile.house.style),
  });
  setHeadlessBuildMode(true);
  try {
    let replaced = 0;
    for (const part of parts.filter(p => ['paths', 'day', 'month', 'hour', 'year'].includes(p.key))) {
      const build = part.make();
      const grids = build.meshes.filter(m => m.geometry.index !== null);
      fillCrownInteriors(build);
      replaced += grids.filter(m => m.geometry.index === null).length;
      build.meshes.forEach(m => m.geometry.dispose());
    }
    expect(replaced).toBeGreaterThan(0);
  } finally {
    setHeadlessBuildMode(false);
  }
});

it('closes the broadleaf and shrub shells at the exact coordinates sent to the renderer', () => {
  const b = new Builder(91);
  bush(b, [1, 0, 2], 0.65, ['#326739']);
  tree(b, [-3, 0, -4], { height: 5, spread: 3.2, bark: '#624737', leaves: ['#73954a'] });
  const build = b.finish();
  fillCrownInteriors(build);
  const edges = new Map<string, number>();
  const shading = new Map<string, string>();
  for (const { geometry } of build.meshes) {
    if (geometry.index) continue;
    const p = geometry.getAttribute('position');
    const n = geometry.getAttribute('normal');
    const c = geometry.getAttribute('color');
    const vertex = (i: number) => [p.getX(i), p.getY(i), p.getZ(i)].map(x => Math.round(x * POS_SCALE)).join(',');
    for (let i = 0; i < p.count; i++) {
      const a = vertex(i), b = vertex(i % 3 === 2 ? i - 2 : i + 1);
      if (a === b) throw new Error('Collapsed crown edge');
      const shade = [n.getX(i), n.getY(i), n.getZ(i), c.getX(i), c.getY(i), c.getZ(i)].join(',');
      if (shading.has(a) && shading.get(a) !== shade) throw new Error('Discontinuous crown shading');
      shading.set(a, shade);
      const key = a < b ? a + '/' + b : b + '/' + a;
      edges.set(key, (edges.get(key) ?? 0) + 1);
    }
  }
  expect(edges.size).toBeGreaterThan(1000);
  expect(new Set(edges.values())).toEqual(new Set([2]));
});

it('keeps both sides of the leaf and Christmas needle ridges facing up with a shared shade', () => {
  const { blasList } = buildMogaesupIslandScene({ homes: [], bridges: [], flag: null });
  // First two shared models are leaf and needle, before island-specific geometry.
  for (const { triWords } of blasList.slice(0, 2)) {
    expect(triWords.length / TRI_STRIDE_I32).toBeLessThanOrEqual(64);
    const ridges = new Map<string, string>();
    for (let i = 0; i < triWords.length; i += TRI_STRIDE_I32) {
      expect(triWords[i + 3]).toBe(WMAT_MOGAESUP_FOLIAGE);
      expect(triWords[i + 13]).toBeGreaterThan(0);
      for (let k = 0; k < 3; k++) {
        const j = i + k * 4;
        const [x, y, z] = triWords.subarray(j, j + 3);
        if (x === 0 && z === 0) continue; // Several leaves grow from one centre.
        const key = [x, y, z].join(',');
        const value = [triWords[j + 7]! & 0x3fffffff, triWords[i + 16 + k]].join(',');
        if (ridges.has(key)) expect(value).toBe(ridges.get(key));
        ridges.set(key, value);
      }
    }
    expect(ridges.size).toBeGreaterThan(0);
  }
});
