import { expect, it } from 'vitest';
import { profileOf } from '../profile';
import { personOf } from './people';
import { estateHomeOf, lawnOf } from '../scene/estateHome';
import { estateParts } from '../scene/estate/draw';
import { worldConifer } from '../scene/worldHabitat';
import { Builder, setHeadlessBuildMode } from '../scene/build';
import { bush, tree } from '../scene/plants';
import { fillCrownInteriors } from '../scene/worldCrowns';

it('keeps the tree and shrub triangle budget while replacing smooth hearts with deterministic leaf folds', () => {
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
