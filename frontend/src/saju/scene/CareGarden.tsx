import '../../pets/flypet/flypet.css';

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';

import { useFrame } from '@react-three/fiber';
import {
  BoxGeometry,
  CanvasTexture,
  DoubleSide,
  Group,
  LinearFilter,
  Mesh,
  MeshBasicMaterial,
  RingGeometry,
  SRGBColorSpace,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  Vector3,
} from 'three';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';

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
import { growthStep, type HomeCare, type PlantSpecies } from '../care';
import { Builder, type V3 } from './build';
import { Built } from './Built';
import { loadDecorModel } from './decorModel';
import { CARE_YARD } from './estate/layout';
import { climbed, useGround } from './levels';
import { useStill } from './parts';
import { MOVING } from './Static';
import { ISLANDS, shoreAt } from './terrain';
import type { WalkerControl } from './Walkers';
import { usePhotoAsset } from './works';

// The owner's pet and potted plant: the pet spawns beside its bowl in the front lawn, then freely roams across the
// whole home island via a sliding local connectome frame (never trapped inside a tiny yard box).
const PET_SPOT: V3 = [CARE_YARD[0] + 0.4, 0, CARE_YARD[1]];
const PLANT_SPOT: V3 = [CARE_YARD[0] - 0.58, 0, CARE_YARD[1]];
const BOWL_SPOT: V3 = [CARE_YARD[0] + 0.85, 0, CARE_YARD[1] + 0.34];
/** Standpoint right in front of the food bowl so the pet's snout reaches into the kibble without clipping the bowl mesh. */
const BOWL_EAT_SPOT: V3 = [BOWL_SPOT[0] - 0.28, 0, BOWL_SPOT[2] + 0.14];
const PAD_SPOT: V3 = [CARE_YARD[0] + 1.32, 0, CARE_YARD[1] - 0.52];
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
const PET_SEPARATION_RADIUS = 0.74;

/** Enforce island bounds + strict non-overlap against the player avatar and other roaming pets. */
function resolvePetPosition(
  wx: number,
  wz: number,
  walkerAt: readonly [number, number, number] | null,
  selfKey: string,
  allPositions: Map<string, readonly [number, number]>,
  fallbackAngle: number,
): [number, number] {
  let [x, z] = clampPetToIsland(wx, wz, ISLAND_ROAM_LIMITS);

  // Separate from other roaming pets on the same island
  for (const [otherKey, otherPos] of allPositions) {
    if (otherKey === selfKey) continue;
    [x, z] = separateFromCircle(x, z, otherPos[0], otherPos[1], PET_SEPARATION_RADIUS, fallbackAngle);
  }

  // Hard personal-space keepout around the player avatar so pet and player never overlap
  if (walkerAt) {
    [x, z] = separateFromCircle(x, z, walkerAt[0], walkerAt[2], OWNER_PERSONAL_RADIUS, fallbackAngle);
  }

  [x, z] = clampPetToIsland(x, z, ISLAND_ROAM_LIMITS);

  // If house/shore clamping pushed the pet back inside the player's personal space, slide tangentially clear
  if (walkerAt && Math.hypot(x - walkerAt[0], z - walkerAt[2]) < OWNER_PERSONAL_RADIUS - 0.02) {
    const baseAng = Math.atan2(z - walkerAt[2], x - walkerAt[0]);
    for (const step of [0.6, -0.6, 1.2, -1.2, 1.9, -1.9, Math.PI]) {
      const candX = walkerAt[0] + Math.cos(baseAng + step) * (OWNER_PERSONAL_RADIUS + 0.06);
      const candZ = walkerAt[2] + Math.sin(baseAng + step) * (OWNER_PERSONAL_RADIUS + 0.06);
      const [cx, cz] = clampPetToIsland(candX, candZ, ISLAND_ROAM_LIMITS);
      if (Math.hypot(cx - walkerAt[0], cz - walkerAt[2]) >= OWNER_PERSONAL_RADIUS - 0.02) {
        return [cx, cz];
      }
    }
  }

  return [x, z];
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
  ctx.shadowColor = 'rgba(15, 23, 42, 0.22)';
  ctx.shadowBlur = 16;
  ctx.shadowOffsetY = 6;
  ctx.fillStyle = 'rgba(255, 255, 255, 0.98)';
  ctx.strokeStyle = 'rgba(24, 24, 27, 0.22)';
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
  ctx.strokeStyle = 'rgba(24, 24, 27, 0.22)';
  ctx.lineWidth = 4;
  ctx.stroke();

  ctx.fillStyle = '#18181b';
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
    <group position={PLANT_SPOT} userData={MOVING}>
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
  onToggle,
}: {
  islandId: string;
  petId: string;
  fed: boolean;
  onToggle?: () => void;
}) {
  const kibbleRef = useRef<Group>(null);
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
      position={BOWL_SPOT}
      onClick={
        onToggle
          ? (event) => {
              event.stopPropagation();
              onToggle();
            }
          : undefined
      }
    >
      <Built build={build} origin={BOWL_SPOT} />
      <group ref={kibbleRef} position={[0, 0.122, 0]} visible={fed}>
        <Built build={kibbleBuild} origin={BOWL_SPOT} />
      </group>
    </group>
  );
}

