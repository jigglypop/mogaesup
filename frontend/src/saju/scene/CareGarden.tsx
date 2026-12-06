import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';

import { useFrame } from '@react-three/fiber';
import {
  AnimationAction,
  AnimationClip,
  AnimationMixer,
  Box3,
  BoxGeometry,
  CanvasTexture,
  Group,
  LoopRepeat,
  MeshBasicMaterial,
  Object3D,
  SRGBColorSpace,
  SkinnedMesh,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  Vector3,
} from 'three';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';

import {
  ACTION,
  flyPetManager,
  hashUserId,
  inferPresetFromBreed,
} from '../../pets/flypet/flypetClient';
import {
  flyPetHeadingToYaw,
  flyPetToIslandWorld,
  islandWorldToFlyPet,
  shortestAngleDelta,
  type IslandYardBounds,
} from '../../pets/flypet/islandBridge';
import { growthStep, type HomeCare, type PlantSpecies } from '../care';
import { Builder, type V3 } from './build';
import { Built } from './Built';
import { loadDecorModel } from './decorModel';
import { CARE_YARD } from './estate/layout';
import { useStill } from './parts';
import { MOVING } from './Static';
import type { WalkerControl } from './Walkers';
import { usePhotoAsset } from './works';

// The owner's pet and potted plant in the front lawn: the pet is driven by the FlyWire v783 352-neuron connectome
// WASM engine (with a safe random-walk patrol fallback before WASM initializes or on load failure).
const PET_SPOT: V3 = [CARE_YARD[0] + 0.4, 0, CARE_YARD[1]];
const PLANT_SPOT: V3 = [CARE_YARD[0] - 0.58, 0, CARE_YARD[1]];
const BOWL_SPOT: V3 = [CARE_YARD[0] + 0.85, 0, CARE_YARD[1] + 0.34];

const YARD_BOUNDS: IslandYardBounds = {
  originX: CARE_YARD[0],
  originZ: CARE_YARD[1],
  worldPerFlyMeter: 0.72,
  radiusX: 2.25,
  radiusZ: 1.95,
  obstacles: [
    { x: PLANT_SPOT[0], z: PLANT_SPOT[2], radius: 0.62 },
    { x: BOWL_SPOT[0], z: BOWL_SPOT[2], radius: 0.46 },
  ],
};

const HIT_BOX = new BoxGeometry(0.85, 0.85, 0.85);

/** Minimal glass-style speech pill texture for vocalization / sleep status over the 3D pet. */
function makeBubbleMaterial(text: string, accent: string): SpriteMaterial | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 160;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
  ctx.strokeStyle = accent;
  ctx.lineWidth = 4;
  const r = 24;
  const x = 10;
  const y = 10;
  const w = 140;
  const h = 44;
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
  ctx.font = '700 26px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, canvas.width / 2, canvas.height / 2 + 1);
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

function FoodBowl({ fed }: { fed: boolean }) {
  const build = useMemo(() => {
    const b = new Builder(3601);
    b.cyl(0.17, 0.12, [0, 0.06, 0], '#6dada9', { top: 0.14, sides: 16 });
    b.cyl(0.11, 0.014, [0, 0.122, 0], '#415f5c', { sides: 16 });
    if (fed) {
      for (let i = 0; i < 10; i++) {
        const angle = i * 2.4;
        const radius = Math.sqrt(i) * 0.026;
        b.ball(0.028, [Math.cos(angle) * radius, 0.14, Math.sin(angle) * radius], '#b17a46', { detail: 10 });
      }
    }
    return b.finish();
  }, [fed]);
  return <group position={BOWL_SPOT}><Built build={build} origin={BOWL_SPOT} /></group>;
}

