// The pets as they are modelled: every species drawn from a model file the app ships, a walk and a run played at the
// pace of the ground, a belly rub asked for lying down, and a bird moved through its own rig.
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { AnimationClip, Bone, BoxGeometry, Float32BufferAttribute, Group, Mesh, MeshBasicMaterial, Object3D, Skeleton, SkinnedMesh, Uint16BufferAttribute, Vector3, VectorKeyframeTrack } from '../../../grain/scene';
import { describe, expect, it } from 'vitest';

import breedList from '../../breeds.json';
import { BIRD_JOINTS, adaptBirdRig } from '../birdRig';
import { CLIP_RATE_MAX, CLIP_RATE_MIN, PetMotion, WALK_RATE_MAX, drivePetRig, type PetMotionSignals } from '../petMotion';
import { petMood, type MoodSignals } from '../petMood';
import { adaptGlbRig } from '../petRig';
import { stridesOf } from '../petStride';
import { SPECIES_LIST, getSpecies, inferSpeciesFromBreed, speciesOfModel } from '../speciesRegistry';
import { computeSpeciesPose, type SpeciesPose, type SpeciesRigInput } from '../speciesRig';

type Shipped = { slug: string; name: string; species: string; model: string; thumbnail: string; height_m: number; stride_mps?: { walk: number; run: number }; clips: Record<string, number> };
const SHIPPED = breedList as Shipped[];
const FRAME = 1 / 60;

const STILL: PetMotionSignals = {
  speed: 0,
  heading: 0,
  epg_heading: 0,
  bump_r: 0.9,
  is_sleeping: false,
  wake_stretch_remaining: 0,
  sez_active: false,
  sez_osc: 0,
  lc10a: 0,
  pam: 0.02,
  cpg_wave: 0,
  gaze_alert_target: 'none',
  vocal_active: false,
  arousal: 0.3,
};
const QUIET: SpeciesRigInput = { speed: 0, omega: 0, is_sleeping: false, sez_active: false, sez_osc: 0, vocal_active: false, cpg_wave: 0, food_amount: 0, is_darting: false };

/** A model with clips by the studio's names: a box that only stands, enough for what plays and how fast. */
function clipped() {
  const model = new Group();
  const pelvis = new Object3D();
  pelvis.name = 'pelvis';
  pelvis.position.set(0, 0.2, 0);
  model.add(pelvis);
  const box = new Mesh(new BoxGeometry(0.3, 0.4, 0.5).translate(0, 0, 0), new MeshBasicMaterial());
  pelvis.add(box);
  const stand = new VectorKeyframeTrack('pelvis.position', [0, 1], [0, 0.2, 0, 0, 0.2, 0]);
  const clips = ['idle', 'walk', 'run', 'lie_hold', 'bark'].map((name) => new AnimationClip(name, 1, [stand]));
  return { model, clips };
}

/**
 * A skinned model jointed and named as the app's birds are (`scripts/pets/bird_rig_blender.py`): a body with a head,
 * two wings and a tail on it, and two legs that hang from the root. Each wing and each leg has a marker at its far end.
 */
