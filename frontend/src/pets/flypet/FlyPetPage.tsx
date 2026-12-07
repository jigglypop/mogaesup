import './flypet.css';

import { lazy, Suspense, useCallback, useEffect, useRef, useState, type FormEvent } from 'react';

import { BrainOverlay } from './BrainOverlay';
import MESHY_BREEDS from '../breeds.json';
import {
  buildBrocaInput,
  extractWordTokens,
  hashWord,
  translateSpeech,
  type DialogueTurn,
  type LanguageMode,
} from './brocaTranslator';
import {
  ACTION,
  BEHAVIOR_LABEL,
  clearPetState,
  compressDialogueOverflow,
  createFlyPet,
  DEMO_USERS,
  ensureFlyPetWasm,
  FlyPet,
  formatMotorComboKo,
  MAX_DIALOGUE_UTTERANCES,
  PRIMARCH_PRESETS,
  readConnectomeInfo,
  readPetPhenotype,
  savePetState,
  WTA_SLOT_LABELS,
  type ActionCode,
  type BreedResult,
  type ClickerResult,
  type FlyPetConnectomeInfo,
  type FlyPetPreset,
  type FlyPetSnapshot,
  type PetPhenotype,
  type PrimarchId,
} from './flypetClient';
import {
  getSpecies,
  SPECIES_LIST,
  type SpeciesDefinition,
} from './speciesRegistry';
import {
  computeSpeciesPose,
  type SpeciesPose,
} from './speciesRig';

/** The 3D view of the pet, as the island draws it: loaded once the room is up. */
const FlyPet3DView = lazy(() => import('./FlyPet3DView'));

/** The model each species is first drawn from (a breed of that species in `breeds.json`), and each Primarch founder's. */
const DEFAULT_MESHY_FOR_SPECIES: Readonly<Record<FlyPetPreset, string>> = {
  dog: 'shiba-inu',
  cat: 'cheese-tabby',
  bird: 'sparrow',
};

const PRIMARCH_MESHY_SLUG: Readonly<Record<PrimarchId, string>> = {
  0: 'shiba-inu',    // 태양 (Solar): 크림/골드 쫑긋 귀
  1: 'bichon-frise', // 달빛 (Luna): 통통 복슬 구름 인형
  2: 'bulldog',      // 대지 (Terra): 민트 공룡 후드, 느긋한 체형
  3: 'papillon',     // 에테르 (Aether): 큰 나비 귀, 경쾌한 실루엣
};

function meshyModelUrl(slug: string | null): string | null {
  if (!slug) return null;
  const hit = MESHY_BREEDS.find((b) => b.slug === slug);
  return hit ? hit.model : null;
}

/** Pick a matching newly-remade Meshy AI silhouette for a bred Gen 2+ descendant based on its expressed ear_droop & chubbiness. */
function pickMeshySlugForChild(pheno: PetPhenotype): string {
  const { ear_droop: droop, chubbiness: chub, ear_scale: ear } = pheno.morphology;
  const bucket =
    droop < 0.36
      ? chub > 0.62
        ? ['pomeranian', 'samoyed', 'french-bulldog']
        : ear > 0.68
          ? ['papillon', 'welsh-corgi', 'chihuahua']
          : ['shiba-inu', 'siberian-husky', 'welsh-corgi']
      : chub > 0.62
        ? ['bichon-frise', 'bulldog', 'pug', 'maltese']
        : ['golden-retriever', 'cocker-spaniel', 'dalmatian', 'poodle', 'dachshund'];
  return bucket[Math.abs(pheno.lineage_id) % bucket.length] ?? 'shiba-inu';
}

const WORLD_HALF_X = 3.8;
const WORLD_HALF_Y = 2.4;
const DOOR_POS = { x: 3.0, y: 0.0 };
const BOWL_POS = { x: -2.0, y: 1.5 };
const PAD_POS = { x: 2.5, y: -1.4 };

const POSTURE_LABEL: Readonly<Record<string, string>> = {
  fly: '비행 (이륙)',
  perch: '착지 (Perch)',
  sleep: '수면 (Sleep)',
  peck: '쪼기 (Peck)',
  dart: '급선회 (Dart)',
  walk: '이동',
  idle: '대기',
  eat: '섭식',
};

interface TimedPulse {
  action: ActionCode;
  strength: number;
  untilMs: number;
  x?: number;
  y?: number;
}

interface ToyPhysics {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  wiggleUntilMs: number;
  wigglePhase: number;
  wiggleCenterX: number;
  wiggleCenterY: number;
}

function worldToCanvas(wx: number, wy: number, w: number, h: number): [number, number] {
  const sx = (wx + WORLD_HALF_X) / (2 * WORLD_HALF_X);
  const sy = (WORLD_HALF_Y - wy) / (2 * WORLD_HALF_Y);
  return [sx * w, sy * h];
}

function canvasToWorld(cx: number, cy: number, w: number, h: number): [number, number] {
  const wx = (cx / Math.max(1, w)) * (2 * WORLD_HALF_X) - WORLD_HALF_X;
  const wy = WORLD_HALF_Y - (cy / Math.max(1, h)) * (2 * WORLD_HALF_Y);
  return [Math.max(-3.6, Math.min(3.6, wx)), Math.max(-2.2, Math.min(2.2, wy))];
}

