/**
 * What a four-legged pet's body does, frame by frame, from the connectome's snapshot.
 *
 * Six motions, blended by weight as one gives way to the next:
 *   idle     breathing
 *   locomote a walk that quickens into a run with `speed`
 *   sleep    curled up, eyes shut, breathing slowly            (`is_sleeping`)
 *   stretch  the stretch after waking                           (`wake_stretch_remaining > 0`)
 *   eat      nodding into the bowl with the SEZ rhythm          (`sez_active`, `sez_osc`)
 *   stalk    the body low over a toy, or a bow in a rush of joy (`lc10a > 0.6`, or `pam` leaping)
 *
 * Over them, three layers straight from the circuits: the head turns to where the EPG ring points (so it swings
 * between owner and pad once a second while `gaze_alert_target` is set), the tail swings with `cpg_wave`, and the
 * stride is the motion layer's own rhythm, set by the species' gait.
 *
 * It writes a {@link PetPose}; `petRig.ts` puts that on whatever the pet is modelled as.
 */
import { createPose, resetPose, type PetClipRole, type PetPose, type PetRigAdapter } from './petRig';
import type { PetGait } from './speciesRegistry';

export const PET_MOTIONS = ['idle', 'locomote', 'sleep', 'stretch', 'eat', 'stalk'] as const;
export type PetMotionState = (typeof PET_MOTIONS)[number];

/** The part of a `FlyPetSnapshot` the motion reads: a snapshot is one, and so is what stands in before the engine loads. */
export interface PetMotionSignals {
  speed: number;
  heading: number;
  epg_heading: number;
  bump_r?: number;
  is_sleeping: boolean;
  wake_stretch_remaining?: number;
  sez_active: boolean;
  sez_osc: number;
  lc10a: number;
  pam: number;
  cpg_wave: number;
  gaze_alert_target?: string;
  vocal_active: boolean;
  arousal?: number;
  is_darting?: boolean;
  /** Affection blend weights (`0..1`): `belly_up` lies the pet down (its walk damped out), `cuddle` lowers it into a crouch. */
  belly_blend?: number;
  cuddle_blend?: number;
  /** v4.2 Orthogonal 4-channel emergent motor signals & genetic kinetics modifiers. */
  ch_locomotion?: number;
  ch_posture?: number;
  ch_head_vocal?: number;
  ch_style_amp?: number;
  motor_progress?: number;
  gene_chubbiness?: number;
  gene_vigor?: number;
}

/**
 * Additive 4-channel transform delta applied directly to procedural models (avian/aquatic/feline)
 * and folded into `PetPose` for rigged GLB / procedural quadrupeds.
 */
export interface EmergentChannelDelta {
  offsetX: number;
  offsetY: number;
  offsetZ: number;
  bodyPitch: number;
  bodyYaw: number;
  bodyRoll: number;
  headPitch: number;
  headRoll: number;
  forePlant: number;
  hindPlant: number;
  earSpread: number;
  tailPitch: number;
  squashY: number;
  pawFlutter: number;
}

/**
 * Compute pure additive 4-channel kinematics (`ch_locomotion`, `ch_posture`, `ch_head_vocal`,
 * `ch_style_amp`, `motor_progress`) modulated by genetic kinetics:
 * - Higher `chubbiness` amplifies landing jelly squash and lateral waddle roll.
 * - Higher `vigor` speeds spin/hop/shake cadence and sharpens spring amplitude.
 */