function chibiBird() {
  const scene = new Group();
  scene.name = 'sparrow';
  const bones: Bone[] = [];
  const joint = (name: string, parent: Object3D, world: [number, number, number]) => {
    const bone = new Bone();
    bone.name = name;
    parent.add(bone);
    parent.updateWorldMatrix(true, false);
    bone.position.copy(parent.worldToLocal(new Vector3(...world)));
    bones.push(bone);
    return bone;
  };
  const end = (name: string, parent: Object3D, world: [number, number, number]) => {
    const marker = new Object3D();
    marker.name = name;
    parent.add(marker);
    parent.updateWorldMatrix(true, false);
    marker.position.copy(parent.worldToLocal(new Vector3(...world)));
  };
  const root = joint('root', scene, [0, 0, 0]);
  const body = joint('body', root, [0, 0.03, 0]);
  const head = joint('head', body, [0, 0.12, 0]);
  end('crown', head, [0, 0.3, 0]);
  joint('tail', body, [0, 0.07, -0.09]);
  for (const [side, x] of [
    ['L', 1],
    ['R', -1],
  ] as const) {
    const wing = joint(`wing_${side}`, body, [x * 0.09, 0.11, 0]);
    end(`wing_tip_${side}`, wing, [x * 0.12, 0.04, 0]);
    const leg = joint(`leg_${side}`, root, [x * 0.03, 0.03, 0]);
    end(`foot_${side}`, leg, [x * 0.03, 0, 0]);
  }
  scene.updateMatrixWorld(true);
  const geometry = new BoxGeometry(0.2, 0.3, 0.2).translate(0, 0.15, 0).toNonIndexed();
  geometry.deleteAttribute('normal');
  geometry.deleteAttribute('uv');
  const count = geometry.getAttribute('position').count;
  const index = new Array<number>(count * 4).fill(0);
  const weight = new Array<number>(count * 4).fill(0);
  for (let vertex = 0; vertex < count; vertex++) {
    index[vertex * 4] = bones.indexOf(body);
    weight[vertex * 4] = 1;
  }
  geometry.setAttribute('skinIndex', new Uint16BufferAttribute(index, 4));
  geometry.setAttribute('skinWeight', new Float32BufferAttribute(weight, 4));
  const mesh = new SkinnedMesh(geometry, new MeshBasicMaterial());
  scene.add(mesh);
  mesh.bind(new Skeleton(bones));
  return scene;
}

describe('the models the app ships', () => {
  it('draws every species from one of them, and has each breed stand for its own species', () => {
    expect(SPECIES_LIST.map((species) => species.id)).toEqual(['dog', 'cat', 'bird']);
    for (const species of SPECIES_LIST) {
      const url = species.modelConfig.glb.url;
      expect(SHIPPED.find((breed) => breed.model === url)?.species, url).toBe(species.id);
    }
    expect(new Set(SHIPPED.map((breed) => breed.species))).toEqual(new Set(['dog', 'cat', 'bird']));
    for (const breed of SHIPPED) {
      expect(speciesOfModel(breed.model), breed.slug).toBe(breed.species);
      expect(inferSpeciesFromBreed(breed.name), breed.name).toBe(breed.species);
      // The model and its picture are files of the app.
      const glb = readFileSync(resolve(process.cwd(), `public${breed.model}`));
      expect(glb.subarray(0, 4).toString('latin1'), breed.slug).toBe('glTF');
      expect(existsSync(resolve(process.cwd(), `public${breed.thumbnail}`)), breed.thumbnail).toBe(true);
    }
    expect(speciesOfModel('/gltf/pets/none.glb')).toBeNull();
    expect(inferSpeciesFromBreed('러시안블루 믹스')).toBe('cat');
    expect(inferSpeciesFromBreed('앵무새')).toBe('bird');
    expect(inferSpeciesFromBreed('진돗개')).toBe('dog');
    // A species the app does not draw is a dog to it.
    expect(getSpecies('fish').id).toBe('dog');
  });

  it('gives a dog and a cat the clips they walk, run and lie by, and a bird a skeleton without clips', () => {
    for (const breed of SHIPPED) {
      if (breed.species === 'bird') {
        expect(breed.clips, breed.slug).toEqual({});
        expect(breed.stride_mps, breed.slug).toBeUndefined();
        expect(breed.height_m, breed.slug).toBeLessThan(0.4);
        expect(stridesOf(breed.model)).toBeNull();
      } else {
        for (const clip of ['idle', 'walk', 'run', 'lie_hold', 'bark']) expect(breed.clips[clip], `${breed.slug} ${clip}`).toBeGreaterThan(0);
        expect(breed.stride_mps!.run, breed.slug).toBeGreaterThan(breed.stride_mps!.walk);
        expect(stridesOf(breed.model)).toEqual({ walk: breed.stride_mps!.walk, run: breed.stride_mps!.run, height: breed.height_m });
      }
    }
  });
});

