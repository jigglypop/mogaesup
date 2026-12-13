/**
 * The rig a bird is moved through: a model file whose skeleton has a body, a head, two wings, a tail and two legs
 * (`scripts/pets/bird_rig_blender.py` gives a bird model that skeleton). The species' pose solver (`speciesRig.ts`)
 * says how the bird holds itself, perched, pecking, asleep or in the air; this turns the model's own joints to it.
 *
 * A model stands on y = 0 facing +z, its left at +x. Angles are radians about those axes, as a four-legged pet's are
 * (`petRig.ts`): pitch nose down, yaw to its left, roll onto its right side.
 */
import { Box3, Euler, Group, Quaternion, Vector3, type Object3D, type SkinnedMesh } from '../../grain/scene';

import type { PetPhenotype } from './flypetClient';
import { hasGlbSkeleton, installGeneticShadersOnGlb, syncGeneticShaderUniforms } from './geneticShader';
import type { SpeciesPose } from './speciesRig';

export const BIRD_JOINTS = ['body', 'head', 'wing_L', 'wing_R', 'tail', 'leg_L', 'leg_R'] as const;
export type BirdJoint = (typeof BIRD_JOINTS)[number];

/**
 * A wing beats about this far above how it hangs as it was modelled, this far either way, this many times a second
 * (faster in a dart). The solver's own beat is not used: it is eased from frame to frame with everything else it
 * writes, which leaves a tenth of a nine-a-second beat.
 */
const FLAP_MIDDLE = 0.75;
const FLAP_REACH = 0.6;
const FLAP_RATE = 6.5;
const FLAP_RATE_DART = 9;
/** How far the legs trail back in the air. */
const LEGS_TRAIL = 1.0;
/** Seconds a bird takes to open its wings as it leaves the ground, and to fold them as it lands. */
const WINGS_OPEN = 0.16;
/**
 * How much of the solver's lean the body and the head take. A plush bird's head is half of it: leaning as far as the
 * solver asks to peck (a body 37 degrees forward and a head 54 more) stood it on its crown.
 */
const BODY_LEAN = 0.6;
const HEAD_LEAN = 0.5;

interface Driven {
  node: Object3D;
  /** The nodes between the model's root and this joint, outermost first. */
  above: Object3D[];
  held: Quaternion;
}

const turnEuler = new Euler();
const turnBy = new Quaternion();
const frame = new Quaternion();
const frameInverse = new Quaternion();
const within = new Quaternion();
const withinInverse = new Quaternion();
const box = new Box3();
const size = new Vector3();

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

export class BirdRig {
  /** The model's root: what goes into the scene. The rig moves it; place it by a group around it. */
  readonly object: Group;
  readonly height: number;
  /** The joints the model has. A model without wings is not a bird this rig can move (`adaptBirdRig` returns null). */
  readonly joints: Readonly<Partial<Record<BirdJoint, Object3D>>>;

  private readonly driven: Partial<Record<BirdJoint, Driven>> = {};
  private readonly release: () => void;
  private airborne = 0;
  private beat = 0;

  constructor(parts: { root: Group; height: number; joints: Partial<Record<BirdJoint, Object3D>>; release: () => void }) {
    this.object = parts.root;
    this.height = parts.height;
    this.joints = parts.joints;
    this.release = parts.release;
    for (const name of BIRD_JOINTS) {
      const node = parts.joints[name];
      if (!node) continue;
      const above: Object3D[] = [];
      for (let at = node.parent; at && at !== parts.root; at = at.parent) above.unshift(at);
      this.driven[name] = { node, above, held: node.quaternion.clone() };
    }
  }

