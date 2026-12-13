/**
 * The rig every four-legged pet is moved through, whatever it was modelled as: a GLB with a skeleton and clips, or the
 * shapes `proceduralPet.ts` builds. The motion layer (`petMotion.ts`) writes one {@link PetPose}; the adapter turns it
 * into the model's own joints.
 *
 * A model file needs no code of its own. Its joints are found by the standard names below, by the usual aliases
 * (`pelvis`, `fore_upper_L`, `tail_1` …), or by the names its species gives in the registry; what it lacks is left
 * out of the pose, and a mouth socket is made for it where its head ends.
 */
import {
  AnimationMixer,
  Box3,
  Euler,
  Group,
  LoopRepeat,
  Quaternion,
  Vector3,
  type AnimationAction,
  type AnimationClip,
  type Object3D,
  type SkinnedMesh,
} from '../../grain/scene';

import type { PetPhenotype } from './flypetClient';
import { hasGlbSkeleton, installGeneticShadersOnGlb, syncGeneticShaderUniforms } from './geneticShader';

/** The joints a pet model is driven by. `MouthSocket` is where a carried toy hangs. */
export const STANDARD_BONES = [
  'Root',
  'Body',
  'Head',
  'MouthSocket',
  'Tail',
  'Leg_FL',
  'Leg_FR',
  'Leg_BL',
  'Leg_BR',
] as const;
export type StandardBone = (typeof STANDARD_BONES)[number];

/** The legs, in the order a pose lists them: fore left and right, hind left and right. The pet's left is +x. */
export const LEG_BONES = ['Leg_FL', 'Leg_FR', 'Leg_BL', 'Leg_BR'] as const;

/** What a model's clips are played for. */
export const PET_CLIP_ROLES = ['idle', 'walk', 'run', 'sleep', 'vocal'] as const;
export type PetClipRole = (typeof PET_CLIP_ROLES)[number];

/**
 * One frame of a pet, as turns away from how it stands: all zero is standing still. Angles are radians about the pet's
 * own axes (it faces +z, its left is +x): yaw to its left, pitch nose down, roll onto its right side.
 */
export interface PetPose {
  /** How far the whole pet is off the ground, as a share of its height: a hop, the bounce of a stride. */
  lift: number;
  /**
   * How far the fore and the hind legs lean while their feet stay where they are (forward positive). The body comes
   * down by what that shortens them: the fore legs alone make a bow, both a crouch, both nearly flat a pet lying down.
   */
  forePlant: number;
  hindPlant: number;
  /** The body's lean on top of what the planted legs ask for, its roll and yaw, and its breath (0.01 = 1 % larger). */
  bodyPitch: number;
  bodyRoll: number;
  bodyYaw: number;
  breath: number;
  headYaw: number;
  headPitch: number;
  headRoll: number;
  /** The tail: yaw to the pet's left, pitch upward. */
  tailYaw: number;
  tailPitch: number;
  /** How far each leg swings forward of where it is planted, in the order of {@link LEG_BONES}. */
  legs: [number, number, number, number];
  /** Ears laid back and spread, and the eyes shut (0 open, 1 shut): for models that have them to move. */
  earBack: number;
  earSpread: number;
  eyesClosed: number;
  /** v4.2 Additive 4-channel local offsets (lateral X, vertical Y, forward/back Z) and volume-preserving jelly vertical scale. */
  offsetX?: number;
  offsetY?: number;
  offsetZ?: number;
  squashY?: number;
}

export function createPose(): PetPose {
  return {
    lift: 0,
    forePlant: 0,
    hindPlant: 0,
    bodyPitch: 0,
    bodyRoll: 0,
    bodyYaw: 0,
    breath: 0,
    headYaw: 0,
    headPitch: 0,
    headRoll: 0,
    tailYaw: 0,
    tailPitch: 0,
    legs: [0, 0, 0, 0],
    earBack: 0,
    earSpread: 0,
    eyesClosed: 0,
    offsetX: 0,
    offsetY: 0,
    offsetZ: 0,
    squashY: 1,
  };
}

