import {
  MAX_DIALOGUE_UTTERANCES,
  type AffectionBehavior,
  type CausalEdge,
  type FlyPetDialogueTurn,
  type FlyPetSnapshot,
  type OwnerState,
  type VocabEntry,
} from './flypetClient';
import {
  COLLOCATION_VERB,
  attachJosa,
  composeLocalUtterance,
  createUtteranceHistory,
  getCollocationVerb,
  isSafeNounForJosa,
  resetLocalUtteranceHistory,
  resolveRegister,
  type CollocationVerbs,
  type JosaKind,
  type SpeechRegister,
  type UtteranceHistory,
} from './koreanPragmatics';
import { getSpecies, type SpeciesId } from './speciesRegistry';

export {
  COLLOCATION_VERB,
  attachJosa,
  composeLocalUtterance,
  createUtteranceHistory,
  getCollocationVerb,
  isSafeNounForJosa,
  resetLocalUtteranceHistory,
  resolveRegister,
  type CollocationVerbs,
  type JosaKind,
  type SpeechRegister,
  type UtteranceHistory,
};

export type LanguageMode = 'pure' | 'broca';
export type LanguageStage = 0 | 1 | 2 | 3 | 4 | 5;
export type WtaSlotName = 'Owner' | 'Toy' | 'Food' | 'Door';
export type DriveConflictCode =
  | ''
  | 'sleepy_and_hungry'
  | 'play_vs_hungry'
  | 'urgent_bladder_play'
  | 'tired_of_touch'
  | 'want_owner_but_wary';

export type DialogueTurn = FlyPetDialogueTurn;

const SLOT_NAMES: readonly WtaSlotName[] = ['Owner', 'Toy', 'Food', 'Door'];

export const LANGUAGE_STAGE_LABEL: Readonly<Record<LanguageStage, string>> = {
  0: 'Lv.0 옹알이',
  1: 'Lv.1 2어문',
  2: 'Lv.2 단문',
  3: 'Lv.3 3세 맥락 대화',
  4: 'Lv.4 예측·장기 기억',
  5: 'Lv.5 초월적 자기인식',
};

export const AFFECTION_LABEL: Readonly<Record<AffectionBehavior, string>> = {
  none: '평온',
  nudge: '애교 부비기',
  belly_up: '배 보이기',
  cuddle: '옆구리 밀착',
  gift_bring: '장난감 선물',
};

export const OWNER_STATE_LABEL: Readonly<Record<OwnerState, string>> = {
  playful: '활발함',
  calm: '차분함',
  away: '외출 중',
};

export const DRIVE_CONFLICT_LABEL: Readonly<Record<string, string>> = {
  sleepy_and_hungry: '졸림 × 배고픔 갈등',
  play_vs_hungry: '놀이 × 배고픔 갈등',
  urgent_bladder_play: '놀이 × 배변 급함',
  tired_of_touch: '애착 × 접촉 피로',
  want_owner_but_wary: '호기심 × 경계',
};

export interface BrocaVocabItem {
  readonly label: string;
  readonly slot: WtaSlotName;
  readonly strength: number;
}

export interface BrocaNeuroIntrospection {
  readonly rpe: number;
  readonly synapticFatigue: number;
  readonly dominantDrive: string;
  readonly driftSummary: string;
  readonly driftVector: readonly number[];
}

export interface BrocaSnapshotInput {
  readonly species: SpeciesId;
  readonly isOwner: boolean;
  readonly speakerLabel?: string;
  readonly valence: number;
  readonly hunger: number;
  readonly bladder: number;
  readonly x_hab: number;
  readonly pam: number;
  readonly ppl1: number;
  readonly wtaWinner: WtaSlotName;
  readonly isSleeping: boolean;
  readonly heardWord: string;
  readonly ownerUtterance?: string;
  readonly matchedSlot: WtaSlotName | null;
  readonly learnedVocab: readonly BrocaVocabItem[];
  readonly languageStage: LanguageStage;
  readonly recentEpisodes: readonly string[];
  readonly styleTokens: readonly string[];
  readonly dialogueHistory?: readonly DialogueTurn[];
  readonly conversationSummary?: string;
  readonly driveConflict?: DriveConflictCode;
  readonly curiosity?: number;
  readonly bondDepth?: number;
  readonly affectionBehavior?: AffectionBehavior;
  readonly ownerState?: OwnerState;
  readonly anticipatedSlot?: WtaSlotName | null;
  readonly recruitmentActive?: boolean;
  readonly semanticFacts?: readonly string[];
  readonly lastDream?: string | null;
  readonly skepticism?: number;
  readonly expectationBroken?: boolean;
  readonly personalityDrift?: number;
  readonly peerName?: string;
  readonly causalEdges?: readonly CausalEdge[];
  readonly neuroIntrospection?: BrocaNeuroIntrospection | null;
  readonly utteranceHint?: string;
  readonly isDarting?: boolean;
  readonly sezActive?: boolean;
}