/** A small seated dog while a removed or unavailable imported breed has no model. */
function DogFallback() {
  const build = useMemo(() => {
    const b = new Builder(412);
    b.ball(0.22, [0, 0.22, 0], '#b99571', { scale: [0.8, 1, 1.25], detail: 14 });
    b.ball(0.17, [0, 0.43, 0.14], '#ccab86', { detail: 14 });
    for (const side of [-1, 1]) {
      b.ball(0.09, [side * 0.135, 0.41, 0.11], '#8d6a4f', { scale: [0.65, 1.4, 0.8], detail: 12 });
      b.ball(0.02, [side * 0.06, 0.47, 0.285], '#322922', { detail: 10 });
      b.ball(0.07, [side * 0.1, 0.067, 0.17], '#c8a17d', { scale: [0.8, 0.8, 1.23], detail: 12 });
    }
    b.ball(0.038, [0, 0.415, 0.307], '#49372b', { detail: 10 });
    return b.finish();
  }, []);
  return <Built build={build} origin={[0, 0, 0]} />;
}

/** Strips root horizontal translation so the roaming controller drives the dog's position cleanly. */
function inPlaceClip(clip: AnimationClip): AnimationClip {
  const held = clip.clone();
  const root = held.tracks.find((track) => track.name.endsWith('.position'));
  if (root) {
    const values = root.values;
    const [x, z] = [values[0]!, values[2]!];
    for (let at = 0; at < values.length; at += 3) {
      values[at] = x;
      values[at + 2] = z;
    }
  }
  return held;
}