export function resetPose(pose: PetPose): PetPose {
  pose.lift = 0;
  pose.forePlant = 0;
  pose.hindPlant = 0;
  pose.bodyPitch = 0;
  pose.bodyRoll = 0;
  pose.bodyYaw = 0;
  pose.breath = 0;
  pose.headYaw = 0;
  pose.headPitch = 0;
  pose.headRoll = 0;
  pose.tailYaw = 0;
  pose.tailPitch = 0;
  pose.legs[0] = 0;
  pose.legs[1] = 0;
  pose.legs[2] = 0;
  pose.legs[3] = 0;
  pose.earBack = 0;
  pose.earSpread = 0;
  pose.eyesClosed = 0;
  pose.offsetX = 0;
  pose.offsetY = 0;
  pose.offsetZ = 0;
  pose.squashY = 1;
  return pose;
}

/** Where a standing model's hips are, in its root's frame: what keeps its feet on the ground as its legs lean. */
export interface PetRigMetrics {
  /** The body joint. */
  pivot: { y: number; z: number };
  /** The fore and the hind hips, and how far below each the ground is. */
  foreHip: { y: number; z: number };
  hindHip: { y: number; z: number };
  foreLeg: number;
  hindLeg: number;
}

/** The ground speed a walk and a run cover when played at 1x. */
export interface PetStrides {
  walk: number;
  run: number;
}

export interface PetRigAdapter {
  readonly kind: 'glb' | 'procedural';
  /** The model's root: what goes into the scene, standing on y = 0 and facing +z. The adapter moves it; place it by a group around it. */
  readonly object: Group;
  /** Each standard joint's node; null for one the model does not have. */
  readonly bones: Readonly<Record<StandardBone, Object3D | null>>;
  /** Null for a model whose legs were not found: its body then stays at its own height. */
  readonly metrics: PetRigMetrics | null;
  readonly height: number;
  /**
   * The ground speeds, in the scene's units a second, at which the model's walk and run played at 1x keep its planted
   * paws still; null for a model that was not measured.
   */
  readonly strides: PetStrides | null;
  hasClip(role: PetClipRole): boolean;
  /** Plays the clip of that role, cross-fading from the one playing; the idle where the model has none of it. */
  play(role: PetClipRole, rate?: number): void;
  /** Moves the clips on by `dt` seconds and puts the pose over them. */
  pose(pose: PetPose, dt: number): void;
  dispose(): void;
}

/** A joint a pose turns: the nodes between the root and it, and what it held before the pose was put over it. */
interface Driven {
  node: Object3D;
  above: Object3D[];
  held: Quaternion;
  share: number;
}

/** What makes up a rig: handed to {@link PetRig} by whichever of the two builders read or made the model. */
export interface PetRigParts {
  kind: 'glb' | 'procedural';
  root: Group;
  height: number;
  bones: Record<StandardBone, Object3D | null>;
  /** The joints the head's turn is shared over, from the neck outward, and the tail's from its base. */
  head: readonly { node: Object3D; share: number }[];
  tail: readonly { node: Object3D; share: number }[];
  /** What swells with a breath. */
  breath: Object3D | null;
  metrics: PetRigMetrics | null;
  strides?: PetStrides | null;
  mixer?: AnimationMixer | null;
  actions?: ReadonlyMap<PetClipRole, AnimationAction>;
  ears?: (back: number, spread: number) => void;
  eyes?: (closed: number) => void;
  release: () => void;
}

/** How far a planted leg may lean: past this it would lie in the ground. */
const PLANT_MAX = 1.45;
/** Seconds one clip takes to fade into the next. */
const CLIP_FADE = 0.22;

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

const turnEuler = new Euler();
const turnBy = new Quaternion();
const frame = new Quaternion();
const frameInverse = new Quaternion();

export class PetRig implements PetRigAdapter {
  readonly kind: 'glb' | 'procedural';
  readonly object: Group;
  readonly bones: Readonly<Record<StandardBone, Object3D | null>>;
  readonly metrics: PetRigMetrics | null;
  readonly height: number;
  readonly strides: PetStrides | null;

  private readonly body: Driven | null;
  private readonly head: Driven[];
  private readonly tail: Driven[];
  private readonly legs: (Driven | null)[];
  private readonly all: Driven[];
  private readonly breath: Object3D | null;
  private readonly breathHeld = new Vector3(1, 1, 1);
  private readonly mixer: AnimationMixer | null;
  private readonly actions: ReadonlyMap<PetClipRole, AnimationAction>;
  private readonly parts: PetRigParts;
  private current: AnimationAction | null = null;
  private rate = 1;

