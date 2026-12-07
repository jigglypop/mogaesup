import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';

import { useFrame } from '@react-three/fiber';
import {
  BoxGeometry,
  CanvasTexture,
  Group,
  Mesh,
  MeshBasicMaterial,
  SRGBColorSpace,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
} from 'three';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';

import {
  ACTION,
  flyPetManager,
  hashUserId,
  inferPresetFromBreed,
  type PetPhenotype,
  type PrimarchId,
} from '../../pets/flypet/flypetClient';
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

/** Minimal glass-style speech pill texture for vocalization / learned-word / pure-brain speech over the 3D pet. */
function makeBubbleMaterial(text: string, accent: string, wide = false): SpriteMaterial | null {
  if (typeof document === 'undefined') return null;
  const multiLine = wide && text.length > 22;
  const canvas = document.createElement('canvas');
  canvas.width = multiLine ? 480 : wide ? 360 : 160;
  canvas.height = multiLine ? 124 : wide ? 72 : 64;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
  ctx.strokeStyle = accent;
  ctx.lineWidth = 4;
  const r = multiLine ? 22 : wide ? 26 : 24;
  const x = 10;
  const y = 10;
  const w = canvas.width - 20;
  const h = canvas.height - 20;
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#1d1830';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (multiLine) {
    ctx.font = '700 20px sans-serif';
    const maxCharsPerLine = 24;
    const words = text.split(/\s+/);
    const lines: string[] = [];
    let cur = '';
    for (const word of words) {
      const candidate = cur ? `${cur} ${word}` : word;
      if (candidate.length <= maxCharsPerLine) {
        cur = candidate;
      } else {
        if (cur) lines.push(cur);
        cur = word;
        if (lines.length === 2) break;
      }
    }
    if (cur && lines.length < 3) lines.push(cur);
    const displayLines = lines.slice(0, 3);
    if (text.length > displayLines.join(' ').length + 2) {
      const last = displayLines[displayLines.length - 1] ?? '';
      displayLines[displayLines.length - 1] = `${last.slice(0, maxCharsPerLine - 1)}…`;
    }
    const lineHeight = 27;
    const startY = canvas.height / 2 - ((displayLines.length - 1) * lineHeight) / 2;
    displayLines.forEach((line, idx) => {
      ctx.fillText(line, canvas.width / 2, startY + idx * lineHeight, w - 24);
    });
  } else {
    ctx.font = wide ? '700 21px sans-serif' : '700 26px sans-serif';
    ctx.fillText(text, canvas.width / 2, canvas.height / 2 + 1, w - 22);
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return new SpriteMaterial({ map: texture, transparent: true, depthWrite: false });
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

/**
 * The island's adopted pet driven by `flypet-wasm` (FlyWire v783 352-neuron connectome).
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
  isActive?: boolean;
  onSelect?: () => void;
}) {
  const still = useStill();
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

  const vocalMat = useMemo(
    () => makeBubbleMaterial(species.vocalText, '#c23a33'),
    [species.vocalText],
  );
  const sleepMat = useMemo(() => makeBubbleMaterial('Zzz', '#6a4de0'), []);
  const eatMat = useMemo(
    () =>
      makeBubbleMaterial(
        species.rigType === 'avian' ? '콕콕' : '냠냠',
        '#13764f',
      ),
    [species.rigType],
  );
  const alertMat = useMemo(
    () => makeBubbleMaterial(preset === 'cat' ? '화장실!' : '산책!', '#c23a33'),
    [preset],
  );
  const toyMat = useMemo(() => makeBubbleMaterial('물었다!', '#d97706'), []);
  const dartMat = useMemo(() => makeBubbleMaterial('깜짝!', '#c23a33'), []);
  const dynamicBubbleRef = useRef<{ key: string; mat: SpriteMaterial | null; wide: boolean }>({
    key: '',
    mat: null,
    wide: false,
  });
  useEffect(
    () => () => {
      for (const mat of [vocalMat, sleepMat, eatMat, alertMat, toyMat, dartMat]) {
        mat?.map?.dispose();
        mat?.dispose();
      }
      dynamicBubbleRef.current.mat?.map?.dispose();
      dynamicBubbleRef.current.mat?.dispose();
      dynamicBubbleRef.current = { key: '', mat: null, wide: false };
    },
    [vocalMat, sleepMat, eatMat, alertMat, toyMat, dartMat],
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
  const yard = useRef<Group>(null);
  const poseRef = useRef<SpeciesPose | null>(null);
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
    seed: (hashUserId(pet.id) % 997) + 17,
    prevFed: pet.fedToday,
    prevPat: pet.pattedToday,
    prevWater: wateredSignal,
  });

  useEffect(() => {
    const map = worldPositionsRef.current;
    map.set(pet.id, [spawnSpot[0], spawnSpot[2]]);
    return () => {
      map.delete(pet.id);
    };
  }, [pet.id, spawnSpot, worldPositionsRef]);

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

  useFrame(({ clock }, elapsed) => {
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
      if (hearts.current) hearts.current.visible = false;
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
    let bubbleMode: 'none' | 'vocal' | 'sleep' | 'eat' | 'alert' | 'toy' | 'dart' = 'none';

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

    // Clear active recall gracefully once the pet runs up beside the owner (never inside the owner!) and celebrate!
    if (state.recall > 0 && walkerAt && distToOwner <= arrivalDist) {
      state.recall = 0;
      state.celebrate = Math.max(state.celebrate, 1.25);
      state.wait = 1.8;
      if (canUseWasm && !flyPetManager.getSpeech(islandId, pet.id)) {
        flyPetManager.setSpeech(islandId, pet.id, species.vocalText, 'pure', 2200);
      }
    }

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
    const followingOwner =
      !ownerAbsent &&
      !recalling &&
      !hungryForBowl &&
      !expectingEmptyBowl &&
      !!walkerAt &&
      distToOwner <= FOLLOW_NOTICE_RANGE &&
      distToOwner > standoffDist + 0.32;

    let rawGoalX: number;
    let rawGoalZ: number;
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

      // Guarantee lively, unmistakable cross-island sprint when recalled, trotting to a filled/called food bowl, or waiting at the door.
      const sprintToGoal = recalling || (hungryForBowl && !atBowl) || (expectingEmptyBowl && !atEmptyBowl) || (ownerAbsent && Math.hypot(DOOR_SPOT[0] - state.x, DOOR_SPOT[2] - state.z) > 0.35);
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
              : preset === 'cat'
                ? 1.65
                : 2.25;
          const minWorldSpeed = basePace * liveStride * Math.min(1, sDist / (recalling ? 1.4 : 0.7));
          const wasmStep = Math.hypot(nextX - state.x, nextZ - state.z);
          const minStep = Math.min(sDist, Math.max(0.45 * delta, minWorldSpeed * delta));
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
      } else if (!ownerAbsent && !hungryForBowl && !recalling && walkerAt && distToOwner <= standoffDist + 0.4) {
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
      // What is said over its head. How its body moves is the motion layer's (`petMotion.ts`), from the same snapshot.
      if (snap.is_sleeping) {
        bubbleMode = 'sleep';
      } else if (snap.is_darting) {
        bubbleMode = 'dart';
      } else if (snap.sez_active) {
        bubbleMode = 'eat';
      } else if (snap.gaze_alert_target && snap.gaze_alert_target !== 'none') {
        bubbleMode = 'alert';
      } else if (snap.vocal_active) {
        bubbleMode = 'vocal';
      } else if (snap.holding_toy) {
        bubbleMode = 'toy';
      }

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

    // Publish live world `(x, z)` to shared peer map AND (if active) camera focus / owner call facing
    worldPositionsRef.current.set(pet.id, [state.x, state.z]);
    if (petPosRef && isActive) {
      petPosRef.current = [state.x, state.z];
    }

    // v4.0.1 smooth 3D affection blends (belly_up lifted >= 0.88H to clear Y=0, smooth nudgeBlend,
    // head-preserving leg-fold cuddle crouch without floor-clipping tilt, and walk damping during belly_up)
    const affection = snap?.affection_behavior ?? 'none';
    const affBlendRate = 1 - Math.exp(-delta * 8.0);
    state.bellyBlend += ((affection === 'belly_up' ? 1 : 0) - state.bellyBlend) * affBlendRate;
    state.cuddleBlend += ((affection === 'cuddle' ? 1 : 0) - state.cuddleBlend) * affBlendRate;
    state.nudgeBlend += ((affection === 'nudge' ? 1 : 0) - state.nudgeBlend) * affBlendRate;
    const nudgePoke = state.nudgeBlend * (0.5 + 0.5 * Math.sin(t * 6.8));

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

    if (isBird) {
      group.position.set(state.x, state.altitudeY, state.z);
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
      group.position.set(state.x, 0, state.z);
      group.rotation.y = state.yaw;
      // A belly rub is asked for lying down (the motion layer's doing): the pet is never turned over.
      inner.position.set(0, 0, nudgePoke * 0.10);
      inner.rotation.set(nudgePoke * 0.16, 0, 0);
      inner.scale.setScalar(1);
    }

    if (hearts.current) {
      const showHearts =
        affection === 'nudge' ||
        affection === 'belly_up' ||
        affection === 'cuddle' ||
        affection === 'gift_bring';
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

    const sprite = bubble.current;
    if (sprite) {
      const liveSpeech = canUseWasm ? flyPetManager.getSpeech(islandId, pet.id) : null;
      const dynamicText =
        liveSpeech?.text ??
        (bubbleMode === 'vocal' && snap?.utterance_hint ? snap.utterance_hint : null);

      let activeMat: SpriteMaterial | null = null;
      let wideBubble = false;

      if (dynamicText) {
        const accent = liveSpeech?.mode === 'broca' ? '#6a4de0' : '#c23a33';
        wideBubble = dynamicText.length > 6;
        const cacheKey = `${accent}:${wideBubble ? 'w' : 's'}:${dynamicText}`;
        if (dynamicBubbleRef.current.key !== cacheKey) {
          dynamicBubbleRef.current.mat?.map?.dispose();
          dynamicBubbleRef.current.mat?.dispose();
          dynamicBubbleRef.current = {
            key: cacheKey,
            mat: makeBubbleMaterial(dynamicText, accent, wideBubble),
            wide: wideBubble,
          };
        }
        activeMat = dynamicBubbleRef.current.mat;
      } else {
        activeMat =
          bubbleMode === 'dart'
            ? dartMat
            : bubbleMode === 'eat'
              ? eatMat
              : bubbleMode === 'alert'
                ? alertMat
                : bubbleMode === 'toy'
                  ? toyMat
                  : bubbleMode === 'vocal'
                    ? vocalMat
                    : bubbleMode === 'sleep'
                      ? sleepMat
                      : null;
      }

      if (activeMat) {
        if (sprite.material !== activeMat) sprite.material = activeMat;
        const multiLineBubble = Boolean(dynamicText && wideBubble && dynamicText.length > 22);
        sprite.scale.set(
          multiLineBubble ? 1.72 : wideBubble ? 1.48 : 0.72,
          multiLineBubble ? 0.45 : wideBubble ? 0.32 : 0.29,
          1,
        );
        sprite.visible = true;
        const speedBob = bubbleMode === 'sleep' ? 1.8 : 6;
        const baseBubbleY = targetHeight + 0.32;
        sprite.position.y = baseBubbleY + Math.sin(t * speedBob) * 0.04;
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
              isActive={entry.id === activePet.id}
              wateredSignal={wateredSignal}
              primarchId={entry.primarchId}
              spawnSpot={idx === 0 ? PET_SPOT : (COMPANION_SPOTS[(idx - 1) % COMPANION_SPOTS.length] ?? PET_SPOT)}
              onSelect={onSelectPet ? () => onSelectPet(entry.id) : undefined}
            />
          ))}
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