export interface BrocaTranslation {
  readonly text: string;
  readonly mode: LanguageMode;
  readonly source: 'pure' | 'broca-llm' | 'broca-local';
  readonly languageStage: LanguageStage;
}

export const BROCA_SYSTEM_PROMPT =
  '성격이나 감정을 임의로 연기하지 말고, 반드시 전달된 시냅스 수치(x_hab, ppl1, hunger, bladder, isSleeping, driveConflict, curiosity, bondDepth, affectionBehavior, anticipatedSlot, recruitmentActive, semanticFacts, lastDream, skepticism, expectationBroken, personalityDrift, causalEdges, neuroIntrospection)와 languageStage(0:옹알이, 1:2어문, 2:단문, 3:3세 맥락, 4:예측·장기 기억, 5:초월적 자기인식·언어 제약 완전 해제)에 근거해 번역하라.';

const VALID_CONFLICTS: ReadonlySet<string> = new Set([
  '',
  'sleepy_and_hungry',
  'play_vs_hungry',
  'urgent_bladder_play',
  'tired_of_touch',
  'want_owner_but_wary',
]);

const VALID_AFFECTIONS: ReadonlySet<string> = new Set([
  'none',
  'nudge',
  'belly_up',
  'cuddle',
  'gift_bring',
]);

const VALID_OWNER_STATES: ReadonlySet<string> = new Set(['playful', 'calm', 'away']);

export function clampLanguageStage(stage: number | null | undefined): LanguageStage {
  if (typeof stage !== 'number' || !Number.isFinite(stage)) return 0;
  if (stage >= 5) return 5;
  if (stage >= 4) return 4;
  if (stage >= 3) return 3;
  if (stage >= 2) return 2;
  if (stage >= 1) return 1;
  return 0;
}

export function normalizeAffection(raw: string | null | undefined): AffectionBehavior {
  return raw && VALID_AFFECTIONS.has(raw) ? (raw as AffectionBehavior) : 'none';
}

export function normalizeOwnerState(raw: string | null | undefined): OwnerState {
  return raw && VALID_OWNER_STATES.has(raw) ? (raw as OwnerState) : 'calm';
}

export function slotIndexToName(slot: number | null | undefined): WtaSlotName | null {
  if (typeof slot !== 'number' || !Number.isInteger(slot)) return null;
  return SLOT_NAMES[slot] ?? null;
}

