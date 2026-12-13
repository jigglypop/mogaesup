import { WalkerGroundingContext } from './walkerGround';
import { WATER_LEVEL } from './waterLevel';
import { useContext as useSceneContext } from 'react';
import '../../pets/flypet/flypet.css';

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';

import { useFrame } from '../../grain/host';
import {
  BoxGeometry,
  CanvasTexture,
  DoubleSide,
  Group,
  InstancedMesh,
  LinearFilter,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  RingGeometry,
  SRGBColorSpace,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  Vector3,
} from '../../grain/scene';
import { clone as cloneSkinned } from '../../grain/animation';

import {
  ACTION,
  PET_ACTION,
  flyPetManager,
  hashUserId,
  inferPresetFromBreed,
  type PetCognitionDecision,
  type PetPhenotype,
  type PrimarchId,
} from '../../pets/flypet/flypetClient';
import {
  createInitialBallState,
  findNearestPeer,
  GRASS_ZONES,
  inspectGrassProximity,
  inspectNearestProp,
  inspectWaterProximity,
  ISLAND_BALL_RADIUS,
  ISLAND_BALL_START,
  ISLAND_PROPS,
  IslandCuriosityGrid,
  kickIslandBallState,
  stepIslandBallPhysics,
  WATER_ZONE,
  type IslandBallState,
  type PeerWorldEntry,
} from './petIslandEnv';
import {
  DEFAULT_BOWL_POS,
  DEFAULT_PAD_POS,
  computeBowlEatSpot,
  createYardBody,
  impulseYardBody,
  stepYardBodyPhysics,
  yardItemMeta,
  type IslandYardLayout,
  type YardBodyState,
  type YardItemKind,
  type YardItemSpec,
} from './yardPlayground';
import {
  clampPetToIsland,
  computeStandoffTarget,
  flyPetHeadingToYaw,
  separateFromCircle,
  shortestAngleDelta,
  steerAroundRects,
  type IslandRectObstacle,
  type IslandRoamLimits,
} from '../../pets/flypet/islandBridge';
import { BirdModel } from '../../pets/flypet/BirdModel';
import { PetMotion, computeEmergentChannelDelta, drivePetRig, type PetMotionSignals } from '../../pets/flypet/petMotion';
import { adaptGlbRig, applyPhenotypeToGlbRig, createPose, dropFromMouth, holdInMouth, type PetRigAdapter } from '../../pets/flypet/petRig';
import { stridesOf } from '../../pets/flypet/petStride';
import { getSpecies, speciesOfModel } from '../../pets/flypet/speciesRegistry';
import { computeSpeciesPose, type SpeciesPose } from '../../pets/flypet/speciesRig';
import type { EcoDogState } from '../../pets/flypet/ecoWsClient';
import { growthStep, type HomeCare, type PlantSpecies } from '../care';
import { Builder, type V3 } from './build';
import { Built } from './Built';
import { loadDecorModel } from './decorModel';
import { CARE_YARD } from './estate/layout';
import { climbed, useGround } from './levels';
import { useStill } from './parts';
import { MOVING } from './Static';
import { ISLANDS, shoreAt } from './terrain';
import { SajuIslandPhysics } from './sajuPhysics';
import type { WalkerControl } from './Walkers';
import { usePhotoAsset } from './works';

// The owner's pet and potted plant: the pet spawns beside its bowl in the front lawn, then freely roams across the
// whole home island via a sliding local connectome frame (never trapped inside a tiny yard box).
const PET_SPOT: V3 = [CARE_YARD[0] + 0.4, 0, CARE_YARD[1]];
const PLANT_SPOT: V3 = [CARE_YARD[0] - 0.58, 0, CARE_YARD[1]];
const BOWL_SPOT: V3 = [DEFAULT_BOWL_POS[0], 0, DEFAULT_BOWL_POS[1]];
/** Shared stable zero origin for lamp-free `<Built>` props so re-renders never allocate fresh tuples. */
const ZERO_ORIGIN: V3 = [0, 0, 0];
/** Front porch door spot where the pet waits when `외출` (`ownerAbsent`) mode is active. */
const DOOR_SPOT: V3 = [0.0, 0, 1.55];

/** Island metres per 1 FlyPet local metre (sliding anchor keeps connectome near `(0, 0)` across the full 60 m island). */
const WORLD_PER_FLY = 0.92;
const LOCAL_TARGET_MAX = 3.15;
const FOLLOW_NOTICE_RANGE = 13.0;
const RECALL_MAX_SECONDS = 9.5;
const EAT_DRIVE_MAX_SECONDS = 14.0;
const SEZ_START_HUNGER = 0.18;
const SEZ_STOP_HUNGER = 0.045;
/** Hard keepout radius around the player's guardian avatar so pets NEVER overlap or clip into the owner. */
const OWNER_PERSONAL_RADIUS = 1.05;
/** Comfortable standoff distance beside the player where a recalled/following pet stops and looks up. */
const OWNER_STANDOFF_DIST = 1.32;
/** Minimum center-to-center spacing between multiple pets roaming the same island. */
const PET_SEPARATION_RADIUS = 0.78;

interface ResolvedPetPos {
  x: number;
  z: number;
  separated: boolean;
  pushX: number;
  pushZ: number;
}

type PlayBall = IslandBallState | YardBodyState;

// The pet capsule has a 0.24 m radius. Leave 4 cm for the contact margin.
function ballApproachRadius(ball: PlayBall): number {
  return ('kind' in ball ? yardItemMeta(ball.kind).radius : ISLAND_BALL_RADIUS) + 0.28;
}

/**
 * Enforce island bounds + smooth non-overlap against the player avatar, static props, and other roaming pets.
 * Returns the separation normal `(pushX, pushZ)` so callers can slide tangentially instead of vibrating head-on!
 */
function resolvePetPosition(
  wx: number,
  wz: number,
  walkerAt: readonly [number, number, number] | null,
  selfKey: string,
  allPositions: Map<string, readonly [number, number]>,
  fallbackAngle: number,
  limits: IslandRoamLimits,
  avoidBall: PlayBall | null,
): ResolvedPetPos {
  let [x, z] = clampPetToIsland(wx, wz, limits);
  let pushX = x - wx;
  let pushZ = z - wz;

  // Separate from other roaming pets on the same island with deterministic gentle bias
  for (const [otherKey, otherPos] of allPositions) {
    if (otherKey === selfKey) continue;
    const beforeX = x;
    const beforeZ = z;
    [x, z] = separateFromCircle(x, z, otherPos[0], otherPos[1], PET_SEPARATION_RADIUS, fallbackAngle);
    pushX += x - beforeX;
    pushZ += z - beforeZ;
  }

  // Hard personal-space keepout around the player avatar so pet and player never overlap
  if (walkerAt) {
    const beforeX = x;
    const beforeZ = z;
    [x, z] = separateFromCircle(x, z, walkerAt[0], walkerAt[2], OWNER_PERSONAL_RADIUS, fallbackAngle);
    pushX += x - beforeX;
    pushZ += z - beforeZ;
  }

  // Pass a stationary ball like any other small obstacle, including on a long frame.
  // The normal feeds the same sidestep logic as other pets and the owner.
  if (avoidBall) {
    const beforeX = x;
    const beforeZ = z;
    [x, z] = separateFromCircle(x, z, avoidBall.x, avoidBall.z, ballApproachRadius(avoidBall), fallbackAngle);
    pushX += x - beforeX;
    pushZ += z - beforeZ;
  }

  const preClampX = x;
  const preClampZ = z;
  [x, z] = clampPetToIsland(x, z, limits);
  pushX += x - preClampX;
  pushZ += z - preClampZ;

  // If house/shore clamping pushed the pet back inside the player's personal space, slide tangentially clear
  if (walkerAt && Math.hypot(x - walkerAt[0], z - walkerAt[2]) < OWNER_PERSONAL_RADIUS - 0.02) {
    const baseAng = Math.atan2(z - walkerAt[2], x - walkerAt[0]);
    for (const step of [0.6, -0.6, 1.2, -1.2, 1.9, -1.9, Math.PI]) {
      const candX = walkerAt[0] + Math.cos(baseAng + step) * (OWNER_PERSONAL_RADIUS + 0.06);
      const candZ = walkerAt[2] + Math.sin(baseAng + step) * (OWNER_PERSONAL_RADIUS + 0.06);
      const [cx, cz] = clampPetToIsland(candX, candZ, limits);
      if (Math.hypot(cx - walkerAt[0], cz - walkerAt[2]) >= OWNER_PERSONAL_RADIUS - 0.02) {
        return {
          x: cx,
          z: cz,
          separated: Math.hypot(cx - wx, cz - wz) > 0.025,
          pushX: cx - wx,
          pushZ: cz - wz,
        };
      }
    }
  }

  return {
    x,
    z,
    separated: Math.hypot(x - wx, z - wz) > 0.025,
    pushX,
    pushZ,
  };
}

/** Build live island roam limits incorporating dynamic food bowl & static yard items (e.g., jangdok jars). */
function buildDynamicRoamLimits(
  bowlPos: readonly [number, number],
  yardItems: readonly YardItemSpec[],
): IslandRoamLimits {
  const circles: Array<{ readonly x: number; readonly z: number; readonly radius: number }> = [
    { x: PLANT_SPOT[0], z: PLANT_SPOT[2], radius: 0.58 },
    { x: bowlPos[0], z: bowlPos[1], radius: 0.19 },
  ];
  for (const item of yardItems) {
    if (item.kind === 'jangdok') {
      circles.push({ x: item.x, z: item.z, radius: 0.44 });
    }
  }
  return {
    shoreRadiusAt: (bearing) => shoreAt(ISLANDS.home, bearing),
    shoreMargin: 2.6,
    rects: HOUSE_RECTS,
    circles,
  };
}

/** Main house plinth + porch keepout so pets smoothly walk around the house rather than clipping through walls. */
const HOUSE_RECTS: readonly IslandRectObstacle[] = [
  { minX: -3.7, maxX: 3.7, minZ: -6.2, maxZ: 1.0 },
];

const ISLAND_ROAM_LIMITS: IslandRoamLimits = {
  shoreRadiusAt: (bearing) => shoreAt(ISLANDS.home, bearing),
  shoreMargin: 2.6,
  rects: HOUSE_RECTS,
  circles: [
    { x: PLANT_SPOT[0], z: PLANT_SPOT[2], radius: 0.58 },
    // Small radius (0.20 m) keeps the pet from walking straight through the bowl mesh while letting it stand at BOWL_EAT_SPOT (0.31 m).
    { x: BOWL_SPOT[0], z: BOWL_SPOT[2], radius: 0.20 },
  ],
};

/** Project a world `(wx, wz)` target into the pet's sliding local connectome plane, preserving exact direction. */
function worldToSlidingLocal(wx: number, wz: number, anchorX: number, anchorZ: number): [number, number] {
  const fx = (wx - anchorX) / WORLD_PER_FLY;
  const fy = (wz - anchorZ) / WORLD_PER_FLY;
  const d = Math.hypot(fx, fy);
  if (d > LOCAL_TARGET_MAX) {
    const s = LOCAL_TARGET_MAX / d;
    return [fx * s, fy * s];
  }
  return [fx, fy];
}

const HIT_BOX = new BoxGeometry(0.85, 0.85, 0.85);
const TOY_GEO = new SphereGeometry(0.085, 14, 12);
const TOY_MAT = new MeshBasicMaterial({ color: '#ec4899' });
const HEART_GEO = new SphereGeometry(0.042, 10, 8);
const HEART_MAT = new MeshBasicMaterial({ color: '#f472b6', transparent: true, opacity: 0.9 });
const HEART_ACCENT_MAT = new MeshBasicMaterial({ color: '#fb7185', transparent: true, opacity: 0.9 });

/**
 * High-DPI (3x) fallback canvas speech bubble texture used only when no DOM overlay `layer` is provided.
 * Displays strictly emergent `gear-cortex` Broca speech with high-contrast typography and a clean speech tail.
 */
function makeBubbleMaterial(text: string): { mat: SpriteMaterial; width: number; height: number } | null {
  if (typeof document === 'undefined') return null;
  const trimmed = text.trim();
  if (!trimmed) return null;

  const canvas = document.createElement('canvas');
  const maxWidth = 960;
  const padX = 54;
  const padY = 34;
  const tailH = 26;
  const fontSize = 44;
  const lineHeight = 60;
  const fontSpec = `600 ${fontSize}px Pretendard, "Noto Sans KR", system-ui, -apple-system, sans-serif`;

  const measureCtx = canvas.getContext('2d');
  if (!measureCtx) return null;
  measureCtx.font = fontSpec;

  const maxLinePx = maxWidth - padX * 2 - 24;
  const words = trimmed.split(/\s+/);
  const lines: string[] = [];
  let cur = '';
  for (const word of words) {
    const cand = cur ? `${cur} ${word}` : word;
    if (measureCtx.measureText(cand).width <= maxLinePx || !cur) {
      cur = cand;
    } else {
      lines.push(cur);
      cur = word;
      if (lines.length === 2) break;
    }
  }
  if (cur && lines.length < 3) lines.push(cur);
  const displayLines = lines.slice(0, 3);
  if (displayLines.join(' ').length + 2 < trimmed.length) {
    const last = displayLines[displayLines.length - 1] ?? '';
    displayLines[displayLines.length - 1] = `${last.slice(0, Math.max(1, last.length - 1))}…`;
  }

  let widest = 160;
  for (const line of displayLines) {
    widest = Math.max(widest, measureCtx.measureText(line).width);
  }
  const boxW = Math.min(maxWidth - 24, Math.max(260, Math.ceil(widest + padX * 2)));
  const boxH = Math.ceil(displayLines.length * lineHeight + padY * 2);
  canvas.width = boxW + 24;
  canvas.height = boxH + tailH + 24;

  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  const x = 12;
  const y = 10;
  const r = 34;
  const tailMid = x + boxW / 2;
  const tailHalf = 18;

  ctx.save();
  ctx.shadowColor = 'rgba(146, 64, 14, 0.22)';
  ctx.shadowBlur = 16;
  ctx.shadowOffsetY = 6;
  ctx.fillStyle = 'rgba(254, 243, 199, 0.98)';
  ctx.strokeStyle = 'rgba(217, 119, 6, 0.56)';
  ctx.lineWidth = 4;

  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + boxW - r, y);
  ctx.quadraticCurveTo(x + boxW, y, x + boxW, y + r);
  ctx.lineTo(x + boxW, y + boxH - r);
  ctx.quadraticCurveTo(x + boxW, y + boxH, x + boxW - r, y + boxH);
  ctx.lineTo(tailMid + tailHalf, y + boxH);
  ctx.lineTo(tailMid, y + boxH + tailH);
  ctx.lineTo(tailMid - tailHalf, y + boxH);
  ctx.lineTo(x + r, y + boxH);
  ctx.quadraticCurveTo(x, y + boxH, x, y + boxH - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  ctx.strokeStyle = 'rgba(217, 119, 6, 0.56)';
  ctx.lineWidth = 4;
  ctx.stroke();

  ctx.fillStyle = '#451a03';
  ctx.font = fontSpec;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const startY = y + boxH / 2 - ((displayLines.length - 1) * lineHeight) / 2;
  displayLines.forEach((line, idx) => {
    ctx.fillText(line, x + boxW / 2, startY + idx * lineHeight, boxW - padX);
  });

  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.minFilter = LinearFilter;
  texture.magFilter = LinearFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;

  const worldW = (canvas.width / 340) * 1.0;
  const worldH = (canvas.height / 340) * 1.0;
  return {
    mat: new SpriteMaterial({
      map: texture,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    }),
    width: worldW,
    height: worldH,
  };
}

const DROP_GEO = new SphereGeometry(0.036, 10, 8);
const DROP_MAT = new MeshBasicMaterial({ color: '#7dd3fc', transparent: true, opacity: 0.85, depthWrite: false });
const SPARKLE_MAT = new MeshBasicMaterial({ color: '#fef08a', transparent: true, opacity: 0.9, depthWrite: false });

