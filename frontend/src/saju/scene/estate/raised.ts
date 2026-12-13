import { Color } from 'thousand/three';

import type { TerrainBlock, TerrainCell } from '../../../api/types';
import { BLOCK_HEIGHT, levelsOf } from '../../tiles';
import { Builder, type Build } from '../build';
import { noise2 } from '../noise';
import type { GroundPaint } from './ground';
import type { EstateSite } from './site';

// The blocks an owner stacked on the metres of an estate: each cell a column of ground standing on the lawn, as high
// as its blocks. Its top wears the cell's own terrain (what was painted there, else the island's lawn), coloured as the
// estate's ground colours a lawn of that terrain, so cells of one height meet with no seam; its sides are the earth
// under that terrain, a course to each block, drawn only where the neighbour stands lower.

/** How far under the ground a column's side reaches where no block stands beside it: no gap shows on a slope. */
const FOOT = 0.06;
/** The sides' courses, one lighter and the next darker, so a stack reads as blocks. */
const COURSES = [1.12, 1] as const;
const SIDES = [
  // Which way the side faces, and its two top corners (as shares of the cell), left to right seen from outside.
  { dx: 1, dz: 0, from: [1, 1], to: [1, 0] },
  { dx: -1, dz: 0, from: [0, 0], to: [0, 1] },
  { dx: 0, dz: 1, from: [0, 1], to: [1, 1] },
  { dx: 0, dz: -1, from: [1, 0], to: [0, 0] },
] as const;

const STONE = new Color();

const smooth = (from: number, to: number, value: number) => {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

type Pile = { positions: number[]; normals: number[]; uvs: number[]; tints: number[]; faces: number[] };
const pile = (): Pile => ({ positions: [], normals: [], uvs: [], tints: [], faces: [] });

/**
 * The stacked cells of an estate as one build: a mesh of tops and one of sides for each terrain that has any; empty
 * for none. `tiles` are the painted cells, `paints` how each painted terrain is coloured and `lawn` how the island's
 * own ground is.
 */
export function raisedGround(
  site: EstateSite,
  blocks: readonly TerrainBlock[],
  tiles: readonly TerrainCell[],
  paints: Readonly<Record<TerrainCell['terrain'], GroundPaint>>,
  lawn: GroundPaint,
): Build {
  const b = new Builder(site.estate.seed);
  if (blocks.length === 0) return b.finish();
  const seed = site.estate.seed % 1000;
  const levels = levelsOf(blocks);
  const painted = new Map(tiles.map((cell) => [`${cell.x},${cell.z}`, cell.terrain]));
  const color = new Color();
  const tops = new Map<string, Pile>();
  const sides = new Map<string, Pile>();
  const paintOf = (terrain: string): GroundPaint => (terrain === 'default' ? lawn : paints[terrain as TerrainCell['terrain']]);
  const quad = (into: Pile, corners: readonly (readonly [number, number, number])[], normal: readonly [number, number, number], uv: readonly (readonly [number, number])[], tint: (x: number, y: number, z: number) => void) => {
    const base = into.positions.length / 3;
    corners.forEach(([x, y, z], index) => {
      into.positions.push(x, y, z);
      into.normals.push(...normal);
      into.uvs.push(...uv[index]!);
      tint(x, y, z);
      into.tints.push(color.r, color.g, color.b);
    });
    into.faces.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };
  for (const { x, z, h } of blocks) {
    const terrain = painted.get(`${x},${z}`) ?? 'default';
    const paint = paintOf(terrain);
    const top = h * BLOCK_HEIGHT;
    const [lawnA, lawnB, lawnC] = paint.lawn.map((hex) => new Color(hex)) as [Color, Color, Color];
    let mine = tops.get(terrain);
    if (!mine) tops.set(terrain, (mine = pile()));
    // The top: the cell's square, coloured by where it lies as estate/ground and estate/painted colour a lawn.
    quad(
      mine,
      [[x, top, z], [x, top, z + 1], [x + 1, top, z + 1], [x + 1, top, z]],
      [0, 1, 0],
      [[x, z], [x, z + 1], [x + 1, z + 1], [x + 1, z]],
      (px, _py, pz) => {
        const grain = noise2(px * 2.4 + seed, pz * 2.4);
        const patch = noise2(px * 0.45 + seed * 9, pz * 0.45);
        color.copy(lawnA).lerp(lawnB, smooth(0.32, 0.72, patch)).lerp(lawnC, smooth(0.58, 0.9, grain) * 0.55);
      },
    );
    // The sides that show: down to the neighbour's top, or into the ground where nothing is stacked beside it.
    const earth = new Color(paint.dirt).lerp(STONE.set(paint.bank), 0.3);
    let walls = sides.get(terrain);
    for (const side of SIDES) {
      const beside = levels(x + side.dx + 0.5, z + side.dz + 0.5);
      if (beside >= h) continue;
      if (!walls) sides.set(terrain, (walls = pile()));
      const [ax, az] = [x + side.from[0], z + side.from[1]];
      const [bx, bz] = [x + side.to[0], z + side.to[1]];
      const foot = beside > 0 ? beside * BLOCK_HEIGHT : Math.min(0, site.height(ax, az), site.height(bx, bz)) - FOOT;
      for (let course = beside; course < h; course++) {
        const low = course === beside ? foot : course * BLOCK_HEIGHT;
        const high = (course + 1) * BLOCK_HEIGHT;
        const shade = COURSES[course % COURSES.length]!;
        quad(
          walls,
          [[ax, high, az], [ax, low, az], [bx, low, bz], [bx, high, bz]],
          [side.dx, 0, side.dz],
          [[0, high], [0, low], [1, low], [1, high]],
          (px, py, pz) => {
            const grain = noise2((px + pz) * 3.1 + seed, py * 3.1 + course);
            color.copy(earth).multiplyScalar(shade * (0.92 + grain * 0.16));
          },
        );
      }
    }
  }
  for (const [terrain, { positions, normals, uvs, tints, faces }] of tops) {
    b.raw({ surface: paintOf(terrain).surface ?? 'ground', rough: 0.96 }, positions, normals, uvs, tints, faces);
  }
  for (const [terrain, { positions, normals, uvs, tints, faces }] of sides) {
    b.raw({ surface: paintOf(terrain).surface ?? 'soil', rough: 0.98 }, positions, normals, uvs, tints, faces);
  }
  return b.finish();
}
