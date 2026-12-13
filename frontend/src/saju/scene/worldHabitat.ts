import { gearAtan2, gearCos, gearHypot, gearSin, gearSqrt } from 'thousand/gear';
import {
  UNIT_Q14,
  buildMortonBlas,
  buildPineTreeTris,
  buildBoulderTris,
  cpuTrisToFixedMesh,
  type PackedMortonBlas,
} from 'thousand/eye';

import type { DecorItem, Terrain, TerrainBlock, TerrainCell } from '../../api/types';
import type { BuiltSprigs } from './build';
import { CARE_YARD, CHRISTMAS_REACH, type Estate, type Placement } from './estate/layout';
import { EstateSite } from './estate/site';
import { WATER_LEVEL } from './waterLevel';
import { hash, noise2, rng } from './noise';
import { WATER_ZONE } from './petIslandEnv';
import { meadowTuft } from './nativeFoliage';
import { ISLANDS, shoreAt } from './terrain';

export type HabitatForm = 'pine' | 'fir' | 'grass' | 'rock';
export type HabitatInstance = {
  form: HabitatForm;
  cut?: 'lawn' | 'edge';
  x: number;
  y: number;
  z: number;
  yaw: number;
  scale: number;
};

export function worldConifer(p: Placement): boolean {
  return p.kind === 'tree' && (p.tree?.species === 'pine' || p.tree?.species === 'fir' || p.tree?.species === 'cypress');
}

// The pet's pond uses the same continuous bank and submerged bed as the stream.
// Keep the caller's layout immutable because other renderers reuse its cached data.
export function withWadingCove(estate: Estate): Estate {
  const { x, z, radius } = WATER_ZONE;
  const pond = { x, z, rx: radius, rz: radius };
  return {
    ...estate,
    ponds: [...estate.ponds, pond],
    placements: estate.placements.filter((p) => {
      if (p.by !== 'estate' || !['tree', 'bush', 'wildflowers', 'ferns', 'rocks'].includes(p.kind)) return true;
      return gearHypot(p.at[0] - x, p.at[1] - z) >= radius * 1.3;
    }),
  };
}

export function useWorldTrees(terrain: Terrain): boolean {
  // Preserve the snowy firs and desert flora supplied by terrainPlant.
  return terrain !== 'snow' && terrain !== 'desert';
}

const TAU = 2 * Math.PI;

/** Retain the real garden's stone locations before decorative sprigs are
 * thinned. Vary their sizes in broad groups with one local rock shelf per
 * cove. Leave bridge approaches and ornamental pond stones alone. */
export function neighbourBank(sprigs: readonly BuiltSprigs[]): HabitatInstance[] {
  const result: HabitatInstance[] = [];
  for (const { kind, count, matrices } of sprigs) {
    if (kind !== 'rock' && kind !== 'pebble') continue;
    for (let i = 0; i < count; i++) {
      const offset = i * 16;
      const x = matrices[offset + 12]!, y = matrices[offset + 13]!, z = matrices[offset + 14]!;
      const a = gearAtan2(z, x);
      const r = gearHypot(x, z);
      if (Math.abs(r - shoreAt(ISLANDS.neighbour, a)) > 0.8 || y > 0.06) continue;
      const yaw = gearAtan2(matrices[offset + 8]!, matrices[offset + 10]!);
      const ledge = noise2(x * 0.25, z * 0.25, 5);
      const scale = (kind === 'rock' ? 0.78 : 0.41) * (0.57 + ledge * 0.88);
      const delta = a - Math.round(a * 8 / TAU) * TAU / 8;
      if (r * Math.abs(gearSin(delta)) < 0.86 + scale) continue;
      result.push({ form: 'rock', x, y: y - scale * 0.37, z, scale, yaw });
    }
  }
  return result;
}