function plantModel(species: PlantSpecies, wateredDays: number, wateredToday: boolean) {
  const step = growthStep(wateredDays);
  const progress = Math.min(1, wateredDays / 7);
  const hydrated = wateredToday ? 1.08 : 1;
  const potScale = 1.18 + progress * 0.22;
  const b = new Builder(1403);

  // Terracotta pot with rim and rich soil (darker when freshly watered).
  b.cyl(0.21 * potScale, 0.32 * potScale, [0, 0.16 * potScale, 0], '#c27452', { top: 0.27 * potScale, sides: 16 });
  b.cyl(0.29 * potScale, 0.06 * potScale, [0, 0.33 * potScale, 0], '#d98c66', { sides: 16 });
  b.cyl(0.25 * potScale, 0.02 * potScale, [0, 0.36 * potScale, 0], wateredToday ? '#3c251c' : '#614134', { sides: 16 });

  const soilY = 0.37 * potScale;
  if (step === 0) {
    b.ball(0.048, [0, soilY + 0.02, 0], '#9b7253', { scale: [1, 0.6, 1.35], detail: 12 });
    if (wateredToday) {
      b.ball(0.036, [0, soilY + 0.06, 0], '#7bb650', { scale: [0.7, 1.3, 0.7], detail: 10 });
    }
    return b.finish();
  }

  // Visible growth every single watered day, reaching a proud ~1.4m full-grown plant at stage 4.
  const height = (0.34 + progress * 0.92 + (step >= 3 ? 0.08 : 0)) * hydrated;
  const stemBase = 0.032 + progress * 0.024;
  b.cyl(stemBase, height, [0, soilY + height / 2, 0], '#5a8a3d', { top: stemBase * 0.56, sides: 10 });

  // Lush, smooth rounded leaves spiralling up the stem.
  const leafCount = 4 + wateredDays * 2;
  for (let i = 0; i < leafCount; i++) {
    const frac = i / Math.max(1, leafCount - 1);
    const angle = i * 2.399;
    const leafSize = (0.095 + progress * 0.095) * (0.72 + (1 - Math.abs(frac - 0.5)) * 0.45) * hydrated;
    const y = soilY + height * (0.16 + frac * 0.72);
    const reach = leafSize * 1.15;
    b.ball(
      leafSize,
      [Math.cos(angle) * reach, y, Math.sin(angle) * reach],
      i % 2 === 0 ? '#5c9444' : '#6ea84f',
      { scale: [1.45, 0.38, 0.85], detail: 12 },
      [0, -angle, 0.22 - frac * 0.12],
    );
  }

  const crown = soilY + height;
  if (step === 3) {
    // Plump swelling bud before bloom.
    b.ball(0.11 * hydrated, [0, crown + 0.04, 0], '#76a444', { scale: [1.05, 0.9, 1.05], detail: 14 });
    b.ball(0.095 * hydrated, [0, crown + 0.1, 0], species === 'sunflower' ? '#e7c14a' : '#e87856', { scale: [0.88, 1.25, 0.88], detail: 14 });
  } else if (step === 4 && species === 'sunflower') {
    // Full double-ring sunflower facing softly outward.
    const head = crown + 0.06;
    const tilt = 0.22;
    b.group([0, head, 0], () => {
      for (let i = 0; i < 14; i++) {
        const angle = (i / 14) * Math.PI * 2;
        b.ball(
          0.115 * hydrated,
          [Math.cos(angle) * 0.205, Math.sin(angle) * 0.205, 0.01],
          i % 2 === 0 ? '#f8c845' : '#f4b534',
          { scale: [1.35, 0.56, 0.36], detail: 12 },
          [0, 0, angle],
        );
      }
      b.ball(0.155 * hydrated, [0, 0, 0.045], '#6b4226', { scale: [1, 1, 0.52], detail: 16 });
      b.ball(0.12 * hydrated, [0, 0, 0.06], '#7d5131', { scale: [1, 1, 0.45], detail: 14 });
    }, [-tilt, 0.2, 0]);
  } else if (step === 4) {
    // Lush cherry-tomato crown loaded with bright tomatoes and tiny blossoms.
    b.ball(0.28 * hydrated, [0, crown - 0.12, 0], '#4f863b', { scale: [1.18, 0.88, 1.18], detail: 14 });
    const fruits: readonly [number, number, number, number][] = [
      [-0.18, -0.06, 0.14, 0.088],
      [0.19, -0.02, 0.12, 0.094],
      [0.02, -0.18, 0.2, 0.084],
      [-0.14, -0.24, -0.14, 0.082],
      [0.16, -0.22, -0.12, 0.09],
      [-0.04, 0.08, 0.12, 0.076],
    ];
    for (const [x, y, z, r] of fruits) {
      b.ball(r * hydrated, [x, crown + y, z], '#d64531', { detail: 14 });
      b.ball(r * 0.35, [x, crown + y + r * 0.85, z], '#5b9240', { scale: [1.3, 0.45, 1.3], detail: 10 });
    }
  }
  return b.finish();
}

function Plant({ species, wateredDays, wateredToday }: { species: PlantSpecies; wateredDays: number; wateredToday: boolean }) {
  const still = useStill();
  const build = useMemo(() => plantModel(species, wateredDays, wateredToday), [species, wateredDays, wateredToday]);
  const root = useRef<Group>(null);
  const droplets = useRef<Group>(null);
  const anim = useRef({ pulse: 0, burst: 0, prevDays: wateredDays, prevToday: wateredToday });

  useEffect(() => {
    const state = anim.current;
    if (wateredDays !== state.prevDays || (wateredToday && !state.prevToday)) {
      state.pulse = 1;
      state.burst = 2.4;
    }
    state.prevDays = wateredDays;
    state.prevToday = wateredToday;
  }, [wateredDays, wateredToday]);

  useFrame(({ clock }, elapsed) => {
    const group = root.current;
    if (!group) return;
    if (still) {
      group.scale.setScalar(1);
      group.rotation.set(0, 0, 0);
      if (droplets.current) droplets.current.visible = false;
      return;
    }
    const delta = Math.min(0.1, elapsed);
    const state = anim.current;
    const t = clock.elapsedTime;
    let s = 1;
    if (state.pulse > 0) {
      state.pulse = Math.max(0, state.pulse - delta * 1.15);
      const p = 1 - state.pulse;
      // Elastic "pop & grow" settle when watered.
      s = 0.78 + 0.22 * p + Math.sin(p * Math.PI * 2.2) * 0.14 * state.pulse;
    }
    const breathe = 1 + Math.sin(t * 2.1) * (wateredToday ? 0.018 : 0.008);
    group.scale.set(s * breathe, s * (1 + (breathe - 1) * 1.25), s * breathe);
    group.rotation.z = Math.sin(t * 1.45) * (wateredToday ? 0.028 : 0.014);

    if (droplets.current) {
      if (state.burst > 0) {
        state.burst = Math.max(0, state.burst - delta);
        droplets.current.visible = true;
        const progress = 1 - state.burst / 2.4;
        droplets.current.children.forEach((child, index) => {
          const angle = index * 1.26 + progress * 2.4;
          const radius = 0.24 + (index % 3) * 0.12;
          const lift = ((progress * 1.4 + index * 0.17) % 1) * 1.15;
          child.position.set(Math.cos(angle) * radius, 0.35 + lift, Math.sin(angle) * radius);
          const fade = Math.sin(Math.min(1, lift / 1.15) * Math.PI);
          child.scale.setScalar(Math.max(0.01, fade * (1 - progress * 0.55)));
        });
      } else {
        droplets.current.visible = false;
      }
    }
  });

  return (
    <group position={PLANT_SPOT} userData={{...MOVING,seamId:'plant'}}>
      <group ref={root}>
        <Built build={build} origin={PLANT_SPOT} />
      </group>
      <group ref={droplets} visible={false}>
        {Array.from({ length: 8 }, (_, index) => (
          <mesh key={index} geometry={DROP_GEO} material={index % 2 === 0 ? DROP_MAT : SPARKLE_MAT} />
        ))}
      </group>
    </group>
  );
}

const BOWL_KIBBLE_SPOTS: ReadonlyArray<readonly [number, number, number]> = Array.from({ length: 10 }, (_, i) => {
  const angle = i * 2.4;
  const radius = Math.sqrt(i) * 0.026;
  return [Math.cos(angle) * radius, 0.018, Math.sin(angle) * radius] as const;
});

function FoodBowl({
  islandId,
  petId,
  fed,
  position = DEFAULT_BOWL_POS,
  onToggle,
}: {
  islandId: string;
  petId: string;
  fed: boolean;
  position?: readonly [number, number];
  onToggle?: () => void;
}) {
  const kibbleRef = useRef<Group>(null);
  const bx = position[0];
  const bz = position[1];
  const spot = useMemo<V3>(() => [bx, 0, bz], [bx, bz]);
  const build = useMemo(() => {
    const b = new Builder(3601);
    b.cyl(0.17, 0.12, [0, 0.06, 0], '#6dada9', { top: 0.14, sides: 16 });
    b.cyl(0.11, 0.014, [0, 0.122, 0], '#415f5c', { sides: 16 });
    return b.finish();
  }, []);
  const kibbleBuild = useMemo(() => {
    const b = new Builder(3602);
    for (const [x, y, z] of BOWL_KIBBLE_SPOTS) {
      b.ball(0.028, [x, y, z], '#b17a46', { detail: 10 });
    }
    return b.finish();
  }, []);
  useFrame(() => {
    const g = kibbleRef.current;
    if (!g) return;
    const snap = flyPetManager.getSnapshot(islandId, petId);
    const amt = snap ? Math.max(0, Math.min(1, snap.food_amount)) : fed ? 0.6 : 0;
    if (amt <= 0.01) {
      g.visible = false;
    } else {
      g.visible = true;
      const sx = 0.65 + 0.35 * amt;
      const sy = 0.3 + 0.7 * amt;
      g.scale.set(sx, sy, sx);
    }
  });
  return (
    <group
      position={spot}
      userData={{...MOVING,seamId:'bowl'}}
      onClick={
        onToggle
          ? (event) => {
              event.stopPropagation();
              onToggle();
            }
          : undefined
      }
    >
      <Built build={build} origin={ZERO_ORIGIN} />
      <group ref={kibbleRef} position={[0, 0.122, 0]} visible={fed}>
        <Built build={kibbleBuild} origin={ZERO_ORIGIN} />
      </group>
    </group>
  );
}

function PeePad({
  position = DEFAULT_PAD_POS,
  onRelieve,
}: {
  position?: readonly [number, number];
  onRelieve?: () => void;
}) {
  const px = position[0];
  const pz = position[1];
  const spot = useMemo<V3>(() => [px, 0, pz], [px, pz]);
  const build = useMemo(() => {
    const b = new Builder(3609);
    b.box([0.52, 0.016, 0.38], [0, 0.008, 0], '#e0f2fe');
    b.box([0.44, 0.019, 0.3], [0, 0.01, 0], '#bae6fd');
    return b.finish();
  }, []);
  return (
    <group
      position={spot}
      userData={MOVING}
      onClick={
        onRelieve
          ? (event) => {
              event.stopPropagation();
              onRelieve();
            }
          : undefined
      }
    >
      <Built build={build} origin={ZERO_ORIGIN} />
    </group>
  );
}

const SPLASH_DROP_GEO = new SphereGeometry(0.032, 8, 6);
const SPLASH_DROP_MAT = new MeshBasicMaterial({ color: '#bae6fd', transparent: true, opacity: 0.88, depthWrite: false });
const SCENT_MOTE_GEO = new SphereGeometry(0.028, 8, 6);
const SCENT_MOTE_MAT = new MeshBasicMaterial({ color: '#86efac', transparent: true, opacity: 0.86, depthWrite: false });
const RIPPLE_GEO = new RingGeometry(0.18, 0.23, 24);
const RIPPLE_MAT = new MeshBasicMaterial({
  color: '#e0f2fe',
  transparent: true,
  opacity: 0.62,
  depthWrite: false,
  side: DoubleSide,
});

// A ball click is handled by the model. Stage must not also send the walker to that spot.
const BALL_CONTROL = { ...MOVING, residentControl: true } as const;

/** The player kicks the ball. Moving pets and walkers push it through their colliders. */
function IslandBall({
  ballRef,
  physicsRef,
  islandId,
  activePetId,
}: {
  ballRef: RefObject<IslandBallState>;
  physicsRef: RefObject<SajuIslandPhysics | null>;
  islandId: string;
  activePetId: string;
}) {
  const still = useStill();
  const posGroup = useRef<Group>(null);
  const spinGroup = useRef<Group>(null);

  const build = useMemo(() => {
    const b = new Builder(3701);
    b.ball(ISLAND_BALL_RADIUS, [0, 0, 0], '#f97316', { rough: 0.42, detail: 16 });
    b.cyl(ISLAND_BALL_RADIUS * 1.015, 0.044, [0, 0, 0], '#fff7ed', { rough: 0.45, sides: 18 });
    b.ball(ISLAND_BALL_RADIUS * 0.46, [0, ISLAND_BALL_RADIUS * 0.72, 0], '#fde047', { rough: 0.45, detail: 12 });
    return b.finish();
  }, []);

  // The command counter belongs to the selected pet. Switching pets is not a kick.
  useLayoutEffect(() => {
    ballRef.current.lastUiKickSeq = flyPetManager.getBallKickSeq(islandId, activePetId);
  }, [islandId, activePetId, ballRef]);

  // Initialize ball position ONCE so React re-renders NEVER snap the rolling ball back to start!
  useLayoutEffect(() => {
    const g = posGroup.current;
    const ball = ballRef.current;
    if (g && ball) {
      g.position.set(ball.x, ball.y, ball.z);
    }
  }, [ballRef]);

  useFrame(({ clock }, elapsed) => {
    const g = posGroup.current;
    const s = spinGroup.current;
    const ball = ballRef.current;
    if (!g || !s || !ball) return;
    if (still) {
      g.position.set(ISLAND_BALL_START[0], ISLAND_BALL_RADIUS, ISLAND_BALL_START[1]);
      s.rotation.set(0, 0, 0);
      return;
    }
    const sim = physicsRef.current;
    const uiSeq = flyPetManager.getBallKickSeq(islandId, activePetId);
    if (uiSeq !== ball.lastUiKickSeq) {
      ball.lastUiKickSeq = uiSeq;
      const ang = (uiSeq * 1.9 + clock.elapsedTime * 0.7) % (Math.PI * 2);
      const dx = Math.cos(ang);
      const dz = Math.sin(ang);
      kickIslandBallState(ball, dx, dz, 3.6, 2.8, 'user', clock.elapsedTime);
      sim?.kickBall(dx, dz, 3.6, 2.8);
    }
    if (sim && sim.stepFrame(clock.elapsedTime, elapsed) && sim.syncBallToScene(ball, g.position, s.quaternion, elapsed)) {
      return;
    }
    stepIslandBallPhysics(ball, elapsed, ISLAND_ROAM_LIMITS, HOUSE_RECTS);
    g.position.set(ball.x, ball.y, ball.z);
    s.rotation.set(ball.spinX, 0, ball.spinZ);
  });

  return (
    <group
      ref={posGroup}
      userData={{...BALL_CONTROL, seamId:'island-ball'}}
      onClick={(event) => {
        event.stopPropagation();
        const ball = ballRef.current;
        if (!ball) return;
        const ang = Math.atan2(ball.z - CARE_YARD[1], ball.x - CARE_YARD[0]) + 0.85;
        const dx = Math.cos(ang);
        const dz = Math.sin(ang);
        kickIslandBallState(ball, dx, dz, 3.7, 2.9, 'user', performance.now() / 1000);
        physicsRef.current?.kickBall(dx, dz, 3.7, 2.9);
        flyPetManager.kickIslandBall(islandId, activePetId);
        // The click already applied this kick. Do not replay its UI signal next frame.
        ball.lastUiKickSeq = flyPetManager.getBallKickSeq(islandId, activePetId);
      }}
    >
      <group ref={spinGroup}>
        <Built build={build} origin={ZERO_ORIGIN} />
      </group>
    </group>
  );
}

/** Interactive yard affordance props: wooden stick, cozy cushion, and mossy meadow log. */
function IslandProps({ propPulseRef }: { propPulseRef: RefObject<number[]> }) {
  const still = useStill();
  const refs = useRef<Array<Group | null>>([null, null, null]);

  const stickBuild = useMemo(() => {
    const b = new Builder(3705);
    b.cyl(0.028, 0.54, [0, 0.032, 0], '#8b5a34', { top: 0.022, sides: 10, rough: 0.86 }, [0, 0.35, Math.PI / 2 - 0.06]);
    b.cyl(0.017, 0.2, [0.1, 0.06, 0.06], '#7c4d2b', { top: 0.011, sides: 8, rough: 0.86 }, [0.55, 0.4, 0.95]);
    b.ball(0.042, [0.16, 0.095, 0.11], '#65a30d', { scale: [1.4, 0.35, 0.85], detail: 8 });
    return b.finish();
  }, []);

  const cushionBuild = useMemo(() => {
    const b = new Builder(3706);
    b.cyl(0.46, 0.09, [0, 0.045, 0], '#f1c6a8', { top: 0.43, sides: 20, rough: 0.92 });
    b.ball(0.42, [0, 0.088, 0], '#f8dfd0', { scale: [1.0, 0.24, 1.0], detail: 16, rough: 0.94 });
    b.ball(0.055, [0, 0.145, 0], '#d97757', { scale: [1, 0.45, 1], detail: 10, rough: 0.85 });
    return b.finish();
  }, []);

  const logBuild = useMemo(() => {
    const b = new Builder(3707);
    b.cyl(0.14, 0.72, [0, 0.13, 0], '#6f4b32', { top: 0.125, sides: 14, rough: 0.92 }, [0, 0.22, Math.PI / 2]);
    b.cyl(0.11, 0.74, [0, 0.13, 0], '#b88e65', { top: 0.105, sides: 12, rough: 0.85 }, [0, 0.22, Math.PI / 2]);
    b.ball(0.085, [-0.12, 0.24, 0.05], '#5c9444', { scale: [1.6, 0.42, 1.1], detail: 10 });
    b.ball(0.055, [0.16, 0.23, -0.04], '#70a84c', { scale: [1.3, 0.4, 1.0], detail: 10 });
    return b.finish();
  }, []);

  const builds = [stickBuild, cushionBuild, logBuild];

  useFrame(({ clock }, elapsed) => {
    if (still) return;
    const dt = Math.min(0.1, elapsed);
    const pulses = propPulseRef.current;
    const t = clock.elapsedTime;
    for (let i = 0; i < ISLAND_PROPS.length; i++) {
      const g = refs.current[i];
      if (!g || !pulses) continue;
      const p = pulses[i] ?? 0;
      if (p > 0) {
        pulses[i] = Math.max(0, p - dt * 1.45);
        const wave = Math.sin(t * 22) * p;
        if (i === 0) {
          g.rotation.set(0, wave * 0.22, wave * 0.12);
          g.position.y = Math.abs(wave) * 0.045;
        } else if (i === 1) {
          g.scale.set(1 + p * 0.06, 1 - p * 0.12, 1 + p * 0.06);
        } else {
          g.rotation.set(0, 0, wave * 0.08);
        }
      } else {
        g.rotation.set(0, 0, 0);
        g.position.y = 0;
        g.scale.setScalar(1);
      }
    }
  });

  return (
    <>
      {ISLAND_PROPS.map((prop, idx) => (
        <group
          key={prop.id}
          position={[prop.x, 0, prop.z]}
          userData={MOVING}
          onClick={(event) => {
            event.stopPropagation();
            if (propPulseRef.current) propPulseRef.current[idx] = 1.0;
          }}
        >
          <group
            ref={(node) => {
              refs.current[idx] = node;
            }}
          >
            <Built build={builds[idx]!} origin={[prop.x, 0, prop.z]} />
          </group>
        </group>
      ))}
    </>
  );
}

