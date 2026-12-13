/**
 * Typed WebAssembly client, multi-island FlyPet instance manager, and ~1.5 KB
 * localStorage persistence layer for `flypet-wasm` (FlyWire v783 352-neuron connectome).
 *
 * All island pets share a single lazily-initialized WASM module (`W_fly` 352x352 OnceLock),
 * while each `(islandId, petId)` pair keeps its own independent `FlyPet` instance and
 * persisted memory under `mogaesup.flypet.v1.${islandId}.${petId}`.
 */
import { gearCos, gearHypot, gearSin } from 'thousand/gear';
import initWasm, { FlyPet } from './pkg/flypet_wasm';
import {
  inferSpeciesFromBreed,
  isSpeciesId,
  speciesParamsJson,
  type SpeciesId,
} from './speciesRegistry';

export type FlyPetPreset = SpeciesId;

export const ACTION = {
  IDLE: 0,
  CALL: 1,
  PET: 2,
  TREAT: 3,
  PLAY: 4,
  STARTLE: 5,
  ABSENT: 6,
  DOOR_REUNION: 7,
  RELIEVE: 8,
} as const;

export type ActionCode = (typeof ACTION)[keyof typeof ACTION];

export const WTA_SLOT_LABELS = ['Owner', 'Toy', 'Food', 'Door'] as const;

export const PET_ACTION = {
  ROAM: 0,
  BALL_PLAY: 1,
  PROP_PLAY: 2,
  WATER_PLAY: 3,
  GRASS_SNIFF: 4,
  SOCIAL_BOND: 5,
  REST: 6,
  BROCA_SPEAK: 7,
} as const;

export type PetBehaviorActionCode = (typeof PET_ACTION)[keyof typeof PET_ACTION];

export const PET_ACTION_LABEL: Readonly<Record<number, string>> = {
  [PET_ACTION.ROAM]: '자유산책',
  [PET_ACTION.BALL_PLAY]: '공놀이',
  [PET_ACTION.PROP_PLAY]: '기물놀이',
  [PET_ACTION.WATER_PLAY]: '물놀이',
  [PET_ACTION.GRASS_SNIFF]: '풀숲탐색',
  [PET_ACTION.SOCIAL_BOND]: '친구와놀기',
  [PET_ACTION.REST]: '휴식',
  [PET_ACTION.BROCA_SPEAK]: '브로카발화',
};

export const PET_EMOTION = {
  FRUSTRATED: 0,
  COMPLAINING: 1,
  BARKING: 2,
  AFFECTION: 3,
  EXCITED: 4,
  HYPER_EXCITED: 5,
} as const;

export type PetEmotionCode = (typeof PET_EMOTION)[keyof typeof PET_EMOTION];

export interface PetEmotionMeta {
  readonly code: PetEmotionCode;
  readonly key: string;
  readonly labelKo: string;
  readonly motionHint: string;
}

export const PET_EMOTIONS: readonly PetEmotionMeta[] = [
  { code: 0, key: 'frustrated', labelKo: '답답', motionHint: 'spin_stomp' },
  { code: 1, key: 'complaining', labelKo: '불만', motionHint: 'turn_away_sulk' },
  { code: 2, key: 'barking', labelKo: '짖기', motionHint: 'jump_bark' },
  { code: 3, key: 'affection', labelKo: '애교', motionHint: 'wag_belly_nudge' },
  { code: 4, key: 'excited', labelKo: '신남', motionHint: 'hop_circle' },
  { code: 5, key: 'hyper_excited', labelKo: '매우신남', motionHint: 'zoomies_sparkle' },
];

export interface PetEnvInput {
  ball_dist?: number;
  ball_speed?: number;
  ball_interaction?: boolean;
  prop_dist?: number;
  prop_kind?: number;
  prop_interaction?: boolean;
  in_water?: boolean;
  water_dist?: number;
  in_grass?: boolean;
  grass_dist?: number;
  novelty?: number;
  peer_id_hash?: number;
  peer_dist?: number;
  peer_activity?: number;
  peer_interaction?: boolean;
  owner_dist?: number;
  user_talk_salience?: number;
  goal_blocked?: boolean;
  ignored_by_owner?: boolean;
  scolded?: number;
  praised?: number;
  urgent_need?: number;
  force_emotion?: number | null;
  allow_speak?: boolean;
}

export interface PrimarchCoreSummary {
  active: boolean;
  loaded_from_pmbf: boolean;
  num_neurons: number;
  num_edges: number;
  hot_ram_bytes: number;
  tick: number;
  last_spikes: number;
  last_kc_spikes: number;
  last_mbon_spikes: number;
  last_epg_spikes: number;
  last_dn_spikes: number;
  epg_heading_phase: number;
  last_effective_dopamine: number;
  action_drive_q8: number[];
}

export interface PetCognitionDecision {
  action: string;
  action_code: PetBehaviorActionCode;
  action_label: string;
  thalamus_primary: string;
  salience_q8: number;
  drives_q8: [number, number, number, number];
  peer_bond_q8: number;
  social_sub_mode: 'none' | 'sniff' | 'follow' | 'co_play' | 'co_rest' | string;
  pam_q8: number;
  ppl1_q8: number;
  broca_utterance: string | null;
  broca_fidelity_q8: number;
  broca_fluency_q8: number;
  broca_repaired: boolean;
  ca3_engrams: number;
  cerebellum_macros: number;
  broca_synapses: number;
  primarch_spikes?: number;
  primarch_epg_phase?: number;
  primarch_neurons?: number;
  emotion?: string;
  emotion_code?: PetEmotionCode;
  emotion_label?: string;
  emotion_motion?: string;
  emotion_intensity_q8?: number;
  autonomous_request?: boolean;
  speech_mode?: string;
  neuro_q8?: [number, number, number, number, number];
  all_ch24_stable: boolean;
}

export interface TokenCandidateScore {
  token: string;
  token_id: string;
  temporal_l_q8: number;
  ventral_v_q8: number;
  dorsal_d_q8: number;
  ba45_u_q8: number;
  ba44_u_q8: number;
  bg_go_q8: number;
  bg_nogo_q8: number;
  thalamus_open: boolean;
  motor_m_q8: number;
  motor_q8: number;
  wernicke_q8: number;
  upper_context_q8: number;
  ca3_assoc_q8: number;
  phonology_q8: number;
  owner_style_q8: number;
  gaba_inhibit_q8: number;
  total_q8: number;
}

export interface TokenStepTrace {
  sentence_idx: number;
  step_idx: number;
  prev2: string;
  prev: string;
  ba45_top: [string, number][];
  ba44_top: [string, number][];
  bg_winner_go_q8: number;
  bg_winner_nogo_q8: number;
  thalamus_gate_open: boolean;
  thalamus_open_count: number;
  selected_token: string;
  selected_id: string;
  selected_score: number;
  flinker_silencing_fired: boolean;
  silencing_i_sil_q8: number;
  efference_a_hat_q8: number;
  auditory_error_e_q8: number;
  top_candidates: TokenCandidateScore[];
}

export interface PetTalkOutcome {
  utterance: string;
  initial_utterance: string;
  fidelity_q8: number;
  fluency_q8: number;
  net_reward_q8: number;
  self_repaired: boolean;
  passed: boolean;
  clauses_planned: number;
  active_action: string;
  action_label: string;
  peer_bond_q8: number;
  ca3_engrams: number;
  broca_synapses: number;
  fast_imprint_active?: boolean;
  primarch_spikes?: number;
  emotion?: string;
  emotion_label?: string;
  emotion_motion?: string;
  speech_mode?: string;
  token_traces?: TokenStepTrace[];
  all_ch24_stable: boolean;
}

export interface PeerDialogueOutcome {
  replied: boolean;
  habituated: boolean;
  imitated: boolean;
  speech_mode: string;
  utterance: string;
  emotion: string;
  emotion_label: string;
  emotion_motion: string;
  peer_bond_q8: number;
  peer_attention_q8: number;
  turn_streak: number;
  pam_q8: number;
  all_ch24_stable: boolean;
}

export interface LunaLessonOutcome {
  cue: string;
  teacher_sentence: string;
  dog_utterance: string;
  fast_synapses_boosted: number;
  competitors_gaba_inhibited: number;
  pam_applied_q8: number;
  broca_fluency_q8: number;
  broca_fidelity_q8: number;
  emotion_label: string;
  lessons_total: number;
  all_ch24_stable: boolean;
}

export interface LunaCurriculumReport {
  topic: string;
  lessons_applied: number;
  broca_synapses_after: number;
  ca3_engrams_after: number;
  sample_dog_utterance: string;
  all_ch24_stable: boolean;
}

export interface BrainMemoryReport {
  tier: string;
  tier_label: string;
  primarch_bytes: number;
  shared_spine_bytes?: number;
  per_dog_primarch_bytes?: number;
  primarch_synapses: number;
  lower_broca_bytes: number;
  lower_broca_capacity: number;
  lower_broca_active: number;
  upper_broca_bytes: number;
  upper_broca_capacity: number;
  upper_broca_active: number;
  ca3_bytes: number;
  ca3_capacity: number;
  ca3_active: number;
  state_and_bridge_bytes: number;
  bridge_capacity: number;
  bridge_active: number;
  per_dog_sparse_bytes?: number;
  total_bytes: number;
  total_synapse_capacity: number;
  total_active_synapses: number;
  temporal_traces: number;
  dialogue_turns: number;
  discourse_links: number;
  discourse_energy_q8: number;
  cross_projections: number;
  last_fabric_spikes: number;
}

export interface PetDiscourseOutcome {
  utterance: string;
  sentences: string[];
  sentence_count: number;
  total_tokens: number;
  fidelity_q8: number;
  fluency_q8: number;
  remaining_discourse_energy_q8: number;
  natural_eos: boolean;
  phrase_loop_gaba_triggered: boolean;
  self_repaired: boolean;
  fast_imprint_active: boolean;
  active_action: string;
  action_label: string;
  emotion: string;
  emotion_label: string;
  emotion_motion: string;
  speech_mode: string;
  memory_report: BrainMemoryReport;
  token_traces?: TokenStepTrace[];
  all_ch24_stable: boolean;
}

