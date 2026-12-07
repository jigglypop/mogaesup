import breedList from '../breeds.json';

import type { PetClipRole, StandardBone } from './petRig';

export type SpeciesId = 'dog' | 'cat' | 'bird';

export type RigType = 'quadruped' | 'avian';

export type HabitatMode = 'ground' | 'air';

export interface SpeciesHabitat {
  readonly mode: HabitatMode;
  readonly minY: number;
  readonly maxY: number;
}

/** The eight synaptic knobs a species sets: its character on the one connectome every pet shares. */
export const SYNAPSE_KNOBS = [
  'g_vis',
  'r_target',
  'u_dep',
  'tau_rec',
  'g_hunt',
  'theta_dfb',
  'theta_vocal',
  'sigma_cx',
] as const;
export type SynapseKnob = (typeof SYNAPSE_KNOBS)[number];

/**
 * What each knob does in the engine (`crates/flypet-wasm/src/sim.rs`):
 * - `g_vis`: how strongly the owner pulls (the owner's goal slot, the gaze lock, the turn toward them).
 * - `r_target`: how far from the owner it settles, in the engine's metres.
 * - `u_dep`, `tau_rec`: how fast a repeated touch, call or toy wears thin, and how many seconds it takes to come back.
 * - `g_hunt`: how much a moving toy excites the LC10a hunting circuit.
 * - `theta_dfb`: the sleep pressure it falls asleep at (lower sleeps sooner).
 * - `theta_vocal`: the need (or bladder) it starts calling out at.
 * - `sigma_cx`: the noise in its heading circuit: how much it looks about and wanders.
 */
export type SynapseKnobs = Readonly<Record<SynapseKnob, number>>;

/** The knobs, and the engine's ninth value: how fast company becomes attachment (the engine's own 0.15 where left out). */
export interface SpeciesParams extends SynapseKnobs {
  readonly eta_social?: number;
}

/** How a four-legged species carries itself (`petMotion.ts`). A model with clips walks by them. */
export interface PetGait {
  /**
   * How a model without clips strides: `trot`, diagonal legs together and a bounce in every step; `prowl`, the same
   * legs, low and level, the hind feet a quarter stride behind; `hop`, both hind legs pushing at once.
   */
  readonly style: 'trot' | 'prowl' | 'hop';
  /** Strides a second at a walk; it quickens with speed. */
  readonly cadence: number;
  /** How far a leg swings at a full stride, in radians. */
  readonly stride: number;
  /** How high a stride lifts the body, as a share of the pet's height. */
  readonly bounce: number;
  /** Over a toy, or in a rush of joy: `bow` puts the chest down and leaves the rump up, `crouch` lowers all of it. */
  readonly stalk: 'bow' | 'crouch';
  /** How far the tail swings for one unit of the CPG wave, and how far above its rest it is carried (radians). */
  readonly tailSwing: number;
  readonly tailCarry: number;
}

/** A rigged model file, and the joint and clip names in it where they are not the standard ones (`petRig.ts`). */
export interface PetGlbSource {
  readonly url: string;
  readonly bones?: Partial<Record<StandardBone, string>>;
  readonly clips?: Partial<Record<PetClipRole, string>>;
}

/**
 * How a species is modelled: the file a pet without a breed of its own is drawn from (`frontend/public/gltf/pets`,
 * listed in `breeds.json`), and how a four-legged one carries itself. A bird has no gait: it perches and flies.
 */
export interface PetModelConfig {
  readonly glb: PetGlbSource;
  readonly gait?: PetGait;
}

export interface SpeciesDefinition {
  readonly id: SpeciesId;
  /** The species' name as the app shows it (`labelKo`). */
  readonly label: string;
  /** The knobs the engine is given for this species. Where the engine has a preset of the same name, the two are equal. */
  readonly defaultParams: SpeciesParams;
  readonly modelConfig: PetModelConfig;
  /** How tall it stands beside a dog (1). */
  readonly size: number;
  readonly labelKo: string;
  readonly labelEn: string;
  readonly rigType: RigType;
  readonly habitat: SpeciesHabitat;
  readonly bones: readonly string[];
  readonly thetaVocal: number;
  readonly vocalText: string;
  readonly accentColor: string;
  readonly bodyColor: string;
  readonly secondaryColor: string;
  readonly breedKeywords: readonly string[];
}