  constructor(parts: PetRigParts) {
    this.parts = parts;
    this.kind = parts.kind;
    this.object = parts.root;
    this.bones = parts.bones;
    this.metrics = parts.metrics;
    this.height = parts.height;
    this.strides = parts.strides ?? null;
    this.mixer = parts.mixer ?? null;
    this.actions = parts.actions ?? new Map();

    const driven = (node: Object3D | null, share = 1): Driven | null => {
      if (!node) return null;
      const above: Object3D[] = [];
      for (let at = node.parent; at && at !== parts.root; at = at.parent) above.unshift(at);
      return { node, above, held: node.quaternion.clone(), share };
    };
    this.body = driven(parts.bones.Body);
    this.head = parts.head.map((joint) => driven(joint.node, joint.share)!);
    this.tail = parts.tail.map((joint) => driven(joint.node, joint.share)!);
    this.legs = LEG_BONES.map((name) => driven(parts.bones[name]));
    this.all = [this.body, ...this.head, ...this.tail, ...this.legs].filter((joint): joint is Driven => !!joint);
    this.breath = parts.breath;
    if (this.breath) this.breathHeld.copy(this.breath.scale);

    this.current = this.actions.get('idle') ?? null;
  }

  hasClip(role: PetClipRole): boolean {
    return this.actions.has(role);
  }

  play(role: PetClipRole, rate = 1): void {
    this.rate = rate;
    const next = this.actions.get(role) ?? this.actions.get('idle') ?? null;
    if (next === this.current) return;
    if (next) {
      next.reset().play();
      if (this.current) this.current.crossFadeTo(next, CLIP_FADE, false);
    }
    this.current = next;
  }

  pose(pose: PetPose, dt: number): void {
    // The mixer writes a joint only when its clip's value changed, so what the last pose added is taken back first:
    // each joint then holds what its clip last gave it (or how it was modelled) before the new pose goes over it.
    for (const joint of this.all) joint.node.quaternion.copy(joint.held);
    if (this.breath) this.breath.scale.copy(this.breathHeld);
    this.mixer?.update(Math.max(0, dt) * this.rate);
    for (const joint of this.all) joint.held.copy(joint.node.quaternion);
    if (this.breath) this.breathHeld.copy(this.breath.scale);

    // Feet kept where they are: the hips come down by what the leaning legs lose in height, the fore and the hind
    // hips each by its own, and the body pitches by the difference.
    const fore = clamp(pose.forePlant, -PLANT_MAX, PLANT_MAX);
    const hind = clamp(pose.hindPlant, -PLANT_MAX, PLANT_MAX);
    const metrics = this.body ? this.metrics : null;
    let pitch = pose.bodyPitch;
    let drop = 0;
    if (metrics) {
      const foreDrop = metrics.foreLeg * (1 - Math.cos(fore));
      const hindDrop = metrics.hindLeg * (1 - Math.cos(hind));
      const span = Math.max(1e-4, metrics.foreHip.z - metrics.hindHip.z);
      const sine = clamp((foreDrop - hindDrop) / span, -0.7, 0.7);
      const planted = Math.asin(sine);
      drop = hindDrop + (metrics.hindHip.y - metrics.pivot.y) * (Math.cos(planted) - 1) - (metrics.hindHip.z - metrics.pivot.z) * sine;
      pitch += planted;
    }
    this.object.position.x = pose.offsetX ?? 0;
    this.object.position.y = (pose.lift + (pose.offsetY ?? 0)) * this.height - drop;
    this.object.position.z = pose.offsetZ ?? 0;

    if (this.body) {
      this.turn(this.body, pitch, pose.bodyYaw, pose.bodyRoll);
      this.object.rotation.set(0, 0, 0);
    } else {
      // A model without a body joint leans as a whole.
      this.object.rotation.set(pitch, pose.bodyYaw, pose.bodyRoll, 'YXZ');
    }
    for (const joint of this.head) this.turn(joint, pose.headPitch, pose.headYaw, pose.headRoll);
    // A tail lifts by the same turn that puts a nose down: it points the other way.
    for (const joint of this.tail) this.turn(joint, pose.tailPitch, pose.tailYaw, 0);
    for (let index = 0; index < this.legs.length; index++) {
      const leg = this.legs[index];
      if (!leg) continue;
      // A leg turns back by the body's pitch, to stay upright under it, then forward by its plant and its swing.
      this.turn(leg, -(pitch + (index < 2 ? fore : hind) + pose.legs[index]!), 0, 0);
    }
    const sqY = clamp(pose.squashY ?? 1, 0.72, 1.32);
    const sqXZ = 1 / Math.sqrt(sqY);
    if (this.breath) {
      this.breath.scale.copy(this.breathHeld).multiplyScalar(1 + pose.breath);
      const genScale = this.breath.userData.__genBoneScale as Vector3 | undefined;
      if (genScale) {
        this.breath.scale.multiply(genScale);
      }
      if (Math.abs(sqY - 1) > 1e-4) {
        this.breath.scale.x *= sqXZ;
        this.breath.scale.y *= sqY;
        this.breath.scale.z *= sqXZ;
      }
    } else if (Math.abs(sqY - 1) > 1e-4) {
      this.object.scale.set(sqXZ, sqY, sqXZ);
    }
    this.parts.ears?.(pose.earBack, pose.earSpread);
    this.parts.eyes?.(pose.eyesClosed);
  }

