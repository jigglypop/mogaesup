import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  AnimationClip,
  Bone,
  Box3,
  BoxGeometry,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  Quaternion,
  QuaternionKeyframeTrack,
  Skeleton,
  SkinnedMesh,
  SphereGeometry,
  Uint16BufferAttribute,
  Vector3,
  VectorKeyframeTrack,
} from '../../../grain/scene';
import { beforeAll, describe, expect, it } from 'vitest';

import { PetMotion, STALK_LC10A, drivePetRig, type PetMotionSignals } from '../petMotion';
import { LEG_BONES, STANDARD_BONES, adaptGlbRig, createPose, dropFromMouth, holdInMouth } from '../petRig';
import { FlyPet, initSync } from '../pkg/flypet_wasm';
import { QUADRUPED_BONES, SPECIES_LIST, SYNAPSE_KNOBS, getSpecies, speciesParamsJson, type PetGait, type SpeciesId } from '../speciesRegistry';

const QUADRUPEDS: readonly ('dog' | 'cat')[] = ['dog', 'cat'];
const SHIPPED_SPECIES: readonly SpeciesId[] = ['dog', 'cat', 'bird'];
const gaitOf = (id: 'dog' | 'cat'): PetGait => getSpecies(id).modelConfig.gait!;
const HOP_GAIT: PetGait = {
  style: 'hop',
  cadence: 2.1,
  stride: 0.72,
  bounce: 0.18,
  stalk: 'crouch',
  tailSwing: 0.25,
  tailCarry: 0.1,
};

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
const FRAME = 1 / 60;
/** Runs a motion for `seconds` on signals that may change with time, returning the last pose and every one on the way. */
function run(motion: PetMotion, seconds: number, at: (t: number) => Partial<PetMotionSignals>, options = {}) {
  const poses = [];
  let last = motion.update(0, { ...STILL, ...at(0) }, options);
  for (let t = FRAME; t <= seconds + 1e-9; t += FRAME) {
    last = motion.update(FRAME, { ...STILL, ...at(t) }, options);
    poses.push({ ...last, legs: [...last.legs] as [number, number, number, number] });
  }
  return { last, poses };
}

const worldQuaternion = (node: Object3D) => node.getWorldQuaternion(new Quaternion());
/** The turn that takes `from` to `to`, as an axis and an angle. */
function turnBetween(from: Quaternion, to: Quaternion) {
  const turn = to.clone().multiply(from.clone().invert());
  if (turn.w < 0) turn.set(-turn.x, -turn.y, -turn.z, -turn.w);
  const angle = 2 * Math.acos(Math.min(1, turn.w));
  const s = Math.sqrt(Math.max(1e-12, 1 - turn.w * turn.w));
  return { angle, axis: new Vector3(turn.x / s, turn.y / s, turn.z / s) };
}

/**
 * A skinned model jointed and named as the studio's dogs are (`public/gltf/pets/*.glb`): a root turned to z-up, a
 * pelvis turned over, three-jointed legs, a neck under the head, a three-jointed tail, and clips by the same names.
 */