  /**
   * Puts the solver's pose on the model. `lift` is how far off the ground the solver has the bird, as a share of the
   * height it may fly at (0 perched, 1 at the top): its wings open and its legs trail as it leaves the ground.
   */
  pose(pose: SpeciesPose, dt: number, lift: number): void {
    for (const joint of Object.values(this.driven)) joint.node.quaternion.copy(joint.held);
    const bones = pose.bones;
    const flying = pose.posture === 'fly' || pose.posture === 'dart' || lift > 0.04;
    const darting = pose.posture === 'dart';
    const rate = 1 - Math.exp(-Math.max(0, dt) / WINGS_OPEN);
    this.airborne += ((flying ? 1 : 0) - this.airborne) * (dt > 0 ? rate : 1);
    const air = clamp(this.airborne, 0, 1);

    this.object.rotation.set(0, 0, bones['Root']?.rotZ ?? 0);
    this.object.position.y = (bones['Body']?.posY ?? 0) * this.height;

    const bodyPitch = (bones['Body']?.rotX ?? 0) * BODY_LEAN;
    const body = this.driven.body;
    if (body) this.turn(body, bodyPitch, 0, 0, null);
    // What hangs from the body turns about the body's own axes, tipped as it is.
    within.setFromEuler(turnEuler.set(bodyPitch, 0, 0, 'YXZ'));

    const head = this.driven.head;
    if (head) this.turn(head, (bones['Head']?.rotX ?? 0) * HEAD_LEAN, bones['Head']?.rotY ?? 0, bones['Head']?.rotZ ?? 0, within);

    // In the air the wings beat; on the ground they stay folded as they were modelled, lift a little to call out, and
    // flutter when the bird asks to be petted.
    this.beat = (this.beat + Math.max(0, dt) * 2 * Math.PI * (darting ? FLAP_RATE_DART : FLAP_RATE)) % (2 * Math.PI);
    const calling = !flying && pose.beakOpenAngle > 0.1 ? 0.18 : 0;
    const asking = clamp(pose.blends?.belly ?? 0, 0, 1) * (0.32 + 0.24 * Math.sin(this.beat));
    const wing = air * (FLAP_MIDDLE + FLAP_REACH * Math.sin(this.beat)) + (1 - air) * Math.max(calling, asking);
    // A wing lifts by rolling its tip up: the left wing, at +x, about +z; the right the other way.
    if (this.driven.wing_L) this.turn(this.driven.wing_L, 0, 0, wing, within);
    if (this.driven.wing_R) this.turn(this.driven.wing_R, 0, 0, -wing, within);

    const tail = this.driven.tail;
    if (tail) this.turn(tail, -(bones['Tail']?.rotX ?? 0) - air * 0.12 * Math.sin(this.beat), 0, 0, within);

    // The legs hang from the root, not the body: they trail back in the air and stand straight on the ground.
    for (const name of ['leg_L', 'leg_R'] as const) {
      const leg = this.driven[name];
      if (leg) this.turn(leg, air * LEGS_TRAIL, 0, 0, null);
    }
  }

  dispose(): void {
    this.release();
  }

  /**
   * Turns a joint about the root's own axes, whichever way its parents face: local' = P⁻¹ · turn · P · local. With
   * `tipped`, the turn is made about those axes as the body has tipped them.
   */
  private turn(joint: Driven, pitch: number, yaw: number, roll: number, tipped: Quaternion | null): void {
    if (pitch === 0 && yaw === 0 && roll === 0) return;
    turnBy.setFromEuler(turnEuler.set(pitch, yaw, roll, 'YXZ'));
    if (tipped) {
      withinInverse.copy(tipped).invert();
      turnBy.premultiply(tipped).multiply(withinInverse);
    }
    frame.identity();
    for (const node of joint.above) frame.multiply(node.quaternion);
    frameInverse.copy(frame).invert();
    joint.node.quaternion.premultiply(frame).premultiply(turnBy).premultiply(frameInverse);
  }
}

/**
 * Reads a loaded bird model (already a copy of its own: `SkeletonUtils.clone` for a skinned one) into a rig: scaled to
 * `height` and stood on the ground. Null for a model without a body and both wings: it is not this rig's to move.
 */
