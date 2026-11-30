import { useEffect, useMemo, useRef, useState } from 'react';

import { useFrame } from '@react-three/fiber';
import {
  AnimationAction,
  AnimationClip,
  AnimationMixer,
  Box3,
  Group,
  LoopRepeat,
  MeshBasicMaterial,
  Object3D,
  SkinnedMesh,
  SphereGeometry,
  Vector3,
} from 'three';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';

import { growthStep, type HomeCare, type PlantSpecies } from '../care';
import { Builder, type V3 } from './build';
import { Built } from './Built';
import { loadDecorModel } from './decorModel';
import { CARE_YARD } from './estate/layout';
import { useStill } from './parts';
import { MOVING } from './Static';
import { usePhotoAsset } from './works';

// The owner's pet and potted plant in the front lawn: the dog naturally wanders around the yard (and perks up when
// fed, patted or when the plant is watered), while the plant grows visibly taller and fuller with each watering.
const PET_SPOT: V3 = [CARE_YARD[0] + 0.4, 0, CARE_YARD[1]];
const PLANT_SPOT: V3 = [CARE_YARD[0] - 0.58, 0, CARE_YARD[1]];
const BOWL_SPOT: V3 = [CARE_YARD[0] + 0.85, 0, CARE_YARD[1] + 0.34];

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
 * The owner's adopted pet: plays its idle/walk rig when available and naturally wanders around the front yard,
 * trotting further and hopping joyfully when fed, patted, or when the garden plant is watered.
 */
function RoamingPet({
  pet,
  wateredSignal,
}: {
  pet: NonNullable<HomeCare['pet']>;
  wateredSignal: number;
}) {
  const still = useStill();
  const [loaded, setLoaded] = useState<{
    object: Object3D;
    mixer: AnimationMixer | null;
    idle: AnimationAction | null;
    walk: AnimationAction | null;
  } | null>(null);
  const [failed, setFailed] = useState(false);
  usePhotoAsset(!!loaded || failed);

  // Pet grows slightly larger and livelier as bond (careDays) increases.
  const targetHeight = 0.72 + Math.min(0.14, pet.careDays * 0.02);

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
        let idle: AnimationAction | null = null;
        let walk: AnimationAction | null = null;
        if (idleClip || walkClip) {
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
        setLoaded({ object: copy, mixer, idle, walk });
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
  const activeClip = useRef<'idle' | 'walk'>('idle');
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

  // React cheerfully when fed, patted, or when the garden plant is watered.
  useEffect(() => {
    const state = roam.current;
    const cared = (pet.fedToday && !state.prevFed) || (pet.pattedToday && !state.prevPat);
    const watered = wateredSignal > state.prevWater;
    if (cared || watered) {
      state.celebrate = 1.8;
      state.wait = 0.25;
      if (watered) {
        // Trot over near the freshly watered plant to inspect it.
        state.goalX = PLANT_SPOT[0] + 0.52;
        state.goalZ = PLANT_SPOT[2] + 0.42;
        state.mode = 'walk';
      }
    }
    state.prevFed = pet.fedToday;
    state.prevPat = pet.pattedToday;
    state.prevWater = wateredSignal;
  }, [pet.fedToday, pet.pattedToday, wateredSignal]);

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
      // Keep clear of the plant pot and the food bowl.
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
      return;
    }

    const delta = Math.min(0.1, elapsed);
    const state = roam.current;
    const speed = moodBoost >= 2 ? 1.05 : moodBoost === 1 ? 0.88 : 0.64;

    if (state.celebrate > 0) state.celebrate = Math.max(0, state.celebrate - delta);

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
        const turn = Math.atan2(Math.sin(targetYaw - state.yaw), Math.cos(targetYaw - state.yaw));
        state.yaw += turn * Math.min(1, delta * 7.5);
        const step = Math.min(dist, speed * delta);
        state.x += (dx / dist) * step;
        state.z += (dz / dist) * step;
      }
    }

    // Crossfade rigged clips if present.
    if (loaded?.mixer) {
      const want = state.mode;
      if (want !== activeClip.current) {
        const from = activeClip.current === 'walk' ? loaded.walk : loaded.idle;
        const to = want === 'walk' ? (loaded.walk ?? loaded.idle) : loaded.idle;
        if (to && to !== from) {
          to.reset().play();
          if (from) from.crossFadeTo(to, 0.22, false);
        }
        activeClip.current = want;
      }
      loaded.mixer.update(delta * (state.mode === 'walk' ? 1.15 : 1));
    }

    group.position.set(state.x, 0, state.z);
    group.rotation.y = state.yaw;

    // Joyful hop when cared for, cute bouncy trot when walking without a walk clip, soft breathing when resting.
    let lift = 0;
    let waddle = 0;
    if (state.celebrate > 0) {
      lift = Math.abs(Math.sin(state.celebrate * Math.PI * 2.5)) * 0.22;
      waddle = Math.sin(state.celebrate * 16) * 0.08;
    } else if (state.mode === 'walk') {
      state.hop += delta * (moodBoost > 0 ? 12 : 9.5);
      lift = loaded?.walk ? 0 : Math.abs(Math.sin(state.hop)) * 0.075;
      waddle = Math.sin(state.hop) * (loaded?.walk ? 0.025 : 0.065);
    } else {
      const t = clock.elapsedTime;
      waddle = Math.sin(t * 2.2) * 0.02;
    }
    inner.position.y = lift;
    inner.rotation.z = waddle;
  });

  return (
    <group ref={holder} position={PET_SPOT} rotation={[0, 0.35, 0]} userData={MOVING}>
      <group ref={body}>
        {loaded ? <primitive object={loaded.object} /> : failed ? <DogFallback /> : null}
      </group>
    </group>
  );
}

export function CareGarden({ care }: { care: HomeCare }) {
  const wateredSignal = care.plant ? care.plant.wateredDays * 2 + (care.plant.wateredToday ? 1 : 0) : 0;
  return (
    <>
      {care.pet && (
        <>
          <RoamingPet key={care.pet.modelUrl} pet={care.pet} wateredSignal={wateredSignal} />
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