/** The same island-local clearance applies both at construction and after a decoration moves. */
export function coveredByDecor(x: number, z: number, radius: number, items: readonly DecorItem[]): boolean {
  for (const item of items) {
    const reach = Math.max(0.55, item.scale ?? 1) + radius;
    if ((x - item.x) ** 2 + (z - item.z) ** 2 <= reach ** 2) return true;
  }
  return false;
}

// Keep alternative planting sites with the compiled estate. Decorations
// can move independently of the cached terrain and its bridge approaches.
export function mapleSites(estate: Estate, tiles: readonly TerrainCell[], blocks: readonly TerrainBlock[]) {
  const site = new EstateSite(estate);
  const { at: [hx, hz], footprint: f } = estate.house;
  const result: [number, number, number][] = [];
  for (const [x, z] of [[10.5, 3], [11, 4], [-9.5, 5], [-6, 23], [10.5, 26.5], [-8, 3.5], [13, -3], [-12, -3]] as const) {
    const near = (a: number, b: number, r: number) => (x-a)**2 + (z-b)**2 < r*r;
    if (x > hx - f.left - 3 && x < hx + f.right + 3 && z > hz - f.back - 3 && z < hz + f.front + 3) continue;
    const y = site.height(x, z);
    if (y < -.002 || site.shore(x, z) < 2 || site.pond(x,z) > -2 || site.streamAt(x,z) > -2 ||
        site.sand(x,z) > .15 || site.path(x,z).share || near(...estate.tree, CHRISTMAS_REACH + 2) ||
        estate.landings.some(p => near(...p.foot, 4)) || estate.decor.some(p => near(...p.at, p.reach + 1)) ||
        estate.placements.some(p => near(...p.at, p.reach + (p.tree ? 1.5 : 1))) ||
        estate.bare.some(p => near(p.x, p.z, Math.max(p.rx, p.rz) + 1)) ||
        tiles.some(p => near(p.x + .5, p.z + .5, 1.5)) || blocks.some(p => near(p.x + .5, p.z + .5, 2))) continue;
    result.push([x, y, z]);
  }
  return result;
}