export interface LunaDialogueOutcome {
  luna_paragraph: string;
  dog_reply: string;
  dog_sentences: string[];
  sentence_count: number;
  total_tokens: number;
  fast_synapses_boosted: number;
  competitors_gaba_inhibited: number;
  fabric_u64_updates: number;
  broca_fluency_q8: number;
  broca_fidelity_q8: number;
  emotion_label: string;
  emotion_motion: string;
  lessons_total: number;
  memory_report: BrainMemoryReport;
  token_traces?: TokenStepTrace[];
  all_ch24_stable: boolean;
}

export interface PetCortexSummary {
  active_action: number;
  action_label: string;
  drives_q8: [number, number, number, number];
  max_peer_bond_q8: number;
  peer_count: number;
  ca3_engrams: number;
  cerebellum_macros: number;
  broca_synapses: number;
  broca_consolidated: number;
  last_utterance: string;
  last_fidelity_q8: number;
  last_fluency_q8: number;
  total_experiences: number;
  total_broca_emissions: number;
  primarch?: PrimarchCoreSummary;
  emotion_code?: PetEmotionCode;
  emotion_label?: string;
  emotion_motion?: string;
  neuro_q8?: [number, number, number, number, number];
  luna_lessons_applied?: number;
  memory_report?: BrainMemoryReport;
  all_ch24_stable: boolean;
}

export interface VocabEntry {
  hash: number;
  label: string;
  slot: number;
  strength: number;
}

export interface HearWordResult {
  hash: number;
  label: string;
  matched_slot?: number | null;
  slot_scores: [number, number, number, number];
  strength: number;
  vocab: VocabEntry[];
}

export interface FlyPetSpeech {
  text: string;
  mode: 'pure' | 'broca';
  untilMs: number;
}

export interface FlyPetDialogueTurn {
  role: 'user' | 'pet';
  text: string;
}

/** Working dialogue memory window: 12 turns = 24 utterances. */
export const MAX_DIALOGUE_TURNS = 12;
export const MAX_DIALOGUE_UTTERANCES = MAX_DIALOGUE_TURNS * 2;

const SUMMARY_STOPWORDS: ReadonlySet<string> = new Set([
  '그냥',
  '근데',
  '진짜',
  '너무',
  '정말',
  '아까',
  '지금',
  '이거',
  '저거',
  '그거',
  '우리',
  '오늘',
  '조금',
  '많이',
  '여기',
  '거기',
  '있어',
  '없어',
  '그래',
  '응응',
  '안녕',
  '뭐해',
]);

const PROMISE_CUE_RE = /줄게|할게|갈게|가자|먹자|놀자|약속|이따|내일|다음에|줄래|볼래|챙겨|기다려/;
const WARM_CUE_RE = /좋아|사랑|고마|반가|신나|재밌|귀여|행복|보고싶|포근|최고/;
const TENSE_CUE_RE = /피곤|졸려|귀찮|놀랐|무서|미안|화났|서운|경계|굴더니|진짜야|싫어/;

/**
 * Compress dialogue turns evicted past the 12-turn (24-utterance) working window into
 * a compact 2-3 line summary capturing topics, promises, and emotional arc.
 */