const petBox = new Box3();
const petSize = new Vector3();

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
}: {
  pet: NonNullable<HomeCare['pet']>;
  islandId: string;
  viewerId: string | null;
  targetRef?: RefObject<WalkerControl | null>;
  wateredSignal: number;
}) {
  const still = useStill();
  const [loaded, setLoaded] = useState<{
    object: Object3D;
    mixer: AnimationMixer | null;
    idle: AnimationAction | null;
    walk: AnimationAction | null;
    sleep: AnimationAction | null;
    vocal: AnimationAction | null;
  } | null>(null);
  const [failed, setFailed] = useState(false);
  usePhotoAsset(!!loaded || failed);

  // Pet grows slightly larger and livelier as bond (careDays) increases.
  const targetHeight = 0.72 + Math.min(0.14, pet.careDays * 0.02);
  const preset = useMemo(() => inferPresetFromBreed(pet.breed), [pet.breed]);
  const userIdHash = useMemo(() => hashUserId(viewerId), [viewerId]);

  const wasmBound = useRef(false);
  useEffect(() => {
    if (still) return undefined;
    let live = true;
    let acquired = false;
    const initialFly = islandWorldToFlyPet(PET_SPOT[0], PET_SPOT[2], YARD_BOUNDS);
    void flyPetManager
      .init()
      .then(() => {
        if (!live) return;
        flyPetManager.acquire(islandId, pet.id, {
          breed: pet.breed,
          preset,
          initialPos: initialFly,
        });
        acquired = true;
        wasmBound.current = true;
      })
      .catch(() => {
        wasmBound.current = false;
      });
    return () => {
      live = false;
      wasmBound.current = false;
      if (acquired) {
        flyPetManager.release(islandId, pet.id);
      }
    };
  }, [islandId, pet.id, pet.breed, preset, still]);

  const vocalMat = useMemo(
    () => makeBubbleMaterial(preset === 'cat' ? '야옹!' : '멍!', '#c23a33'),
    [preset],
  );
  const sleepMat = useMemo(() => makeBubbleMaterial('Zzz', '#6a4de0'), []);
  useEffect(
    () => () => {
      vocalMat?.map?.dispose();
      vocalMat?.dispose();
      sleepMat?.map?.dispose();
      sleepMat?.dispose();
    },
    [vocalMat, sleepMat],
  );

  useEffect(() => {
    let live = true;
    const skinned = new Set<SkinnedMesh['skeleton']>();
    let mixer: AnimationMixer | null = null;
    loadDecorModel(pet.modelUrl).then(
      (scene) => {
        if (!live) return;
        const copy = cloneSkinned(scene);
        const byName = (wanted: readonly string[]) =>
          scene.animations.find((item) => wanted.includes(item.name.toLowerCase()));
        const idleClip = byName(['idle', 'stand', 'breathe']);
        const walkClip = byName(['walk', 'run', 'trot']);
        const sleepClip = byName(['lie_hold', 'lie', 'sleep', 'sit_hold']);
        const vocalClip = byName(['bark', 'jump']);
        let idle: AnimationAction | null = null;
        let walk: AnimationAction | null = null;
        let sleep: AnimationAction | null = null;
        let vocal: AnimationAction | null = null;
        if (idleClip || walkClip || sleepClip || vocalClip) {
          mixer = new AnimationMixer(copy);
          if (idleClip) {
            idle = mixer.clipAction(inPlaceClip(idleClip));
            idle.setLoop(LoopRepeat, Infinity);
            idle.play();
          }
          if (walkClip) {
            walk = mixer.clipAction(inPlaceClip(walkClip));
            walk.setLoop(LoopRepeat, Infinity);
          }
          if (sleepClip) {
            sleep = mixer.clipAction(inPlaceClip(sleepClip));
            sleep.setLoop(LoopRepeat, Infinity);
          }
          if (vocalClip) {
            vocal = mixer.clipAction(inPlaceClip(vocalClip));
            vocal.setLoop(LoopRepeat, Infinity);
          }
          mixer.setTime(0);
          copy.updateMatrixWorld(true);
        }
        petBox.setFromObject(copy).getSize(petSize);
        const scale = petSize.y > 0 ? targetHeight / petSize.y : 1;
        copy.scale.setScalar(scale);
        petBox.setFromObject(copy);
        copy.position.y -= petBox.min.y;
        copy.traverse((part) => {
          if (part instanceof SkinnedMesh) skinned.add(part.skeleton);
          part.castShadow = true;
          part.receiveShadow = true;
        });
        setLoaded({ object: copy, mixer, idle, walk, sleep, vocal });
      },
      () => {
        if (live) setFailed(true);
      },
    );
    return () => {
      live = false;
      mixer?.stopAllAction();
      for (const skeleton of skinned) skeleton.dispose();
    };
  }, [pet.modelUrl, targetHeight]);

  const holder = useRef<Group>(null);
  const body = useRef<Group>(null);
  const bubble = useRef<Sprite>(null);
  const activeClip = useRef<'idle' | 'walk' | 'sleep' | 'vocal'>('idle');
  const moodBoost = (pet.fedToday ? 1 : 0) + (pet.pattedToday ? 1 : 0);

  const roam = useRef({
    x: PET_SPOT[0],
    z: PET_SPOT[2],
    yaw: 0.35,
    goalX: PET_SPOT[0],
    goalZ: PET_SPOT[2],
    mode: 'idle' as 'idle' | 'walk',
    wait: 1.4,
    hop: 0,
    celebrate: 0,
    seed: 17,
    prevFed: pet.fedToday,
    prevPat: pet.pattedToday,
    prevWater: wateredSignal,
  });

  // React cheerfully when fed, patted, or when the garden plant is watered, forwarding pulses to FlyPet.
  useEffect(() => {
    const state = roam.current;
    const newlyFed = pet.fedToday && !state.prevFed;
    const newlyPat = pet.pattedToday && !state.prevPat;
    const watered = wateredSignal > state.prevWater;
    if (newlyFed) {
      const [bx, by] = islandWorldToFlyPet(BOWL_SPOT[0], BOWL_SPOT[2], YARD_BOUNDS);
      flyPetManager.triggerAction(islandId, pet.id, ACTION.TREAT, {
        targetX: bx,
        targetY: by,
        userIdHash,
      });
    }
    if (newlyPat) {
      flyPetManager.triggerAction(islandId, pet.id, ACTION.PET, { userIdHash });
    }
    if (newlyFed || newlyPat || watered) {
      state.celebrate = 1.8;
      state.wait = 0.25;
      if (watered) {
        const [px, py] = islandWorldToFlyPet(PLANT_SPOT[0] + 0.52, PLANT_SPOT[2] + 0.42, YARD_BOUNDS);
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

  const pickGoal = () => {
    const radius = moodBoost > 0 ? 1.38 : 0.92;
    for (let attempt = 0; attempt < 8; attempt++) {
      const angle = nextRandom() * Math.PI * 2;
      const dist = 0.38 + Math.sqrt(nextRandom()) * (radius - 0.38);
      const gx = CARE_YARD[0] + Math.cos(angle) * dist;
      const gz = CARE_YARD[1] + Math.sin(angle) * dist * 0.85;
      const farPlant = Math.hypot(gx - PLANT_SPOT[0], gz - PLANT_SPOT[2]) > 0.62;
      const farBowl = Math.hypot(gx - BOWL_SPOT[0], gz - BOWL_SPOT[2]) > 0.46;
      if (farPlant && farBowl) return [gx, gz] as const;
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
      inner.position.y = 0;
      inner.rotation.set(0, 0, 0);
      inner.scale.setScalar(1);
      if (bubble.current) bubble.current.visible = false;
      return;
    }

    const delta = Math.min(0.1, elapsed);
    const state = roam.current;
    const t = clock.elapsedTime;
    if (state.celebrate > 0) state.celebrate = Math.max(0, state.celebrate - delta);

    let wantClip: 'idle' | 'walk' | 'sleep' | 'vocal' = 'idle';
    let lift = 0;
    let waddle = 0;
    let scaleY = 1;
    let scaleXZ = 1;
    let mixerRate = 1;
    let bubbleMode: 'none' | 'vocal' | 'sleep' = 'none';

    const canUseWasm = wasmBound.current && flyPetManager.has(islandId, pet.id);
    const snap = canUseWasm
      ? (() => {
          const walkerAt = targetRef?.current?.at;
          const [ownerX, ownerY] = walkerAt
            ? islandWorldToFlyPet(walkerAt[0], walkerAt[2], YARD_BOUNDS)
            : islandWorldToFlyPet(PET_SPOT[0], PET_SPOT[2], YARD_BOUNDS);
          return flyPetManager.step(islandId, pet.id, {
            dt: delta,
            ownerX,
            ownerY,
            userIdHash,
            externalLoop: true,
          });
        })()
      : null;

    if (snap) {
      const [wx, wz] = flyPetToIslandWorld(snap.x, snap.y, YARD_BOUNDS);
      const blend = Math.min(1, delta * 10);
      state.x += (wx - state.x) * blend;
      state.z += (wz - state.z) * blend;
      const targetYaw = flyPetHeadingToYaw(snap.heading);
      state.yaw += shortestAngleDelta(targetYaw, state.yaw) * Math.min(1, delta * 9);

      if (snap.is_sleeping) {
        wantClip = 'sleep';
        const breath = Math.sin(t * 1.45) * 0.022;
        scaleXZ = loaded?.sleep ? 1 + breath * 0.6 : 1.07 + breath;
        scaleY = loaded?.sleep ? 1 - breath * 0.5 : 0.74 - breath;
        waddle = snap.cpg_wave * 0.03;
        bubbleMode = 'sleep';
      } else if (snap.vocal_active) {
        wantClip = 'vocal';
        lift = Math.abs(Math.sin(t * 11)) * 0.11;
        waddle = snap.cpg_wave * 0.1;
        bubbleMode = 'vocal';
      } else if (snap.speed > 0.08) {
        wantClip = 'walk';
        mixerRate = 0.85 + snap.speed * 0.65;
        state.hop += delta * (8 + snap.speed * 4);
        lift = (loaded?.walk ? 0 : Math.abs(Math.sin(state.hop)) * 0.07) + Math.abs(snap.cpg_wave) * 0.025;
        waddle = Math.sin(state.hop) * (loaded?.walk ? 0.02 : 0.055) + snap.cpg_wave * 0.09;
      } else {
        wantClip = 'idle';
        lift = Math.abs(snap.cpg_wave) * 0.032;
        waddle = snap.cpg_wave * 0.11 + Math.sin(t * 2.1) * 0.014;
      }

      if (state.celebrate > 0 && !snap.is_sleeping) {
        lift += Math.abs(Math.sin(state.celebrate * Math.PI * 2.5)) * 0.18;
      }
    } else {
      // Safe fallback patrol before WASM finishes loading or if WASM failed
      const speed = moodBoost >= 2 ? 1.05 : moodBoost === 1 ? 0.88 : 0.64;
      if (state.mode === 'idle') {
        state.wait -= delta;
        if (state.wait <= 0) {
          const [gx, gz] = pickGoal();
          state.goalX = gx;
          state.goalZ = gz;
          state.mode = 'walk';
        }
      } else {
        const dx = state.goalX - state.x;
        const dz = state.goalZ - state.z;
        const dist = Math.hypot(dx, dz);
        if (dist < 0.06) {
          state.mode = 'idle';
          state.wait = (moodBoost > 0 ? 1.3 : 2.6) + nextRandom() * 2.4;
        } else {
          const targetYaw = Math.atan2(dx, dz);
          state.yaw += shortestAngleDelta(targetYaw, state.yaw) * Math.min(1, delta * 7.5);
          const step = Math.min(dist, speed * delta);
          state.x += (dx / dist) * step;
          state.z += (dz / dist) * step;
        }
      }
      wantClip = state.mode;
      mixerRate = state.mode === 'walk' ? 1.15 : 1;
      if (state.celebrate > 0) {
        lift = Math.abs(Math.sin(state.celebrate * Math.PI * 2.5)) * 0.22;
        waddle = Math.sin(state.celebrate * 16) * 0.08;
      } else if (state.mode === 'walk') {
        state.hop += delta * (moodBoost > 0 ? 12 : 9.5);
        lift = loaded?.walk ? 0 : Math.abs(Math.sin(state.hop)) * 0.075;
        waddle = Math.sin(state.hop) * (loaded?.walk ? 0.025 : 0.065);
      } else {
        waddle = Math.sin(t * 2.2) * 0.02;
      }
    }

    // Crossfade rigged clips if present.
    if (loaded?.mixer) {
      const actionOf = (mode: 'idle' | 'walk' | 'sleep' | 'vocal') => {
        if (mode === 'walk') return loaded.walk ?? loaded.idle;
        if (mode === 'sleep') return loaded.sleep ?? loaded.idle;
        if (mode === 'vocal') return loaded.vocal ?? loaded.idle;
        return loaded.idle;
      };
      if (wantClip !== activeClip.current) {
        const from = actionOf(activeClip.current);
        const to = actionOf(wantClip);
        if (to && to !== from) {
          to.reset().play();
          if (from) from.crossFadeTo(to, 0.22, false);
        }
        activeClip.current = wantClip;
      }
      loaded.mixer.update(delta * mixerRate);
    }

    group.position.set(state.x, 0, state.z);
    group.rotation.y = state.yaw;
    inner.position.y = lift;
    inner.rotation.z = waddle;
    inner.scale.set(scaleXZ, scaleY, scaleXZ);

    const sprite = bubble.current;
    if (sprite) {
      if (bubbleMode === 'vocal' && vocalMat) {
        if (sprite.material !== vocalMat) sprite.material = vocalMat;
        sprite.visible = true;
        sprite.position.y = targetHeight + 0.34 + Math.sin(t * 8) * 0.04;
      } else if (bubbleMode === 'sleep' && sleepMat) {
        if (sprite.material !== sleepMat) sprite.material = sleepMat;
        sprite.visible = true;
        sprite.position.y = targetHeight + 0.24 + Math.sin(t * 1.8) * 0.05;
      } else {
        sprite.visible = false;
      }
    }
  });

  return (
    <group ref={holder} position={PET_SPOT} rotation={[0, 0.35, 0]} userData={MOVING}>
      <group ref={body}>
        {loaded ? <primitive object={loaded.object} /> : failed ? <DogFallback /> : null}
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
        }}
      />
    </group>
  );
}

export function CareGarden({
  care,
  islandId = 'default',
  viewerId = null,
  targetRef,
}: {
  care: HomeCare;
  islandId?: string;
  viewerId?: string | null;
  targetRef?: RefObject<WalkerControl | null>;
}) {
  const wateredSignal = care.plant ? care.plant.wateredDays * 2 + (care.plant.wateredToday ? 1 : 0) : 0;
  return (
    <>
      {care.pet && (
        <>
          <RoamingPet
            key={`${islandId}:${care.pet.id}:${care.pet.modelUrl}`}
            pet={care.pet}
            islandId={islandId}
            viewerId={viewerId}
            targetRef={targetRef}
            wateredSignal={wateredSignal}
          />
          <FoodBowl fed={care.pet.fedToday} />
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