function chibiDog() {
  const scene = new Group();
  scene.name = 'shiba-inu';
  const bones: Bone[] = [];
  const joint = (name: string, parent: Object3D, world: [number, number, number], turn?: [number, number, number, number]) => {
    const bone = new Bone();
    bone.name = name;
    parent.add(bone);
    if (turn) bone.quaternion.set(...turn).normalize();
    parent.updateWorldMatrix(true, false);
    bone.position.copy(parent.worldToLocal(new Vector3(...world)));
    bones.push(bone);
    return bone;
  };
  const root = joint('root', scene, [0, 0, 0], [-Math.SQRT1_2, 0, 0, Math.SQRT1_2]);
  const pelvis = joint('pelvis', root, [0, 0.139, -0.119], [0, 0, -1, 0]);
  for (const [side, x] of [
    ['L', 1],
    ['R', -1],
  ] as const) {
    const upper = joint(`hind_upper_${side}`, pelvis, [x * 0.063, 0.108, -0.096]);
    const lower = joint(`hind_lower_${side}`, upper, [x * 0.088, 0.037, -0.094]);
    joint(`hind_paw_${side}`, lower, [x * 0.085, 0.015, -0.099]);
  }
  const spine1 = joint('spine_1', pelvis, [0, 0.139, -0.094]);
  const spine2 = joint('spine_2', spine1, [0, 0.139, -0.001]);
  const chest = joint('chest', spine2, [0, 0.139, 0.091], [0, Math.SQRT1_2, Math.SQRT1_2, 0]);
  for (const [side, x] of [
    ['L', 1],
    ['R', -1],
  ] as const) {
    const upper = joint(`fore_upper_${side}`, chest, [x * 0.04, 0.106, 0.09]);
    const lower = joint(`fore_lower_${side}`, upper, [x * 0.062, 0.034, 0.092]);
    joint(`fore_paw_${side}`, lower, [x * 0.056, 0.014, 0.094]);
  }
  const neck = joint('neck', chest, [0, 0.178, 0.091]);
  const head = joint('head', neck, [0, 0.216, 0.091], [-0.089, 0, 0, 0.996]);
  joint('ear_L', head, [0.113, 0.302, 0.082]);
  joint('ear_R', head, [-0.118, 0.307, 0.081]);
  const tail1 = joint('tail_1', pelvis, [0, 0.13, -0.122], [0, -0.348, -0.934, 0.083]);
  const tail2 = joint('tail_2', tail1, [0, 0.166, -0.163]);
  joint('tail_3', tail2, [0, 0.229, -0.203]);
  scene.updateMatrixWorld(true);

  // A head (following the head joint) and a trunk standing on the ground (following the pelvis).
  const headBox = new BoxGeometry(0.24, 0.22, 0.24).translate(0, 0.3, 0.12);
  const trunkBox = new BoxGeometry(0.2, 0.2, 0.36).translate(0, 0.1, -0.02);
  const positions = [...headBox.toNonIndexed().getAttribute('position').array, ...trunkBox.toNonIndexed().getAttribute('position').array];
  const headVertices = headBox.toNonIndexed().getAttribute('position').count;
  const geometry = new BoxGeometry().toNonIndexed();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.deleteAttribute('normal');
  geometry.deleteAttribute('uv');
  const skinIndex: number[] = [];
  const skinWeight: number[] = [];
  for (let vertex = 0; vertex < positions.length / 3; vertex++) {
    skinIndex.push(vertex < headVertices ? bones.indexOf(head) : bones.indexOf(pelvis), 0, 0, 0);
    skinWeight.push(1, 0, 0, 0);
  }
  geometry.setAttribute('skinIndex', new Uint16BufferAttribute(skinIndex, 4));
  geometry.setAttribute('skinWeight', new Float32BufferAttribute(skinWeight, 4));
  const mesh = new SkinnedMesh(geometry, new MeshBasicMaterial());
  mesh.name = 'Mesh_0';
  scene.add(mesh);
  mesh.bind(new Skeleton(bones));

  const held = (name: string, node: Bone, to?: Quaternion) => {
    const q = to ?? node.quaternion;
    return new QuaternionKeyframeTrack(`${name}.quaternion`, [0, 1], [q.x, q.y, q.z, q.w, q.x, q.y, q.z, q.w]);
  };
  const stand = new VectorKeyframeTrack('pelvis.position', [0, 1], [...pelvis.position.toArray(), ...pelvis.position.toArray()]);
  // The idle holds the head a little turned from how it was rigged, and never changes it: the mixer writes it once.
  const idleHead = head.quaternion.clone().multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), 0.2));
  const clips = ['bark', 'idle', 'jump', 'lie', 'run', 'sit', 'walk', 'sit_hold', 'lie_hold'].map(
    (name) => new AnimationClip(name, 1, [stand, held('head', head, name === 'idle' ? idleHead : undefined), held('tail_1', tail1)]),
  );
  return { scene, clips };
}

beforeAll(() => {
  initSync({ module: readFileSync(resolve(process.cwd(), 'src/pets/flypet/pkg/flypet_wasm_bg.wasm')) });
});

describe('the species registry', () => {
  it('gives each shipped species its eight knobs and Meshy GLB, and each quadruped a gait and standard bones', () => {
    expect(SPECIES_LIST.map((species) => species.id)).toEqual([...SHIPPED_SPECIES]);
    for (const id of SHIPPED_SPECIES) {
      const species = getSpecies(id);
      expect(species.label).toBe(species.labelKo);
      for (const knob of SYNAPSE_KNOBS) expect(Number.isFinite(species.defaultParams[knob]), `${id}.${knob}`).toBe(true);
      expect(species.thetaVocal).toBe(species.defaultParams.theta_vocal);
      expect(species.modelConfig.glb.url).toMatch(/\.glb$/);
    }
    for (const id of QUADRUPEDS) {
      const species = getSpecies(id);
      expect(species.rigType).toBe('quadruped');
      expect(['trot', 'prowl', 'hop']).toContain(species.modelConfig.gait?.style);
      for (const bone of STANDARD_BONES) expect(species.bones, `${id} ${bone}`).toContain(bone);
    }
    expect([...QUADRUPED_BONES]).toEqual(expect.arrayContaining([...STANDARD_BONES]));
    expect(getSpecies('cat').modelConfig.gait?.stalk).toBe('crouch');
    expect(getSpecies('dog').modelConfig.glb.url).toBe('/gltf/pets/shiba-inu.glb');
    expect(getSpecies('cat').modelConfig.glb.url).toBe('/gltf/pets/cheese-tabby.glb');
    expect(getSpecies('bird').modelConfig.glb.url).toBe('/gltf/pets/sparrow.glb');
  });

  it('holds the same knobs as the engine preset of the same name, and starts the engine from its own', () => {
    for (const species of SPECIES_LIST) {
      const preset = FlyPet.new_preset(species.id, 7);
      const own = FlyPet.new_custom(speciesParamsJson(species.id), 7);
      const presetParams = (JSON.parse(preset.export_state_json()) as { p: Record<string, number> }).p;
      const ownParams = (JSON.parse(own.export_state_json()) as { p: Record<string, number> }).p;
      for (const knob of [...SYNAPSE_KNOBS, 'eta_social'] as const) {
        expect(ownParams[knob], `${species.id}.${knob}`).toBeCloseTo(species.defaultParams[knob] ?? 0.15, 9);
        expect(presetParams[knob], `engine preset ${species.id}.${knob}`).toBeCloseTo(ownParams[knob]!, 9);
      }
      expect(own.preset_name()).toBe(species.id);
      preset.free();
      own.free();
    }
  });
});

