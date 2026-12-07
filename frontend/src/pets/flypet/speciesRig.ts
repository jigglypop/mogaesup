import type { RigType, SpeciesDefinition } from './speciesRegistry';

export type SpeciesPosture = 'fly' | 'perch' | 'sleep' | 'peck' | 'dart' | 'walk' | 'idle' | 'eat';

export interface BoneTransform {
  readonly posX?: number;
  readonly posY?: number;
  readonly posZ?: number;
  readonly rotX?: number;
  readonly rotY?: number;
  readonly rotZ?: number;
}

export interface SpeciesRigInput {
  readonly speed: number;
  readonly omega: number;
  readonly is_sleeping: boolean;
  readonly sez_active: boolean;
  readonly sez_osc: number;
  readonly vocal_active: boolean;
  readonly cpg_wave: number;
  readonly food_amount: number;
  readonly is_darting: boolean;
  readonly wake_stretch_remaining?: number;
  readonly affection_behavior?: string;
  readonly valence?: number;
}

export interface SpeciesPose {
  readonly rigType: RigType;
  readonly altitudeY: number;
  readonly posture: SpeciesPosture;
  readonly wingFlapAngle: number;
  readonly beakOpenAngle: number;
  /** A bird's joints, as turns away from how it stands (`birdRig.ts` puts them on its model); none for a quadruped. */
  readonly bones: Readonly<Record<string, BoneTransform>>;
  /** How far the eyes are shut (`0` open .. `1` shut). */
  readonly eyesClosed?: number;
  /** Internal smooth affection blend state carried across frames when `prevPose` is supplied. */
  readonly blends?: {
    readonly belly: number;
    readonly cuddle: number;
    readonly nudge: number;
    readonly stride: number;
  };
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function moveToward(current: number, target: number, maxStep: number): number {
  if (Math.abs(target - current) <= maxStep) return target;
  return current + Math.sign(target - current) * maxStep;
}

function expAlpha(dt: number, rate: number): number {
  return 1 - Math.exp(-Math.max(0.001, dt) * rate);
}

function lerpScalar(prev: number, target: number, alpha: number): number {
  return prev + (target - prev) * alpha;
}

function lerpAngle(prev: number, target: number, alpha: number): number {
  const delta = Math.atan2(Math.sin(target - prev), Math.cos(target - prev));
  return prev + delta * alpha;
}

function blendBones(
  prevBones: Readonly<Record<string, BoneTransform>>,
  nextBones: Readonly<Record<string, BoneTransform>>,
  alpha: number,
): Readonly<Record<string, BoneTransform>> {
  const out: Record<string, BoneTransform> = {};
  for (const [name, target] of Object.entries(nextBones)) {
    const prev = prevBones[name];
    if (!prev) {
      out[name] = target;
      continue;
    }
    const merged: {
      posX?: number;
      posY?: number;
      posZ?: number;
      rotX?: number;
      rotY?: number;
      rotZ?: number;
    } = {};
    if (target.posX !== undefined || prev.posX !== undefined) {
      merged.posX = lerpScalar(prev.posX ?? 0, target.posX ?? 0, alpha);
    }
    if (target.posY !== undefined || prev.posY !== undefined) {
      merged.posY = lerpScalar(prev.posY ?? 0, target.posY ?? 0, alpha);
    }
    if (target.posZ !== undefined || prev.posZ !== undefined) {
      merged.posZ = lerpScalar(prev.posZ ?? 0, target.posZ ?? 0, alpha);
    }
    if (target.rotX !== undefined || prev.rotX !== undefined) {
      merged.rotX = lerpAngle(prev.rotX ?? 0, target.rotX ?? 0, alpha);
    }
    if (target.rotY !== undefined || prev.rotY !== undefined) {
      merged.rotY = lerpAngle(prev.rotY ?? 0, target.rotY ?? 0, alpha);
    }
    if (target.rotZ !== undefined || prev.rotZ !== undefined) {
      merged.rotZ = lerpAngle(prev.rotZ ?? 0, target.rotZ ?? 0, alpha);
    }
    out[name] = merged;
  }
  return out;
}

/**
 * How a pet holds itself, from the connectome's snapshot (`speed`, `omega`, `cpg_wave`, `sez_active`, `vocal_active`,
 * `is_darting`): a bird's height off the ground, what it is doing and its joints; a quadruped's doing alone (its body
 * is the motion layer's, `petMotion.ts`). Pure and deterministic. Pass `prevPose` in a live loop: the joints are then
 * eased from frame to frame.
 */
export function computeSpeciesPose(
  species: SpeciesDefinition,
  snap: SpeciesRigInput,
  prevAltitudeY: number,
  dt: number,
  elapsedSec: number,
  prevPose?: SpeciesPose | null,
): SpeciesPose {
  const safeDt = Math.max(0.001, Math.min(0.25, dt));
  const { minY, maxY } = species.habitat;
  const hasPrev = Boolean(prevPose && prevPose.rigType === species.rigType);
  const boneAlpha = hasPrev ? expAlpha(safeDt, 11.0) : 1;
  const affAlpha = hasPrev ? expAlpha(safeDt, 8.0) : 1;

  const affection = snap.affection_behavior ?? 'none';
  const prevBlends = hasPrev ? prevPose?.blends : undefined;
  const bellyBlend = prevBlends
    ? lerpScalar(prevBlends.belly, affection === 'belly_up' ? 1 : 0, affAlpha)
    : affection === 'belly_up'
      ? 1
      : 0;
  const cuddleBlend = prevBlends
    ? lerpScalar(prevBlends.cuddle, affection === 'cuddle' ? 1 : 0, affAlpha)
    : affection === 'cuddle'
      ? 1
      : 0;
  const nudgeBlend = prevBlends
    ? lerpScalar(prevBlends.nudge, affection === 'nudge' ? 1 : 0, affAlpha)
    : affection === 'nudge'
      ? 1
      : 0;

  if (species.rigType === 'avian') {
    const isMoving = !snap.is_sleeping && !snap.sez_active && (snap.speed > 0.08 || snap.is_darting);
    let posture: SpeciesPosture;
    let targetY = minY;
    let climbSpeed = 2.6;

    if (snap.is_sleeping) {
      posture = 'sleep';
      targetY = minY;
      climbSpeed = 2.2;
    } else if (snap.sez_active) {
      posture = 'peck';
      targetY = minY;
      climbSpeed = 3.8;
    } else if (isMoving) {
      posture = 'fly';
      const cruiseSpan = Math.max(0.2, maxY - minY);
      const liftRatio = clamp(0.32 + snap.speed * 0.42 + (snap.is_darting ? 0.25 : 0), 0.28, 0.96);
      const hoverBob = 0.11 * Math.sin(elapsedSec * 4.4);
      targetY = clamp(minY + cruiseSpan * liftRatio + hoverBob, minY + 0.18, maxY);
      climbSpeed = snap.is_darting ? 4.8 : 2.8;
    } else {
      posture = 'perch';
      targetY = minY;
      climbSpeed = 2.6;
    }

    const altitudeY = clamp(
      moveToward(clamp(prevAltitudeY, minY, maxY), targetY, climbSpeed * safeDt),
      minY,
      maxY,
    );
    const airborne = altitudeY > minY + 0.05;

    let wingFlapAngle = -0.38;
    let bodyRotX = 0;
    let bodyPosY = 0;
    let headRotX = 0;
    let headRotY = 0;
    let beakOpenAngle = 0;
    let tailRotX = 0.08;
    const rootRotZ = airborne ? clamp(-snap.omega * 0.18, -0.58, 0.58) : 0;

    if (posture === 'fly' || airborne) {
      const freq = snap.is_darting ? 14.0 : 9.2 + Math.min(3.5, snap.speed * 2.2);
      wingFlapAngle =
        Math.sin(elapsedSec * 2 * Math.PI * freq) * (0.76 + 0.22 * Math.min(1, snap.speed)) +
        0.16 * clamp(snap.cpg_wave, -1, 1);
      bodyRotX = 0.18 + 0.14 * Math.min(1, snap.speed);
      headRotX = -0.14;
      tailRotX = -0.18 - 0.14 * wingFlapAngle;
    } else if (posture === 'peck') {
      const peckWave = 0.5 + 0.5 * Math.sin(elapsedSec * 2 * Math.PI * 4.8 + snap.sez_osc * 1.8);
      wingFlapAngle = -0.26 + 0.08 * peckWave;
      bodyRotX = 0.34 + 0.30 * peckWave;
      headRotX = 0.44 + 0.50 * peckWave;
      beakOpenAngle = 0.22 + 0.36 * Math.abs(snap.sez_osc);
      tailRotX = -0.24 - 0.18 * peckWave;
    } else if (posture === 'sleep') {
      wingFlapAngle = -0.46;
      // Clamp avian bodyPosY floor to >= -0.008 so perched legs (+0.01m clearance) never pierce Y < 0
      bodyPosY = -0.008;
      bodyRotX = 0.06;
      headRotX = 0.32;
      headRotY = 0.48;
      tailRotX = 0.04;
    } else {
      // Perch: folded wings, curious head tilts
      wingFlapAngle = -0.40;
      headRotY = 0.26 * Math.sin(elapsedSec * 1.8);
      tailRotX = 0.10 * Math.sin(elapsedSec * 2.9);
    }

    // Asking to be petted (`belly_up`), a perched bird hops on the spot with its wings fluttering (`birdRig.ts` reads
    // the blend): it is never turned over.
    if (!airborne && bellyBlend > 0.01) {
      bodyPosY = lerpScalar(bodyPosY, 0.05 * Math.abs(Math.sin(elapsedSec * 7.0)), bellyBlend);
      wingFlapAngle = lerpScalar(wingFlapAngle, 0.28 * Math.sin(elapsedSec * 11.0), bellyBlend);
    }
    if (!airborne && nudgeBlend > 0.01) {
      const poke = nudgeBlend * (0.5 + 0.5 * Math.sin(elapsedSec * 6.8));
      bodyRotX += 0.16 * poke;
      headRotX += 0.24 * poke;
    }
    if (!airborne && cuddleBlend > 0.01 && bellyBlend < 0.2) {
      bodyPosY = Math.max(-0.008, lerpScalar(bodyPosY, -0.008, cuddleBlend));
      headRotY = lerpScalar(headRotY, 0.32, cuddleBlend);
    }
    if (!airborne && bellyBlend < 0.01) {
      bodyPosY = Math.max(-0.008, bodyPosY);
    }

    if (snap.vocal_active && !snap.is_sleeping && posture !== 'peck') {
      beakOpenAngle = Math.max(
        beakOpenAngle,
        0.22 + 0.28 * Math.abs(Math.sin(elapsedSec * 2 * Math.PI * 6.5)),
      );
      headRotX -= 0.18;
    }

    const rawAvianBones: Readonly<Record<string, BoneTransform>> = {
      Root: { posY: altitudeY, rotZ: rootRotZ },
      Body: { posY: bodyPosY, rotX: bodyRotX },
      Head: { rotX: headRotX, rotY: headRotY },
      Beak: { rotX: beakOpenAngle },
      Wing_L: { rotZ: wingFlapAngle },
      Wing_R: { rotZ: -wingFlapAngle },
      Tail: { rotX: tailRotX },
    };

    const avianEyesClosed = snap.is_sleeping ? 1 : cuddleBlend * 0.7;

    return {
      rigType: 'avian',
      altitudeY,
      posture,
      wingFlapAngle: hasPrev ? lerpScalar(prevPose!.wingFlapAngle, wingFlapAngle, boneAlpha) : wingFlapAngle,
      beakOpenAngle: hasPrev ? lerpScalar(prevPose!.beakOpenAngle, beakOpenAngle, boneAlpha) : beakOpenAngle,
      bones: hasPrev ? blendBones(prevPose!.bones, rawAvianBones, boneAlpha) : rawAvianBones,
      eyesClosed: hasPrev ? lerpScalar(prevPose!.eyesClosed ?? 0, avianEyesClosed, boneAlpha) : avianEyesClosed,
      blends: { belly: bellyBlend, cuddle: cuddleBlend, nudge: nudgeBlend, stride: 0 },
    };
  }

  // A quadruped: what it is doing. Its joints are the motion layer's.
  const altitudeY = clamp(minY, minY, maxY);
  const posture: SpeciesPosture = snap.is_sleeping
    ? 'sleep'
    : snap.is_darting
      ? 'dart'
      : snap.sez_active
        ? 'eat'
        : snap.speed > 0.08
          ? 'walk'
          : 'idle';
  const walkDamp = bellyBlend > 0.15 ? clamp(1 - (bellyBlend - 0.15) / 0.35, 0, 1) : 1;
  const targetStrideAmp = posture === 'walk' || posture === 'dart' ? 0.42 * walkDamp : 0;
  const strideAmp = prevBlends ? lerpScalar(prevBlends.stride, targetStrideAmp, expAlpha(safeDt, 10.0)) : targetStrideAmp;
  const quadEyesClosed = snap.is_sleeping ? 1 : 0;

  return {
    rigType: 'quadruped',
    altitudeY,
    posture,
    wingFlapAngle: 0,
    beakOpenAngle: snap.vocal_active ? 0.25 : 0,
    bones: {},
    eyesClosed: hasPrev ? lerpScalar(prevPose!.eyesClosed ?? 0, quadEyesClosed, boneAlpha) : quadEyesClosed,
    blends: { belly: bellyBlend, cuddle: cuddleBlend, nudge: nudgeBlend, stride: strideAmp },
  };
}