/** Shallow turquoise wading cove with river pebbles & live splash ripples when dogs paddle inside. */
function ShallowWaterCove({
  waterActivityRef,
}: {
  waterActivityRef: RefObject<{ level: number; x: number; z: number }>;
}) {
  const still = useStill();
  const inWorld = useSceneContext(WalkerGroundingContext);
  const surface = inWorld ? WATER_LEVEL : 0;
  const rippleRefs = useRef<Array<Mesh | null>>([null, null, null]);

  const build = useMemo(() => {
    const b = new Builder(3710);
    const r = WATER_ZONE.radius;
    if (!inWorld) {
      // Sandy outer basin & shimmering translucent shallow pool
      b.cyl(r + 0.24, 0.014, [0, 0.007, 0], '#d6c4a4', { top: r + 0.18, sides: 28, rough: 0.95, shadowless: true });
      b.cyl(r, 0.022, [0, 0.014, 0], '#38bdf8', {
        top: r * 0.98,
        sides: 28,
        rough: 0.14,
        opacity: 0.62,
        shadowless: true,
      });
      b.cyl(r * 0.62, 0.018, [0.15, 0.017, -0.1], '#7dd3fc', {
        top: r * 0.58,
        sides: 22,
        rough: 0.12,
        opacity: 0.45,
        shadowless: true,
      });
    }
    // River pebbles ringing the cove edge
    for (let i = 0; i < 16; i++) {
      const ang = (i / 16) * Math.PI * 2 + (i % 3) * 0.09;
      const pr = r + 0.05 + (i % 2) * 0.12;
      const size = 0.09 + (i % 3) * 0.032;
      b.ball(
        size,
        [Math.cos(ang) * pr, size * 0.32, Math.sin(ang) * pr],
        i % 3 === 0 ? '#9ca3af' : i % 3 === 1 ? '#b5a897' : '#cbd5e1',
        { scale: [1.35, 0.46, 0.95], detail: 10, rough: 0.85 },
        [0, ang, 0],
      );
    }
    return b.finish();
  }, [inWorld]);

  useFrame(({ clock }, elapsed) => {
    if (still) return;
    const dt = Math.min(0.1, elapsed);
    const act = waterActivityRef.current;
    if (act && act.level > 0) {
      act.level = Math.max(0, act.level - dt * 0.85);
    }
    const level = act?.level ?? 0;
    const lx = act ? Math.max(-WATER_ZONE.radius * 0.6, Math.min(WATER_ZONE.radius * 0.6, act.x - WATER_ZONE.x)) : 0;
    const lz = act ? Math.max(-WATER_ZONE.radius * 0.6, Math.min(WATER_ZONE.radius * 0.6, act.z - WATER_ZONE.z)) : 0;
    const t = clock.elapsedTime;
    const speed = 0.45 + level * 1.15;
    rippleRefs.current.forEach((mesh, idx) => {
      if (!mesh) return;
      const phase = (t * speed + idx / 3) % 1;
      const scale = 0.65 + phase * (1.8 + level * 2.8);
      mesh.position.set(level > 0.05 ? lx : 0, surface + 0.034, level > 0.05 ? lz : 0);
      mesh.scale.set(scale, scale, 1);
      mesh.visible = level > 0.04 || idx === 0;
    });
  });

  return (
    <group position={[WATER_ZONE.x, 0, WATER_ZONE.z]} userData={{...MOVING,seamId:'fluid:'+WATER_ZONE.id}}>
      <Built build={build} origin={[WATER_ZONE.x, 0, WATER_ZONE.z]} />
      {[0, 1, 2].map((idx) => (
        <mesh
          key={idx}
          ref={(node) => {
            rippleRefs.current[idx] = node;
          }}
          geometry={RIPPLE_GEO}
          material={RIPPLE_MAT}
          rotation={[-Math.PI / 2, 0, 0]}
          position={[0, 0.034, 0]}
          visible={false}
        />
      ))}
    </group>
  );
}

/** Use the island lawn beneath the rustling foliage. A second flat disc fights painted tiles for depth. */
function GrassBushZones({ grassRustleRef }: { grassRustleRef: RefObject<number[]> }) {
  const still = useStill();
  const foliageRefs = useRef<Array<Group | null>>([]);

  const foliageBuilds = useMemo(() => {
    return GRASS_ZONES.map((_, zIdx) => {
      const b = new Builder(3740 + zIdx * 11);
      // Layered bush mounds & upright tall grass blades
      for (let i = 0; i < 14; i++) {
        const ang = (i / 14) * Math.PI * 2 + zIdx * 0.5;
        const rad = 0.25 + ((i * 37) % 10) * 0.115;
        const x = Math.cos(ang) * rad;
        const z = Math.sin(ang) * rad;
        const h = 0.22 + (i % 4) * 0.07;
        b.cone(0.085 + (i % 3) * 0.02, h, [x, h * 0.5, z], i % 2 === 0 ? '#5c9444' : '#74b054', {
          sides: 7,
          rough: 0.92,
        });
      }
      // Soft bush clusters & seasonal wildflower buds
      const flowerColors = ['#fef08a', '#f9a8d4', '#e0e7ff'];
      for (let i = 0; i < 6; i++) {
        const ang = (i / 6) * Math.PI * 2 + 0.35;
        const rad = 0.42 + (i % 2) * 0.58;
        const x = Math.cos(ang) * rad;
        const z = Math.sin(ang) * rad;
        b.ball(0.22 + (i % 2) * 0.06, [x, 0.16, z], i % 2 === 0 ? '#4f863b' : '#5f9a46', {
          scale: [1.15, 0.78, 1.1],
          detail: 10,
          rough: 0.94,
        });
        b.ball(0.045, [x + 0.06, 0.31, z - 0.04], flowerColors[(i + zIdx) % flowerColors.length]!, {
          detail: 8,
          rough: 0.8,
        });
      }
      return b.finish();
    });
  }, []);

  useFrame(({ clock }, elapsed) => {
    if (still) return;
    const dt = Math.min(0.1, elapsed);
    const rustles = grassRustleRef.current;
    const t = clock.elapsedTime;
    GRASS_ZONES.forEach((_, idx) => {
      const g = foliageRefs.current[idx];
      if (!g) return;
      const cur = rustles?.[idx] ?? 0;
      if (rustles && cur > 0) {
        rustles[idx] = Math.max(0, cur - dt * 1.15);
      }
      // Pure upright breeze & rustle sway — zero X/Z tilt so no patch ever tips through the ground!
      const breezeX = Math.sin(t * 1.5 + idx * 1.4) * 0.012;
      const breezeZ = Math.cos(t * 1.2 + idx * 1.1) * 0.01;
      const rustleX = cur > 0.02 ? Math.sin(t * 14 + idx) * 0.032 * cur : 0;
      g.position.set(breezeX + rustleX, 0, breezeZ);
      g.rotation.set(0, 0, 0);
      g.scale.set(1 + cur * 0.045, 1 + Math.sin(t * 2.1 + idx) * 0.015 - cur * 0.03, 1 + cur * 0.045);
    });
  });

  return (
    <>
      {GRASS_ZONES.map((zone, idx) => (
        <group key={zone.id} position={[zone.x, 0, zone.z]} userData={MOVING}>
          <group
            ref={(node) => {
              foliageRefs.current[idx] = node;
            }}
          >
            <Built build={foliageBuilds[idx]!} origin={[zone.x, 0, zone.z]} />
          </group>
        </group>
      ))}
    </>
  );
}

/** Build handcrafted 3D geometry for each user-placeable yard item kind & color variant. */
function buildYardItemModel(kind: YardItemKind, variant: number) {
  const b = new Builder(4100 + variant * 17 + kind.charCodeAt(0) * 31);
  if (kind === 'jangdok') {
    const glaze = variant % 2 === 0 ? '#5c341d' : '#4a2917';
    const lidColor = variant % 2 === 0 ? '#6e3f23' : '#58321c';
    const scale = variant % 2 === 0 ? 1.0 : 0.84;
    // Flat stepping-stone saucer base
    b.cyl(0.32 * scale, 0.045, [0, 0.022, 0], '#8b8f94', { top: 0.3 * scale, sides: 16, rough: 0.92 });
    // Rounded glossy Korean Onggi earthenware body
    b.cyl(0.22 * scale, 0.16 * scale, [0, 0.12 * scale, 0], glaze, { top: 0.28 * scale, sides: 18, rough: 0.32 });
    b.ball(0.29 * scale, [0, 0.31 * scale, 0], glaze, { scale: [1, 1.08, 1], detail: 16, rough: 0.28 });
    b.cyl(0.24 * scale, 0.12 * scale, [0, 0.51 * scale, 0], glaze, { top: 0.21 * scale, sides: 18, rough: 0.3 });
    // Wide rim & domed Onggi lid with top knob
    b.cyl(0.26 * scale, 0.045 * scale, [0, 0.58 * scale, 0], lidColor, { top: 0.25 * scale, sides: 18, rough: 0.26 });
    b.ball(0.24 * scale, [0, 0.61 * scale, 0], lidColor, { scale: [1, 0.28, 1], detail: 14, rough: 0.26 });
    b.ball(0.048 * scale, [0, 0.68 * scale, 0], '#3e2212', { scale: [1.1, 0.72, 1.1], detail: 10, rough: 0.34 });
    return b.finish();
  }
  if (kind === 'apple') {
    const skin = variant % 3 === 1 ? '#84cc16' : variant % 3 === 2 ? '#f59e0b' : '#dc2626';
    const blush = variant % 3 === 1 ? '#bef264' : variant % 3 === 2 ? '#fde68a' : '#f87171';
    b.ball(0.125, [0, 0, 0], skin, { scale: [1.04, 0.94, 1.04], detail: 14, rough: 0.34 });
    b.ball(0.055, [0.05, 0.03, 0.06], blush, { detail: 10, rough: 0.36 });
    b.cyl(0.012, 0.06, [0, 0.13, 0], '#5c3a21', { top: 0.009, sides: 8, rough: 0.85 }, [0.1, 0, 0.15]);
    b.ball(0.046, [0.045, 0.145, 0.015], '#22c55e', { scale: [1.35, 0.32, 0.72], detail: 8, rough: 0.6 }, [0, 0.3, -0.35]);
    return b.finish();
  }
  if (kind === 'grass') {
    const flowers = ['#fef08a', '#f9a8d4', '#bfdbfe', '#fde68a'];
    for (let i = 0; i < 9; i++) {
      const ang = (i / 9) * Math.PI * 2 + variant * 0.4;
      const rad = 0.08 + (i % 3) * 0.13;
      const h = 0.2 + (i % 4) * 0.06;
      b.cone(0.075, h, [Math.cos(ang) * rad, h * 0.5, Math.sin(ang) * rad], i % 2 === 0 ? '#5c9444' : '#74b054', {
        sides: 7,
        rough: 0.92,
      });
    }
    for (let i = 0; i < 3; i++) {
      const ang = (i / 3) * Math.PI * 2 + variant;
      const x = Math.cos(ang) * 0.22;
      const z = Math.sin(ang) * 0.22;
      b.ball(0.15, [x, 0.11, z], '#4f863b', { scale: [1.15, 0.76, 1.1], detail: 10, rough: 0.94 });
      b.ball(0.042, [x, 0.23, z], flowers[(i + variant) % flowers.length]!, { detail: 8, rough: 0.75 });
    }
    return b.finish();
  }
  if (kind === 'ball') {
    const palettes: readonly [string, string, string][] = [
      ['#38bdf8', '#ffffff', '#0284c7'],
      ['#10b981', '#ecfdf5', '#fde047'],
      ['#fb7185', '#fff1f2', '#fbbf24'],
      ['#a78bfa', '#f5f3ff', '#38bdf8'],
    ];
    const [main, band, dot] = palettes[variant % palettes.length]!;
    const r = 0.16;
    b.ball(r, [0, 0, 0], main, { rough: 0.36, detail: 16 });
    b.cyl(r * 1.015, 0.05, [0, 0, 0], band, { rough: 0.4, sides: 18 });
    b.ball(r * 0.44, [0, r * 0.72, 0], dot, { rough: 0.4, detail: 12 });
    return b.finish();
  }
  if (kind === 'toy') {
    if (variant % 2 === 0) {
      // Classic creamy squeaky dog bone
      b.cyl(0.036, 0.24, [0, 0, 0], '#fef3c7', { sides: 12, rough: 0.52 }, [0, 0, Math.PI / 2]);
      b.ball(0.052, [-0.12, 0, 0.03], '#fde68a', { detail: 10, rough: 0.52 });
      b.ball(0.052, [-0.12, 0, -0.03], '#fde68a', { detail: 10, rough: 0.52 });
      b.ball(0.052, [0.12, 0, 0.03], '#fde68a', { detail: 10, rough: 0.52 });
      b.ball(0.052, [0.12, 0, -0.03], '#fde68a', { detail: 10, rough: 0.52 });
      b.cyl(0.042, 0.045, [0, 0, 0], '#fb7185', { sides: 12, rough: 0.45 }, [0, 0, Math.PI / 2]);
    } else {
      // Cute plush squeaky ring toy
      for (let i = 0; i < 10; i++) {
        const ang = (i / 10) * Math.PI * 2;
        b.ball(0.052, [Math.cos(ang) * 0.11, 0, Math.sin(ang) * 0.11], i % 2 === 0 ? '#f472b6' : '#fcd34d', {
          detail: 10,
          rough: 0.6,
        });
      }
    }
    return b.finish();
  }
  if (kind === 'box') {
    const bodyCol = variant % 2 === 0 ? '#c89b6e' : '#b88655';
    const tapeCol = variant % 2 === 0 ? '#e5c89e' : '#d6b382';
    const markCol = variant % 2 === 0 ? '#f97316' : '#38bdf8';
    b.box([0.42, 0.42, 0.42], [0, 0, 0], bodyCol, { rough: 0.86 });
    b.box([0.43, 0.04, 0.09], [0, 0.2, 0], tapeCol, { rough: 0.72 });
    b.box([0.09, 0.43, 0.04], [0, 0, 0.2], tapeCol, { rough: 0.72 });
    b.box([0.12, 0.12, 0.02], [0, 0.02, 0.215], markCol, { rough: 0.65 });
    return b.finish();
  }
  // 'cushion'
  const c1 = variant % 2 === 0 ? '#f4c7ab' : '#c7d2fe';
  const c2 = variant % 2 === 0 ? '#fde6d6' : '#e0e7ff';
  const btn = variant % 2 === 0 ? '#e07a5f' : '#6366f1';
  b.cyl(0.44, 0.085, [0, 0.042, 0], c1, { top: 0.41, sides: 20, rough: 0.92 });
  b.ball(0.4, [0, 0.085, 0], c2, { scale: [1, 0.24, 1], detail: 14, rough: 0.94 });
  b.ball(0.052, [0, 0.14, 0], btn, { scale: [1, 0.45, 1], detail: 10, rough: 0.85 });
  return b.finish();
}

/** Memoized per-item 3D geometry so adding a new yard prop never rebuilds or disposes existing items. */
const YardItemMesh = memo(function YardItemMesh({ kind, variant }: { kind: YardItemKind; variant: number }) {
  const build = useMemo(() => buildYardItemModel(kind, variant % 4), [kind, variant]);
  return <Built build={build} origin={ZERO_ORIGIN} />;
});