export function adaptBirdRig(model: Object3D, options: { height: number }): BirdRig | null {
  const root = new Group();
  root.name = 'Root';
  root.add(model);
  model.updateMatrixWorld(true);
  box.setFromObject(model).getSize(size);
  if (size.y > 0) model.scale.multiplyScalar(options.height / size.y);
  model.updateMatrixWorld(true);
  box.setFromObject(model);
  model.position.y -= box.min.y;
  root.updateMatrixWorld(true);

  const joints: Partial<Record<BirdJoint, Object3D>> = {};
  model.traverse((node) => {
    const name = BIRD_JOINTS.find((joint) => joint === node.name || joint.toLowerCase() === node.name.toLowerCase());
    if (name && !joints[name]) joints[name] = node;
  });
  if (!joints.body || !joints.wing_L || !joints.wing_R) return null;

  const skeletons = new Set<SkinnedMesh['skeleton']>();
  model.traverse((object) => {
    const mesh = object as SkinnedMesh;
    if (mesh.isSkinnedMesh) skeletons.add(mesh.skeleton);
  });
  installGeneticShadersOnGlb(root, { useVertexFfd: skeletons.size === 0 });
  return new BirdRig({
    root,
    height: options.height,
    joints,
    release: () => {
      for (const skeleton of skeletons) skeleton.dispose();
    },
  });
}

function birdRestScale(node: Object3D): Vector3 {
  let base = node.userData.__genBaseScale as Vector3 | undefined;
  if (!base) {
    base = node.scale.clone();
    node.userData.__genBaseScale = base;
  }
  return base;
}

/**
 * v4.2 Apply live genetic phenotype (`get_phenotype_json()`) onto a real Meshy AI bird GLB rig
 * (`sparrow.glb`): pushes PBR genetic shader uniforms and scales body/head/tail/legs non-uniformly.
 */
export function applyPhenotypeToBirdRig(
  rig: BirdRig,
  phenotype: PetPhenotype | null | undefined,
  alpha = 1,
): void {
  const morph = phenotype?.morphology ?? null;
  const custom = Boolean(phenotype && (phenotype.primarch_id !== null || phenotype.generation > 1));
  const hasSkel = hasGlbSkeleton(rig.object) || Boolean(rig.joints.body);
  syncGeneticShaderUniforms(rig.object, phenotype, { useVertexFfd: !hasSkel });

  if (!hasSkel) return;
  const chub = morph ? morph.chubbiness : 0.5;
  const earScale = morph ? morph.ear_scale : 0.5;
  const tailLen = morph ? morph.tail_len : 0.5;
  const stride = morph ? morph.stride_scale : 1.0;

  const body = rig.joints.body;
  if (body) {
    const base = birdRestScale(body);
    const sx = custom ? 0.86 + chub * 0.32 : 1;
    const sz = custom ? 0.90 + chub * 0.20 : 1;
    body.scale.x += (base.x * sx - body.scale.x) * alpha;
    body.scale.y += (base.y - body.scale.y) * alpha;
    body.scale.z += (base.z * sz - body.scale.z) * alpha;
  }
  const head = rig.joints.head;
  if (head) {
    const base = birdRestScale(head);
    const hs = custom ? 0.92 + earScale * 0.18 : 1;
    head.scale.x += (base.x * hs - head.scale.x) * alpha;
    head.scale.y += (base.y * hs - head.scale.y) * alpha;
    head.scale.z += (base.z * hs - head.scale.z) * alpha;
  }
  const tail = rig.joints.tail;
  if (tail) {
    const base = birdRestScale(tail);
    const ts = custom ? 0.78 + tailLen * 0.50 : 1;
    tail.scale.x += (base.x * ts - tail.scale.x) * alpha;
    tail.scale.y += (base.y * ts - tail.scale.y) * alpha;
    tail.scale.z += (base.z * ts - tail.scale.z) * alpha;
  }
  const legLen = custom ? 0.88 + ((stride - 0.74) / 0.6) * 0.24 : 1;
  for (const key of ['leg_L', 'leg_R'] as const) {
    const leg = rig.joints[key];
    if (!leg) continue;
    const base = birdRestScale(leg);
    leg.scale.y += (base.y * legLen - leg.scale.y) * alpha;
  }
}