export function computeEmergentChannelDelta(
  signals: Pick<
    PetMotionSignals,
    | 'is_sleeping'
    | 'sez_active'
    | 'wake_stretch_remaining'
    | 'ch_locomotion'
    | 'ch_posture'
    | 'ch_head_vocal'
    | 'ch_style_amp'
    | 'motor_progress'
    | 'gene_chubbiness'
    | 'gene_vigor'
  >,
): EmergentChannelDelta {
  const out: EmergentChannelDelta = {
    offsetX: 0,
    offsetY: 0,
    offsetZ: 0,
    bodyPitch: 0,
    bodyYaw: 0,
    bodyRoll: 0,
    headPitch: 0,
    headRoll: 0,
    forePlant: 0,
    hindPlant: 0,
    earSpread: 0,
    tailPitch: 0,
    squashY: 1,
    pawFlutter: 0,
  };
  if (signals.is_sleeping || signals.sez_active || (signals.wake_stretch_remaining ?? 0) > 0) {
    return out;
  }
  const loco = signals.ch_locomotion ?? 0;
  const post = signals.ch_posture ?? 0;
  const head = signals.ch_head_vocal ?? 0;
  const progress = clamp(signals.motor_progress ?? 0, 0, 1);
  if ((loco === 0 && post === 0 && head === 0) || progress <= 0.001) {
    return out;
  }

  const amp = clamp(signals.ch_style_amp ?? 1.0, 0.55, 1.55);
  const chub = clamp(signals.gene_chubbiness ?? 0.5, 0.05, 0.98);
  const vig = clamp(signals.gene_vigor ?? 0.5, 0.05, 0.98);
  const env = Math.sin(progress * Math.PI);
  const tempo = 0.72 + vig * 0.68;
  const jellyGain = 0.55 + chub * 0.95;
  const waddleRoll = (0.04 + chub * 0.14) * env;

  // Channel 1: Locomotion (0:Idle, 1:Hop, 2:SpinCw, 3:SpinCcw, 4:DashFwd, 5:Backstep, 6:SideShuffle)
  switch (loco) {
    case 1: {
      const hops = vig >= 0.62 ? 2 : 1;
      const phase = progress * Math.PI * hops;
      const arc = Math.abs(Math.sin(phase));
      out.offsetY += 0.24 * amp * arc;
      const landing = Math.pow(1 - arc, 2) * env;
      out.squashY *= 1 + 0.13 * amp * arc - 0.16 * jellyGain * landing;
      out.bodyRoll += waddleRoll * 0.65 * Math.cos(phase);
      out.earSpread += 0.28 * arc;
      break;
    }
    case 2:
    case 3: {
      const dir = loco === 2 ? -1 : 1;
      const spinProgress = clamp(progress * (0.85 + 0.35 * vig), 0, 1);
      const smoothSpin = spinProgress * spinProgress * (3 - 2 * spinProgress);
      out.bodyYaw += dir * smoothSpin * TAU;
      out.offsetY += 0.06 * amp * env;
      out.bodyRoll += dir * waddleRoll * 0.85;
      out.squashY *= 1 + 0.06 * amp * env - 0.06 * jellyGain * (1 - env) * env;
      break;
    }
    case 4: {
      const lunge = Math.sin(progress * Math.PI);
      out.offsetZ += 0.22 * amp * lunge;
      out.bodyPitch += 0.14 * env;
      out.squashY *= 1 + 0.08 * amp * lunge;
      break;
    }
    case 5: {
      const step = Math.sin(progress * Math.PI);
      out.offsetZ -= 0.18 * amp * step;
      out.offsetY += 0.05 * amp * Math.abs(Math.sin(progress * Math.PI * 2));
      out.bodyPitch -= 0.1 * env;
      out.squashY *= 1 - 0.1 * jellyGain * (1 - step) * env;
      break;
    }
    case 6: {
      const wave = Math.sin(progress * TAU * tempo);
      out.offsetX += 0.16 * amp * wave * env;
      out.offsetY += 0.04 * amp * Math.abs(wave) * env;
      out.bodyRoll += waddleRoll * 1.35 * Math.cos(progress * TAU * tempo);
      out.squashY *= 1 - 0.07 * jellyGain * Math.abs(Math.cos(progress * TAU * tempo)) * env;
      break;
    }
    default:
      break;
  }

  // Channel 2: Posture (0:Neutral, 1:Sit, 2:Crouch, 3:BellyUp, 4:Stretch, 5:StandTall)
  switch (post) {
    case 1: {
      out.hindPlant += 1.02 * env;
      out.forePlant -= 0.1 * env;
      out.bodyPitch -= 0.26 * env;
      out.squashY *= 1 - 0.05 * jellyGain * env;
      break;
    }
    case 2: {
      out.forePlant += 0.85 * env;
      out.hindPlant += 0.72 * env;
      out.squashY *= 1 - 0.09 * jellyGain * env;
      break;
    }
    case 3: {
      out.forePlant += 1.12 * env;
      out.hindPlant += 1.12 * env;
      out.bodyRoll += (0.28 + 0.18 * chub) * Math.sin(progress * TAU * tempo) * env;
      out.pawFlutter = env;
      out.squashY *= 1 - 0.06 * jellyGain * env;
      break;
    }
    case 4: {
      out.forePlant += 1.02 * env;
      out.headPitch -= 0.32 * env;
      out.tailPitch += 0.42 * env;
      out.squashY *= 1 + 0.06 * env;
      break;
    }
    case 5: {
      out.hindPlant += 0.52 * env;
      out.bodyPitch -= 0.56 * env;
      out.offsetY += 0.1 * amp * env;
      out.squashY *= 1 + 0.11 * amp * env;
      break;
    }
    default:
      break;
  }

  // Channel 3: Head/Vocal (0:Focus, 1:HeadTilt, 2:HeadNod, 3:ShakeBody, 4:VocalChirp, 5:NudgeProp)
  switch (head) {
    case 1: {
      out.headRoll += 0.46 * amp * env;
      out.earSpread += 0.28 * env;
      break;
    }
    case 2: {
      out.headPitch += 0.30 * amp * Math.sin(progress * Math.PI * 4 * tempo) * env;
      break;
    }
    case 3: {
      const shakePhase = progress * Math.PI * 8 * tempo;
      out.bodyRoll += (0.18 + 0.14 * chub) * Math.sin(shakePhase) * env;
      out.headRoll -= 0.26 * Math.sin(shakePhase + 0.55) * env;
      out.earSpread += 0.45 * env;
      break;
    }
    case 4: {
      out.headPitch -= 0.26 * amp * env;
      out.offsetY += 0.05 * amp * Math.abs(Math.sin(progress * Math.PI * 3));
      out.squashY *= 1 + 0.06 * amp * Math.abs(Math.sin(progress * Math.PI * 3));
      break;
    }
    case 5: {
      out.offsetZ += 0.12 * amp * Math.sin(progress * Math.PI * 2) * env;
      out.headPitch += 0.18 * env;
      break;
    }
    default:
      break;
  }

  out.offsetY = clamp(out.offsetY, 0, 0.28);
  out.squashY = clamp(out.squashY, 0.74, 1.30);
  return out;
}

