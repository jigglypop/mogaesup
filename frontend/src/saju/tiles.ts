import type { Terrain, TerrainBlock, TerrainCell } from '../api/types';

/** One metre of ground, in the island's own measure, wearing a terrain other than the island's fallback. */
export type { TerrainBlock, TerrainCell };

/** How high one block stands, in metres, and how many may be stacked on a cell (the server's MOST_LEVELS). */
export const BLOCK_HEIGHT = 0.5;
export const MOST_LEVELS = 12;

/** How many painted cells one island keeps: the whole of an estate's lawn (60 metres across). */
export const MOST_CELLS = 60 * 60;

const PAINTED = new Set<TerrainCell['terrain']>(['snow', 'desert', 'moss', 'gravel', 'soil']);

/** A rectangle of whole cells, from its least corner to its greatest, both included. */
export type CellRect = { x0: number; z0: number; x1: number; z1: number };

/** The cell a point on the ground falls in. */
export function cellAt(x: number, z: number): { x: number; z: number } {
  return { x: Math.floor(x), z: Math.floor(z) };
}

/** The cells between the ones under two points, both included, however the two lie. */
export function rectOf(a: { x: number; z: number }, b: { x: number; z: number }): CellRect {
  const from = cellAt(a.x, a.z);
  const to = cellAt(b.x, b.z);
  return { x0: Math.min(from.x, to.x), z0: Math.min(from.z, to.z), x1: Math.max(from.x, to.x), z1: Math.max(from.z, to.z) };
}

/** `cells` after painting `terrain` on every cell of `rect`. `default` clears them; the newest cells are kept first. */
export function paintRect(cells: readonly TerrainCell[], rect: CellRect, terrain: Terrain): TerrainCell[] {
  const inside = (cell: { x: number; z: number }) => cell.x >= rect.x0 && cell.x <= rect.x1 && cell.z >= rect.z0 && cell.z <= rect.z1;
  const rest = cells.filter((cell) => !inside(cell));
  if (terrain === 'default' || !PAINTED.has(terrain)) return rest;
  const painted: TerrainCell[] = [];
  for (let z = rect.z0; z <= rect.z1; z++) for (let x = rect.x0; x <= rect.x1; x++) painted.push({ x, z, terrain });
  return [...rest, ...painted].slice(-MOST_CELLS);
}

/** `cells` after painting `terrain` on each of `targets` (whole cells). `default` clears them; the newest are kept first. */
export function paintAll(cells: readonly TerrainCell[], targets: readonly { x: number; z: number }[], terrain: Terrain): TerrainCell[] {
  const hit = new Set(targets.map((cell) => `${cell.x},${cell.z}`));
  const rest = cells.filter((cell) => !hit.has(`${cell.x},${cell.z}`));
  if (terrain === 'default' || !PAINTED.has(terrain)) return rest;
  const painted = [...hit].map((key) => {
    const [x, z] = key.split(',').map(Number) as [number, number];
    return { x, z, terrain };
  });
  return [...rest, ...painted].slice(-MOST_CELLS);
}

/** `cells` after painting `terrain` on the cell under (`x`, `z`). `default` clears that cell. */
export function paintCells(cells: readonly TerrainCell[], x: number, z: number, terrain: Terrain): TerrainCell[] {
  return paintRect(cells, rectOf({ x, z }, { x, z }), terrain);
}

/** How high the ground stands at a point of an island, in metres over its lawn. */
export type GroundHeight = (x: number, z: number) => number;

const FLAT: GroundHeight = () => 0;
/** A cell's place in a table of cells: islands lie well within 64 metres of their middle. */
const keyOf = (x: number, z: number) => (x + 64) * 128 + (z + 64);

/** `blocks` after stacking `by` more on each of `targets` (whole cells; fewer for a negative `by`): none below the ground, at most MOST_LEVELS. */
export function stackAll(blocks: readonly TerrainBlock[], targets: readonly { x: number; z: number }[], by: number): TerrainBlock[] {
  const levels = new Map(blocks.map((block) => [keyOf(block.x, block.z), block.h]));
  const hit = new Map(targets.map((cell) => [keyOf(cell.x, cell.z), cell]));
  const rest = blocks.filter((block) => !hit.has(keyOf(block.x, block.z)));
  const stacked: TerrainBlock[] = [];
  for (const [key, { x, z }] of hit) {
    const h = Math.min(MOST_LEVELS, Math.max(0, (levels.get(key) ?? 0) + by));
    if (h > 0) stacked.push({ x, z, h });
  }
  return [...rest, ...stacked].slice(-MOST_CELLS);
}

/** How many blocks stand on each cell of `blocks`, by cell: 0 where none do. */
export function levelsOf(blocks: readonly TerrainBlock[] | undefined): GroundHeight {
  if (!blocks || blocks.length === 0) return FLAT;
  const levels = new Map(blocks.map((block) => [keyOf(block.x, block.z), block.h]));
  return (x, z) => levels.get(keyOf(Math.floor(x), Math.floor(z))) ?? 0;
}

/** How high `blocks` raise the ground at each point: the top of the stack on the cell under it. */
export function heightsOf(blocks: readonly TerrainBlock[] | undefined): GroundHeight {
  if (!blocks || blocks.length === 0) return FLAT;
  const levels = levelsOf(blocks);
  return (x, z) => levels(x, z) * BLOCK_HEIGHT;
}