function drawRoomAndPet(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  species: SpeciesDefinition,
  snap: FlyPetSnapshot,
  pose: SpeciesPose,
  ownerPos: { x: number; y: number },
  ownerAbsent: boolean,
  toyActive: boolean,
  trail: Array<[number, number]>,
  pulse: TimedPulse | null,
  speech: { text: string; mode: LanguageMode; untilMs: number } | null,
  nowMs: number,
  phenotype: PetPhenotype | null = null,
) {
  const isAvian = species.habitat.mode === 'air';
  const coatFill = phenotype?.morphology.coat_hex ?? species.bodyColor;
  const secondaryFill = phenotype?.morphology.secondary_hex ?? species.secondaryColor;
  const chubRatio = phenotype ? 0.84 + phenotype.morphology.chubbiness * 0.34 : 1;
  const tailRatio = phenotype ? 0.65 + phenotype.morphology.tail_len * 0.7 : 1;
  const foodSpot = BOWL_POS;
  ctx.clearRect(0, 0, w, h);

  ctx.fillStyle = isAvian ? '#f5f9ff' : '#f8f6fc';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = 'rgba(29, 24, 48, 0.06)';
  ctx.lineWidth = 1;
  for (let gx = -3; gx <= 3; gx++) {
    const [px] = worldToCanvas(gx, 0, w, h);
    ctx.beginPath();
    ctx.moveTo(px, 0);
    ctx.lineTo(px, h);
    ctx.stroke();
  }
  for (let gy = -2; gy <= 2; gy++) {
    const [, py] = worldToCanvas(0, gy, w, h);
    ctx.beginPath();
    ctx.moveTo(0, py);
    ctx.lineTo(w, py);
    ctx.stroke();
  }

  // Door & Pee-pad landmarks
  const [doorCx, doorCy] = worldToCanvas(DOOR_POS.x, DOOR_POS.y, w, h);
  const [padCx, padCy] = worldToCanvas(PAD_POS.x, PAD_POS.y, w, h);
  {
    ctx.fillStyle = ownerAbsent ? 'rgba(106, 77, 224, 0.16)' : 'rgba(29, 24, 48, 0.08)';
    ctx.strokeStyle = ownerAbsent ? '#6a4de0' : 'rgba(29, 24, 48, 0.25)';
    ctx.lineWidth = 2;
    ctx.fillRect(doorCx - 8, doorCy - 28, 16, 56);
    ctx.strokeRect(doorCx - 8, doorCy - 28, 16, 56);
    ctx.fillStyle = '#5d5675';
    ctx.font = '600 11px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('문', doorCx, doorCy + 42);

    const padAlert = snap.gaze_alert_target === 'door_pad';
    ctx.fillStyle = padAlert ? 'rgba(194, 58, 51, 0.18)' : 'rgba(125, 211, 252, 0.24)';
    ctx.strokeStyle = padAlert ? '#c23a33' : '#38bdf8';
    ctx.lineWidth = padAlert ? 2.2 : 1.5;
    ctx.fillRect(padCx - 20, padCy - 14, 40, 28);
    ctx.strokeRect(padCx - 20, padCy - 14, 40, 28);
    ctx.fillStyle = '#5d5675';
    ctx.fillText('배변패드', padCx, padCy + 28);
  }

  // Food bowl
  const [bowlCx, bowlCy] = worldToCanvas(foodSpot.x, foodSpot.y, w, h);
  ctx.beginPath();
  ctx.arc(bowlCx, bowlCy, 15, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(29, 24, 48, 0.06)';
  ctx.fill();
  if (snap.food_amount > 0.01) {
    ctx.beginPath();
    ctx.arc(bowlCx, bowlCy, 4 + snap.food_amount * 9, 0, Math.PI * 2);
    ctx.fillStyle = '#c97b36';
    ctx.fill();
  }
  ctx.beginPath();
  ctx.arc(bowlCx, bowlCy, 15, 0, Math.PI * 2);
  ctx.strokeStyle = snap.sez_active ? '#13764f' : '#ff7a59';
  ctx.lineWidth = snap.sez_active ? 2.4 : 1.5;
  ctx.stroke();
  ctx.fillStyle = '#5d5675';
  ctx.font = '600 11px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(
    `밥그릇 ${Math.round(snap.food_amount * 100)}%`,
    bowlCx,
    bowlCy + 28,
  );

  // Owner avatar + r_target dashed ring
  const [owCx, owCy] = worldToCanvas(ownerPos.x, ownerPos.y, w, h);
  if (!ownerAbsent) {
    const rTargetM = species.defaultParams.r_target;
    const pxPerM = w / (2 * WORLD_HALF_X);
    ctx.save();
    ctx.setLineDash([5, 5]);
    ctx.beginPath();
    ctx.arc(owCx, owCy, rTargetM * pxPerM, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(106, 77, 224, 0.26)';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.restore();

    ctx.beginPath();
    ctx.arc(owCx, owCy, 11, 0, Math.PI * 2);
    ctx.fillStyle = '#6a4de0';
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  // Active toy object (on floor or in pet mouth)
  if (toyActive || snap.holding_toy) {
    const [toyCx, toyCy] = worldToCanvas(snap.toy_x, snap.toy_y, w, h);
    ctx.beginPath();
    ctx.arc(toyCx, toyCy, 7.5, 0, Math.PI * 2);
    ctx.fillStyle = snap.holding_toy ? '#f59e0b' : '#ec4899';
    ctx.fill();
    ctx.strokeStyle = '#1d1830';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    if (!snap.holding_toy && snap.lc10a > 0.15) {
      ctx.beginPath();
      ctx.arc(toyCx, toyCy, 12 + Math.min(10, snap.lc10a * 5), 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(236, 72, 153, 0.45)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }

  if (pulse && nowMs < pulse.untilMs) {
    const [rx, ry] = worldToCanvas(pulse.x ?? ownerPos.x, pulse.y ?? ownerPos.y, w, h);
    const frac = 1 - (pulse.untilMs - nowMs) / 900;
    const rad = 14 + Math.max(0, frac) * 44;
    ctx.beginPath();
    ctx.arc(rx, ry, rad, 0, Math.PI * 2);
    ctx.strokeStyle =
      pulse.action === ACTION.STARTLE
        ? 'rgba(194, 58, 51, 0.65)'
        : pulse.action === ACTION.TREAT
          ? 'rgba(255, 122, 89, 0.7)'
          : 'rgba(19, 118, 79, 0.6)';
    ctx.lineWidth = 2.2;
    ctx.stroke();
  }

  if (trail.length > 1) {
    ctx.beginPath();
    for (let i = 0; i < trail.length; i++) {
      const pt = trail[i];
      if (!pt) continue;
      const [tx, ty] = worldToCanvas(pt[0], pt[1], w, h);
      if (i === 0) ctx.moveTo(tx, ty);
      else ctx.lineTo(tx, ty);
    }
    ctx.strokeStyle = 'rgba(106, 77, 224, 0.22)';
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  const [petGroundCx, petGroundCy] = worldToCanvas(snap.x, snap.y, w, h);
  const elevPx = isAvian ? Math.max(0, pose.altitudeY) * 20 : 0;
  const petCx = petGroundCx;
  const petCy = petGroundCy - elevPx;

  // Ground drop shadow for flying bird
  if (isAvian && elevPx > 1) {
    const shadowScale = Math.max(0.45, 1 - pose.altitudeY / 3.4);
    ctx.beginPath();
    ctx.ellipse(petGroundCx, petGroundCy + 6, 15 * shadowScale, 8 * shadowScale, 0, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(29, 24, 48, ${0.18 * shadowScale})`;
    ctx.fill();
  }

  // 1 Hz gaze alternation sightline during bladder alert
  if (snap.gaze_alert_target === 'owner' || snap.gaze_alert_target === 'door_pad') {
    const [gx, gy] = snap.gaze_alert_target === 'owner' ? [owCx, owCy] : [padCx, padCy];
    ctx.save();
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(petCx, petCy);
    ctx.lineTo(gx, gy);
    ctx.strokeStyle = 'rgba(194, 58, 51, 0.65)';
    ctx.lineWidth = 1.8;
    ctx.stroke();
    ctx.restore();
  }

  const epgScreenAng = -snap.epg_heading;
  ctx.save();
  ctx.translate(petCx, petCy);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.arc(0, 0, 38, epgScreenAng - 0.26, epgScreenAng + 0.26);
  ctx.closePath();
  ctx.fillStyle = snap.is_sleeping ? 'rgba(93, 86, 117, 0.08)' : 'rgba(106, 77, 224, 0.14)';
  ctx.fill();

  if (snap.purr_amp > 0.12) {
    ctx.beginPath();
    ctx.arc(0, 0, 24 + Math.abs(snap.purr_osc) * 14, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(19, 118, 79, 0.35)';
    ctx.lineWidth = 1.6;
    ctx.stroke();
  }

  ctx.rotate(-snap.heading);

  if (species.rigType === 'avian') {
    // Bird: Root -> Body -> Head/Beak, Wing_L, Wing_R, Tail
    const wingSpan = pose.posture === 'fly' ? 16 + Math.abs(Math.sin(pose.wingFlapAngle)) * 11 : 10;
    const peckShift = pose.posture === 'peck' ? 4 + Math.sin(nowMs * 0.03) * 3 : 0;

    // Tail fan
    ctx.beginPath();
    ctx.moveTo(-12, 0);
    ctx.lineTo(-12 - 12 * tailRatio, -6);
    ctx.lineTo(-12 - 12 * tailRatio, 6);
    ctx.closePath();
    ctx.fillStyle = secondaryFill;
    ctx.fill();

    // Wing_L & Wing_R
    ctx.fillStyle = secondaryFill;
    ctx.beginPath();
    ctx.ellipse(-1, -wingSpan, 7, pose.posture === 'fly' ? 13 : 5, -0.25, 0, Math.PI * 2);
    ctx.ellipse(-1, wingSpan, 7, pose.posture === 'fly' ? 13 : 5, 0.25, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#1d1830';
    ctx.lineWidth = 1.4;
    ctx.stroke();

    // Body + Head
    ctx.beginPath();
    ctx.ellipse(peckShift * 0.5, 0, 14, 10 * chubRatio, 0, 0, Math.PI * 2);
    ctx.fillStyle = coatFill;
    ctx.fill();
    ctx.strokeStyle = '#1d1830';
    ctx.lineWidth = 1.7;
    ctx.stroke();

    // Beak (opens during chirp / peck)
    const beakGap = pose.beakOpenAngle * 5;
    ctx.fillStyle = species.secondaryColor;
    ctx.beginPath();
    ctx.moveTo(12 + peckShift, -3.5 - beakGap * 0.4);
    ctx.lineTo(22 + peckShift, -beakGap * 0.5);
    ctx.lineTo(12 + peckShift, 0);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(12 + peckShift, 3.5 + beakGap * 0.4);
    ctx.lineTo(22 + peckShift, beakGap * 0.5);
    ctx.lineTo(12 + peckShift, 0);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#1d1830';
    if (snap.is_sleeping) {
      ctx.beginPath();
      ctx.moveTo(7, -4.5);
      ctx.lineTo(11, -4.5);
      ctx.moveTo(7, 4.5);
      ctx.lineTo(11, 4.5);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.arc(8.5 + peckShift, -4, 1.9, 0, Math.PI * 2);
      ctx.arc(8.5 + peckShift, 4, 1.9, 0, Math.PI * 2);
      ctx.fill();
    }
  } else {
    // Quadrupeds: dog, cat
    const tailWag = snap.cpg_wave * 16;
    const baseTailX = species.id === 'dog' ? -30 : -34;
    ctx.beginPath();
    ctx.moveTo(-14, 0);
    ctx.quadraticCurveTo(
      -24,
      tailWag * 0.6,
      -14 + (baseTailX + 14) * tailRatio,
      tailWag,
    );
    ctx.strokeStyle = secondaryFill;
    ctx.lineWidth = species.id === 'dog' ? 4 : 3;
    ctx.lineCap = 'round';
    ctx.stroke();

    const chewBob = snap.sez_active ? snap.sez_osc * 1.6 : 0;
    ctx.beginPath();
    ctx.ellipse(chewBob, 0, 16, 12 * chubRatio, 0, 0, Math.PI * 2);
    ctx.fillStyle = coatFill;
    ctx.fill();
    ctx.strokeStyle = '#1d1830';
    ctx.lineWidth = 1.8;
    ctx.stroke();

    ctx.fillStyle = secondaryFill;
    if (species.id === 'dog') {
      ctx.beginPath();
      ctx.ellipse(6 + chewBob, -11, 5, 3.2, -0.4, 0, Math.PI * 2);
      ctx.ellipse(6 + chewBob, 11, 5, 3.2, 0.4, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.moveTo(5 + chewBob, -9);
      ctx.lineTo(14 + chewBob, -16);
      ctx.lineTo(11 + chewBob, -5);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(5 + chewBob, 9);
      ctx.lineTo(14 + chewBob, 16);
      ctx.lineTo(11 + chewBob, 5);
      ctx.closePath();
      ctx.fill();
    }

    ctx.fillStyle = '#1d1830';
    if (snap.is_sleeping) {
      ctx.beginPath();
      ctx.moveTo(8, -5);
      ctx.lineTo(12, -5);
      ctx.moveTo(8, 5);
      ctx.lineTo(12, 5);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.arc(10 + chewBob, -4.5, 2, 0, Math.PI * 2);
      ctx.arc(10 + chewBob, 4.5, 2, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();

  ctx.font = '700 12px sans-serif';
  ctx.textAlign = 'center';
  if (speech && nowMs < speech.untilMs && speech.text) {
    const padX = 10;
    const textW = Math.min(260, ctx.measureText(speech.text).width);
    const boxW = textW + padX * 2;
    const boxH = 24;
    const bx = Math.max(8, Math.min(w - boxW - 8, petCx - boxW / 2));
    const by = Math.max(8, petCy - 46);
    ctx.save();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
    ctx.strokeStyle = speech.mode === 'broca' ? '#6a4de0' : '#c23a33';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.roundRect(bx, by, boxW, boxH, 10);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#1d1830';
    ctx.textBaseline = 'middle';
    ctx.fillText(speech.text, bx + boxW / 2, by + boxH / 2 + 0.5, boxW - 12);
    ctx.restore();
  } else if (snap.is_sleeping) {
    ctx.fillStyle = '#5d5675';
    ctx.fillText('Zzz', petCx, petCy - 24);
  } else if (snap.is_darting) {
    ctx.fillStyle = '#c23a33';
    ctx.fillText('급선회!', petCx, petCy - 24);
  } else if (snap.sez_active) {
    ctx.fillStyle = '#13764f';
    ctx.fillText(isAvian ? '콕콕' : '냠냠', petCx, petCy - 24);
  } else if (snap.gaze_alert_target !== 'none') {
    ctx.fillStyle = '#c23a33';
    ctx.fillText(species.id === 'dog' ? '산책/배변!' : '화장실!', petCx, petCy - 24);
  } else if (snap.vocal_active) {
    ctx.fillStyle = '#c23a33';
    ctx.fillText(snap.utterance_hint || species.vocalText, petCx, petCy - 24);
  } else if (snap.holding_toy) {
    ctx.fillStyle = '#8a5a12';
    ctx.fillText('물었다!', petCx, petCy - 24);
  } else if (snap.overstim > 0.35) {
    ctx.fillStyle = '#8a5a12';
    ctx.fillText('잠깐!', petCx, petCy - 24);
  }
}

export default function FlyPetPage() {
  const [preset, setPreset] = useState<FlyPetPreset>('dog');
  const [meshySlug, setMeshySlug] = useState<string | null>('shiba-inu');
  const [activeUserId, setActiveUserId] = useState<number>(0);
  const [ownerAbsent, setOwnerAbsent] = useState<boolean>(false);
  const [bowlSlider, setBowlSlider] = useState<number>(0.0);
  const [hungerSlider, setHungerSlider] = useState<number>(0.25);
  const [bladderSlider, setBladderSlider] = useState<number>(0.1);
  const [showBrain, setShowBrain] = useState<boolean>(true);
  const [peerEnabled, setPeerEnabled] = useState<boolean>(false);
  const [peerPrimarch, setPeerPrimarch] = useState<PrimarchId>(1);
  const [phenotype, setPhenotype] = useState<PetPhenotype | null>(null);
  const [peerPhenotype, setPeerPhenotype] = useState<PetPhenotype | null>(null);
  const [lastBreed, setLastBreed] = useState<BreedResult | null>(null);
  const [clickerNotice, setClickerNotice] = useState<{ kind: 'reward' | 'correct'; label: string } | null>(null);
  const [stage5Unlocked, setStage5Unlocked] = useState<boolean>(false);
  const [langMode, setLangMode] = useState<LanguageMode>('pure');
  const [chatText, setChatText] = useState<string>('');
  const [speechBubble, setSpeechBubble] = useState<{
    text: string;
    mode: LanguageMode;
    source: 'pure' | 'broca-llm' | 'broca-local';
  } | null>(null);
  const [translating, setTranslating] = useState<boolean>(false);
  const [savedBytes, setSavedBytes] = useState<number | null>(null);
  const [info, setInfo] = useState<FlyPetConnectomeInfo | null>(null);
  const [snap, setSnap] = useState<FlyPetSnapshot | null>(null);
  const [pose, setPose] = useState<SpeciesPose | null>(null);
  const [userValences, setUserValences] = useState<Record<number, number>>({});
  const [error, setError] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const petRef = useRef<FlyPet | null>(null);
  const phenotypeRef = useRef<PetPhenotype | null>(null);
  const peerPetRef = useRef<FlyPet | null>(null);
  const peerSnapRef = useRef<FlyPetSnapshot | null>(null);
  const peerPresetRef = useRef<FlyPetPreset>('cat');
  const presetRef = useRef<FlyPetPreset>(preset);
  const altitudeRef = useRef<number>(0);
  const poseRef = useRef<SpeciesPose | null>(null);
  const ownerRef = useRef<{ x: number; y: number }>({ x: 0.0, y: 0.0 });
  const userIdRef = useRef<number>(activeUserId);
  const absentRef = useRef<boolean>(ownerAbsent);
  const pulseRef = useRef<TimedPulse | null>(null);
  const speechRef = useRef<{ text: string; mode: LanguageMode; untilMs: number } | null>(null);
  const dialogueRef = useRef<DialogueTurn[]>([]);
  const summaryRef = useRef<string>('');
  const pointerDownRef = useRef<boolean>(false);
  const trailRef = useRef<Array<[number, number]>>([]);
  const snapRef = useRef<FlyPetSnapshot | null>(null);
  const foodAmountRef = useRef<number>(0.0);
  const toyRef = useRef<ToyPhysics>({
    active: false,
    x: 1.5,
    y: 0.0,
    vx: 0,
    vy: 0,
    wiggleUntilMs: 0,
    wigglePhase: 0,
    wiggleCenterX: 1.0,
    wiggleCenterY: 0.0,
  });

  presetRef.current = preset;
  // The breeds of the chosen species: what the pet may be drawn as.
  const speciesBreeds = MESHY_BREEDS.filter((b) => b.species === preset);
  userIdRef.current = activeUserId;
  absentRef.current = ownerAbsent;

  useEffect(() => {
    const speaker = DEMO_USERS.find((u) => u.id === activeUserId)?.label ?? '방문자';
    petRef.current?.set_actor_label(speaker);
  }, [activeUserId, preset]);

  // v4.0/v4.1 Peer pet lifecycle (spawns a second live FlyPet in the same room for observe_peer & breeding)
  useEffect(() => {
    if (!peerEnabled) {
      if (peerPetRef.current) {
        peerPetRef.current.free();
        peerPetRef.current = null;
      }
      peerSnapRef.current = null;
      setPeerPhenotype(null);
      return undefined;
    }
    let alive = true;
    const peerPreset: FlyPetPreset = preset;
    peerPresetRef.current = peerPreset;
    void ensureFlyPetWasm().then(() => {
      if (!alive) return;
      if (peerPetRef.current) peerPetRef.current.free();
      const peer = FlyPet.spawn_primarch_species(peerPrimarch, peerPreset, 9404 + peerPrimarch * 131);
      peer.reset_position(-0.7, -0.4, 0.2);
      peer.set_door_pos(DOOR_POS.x, DOOR_POS.y);
      peer.set_pad_pos(PAD_POS.x, PAD_POS.y);
      peerPetRef.current = peer;
      setPeerPhenotype(readPetPhenotype(peer));
      if (petRef.current) {
        try {
          petRef.current.set_peer_genetics_json(peer.export_state_json());
        } catch {
          // Ignore transient sync error
        }
      }
    });
    return () => {
      alive = false;
      if (peerPetRef.current) {
        peerPetRef.current.free();
        peerPetRef.current = null;
      }
      peerSnapRef.current = null;
    };
  }, [peerEnabled, preset, peerPrimarch]);

  const refreshValences = useCallback(() => {
    const pet = petRef.current;
    if (!pet) return;
    const next: Record<number, number> = {};
    for (const u of DEMO_USERS) {
      next[u.id] = pet.probe_user_valence(u.id);
    }
    setUserValences(next);
  }, []);

  const triggerAction = useCallback(
    (action: ActionCode, durationMs = 900, strength = 1.0, pos?: { x: number; y: number }) => {
      pulseRef.current = {
        action,
        strength,
        untilMs: performance.now() + durationMs,
        ...(pos ? { x: pos.x, y: pos.y } : {}),
      };
    },
    [],
  );

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        await ensureFlyPetWasm();
        if (cancelled) return;
        const old = petRef.current;
        if (old) old.free();
        const { pet, restoredBytes } = createFlyPet(preset);
        pet.set_door_pos(DOOR_POS.x, DOOR_POS.y);
        pet.set_pad_pos(PAD_POS.x, PAD_POS.y);
        const sp = getSpecies(preset);
        altitudeRef.current = sp.habitat.minY;
        petRef.current = pet;
        const initPheno = readPetPhenotype(pet);
        phenotypeRef.current = initPheno;
        setPhenotype(initPheno);
        setLastBreed(null);
        trailRef.current = [];
        setInfo(readConnectomeInfo());
        setSavedBytes(restoredBytes ?? savePetState(preset, pet));
        refreshValences();
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      }
    })();

    return () => {
      cancelled = true;
      const cur = petRef.current;
      if (cur) {
        savePetState(preset, cur);
        cur.free();
        petRef.current = null;
      }
    };
  }, [preset, refreshValences]);

  useEffect(() => {
    let rafId = 0;
    let lastMs = performance.now();
    let lastUiMs = 0;
    let lastSaveMs = performance.now();
    let lastPeerSyncMs = 0;

    const frame = (nowMs: number) => {
      const dt = Math.min(0.05, Math.max(0.004, (nowMs - lastMs) / 1000));
      lastMs = nowMs;

      const pet = petRef.current;
      const canvas = canvasRef.current;
      if (pet && canvas) {
        let action: ActionCode = absentRef.current ? ACTION.ABSENT : ACTION.IDLE;
        let strength = 0.0;
        let ox = ownerRef.current.x;
        let oy = ownerRef.current.y;

        const pulse = pulseRef.current;
        if (pulse && nowMs < pulse.untilMs && !absentRef.current) {
          action = pulse.action;
          strength = pulse.strength;
          if (pulse.x !== undefined && pulse.y !== undefined) {
            ox = pulse.x;
            oy = pulse.y;
          }
        } else if (pointerDownRef.current && !absentRef.current) {
          const curSnap = snapRef.current;
          const dist = curSnap ? Math.hypot(curSnap.x - ox, curSnap.y - oy) : 2.0;
          action = dist < 0.85 ? ACTION.PET : ACTION.CALL;
          strength = 1.0;
        }

        // Advance toy 2D ballistics/wiggle when not held in pet's mouth
        const toy = toyRef.current;
        let toySpeed = 0;
        const wasHolding = snapRef.current?.holding_toy ?? false;
        if (toy.active && !wasHolding) {
          if (nowMs < toy.wiggleUntilMs) {
            toy.wigglePhase += dt * 10.5;
            const prevX = toy.x;
            const prevY = toy.y;
            toy.x = Math.max(-3.5, Math.min(3.5, toy.wiggleCenterX + Math.cos(toy.wigglePhase) * 0.52));
            toy.y = Math.max(-2.1, Math.min(2.1, toy.wiggleCenterY + Math.sin(toy.wigglePhase * 1.45) * 0.42));
            toySpeed = Math.hypot(toy.x - prevX, toy.y - prevY) / dt;
          } else {
            toy.x += toy.vx * dt;
            toy.y += toy.vy * dt;
            if (toy.x < -3.5 || toy.x > 3.5) {
              toy.x = Math.max(-3.5, Math.min(3.5, toy.x));
              toy.vx *= -0.65;
            }
            if (toy.y < -2.1 || toy.y > 2.1) {
              toy.y = Math.max(-2.1, Math.min(2.1, toy.y));
              toy.vy *= -0.65;
            }
            const damp = Math.exp(-dt * 0.72);
            toy.vx *= damp;
            toy.vy *= damp;
            toySpeed = Math.hypot(toy.vx, toy.vy);
            if (toySpeed < 0.03) {
              toy.vx = 0;
              toy.vy = 0;
              toySpeed = 0;
            }
          }
        }

        const curSpecies = getSpecies(presetRef.current);
        const foodSpot = BOWL_POS;
        const [effOx, effOy] = [ox, oy];
        const nextSnap = pet.step_v2(
          dt,
          effOx,
          effOy,
          strength,
          userIdRef.current,
          action,
          toy.x,
          toy.y,
          toy.active ? toySpeed : 0,
          foodSpot.x,
          foodSpot.y,
          foodAmountRef.current,
        ) as FlyPetSnapshot;
        snapRef.current = nextSnap;
        foodAmountRef.current = nextSnap.food_amount;

        // v4.0 Peer pet step & bidirectional observe_peer cross-feed
        const peer = peerPetRef.current;
        if (peer) {
          const nextPeerSnap = peer.step_v2(
            dt,
            effOx,
            effOy,
            0.0,
            userIdRef.current,
            absentRef.current ? ACTION.ABSENT : ACTION.IDLE,
            toy.x,
            toy.y,
            toy.active ? toySpeed : 0,
            foodSpot.x,
            foodSpot.y,
            foodAmountRef.current,
          ) as FlyPetSnapshot;
          peerSnapRef.current = nextPeerSnap;
          foodAmountRef.current = Math.min(nextSnap.food_amount, nextPeerSnap.food_amount);
          if (nowMs - lastPeerSyncMs >= 450) {
            lastPeerSyncMs = nowMs;
            const mainVocab =
              nextSnap.vocab?.find((v) => v.slot === nextSnap.wta_winner && v.strength >= 0.15) ??
              nextSnap.vocab?.[0];
            const mainWord = mainVocab?.label ?? nextSnap.heard_word ?? '';
            const mainHash = mainVocab?.hash ?? (mainWord ? hashWord(mainWord) : 0);

            const peerVocab =
              nextPeerSnap.vocab?.find((v) => v.slot === nextPeerSnap.wta_winner && v.strength >= 0.15) ??
              nextPeerSnap.vocab?.[0];
            const peerWord = peerVocab?.label ?? nextPeerSnap.heard_word ?? '';
            const peerHash = peerVocab?.hash ?? (peerWord ? hashWord(peerWord) : 0);

            pet.observe_peer(9404, nextPeerSnap.x, nextPeerSnap.y, nextPeerSnap.wta_winner, peerHash, peerWord);
            peer.observe_peer(9401, nextSnap.x, nextSnap.y, nextSnap.wta_winner, mainHash, mainWord);
            try {
              pet.set_peer_genetics_json(peer.export_state_json());
            } catch {
              // Ignore transient serialization error
            }
          }
        }
        const nextPose = computeSpeciesPose(
          curSpecies,
          nextSnap,
          altitudeRef.current,
          dt,
          nowMs / 1000,
          poseRef.current,
        );
        altitudeRef.current = nextPose.altitudeY;
        poseRef.current = nextPose;
        if (nextSnap.holding_toy || (wasHolding && !nextSnap.holding_toy)) {
          toy.x = nextSnap.toy_x;
          toy.y = nextSnap.toy_y;
          toy.vx = 0;
          toy.vy = 0;
        }

        const trail = trailRef.current;
        const prev = trail[trail.length - 1];
        if (!prev || Math.hypot(prev[0] - nextSnap.x, prev[1] - nextSnap.y) > 0.04) {
          trail.push([nextSnap.x, nextSnap.y]);
          if (trail.length > 90) trail.shift();
        }

        const rect = canvas.getBoundingClientRect();
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const bw = Math.max(1, Math.round(rect.width * dpr));
        const bh = Math.max(1, Math.round(rect.height * dpr));
        if (canvas.width !== bw || canvas.height !== bh) {
          canvas.width = bw;
          canvas.height = bh;
        }
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.save();
          ctx.scale(dpr, dpr);
          drawRoomAndPet(
            ctx,
            rect.width,
            rect.height,
            curSpecies,
            nextSnap,
            nextPose,
            ownerRef.current,
            absentRef.current,
            toy.active,
            trail,
            pulseRef.current,
            speechRef.current,
            nowMs,
            phenotypeRef.current,
          );
          const pSnap = peerSnapRef.current;
          if (pSnap) {
            const pSp = getSpecies(peerPresetRef.current);
            const [pcx, pcy] = worldToCanvas(pSnap.x, pSnap.y, rect.width, rect.height);
            const [mcx, mcy] = worldToCanvas(nextSnap.x, nextSnap.y, rect.width, rect.height);
            if (Math.hypot(pSnap.x - nextSnap.x, pSnap.y - nextSnap.y) <= 1.2) {
              ctx.save();
              ctx.setLineDash([4, 4]);
              ctx.strokeStyle = 'rgba(244, 114, 182, 0.72)';
              ctx.lineWidth = 2;
              ctx.beginPath();
              ctx.moveTo(mcx, mcy);
              ctx.lineTo(pcx, pcy);
              ctx.stroke();
              ctx.restore();
            }
            ctx.beginPath();
            ctx.arc(pcx, pcy, 13, 0, Math.PI * 2);
            ctx.fillStyle = pSp.bodyColor;
            ctx.fill();
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 2;
            ctx.stroke();
            ctx.fillStyle = '#1d1830';
            ctx.font = '700 11px sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText(`동료 ${pSp.labelKo}`, pcx, pcy - 18);
          }
          ctx.restore();
        }

        if (nowMs - lastUiMs >= 66) {
          lastUiMs = nowMs;
          setSnap(nextSnap);
          setPose(nextPose);
          setBowlSlider(foodAmountRef.current);
          setHungerSlider(nextSnap.hunger);
          setBladderSlider(nextSnap.bladder);
          refreshValences();
        }
        if (nowMs - lastSaveMs >= 4000) {
          lastSaveMs = nowMs;
          setSavedBytes(savePetState(presetRef.current, pet));
        }
      }
      rafId = requestAnimationFrame(frame);
    };

    rafId = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(rafId);
  }, [refreshValences]);

  const applyBowlAmount = (amount: number) => {
    const clamped = Math.max(0, Math.min(1, amount));
    foodAmountRef.current = clamped;
    setBowlSlider(clamped);
    const foodSpot = BOWL_POS;
    petRef.current?.set_food_bowl(foodSpot.x, foodSpot.y, clamped);
    peerPetRef.current?.set_food_bowl(foodSpot.x, foodSpot.y, clamped);
    if (snapRef.current) {
      snapRef.current = {
        ...snapRef.current,
        food_amount: clamped,
        ...(clamped <= 0.01 ? { sez_active: false } : {}),
      };
    }
  };

  const handleFillBowl = () => applyBowlAmount(1.0);
  const handleEmptyBowl = () => applyBowlAmount(0.0);
  const handleToggleBowl = () => applyBowlAmount(foodAmountRef.current > 0.05 ? 0.0 : 1.0);

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const [wx, wy] = canvasToWorld(e.clientX - rect.left, e.clientY - rect.top, rect.width, rect.height);
    ownerRef.current = { x: wx, y: wy };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const [wx, wy] = canvasToWorld(e.clientX - rect.left, e.clientY - rect.top, rect.width, rect.height);
    const foodSpot = BOWL_POS;
    if (Math.hypot(wx - foodSpot.x, wy - foodSpot.y) <= 0.28) {
      handleToggleBowl();
      return;
    }
    pointerDownRef.current = true;
    ownerRef.current = { x: wx, y: wy };
    if (ownerAbsent) return;
    const cur = snapRef.current;
    const dist = cur ? Math.hypot(cur.x - wx, cur.y - wy) : 2.0;
    triggerAction(dist < 0.85 ? ACTION.PET : ACTION.CALL, 850, 1.0, { x: wx, y: wy });
  };

  const handlePointerUp = () => {
    pointerDownRef.current = false;
  };

  const handleThrowToy = () => {
    const pet = petRef.current;
    const ow = ownerRef.current;
    const angle = (Math.random() - 0.5) * 1.4 + (ow.x <= 0 ? 0 : Math.PI);
    const toy = toyRef.current;
    toy.active = true;
    toy.x = ow.x;
    toy.y = ow.y;
    toy.vx = Math.cos(angle) * 2.8;
    toy.vy = Math.sin(angle) * 2.2;
    toy.wiggleUntilMs = 0;
    pet?.set_toy(true, toy.x, toy.y, 2.8);
  };

  const handleWiggleToy = () => {
    const pet = petRef.current;
    const cur = snapRef.current;
    const cx = cur ? Math.max(-2.6, Math.min(2.6, cur.x + 1.1)) : 1.0;
    const cy = cur ? Math.max(-1.6, Math.min(1.6, cur.y + 0.3)) : 0.2;
    const toy = toyRef.current;
    toy.active = true;
    toy.x = cx;
    toy.y = cy;
    toy.vx = 0;
    toy.vy = 0;
    toy.wiggleCenterX = cx;
    toy.wiggleCenterY = cy;
    toy.wigglePhase = 0;
    toy.wiggleUntilMs = performance.now() + 3200;
    pet?.set_toy(true, cx, cy, 2.2);
  };

  const handleRelieve = () => {
    petRef.current?.relieve_bladder();
    setBladderSlider(0);
    triggerAction(ACTION.RELIEVE, 1000, 1.0, PAD_POS);
  };

  const handleClickerReward = () => {
    const pet = petRef.current;
    if (!pet) return;
    const res = pet.clicker_reward() as ClickerResult;
    if (snapRef.current) {
      const next = {
        ...snapRef.current,
        pam: Math.max(snapRef.current.pam, res.pam),
        skepticism: res.skepticism,
        motor_habits: res.habits,
      };
      snapRef.current = next;
      setSnap(next);
    }
    setClickerNotice({
      kind: 'reward',
      label: res.delta_total > 0 ? `딸깍! +${res.delta_total}` : '딸깍! 칭찬',
    });
    setSavedBytes(savePetState(presetRef.current, pet));
  };

  const handleClickerCorrect = () => {
    const pet = petRef.current;
    if (!pet) return;
    const res = pet.clicker_correct() as ClickerResult;
    if (snapRef.current) {
      const next = {
        ...snapRef.current,
        ppl1: Math.max(snapRef.current.ppl1, res.ppl1),
        skepticism: res.skepticism,
        ch_locomotion: res.active_combo[0],
        ch_posture: res.active_combo[1],
        ch_head_vocal: res.active_combo[2],
        motor_habits: res.habits,
      };
      snapRef.current = next;
      setSnap(next);
    }
    setClickerNotice({
      kind: 'correct',
      label: res.delta_total < 0 ? `교정 ${res.delta_total}` : '교정',
    });
    setSavedBytes(savePetState(presetRef.current, pet));
  };

  const toggleAbsence = () => {
    if (!ownerAbsent) {
      setOwnerAbsent(true);
      pulseRef.current = null;
    } else {
      setOwnerAbsent(false);
      ownerRef.current = { x: DOOR_POS.x - 0.25, y: DOOR_POS.y };
      triggerAction(ACTION.DOOR_REUNION, 1400, 1.0, { x: DOOR_POS.x - 0.25, y: DOOR_POS.y });
    }
  };

  const handleReset = () => {
    clearPetState(preset);
    const old = petRef.current;
    if (old) old.free();
    const { pet } = createFlyPet(preset);
    pet.set_door_pos(DOOR_POS.x, DOOR_POS.y);
    pet.set_pad_pos(PAD_POS.x, PAD_POS.y);
    const sp = getSpecies(preset);
    altitudeRef.current = sp.habitat.minY;
    petRef.current = pet;
    const resetPheno = readPetPhenotype(pet);
    phenotypeRef.current = resetPheno;
    setPhenotype(resetPheno);
    setLastBreed(null);
    foodAmountRef.current = 0;
    setBowlSlider(0);
    toyRef.current.active = false;
    trailRef.current = [];
    dialogueRef.current = [];
    summaryRef.current = '';
    setSavedBytes(savePetState(preset, pet));
    refreshValences();
  };

  const handleManualSave = () => {
    const pet = petRef.current;
    if (!pet) return;
    setSavedBytes(savePetState(preset, pet));
  };

  const handleSelectPrimarch = (presetId: PrimarchId) => {
    const pet = petRef.current;
    if (!pet) return;
    pet.apply_primarch(presetId);
    const nextPheno = readPetPhenotype(pet);
    phenotypeRef.current = nextPheno;
    setPhenotype(nextPheno);
    if (presetRef.current === 'dog') {
      setMeshySlug(PRIMARCH_MESHY_SLUG[presetId]);
    }
    setLastBreed(null);
    setSavedBytes(savePetState(presetRef.current, pet));
  };

  const handleBreedNextGeneration = () => {
    const pet = petRef.current;
    const peer = peerPetRef.current;
    if (!pet || !peer) return;
    const parentAPheno = readPetPhenotype(pet);
    const parentBPheno = readPetPhenotype(peer);
    pet.set_peer_genetics_json(peer.export_state_json());
    const seed = BigInt((Date.now() ^ (parentAPheno.lineage_id + parentBPheno.lineage_id)) >>> 0);
    const childJson = pet.breed_with_peer(seed);
    const child = FlyPet.from_state_json(childJson);
    child.set_door_pos(DOOR_POS.x, DOOR_POS.y);
    child.set_pad_pos(PAD_POS.x, PAD_POS.y);
    child.reset_position(0.25, 0.1, 0.0);
    const childPheno = readPetPhenotype(child);

    pet.free();
    petRef.current = child;
    phenotypeRef.current = childPheno;
    setPhenotype(childPheno);
    if (presetRef.current === 'dog') {
      setMeshySlug(pickMeshySlugForChild(childPheno));
    }
    setLastBreed({
      childStateJson: childJson,
      childPhenotype: childPheno,
      parentAPhenotype: parentAPheno,
      parentBPhenotype: parentBPheno,
      generation: childPheno.generation,
      lineageId: childPheno.lineage_id,
      inbreedingCoeff: childPheno.inbreeding_coeff,
      inbreedingWarning: childPheno.inbreeding_warning,
    });
    trailRef.current = [];
    setSavedBytes(savePetState(presetRef.current, child));
    refreshValences();
  };

  const handleChatSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const utterance = chatText.trim().slice(0, 64);
    const tokens = extractWordTokens(utterance, 3);
    const pet = petRef.current;
    if (tokens.length === 0 || !pet) return;
    setChatText('');
    const speaker = DEMO_USERS.find((u) => u.id === activeUserId)?.label ?? '방문자';
    pet.set_actor_label(speaker);
    const heard = pet.hear_phrase(JSON.stringify(tokens)) as { label?: string };
    const foodSpot = BOWL_POS;
    const nextSnap = pet.step_v2(
      0.05,
      ownerRef.current.x,
      ownerRef.current.y,
      0.0,
      userIdRef.current,
      absentRef.current ? ACTION.ABSENT : ACTION.IDLE,
      toyRef.current.x,
      toyRef.current.y,
      0.0,
      foodSpot.x,
      foodSpot.y,
      foodAmountRef.current,
    ) as FlyPetSnapshot;
    snapRef.current = nextSnap;
    setSnap(nextSnap);
    const pushLabTurn = (role: 'user' | 'pet', text: string) => {
      const nextList = [...dialogueRef.current, { role, text: text.trim().slice(0, 120) }];
      if (nextList.length > MAX_DIALOGUE_UTTERANCES) {
        const evicted = nextList.splice(0, nextList.length - MAX_DIALOGUE_UTTERANCES);
        summaryRef.current = compressDialogueOverflow(summaryRef.current, evicted);
      }
      dialogueRef.current = nextList;
    };
    const historySnapshot = [...dialogueRef.current];
    const summarySnapshot = summaryRef.current;
    pushLabTurn('user', utterance);
    const brocaIn = buildBrocaInput(presetRef.current, nextSnap, activeUserId === 0, {
      heardWord: heard.label ?? tokens[0]!.label,
      ownerUtterance: utterance,
      dialogueHistory: historySnapshot,
      conversationSummary: summarySnapshot,
      speakerLabel: speaker,
      peerName: peerEnabled ? `동료 ${getSpecies(peerPresetRef.current).labelKo}` : '',
    });
    setTranslating(true);
    void translateSpeech(langMode, brocaIn)
      .then((res) => {
        pushLabTurn('pet', res.text);
        setSpeechBubble({ text: res.text, mode: res.mode, source: res.source });
        speechRef.current = {
          text: res.text,
          mode: res.mode,
          untilMs: performance.now() + 5500,
        };
      })
      .finally(() => {
        setTranslating(false);
      });
  };

  return (
    <main className="flypet-page">
      <header className="flypet-topbar">
        <div className="flypet-brand">
          <h1 className="flypet-title">FlyWire 352 커넥톰 펫 v4.2</h1>
          <span className="flypet-pill">
            {info ? `${info.source} · ${info.real_contacts.toLocaleString()} contacts` : 'WASM 초기화 중'}
          </span>
          {phenotype && (
            <span className="flypet-pill" data-generation-badge>
              Gen {phenotype.generation} · {phenotype.primarch_name}
            </span>
          )}
        </div>

        <div className="flypet-control-group">
          <div className="flypet-seg flypet-species-seg" role="group" aria-label="종 프리셋">
            {SPECIES_LIST.map((sp) => (
              <button
                key={sp.id}
                type="button"
                data-species={sp.id}
                className={preset === sp.id ? 'flypet-btn is-active' : 'flypet-btn'}
                onClick={() => {
                  setPreset(sp.id);
                  setMeshySlug(DEFAULT_MESHY_FOR_SPECIES[sp.id] ?? null);
                }}
              >
                {sp.labelKo}
              </button>
            ))}
          </div>

          <button
            type="button"
            className={peerEnabled ? 'flypet-btn is-active' : 'flypet-btn'}
            aria-pressed={peerEnabled}
            data-peer-toggle
            onClick={() => setPeerEnabled((v) => !v)}
          >
            {peerEnabled ? '동료 펫 함께 중' : '동료 펫 초대'}
          </button>

          <button
            type="button"
            className={stage5Unlocked ? 'flypet-btn is-active' : 'flypet-btn'}
            aria-pressed={stage5Unlocked}
            data-stage5-toggle
            onClick={() => {
              const next = !stage5Unlocked;
              setStage5Unlocked(next);
              petRef.current?.unlock_stage5(next);
              if (next) setLangMode('broca');
            }}
          >
            {stage5Unlocked ? 'Lv.5 자기인식 ON' : 'Lv.5 해금'}
          </button>

          <button
            type="button"
            className={showBrain ? 'flypet-btn is-active' : 'flypet-btn'}
            onClick={() => setShowBrain((v) => !v)}
          >
            뇌 활동 X-Ray
          </button>
        </div>
      </header>

      {error && <div className="flypet-error">{error}</div>}

      <section className="flypet-stage-wrap">
        <canvas
          ref={canvasRef}
          className="flypet-canvas"
          onPointerMove={handlePointerMove}
          onPointerDown={handlePointerDown}
          onPointerUp={handlePointerUp}
          onPointerLeave={handlePointerUp}
        />

        {snap && (
          <Suspense fallback={null}>
            <FlyPet3DView
              speciesId={preset}
              modelUrl={meshyModelUrl(meshySlug)}
              snapRef={snapRef}
              poseRef={poseRef}
              phenotype={phenotype}
              phenotypeRef={phenotypeRef}
              ownerRef={ownerRef}
              absentRef={absentRef}
              toyRef={toyRef}
              bowl={BOWL_POS}
              pad={PAD_POS}
              door={DOOR_POS}
              onToggleBowl={handleToggleBowl}
            />
          </Suspense>
        )}

        {snap && (
          <div className="flypet-hud-strip">
            <span className="flypet-hud-chip">
              상태: <code>{BEHAVIOR_LABEL[snap.behavior_state] ?? snap.behavior_state}</code>
            </span>
            {pose && (
              <span className="flypet-hud-chip">
                동작: <code>{POSTURE_LABEL[pose.posture] ?? pose.posture}</code> · Y{' '}
                <code>{pose.altitudeY.toFixed(2)}m</code>
              </span>
            )}
            <span className="flypet-hud-chip">
              WTA: <code>{WTA_SLOT_LABELS[snap.wta_winner] ?? 'Owner'}</code>
            </span>
            <span className="flypet-hud-chip">
              애착: <code>{snap.valence >= 0 ? '+' : ''}{snap.valence.toFixed(2)}</code>
            </span>
            <span className="flypet-hud-chip">
              밥그릇: <code>{Math.round(snap.food_amount * 100)}%</code>
            </span>
            <span className="flypet-hud-chip">
              배고픔: <code>{Math.round(snap.hunger * 100)}%</code>
            </span>
            <span className="flypet-hud-chip">
              배변: <code>{Math.round(snap.bladder * 100)}%</code>
            </span>
            {((snap.ch_locomotion ?? 0) > 0 || (snap.ch_posture ?? 0) > 0 || (snap.ch_head_vocal ?? 0) > 0) && (
              <span className="flypet-hud-chip flypet-motor-live" data-motor-combo>
                창발: <code>{formatMotorComboKo(snap.ch_locomotion ?? 0, snap.ch_posture ?? 0, snap.ch_head_vocal ?? 0)}</code>
              </span>
            )}
          </div>
        )}

        {showBrain && snap && <BrainOverlay snap={snap} info={info} phenotype={phenotype} />}
      </section>

      {phenotype && (
        <section className="flypet-genetics-panel" aria-label="유전학 및 세대 진화 패널" data-genetics-panel>
          <div className="flypet-genetics-row">
            <div className="flypet-genetics-summary">
              <span
                className="flypet-swatch"
                style={{ backgroundColor: phenotype.morphology.coat_hex }}
                title={`모색 HUE ${phenotype.morphology.coat_hue}° (${phenotype.morphology.coat_hex})`}
              />
              <strong data-lineage-gen>Gen {phenotype.generation}</strong>
              <span className="flypet-genetics-meta">
                #{phenotype.lineage_id.toString(16).slice(-6).toUpperCase()} · {phenotype.primarch_name}
              </span>
              {phenotype.epistasis_mode !== 'normal' && (
                <span className="flypet-v3-pill is-anticipate" data-epistasis-badge>
                  에피스타시스: {phenotype.epistasis_mode === 'albino_mask' ? '알비노 마스킹' : '파스텔 희석'}
                </span>
              )}
              {phenotype.inbreeding_warning ? (
                <span className="flypet-inbreed-warn" data-inbreeding-warning>
                  근친 주의 F={Math.round(phenotype.inbreeding_coeff * 100)}%
                </span>
              ) : (
                <span className="flypet-genetics-meta" data-inbreeding-coeff>
                  근친도 F={Math.round(phenotype.inbreeding_coeff * 100)}%
                </span>
              )}
            </div>

            <div className="flypet-seg" role="group" aria-label="시조 원형 (Primarch)">
              {PRIMARCH_PRESETS.map((pr) => (
                <button
                  key={pr.id}
                  type="button"
                  data-primarch={pr.id}
                  className={phenotype.primarch_id === pr.id ? 'flypet-btn is-active' : 'flypet-btn'}
                  title={pr.summaryKo}
                  onClick={() => handleSelectPrimarch(pr.id)}
                >
                  <span className="flypet-swatch-sm" style={{ backgroundColor: pr.swatchHex }} />
                  {pr.labelKo}
                </button>
              ))}
            </div>
          </div>

          <div className="flypet-genetics-traits">
            <span>체형 {Math.round(phenotype.morphology.chubbiness * 100)}%</span>
            <span>귀크기 {Math.round(phenotype.morphology.ear_scale * 100)}%</span>
            <span>귀접힘 {Math.round(phenotype.morphology.ear_droop * 100)}%</span>
            <span>꼬리길이 {Math.round(phenotype.morphology.tail_len * 100)}%</span>
            <span>꼬리말림 {Math.round(phenotype.morphology.tail_curl * 100)}%</span>
            <span>보폭 ×{phenotype.morphology.stride_scale.toFixed(2)}</span>
            <span>HUE {Math.round(phenotype.morphology.coat_hue)}°</span>
            <span>무늬 {Math.round(phenotype.morphology.pattern_amp * 100)}%</span>
          </div>

          {(
            <div className="flypet-meshy-strip" role="group" aria-label="3D 모델 선택" data-meshy-picker>
              <span className="flypet-genetics-meta">모델 ({speciesBreeds.length}종):</span>
              <div className="flypet-meshy-list">
                {speciesBreeds.map((b) => (
                  <button
                    key={b.slug}
                    type="button"
                    data-meshy-slug={b.slug}
                    className={meshySlug === b.slug ? 'flypet-meshy-chip is-active' : 'flypet-meshy-chip'}
                    onClick={() => setMeshySlug(b.slug)}
                  >
                    <img src={b.thumbnail} alt="" className="flypet-meshy-thumb" loading="lazy" />
                    <span>{b.name}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {peerEnabled && (
            <div className="flypet-breed-bar" data-breed-bar>
              <div className="flypet-control-group">
                <span className="flypet-genetics-meta">동료 유전자:</span>
                <div className="flypet-seg" role="group" aria-label="동료 시조 원형">
                  {PRIMARCH_PRESETS.map((pr) => (
                    <button
                      key={pr.id}
                      type="button"
                      data-peer-primarch={pr.id}
                      className={peerPrimarch === pr.id ? 'flypet-btn is-active' : 'flypet-btn'}
                      onClick={() => setPeerPrimarch(pr.id)}
                    >
                      {pr.labelKo.split(' ')[0]}
                    </button>
                  ))}
                </div>
                <span className="flypet-genetics-meta">
                  동료 유대 {Math.round((snap?.peer_bond ?? 0) * 100)}%
                </span>
              </div>

              <button
                type="button"
                className="flypet-btn is-good"
                data-breed-next-gen
                disabled={!snap || (snap.peer_bond ?? 0) <= 0.5 || !peerPhenotype}
                title={
                  !snap || (snap.peer_bond ?? 0) <= 0.5
                    ? '동료 유대감(peer_bond)이 50%를 넘으면 교배할 수 있습니다'
                    : '두 펫의 이배체 염색체를 감수분열 교차해 다음 세대를 탄생시킵니다'
                }
                onClick={handleBreedNextGeneration}
              >
                다음 세대 탄생 (교배)
              </button>
            </div>
          )}

          {lastBreed && (
            <div className="flypet-breed-result" data-breed-result>
              <strong>세대 진화 완료: Gen {lastBreed.generation} 탄생!</strong>
              <div className="flypet-blend-row">
                <span>
                  부모 A{' '}
                  <span
                    className="flypet-swatch-sm"
                    style={{ backgroundColor: lastBreed.parentAPhenotype.morphology.coat_hex }}
                  />
                  (체형 {Math.round(lastBreed.parentAPhenotype.morphology.chubbiness * 100)}%, 귀접힘{' '}
                  {Math.round(lastBreed.parentAPhenotype.morphology.ear_droop * 100)}%)
                </span>
                <span>×</span>
                <span>
                  부모 B{' '}
                  <span
                    className="flypet-swatch-sm"
                    style={{
                      backgroundColor:
                        lastBreed.parentBPhenotype?.morphology.coat_hex ?? '#cccccc',
                    }}
                  />
                  (체형 {Math.round((lastBreed.parentBPhenotype?.morphology.chubbiness ?? 0.5) * 100)}%, 귀접힘{' '}
                  {Math.round((lastBreed.parentBPhenotype?.morphology.ear_droop ?? 0.5) * 100)}%)
                </span>
                <span>→</span>
                <span>
                  자식 Gen {lastBreed.generation}{' '}
                  <span
                    className="flypet-swatch-sm"
                    style={{ backgroundColor: lastBreed.childPhenotype.morphology.coat_hex }}
                  />
                  (체형 {Math.round(lastBreed.childPhenotype.morphology.chubbiness * 100)}%, 귀접힘{' '}
                  {Math.round(lastBreed.childPhenotype.morphology.ear_droop * 100)}%, 보폭 ×
                  {lastBreed.childPhenotype.morphology.stride_scale.toFixed(2)})
                </span>
              </div>
              {lastBreed.inbreedingWarning && (
                <div className="flypet-inbreed-warn" role="alert">
                  근친교배 경고 (F={Math.round(lastBreed.inbreedingCoeff * 100)}%): 다른 계통의 동료와 교배해 유전 다양성을 유지하세요.
                </div>
              )}
            </div>
          )}
        </section>
      )}

      <footer className="flypet-controls">
        <form className="flypet-chat-bar" style={{ width: '100%' }} onSubmit={handleChatSubmit}>
          <input
            type="text"
            className="flypet-chat-input"
            aria-label="펫에게 말 걸기"
            placeholder="펫에게 말 걸기 (예: 맘마 먹자 — 말한 뒤 5초 안에 밥그릇 채우기로 조건반사 학습!)"
            maxLength={40}
            value={chatText}
            onChange={(e) => setChatText(e.target.value)}
          />
          <button
            type="submit"
            className="flypet-btn is-active"
            disabled={translating || !chatText.trim()}
            data-flypet-chat-send
          >
            말 걸기
          </button>
          <div className="flypet-seg" role="group" aria-label="언어 출력 모드">
            <button
              type="button"
              className={langMode === 'pure' ? 'flypet-btn is-active' : 'flypet-btn'}
              aria-pressed={langMode === 'pure'}
              data-lang-mode="pure"
              onClick={() => setLangMode('pure')}
            >
              순수 뇌
            </button>
            <button
              type="button"
              className={langMode === 'broca' ? 'flypet-btn is-active' : 'flypet-btn'}
              aria-pressed={langMode === 'broca'}
              data-lang-mode="broca"
              onClick={() => setLangMode('broca')}
            >
              로컬 자연어
            </button>
          </div>
          {speechBubble && (
            <div className="flypet-speech-bubble" role="status" data-flypet-speech>
              <span>{speechBubble.text}</span>
              <span className="flypet-speech-tag">
                {speechBubble.source === 'broca-llm'
                  ? '원격 LLM'
                  : speechBubble.source === 'broca-local'
                    ? '로컬 자연어'
                    : '순수 뇌'}
              </span>
            </div>
          )}
        </form>

        <div className="flypet-control-group">
          <button
            type="button"
            className="flypet-btn is-good"
            data-clicker-reward
            disabled={ownerAbsent}
            title="최근 2.5초 이내 창발 동작 조합을 PAM 도파민으로 강화"
            onClick={handleClickerReward}
          >
            딸깍! 칭찬
          </button>
          <button
            type="button"
            className="flypet-btn is-warn"
            data-clicker-correct
            disabled={ownerAbsent}
            title="최근 2.5초 이내 원치 않는 동작을 약한 PPL1로 부드럽게 억제"
            onClick={handleClickerCorrect}
          >
            안돼
          </button>
          <button
            type="button"
            className="flypet-btn"
            disabled={ownerAbsent}
            onClick={() => triggerAction(ACTION.CALL, 1100, 1.0)}
          >
            부르기
          </button>
          <button
            type="button"
            className="flypet-btn is-good"
            disabled={ownerAbsent}
            onClick={() => triggerAction(ACTION.PET, 1400, 1.0)}
          >
            쓰다듬기
          </button>
          <button
            type="button"
            className="flypet-btn"
            disabled={ownerAbsent}
            onClick={handleThrowToy}
          >
            장난감 던지기
          </button>
          <button
            type="button"
            className="flypet-btn"
            disabled={ownerAbsent}
            onClick={handleWiggleToy}
          >
            장난감 흔들기
          </button>
          <button
            type="button"
            className="flypet-btn is-warn"
            data-fill-bowl
            onClick={handleFillBowl}
          >
            밥그릇 채우기
          </button>
          <button
            type="button"
            className="flypet-btn"
            data-empty-bowl
            disabled={bowlSlider <= 0.01}
            onClick={handleEmptyBowl}
          >
            밥그릇 비우기
          </button>
          <button
            type="button"
            className="flypet-btn is-good"
            onClick={handleRelieve}
          >
            배변/산책 해결
          </button>
          <button
            type="button"
            className="flypet-btn is-bad"
            disabled={ownerAbsent}
            onClick={() => triggerAction(ACTION.STARTLE, 900, 1.0)}
          >
            놀래키기
          </button>
          <button
            type="button"
            className={ownerAbsent ? 'flypet-btn is-active' : 'flypet-btn'}
            onClick={toggleAbsence}
          >
            {ownerAbsent ? '귀가 (재회)' : '외출'}
          </button>
        </div>

        {(clickerNotice || (snap?.motor_habits && snap.motor_habits.length > 0)) && (
          <div className="flypet-motor-strip" data-motor-habits>
            {clickerNotice && (
              <span
                className={
                  clickerNotice.kind === 'reward'
                    ? 'flypet-clicker-flash is-good'
                    : 'flypet-clicker-flash is-warn'
                }
                data-clicker-feedback
              >
                {clickerNotice.label}
              </span>
            )}
            {snap?.motor_habits?.map((h, idx) => (
              <span
                key={`${h.context_hash}-${h.locomotion}-${h.posture}-${h.head_vocal}-${idx}`}
                className={h.consolidated ? 'flypet-habit-badge is-consolidated' : 'flypet-habit-badge'}
                data-motor-habit
              >
                {h.consolidated ? '★ ' : ''}
                {formatMotorComboKo(h.locomotion, h.posture, h.head_vocal)}
              </span>
            ))}
          </div>
        )}

        <div className="flypet-control-group">
          <div className="flypet-seg" role="group" aria-label="접속 유저">
            {DEMO_USERS.map((u) => {
              const v = userValences[u.id] ?? 0;
              return (
                <button
                  key={u.id}
                  type="button"
                  className={activeUserId === u.id ? 'flypet-btn is-active' : 'flypet-btn'}
                  onClick={() => setActiveUserId(u.id)}
                >
                  {u.label} ({v >= 0 ? '+' : ''}{v.toFixed(2)})
                </button>
              );
            })}
          </div>

          <label className="flypet-slider-wrap">
            <span>밥그릇 {Math.round(bowlSlider * 100)}%</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={bowlSlider}
              onChange={(e) => applyBowlAmount(Number(e.target.value))}
            />
          </label>

          <label className="flypet-slider-wrap">
            <span>배고픔 {Math.round(hungerSlider * 100)}%</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={hungerSlider}
              onChange={(e) => {
                const v = Number(e.target.value);
                setHungerSlider(v);
                petRef.current?.set_hunger(v);
              }}
            />
          </label>

          <label className="flypet-slider-wrap">
            <span>배변 {Math.round(bladderSlider * 100)}%</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={bladderSlider}
              onChange={(e) => {
                const v = Number(e.target.value);
                setBladderSlider(v);
                petRef.current?.set_bladder(v);
              }}
            />
          </label>

          <div className="flypet-storage">
            <span>저장 {savedBytes !== null ? `${(savedBytes / 1024).toFixed(2)} KB` : '-'}</span>
            <button type="button" className="flypet-btn" onClick={handleManualSave}>
              저장
            </button>
            <button type="button" className="flypet-btn" onClick={handleReset}>
              초기화
            </button>
          </div>
        </div>
      </footer>
    </main>
  );
}