describe('the rig adapter', () => {
  it('reads a model file by its joint names, makes it a mouth socket, and sorts its clips', () => {
    const { scene, clips } = chibiDog();
    const rig = adaptGlbRig(scene, { height: 0.72, animations: clips });
    expect(rig.kind).toBe('glb');
    expect(rig.bones.Body?.name).toBe('pelvis');
    expect(rig.bones.Head?.name).toBe('head');
    expect(rig.bones.Tail?.name).toBe('tail_1');
    expect(LEG_BONES.map((leg) => rig.bones[leg]?.name)).toEqual(['fore_upper_L', 'fore_upper_R', 'hind_upper_L', 'hind_upper_R']);
    for (const role of ['idle', 'walk', 'run', 'sleep', 'vocal'] as const) expect(rig.hasClip(role), role).toBe(true);

    // Scaled to its height and stood on the ground.
    rig.object.updateMatrixWorld(true);
    const stands = new Box3().setFromObject(rig.object);
    expect(stands.max.y).toBeCloseTo(0.72, 3);
    expect(stands.min.y).toBeCloseTo(0, 3);
    expect(rig.metrics!.foreLeg).toBeGreaterThan(0.1);
    expect(rig.metrics!.foreHip.z).toBeGreaterThan(rig.metrics!.hindHip.z);

    // The socket is on the head joint, at the front of what follows it.
    const socket = rig.bones.MouthSocket!;
    expect(socket.parent).toBe(rig.bones.Head);
    const mouth = socket.getWorldPosition(new Vector3());
    // Its head (a box 0.24 wide, 0.22 tall, its front 0.24 ahead) is held a little tilted by the idle.
    const scale = rig.metrics!.foreLeg / 0.106;
    expect(Math.abs(mouth.x)).toBeLessThan(0.06 * scale);
    expect(mouth.z).toBeGreaterThan(0.2 * scale);
    expect(mouth.z).toBeLessThan(0.3 * scale);
    expect(mouth.y).toBeGreaterThan(0.19 * scale);
    expect(mouth.y).toBeLessThan(0.34 * scale);
    rig.dispose();
  });

  it('turns a model file head about the upright axis whatever its joints face, over a clip that never rewrites it', () => {
    const { scene, clips } = chibiDog();
    const rig = adaptGlbRig(scene, { height: 0.72, animations: clips });
    const pose = createPose();
    rig.play('idle');
    for (let frame = 0; frame < 3; frame++) rig.pose(pose, FRAME);
    const idle = worldQuaternion(rig.bones.Head!);
    const tailIdle = worldQuaternion(rig.bones.Tail!);

    pose.headYaw = 0.7;
    pose.tailYaw = 0.6;
    const seen: Quaternion[] = [];
    for (let frame = 0; frame < 20; frame++) {
      rig.pose(pose, FRAME);
      seen.push(worldQuaternion(rig.bones.Head!));
    }
    const turned = turnBetween(idle, seen[seen.length - 1]!);
    expect(turned.angle).toBeCloseTo(0.7, 4);
    expect(turned.axis.y).toBeGreaterThan(0.999);
    // The same every frame: the pose is put over what the clip holds, not over the last pose.
    expect(turnBetween(seen[2]!, seen[19]!).angle).toBeLessThan(1e-6);
    // The tail's three joints share the swing, the base taking half.
    const tailTurn = turnBetween(tailIdle, worldQuaternion(rig.bones.Tail!));
    expect(tailTurn.angle).toBeCloseTo(0.3, 3);
    expect(Math.abs(tailTurn.axis.y)).toBeGreaterThan(0.999);

    // Back to no pose: back to the clip.
    pose.headYaw = 0;
    pose.tailYaw = 0;
    rig.pose(pose, FRAME);
    expect(turnBetween(idle, worldQuaternion(rig.bones.Head!)).angle).toBeLessThan(1e-6);

    // A bow keeps the model's paws where they were, and brings its chest down.
    const paws = ['fore_paw_L', 'fore_paw_R', 'hind_paw_L', 'hind_paw_R'].map((name) => rig.object.getObjectByName(name)!);
    const heightOf = (node: Object3D) => {
      rig.object.updateMatrixWorld(true);
      return node.getWorldPosition(new Vector3()).y;
    };
    const chest = rig.object.getObjectByName('chest')!;
    const stood = paws.map(heightOf);
    const chestStood = heightOf(chest);
    pose.forePlant = 1.0;
    rig.pose(pose, FRAME);
    paws.forEach((paw, index) => expect(Math.abs(heightOf(paw) - stood[index]!), paw.name).toBeLessThan(0.02));
    expect(chestStood - heightOf(chest)).toBeGreaterThan(rig.metrics!.foreLeg * 0.35);
    rig.dispose();
  });

  it('hangs a toy in the mouth at the size it lay at, and puts it back', () => {
    const { scene, clips } = chibiDog();
    const rig = adaptGlbRig(scene, { height: 0.72, animations: clips });
    const yard = new Group();
    yard.add(rig.object);
    const toy = new Mesh(new SphereGeometry(0.085), new MeshBasicMaterial());
    yard.add(toy);
    toy.position.set(1, 0.085, 1);
    yard.updateMatrixWorld(true);

    expect(holdInMouth(rig, toy)).toBe(true);
    expect(toy.parent).toBe(rig.bones.MouthSocket);
    yard.updateMatrixWorld(true);
    expect(toy.getWorldScale(new Vector3()).x).toBeCloseTo(1, 6);
    expect(toy.getWorldPosition(new Vector3()).distanceTo(rig.bones.MouthSocket!.getWorldPosition(new Vector3()))).toBeLessThan(1e-9);
    // It goes where the head goes.
    const before = toy.getWorldPosition(new Vector3());
    const pose = createPose();
    pose.headYaw = 0.8;
    rig.pose(pose, FRAME);
    yard.updateMatrixWorld(true);
    expect(toy.getWorldPosition(new Vector3()).distanceTo(before)).toBeGreaterThan(0.05);

    dropFromMouth(toy, yard);
    expect(toy.parent).toBe(yard);
    expect(toy.scale.x).toBe(1);
    rig.dispose();
  });
});