/** Renders all user-placed interactive yard props (`장독`, `사과`, `풀덤불`, `공`, `장난감`, `박스`, `방석`) with 60 FPS physics. */
const YardPlaygroundItems = memo(function YardPlaygroundItems({
  items,
  bodiesRef,
  physicsRef,
  roamLimits,
}: {
  items: readonly YardItemSpec[];
  bodiesRef: RefObject<Map<string, YardBodyState>>;
  physicsRef: RefObject<SajuIslandPhysics | null>;
  roamLimits: IslandRoamLimits;
}) {
  const still = useStill();
  const outerRefs = useRef<Map<string, Group | null>>(new Map());
  const spinRefs = useRef<Map<string, Group | null>>(new Map());
  const limitsRef = useRef<IslandRoamLimits>(roamLimits);
  limitsRef.current = roamLimits;

  // Sync mutable physics bodies map with React item specs without resetting velocity of existing items
  useEffect(() => {
    const map = bodiesRef.current;
    const validIds = new Set(items.map((it) => it.id));
    for (const id of Array.from(map.keys())) {
      if (!validIds.has(id)) map.delete(id);
    }
    for (const spec of items) {
      if (!map.has(spec.id)) {
        map.set(spec.id, createYardBody(spec));
      }
    }
    physicsRef.current?.syncYardItems(items, map);
  }, [items, bodiesRef, physicsRef]);

  useFrame(({ clock }, elapsed) => {
    if (still) return;
    const t = clock.elapsedTime;
    const clampedDt = Math.min(0.05, Math.max(0, elapsed));
    const map = bodiesRef.current;
    const bodyList = Array.from(map.values());
    const limits = limitsRef.current;
    const sim = physicsRef.current;
    const physicsActive = Boolean(sim && sim.stepFrame(t, elapsed));

    if (physicsActive && sim) {
      // Unified CCE-Physics / Rapier 3D rigid-body world drives all movable props & collisions
      for (const body of bodyList) {
        if (body.wobble > 0) {
          body.wobble = Math.max(0, body.wobble - clampedDt * 1.5);
        }
        const outer = outerRefs.current.get(body.id);
        const inner = spinRefs.current.get(body.id);
        if (!outer || !inner) continue;
        if (sim.syncYardItemToScene(body.id, body, outer.position, inner.quaternion, elapsed)) {
          inner.scale.setScalar(1);
          continue;
        }
        outer.position.set(body.x, body.y, body.z);
        if (body.kind === 'jangdok') {
          const w = body.wobble > 0.02 ? Math.sin(t * 20) * 0.09 * body.wobble : 0;
          inner.rotation.set(w * 0.5, body.rotY, w);
          inner.scale.setScalar(1);
        } else if (body.kind === 'grass') {
          const w = body.wobble > 0.02 ? Math.sin(t * 16) * 0.025 * body.wobble : 0;
          inner.position.set(Math.sin(t * 1.8 + body.variant) * 0.008 + w, 0, 0);
          inner.rotation.set(0, body.rotY, 0);
          inner.scale.set(1 + body.wobble * 0.06, 1 - body.wobble * 0.04, 1 + body.wobble * 0.06);
        } else if (body.kind === 'cushion') {
          inner.rotation.set(0, body.rotY, 0);
          inner.scale.set(1 + body.wobble * 0.07, 1 - body.wobble * 0.14, 1 + body.wobble * 0.07);
        }
      }
      return;
    }

    // Fallback kinematics during initial WASM boot or headless unit tests
    for (const body of bodyList) {
      stepYardBodyPhysics(body, elapsed, limits, HOUSE_RECTS);
    }

    // Soft elastic item-to-item collisions between movable objects (apples, balls, boxes, toys)
    for (let i = 0; i < bodyList.length; i++) {
      const a = bodyList[i]!;
      const metaA = yardItemMeta(a.kind);
      if (!metaA.movable) continue;
      for (let j = i + 1; j < bodyList.length; j++) {
        const b = bodyList[j]!;
        const metaB = yardItemMeta(b.kind);
        const minDist = metaA.radius + metaB.radius + 0.03;
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const d = Math.hypot(dx, dz);
        if (d > 1e-4 && d < minDist) {
          const nx = dx / d;
          const nz = dz / d;
          const overlap = minDist - d;
          if (metaB.movable) {
            a.x -= nx * overlap * 0.5;
            a.z -= nz * overlap * 0.5;
            b.x += nx * overlap * 0.5;
            b.z += nz * overlap * 0.5;
            const rel = (a.vx - b.vx) * nx + (a.vz - b.vz) * nz;
            if (rel > 0) {
              a.vx -= nx * rel * 0.72;
              a.vz -= nz * rel * 0.72;
              b.vx += nx * rel * 0.72;
              b.vz += nz * rel * 0.72;
            }
          } else {
            a.x -= nx * overlap;
            a.z -= nz * overlap;
            const radial = a.vx * nx + a.vz * nz;
            if (radial > 0) {
              a.vx -= 1.45 * radial * nx;
              a.vz -= 1.45 * radial * nz;
            }
            b.wobble = Math.max(b.wobble, 0.55);
          }
        }
      }
    }

    // Apply transforms to Three.js groups
    for (const body of bodyList) {
      const outer = outerRefs.current.get(body.id);
      const inner = spinRefs.current.get(body.id);
      if (!outer || !inner) continue;
      outer.position.set(body.x, body.y, body.z);
      if (body.kind === 'jangdok') {
        const w = body.wobble > 0.02 ? Math.sin(t * 20) * 0.09 * body.wobble : 0;
        inner.rotation.set(w * 0.5, body.rotY, w);
        inner.scale.setScalar(1);
      } else if (body.kind === 'grass') {
        const w = body.wobble > 0.02 ? Math.sin(t * 16) * 0.025 * body.wobble : 0;
        inner.position.set(Math.sin(t * 1.8 + body.variant) * 0.008 + w, 0, 0);
        inner.rotation.set(0, body.rotY, 0);
        inner.scale.set(1 + body.wobble * 0.06, 1 - body.wobble * 0.04, 1 + body.wobble * 0.06);
      } else if (body.kind === 'cushion') {
        inner.rotation.set(0, body.rotY, 0);
        inner.scale.set(1 + body.wobble * 0.07, 1 - body.wobble * 0.14, 1 + body.wobble * 0.07);
      } else {
        inner.rotation.set(body.rotX, body.rotY, body.rotZ);
        inner.scale.setScalar(1);
      }
    }
  });

  return (
    <>
      {items.map((spec) => {
        const meta = yardItemMeta(spec.kind);
        return (
          <group
            key={spec.id}
            ref={(node) => {
              if (node) {
                const isFirstMount = !outerRefs.current.has(spec.id);
                outerRefs.current.set(spec.id, node);
                if (isFirstMount) {
                  const live = bodiesRef.current.get(spec.id);
                  node.position.set(live?.x ?? spec.x, live?.y ?? meta.restY, live?.z ?? spec.z);
                }
              } else {
                outerRefs.current.delete(spec.id);
              }
            }}
            userData={{...(spec.kind === 'ball' ? BALL_CONTROL : MOVING),seamId:spec.id}}
            onClick={(event) => {
              event.stopPropagation();
              const body = bodiesRef.current.get(spec.id);
              if (!body) return;
              const ang = Math.atan2(body.z - CARE_YARD[1], body.x - CARE_YARD[0]) + 0.65 + (spec.variant % 5) * 0.4;
              const dx = Math.cos(ang);
              const dz = Math.sin(ang);
              impulseYardBody(body, dx, dz, 1.1, performance.now() / 1000);
              physicsRef.current?.kickYardItem(spec.id, dx, dz, 1.1);
            }}
          >
            <group
              ref={(node) => {
                if (node) spinRefs.current.set(spec.id, node);
                else spinRefs.current.delete(spec.id);
              }}
            >
              <YardItemMesh kind={spec.kind} variant={spec.variant} />
            </group>
          </group>
        );
      })}
    </>
  );
});

/** How a pet stands when nothing moves it: what a still scene shows. */
const REST_POSE = createPose();
/** What the motion layer is given while the engine has not loaded: a pet that only stands or walks. */
const PATROL: PetMotionSignals = {
  speed: 0,
  heading: 0,
  epg_heading: 0,
  is_sleeping: false,
  wake_stretch_remaining: 0,
  sez_active: false,
  sez_osc: 0,
  lc10a: 0,
  pam: 0,
  cpg_wave: 0,
  gaze_alert_target: 'none',
  vocal_active: false,
};

export type PeerGardenPet = NonNullable<HomeCare['pet']> & {
  primarchId?: PrimarchId;
  ecoDog?: EcoDogState;
  isVisitorPet?: boolean;
  visitorOwnerName?: string;
};

export interface ToiletGuideOrder {
  petId: string;
  untilMs: number;
  relieved: boolean;
}

interface PetBubbleScreenPos {
  x: number;
  y: number;
  visible: boolean;
  idx: number;
}

/**
 * The island's adopted pet driven by `flypet-wasm` (FlyWire v783 352-neuron connectome + gear-cortex v0.8.1).
 * Falls back safely to the lightweight front-lawn patrol during initial WASM loading or on error.
 */
