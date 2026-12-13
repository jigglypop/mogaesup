/**
 * Native 0-Float `ce-optics` World Scene Compiler for Real `mogaesup` Islands (`mogaesupWorldScene.ts`).
 *
 * Converts the authentic `mogaesup` island geometry (`HomeEstate`, `buildHouse`, `buildHome`, `buildLot`,
 * `buildHarbor`, `treeBuild`, `giftsBuild`, `buildFlagIsland`, compatibility `bridges`, `surfCamp`,
 * `BeachBoat`, `CareGarden` pet, and `Guardian` dog) directly into spatially chunked
 * 30-bit Morton BLAS/TLAS buffers for `CeOpticsWorldEngine` (`0-Float` WGSL, ZERO `three/webgpu`,
 * ZERO `@react-three/fiber`!).
 */

import { gearAtan, gearAtan2, gearCos, gearHypot, gearSin, gearSqrt } from 'thousand/gear';
import { Color } from 'thousand/three';
import type { BufferGeometry } from 'thousand/three';

import type { DecorFlag, DecorItem, Terrain, TerrainBlock, TerrainCell } from '../../api/types';
import {
  INST_FLAG_DYNAMIC,
  INST_FLAG_INST_COLOR,
  INST_FLAG_ROTATED,
  INST_FLAG_SCALED,
  buildMortonBlas,
  buildMortonBlasFromVertexColored,
  compactStaticBlas,
  packCustomBlasBuffers,
  packLinearRgbToSrgb8,
  packNorm10,
  releaseBvhScratch,
  type PackedMortonBlas,
  type TlasInstanceDesc,
} from 'thousand/eye';
import type { CustomWorldSceneInput } from 'thousand/eye';
import {
  ATLAS_HEADER_U32,
  GLTF_POS_Q10,
  createEmptyTextureAtlas,
  loadGltfUrl,
  type ParsedGltfAsset,
  type PackedTextureAtlas,
} from 'thousand/eye';
import { POS_SCALE, UNIT_Q14, type BlasEntry } from 'thousand/eye';
import type { ChristmasTree } from '../christmas';
import { bridgeSpan } from '../village';
import { drawBoatHull } from './boatHull';
import {
  Builder,
  setHeadlessBuildMode,
  type Build,
  type BuiltMesh,
  type BuiltSprigs,
  type Finishing,
  type SprigKind,
  type V3,
} from './build';
import { giftsBuild, treeBuild } from './christmasBuild';
import type { Coast } from './estate/coast';
import { estateParts } from './estate/draw';
import { CARE_YARD } from './estate/layout';
import { paintedGround } from './estate/painted';
import { raisedGround } from './estate/raised';
import { EstateSite } from './estate/site';
import { estateHomeOf, landingsOf, lawnOf, TERRAIN_GROUND } from './estateHome';
import {
  buildFlagIsland,
  buntingColors,
  buntingShape,
  clothColors,
  clothShape,
} from './flagIsland';
import { buildHarbor } from './harbor';
import { buildHome, buildHouse, buildLot, GUARDIAN_AT, HOUSE } from './homes';
import { WATER_LEVEL } from './waterLevel';
import { villageShoreField, villageShores } from './ocean/villageShore';
import { noise3, rng } from './noise';
import { drawWorldGableCourses } from './roofFeatures';
import { fillCrownInteriors } from './worldCrowns';
import { getHabitatBlases, habitatModel, useWorldTrees, withWadingCove, worldConifer, worldHabitat, type HabitatInstance } from './worldHabitat';
import { cruisePose, HOME_BEACH } from './surfBeach';
import { ISLANDS } from './terrain';
import type { StageBridge, StageHome } from './Stage';
import type { StageFlag } from './Flag';

export const WMAT_MOGAESUP_TERRAIN = 26;
export const WMAT_MOGAESUP_MATTE = 27;
export const WMAT_MOGAESUP_WOOD = 28;
export const WMAT_MOGAESUP_STONE = 29;
export const WMAT_MOGAESUP_FOLIAGE = 30;
export const WMAT_MOGAESUP_GLOW = 31;

/** Telephoto diorama vertical tan(fov/2) in Q14 (~26.5° vertical FOV — matches mogaesup hero island framing!). */
export const MOGAESUP_TAN_HALF_Y_Q14 = 3850;
/** Global lake surface height in Q10 metres (-0.30 m = WATER_LEVEL). */
export const MOGAESUP_OCEAN_Y_Q10 = Math.round(WATER_LEVEL * POS_SCALE);

const IDENTITY_ROT: readonly [number, number, number, number, number, number, number, number, number] = [
  UNIT_Q14, 0, 0,
  0, UNIT_Q14, 0,
  0, 0, UNIT_Q14,
];

export interface MogaesupPetInfo {
  readonly id: string;
  readonly name: string;
  readonly modelUrl: string;
  readonly pos?: readonly [number, number];
  readonly yaw?: number;
}

/** Animated replacements currently mounted over the native scene. */
export type ActorModels = { readonly tree: boolean; readonly care: boolean; readonly boat: boolean };

export interface MogaesupSceneInput {
  readonly actorModels?: ActorModels;
  readonly homes: readonly StageHome[];
  readonly bridges: readonly StageBridge[];
  readonly flag: StageFlag | null;
  readonly terrain?: Terrain;
  readonly tiles?: readonly TerrainCell[];
  readonly blocks?: readonly TerrainBlock[];
  readonly treeAt?: readonly [number, number] | null;
  readonly christmasTree?: ChristmasTree | null;
  readonly decorItems?: readonly DecorItem[];
  readonly decorFlags?: readonly DecorFlag[];
  readonly activePet?: MogaesupPetInfo | null;
  readonly guardianAway?: boolean;
}

/** Geometry only. Focus, UI state, private gift messages and live pet animation stay out of the upload key. */
export function worldSceneKey(input: MogaesupSceneInput): string {
  const { homes, bridges, flag, terrain, tiles, blocks, treeAt, christmasTree, decorItems, activePet, guardianAway, actorModels } = input;
  return JSON.stringify([
    homes.map(({ id, x, z, place, profile }, index) => [
      id, x, z, place, profile?.house, index === 0 ? profile?.reading : null,
      index === 0 ? profile?.guardian.dog : null,
    ]),
    bridges.map(({ from, to, colors }) => [from.id, from.x, from.z, to.id, to.x, to.z, colors]),
    flag && [flag.x, flag.z, flag.element], terrain ?? 'default', tiles ?? [], blocks ?? [], treeAt,
    actorModels?.tree ? null : christmasTree?.gifts.map(({ slot, wrap, color, opened }) => [slot, wrap, color, !!opened]) ?? null,
    decorItems?.map(({ id, kind, ref, x, z, turn, scale, color }) => [id, kind, ref, x, z, turn, scale, color]) ?? [],
    actorModels?.care ? null : activePet && [activePet.id, activePet.modelUrl, activePet.pos, activePet.yaw], Boolean(guardianAway),
    Boolean(actorModels?.care), Boolean(actorModels?.boat),
  ]);
}

export interface BuiltMogaesupScene {
  readonly scene: CustomWorldSceneInput;
  readonly petInstIdx: number;
  readonly petBasePos: [number, number, number];
  readonly guardianInstIdx: number;
  readonly guardianDogId: string | null;
  readonly guardianPos: [number, number, number];
  readonly guardianFacing: number;
  readonly activePetUrl: string | null;
  readonly blasList: PackedMortonBlas[];
  readonly instances: TlasInstanceDesc[];
  readonly stats: {
    readonly totalTris: number;
    readonly totalInstances: number;
    readonly buildMs: number;
  };
}

// ============================================================================
// Pure-Math Shared Procedural Sprig BLAS Library (Zero CPU Duplication — 100% GPU Instanced!)
// ============================================================================

const SPRIG_KINDS: readonly SprigKind[] = ['leaf', 'needle', 'bloom', 'frond', 'pad', 'puff', 'rock', 'pebble'];