/** Deterministic FNV-1a 32-bit word hash used to project spoken words into PN(24)->KC(160). */
export function hashWord(word: string): number {
  const normalized = word.trim().toLowerCase();
  let hash = 0x811c9dc5;
  for (let i = 0; i < normalized.length; i++) {
    hash ^= normalized.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * Extract up to `maxTokens` (default 3) distinct keyword tokens from a short Korean/English phrase
 * for v2.7 multi-keyword KC superposition (e.g. "우리 맘마 먹자!" -> ["우리", "맘마", "먹자"]).
 */
export function extractWordTokens(
  rawInput: string,
  maxTokens = 3,
): Array<{ hash: number; label: string }> {
  const cleaned = rawInput
    .replace(/[!?.~,'"()[\]{}…]+/g, ' ')
    .trim();
  if (!cleaned) return [];
  const seen = new Set<string>();
  const out: Array<{ hash: number; label: string }> = [];
  for (const part of cleaned.split(/\s+/)) {
    const label = part.slice(0, 16);
    const key = label.toLowerCase();
    if (!label || seen.has(key)) continue;
    seen.add(key);
    out.push({ hash: hashWord(label), label });
    if (out.length >= maxTokens) break;
  }
  return out;
}

/** Backward-compatible single primary token extractor. */
export function extractWordToken(rawInput: string): { hash: number; label: string } | null {
  return extractWordTokens(rawInput, 1)[0] ?? null;
}

export interface BuildBrocaOptions {
  heardWord?: string;
  ownerUtterance?: string;
  dialogueHistory?: readonly DialogueTurn[];
  conversationSummary?: string;
  speakerLabel?: string;
  peerName?: string;
}

export function buildBrocaInput(
  species: SpeciesId,
  snap: FlyPetSnapshot,
  isOwner: boolean,
  heardOrOpts?: string | BuildBrocaOptions,
): BrocaSnapshotInput {
  const opts: BuildBrocaOptions =
    typeof heardOrOpts === 'string' ? { heardWord: heardOrOpts } : (heardOrOpts ?? {});
  const wtaWinner = slotIndexToName(snap.wta_winner) ?? 'Owner';
  const matchedSlot = slotIndexToName(snap.matched_slot);
  const learnedVocab: BrocaVocabItem[] = (snap.vocab ?? []).slice(0, 24).map((v: VocabEntry) => ({
    label: v.label,
    slot: slotIndexToName(v.slot) ?? 'Owner',
    strength: Math.max(0, Math.min(1, v.strength)),
  }));
  const languageStage = clampLanguageStage(snap.language_stage);
  const recentEpisodes = (snap.recent_episodes ?? []).slice(-8);
  const imprinted = (snap.style_tokens ?? []).slice(0, 6);
  const vocabStyle = learnedVocab
    .filter((v) => v.strength >= 0.15)
    .map((v) => v.label);
  const styleTokens = [...new Set([...imprinted, ...vocabStyle])].slice(0, 8);
  const rawConflict = snap.drive_conflict ?? '';
  const driveConflict: DriveConflictCode = VALID_CONFLICTS.has(rawConflict)
    ? (rawConflict as DriveConflictCode)
    : '';

  return {
    species,
    isOwner,
    speakerLabel: (opts.speakerLabel ?? (isOwner ? '주인' : '방문자')).trim().slice(0, 16),
    valence: Math.max(-1, Math.min(1, snap.valence)),
    hunger: Math.max(0, Math.min(1, snap.hunger)),
    bladder: Math.max(0, Math.min(1, snap.bladder)),
    x_hab: Math.max(0, Math.min(1, snap.x_hab ?? snap.x_touch)),
    pam: Math.max(0, snap.pam),
    ppl1: Math.max(0, snap.ppl1),
    wtaWinner,
    isSleeping: snap.is_sleeping,
    heardWord: (opts.heardWord ?? snap.heard_word ?? '').trim(),
    ownerUtterance: (opts.ownerUtterance ?? '').trim().slice(0, 240),
    matchedSlot,
    learnedVocab,
    languageStage,
    recentEpisodes,
    styleTokens,
    dialogueHistory: (opts.dialogueHistory ?? []).slice(-MAX_DIALOGUE_UTTERANCES),
    conversationSummary: (opts.conversationSummary ?? '').trim().slice(0, 320),
    driveConflict,
    curiosity: Math.max(0, Math.min(1, snap.curiosity ?? 0)),
    bondDepth: Math.max(0, Math.min(1, snap.bond_depth ?? 0)),
    affectionBehavior: normalizeAffection(snap.affection_behavior),
    ownerState: normalizeOwnerState(snap.owner_state),
    anticipatedSlot: slotIndexToName(snap.anticipated_slot),
    recruitmentActive: Boolean(snap.recruitment_active),
    semanticFacts: (snap.semantic_facts ?? []).slice(0, 12),
    lastDream: snap.last_dream && snap.last_dream.trim().length > 0 ? snap.last_dream.trim() : null,
    skepticism: Math.max(0, Math.min(1, snap.skepticism ?? 0)),
    expectationBroken: Boolean(snap.expectation_broken),
    personalityDrift: Math.max(0, Math.min(1, snap.personality_drift ?? 0)),
    peerName: (opts.peerName ?? '').trim().slice(0, 24),
    causalEdges: (snap.causal_edges ?? []).slice(0, 8),
    neuroIntrospection: snap.neuro_introspection
      ? {
          rpe: Math.max(-1, Math.min(1, snap.neuro_introspection.rpe)),
          synapticFatigue: Math.max(0, Math.min(1, snap.neuro_introspection.synaptic_fatigue)),
          dominantDrive: snap.neuro_introspection.dominant_drive,
          driftSummary: snap.neuro_introspection.drift_summary,
          driftVector: (snap.neuro_introspection.drift_vector ?? []).slice(0, 8),
        }
      : null,
    utteranceHint: snap.utterance_hint ?? '',
    isDarting: snap.is_darting,
    sezActive: snap.sez_active,
  };
}

/**
 * Mode 1 (`pure`, 0 KRW API cost): instant vocalization / babble / learned-word echo
 * driven directly by `utterance_hint` and connectome state with zero LLM calls.
 */
export function translatePure(input: BrocaSnapshotInput): BrocaTranslation {
  const sp = getSpecies(input.species);
  const stage = clampLanguageStage(input.languageStage);

  if (input.isSleeping) {
    return { text: 'Zzz...', mode: 'pure', source: 'pure', languageStage: stage };
  }
  if (input.isDarting) {
    return {
      text: '깜짝!',
      mode: 'pure',
      source: 'pure',
      languageStage: stage,
    };
  }
  if (input.sezActive) {
    const eatSound = sp.rigType === 'avian' ? '콕콕!' : '냠냠!';
    const text = input.matchedSlot && input.heardWord ? `${eatSound} ${input.heardWord}!` : eatSound;
    return { text, mode: 'pure', source: 'pure', languageStage: stage };
  }
  if (input.matchedSlot && input.heardWord) {
    return {
      text: sp.rigType === 'avian' ? `${input.heardWord}! ${input.heardWord}!` : `${sp.vocalText} ${input.heardWord}!`,
      mode: 'pure',
      source: 'pure',
      languageStage: stage,
    };
  }
  if (input.utteranceHint && input.utteranceHint.trim().length > 0) {
    return { text: input.utteranceHint.trim(), mode: 'pure', source: 'pure', languageStage: stage };
  }
  if (input.x_hab < 0.38) {
    return {
      text: sp.id === 'cat' ? '하악...' : '으르렁...',
      mode: 'pure',
      source: 'pure',
      languageStage: stage,
    };
  }
  if (input.ppl1 > 0.16 || input.valence < -0.15) {
    return {
      text: `${sp.vocalText} (경계)`,
      mode: 'pure',
      source: 'pure',
      languageStage: stage,
    };
  }
  if (input.heardWord) {
    return { text: `${sp.vocalText} ?`, mode: 'pure', source: 'pure', languageStage: stage };
  }
  return { text: sp.vocalText, mode: 'pure', source: 'pure', languageStage: stage };
}

/**
 * 100% local, 0ms, 0 KRW Korean synaptic language engine (`broca-local v2`).
 * Uses `koreanPragmatics.ts` (batchim-aware josa, dynamic register resolution,
 * 4-slot phrase composition, and 8-turn anti-repetition ring buffer).
 */
export function translateSynapticLocal(
  input: BrocaSnapshotInput,
  history?: UtteranceHistory,
): BrocaTranslation {
  const stage = clampLanguageStage(input.languageStage);
  const text = composeLocalUtterance(input, history);
  return { text, mode: 'broca', source: 'broca-local', languageStage: stage };
}

export interface TranslateSpeechOptions {
  signal?: AbortSignal;
  fetcher?: typeof fetch;
  endpoint?: string;
  timeoutMs?: number;
  /**
   * Opt-in switch for calling external `POST /api/pets/broca`.
   * Defaults to `false` (100% local execution, 0 network requests).
   */
  useRemoteLlm?: boolean;
  /** Optional custom anti-repetition ring buffer for local generation. */
  history?: UtteranceHistory;
}

/**
 * Broca language engine entrypoint:
 * - Default (`useRemoteLlm !== true`): runs 100% locally via `koreanPragmatics.ts` (`broca-local`)
 *   with zero network calls and zero API cost.
 * - Opt-in (`useRemoteLlm === true`): sends the structured synaptic snapshot JSON to `/api/pets/broca`
 *   and falls back cleanly to `broca-local` on any failure.
 */
export async function translateBroca(
  input: BrocaSnapshotInput,
  options: TranslateSpeechOptions = {},
): Promise<BrocaTranslation> {
  if (options.useRemoteLlm !== true) {
    return translateSynapticLocal(input, options.history);
  }

  const stage = clampLanguageStage(input.languageStage);
  const endpoint = options.endpoint ?? '/api/pets/broca';
  const fetcher = options.fetcher ?? (typeof fetch !== 'undefined' ? fetch : null);
  if (!fetcher) {
    return translateSynapticLocal(input, options.history);
  }

  const payload = {
    species: input.species,
    languageStage: stage,
    isOwner: input.isOwner,
    speakerLabel: input.speakerLabel ?? (input.isOwner ? '주인' : '방문자'),
    valence: input.valence,
    hunger: input.hunger,
    bladder: input.bladder,
    x_hab: input.x_hab,
    pam: input.pam,
    ppl1: input.ppl1,
    wtaWinner: input.wtaWinner,
    isSleeping: input.isSleeping,
    driveConflict: input.driveConflict ?? '',
    curiosity: input.curiosity ?? 0,
    bondDepth: input.bondDepth ?? 0,
    affectionBehavior: normalizeAffection(input.affectionBehavior),
    ownerState: normalizeOwnerState(input.ownerState),
    anticipatedSlot: input.anticipatedSlot ?? null,
    recruitmentActive: Boolean(input.recruitmentActive),
    semanticFacts: (input.semanticFacts ?? []).slice(0, 12),
    lastDream: input.lastDream ?? null,
    skepticism: input.skepticism ?? 0,
    expectationBroken: Boolean(input.expectationBroken),
    personalityDrift: input.personalityDrift ?? 0,
    peerName: input.peerName ?? '',
    causalEdges: (input.causalEdges ?? []).slice(0, 8),
    neuroIntrospection: input.neuroIntrospection ?? null,
    heardWord: input.heardWord,
    ownerUtterance: stage >= 2 ? (input.ownerUtterance ?? '') : '',
    matchedSlot: input.matchedSlot,
    learnedVocab: input.learnedVocab,
    recentEpisodes: input.recentEpisodes.slice(-8),
    styleTokens: input.styleTokens.slice(0, 8),
    dialogueHistory: stage >= 3 ? (input.dialogueHistory ?? []).slice(-MAX_DIALOGUE_UTTERANCES) : [],
    conversationSummary:
      stage >= 3 && input.conversationSummary && input.conversationSummary.trim().length > 0
        ? input.conversationSummary.trim().slice(0, 320)
        : null,
  };

  const controller = new AbortController();
  const timeoutMs = options.timeoutMs ?? 8000;
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onAbort = () => controller.abort();
  options.signal?.addEventListener('abort', onAbort, { once: true });

  try {
    const res = await fetcher(endpoint, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    if (!res.ok) {
      return translateSynapticLocal(input, options.history);
    }
    const body = (await res.json()) as { text?: unknown };
    if (typeof body.text === 'string' && body.text.trim().length > 0) {
      return { text: body.text.trim(), mode: 'broca', source: 'broca-llm', languageStage: stage };
    }
    return translateSynapticLocal(input, options.history);
  } catch {
    return translateSynapticLocal(input, options.history);
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', onAbort);
  }
}

/**
 * Unified language pipeline entrypoint:
 * - `pure`: 0-cost pure connectome vocalization/echo (no network request).
 * - `broca`: defaults to 100% local `broca-local` natural Korean engine (0 network calls);
 *   only queries `/api/pets/broca` when `options.useRemoteLlm === true`.
 */
export async function translateSpeech(
  mode: LanguageMode,
  input: BrocaSnapshotInput,
  options: TranslateSpeechOptions = {},
): Promise<BrocaTranslation> {
  if (mode === 'pure') {
    return translatePure(input);
  }
  return translateBroca(input, options);
}