function RoamingPet({
  pet,
  islandId,
  viewerId,
  targetRef,
  wateredSignal,
  primarchId,
  spawnX = PET_SPOT[0],
  spawnZ = PET_SPOT[2],
  petPosRef,
  worldPositionsRef,
  worldPeersRef,
  bubbleScreenRef,
  layer,
  petIndex = 0,
  islandBallRef,
  yardBodiesRef,
  physicsRef,
  propPulseRef,
  waterActivityRef,
  grassRustleRef,
  bowlPos = DEFAULT_BOWL_POS,
  padPos = DEFAULT_PAD_POS,
  roamLimits = ISLAND_ROAM_LIMITS,
  walkTogether = false,
  toiletGuideRef,
  tempC = null,
  isSnowing = false,
  isActive = true,
  onSelect,
}: {
  pet: PeerGardenPet;
  islandId: string;
  viewerId: string | null;
  targetRef?: RefObject<WalkerControl | null>;
  wateredSignal: number;
  primarchId?: PrimarchId;
  spawnX?: number;
  spawnZ?: number;
  petPosRef?: RefObject<readonly [number, number] | null>;
  worldPositionsRef: RefObject<Map<string, readonly [number, number]>>;
  worldPeersRef: RefObject<Map<string, PeerWorldEntry>>;
  bubbleScreenRef: RefObject<Map<string, PetBubbleScreenPos>>;
  layer?: RefObject<HTMLDivElement | null>;
  petIndex?: number;
  islandBallRef: RefObject<IslandBallState>;
  yardBodiesRef: RefObject<Map<string, YardBodyState>>;
  physicsRef: RefObject<SajuIslandPhysics | null>;
  propPulseRef: RefObject<number[]>;
  waterActivityRef: RefObject<{ level: number; x: number; z: number }>;
  grassRustleRef: RefObject<number[]>;
  bowlPos?: readonly [number, number];
  padPos?: readonly [number, number];
  roamLimits?: IslandRoamLimits;
  walkTogether?: boolean;
  toiletGuideRef?: RefObject<ToiletGuideOrder | null>;
  tempC?: number | null;
  isSnowing?: boolean;
  isActive?: boolean;
  onSelect?: () => void;
}) {
  const still = useStill();
  // Capture initial spawn coordinates ONCE per mount so parent re-renders NEVER tear down WASM or snap position!
  const initialSpawnRef = useRef<readonly [number, number]>([spawnX, spawnZ]);
  const bowlPosRef = useRef(bowlPos);
  bowlPosRef.current = bowlPos;
  const padPosRef = useRef(padPos);
  padPosRef.current = padPos;
  // On a cell with blocks stacked on it the pet stands on top of them, stepping up as it comes (see levels).
  const ground = useGround();
  const stood = useRef<number | null>(null);
  // A four-legged pet's model, read into the standard rig (`petRig.ts`). A bird's is read by `BirdModel`.
  const [rig, setRig] = useState<PetRigAdapter | null>(null);
  const [birdReady, setBirdReady] = useState(false);
  const showBird = useCallback(() => setBirdReady(true), []);
  // The breed's species as the server names it; else of the model it is drawn from, else of its name.
  const preset = useMemo(
    () => pet.species ?? speciesOfModel(pet.modelUrl) ?? inferPresetFromBreed(pet.breed),
    [pet.species, pet.modelUrl, pet.breed],
  );
  const species = useMemo(() => getSpecies(preset), [preset]);
  const isBird = species.rigType === 'avian';
  const ecoDogRef = useRef<EcoDogState | null>(pet.ecoDog ?? null);
  ecoDogRef.current = pet.ecoDog ?? null;
  const stageScale = pet.ecoDog?.stage === 0 ? 0.88 : 1.0;
  // Pet grows slightly larger and livelier as bond (careDays) increases. A species stands its own share of a dog's height.
  const targetHeight = (0.72 + Math.min(0.14, pet.careDays * 0.02)) * species.size * stageScale;
  const userIdHash = useMemo(() => hashUserId(viewerId), [viewerId]);

  // The model the species is drawn from where the breed has none of its own, and how a four-legged one carries itself.
  const model = species.modelConfig;
  const modelUrl = pet.modelUrl || model.glb.url;
  const motion = useMemo(() => (model.gait ? new PetMotion(model.gait, hashUserId(pet.id)) : null), [model.gait, pet.id]);
  const toy = useMemo(() => {
    const ball = new Mesh(TOY_GEO, TOY_MAT);
    ball.visible = false;
    return ball;
  }, []);

  usePhotoAsset(isBird ? birdReady : !!rig);

  const wasmBound = useRef(false);
  const phenotypeRef = useRef<PetPhenotype | null>(null);
  const [livePhenotype, setLivePhenotype] = useState<PetPhenotype | null>(null);
  useEffect(() => {
    if (still) return undefined;
    let live = true;
    let acquired = false;
    let unsub: (() => void) | null = null;
    void flyPetManager
      .init()
      .then(() => {
        if (!live) return;
        flyPetManager.acquire(islandId, pet.id, {
          breed: pet.breed,
          preset,
          displayName: pet.name,
          initialPos: [0, 0],
        });
        flyPetManager.recenterLocalPosition(islandId, pet.id, 0, 0, 0.35);
        if (primarchId !== undefined) {
          flyPetManager.applyPrimarch(islandId, pet.id, primarchId);
        }
        const syncPheno = () => {
          const ph = flyPetManager.getPhenotype(islandId, pet.id);
          phenotypeRef.current = ph;
          setLivePhenotype((prev) =>
            prev &&
            ph &&
            prev.lineage_id === ph.lineage_id &&
            prev.generation === ph.generation &&
            prev.primarch_id === ph.primarch_id &&
            prev.epistasis_mode === ph.epistasis_mode &&
            prev.morphology.coat_hue === ph.morphology.coat_hue &&
            prev.morphology.chubbiness === ph.morphology.chubbiness
              ? prev
              : ph,
          );
        };
        syncPheno();
        unsub = flyPetManager.subscribe(islandId, pet.id, syncPheno);
        const [initX, initZ] = initialSpawnRef.current;
        const [padX, padY] = worldToSlidingLocal(padPosRef.current[0], padPosRef.current[1], initX, initZ);
        flyPetManager.setPadPos(islandId, pet.id, padX, padY);
        const eatSpot = computeBowlEatSpot(bowlPosRef.current);
        const [bx, by] = worldToSlidingLocal(eatSpot[0], eatSpot[2], initX, initZ);
        if (pet.fedToday) {
          flyPetManager.fillFoodBowl(islandId, pet.id, bx, by, 0.6);
        } else {
          flyPetManager.syncFoodBowlCoords(islandId, pet.id, bx, by);
        }
        acquired = true;
        wasmBound.current = true;
      })
      .catch(() => {
        wasmBound.current = false;
      });
    return () => {
      live = false;
      wasmBound.current = false;
      unsub?.();
      if (acquired) {
        flyPetManager.release(islandId, pet.id);
      }
    };
  }, [islandId, pet.id, pet.breed, pet.name, preset, primarchId, still]);

  const bubbleDomRef = useRef<{ root: HTMLDivElement; name: HTMLSpanElement; text: HTMLSpanElement } | null>(null);
  const bubbleProjectVec = useMemo(() => new Vector3(), []);

  // Mount crisp high-DPI DOM speech bubble into the stage overlay layer with warm distinct pet palette.
  useEffect(() => {
    const host = layer?.current;
    if (!host || typeof document === 'undefined') {
      bubbleDomRef.current = null;
      return undefined;
    }
    const root = document.createElement('div');
    root.className = 'mg-pet-bubble';
    root.dataset['petBubble'] = pet.id;
    if (pet.isVisitorPet) root.dataset['visitorPet'] = 'true';
    root.hidden = true;
    const bodyEl = document.createElement('div');
    bodyEl.className = 'mg-pet-bubble-body';
    const nameEl = document.createElement('span');
    nameEl.className = 'mg-pet-bubble-name';
    nameEl.textContent = pet.isVisitorPet
      ? `🐾 ${pet.name}${pet.visitorOwnerName ? ` · ${pet.visitorOwnerName}의 펫` : ' · 놀러옴'}`
      : `🐾 ${pet.name}`;
    const textEl = document.createElement('span');
    textEl.className = 'mg-pet-bubble-text';
    bodyEl.append(nameEl, textEl);
    const tailEl = document.createElement('span');
    tailEl.className = 'mg-pet-bubble-tail';
    tailEl.setAttribute('aria-hidden', 'true');
    root.append(bodyEl, tailEl);
    host.appendChild(root);
    bubbleDomRef.current = { root, name: nameEl, text: textEl };
    return () => {
      bubbleScreenRef.current?.delete(pet.id);
      root.remove();
      bubbleDomRef.current = null;
    };
  }, [layer, pet.id, pet.name, pet.isVisitorPet, pet.visitorOwnerName, bubbleScreenRef]);

  const dynamicBubbleRef = useRef<{ key: string; mat: SpriteMaterial | null; width: number; height: number }>({
    key: '',
    mat: null,
    width: 1.6,
    height: 0.56,
  });
  useEffect(
    () => () => {
      dynamicBubbleRef.current.mat?.map?.dispose();
      dynamicBubbleRef.current.mat?.dispose();
      dynamicBubbleRef.current = { key: '', mat: null, width: 1.6, height: 0.56 };
    },
    [],
  );

  // The breed's own model file, else its species': jointed by the standard bones, so the six motions and the
  // connectome layers move every four-legged pet alike.
  useEffect(() => {
    if (isBird) return undefined;
    let live = true;
    let made: PetRigAdapter | null = null;
    const show = (next: PetRigAdapter) => {
      if (!live) {
        next.dispose();
        return;
      }
      made = next;
      setRig(next);
    };
    loadDecorModel(modelUrl).then(
      (scene) => {
        if (!live) return;
        try {
          const copy = cloneSkinned(scene);
          copy.traverse((part) => {
            part.castShadow = true;
            part.receiveShadow = true;
          });
          const adapted = adaptGlbRig(copy, {
            height: targetHeight,
            animations: scene.animations,
            bones: model.glb.bones,
            clips: model.glb.clips,
            strides: stridesOf(modelUrl),
          });
          applyPhenotypeToGlbRig(adapted, phenotypeRef.current, 1);
          show(adapted);
        } catch {
          // A file that is not a pet's model draws nothing.
        }
      },
      () => undefined,
    );
    return () => {
      live = false;
      made?.dispose();
      setRig((current) => (current === made ? null : current));
    };
  }, [modelUrl, targetHeight, isBird, model]);

  // v4.2 Immediate refresh hook: sync GLB genetic shader uniforms & scales immediately when phenotype updates!
  useEffect(() => {
    if (rig && rig.kind === 'glb') {
      applyPhenotypeToGlbRig(rig, phenotypeRef.current ?? livePhenotype, 1);
    }
  }, [rig, livePhenotype]);

  const holder = useRef<Group>(null);
  const body = useRef<Group>(null);
  const bubble = useRef<Sprite>(null);
  const hearts = useRef<Group>(null);
  const splashDrops = useRef<Group>(null);
  const scentMotes = useRef<Group>(null);
  const yard = useRef<Group>(null);
  const poseRef = useRef<SpeciesPose | null>(null);
  const curiosityGrid = useMemo(() => new IslandCuriosityGrid(), [pet.id]);
  const selfIdHash = useMemo(() => hashUserId(pet.id), [pet.id]);
  // The toy lies in the yard, or hangs from the mouth socket of whatever rig holds it.
  useEffect(() => {
    yard.current?.add(toy);
    return () => {
      toy.removeFromParent();
    };
  }, [toy]);
  const moodBoost = (pet.fedToday ? 1 : 0) + (pet.pattedToday ? 1 : 0);

  const roam = useRef({
    x: initialSpawnRef.current[0],
    z: initialSpawnRef.current[1],
    renderX: initialSpawnRef.current[0],
    renderZ: initialSpawnRef.current[1],
    anchorX: initialSpawnRef.current[0],
    anchorZ: initialSpawnRef.current[1],
    altitudeY: species.habitat.minY,
    yaw: 0.35,
    goalX: initialSpawnRef.current[0],
    goalZ: initialSpawnRef.current[1],
    mode: 'idle' as 'idle' | 'walk',
    wait: 1.4,
    hop: 0,
    celebrate: 0,
    recall: 0,
    lastCallUntilMs: 0,
    eatDrive: 0,
    bowlExpect: 0,
    lastFoodFillSeq: 0,
    prevFoodAmount: pet.fedToday ? 0.6 : 0,
    wasEating: false,
    bellyBlend: 0,
    cuddleBlend: 0,
    nudgeBlend: 0,
    waterBlend: 0,
    sniffBlend: 0,
    blockedCooldown: 0,
    slideDirX: 0,
    slideDirZ: 0,
    touchedBalls: new WeakSet<IslandBallState | YardBodyState>(),
    lastYardTouchSec: -10,
    lastPropTouchSec: -10,
    lastPeerTouchSec: -10,
    propTargetIdx: selfIdHash % ISLAND_PROPS.length,
    lastWalkerX: Number.NaN,
    lastWalkerZ: Number.NaN,
    walkerActiveTimer: 0,
    seed: (hashUserId(pet.id) % 997) + 17,
    prevFed: pet.fedToday,
    prevPat: pet.pattedToday,
    prevWater: wateredSignal,
    lastEcoUtt: pet.ecoDog?.last_utterance?.trim() ?? '',
    ecoBubbleTimer: 0,
  });

  // Set initial Three.js group transform ONCE on mount so React re-renders NEVER snap the moving pet back to spawn!
  useLayoutEffect(() => {
    const g = holder.current;
    if (g) {
      g.position.set(roam.current.renderX, 0, roam.current.renderZ);
      g.rotation.set(0, roam.current.yaw, 0);
    }
  }, []);

  useEffect(() => {
    const map = worldPositionsRef.current;
    const peers = worldPeersRef.current;
    map.set(pet.id, [roam.current.x, roam.current.z]);
    peers.set(pet.id, {
      id: pet.id,
      idHash: selfIdHash,
      x: roam.current.x,
      z: roam.current.z,
      activity: PET_ACTION.ROAM,
    });
    return () => {
      map.delete(pet.id);
      peers.delete(pet.id);
    };
  }, [pet.id, selfIdHash, worldPositionsRef, worldPeersRef]);

  // React cheerfully when fed, patted, or when the garden plant is watered, forwarding pulses to FlyPet.
  useEffect(() => {
    const state = roam.current;
    const newlyFed = pet.fedToday && !state.prevFed;
    const newlyPat = pet.pattedToday && !state.prevPat;
    const watered = wateredSignal > state.prevWater;
    const eatSpot = computeBowlEatSpot(bowlPosRef.current);
    if (newlyFed) {
      const [bx, by] = worldToSlidingLocal(eatSpot[0], eatSpot[2], state.anchorX, state.anchorZ);
      flyPetManager.fillFoodBowl(islandId, pet.id, bx, by, 1.0);
      state.eatDrive = EAT_DRIVE_MAX_SECONDS;
    }
    if (newlyPat) {
      flyPetManager.triggerAction(islandId, pet.id, ACTION.PET, { userIdHash });
    }
    if (newlyFed || newlyPat || watered) {
      state.celebrate = 1.8;
      state.wait = 0.25;
      if (watered) {
        const [px, py] = worldToSlidingLocal(PLANT_SPOT[0] + 0.52, PLANT_SPOT[2] + 0.42, state.anchorX, state.anchorZ);
        flyPetManager.triggerAction(islandId, pet.id, ACTION.CALL, {
          targetX: px,
          targetY: py,
          userIdHash,
          strength: 0.75,
        });
        state.goalX = PLANT_SPOT[0] + 0.52;
        state.goalZ = PLANT_SPOT[2] + 0.42;
        state.mode = 'walk';
      }
    }
    state.prevFed = pet.fedToday;
    state.prevPat = pet.pattedToday;
    state.prevWater = wateredSignal;
  }, [pet.fedToday, pet.pattedToday, wateredSignal, islandId, pet.id, userIdHash]);

  const nextRandom = () => {
    roam.current.seed = (roam.current.seed * 1664525 + 1013904223) >>> 0;
    return roam.current.seed / 4294967296;
  };

  /** Pick an exploratory destination across the wide island meadow & paths (well beyond the small front yard). */
  const pickGoal = () => {
    const baseRadius = moodBoost > 0 ? 10.5 : 8.5;
    for (let attempt = 0; attempt < 12; attempt++) {
      const angle = nextRandom() * Math.PI * 2;
      const dist = 1.6 + Math.sqrt(nextRandom()) * (baseRadius - 1.6);
      const rawX = 0 + Math.cos(angle) * dist;
      const rawZ = 4.6 + Math.sin(angle) * dist * 0.92;
      const [gx, gz] = clampPetToIsland(rawX, rawZ, roamLimits);
      if (Math.hypot(gx - roam.current.x, gz - roam.current.z) > 1.4) {
        return [gx, gz] as const;
      }
    }
    return [PET_SPOT[0], PET_SPOT[2]] as const;
  };

  useFrame(({ camera, size, clock }, elapsed) => {
    const group = holder.current;
    const inner = body.current;
    if (!group || !inner) return;
    if (still) {
      group.position.set(PET_SPOT[0], 0, PET_SPOT[2]);
      group.rotation.set(0, 0.35, 0);
      inner.position.set(0, 0, 0);
      inner.rotation.set(0, 0, 0);
      inner.scale.setScalar(1);
      if (bubble.current) bubble.current.visible = false;
      if (bubbleDomRef.current) bubbleDomRef.current.root.hidden = true;
      if (hearts.current) hearts.current.visible = false;
      if (splashDrops.current) splashDrops.current.visible = false;
      if (scentMotes.current) scentMotes.current.visible = false;
      toy.visible = false;
      rig?.pose(REST_POSE, 0);
      return;
    }

    const delta = Math.min(0.1, elapsed);
    const state = roam.current;
    const t = clock.elapsedTime;
    const fallbackAngle = ((hashUserId(pet.id) % 360) * Math.PI) / 180;
    const sideSign = (selfIdHash & 1) === 0 ? 1 : -1;
    const bowlEatSpot = computeBowlEatSpot(bowlPos);
    const liveBowlSpot: V3 = [bowlPos[0], 0, bowlPos[1]];
    const livePadSpot: V3 = [padPos[0], 0, padPos[1]];
    const isCold = isSnowing || (tempC !== null && tempC <= 7.0);
    const isWarm = tempC !== null && tempC >= 22.0;

    if (state.celebrate > 0) state.celebrate = Math.max(0, state.celebrate - delta);
    if (state.recall > 0) state.recall = Math.max(0, state.recall - delta);
    if (state.eatDrive > 0) state.eatDrive = Math.max(0, state.eatDrive - delta);
    if (state.bowlExpect > 0) state.bowlExpect = Math.max(0, state.bowlExpect - delta);
    if (state.blockedCooldown > 0) state.blockedCooldown = Math.max(0, state.blockedCooldown - delta);

    const walkerAt = targetRef?.current?.at ?? null;
    const activePulse = flyPetManager.getActivePulseAction(islandId, pet.id);
    if (activePulse && activePulse.action === ACTION.CALL && activePulse.untilMs !== state.lastCallUntilMs) {
      state.lastCallUntilMs = activePulse.untilMs;
      state.recall = RECALL_MAX_SECONDS;
      state.bowlExpect = 0;
    }

    // What the motion layer reads this frame (the engine's snapshot, or the patrol standing in for it), and the hop of
    // a pet just fed or patted, as a share of its height.
    let signals: PetMotionSignals = PATROL;
    let hop = 0;

    const canUseWasm = wasmBound.current && flyPetManager.has(islandId, pet.id);
    const prevSnap = canUseWasm ? flyPetManager.getSnapshot(islandId, pet.id) : null;
    const ownerAbsent = canUseWasm ? flyPetManager.isAbsent(islandId, pet.id) : false;
    const foodCue = canUseWasm
      ? flyPetManager.getFoodCueState(islandId, pet.id)
      : { fillSeq: 0, cueActive: false, foodAmount: 0 };
    const liveFoodAmount = Math.max(prevSnap?.food_amount ?? 0, foodCue.foodAmount);

    if (foodCue.fillSeq !== state.lastFoodFillSeq) {
      state.lastFoodFillSeq = foodCue.fillSeq;
      state.celebrate = Math.max(state.celebrate, 1.55);
      state.recall = 0;
      if (liveFoodAmount > 0.01) {
        state.eatDrive = EAT_DRIVE_MAX_SECONDS;
        state.bowlExpect = 0;
      } else {
        // Owner said "맘마" while bowl is empty: trot eagerly to the empty bowl and hop expectantly!
        state.bowlExpect = 4.2;
      }
    } else if (liveFoodAmount > state.prevFoodAmount + 0.05) {
      state.eatDrive = EAT_DRIVE_MAX_SECONDS;
      state.celebrate = Math.max(state.celebrate, 1.2);
    } else if (activePulse?.action === ACTION.TREAT && liveFoodAmount > 0.01) {
      state.eatDrive = Math.max(state.eatDrive, EAT_DRIVE_MAX_SECONDS);
    }
    if (liveFoodAmount <= 0.01 || (prevSnap && prevSnap.hunger <= SEZ_STOP_HUNGER && !prevSnap.sez_active && !foodCue.cueActive)) {
      state.eatDrive = 0;
    }
    state.prevFoodAmount = liveFoodAmount;

    const standoffDist = Math.max(OWNER_STANDOFF_DIST, species.defaultParams.r_target * WORLD_PER_FLY + 0.65);
    const arrivalDist = standoffDist + 0.28;
    const distToOwner = walkerAt ? Math.hypot(walkerAt[0] - state.x, walkerAt[2] - state.z) : Infinity;

    // Active guided toilet outing (`화장실 같이 가기`): walk together with the owner to the PeePad and relieve bladder!
    const nowMs = performance.now();
    const toiletOrder = toiletGuideRef?.current ?? null;
    const goingToToilet = Boolean(
      toiletOrder && toiletOrder.petId === pet.id && nowMs < toiletOrder.untilMs && !toiletOrder.relieved,
    );
    const distToPad = Math.hypot(livePadSpot[0] - state.x, livePadSpot[2] - state.z);
    if (goingToToilet && toiletOrder && distToPad <= 0.56) {
      toiletOrder.relieved = true;
      flyPetManager.relieveBladder(islandId, pet.id, userIdHash);
      state.celebrate = Math.max(state.celebrate, 1.8);
      state.wait = 1.6;
    }

    // Active leash/heel walk mode (`산책하기` or visiting owner's own pet staying close): dog eagerly walks with the owner!
    const heelWalkMode = !ownerAbsent && !goingToToilet && !!walkerAt && ((walkTogether && isActive) || Boolean(pet.isVisitorPet && distToOwner > 3.6));

    // Detect whether the player avatar is actively walking so the pet trots along when walking,
    // yet freely explores/plays/splashes/bonds autonomously when the player watches!
    if (walkerAt) {
      if (Number.isFinite(state.lastWalkerX)) {
        const wMove = Math.hypot(walkerAt[0] - state.lastWalkerX, walkerAt[2] - state.lastWalkerZ);
        if (wMove > 0.015) state.walkerActiveTimer = 2.6;
      }
      state.lastWalkerX = walkerAt[0];
      state.lastWalkerZ = walkerAt[2];
    }
    if (state.walkerActiveTimer > 0) state.walkerActiveTimer = Math.max(0, state.walkerActiveTimer - delta);

    // Clear active recall gracefully once the pet runs up beside the owner (never inside the owner!) and celebrate!
    if (state.recall > 0 && walkerAt && distToOwner <= arrivalDist) {
      state.recall = 0;
      state.celebrate = Math.max(state.celebrate, 1.25);
      state.wait = 1.8;
    }

    // -----------------------------------------------------------------------
    // 3D Island Environmental Affordance Sensing & Placed Yard Props Physics
    // -----------------------------------------------------------------------
    const novelty = curiosityGrid.observe(state.x, state.z, delta);
    const ball = islandBallRef.current;
    const ballDist = ball ? Math.hypot(ball.x - state.x, ball.z - state.z) : 12;
    const ballSpeed = ball ? Math.hypot(ball.vx, ball.vz) : 0;
    let restingBall: PlayBall | null = ball && ballSpeed === 0 && ball.vy === 0 ? ball : null;
    let restingBallDist = restingBall ? ballDist : Infinity;
    const nearestProp = inspectNearestProp(state.x, state.z);
    const waterInfo = inspectWaterProximity(state.x, state.z);
    const grassInfo = inspectGrassProximity(state.x, state.z);
    const nearestPeer = findNearestPeer(pet.id, state.x, state.z, worldPeersRef.current);

    // Inspect user-placed interactive yard objects (`장독`, `사과`, `풀덤불`, `공`, `장난감`, `박스`, `방석`)
    let nearestYardPlayable: YardBodyState | null = null;
    let nearestYardPlayableDist = Infinity;
    let nearestYardCushion: YardBodyState | null = null;
    let nearestYardCushionDist = Infinity;
    let inPlacedGrass = false;
    let onWarmCushion = false;
    let yardInteraction = false;
    const yardBodies = yardBodiesRef.current;
    if (yardBodies && yardBodies.size > 0) {
      for (const body of yardBodies.values()) {
        const meta = yardItemMeta(body.kind);
        const d = Math.hypot(body.x - state.x, body.z - state.z);
        if (body.kind === 'grass' && d <= meta.radius + 0.35) {
          inPlacedGrass = true;
          body.wobble = Math.max(body.wobble, 0.72);
        }
        if (body.kind === 'cushion') {
          if (d < nearestYardCushionDist) {
            nearestYardCushionDist = d;
            nearestYardCushion = body;
          }
          if (d <= meta.radius + 0.35) {
            onWarmCushion = true;
            body.wobble = Math.max(body.wobble, 0.6);
          }
        }
        if (meta.movable && d < nearestYardPlayableDist) {
          nearestYardPlayableDist = d;
          nearestYardPlayable = body;
        }
        // Ball contacts already transfer momentum through the pet capsule. A second
        // proximity impulse here would keep launching the ball as the pet followed it.
        if (body.kind === 'ball') {
          if (d < restingBallDist && body.vx === 0 && body.vy === 0 && body.vz === 0) {
            restingBall = body;
            restingBallDist = d;
          }
          if (d > meta.radius + 0.54) state.touchedBalls.delete(body);
          if (!prevSnap?.is_sleeping && !state.touchedBalls.has(body) && d < meta.radius + 0.3 && body.y < meta.restY + 0.28) {
            state.touchedBalls.add(body);
            yardInteraction = true;
            state.celebrate = Math.max(state.celebrate, 0.45);
          }
          continue;
        }
        if (!prevSnap?.is_sleeping && d < meta.radius + 0.44 && t - state.lastYardTouchSec > 0.95 && t - body.lastTouchSec > 0.75) {
          state.lastYardTouchSec = t;
          const aimPeer = nearestPeer && nearestPeer.dist < 7.5 ? nearestPeer.peer : null;
          const pushX = aimPeer ? aimPeer.x - body.x : Math.sin(state.yaw) + (nextRandom() - 0.5) * 0.65;
          const pushZ = aimPeer ? aimPeer.z - body.z : Math.cos(state.yaw) + (nextRandom() - 0.5) * 0.65;
          const kickStrength = body.kind === 'box' ? 0.95 : 1.0;
          impulseYardBody(body, pushX, pushZ, kickStrength, t);
          physicsRef.current?.kickYardItem(body.id, pushX, pushZ, kickStrength);
          if (meta.movable) {
            yardInteraction = true;
            state.celebrate = Math.max(state.celebrate, 0.45);
          }
        }
      }
    }
    const defaultCushion = ISLAND_PROPS[1];
    if (defaultCushion && Math.hypot(defaultCushion.x - state.x, defaultCushion.z - state.z) <= defaultCushion.radius + 0.35) {
      onWarmCushion = true;
    }

    let ballInteraction = false;
    let propInteraction = false;
    let peerInteraction = false;
    // Notify cognition once per encounter without injecting a new kick on approach.
    if (ball && ballDist > 0.68) state.touchedBalls.delete(ball);
    if (ball && !state.touchedBalls.has(ball) && !prevSnap?.is_sleeping &&
        ballDist < ISLAND_BALL_RADIUS + 0.3 && ball.y < ISLAND_BALL_RADIUS + 0.28) {
      state.touchedBalls.add(ball);
      ballInteraction = true;
      state.celebrate = Math.max(state.celebrate, 0.55);
    }

    // Physical prop interaction pulse (stick wobble, cushion squish, mossy log nudge)
    if (!prevSnap?.is_sleeping && nearestProp.dist < nearestProp.prop.radius + 0.48 && t - state.lastPropTouchSec > 1.35) {
      state.lastPropTouchSec = t;
      if (propPulseRef.current) {
        propPulseRef.current[nearestProp.prop.kind - 1] = 1.0;
      }
      propInteraction = true;
      if (nextRandom() < 0.35) {
        state.propTargetIdx = (state.propTargetIdx + 1) % ISLAND_PROPS.length;
      }
    }

    // Live water cove ripple & grass bush rustle feedback when dog is inside the zone
    if (waterInfo.inWater && waterActivityRef.current) {
      waterActivityRef.current.level = Math.max(waterActivityRef.current.level, 0.92);
      waterActivityRef.current.x = state.x;
      waterActivityRef.current.z = state.z;
    }
    if (grassInfo.inGrass && grassRustleRef.current) {
      grassRustleRef.current[grassInfo.zoneIndex] = Math.max(grassRustleRef.current[grassInfo.zoneIndex] ?? 0, 0.9);
    }

    // Social contact interaction with a nearby peer dog
    if (nearestPeer && nearestPeer.dist < 1.65 && t - state.lastPeerTouchSec > 1.45) {
      state.lastPeerTouchSec = t;
      peerInteraction = true;
    }

    const effectiveBallDist = Math.min(ballDist, nearestYardPlayableDist);
    const cortexDecision: PetCognitionDecision | null = canUseWasm
      ? flyPetManager.stepPetEnv(islandId, pet.id, {
          ball_dist: effectiveBallDist,
          ball_speed: ballSpeed,
          ball_interaction: ballInteraction || yardInteraction,
          prop_dist: nearestProp.dist,
          prop_kind: nearestProp.prop.kind,
          prop_interaction: propInteraction,
          in_water: waterInfo.inWater,
          water_dist: waterInfo.dist,
          in_grass: grassInfo.inGrass || inPlacedGrass,
          grass_dist: inPlacedGrass ? 0 : grassInfo.dist,
          novelty,
          peer_id_hash: nearestPeer ? nearestPeer.peer.idHash : 0,
          peer_dist: nearestPeer ? nearestPeer.dist : 16,
          peer_activity: nearestPeer ? nearestPeer.peer.activity : 0,
          peer_interaction: peerInteraction,
          owner_dist: Number.isFinite(distToOwner) ? distToOwner : 12,
          user_talk_salience: 0,
          allow_speak: true,
        })
      : null;

    const recalling = !ownerAbsent && !goingToToilet && state.recall > 0 && !!walkerAt;
    const wantsFood =
      !ownerAbsent &&
      !goingToToilet &&
      !heelWalkMode &&
      prevSnap !== null &&
      liveFoodAmount > 0.01 &&
      (prevSnap.sez_active ||
        prevSnap.hunger >= SEZ_START_HUNGER ||
        (state.eatDrive > 0 && (prevSnap.hunger > SEZ_STOP_HUNGER || foodCue.cueActive)));
    const hungryForBowl = !recalling && wantsFood;
    const expectingEmptyBowl = !ownerAbsent && !goingToToilet && !heelWalkMode && !recalling && !hungryForBowl && state.bowlExpect > 0;
    const distToBowl = Math.hypot(bowlEatSpot[0] - state.x, bowlEatSpot[2] - state.z);
    const atBowl = hungryForBowl && distToBowl <= 0.22;
    const atEmptyBowl = expectingEmptyBowl && distToBowl <= 0.36;
    const activeAutonomous =
      cortexDecision !== null &&
      (cortexDecision.action_code === PET_ACTION.BALL_PLAY ||
        cortexDecision.action_code === PET_ACTION.PROP_PLAY ||
        cortexDecision.action_code === PET_ACTION.WATER_PLAY ||
        cortexDecision.action_code === PET_ACTION.GRASS_SNIFF ||
        (cortexDecision.action_code === PET_ACTION.SOCIAL_BOND && nearestPeer !== null) ||
        cortexDecision.action_code === PET_ACTION.REST ||
        cortexDecision.action_code === PET_ACTION.ROAM);
    const followingOwner =
      !ownerAbsent &&
      !goingToToilet &&
      !recalling &&
      !hungryForBowl &&
      !expectingEmptyBowl &&
      !!walkerAt &&
      (heelWalkMode || state.walkerActiveTimer > 0 || !activeAutonomous) &&
      (heelWalkMode || distToOwner <= FOLLOW_NOTICE_RANGE) &&
      distToOwner > standoffDist + 0.28;

    let rawGoalX: number;
    let rawGoalZ: number;
    let ballTarget: PlayBall | null = null;
    let autonomousTrot = false;
    let autonomousPace = 1.45;
    if (ownerAbsent) {
      rawGoalX = DOOR_SPOT[0];
      rawGoalZ = DOOR_SPOT[2];
    } else if (goingToToilet) {
      rawGoalX = livePadSpot[0];
      rawGoalZ = livePadSpot[2];
      autonomousTrot = distToPad > 0.45;
      autonomousPace = 1.95;
    } else if (recalling && walkerAt) {
      // Stop comfortably BESIDE the player at `standoffDist` rather than walking into the player's body!
      const [sx, sz] = computeStandoffTarget(state.x, state.z, walkerAt[0], walkerAt[2], standoffDist, fallbackAngle);
      rawGoalX = sx;
      rawGoalZ = sz;
      state.goalX = rawGoalX;
      state.goalZ = rawGoalZ;
      state.wait = 0.8;
    } else if (hungryForBowl || expectingEmptyBowl) {
      rawGoalX = bowlEatSpot[0];
      rawGoalZ = bowlEatSpot[2];
    } else if (followingOwner && walkerAt) {
      const sideAng = fallbackAngle + (heelWalkMode ? sideSign * 0.55 : 0);
      const [sx, sz] = computeStandoffTarget(state.x, state.z, walkerAt[0], walkerAt[2], standoffDist, sideAng);
      rawGoalX = sx;
      rawGoalZ = sz;
      if (heelWalkMode) {
        autonomousTrot = distToOwner > standoffDist + 0.42;
        autonomousPace = distToOwner > 4.2 ? 2.85 : 2.15;
      }
      state.wait = 0.8;
    } else if (heelWalkMode && walkerAt) {
      // Already right beside owner while walking together: stand attentively beside them!
      rawGoalX = state.x;
      rawGoalZ = state.z;
    } else if (cortexDecision) {
      const act = cortexDecision.action_code;
      if (act === PET_ACTION.BALL_PLAY && (ball || nearestYardPlayable)) {
        if (nearestYardPlayable && nearestYardPlayableDist < ballDist - 0.6) {
          if (nearestYardPlayable.kind === 'ball') ballTarget = nearestYardPlayable;
          rawGoalX = nearestYardPlayable.x;
          rawGoalZ = nearestYardPlayable.z;
          autonomousTrot = nearestYardPlayableDist > 0.38;
          autonomousPace = 1.95;
        } else if (ball) {
          ballTarget = ball;
          rawGoalX = ball.x;
          rawGoalZ = ball.z;
          autonomousTrot = ballDist > 0.35;
          autonomousPace = 2.05;
        } else {
          rawGoalX = state.x;
          rawGoalZ = state.z;
        }
      } else if (act === PET_ACTION.PROP_PLAY) {
        if (nearestYardPlayable && nearestYardPlayableDist < 6.5) {
          if (nearestYardPlayable.kind === 'ball') ballTarget = nearestYardPlayable;
          rawGoalX = nearestYardPlayable.x;
          rawGoalZ = nearestYardPlayable.z;
          autonomousTrot = nearestYardPlayableDist > 0.42;
          autonomousPace = 1.6;
        } else {
          const chosenProp = ISLAND_PROPS[state.propTargetIdx % ISLAND_PROPS.length] ?? nearestProp.prop;
          const ang = Math.atan2(state.z - chosenProp.z, state.x - chosenProp.x);
          const holdR = chosenProp.radius + 0.22;
          rawGoalX = chosenProp.x + Math.cos(ang) * holdR;
          rawGoalZ = chosenProp.z + Math.sin(ang) * holdR;
          autonomousTrot = Math.hypot(rawGoalX - state.x, rawGoalZ - state.z) > 0.42;
          autonomousPace = 1.45;
        }
      } else if (act === PET_ACTION.WATER_PLAY && !isCold) {
        const orbitAng = t * 0.75 + (selfIdHash % 7);
        rawGoalX = WATER_ZONE.x + Math.cos(orbitAng) * 0.72;
        rawGoalZ = WATER_ZONE.z + Math.sin(orbitAng) * 0.72;
        autonomousTrot = Math.hypot(rawGoalX - state.x, rawGoalZ - state.z) > 0.35;
        autonomousPace = waterInfo.inWater ? 1.15 : isWarm ? 1.95 : 1.75;
      } else if (act === PET_ACTION.GRASS_SNIFF) {
        const z = grassInfo.zone;
        const sniffAng = t * 0.55 + (selfIdHash % 11);
        rawGoalX = z.x + Math.cos(sniffAng) * 0.65;
        rawGoalZ = z.z + Math.sin(sniffAng) * 0.65;
        autonomousTrot = Math.hypot(rawGoalX - state.x, rawGoalZ - state.z) > 0.32;
        autonomousPace = grassInfo.inGrass ? 0.85 : 1.55;
      } else if (act === PET_ACTION.SOCIAL_BOND && nearestPeer) {
        const peer = nearestPeer.peer;
        const mode = cortexDecision.social_sub_mode;
        if (mode === 'co_play' && ball && Math.hypot(ball.x - peer.x, ball.z - peer.z) < 7.5) {
          ballTarget = ball;
          rawGoalX = ball.x;
          rawGoalZ = ball.z;
          autonomousTrot = ballDist > 0.38;
          autonomousPace = 1.95;
        } else if (mode === 'co_rest') {
          const [px, pz] = computeStandoffTarget(state.x, state.z, peer.x, peer.z, 1.06, fallbackAngle);
          rawGoalX = px;
          rawGoalZ = pz;
          autonomousTrot = Math.hypot(px - state.x, pz - state.z) > 0.48;
          autonomousPace = 1.05;
        } else if (mode === 'follow') {
          const [px, pz] = computeStandoffTarget(state.x, state.z, peer.x, peer.z, 1.2, fallbackAngle);
          rawGoalX = px;
          rawGoalZ = pz;
          autonomousTrot = Math.hypot(px - state.x, pz - state.z) > 0.48;
          autonomousPace = 1.65;
        } else {
          // 'sniff' or playful circle hello
          const [px, pz] = computeStandoffTarget(state.x, state.z, peer.x, peer.z, 1.02, fallbackAngle);
          rawGoalX = px;
          rawGoalZ = pz;
          autonomousTrot = Math.hypot(px - state.x, pz - state.z) > 0.42;
          autonomousPace = 1.5;
        }
      } else if (act === PET_ACTION.REST || (act === PET_ACTION.WATER_PLAY && isCold)) {
        // When chilly or resting, seek the nearest cozy cushion (placed or default)!
        const warmSpot = nearestYardCushion && nearestYardCushionDist < 6.5 ? nearestYardCushion : defaultCushion;
        if (warmSpot && Math.hypot(warmSpot.x - state.x, warmSpot.z - state.z) < (isCold ? 7.5 : 3.8)) {
          rawGoalX = warmSpot.x + 0.16 * sideSign;
          rawGoalZ = warmSpot.z + 0.14;
          autonomousTrot = Math.hypot(rawGoalX - state.x, rawGoalZ - state.z) > 0.45;
          autonomousPace = 1.1;
        } else {
          rawGoalX = state.x;
          rawGoalZ = state.z;
        }
      } else {
        // Curiosity-driven free exploration toward unexplored island sectors
        state.wait -= delta;
        if (state.wait <= 0 || Math.hypot(state.goalX - state.x, state.goalZ - state.z) < 0.75) {
          [state.goalX, state.goalZ] = curiosityGrid.pickCuriousGoal(
            state.x,
            state.z,
            roamLimits,
            nextRandom,
          );
          state.wait = (moodBoost > 0 ? 3.2 : 4.4) + nextRandom() * 3.4;
        }
        rawGoalX = state.goalX;
        rawGoalZ = state.goalZ;
        autonomousTrot = Math.hypot(rawGoalX - state.x, rawGoalZ - state.z) > 0.55;
        autonomousPace = isSnowing ? 1.65 : 1.38;
      }
    } else if (!ownerAbsent && walkerAt && distToOwner <= standoffDist + 0.32) {
      // Already standing right beside the owner: hold position cleanly outside personal space rather than overlapping!
      rawGoalX = state.x;
      rawGoalZ = state.z;
    } else {
      state.wait -= delta;
      if (state.wait <= 0 || Math.hypot(state.goalX - state.x, state.goalZ - state.z) < 0.75) {
        [state.goalX, state.goalZ] = pickGoal();
        state.wait = (moodBoost > 0 ? 3.0 : 4.2) + nextRandom() * 3.8;
      }
      rawGoalX = state.goalX;
      rawGoalZ = state.goalZ;
    }

    // Chasing the centre makes a kinematic pet push its own target across the island.
    const avoidBall = ballTarget ?? (recalling || heelWalkMode || goingToToilet || hungryForBowl ? null : restingBall);
    if (ballTarget) {
      [rawGoalX, rawGoalZ] = computeStandoffTarget(state.x, state.z, ballTarget.x, ballTarget.z, ballApproachRadius(ballTarget), fallbackAngle);
      autonomousTrot = Math.hypot(rawGoalX - state.x, rawGoalZ - state.z) > 0.08;
    }

    // If recently blocked/wedged against a peer, owner, or obstacle, steer along a smooth tangential detour!
    if (state.blockedCooldown > 0 && Math.hypot(state.slideDirX, state.slideDirZ) > 0.1) {
      rawGoalX = state.x + state.slideDirX * 1.45;
      rawGoalZ = state.z + state.slideDirZ * 1.45;
    }

    const [steerX, steerZ] = steerAroundRects(state.x, state.z, rawGoalX, rawGoalZ, HOUSE_RECTS);

    const snap = canUseWasm
      ? (() => {
          // Keep WASM's local bowl coordinates pinned to the live placed `bowlEatSpot` in the sliding local frame.
          if (liveFoodAmount > 0.01) {
            if (atBowl && prevSnap) {
              const [curBx, curBy] = worldToSlidingLocal(bowlEatSpot[0], bowlEatSpot[2], state.anchorX, state.anchorZ);
              if (Math.hypot(curBx - prevSnap.x, curBy - prevSnap.y) > 0.14) {
                const faceBowlHeading = Math.atan2(liveBowlSpot[2] - state.z, liveBowlSpot[0] - state.x);
                state.anchorX = state.x;
                state.anchorZ = state.z;
                flyPetManager.recenterLocalPosition(islandId, pet.id, 0, 0, faceBowlHeading);
              }
            }
            const [bx, by] = worldToSlidingLocal(bowlEatSpot[0], bowlEatSpot[2], state.anchorX, state.anchorZ);
            flyPetManager.syncFoodBowlCoords(islandId, pet.id, bx, by);
          }

          const [ownerX, ownerY] = atBowl
            ? worldToSlidingLocal(bowlEatSpot[0], bowlEatSpot[2], state.anchorX, state.anchorZ)
            : worldToSlidingLocal(steerX, steerZ, state.anchorX, state.anchorZ);
          const wakeForFreshFood = (hungryForBowl || expectingEmptyBowl || goingToToilet || heelWalkMode) && !!prevSnap?.is_sleeping;
          const initiateFreshBite = atBowl && !prevSnap?.sez_active && (state.eatDrive > 0 || foodCue.cueActive);
          const stepped = flyPetManager.step(islandId, pet.id, {
            dt: delta,
            ownerX,
            ownerY,
            userIdHash,
            ...(recalling
              ? { actionCode: ACTION.CALL, stimStrength: 1.0 }
              : wakeForFreshFood
                ? { actionCode: ACTION.CALL, stimStrength: 0.45 }
                : initiateFreshBite
                  ? { actionCode: ACTION.TREAT, stimStrength: 0.35 }
                  : {}),
            externalLoop: true,
          });
          return stepped;
        })()
      : null;

    if (snap) {
      const prevX = state.x;
      const prevZ = state.z;
      const rawWx = state.anchorX + snap.x * WORLD_PER_FLY;
      const rawWz = state.anchorZ + snap.y * WORLD_PER_FLY;
      const blend = Math.min(1, delta * 11);
      let nextX = state.x + (rawWx - state.x) * blend;
      let nextZ = state.z + (rawWz - state.z) * blend;
      let effectiveSpeed = snap.speed;
      let desiredHeading = snap.heading;

      // Guarantee lively cross-island trot/sprint, while suppressing forced forward push if currently wedged!
      const sprintToGoal =
        (recalling ||
          goingToToilet ||
          (hungryForBowl && !atBowl) ||
          (expectingEmptyBowl && !atEmptyBowl) ||
          (ownerAbsent && Math.hypot(DOOR_SPOT[0] - state.x, DOOR_SPOT[2] - state.z) > 0.35) ||
          autonomousTrot) &&
        state.blockedCooldown <= 0.05;
      if (sprintToGoal && !snap.is_sleeping && (snap.wake_stretch_remaining ?? 0) <= 0) {
        const sdx = steerX - state.x;
        const sdz = steerZ - state.z;
        const sDist = Math.hypot(sdx, sdz);
        if (sDist > 0.08) {
          const liveStride = phenotypeRef.current?.morphology.stride_scale ?? 1.0;
          const basePace = recalling
            ? preset === 'cat'
              ? 1.85
              : preset === 'bird'
                ? 2.8
                : 2.65
            : ownerAbsent
              ? 1.5
              : hungryForBowl || expectingEmptyBowl
                ? preset === 'cat'
                  ? 1.65
                  : 2.25
                : autonomousPace;
          const minWorldSpeed = basePace * liveStride * Math.min(1, sDist / (recalling ? 1.4 : 0.75));
          const wasmStep = Math.hypot(nextX - state.x, nextZ - state.z);
          const minStep = Math.min(sDist, Math.max(0.35 * delta, minWorldSpeed * delta));
          if (wasmStep < minStep) {
            nextX = state.x + (sdx / sDist) * minStep;
            nextZ = state.z + (sdz / sDist) * minStep;
            effectiveSpeed = Math.max(effectiveSpeed, minStep / Math.max(delta, 1e-4) / WORLD_PER_FLY);
            desiredHeading = Math.atan2(sdz, sdx);
          }
        }
      }

      // Plant calmly right in front of the food bowl facing the kibble while actively chewing (SEZ) or settling to bite.
      let explicitGaze = false;
      if (atBowl && (snap.sez_active || hungryForBowl)) {
        const settle = Math.min(1, delta * 10);
        nextX = state.x + (bowlEatSpot[0] - state.x) * settle;
        nextZ = state.z + (bowlEatSpot[2] - state.z) * settle;
        desiredHeading = Math.atan2(liveBowlSpot[2] - nextZ, liveBowlSpot[0] - nextX);
        explicitGaze = true;
        if (snap.sez_active) {
          effectiveSpeed = 0;
        }
      } else if (atEmptyBowl) {
        // Expectantly alternate gaze between empty bowl and owner!
        effectiveSpeed = 0;
        const lookAtOwner = walkerAt && Math.sin(t * 2.4) > 0;
        desiredHeading = lookAtOwner
          ? Math.atan2(walkerAt[2] - nextZ, walkerAt[0] - nextX)
          : Math.atan2(liveBowlSpot[2] - nextZ, liveBowlSpot[0] - nextX);
        explicitGaze = true;
      } else if (cortexDecision?.action_code === PET_ACTION.SOCIAL_BOND && nearestPeer && nearestPeer.dist < 1.45) {
        desiredHeading = Math.atan2(nearestPeer.peer.z - nextZ, nearestPeer.peer.x - nextX);
        explicitGaze = true;
        if (cortexDecision.social_sub_mode === 'co_rest') {
          effectiveSpeed *= 0.25;
        }
      } else if (!ownerAbsent && !hungryForBowl && !recalling && !autonomousTrot && walkerAt && distToOwner <= standoffDist + 0.45) {
        // Standing politely beside the owner: turn to face the owner without stepping into them!
        desiredHeading = Math.atan2(walkerAt[2] - nextZ, walkerAt[0] - nextX);
        explicitGaze = true;
      }

      // Cheer gently after completing a meal bout.
      if (state.wasEating && !snap.sez_active) {
        if (snap.hunger <= SEZ_STOP_HUNGER || snap.food_amount <= 0.01) {
          state.eatDrive = 0;
          state.celebrate = Math.max(state.celebrate, 0.85);
        }
      }
      state.wasEating = snap.sez_active;

      // Enforce smooth non-overlap with the player avatar, static yard items, AND other roaming pets!
      const resolved = resolvePetPosition(
        nextX,
        nextZ,
        ownerAbsent ? null : walkerAt,
        pet.id,
        worldPositionsRef.current,
        fallbackAngle,
        roamLimits,
        avoidBall,
      );
      state.x = resolved.x;
      state.z = resolved.z;

      const actualMove = Math.hypot(state.x - prevX, state.z - prevZ);
      const desiredMove = Math.hypot(nextX - prevX, nextZ - prevZ);

      // Anti-jitter / anti-wedging stabilization: when separated/blocked, pick a smooth tangential slide
      // and damp leg speed + yaw so two colliding pets NEVER vibrate or buzz back-and-forth!
      if (resolved.separated && desiredMove > 0.006 && actualMove < desiredMove * 0.55) {
        const pLen = Math.hypot(resolved.pushX, resolved.pushZ);
        if (pLen > 1e-4) {
          const nx = resolved.pushX / pLen;
          const nz = resolved.pushZ / pLen;
          // Tangent perpendicular to push normal, deterministic side per pet so two pets pass smoothly!
          const tx = -nz * sideSign;
          const tz = nx * sideSign;
          state.slideDirX = tx * 0.82 + nx * 0.35;
          state.slideDirZ = tz * 0.82 + nz * 0.35;
          state.blockedCooldown = Math.max(state.blockedCooldown, 0.45);
        }
        // Cap gait speed to actual physical progress so feet never frantically run in place while wedged!
        const realizedFlySpeed = actualMove / Math.max(delta, 1e-3) / WORLD_PER_FLY;
        effectiveSpeed = Math.min(effectiveSpeed, realizedFlySpeed);
      }

      // Rebase sliding local connectome origin before nearing sim.rs's 3.6m wall or after clear separation
      const driftFromRaw = Math.hypot(state.x - rawWx, state.z - rawWz);
      if (Math.hypot(snap.x, snap.y) > 1.65 || driftFromRaw > 0.48 || (resolved.separated && Math.hypot(resolved.pushX, resolved.pushZ) > 0.08)) {
        state.anchorX = state.x;
        state.anchorZ = state.z;
        const safeHeading = actualMove > 0.012 ? Math.atan2(state.z - prevZ, state.x - prevX) : desiredHeading;
        flyPetManager.recenterLocalPosition(islandId, pet.id, 0, 0, safeHeading);
        const [bx, by] = worldToSlidingLocal(bowlEatSpot[0], bowlEatSpot[2], state.anchorX, state.anchorZ);
        flyPetManager.syncFoodBowlCoords(islandId, pet.id, bx, by);
        const [px, py] = worldToSlidingLocal(livePadSpot[0], livePadSpot[2], state.anchorX, state.anchorZ);
        flyPetManager.setPadPos(islandId, pet.id, px, py);
      }

      // Smooth yaw with deadzone & angular-velocity clamp so micro-collisions never cause head/body shudder!
      const gazeAngle =
        species.rigType === 'avian' && snap.gaze_alert_target && snap.gaze_alert_target !== 'none'
          ? snap.epg_heading
          : explicitGaze
            ? desiredHeading
            : actualMove > 0.014
              ? Math.atan2(state.z - prevZ, state.x - prevX)
              : null;
      if (gazeAngle !== null) {
        const targetYaw = flyPetHeadingToYaw(gazeAngle);
        const yawDiff = shortestAngleDelta(targetYaw, state.yaw);
        if (Math.abs(yawDiff) > 0.025) {
          const maxTurn = delta * (snap.is_darting || recalling ? 9.5 : 6.2);
          const stepYaw = yawDiff * Math.min(1, delta * (snap.is_darting || recalling ? 11 : 7.5));
          state.yaw += Math.max(-maxTurn, Math.min(maxTurn, stepYaw));
        }
      }

      const liveSnap = effectiveSpeed !== snap.speed ? { ...snap, speed: effectiveSpeed, heading: desiredHeading } : snap;
      const pose = computeSpeciesPose(species, liveSnap, state.altitudeY, delta, t, poseRef.current);
      state.altitudeY = pose.altitudeY;
      poseRef.current = pose;

      signals = liveSnap;

      if (state.celebrate > 0 && !snap.is_sleeping) {
        hop = (Math.abs(Math.sin(state.celebrate * Math.PI * 2.5)) * 0.18) / targetHeight;
      }

      // The toy: hung from the mouth socket while it is held, lying on the island while it is chased.
      if (snap.holding_toy || snap.lc10a > 0.04) {
        toy.visible = true;
        if (!(snap.holding_toy && rig && holdInMouth(rig, toy))) {
          if (yard.current) dropFromMouth(toy, yard.current);
          const [tx, tz] = clampPetToIsland(
            state.anchorX + snap.toy_x * WORLD_PER_FLY,
            state.anchorZ + snap.toy_y * WORLD_PER_FLY,
            roamLimits,
          );
          toy.position.set(tx, snap.holding_toy ? state.altitudeY + targetHeight * 0.42 : 0.085, tz);
        }
      } else {
        toy.visible = false;
      }
    } else {
      // Safe fallback patrol before WASM finishes loading or if WASM failed (respects recall & non-overlap!)
      const speed = recalling || heelWalkMode ? 2.4 : moodBoost >= 2 ? 1.25 : moodBoost === 1 ? 1.05 : 0.85;
      const targetX = recalling || expectingEmptyBowl || goingToToilet || heelWalkMode ? steerX : state.goalX;
      const targetZ = recalling || expectingEmptyBowl || goingToToilet || heelWalkMode ? steerZ : state.goalZ;
      if (!recalling && !expectingEmptyBowl && !goingToToilet && !heelWalkMode && state.mode === 'idle') {
        state.wait -= delta;
        if (state.wait <= 0) {
          const [gx, gz] = pickGoal();
          state.goalX = gx;
          state.goalZ = gz;
          state.mode = 'walk';
        }
      } else {
        const dx = targetX - state.x;
        const dz = targetZ - state.z;
        const dist = Math.hypot(dx, dz);
        if (dist < 0.2) {
          state.mode = 'idle';
          state.wait = (moodBoost > 0 ? 1.6 : 2.8) + nextRandom() * 2.4;
        } else {
          state.mode = 'walk';
          const targetYaw = Math.atan2(dx, dz);
          const yawDiff = shortestAngleDelta(targetYaw, state.yaw);
          if (Math.abs(yawDiff) > 0.025) {
            state.yaw += yawDiff * Math.min(1, delta * 7.5);
          }
          const step = Math.min(dist, speed * delta);
          const res = resolvePetPosition(
            state.x + (dx / dist) * step,
            state.z + (dz / dist) * step,
            ownerAbsent ? null : walkerAt,
            pet.id,
            worldPositionsRef.current,
            fallbackAngle,
            roamLimits,
            avoidBall,
          );
          state.x = res.x;
          state.z = res.z;
        }
      }
      // Always enforce personal space even while idle if the player walks right onto the pet!
      const safe = resolvePetPosition(
        state.x,
        state.z,
        ownerAbsent ? null : walkerAt,
        pet.id,
        worldPositionsRef.current,
        fallbackAngle,
        roamLimits,
        avoidBall,
      );
      state.x = safe.x;
      state.z = safe.z;
      if (isBird) {
        const fallbackPose = computeSpeciesPose(
          species,
          {
            speed: state.mode === 'walk' ? speed : 0,
            omega: 0,
            is_sleeping: false,
            sez_active: false,
            sez_osc: 0,
            vocal_active: false,
            cpg_wave: Math.sin(t * 2 * Math.PI * 4.5) * (state.mode === 'walk' ? 0.55 : 0.22),
            food_amount: pet.fedToday ? 0.4 : 0,
            is_darting: false,
          },
          state.altitudeY,
          delta,
          t,
          poseRef.current,
        );
        state.altitudeY = fallbackPose.altitudeY;
        poseRef.current = fallbackPose;
      }
      // The patrol only stands and walks: the motion layer is told that much, in the engine's own units.
      signals = { ...PATROL, speed: state.mode === 'walk' ? speed / WORLD_PER_FLY : 0, cpg_wave: Math.sin(t * 2 * Math.PI * 4.5) * 0.2 };
      if (state.celebrate > 0) hop = (Math.abs(Math.sin(state.celebrate * Math.PI * 2.5)) * 0.22) / targetHeight;
      toy.visible = false;
    }

    // Critically damped visual position smoothing absorbs any single-frame collision separation cleanly
    const renderSmooth = 1 - Math.exp(-delta * 18);
    state.renderX += (state.x - state.renderX) * renderSmooth;
    state.renderZ += (state.z - state.renderZ) * renderSmooth;

    // Publish live world `(x, z)` and current cognitive activity to shared peer map AND camera focus
    worldPositionsRef.current.set(pet.id, [state.x, state.z]);
    worldPeersRef.current.set(pet.id, {
      id: pet.id,
      idHash: selfIdHash,
      x: state.x,
      z: state.z,
      activity: cortexDecision?.action_code ?? PET_ACTION.ROAM,
    });
    if (petPosRef && isActive) {
      petPosRef.current = [state.x, state.z];
    }

    // v4.0.1 smooth 3D affection & embodied terrain blends (water wading/paddling, grass sniffing & cold feeling)
    const affection = snap?.affection_behavior ?? 'none';
    const affBlendRate = 1 - Math.exp(-delta * 8.0);
    state.bellyBlend += ((affection === 'belly_up' ? 1 : 0) - state.bellyBlend) * affBlendRate;
    state.cuddleBlend += ((affection === 'cuddle' ? 1 : 0) - state.cuddleBlend) * affBlendRate;
    state.nudgeBlend += ((affection === 'nudge' ? 1 : 0) - state.nudgeBlend) * affBlendRate;
    state.waterBlend += ((waterInfo.inWater && !snap?.is_sleeping ? 1 : 0) - state.waterBlend) * affBlendRate;
    state.sniffBlend += (((grassInfo.inGrass || inPlacedGrass) && !snap?.is_sleeping ? 1 : 0) - state.sniffBlend) * affBlendRate;
    const nudgePoke = state.nudgeBlend * (0.5 + 0.5 * Math.sin(t * 6.8));
    const paddleBob = state.waterBlend * Math.abs(Math.sin(t * 9.5)) * 0.055;
    const paddleRoll = state.waterBlend * Math.sin(t * 7.2) * 0.09;
    const sniffPitch = state.sniffBlend * (0.14 + Math.sin(t * 5.6) * 0.05);
    const sniffRoll = state.sniffBlend * Math.sin(t * 3.4) * 0.12;

    // Subtle cute periodic cold shiver ONLY when standing completely still outdoors in cold/snow (never while walking!)
    const shiverCycle = (t + (selfIdHash % 13) * 0.37) % 6.2;
    const coldIdleShiver =
      isCold && !onWarmCushion && !snap?.is_sleeping && signals.speed < 0.06 && shiverCycle < 0.55
        ? Math.sin(t * 36) * 0.022 * Math.sin((shiverCycle / 0.55) * Math.PI)
        : 0;

    // The six motions and the connectome layers, on whatever the pet is modelled as.
    const liveGen = phenotypeRef.current ?? livePhenotype;
    const geneChub = liveGen?.morphology.chubbiness ?? 0.5;
    const geneVigor = liveGen?.neural.vigor ?? 0.5;
    if (rig && motion) {
      const walkScale = state.bellyBlend > 0.15 ? Math.max(0, 1 - (state.bellyBlend - 0.15) / 0.35) : 1;
      const strideScale = liveGen?.morphology.stride_scale ?? 1;
      const rigSignals: PetMotionSignals = {
        ...signals,
        speed: signals.speed * walkScale * strideScale,
        belly_blend: state.bellyBlend,
        cuddle_blend: state.cuddleBlend,
        gene_chubbiness: geneChub,
        gene_vigor: geneVigor,
      };
      drivePetRig(rig, motion, delta, rigSignals, { turnSign: -1, hop, ground: WORLD_PER_FLY });
      if (rig.kind === 'glb') {
        applyPhenotypeToGlbRig(rig, liveGen, affBlendRate);
      }
    }

    const under = ground(state.x, state.z);
    stood.current = stood.current === null ? under : climbed(stood.current, under, delta);
    const lifted = stood.current;
    if (isBird) {
      group.position.set(state.renderX, state.altitudeY + lifted, state.renderZ);
      group.rotation.y = state.yaw;
      const ch = computeEmergentChannelDelta({
        ...signals,
        gene_chubbiness: geneChub,
        gene_vigor: geneVigor,
      });
      const sqY = ch.squashY;
      const sqXZ = 1 / Math.sqrt(sqY);
      inner.position.set(ch.offsetX, ch.offsetY * 0.45, nudgePoke * 0.08 + ch.offsetZ);
      inner.rotation.set(ch.bodyPitch * 0.7, ch.bodyYaw, ch.bodyRoll + coldIdleShiver, 'YXZ');
      inner.scale.set(sqXZ, sqY, sqXZ);
    } else {
      group.position.set(state.renderX, lifted, state.renderZ);
      group.rotation.y = state.yaw;
      // A belly rub is asked for lying down (the motion layer's doing): the pet is never turned over.
      inner.position.set(0, paddleBob, nudgePoke * 0.10);
      inner.rotation.set(nudgePoke * 0.16 + sniffPitch, 0, paddleRoll + sniffRoll + coldIdleShiver);
      inner.scale.setScalar(1);
    }

    if (hearts.current) {
      const socialWarmth =
        cortexDecision?.action_code === PET_ACTION.SOCIAL_BOND &&
        nearestPeer !== null &&
        nearestPeer.dist < 2.4;
      const showHearts =
        affection === 'nudge' ||
        affection === 'belly_up' ||
        affection === 'cuddle' ||
        affection === 'gift_bring' ||
        socialWarmth;
      hearts.current.visible = showHearts;
      if (showHearts) {
        const baseY = targetHeight * 0.72;
        hearts.current.children.forEach((child, idx) => {
          const phase = (t * 0.85 + idx * 0.21) % 1;
          const angle = t * 1.4 + idx * 1.3;
          const radius = 0.16 + (idx % 3) * 0.07;
          child.position.set(Math.cos(angle) * radius, baseY + phase * 0.55, Math.sin(angle) * radius);
          const pulse = Math.sin(phase * Math.PI);
          child.scale.set(0.95 * pulse, 1.1 * pulse, 0.75 * pulse);
        });
      }
    }

    if (splashDrops.current) {
      const splashing = state.waterBlend > 0.18;
      splashDrops.current.visible = splashing;
      if (splashing) {
        splashDrops.current.children.forEach((child, idx) => {
          const phase = (t * 2.1 + idx * 0.17) % 1;
          const angle = idx * 1.05 + t * 2.6;
          const spread = 0.14 + phase * 0.34;
          const arcY = 0.05 + Math.sin(phase * Math.PI) * 0.36;
          child.position.set(Math.cos(angle) * spread, arcY, Math.sin(angle) * spread);
          const s = Math.sin(phase * Math.PI) * state.waterBlend;
          child.scale.setScalar(Math.max(0.01, s));
        });
      }
    }

    if (scentMotes.current) {
      const sniffing = state.sniffBlend > 0.18;
      scentMotes.current.visible = sniffing;
      if (sniffing) {
        scentMotes.current.children.forEach((child, idx) => {
          const phase = (t * 1.15 + idx * 0.2) % 1;
          const angle = idx * 1.26 - t * 1.3;
          const spread = 0.18 + (idx % 3) * 0.09;
          child.position.set(Math.cos(angle) * spread, 0.14 + phase * 0.52, Math.sin(angle) * spread);
          const s = Math.sin(phase * Math.PI) * state.sniffBlend;
          child.scale.setScalar(Math.max(0.01, s));
        });
      }
    }

    // Track new 24/7 server Broca replies for a clean 6.5s speech bubble without ever interfering with 60 FPS motion.
    const latestEcoUtt = ecoDogRef.current?.last_utterance?.trim() ?? '';
    if (latestEcoUtt && latestEcoUtt !== state.lastEcoUtt) {
      state.lastEcoUtt = latestEcoUtt;
      state.ecoBubbleTimer = 6.5;
    } else if (state.ecoBubbleTimer > 0) {
      state.ecoBubbleTimer = Math.max(0, state.ecoBubbleTimer - delta);
    }

    // Display fresh 24/7 server Broca replies (6.5s) or live emergent `gear-cortex` WASM Broca utterances; hide cleanly when idle.
    const liveSpeech = canUseWasm ? flyPetManager.getSpeech(islandId, pet.id) : null;
    const speechText = (state.ecoBubbleTimer > 0 ? latestEcoUtt : '') || liveSpeech?.text.trim() || '';
    const domBubble = bubbleDomRef.current;
    const sprite = bubble.current;

    if (domBubble) {
      if (sprite) sprite.visible = false;
      if (!speechText) {
        if (!domBubble.root.hidden) domBubble.root.hidden = true;
        bubbleScreenRef.current?.set(pet.id, { x: 0, y: 0, visible: false, idx: petIndex });
      } else {
        const bob = Math.sin(t * 2.4 + petIndex) * 0.03;
        bubbleProjectVec.set(state.x, state.altitudeY + (stood.current ?? 0) + targetHeight + 0.58 + bob, state.z);
        bubbleProjectVec.project(camera);
        if (bubbleProjectVec.z > 1) {
          domBubble.root.hidden = true;
          bubbleScreenRef.current?.set(pet.id, { x: 0, y: 0, visible: false, idx: petIndex });
        } else {
          const sx = (bubbleProjectVec.x * 0.5 + 0.5) * size.width;
          let sy = (-bubbleProjectVec.y * 0.5 + 0.5) * size.height;

          // Stagger nearby dogs' bubbles vertically in screen space so multiple dogs never overlap.
          const others = bubbleScreenRef.current;
          if (others) {
            for (const [otherId, other] of others) {
              if (otherId === pet.id || !other.visible || other.idx >= petIndex) continue;
              if (Math.abs(sx - other.x) < 228 && Math.abs(sy - other.y) < 72) {
                sy = Math.min(sy, other.y - 76);
              }
            }
            sy = Math.max(64, sy);
            others.set(pet.id, { x: sx, y: sy, visible: true, idx: petIndex });
          }

          if (domBubble.text.textContent !== speechText) {
            domBubble.text.textContent = speechText;
          }
          domBubble.root.hidden = false;
          domBubble.root.style.zIndex = String(isActive ? 34 : 20 + petIndex);
          domBubble.root.style.transform = `translate(${Math.round(sx)}px, ${Math.round(sy)}px) translate(-50%, -100%)`;
        }
      }
    } else if (sprite) {
      if (speechText) {
        if (dynamicBubbleRef.current.key !== speechText) {
          dynamicBubbleRef.current.mat?.map?.dispose();
          dynamicBubbleRef.current.mat?.dispose();
          const built = makeBubbleMaterial(speechText);
          dynamicBubbleRef.current = {
            key: speechText,
            mat: built?.mat ?? null,
            width: built?.width ?? 1.6,
            height: built?.height ?? 0.56,
          };
        }
        const activeMat = dynamicBubbleRef.current.mat;
        if (activeMat) {
          if (sprite.material !== activeMat) sprite.material = activeMat;
          sprite.scale.set(dynamicBubbleRef.current.width, dynamicBubbleRef.current.height, 1);
          sprite.renderOrder = isActive ? 34 : 20 + petIndex;
          sprite.visible = true;
          let nearbyStagger = 0;
          if (petIndex > 0) {
            for (const [otherId, otherPos] of worldPositionsRef.current) {
              if (otherId === pet.id) continue;
              if (Math.hypot(otherPos[0] - state.x, otherPos[1] - state.z) < 2.4) {
                nearbyStagger = 0.52 * (petIndex % 3 || 1);
                break;
              }
            }
          }
          sprite.position.y = targetHeight + 0.62 + nearbyStagger + Math.sin(t * 2.4 + petIndex) * 0.03;
        } else {
          sprite.visible = false;
        }
      } else {
        sprite.visible = false;
      }
    }
  });

  return (
    <>
      <group ref={holder} userData={{...MOVING,seamId:pet.id}}>
        <group ref={body}>
          {isBird ? (
            <BirdModel
              url={modelUrl}
              height={targetHeight}
              species={species}
              poseRef={poseRef}
              phenotype={livePhenotype}
              phenotypeRef={phenotypeRef}
              load={loadDecorModel}
              onReady={showBird}
            />
          ) : rig ? (
            <primitive object={rig.object} />
          ) : null}
        </group>
        <group ref={hearts} visible={false}>
          {Array.from({ length: 5 }, (_, idx) => (
            <mesh key={idx} geometry={HEART_GEO} material={idx % 2 === 0 ? HEART_MAT : HEART_ACCENT_MAT} />
          ))}
        </group>
        <group ref={splashDrops} visible={false}>
          {Array.from({ length: 6 }, (_, idx) => (
            <mesh key={idx} geometry={SPLASH_DROP_GEO} material={SPLASH_DROP_MAT} />
          ))}
        </group>
        <group ref={scentMotes} visible={false}>
          {Array.from({ length: 5 }, (_, idx) => (
            <mesh key={idx} geometry={SCENT_MOTE_GEO} material={SCENT_MOTE_MAT} />
          ))}
        </group>
        <sprite ref={bubble} visible={false} position={[0, targetHeight + 0.3, 0]} scale={[0.72, 0.29, 1]} />
        <mesh
          geometry={HIT_BOX}
          position={[0, targetHeight * 0.5, 0]}
          visible={false}
          onClick={(event) => {
            event.stopPropagation();
            roam.current.celebrate = 1.2;
            flyPetManager.triggerAction(islandId, pet.id, ACTION.PET, { userIdHash });
            onSelect?.();
          }}
        />
      </group>
      <group ref={yard} userData={MOVING} />
    </>
  );
}