/** A four-legged pet's joints: the standard bones of `petRig.ts` (the mouth socket is where a carried toy hangs), and its ears. */
export const QUADRUPED_BONES = [
  'Root',
  'Body',
  'Head',
  'MouthSocket',
  'Ear_L',
  'Ear_R',
  'Leg_FL',
  'Leg_FR',
  'Leg_BL',
  'Leg_BR',
  'Tail',
] as const;

/** The joints the pose solver writes for a bird (`speciesRig.ts`); `birdRig.ts` puts them on the model's own. */
export const AVIAN_BONES = [
  'Root',
  'Body',
  'Head',
  'Beak',
  'Wing_L',
  'Wing_R',
  'Tail',
] as const;

export const SPECIES_REGISTRY: Readonly<Record<SpeciesId, SpeciesDefinition>> = {
  dog: {
    id: 'dog',
    label: '강아지',
    // Attached and close: it settles at its owner's feet, never tires of a hand, and brings a toy back.
    defaultParams: { g_vis: 0.85, r_target: 0.2, u_dep: 0.05, tau_rec: 2.0, g_hunt: 1.05, theta_dfb: 0.56, theta_vocal: 0.78, sigma_cx: 0.05, eta_social: 0.15 },
    modelConfig: {
      glb: { url: '/gltf/pets/shiba-inu.glb' },
      gait: { style: 'trot', cadence: 2.6, stride: 0.55, bounce: 0.035, stalk: 'bow', tailSwing: 1.5, tailCarry: 0.25 },
    },
    size: 1,
    labelKo: '강아지',
    labelEn: 'Dog',
    rigType: 'quadruped',
    habitat: { mode: 'ground', minY: 0, maxY: 0 },
    bones: QUADRUPED_BONES,
    thetaVocal: 0.78,
    vocalText: '멍멍!',
    accentColor: '#e6a855',
    bodyColor: '#f3d7a8',
    secondaryColor: '#b97a32',
    breedKeywords: ['강아지', '견', '개', '시바', '푸들', '말티즈', '코기', '리트리버', 'dog', 'puppy', 'shiba', 'corgi'],
  },
  cat: {
    id: 'cat',
    label: '고양이',
    // Quick to have had enough, at a distance of its own, and a hunter: it crouches, pounces and drops what it caught.
    defaultParams: { g_vis: 0.3, r_target: 1.1, u_dep: 0.45, tau_rec: 45.0, g_hunt: 1.65, theta_dfb: 0.36, theta_vocal: 0.52, sigma_cx: 0.35, eta_social: 0.03 },
    modelConfig: {
      glb: { url: '/gltf/pets/cheese-tabby.glb' },
      gait: { style: 'prowl', cadence: 2.2, stride: 0.5, bounce: 0.012, stalk: 'crouch', tailSwing: 0.9, tailCarry: 0.5 },
    },
    size: 1,
    labelKo: '고양이',
    labelEn: 'Cat',
    rigType: 'quadruped',
    habitat: { mode: 'ground', minY: 0, maxY: 0 },
    bones: QUADRUPED_BONES,
    thetaVocal: 0.52,
    vocalText: '야옹~',
    accentColor: '#e8a45c',
    bodyColor: '#f4b56a',
    secondaryColor: '#c9772f',
    breedKeywords: [
      '고양이',
      '냥',
      '코숏',
      '치즈',
      '고등어',
      '삼색',
      '턱시도',
      '러시안',
      '페르시안',
      '샴',
      '스코티시',
      '브리티시',
      '터키시',
      '먼치킨',
      '뱅갈',
      '랙돌',
      '아비시니안',
      '노르웨이',
      '메인쿤',
      'cat',
      'kitty',
      'feline',
      'tabby',
      'calico',
    ],
  },
  bird: {
    id: 'bird',
    label: '새',
    defaultParams: { g_vis: 0.78, r_target: 0.55, u_dep: 0.18, tau_rec: 10.0, g_hunt: 1.15, theta_dfb: 0.44, theta_vocal: 0.09, sigma_cx: 0.28, eta_social: 0.1 },
    modelConfig: { glb: { url: '/gltf/pets/sparrow.glb' } },
    size: 0.55,
    labelKo: '새',
    labelEn: 'Bird',
    rigType: 'avian',
    habitat: { mode: 'air', minY: 0, maxY: 2.2 },
    bones: AVIAN_BONES,
    thetaVocal: 0.09,
    vocalText: '짹짹!',
    accentColor: '#b5673a',
    bodyColor: '#f1dcc0',
    secondaryColor: '#8a4f2c',
    breedKeywords: [
      '파랑새',
      '참새',
      '앵무',
      '카나리아',
      '문조',
      '잉꼬',
      '십자매',
      '오목눈이',
      '뱁새',
      '부엉이',
      '올빼미',
      '까치',
      '비둘기',
      '작은새',
      'bird',
      'avian',
      'parrot',
      'canary',
      'sparrow',
      'owl',
      'finch',
      'budgie',
      'cockatiel',
      'robin',
    ],
  },
};

