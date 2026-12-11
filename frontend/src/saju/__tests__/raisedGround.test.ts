import { describe, expect, it } from 'vitest';

import { readingOf } from '../engine';
import { raisedGround } from '../scene/estate/raised';
import { EstateSite } from '../scene/estate/site';
import { estateHomeOf, lawnOf, TERRAIN_GROUND } from '../scene/estateHome';
import { BLOCK_HEIGHT } from '../tiles';
import { PEOPLE } from './people';

const estate = estateHomeOf(readingOf(PEOPLE[0]!.birth));
const site = new EstateSite(estate);
const lawn = lawnOf(estate, 'wood');

/** Every corner of a build, as [x, y, z]. */
function corners(build: ReturnType<typeof raisedGround>): [number, number, number][] {
  const all: [number, number, number][] = [];
  for (const { geometry } of build.meshes) {
    const at = geometry.getAttribute('position');
    for (let index = 0; index < at.count; index++) all.push([at.getX(index), at.getY(index), at.getZ(index)]);
  }
  return all;
}

/** How many triangles a build draws. */
const triangles = (build: ReturnType<typeof raisedGround>) => build.meshes.reduce((sum, { geometry }) => sum + (geometry.index?.count ?? 0) / 3, 0);

describe('쌓은 블록', () => {
  it('아무것도 쌓지 않으면 그릴 것이 없다', () => {
    expect(raisedGround(site, [], [], TERRAIN_GROUND, lawn).meshes).toHaveLength(0);
  });

  it('한 칸은 블록 높이의 윗면 하나와 네 옆면으로 선다', () => {
    const build = raisedGround(site, [{ x: 4, z: 6, h: 3 }], [], TERRAIN_GROUND, lawn);
    const all = corners(build);
    const top = 3 * BLOCK_HEIGHT;
    expect(Math.max(...all.map(([, y]) => y))).toBeCloseTo(top);
    // The column stays on its own cell and reaches a little into the ground.
    for (const [x, y, z] of all) {
      expect(x).toBeGreaterThanOrEqual(4);
      expect(x).toBeLessThanOrEqual(5);
      expect(z).toBeGreaterThanOrEqual(6);
      expect(z).toBeLessThanOrEqual(7);
      expect(y).toBeGreaterThan(-1.7);
      expect(y).toBeLessThanOrEqual(top + 1e-6);
    }
    // One square on top, and on each of four sides a course to a block: two triangles each.
    expect(triangles(build)).toBe(2 + 4 * 3 * 2);
  });

  it('나란히 쌓은 칸 사이에는 낮은 쪽보다 높은 만큼만 옆면이 선다', () => {
    const alone = triangles(raisedGround(site, [{ x: 4, z: 6, h: 2 }], [], TERRAIN_GROUND, lawn));
    const level = triangles(raisedGround(site, [{ x: 4, z: 6, h: 2 }, { x: 5, z: 6, h: 2 }], [], TERRAIN_GROUND, lawn));
    // Two cells of one height: nothing is drawn between them.
    expect(level).toBe(alone * 2 - 2 * 2 * 2);
    const stepped = triangles(raisedGround(site, [{ x: 4, z: 6, h: 2 }, { x: 5, z: 6, h: 3 }], [], TERRAIN_GROUND, lawn));
    // The lower one draws none of its two courses toward its neighbour; the higher one only the course that stands over it.
    expect(stepped).toBe((2 + 4 * 2 * 2) + (2 + 4 * 3 * 2) - 2 * 2 - 2 * 2);
  });

  it('칠한 칸에 쌓으면 윗면이 그 바닥의 재질을 입는다', () => {
    const plain = raisedGround(site, [{ x: 4, z: 6, h: 1 }], [], TERRAIN_GROUND, lawn);
    const snowy = raisedGround(site, [{ x: 4, z: 6, h: 1 }], [{ x: 4, z: 6, terrain: 'snow' }], TERRAIN_GROUND, lawn);
    const surfaces = (build: ReturnType<typeof raisedGround>) => build.meshes.map(({ look }) => (look && 'finish' in look ? look.finish.surface : null)).sort();
    expect(surfaces(plain)).not.toContain('snow');
    expect(surfaces(snowy)).toContain('snow');
  });
});