/** Compute a clean non-overlapping spawn position for arbitrary multi-pet counts (supports 20+ dogs!). */
function spawnSpotForIndex(idx: number, entry: PeerGardenPet, visitorOrigin?: readonly [number, number, number]): V3 {
  if (entry.isVisitorPet && visitorOrigin) {
    const ang = (idx * 2.399) + 0.6;
    return [visitorOrigin[0] + Math.cos(ang) * 1.45, 0, visitorOrigin[2] + Math.sin(ang) * 1.45];
  }
  if (idx === 0) return PET_SPOT;
  const ring = Math.floor((idx - 1) / 6);
  const angle = (idx - 1) * 2.39996 + 0.55;
  const radius = 1.25 + ring * 1.15 + ((idx - 1) % 3) * 0.35;
  const rawX = CARE_YARD[0] + Math.cos(angle) * radius;
  const rawZ = CARE_YARD[1] + 1.1 + Math.sin(angle) * radius * 0.88;
  const [cx, cz] = clampPetToIsland(rawX, rawZ, ISLAND_ROAM_LIMITS);
  return [cx, 0, cz];
}

const RAIN_STREAK_GEO = new BoxGeometry(0.018, 0.42, 0.018);
const RAIN_STREAK_MAT = new MeshBasicMaterial({ color: '#93c5fd', transparent: true, opacity: 0.45, depthWrite: false });
const SNOW_FLAKE_GEO = new SphereGeometry(0.048, 6, 6);
const SNOW_FLAKE_MAT = new MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.86, depthWrite: false });
const WEATHER_DUMMY = new Object3D();