describe('the pace of a walk and a run', () => {
  it('scales what a model covers with how tall it is drawn', () => {
    const { model, clips } = clipped();
    const rig = adaptGlbRig(model, { height: 1.1, animations: clips, strides: { walk: 0.3, run: 0.7, height: 0.55 } });
    expect(rig.strides!.walk).toBeCloseTo(0.6, 9);
    expect(rig.strides!.run).toBeCloseTo(1.4, 9);
    rig.dispose();
    const unmeasured = clipped();
    expect(adaptGlbRig(unmeasured.model, { height: 1, animations: unmeasured.clips }).strides).toBeNull();
  });

  it('plays a clip as fast as the ground goes by, between its slowest and its fastest', () => {
    const strides = { walk: 0.4, run: 0.9 };
    const at = (speed: number) => {
      const motion = new PetMotion(getSpecies('dog').modelConfig.gait!);
      for (let frame = 0; frame < 90; frame++) motion.update(FRAME, { ...STILL, speed }, { gaitByClip: true, strides });
      return motion;
    };
    const stroll = at(0.5);
    expect(stroll.clip).toBe('walk');
    expect(stroll.clipRate).toBeCloseTo(0.5 / 0.4, 6);
    // Past what a walk can be hurried to, the run takes over.
    const trot = at(strides.walk * WALK_RATE_MAX * 1.5);
    expect(trot.clip).toBe('run');
    expect(trot.clipRate).toBeCloseTo((strides.walk * WALK_RATE_MAX * 1.5) / 0.9, 6);
    expect(at(0.2).clipRate).toBe(CLIP_RATE_MIN);
    const sprint = at(4);
    expect(sprint.clip).toBe('run');
    expect(sprint.clipRate).toBe(CLIP_RATE_MAX);
    expect(at(0).clip).toBe('idle');
  });

  it('takes the strides of the rig, in the engine metres of where it is drawn', () => {
    const { model, clips } = clipped();
    const rig = adaptGlbRig(model, { height: 0.55, animations: clips, strides: { walk: 0.36, run: 0.72, height: 0.55 } });
    const lab = new PetMotion(getSpecies('dog').modelConfig.gait!);
    const island = new PetMotion(getSpecies('dog').modelConfig.gait!);
    for (let frame = 0; frame < 90; frame++) {
      drivePetRig(rig, lab, FRAME, { ...STILL, speed: 0.45 });
      drivePetRig(rig, island, FRAME, { ...STILL, speed: 0.45 }, { ground: 0.72 });
    }
    expect(lab.clip).toBe('walk');
    expect(lab.clipRate).toBeCloseTo(0.45 / 0.36, 6);
    // On the island an engine metre is 0.72 of the scene's units: the same clip covers more engine metres.
    expect(island.clipRate).toBeCloseTo(0.45 / (0.36 / 0.72), 6);
    rig.dispose();
  });
});

describe('asking for a belly rub', () => {
  it('lies down by the clip and stays awake, without turning over', () => {
    const motion = new PetMotion(getSpecies('dog').modelConfig.gait!);
    const poses = [];
    for (let frame = 0; frame < 120; frame++) {
      const pose = motion.update(FRAME, { ...STILL, belly_blend: 1 }, { gaitByClip: true, sleepByClip: true });
      poses.push({ roll: pose.bodyRoll, eyes: pose.eyesClosed, fore: pose.forePlant });
    }
    expect(motion.clip).toBe('sleep');
    expect(motion.state).not.toBe('sleep');
    // The clip lies it down: the pose does not fold its legs a second time, and only rocks the body.
    expect(poses.every((pose) => pose.fore === 0)).toBe(true);
    expect(Math.max(...poses.map((pose) => Math.abs(pose.roll)))).toBeLessThan(0.15);
    expect(Math.max(...poses.map((pose) => Math.abs(pose.roll)))).toBeGreaterThan(0.05);
    expect(poses.filter((pose) => pose.eyes < 0.5).length).toBeGreaterThan(100);

    // A model without a lying clip folds its legs instead.
    const folded = new PetMotion(getSpecies('cat').modelConfig.gait!);
    let last = folded.update(FRAME, { ...STILL, belly_blend: 1 });
    for (let frame = 0; frame < 60; frame++) last = folded.update(FRAME, { ...STILL, belly_blend: 1 });
    expect(last.forePlant).toBeGreaterThan(1.2);
    expect(last.hindPlant).toBeGreaterThan(1.2);

    // Up again when it is over.
    for (let frame = 0; frame < 60; frame++) motion.update(FRAME, STILL, { gaitByClip: true, sleepByClip: true });
    expect(motion.clip).toBe('idle');
  });
});