  dispose(): void {
    this.mixer?.stopAllAction();
    this.parts.release();
  }

  /** Turns a joint about the root's own axes, whichever way its parents face: local' = P⁻¹ · turn · P · local. */
  private turn(joint: Driven, pitch: number, yaw: number, roll: number): void {
    const share = joint.share;
    if (pitch === 0 && yaw === 0 && roll === 0) return;
    turnBy.setFromEuler(turnEuler.set(pitch * share, yaw * share, roll * share, 'YXZ'));
    frame.identity();
    for (const node of joint.above) frame.multiply(node.quaternion);
    frameInverse.copy(frame).invert();
    joint.node.quaternion.premultiply(frame).premultiply(turnBy).premultiply(frameInverse);
  }
}

/** A clip that stays where it is: the engine moves the pet, so the clip's own walk across the ground is taken out. */
export function inPlaceClip(clip: AnimationClip): AnimationClip {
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

const SIDE = {
  L: /(^|[^a-z])l(eft)?([^a-z]|$)|left/i,
  R: /(^|[^a-z])r(ight)?([^a-z]|$)|right/i,
} as const;
const FORE = /fore|front|arm|shoulder/i;
const HIND = /hind|back|rear|thigh/i;
const LEG_NAME: Readonly<Record<(typeof LEG_BONES)[number], RegExp>> = {
  Leg_FL: /^(leg[_.\s-]?)?f(ront)?[_.\s-]?l(eft)?$/i,
  Leg_FR: /^(leg[_.\s-]?)?f(ront)?[_.\s-]?r(ight)?$/i,
  Leg_BL: /^(leg[_.\s-]?)?(b(ack)?|h(ind)?|r(ear)?)[_.\s-]?l(eft)?$/i,
  Leg_BR: /^(leg[_.\s-]?)?(b(ack)?|h(ind)?|r(ear)?)[_.\s-]?r(ight)?$/i,
};
const BODY = [/^(body|spine)$/i, /pelvis|hips?$/i, /^spine/i, /body|torso|spine/i];
const HEAD = [/^head$/i, /head(?!.*(end|top|nub|tip))/i];
const TAIL = [/^tail$/i, /^tail[_.\s-]?0*1$/i, /tail/i];
const NECK = /neck/i;
const MOUTH = /^mouth[_.\s-]?socket$|^mouth$|^jaw$/i;

const CLIP_NAMES: Readonly<Record<PetClipRole, readonly string[]>> = {
  idle: ['idle', 'stand', 'breathe'],
  walk: ['walk', 'trot'],
  run: ['run', 'gallop'],
  sleep: ['lie_hold', 'sleep', 'lie', 'sit_hold'],
  vocal: ['bark', 'meow', 'vocal', 'jump'],
};

export interface GlbRigOptions {
  /** How tall the pet stands, in the scene's units. */
  height: number;
  /** The model's clips; `model.animations` where left out. */
  animations?: readonly AnimationClip[];
  /** Joint and clip names, for a file that uses neither the standard names nor the usual aliases. */
  bones?: Partial<Record<StandardBone, string>>;
  clips?: Partial<Record<PetClipRole, string>>;
  /** What the model's walk and run cover at 1x where it stands `strides.height` tall (`petStride.ts`). */
  strides?: (PetStrides & { height: number }) | null;
}

const box = new Box3();
const size = new Vector3();
const point = new Vector3();

/** The depth of a node below `root`. */
function depthOf(node: Object3D, root: Object3D): number {
  let depth = 0;
  for (let at = node.parent; at && at !== root; at = at.parent) depth += 1;
  return depth;
}

/**
 * Where a model's mouth is, in its root's frame: the front of what follows its head joint, two fifths of the way up it.
 * A model with no skin to read is given the front of its whole box.
 */
function mouthOf(model: Object3D, head: Object3D | null): Vector3 {
  const reach = new Box3();
  if (head) {
    model.traverse((object) => {
      const mesh = object as SkinnedMesh;
      if (!mesh.isSkinnedMesh) return;
      const joint = mesh.skeleton.bones.indexOf(head as SkinnedMesh['skeleton']['bones'][number]);
      const index = mesh.geometry.getAttribute('skinIndex');
      const weight = mesh.geometry.getAttribute('skinWeight');
      if (joint < 0 || !index || !weight) return;
      const step = Math.max(1, Math.floor(index.count / 6000));
      for (let vertex = 0; vertex < index.count; vertex += step) {
        let most = 0;
        let mostJoint = -1;
        for (let slot = 0; slot < 4; slot++) {
          const share = weight.getComponent(vertex, slot);
          if (share > most) {
            most = share;
            mostJoint = index.getComponent(vertex, slot);
          }
        }
        if (mostJoint !== joint) continue;
        reach.expandByPoint(mesh.getVertexPosition(vertex, point).applyMatrix4(mesh.matrixWorld));
      }
    });
  }
  if (reach.isEmpty()) {
    reach.setFromObject(model);
    if (head) reach.min.y = Math.max(reach.min.y, head.getWorldPosition(point).y);
  }
  if (reach.isEmpty()) return new Vector3(0, 0, 0);
  return new Vector3((reach.min.x + reach.max.x) / 2, reach.min.y + (reach.max.y - reach.min.y) * 0.4, reach.max.z);
}

/**
 * Reads a loaded model (already a copy of its own: `SkeletonUtils.clone` for a skinned one) into a rig: scaled to
 * `height`, stood on the ground, its joints found and its clips sorted. Call it before the model goes into a scene.
 */
export function adaptGlbRig(model: Object3D, options: GlbRigOptions): PetRig {
  const root = new Group();
  root.name = 'Root';
  root.add(model);

  const clips = options.animations ?? model.animations as AnimationClip[];
  const named = new Map(clips.map((clip) => [clip.name.toLowerCase(), clip]));
  const clipOf = (role: PetClipRole): AnimationClip | undefined => {
    const asked = options.clips?.[role];
    const given = asked ? named.get(asked.toLowerCase()) : undefined;
    if (given) return given;
    for (const name of CLIP_NAMES[role]) {
      const clip = named.get(name);
      if (clip) return clip;
    }
    return undefined;
  };
  const actions = new Map<PetClipRole, AnimationAction>();
  let mixer: AnimationMixer | null = null;
  for (const role of PET_CLIP_ROLES) {
    const clip = clipOf(role);
    if (!clip) continue;
    mixer ??= new AnimationMixer(model);
    actions.set(role, mixer.clipAction(inPlaceClip(clip)).setLoop(LoopRepeat, Infinity));
  }
  // Measured as it stands in its idle, not in the pose it was rigged in.
  actions.get('idle')?.play();
  mixer?.setTime(0);

  model.updateMatrixWorld(true);
  box.setFromObject(model).getSize(size);
  if (size.y > 0) model.scale.multiplyScalar(options.height / size.y);
  model.updateMatrixWorld(true);
  box.setFromObject(model);
  model.position.y -= box.min.y;
  root.updateMatrixWorld(true);

  const nodes: Object3D[] = [];
  model.traverse((object) => {
    if (object !== model) nodes.push(object);
  });
  const shallowest = (matches: Object3D[]): Object3D | null =>
    matches.reduce<Object3D | null>((best, node) => (!best || depthOf(node, root) < depthOf(best, root) ? node : best), null);
  const byName = (name: string) => nodes.find((node) => node.name === name) ?? nodes.find((node) => node.name.toLowerCase() === name.toLowerCase()) ?? null;
  const first = (patterns: readonly RegExp[]): Object3D | null => {
    for (const pattern of patterns) {
      const found = shallowest(nodes.filter((node) => pattern.test(node.name)));
      if (found) return found;
    }
    return null;
  };
  const find = (bone: StandardBone, look: () => Object3D | null): Object3D | null => {
    const asked = options.bones?.[bone];
    return (asked ? byName(asked) : null) ?? byName(bone) ?? look();
  };

  const body = find('Body', () => first(BODY));
  const head = find('Head', () => first(HEAD));
  const tail = find('Tail', () => first(TAIL));
  const leg = (name: (typeof LEG_BONES)[number]) =>
    find(name, () => {
      const exact = nodes.find((node) => LEG_NAME[name].test(node.name));
      if (exact) return exact;
      const pair = name === 'Leg_FL' || name === 'Leg_FR' ? FORE : HIND;
      const side = name === 'Leg_FL' || name === 'Leg_BL' ? SIDE.L : SIDE.R;
      const other = pair === FORE ? HIND : FORE;
      return shallowest(nodes.filter((node) => pair.test(node.name) && !other.test(node.name) && side.test(node.name)));
    });
  const legs = LEG_BONES.map(leg);

  let mouth = find('MouthSocket', () => nodes.find((node) => MOUTH.test(node.name)) ?? null);
  if (!mouth) {
    mouth = new Group();
    mouth.name = 'MouthSocket';
    const holder = head ?? body ?? model;
    holder.add(mouth);
    holder.updateWorldMatrix(true, false);
    mouth.position.copy(holder.worldToLocal(mouthOf(model, head)));
  }

  // The head's turn is shared with a neck between the body and it; the tail's along the joints that follow its base.
  const headChain: { node: Object3D; share: number }[] = [];
  if (head) {
    let neck: Object3D | null = null;
    for (let at = head.parent; at && at !== body && at !== root; at = at.parent) {
      if (NECK.test(at.name)) neck = at;
    }
    if (neck) headChain.push({ node: neck, share: 0.35 }, { node: head, share: 0.65 });
    else headChain.push({ node: head, share: 1 });
  }
  const tailChain: { node: Object3D; share: number }[] = [];
  if (tail) {
    const joints = [tail];
    for (let at: Object3D | undefined = tail.children.find((child) => /tail/i.test(child.name)); at && joints.length < 4; at = at.children.find((child) => /tail/i.test(child.name))) {
      joints.push(at);
    }
    const shares = joints.length === 1 ? [1] : joints.length === 2 ? [0.6, 0.4] : joints.length === 3 ? [0.5, 0.3, 0.2] : [0.4, 0.27, 0.2, 0.13];
    joints.forEach((node, index) => tailChain.push({ node, share: shares[index]! }));
  }

  const at = (node: Object3D) => node.getWorldPosition(new Vector3());
  let metrics: PetRigMetrics | null = null;
  const [fl, fr, bl, br] = legs;
  if (body && fl && fr && bl && br) {
    const pivot = at(body);
    const foreHip = at(fl).add(at(fr)).multiplyScalar(0.5);
    const hindHip = at(bl).add(at(br)).multiplyScalar(0.5);
    if (foreHip.y > 1e-3 && hindHip.y > 1e-3 && foreHip.z - hindHip.z > 1e-3) {
      metrics = {
        pivot: { y: pivot.y, z: pivot.z },
        foreHip: { y: foreHip.y, z: foreHip.z },
        hindHip: { y: hindHip.y, z: hindHip.z },
        foreLeg: foreHip.y,
        hindLeg: hindHip.y,
      };
    }
  }

  const skeletons = new Set<SkinnedMesh['skeleton']>();
  model.traverse((object) => {
    const mesh = object as SkinnedMesh;
    if (mesh.isSkinnedMesh) skeletons.add(mesh.skeleton);
  });

  // v4.2 Install Meshy GLB genetic PBR shader + auto-branched vertex FFD (static) vs bone scaling (rigged)
  installGeneticShadersOnGlb(root, { useVertexFfd: skeletons.size === 0 });

  return new PetRig({
    kind: 'glb',
    root,
    height: options.height,
    bones: {
      Root: root,
      Body: body,
      Head: head,
      MouthSocket: mouth,
      Tail: tail,
      Leg_FL: fl ?? null,
      Leg_FR: fr ?? null,
      Leg_BL: bl ?? null,
      Leg_BR: br ?? null,
    },
    head: headChain,
    tail: tailChain,
    breath: body,
    metrics,
    strides: options.strides
      ? {
          walk: (options.strides.walk * options.height) / options.strides.height,
          run: (options.strides.run * options.height) / options.strides.height,
        }
      : null,
    mixer,
    actions,
    release: () => {
      for (const skeleton of skeletons) skeleton.dispose();
    },
  });
}

const worldScale = new Vector3();
const socketScale = new Vector3();

/** Hangs `toy` in the rig's mouth, keeping the size it has where it lies. */
export function holdInMouth(rig: PetRigAdapter, toy: Object3D): boolean {
  const socket = rig.bones.MouthSocket;
  if (!socket) return false;
  if (toy.parent === socket) return true;
  toy.getWorldScale(worldScale);
  socket.add(toy);
  socket.getWorldScale(socketScale);
  toy.position.set(0, 0, 0);
  toy.quaternion.identity();
  toy.scale.set(worldScale.x / (socketScale.x || 1), worldScale.y / (socketScale.y || 1), worldScale.z / (socketScale.z || 1));
  return true;
}

/** Puts `toy` back under `ground` (where it lies when nothing holds it), the size it is there. */
export function dropFromMouth(toy: Object3D, ground: Object3D): void {
  if (toy.parent === ground) return;
  ground.add(toy);
  toy.quaternion.identity();
  toy.scale.set(1, 1, 1);
}

function restScaleOf(node: Object3D): Vector3 {
  let base = node.userData.__genBaseScale as Vector3 | undefined;
  if (!base) {
    base = node.scale.clone();
    node.userData.__genBaseScale = base;
  }
  return base;
}

function findEarBones(root: Object3D): Object3D[] {
  const cached = root.userData.__genEarBones as Object3D[] | undefined;
  if (cached) return cached;
  const found: Object3D[] = [];
  root.traverse((node) => {
    if (/ear/i.test(node.name) && !(node as SkinnedMesh).isMesh) {
      found.push(node);
    }
  });
  root.userData.__genEarBones = found;
  return found;
}

function findSpineBones(root: Object3D, body: Object3D | null): Object3D[] {
  const cached = root.userData.__genSpineBones as Object3D[] | undefined;
  if (cached) return cached;
  const found: Object3D[] = [];
  if (body) found.push(body);
  root.traverse((node) => {
    if (node !== body && /spine|chest|torso/i.test(node.name) && !(node as SkinnedMesh).isMesh) {
      found.push(node);
    }
  });
  // A joint under another of them takes that one's swell already: swelling it again would compound down the spine
  // (a pelvis, two spine joints and a chest at 1.16 each made a head 1.8 times as wide).
  const within = (node: Object3D) => {
    for (let at = node.parent; at && at !== root; at = at.parent) if (found.includes(at)) return true;
    return false;
  };
  const outermost = found.filter((node) => !within(node));
  root.userData.__genSpineBones = outermost;
  return outermost;
}

/**
 * Applies live v4.2 genetic phenotype (`get_phenotype_json()`) directly onto any Meshy AI GLB:
 * 1. Injects & updates `onBeforeCompile` shader uniforms (`uCoatHueShift`, `uEpistasisMode`,
 *    `uPatternAmp`, `uChubbiness`, `uStrideScale`, `uEarScale`) while preserving 100% of PBR textures.
 * 2. Auto-branches morphological deformation:
 *    - Rigged GLB (skeleton present): binds non-uniform bone scales (`chubbiness` on Spine/Body,
 *      `ear_scale` on Head/Ear bones, `stride_scale` on Limb bones, `tail_len` on Tail) with `uFfdEnabled = 0`.
 *    - Static solid mesh (no skeleton): activates vertex-shader Smoothstep FFD (`uFfdEnabled = 1`).
 */
export function applyPhenotypeToGlbRig(
  rig: PetRigAdapter,
  phenotype: PetPhenotype | null | undefined,
  alpha = 1,
): void {
  if (rig.kind !== 'glb') return;
  const morph = phenotype?.morphology ?? null;
  const custom = Boolean(phenotype && (phenotype.primarch_id !== null || phenotype.generation > 1));
  const hasSkeleton =
    hasGlbSkeleton(rig.object) ||
    Boolean(rig.bones.Body || rig.bones.Head || rig.bones.Leg_FL || rig.bones.Leg_BL);

  // 1. Update Meshy GLB PBR genetic shader uniforms (coat hue, epistasis, markings, FFD params)
  syncGeneticShaderUniforms(rig.object, phenotype, { useVertexFfd: !hasSkeleton });

  const chub = morph ? morph.chubbiness : 0.5;
  const earScale = morph ? morph.ear_scale : 0.5;
  const strideScale = morph ? morph.stride_scale : 1.0;
  const tailLen = morph ? morph.tail_len : 0.5;
  const muzzle = morph ? morph.muzzle_ratio : 0.5;

  // 2. Auto-branched deformation: bone non-uniform scaling when skeleton exists; static mesh relies on vertex FFD
  if (hasSkeleton) {
    // Keep root scale gently balanced so paws remain cleanly planted on Y = 0
    const rootSx = custom ? 0.90 + chub * 0.22 : 1;
    const rootSz = custom ? 0.94 + chub * 0.14 : 1;
    rig.object.scale.x += (rootSx - rig.object.scale.x) * alpha;
    rig.object.scale.y += (1 - rig.object.scale.y) * alpha;
    rig.object.scale.z += (rootSz - rig.object.scale.z) * alpha;

    // Spine / Body non-uniform X/Z swell from chubbiness (stored on __genBoneScale so PetRig.pose breath composes cleanly)
    const spineBones = findSpineBones(rig.object, rig.bones.Body);
    const spineChubX = custom ? 0.88 + chub * 0.28 : 1;
    const spineChubZ = custom ? 0.92 + chub * 0.18 : 1;
    for (const bone of spineBones) {
      const base = restScaleOf(bone);
      let genMul = bone.userData.__genBoneScale as Vector3 | undefined;
      if (!genMul) {
        genMul = new Vector3(1, 1, 1);
        bone.userData.__genBoneScale = genMul;
      }
      genMul.x += (spineChubX - genMul.x) * alpha;
      genMul.y += (1 - genMul.y) * alpha;
      genMul.z += (spineChubZ - genMul.z) * alpha;
      bone.scale.set(base.x * genMul.x, base.y * genMul.y, base.z * genMul.z);
    }

    // Head & dedicated Ear bones scaled by ear_scale & neotenous muzzle ratio
    const earBones = findEarBones(rig.object);
    if (earBones.length > 0) {
      const eTarget = custom ? 0.76 + earScale * 0.52 : 1;
      for (const ear of earBones) {
        const base = restScaleOf(ear);
        ear.scale.x += (base.x * eTarget - ear.scale.x) * alpha;
        ear.scale.y += (base.y * eTarget - ear.scale.y) * alpha;
        ear.scale.z += (base.z * (0.9 + earScale * 0.22) - ear.scale.z) * alpha;
      }
    }
    const head = rig.bones.Head;
    if (head) {
      const base = restScaleOf(head);
      const hx = custom ? 0.94 + earScale * 0.14 : 1;
      const hy = custom ? 0.95 + earScale * 0.10 : 1;
      const hz = custom ? 0.94 + (1 - muzzle) * 0.08 + earScale * 0.06 : 1;
      head.scale.x += (base.x * hx - head.scale.x) * alpha;
      head.scale.y += (base.y * hy - head.scale.y) * alpha;
      head.scale.z += (base.z * hz - head.scale.z) * alpha;
    }

    // Limb bones non-uniform length scaling from stride_scale (vigor + boldness)
    const limbLen = custom ? 0.86 + ((strideScale - 0.74) / 0.6) * 0.28 : 1;
    const limbThick = custom ? 0.92 + chub * 0.18 : 1;
    for (const legKey of LEG_BONES) {
      const leg = rig.bones[legKey];
      if (!leg) continue;
      const base = restScaleOf(leg);
      leg.scale.x += (base.x * limbThick - leg.scale.x) * alpha;
      leg.scale.y += (base.y * limbLen - leg.scale.y) * alpha;
      leg.scale.z += (base.z * limbThick - leg.scale.z) * alpha;
    }

    // Tail length scaling
    const tail = rig.bones.Tail;
    if (tail) {
      const base = restScaleOf(tail);
      const tScale = custom ? 0.78 + tailLen * 0.52 : 1;
      tail.scale.x += (base.x * tScale - tail.scale.x) * alpha;
      tail.scale.y += (base.y * tScale - tail.scale.y) * alpha;
      tail.scale.z += (base.z * tScale - tail.scale.z) * alpha;
    }
  } else {
    // Static unrigged mesh: keep root scale clean 1.0 and let vertex shader Smoothstep FFD deform locally
    rig.object.scale.x += (1 - rig.object.scale.x) * alpha;
    rig.object.scale.y += (1 - rig.object.scale.y) * alpha;
    rig.object.scale.z += (1 - rig.object.scale.z) * alpha;
  }
}