/** Single-draw-call InstancedMesh rain/snow overlay (0 shadow/reflection overhead). */
const EcoWeatherOverlay = memo(function EcoWeatherOverlay({
  kind,
  snowActive = false,
}: {
  kind?: 'Clear' | 'Cloudy' | 'Rain' | 'Snow';
  snowActive?: boolean;
}) {
  const effectiveKind = snowActive ? 'Snow' : kind;
  const active = effectiveKind === 'Rain' || effectiveKind === 'Snow';
  const meshRef = useRef<InstancedMesh>(null);
  const count = effectiveKind === 'Snow' ? 96 : 48;
  const seeds = useMemo(
    () =>
      Array.from({ length: count }, (_, idx) => ({
        x: ((idx * 37.3) % 24) - 12 + CARE_YARD[0],
        z: ((idx * 53.7) % 22) - 8 + CARE_YARD[1],
        phase: (idx * 0.193) % 1,
        speed: effectiveKind === 'Rain' ? 1.55 + (idx % 5) * 0.18 : 0.16 + (idx % 5) * 0.045,
        scale: effectiveKind === 'Snow' ? 0.68 + (idx % 4) * 0.28 : 1,
        driftAmp: 0.35 + (idx % 3) * 0.22,
      })),
    [effectiveKind, count],
  );
  useFrame(({ clock }) => {
    const inst = meshRef.current;
    if (!inst || !active) return;
    const t = clock.elapsedTime;
    const isSnow = effectiveKind === 'Snow';
    for (let idx = 0; idx < seeds.length; idx++) {
      const s = seeds[idx]!;
      const frac = (s.phase + t * s.speed) % 1;
      const y = 8.4 * (1 - frac);
      const driftX = isSnow ? Math.sin(t * 1.15 + idx * 0.9) * s.driftAmp : 0;
      const driftZ = isSnow ? Math.cos(t * 0.85 + idx * 1.3) * (s.driftAmp * 0.6) : 0;
      WEATHER_DUMMY.position.set(s.x + driftX, y, s.z + driftZ);
      WEATHER_DUMMY.scale.setScalar(s.scale);
      WEATHER_DUMMY.updateMatrix();
      inst.setMatrixAt(idx, WEATHER_DUMMY.matrix);
    }
    inst.instanceMatrix.needsUpdate = true;
  });
  if (!active) return null;
  const geo = effectiveKind === 'Rain' ? RAIN_STREAK_GEO : SNOW_FLAKE_GEO;
  const mat = effectiveKind === 'Rain' ? RAIN_STREAK_MAT : SNOW_FLAKE_MAT;
  return (
    <instancedMesh
      key={`${effectiveKind}:${count}`}
      ref={meshRef}
      args={[geo, mat, count]}
      userData={MOVING}
      castShadow={false}
      receiveShadow={false}
      frustumCulled={false}
    />
  );
});