describe('a bird', () => {
  const species = getSpecies('bird');
  const span = species.habitat.maxY - species.habitat.minY;
  const heightOf = (root: Object3D, name: string) => {
    root.updateMatrixWorld(true);
    return root.getObjectByName(name)!.getWorldPosition(new Vector3());
  };
  /** The solver's poses over `seconds` of `input`, put on the rig as they come. */
  function play(rig: NonNullable<ReturnType<typeof adaptBirdRig>>, seconds: number, input: Partial<SpeciesRigInput>, from: { pose: SpeciesPose | null; altitude: number; time: number }) {
    const seen: { wing: number; wingRight: number; foot: number; altitude: number; roll: number }[] = [];
    for (let t = 0; t < seconds; t += FRAME) {
      from.time += FRAME;
      from.pose = computeSpeciesPose(species, { ...QUIET, ...input }, from.altitude, FRAME, from.time, from.pose);
      from.altitude = from.pose.altitudeY;
      rig.pose(from.pose, FRAME, (from.altitude - species.habitat.minY) / span);
      seen.push({
        wing: heightOf(rig.object, 'wing_tip_L').y,
        wingRight: heightOf(rig.object, 'wing_tip_R').y,
        foot: heightOf(rig.object, 'foot_L').z,
        altitude: from.altitude,
        roll: rig.object.rotation.z,
      });
    }
    return seen;
  }

  it('is read into its own rig by its joints, and a model without wings is not one', () => {
    const rig = adaptBirdRig(chibiBird(), { height: 0.36 })!;
    expect(rig).not.toBeNull();
    for (const name of BIRD_JOINTS) expect(rig.joints[name]?.name, name).toBe(name);
    expect(heightOf(rig.object, 'crown').y).toBeGreaterThan(0.3);
    rig.dispose();
    const { model } = clipped();
    expect(adaptBirdRig(model, { height: 0.36 })).toBeNull();
  });

  it('keeps its wings folded on the ground, beats them in the air with its legs trailing, and folds them again', () => {
    const rig = adaptBirdRig(chibiBird(), { height: 0.36 })!;
    const state = { pose: null as SpeciesPose | null, altitude: 0, time: 0 };
    const rest = heightOf(rig.object, 'wing_tip_L').y;
    const stood = heightOf(rig.object, 'foot_L').z;

    const perched = play(rig, 1, {}, state);
    expect(perched.every((frame) => frame.altitude === 0 && Math.abs(frame.wing - rest) < 1e-6)).toBe(true);

    const flown = play(rig, 2, { speed: 1.4 }, state).slice(60);
    expect(state.pose!.posture).toBe('fly');
    expect(Math.min(...flown.map((frame) => frame.altitude))).toBeGreaterThan(0.5);
    // The beat: up past where they hang and down again, both wings alike, several times a second.
    const wings = flown.map((frame) => frame.wing);
    expect(Math.max(...wings) - rest).toBeGreaterThan(0.06);
    expect(Math.max(...wings) - Math.min(...wings)).toBeGreaterThan(0.05);
    expect(flown.every((frame) => Math.abs(frame.wing - frame.wingRight) < 1e-6)).toBe(true);
    const middle = (Math.max(...wings) + Math.min(...wings)) / 2;
    let beats = 0;
    for (let index = 1; index < wings.length; index++) if (wings[index - 1]! < middle && wings[index]! >= middle) beats += 1;
    expect(beats).toBeGreaterThanOrEqual(5);
    expect(beats).toBeLessThanOrEqual(8);
    expect(flown.every((frame) => frame.foot < stood - 0.01)).toBe(true);

    const landed = play(rig, 3, {}, state);
    const last = landed[landed.length - 1]!;
    expect(last.altitude).toBe(0);
    expect(Math.abs(last.wing - rest)).toBeLessThan(1e-3);
    expect(Math.abs(last.foot - stood)).toBeLessThan(1e-3);
    rig.dispose();
  });

  it('flutters where it stands to be petted, and is never turned over', () => {
    const rig = adaptBirdRig(chibiBird(), { height: 0.36 })!;
    const state = { pose: null as SpeciesPose | null, altitude: 0, time: 0 };
    const rest = heightOf(rig.object, 'wing_tip_L').y;
    const asked = play(rig, 2, { affection_behavior: 'belly_up' }, state).slice(60);
    expect(asked.every((frame) => frame.roll === 0 && frame.altitude === 0)).toBe(true);
    expect(state.pose!.bones['Root']?.rotZ ?? 0).toBe(0);
    expect(Math.max(...asked.map((frame) => frame.wing)) - rest).toBeGreaterThan(0.01);
    expect(heightOf(rig.object, 'crown').y).toBeGreaterThan(0.3);
    rig.dispose();
  });

  it('leans to peck and to sleep less far than a head half its size can bear', () => {
    const rig = adaptBirdRig(chibiBird(), { height: 0.36 })!;
    const state = { pose: null as SpeciesPose | null, altitude: 0, time: 0 };
    const upright = heightOf(rig.object, 'crown').y;
    play(rig, 1.5, { sez_active: true, sez_osc: 1 }, state);
    expect(state.pose!.posture).toBe('peck');
    const pecking = heightOf(rig.object, 'crown');
    expect(pecking.z).toBeGreaterThan(0.05);
    // Its crown stays well above the ground: it does not stand on its head.
    expect(pecking.y).toBeGreaterThan(upright * 0.45);
    rig.dispose();
  });
});