export function worldHabitat(
  estate: Estate,
  terrain: Terrain,
  tiles: readonly TerrainCell[],
  blocks: readonly TerrainBlock[],
  items: readonly DecorItem[],
): HabitatInstance[] {
  const site = new EstateSite(estate);
  const coast = estate.coast;
  const habitat: HabitatInstance[] = [];
  const reserved: [number, number, number][] = [
    [...CARE_YARD, 1.3],
    [WATER_ZONE.x, WATER_ZONE.z, WATER_ZONE.radius + 0.2],
    [...estate.tree, CHRISTMAS_REACH],
    [...estate.guardian.at, estate.guardian.reach],
  ];
  for (const slot of estate.decor) reserved.push([...slot.at, slot.reach]);
  for (const landing of estate.landings) reserved.push([...landing.foot, 1.6]);
  for (const p of estate.placements) {
    const timber = p.kind === 'tree' || p.kind === 'fruitTree';
    reserved.push([...p.at, timber ? 0.22 : Math.max(p.reach, 0.24)]);
    if (!p.tree || !useWorldTrees(terrain) || !worldConifer(p)) continue;
    const [x, z] = p.at;
    const pine = p.tree.species === 'pine';
    habitat.push({
      form: pine ? 'pine' : 'fir', x, y: site.height(x, z), z,
      yaw: rng(p.seed)() * TAU, scale: p.tree.height / 4.36,
    });
  }

  const painted = new Set<string>();
  for (const c of tiles) painted.add(c.x + ',' + c.z);
  for (const c of blocks) painted.add(c.x + ',' + c.z);
  const { at: [hx, hz], footprint: foot } = estate.house;
  function clear(x: number, z: number, r: number): boolean {
    if (coveredByDecor(x, z, r, items)) return false;
    if (x >= hx - foot.left - r && x <= hx + foot.right + r &&
        z >= hz - foot.back - r && z <= hz + foot.front + r) return false;
    for (const b of estate.bare) {
      if (((x - b.x) / (r + b.rx)) ** 2 + ((z - b.z) / (r + b.rz)) ** 2 <= 1) return false;
    }
    for (const [ox, oz, reach] of reserved) {
      if ((x - ox) ** 2 + (z - oz) ** 2 <= (reach + r) ** 2) return false;
    }
    if (painted.size > 0) {
      for (let i = Math.floor(x - r); i <= Math.floor(x + r); i++) {
        for (let j = Math.floor(z - r); j <= Math.floor(z + r); j++) {
          if (painted.has(i + ',' + j)) return false;
        }
      }
    }
    return site.path(x, z).share === 0 && site.path(x - r, z).share === 0 && site.path(x + r, z).share === 0 &&
      site.path(x, z - r).share === 0 && site.path(x, z + r).share === 0;
  }

  // Follow the actual waterline and preserve the beach, docks and stream mouth.
  const wet = rng(estate.seed ^ 0x79cad);
  const arcs = Math.ceil(coast.farthest * TAU / 1.6);
  // Eroded headlands extend the planted shore into the sea. Each rock is
  // anchored to the sloping floor beneath it, including the submerged toe.
  const ledge = rng(estate.seed ^ 0xd47af);
  for (const { bearing, half, kind } of coast.features) {
    if (kind !== 'point') continue;
    const skew = ledge() - 0.5;
    for (let i = 0; i < 11; i++) {
      const t = i / 10;
      const angle = bearing + (t * skew + (ledge() - 0.5) * (1.5 - t)) * half;
      const scale = (1.85 - 0.62 * t) * (0.74 + 0.57 * ledge());
      const [x, z] = coast.at(angle, 0.24 - t * 2.7);
      const yaw = bearing + ledge() * 2;
      if (!clear(x, z, scale)) continue;
      habitat.push({ form: 'rock', x, y: site.height(x, z) - scale * 0.12, z, scale, yaw });
    }
  }
  for (let i = 0; i < arcs; i++) {
    const bearing = ((i + wet()) * TAU) / arcs;
    const point = coast.share(bearing, 'point');
    const patch = noise2(gearCos(bearing) * 8, gearSin(bearing) * 8, estate.seed);
    if (patch + point * 0.52 < 0.40) continue;
    const count = 3 + Math.floor(4 * patch + 2 * point);
    const reach = 0.43 + (patch - 0.38) * 0.65 + 0.65 * point;
    for (let n = 0; n < count; n++) {
      const a = bearing + (n ? (wet() - 0.5) * 0.073 : 0);
      if (coast.share(a, 'beach') > 0 || coast.share(a, 'mouth') > 0 || coast.share(a, 'harbour') > 0) continue;
      const scale = reach * (n === 0 ? 1 : 0.26 + wet() * 0.45);
      const back = n === 0 ? 0.06 : 0.62 - wet() * 1.12;
      const [x, z] = coast.at(a, back);
      const y = site.height(x, z);
      if (y + scale < WATER_LEVEL - 0.25 || !clear(x, z, scale)) continue;
      habitat.push({ form: 'rock', x, y: y - 0.13 * scale, z, scale, yaw: a + (wet() - 0.5) * 1.6 });
    }
  }

  if (terrain !== 'default' && terrain !== 'moss') return habitat;
  function tuft(x: number, z: number, scale: number, yaw: number, field = false): boolean {
    // Keep the porch and approach open without moving the shore stones.
    const porch = 1.15 + .7 * scale;
    if (x >= hx-foot.left-porch && x <= hx+foot.right+porch &&
        z >= hz-foot.back-porch && z <= hz+foot.front+porch+.65) return false;
    if (!field && hash(Math.round(x*32), Math.round(z*32), estate.seed + 7) < .27) return false;
    const y = site.height(x, z);
    if (y < -0.06 || site.sand(x, z) > 0.03 || site.pond(x, z) > -0.38 || !clear(x, z, scale * 0.7)) return false;
    const r = scale * .61;
    const rim = scale * .73 + .43;
    for (let k = 0; k < 8; k++) {
      if (site.path(x + rim * gearCos(k * TAU / 8), z + rim * gearSin(k * TAU / 8)).share > 0) return false;
    }
    if (site.strand(x-r, z) || site.strand(x+r, z) || site.strand(x, z-r) || site.strand(x, z+r)) return false;
    if (field || site.shore(x,z) < 1.5 || site.pond(x,z) > -1.8) {
      // The larger patches sit on dry, level ground. Sample the diagonal
      // gaps of the path test too, so a bend cannot cut through the roots.
      for (let k = 0; k < 8; k++) {
        const px = x + r * gearCos(k * TAU / 8), pz = z + r * gearSin(k * TAU / 8);
        if (site.height(px,pz) < (field ? -.045 : -.155) || site.sand(px,pz) > .03 ||
            (k % 2 && site.path(px,pz).share > 0)) return false;
      }
    }
    // Cut the inner lawn lower and feather it into the taller field.
    // Preserve root extent, coverage and density independently of blade height.
    const distance = gearHypot(x - estate.house.at[0], z - estate.house.at[1]);
    const verge = distance + 4 * noise2(x*.19,z*.19,estate.seed) - 2;
    const cut = verge < 11 ? 'lawn' : verge < 17 || !field ? 'edge' : undefined;
    habitat.push({ form: 'grass', x, y, z, scale, yaw, cut });
    return true;
  }

  // The bank varies in width. Anchor tussocks just inland of the local crest.
  const bank = rng(estate.seed ^ 0x87eaa);
  for (let i = 0; i < arcs; i++) {
    const a = ((i + bank()) * TAU) / arcs;
    if (coast.share(a, 'beach') > 0 || coast.share(a, 'harbour') > 0) continue;
    const [x0, z0] = coast.at(a, coast.bank(a).lawn + 0.12 + bank() * 0.7);
    const density = noise2(x0 * 0.31, z0 * 0.31, estate.seed);
    if (density < 0.35) continue;
    const count = Math.round(3 + density * 7);
    for (let j = 0; j < count; j++) {
      const yaw = bank() * TAU;
      const offset = bank() * 1.1;
      tuft(x0 + gearCos(yaw) * offset, z0 + gearSin(yaw) * offset, 0.43 + bank() * 0.38, yaw);
    }
  }

  const growth = rng(estate.seed ^ 0xa125b);
  const edge = Math.ceil(coast.farthest);
  for (let row = -edge; row < edge; row += 1.12) {
    for (let col = -edge; col < edge; col += 1.12) {
      const x0 = col + growth() * 1.12;
      const z0 = row + growth() * 1.12;
      if (site.shore(x0, z0) < 0.45) continue;
      const nearWater = site.streamAt(x0, z0) > -1.8 || site.shore(x0, z0) < 2.7;
      const density = noise2(x0 * 0.28, z0 * 0.28, estate.seed)
        + (nearWater ? 0.24 : 0) + (z0 < hz - 5 ? 0.08 : 0);
      if (density < 0.56) continue;
      const count = Math.min(6, 2 + Math.floor(10 * (density - 0.56)));
      for (let j = 0; j < count; j++) {
        const a = growth() * TAU;
        const offset = gearSqrt(growth()) * 0.93;
        const x = x0 + offset * gearCos(a);
        const z = z0 + offset * gearSin(a);
        const scale = (0.39 + growth() * 0.44) * Math.min(1.2, density + 0.24);
        tuft(x, z, scale, a);
      }
    }
  }
  // Small drifts follow the moisture patches in the moss. Stagger the
  // centres and leave irregular openings where warm soil shows through.
  const meadow = rng(estate.seed ^ 0x873cf);
  const pitch = 1.13, step = pitch * .8660254;
  for (let row = 0; row * step < 2 * edge; row++) {
    for (let col = -edge; col < edge; col += pitch) {
      const x = col + pitch * ((row & 1) * .5 + (meadow() - .5) * .61);
      const z = row * step - edge + (meadow() - .5) * .58;
      const scale = 1.02 + .34 * noise2(x * .29, z * .29, estate.seed) + meadow() * .13;
      const yaw = meadow() * TAU;
      if (site.shore(x, z) < .76 || noise2(x*.38, z*.38, estate.seed+3) < .25) continue;
      // Let the meadow taper down into low tufts along fences and paths.
      if (!tuft(x, z, scale, yaw, true)) tuft(x, z, scale * .63, yaw, true);
    }
  }
  return habitat;
}

