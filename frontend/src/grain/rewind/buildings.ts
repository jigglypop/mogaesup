import { smaller, larger } from './fixed';
import type { CustomWorldSceneInput } from 'thousand/eye';
import { buildings, type BuildingPiece } from './buildingLayout';

export const buildingWGSL = `
@group(0) @binding(12) var<storage, read> buildingData: array<i32>;
fn buildingId(inst: u32, p: vec3<i32>) -> u32 {
  if (inst == 0u || inst > u32(buildingData[0])) { return 0u; }
  let address = buildingData[inst];
  if (address <= 0) { return u32(-address); }
  let r = u32(address);
  let origin = vec3<i32>(buildingData[r+1u], buildingData[r+2u], buildingData[r+3u]);
  let size = vec3<i32>(buildingData[r+4u], buildingData[r+5u], buildingData[r+6u]);
  let cell = (p - origin) >> vec3<u32>(6u);
  if (any(cell < vec3<i32>(0)) || any(cell >= size)) { return 0u; }
  let bit = u32((cell.z * size.y + cell.y) * size.x + cell.x);
  let base = u32(buildingData[r+7u]);
  let word = u32(buildingData[base + (bit >> 5u)]);
  return select(0u, u32(buildingData[r]), ((word >> (bit & 31u)) & 1u) != 0u);
}
`;

// The original house shares Morton chunks with garden objects. Use sparse
// occupancy of tagged source rows, never the footprint of the whole island.
// A 1/16 m cell with a small ray-hit tolerance keeps roof seams contiguous.
function raster(scene: CustomWorldSceneInput, piece: BuildingPiece) {
  const p = scene.instances[piece.slot]!;
  const { allTriWords: t, blases } = scene.blasBuffers;
  const start = blases[p.blasId]!.triOffset;
  const lo = Int32Array.of(2147483647,2147483647,2147483647);
  const hi = Int32Array.of(-2147483647,-2147483647,-2147483647);
  const boxes = new Int32Array(piece.rows.length * 6);
  for (let i = 0; i < piece.rows.length; i++) {
    const offset = (start + piece.rows[i]!) * 20;
    for (let axis = 0; axis < 3; axis++) {
      const j = offset + axis;
      const a = (smaller(t[j]!,t[j + 4]!,t[j + 8]!) - 8) >> 6;
      const b = (larger(t[j]!,t[j + 4]!,t[j + 8]!) + 8) >> 6;
      lo[axis] = smaller(lo[axis]!,a);
      hi[axis] = larger(hi[axis]!,b);
      boxes[i * 6 + axis] = a;
      boxes[i * 6 + 3 + axis] = b;
    }
  }
  const nx = hi[0]! - lo[0]! + 1, ny = hi[1]! - lo[1]! + 1, nz = hi[2]! - lo[2]! + 1;
  const bits = new Int32Array((nx * ny * nz + 31) >>> 5);
  for (let i = 0; i < boxes.length; i += 6) {
    const x0 = boxes[i]! - lo[0]!, x1 = boxes[i + 3]! - lo[0]!;
    for (let z = boxes[i + 2]!; z <= boxes[i + 5]!; z++) {
      for (let y = boxes[i + 1]!; y <= boxes[i + 4]!; y++) {
        const row = ((z - lo[2]!) * ny + y - lo[1]!) * nx;
        const first = row + x0, last = row + x1;
        for (let w = first >>> 5; w <= last >>> 5; w++) {
          const left = w === first >>> 5 ? -1 << (first & 31) : -1;
          const right = w === last >>> 5 ? -1 >>> (31 - (last & 31)) : -1;
          bits[w] = bits[w]! | (left & right);
        }
      }
    }
  }
  return { bits, nx, ny, nz, lo };
}

/** Stable instance ID -> occupied cells of the authored house within that instance.
 * The same neighbour template reuses a single volume regardless of placement. */
export function buildingWords(scene: CustomWorldSceneInput, idFor: (id: string) => number) {
  const groups = buildings.get(scene) ?? [];
  let max = 0, count = 0;
  for (const g of groups) for (const piece of g.pieces) {
    max = larger(max,scene.instances[piece.slot]!.instanceId);
    count++;
  }
  const records = new Int32Array(1 + max + 8 * count);
  records[0] = max;
  const volumes = new Map<Int32Array, ReturnType<typeof raster> & { base: number }>();
  let length = records.length, offset = max + 1;
  for (const g of groups) {
    const id = idFor(g.id);
    for (const piece of g.pieces) {
      const p = scene.instances[piece.slot]!;
      if (!piece.rows.length || piece.rows.length === scene.blasBuffers.blases[p.blasId]!.triCount) {
        records[p.instanceId] = -id;
        continue;
      }
      let volume = volumes.get(piece.rows);
      if (!volume) {
        volume = { ...raster(scene,piece), base: length };
        volumes.set(piece.rows,volume);
        length += volume.bits.length;
      }
      const { lo, nx, ny, nz, base } = volume;
      records[p.instanceId] = offset;
      records.set([id, p.tx + (lo[0]! << 6), p.ty + (lo[1]! << 6), p.tz + (lo[2]! << 6), nx,ny,nz,base],offset);
      offset += 8;
    }
  }
  const data = new Int32Array(length);
  data.set(records);
  for (const { bits, base } of Array.from(volumes.values()).sort((a,b)=>a.base-b.base)) data.set(bits,base);
  return data;
}