export interface PetMotionOptions {
  /**
   * Which way the engine's plane lies in the scene: -1 where its +y is the scene's +z (the island, seen from above its
   * turns run the other way), +1 where it is the scene's -z.
   */
  turnSign?: 1 | -1;
  /** The model walks, or lies asleep, by a clip of its own: the pose then leaves its legs, or its lying down, to it. */
  gaitByClip?: boolean;
  sleepByClip?: boolean;
  /** A hop on top of everything, as a share of the pet's height (a pet that was just fed). */
  hop?: number;
  /**
   * The speeds, in the engine's metres a second, at which the model's walk and run played at 1x keep its planted paws
   * still. With them a clip is played at the pace the pet is going; without, at a pace guessed from its speed.
   */
  strides?: { walk: number; run: number } | null;
}

/** A moving toy excites LC10a past this: the hunt is on. */
export const STALK_LC10A = 0.6;
/** PAM leaping this far over its recent level is a rush of joy. */
export const PAM_SURGE = 0.12;
/** How long a rush of joy is acted out, in seconds. */
export const SURGE_HOLD = 0.9;
/** Slower than this the pet stands; faster than the second it runs. */
export const WALK_SPEED = 0.08;
export const RUN_SPEED = 1.0;
/** How slowly and how fast a walk or a run is played to keep the paws with the ground. A walk asked for more runs. */
export const CLIP_RATE_MIN = 0.7;
export const CLIP_RATE_MAX = 2.3;
export const WALK_RATE_MAX = 1.7;
/** How far the head turns from the body's heading, in radians. */
export const HEAD_YAW_MAX = 1.2;
/** The engine's `WAKE_STRETCH_SECONDS`. */
export const STRETCH_SECONDS = 1.8;