// Fold each original diamond along a shared, arched spine. Both halves
// meet at the same position, normal and transmission value. Gaps belong
// between boughs, not between slivers cut out of a single frond.
function coniferSprays(branches: number, fronds: number): ReturnType<typeof buildPineTreeTris> {
  const source = buildPineTreeTris(branches, fronds);
  const output: typeof source = [];
  type Point = (typeof source)[number]['v0'];
  const unit = (x: number, y: number, z: number): Point => {
    const k = UNIT_Q14 / (gearHypot(x, y, z) || 1);
    return [Math.round(x * k), Math.round(y * k), Math.round(z * k)];
  };
  for (const face of source) {
    if (face.matId !== 2 || !face.uv0Q12 || !face.uv1Q12 || !face.uv2Q12 || !face.vn0Q14 || !face.vn1Q14 || !face.vn2Q14) {
      output.push(face);
      continue;
    }
    const left = face.vn1Q14[1] === UNIT_Q14;
    const [x, y, z] = face.v0;
    const root: Point = [x, y - 52, z];
    const tip = left ? face.v2 : face.v1;
    const side = left ? face.v1 : face.v2;
    const tipUv = left ? face.uv2Q12 : face.uv1Q12;
    const sideUv = left ? face.uv1Q12 : face.uv2Q12;
    // Both halves derive age and droop from the same attachment. Older
    // outer fronds hang lower and overlap the next whorl down the branch.
    const mature = hash(x, z, y);
    const fir = branches > 19;
    const droop = Math.round(mature * (fir ? 215 : 128));
    const end: Point = [tip[0], tip[1] - droop, tip[2]];
    const ridge: Point = [
      Math.round((root[0] + end[0]) / 2),
      Math.round((root[1] + end[1]) / 2 + 64 + 64 * mature),
      Math.round((root[2] + end[2]) / 2),
    ];
    const spread = (fir ? .69 : .83) + hash(side[0], side[2], y) * .29;
    const edge: Point = [
      Math.round(ridge[0] + (side[0] - ridge[0]) * spread),
      Math.round(side[1] - droop * .59 - 18),
      Math.round(ridge[2] + (side[2] - ridge[2]) * spread),
    ];
    const [nx, ny, nz] = face.vn0Q14;
    const tangent = left ? .56 : -.56;
    const shade = (v: number) => Math.round(v * (1 - mature * .16));
    const spine = { p: ridge, n: unit(nx, ny + UNIT_Q14, nz),
      uv: [2048, shade((face.uv0Q12[1] + tipUv[1]) / 2)] as const };
    const base = { p: root, n: face.vn0Q14, uv: [2048, shade(face.uv0Q12[1])] as const };
    const rim = { p: edge, n: unit(nx * .5 - nz * tangent, UNIT_Q14, nz * .5 + nx * tangent),
      uv: [left ? 0 : 4096, shade(sideUv[1])] as const };
    const bud = { p: end, n: face.vn0Q14, uv: [2048, shade(tipUv[1])] as const };
    const a = left ? rim : bud;
    const b = left ? bud : rim;
    type Vertex = { p: Point; n: Point; uv: readonly [number, number] };
    const add = (p: Vertex, q: Vertex, r: Vertex) => {
      const [x, y, z] = p.p;
      const ax = q.p[0] - x, ay = q.p[1] - y, az = q.p[2] - z;
      const bx = r.p[0] - x, by = r.p[1] - y, bz = r.p[2] - z;
      const normalQ14 = unit(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx);
      output.push({ ...face, v0: p.p, v1: q.p, v2: r.p, normalQ14,
        vn0Q14: p.n, vn1Q14: q.n, vn2Q14: r.n, uv0Q12: p.uv, uv1Q12: q.uv, uv2Q12: r.uv });
    };
    add(base, left ? a : spine, left ? spine : b);
    add(spine, a, b);
  }
  return output;
}