/** Steps the island's unified CCE-Physics / Rapier rigid-body world once per frame and syncs actor capsules. */
function SajuPhysicsDriver({
  physicsRef,
  worldPositionsRef,
  targetRef,
}: {
  physicsRef: RefObject<SajuIslandPhysics | null>;
  worldPositionsRef: RefObject<Map<string, readonly [number, number]>>;
  targetRef?: RefObject<WalkerControl | null>;
}) {
  const still = useStill();
  useFrame(({ clock }, elapsed) => {
    if (still) return;
    const sim = physicsRef.current;
    if (!sim || !sim.isReady()) return;
    sim.syncActorKinematics(worldPositionsRef.current, targetRef?.current?.at ?? null);
    sim.stepFrame(clock.elapsedTime, elapsed);
  });
  return null;
}

export const CareGarden = memo(function CareGarden({
  care,
  islandId = 'default',
  viewerId = null,
  targetRef,
  petPosRef,
  layer,
  mountedPets,
  activePetId,
  peerPets,
  visitorPets,
  visitorStart,
  yardLayout,
  walkTogether = false,
  toiletGuideRef,
  ecoWeatherKind,
  snowActive = false,
  tempC = null,
  onSelectPet,
  onToggleBowl,
  onRelievePad,
}: {
  care: HomeCare;
  islandId?: string;
  viewerId?: string | null;
  targetRef?: RefObject<WalkerControl | null>;
  petPosRef?: RefObject<readonly [number, number] | null>;
  /** Shared screen-space DOM overlay layer over the 3D stage for crisp retina pet speech bubbles. */
  layer?: RefObject<HTMLDivElement | null>;
  /** Full island multi-pet roster (primary + any additional mounted pets); defaults to `[care.pet]`. */
  mountedPets?: ReadonlyArray<PeerGardenPet>;
  /** Currently selected pet ID (receives FoodBowl / PeePad & camera focus). */
  activePetId?: string | null;
  peerPets?: ReadonlyArray<PeerGardenPet>;
  /** Visiting user's own pets brought along to play on another member's island. */
  visitorPets?: ReadonlyArray<PeerGardenPet>;
  /** Starting `(x, y, z)` of the visiting viewer's avatar so visitor pets spawn beside them. */
  visitorStart?: readonly [number, number, number];
  /** Per-island custom FoodBowl / PeePad coordinates & placed interactive yard objects. */
  yardLayout?: IslandYardLayout;
  /** When true, the active pet eagerly walks right alongside the owner across the whole island. */
  walkTogether?: boolean;
  /** Active guided toilet outing target (`화장실 같이 가기`). */
  toiletGuideRef?: RefObject<ToiletGuideOrder | null>;
  ecoWeatherKind?: 'Clear' | 'Cloudy' | 'Rain' | 'Snow';
  /** Enables falling 3D snow & wintry sensation (live snow OR user snow toggle). */
  snowActive?: boolean;
  /** Live temperature in °C sensed by island pets. */
  tempC?: number | null;
  onSelectPet?: (petId?: string) => void;
  onToggleBowl?: () => void;
  onRelievePad?: () => void;
}) {
  const wateredSignal = care.plant ? care.plant.wateredDays * 2 + (care.plant.wateredToday ? 1 : 0) : 0;
  const userIdHash = hashUserId(viewerId);
  const worldPositionsRef = useRef<Map<string, readonly [number, number]>>(new Map());
  const worldPeersRef = useRef<Map<string, PeerWorldEntry>>(new Map());
  const bubbleScreenRef = useRef<Map<string, PetBubbleScreenPos>>(new Map());
  const islandBallRef = useRef<IslandBallState>(createInitialBallState());
  const yardBodiesRef = useRef<Map<string, YardBodyState>>(new Map());
  const physicsRef = useRef<SajuIslandPhysics | null>(null);
  const propPulseRef = useRef<number[]>([0, 0, 0]);
  const waterActivityRef = useRef<{ level: number; x: number; z: number }>({
    level: 0,
    x: WATER_ZONE.x,
    z: WATER_ZONE.z,
  });
  const grassRustleRef = useRef<number[]>(GRASS_ZONES.map(() => 0));

  const bowlPos = yardLayout?.bowlPos ?? DEFAULT_BOWL_POS;
  const padPos = yardLayout?.padPos ?? DEFAULT_PAD_POS;
  const yardItems = yardLayout?.items ?? [];
  const roamLimits = useMemo(() => buildDynamicRoamLimits(bowlPos, yardItems), [bowlPos, yardItems]);
  const isSnowing = snowActive || ecoWeatherKind === 'Snow';

  const roamLimitsRef = useRef(roamLimits);
  roamLimitsRef.current = roamLimits;
  const bowlPosRef = useRef(bowlPos);
  bowlPosRef.current = bowlPos;
  const yardItemsRef = useRef(yardItems);
  yardItemsRef.current = yardItems;

  useEffect(() => {
    const sim = new SajuIslandPhysics({
      islandId,
      houseRects: HOUSE_RECTS,
      roamLimits: roamLimitsRef.current,
      plantSpot: [PLANT_SPOT[0], PLANT_SPOT[2]],
      bowlPos: bowlPosRef.current,
      initialItems: yardItemsRef.current,
      initialBall: islandBallRef.current,
    });
    physicsRef.current = sim;
    return () => {
      sim.dispose();
      if (physicsRef.current === sim) physicsRef.current = null;
    };
  }, [islandId]);

  useEffect(() => {
    physicsRef.current?.updateRoamLimits(roamLimits);
  }, [roamLimits]);

  useEffect(() => {
    physicsRef.current?.updateBowlPosition(bowlPos);
  }, [bowlPos]);

  useEffect(() => {
    physicsRef.current?.syncYardItems(yardItems, yardBodiesRef.current);
  }, [yardItems]);

  const allPets = useMemo<readonly PeerGardenPet[]>(() => {
    const base: PeerGardenPet[] = [];
    const seen = new Set<string>();
    const list = mountedPets && mountedPets.length > 0 ? mountedPets : care.pet ? [care.pet] : [];
    for (const item of list) {
      if (!seen.has(item.id)) {
        seen.add(item.id);
        base.push(item);
      }
    }
    if (peerPets) {
      for (const peer of peerPets) {
        if (!seen.has(peer.id)) {
          seen.add(peer.id);
          base.push(peer);
        }
      }
    }
    if (visitorPets) {
      for (const vp of visitorPets) {
        if (!seen.has(vp.id)) {
          seen.add(vp.id);
          base.push(vp);
        }
      }
    }
    return base;
  }, [mountedPets, care.pet, peerPets, visitorPets]);

  const activePet = allPets.find((p) => p.id === activePetId) ?? allPets[0] ?? null;

  return (
    <>
      <SajuPhysicsDriver physicsRef={physicsRef} worldPositionsRef={worldPositionsRef} targetRef={targetRef} />
      {allPets.length > 0 && activePet && (
        <>
          {allPets.map((entry, idx) => {
            const sp = spawnSpotForIndex(idx, entry, visitorStart);
            return (
              <RoamingPet
                key={`${islandId}:${entry.id}:${entry.modelUrl}:${entry.primarchId ?? ''}`}
                pet={entry}
                islandId={islandId}
                viewerId={viewerId}
                targetRef={targetRef}
                petPosRef={petPosRef}
                worldPositionsRef={worldPositionsRef}
                worldPeersRef={worldPeersRef}
                bubbleScreenRef={bubbleScreenRef}
                layer={layer}
                petIndex={idx}
                islandBallRef={islandBallRef}
                yardBodiesRef={yardBodiesRef}
                physicsRef={physicsRef}
                propPulseRef={propPulseRef}
                waterActivityRef={waterActivityRef}
                grassRustleRef={grassRustleRef}
                bowlPos={bowlPos}
                padPos={padPos}
                roamLimits={roamLimits}
                walkTogether={walkTogether}
                toiletGuideRef={toiletGuideRef}
                tempC={tempC}
                isSnowing={isSnowing}
                isActive={entry.id === activePet.id}
                wateredSignal={wateredSignal}
                primarchId={entry.primarchId}
                spawnX={sp[0]}
                spawnZ={sp[2]}
                onSelect={onSelectPet ? () => onSelectPet(entry.id) : undefined}
              />
            );
          })}
          <IslandBall ballRef={islandBallRef} physicsRef={physicsRef} islandId={islandId} activePetId={activePet.id} />
          <IslandProps propPulseRef={propPulseRef} />
          <ShallowWaterCove waterActivityRef={waterActivityRef} />
          <GrassBushZones grassRustleRef={grassRustleRef} />
          <FoodBowl
            islandId={islandId}
            petId={activePet.id}
            fed={activePet.fedToday}
            position={bowlPos}
            onToggle={() => {
              if (onToggleBowl) {
                onToggleBowl();
                return;
              }
              const cur = flyPetManager.getSnapshot(islandId, activePet.id)?.food_amount ?? 0;
              if (cur > 0.05) {
                flyPetManager.fillFoodBowlPreservingCoords(islandId, activePet.id, 0.0);
              } else {
                flyPetManager.fillFoodBowlPreservingCoords(islandId, activePet.id, 1.0, {
                  stimulateAppetite: true,
                });
              }
            }}
          />
          <PeePad
            position={padPos}
            onRelieve={() => {
              if (onRelievePad) {
                onRelievePad();
              } else {
                flyPetManager.relieveBladder(islandId, activePet.id, userIdHash);
              }
            }}
          />
        </>
      )}
      {yardItems.length > 0 && (
        <YardPlaygroundItems items={yardItems} bodiesRef={yardBodiesRef} physicsRef={physicsRef} roamLimits={roamLimits} />
      )}
      {care.plant && (
        <Plant
          species={care.plant.species}
          wateredDays={care.plant.wateredDays}
          wateredToday={care.plant.wateredToday}
        />
      )}
      <EcoWeatherOverlay kind={ecoWeatherKind} snowActive={snowActive} />
    </>
  );
});