function makeIcosahedronVertsAndFaces(): { verts: [number, number, number][]; faces: [number, number, number][] } {
  const t = (1 + gearSqrt(5)) / 2;
  const raw: [number, number, number][] = [
    [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0],
    [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
    [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1],
  ];
  const verts = raw.map(([x, y, z]): [number, number, number] => {
    const l = gearHypot(x, y, z);
    return [x / l, y / l, z / l];
  });
  const faces: [number, number, number][] = [
    [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
    [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
    [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
  ];
  return { verts, faces };
}

function buildPuffSprigBlas(
  seed: number,
  radius: number,
  stretch: readonly [number, number, number],
  lumpiness: number,
  matId: number,
  flattenBottom = false,
): PackedMortonBlas {
  const { verts, faces } = makeIcosahedronVertsAndFaces();
  const deformed: [number, number, number][] = verts.map(([vx, vy, vz]) => {
    const px = vx * radius;
    const py = vy * radius;
    const pz = vz * radius;
    const lump = 0.86 + noise3(px * 2.4 + seed, py * 2.4, pz * 2.4, seed) * lumpiness;
    const x = px * stretch[0] * lump;
    let y = py * lump;
    const z = pz * stretch[2] * lump;
    // Work in the unit stone's space first. Bed rocks sit 0.2 heights above
    // the soil. Upright garden pillars need their full lower half.
    if (flattenBottom && y < -0.22) y = -0.22 + (y + 0.22) * 0.2;
    return [x, y * stretch[1], z];
  });
  const triCount = faces.length;
  const pos = new Float32Array(triCount * 9);
  const norm = new Float32Array(triCount * 9);
  const vcol = new Uint32Array(triCount * 3);
  const mats = new Uint8Array(triCount);
  for (let f = 0; f < triCount; f += 1) {
    const [ia, ib, ic] = faces[f]!;
    const pts = [deformed[ia]!, deformed[ib]!, deformed[ic]!] as const;
    for (let k = 0; k < 3; k += 1) {
      const p = pts[k]!;
      const po = f * 9 + k * 3;
      pos[po] = p[0]; pos[po + 1] = p[1]; pos[po + 2] = p[2];
      // Transform a radial normal by the inverse transpose of the stone's scale.
      const stone = matId === WMAT_MOGAESUP_STONE;
      const nx = stone ? p[0] / (stretch[0] * stretch[0]) : p[0];
      const ny = stone ? p[1] / (stretch[1] * stretch[1]) : p[1];
      const nz = stone ? p[2] / (stretch[2] * stretch[2]) : p[2];
      const len = gearHypot(nx, ny, nz) || 1;
      norm[po] = nx / len; norm[po + 1] = ny / len; norm[po + 2] = nz / len;
      const shade = Math.min(255, Math.max(176, Math.round((0.84 + (p[1] / (radius * stretch[1]) + 1) * 0.13) * 256)));
      vcol[f * 3 + k] = shade;
    }
    mats[f] = matId;
  }
  return buildMortonBlasFromVertexColored(pos, norm, vcol, mats, triCount, true);
}

function buildLeafSpray(conifer: boolean): PackedMortonBlas {
  const random = rng(conifer ? 0x733f : 0x138b);
  // At village scale a whole sprig can be just a few pixels across. A
  // pair of overlapping whorls reads as foliage at that size, with the
  // individual folded blades still visible when zooming in.
  const blades = conifer ? 6 : 7;
  const count = blades * 2;
  const pos = new Float32Array(count * 4 * 9);
  const norm = new Float32Array(pos.length);
  const shade = new Uint32Array(count * 4 * 3);
  const materials = new Uint8Array(count * 4).fill(WMAT_MOGAESUP_FOLIAGE);
  let index = 0;
  for (let i = 0; i < count; i++) {
    const upper = i >= blades;
    const azimuth = ((i % blades) + (upper ? 0.5 : 0) + (random() - 0.5) * 0.24) * Math.PI * 2 / blades;
    const dx = gearCos(azimuth), dz = gearSin(azimuth);
    const reach = (upper ? 0.36 : 0.52) * (0.9 + random() * 0.19);
    const width = reach * (conifer ? 0.29 : 0.37);
    const y = upper ? 0.065 : -0.045;
    const rise = (upper ? 0.14 : -0.08) + (random() - 0.5) * 0.105;
    const tilt = conifer ? 0.72 : 1;
    const root: V3 = [0, y * 0.44, 0];
    const ridge: V3 = [dx * reach * 0.55, y + rise * 0.49 * tilt + width * 0.31, dz * reach * 0.55];
    const tip: V3 = [dx * reach, y + rise * tilt, dz * reach];
    const tint = (upper ? 1 : 0.91) + (random() - 0.5) * 0.09;
    for (const face of [-1, 1]) {
      const edge: V3 = [ridge[0] - dz * width * face, y + rise * 0.49 * tilt, ridge[2] + dx * width * face];
      // Opposite sides share identical normals on the ridge and consistent winding.
      const points = face < 0 ? [root, ridge, edge, edge, ridge, tip] : [root, edge, ridge, edge, tip, ridge];
      for (const point of points) {
        const fold = point === edge ? 0.28 * face : 0;
        const nx = -dz * fold - dx * rise;
        const nz = dx * fold - dz * rise;
        const length = gearHypot(nx, 1, nz);
        pos.set(point, index * 3);
        norm.set([nx / length, 1 / length, nz / length], index * 3);
        shade[index++] = Math.min(255, Math.round(tint * (point === root ? 194 : point === tip ? 249 : 226)));
      }
    }
  }
  return buildMortonBlasFromVertexColored(pos, norm, shade, materials, count * 4, true);
}

function buildBloomSprigBlas(): PackedMortonBlas {
  const petals = 6;
  const triCount = petals * 2;
  const pos = new Float32Array(triCount * 9);
  const norm = new Float32Array(triCount * 9);
  const vcol = new Uint32Array(triCount * 3);
  const mats = new Uint8Array(triCount);
  const heartRgb = (0x80000000 | (255 | (204 << 8) | (60 << 16))) >>> 0;
  let ti = 0;
  for (let i = 0; i < petals; i += 1) {
    const a0 = (i / petals) * Math.PI * 2;
    const a1 = ((i + 0.5) / petals) * Math.PI * 2;
    const a2 = ((i + 1) / petals) * Math.PI * 2;
    const tipX = gearCos(a1) * 0.52, tipY = 0.12, tipZ = gearSin(a1) * 0.52;
    const rX = gearCos(a2) * 0.24, rY = 0.06, rZ = gearSin(a2) * 0.24;
    const po = ti * 9;
    pos[po] = 0; pos[po + 1] = 0.03; pos[po + 2] = 0;
    pos[po + 3] = rX; pos[po + 4] = rY; pos[po + 5] = rZ;
    pos[po + 6] = tipX; pos[po + 7] = tipY; pos[po + 8] = tipZ;
    for (let k = 0; k < 3; k += 1) { norm[po + k * 3 + 1] = 1; vcol[ti * 3 + k] = i % 2 ? 255 : 235; }
    mats[ti] = WMAT_MOGAESUP_FOLIAGE;
    ti += 1;
    const po2 = ti * 9;
    pos[po2] = 0; pos[po2 + 1] = 0.075; pos[po2 + 2] = 0;
    pos[po2 + 3] = gearCos(a2) * 0.14; pos[po2 + 4] = 0.065; pos[po2 + 5] = gearSin(a2) * 0.14;
    pos[po2 + 6] = gearCos(a0) * 0.14; pos[po2 + 7] = 0.065; pos[po2 + 8] = gearSin(a0) * 0.14;
    for (let k = 0; k < 3; k += 1) { norm[po2 + k * 3 + 1] = 1; vcol[ti * 3 + k] = heartRgb; }
    mats[ti] = WMAT_MOGAESUP_FOLIAGE;
    ti += 1;
  }
  return buildMortonBlasFromVertexColored(pos, norm, vcol, mats, triCount, false);
}

function buildFrondSprigBlas(): PackedMortonBlas {
  const steps = 2;
  const triCount = steps * 2;
  const pos = new Float32Array(triCount * 9);
  const norm = new Float32Array(triCount * 9);
  const vcol = new Uint32Array(triCount * 3);
  const mats = new Uint8Array(triCount);
  const pt = (s: number) => {
    const t = s / steps;
    return { y: t * (1 - t * 0.28), z: t * t * 0.42, hw: 0.085 * (1 - t) + 0.014, sh: Math.round((0.78 + t * 0.28) * 256) };
  };
  let ti = 0;
  for (let s = 0; s < steps; s += 1) {
    const a = pt(s);
    const b = pt(s + 1);
    const tris: readonly [readonly [number, number, number, number], readonly [number, number, number, number], readonly [number, number, number, number]][] = [
      [[-a.hw, a.y, a.z, a.sh], [a.hw, a.y, a.z, a.sh], [b.hw, b.y, b.z, b.sh]],
      [[-a.hw, a.y, a.z, a.sh], [b.hw, b.y, b.z, b.sh], [-b.hw, b.y, b.z, b.sh]],
    ];
    for (const tri of tris) {
      const po = ti * 9;
      for (let k = 0; k < 3; k += 1) {
        pos[po + k * 3] = tri[k]![0];
        pos[po + k * 3 + 1] = tri[k]![1];
        pos[po + k * 3 + 2] = tri[k]![2];
        norm[po + k * 3] = 0; norm[po + k * 3 + 1] = 0.707; norm[po + k * 3 + 2] = 0.707;
        vcol[ti * 3 + k] = Math.min(255, tri[k]![3]);
      }
      mats[ti] = WMAT_MOGAESUP_FOLIAGE;
      ti += 1;
    }
  }
  return buildMortonBlasFromVertexColored(pos, norm, vcol, mats, triCount, false);
}

function buildPadSprigBlas(): PackedMortonBlas {
  const sides = 7;
  const triCount = sides - 1;
  const pos = new Float32Array(triCount * 9);
  const norm = new Float32Array(triCount * 9);
  const vcol = new Uint32Array(triCount * 3);
  const mats = new Uint8Array(triCount);
  for (let i = 0; i < triCount; i += 1) {
    const a = ((i + 0.5) / sides) * Math.PI * 2;
    const b = ((i + 1.5) / sides) * Math.PI * 2;
    const po = i * 9;
    pos[po] = 0; pos[po + 1] = 0.015; pos[po + 2] = 0;
    pos[po + 3] = gearCos(b) * 0.5; pos[po + 4] = 0.015; pos[po + 5] = gearSin(b) * 0.5;
    pos[po + 6] = gearCos(a) * 0.5; pos[po + 7] = 0.015; pos[po + 8] = gearSin(a) * 0.5;
    for (let k = 0; k < 3; k += 1) { norm[po + k * 3 + 1] = 1; vcol[i * 3 + k] = i % 2 ? 255 : 238; }
    mats[i] = WMAT_MOGAESUP_FOLIAGE;
  }
  return buildMortonBlasFromVertexColored(pos, norm, vcol, mats, triCount, false);
}

let cachedSprigBlases: Record<SprigKind, PackedMortonBlas> | null = null;
function getSprigBlases(): Record<SprigKind, PackedMortonBlas> {
  if (cachedSprigBlases) return cachedSprigBlases;
  cachedSprigBlases = {
    leaf: buildLeafSpray(false),
    needle: buildLeafSpray(true),
    puff: buildPuffSprigBlas(11, 0.5, [1, 0.94, 1], 0.19, WMAT_MOGAESUP_FOLIAGE),
    rock: buildPuffSprigBlas(19, 0.50, [1.05, 0.85, 1.05], 0.34, WMAT_MOGAESUP_STONE, true),
    pebble: buildPuffSprigBlas(23, 0.46, [1.05, 0.72, 1.05], 0.24, WMAT_MOGAESUP_STONE, true),
    bloom: buildBloomSprigBlas(),
    frond: buildFrondSprigBlas(),
    pad: buildPadSprigBlas(),
  };
  return cachedSprigBlases;
}

// ============================================================================
// Pure-Builder Procedural Dog (Frame-0 Instant Stand-In Before Async GLB Swap)
// ============================================================================

function buildProceduralDogBlas(bodyHex: string, earHex: string): PackedMortonBlas {
  const b = new Builder(777);
  b.ball(0.26, [0, 0.36, 0], bodyHex, { scale: [0.85, 0.82, 1.45], detail: 10, rough: 0.85 });
  b.ball(0.20, [0, 0.62, 0.30], bodyHex, { scale: [0.95, 0.92, 1.02], detail: 10, rough: 0.85 });
  b.ball(0.09, [0, 0.56, 0.48], '#f3e4cc', { scale: [0.9, 0.72, 1.05], detail: 8, rough: 0.8 });
  b.ball(0.036, [0, 0.59, 0.56], '#26201e', { detail: 6, rough: 0.3 });
  for (const s of [-1, 1]) {
    b.ball(0.025, [s * 0.08, 0.67, 0.45], '#1e1918', { detail: 6, rough: 0.2 });
    b.ball(0.085, [s * 0.17, 0.60, 0.24], earHex, { scale: [0.45, 1.35, 0.82], detail: 8, rough: 0.9 }, [0.1, 0, s * 0.28]);
    b.cyl(0.052, 0.28, [s * 0.13, 0.14, 0.20], bodyHex, { sides: 7, rough: 0.85 });
    b.cyl(0.052, 0.28, [s * 0.13, 0.14, -0.22], bodyHex, { sides: 7, rough: 0.85 });
  }
  b.cyl(0.036, 0.26, [0, 0.48, -0.40], earHex, { top: 0.02, sides: 6, rough: 0.85 }, [-0.75, 0, 0]);
  const built = b.finish();
  const res = packBuildToSingleBlas(built, false);
  disposeBuild(built);
  return res;
}

let cachedPetFallbackBlas: PackedMortonBlas | null = null;
let cachedGuardianFallbackBlas: PackedMortonBlas | null = null;

// ============================================================================
// Classify BuiltMesh Finish -> WMAT_MOGAESUP_* & Extract Spatially Chunked BLASes
// ============================================================================

function classifyMeshLook(look: Finishing | undefined): {
  matId: number;
  extra8: number;
  overrideRgb?: [number, number, number];
} {
  if (!look) return { matId: WMAT_MOGAESUP_MATTE, extra8: 210 };
  if ('pane' in look) {
    const rgb: [number, number, number] =
      look.pane === 'paper' ? [0.98, 0.86, 0.56]
      : look.pane === 'lantern' ? [1.0, 0.84, 0.45]
      : [0.96, 0.82, 0.50];
    return { matId: WMAT_MOGAESUP_GLOW, extra8: look.pane === 'lantern' ? Math.max(32, Math.min(255, Math.round(look.power * 64))) : Math.min(31, Math.round(look.power * 9)), overrideRgb: rgb };
  }
  const f = look.finish;
  if (f.glow) {
    const c = new Color(f.glow);
    return {
      matId: WMAT_MOGAESUP_GLOW,
      extra8: Math.min(255, Math.max(32, Math.round(f.power * 52))),
      overrideRgb: [c.r, c.g, c.b],
    };
  }
  if (
    f.surface === 'ground' ||
    f.surface === 'soil' ||
    f.surface === 'snow' ||
    f.surface === 'desert' ||
    f.surface === 'moss' ||
    f.surface === 'gravel'
  ) {
    return { matId: WMAT_MOGAESUP_TERRAIN, extra8: 230 };
  }
  if (f.surface === 'wood' || f.surface === 'bark') {
    return { matId: WMAT_MOGAESUP_WOOD, extra8: Math.min(255, Math.max(48, Math.round(f.rough * 255))) };
  }
  if (f.surface === 'stone' || f.surface === 'masonry' || f.surface === 'rock' || f.metal >= 0.35) {
    const extra8 = f.metal >= 0.35
      ? Math.min(92, Math.max(24, Math.round(f.rough * 180)))
      : Math.min(240, Math.max(96, Math.round(f.rough * 240)));
    return { matId: WMAT_MOGAESUP_STONE, extra8 };
  }
  return { matId: WMAT_MOGAESUP_MATTE, extra8: Math.min(255, Math.max(64, Math.round(f.rough * 255))) };
}

function disposeBuild(build: Build): void {
  for (const m of build.meshes) {
    m.geometry.dispose();
  }
}

interface TriAccumulator {
  pos: Float32Array;
  norm: Float32Array;
  vcol: Uint32Array;
  mat: Uint8Array;
  count: number;
  cap: number;
}

function createTriAcc(initCap = 512): TriAccumulator {
  return {
    pos: new Float32Array(initCap * 9),
    norm: new Float32Array(initCap * 9),
    vcol: new Uint32Array(initCap * 3),
    mat: new Uint8Array(initCap),
    count: 0,
    cap: initCap,
  };
}

function growTriAcc(acc: TriAccumulator): void {
  const nextCap = acc.cap * 2;
  const nPos = new Float32Array(nextCap * 9);
  nPos.set(acc.pos);
  const nNorm = new Float32Array(nextCap * 9);
  nNorm.set(acc.norm);
  const nVcol = new Uint32Array(nextCap * 3);
  nVcol.set(acc.vcol);
  const nMat = new Uint8Array(nextCap);
  nMat.set(acc.mat);
  acc.pos = nPos;
  acc.norm = nNorm;
  acc.vcol = nVcol;
  acc.mat = nMat;
  acc.cap = nextCap;
}

function appendBuiltMeshTriangles(
  mesh: BuiltMesh,
  offset: V3,
  cellSize: number,
  terrainCells: Map<string, TriAccumulator>,
  solidCells: Map<string, TriAccumulator>,
  forceSingleCell: boolean,
): void {
  const geom: BufferGeometry = mesh.geometry;
  const posAttr = geom.getAttribute('position');
  if (!posAttr || posAttr.count === 0) return;
  const normAttr = geom.getAttribute('normal');
  const colAttr = geom.getAttribute('color');
  const idxAttr = geom.index;
  const posArr = posAttr.array;
  const normArr = normAttr?.array;
  const colArr = colAttr?.array;

  const { matId, extra8, overrideRgb } = classifyMeshLook(mesh.look);
  const isTerrain = matId === WMAT_MOGAESUP_TERRAIN;
  const targetMap = isTerrain ? terrainCells : solidCells;
  // Both sides of a sandy bank have continuous vertex colour. Keep the
  // sloped bank in its spatial chunk but shade it with the shore material,
  // avoiding a step from rock cracks to sand along the grid-cell boundary.
  const bank = !mesh.cast && mesh.look && 'finish' in mesh.look && mesh.look.finish.surface === 'rock';

  const triCount = idxAttr ? Math.floor(idxAttr.count / 3) : Math.floor(posAttr.count / 3);
  const idxArr = idxAttr?.array;
  const [ox, oy, oz] = offset;

  for (let t = 0; t < triCount; t += 1) {
    const i0 = idxArr ? idxArr[t * 3]! : t * 3;
    const i1 = idxArr ? idxArr[t * 3 + 1]! : t * 3 + 1;
    const i2 = idxArr ? idxArr[t * 3 + 2]! : t * 3 + 2;

    const x0 = posArr[i0 * 3]! + ox, y0 = posArr[i0 * 3 + 1]! + oy, z0 = posArr[i0 * 3 + 2]! + oz;
    const x1 = posArr[i1 * 3]! + ox, y1 = posArr[i1 * 3 + 1]! + oy, z1 = posArr[i1 * 3 + 2]! + oz;
    const x2 = posArr[i2 * 3]! + ox, y2 = posArr[i2 * 3 + 1]! + oy, z2 = posArr[i2 * 3 + 2]! + oz;

    // Skip degenerate zero-area triangles
    const e1x = x1 - x0, e1y = y1 - y0, e1z = z1 - z0;
    const e2x = x2 - x0, e2y = y2 - y0, e2z = z2 - z0;
    const cx = e1y * e2z - e1z * e2y;
    const cy = e1z * e2x - e1x * e2z;
    const cz = e1x * e2y - e1y * e2x;
    if (cx * cx + cy * cy + cz * cz < 1e-10) continue;

    let key = '0,0';
    if (!forceSingleCell) {
      const gx = Math.floor(((x0 + x1 + x2) / 3) / cellSize);
      const gz = Math.floor(((z0 + z1 + z2) / 3) / cellSize);
      key = `${gx},${gz}`;
    }
    let acc = targetMap.get(key);
    if (!acc) {
      acc = createTriAcc(forceSingleCell ? 2048 : 512);
      targetMap.set(key, acc);
    }
    if (acc.count >= acc.cap) growTriAcc(acc);

    const ti = acc.count;
    const po = ti * 9;
    const vo = ti * 3;
    acc.pos[po] = x0; acc.pos[po + 1] = y0; acc.pos[po + 2] = z0;
    acc.pos[po + 3] = x1; acc.pos[po + 4] = y1; acc.pos[po + 5] = z1;
    acc.pos[po + 6] = x2; acc.pos[po + 7] = y2; acc.pos[po + 8] = z2;

    if (normArr) {
      acc.norm[po] = normArr[i0 * 3]!; acc.norm[po + 1] = normArr[i0 * 3 + 1]!; acc.norm[po + 2] = normArr[i0 * 3 + 2]!;
      acc.norm[po + 3] = normArr[i1 * 3]!; acc.norm[po + 4] = normArr[i1 * 3 + 1]!; acc.norm[po + 5] = normArr[i1 * 3 + 2]!;
      acc.norm[po + 6] = normArr[i2 * 3]!; acc.norm[po + 7] = normArr[i2 * 3 + 1]!; acc.norm[po + 8] = normArr[i2 * 3 + 2]!;
    } else {
      const cl = gearHypot(cx, cy, cz) || 1;
      const nx = cx / cl, ny = cy / cl, nz = cz / cl;
      acc.norm[po] = nx; acc.norm[po + 1] = ny; acc.norm[po + 2] = nz;
      acc.norm[po + 3] = nx; acc.norm[po + 4] = ny; acc.norm[po + 5] = nz;
      acc.norm[po + 6] = nx; acc.norm[po + 7] = ny; acc.norm[po + 8] = nz;
    }

    let finalMat = bank ? WMAT_MOGAESUP_TERRAIN : matId;
    if (overrideRgb) {
      const p = packLinearRgbToSrgb8(overrideRgb[0], overrideRgb[1], overrideRgb[2], extra8) >>> 0;
      acc.vcol[vo] = p; acc.vcol[vo + 1] = p; acc.vcol[vo + 2] = p;
    } else if (colArr) {
      const r0 = colArr[i0 * 3]!, g0 = colArr[i0 * 3 + 1]!, b0 = colArr[i0 * 3 + 2]!;
      const r1 = colArr[i1 * 3]!, g1 = colArr[i1 * 3 + 1]!, b1 = colArr[i1 * 3 + 2]!;
      const r2 = colArr[i2 * 3]!, g2 = colArr[i2 * 3 + 1]!, b2 = colArr[i2 * 3 + 2]!;
      acc.vcol[vo] = packLinearRgbToSrgb8(r0, g0, b0, extra8) >>> 0;
      acc.vcol[vo + 1] = packLinearRgbToSrgb8(r1, g1, b1, extra8) >>> 0;
      acc.vcol[vo + 2] = packLinearRgbToSrgb8(r2, g2, b2, extra8) >>> 0;
      if (matId === WMAT_MOGAESUP_MATTE && extra8 >= 235 && g0 > r0 * 1.15 && g0 > b0 * 1.15) {
        finalMat = WMAT_MOGAESUP_FOLIAGE;
      }
    } else {
      const p = packLinearRgbToSrgb8(0.8, 0.8, 0.8, extra8) >>> 0;
      acc.vcol[vo] = p; acc.vcol[vo + 1] = p; acc.vcol[vo + 2] = p;
    }
    acc.mat[ti] = finalMat;
    acc.count = ti + 1;
  }
}

function buildBlasFromAcc(acc: TriAccumulator): PackedMortonBlas {
  const n = acc.count;
  return buildMortonBlasFromVertexColored(
    acc.pos.subarray(0, n * 9),
    acc.norm.subarray(0, n * 9),
    acc.vcol.subarray(0, n * 3),
    acc.mat.subarray(0, n),
    n,
    true,
  );
}

function packBuildToSingleBlas(build: Build, isTerrain: boolean): PackedMortonBlas {
  const tMap = new Map<string, TriAccumulator>();
  const sMap = new Map<string, TriAccumulator>();
  for (const m of build.meshes) {
    appendBuiltMeshTriangles(m, [0, 0, 0], 64, tMap, sMap, true);
  }
  const acc = isTerrain ? (tMap.get('0,0') ?? sMap.get('0,0')) : (sMap.get('0,0') ?? tMap.get('0,0'));
  if (!acc || acc.count === 0) {
    return buildMortonBlasFromVertexColored([], [], new Uint32Array(0), new Uint8Array(0), 0, false);
  }
  return buildBlasFromAcc(acc);
}

// ============================================================================
// Pure GPU-Instanced Sprig Seeds (Zero CPU Vertex Duplication / Zero Baking!)
// ============================================================================

interface SprigInstanceSeed {
  readonly kind: SprigKind;
  readonly stoneShape?: PackedMortonBlas;
  readonly tx: number;
  readonly ty: number;
  readonly tz: number;
  readonly rotQ14: readonly [number, number, number, number, number, number, number, number, number];
  readonly scaleQ10: number;
  readonly invScaleQ14: number;
  readonly colorPack: number;
  readonly outNormPack: number;
  readonly matId: number;
  readonly rotated: boolean;
}

function extractSprigSeeds(
  sprigsList: readonly BuiltSprigs[],
  offset: V3,
  puffStride: number,
  puffBoost: number,
  detailStride: number,
): SprigInstanceSeed[] {
  const out: SprigInstanceSeed[] = [];
  const [ox, oy, oz] = offset;

  for (const sp of sprigsList) {
    const isPuff = sp.kind === 'leaf' || sp.kind === 'needle' || sp.kind === 'puff';
    const stone = sp.kind === 'rock' || sp.kind === 'pebble';
    // Keep every original stepping stone and bank rock, without adding a second shelf.
    const step = stone ? 1 : isPuff ? puffStride : detailStride;
    const boost = isPuff ? puffBoost : (step > 1 ? Math.min(1.25, gearSqrt(step)) : 1.0);
    const matId = stone ? WMAT_MOGAESUP_STONE : WMAT_MOGAESUP_FOLIAGE;

    for (let i = 0; i < sp.count; i += step) {
      const m = i * 16;
      const m0 = sp.matrices[m]!, m1 = sp.matrices[m + 1]!, m2 = sp.matrices[m + 2]!;
      const m4 = sp.matrices[m + 4]!, m5 = sp.matrices[m + 5]!, m6 = sp.matrices[m + 6]!;
      const m8 = sp.matrices[m + 8]!, m9 = sp.matrices[m + 9]!, m10 = sp.matrices[m + 10]!;
      const tx = sp.matrices[m + 12]! + ox;
      const ty = sp.matrices[m + 13]! + oy;
      const tz = sp.matrices[m + 14]! + oz;

      const sx = gearHypot(m0, m1, m2) || 1e-4;
      const sy = gearHypot(m4, m5, m6) || 1e-4;
      const sz = gearHypot(m8, m9, m10) || 1e-4;
      // TLAS instances support only uniform scale. Give each stone the
      // original builder's three dimensions before its rotation is applied.
      const scale = stone ? 1 : ((sx + sy + sz) / 3) * boost;
      if (scale < 0.03) continue;
      const scaleQ10 = Math.max(32, Math.min(16384, Math.round(scale * POS_SCALE)));
      const invScaleQ14 = Math.max(64, Math.round((UNIT_Q14 * POS_SCALE) / scaleQ10));

      const r00 = Math.round((m0 / sx) * UNIT_Q14) | 0;
      const r10 = Math.round((m1 / sx) * UNIT_Q14) | 0;
      const r20 = Math.round((m2 / sx) * UNIT_Q14) | 0;
      const r01 = Math.round((m4 / sy) * UNIT_Q14) | 0;
      const r11 = Math.round((m5 / sy) * UNIT_Q14) | 0;
      const r21 = Math.round((m6 / sy) * UNIT_Q14) | 0;
      const r02 = Math.round((m8 / sz) * UNIT_Q14) | 0;
      const r12 = Math.round((m9 / sz) * UNIT_Q14) | 0;
      const r22 = Math.round((m10 / sz) * UNIT_Q14) | 0;
      const rotated =
        Math.abs(r00 - UNIT_Q14) > 32 || Math.abs(r11 - UNIT_Q14) > 32 || Math.abs(r22 - UNIT_Q14) > 32;

      const c = i * 3;
      const colorPack = packLinearRgbToSrgb8(sp.colors[c]!, sp.colors[c + 1]!, sp.colors[c + 2]!, 210);

      let outNormPack = 0;
      if (isPuff) {
        const oxN = sp.outs[c]!, oyN = sp.outs[c + 1]!, ozN = sp.outs[c + 2]!;
        const ol = gearHypot(oxN, oyN, ozN);
        if (ol > 0.1) {
          outNormPack = packNorm10((oxN / ol) * UNIT_Q14, (oyN / ol) * UNIT_Q14, (ozN / ol) * UNIT_Q14, true);
        }
      }

      out.push({
        kind: sp.kind,
        ...(stone ? { stoneShape: buildPuffSprigBlas(
          sp.kind === 'rock' ? 19 : 23, 0.5, [sx, sy, sz], 0.24, WMAT_MOGAESUP_STONE, sy <= Math.max(sx, sz),
        ) } : {}),
        tx: Math.round(tx * POS_SCALE) | 0,
        ty: Math.round(ty * POS_SCALE) | 0,
        tz: Math.round(tz * POS_SCALE) | 0,
        rotQ14: rotated ? [r00, r01, r02, r10, r11, r12, r20, r21, r22] : IDENTITY_ROT,
        scaleQ10,
        invScaleQ14,
        colorPack,
        outNormPack,
        matId,
        rotated,
      });
    }
  }
  return out;
}

// ============================================================================
// Pure-Builder Compatibility Bridge + Sailboat
// ============================================================================

function buildCompatBridgeGeometry(bridge: StageBridge): Build {
  const b = new Builder(313);
  const { from, to, colors } = bridge;
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const span = bridgeSpan({ x: from.x, z: from.z }, { x: to.x, z: to.z });
  const length = span.length;
  const turn = gearAtan2(-dz, dx);
  const PLANKS = 15;
  const ARCH = 0.72;
  const WIDTH = 1.3;
  const start = new Color(colors[0]);
  const end = new Color(colors[1]);
  const timber = new Color('#8a6648');

  b.group(
    [span.middle[0], 0, span.middle[1]],
    () => {
      for (let i = 0; i < PLANKS; i += 1) {
        const t = (i + 0.5) / PLANKS;
        const x = (t - 0.5) * length;
        const y = ARCH * gearSin(Math.PI * t) + 0.07;
        const pitch = gearAtan((ARCH * Math.PI * gearCos(Math.PI * t)) / length);
        const col = start.clone().lerp(end, i / (PLANKS - 1));
        const deckCol = `#${timber.clone().lerp(col, 0.45).getHexString()}`;
        b.box([(length / PLANKS) * 0.9, 0.09, WIDTH], [x, y, 0], deckCol, { surface: 'wood', rough: 0.62 }, [0, 0, pitch]);
        const post = i % 2 === 0;
        for (const side of [-1, 1]) {
          const z = side * (WIDTH / 2 - 0.05);
          if (post) b.box([0.07, 0.6, 0.07], [x, y + 0.3, z], '#8a6648', { surface: 'wood', rough: 0.8 }, [0, 0, pitch]);
          b.box([(length / PLANKS) * 1.06, 0.05, 0.06], [x, y + 0.56, z], '#8a6648', { surface: 'wood', rough: 0.8 }, [0, 0, pitch]);
          if (post && i % 4 === 0) {
            b.box([0.11, 0.14, 0.11], [x, y + 0.7, z], '#fff3dc', { glow: colors[t < 0.5 ? 0 : 1], power: 2.0, shadowless: true });
            b.box([0.15, 0.03, 0.15], [x, y + 0.79, z], '#3a2e28', { surface: 'stone', rough: 0.8 });
          }
        }
      }
    },
    turn,
  );
  return b.finish();
}

function buildSailboatBlas(): PackedMortonBlas {
  const b = new Builder(27);
  drawBoatHull(b);
  const hull = b.finish();
  try {
    return packBuildToSingleBlas(hull, false);
  } finally {
    disposeBuild(hull);
  }
}

function buildFlagBannerExtras(flag: StageFlag): Build {
  const b = new Builder(909);
  const hexMap: Record<string, string> = {
    wood: '#4d9b5f',
    fire: '#e05b46',
    earth: '#d4a33b',
    metal: '#b8bec8',
    water: '#3d7ac7',
  };
  const fieldHex = hexMap[flag.element ?? 'water'] ?? '#5a78d8';
  const cc = clothColors(fieldHex);
  const cloth = clothShape();
  const cCount = cloth.positions.length / 3;
  const cTints = new Float32Array(cCount * 3);
  for (let i = 0; i < cCount; i += 1) {
    cTints[i * 3] = cc.field[0] * cc.field[0];
    cTints[i * 3 + 1] = cc.field[1] * cc.field[1];
    cTints[i * 3 + 2] = cc.field[2] * cc.field[2];
  }
  b.raw({ rough: 0.85, twoSided: true }, cloth.positions, cloth.normals, cloth.uvs, cTints, cloth.indices);
  const bun = buntingShape();
  const bCol = buntingColors(['#4d9b5f', '#e05b46', '#d4a33b', '#e7e3da', '#3d7ac7']);
  const bUvs = new Float32Array((bun.positions.length / 3) * 2);
  b.raw({ rough: 0.85, twoSided: true }, bun.positions, bun.normals, bUvs, bCol, bun.indices);
  return b.finish();
}

// ============================================================================
// Bounded Caches for Home Estate & Neighbour Islands (0 Memory Leak!)
// ============================================================================

interface CachedChunkedBuild {
  readonly sailboat?: PackedMortonBlas;
  readonly coast?: Coast;
  readonly habitat?: readonly HabitatInstance[];
  readonly terrainBlases: readonly PackedMortonBlas[];
  readonly solidBlases: readonly PackedMortonBlas[];
  readonly sprigs: readonly SprigInstanceSeed[];
  readonly treeSpot?: readonly [number, number];
  readonly guardianAt?: readonly [number, number];
  readonly guardianFacing?: number;
}

const MAX_CACHE = 4;
const neighbourCache = new Map<string, CachedChunkedBuild>();
let cachedTreeBlas: CachedChunkedBuild | null = null;
let cachedHomeEstateKey = '';
let cachedHomeEstate: CachedChunkedBuild | null = null;

/** Release temporary scene caches & BVH scratch buffers once GPU buffers are uploaded to keep JS Heap minimal. */
export function clearMogaesupSceneCaches(): void {
  neighbourCache.clear();
  cachedTreeBlas = null;
  cachedHomeEstateKey = '';
  cachedHomeEstate = null;
  releaseBvhScratch();
}

function putBounded<T>(map: Map<string, T>, key: string, val: T): void {
  if (map.size >= MAX_CACHE) {
    const first = map.keys().next().value;
    if (first !== undefined) map.delete(first);
  }
  map.set(key, val);
}

function compileBuildToChunks(
  builds: readonly { build: Build; at: V3 }[],
  terrainCellM: number,
  solidCellM: number,
  maxFoliagePuffs: number,
  maxDetailSprigs: number,
  forceSingleCell = false,
): CachedChunkedBuild {
  const terrainCells = new Map<string, TriAccumulator>();
  const solidCells = new Map<string, TriAccumulator>();
  const sprigs: SprigInstanceSeed[] = [];

  // Exact pre-count for unified terrain BLAS so growTriAcc NEVER doubles a huge Float32Array!
  let estTerrainTris = 0;
  let totalPuffs = 0;
  let totalDetails = 0;
  for (const { build } of builds) {
    for (const mesh of build.meshes) {
      if (classifyMeshLook(mesh.look).matId === WMAT_MOGAESUP_TERRAIN) {
        const idx = mesh.geometry.index;
        const pos = mesh.geometry.getAttribute('position');
        estTerrainTris += idx ? Math.floor(idx.count / 3) : pos ? Math.floor(pos.count / 3) : 0;
      }
    }
    for (const sp of build.sprigs) {
      if (sp.kind === 'leaf' || sp.kind === 'needle' || sp.kind === 'puff') totalPuffs += sp.count;
      else totalDetails += sp.count;
    }
  }
  if (estTerrainTris > 0) {
    terrainCells.set('0,0', createTriAcc(estTerrainTris + 16));
  }
  const puffStride = totalPuffs > maxFoliagePuffs ? Math.ceil(totalPuffs / maxFoliagePuffs) : 1;
  const puffBoost = puffStride > 1 ? Math.min(1.42, gearSqrt(puffStride) * 1.02) : 1.0;
  const detailStride = totalDetails > maxDetailSprigs ? Math.ceil(totalDetails / maxDetailSprigs) : 1;

  for (const { build, at } of builds) {
    for (const mesh of build.meshes) {
      const isTerr = classifyMeshLook(mesh.look).matId === WMAT_MOGAESUP_TERRAIN;
      appendBuiltMeshTriangles(
        mesh,
        at,
        isTerr ? terrainCellM : solidCellM,
        terrainCells,
        solidCells,
        forceSingleCell || isTerr,
      );
    }
    if (build.sprigs.length > 0) {
      const extracted = extractSprigSeeds(build.sprigs, at, puffStride, puffBoost, detailStride);
      for (const s of extracted) sprigs.push(s);
    }
    disposeBuild(build);
  }

  const terrainBlases: PackedMortonBlas[] = [];
  for (const acc of terrainCells.values()) {
    if (acc.count > 0) terrainBlases.push(buildBlasFromAcc(acc));
  }
  terrainCells.clear();
  const solidBlases: PackedMortonBlas[] = [];
  for (const acc of solidCells.values()) {
    if (acc.count > 0) solidBlases.push(buildBlasFromAcc(acc));
  }
  solidCells.clear();
  return { terrainBlases, solidBlases, sprigs };
}

function addRoofDetail(parts: { build: Build; at: V3 }[], profile: NonNullable<StageHome['profile']>, at: V3): void {
  const detail = new Builder(0x4814);
  drawWorldGableCourses(detail, profile.house);
  const build = detail.finish();
  if (build.meshes.length) parts.push({ build, at });
}

function getNeighbourTemplate(home: StageHome): CachedChunkedBuild {
  const key = home.place === 'harbor' ? 'harbor' : JSON.stringify(home.profile?.house ?? null);
  const hit = neighbourCache.get(key);
  if (hit) return hit;

  setHeadlessBuildMode(true);
  try {
    const build = home.place === 'harbor'
      ? buildHarbor(false)
      : home.profile
        ? buildHome(home.profile.house, false, 'neighbour')
        : buildLot(false, 'neighbour');
    fillCrownInteriors(build);
    const parts: { build: Build; at: V3 }[] = [{ build, at: [0, 0, 0] }];
    if (home.profile && home.place !== 'harbor') addRoofDetail(parts, home.profile, HOUSE);
    const compiled = compileBuildToChunks(parts, 32, 32, 32, 6, true);
    putBounded(neighbourCache, key, compiled);
    return compiled;
  } finally {
    setHeadlessBuildMode(false);
  }
}

function getHomeEstateCompiled(
  home: StageHome,
  bridges: readonly number[],
  terrain: Terrain,
  tiles: readonly TerrainCell[],
  blocks: readonly TerrainBlock[],
  treeAt: readonly [number, number] | null,
  items: readonly DecorItem[],
  hasCarePond: boolean,
): CachedChunkedBuild {
  const reading = home.profile?.reading;
  const house = home.profile?.house;
  const hKey = JSON.stringify([home.id, home.place, house, reading, bridges, terrain, tiles, blocks,
    items.map(({ x, z, scale }) => [x, z, scale]), treeAt, hasCarePond]);
  if (cachedHomeEstate && cachedHomeEstateKey === hKey) {
    return cachedHomeEstate;
  }

  setHeadlessBuildMode(true);
  try {
    if (!home.profile || !reading || !house) {
      const build = home.place === 'harbor' ? buildHarbor(false) : buildLot(false, 'home');
      const compiled = compileBuildToChunks([{ build, at: [0, 0, 0] }], 12, 10, 600, 180);
      cachedHomeEstateKey = hKey;
      cachedHomeEstate = compiled;
      return compiled;
    }

    // An empty list means no bridge approaches. Omitting it would lay out four.
    const layout = estateHomeOf(reading, bridges, house, treeAt ? [treeAt[0], treeAt[1]] : null);
    // The pond belongs to the live CareGarden. Its props use the saved yard positions.
    const estate = hasCarePond ? withWadingCove(layout) : layout;
    const lawn = lawnOf(estate, house.style, terrain);
    // The original shore's stones already have individual transforms in the estate.
    const habitat = worldHabitat(estate, terrain, tiles, blocks, items).filter(p => p.form !== 'rock');
    const placements = useWorldTrees(terrain) ? estate.placements.filter((p) => !worldConifer(p)) : estate.placements;
    const parts = estateParts({ ...estate, placements }, {
      lush: false,
      detailedParasol: true,
      paint: lawn,
      house: () => buildHouse(house, true),
    });
    const builtParts: { build: Build; at: V3 }[] = parts.map((p) => {
      const build = p.make();
      if (useWorldTrees(terrain) && ['paths', 'day', 'month', 'hour', 'year'].includes(p.key)) fillCrownInteriors(build);
      return { build, at: p.at };
    });

    addRoofDetail(builtParts, home.profile, [estate.house.at[0], 0, estate.house.at[1]]);

    // Add owner-painted tiles & stacked terrain blocks if any
    if (tiles.length > 0 || blocks.length > 0) {
      const site = new EstateSite(estate);
      const stacked = new Set(blocks.map((bl) => `${bl.x},${bl.z}`));
      const flat = blocks.length > 0 ? tiles.filter((c) => !stacked.has(`${c.x},${c.z}`)) : tiles;
      if (flat.length > 0) builtParts.push({ build: paintedGround(site, flat, TERRAIN_GROUND), at: [0, 0, 0] });
      if (blocks.length > 0) builtParts.push({ build: raisedGround(site, blocks, tiles, TERRAIN_GROUND, lawn), at: [0, 0, 0] });
    }

    // Pure GPU-instanced sprigs (zero CPU baking!) + unified seamless terrain BLAS + 10m solid spatial chunks
    const base = compileBuildToChunks(builtParts, 12, 10, 1950, 340);
    const result: CachedChunkedBuild = {
      ...base,
      sailboat: buildSailboatBlas(),
      coast: estate.coast,
      habitat,
      treeSpot: estate.tree,
      guardianAt: estate.guardian.at,
      guardianFacing: estate.guardian.facing,
    };
    cachedHomeEstateKey = hKey;
    cachedHomeEstate = result;
    return result;
  } finally {
    setHeadlessBuildMode(false);
  }
}

function getChristmasTreeCompiled(): CachedChunkedBuild {
  if (cachedTreeBlas) return cachedTreeBlas;
  setHeadlessBuildMode(true);
  try {
    const fir = treeBuild();
    cachedTreeBlas = compileBuildToChunks([{ build: fir, at: [0, 0, 0] }], 16, 16, 64, 16, true);
    return cachedTreeBlas;
  } finally {
    setHeadlessBuildMode(false);
  }
}

// ============================================================================
// GPU Meshlet Frustum Culling Descriptor Packing (64 bytes = 16 × i32 / instance)
// ============================================================================

function computeWorldSphere(blas: BlasEntry, inst: TlasInstanceDesc): [number, number, number, number] {
  const a = blas.localAabb;
  const sc = (inst.scaleQ10 ?? POS_SCALE) / POS_SCALE;
  const lcx = ((a.minX + a.maxX) * 0.5) * sc;
  const lcy = ((a.minY + a.maxY) * 0.5) * sc;
  const lcz = ((a.minZ + a.maxZ) * 0.5) * sc;
  const r = inst.rotQ14;
  const wcx = inst.tx + Math.round((r[0] * lcx + r[1] * lcy + r[2] * lcz) / UNIT_Q14);
  const wcy = inst.ty + Math.round((r[3] * lcx + r[4] * lcy + r[5] * lcz) / UNIT_Q14);
  const wcz = inst.tz + Math.round((r[6] * lcx + r[7] * lcy + r[8] * lcz) / UNIT_Q14);
  const hx = ((a.maxX - a.minX) * 0.5) * sc;
  const hy = ((a.maxY - a.minY) * 0.5) * sc;
  const hz = ((a.maxZ - a.minZ) * 0.5) * sc;
  const rad = Math.max(256, Math.ceil(gearHypot(hx, hy, hz)));
  return [wcx | 0, wcy | 0, wcz | 0, rad | 0];
}

function buildMeshletsForInstances(
  blases: readonly BlasEntry[],
  instances: readonly TlasInstanceDesc[],
): { readonly meshletWords: Int32Array; readonly meshletCount: number } {
  const count = instances.length;
  const words = new Int32Array(Math.max(1, count) * 16);
  for (let i = 0; i < count; i += 1) {
    const inst = instances[i]!;
    const blas = blases[inst.blasId]!;
    const [cx, cy, cz, rad] = computeWorldSphere(blas, inst);
    const o = i * 16;
    words[o] = i;
    words[o + 1] = cx;
    words[o + 2] = cy;
    words[o + 3] = cz;
    words[o + 4] = rad;
    words[o + 5] = blas.nodeOffset;
    words[o + 6] = blas.nodeCount;
    words[o + 7] = blas.triOffset;
    // LOD1/LOD2 count = 0 -> pure frustum culling with 0 geometric pop-in!
    words[o + 8] = 0;
    words[o + 9] = 0;
    words[o + 10] = 0;
    words[o + 11] = 0;
    words[o + 12] = 0;
    words[o + 13] = 0;
    words[o + 14] = 0;
    words[o + 15] = Math.min(2047, blas.triCount);
  }
  return { meshletWords: words, meshletCount: count };
}

function rotYMatQ14Local(yawRad: number): readonly [number, number, number, number, number, number, number, number, number] {
  const c = Math.round(gearCos(yawRad) * UNIT_Q14) | 0;
  const s = Math.round(gearSin(yawRad) * UNIT_Q14) | 0;
  return [c, 0, s, 0, UNIT_Q14, 0, -s, 0, c];
}

// ============================================================================
// Main Synchronous Real-Island Scene Compiler
// ============================================================================

export function buildMogaesupIslandScene(input: MogaesupSceneInput): BuiltMogaesupScene {
  const t0 = performance.now();
  const blasList: PackedMortonBlas[] = [];
  const instances: TlasInstanceDesc[] = [];
  let nextInstId = 1;

  // 0..7: 8 shared GPU-instanced procedural sprig BLASes (ZERO CPU baking!)
  const sprigLib = getSprigBlases();
  const sprigBlasId: Record<SprigKind, number> = {} as Record<SprigKind, number>;
  for (const kind of SPRIG_KINDS) {
    sprigBlasId[kind] = blasList.length;
    blasList.push(sprigLib[kind]);
  }

  const stoneIds = new Map<PackedMortonBlas, number>();
  const pushSprigs = (seeds: readonly SprigInstanceSeed[], offX = 0, offZ = 0) => {
    const oxQ = Math.round(offX * POS_SCALE) | 0;
    const ozQ = Math.round(offZ * POS_SCALE) | 0;
    for (const s of seeds) {
      const scaled = Math.abs(s.scaleQ10 - POS_SCALE) > 16;
      let blasId = sprigBlasId[s.kind];
      if (s.stoneShape) {
        // Neighbours sharing one template also share the same stones.
        blasId = stoneIds.get(s.stoneShape) ?? blasList.length;
        if (blasId === blasList.length) {
          stoneIds.set(s.stoneShape, blasId);
          blasList.push(s.stoneShape);
        }
      }
      instances.push({
        instanceId: nextInstId++,
        blasId,
        matId: s.matId,
        tx: (s.tx + oxQ) | 0,
        ty: s.ty,
        tz: (s.tz + ozQ) | 0,
        rotQ14: s.rotQ14,
        scaleQ10: s.scaleQ10,
        invScaleQ14: s.invScaleQ14,
        flags: (s.rotated ? INST_FLAG_ROTATED : 0) | (scaled ? INST_FLAG_SCALED : 0) | INST_FLAG_INST_COLOR,
        colorPack: s.colorPack,
        outNormPack: s.outNormPack,
      });
    }
  };

  const habitatIds = new Map<ReturnType<typeof habitatModel>, number>();
  const pushHabitat = (plants: readonly HabitatInstance[] | undefined, originX: number, originZ: number) => {
    if (!plants?.length) return;
    const models = getHabitatBlases();
    for (const plant of plants) {
      const model = habitatModel(plant);
      let id = habitatIds.get(model);
      if (id === undefined) {
        id = blasList.length;
        habitatIds.set(model, id);
        blasList.push(models[model]);
      }
      const scaleQ10 = Math.round(plant.scale * POS_SCALE);
      instances.push({
        instanceId: nextInstId++,
        blasId: id,
        matId: -1,
        tx: originX + Math.round(plant.x * POS_SCALE),
        ty: Math.round(plant.y * POS_SCALE),
        tz: originZ + Math.round(plant.z * POS_SCALE),
        rotQ14: rotYMatQ14Local(plant.yaw),
        flags: INST_FLAG_ROTATED | INST_FLAG_SCALED,
        scaleQ10,
        invScaleQ14: Math.round((UNIT_Q14 * POS_SCALE) / scaleQ10),
      });
    }
  };

  const homes = input.homes;
  const home0 = homes[0];
  let ownerCoast: Coast | undefined;
  let sailboat: PackedMortonBlas | undefined;
  const landings = landingsOf(input.bridges.map(bridge => bridge.to));

  let treeSpot: readonly [number, number] | undefined;
  let guardianPos: [number, number, number] = [GUARDIAN_AT[0], 0, GUARDIAN_AT[2]];
  let guardianFacing = 0.6;
  let guardianDogId: string | null = home0?.profile?.guardian.dog ?? null;

  // 1) Owner's Home Estate Island (`homes[0]`)
  if (home0) {
    const compiled = getHomeEstateCompiled(
      home0,
      landings,
      input.terrain ?? 'default',
      input.tiles ?? [],
      input.blocks ?? [],
      input.treeAt ?? null,
      input.decorItems ?? [],
      !!input.actorModels?.care,
    );
    ownerCoast = compiled.coast;
    sailboat = compiled.sailboat;
    treeSpot = compiled.treeSpot;
    if (compiled.guardianAt) guardianPos = [compiled.guardianAt[0], 0, compiled.guardianAt[1]];
    if (compiled.guardianFacing !== undefined) guardianFacing = compiled.guardianFacing;

    const hx = Math.round(home0.x * POS_SCALE) | 0;
    const hz = Math.round(home0.z * POS_SCALE) | 0;
    for (const tb of compiled.terrainBlases) {
      const bid = blasList.length;
      blasList.push(tb);
      instances.push({
        instanceId: nextInstId++,
        blasId: bid,
        matId: WMAT_MOGAESUP_TERRAIN,
        tx: hx, ty: 0, tz: hz,
        rotQ14: IDENTITY_ROT,
        flags: 0,
      });
    }
    for (const sb of compiled.solidBlases) {
      const bid = blasList.length;
      blasList.push(sb);
      instances.push({
        instanceId: nextInstId++,
        blasId: bid,
        matId: -1,
        tx: hx, ty: 0, tz: hz,
        rotQ14: IDENTITY_ROT,
        flags: 0,
      });
    }
    pushSprigs(compiled.sprigs, home0.x, home0.z);
    pushHabitat(compiled.habitat, hx, hz);
  }

  // 2) Christmas Tree & Live Gifts
  // A spot is reserved even out of season. Only an actual event puts a tree on it.
  if (home0?.profile && treeSpot && input.christmasTree && !input.actorModels?.tree) {
    const tx = home0.x + treeSpot[0];
    const tz = home0.z + treeSpot[1];
    const txQ = Math.round(tx * POS_SCALE) | 0;
    const tzQ = Math.round(tz * POS_SCALE) | 0;
    const treeCompiled = getChristmasTreeCompiled();
    for (const sb of treeCompiled.solidBlases) {
      const bid = blasList.length;
      blasList.push(sb);
      instances.push({
        instanceId: nextInstId++,
        blasId: bid,
        matId: -1,
        tx: txQ, ty: 0, tz: tzQ,
        rotQ14: IDENTITY_ROT,
        flags: 0,
      });
    }
    pushSprigs(treeCompiled.sprigs, tx, tz);

    if (input.christmasTree.gifts.length > 0) {
      setHeadlessBuildMode(true);
      try {
        const gBuild = giftsBuild(input.christmasTree.gifts);
        const gBlas = packBuildToSingleBlas(gBuild, false);
        disposeBuild(gBuild);
        if (gBlas.triCount > 0) {
          const bid = blasList.length;
          blasList.push(gBlas);
          instances.push({
            instanceId: nextInstId++,
            blasId: bid,
            matId: -1,
            tx: txQ, ty: 0, tz: tzQ,
            rotQ14: IDENTITY_ROT,
            flags: 0,
          });
        }
      } finally {
        setHeadlessBuildMode(false);
      }
    }
  }

  // 3) Surrounding Neighbour Islands (`homes[1..]`, instanced by cached style BLAS!)
  const nbBlasMap = new Map<CachedChunkedBuild, { tIds: number[]; sIds: number[] }>();
  for (let idx = 1; idx < homes.length; idx += 1) {
    const nb = homes[idx]!;
    const tmpl = getNeighbourTemplate(nb);
    let ids = nbBlasMap.get(tmpl);
    if (!ids) {
      ids = { tIds: [], sIds: [] };
      for (const tb of tmpl.terrainBlases) {
        ids.tIds.push(blasList.length);
        blasList.push(tb);
      }
      for (const sb of tmpl.solidBlases) {
        ids.sIds.push(blasList.length);
        blasList.push(sb);
      }
      nbBlasMap.set(tmpl, ids);
    }
    const nx = Math.round(nb.x * POS_SCALE) | 0;
    const nz = Math.round(nb.z * POS_SCALE) | 0;
    for (const bid of ids.tIds) {
      instances.push({
        instanceId: nextInstId++,
        blasId: bid,
        matId: WMAT_MOGAESUP_TERRAIN,
        tx: nx, ty: 0, tz: nz,
        rotQ14: IDENTITY_ROT,
        flags: 0,
      });
    }
    for (const bid of ids.sIds) {
      instances.push({
        instanceId: nextInstId++,
        blasId: bid,
        matId: -1,
        tx: nx, ty: 0, tz: nz,
        rotQ14: IDENTITY_ROT,
        flags: 0,
      });
    }
    pushSprigs(tmpl.sprigs, nb.x, nb.z);
  }

  // 4) Compatibility Bridges
  if (input.bridges.length > 0) {
    setHeadlessBuildMode(true);
    try {
      for (const br of input.bridges) {
        const bBuild = buildCompatBridgeGeometry(br);
        const bBlas = packBuildToSingleBlas(bBuild, false);
        disposeBuild(bBuild);
        if (bBlas.triCount > 0) {
          const bid = blasList.length;
          blasList.push(bBlas);
          instances.push({
            instanceId: nextInstId++,
            blasId: bid,
            matId: -1,
            tx: 0, ty: 0, tz: 0,
            rotQ14: IDENTITY_ROT,
            flags: 0,
          });
        }
      }
    } finally {
      setHeadlessBuildMode(false);
    }
  }

  // 5) Flag Island (when raised)
  if (input.flag) {
    setHeadlessBuildMode(true);
    try {
      const fBase = buildFlagIsland(false);
      const fCloth = buildFlagBannerExtras(input.flag);
      const fCompiled = compileBuildToChunks(
        [{ build: fBase, at: [0, 0, 0] }, { build: fCloth, at: [0, 0, 0] }],
        20, 20, 48, 12, true,
      );
      const fx = Math.round(input.flag.x * POS_SCALE) | 0;
      const fz = Math.round(input.flag.z * POS_SCALE) | 0;
      for (const tb of fCompiled.terrainBlases) {
        const bid = blasList.length;
        blasList.push(tb);
        instances.push({ instanceId: nextInstId++, blasId: bid, matId: WMAT_MOGAESUP_TERRAIN, tx: fx, ty: 0, tz: fz, rotQ14: IDENTITY_ROT, flags: 0 });
      }
      for (const sb of fCompiled.solidBlases) {
        const bid = blasList.length;
        blasList.push(sb);
        instances.push({ instanceId: nextInstId++, blasId: bid, matId: -1, tx: fx, ty: 0, tz: fz, rotQ14: IDENTITY_ROT, flags: 0 });
      }
      pushSprigs(fCompiled.sprigs, input.flag.x, input.flag.z);
    } finally {
      setHeadlessBuildMode(false);
    }
  }

  // 6) Guardian Dog (`눈썹 강아지`) & Live Active Pet (`초코`) — Frame-0 Instant Stand-In
  let guardianInstIdx = -1;
  if (home0?.profile && !input.guardianAway) {
    if (!cachedGuardianFallbackBlas) {
      setHeadlessBuildMode(true);
      try { cachedGuardianFallbackBlas = buildProceduralDogBlas('#8c8894', '#56525e'); } finally { setHeadlessBuildMode(false); }
    }
    const gBid = blasList.length;
    blasList.push(cachedGuardianFallbackBlas);
    guardianInstIdx = instances.length;
    instances.push({
      instanceId: nextInstId++,
      blasId: gBid,
      matId: -1,
      tx: Math.round((home0.x + guardianPos[0]) * POS_SCALE) | 0,
      ty: Math.round(guardianPos[1] * POS_SCALE) | 0,
      tz: Math.round((home0.z + guardianPos[2]) * POS_SCALE) | 0,
      rotQ14: rotYMatQ14Local(guardianFacing),
      scaleQ10: Math.round(0.92 * POS_SCALE),
      flags: INST_FLAG_ROTATED,
    });
  }

  let petInstIdx = -1;
  const petBasePos: [number, number, number] = input.activePet?.pos
    ? [input.activePet.pos[0], 0, input.activePet.pos[1]]
    : [CARE_YARD[0] + 0.4, 0, CARE_YARD[1]];
  if (home0 && input.activePet && !input.actorModels?.care) {
    if (!cachedPetFallbackBlas) {
      setHeadlessBuildMode(true);
      try { cachedPetFallbackBlas = buildProceduralDogBlas('#d9a760', '#a97236'); } finally { setHeadlessBuildMode(false); }
    }
    const pBid = blasList.length;
    blasList.push(cachedPetFallbackBlas);
    petInstIdx = instances.length;
    instances.push({
      instanceId: nextInstId++,
      blasId: pBid,
      matId: -1,
      tx: Math.round((home0.x + petBasePos[0]) * POS_SCALE) | 0,
      ty: 0,
      tz: Math.round((home0.z + petBasePos[2]) * POS_SCALE) | 0,
      rotQ14: rotYMatQ14Local(input.activePet.yaw ?? 0.45),
      scaleQ10: Math.round(0.95 * POS_SCALE),
      flags: INST_FLAG_ROTATED | INST_FLAG_DYNAMIC,
    });
  }

  // Local +Z points toward the bow. Keeping the origin on the waterline
  // lets the renderer move every hull, rigging and sail vertex together.
  if (home0 && sailboat && !input.actorModels?.boat) {
    const pose = cruisePose(ISLANDS.home, HOME_BEACH, 0);
    const boat = {
      instanceId: nextInstId++,
      blasId: blasList.length,
      matId: -1,
      tx: Math.round((home0.x + pose.x) * POS_SCALE),
      ty: Math.round(pose.y * POS_SCALE),
      tz: Math.round((home0.z + pose.z) * POS_SCALE),
      rotQ14: rotYMatQ14Local(pose.facing),
      flags: INST_FLAG_ROTATED | INST_FLAG_DYNAMIC,
      // ±1.53 m over the keel. At y=0 the centre chine is 0.559 m off-axis.
      floatingHull: { halfLengthQ10: 1567, halfBeamQ10: 573 },
    };
    blasList.push(sailboat);
    instances.push(boat);
  }

  // Ensure non-empty scene even on empty test homes
  if (instances.length === 0) {
    const b = new Builder(1);
    b.box([10, 0.2, 10], [0, -0.1, 0], '#86b562', { surface: 'ground' });
    const emptyGround = packBuildToSingleBlas(b.finish(), true);
    const bid = blasList.length;
    blasList.push(emptyGround);
    instances.push({
      instanceId: nextInstId++,
      blasId: bid,
      matId: WMAT_MOGAESUP_TERRAIN,
      tx: 0, ty: 0, tz: 0,
      rotQ14: IDENTITY_ROT,
      flags: 0,
    });
  }

  const blasBuffers = packCustomBlasBuffers(blasList.map(compactStaticBlas));
  const { meshletWords, meshletCount } = buildMeshletsForInstances(blasBuffers.blases, instances);
  const shore = villageShoreField(villageShores(homes, input.flag), ownerCoast);
  const buildMs = Number((performance.now() - t0).toFixed(2));

  const scene: CustomWorldSceneInput = {
    blasBuffers,
    instances,
    meshletWords,
    meshletCount,
    atlas: createEmptyTextureAtlas(),
    separateTerrainMatId: WMAT_MOGAESUP_TERRAIN,
    shore,
    oceanYQ10: MOGAESUP_OCEAN_Y_Q10,
    tanHalfYQ14: MOGAESUP_TAN_HALF_Y_Q14,
    mogaesupMode: true,
    sunElevDeg: 37,
    sunAzimDeg: -10,
    manualExpQ12: 5740,
    label: `mogaesup:${home0?.id ?? 'village'}`,
  };

  return {
    scene,
    petInstIdx,
    petBasePos,
    guardianInstIdx,
    guardianDogId,
    guardianPos,
    guardianFacing,
    activePetUrl: input.activePet?.modelUrl ?? null,
    blasList,
    instances,
    stats: {
      totalTris: blasBuffers.totalTris,
      totalInstances: instances.length,
      buildMs,
    },
  };
}

// ============================================================================
// Async 0-Float GLB Upgrade for Real Guardian (`02.glb`) & Pet (`golden-retriever.glb`)
// ============================================================================

const glbCache = new Map<string, Promise<ParsedGltfAsset | null>>();

function loadGlbCached(url: string, normalizeRadiusM: number): Promise<ParsedGltfAsset | null> {
  const key = `${url}|${normalizeRadiusM}`;
  let p = glbCache.get(key);
  if (!p) {
    p = loadGltfUrl(url, { fixedScale: GLTF_POS_Q10, normalizeRadiusM }).catch(() => null);
    glbCache.set(key, p);
  }
  return p;
}

function mergeTwoAtlases(a: PackedTextureAtlas | null, b: PackedTextureAtlas | null): {
  atlas: PackedTextureAtlas;
  tileA: number;
  tileB: number;
} {
  const tiles: { srcWords: Uint32Array; srcOff: number; w: number; h: number; flags: number }[] = [];
  let tileA = -1;
  let tileB = -1;
  if (a && a.texCount > 0 && a.tiles[0]) {
    const t = a.tiles[0];
    tileA = tiles.length;
    tiles.push({ srcWords: a.words, srcOff: t.offsetU32, w: t.width, h: t.height, flags: t.flags });
  }
  if (b && b.texCount > 0 && b.tiles[0]) {
    const t = b.tiles[0];
    tileB = tiles.length;
    tiles.push({ srcWords: b.words, srcOff: t.offsetU32, w: t.width, h: t.height, flags: t.flags });
  }
  if (tiles.length === 0) return { atlas: createEmptyTextureAtlas(), tileA: -1, tileB: -1 };

  let totalTexels = 0;
  for (const t of tiles) totalTexels += t.w * t.h;
  const words = new Uint32Array(ATLAS_HEADER_U32 + Math.max(4, totalTexels));
  const meta: { texId: number; offsetU32: number; width: number; height: number; flags: number; name: string }[] = [];
  let cursor = ATLAS_HEADER_U32;
  for (let i = 0; i < tiles.length; i += 1) {
    const t = tiles[i]!;
    const count = t.w * t.h;
    words[i * 4] = cursor;
    words[i * 4 + 1] = t.w;
    words[i * 4 + 2] = t.h;
    words[i * 4 + 3] = t.flags;
    words.set(t.srcWords.subarray(t.srcOff, t.srcOff + count), cursor);
    meta.push({ texId: i, offsetU32: cursor, width: t.w, height: t.h, flags: t.flags, name: `dog_${i}` });
    cursor += count;
  }
  return {
    atlas: { words, tiles: meta, texCount: tiles.length, byteLength: words.byteLength, decodeTimeMs: 0 },
    tileA,
    tileB,
  };
}

/**
 * Asynchronously loads the real `.glb` dog models via `ce-optics`'s native 0-Float glTF parser
 * and swaps them into the compiled island scene with embedded textures in `TEX_ATLAS`.
 */
export async function upgradeMogaesupSceneWithDogs(built: BuiltMogaesupScene): Promise<CustomWorldSceneInput | null> {
  const gUrl = built.guardianInstIdx >= 0 && built.guardianDogId ? `/gltf/guardians/${built.guardianDogId}.glb` : null;
  const pUrl = built.petInstIdx >= 0 && built.activePetUrl ? built.activePetUrl : null;
  if (!gUrl && !pUrl) return null;

  const [gAsset, pAsset] = await Promise.all([
    gUrl ? loadGlbCached(gUrl, 0.56) : Promise.resolve(null),
    pUrl ? loadGlbCached(pUrl, 0.52) : Promise.resolve(null),
  ]);
  const gMesh = gAsset?.meshes[0] ?? null;
  const pMesh = pAsset?.meshes[0] ?? null;
  if (!gMesh && !pMesh) return null;

  const { atlas, tileA, tileB } = mergeTwoAtlases(gAsset?.atlas ?? null, pAsset?.atlas ?? null);
  const nextBlasList = [...built.blasList];
  const nextInstances = [...built.instances];

  if (gMesh && built.guardianInstIdx >= 0) {
    const matId = tileA >= 0 ? 16 + tileA : WMAT_MOGAESUP_MATTE;
    const gBlas = buildMortonBlas(gMesh, () => matId);
    const oldInst = nextInstances[built.guardianInstIdx]!;
    const liftY = Math.max(0, -gBlas.localAabb.minY);
    nextBlasList[oldInst.blasId] = gBlas;
    nextInstances[built.guardianInstIdx] = {
      ...oldInst,
      matId,
      ty: (oldInst.ty + liftY) | 0,
      scaleQ10: POS_SCALE,
    };
  }
  if (pMesh && built.petInstIdx >= 0) {
    const matId = tileB >= 0 ? 16 + tileB : WMAT_MOGAESUP_MATTE;
    const pBlas = buildMortonBlas(pMesh, () => matId);
    const oldInst = nextInstances[built.petInstIdx]!;
    const liftY = Math.max(0, -pBlas.localAabb.minY);
    nextBlasList[oldInst.blasId] = pBlas;
    nextInstances[built.petInstIdx] = {
      ...oldInst,
      matId,
      ty: (oldInst.ty + liftY) | 0,
      scaleQ10: POS_SCALE,
    };
  }

  const blasBuffers = packCustomBlasBuffers(nextBlasList.map(compactStaticBlas));
  const { meshletWords, meshletCount } = buildMeshletsForInstances(blasBuffers.blases, nextInstances);
  return {
    ...built.scene,
    blasBuffers,
    instances: nextInstances,
    meshletWords,
    meshletCount,
    atlas,
  };
}