const TAU = Math.PI * 2;
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));
const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));
/** Moves `from` toward `to`, covering about two thirds of the way in `seconds`. */
const ease = (from: number, to: number, dt: number, seconds: number) => from + (to - from) * (1 - Math.exp(-dt / seconds));
const ramp = (low: number, high: number, value: number) => {
  const t = clamp((value - low) / (high - low), 0, 1);
  return t * t * (3 - 2 * t);
};
/** Rises over `[a, b]`, holds, and falls over `[c, d]`. */
const bell = (value: number, a: number, b: number, c: number, d: number) => ramp(a, b, value) * (1 - ramp(c, d, value));

export class PetMotion {
  /** The motion the snapshot asks for now, and how much of each is in the pose (they sum to 1). */
  state: PetMotionState = 'idle';
  readonly weights: Record<PetMotionState, number> = { idle: 1, locomote: 0, sleep: 0, stretch: 0, eat: 0, stalk: 0 };
  /** The clip a model with clips should be playing, and how fast. */
  clip: PetClipRole = 'idle';
  clipRate = 1;
  /** How much of a stride the legs are taking (0 standing … 1), and where in it they are. */
  stride = 0;
  phase = 0;

  private readonly out = createPose();
  /** Each motion's weight on its way to the one in the pose: eased twice, so a motion starts and ends gently. */
  private readonly rising: Record<PetMotionState, number> = { idle: 1, locomote: 0, sleep: 0, stretch: 0, eat: 0, stalk: 0 };
  private readonly held: Record<PetMotionState, number> = { idle: 1, locomote: 0, sleep: 0, stretch: 0, eat: 0, stalk: 0 };
  private chew = 0;
  private time = 0;
  private pamLevel = 0;
  private primed = false;
  private surge = 0;
  private hunt = 0;
  private gaze = 0;
  private wag = 0;
  private voice = 0;
  private side = 1;
  private blink = 0;
  private blinkIn = 2.4;
  private seed: number;

  constructor(
    readonly gait: PetGait,
    seed = 1,
  ) {
    this.seed = seed >>> 0 || 1;
    this.side = this.random() < 0.5 ? -1 : 1;
  }

  private random(): number {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }

  update(dtSeconds: number, signals: PetMotionSignals, options: PetMotionOptions = {}): PetPose {
    const dt = clamp(dtSeconds, 0, 0.1);
    const gait = this.gait;
    const turnSign = options.turnSign ?? -1;
    this.time += dt;
    const t = this.time;
    const speed = Math.max(0, signals.speed);
    const stretching = (signals.wake_stretch_remaining ?? 0) > 0;

    // A rush of joy: PAM well over where it has lately been (a treat, a toy caught, a walk granted).
    if (!this.primed) {
      this.pamLevel = signals.pam;
      this.primed = true;
    }
    const leap = signals.pam - this.pamLevel;
    this.pamLevel = ease(this.pamLevel, signals.pam, dt, 1.2);
    if (leap > PAM_SURGE && !signals.sez_active && !signals.is_sleeping && !stretching) this.surge = SURGE_HOLD;
    else this.surge = Math.max(0, this.surge - dt);

    // Which motion: the first that holds, each with a little slack so a value on the line does not flicker.
    const moving = speed > (this.state === 'locomote' ? WALK_SPEED * 0.6 : WALK_SPEED);
    const hunting = signals.lc10a > (this.state === 'stalk' ? STALK_LC10A * 0.75 : STALK_LC10A);
    const was = this.state;
    const next: PetMotionState = signals.is_sleeping
      ? 'sleep'
      : stretching
        ? 'stretch'
        : signals.sez_active
          ? 'eat'
          : hunting || this.surge > 0
            ? 'stalk'
            : moving
              ? 'locomote'
              : 'idle';
    this.state = next;
    if (next === 'sleep' && was !== 'sleep') this.side = this.random() < 0.5 ? -1 : 1;

    const w = this.weights;
    let total = 0;
    const held: Record<PetMotionState, number> = this.held;
    for (const name of PET_MOTIONS) {
      this.rising[name] = ease(this.rising[name], name === next ? 1 : 0, dt, name === next ? 0.07 : 0.1);
      held[name] = ease(held[name], this.rising[name], dt, 0.07);
      total += held[name];
    }
    for (const name of PET_MOTIONS) w[name] = total > 0 ? held[name] / total : name === next ? 1 : 0;

    // The stride: how much of one the legs take, how fast it turns over, and how much of it is a run.
    const bellyBlend = clamp(signals.belly_blend ?? 0, 0, 1);
    const cuddleBlend = clamp(signals.cuddle_blend ?? 0, 0, 1);
    const bellyWalkDamp = bellyBlend > 0.15 ? clamp(1 - (bellyBlend - 0.15) / 0.35, 0, 1) : 1;
    this.stride = ease(this.stride, ramp(0.04, 0.35, speed) * bellyWalkDamp, dt, 0.12);
    // The run takes over where the walk would have to be played too fast to keep up.
    const strides = options.strides ?? null;
    const runFrom = strides ? Math.min(RUN_SPEED, strides.walk * WALK_RATE_MAX) : RUN_SPEED;
    const run = ramp(runFrom * 0.85, runFrom * 1.4, speed);
    if (this.stride > 0.01) this.phase = (this.phase + dt * TAU * gait.cadence * (0.55 + 0.75 * speed)) % TAU;
    const striding = this.stride * Math.max(0, 1 - w.sleep - w.stretch - w.eat) * bellyWalkDamp;

    const pose = resetPose(this.out);
    const awake = 1 - w.sleep;

    // Gentle leg-fold crouch during cuddle (lowers torso cleanly via petRig without squashing head or clipping floor)
    if (cuddleBlend > 0.005 && w.sleep < 0.85) {
      const ck = cuddleBlend * (1 - w.sleep);
      pose.forePlant += ck * 0.58;
      pose.hindPlant += ck * 0.58;
      pose.headPitch += ck * 0.12;
    }

    // Asking for a belly rub (`belly_up`): it lies down, by its clip where it has one and by its planted legs where it
    // has none, and never turns over. It stays awake: the head up, the body rocking a little, the tail going.
    const lying = bellyBlend * (1 - w.sleep);
    if (lying > 0.005) {
      if (!options.sleepByClip) {
        pose.forePlant += lying * 1.38;
        pose.hindPlant += lying * 1.38;
      }
      pose.bodyRoll += lying * 0.1 * Math.sin(t * 5.2);
      pose.headPitch -= lying * 0.1;
      pose.headRoll += lying * 0.16 * Math.sin(t * 2.6);
      pose.tailYaw += lying * 0.35 * Math.sin(t * 9.0);
    }

    // Breath: quiet awake, slow and deep asleep.
    pose.breath = awake * 0.012 * Math.sin(t * TAU * 0.34) + w.sleep * 0.026 * Math.sin(t * TAU * 0.2);

    if (w.sleep > 0.001) {
      const k = w.sleep;
      if (!options.sleepByClip) {
        pose.forePlant += k * 1.38;
        pose.hindPlant += k * 1.38;
      }
      // Curled: head down and round to one side, the tail brought round after it.
      pose.headPitch += k * (options.sleepByClip ? 0.16 : 0.5);
      pose.headYaw += k * this.side * 0.5;
      pose.headRoll += k * this.side * 0.12;
      pose.tailYaw += k * this.side * 1.0;
      pose.tailPitch -= k * 0.55;
      pose.earBack += k * 0.3;
      pose.earSpread += k * 0.3;
      pose.eyesClosed = Math.max(pose.eyesClosed, k);
    }

    if (w.stretch > 0.001) {
      const k = w.stretch;
      const through = 1 - clamp((signals.wake_stretch_remaining ?? 0) / STRETCH_SECONDS, 0, 1);
      // First the fore legs reach out and the chest goes down, rump up; then the body draws forward over them and
      // the hind legs trail out behind; a small shake ends it.
      const bow = bell(through, 0, 0.2, 0.42, 0.66);
      const trail = bell(through, 0.52, 0.7, 0.84, 0.97);
      pose.forePlant += k * (1.15 * bow - 0.25 * trail);
      pose.hindPlant -= k * 0.85 * trail;
      pose.headPitch += k * (-0.45 * bow + 0.1 * trail);
      pose.tailPitch += k * (0.5 * bow + 0.15 * trail);
      pose.earBack += k * 0.35 * bow;
      pose.eyesClosed = Math.max(pose.eyesClosed, k * 0.85 * (1 - ramp(0.1, 0.5, through)));
      pose.bodyRoll += k * 0.05 * Math.sin(through * TAU * 3) * ramp(0.86, 0.95, through);
    }

    // The oscillator stops dead when the pet leaves the bowl: the nod is let down over a few frames instead.
    this.chew = ease(this.chew, signals.sez_active ? signals.sez_osc : 0, dt, 0.03);
    if (w.eat > 0.001) {
      const k = w.eat;
      // Chest down to the bowl, the head nodding with the SEZ rhythm.
      pose.forePlant += k * 0.8;
      pose.headPitch += k * (0.42 + 0.2 * this.chew);
      pose.bodyPitch += k * 0.014 * this.chew;
      pose.earBack += k * 0.12;
      pose.tailPitch += k * 0.1;
    }

    this.hunt = ease(this.hunt, next === 'stalk' ? Math.max(ramp(STALK_LC10A * 0.75, 1.3, signals.lc10a) * 0.6 + 0.4, this.surge > 0 ? 1 : 0) : 0, dt, 0.15);
    if (w.stalk > 0.001) {
      const k = w.stalk * Math.max(0.4, this.hunt);
      // At a run less of it is kept: the legs are busy.
      const held = 1 - 0.6 * this.stride;
      if (gait.stalk === 'bow') {
        pose.forePlant += k * 1.1 * held;
        pose.hindPlant += k * 0.3 * (1 - held);
        pose.headPitch -= k * 0.42 * held;
        pose.tailPitch += k * 0.55;
        pose.bodyYaw += k * 0.07 * held * Math.sin(t * TAU * 3.1);
        pose.earBack -= k * 0.1;
      } else {
        pose.forePlant += k * 0.95 * (0.55 + 0.45 * held);
        pose.hindPlant += k * 0.95 * (0.55 + 0.45 * held);
        pose.headPitch += k * 0.06;
        pose.tailPitch -= k * 0.5;
        pose.tailYaw += k * 0.18 * Math.sin(t * TAU * 1.7);
        // The wriggle before a pounce.
        pose.bodyYaw += k * 0.09 * (1 - this.stride) * Math.sin(t * TAU * 5.5);
        pose.earBack += k * 0.25;
      }
    }

    if (striding > 0.001 && !options.gaitByClip) {
      const reach = gait.stride * (0.55 + 0.45 * Math.min(1, speed)) * (1 + 0.3 * run);
      const phase = this.phase;
      if (gait.style === 'hop') {
        // Both hind legs push off together: the first half of the stride is in the air, the second gathered on the ground.
        const beat = Math.sin(phase);
        const air = Math.max(0, beat);
        const ground = Math.max(0, -beat);
        pose.lift += striding * gait.bounce * (0.7 + 0.5 * run) * air ** 0.85;
        pose.bodyPitch -= striding * 0.2 * Math.cos(phase) * (beat > 0 ? 1 : 0.35);
        const foreSwing = striding * reach * (0.75 * air - 0.15 * ground);
        const hindSwing = striding * reach * (0.55 * ground - 1.0 * air);
        pose.legs[0] += foreSwing;
        pose.legs[1] += foreSwing;
        pose.legs[2] += hindSwing;
        pose.legs[3] += hindSwing;
        pose.forePlant += striding * 0.35 * ground;
        pose.hindPlant += striding * 0.55 * ground;
        pose.earBack += striding * 0.3 * air;
      } else {
        // Diagonal legs together; a prowl sets the hind feet down a quarter stride after the fore.
        const foreBeat = Math.sin(phase);
        const hindBeat = Math.sin(phase + (gait.style === 'prowl' ? Math.PI / 2 : 0));
        pose.legs[0] += striding * reach * foreBeat;
        pose.legs[1] -= striding * reach * foreBeat;
        pose.legs[2] -= striding * reach * hindBeat;
        pose.legs[3] += striding * reach * hindBeat;
        pose.lift += striding * gait.bounce * (1 + 0.8 * run) * Math.abs(foreBeat);
        pose.bodyRoll += striding * 0.03 * foreBeat;
        pose.bodyYaw += striding * (gait.style === 'prowl' ? 0.06 : 0.03) * Math.cos(phase);
        pose.headPitch += striding * 0.03 * Math.sin(phase * 2);
        pose.earSpread += striding * 0.22 * Math.abs(foreBeat);
      }
      pose.bodyPitch += striding * 0.05 * run;
      pose.earBack += striding * 0.3 * run;
    }

    // EPG ring -> head: it looks where the ring points, as far as its neck turns. During a need alert the ring is
    // driven between owner and pad at 1 Hz, and the head goes with it.
    const alert = !!signals.gaze_alert_target && signals.gaze_alert_target !== 'none';
    const formed = signals.bump_r === undefined ? 1 : ramp(0.15, 0.45, signals.bump_r);
    const sought = clamp(turnSign * wrap(signals.epg_heading - signals.heading) * formed, -HEAD_YAW_MAX, HEAD_YAW_MAX);
    this.gaze = ease(this.gaze, sought, dt, alert ? 0.05 : 0.11);
    const looking = awake * (1 - 0.65 * w.eat) * (1 - 0.5 * w.stretch);
    pose.headYaw = clamp(pose.headYaw + this.gaze * looking, -HEAD_YAW_MAX, HEAD_YAW_MAX);
    if (alert) {
      pose.headPitch -= 0.1 * looking;
      pose.earBack -= 0.12 * looking;
    }

    // CPG wave -> tail.
    this.wag = ease(this.wag, clamp(gait.tailSwing * signals.cpg_wave, -1, 1), dt, 0.025);
    pose.tailYaw += this.wag * (1 - 0.7 * w.sleep);
    pose.tailPitch += awake * (gait.tailCarry + 0.35 * ((signals.arousal ?? 0.4) - 0.3));

    // Calling out: the head thrown up, a small hop.
    this.voice = ease(this.voice, signals.vocal_active && !signals.is_sleeping ? 1 : 0, dt, 0.1);
    if (this.voice > 0.01) {
      pose.headPitch -= this.voice * (0.2 + 0.08 * Math.sin(t * TAU * 4.5));
      pose.lift += this.voice * 0.09 * Math.abs(Math.sin(t * 10));
    }
    pose.lift += options.hop ?? 0;

    // v4.2 4-Channel Orthogonal Emergent Kinetics (additive over base locomotion/gaze/tail;
    // preserve species running gait lift/stance while sprinting)
    const chDelta = computeEmergentChannelDelta(signals);
    const gaitPreserve = 1 - ramp(0.35, 0.75, speed);
    pose.offsetX = (pose.offsetX ?? 0) + chDelta.offsetX * gaitPreserve;
    pose.offsetY = (pose.offsetY ?? 0) + chDelta.offsetY * gaitPreserve;
    pose.offsetZ = (pose.offsetZ ?? 0) + chDelta.offsetZ * gaitPreserve;
    pose.bodyPitch += chDelta.bodyPitch * gaitPreserve;
    pose.bodyYaw += chDelta.bodyYaw * gaitPreserve;
    pose.bodyRoll += chDelta.bodyRoll * gaitPreserve;
    pose.headPitch += chDelta.headPitch;
    pose.headRoll += chDelta.headRoll;
    pose.forePlant += chDelta.forePlant * gaitPreserve;
    pose.hindPlant += chDelta.hindPlant * gaitPreserve;
    pose.earSpread += chDelta.earSpread;
    pose.tailPitch += chDelta.tailPitch;
    pose.squashY = (pose.squashY ?? 1) * (1 + (chDelta.squashY - 1) * gaitPreserve);
    if (chDelta.pawFlutter > 0.05 && gaitPreserve > 0.2) {
      const pf = Math.sin(t * 12.0) * 0.36 * chDelta.pawFlutter * gaitPreserve;
      pose.legs[0] += pf;
      pose.legs[1] -= pf;
      pose.legs[2] -= pf * 0.7;
      pose.legs[3] += pf * 0.7;
    }

    // A blink now and then.
    this.blinkIn -= dt;
    if (this.blinkIn <= 0) {
      this.blink = 0.15;
      this.blinkIn = 2.2 + 3.2 * this.random();
    }
    if (this.blink > 0) {
      this.blink = Math.max(0, this.blink - dt);
      pose.eyesClosed = Math.max(pose.eyesClosed, Math.sin((this.blink / 0.15) * Math.PI));
    }

    // The clip a model with clips plays under the pose.
    const walking = moving && (next === 'locomote' || next === 'stalk');
    const down = next === 'sleep' || (bellyBlend > 0.3 && next !== 'stretch' && next !== 'eat');
    this.clip = down ? 'sleep' : next === 'stretch' || next === 'eat' ? 'idle' : alert || this.voice > 0.5 ? 'vocal' : walking ? (run > 0.5 ? 'run' : 'walk') : 'idle';
    if (strides && (this.clip === 'walk' || this.clip === 'run')) {
      // As fast as the ground goes by under it.
      this.clipRate = clamp(speed / Math.max(0.05, strides[this.clip]), CLIP_RATE_MIN, CLIP_RATE_MAX);
    } else {
      this.clipRate = this.clip === 'walk' ? 0.85 + speed * 0.65 : this.clip === 'run' ? 0.6 + speed * 0.4 : 1;
      if (signals.is_darting && walking) this.clipRate *= 1.3;
    }

    return pose;
  }
}

/** One frame of a pet: the motion for this snapshot, the clip under it, and the pose put on the rig. */
export function drivePetRig(
  rig: PetRigAdapter,
  motion: PetMotion,
  dt: number,
  signals: PetMotionSignals,
  options: PetMotionOptions & {
    /** The scene's units to one of the engine's metres: 1 where the pet is drawn at the engine's own scale. */
    ground?: number;
  } = {},
): PetPose {
  const ground = options.ground ?? 1;
  const pose = motion.update(dt, signals, {
    ...options,
    gaitByClip: options.gaitByClip ?? (rig.hasClip('walk') || rig.hasClip('run')),
    sleepByClip: options.sleepByClip ?? rig.hasClip('sleep'),
    strides: options.strides ?? (rig.strides && rig.hasClip('walk') && rig.hasClip('run') ? { walk: rig.strides.walk / ground, run: rig.strides.run / ground } : null),
  });
  const role = motion.clip === 'run' && !rig.hasClip('run') ? 'walk' : motion.clip;
  rig.play(role, role === 'walk' && motion.clip === 'run' ? 0.85 + Math.max(0, signals.speed) * 0.65 : motion.clipRate);
  rig.pose(pose, dt);
  return pose;
}