describe('the six motions', () => {
  it('idles with a quiet breath, and walks into a run with a stride that quickens with speed', () => {
    const idle = new PetMotion(gaitOf('dog'));
    const still = run(idle, 3, () => ({}));
    expect(idle.state).toBe('idle');
    expect(idle.weights.idle).toBeGreaterThan(0.99);
    const breaths = still.poses.map((pose) => pose.breath);
    expect(Math.max(...breaths)).toBeGreaterThan(0.008);
    expect(Math.max(...breaths)).toBeLessThan(0.013);
    expect(Math.min(...breaths)).toBeLessThan(-0.008);
    expect(still.poses.every((pose) => pose.legs.every((leg) => Math.abs(leg) < 1e-3) && pose.forePlant === 0)).toBe(true);

    const strides = (speed: number) => {
      const motion = new PetMotion(gaitOf('dog'));
      const walked = run(motion, 4, () => ({ speed }));
      let crossings = 0;
      for (let index = 1; index < walked.poses.length; index++) {
        if (walked.poses[index - 1]!.legs[0] < 0 && walked.poses[index]!.legs[0] >= 0) crossings += 1;
      }
      return { motion, walked, crossings, reach: Math.max(...walked.poses.map((pose) => Math.abs(pose.legs[0]))) };
    };
    const walk = strides(0.4);
    const sprint = strides(1.5);
    expect(walk.motion.state).toBe('locomote');
    expect(walk.motion.clip).toBe('walk');
    expect(sprint.motion.clip).toBe('run');
    expect(sprint.motion.clipRate).toBeGreaterThan(1);
    expect(sprint.crossings).toBeGreaterThan(walk.crossings * 1.5);
    expect(sprint.reach).toBeGreaterThan(walk.reach);
    // A trot: diagonal legs together, the pair opposite.
    const mid = walk.walked.poses[150]!;
    expect(mid.legs[0]).toBeCloseTo(-mid.legs[1], 6);
    expect(mid.legs[0]).toBeCloseTo(mid.legs[3], 6);
    expect(mid.legs[1]).toBeCloseTo(mid.legs[2], 6);
    expect(Math.max(...walk.walked.poses.map((pose) => pose.lift))).toBeGreaterThan(0.01);

    // A model that walks by a clip of its own keeps its legs.
    const clipped = new PetMotion(gaitOf('dog'));
    const byClip = run(clipped, 2, () => ({ speed: 0.8 }), { gaitByClip: true });
    expect(byClip.poses.every((pose) => pose.legs.every((leg) => leg === 0) && pose.lift === 0)).toBe(true);
  });

  it('hops: both hind legs push together and the body leaves the ground', () => {
    const motion = new PetMotion(HOP_GAIT);
    const hopped = run(motion, 3, () => ({ speed: 0.7 }));
    const settled = hopped.poses.slice(60);
    expect(settled.every((pose) => pose.legs[2] === pose.legs[3] && pose.legs[0] === pose.legs[1])).toBe(true);
    const lift = settled.map((pose) => pose.lift);
    expect(Math.max(...lift)).toBeGreaterThan(0.08);
    expect(Math.min(...lift)).toBe(0);
    // In the air the hind legs are out behind; on the ground they are gathered under it.
    const airborne = settled.filter((pose) => pose.lift > 0.06);
    const grounded = settled.filter((pose) => pose.lift === 0 && pose.hindPlant > 0.2);
    expect(airborne.every((pose) => pose.legs[2] < 0 && pose.legs[0] > 0)).toBe(true);
    expect(grounded.length).toBeGreaterThan(5);
    expect(Math.max(...settled.map((pose) => pose.lift))).toBeGreaterThan(3 * Math.max(...run(new PetMotion(gaitOf('dog')), 3, () => ({ speed: 0.7 })).poses.map((pose) => pose.lift)));
  });

  it('sleeps curled with its eyes shut and a slow breath, and stretches when it wakes', () => {
    const motion = new PetMotion(gaitOf('dog'));
    const slept = run(motion, 6, () => ({ is_sleeping: true, epg_heading: 1 }));
    expect(motion.state).toBe('sleep');
    expect(motion.clip).toBe('sleep');
    expect(motion.weights.sleep).toBeGreaterThan(0.99);
    expect(slept.last.eyesClosed).toBeGreaterThan(0.99);
    expect(slept.last.forePlant).toBeGreaterThan(1.3);
    expect(slept.last.hindPlant).toBeGreaterThan(1.3);
    expect(slept.last.headPitch).toBeGreaterThan(0.4);
    // Curled to one side, head and tail the same way; the ring's pointing is not followed.
    expect(Math.abs(slept.last.headYaw)).toBeCloseTo(0.5, 2);
    expect(Math.sign(slept.last.tailYaw)).toBe(Math.sign(slept.last.headYaw));
    const breath = slept.poses.slice(120).map((pose) => pose.breath);
    expect(Math.max(...breath)).toBeGreaterThan(0.02);
    let turns = 0;
    for (let index = 1; index < breath.length; index++) if (breath[index - 1]! < 0 && breath[index]! >= 0) turns += 1;
    expect(turns).toBeLessThanOrEqual(1);

    // A model lying down by its own clip is not folded twice.
    const lying = run(new PetMotion(gaitOf('dog')), 2, () => ({ is_sleeping: true }), { sleepByClip: true });
    expect(lying.last.forePlant).toBe(0);
    expect(lying.last.eyesClosed).toBeGreaterThan(0.99);

    // Waking: the engine counts 1.8 s down; the fore stretch comes first, then the hind legs trail.
    const woke = run(motion, 1.8, (t) => ({ wake_stretch_remaining: Math.max(0.001, 1.8 - t) }));
    expect(motion.state).toBe('stretch');
    expect(motion.clip).toBe('idle');
    const firstHalf = woke.poses.slice(0, 54);
    const secondHalf = woke.poses.slice(54);
    expect(Math.max(...firstHalf.map((pose) => pose.forePlant))).toBeGreaterThan(0.8);
    expect(Math.min(...firstHalf.map((pose) => pose.headPitch))).toBeLessThan(-0.2);
    expect(Math.min(...secondHalf.map((pose) => pose.hindPlant))).toBeLessThan(-0.5);
    expect(Math.abs(woke.last.forePlant)).toBeLessThan(0.1);
    expect(Math.abs(woke.last.hindPlant)).toBeLessThan(0.1);
    const up = run(motion, 1, () => ({}));
    expect(motion.state).toBe('idle');
    expect(up.last.eyesClosed).toBeLessThan(0.99);
  });

  it('eats with its head nodding to the SEZ rhythm', () => {
    const motion = new PetMotion(gaitOf('cat'));
    const ate = run(motion, 3, (t) => ({ sez_active: true, sez_osc: Math.sin(t * Math.PI * 2 * 3.2) }));
    expect(motion.state).toBe('eat');
    const settled = ate.poses.slice(90);
    const mean = settled.reduce((sum, pose) => sum + pose.headPitch, 0) / settled.length;
    expect(mean).toBeGreaterThan(0.35);
    expect(settled.every((pose) => pose.forePlant > 0.7)).toBe(true);
    // In step with the oscillator: 3.2 nods a second.
    let nods = 0;
    for (let index = 1; index < settled.length; index++) {
      if (settled[index - 1]!.headPitch < mean && settled[index]!.headPitch >= mean) nods += 1;
    }
    expect(nods / (settled.length * FRAME)).toBeGreaterThan(2.9);
    expect(nods / (settled.length * FRAME)).toBeLessThan(3.5);
    let inStep = 0;
    settled.forEach((pose, index) => {
      const t = (91 + index) * FRAME;
      inStep += (pose.headPitch - mean) * Math.sin(t * Math.PI * 2 * 3.2);
    });
    expect(inStep).toBeGreaterThan(0);
  });

  it('goes low over a moving toy and bows in a rush of joy: the chest alone for a bow, all of it for a crouch', () => {
    const dog = new PetMotion(gaitOf('dog'));
    expect(run(dog, 1, () => ({ lc10a: STALK_LC10A - 0.1 })).last.forePlant).toBe(0);
    const bowed = run(dog, 1.5, () => ({ lc10a: 1.4 }));
    expect(dog.state).toBe('stalk');
    expect(bowed.last.forePlant).toBeGreaterThan(0.8);
    expect(bowed.last.hindPlant).toBeLessThan(0.05);
    expect(bowed.last.headPitch).toBeLessThan(-0.2);

    const cat = new PetMotion(gaitOf('cat'));
    const crouched = run(cat, 1.5, () => ({ lc10a: 1.4 }));
    expect(crouched.last.forePlant).toBeGreaterThan(0.7);
    expect(crouched.last.hindPlant).toBeGreaterThan(0.7);
    expect(crouched.last.tailPitch).toBeLessThan(bowed.last.tailPitch);

    // On a rig: the body is lower than it stood.
    const { scene, clips } = chibiDog();
    const rig = adaptGlbRig(scene, { height: 1, animations: clips });
    const standing = new PetMotion(gaitOf('cat'));
    drivePetRig(rig, standing, FRAME, STILL);
    rig.object.updateMatrixWorld(true);
    const stoodAt = rig.bones.Body!.getWorldPosition(new Vector3()).y;
    for (let frame = 0; frame < 90; frame++) drivePetRig(rig, standing, FRAME, { ...STILL, lc10a: 1.4 });
    rig.object.updateMatrixWorld(true);
    expect(rig.bones.Body!.getWorldPosition(new Vector3()).y).toBeLessThan(stoodAt - 0.03);
    rig.dispose();

    // PAM leaping over where it has been: a bow held for a moment, then up again.
    const glad = new PetMotion(gaitOf('dog'));
    run(glad, 2, () => ({ pam: 0.03 }));
    const leapt = run(glad, 0.6, () => ({ pam: 0.45 }));
    expect(glad.state).toBe('stalk');
    expect(leapt.last.forePlant).toBeGreaterThan(0.5);
    const after = run(glad, 3, () => ({ pam: 0.03 }));
    expect(glad.state).toBe('idle');
    expect(after.last.forePlant).toBeLessThan(0.02);
  });

  it('blends from one motion to the next without a jump', () => {
    const motion = new PetMotion(gaitOf('cat'));
    const script = (t: number): Partial<PetMotionSignals> =>
      t < 1 ? {} : t < 3 ? { is_sleeping: true } : t < 4.8 ? { wake_stretch_remaining: Math.max(0.001, 4.8 - t) } : t < 6 ? { speed: 1.2 } : t < 7 ? { sez_active: true, sez_osc: Math.sin(t * 20) } : t < 8 ? { lc10a: 1.5, speed: 0.9 } : {};
    const { poses } = run(motion, 9, script);
    let worst = 0;
    let where = '';
    for (let index = 1; index < poses.length; index++) {
      const a = poses[index - 1]!;
      const b = poses[index]!;
      for (const channel of ['forePlant', 'hindPlant', 'headPitch', 'headYaw', 'tailPitch', 'bodyPitch'] as const) {
        const step = Math.abs(b[channel] - a[channel]);
        if (step > worst) {
          worst = step;
          where = `${channel} at ${((index + 1) * FRAME).toFixed(2)} s`;
        }
      }
    }
    expect(worst, where).toBeLessThan(0.12);
    const sum = Object.values(motion.weights).reduce((a, b) => a + b, 0);
    expect(sum).toBeCloseTo(1, 6);
  });
});

