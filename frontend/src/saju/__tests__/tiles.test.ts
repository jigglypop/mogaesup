import { describe, expect, it } from 'vitest';

import { BLOCK_HEIGHT, cellAt, heightsOf, levelsOf, MOST_LEVELS, paintCells, stackAll } from '../tiles';

describe('칸 타일', () => {
  it('점을 그 칸으로 내리고, 같은 칸은 덮으며, 잔디는 칸을 지운다', () => {
    expect(cellAt(1.2, -0.1)).toEqual({ x: 1, z: -1 });
    const snow = paintCells([], 1.2, -0.1, 'snow');
    expect(snow).toEqual([{ x: 1, z: -1, terrain: 'snow' }]);
    expect(paintCells(snow, 1.9, -0.2, 'moss')).toEqual([{ x: 1, z: -1, terrain: 'moss' }]);
    expect(paintCells(snow, 1.2, -0.4, 'default')).toEqual([]);
  });

  it('블록은 칸마다 한 단씩 쌓이고 깎이며, 땅 아래로도 열두 단 위로도 가지 않는다', () => {
    const one = stackAll([], [{ x: 2, z: -3 }, { x: 3, z: -3 }], 1);
    expect(one).toEqual([{ x: 2, z: -3, h: 1 }, { x: 3, z: -3, h: 1 }]);
    const two = stackAll(one, [{ x: 2, z: -3 }], 1);
    expect(two).toEqual([{ x: 3, z: -3, h: 1 }, { x: 2, z: -3, h: 2 }]);
    // A cell cut down to the ground is no longer kept; one never built on stays as it was.
    expect(stackAll(two, [{ x: 3, z: -3 }, { x: 9, z: 9 }], -1)).toEqual([{ x: 2, z: -3, h: 2 }]);
    expect(stackAll(two, [{ x: 2, z: -3 }], 99)).toContainEqual({ x: 2, z: -3, h: MOST_LEVELS });
    expect(stackAll(two, two, -MOST_LEVELS)).toEqual([]);
    // The same cell told twice in one press is stacked once.
    expect(stackAll([], [{ x: 0, z: 0 }, { x: 0, z: 0 }], 1)).toEqual([{ x: 0, z: 0, h: 1 }]);
  });

  it('쌓인 칸 위의 땅은 블록만큼 높고, 그 밖은 잔디 높이다', () => {
    const blocks = [{ x: 2, z: -3, h: 4 }, { x: -1, z: 0, h: 1 }];
    const levels = levelsOf(blocks);
    const heights = heightsOf(blocks);
    expect(levels(2.5, -2.5)).toBe(4);
    expect(heights(2.01, -2.99)).toBe(4 * BLOCK_HEIGHT);
    expect(heights(-0.5, 0.5)).toBe(BLOCK_HEIGHT);
    expect(heights(3.01, -2.5)).toBe(0);
    expect(heights(0.5, 0.5)).toBe(0);
    expect(heightsOf([])(2.5, -2.5)).toBe(0);
    expect(heightsOf(undefined)(2.5, -2.5)).toBe(0);
  });

  it('자갈길과 흙길도 칸마다 깔린다', () => {
    const gravel = paintCells([], 0.5, 0.5, 'gravel');
    expect(gravel).toEqual([{ x: 0, z: 0, terrain: 'gravel' }]);
    expect(paintCells(gravel, 1.5, 0.5, 'soil')).toEqual([{ x: 0, z: 0, terrain: 'gravel' }, { x: 1, z: 0, terrain: 'soil' }]);
  });
});