export const SPECIES_LIST: readonly SpeciesDefinition[] = [SPECIES_REGISTRY.dog, SPECIES_REGISTRY.cat, SPECIES_REGISTRY.bird];

const SPECIES_ID_SET: ReadonlySet<string> = new Set(SPECIES_LIST.map((s) => s.id));

export function isSpeciesId(value: string | null | undefined): value is SpeciesId {
  if (!value) return false;
  return SPECIES_ID_SET.has(value.trim().toLowerCase());
}

export function getSpecies(id: SpeciesId | string | null | undefined): SpeciesDefinition {
  if (typeof id === 'string') {
    const lower = id.trim().toLowerCase();
    if (isSpeciesId(lower)) {
      return SPECIES_REGISTRY[lower];
    }
  }
  return SPECIES_REGISTRY.dog;
}

/** A species' knobs as the engine reads them (`FlyPet.new_custom`, `set_params_json`), named for the species. */
export function speciesParamsJson(id: SpeciesId | string | null | undefined): string {
  const species = getSpecies(id);
  return JSON.stringify({ name: species.id, ...species.defaultParams });
}

type ShippedBreed = { name: string; model: string; species?: string };

/** The species of each breed the app ships (`breeds.json`), by its name and by its model's address. */
const SHIPPED = (breedList as ShippedBreed[]).flatMap((breed) => {
  const species = breed.species ?? 'dog';
  return isSpeciesId(species) ? [{ name: breed.name, model: breed.model, species }] : [];
});
const SPECIES_BY_NAME: ReadonlyMap<string, SpeciesId> = new Map(SHIPPED.map((breed) => [breed.name, breed.species]));
const SPECIES_BY_MODEL: ReadonlyMap<string, SpeciesId> = new Map(SHIPPED.map((breed) => [breed.model, breed.species]));

/** The species a model file of the app's is of; null for any other file. */
export function speciesOfModel(modelUrl: string | null | undefined): SpeciesId | null {
  return (modelUrl ? SPECIES_BY_MODEL.get(modelUrl) : null) ?? null;
}

/**
 * The species of a breed, from its name (Korean or English): the breed the app ships by that name, else the first
 * species one of whose words the name holds, else a dog.
 */
export function inferSpeciesFromBreed(breed: string | null | undefined): SpeciesId {
  if (!breed) return 'dog';
  const trimmed = breed.trim();
  const s = trimmed.toLowerCase();
  if (!s) return 'dog';
  if (isSpeciesId(s)) return s;
  const shipped = SPECIES_BY_NAME.get(trimmed);
  if (shipped) return shipped;
  if (trimmed === '새') return 'bird';

  const checkOrder: readonly SpeciesId[] = ['bird', 'cat', 'dog'];
  for (const id of checkOrder) {
    const def = SPECIES_REGISTRY[id];
    if (def.breedKeywords.some((kw) => s.includes(kw))) {
      return id;
    }
  }
  return 'dog';
}