export function compressDialogueOverflow(
  existingSummary: string,
  evicted: readonly FlyPetDialogueTurn[],
): string {
  if (evicted.length === 0) return existingSummary;

  const topics: string[] = [];
  const promises: string[] = [];
  let mood = '';

  for (const line of existingSummary.split('\n').map((l) => l.trim()).filter(Boolean)) {
    if (line.startsWith('주제:')) {
      for (const item of line.slice(3).split(',').map((s) => s.trim()).filter(Boolean)) {
        if (!topics.includes(item)) topics.push(item);
      }
    } else if (line.startsWith('약속:')) {
      for (const item of line.slice(3).split('/').map((s) => s.trim()).filter(Boolean)) {
        if (!promises.includes(item)) promises.push(item);
      }
    } else if (line.startsWith('분위기:')) {
      mood = line.slice(4).trim();
    }
  }

  let warmScore = 0;
  let tenseScore = 0;
  for (const turn of evicted) {
    const clean = turn.text.replace(/\s+/g, ' ').trim();
    if (!clean) continue;
    if (WARM_CUE_RE.test(clean)) warmScore += 1;
    if (TENSE_CUE_RE.test(clean)) tenseScore += 1;
    if (PROMISE_CUE_RE.test(clean)) {
      const snippet = clean.slice(0, 34);
      if (!promises.includes(snippet)) promises.push(snippet);
    }
    if (turn.role === 'user') {
      const words = clean
        .replace(/[!?.~,'"()[\]{}…]+/g, ' ')
        .split(/\s+/)
        .map((w) => w.trim())
        .filter((w) => w.length >= 2 && !SUMMARY_STOPWORDS.has(w));
      for (const w of words) {
        const tok = w.slice(0, 12);
        if (!topics.includes(tok)) topics.push(tok);
      }
    }
  }

  const keptTopics = topics.slice(-6);
  const keptPromises = promises.slice(-2);
  if (tenseScore > warmScore && tenseScore > 0) {
    mood = '약간 피곤하거나 서운·경계 섞인 흐름';
  } else if (warmScore > 0) {
    mood = '다정하고 편하게 농담 주고받는 흐름';
  } else if (!mood) {
    mood = '차분하게 일상을 나누는 흐름';
  }

  const lines: string[] = [];
  if (keptTopics.length > 0) lines.push(`주제: ${keptTopics.join(', ')}`);
  if (keptPromises.length > 0) lines.push(`약속: ${keptPromises.join(' / ')}`);
  lines.push(`분위기: ${mood}`);
  return lines.join('\n').slice(0, 280);
}

export type AffectionBehavior = 'none' | 'nudge' | 'belly_up' | 'cuddle' | 'gift_bring';
export type OwnerState = 'playful' | 'calm' | 'away';

export interface CausalEdge {
  cause: string;
  effect: string;
  weight: number;
  valence: number;
}

export interface NeuroIntrospection {
  rpe: number;
  synaptic_fatigue: number;
  dominant_drive: string;
  drift_summary: string;
  drift_vector: number[];
}

export type PrimarchId = 0 | 1 | 2 | 3;

export interface PrimarchMeta {
  readonly id: PrimarchId;
  readonly code: string;
  readonly labelKo: string;
  readonly summaryKo: string;
  readonly swatchHex: string;
}

export const PRIMARCH_PRESETS: readonly PrimarchMeta[] = [
  {
    id: 0,
    code: 'PRIMARCH_SOLAR',
    labelKo: '태양 (Solar)',
    summaryKo: '고활력·대담·쫑긋 귀·크림골드',
    swatchHex: '#ecd29e',
  },
  {
    id: 1,
    code: 'PRIMARCH_LUNA',
    labelKo: '달빛 (Luna)',
    summaryKo: '고애착·통통 복슬·라벤더·배까기',
    swatchHex: '#c6b4e6',
  },
  {
    id: 2,
    code: 'PRIMARCH_TERRA',
    labelKo: '대지 (Terra)',
    summaryKo: '느긋·수면욕·접힌 귀·민트모카',
    swatchHex: '#a8d8c2',
  },
  {
    id: 3,
    code: 'PRIMARCH_AETHER',
    labelKo: '에테르 (Aether)',
    summaryKo: '극대 호기심·모방·긴 꼬리·스카이',
    swatchHex: '#9ed2ea',
  },
];

export interface NeuralPhenotype {
  curiosity: number;
  bond_gain: number;
  skepticism_sens: number;
  vigor: number;
  stride_scale: number;
  sleep_drive: number;
  social_mimic: number;
  boldness: number;
  replay_gain: number;
  belly_up_bias: number;
  g_vis: number;
  r_target: number;
  eta_social: number;
  u_dep: number;
  tau_rec: number;
  sigma_cx: number;
  theta_dfb: number;
  theta_vocal: number;
  g_hunt: number;
}

export interface MorphologyPhenotype {
  chubbiness: number;
  ear_scale: number;
  ear_droop: number;
  tail_len: number;
  tail_curl: number;
  muzzle_ratio: number;
  coat_hue: number;
  pattern_amp: number;
  stride_scale: number;
  coat_hex: string;
  secondary_hex: string;
  blush_hex: string;
}

export interface PetPhenotype {
  generation: number;
  lineage_id: number;
  parent_lineages: [number, number];
  primarch_id: number | null;
  primarch_name: string;
  inbreeding_coeff: number;
  inbreeding_warning: boolean;
  epistasis_mode: 'normal' | 'albino_mask' | 'pastel_dilute' | string;
  expressed_loci: number[];
  epigenetic_bias: number[];
  neural: NeuralPhenotype;
  morphology: MorphologyPhenotype;
}

export interface MotorSynapse {
  context_hash: number;
  locomotion: number;
  posture: number;
  head_vocal: number;
  weight: number;
  consolidated: boolean;
}

export interface ClickerResult {
  kind: 'reward' | 'correct' | string;
  affected: number;
  delta_total: number;
  pam: number;
  ppl1: number;
  skepticism: number;
  active_combo: [number, number, number];
  habits: MotorSynapse[];
}

export const LOCO_CHANNEL_LABELS = [
  '정지',
  '폴짝',
  '우회전',
  '좌회전',
  '돌진',
  '뒷걸음',
  '옆걸음',
] as const;

export const POSTURE_CHANNEL_LABELS = [
  '기본',
  '앉기',
  '웅크리기',
  '배까기',
  '기지개',
  '일어서기',
] as const;

export const HEAD_VOCAL_CHANNEL_LABELS = [
  '응시',
  '갸우뚱',
  '끄덕',
  '털기',
  '울기',
  '코꿍',
] as const;

/** Format a compact Korean label for a 4-channel emergent motor combination (omitting neutral defaults). */
export function formatMotorComboKo(loco: number, posture: number, headVocal: number): string {
  const parts: string[] = [];
  if (loco > 0 && loco < LOCO_CHANNEL_LABELS.length) parts.push(LOCO_CHANNEL_LABELS[loco]!);
  if (posture > 0 && posture < POSTURE_CHANNEL_LABELS.length) parts.push(POSTURE_CHANNEL_LABELS[posture]!);
  if (headVocal > 0 && headVocal < HEAD_VOCAL_CHANNEL_LABELS.length) {
    parts.push(HEAD_VOCAL_CHANNEL_LABELS[headVocal]!);
  }
  return parts.length > 0 ? parts.join('+') : '대기';
}

export interface BreedResult {
  childStateJson: string;
  childPhenotype: PetPhenotype;
  parentAPhenotype: PetPhenotype;
  parentBPhenotype: PetPhenotype | null;
  generation: number;
  lineageId: number;
  inbreedingCoeff: number;
  inbreedingWarning: boolean;
}

export function readPetPhenotype(pet: FlyPet): PetPhenotype {
  return JSON.parse(pet.get_phenotype_json()) as PetPhenotype;
}

export interface FlyPetSnapshot {
  x: number;
  y: number;
  heading: number;
  epg_heading: number;
  bump_r: number;
  gaze_err_deg: number;
  dist_owner: number;
  dist_door: number;
  speed: number;
  omega: number;
  behavior_state: string;
  valence: number;
  pam: number;
  ppl1: number;
  x_hab: number;
  x_touch: number;
  x_hab_toy: number;
  lc10a: number;
  holding_toy: boolean;
  toy_x: number;
  toy_y: number;
  hunger: number;
  snpf: number;
  food_amount: number;
  sez_active: boolean;
  sez_osc: number;
  bladder: number;
  gaze_alert_target: string;
  u_wta: [number, number, number, number];
  wta_winner: number;
  is_darting: boolean;
  overstim: number;
  is_sleeping: boolean;
  wake_stretch_remaining?: number;
  sleep_pressure: number;
  exr1: number;
  arousal: number;
  need: number;
  vocal_active: boolean;
  cpg_wave: number;
  tail_amp: number;
  purr_amp: number;
  tail_osc: number;
  purr_osc: number;
  vocal: number;
  mbon_app: number;
  mbon_avd: number;
  dna02_l: number;
  dna02_r: number;
  kc_sparsity_pct: number;
  epg_ring: number[];
  epg: number[];
  delta7: number[];
  kc_active_idx: number[];
  kc_active_val: number[];
  utterance_hint: string;
  heard_word: string;
  matched_slot?: number | null;
  vocab: VocabEntry[];
  language_stage: number;
  language_maturity: number;
  recent_episodes: string[];
  drive_conflict: string;
  curiosity: number;
  style_tokens: string[];
  bond_depth: number;
  affection_behavior: string;
  owner_state: string;
  anticipated_slot?: number | null;
  recruitment_active: boolean;
  semantic_facts: string[];
  last_dream?: string | null;
  prediction_error: number;
  skepticism: number;
  expectation_broken: boolean;
  personality_drift: number;
  peer_bond: number;
  causal_edges: CausalEdge[];
  neuro_introspection: NeuroIntrospection;
  generation?: number;
  lineage_id?: number;
  inbreeding_coeff?: number;
  primarch_id?: number | null;
  ch_locomotion?: number;
  ch_posture?: number;
  ch_head_vocal?: number;
  ch_style_amp?: number;
  motor_progress?: number;
  motor_habits?: MotorSynapse[];
}

export interface FlyPetConnectomeInfo {
  source: string;
  n_units: number;
  w_fly_nnz: number;
  real_edges: number;
  real_contacts: number;
  pn_kc_nnz: number;
  kc_topk: number;
  ch24: {
    ch24_stable: boolean;
    lam_dc_global_inh: number;
    lam_f1_cos: number;
    lam_f1_sin: number;
    lam_f2_higher: number;
    dt_over_tau_linf: number;
  };
}

export interface UserProfile {
  id: number;
  label: string;
}

export const DEMO_USERS: readonly UserProfile[] = [
  { id: 0, label: '주인' },
  { id: 101, label: '이웃 A' },
  { id: 102, label: '이웃 B' },
  { id: 205, label: '방문자' },
];

export const BEHAVIOR_LABEL: Readonly<Record<string, string>> = {
  sleep: '수면 (dFB)',
  wake_stretch: '기지개 (기상)',
  dart: '급선회 회피 (Dart)',
  eating: '섭식 중 (SEZ CPG)',
  bladder_alert: '배변/산책 알림 (1Hz)',
  vocal_need: '발성 요구 (Vocal CPG)',
  fetch_return: '장난감 물어오기 (Owner WTA)',
  chase_toy: '장난감 사냥 (LC10a)',
  seek_food: '밥그릇 이동 (sNPF)',
  door_wait: '문 앞 대기 (PFNd/v)',
  retreat: '회피 / 휴식 (PPL1)',
  approach_wag: '꼬리 흔들며 접근',
  snuggle_purr: '안정 / 골골송',
  approach: '접근 중 (PFL3→DNa02)',
  roam: '자유 탐색',
};

export interface FlyPetActionPulse {
  action: ActionCode;
  strength: number;
  untilMs: number;
  targetX?: number;
  targetY?: number;
  userIdHash?: number;
}

export interface IslandPetOptions {
  breed?: string | null;
  preset?: FlyPetPreset;
  displayName?: string | null;
  initialPos?: readonly [number, number];
}

export interface IslandPetStepInput {
  dt: number;
  ownerX: number;
  ownerY: number;
  userIdHash: number;
  stimStrength?: number;
  actionCode?: ActionCode;
  nowMs?: number;
  /** True when driven by an active 3D/canvas render loop. */
  externalLoop?: boolean;
}

const STORAGE_PREFIX = 'mogaesup.flypet.v1.';
const CORTEX2_STORAGE_PREFIX = 'mogaesup.flypet.cortex2.v1.';
const AUTO_SAVE_DEBOUNCE_MS = 30000;
const UI_NOTIFY_INTERVAL_MS = 1500;
const CORTEX_STEP_INTERVAL_MS = 800;

export const PRIMARCH_PMBF_URL = '/primarch/primarch_v1_u64.pmbf';

let wasmInitPromise: Promise<void> | null = null;
let wasmReady = false;
let wasmFailed = false;
let cachedInfo: FlyPetConnectomeInfo | null = null;
let primarchBytesPromise: Promise<Uint8Array | null> | null = null;
let cachedPrimarchBytes: Uint8Array | null = null;

/** Fetch and cache the pruned `primarch_v1_u64.pmbf` binary once per browser session. */
export async function fetchPrimarchBinary(): Promise<Uint8Array | null> {
  if (cachedPrimarchBytes) return cachedPrimarchBytes;
  if (typeof fetch !== 'function' || typeof window === 'undefined') return null;
  if (!primarchBytesPromise) {
    primarchBytesPromise = fetch(PRIMARCH_PMBF_URL)
      .then(async (res) => {
        if (!res.ok) return null;
        const buf = await res.arrayBuffer();
        const bytes = new Uint8Array(buf);
        if (bytes.byteLength >= 128 && bytes[0] === 0x50 && bytes[1] === 0x4d && bytes[2] === 0x42 && bytes[3] === 0x46) {
          cachedPrimarchBytes = bytes;
          return bytes;
        }
        return null;
      })
      .catch(() => null);
  }
  return primarchBytesPromise;
}

/** Attach the pruned `primarch_v1_u64.pmbf` connectome to a live `FlyPet` WASM instance (falls back cleanly to bootstrap spine). */
export async function attachPrimarchToPet(pet: FlyPet): Promise<PrimarchCoreSummary | null> {
  try {
    const bytes = await fetchPrimarchBinary();
    if (bytes) {
      return pet.load_primarch_bytes(bytes) as PrimarchCoreSummary;
    }
    return pet.get_primarch_stats() as PrimarchCoreSummary;
  } catch {
    try {
      return pet.get_primarch_stats() as PrimarchCoreSummary;
    } catch {
      return null;
    }
  }
}

/** Mark WASM as already initialized (used in Node/Vitest tests after `initSync`). */
export function markFlyPetWasmReady(): void {
  wasmReady = true;
  wasmFailed = false;
  wasmInitPromise = Promise.resolve();
}

export function isFlyPetWasmReady(): boolean {
  return wasmReady;
}

export function hasFlyPetWasmFailed(): boolean {
  return wasmFailed;
}

/** Lazy one-time WASM initializer shared across all islands and pets. */
export async function ensureFlyPetWasm(): Promise<void> {
  if (wasmReady) return;
  if (!wasmInitPromise) {
    wasmInitPromise = initWasm()
      .then(() => {
        wasmReady = true;
        wasmFailed = false;
      })
      .catch((error: unknown) => {
        wasmFailed = true;
        wasmInitPromise = null;
        throw error;
      });
  }
  return wasmInitPromise;
}

/** Deterministic FNV-1a 32-bit hash mapping any account ID or guest tag to `user_id_hash`. */
export function hashUserId(userId?: string | null): number {
  const input = userId && userId.trim().length > 0 ? userId.trim() : 'guest';
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** Automatically maps breed/species label or slug to a registered first-wave species preset. */
export function inferPresetFromBreed(breed?: string | null): FlyPetPreset {
  return inferSpeciesFromBreed(breed);
}

export function storageKeyFor(preset: FlyPetPreset): string {
  return `${STORAGE_PREFIX}${preset}`;
}

export function islandStorageKey(islandId: string, petId: string): string {
  return `${STORAGE_PREFIX}${islandId}.${petId}`;
}

export function islandCortexStorageKey(islandId: string, petId: string): string {
  return `${CORTEX2_STORAGE_PREFIX}${islandId}.${petId}`;
}

function encodeByteLength(text: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).length;
  }
  return text.length;
}

export function savePetState(preset: FlyPetPreset, pet: FlyPet): number {
  const json = pet.export_state_json();
  try {
    window.localStorage.setItem(storageKeyFor(preset), json);
  } catch {
    // Ignore quota/private-mode errors cleanly
  }
  return encodeByteLength(json);
}

export function loadPetState(preset: FlyPetPreset, pet: FlyPet): number | null {
  try {
    const raw = window.localStorage.getItem(storageKeyFor(preset));
    if (!raw) return null;
    pet.import_state_json(raw);
    return encodeByteLength(raw);
  } catch {
    return null;
  }
}

export function clearPetState(preset: FlyPetPreset): void {
  try {
    window.localStorage.removeItem(storageKeyFor(preset));
  } catch {
    // Ignore storage access errors
  }
}

export function readConnectomeInfo(): FlyPetConnectomeInfo {
  if (!cachedInfo) {
    cachedInfo = JSON.parse(FlyPet.connectome_info_json()) as FlyPetConnectomeInfo;
  }
  return cachedInfo;
}

/**
 * A new brain for a species, from the knobs its registry entry gives: a species is that entry alone, and needs no
 * preset of its own in the engine.
 */
export function newSpeciesPet(preset: FlyPetPreset, seed: number): FlyPet {
  return FlyPet.new_custom(speciesParamsJson(preset), seed);
}

export function createFlyPet(preset: FlyPetPreset): { pet: FlyPet; restoredBytes: number | null } {
  const pet = newSpeciesPet(preset, 42);
  pet.set_door_pos(3.0, 0.0);
  const restoredBytes = loadPetState(preset, pet);
  return { pet, restoredBytes };
}

interface ToyWiggleState {
  centerX: number;
  centerY: number;
  untilMs: number;
  phase: number;
}

interface ManagedPetRecord {
  key: string;
  islandId: string;
  petId: string;
  displayName: string;
  preset: FlyPetPreset;
  pet: FlyPet;
  refs: number;
  snapshot: FlyPetSnapshot | null;
  foodAmount: number;
  foodFillSeq: number;
  foodCueUntilMs: number;
  lastBowlX: number;
  lastBowlY: number;
  bowlCoordsSynced: boolean;
  ownerAbsent: boolean;
  phenotype: PetPhenotype | null;
  savedBytes: number | null;
  pulse: FlyPetActionPulse | null;
  toyWiggle: ToyWiggleState | null;
  speech: FlyPetSpeech | null;
  dialogueHistory: FlyPetDialogueTurn[];
  conversationSummary: string;
  cortexInitialized: boolean;
  cortexDirty: boolean;
  cortexDecision: PetCognitionDecision | null;
  cortexSummary: PetCortexSummary | null;
  lastCortexStepMs: number;
  ballKickSeq: number;
  dirty: boolean;
  saveTimer: ReturnType<typeof setTimeout> | null;
  lastNotifyMs: number;
  lastExternalStepMs: number;
  listeners: Set<() => void>;
}

const DEFAULT_PULSE_MS: Readonly<Record<number, number>> = {
  [ACTION.CALL]: 4500,
  [ACTION.PET]: 1400,
  [ACTION.TREAT]: 1600,
  [ACTION.PLAY]: 1400,
  [ACTION.STARTLE]: 950,
  [ACTION.DOOR_REUNION]: 1400,
  [ACTION.RELIEVE]: 1200,
};

/**
 * Multi-island, multi-pet manager sharing a single WASM `W_fly` connectome table.
 * Each `(islandId, petId)` entry owns an independent `FlyPet` instance persisted at
 * `mogaesup.flypet.v1.${islandId}.${petId}`.
 */
export class FlyPetManager {
  private readonly pets = new Map<string, ManagedPetRecord>();
  private readonly pendingPulses = new Map<string, FlyPetActionPulse>();
  private readonly pendingListeners = new Map<string, Set<() => void>>();
  private readonly lastPeerSyncMs = new Map<string, number>();
  private unloadBound = false;
  private notifyBatchDepth = 0;
  private readonly deferredNotifyRecords = new Set<ManagedPetRecord>();

  /** Coalesce multiple synchronous state mutations (e.g. chat turn) into one React notification. */
  beginNotifyBatch(): void {
    this.notifyBatchDepth += 1;
  }

  /** Flush any coalesced React notifications queued during `beginNotifyBatch()`. */
  endNotifyBatch(): void {
    if (this.notifyBatchDepth > 0) this.notifyBatchDepth -= 1;
    if (this.notifyBatchDepth === 0 && this.deferredNotifyRecords.size > 0) {
      const records = Array.from(this.deferredNotifyRecords);
      this.deferredNotifyRecords.clear();
      for (const rec of records) {
        for (const listener of rec.listeners) listener();
      }
    }
  }

  private bindUnload(): void {
    if (this.unloadBound || typeof window === 'undefined') return;
    this.unloadBound = true;
    const flush = () => this.saveAll();
    window.addEventListener('pagehide', flush);
    window.addEventListener('beforeunload', flush);
  }

  private keyOf(islandId: string, petId: string): string {
    return islandStorageKey(islandId, petId);
  }

  async init(): Promise<void> {
    this.bindUnload();
    await Promise.all([ensureFlyPetWasm(), fetchPrimarchBinary()]);
  }

  isReady(): boolean {
    return isFlyPetWasmReady();
  }

  /** Number of currently active island pet instances in memory. */
  get size(): number {
    return this.pets.size;
  }

  has(islandId: string, petId: string): boolean {
    return this.pets.has(this.keyOf(islandId, petId));
  }

  /**
   * Acquire (or reuse) the independent `FlyPet` instance for `(islandId, petId)`.
   * Restores persisted memory from `mogaesup.flypet.v1.${islandId}.${petId}` when present.
   */
  acquire(islandId: string, petId: string, options: IslandPetOptions = {}): FlyPet {
    this.bindUnload();
    const key = this.keyOf(islandId, petId);
    const existing = this.pets.get(key);
    if (existing) {
      existing.refs += 1;
      if (options.displayName && options.displayName.trim()) {
        existing.displayName = options.displayName.trim();
      }
      return existing.pet;
    }

    const fallbackPreset = options.preset ?? inferPresetFromBreed(options.breed);
    const seed = hashUserId(`${islandId}:${petId}`);

    let pet: FlyPet | null = null;
    let savedBytes: number | null = null;
    let preset: FlyPetPreset = fallbackPreset;

    try {
      const raw = typeof window !== 'undefined' ? window.localStorage.getItem(key) : null;
      if (raw) {
        pet = FlyPet.from_state_json(raw);
        savedBytes = encodeByteLength(raw);
        const restoredName = pet.preset_name();
        preset = isSpeciesId(restoredName) ? restoredName : fallbackPreset;
        // Preserve evolved epigenetic knobs (`"bp":`) or v4.1 custom genome (`"genome":`); otherwise refresh species defaults.
        if (isSpeciesId(restoredName) && !raw.includes('"bp":') && !raw.includes('"genome":')) {
          pet.set_params_json(speciesParamsJson(restoredName));
        }
      }
    } catch {
      pet = null;
      savedBytes = null;
    }

    if (!pet) {
      pet = newSpeciesPet(fallbackPreset, seed);
      preset = fallbackPreset;
      if (options.initialPos) {
        pet.reset_position(options.initialPos[0], options.initialPos[1], 0.35);
      }
    }
    pet.set_door_pos(2.4, 0.0);

    const listeners = this.pendingListeners.get(key) ?? new Set<() => void>();
    this.pendingListeners.delete(key);
    const pendingPulse = this.pendingPulses.get(key) ?? null;
    this.pendingPulses.delete(key);

    const record: ManagedPetRecord = {
      key,
      islandId,
      petId,
      displayName: options.displayName?.trim() || petId,
      preset,
      pet,
      refs: 1,
      snapshot: null,
      foodAmount: 0,
      foodFillSeq: 0,
      foodCueUntilMs: 0,
      lastBowlX: 0,
      lastBowlY: 0,
      bowlCoordsSynced: false,
      ownerAbsent: false,
      phenotype: readPetPhenotype(pet),
      savedBytes,
      pulse: pendingPulse,
      toyWiggle: null,
      speech: null,
      dialogueHistory: [],
      conversationSummary: '',
      cortexInitialized: false,
      cortexDirty: false,
      cortexDecision: null,
      cortexSummary: null,
      lastCortexStepMs: -Infinity,
      ballKickSeq: 0,
      dirty: false,
      saveTimer: null,
      lastNotifyMs: 0,
      lastExternalStepMs: 0,
      listeners,
    };
    this.pets.set(key, record);
    this.notify(record);
    return pet;
  }

  /**
   * Release one holder reference. Flushes persisted JSON immediately on final teardown;
   * defers via debounce timer while another holder keeps the instance alive (prevents UI toggle stalls).
   */
  release(islandId: string, petId: string): void {
    const key = this.keyOf(islandId, petId);
    const record = this.pets.get(key);
    if (!record) return;
    record.refs = Math.max(0, record.refs - 1);
    if (record.refs === 0) {
      if (record.dirty) this.flushRecord(record);
      if (record.saveTimer !== null) {
        clearTimeout(record.saveTimer);
        record.saveTimer = null;
      }
      if (record.listeners.size > 0) {
        this.pendingListeners.set(key, record.listeners);
      }
      record.pet.free();
      this.pets.delete(key);
    } else if (record.dirty) {
      this.scheduleSave(record);
    }
  }

  /** Immediately persist `(islandId, petId)` state via `export_state_json()`. */
  flushSave(islandId: string, petId: string): number | null {
    const record = this.pets.get(this.keyOf(islandId, petId));
    if (!record) return null;
    return this.flushRecord(record);
  }

  /** Flush all mounted island pets immediately (e.g. pagehide/unmount). */
  saveAll(): void {
    for (const record of this.pets.values()) {
      this.flushRecord(record);
    }
  }

  /** Advance one island pet by `dt` seconds and return its live connectome snapshot. */
  step(islandId: string, petId: string, input: IslandPetStepInput): FlyPetSnapshot | null {
    const record = this.pets.get(this.keyOf(islandId, petId));
    if (!record) return null;

    const nowMs = input.nowMs ?? (typeof performance !== 'undefined' ? performance.now() : Date.now());
    let actionCode: ActionCode = input.actionCode ?? ACTION.IDLE;
    let stimStrength = input.stimStrength ?? 0;
    let targetX = input.ownerX;
    let targetY = input.ownerY;
    let userIdHash = input.userIdHash;

    const pulse = record.pulse;
    if (pulse) {
      if (nowMs < pulse.untilMs) {
        if (actionCode === ACTION.IDLE) {
          actionCode = pulse.action;
          stimStrength = pulse.strength;
          if (pulse.targetX !== undefined && pulse.targetY !== undefined) {
            targetX = pulse.targetX;
            targetY = pulse.targetY;
          }
          if (pulse.userIdHash !== undefined) {
            userIdHash = pulse.userIdHash;
          }
        }
      } else {
        record.pulse = null;
      }
    }
    if (record.ownerAbsent && actionCode === ACTION.IDLE) {
      actionCode = ACTION.ABSENT;
      stimStrength = 0;
    }

    const prev = record.snapshot;
    if (record.toyWiggle) {
      if (nowMs < record.toyWiggle.untilMs) {
        record.toyWiggle.phase += input.dt * 9.0;
        const wx = record.toyWiggle.centerX + gearCos(record.toyWiggle.phase) * 0.42;
        const wy = record.toyWiggle.centerY + gearSin(record.toyWiggle.phase * 1.4) * 0.34;
        record.pet.set_toy(true, wx, wy, 2.2);
      } else {
        record.toyWiggle = null;
      }
    }

    const snap = record.pet.step(
      input.dt,
      targetX,
      targetY,
      stimStrength,
      userIdHash,
      actionCode,
    ) as FlyPetSnapshot;

    record.snapshot = snap;
    record.foodAmount = snap.food_amount;
    if (input.externalLoop) {
      record.lastExternalStepMs = nowMs;
    }
    this.syncIslandPeers(islandId, nowMs);

    record.dirty = true;
    this.scheduleSave(record);

    const stateChanged =
      !prev ||
      prev.behavior_state !== snap.behavior_state ||
      prev.is_sleeping !== snap.is_sleeping ||
      prev.vocal_active !== snap.vocal_active;
    const uiMetricChanged =
      !prev ||
      Math.round(prev.hunger * 100) !== Math.round(snap.hunger * 100) ||
      Math.round(prev.bladder * 100) !== Math.round(snap.bladder * 100) ||
      Math.round(prev.valence * 100) !== Math.round(snap.valence * 100) ||
      Math.round(prev.food_amount * 100) !== Math.round(snap.food_amount * 100);
    if (stateChanged || (uiMetricChanged && nowMs - record.lastNotifyMs >= UI_NOTIFY_INTERVAL_MS)) {
      record.lastNotifyMs = nowMs;
      this.notify(record);
    }

    return snap;
  }

  /** Queue an interaction stimulus pulse (Call/Pet/Treat/Play/Startle) for an island pet. */
  triggerAction(
    islandId: string,
    petId: string,
    action: ActionCode,
    options: {
      strength?: number;
      durationMs?: number;
      targetX?: number;
      targetY?: number;
      userIdHash?: number;
      nowMs?: number;
    } = {},
  ): void {
    const key = this.keyOf(islandId, petId);
    const nowMs = options.nowMs ?? (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const durationMs = options.durationMs ?? DEFAULT_PULSE_MS[action] ?? 1100;
    const pulse: FlyPetActionPulse = {
      action,
      strength: options.strength ?? 1.0,
      untilMs: nowMs + durationMs,
      ...(options.targetX !== undefined ? { targetX: options.targetX } : {}),
      ...(options.targetY !== undefined ? { targetY: options.targetY } : {}),
      ...(options.userIdHash !== undefined ? { userIdHash: options.userIdHash } : {}),
    };

    const record = this.pets.get(key);
    if (!record) {
      this.pendingPulses.set(key, pulse);
      return;
    }
    record.pulse = pulse;
    record.dirty = true;
    this.scheduleSave(record);
    this.notify(record);
  }

  /** Return the currently active queued pulse action (e.g. `ACTION.CALL`), or `null` if idle/expired. */
  getActivePulseAction(islandId: string, petId: string, nowMs?: number): { action: ActionCode; untilMs: number } | null {
    const key = this.keyOf(islandId, petId);
    const pulse = this.pets.get(key)?.pulse ?? this.pendingPulses.get(key) ?? null;
    if (!pulse) return null;
    const now = nowMs ?? (typeof performance !== 'undefined' ? performance.now() : Date.now());
    if (now >= pulse.untilMs) return null;
    return { action: pulse.action, untilMs: pulse.untilMs };
  }

  /** Rebase the WASM pet's local 2D coordinates without losing heading, memory, valence, or habits. */
  recenterLocalPosition(islandId: string, petId: string, x: number, y: number, heading: number): void {
    const record = this.pets.get(this.keyOf(islandId, petId));
    if (!record) return;
    record.pet.reset_position(x, y, heading);
  }

  /** Update the food bowl's local coordinates while preserving its current kibble fill level. */
  syncFoodBowlCoords(islandId: string, petId: string, x: number, y: number): void {
    const record = this.pets.get(this.keyOf(islandId, petId));
    if (!record) return;
    record.lastBowlX = x;
    record.lastBowlY = y;
    record.bowlCoordsSynced = true;
    const amt = record.snapshot ? record.snapshot.food_amount : record.foodAmount;
    record.pet.set_food_bowl(x, y, amt);
  }

  /** Throw a toy to `(x, y)` with initial speed (m/s) to drive LC10a visual hunting. */
  throwToy(islandId: string, petId: string, x: number, y: number, speed = 2.2): void {
    const record = this.pets.get(this.keyOf(islandId, petId));
    if (!record) return;
    record.toyWiggle = null;
    record.pet.set_toy(true, x, y, speed);
    record.dirty = true;
    this.scheduleSave(record);
    this.notify(record);
  }

  /** Oscillate a toy around `(x, y)` for `durationMs` to sustain LC10a motion excitation. */
  wiggleToy(islandId: string, petId: string, x: number, y: number, durationMs = 2600, nowMs?: number): void {
    const record = this.pets.get(this.keyOf(islandId, petId));
    if (!record) return;
    const now = nowMs ?? (typeof performance !== 'undefined' ? performance.now() : Date.now());
    record.toyWiggle = { centerX: x, centerY: y, untilMs: now + durationMs, phase: 0 };
    record.pet.set_toy(true, x, y, 2.2);
    record.dirty = true;
    this.scheduleSave(record);
    this.notify(record);
  }

  /** Fill the island pet's food bowl at `(x, y)` (`amount` in `0..1`) for SEZ/sNPF feeding. */
  fillFoodBowl(islandId: string, petId: string, x: number, y: number, amount = 1.0, nowMs?: number): void {
    const record = this.pets.get(this.keyOf(islandId, petId));
    if (!record) return;
    const clamped = Math.max(0, Math.min(1, amount));
    const now = nowMs ?? (typeof performance !== 'undefined' ? performance.now() : Date.now());
    record.lastBowlX = x;
    record.lastBowlY = y;
    record.bowlCoordsSynced = true;
    record.pet.set_food_bowl(x, y, clamped);
    record.foodAmount = clamped;
    if (clamped > 0.01) {
      record.foodFillSeq += 1;
      record.foodCueUntilMs = Math.max(record.foodCueUntilMs, now + 10_000);
    } else {
      record.foodCueUntilMs = 0;
    }
    if (record.snapshot) {
      record.snapshot = {
        ...record.snapshot,
        food_amount: clamped,
        ...(clamped <= 0.01 ? { sez_active: false } : {}),
      };
    }
    record.dirty = true;
    this.scheduleSave(record);
    this.notify(record);
  }

  /**
   * Fill or adjust the bowl amount while keeping its last synced 3D coordinates intact.
   * When `stimulateAppetite` is true and `amount > 0.01`, ensures enough appetite (`>= 0.26`)
   * so the pet excitedly trots over and takes joyful bites right away.
   */
  fillFoodBowlPreservingCoords(
    islandId: string,
    petId: string,
    amount = 1.0,
    options: { fallbackX?: number; fallbackY?: number; stimulateAppetite?: boolean; nowMs?: number } = {},
  ): void {
    const record = this.pets.get(this.keyOf(islandId, petId));
    if (!record) return;
    const bx = record.bowlCoordsSynced ? record.lastBowlX : (options.fallbackX ?? 0);
    const by = record.bowlCoordsSynced ? record.lastBowlY : (options.fallbackY ?? 0);
    if (options.stimulateAppetite && amount > 0.01) {
      const curHunger = record.snapshot?.hunger ?? 0.25;
      if (curHunger < 0.26) {
        record.pet.set_hunger(0.28);
        if (record.snapshot) {
          record.snapshot = { ...record.snapshot, hunger: 0.28 };
        }
      }
      if (record.snapshot?.is_sleeping) {
        record.pet.set_sleep_pressure(0.08);
      }
    }
    this.fillFoodBowl(islandId, petId, bx, by, amount, options.nowMs);
  }

  /**
   * Trigger a responsive vocal/meal cue (e.g. when the owner says "맘마", "밥 먹자", "간식").
   * Immediately alerts CareGarden (`foodFillSeq` + `foodCueUntilMs`), wakes a sleeping pet,
   * and boosts appetite slightly if the bowl has kibble so the pet trots straight to eat.
   */
  triggerFoodCue(
    islandId: string,
    petId: string,
    options: { durationMs?: number; minHungerIfBowlFilled?: number; userIdHash?: number; nowMs?: number } = {},
  ): { bowlHasFood: boolean; hunger: number } {
    const record = this.pets.get(this.keyOf(islandId, petId));
    if (!record) return { bowlHasFood: false, hunger: 0 };
    const now = options.nowMs ?? (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const durationMs = options.durationMs ?? 10_000;
    const foodAmount = record.snapshot ? record.snapshot.food_amount : record.foodAmount;
    const bowlHasFood = foodAmount > 0.01;
    let hunger = record.snapshot?.hunger ?? 0.25;

    if (record.snapshot?.is_sleeping) {
      record.pet.set_sleep_pressure(0.06);
    }
    if (bowlHasFood) {
      const minH = options.minHungerIfBowlFilled ?? 0.28;
      if (hunger < minH) {
        hunger = minH;
        record.pet.set_hunger(hunger);
      }
    }
    record.foodFillSeq += 1;
    record.foodCueUntilMs = Math.max(record.foodCueUntilMs, now + durationMs);
    if (record.snapshot) {
      record.snapshot = {
        ...record.snapshot,
        hunger,
      };
    }
    record.dirty = true;
    this.scheduleSave(record);
    this.notify(record);
    return { bowlHasFood, hunger };
  }

  /** Read live meal/food-cue signaling state for CareGarden's 3D locomotion loop. */
  getFoodCueState(
    islandId: string,
    petId: string,
    nowMs?: number,
  ): { fillSeq: number; cueActive: boolean; foodAmount: number } {
    const record = this.pets.get(this.keyOf(islandId, petId));
    if (!record) return { fillSeq: 0, cueActive: false, foodAmount: 0 };
    const now = nowMs ?? (typeof performance !== 'undefined' ? performance.now() : Date.now());
    return {
      fillSeq: record.foodFillSeq,
      cueActive: now < record.foodCueUntilMs,
      foodAmount: record.snapshot ? record.snapshot.food_amount : record.foodAmount,
    };
  }

  /** Empty the island pet's food bowl immediately (`amount = 0.0`) and halt any active feeding. */
  emptyFoodBowl(islandId: string, petId: string, x: number, y: number): void {
    this.fillFoodBowl(islandId, petId, x, y, 0.0);
  }

  /** Directly adjust internal hunger (`0..1`) from live care/lab controls. */
  setHunger(islandId: string, petId: string, hunger: number): void {
    const record = this.pets.get(this.keyOf(islandId, petId));
    if (!record) return;
    const clamped = Math.max(0, Math.min(1, hunger));
    record.pet.set_hunger(clamped);
    if (record.snapshot) {
      record.snapshot = { ...record.snapshot, hunger: clamped };
    }
    record.dirty = true;
    this.scheduleSave(record);
    this.notify(record);
  }

  /** Directly adjust internal bladder need (`0..1`) from live care/lab controls. */
  setBladder(islandId: string, petId: string, bladder: number): void {
    const record = this.pets.get(this.keyOf(islandId, petId));
    if (!record) return;
    const clamped = Math.max(0, Math.min(1, bladder));
    record.pet.set_bladder(clamped);
    if (record.snapshot) {
      record.snapshot = { ...record.snapshot, bladder: clamped };
    }
    record.dirty = true;
    this.scheduleSave(record);
    this.notify(record);
  }

  /** Directly adjust circadian sleep pressure (`0..1`, >= 0.72 enters sleep, <= 0.1 wakes). */
  setSleepPressure(islandId: string, petId: string, pressure: number): void {
    const record = this.pets.get(this.keyOf(islandId, petId));
    if (!record) return;
    const clamped = Math.max(0, Math.min(1, pressure));
    record.pet.set_sleep_pressure(clamped);
    if (record.snapshot) {
      record.snapshot = { ...record.snapshot, sleep_pressure: clamped };
    }
    record.dirty = true;
    this.scheduleSave(record);
    this.notify(record);
  }

  /** Toggle owner absence (`외출` -> door waiting via `ACTION.ABSENT`, `귀가` -> `ACTION.DOOR_REUNION`). */
  setAbsent(islandId: string, petId: string, absent: boolean, userIdHash?: number): void {
    const record = this.pets.get(this.keyOf(islandId, petId));
    if (!record) return;
    const wasAbsent = record.ownerAbsent;
    record.ownerAbsent = absent;
    if (absent) {
      record.pulse = null;
    } else if (wasAbsent) {
      this.triggerAction(islandId, petId, ACTION.DOOR_REUNION, {
        strength: 1.0,
        durationMs: 1800,
        ...(userIdHash !== undefined ? { userIdHash } : {}),
      });
    }
    record.dirty = true;
    this.scheduleSave(record);
    this.notify(record);
  }

  /** Return true when the island pet is currently in `외출 (문 앞 대기)` mode. */
  isAbsent(islandId: string, petId: string): boolean {
    return this.pets.get(this.keyOf(islandId, petId))?.ownerAbsent ?? false;
  }

  /** Update the pee-pad / walk landmark position for 1 Hz gaze alternation. */
  setPadPos(islandId: string, petId: string, x: number, y: number): void {
    const record = this.pets.get(this.keyOf(islandId, petId));
    if (!record) return;
    record.pet.set_pad_pos(x, y);
  }

  /** Relieve bladder/walk need immediately (`bladder = 0` + PAM reward pulse). */
  relieveBladder(islandId: string, petId: string, userIdHash?: number): void {
    const record = this.pets.get(this.keyOf(islandId, petId));
    if (record) {
      record.pet.relieve_bladder();
      this.flushRecord(record);
    }
    this.triggerAction(islandId, petId, ACTION.RELIEVE, {
      strength: 1.0,
      ...(userIdHash !== undefined ? { userIdHash } : {}),
    });
  }

  /** v2.5 pure-connectome word input: projects `wordHash` into PN->KC and drives matched WTA slot. */
  hearWord(islandId: string, petId: string, wordHash: number, rawLabel: string): HearWordResult | null {
    const record = this.pets.get(this.keyOf(islandId, petId));
    if (!record) return null;
    const res = record.pet.hear_word(wordHash, rawLabel) as HearWordResult;
    record.dirty = true;
    this.scheduleSave(record);
    this.notify(record);
    return res;
  }

  /** v2.7 multi-keyword KC superposition (up to 3 tokens from a sentence). */
  hearPhrase(
    islandId: string,
    petId: string,
    tokens: ReadonlyArray<{ hash: number; label: string }>,
  ): HearWordResult | null {
    const record = this.pets.get(this.keyOf(islandId, petId));
    if (!record) return null;
    const res = record.pet.hear_phrase(JSON.stringify(tokens.slice(0, 3))) as HearWordResult;
    record.dirty = true;
    this.scheduleSave(record);
    this.notify(record);
    return res;
  }

  /** v2.7 bind active social speaker label (e.g. `"주인"`, `"이웃 A"`) for Who+What episodic memory. */
  setActorLabel(islandId: string, petId: string, label: string): void {
    const record = this.pets.get(this.keyOf(islandId, petId));
    if (!record) return;
    record.pet.set_actor_label(label);
  }

  /** Stage 5 explicit unlock toggle for transcendent introspection (`language_stage = 5`). */
  unlockStage5(islandId: string, petId: string, enabled: boolean): void {
    const record = this.pets.get(this.keyOf(islandId, petId));
    if (!record) return;
    record.pet.unlock_stage5(enabled);
    record.dirty = true;
    this.scheduleSave(record);
    this.notify(record);
  }

  /** v4.0 direct peer observation call forwarding `(peerIdHash, pos, slot, word)` into `observe_peer`. */
  observePeer(
    islandId: string,
    petId: string,
    peerIdHash: number,
    peerX: number,
    peerY: number,
    peerSlot: number,
    peerWordHash: number,
    peerWordLabel: string,
  ): boolean {
    const record = this.pets.get(this.keyOf(islandId, petId));
    if (!record) return false;
    const transferred = record.pet.observe_peer(
      peerIdHash,
      peerX,
      peerY,
      peerSlot,
      peerWordHash,
      peerWordLabel,
    );
    if (transferred) {
      record.dirty = true;
      this.scheduleSave(record);
    }
    return transferred;
  }

  /**
   * v4.0 multi-pet social contagion sync: when 2+ pets inhabit the same island,
   * cross-feeds each pair's live position, active WTA slot, and strongest/spoken word via `observe_peer`.
   */
  syncIslandPeers(islandId: string, nowMs?: number, force = false): number {
    const peers: ManagedPetRecord[] = [];
    for (const record of this.pets.values()) {
      if (record.islandId === islandId && record.snapshot) {
        peers.push(record);
      }
    }
    if (peers.length < 2) return 0;

    const now = nowMs ?? (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const lastSync = this.lastPeerSyncMs.get(islandId) ?? -Infinity;
    if (!force && now - lastSync < 450) return 0;
    this.lastPeerSyncMs.set(islandId, now);

    let transfers = 0;
    for (let i = 0; i < peers.length; i++) {
      const observer = peers[i]!;
      for (let j = 0; j < peers.length; j++) {
        if (i === j) continue;
        const source = peers[j]!;
        const sSnap = source.snapshot;
        if (!sSnap) continue;
        const slotEntry =
          sSnap.vocab?.find((v) => v.slot === sSnap.wta_winner && v.strength >= 0.15) ??
          sSnap.vocab?.[0];
        const wordLabel = slotEntry?.label ?? sSnap.heard_word ?? '';
        const wordHash = slotEntry?.hash ?? (wordLabel ? hashUserId(wordLabel.toLowerCase()) : 0);
        const peerIdHash = hashUserId(`peer:${source.islandId}:${source.petId}`);
        if (
          observer.pet.observe_peer(
            peerIdHash,
            sSnap.x,
            sSnap.y,
            sSnap.wta_winner,
            wordHash,
            wordLabel,
          )
        ) {
          try {
            observer.pet.set_peer_genetics_json(source.pet.export_state_json());
          } catch {
            // Ignore transient serialization error
          }
          observer.dirty = true;
          this.scheduleSave(observer);
          transfers += 1;
        }
      }
    }
    return transfers;
  }

  /** Return the nearest nearby peer's label/ID within 1.5m on the same island, if any. */
  getNearestPeerName(islandId: string, petId: string): string {
    const selfRec = this.pets.get(this.keyOf(islandId, petId));
    const selfSnap = selfRec?.snapshot;
    if (!selfSnap) return '';
    let bestName = '';
    let bestDist = 1.5;
    for (const rec of this.pets.values()) {
      if (rec.islandId !== islandId || rec.petId === petId || !rec.snapshot) continue;
      const d = gearHypot(rec.snapshot.x - selfSnap.x, rec.snapshot.y - selfSnap.y);
      if (d <= bestDist) {
        bestDist = d;
        bestName = rec.displayName || rec.petId;
      }
    }
    return bestName;
  }

  /** Append one turn to the pet's rolling 12-turn working dialogue memory (max 24 utterances), compressing overflow into `conversationSummary`. */
  pushDialogueTurn(islandId: string, petId: string, role: 'user' | 'pet', text: string): void {
    const record = this.pets.get(this.keyOf(islandId, petId));
    const trimmed = text.trim();
    if (!record || !trimmed) return;
    record.dialogueHistory.push({ role, text: trimmed.slice(0, 420) });
    if (record.dialogueHistory.length > MAX_DIALOGUE_UTTERANCES) {
      const evicted = record.dialogueHistory.splice(
        0,
        record.dialogueHistory.length - MAX_DIALOGUE_UTTERANCES,
      );
      record.conversationSummary = compressDialogueOverflow(record.conversationSummary, evicted);
    }
  }

  /** Read the pet's rolling 12-turn working dialogue memory (up to 24 utterances). */
  getDialogueHistory(islandId: string, petId: string): readonly FlyPetDialogueTurn[] {
    return this.pets.get(this.keyOf(islandId, petId))?.dialogueHistory ?? [];
  }

  /** Read the compressed 2-3 line summary of turns evicted beyond the 12-turn working window. */
  getConversationSummary(islandId: string, petId: string): string {
    return this.pets.get(this.keyOf(islandId, petId))?.conversationSummary ?? '';
  }

  /** Publish a live speech bubble line (from pure mode or Broca LLM) for both UI panels and 3D CareGarden. */
  setSpeech(
    islandId: string,
    petId: string,
    text: string,
    mode: 'pure' | 'broca',
    durationMs = 5000,
    nowMs?: number,
  ): void {
    const record = this.pets.get(this.keyOf(islandId, petId));
    if (!record) return;
    const now = nowMs ?? (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const trimmed = text.trim();
    record.speech = trimmed ? { text: trimmed, mode, untilMs: now + durationMs } : null;
    this.notify(record);
  }

  /** Read the active speech bubble line if not yet expired. */
  getSpeech(islandId: string, petId: string, nowMs?: number): FlyPetSpeech | null {
    const record = this.pets.get(this.keyOf(islandId, petId));
    if (!record?.speech) return null;
    const now = nowMs ?? (typeof performance !== 'undefined' ? performance.now() : Date.now());
    if (now >= record.speech.untilMs) {
      record.speech = null;
      return null;
    }
    return record.speech;
  }

  /** Switch species tuning parameters (`"dog"` | `"cat"`) while keeping learned synaptic weights. */
  setPreset(islandId: string, petId: string, preset: FlyPetPreset): void {
    const record = this.pets.get(this.keyOf(islandId, petId));
    if (!record) return;
    record.pet.set_params_json(speciesParamsJson(preset));
    record.preset = preset;
    record.phenotype = readPetPhenotype(record.pet);
    this.flushRecord(record);
    this.notify(record);
  }

  /** v4.1 Read the live neural + 3D morphological phenotype for `(islandId, petId)`. */
  getPhenotype(islandId: string, petId: string): PetPhenotype | null {
    const record = this.pets.get(this.keyOf(islandId, petId));
    if (!record) return null;
    if (!record.phenotype) {
      record.phenotype = readPetPhenotype(record.pet);
    }
    return record.phenotype;
  }

  /** v4.1 Apply one of the 4 founder Primarchs (`0..=3`) to `(islandId, petId)` live. */
  applyPrimarch(islandId: string, petId: string, presetId: PrimarchId): PetPhenotype | null {
    const record = this.pets.get(this.keyOf(islandId, petId));
    if (!record) return null;
    record.pet.apply_primarch(presetId);
    record.phenotype = readPetPhenotype(record.pet);
    this.flushRecord(record);
    this.notify(record);
    return record.phenotype;
  }

  /** v4.2 Universal clicker positive reinforcement (PAM + 2.5s eligibility trace credit). */
  clickerReward(islandId: string, petId: string): ClickerResult | null {
    const record = this.pets.get(this.keyOf(islandId, petId));
    if (!record) return null;
    const res = record.pet.clicker_reward() as ClickerResult;
    if (record.snapshot) {
      record.snapshot = {
        ...record.snapshot,
        pam: Math.max(record.snapshot.pam, res.pam),
        skepticism: res.skepticism,
        motor_habits: res.habits,
      };
    }
    record.dirty = true;
    this.scheduleSave(record);
    this.notify(record);
    return res;
  }

  /** v4.2 Universal clicker gentle correction (mild PPL1 + 2.5s trace suppression without skepticism spike). */
  clickerCorrect(islandId: string, petId: string): ClickerResult | null {
    const record = this.pets.get(this.keyOf(islandId, petId));
    if (!record) return null;
    const res = record.pet.clicker_correct() as ClickerResult;
    if (record.snapshot) {
      record.snapshot = {
        ...record.snapshot,
        ppl1: Math.max(record.snapshot.ppl1, res.ppl1),
        skepticism: res.skepticism,
        ch_locomotion: res.active_combo[0],
        ch_posture: res.active_combo[1],
        ch_head_vocal: res.active_combo[2],
        motor_habits: res.habits,
      };
    }
    record.dirty = true;
    this.scheduleSave(record);
    this.notify(record);
    return res;
  }

  /** v4.1 Return active sibling/peer records sharing the same island (`petId !== self`). */
  getIslandPeers(islandId: string, petId: string): Array<{ petId: string; preset: FlyPetPreset; phenotype: PetPhenotype | null }> {
    const out: Array<{ petId: string; preset: FlyPetPreset; phenotype: PetPhenotype | null }> = [];
    for (const rec of this.pets.values()) {
      if (rec.islandId === islandId && rec.petId !== petId) {
        out.push({ petId: rec.petId, preset: rec.preset, phenotype: rec.phenotype });
      }
    }
    return out;
  }

  /**
   * v4.1 Breed `(islandId, petId)` with a nearby island peer (or cached partner genetics),
   * replacing `(islandId, petId)` with the newly born Gen N+1 descendant when `adoptChild = true`.
   */
  breedWithPeer(
    islandId: string,
    petId: string,
    options: { peerPetId?: string; seed?: number; adoptChild?: boolean } = {},
  ): BreedResult | null {
    const record = this.pets.get(this.keyOf(islandId, petId));
    if (!record) return null;

    let peerRec: ManagedPetRecord | null = null;
    if (options.peerPetId) {
      peerRec = this.pets.get(this.keyOf(islandId, options.peerPetId)) ?? null;
    } else {
      for (const candidate of this.pets.values()) {
        if (candidate.islandId === islandId && candidate.petId !== petId) {
          peerRec = candidate;
          break;
        }
      }
    }

    const parentAPhenotype = readPetPhenotype(record.pet);
    let parentBPhenotype: PetPhenotype | null = null;
    if (peerRec) {
      parentBPhenotype = readPetPhenotype(peerRec.pet);
      record.pet.set_peer_genetics_json(peerRec.pet.export_state_json());
    }

    const seedNum = options.seed ?? ((Date.now() ^ hashUserId(`${islandId}:${petId}:${parentAPhenotype.generation}`)) >>> 0);
    const childStateJson = record.pet.breed_with_peer(BigInt(seedNum));
    const childPet = FlyPet.from_state_json(childStateJson);
    const childPhenotype = readPetPhenotype(childPet);

    if (options.adoptChild !== false) {
      childPet.set_door_pos(2.4, 0.0);
      record.pet.free();
      record.pet = childPet;
      record.phenotype = childPhenotype;
      record.snapshot = null;
      this.flushRecord(record);
      this.notify(record);
    } else {
      childPet.free();
    }

    return {
      childStateJson,
      childPhenotype,
      parentAPhenotype,
      parentBPhenotype,
      generation: childPhenotype.generation,
      lineageId: childPhenotype.lineage_id,
      inbreedingCoeff: childPhenotype.inbreeding_coeff,
      inbreedingWarning: childPhenotype.inbreeding_warning,
    };
  }

  /** Clear persisted memory for `(islandId, petId)` and recreate a fresh connectome brain. */
  resetPet(islandId: string, petId: string, preset?: FlyPetPreset): void {
    const key = this.keyOf(islandId, petId);
    try {
      window.localStorage.removeItem(key);
      window.localStorage.removeItem(islandCortexStorageKey(islandId, petId));
    } catch {
      // Ignore storage access errors
    }
    const record = this.pets.get(key);
    if (!record) return;
    const nextPreset = preset ?? record.preset;
    const seed = hashUserId(`${islandId}:${petId}`);
    record.pet.free();
    record.pet = newSpeciesPet(nextPreset, seed);
    record.pet.set_door_pos(2.4, 0.0);
    record.preset = nextPreset;
    record.phenotype = readPetPhenotype(record.pet);
    record.snapshot = null;
    record.foodAmount = 0;
    record.foodCueUntilMs = 0;
    record.ownerAbsent = false;
    record.pulse = null;
    record.dialogueHistory = [];
    record.conversationSummary = '';
    record.cortexInitialized = false;
    record.cortexDecision = null;
    record.cortexSummary = null;
    record.lastCortexStepMs = -Infinity;
    this.flushRecord(record);
    this.notify(record);
  }

  private ensureCortexReady(record: ManagedPetRecord): void {
    if (record.cortexInitialized) return;
    try {
      if (typeof window !== 'undefined') {
        const raw = window.localStorage.getItem(islandCortexStorageKey(record.islandId, record.petId));
        if (raw) {
          record.pet.import_cortex_json(raw);
        }
      }
    } catch {
      // Fall back cleanly to fresh grounded pet cortex if legacy storage is corrupted.
    }
    record.pet.init_pet_cortex();
    record.cortexInitialized = true;
    try {
      record.cortexSummary = record.pet.get_pet_cortex_summary() as PetCortexSummary;
    } catch {
      record.cortexSummary = null;
    }
    // Attach preloaded `primarch_v1_u64.pmbf` synchronously during boot warmup so zero steady-state Long Tasks occur!
    const petRef = record.pet;
    if (cachedPrimarchBytes) {
      try {
        petRef.load_primarch_bytes(cachedPrimarchBytes);
        record.cortexSummary = petRef.get_pet_cortex_summary() as PetCortexSummary;
      } catch {
        // Fallback cleanly to bootstrap spine
      }
    } else {
      void attachPrimarchToPet(petRef).then((stats) => {
        if (stats && this.pets.get(record.key)?.pet === petRef) {
          try {
            record.cortexSummary = petRef.get_pet_cortex_summary() as PetCortexSummary;
            this.notify(record);
          } catch {
            // Ignore if pet was disposed while binary was loading.
          }
        }
      });
    }
  }

  /**
   * Step the embedded `gear-cortex` v0.8.1 pet brain (Thalamus, Basal Ganglia, Hippocampus CA3,
   * Cerebellum & 2-tier BrocaArea with IDF damping, semantic anchor locking & owner style learning)
   * with live 3D island affordance sensors.
   * Throttled to ~4 Hz unless `force` or a direct contact interaction occurred.
   */
  stepPetEnv(
    islandId: string,
    petId: string,
    env: PetEnvInput,
    options: { force?: boolean; nowMs?: number } = {},
  ): PetCognitionDecision | null {
    const record = this.pets.get(this.keyOf(islandId, petId));
    if (!record) return null;
    const now = options.nowMs ?? (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const salientEvent = Boolean(
      options.force || env.ball_interaction || env.prop_interaction || env.peer_interaction,
    );
    if (!salientEvent && now - record.lastCortexStepMs < CORTEX_STEP_INTERVAL_MS) {
      return record.cortexDecision;
    }
    this.ensureCortexReady(record);
    record.lastCortexStepMs = now;
    try {
      const decision = record.pet.step_pet_env(JSON.stringify(env)) as PetCognitionDecision;
      record.cortexDecision = decision;
      record.cortexSummary = record.pet.get_pet_cortex_summary() as PetCortexSummary;
      if (decision.broca_utterance && decision.broca_utterance.trim()) {
        const activeSpeech = this.getSpeech(islandId, petId, now);
        // Never overwrite an active fresh user-chat response, but show spontaneous Broca thoughts!
        if (!activeSpeech) {
          record.speech = {
            text: decision.broca_utterance.trim(),
            mode: 'broca',
            untilMs: now + 5600,
          };
        }
      }
      if (record.snapshot && decision.peer_bond_q8 > 0) {
        const bondFloat = decision.peer_bond_q8 / 256;
        if (bondFloat > record.snapshot.peer_bond) {
          record.snapshot = { ...record.snapshot, peer_bond: bondFloat };
        }
      }
      record.dirty = true;
      this.scheduleSave(record);
      if (now - record.lastNotifyMs >= UI_NOTIFY_INTERVAL_MS || decision.broca_utterance) {
        record.lastNotifyMs = now;
        this.notify(record);
      }
      return decision;
    } catch {
      return record.cortexDecision;
    }
  }

  /** Pre-warm the embedded `gear-cortex` WASM brain asynchronously during boot so first user chat has 0 Long Task stall. */
  warmupPetCortex(islandId: string, petId: string): boolean {
    const record = this.pets.get(this.keyOf(islandId, petId));
    if (!record) return false;
    this.ensureCortexReady(record);
    return record.cortexInitialized;
  }

  /** Run the real `gear-cortex` v0.7 `/talk` closed loop with Dual-Reward self-listening & Self-Repair. */
  talkWithCortex(islandId: string, petId: string, userInput: string): PetTalkOutcome | null {
    const record = this.pets.get(this.keyOf(islandId, petId));
    if (!record) return null;
    this.ensureCortexReady(record);
    try {
      const res = record.pet.cortex_talk(userInput) as PetTalkOutcome;
      record.cortexSummary = record.pet.get_pet_cortex_summary() as PetCortexSummary;
      record.dirty = true;
      record.cortexDirty = true;
      this.scheduleSave(record);
      this.notify(record);
      return res;
    } catch {
      return null;
    }
  }

  getCortexDecision(islandId: string, petId: string): PetCognitionDecision | null {
    return this.pets.get(this.keyOf(islandId, petId))?.cortexDecision ?? null;
  }

  getCortexSummary(islandId: string, petId: string): PetCortexSummary | null {
    return this.pets.get(this.keyOf(islandId, petId))?.cortexSummary ?? null;
  }

  /** Signal CareGarden to kick/roll the physical 3D island ball playfully. */
  kickIslandBall(islandId: string, petId: string): void {
    const record = this.pets.get(this.keyOf(islandId, petId));
    if (!record) return;
    record.ballKickSeq += 1;
    this.notify(record);
  }

  getBallKickSeq(islandId: string, petId: string): number {
    return this.pets.get(this.keyOf(islandId, petId))?.ballKickSeq ?? 0;
  }

  getSnapshot(islandId: string, petId: string): FlyPetSnapshot | null {
    return this.pets.get(this.keyOf(islandId, petId))?.snapshot ?? null;
  }

  getPreset(islandId: string, petId: string): FlyPetPreset {
    return this.pets.get(this.keyOf(islandId, petId))?.preset ?? 'dog';
  }

  getSavedBytes(islandId: string, petId: string): number | null {
    return this.pets.get(this.keyOf(islandId, petId))?.savedBytes ?? null;
  }

  isExternallyDriven(islandId: string, petId: string, nowMs?: number): boolean {
    const record = this.pets.get(this.keyOf(islandId, petId));
    if (!record || record.lastExternalStepMs === 0) return false;
    const now = nowMs ?? (typeof performance !== 'undefined' ? performance.now() : Date.now());
    return now - record.lastExternalStepMs < 350;
  }

  probeUserValence(islandId: string, petId: string, userIdHash: number): number {
    const record = this.pets.get(this.keyOf(islandId, petId));
    return record ? record.pet.probe_user_valence(userIdHash) : 0;
  }

  subscribe(islandId: string, petId: string, listener: () => void): () => void {
    const key = this.keyOf(islandId, petId);
    const record = this.pets.get(key);
    if (record) {
      record.listeners.add(listener);
      return () => {
        record.listeners.delete(listener);
      };
    }
    let set = this.pendingListeners.get(key);
    if (!set) {
      set = new Set();
      this.pendingListeners.set(key, set);
    }
    set.add(listener);
    return () => {
      const current = this.pets.get(key)?.listeners ?? this.pendingListeners.get(key);
      current?.delete(listener);
    };
  }

  disposeAll(): void {
    for (const record of this.pets.values()) {
      this.flushRecord(record);
      if (record.saveTimer !== null) {
        clearTimeout(record.saveTimer);
        record.saveTimer = null;
      }
      record.pet.free();
    }
    this.pets.clear();
    this.pendingPulses.clear();
    this.pendingListeners.clear();
    this.lastPeerSyncMs.clear();
  }

  private scheduleSave(record: ManagedPetRecord): void {
    if (record.saveTimer !== null) return;
    record.saveTimer = setTimeout(() => {
      record.saveTimer = null;
      if (record.dirty) {
        this.flushRecord(record);
      }
    }, AUTO_SAVE_DEBOUNCE_MS);
  }

  private flushRecord(record: ManagedPetRecord): number {
    if (record.saveTimer !== null) {
      clearTimeout(record.saveTimer);
      record.saveTimer = null;
    }
    const json = record.pet.export_state_json();
    try {
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(record.key, json);
        if (record.cortexInitialized && record.cortexDirty) {
          const cortexJson = record.pet.export_cortex_json();
          if (cortexJson && cortexJson.length > 2) {
            window.localStorage.setItem(
              islandCortexStorageKey(record.islandId, record.petId),
              cortexJson,
            );
          }
          record.cortexDirty = false;
        }
      }
    } catch {
      // Ignore quota/private-mode errors cleanly
    }
    record.dirty = false;
    record.savedBytes = encodeByteLength(json);
    return record.savedBytes;
  }

  private notify(record: ManagedPetRecord): void {
    if (this.notifyBatchDepth > 0) {
      this.deferredNotifyRecords.add(record);
      return;
    }
    for (const listener of record.listeners) {
      listener();
    }
  }
}

/** App-wide singleton sharing one WASM connectome across every island pet. */
export const flyPetManager = new FlyPetManager();

export { FlyPet };
