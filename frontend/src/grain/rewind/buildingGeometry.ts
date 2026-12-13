import { div, larger, smaller } from './fixed';
import { INST_FLAG_DYNAMIC, packCustomBlasBuffers, type CustomWorldSceneInput, type PackedMortonBlas } from 'thousand/eye';
import { buildMeshletsForInstances } from '../../saju/scene/mogaesupWorldScene';
import { buildings, type BuildingGroup } from './buildingLayout';

// Keep the exact integer rows encoded by the source compiler, including every
// packed normal, material and tint. The packed BLAS uses preorder escape indices.
type Mesh = PackedMortonBlas;

function packed(nodes: Int32Array, triangles: Int32Array): Mesh {
  return { nodeWords: nodes, triWords: triangles, nodeCount: nodes.length >> 3, triCount: div(triangles.length,20),
    buildTimeMs: 0, localAabb: { minX:nodes[0]!, minY:nodes[1]!, minZ:nodes[2]!,
      maxX:nodes[4]!, maxY:nodes[5]!, maxZ:nodes[6]! } };
}

function subset(mesh: Mesh, mask: Uint8Array, value: number) {
  const { nodeWords: src, nodeCount: n, triWords: rows } = mesh;
  const prefix = new Int32Array(n + 1);
  let count = 0;
  // Reverse order lets an interior node check its entire subtree in O(1).
  for (let i = n - 1; i >= 0; i--) {
    const j = i * 8, prim = src[j + 7]!;
    const include = prim >= 0 ? mask[prim] === value : prefix[i + 1]! !== prefix[src[j + 3]!]!;
    if (include && prim >= 0) count++;
    prefix[i] = prefix[i + 1]! + (include ? 1 : 0);
  }
  if (!count) return undefined;
  if (count === mesh.triCount) return mesh;
  const nodes = new Int32Array(prefix[0]! * 8), tris = new Int32Array(count * 20);
  let t = count;
  for (let i = n - 1; i >= 0; i--) {
    if (prefix[i] === prefix[i + 1]) continue;
    const from = i * 8, to = (prefix[0]! - prefix[i]!) * 8, prim = src[from + 7]!;
    const end = prefix[0]! - prefix[src[from + 3]!]!;
    if (prim >= 0) {
      for (let k = 0; k < 8; k++) nodes[to + k] = src[from + k]!;
      nodes[to + 7] = --t;
      for (let k = 0; k < 20; k++) tris[t * 20 + k] = rows[prim * 20 + k]!;
    } else {
      nodes[to + 7] = -1;
      mergeBounds(nodes,to,end);
    }
    nodes[to + 3] = end;
  }
  return packed(nodes,tris);
}

function mergeBounds(nodes: Int32Array, to: number, end: number) {
  for (let a = 0; a < 3; a++) {
    let low = 2147483647, high = -2147483648;
    for (let c = to + 8; c < end * 8; c = nodes[c + 3]! * 8) {
      low = smaller(low,nodes[c + a]!);
      high = larger(high,nodes[c + a + 4]!);
    }
    nodes[to + a] = low;
    nodes[to + a + 4] = high;
  }
}

function join(chunks: Mesh[]) {
  if (!chunks.length) return packed(Int32Array.of(0,0,0,1,0,0,0,-1),new Int32Array());
  if (chunks.length === 1) return chunks[0]!;
  const nodes = new Int32Array(8 + chunks.reduce((n,m) => n + m.nodeWords.length,0));
  const tris = new Int32Array(chunks.reduce((n,m) => n + m.triWords.length,0));
  let head = 1, row = 0;
  for (const m of chunks) {
    nodes.set(m.nodeWords,head * 8);
    tris.set(m.triWords,row * 20);
    for (let i = head * 8; i < (head + m.nodeCount) * 8; i += 8) {
      nodes[i + 3] = nodes[i + 3]! + head;
      if (nodes[i + 7]! >= 0) nodes[i + 7] = nodes[i + 7]! + row;
    }
    head += m.nodeCount;
    row += m.triCount;
  }
  nodes[3] = head;
  nodes[7] = -1;
  mergeBounds(nodes,0,head);
  return packed(nodes,tris);
}

/** Performed once on first edit, never on initial load or on each scrub tick.
 * A house takes the first slot of its original mixed chunks. Its garden joins
 * another chunk with the exact same transform. All descriptors retain their
 * index, instance ID and pose. Neighbours continue to share template BLASes. */
export function separateBuildings(scene: CustomWorldSceneInput) {
  const all = buildings.get(scene);
  if (!all?.length) return scene;
  const { blases, allNodeWords, allTriWords } = scene.blasBuffers;
  const meshes = blases.map(b => packed(
    allNodeWords.subarray(b.nodeOffset * 8,(b.nodeOffset + b.nodeCount) * 8),
    allTriWords.subarray(b.triOffset * 20,(b.triOffset + b.triCount) * 20),
  ));
  const instances = scene.instances.slice();
  const isolated: BuildingGroup[] = [];
  const seen = new Set<number>();
  for (const group of all) {
    const { pieces, garden } = group;
    const primary = pieces[0]!.slot;
    const key = instances[primary]!.blasId;
    if (!seen.has(key)) {
      const main: Mesh[] = [], displaced: Mesh[] = [];
      for (const piece of pieces) {
        const { blasId } = instances[piece.slot]!;
        const m = meshes[blasId]!;
        const mask = new Uint8Array(m.triCount);
        for (const row of piece.rows) mask[row] = 1;
        main.push(subset(m,mask,1)!);
        const other = subset(m,mask,0);
        if (piece.slot === primary) {
          if (other) displaced.push(other);
        } else {
          meshes[blasId] = other ?? join([]);
        }
      }
      if (displaced.length) {
        const target = instances[garden];
        if (!target) throw new Error('Missing parallel garden slot');
        const m = meshes[target.blasId]!;
        if (m.triCount) displaced.unshift(m);
        meshes[target.blasId] = join(displaced);
      }
      meshes[key] = join(main);
      seen.add(key);
    }
    const actor = instances[primary]!;
    instances[primary] = { ...actor, matId:-1, flags:actor.flags | INST_FLAG_DYNAMIC };
    if (garden >= 0) instances[garden] = { ...instances[garden]!, matId:-1 };
    isolated.push({ ...group, pieces:[{ slot:primary, rows:EMPTY }] });
  }
  const blasBuffers = packCustomBlasBuffers(meshes);
  const active = { ...scene, blasBuffers, instances, ...buildMeshletsForInstances(blasBuffers.blases,instances) };
  buildings.set(active,isolated);
  return active;
}

const EMPTY = new Int32Array();