describe('the connectome layers', () => {
  it('turns the head to where the EPG ring points, as far as the neck goes, mirrored for the island', () => {
    const island = new PetMotion(gaitOf('dog'));
    expect(run(island, 1, () => ({ heading: 0.3, epg_heading: 0.8 })).last.headYaw).toBeCloseTo(-0.5, 2);
    const lab = new PetMotion(gaitOf('dog'));
    expect(run(lab, 1, () => ({ heading: 0.3, epg_heading: 0.8 }), { turnSign: 1 }).last.headYaw).toBeCloseTo(0.5, 2);
    const far = new PetMotion(gaitOf('dog'));
    expect(run(far, 1, () => ({ heading: 0, epg_heading: 2.6 }), { turnSign: 1 }).last.headYaw).toBeCloseTo(1.2, 2);
    // Across the wrap it takes the short way round.
    const wrapped = new PetMotion(gaitOf('dog'));
    expect(run(wrapped, 1, () => ({ heading: 3.0, epg_heading: -3.0 }), { turnSign: 1 }).last.headYaw).toBeCloseTo(2 * Math.PI - 6, 2);
    // A ring with no bump formed points nowhere.
    const vague = new PetMotion(gaitOf('dog'));
    expect(Math.abs(run(vague, 1, () => ({ heading: 0, epg_heading: 1, bump_r: 0.05 })).last.headYaw)).toBeLessThan(0.01);
  });

  it('swings the head between owner and pad once a second through a need alert', () => {
    const motion = new PetMotion(gaitOf('dog'));
    // The engine drives the ring to one, then the other, half a second each.
    const alerted = run(motion, 4, (t) => ({ gaze_alert_target: Math.sin(t * Math.PI * 2) >= 0 ? 'door_pad' : 'owner', epg_heading: Math.sin(t * Math.PI * 2) >= 0 ? 0.9 : -0.9, vocal_active: true }));
    const yaws = alerted.poses.slice(60).map((pose) => pose.headYaw);
    expect(Math.max(...yaws)).toBeGreaterThan(0.75);
    expect(Math.min(...yaws)).toBeLessThan(-0.75);
    let swings = 0;
    for (let index = 1; index < yaws.length; index++) if (yaws[index - 1]! < 0 && yaws[index]! >= 0) swings += 1;
    expect(swings).toBe(3);
    expect(motion.clip).toBe('vocal');
  });

  it('swings the tail with the CPG wave, by the species own measure', () => {
    const wave = (t: number) => 0.4 * Math.sin(t * Math.PI * 2 * 4.5);
    const dog = run(new PetMotion(gaitOf('dog')), 4, (t) => ({ cpg_wave: wave(t) })).poses.slice(60);
    const hopper = run(new PetMotion(HOP_GAIT), 4, (t) => ({ cpg_wave: wave(t) })).poses.slice(60);
    const swing = (poses: typeof dog) => Math.max(...poses.map((pose) => pose.tailYaw)) - Math.min(...poses.map((pose) => pose.tailYaw));
    expect(swing(dog)).toBeGreaterThan(0.8);
    expect(swing(dog)).toBeLessThan(1.25);
    expect(swing(hopper)).toBeLessThan(swing(dog) / 3);
    let beats = 0;
    for (let index = 1; index < dog.length; index++) if (dog[index - 1]!.tailYaw < 0 && dog[index]!.tailYaw >= 0) beats += 1;
    expect(beats / (dog.length * FRAME)).toBeGreaterThan(4);
    expect(beats / (dog.length * FRAME)).toBeLessThan(5);
  });
});

