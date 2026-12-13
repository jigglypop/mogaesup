import { smaller, larger } from './fixed';
import type { CustomWorldSceneInput, PackedMortonBlas, TlasInstanceDesc } from 'thousand/eye';

/** Temporary high bit only while the offline-style vertex encoder permutes the rows. */
export const HOUSE_ROW = 128;
const rows = new WeakMap<PackedMortonBlas, Int32Array>();

export function takeHouseRows(blas: PackedMortonBlas) {
  const indices: number[] = [];
  for (let i = 0; i < blas.triCount; i++) {
    const p = i * 20 + 3;
    if (blas.triWords[p]! & HOUSE_ROW) {
      blas.triWords[p] = blas.triWords[p]! & ~HOUSE_ROW;
      indices.push(i);
    }
  }
  if (indices.length) rows.set(blas, Int32Array.from(indices));
}

export interface BuildingPiece { slot: number; rows: Int32Array }
export interface BuildingGroup {
  id: string;
  owner: boolean;
  pieces: BuildingPiece[];
  /** One unrotated slot at the same origin, used as the destination of the first piece's garden. */
  garden: number;
  /** XYZ min and max in world Q10, measured solely from tagged triangles. */
  bounds: Int32Array;
}
export const buildings = new WeakMap<CustomWorldSceneInput, readonly BuildingGroup[]>();

export function collectBuilding(groups: BuildingGroup[], id: string, owner: boolean,
    start: number, instances: readonly TlasInstanceDesc[], meshes: readonly PackedMortonBlas[]) {
  const pieces: BuildingPiece[] = [];
  const bounds = Int32Array.of(2147483647,2147483647,2147483647,-2147483647,-2147483647,-2147483647);
  let garden = -1;
  for (let slot = start; slot < instances.length; slot++) {
    const p = instances[slot]!;
    const mesh = meshes[p.blasId]!;
    const selected = rows.get(mesh);
    if (!selected) {
      if (garden < 0 || p.matId === -1) garden = slot;
      continue;
    }
    pieces.push({ slot, rows: selected });
    for (let i = 0; i < selected.length; i++) {
      const o = selected[i]! * 20;
      for (let v = o; v <= o + 8; v += 4) {
        const x = mesh.triWords[v]! + p.tx, y = mesh.triWords[v + 1]! + p.ty, z = mesh.triWords[v + 2]! + p.tz;
        bounds[0] = smaller(bounds[0]!,x); bounds[3] = larger(bounds[3]!,x);
        bounds[1] = smaller(bounds[1]!,y); bounds[4] = larger(bounds[4]!,y);
        bounds[2] = smaller(bounds[2]!,z); bounds[5] = larger(bounds[5]!,z);
      }
    }
  }
  if (!pieces.length) return;
  // Prefer a mixed solid at the same origin over a separate terrain chunk.
  if (pieces.length > 1) garden = pieces[1]!.slot;
  groups.push({ id: 'building:' + id, owner, pieces, garden, bounds });
}