describe("a pet's mood", () => {
  const calm: MoodSignals = { is_sleeping: false, sez_active: false, hunger: 0.2, valence: 0.1, lc10a: 0, holding_toy: false, behavior_state: 'roam' };

  it('says what the pet is doing before how it feels, in plain words', () => {
    expect(petMood(calm)).toBe('편안해요');
    expect(petMood({ ...calm, valence: 0.8 })).toBe('기분 좋아요');
    expect(petMood({ ...calm, hunger: 0.8, valence: 0.8 })).toBe('배고파요');
    expect(petMood({ ...calm, valence: -0.3 })).toBe('경계하고 있어요');
    expect(petMood({ ...calm, overstim: 0.5 })).toBe('혼자 있고 싶어요');
    expect(petMood({ ...calm, lc10a: 1.2 })).toBe('신나게 노는 중');
    expect(petMood({ ...calm, lc10a: 1.2, holding_toy: true })).toBe('장난감을 물었어요');
    expect(petMood({ ...calm, sez_active: true, hunger: 0.9 })).toBe('맛있게 먹는 중');
    expect(petMood({ ...calm, is_darting: true })).toBe('깜짝 놀랐어요');
    expect(petMood({ ...calm, wake_stretch_remaining: 1.2 })).toBe('막 일어났어요');
    expect(petMood({ ...calm, is_sleeping: true, hunger: 0.9 })).toBe('자는 중');
    expect(petMood({ ...calm, affection_behavior: 'belly_up' })).toBe('애교 부리는 중');
    expect(petMood({ ...calm, behavior_state: 'door_wait' })).toBe('주인을 기다려요');
  });

  it('knows a dog asks for a walk and a bird sings', () => {
    expect(petMood({ ...calm, gaze_alert_target: 'door_pad' }, 'dog')).toBe('산책 가고 싶어요');
    expect(petMood({ ...calm, gaze_alert_target: 'owner' }, 'cat')).toBe('화장실에 가고 싶어요');
    expect(petMood({ ...calm, behavior_state: 'vocal_need' }, 'bird')).toBe('지저귀는 중');
    expect(petMood({ ...calm, behavior_state: 'vocal_need' }, 'dog')).toBe('관심 받고 싶어요');
  });

  it('never names the circuits', () => {
    const states = ['sleep', 'wake_stretch', 'dart', 'eating', 'bladder_alert', 'vocal_need', 'fetch_return', 'chase_toy', 'seek_food', 'door_wait', 'retreat', 'approach_wag', 'snuggle_purr', 'approach', 'roam'];
    for (const behavior_state of states) {
      for (const species of ['dog', 'cat', 'bird'] as const) {
        expect(petMood({ ...calm, behavior_state }, species)).toMatch(/^[가-힣 ]+$/);
      }
    }
  });
});