type HabitatModel = HabitatForm | 'slab' | 'stack' | 'lawn' | 'edge';

export function habitatModel(plant: HabitatInstance): HabitatModel {
  if (plant.form === 'grass' && plant.cut) return plant.cut;
  if (plant.form !== 'rock') return plant.form;
  const wear = hash(Math.round(plant.x * 16), Math.round(plant.z * 16), 53);
  return wear < 0.35 ? 'slab' : wear > 0.73 ? 'stack' : 'rock';
}

let habitatBlases: Record<HabitatModel, PackedMortonBlas> | undefined;

export function getHabitatBlases(): Record<HabitatModel, PackedMortonBlas> {
  if (habitatBlases) return habitatBlases;
  const build = (name: HabitatModel, tris: ReturnType<typeof buildPineTreeTris>, sx = 1, sy = 1, sz = 1) => {
    const mesh = cpuTrisToFixedMesh(name, tris);
    if (sx === 1 && sy === 1 && sz === 1) return buildMortonBlas(mesh, (id) => id);
    for (let i = 0; i < mesh.posI32.length; i += 3) {
      mesh.posI32[i] = Math.round(mesh.posI32[i]! * sx);
      mesh.posI32[i + 1] = Math.round(mesh.posI32[i + 1]! * sy);
      mesh.posI32[i + 2] = Math.round(mesh.posI32[i + 2]! * sz);
    }
    // Transform normals by the inverse transpose before renormalization.
    for (const normals of [mesh.faceNormQ14, mesh.vertNormQ14]) {
      for (let i = 0; i < normals.length; i += 3) {
        const x = normals[i]! / sx, y = normals[i + 1]! / sy, z = normals[i + 2]! / sz;
        const k = UNIT_Q14 / (gearHypot(x, y, z) || 1);
        normals[i] = Math.round(x * k);
        normals[i + 1] = Math.round(y * k);
        normals[i + 2] = Math.round(z * k);
      }
    }
    const a = mesh.localAabb;
    return buildMortonBlas({ ...mesh, localAabb: {
      minX: Math.floor(a.minX * sx), maxX: Math.ceil(a.maxX * sx),
      minY: Math.floor(a.minY * sy), maxY: Math.ceil(a.maxY * sy),
      minZ: Math.floor(a.minZ * sz), maxZ: Math.ceil(a.maxZ * sz),
    } }, (id) => id);
  };
  habitatBlases = {
    pine: build('pine', coniferSprays(19, 8)),
    fir: build('fir', coniferSprays(26, 9), 0.62, 1, 0.62),
    rock: build('rock', buildBoulderTris(16, 10)),
    slab: build('slab', buildBoulderTris(12, 8), 1, 0.51, 0.81),
    stack: build('stack', buildBoulderTris(9, 7), 0.69, 1.08, 0.90),
    grass: build('grass', meadowTuft(), 1, .84, 1),
    edge: build('edge', meadowTuft(1), 1, .62, 1),
    lawn: build('lawn', meadowTuft(2), 1, .39, 1),
  };
  return habitatBlases;
}