function PeePad({ onRelieve }: { onRelieve?: () => void }) {
  const build = useMemo(() => {
    const b = new Builder(3609);
    b.box([0.52, 0.016, 0.38], [0, 0.008, 0], '#e0f2fe');
    b.box([0.44, 0.019, 0.3], [0, 0.01, 0], '#bae6fd');
    return b.finish();
  }, []);
  return (
    <group
      position={PAD_SPOT}
      onClick={
        onRelieve
          ? (event) => {
              event.stopPropagation();
              onRelieve();
            }
          : undefined
      }
    >
      <Built build={build} origin={PAD_SPOT} />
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

/** Physically rolling & bouncing play ball on the island meadow; clickable by user and kicked by dogs. */
function IslandBall({
  ballRef,
  islandId,
  activePetId,
}: {
  ballRef: RefObject<IslandBallState>;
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
    const uiSeq = flyPetManager.getBallKickSeq(islandId, activePetId);
    if (uiSeq !== ball.lastUiKickSeq) {
      ball.lastUiKickSeq = uiSeq;
      const ang = (uiSeq * 1.9 + clock.elapsedTime * 0.7) % (Math.PI * 2);
      kickIslandBallState(ball, Math.cos(ang), Math.sin(ang), 3.6, 2.8, 'user', clock.elapsedTime);
    }
    stepIslandBallPhysics(ball, elapsed, ISLAND_ROAM_LIMITS, HOUSE_RECTS);
    g.position.set(ball.x, ball.y, ball.z);
    s.rotation.set(ball.spinX, 0, ball.spinZ);
  });

  return (
    <group
      ref={posGroup}
      position={[ISLAND_BALL_START[0], ISLAND_BALL_RADIUS, ISLAND_BALL_START[1]]}
      userData={MOVING}
      onClick={(event) => {
        event.stopPropagation();
        const ball = ballRef.current;
        if (!ball) return;
        const ang = Math.atan2(ball.z - CARE_YARD[1], ball.x - CARE_YARD[0]) + 0.85;
        kickIslandBallState(ball, Math.cos(ang), Math.sin(ang), 3.7, 2.9, 'user', performance.now() / 1000);
        flyPetManager.kickIslandBall(islandId, activePetId);
      }}
    >
      <group ref={spinGroup}>
        <Built build={build} origin={[ISLAND_BALL_START[0], ISLAND_BALL_RADIUS, ISLAND_BALL_START[1]]} />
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
  const rippleRefs = useRef<Array<Mesh | null>>([null, null, null]);

  const build = useMemo(() => {
    const b = new Builder(3710);
    const r = WATER_ZONE.radius;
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
  }, []);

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
      mesh.position.set(level > 0.05 ? lx : 0, 0.034, level > 0.05 ? lz : 0);
      mesh.scale.set(scale, scale, 1);
      mesh.visible = level > 0.04 || idx === 0;
    });
  });

  return (
    <group position={[WATER_ZONE.x, 0, WATER_ZONE.z]} userData={MOVING}>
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

/** Swaying botanical grass & wildflower bush zones that rustle visibly when dogs sniff or roll inside. */
function GrassBushZones({ grassRustleRef }: { grassRustleRef: RefObject<number[]> }) {
  const still = useStill();
  const groupRefs = useRef<Array<Group | null>>([]);

  const builds = useMemo(
    () =>
      GRASS_ZONES.map((zone, zIdx) => {
        const b = new Builder(3720 + zIdx * 11);
        const r = zone.radius;
        // Soft botanical grass ground patch
        b.cyl(r, 0.012, [0, 0.006, 0], '#6ea84f', { top: r * 0.96, sides: 20, rough: 0.96, shadowless: true });
        // Layered bush mounds & tall grass blades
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
      }),
    [],
  );

  useFrame(({ clock }, elapsed) => {
    if (still) return;
    const dt = Math.min(0.1, elapsed);
    const rustles = grassRustleRef.current;
    const t = clock.elapsedTime;
    GRASS_ZONES.forEach((_, idx) => {
      const g = groupRefs.current[idx];
      if (!g) return;
      const cur = rustles?.[idx] ?? 0;
      if (rustles && cur > 0) {
        rustles[idx] = Math.max(0, cur - dt * 1.15);
      }
      const breeze = Math.sin(t * 1.6 + idx * 1.4) * 0.018;
      const shake = cur > 0.02 ? Math.sin(t * 15 + idx) * 0.085 * cur : 0;
      g.rotation.set(shake * 0.5, 0, breeze + shake);
      g.scale.set(1 + cur * 0.04, 1 - cur * 0.03, 1 + cur * 0.04);
    });
  });

  return (
    <>
      {GRASS_ZONES.map((zone, idx) => (
        <group key={zone.id} position={[zone.x, 0, zone.z]} userData={MOVING}>
          <group
            ref={(node) => {
              groupRefs.current[idx] = node;
            }}
          >
            <Built build={builds[idx]!} origin={[zone.x, 0, zone.z]} />
          </group>
        </group>
      ))}
    </>
  );
}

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
};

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
  spawnSpot = PET_SPOT,
  petPosRef,
  worldPositionsRef,
  worldPeersRef,
  bubbleScreenRef,
  layer,
  petIndex = 0,
  islandBallRef,
  propPulseRef,
  waterActivityRef,
  grassRustleRef,
  isActive = true,
  onSelect,
}: {
  pet: NonNullable<HomeCare['pet']>;
  islandId: string;
  viewerId: string | null;
  targetRef?: RefObject<WalkerControl | null>;
  wateredSignal: number;
  primarchId?: PrimarchId;
  spawnSpot?: V3;
  petPosRef?: RefObject<readonly [number, number] | null>;
  worldPositionsRef: RefObject<Map<string, readonly [number, number]>>;
  worldPeersRef: RefObject<Map<string, PeerWorldEntry>>;
  bubbleScreenRef: RefObject<Map<string, PetBubbleScreenPos>>;
  layer?: RefObject<HTMLDivElement | null>;
  petIndex?: number;
  islandBallRef: RefObject<IslandBallState>;
  propPulseRef: RefObject<number[]>;
  waterActivityRef: RefObject<{ level: number; x: number; z: number }>;
  grassRustleRef: RefObject<number[]>;
  isActive?: boolean;
  onSelect?: () => void;
}) {
  const still = useStill();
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
  // Pet grows slightly larger and livelier as bond (careDays) increases. A species stands its own share of a dog's height.
  const targetHeight = (0.72 + Math.min(0.14, pet.careDays * 0.02)) * species.size;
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
        const [padX, padY] = worldToSlidingLocal(PAD_SPOT[0], PAD_SPOT[2], spawnSpot[0], spawnSpot[2]);
        flyPetManager.setPadPos(islandId, pet.id, padX, padY);
        const [bx, by] = worldToSlidingLocal(BOWL_EAT_SPOT[0], BOWL_EAT_SPOT[2], spawnSpot[0], spawnSpot[2]);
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
  }, [islandId, pet.id, pet.breed, pet.name, preset, primarchId, spawnSpot, still]);

  const bubbleDomRef = useRef<{ root: HTMLDivElement; text: HTMLSpanElement } | null>(null);
  const bubbleProjectVec = useMemo(() => new Vector3(), []);

  // Mount crisp high-DPI DOM speech bubble into the stage overlay layer when available.
  useEffect(() => {
    const host = layer?.current;
    if (!host || typeof document === 'undefined') {
      bubbleDomRef.current = null;
      return undefined;
    }
    const root = document.createElement('div');
    root.className = 'mg-pet-bubble';
    root.dataset['petBubble'] = pet.id;
    root.hidden = true;
    const bodyEl = document.createElement('div');
    bodyEl.className = 'mg-pet-bubble-body';
    const textEl = document.createElement('span');
    textEl.className = 'mg-pet-bubble-text';
    bodyEl.appendChild(textEl);
    const tailEl = document.createElement('span');
    tailEl.className = 'mg-pet-bubble-tail';
    tailEl.setAttribute('aria-hidden', 'true');
    root.append(bodyEl, tailEl);
    host.appendChild(root);
    bubbleDomRef.current = { root, text: textEl };
    return () => {
      bubbleScreenRef.current?.delete(pet.id);
      root.remove();
      bubbleDomRef.current = null;
    };
  }, [layer, pet.id, bubbleScreenRef]);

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
    x: spawnSpot[0],
    z: spawnSpot[2],
    anchorX: spawnSpot[0],
    anchorZ: spawnSpot[2],
    altitudeY: species.habitat.minY,
    yaw: 0.35,
    goalX: spawnSpot[0],
    goalZ: spawnSpot[2],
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
    lastBallKickSec: -10,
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
  });

  useEffect(() => {
    const map = worldPositionsRef.current;
    const peers = worldPeersRef.current;
    map.set(pet.id, [spawnSpot[0], spawnSpot[2]]);
    peers.set(pet.id, {
      id: pet.id,
      idHash: selfIdHash,
      x: spawnSpot[0],
      z: spawnSpot[2],
      activity: PET_ACTION.ROAM,
    });
    return () => {
      map.delete(pet.id);
      peers.delete(pet.id);
    };
  }, [pet.id, selfIdHash, spawnSpot, worldPositionsRef, worldPeersRef]);

  // React cheerfully when fed, patted, or when the garden plant is watered, forwarding pulses to FlyPet.
  useEffect(() => {
    const state = roam.current;
    const newlyFed = pet.fedToday && !state.prevFed;
    const newlyPat = pet.pattedToday && !state.prevPat;
    const watered = wateredSignal > state.prevWater;
    if (newlyFed) {
      const [bx, by] = worldToSlidingLocal(BOWL_EAT_SPOT[0], BOWL_EAT_SPOT[2], state.anchorX, state.anchorZ);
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
      const [gx, gz] = clampPetToIsland(rawX, rawZ, ISLAND_ROAM_LIMITS);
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
    if (state.celebrate > 0) state.celebrate = Math.max(0, state.celebrate - delta);
    if (state.recall > 0) state.recall = Math.max(0, state.recall - delta);
    if (state.eatDrive > 0) state.eatDrive = Math.max(0, state.eatDrive - delta);
    if (state.bowlExpect > 0) state.bowlExpect = Math.max(0, state.bowlExpect - delta);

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
    // 3D Island Environmental Affordance Sensing & Embedded `gear-cortex` v0.7
    // -----------------------------------------------------------------------
    const novelty = curiosityGrid.observe(state.x, state.z, delta);
    const ball = islandBallRef.current;
    const ballDist = ball ? Math.hypot(ball.x - state.x, ball.z - state.z) : 12;
    const ballSpeed = ball ? Math.hypot(ball.vx, ball.vz) : 0;
    const nearestProp = inspectNearestProp(state.x, state.z);
    const waterInfo = inspectWaterProximity(state.x, state.z);
    const grassInfo = inspectGrassProximity(state.x, state.z);
    const nearestPeer = findNearestPeer(pet.id, state.x, state.z, worldPeersRef.current);

    let ballInteraction = false;
    let propInteraction = false;
    let peerInteraction = false;
    const prevDecision = canUseWasm ? flyPetManager.getCortexDecision(islandId, pet.id) : null;

    // Physical ball nudge/kick when the dog reaches the ball during play or curiosity contact
    if (ball && !prevSnap?.is_sleeping && ballDist < 0.58 && t - state.lastBallKickSec > 0.85) {
      const wantsBallContact =
        prevDecision?.action_code === PET_ACTION.BALL_PLAY ||
        (prevDecision?.action_code === PET_ACTION.SOCIAL_BOND && prevDecision.social_sub_mode === 'co_play') ||
        ballSpeed > 0.25 ||
        ballDist < 0.42;
      if (wantsBallContact) {
        state.lastBallKickSec = t;
        const aimPeer = nearestPeer && nearestPeer.dist < 8 ? nearestPeer.peer : null;
        const dirX = aimPeer ? aimPeer.x - ball.x : Math.sin(state.yaw) + (nextRandom() - 0.5) * 0.7;
        const dirZ = aimPeer ? aimPeer.z - ball.z : Math.cos(state.yaw) + (nextRandom() - 0.5) * 0.7;
        kickIslandBallState(ball, dirX, dirZ, 2.8 + nextRandom() * 1.1, 2.1 + nextRandom() * 0.8, pet.id, t);
        ballInteraction = true;
        state.celebrate = Math.max(state.celebrate, 0.55);
      }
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

    const cortexDecision: PetCognitionDecision | null = canUseWasm
      ? flyPetManager.stepPetEnv(islandId, pet.id, {
          ball_dist: ballDist,
          ball_speed: ballSpeed,
          ball_interaction: ballInteraction,
          prop_dist: nearestProp.dist,
          prop_kind: nearestProp.prop.kind,
          prop_interaction: propInteraction,
          in_water: waterInfo.inWater,
          water_dist: waterInfo.dist,
          in_grass: grassInfo.inGrass,
          grass_dist: grassInfo.dist,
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

    const recalling = !ownerAbsent && state.recall > 0 && !!walkerAt;
    const wantsFood =
      !ownerAbsent &&
      prevSnap !== null &&
      liveFoodAmount > 0.01 &&
      (prevSnap.sez_active ||
        prevSnap.hunger >= SEZ_START_HUNGER ||
        (state.eatDrive > 0 && (prevSnap.hunger > SEZ_STOP_HUNGER || foodCue.cueActive)));
    const hungryForBowl = !recalling && wantsFood;
    const expectingEmptyBowl = !ownerAbsent && !recalling && !hungryForBowl && state.bowlExpect > 0;
    const distToBowl = Math.hypot(BOWL_EAT_SPOT[0] - state.x, BOWL_EAT_SPOT[2] - state.z);
    const atBowl = hungryForBowl && distToBowl <= 0.18;
    const atEmptyBowl = expectingEmptyBowl && distToBowl <= 0.34;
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
      !recalling &&
      !hungryForBowl &&
      !expectingEmptyBowl &&
      !!walkerAt &&
      (state.walkerActiveTimer > 0 || !activeAutonomous) &&
      distToOwner <= FOLLOW_NOTICE_RANGE &&
      distToOwner > standoffDist + 0.32;

    let rawGoalX: number;
    let rawGoalZ: number;
    let autonomousTrot = false;
    let autonomousPace = 1.45;
    if (ownerAbsent) {
      rawGoalX = DOOR_SPOT[0];
      rawGoalZ = DOOR_SPOT[2];
    } else if (recalling && walkerAt) {
      // Stop comfortably BESIDE the player at `standoffDist` rather than walking into the player's body!
      const [sx, sz] = computeStandoffTarget(state.x, state.z, walkerAt[0], walkerAt[2], standoffDist, fallbackAngle);
      rawGoalX = sx;
      rawGoalZ = sz;
      state.goalX = rawGoalX;
      state.goalZ = rawGoalZ;
      state.wait = 0.8;
    } else if (hungryForBowl || expectingEmptyBowl) {
      rawGoalX = BOWL_EAT_SPOT[0];
      rawGoalZ = BOWL_EAT_SPOT[2];
    } else if (followingOwner && walkerAt) {
      const [sx, sz] = computeStandoffTarget(state.x, state.z, walkerAt[0], walkerAt[2], standoffDist, fallbackAngle);
      rawGoalX = sx;
      rawGoalZ = sz;
      state.wait = 0.8;
    } else if (cortexDecision) {
      const act = cortexDecision.action_code;
      if (act === PET_ACTION.BALL_PLAY && ball) {
        rawGoalX = ball.x;
        rawGoalZ = ball.z;
        autonomousTrot = ballDist > 0.35;
        autonomousPace = 2.05;
      } else if (act === PET_ACTION.PROP_PLAY) {
        const chosenProp = ISLAND_PROPS[state.propTargetIdx % ISLAND_PROPS.length] ?? nearestProp.prop;
        const ang = Math.atan2(state.z - chosenProp.z, state.x - chosenProp.x);
        const holdR = chosenProp.radius + 0.22;
        rawGoalX = chosenProp.x + Math.cos(ang) * holdR;
        rawGoalZ = chosenProp.z + Math.sin(ang) * holdR;
        autonomousTrot = Math.hypot(rawGoalX - state.x, rawGoalZ - state.z) > 0.42;
        autonomousPace = 1.45;
      } else if (act === PET_ACTION.WATER_PLAY) {
        const orbitAng = t * 0.75 + (selfIdHash % 7);
        rawGoalX = WATER_ZONE.x + Math.cos(orbitAng) * 0.72;
        rawGoalZ = WATER_ZONE.z + Math.sin(orbitAng) * 0.72;
        autonomousTrot = Math.hypot(rawGoalX - state.x, rawGoalZ - state.z) > 0.35;
        autonomousPace = waterInfo.inWater ? 1.15 : 1.75;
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
          rawGoalX = ball.x;
          rawGoalZ = ball.z;
          autonomousTrot = ballDist > 0.38;
          autonomousPace = 1.95;
        } else if (mode === 'co_rest') {
          const [px, pz] = computeStandoffTarget(state.x, state.z, peer.x, peer.z, 0.98, fallbackAngle);
          rawGoalX = px;
          rawGoalZ = pz;
          autonomousTrot = Math.hypot(px - state.x, pz - state.z) > 0.45;
          autonomousPace = 1.05;
        } else if (mode === 'follow') {
          const [px, pz] = computeStandoffTarget(state.x, state.z, peer.x, peer.z, 1.15, fallbackAngle);
          rawGoalX = px;
          rawGoalZ = pz;
          autonomousTrot = Math.hypot(px - state.x, pz - state.z) > 0.45;
          autonomousPace = 1.65;
        } else {
          // 'sniff' or playful circle hello
          const [px, pz] = computeStandoffTarget(state.x, state.z, peer.x, peer.z, 0.92, fallbackAngle);
          rawGoalX = px;
          rawGoalZ = pz;
          autonomousTrot = Math.hypot(px - state.x, pz - state.z) > 0.38;
          autonomousPace = 1.5;
        }
      } else if (act === PET_ACTION.REST) {
        const cushion = ISLAND_PROPS[1];
        if (cushion && Math.hypot(cushion.x - state.x, cushion.z - state.z) < 3.6) {
          rawGoalX = cushion.x + 0.22;
          rawGoalZ = cushion.z + 0.18;
          autonomousTrot = Math.hypot(rawGoalX - state.x, rawGoalZ - state.z) > 0.45;
          autonomousPace = 1.05;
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
            ISLAND_ROAM_LIMITS,
            nextRandom,
          );
          state.wait = (moodBoost > 0 ? 3.2 : 4.4) + nextRandom() * 3.4;
        }
        rawGoalX = state.goalX;
        rawGoalZ = state.goalZ;
        autonomousTrot = Math.hypot(rawGoalX - state.x, rawGoalZ - state.z) > 0.55;
        autonomousPace = 1.38;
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

    const [steerX, steerZ] = steerAroundRects(state.x, state.z, rawGoalX, rawGoalZ, HOUSE_RECTS);

    const snap = canUseWasm
      ? (() => {
          // Keep WASM's local bowl coordinates pinned to the real 3D BOWL_EAT_SPOT in the sliding local frame.
          if (liveFoodAmount > 0.01) {
            if (atBowl && prevSnap) {
              const [curBx, curBy] = worldToSlidingLocal(BOWL_EAT_SPOT[0], BOWL_EAT_SPOT[2], state.anchorX, state.anchorZ);
              if (Math.hypot(curBx - prevSnap.x, curBy - prevSnap.y) > 0.14) {
                const faceBowlHeading = Math.atan2(BOWL_SPOT[2] - state.z, BOWL_SPOT[0] - state.x);
                state.anchorX = state.x;
                state.anchorZ = state.z;
                flyPetManager.recenterLocalPosition(islandId, pet.id, 0, 0, faceBowlHeading);
              }
            }
            const [bx, by] = worldToSlidingLocal(BOWL_EAT_SPOT[0], BOWL_EAT_SPOT[2], state.anchorX, state.anchorZ);
            flyPetManager.syncFoodBowlCoords(islandId, pet.id, bx, by);
          }

          const [ownerX, ownerY] = atBowl
            ? worldToSlidingLocal(BOWL_EAT_SPOT[0], BOWL_EAT_SPOT[2], state.anchorX, state.anchorZ)
            : worldToSlidingLocal(steerX, steerZ, state.anchorX, state.anchorZ);
          const wakeForFreshFood = (hungryForBowl || expectingEmptyBowl) && !!prevSnap?.is_sleeping;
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
          // v4.0 peer-to-peer cross-observation when 2+ pets inhabit the same island
          flyPetManager.syncIslandPeers(islandId);
          return stepped;
        })()
      : null;

    if (snap) {
      const rawWx = state.anchorX + snap.x * WORLD_PER_FLY;
      const rawWz = state.anchorZ + snap.y * WORLD_PER_FLY;
      const blend = Math.min(1, delta * 11);
      let nextX = state.x + (rawWx - state.x) * blend;
      let nextZ = state.z + (rawWz - state.z) * blend;
      let effectiveSpeed = snap.speed;
      let desiredHeading = snap.heading;

      // Guarantee lively, unmistakable cross-island trot/sprint for recall, bowl, door, or emergent affordance goals.
      const sprintToGoal =
        recalling ||
        (hungryForBowl && !atBowl) ||
        (expectingEmptyBowl && !atEmptyBowl) ||
        (ownerAbsent && Math.hypot(DOOR_SPOT[0] - state.x, DOOR_SPOT[2] - state.z) > 0.35) ||
        autonomousTrot;
      if (sprintToGoal && !snap.is_sleeping && (snap.wake_stretch_remaining ?? 0) <= 0) {
        const sdx = steerX - state.x;
        const sdz = steerZ - state.z;
        const sDist = Math.hypot(sdx, sdz);
        if (sDist > 0.06) {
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
      if (atBowl && (snap.sez_active || hungryForBowl)) {
        const settle = Math.min(1, delta * 10);
        nextX = state.x + (BOWL_EAT_SPOT[0] - state.x) * settle;
        nextZ = state.z + (BOWL_EAT_SPOT[2] - state.z) * settle;
        desiredHeading = Math.atan2(BOWL_SPOT[2] - nextZ, BOWL_SPOT[0] - nextX);
        if (snap.sez_active) {
          effectiveSpeed = 0;
        }
      } else if (atEmptyBowl) {
        // Expectantly alternate gaze between empty bowl and owner!
        effectiveSpeed = 0;
        const lookAtOwner = walkerAt && Math.sin(t * 2.4) > 0;
        desiredHeading = lookAtOwner
          ? Math.atan2(walkerAt[2] - nextZ, walkerAt[0] - nextX)
          : Math.atan2(BOWL_SPOT[2] - nextZ, BOWL_SPOT[0] - nextX);
      } else if (cortexDecision?.action_code === PET_ACTION.SOCIAL_BOND && nearestPeer && nearestPeer.dist < 1.35) {
        desiredHeading = Math.atan2(nearestPeer.peer.z - nextZ, nearestPeer.peer.x - nextX);
        if (cortexDecision.social_sub_mode === 'co_rest') {
          effectiveSpeed *= 0.25;
        }
      } else if (!ownerAbsent && !hungryForBowl && !recalling && !autonomousTrot && walkerAt && distToOwner <= standoffDist + 0.4) {
        // Standing politely beside the owner: turn to face the owner without stepping into them!
        desiredHeading = Math.atan2(walkerAt[2] - nextZ, walkerAt[0] - nextX);
      }

      // Cheer gently after completing a meal bout.
      if (state.wasEating && !snap.sez_active) {
        if (snap.hunger <= SEZ_STOP_HUNGER || snap.food_amount <= 0.01) {
          state.eatDrive = 0;
          state.celebrate = Math.max(state.celebrate, 0.85);
        }
      }
      state.wasEating = snap.sez_active;

      // Enforce hard non-overlap with the player avatar AND other roaming pets every frame!
      const [clampedX, clampedZ] = resolvePetPosition(
        nextX,
        nextZ,
        ownerAbsent ? null : walkerAt,
        pet.id,
        worldPositionsRef.current,
        fallbackAngle,
      );
      const separated = Math.hypot(clampedX - nextX, clampedZ - nextZ) > 0.04;
      state.x = clampedX;
      state.z = clampedZ;

      // Rebase the sliding local connectome origin before the pet ever nears sim.rs's 3.6m room wall or when pushed clear
      const driftFromRaw = Math.hypot(state.x - rawWx, state.z - rawWz);
      if (Math.hypot(snap.x, snap.y) > 1.65 || driftFromRaw > 0.42 || separated) {
        state.anchorX = state.x;
        state.anchorZ = state.z;
        flyPetManager.recenterLocalPosition(islandId, pet.id, 0, 0, desiredHeading);
        const [bx, by] = worldToSlidingLocal(BOWL_EAT_SPOT[0], BOWL_EAT_SPOT[2], state.anchorX, state.anchorZ);
        flyPetManager.syncFoodBowlCoords(islandId, pet.id, bx, by);
        const [px, py] = worldToSlidingLocal(PAD_SPOT[0], PAD_SPOT[2], state.anchorX, state.anchorZ);
        flyPetManager.setPadPos(islandId, pet.id, px, py);
      }

      // A four-legged pet turns its head to where the EPG ring points (the motion layer's doing): its body keeps its
      // own heading. A bird, with no neck to turn, still faces the ring through a need alert.
      const gazeAngle =
        species.rigType === 'avian' && snap.gaze_alert_target && snap.gaze_alert_target !== 'none'
          ? snap.epg_heading
          : desiredHeading;
      const targetYaw = flyPetHeadingToYaw(gazeAngle);
      state.yaw += shortestAngleDelta(targetYaw, state.yaw) * Math.min(1, delta * (snap.is_darting || recalling ? 14 : 9));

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
            ISLAND_ROAM_LIMITS,
          );
          toy.position.set(tx, snap.holding_toy ? state.altitudeY + targetHeight * 0.42 : 0.085, tz);
        }
      } else {
        toy.visible = false;
      }
    } else {
      // Safe fallback patrol before WASM finishes loading or if WASM failed (respects recall & non-overlap!)
      const speed = recalling ? 2.4 : moodBoost >= 2 ? 1.25 : moodBoost === 1 ? 1.05 : 0.85;
      const targetX = recalling || expectingEmptyBowl ? steerX : state.goalX;
      const targetZ = recalling || expectingEmptyBowl ? steerZ : state.goalZ;
      if (!recalling && !expectingEmptyBowl && state.mode === 'idle') {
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
        if (dist < 0.18) {
          state.mode = 'idle';
          state.wait = (moodBoost > 0 ? 1.6 : 2.8) + nextRandom() * 2.4;
        } else {
          state.mode = 'walk';
          const targetYaw = Math.atan2(dx, dz);
          state.yaw += shortestAngleDelta(targetYaw, state.yaw) * Math.min(1, delta * 9);
          const step = Math.min(dist, speed * delta);
          const [nx, nz] = resolvePetPosition(
            state.x + (dx / dist) * step,
            state.z + (dz / dist) * step,
            ownerAbsent ? null : walkerAt,
            pet.id,
            worldPositionsRef.current,
            fallbackAngle,
          );
          state.x = nx;
          state.z = nz;
        }
      }
      // Always enforce personal space even while idle if the player walks right onto the pet!
      const [safeX, safeZ] = resolvePetPosition(
        state.x,
        state.z,
        ownerAbsent ? null : walkerAt,
        pet.id,
        worldPositionsRef.current,
        fallbackAngle,
      );
      state.x = safeX;
      state.z = safeZ;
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

    // v4.0.1 smooth 3D affection & embodied terrain blends (water wading/paddling & grass sniffing/rolling)
    const affection = snap?.affection_behavior ?? 'none';
    const affBlendRate = 1 - Math.exp(-delta * 8.0);
    state.bellyBlend += ((affection === 'belly_up' ? 1 : 0) - state.bellyBlend) * affBlendRate;
    state.cuddleBlend += ((affection === 'cuddle' ? 1 : 0) - state.cuddleBlend) * affBlendRate;
    state.nudgeBlend += ((affection === 'nudge' ? 1 : 0) - state.nudgeBlend) * affBlendRate;
    state.waterBlend += ((waterInfo.inWater && !snap?.is_sleeping ? 1 : 0) - state.waterBlend) * affBlendRate;
    state.sniffBlend += ((grassInfo.inGrass && !snap?.is_sleeping ? 1 : 0) - state.sniffBlend) * affBlendRate;
    const nudgePoke = state.nudgeBlend * (0.5 + 0.5 * Math.sin(t * 6.8));
    const paddleBob = state.waterBlend * Math.abs(Math.sin(t * 9.5)) * 0.055;
    const paddleRoll = state.waterBlend * Math.sin(t * 7.2) * 0.09;
    const sniffPitch = state.sniffBlend * (0.14 + Math.sin(t * 5.6) * 0.05);
    const sniffRoll = state.sniffBlend * Math.sin(t * 3.4) * 0.12;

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
      group.position.set(state.x, state.altitudeY + lifted, state.z);
      group.rotation.y = state.yaw;
      const ch = computeEmergentChannelDelta({
        ...signals,
        gene_chubbiness: geneChub,
        gene_vigor: geneVigor,
      });
      const sqY = ch.squashY;
      const sqXZ = 1 / Math.sqrt(sqY);
      inner.position.set(ch.offsetX, ch.offsetY * 0.45, nudgePoke * 0.08 + ch.offsetZ);
      inner.rotation.set(ch.bodyPitch * 0.7, ch.bodyYaw, ch.bodyRoll, 'YXZ');
      inner.scale.set(sqXZ, sqY, sqXZ);
    } else {
      group.position.set(state.x, lifted, state.z);
      group.rotation.y = state.yaw;
      // A belly rub is asked for lying down (the motion layer's doing): the pet is never turned over.
      inner.position.set(0, paddleBob, nudgePoke * 0.10);
      inner.rotation.set(nudgePoke * 0.16 + sniffPitch, 0, paddleRoll + sniffRoll);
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

    // Display ONLY live emergent `gear-cortex` WASM Broca utterances; hide cleanly when empty or uninitialized.
    const liveSpeech = canUseWasm ? flyPetManager.getSpeech(islandId, pet.id) : null;
    const speechText = liveSpeech?.text.trim() ?? '';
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
      <group ref={holder} position={spawnSpot} rotation={[0, 0.35, 0]} userData={MOVING}>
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

const COMPANION_SPOTS: readonly V3[] = [
  [CARE_YARD[0] - 0.55, 0, CARE_YARD[1] + 0.92],
  [CARE_YARD[0] + 1.45, 0, CARE_YARD[1] + 1.05],
  [CARE_YARD[0] - 1.35, 0, CARE_YARD[1] + 1.55],
  [CARE_YARD[0] + 0.35, 0, CARE_YARD[1] + 1.85],
];

export function CareGarden({
  care,
  islandId = 'default',
  viewerId = null,
  targetRef,
  petPosRef,
  layer,
  mountedPets,
  activePetId,
  peerPets,
  onSelectPet,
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
  onSelectPet?: (petId?: string) => void;
}) {
  const wateredSignal = care.plant ? care.plant.wateredDays * 2 + (care.plant.wateredToday ? 1 : 0) : 0;
  const userIdHash = hashUserId(viewerId);
  const worldPositionsRef = useRef<Map<string, readonly [number, number]>>(new Map());
  const worldPeersRef = useRef<Map<string, PeerWorldEntry>>(new Map());
  const bubbleScreenRef = useRef<Map<string, PetBubbleScreenPos>>(new Map());
  const islandBallRef = useRef<IslandBallState>(createInitialBallState());
  const propPulseRef = useRef<number[]>([0, 0, 0]);
  const waterActivityRef = useRef<{ level: number; x: number; z: number }>({
    level: 0,
    x: WATER_ZONE.x,
    z: WATER_ZONE.z,
  });
  const grassRustleRef = useRef<number[]>(GRASS_ZONES.map(() => 0));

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
    return base;
  }, [mountedPets, care.pet, peerPets]);

  const activePet = allPets.find((p) => p.id === activePetId) ?? allPets[0] ?? null;

  return (
    <>
      {allPets.length > 0 && activePet && (
        <>
          {allPets.map((entry, idx) => (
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
              propPulseRef={propPulseRef}
              waterActivityRef={waterActivityRef}
              grassRustleRef={grassRustleRef}
              isActive={entry.id === activePet.id}
              wateredSignal={wateredSignal}
              primarchId={entry.primarchId}
              spawnSpot={idx === 0 ? PET_SPOT : (COMPANION_SPOTS[(idx - 1) % COMPANION_SPOTS.length] ?? PET_SPOT)}
              onSelect={onSelectPet ? () => onSelectPet(entry.id) : undefined}
            />
          ))}
          <IslandBall ballRef={islandBallRef} islandId={islandId} activePetId={activePet.id} />
          <IslandProps propPulseRef={propPulseRef} />
          <ShallowWaterCove waterActivityRef={waterActivityRef} />
          <GrassBushZones grassRustleRef={grassRustleRef} />
          <FoodBowl
            islandId={islandId}
            petId={activePet.id}
            fed={activePet.fedToday}
            onToggle={() => {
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
            onRelieve={() => {
              flyPetManager.relieveBladder(islandId, activePet.id, userIdHash);
            }}
          />
        </>
      )}
      {care.plant && (
        <Plant
          species={care.plant.species}
          wateredDays={care.plant.wateredDays}
          wateredToday={care.plant.wateredToday}
        />
      )}
    </>
  );
}
