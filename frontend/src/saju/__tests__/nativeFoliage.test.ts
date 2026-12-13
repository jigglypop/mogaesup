import { TRI_STRIDE_I32, WMAT_GRASS } from 'thousand/eye';
import { expect, it } from 'vitest';
import { autumnMaple, MAPLE_LEAVES } from '../scene/autumnMaple';
import { meadowTuft, MEADOW_BLADES } from '../scene/nativeFoliage';

it('keeps the maple rooted, with a separate five-lobed fan for each leaf and tagged bark', () => {
  const tree = autumnMaple(28, 30);
  expect(tree.localAabb.minY).toBeLessThan(0);
  expect(tree.localAabb.maxY).toBeGreaterThan(5 * 1024);
  const q = tree.triWords;
  const fans = new Map<string, number>();
  let wood = 0;
  for (let i = 0; i < q.length; i += TRI_STRIDE_I32) {
    if ((q[i+16]! >>> 24) !== 214) throw new Error('Missing autumn pigment tag');
    if (q[i+3] === 28) { wood++; continue; }
    if (q[i+3] !== 30) throw new Error('Unexpected foliage material');
    const p = q.subarray(i, i+3).join(',');
    fans.set(p, (fans.get(p) ?? 0) + 1);
  }
  expect(wood).toBeGreaterThan(2000);
  expect(fans.size).toBe(MAPLE_LEAVES);
  expect(new Set(fans.values())).toEqual(new Set([10]));
});

it.each([0,1,2])('keeps every short curled blade rooted with its own tip and gradient in variant %i', variant => {
  const tuft = meadowTuft(variant);
  const tips = new Set<string>();
  const roots = new Set<string>();
  let curled = 0;
  for (const tri of tuft) {
    expect(tri.matId).toBe(WMAT_GRASS);
    if (!tri.uv0Q12![1] && !tri.uv1Q12![1]) {
      expect(Math.max(tri.v0[1], tri.v1[1])).toBeLessThan(0);
      roots.add([tri.v0[0] + tri.v1[0], tri.v0[2] + tri.v1[2]].join(','));
    }
    if (tri.uv2Q12![0] === 2048) {
      expect(tri.uv2Q12![1]).toBeGreaterThan(2500);
      expect(tri.v2[1]).toBeLessThanOrEqual(361);
      expect(tri.vn2Q14![1]).toBeGreaterThan(15700);
      if (tri.v2[1] < tri.v0[1]) curled++;
      tips.add(tri.v2.join(','));
    }
  }
  expect(tips.size).toBe(MEADOW_BLADES);
  expect(roots.size).toBe(MEADOW_BLADES);
  expect(curled).toBe(MEADOW_BLADES);
  expect(tuft.length).toBeLessThan(300);
});