describe('characters on one connectome', () => {
  const ACTION = { IDLE: 0, CALL: 1, PET: 2, TREAT: 3 } as const;
  const DT = 0.05;
  const make = (id: SpeciesId, seed: number) => FlyPet.new_custom(speciesParamsJson(id), seed);
  type Snap = { speed: number; heading: number; dist_owner: number; overstim: number; ppl1: number; lc10a: number; holding_toy: boolean; wta_winner: number; sez_active: boolean; is_sleeping: boolean; x: number; y: number };
  /** A few days of company in a few seconds: called, patted and fed by the owner. */
  function befriend(pet: FlyPet, seconds: number) {
    for (let tick = 0; tick < Math.round(seconds / DT); tick++) {
      const action = tick % 80 < 12 ? ACTION.TREAT : tick % 60 < 12 ? ACTION.PET : tick % 40 < 10 ? ACTION.CALL : ACTION.IDLE;
      pet.step(DT, 0, 0, action === ACTION.PET ? 0.8 : 1, 0, action);
    }
  }
  /** Awake and rested at a place, its habituation recovered. */
  function place(pet: FlyPet, x: number, y: number, heading: number) {
    const state = JSON.parse(pet.export_state_json()) as Record<string, unknown>;
    Object.assign(state, { pos: [x, y], hdg: heading, xh: [1000, 1000, 1000, 1000], xht: 1000, sp: 120, slp: false, hg: 250, bl: 100 });
    pet.import_state_json(JSON.stringify(state));
  }
  function keepAwake(pet: FlyPet) {
    const state = JSON.parse(pet.export_state_json()) as { slp: boolean; sp: number };
    if (state.slp || state.sp > 200) {
      state.slp = false;
      state.sp = 120;
      pet.import_state_json(JSON.stringify(state));
    }
  }
  const each = <T,>(measure: (id: SpeciesId) => T) => Object.fromEntries(SHIPPED_SPECIES.map((id) => [id, measure(id)])) as Record<SpeciesId, T>;

  it('settles each at its own distance from the owner, and brings the eager ones fastest', () => {
    const followed = each((id) => {
      const pet = make(id, 202);
      befriend(pet, 18);
      place(pet, 2.5, 0, Math.PI);
      let tail = 0;
      for (let tick = 0; tick < 300; tick++) {
        const snap = pet.step(DT, 0, 0, tick < 120 ? 1 : 0.2, 0, ACTION.CALL) as Snap;
        if (tick >= 240) tail += snap.dist_owner;
      }
      pet.free();
      return tail / 60;
    });
    expect(followed.dog).toBeLessThan(0.4);
    expect(followed.bird).toBeGreaterThan(followed.dog + 0.15);
    expect(followed.cat).toBeGreaterThan(followed.bird + 0.15);

    const approached = each((id) => {
      const pet = make(id, 211);
      befriend(pet, 18);
      place(pet, 3.0, 0, Math.PI);
      let sum = 0;
      let moving = 0;
      for (let tick = 0; tick < 80; tick++) {
        keepAwake(pet);
        const snap = pet.step(DT, 0, 0, 0, 0, ACTION.IDLE) as Snap;
        if (snap.speed > 0.1) {
          sum += snap.speed;
          moving += 1;
        }
      }
      pet.free();
      return moving ? sum / moving : 0;
    });
    expect(approached.dog).toBeGreaterThan(approached.cat + 0.1);
    expect(approached.bird).toBeGreaterThan(approached.cat);
  });

  it('lets a dog be patted without end, and has a cat overstimulate and spike PPL1', () => {
    const patted = each((id) => {
      const pet = make(id, 203);
      befriend(pet, 18);
      const standoff = getSpecies(id).defaultParams.r_target;
      place(pet, standoff, 0, Math.PI);
      let left: number | null = null;
      let stressed: number | null = null;
      for (let tick = 0; tick < 400; tick++) {
        const snap = pet.step(DT, 0, 0, 1, 0, ACTION.PET) as Snap;
        if (left === null && (snap.overstim >= 0.35 || snap.dist_owner > standoff + 0.45)) left = (tick + 1) * DT;
        if (stressed === null && snap.ppl1 > 0.02) stressed = (tick + 1) * DT;
      }
      pet.free();
      return { left, stressed };
    });
    expect(patted.dog.left).toBeNull();
    expect(patted.dog.stressed).toBeNull();
    expect(patted.cat.left).not.toBeNull();
    expect(patted.cat.left!).toBeLessThan(10);
    expect(patted.cat.stressed).not.toBeNull();
  });

  it('makes a hunter of the cat and a retriever of the dog', () => {
    const hunted = each((id) => {
      const pet = make(id, 301);
      befriend(pet, 20);
      place(pet, 0.25, 0, 0);
      let peak = 0;
      let caught = false;
      let delivered = false;
      let dropped = false;
      let toyWins = 0;
      let holding = false;
      for (let tick = 0; tick < 320; tick++) {
        keepAwake(pet);
        const snap = pet.step_v2(DT, 0, 0, 0, 0, ACTION.IDLE, 1.4, 0, tick < 90 ? 1.8 : 0.4, -2, 1.5, 0) as Snap;
        peak = Math.max(peak, snap.lc10a);
        if (snap.wta_winner === 1) toyWins += 1;
        if (snap.holding_toy) caught = true;
        if (holding && !snap.holding_toy) {
          if (snap.dist_owner <= 0.5) delivered = true;
          else dropped = true;
        }
        holding = snap.holding_toy;
      }
      pet.free();
      return { peak, caught, delivered, dropped, toyWins };
    });
    expect(hunted.cat.peak).toBeGreaterThan(hunted.dog.peak);
    expect(hunted.dog.peak).toBeGreaterThan(STALK_LC10A);
    expect(hunted.dog).toMatchObject({ caught: true, delivered: true });
    expect(hunted.cat).toMatchObject({ caught: true, delivered: false, dropped: true });
  });

  it('sends the cat to the bowl at lower hunger than the dog', () => {
    const eats = (id: SpeciesId, hunger: number) => {
      const pet = make(id, 302);
      befriend(pet, 14);
      place(pet, 0.3, 0, 0);
      pet.set_food_bowl(-1.4, 0.6, 1.0);
      let ate = false;
      for (let tick = 0; tick < 300 && !ate; tick++) {
        keepAwake(pet);
        pet.set_hunger(hunger);
        ate = (pet.step(DT, 0, 0, 0, 0, ACTION.IDLE) as Snap).sez_active;
      }
      pet.free();
      return ate;
    };
    expect(QUADRUPEDS.filter((id) => eats(id, 0.3))).toEqual(['cat']);
    expect(eats('dog', 0.75)).toBe(true);
  });

  it('has the cat sleep more and turn more restlessly than the dog', () => {
    const rested = each((id) => {
      const pet = make(id, 205);
      befriend(pet, 18);
      place(pet, 1.0, 0.4, Math.PI);
      let asleep = 0;
      for (let tick = 0; tick < 3600; tick++) if ((pet.step(DT, 0, 0, 0, 0, ACTION.IDLE) as Snap).is_sleeping) asleep += 1;
      pet.free();
      return asleep / 3600;
    });
    expect(rested.cat).toBeGreaterThan(rested.bird);
    expect(rested.bird).toBeGreaterThan(rested.dog);

    const turned = each((id) => {
      const pet = make(id, 207);
      befriend(pet, 18);
      place(pet, getSpecies(id).defaultParams.r_target + 0.1, 0, Math.PI);
      let turn = 0;
      let before: number | null = null;
      for (let tick = 0; tick < 600; tick++) {
        keepAwake(pet);
        const snap = pet.step(DT, 0, 0, 0, 0, ACTION.IDLE) as Snap;
        if (before !== null) turn += Math.abs(Math.atan2(Math.sin(snap.heading - before), Math.cos(snap.heading - before)));
        before = snap.heading;
      }
      pet.free();
      return turn / 30;
    });
    expect(turned.cat).toBeGreaterThan(turned.dog * 2);
    expect(turned.bird).toBeGreaterThan(turned.dog * 2);
  });

  it('moves each quadruped gait by its own stride and lift from the same snapshots', () => {
    // The engine's own snapshots, for a pet called over: the same snapshots read by trot, prowl, and hop gaits.
    const pet = make('dog', 401);
    befriend(pet, 6);
    place(pet, 2.5, 0, Math.PI);
    const snaps: PetMotionSignals[] = [];
    for (let tick = 0; tick < 60; tick++) snaps.push(pet.step(DT, 0, 0, 1, 0, ACTION.CALL) as PetMotionSignals);
    pet.free();
    expect(snaps.some((snap) => snap.speed > 0.5)).toBe(true);

    const gaits = { dog: gaitOf('dog'), cat: gaitOf('cat'), hop: HOP_GAIT } as const;
    const measure = (gait: PetGait) => {
      const motion = new PetMotion(gait);
      const { scene } = chibiDog();
      const rig = adaptGlbRig(scene, { height: 0.72 });
      let lift = 0;
      let together = true;
      for (const snap of snaps) {
        for (let sub = 0; sub < 3; sub++) {
          const pose = drivePetRig(rig, motion, DT / 3, snap);
          lift = Math.max(lift, pose.lift);
          together &&= pose.legs[2] === pose.legs[3];
        }
      }
      rig.dispose();
      return { lift, together, state: motion.state };
    };
    const moved = { dog: measure(gaits.dog), cat: measure(gaits.cat), hop: measure(gaits.hop) };
    expect(moved.hop.together).toBe(true);
    expect(moved.dog.together).toBe(false);
    expect(moved.hop.lift).toBeGreaterThan(moved.dog.lift * 2);
    expect(moved.dog.lift).toBeGreaterThan(moved.cat.lift * 1.5);
  });
});
