import { describe, expect, it } from 'vitest';

import {
  MAX_ISLAND_COMPANIONS,
  addCompanionToRoster,
  emptyIslandRoster,
  getPetCatalog,
} from '../../pets/flypet/petRoster';
import {
  MAX_YARD_ITEMS,
  YARD_ITEM_CATALOG,
  computeBowlEatSpot,
  createYardBody,
  defaultIslandYardLayout,
  impulseYardBody,
  loadIslandYardLayout,
  saveIslandYardLayout,
  stepYardBodyPhysics,
} from '../scene/yardPlayground';

describe('yardPlayground & unlimited companion roster', () => {
  it('leaves new, reset, and incomplete layouts free of automatic yard props', () => {
    const islandId = 'empty-yard';
    const key = 'mogaesup.island.yard.v1.' + islandId;
    expect(defaultIslandYardLayout().items).toEqual([]);
    expect(loadIslandYardLayout(islandId).items).toEqual([]);
    try {
      localStorage.setItem(key, JSON.stringify({ bowlPos: [4, 5] }));
      expect(loadIslandYardLayout(islandId)).toMatchObject({ bowlPos: [4, 5], items: [] });
      localStorage.setItem(key, '{');
      expect(loadIslandYardLayout(islandId).items).toEqual([]);
    } finally {
      localStorage.removeItem(key);
    }
  });

  it('omits only the legacy automatic props without rewriting saved placements', () => {
    const islandId = 'saved-yard';
    const key = 'mogaesup.island.yard.v1.' + islandId;
    const kinds = ['jangdok', 'jangdok', 'apple', 'box', 'toy', 'ball'] as const;
    const starters = kinds.map((kind, i) => ({
      id: 'starter-' + kind + (i === 1 ? '-2' : '-1'), kind, x: i, z: 5, variant: i % 2,
    }));
    const placed = starters.map((item, i) => ({ ...item, id: 'yard:' + item.kind + ':saved:' + i }));
    const positions = { bowlPos: [2, 4], padPos: [3, 5] } as const;
    const saved = { ...positions, items: [...starters, ...placed] };
    try {
      saveIslandYardLayout(islandId, saved);
      expect(loadIslandYardLayout(islandId)).toEqual({ ...positions, items: placed });
      expect(localStorage.getItem(key)).toBe(JSON.stringify(saved));
    } finally {
      localStorage.removeItem(key);
    }
  });

  it('provides all 7 rich interactive yard object kinds and generous placement cap', () => {
    const kinds = YARD_ITEM_CATALOG.map((c) => c.kind);
    expect(kinds).toEqual(expect.arrayContaining(['jangdok', 'apple', 'grass', 'ball', 'toy', 'box', 'cushion']));
    expect(MAX_YARD_ITEMS).toBeGreaterThanOrEqual(24);
  });

  it('persists placed food bowl coordinates and derives matching snout eating standpoint', () => {
    const base = defaultIslandYardLayout();
    const updated = { ...base, bowlPos: [3.25, 5.4] as const };
    saveIslandYardLayout('test-yard-island', updated);
    const loaded = loadIslandYardLayout('test-yard-island');
    expect(loaded.bowlPos).toEqual([3.25, 5.4]);
    const eat = computeBowlEatSpot(loaded.bowlPos);
    expect(Math.hypot(eat[0] - loaded.bowlPos[0], eat[2] - loaded.bowlPos[1])).toBeLessThan(0.4);
  });

  it('rolls apples, balls, and tumbling boxes under physics and rebounds off house bounds', () => {
    const limits = {
      shoreRadiusAt: () => 22,
      shoreMargin: 2.5,
      rects: [{ minX: -3.7, maxX: 3.7, minZ: -6.2, maxZ: 1.0 }],
    };
    const apple = createYardBody({ id: 'a1', kind: 'apple', x: 1, z: 5, variant: 0 });
    impulseYardBody(apple, 1, 0.3, 1.0, 1);
    const box = createYardBody({ id: 'b1', kind: 'box', x: 2, z: 6, variant: 0 });
    impulseYardBody(box, 0.4, 1, 1.0, 1);
    for (let i = 0; i < 40; i++) {
      stepYardBodyPhysics(apple, 0.03, limits, limits.rects);
      stepYardBodyPhysics(box, 0.03, limits, limits.rects);
    }
    expect(apple.x).toBeGreaterThan(1.5);
    expect(Math.abs(apple.rotZ)).toBeGreaterThan(0.5);
    expect(box.z).toBeGreaterThan(6.2);
  });

  it('allows adding many companion pets freely without blocking at 3', () => {
    expect(MAX_ISLAND_COMPANIONS).toBeGreaterThanOrEqual(20);
    const catalog = getPetCatalog();
    let roster = emptyIslandRoster();
    for (let i = 0; i < 8; i++) {
      const entry = catalog[i % catalog.length]!;
      const res = addCompanionToRoster('test-multi-island', roster, { entry, name: `강아지${i + 1}` });
      roster = res.roster;
    }
    expect(roster.companions.length).toBe(8);
  });
});
