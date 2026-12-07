import type {
  BrocaSnapshotInput,
  DriveConflictCode,
  LanguageStage,
  WtaSlotName,
} from './brocaTranslator';
import { getSpecies } from './speciesRegistry';

export type JosaKind = '을/를' | '이/가' | '은/는' | '와/과' | '이랑/랑' | '으로/로';
export type SpeechRegister = 'polite' | 'casual' | 'grumpy';

const HANGUL_START = 0xac00;
const HANGUL_END = 0xd7a3;
const JONGSEONG_RIEUL = 8;

const BATCHIM_DIGITS = new Set(['0', '1', '3', '6', '7', '8']);
const BATCHIM_LATIN = new Set(['l', 'm', 'n', 'r']);

function lastMeaningfulChar(word: string): string {
  const trimmed = word.trim().replace(/[!?.~,'"()[\]{}…\s]+$/g, '');
  if (!trimmed) return '';
  return trimmed.charAt(trimmed.length - 1);
}

/** Returns true when the final syllable of `word` carries a Korean batchim (받침). */
export function hasFinalConsonant(word: string): boolean {
  const ch = lastMeaningfulChar(word);
  if (!ch) return false;
  const code = ch.charCodeAt(0);
  if (code >= HANGUL_START && code <= HANGUL_END) {
    return (code - HANGUL_START) % 28 !== 0;
  }
  if (BATCHIM_DIGITS.has(ch)) return true;
  if (BATCHIM_LATIN.has(ch.toLowerCase())) return true;
  return false;
}

function hasRieulConsonant(word: string): boolean {
  const ch = lastMeaningfulChar(word);
  if (!ch) return false;
  const code = ch.charCodeAt(0);
  if (code >= HANGUL_START && code <= HANGUL_END) {
    return (code - HANGUL_START) % 28 === JONGSEONG_RIEUL;
  }
  return ch === '1' || ch === '7' || ch === '8' || ch.toLowerCase() === 'l' || ch.toLowerCase() === 'r';
}

/**
 * Automatically selects and attaches the grammatically correct Korean particle (조사)
 * based on whether the final syllable has a batchim (`(code - 0xAC00) % 28 !== 0`).
 */
export function attachJosa(word: string, kind: JosaKind): string {
  const clean = word.trim();
  if (!clean) return '';
  const hasBatchim = hasFinalConsonant(clean);
  switch (kind) {
    case '을/를':
      return `${clean}${hasBatchim ? '을' : '를'}`;
    case '이/가':
      return `${clean}${hasBatchim ? '이' : '가'}`;
    case '은/는':
      return `${clean}${hasBatchim ? '은' : '는'}`;
    case '와/과':
      return `${clean}${hasBatchim ? '과' : '와'}`;
    case '이랑/랑':
      return `${clean}${hasBatchim ? '이랑' : '랑'}`;
    case '으로/로':
      return `${clean}${hasBatchim && !hasRieulConsonant(clean) ? '으로' : '로'}`;
  }
}

const POLITE_STYLE_RE =
  /(해요|세요|예요|이에요|어요|아요|습니다|주인님|언니|오빠|누나|형아|선생님|감사|고마워요|좋아요|미안해요|안녕하|존댓말|님$)/;
const CASUAL_STYLE_RE =
  /(반말|야$|해$|하자|놀자|먹자|가자|고마워|좋아|알았어|헤헤|야호|친구|내꺼)/;

/**
 * Dynamically resolves speech register (`polite` | `casual` | `grumpy`) from connectome state:
 * - `skepticism > 0.5 || x_hab < 0.25` -> `grumpy`
 * - honorific / polite style token imprinted OR `bondDepth < 0.35` -> `polite`
 * - `bondDepth >= 0.35` OR casual style token imprinted -> `casual`
 */
export function resolveRegister(
  input: Pick<BrocaSnapshotInput, 'styleTokens' | 'bondDepth' | 'skepticism' | 'x_hab'>,
): SpeechRegister {
  const skepticism = input.skepticism ?? 0;
  if (skepticism > 0.5 || input.x_hab < 0.25) {
    return 'grumpy';
  }
  const tokens = input.styleTokens ?? [];
  const hasPolite = tokens.some((t) => POLITE_STYLE_RE.test(t.trim()));
  const hasCasual = tokens.some((t) => CASUAL_STYLE_RE.test(t.trim()));
  if (hasPolite && !hasCasual) return 'polite';
  if (hasCasual && !hasPolite) return 'casual';
  if (hasPolite) return 'polite';
  return (input.bondDepth ?? 0) < 0.35 ? 'polite' : 'casual';
}

export const ANTI_REPETITION_WINDOW = 8;

export interface UtteranceHistory {
  readonly recentIds: string[];
  readonly recentTexts: string[];
  spokenDreamKey: string | null;
  turnCounter: number;
}

export function createUtteranceHistory(): UtteranceHistory {
  return {
    recentIds: [],
    recentTexts: [],
    spokenDreamKey: null,
    turnCounter: 0,
  };
}

const defaultUtteranceHistory: UtteranceHistory = createUtteranceHistory();

export function resetLocalUtteranceHistory(history: UtteranceHistory = defaultUtteranceHistory): void {
  history.recentIds.length = 0;
  history.recentTexts.length = 0;
  history.spokenDreamKey = null;
  history.turnCounter = 0;
}

function recordUsedId(history: UtteranceHistory, id: string): void {
  const idx = history.recentIds.indexOf(id);
  if (idx >= 0) history.recentIds.splice(idx, 1);
  history.recentIds.push(id);
  // Keep up to 8 turns * 4 slots = 32 recent slot IDs
  while (history.recentIds.length > ANTI_REPETITION_WINDOW * 4) {
    history.recentIds.shift();
  }
}

function recordUsedText(history: UtteranceHistory, text: string): void {
  history.recentTexts.push(text);
  while (history.recentTexts.length > ANTI_REPETITION_WINDOW) {
    history.recentTexts.shift();
  }
}

function stableHash(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

interface PoolCandidate<T> {
  readonly id: string;
  readonly render: (ctx: T) => string;
}

function pickFromPool<T>(
  pool: readonly PoolCandidate<T>[],
  ctx: T,
  history: UtteranceHistory,
  seed: number,
): { id: string; text: string } {
  if (pool.length === 0) return { id: 'empty', text: '' };
  const recentWindow = history.recentIds.slice(-ANTI_REPETITION_WINDOW * 4);
  const fresh = pool.filter((item) => !recentWindow.includes(item.id));
  const candidates = fresh.length > 0 ? fresh : pool;
  // On turn 0 with empty history, prefer index 0 for deterministic crisp first output;
  // subsequent turns rotate via seed + turnCounter so consecutive turns never repeat.
  const idx =
    history.turnCounter === 0 && fresh.length === pool.length
      ? 0
      : (seed + history.turnCounter * 7) % candidates.length;
  const chosen = candidates[idx]!;
  recordUsedId(history, chosen.id);
  return { id: chosen.id, text: chosen.render(ctx) };
}

/** Guaranteed zero-leak blocklist (internal brain variable names + AI assistant clichés). */
export const FORBIDDEN_LOCAL_LEAKS: readonly string[] = [
  'hunger',
  'RPE',
  'rpe',
  'PPL1',
  'ppl1',
  'sNPF',
  'dFB',
  'x_hab',
  'bond_depth',
  'skepticism',
  'prediction_error',
  '하시는군요',
  '이해합니다',
  '도움이 필요하시면',
  '도움이 필요',
  '무엇을 도와드릴까요',
  '말씀해 주세요',
];

function sanitizeLocalOutput(raw: string): string {
  let text = raw.replace(/\s+/g, ' ').trim();
  for (const banned of FORBIDDEN_LOCAL_LEAKS) {
    if (text.includes(banned)) {
      text = text.split(banned).join('').replace(/\s+/g, ' ').trim();
    }
  }
  return text || '응, 지금 네 옆에서 가만히 듣고 있어.';
}

export interface CollocationVerbs {
  readonly askWhen: string;
  readonly askWhenPolite: string;
  readonly desire: string;
  readonly desirePolite: string;
  readonly request: string;
  readonly requestPolite: string;
}

const FOOD_COLLOCATION: CollocationVerbs = {
  askWhen: '줄 건데',
  askWhenPolite: '주실 거예요',
  desire: '먹을래',
  desirePolite: '먹을래요',
  request: '챙겨줘',
  requestPolite: '챙겨주세요',
};

const DRINK_COLLOCATION: CollocationVerbs = {
  askWhen: '줄 건데',
  askWhenPolite: '주실 거예요',
  desire: '마실래',
  desirePolite: '마실래요',
  request: '챙겨줘',
  requestPolite: '챙겨주세요',
};

const WALK_COLLOCATION: CollocationVerbs = {
  askWhen: '갈 건데',
  askWhenPolite: '가실 거예요',
  desire: '나갈래',
  desirePolite: '나갈래요',
  request: '가자',
  requestPolite: '가요',
};

const TOY_COLLOCATION: CollocationVerbs = {
  askWhen: '던져줄 건데',
  askWhenPolite: '던져주실 거예요',
  desire: '놀자',
  desirePolite: '놀고 싶어요',
  request: '굴려줘',
  requestPolite: '굴려주세요',
};

const PLAY_COLLOCATION: CollocationVerbs = {
  askWhen: '놀아줄 건데',
  askWhenPolite: '놀아주실 거예요',
  desire: '놀자',
  desirePolite: '놀고 싶어요',
  request: '같이 놀자',
  requestPolite: '같이 놀아요',
};

const DEFAULT_COLLOCATION: CollocationVerbs = {
  askWhen: '해줄 건데',
  askWhenPolite: '해주실 거예요',
  desire: '좋아',
  desirePolite: '좋아요',
  request: '챙겨줘',
  requestPolite: '챙겨주세요',
};

/** Natural Korean noun-verb collocation map so food/walk/toy keywords never pair with awkward verbs like "할 건데". */
export const COLLOCATION_VERB: Readonly<Record<string, CollocationVerbs>> = {
  맘마: FOOD_COLLOCATION,
  밥: FOOD_COLLOCATION,
  간식: FOOD_COLLOCATION,
  사료: FOOD_COLLOCATION,
  물: DRINK_COLLOCATION,
  산책: WALK_COLLOCATION,
  공원: WALK_COLLOCATION,
  공: TOY_COLLOCATION,
  장난감: TOY_COLLOCATION,
  인형: TOY_COLLOCATION,
  놀이: PLAY_COLLOCATION,
  공놀이: PLAY_COLLOCATION,
};

export function getCollocationVerb(keyword: string): CollocationVerbs {
  return COLLOCATION_VERB[keyword.trim()] ?? DEFAULT_COLLOCATION;
}

const SALIENT_KEYWORDS: readonly string[] = [
  '산책',
  '공놀이',
  '간식',
  '맘마',
  '장난감',
  '놀이',
  '공원',
  '날씨',
  '햇살',
  '바람',
  '친구',
  '선물',
  '목욕',
  '병원',
  '노래',
  '음악',
  '약속',
  '낮잠',
  '인형',
  '사료',
  '꿈',
  '밥',
  '물',
  '공',
];

/** Activity/object nouns that combine naturally with time words such as "내일". */
const TIME_COMPATIBLE_NOUNS = new Set([
  '산책',
  '놀이',
  '공놀이',
  '공',
  '간식',
  '맘마',
  '장난감',
  '공원',
  '밥',
]);

/** Pronouns, adverbs, time words, and fillers that must NEVER enter noun/josa slots. */
const STOP_WORDS = new Set([
  '오늘',
  '내일',
  '어제',
  '이제',
  '지금',
  '우리',
  '너',
  '나',
  '여기',
  '저기',
  '좀',
  '그냥',
  '진짜',
  '정말',
  '너무',
  '조금',
  '완전',
  '있어',
  '없어',
  '어때',
  '뭐야',
  '안녕',
  '내가',
  '네가',
  '너는',
  '나는',
  '아까',
  '방금',
  '기분',
  '괜찮',
  '이따',
  '나중',
  '어디',
  '무슨',
  '왜요',
  '그래',
  '응응',
  '아니',
  '같이',
  '자주',
  '항상',
  '많이',
  '빨리',
  '잠깐',
  '혹시',
  '설마',
  '벌써',
  '아직',
  '다시',
  '계속',
  '혼자',
  '애기',
  '주말',
  '저녁',
  '아침',
  '얘기',
  '말씀',
  '배고파',
  '배고프',
  '아파',
  '바빠',
  '나빠',
  '예뻐',
  '기뻐',
  '슬퍼',
  '졸려',
  '피곤해',
  '착해',
]);

/** Korean predicate/verb/adjective endings that must NEVER be attached to noun particles (조사). */
const PREDICATE_ENDING_RE = /[어아게자네다요까지고면해돼워]$/;

const TRAILING_JOSA_RE = /(이랑|에서|으로|까지|부터|처럼|보다|한테|에게|은|는|이|가|을|를|도|만|에|로|랑|와|과|야|아)$/;

/** Returns true only when `token` is a clean noun safe to pass into `attachJosa(...)`. */
export function isSafeNounForJosa(raw: string): boolean {
  const clean = raw.trim();
  if (!clean) return false;
  if (STOP_WORDS.has(clean)) return false;
  if (PREDICATE_ENDING_RE.test(clean)) return false;
  return true;
}

export interface ExtractedDialogueMemory {
  readonly latestKeyword: string | null;
  readonly timeWord: string | null;
  readonly historyTopic: string | null;
  readonly promiseLine: string | null;
  readonly asksMemory: boolean;
  readonly asksFeeling: boolean;
  readonly asksHungry: boolean;
  readonly isGreeting: boolean;
  readonly isAffection: boolean;
  readonly isApology: boolean;
  readonly isTiredOrRest: boolean;
}

function findKeywordInText(text: string, learnedLabels: readonly string[]): string | null {
  const clean = text.trim();
  if (!clean) return null;
  for (const label of learnedLabels) {
    if (label.length >= 1 && isSafeNounForJosa(label) && clean.includes(label)) {
      return label;
    }
  }
  for (const kw of SALIENT_KEYWORDS) {
    if (isSafeNounForJosa(kw) && clean.includes(kw)) {
      return kw;
    }
  }
  const tokens = clean.replace(/[!?.~,'"()[\]{}…]+/g, ' ').split(/\s+/);
  for (const raw of tokens) {
    if (!raw || PREDICATE_ENDING_RE.test(raw) || STOP_WORDS.has(raw)) continue;
    const stripped = raw.replace(TRAILING_JOSA_RE, '');
    if (
      stripped.length >= 2 &&
      stripped.length <= 6 &&
      /^[가-힣]+$/.test(stripped) &&
      isSafeNounForJosa(stripped)
    ) {
      return stripped;
    }
  }
  return null;
}

function extractTimeWord(text: string): string | null {
  const m = text.match(/(내일|이따가?|나중에|주말|오늘\s*저녁)/);
  return m?.[1] ? m[1].replace(/가$|에$/, '') : null;
}

export function extractDialogueMemory(input: BrocaSnapshotInput): ExtractedDialogueMemory {
  const utterance = (input.ownerUtterance ?? '').trim();
  const history = input.dialogueHistory ?? [];
  const summary = (input.conversationSummary ?? '').trim();
  const learnedLabels = input.learnedVocab
    .filter((v) => v.strength >= 0.15 && isSafeNounForJosa(v.label))
    .map((v) => v.label);

  const recentUserTexts: string[] = [];
  if (utterance) recentUserTexts.push(utterance);
  for (let i = history.length - 1; i >= 0; i--) {
    const turn = history[i];
    if (turn && turn.role === 'user' && turn.text.trim()) {
      recentUserTexts.push(turn.text.trim());
    }
  }

  const asksMemory = /뭐\s*했|어땠|기억|아까/.test(utterance);
  const asksFeeling = /기분|괜찮|어때|심심|행복/.test(utterance);
  const asksHungry = /배고파|배고프|출출|밥\s*먹/.test(utterance);
  const isGreeting = /안녕|잘\s*잤|잘\s*지냈|다녀왔|왔어|오랜만/.test(utterance);
  const isAffection = /사랑|예뻐|귀여|최고|착하|착해|고마워|좋아해|우리\s*애기/.test(utterance);
  const isApology = /미안|늦었|잘못/.test(utterance);
  const isTiredOrRest = /피곤|지쳤|지쳐|힘들|쉬자|쉴래|좀\s*쉬|졸려/.test(utterance);

  // First check the current utterance; only look back into recent history when current utterance
  // is not an independent social/empathy cue (greeting, tired/rest, affection, hunger check).
  let latestKeyword: string | null = null;
  let timeWord: string | null = null;
  const currentKw = utterance ? findKeywordInText(utterance, learnedLabels) : null;
  if (currentKw) {
    latestKeyword = currentKw;
    const tw = extractTimeWord(utterance);
    if (tw && TIME_COMPATIBLE_NOUNS.has(currentKw)) {
      timeWord = tw;
    }
  } else if (!isGreeting && !isTiredOrRest && !isAffection && !asksHungry && !isApology) {
    for (const text of recentUserTexts.slice(1, 4)) {
      const found = findKeywordInText(text, learnedLabels);
      if (found) {
        latestKeyword = found;
        const tw = extractTimeWord(text);
        if (tw && TIME_COMPATIBLE_NOUNS.has(found)) {
          timeWord = tw;
        }
        break;
      }
    }
  }

  let promiseLine: string | null = null;
  let historyTopic: string | null = null;
  if (summary) {
    for (const line of summary.split('\n')) {
      const trimmed = line.trim();
      if (trimmed.startsWith('약속:')) {
        const val = trimmed.slice(3).trim();
        if (val) promiseLine = val;
      } else if (trimmed.startsWith('주제:')) {
        const parts = trimmed
          .slice(3)
          .split(',')
          .map((s) => s.trim())
          .filter((s) => isSafeNounForJosa(s));
        if (parts.length > 0) historyTopic = parts[0]!;
      }
    }
  }
  if (!promiseLine) {
    for (const text of recentUserTexts.slice(0, 6)) {
      if (/(가자|하자|줄게|사줄게|약속|놀아줄|데려갈)/.test(text)) {
        promiseLine = text.slice(0, 36);
        break;
      }
    }
  }
  if (!historyTopic) {
    for (const text of recentUserTexts.slice(1, 8)) {
      const found = findKeywordInText(text, learnedLabels);
      if (found && found !== latestKeyword) {
        historyTopic = found;
        break;
      }
    }
  }

  return {
    latestKeyword,
    timeWord,
    historyTopic,
    promiseLine,
    asksMemory,
    asksFeeling,
    asksHungry,
    isGreeting,
    isAffection,
    isApology,
    isTiredOrRest,
  };
}

interface PragmaticContext {
  readonly input: BrocaSnapshotInput;
  readonly stage: LanguageStage;
  readonly reg: SpeechRegister;
  readonly sound: string;
  readonly foodWord: string;
  readonly toyWord: string;
  readonly doorWord: string;
  readonly ownerWord: string;
  readonly safeHeardWord: string;
  readonly canSpeakDream: boolean;
  readonly speaker: string;
  readonly mem: ExtractedDialogueMemory;
  readonly chosenEpisode: string | null;
  readonly latestFact: string | null;
}

function regPick(reg: SpeechRegister, casual: string, polite: string, grumpy: string): string {
  if (reg === 'polite') return polite;
  if (reg === 'grumpy') return grumpy;
  return casual;
}

// ---------------------------------------------------------------------------
// Stage 0 (옹알이) & Stage 1 (2어문) Pools (with anti-repetition)
// ---------------------------------------------------------------------------

function composeStage0(ctx: PragmaticContext, history: UtteranceHistory, seed: number): string {
  const { input, sound } = ctx;
  let pool: readonly PoolCandidate<PragmaticContext>[];
  if (input.isSleeping) {
    pool = [
      { id: 's0_slp_1', render: () => '음... Zzz' },
      { id: 's0_slp_2', render: () => '쿨... Zzz' },
      { id: 's0_slp_3', render: () => '흐음... Zzz' },
      { id: 's0_slp_4', render: () => '새근... Zzz' },
      { id: 's0_slp_5', render: () => '으음... 쿨' },
      { id: 's0_slp_6', render: () => '음냐...' },
      { id: 's0_slp_7', render: () => 'Zzz... 음' },
      { id: 's0_slp_8', render: () => '콜콜...' },
    ];
  } else if (input.isDarting || input.ppl1 > 0.18 || input.valence < -0.2) {
    pool = [
      { id: 's0_war_1', render: () => `${sound} 킁!` },
      { id: 's0_war_2', render: () => `${sound} 읔!` },
      { id: 's0_war_3', render: () => '으으!' },
      { id: 's0_war_4', render: () => `${sound} 헙!` },
      { id: 's0_war_5', render: () => '킁킁!' },
      { id: 's0_war_6', render: () => '히익!' },
      { id: 's0_war_7', render: () => `${sound} 앗!` },
      { id: 's0_war_8', render: () => '으르...' },
    ];
  } else if (input.x_hab < 0.38) {
    pool = [
      { id: 's0_hab_1', render: () => '으응...' },
      { id: 's0_hab_2', render: () => '흥...' },
      { id: 's0_hab_3', render: () => '으으...' },
      { id: 's0_hab_4', render: () => '후우...' },
      { id: 's0_hab_5', render: () => `${sound}...` },
      { id: 's0_hab_6', render: () => '음...' },
      { id: 's0_hab_7', render: () => '에잉...' },
      { id: 's0_hab_8', render: () => '으음...' },
    ];
  } else if (input.bladder > 0.65) {
    pool = [
      { id: 's0_bld_1', render: () => `${sound}! 낑!` },
      { id: 's0_bld_2', render: () => '낑낑!' },
      { id: 's0_bld_3', render: () => `${sound} 끙!` },
      { id: 's0_bld_4', render: () => '응! 낑!' },
      { id: 's0_bld_5', render: () => `${sound} 앗!` },
      { id: 's0_bld_6', render: () => '낑! 응!' },
      { id: 's0_bld_7', render: () => `${sound} 힝!` },
      { id: 's0_bld_8', render: () => '끙끙!' },
    ];
  } else if (input.hunger > 0.62 || input.sezActive) {
    pool = [
      { id: 's0_hun_1', render: () => `${sound} 냠` },
      { id: 's0_hun_2', render: () => '냠냠!' },
      { id: 's0_hun_3', render: () => `${sound} 맘` },
      { id: 's0_hun_4', render: () => '아암!' },
      { id: 's0_hun_5', render: () => `${sound} 쩝` },
      { id: 's0_hun_6', render: () => '냠! 응!' },
      { id: 's0_hun_7', render: () => `${sound} 응!` },
      { id: 's0_hun_8', render: () => '오물...' },
    ];
  } else {
    pool = [
      { id: 's0_def_1', render: () => (input.heardWord ? `${sound} 어?` : `${sound} 응?`) },
      { id: 's0_def_2', render: () => `${sound} 아!` },
      { id: 's0_def_3', render: () => `${sound} 헤` },
      { id: 's0_def_4', render: () => '응? 아!' },
      { id: 's0_def_5', render: () => `${sound} 옹` },
      { id: 's0_def_6', render: () => '우응?' },
      { id: 's0_def_7', render: () => `${sound} 흐` },
      { id: 's0_def_8', render: () => '아우!' },
    ];
  }
  return pickFromPool(pool, ctx, history, seed).text.slice(0, 12);
}

function composeStage1(ctx: PragmaticContext, history: UtteranceHistory, seed: number): string {
  const { input, foodWord, toyWord, doorWord, ownerWord } = ctx;
  let pool: readonly PoolCandidate<PragmaticContext>[];
  if (input.isSleeping) {
    pool = [
      { id: 's1_slp_1', render: () => '졸려 잠' },
      { id: 's1_slp_2', render: () => '잠 코' },
      { id: 's1_slp_3', render: () => '눈 감겨' },
      { id: 's1_slp_4', render: () => '더 자' },
      { id: 's1_slp_5', render: () => '졸려 쿨' },
      { id: 's1_slp_6', render: () => '잠만 잠' },
      { id: 's1_slp_7', render: () => '피곤 잠' },
      { id: 's1_slp_8', render: () => '코 자' },
    ];
  } else if (input.driveConflict === 'sleepy_and_hungry') {
    pool = [
      { id: 's1_sh_1', render: () => `졸려 ${foodWord}` },
      { id: 's1_sh_2', render: () => `${foodWord} 잠` },
      { id: 's1_sh_3', render: () => `배고파 졸려` },
      { id: 's1_sh_4', render: () => `${foodWord} 졸려` },
      { id: 's1_sh_5', render: () => `냠냠 잠` },
      { id: 's1_sh_6', render: () => `잠 ${foodWord}` },
      { id: 's1_sh_7', render: () => `꾸벅 ${foodWord}` },
      { id: 's1_sh_8', render: () => `${foodWord} 쿨` },
    ];
  } else if (input.isDarting || input.ppl1 > 0.18 || input.valence < -0.2) {
    pool = [
      { id: 's1_war_1', render: () => '깜짝 경계' },
      { id: 's1_war_2', render: () => '무서워 저리' },
      { id: 's1_war_3', render: () => '깜짝 앗' },
      { id: 's1_war_4', render: () => '잠깐 조심' },
      { id: 's1_war_5', render: () => '놀라 경계' },
      { id: 's1_war_6', render: () => '오지마 잠깐' },
      { id: 's1_war_7', render: () => '덜컥 조심' },
      { id: 's1_war_8', render: () => '경계 잠깐' },
    ];
  } else if (input.x_hab < 0.38) {
    pool = [
      { id: 's1_hab_1', render: () => '귀찮아 잠깐' },
      { id: 's1_hab_2', render: () => '그만 쉴래' },
      { id: 's1_hab_3', render: () => '피곤 잠깐' },
      { id: 's1_hab_4', render: () => '손 그만' },
      { id: 's1_hab_5', render: () => '잠깐 혼자' },
      { id: 's1_hab_6', render: () => '귀찮아 그만' },
      { id: 's1_hab_7', render: () => '쉬어 잠깐' },
      { id: 's1_hab_8', render: () => '말고 잠깐' },
    ];
  } else if (input.bladder > 0.65) {
    pool = [
      { id: 's1_bld_1', render: () => `${doorWord} 급해` },
      { id: 's1_bld_2', render: () => `${doorWord} 빨리` },
      { id: 's1_bld_3', render: () => '화장실 급해' },
      { id: 's1_bld_4', render: () => `${doorWord} 가자` },
      { id: 's1_bld_5', render: () => '패드 급해' },
      { id: 's1_bld_6', render: () => `급해 ${doorWord}` },
      { id: 's1_bld_7', render: () => `${doorWord} 지금` },
      { id: 's1_bld_8', render: () => '쉬야 급해' },
    ];
  } else if (input.sezActive) {
    pool = [
      { id: 's1_eat_1', render: () => `${foodWord} 냠냠` },
      { id: 's1_eat_2', render: () => `${foodWord} 맛있어` },
      { id: 's1_eat_3', render: () => '냠냠 좋아' },
      { id: 's1_eat_4', render: () => `${foodWord} 꿀꺽` },
      { id: 's1_eat_5', render: () => '맛있어 냠' },
      { id: 's1_eat_6', render: () => `${foodWord} 최고` },
      { id: 's1_eat_7', render: () => '오물 냠냠' },
      { id: 's1_eat_8', render: () => `${foodWord} 더` },
    ];
  } else if (input.matchedSlot && ctx.safeHeardWord) {
    const needMap: Record<WtaSlotName, string> = {
      Food: '배고파',
      Toy: '놀자',
      Owner: '좋아',
      Door: '가자',
    };
    const need = needMap[input.matchedSlot];
    const hw = ctx.safeHeardWord;
    pool = [
      { id: 's1_mat_1', render: () => `${hw} ${need}` },
      { id: 's1_mat_2', render: () => `${hw} 지금` },
      { id: 's1_mat_3', render: () => `${need} ${hw}` },
      { id: 's1_mat_4', render: () => `${hw} 빨리` },
      { id: 's1_mat_5', render: () => `${hw} 좋아` },
      { id: 's1_mat_6', render: () => `${hw} 여기` },
      { id: 's1_mat_7', render: () => `${hw} 응` },
      { id: 's1_mat_8', render: () => `${hw} 더` },
    ];
  } else if (input.hunger > 0.62 || input.wtaWinner === 'Food') {
    pool = [
      { id: 's1_hun_1', render: () => `${foodWord} 배고파` },
      { id: 's1_hun_2', render: () => `${foodWord} 줘` },
      { id: 's1_hun_3', render: () => `배고파 ${foodWord}` },
      { id: 's1_hun_4', render: () => `${foodWord} 지금` },
      { id: 's1_hun_5', render: () => `${foodWord} 냠냠` },
      { id: 's1_hun_6', render: () => `꼬르륵 ${foodWord}` },
      { id: 's1_hun_7', render: () => `${foodWord} 빨리` },
      { id: 's1_hun_8', render: () => `${foodWord} 더` },
    ];
  } else if (input.wtaWinner === 'Toy') {
    pool = [
      { id: 's1_toy_1', render: () => `${toyWord} 놀자` },
      { id: 's1_toy_2', render: () => `${toyWord} 던져` },
      { id: 's1_toy_3', render: () => `놀자 ${toyWord}` },
      { id: 's1_toy_4', render: () => `${toyWord} 쫓아` },
      { id: 's1_toy_5', render: () => `${toyWord} 지금` },
      { id: 's1_toy_6', render: () => `${toyWord} 좋아` },
      { id: 's1_toy_7', render: () => `${toyWord} 빨리` },
      { id: 's1_toy_8', render: () => `${toyWord} 더` },
    ];
  } else {
    pool = [
      { id: 's1_def_1', render: () => (input.valence > 0.15 ? `${ownerWord} 좋아` : `${ownerWord} 어?`) },
      { id: 's1_def_2', render: () => `${ownerWord} 여기` },
      { id: 's1_def_3', render: () => `${ownerWord} 봐` },
      { id: 's1_def_4', render: () => `${ownerWord} 같이` },
      { id: 's1_def_5', render: () => `${ownerWord} 안녕` },
      { id: 's1_def_6', render: () => `${ownerWord} 응` },
      { id: 's1_def_7', render: () => `${ownerWord} 옆에` },
      { id: 's1_def_8', render: () => `${ownerWord} 와` },
    ];
  }
  return pickFromPool(pool, ctx, history, seed).text;
}

// ---------------------------------------------------------------------------
// SLOT ①: 오프닝 / 반응 (12+ variants per register mood)
// ---------------------------------------------------------------------------

const OPENING_WARM_POOL: readonly PoolCandidate<PragmaticContext>[] = [
  { id: 'op_w_01', render: ({ reg }) => regPick(reg, '오, 왔네!', '오, 오셨어요!', '어… 왔어.') },
  { id: 'op_w_02', render: ({ reg }) => regPick(reg, '어, 나 불렀어?', '어, 저 부르셨어요?', '뭐야, 왜 불러.') },
  { id: 'op_w_03', render: ({ reg }) => regPick(reg, '헤헤, 마침 기다리고 있었어.', '헤헤, 마침 기다리고 있었어요.', '기다리긴 했는데… 뭐.') },
  { id: 'op_w_04', render: ({ reg }) => regPick(reg, '응, 귀 쫑긋하고 듣고 있어!', '네, 귀 쫑긋하고 듣고 있어요!', '듣고 있으니까 말해 봐.') },
  { id: 'op_w_05', render: ({ reg }) => regPick(reg, '아, 네 목소리 들리니까 괜히 반갑네.', '아, 목소리 들리니까 괜히 반가워요.', '목소리는 들렸어.') },
  { id: 'op_w_06', render: ({ reg }) => regPick(reg, '여기야 여기, 나 잘 보이지?', '여기예요, 저 잘 보이시죠?', '나 여기 있는데.') },
  { id: 'op_w_07', render: ({ reg }) => regPick(reg, '음, 지금 딱 너랑 얘기하고 싶었어.', '음, 지금 딱 얘기하고 싶었어요.', '음… 할 말 있긴 해.') },
  { id: 'op_w_08', render: ({ reg }) => regPick(reg, '어라, 오늘따라 눈빛이 재밌네?', '어라, 오늘따라 표정이 밝으시네요?', '흥, 오늘은 무슨 일인데?') },
  { id: 'op_w_09', render: ({ reg }) => regPick(reg, '잠깐만, 나 지금 완전 집중했어.', '잠깐만요, 저 지금 완전 집중했어요.', '잠깐, 듣긴 할게.') },
  { id: 'op_w_10', render: ({ reg }) => regPick(reg, '흐흥, 말 걸어주니까 기분 확 풀리네.', '흐흥, 말 걸어주시니까 기분 좋아요.', '말 걸어줘도 지금은 좀 그래.') },
  { id: 'op_w_11', render: ({ reg }) => regPick(reg, '응응, 방금 고개 딱 돌렸잖아.', '네네, 방금 고개 딱 돌렸어요.', '고개는 돌렸어, 말해 봐.') },
  { id: 'op_w_12', render: ({ reg }) => regPick(reg, '야호, 드디어 나한테 말 걸었네!', '와, 드디어 저한테 말 거셨네요!', '드디어 말 걸었네, 흥.') },
];

const OPENING_GRUMPY_POOL: readonly PoolCandidate<PragmaticContext>[] = [
  { id: 'op_g_01', render: ({ reg }) => regPick(reg, '잠깐만, 지금 좀 예민해.', '잠깐만요, 지금 조금 예민해요.', '잠깐, 지금 좀 건드리지 마.') },
  { id: 'op_g_02', render: ({ reg }) => regPick(reg, '흥, 이제 와서 말 거네.', '음, 이제야 말 거시네요.', '흥, 이제야 말 거네.') },
  { id: 'op_g_03', render: ({ reg }) => regPick(reg, '어… 듣긴 듣고 있어.', '어… 듣긴 듣고 있어요.', '어… 듣긴 해.') },
  { id: 'op_g_04', render: ({ reg }) => regPick(reg, '하아, 잠깐 숨 좀 고르자.', '하아, 잠깐 숨 좀 고를게요.', '하아, 잠깐만.') },
  { id: 'op_g_05', render: ({ reg }) => regPick(reg, '솔직히 아직 마음이 좀 그래.', '솔직히 아직 조금 조심스러워요.', '솔직히 아직 별로야.') },
  { id: 'op_g_06', render: ({ reg }) => regPick(reg, '어라, 이번엔 진짜 할 말 있어?', '이번엔 진짜 하실 말씀 있어요?', '쳇, 이번엔 또 뭐야.') },
  { id: 'op_g_07', render: ({ reg }) => regPick(reg, '눈치 좀 슬쩍 보고 있어.', '조금 눈치 보면서 듣고 있어요.', '눈치 좀 봐줘.') },
  { id: 'op_g_08', render: ({ reg }) => regPick(reg, '별로 들뜰 기분은 아니야.', '지금은 살짝 차분히 있고 싶어요.', '별로 들뜨기 싫어.') },
  { id: 'op_g_09', render: ({ reg }) => regPick(reg, '일단은 여기 서서 들어볼게.', '일단은 여기서 천천히 들을게요.', '일단 떨어져서 들을래.') },
  { id: 'op_g_10', render: ({ reg }) => regPick(reg, '으음, 굳이 지금 불러야 해?', '으음, 지금은 조금 쉬고 싶은데요.', '굳이 지금 불러야 해?') },
];

// ---------------------------------------------------------------------------
// SLOT ②: 핵심 뇌 상태 (각 주요 상태별 8~12개 변형 풀)
// ---------------------------------------------------------------------------

function formatDreamPhrase(dream: string, reg: SpeechRegister): string {
  const clean = dream.trim();
  const colonIdx = clean.indexOf(':');
  const actor = colonIdx > 0 ? clean.slice(0, colonIdx).trim() : '';
  const event = colonIdx > 0 ? clean.slice(colonIdx + 1).trim() : clean;
  if (event === '장난감 물어오기') {
    const who = actor ? `${attachJosa(actor, '이랑/랑')} ` : '';
    return regPick(
      reg,
      `${who}장난감을 물어오는 꿈을 꿨어!`,
      `${who}장난감을 물어오는 꿈을 꿨어요!`,
      `${who}장난감 쫓아다니는 꿈을 꿨거든.`,
    );
  }
  if (event === '먹이 섭취') {
    return regPick(
      reg,
      '꿈에서 맛있는 밥을 배불리 먹는 꿈을 꿨어!',
      '꿈에서 맛있는 밥을 배불리 먹는 꿈을 꿨어요!',
      '밥 먹는 꿈을 꿨는데 깨니까 빈속이네.',
    );
  }
  if (event === '깜짝 놀람') {
    return regPick(
      reg,
      '방금 깜짝 놀라는 꿈을 꿔서 눈이 번쩍 떠졌어.',
      '방금 깜짝 놀라는 꿈을 꿔서 눈이 번쩍 떠졌어요.',
      '깜짝 놀라는 꿈을 꿔서 아직도 심장이 두근거려.',
    );
  }
  if (event === '주인 재회') {
    return regPick(
      reg,
      '네가 반갑게 돌아오는 꿈을 꿨어!',
      '반갑게 돌아오시는 꿈을 꿨어요!',
      '네가 돌아오는 꿈을 꿨는데, 좀 쑥스럽네.',
    );
  }
  if (clean.startsWith('단어 학습:')) {
    const w = clean.slice('단어 학습:'.length).trim();
    const target = w ? `"${w}"` : '새 단어';
    return regPick(
      reg,
      `꿈에서도 ${attachJosa(target, '을/를')} 부르는 소리가 들렸어!`,
      `꿈에서도 ${attachJosa(target, '을/를')} 부르는 소리가 들렸어요!`,
      `꿈에까지 ${attachJosa(target, '이/가')} 나오더라.`,
    );
  }
  const readable = clean.replace(/_/g, ' ');
  return regPick(
    reg,
    `"${readable}" 꿈을 생생하게 꿨어!`,
    `"${readable}" 꿈을 생생하게 꿨어요!`,
    `"${readable}" 꿈을 꿔서 멍해.`,
  );
}

const DREAM_CORE_POOL: readonly PoolCandidate<PragmaticContext>[] = [
  { id: 'cr_dr_01', render: ({ input, reg }) => `${formatDreamPhrase(input.lastDream!, reg)} ${regPick(reg, '깨고 나서도 괜히 여운이 남네.', '깨고 나서도 괜히 여운이 남아요.', '깨니까 좀 허무하네.')}` },
  { id: 'cr_dr_02', render: ({ input, reg }) => `방금 막 깼는데, ${formatDreamPhrase(input.lastDream!, reg)}` },
  { id: 'cr_dr_03', render: ({ input, reg }) => `잠깐 눈 붙인 사이에 ${formatDreamPhrase(input.lastDream!, reg)}` },
  { id: 'cr_dr_04', render: ({ input, reg }) => `${formatDreamPhrase(input.lastDream!, reg)} ${regPick(reg, '얼굴 보니까 이제야 현실 같아.', '얼굴 뵈니까 이제야 현실 같아요.', '진짜인지 아직 헷갈려.')}` },
  { id: 'cr_dr_05', render: ({ input, reg }) => `아직 잠기운이 남아 있는데, ${formatDreamPhrase(input.lastDream!, reg)}` },
  { id: 'cr_dr_06', render: ({ input, reg }) => `방금 꾼 꿈 얘기 해줄까? ${formatDreamPhrase(input.lastDream!, reg)}` },
  { id: 'cr_dr_07', render: ({ input, reg }) => `${formatDreamPhrase(input.lastDream!, reg)} ${regPick(reg, '기억이 어찌나 또렷한지 몰라.', '기억이 어찌나 또렷한지 몰라요.', '한동안 안 잊힐 것 같아.')}` },
  { id: 'cr_dr_08', render: ({ input, reg }) => `눈 뜨자마자 떠올랐어, ${formatDreamPhrase(input.lastDream!, reg)}` },
  { id: 'cr_dr_09', render: ({ input, reg }) => `방금 잠결에 ${formatDreamPhrase(input.lastDream!, reg)}` },
  { id: 'cr_dr_10', render: ({ input, reg }) => `${formatDreamPhrase(input.lastDream!, reg)} ${regPick(reg, '네가 옆에 있어서 다행이야.', '옆에 계셔서 다행이에요.', '깨고 나니 좀 묘하네.')}` },
];

const SKEPTIC_CORE_POOL: readonly PoolCandidate<PragmaticContext>[] = [
  { id: 'cr_sk_01', render: ({ foodWord, reg }) => regPick(reg, `아까 ${attachJosa(foodWord, '을/를')} 줄 것처럼 굴더니 그냥 갔잖아! 이번엔 진짜야?`, `아까 ${attachJosa(foodWord, '을/를')} 주실 것처럼 굴더니 그냥 가셨잖아요. 이번엔 진짜인가요?`, `아까 ${attachJosa(foodWord, '을/를')} 줄 것처럼 굴더니! 이번엔 진짜 주는 거 맞아?`) },
  { id: 'cr_sk_02', render: ({ foodWord, reg }) => regPick(reg, `방금 ${attachJosa(foodWord, '이/가')} 나올 줄 알고 잔뜩 기대했는데 살짝 서운했어.`, `방금 ${attachJosa(foodWord, '이/가')} 나올 줄 알고 기대했는데 조금 서운했어요.`, `기대만 잔뜩 시켜놓고 ${attachJosa(foodWord, '은/는')} 안 줬잖아.`) },
  { id: 'cr_sk_03', render: ({ foodWord, reg }) => regPick(reg, `한 번 속았으니까 이번엔 쉽게 안 달려갈래. 진짜 ${attachJosa(foodWord, '이/가')} 있는 거야?`, `아까 한 번 헛걸음해서요, 이번엔 진짜 ${attachJosa(foodWord, '이/가')} 있는 건가요?`, `한 번 속고 또 속진 않아. ${attachJosa(foodWord, '을/를')} 먼저 보여줘.`) },
  { id: 'cr_sk_04', render: ({ reg }) => regPick(reg, '아까 기대했다가 헛물켰잖아, 잠깐 여기서 지켜볼래.', '아까 기대했다가 헛걸음해서요, 잠깐 여기서 지켜볼게요.', '빈말이었잖아, 잠깐 거리 두고 볼래.') },
  { id: 'cr_sk_05', render: ({ foodWord, reg }) => regPick(reg, `내 눈엔 아직 반신반의야. ${attachJosa(foodWord, '을/를')} 진짜 챙겨줄 거지?`, `아직은 조금 반신반의해요. ${attachJosa(foodWord, '을/를')} 진짜 주실 건가요?`, `반신반의거든. 말만 하지 말고 ${attachJosa(foodWord, '을/를')} 보여줘.`) },
  { id: 'cr_sk_06', render: ({ reg }) => regPick(reg, '아까 약속 어긴 거 은근히 마음에 걸렸단 말이야.', '아까 기대했던 게 어긋나서 살짝 아쉬웠어요.', '아까 그냥 지나간 거 아직 기억하고 있어.') },
  { id: 'cr_sk_07', render: ({ foodWord, reg }) => regPick(reg, `${attachJosa(foodWord, '을/를')} 줄 듯 말 듯 장난친 거지? 이번엔 안 속아.`, `${attachJosa(foodWord, '을/를')} 주실 듯 말 듯 하셨잖아요. 이번엔 천천히 볼래요.`, `장난친 거 다 알아, 이번엔 쉽게 안 믿어.`) },
  { id: 'cr_sk_08', render: ({ reg }) => regPick(reg, '마음이 살짝 삐졌어, 이번엔 확실하게 보여줘야 풀릴걸?', '조금 서운해졌어요, 이번엔 확실히 보여주셔야 해요.', '좀 삐졌어. 확실할 때만 다가갈래.') },
  { id: 'cr_sk_09', render: ({ reg }) => regPick(reg, '방금 전 일 때문에 아직 귀가 살짝 눕네, 진짜 믿어도 돼?', '방금 전 일 때문에 아직 조금 망설여져요, 진짜 믿어도 될까요?', '방금 헛걸음해서 귀찮아졌어, 진짜 맞아?') },
  { id: 'cr_sk_10', render: ({ foodWord, reg }) => regPick(reg, `이번에도 ${attachJosa(foodWord, '이/가')} 없으면 진짜 한동안 째려볼 거야.`, `이번에도 ${attachJosa(foodWord, '이/가')} 없으면 정말 서운할 거예요.`, `이번에도 빈손이면 진짜 안 봐줄 거야.`) },
];

const TIRED_TOUCH_POOL: readonly PoolCandidate<PragmaticContext>[] = [
  { id: 'cr_hb_01', render: ({ reg }) => regPick(reg, '계속 만져서 조금 귀찮아졌어, 잠깐 쉴래.', '계속 쓰다듬어 주셔서 조금 귀찮아졌어요, 잠깐 쉴게요.', '계속 건드려서 좀 귀찮아졌어, 잠깐만 쉴래.') },
  { id: 'cr_hb_02', render: ({ reg }) => regPick(reg, '싫은 건 아닌데 너무 자주 만지니까 살짝 귀찮고 피곤하네.', '싫은 건 아닌데 조금 귀찮고 피곤해졌어요, 잠시만요.', '귀찮아… 싫은 건 아닌데 좀 내버려 둬.') },
  { id: 'cr_hb_03', render: ({ reg }) => regPick(reg, '지금은 손길보다 혼자 숨 돌리는 게 더 좋아, 살짝 귀찮거든.', '지금은 잠시 혼자 쉬고 싶어요, 조금 귀찮아졌거든요.', '자꾸 손대면 귀찮단 말이야, 잠깐 떨어져.') },
  { id: 'cr_hb_04', render: ({ reg }) => regPick(reg, '털에 손이 너무 많이 닿아서 조금 귀찮아, 이따가 다시 만져줘.', '자꾸 손이 닿아서 조금 귀찮아요, 이따가 다시 쓰다듬어 주세요.', '너무 자주 만져서 귀찮아, 이따가 해.') },
  { id: 'cr_hb_05', render: ({ reg }) => regPick(reg, '나도 가끔은 혼자 멍때릴 시간이 필요해, 지금은 좀 귀찮네.', '저도 가끔은 조용히 쉴 시간이 필요해요, 지금은 좀 귀찮네요.', '혼자 멍때릴래, 지금은 다 귀찮아.') },
  { id: 'cr_hb_06', render: ({ reg }) => regPick(reg, '조금만 떨어져서 얘기하면 안 될까? 계속 건드리니 귀찮아.', '조금만 거리 두고 얘기해요, 계속 만지시니 좀 귀찮아요.', '거리 좀 둬, 자꾸 건드리면 귀찮아.') },
  { id: 'cr_hb_07', render: ({ reg }) => regPick(reg, '배터리가 살짝 닳은 느낌이라 귀찮아졌어, 조금만 쉴게.', '기운이 조금 빠져서 귀찮아졌어요, 잠깐만 쉴게요.', '피곤하고 귀찮아, 잠깐 건드리지 마.') },
  { id: 'cr_hb_08', render: ({ reg }) => regPick(reg, '아까 충분히 만졌잖아, 지금은 귀찮으니까 눈으로만 봐줘.', '아까 충분히 쓰다듬어 주셨잖아요, 지금은 좀 귀찮아요.', '아까 많이 만졌잖아, 귀찮으니까 그만.') },
];

const WARY_CORE_POOL: readonly PoolCandidate<PragmaticContext>[] = [
  { id: 'cr_wr_01', render: ({ input, speaker, reg }) => input.isOwner ? regPick(reg, '깜짝 놀랐어, 잠깐 떨어져서 진정할래.', '깜짝 놀랐어요, 잠깐 떨어져서 진정할게요.', '깜짝 놀랐잖아, 잠깐 떨어져.') : regPick(reg, `${attachJosa(speaker, '은/는')} 아직 좀 경계돼, 천천히 와줘.`, `${attachJosa(speaker, '은/는')} 아직 조금 경계돼요, 천천히 와주세요.`, `${attachJosa(speaker, '은/는')} 경계돼, 가까이 오지 마.`) },
  { id: 'cr_wr_02', render: ({ reg }) => regPick(reg, '심장이 철렁했어… 너무 갑자기 다가오지 말아줘.', '심장이 철렁했어요… 너무 갑자기 다가오지 말아 주세요.', '갑자기 움직이지 마, 깜짝 놀랐어.') },
  { id: 'cr_wr_03', render: ({ speaker, reg }) => regPick(reg, `솔직히 아직은 ${attachJosa(speaker, '이/가')} 조금 조심스러워.`, `솔직히 아직은 ${attachJosa(speaker, '이/가')} 조금 조심스러워요.`, `아직 경계 풀 생각 없어, 천천히 해.`) },
  { id: 'cr_wr_04', render: ({ reg }) => regPick(reg, '방금 소리랑 움직임에 잔뜩 긴장했어, 천천히 숨 좀 고를게.', '방금 움직임에 잔뜩 긴장했어요, 천천히 숨 좀 고를게요.', '잔뜩 긴장했거든, 잠깐 가만히 있어.') },
  { id: 'cr_wr_05', render: ({ reg }) => regPick(reg, '지금은 한 발짝 뒤에서 지켜보는 게 마음이 편해.', '지금은 한 걸음 뒤에서 지켜보는 게 마음이 편해요.', '한 발짝 떨어져 있어, 아직 경계 중이야.') },
  { id: 'cr_wr_06', render: ({ reg }) => regPick(reg, '귀가 바짝 서 버렸어, 괜찮다는 걸 천천히 보여줘.', '귀가 바짝 서 버렸어요, 괜찮다고 천천히 알려주세요.', '귀 세우고 보고 있어, 갑자기 손대지 마.') },
  { id: 'cr_wr_07', render: ({ reg }) => regPick(reg, '아직은 낯설고 떨려서 선뜻 다가가기가 어렵네.', '아직은 낯설고 떨려서 바로 다가가기 어려워요.', '쉽게 안 다가갈 거야, 아직 무서워.') },
  { id: 'cr_wr_08', render: ({ reg }) => regPick(reg, '조금만 목소리를 낮춰주면 금방 안심할 수 있을 것 같아.', '목소리를 조금만 부드럽게 해주시면 안심될 것 같아요.', '조용히 천천히 말해, 놀랐단 말이야.') },
];

const SLEEP_CORE_POOL: readonly PoolCandidate<PragmaticContext>[] = [
  { id: 'cr_sl_01', render: ({ reg }) => regPick(reg, '음… 눈이 자꾸 감기네. 잠깐만 더 잘게, 이따 얘기하자…', '음… 눈이 자꾸 감겨요. 조금만 더 자고 이따 얘기해요…', '졸려… 잠깐만 더 잘래…') },
  { id: 'cr_sl_02', render: ({ reg }) => regPick(reg, '너무 졸려서 말끝이 흐려지네… 조금만 눈 붙일게.', '너무 졸려서 말이 흐려져요… 조금만 눈 붙일게요.', '너무 졸려, 이따 불러…') },
  { id: 'cr_sl_03', render: ({ reg }) => regPick(reg, '포근해서 스르르 잠이 와… 깨우지 말고 옆에 있어줘.', '포근해서 스르르 잠이 와요… 조용히 곁에 있어 주세요.', '스르르 감기네… 조용히 해줘…') },
  { id: 'cr_sl_04', render: ({ reg }) => regPick(reg, '하암… 오늘은 여기 웅크리고 푹 자고 싶어.', '하암… 오늘은 웅크리고 푹 자고 싶어요.', '하암… 그냥 잘래.') },
  { id: 'cr_sl_05', render: ({ reg }) => regPick(reg, '목소리가 자장가처럼 들리네… 조금만 더 잘게.', '목소리가 자장가처럼 들려요… 조금만 더 잘게요.', '자장가 같아… 잠깐만…') },
  { id: 'cr_sl_06', render: ({ reg }) => regPick(reg, '눈꺼풀이 천근만근이야… 꿈속에서 만나자.', '눈꺼풀이 너무 무거워요… 조금만 쉬고 올게요.', '눈이 안 떠져… 이따 얘기해.') },
  { id: 'cr_sl_07', render: ({ reg }) => regPick(reg, '지금 딱 깊은 잠 들려는 참이었어… 음냐.', '지금 막 깊은 잠 들려던 참이에요… 음냐.', '막 잠들려던 참인데…') },
  { id: 'cr_sl_08', render: ({ reg }) => regPick(reg, '잠깐 낮잠만 자고 일어나면 기운 날 거야…', '잠깐 낮잠만 자고 일어나면 기운 날 거예요…', '낮잠 좀 자고 얘기하자…') },
];

function buildConflictPool(conflict: Exclude<DriveConflictCode, ''>): readonly PoolCandidate<PragmaticContext>[] {
  switch (conflict) {
    case 'sleepy_and_hungry':
      return [
        { id: 'cr_cf_sh_1', render: ({ foodWord, reg }) => regPick(reg, `졸린데 ${attachJosa(foodWord, '은/는')} 또 먹고 싶단 말이야…`, `졸린데 ${attachJosa(foodWord, '은/는')} 또 먹고 싶어요…`, `졸린데 ${foodWord}도 생각나서 짜증 나…`) },
        { id: 'cr_cf_sh_2', render: ({ foodWord, reg }) => regPick(reg, `눈은 감기는데 뱃속에선 자꾸 ${attachJosa(foodWord, '을/를')} 찾네.`, `눈은 감기는데 뱃속에선 자꾸 ${attachJosa(foodWord, '을/를')} 찾아요.`, `눈은 감기는데 배는 고프고, ${attachJosa(foodWord, '을/를')} 먼저 줘.`) },
        { id: 'cr_cf_sh_3', render: ({ foodWord, reg }) => regPick(reg, `잠깐 자고 싶은데 ${attachJosa(foodWord, '이/가')} 아른거려서 못 자겠어.`, `잠깐 자고 싶은데 ${attachJosa(foodWord, '이/가')} 아른거려서 못 자겠어요.`, `자려는데 ${attachJosa(foodWord, '이/가')} 떠올라서 못 자겠어.`) },
        { id: 'cr_cf_sh_4', render: ({ foodWord, reg }) => regPick(reg, `${attachJosa(foodWord, '을/를')} 한 입만 먹고 바로 곯아떨어지면 딱이겠는데.`, `${attachJosa(foodWord, '을/를')} 조금만 먹고 바로 자면 딱 좋겠어요.`, `${attachJosa(foodWord, '을/를')} 먹고 잘지, 그냥 잘지 헷갈려.`) },
        { id: 'cr_cf_sh_5', render: ({ foodWord, reg }) => regPick(reg, `하암… 배도 고프고 졸리기도 해서 ${attachJosa(foodWord, '이랑/랑')} 베개 사이에서 고민 중이야.`, `하암… 배도 고프고 졸리기도 해서 ${attachJosa(foodWord, '이랑/랑')} 잠 사이에서 고민 중이에요.`, `하암… 배고프고 졸려서 둘 다 귀찮아.`) },
        { id: 'cr_cf_sh_6', render: ({ foodWord, reg }) => regPick(reg, `꾸벅꾸벅 졸면서도 코끝은 ${attachJosa(foodWord, '을/를')} 향하고 있어.`, `꾸벅꾸벅 졸면서도 자꾸 ${attachJosa(foodWord, '이/가')} 생각나요.`, `졸려 죽겠는데 배까지 꼬르륵거리네.`) },
        { id: 'cr_cf_sh_7', render: ({ foodWord, reg }) => regPick(reg, `먼저 잘까, ${attachJosa(foodWord, '을/를')} 먼저 먹을까 머리가 빙글빙글해.`, `먼저 잘지 ${attachJosa(foodWord, '을/를')} 먼저 먹을지 고민돼요.`, `잠이냐 ${attachJosa(foodWord, '이/가')} 먼저냐, 결정 못 하겠어.`) },
        { id: 'cr_cf_sh_8', render: ({ foodWord, reg }) => regPick(reg, `졸음보다 배고픔이 살짝 더 커서 ${attachJosa(foodWord, '이/가')} 자꾸 눈에 밟혀.`, `졸음보다 배고픔이 조금 더 커서 ${attachJosa(foodWord, '이/가')} 자꾸 생각나요.`, `졸린데 배고파서 잠이 안 와.`) },
      ];
    case 'play_vs_hungry':
      return [
        { id: 'cr_cf_ph_1', render: ({ toyWord, foodWord, reg }) => regPick(reg, `${attachJosa(toyWord, '이랑/랑')} 놀고 싶은데 ${foodWord}도 당겨서 갈팡질팡해!`, `${attachJosa(toyWord, '이랑/랑')} 놀고 싶은데 ${foodWord}도 먹고 싶어서 고민돼요!`, `${attachJosa(toyWord, '을/를')} 쫓아가려는데 배고파서 힘 빠져.`) },
        { id: 'cr_cf_ph_2', render: ({ toyWord, foodWord, reg }) => regPick(reg, `몸은 ${attachJosa(toyWord, '을/를')} 쫓고 싶은데 뱃속은 ${attachJosa(foodWord, '을/를')} 외치네!`, `몸은 ${attachJosa(toyWord, '을/를')} 쫓고 싶은데 뱃속은 ${attachJosa(foodWord, '을/를')} 찾아요!`, `놀고 싶기도 하고 배도 고프고, 둘 다 급해.`) },
        { id: 'cr_cf_ph_3', render: ({ toyWord, foodWord, reg }) => regPick(reg, `${attachJosa(foodWord, '을/를')} 먼저 먹고 ${attachJosa(toyWord, '을/를')} 쫓아갈까, 그냥 바로 놀까?`, `${attachJosa(foodWord, '을/를')} 먼저 먹고 ${attachJosa(toyWord, '을/를')} 가지고 놀까요?`, `밥부터 줄 거야, ${attachJosa(toyWord, '을/를')} 먼저 던질 거야?`) },
        { id: 'cr_cf_ph_4', render: ({ toyWord, reg }) => regPick(reg, `${attachJosa(toyWord, '이/가')} 굴러가는 게 자꾸 보이는데 배에서도 소리가 나!`, `${attachJosa(toyWord, '이/가')} 자꾸 눈에 들어오는데 배도 꽤 고파요!`, `배는 고픈데 ${attachJosa(toyWord, '이/가')} 자꾸 시선을 끄네.`) },
        { id: 'cr_cf_ph_5', render: ({ foodWord, toyWord, reg }) => regPick(reg, `한 번만 ${attachJosa(toyWord, '을/를')} 쫓고 나서 바로 ${attachJosa(foodWord, '을/를')} 먹으면 완벽할 텐데.`, `잠깐만 ${attachJosa(toyWord, '을/를')} 쫓고 ${attachJosa(foodWord, '을/를')} 먹으면 딱 좋겠어요.`, `놀기도 해야겠고 밥도 먹어야겠고 바쁘다 바빠.`) },
        { id: 'cr_cf_ph_6', render: ({ toyWord, reg }) => regPick(reg, `신나게 ${attachJosa(toyWord, '을/를')} 물고 뛰려다가 꼬르륵 소리에 멈칫했어.`, `신나게 ${attachJosa(toyWord, '을/를')} 쫓으려다가 배고파서 잠깐 멈췄어요.`, `뛰려는데 배고파서 기운이 덜 나.`) },
        { id: 'cr_cf_ph_7', render: ({ foodWord, reg }) => regPick(reg, `장난감도 좋지만 지금은 ${attachJosa(foodWord, '이/가')} 반쯤 더 당기네.`, `장난감도 좋지만 지금은 ${attachJosa(foodWord, '이/가')} 조금 더 생각나요.`, `놀자고 해도 배고픈 건 못 참아.`) },
        { id: 'cr_cf_ph_8', render: ({ toyWord, foodWord, reg }) => regPick(reg, `${attachJosa(toyWord, '이랑/랑')} ${attachJosa(foodWord, '을/를')} 동시에 챙길 순 없을까?`, `${attachJosa(toyWord, '이랑/랑')} ${attachJosa(foodWord, '을/를')} 둘 다 즐기고 싶어요!`, `둘 다 포기 못 해, 어쩌지.`) },
      ];
    case 'urgent_bladder_play':
      return [
        { id: 'cr_cf_bp_1', render: ({ toyWord, reg }) => regPick(reg, `${attachJosa(toyWord, '을/를')} 더 갖고 놀고 싶은데 화장실이 먼저 급해!`, `${attachJosa(toyWord, '을/를')} 더 갖고 놀고 싶은데 화장실이 먼저 급해요!`, `놀고 싶은데 화장실부터 해결해야겠어, 급해!`) },
        { id: 'cr_cf_bp_2', render: ({ doorWord, reg }) => regPick(reg, `노는 것도 좋은데 지금 ${attachJosa(doorWord, '이/가')} 너무 급해서 안절부절못하겠어!`, `노는 것도 좋은데 지금 ${attachJosa(doorWord, '이/가')} 너무 급해요!`, `지금 놀 때가 아니야, ${attachJosa(doorWord, '이/가')} 급해!`) },
        { id: 'cr_cf_bp_3', render: ({ toyWord, reg }) => regPick(reg, `잠깐만 ${attachJosa(toyWord, '은/는')} 내려두고 화장실부터 다녀올래!`, `잠깐만 ${attachJosa(toyWord, '은/는')} 두고 화장실부터 다녀올게요!`, `화장실 먼저 해결하고 와서 놀자, 급해.`) },
        { id: 'cr_cf_bp_4', render: ({ reg }) => regPick(reg, '놀다 보니 타이밍을 놓쳤어, 패드나 문 쪽 좀 얼른 봐줘!', '놀다 보니 좀 급해졌어요, 패드나 문 쪽 좀 봐주세요!', '지금 꽤 급하단 말이야, 문 쪽 봐줘!') },
        { id: 'cr_cf_bp_5', render: ({ reg }) => regPick(reg, '지금은 장난감보다 화장실이 1순위야, 얼른 해결하고 다시 놀자!', '지금은 화장실이 먼저예요, 다녀와서 마저 놀아요!', '화장실부터! 그래야 편하게 놀지.') },
        { id: 'cr_cf_bp_6', render: ({ reg }) => regPick(reg, '발을 동동 구르면서도 장난감에 눈이 가네, 그래도 화장실 먼저!', '조금 급한데도 장난감이 눈에 밟혀요, 그래도 화장실부터 갈게요!', '발 동동 구르는 거 안 보여? 급해!') },
        { id: 'cr_cf_bp_7', render: ({ doorWord, reg }) => regPick(reg, `${attachJosa(doorWord, '을/를')} 자꾸 쳐다보게 돼, 다녀오면 바로 이어서 놀아줘!`, `${attachJosa(doorWord, '을/를')} 자꾸 보게 돼요, 다녀와서 바로 놀아 주세요!`, `일단 ${attachJosa(doorWord, '으로/로')} 좀 가자, 급하니까.`) },
        { id: 'cr_cf_bp_8', render: ({ reg }) => regPick(reg, '신나게 놀다가 갑자기 급해져서 정신이 하나도 없어!', '신나게 놀다가 갑자기 급해져서 마음이 바빠요!', '아 급해, 잠깐 놀이 멈춰!') },
      ];
    case 'tired_of_touch':
      return [
        { id: 'cr_cf_tt_1', render: ({ reg }) => regPick(reg, '너는 좋지만 계속 만져서 잠깐만 쉴래.', '함께 있는 건 좋지만 계속 만지셔서 잠깐만 쉴게요.', '네가 싫은 건 아닌데 계속 만지니까 귀찮아, 잠깐만.') },
        { id: 'cr_cf_tt_2', render: ({ reg }) => regPick(reg, '네 옆에 있고 싶긴 한데 손길은 조금만 쉬어가자.', '옆에 있고 싶긴 한데 손길은 잠시 쉬어가고 싶어요.', '옆에는 있을게, 대신 손은 잠깐 치워줘.') },
        { id: 'cr_cf_tt_3', render: ({ reg }) => regPick(reg, '마음은 반가운데 몸이 살짝 피곤해서 눈으로만 인사할게.', '마음은 반가운데 조금 피곤해서 눈으로만 인사할게요.', '반갑긴 한데 자꾸 건드리면 귀찮아.') },
        { id: 'cr_cf_tt_4', render: ({ reg }) => regPick(reg, '좋아하니까 도망은 안 가지만 지금은 가만히 있고 싶어.', '좋아하니까 곁에 있지만 지금은 조용히 있고 싶어요.', '도망은 안 갈게, 그냥 가만히 두면 돼.') },
        { id: 'cr_cf_tt_5', render: ({ reg }) => regPick(reg, '쓰다듬는 건 좋았는데 슬슬 과해져서 잠깐 숨 돌릴래.', '쓰다듬어 주시는 건 좋은데 조금 쉴 시간이 필요해요.', '좀 과했어, 잠깐만 숨 돌릴게.') },
        { id: 'cr_cf_tt_6', render: ({ reg }) => regPick(reg, '가까이 앉아 있긴 할게, 대신 조금만 가만히 내버려 둬.', '가까이 앉아 있을게요, 잠시만 편하게 쉬게 해주세요.', '그냥 조용히 옆에 앉아만 있자.') },
        { id: 'cr_cf_tt_7', render: ({ reg }) => regPick(reg, '너랑 있는 건 편한데 손이 계속 오니까 살짝 귀찮네.', '함께 있는 건 편한데 계속 만지시니 조금 귀찮아요.', '계속 만지지 말고 말로만 해줘.') },
        { id: 'cr_cf_tt_8', render: ({ reg }) => regPick(reg, '조금만 쉬고 나면 다시 부비러 갈게, 잠깐만 기다려줘.', '조금만 쉬고 다시 다가갈게요, 잠시만 기다려 주세요.', '좀 쉬고 갈게, 재촉하지 마.') },
      ];
    case 'want_owner_but_wary':
      return [
        { id: 'cr_cf_ww_1', render: ({ reg }) => regPick(reg, '다가가고 싶은데 아직은 조금 경계돼.', '다가가고 싶은데 아직은 조금 경계돼요.', '궁금하긴 한데 아직 못 믿겠어.') },
        { id: 'cr_cf_ww_2', render: ({ reg }) => regPick(reg, '호기심이 자꾸 끄는데 발걸음이 살짝 망설여지네.', '호기심이 생기는데 아직 발걸음이 조금 망설여져요.', '보고 싶긴 한데 가까이 가긴 좀 그래.') },
        { id: 'cr_cf_ww_3', render: ({ reg }) => regPick(reg, '네가 궁금해서 눈은 못 떼겠는데 조금만 천천히 와줘.', '궁금해서 자꾸 보게 되는데 조금만 천천히 와주세요.', '천천히 와, 궁금해도 갑자기 오면 놀라.') },
        { id: 'cr_cf_ww_4', render: ({ reg }) => regPick(reg, '한 걸음 다가갔다가 또 멈칫하게 돼, 곧 익숙해지겠지?', '한 걸음 다가갔다가 멈칫하게 돼요, 곧 익숙해지겠죠?', '다가갈까 말까 아직 고민 중이야.') },
        { id: 'cr_cf_ww_5', render: ({ reg }) => regPick(reg, '친해지고 싶은 마음 반, 조심스러운 마음 반이야.', '친해지고 싶은 마음 반, 조심스러운 마음 반이에요.', '아직 반쯤 경계 중이야, 천천히 해.') },
        { id: 'cr_cf_ww_6', render: ({ reg }) => regPick(reg, '냄새만 슬쩍 맡아보고 싶은데 아직은 용기가 덜 나네.', '조금 더 가까이 가보고 싶은데 아직 용기가 덜 나요.', '조금만 더 지켜보고 다가갈지 정할래.') },
        { id: 'cr_cf_ww_7', render: ({ reg }) => regPick(reg, '눈을 마주치면 반가운데 손이 오면 살짝 움찔해져.', '눈 마주치는 건 좋은데 갑자기 다가오시면 조금 놀라요.', '급하게 다가오지만 않으면 괜찮아.') },
        { id: 'cr_cf_ww_8', render: ({ reg }) => regPick(reg, '천천히 기다려주면 내가 먼저 슬금슬금 갈게.', '천천히 기다려 주시면 제가 먼저 다가갈게요.', '먼저 다가갈 때까지 잠깐 기다려.') },
      ];
  }
}

const RECRUIT_CORE_POOL: readonly PoolCandidate<PragmaticContext>[] = [
  { id: 'cr_rc_01', render: ({ input, foodWord, doorWord, reg }) => input.bladder > 0.5 ? regPick(reg, `${attachJosa(doorWord, '을/를')} 갈 시간이야, 문 앞으로 이리 와봐!`, `${attachJosa(doorWord, '을/를')} 갈 시간이에요, 문 앞으로 이리 와보세요!`, `문 앞으로 이리 와봐, 지금 ${attachJosa(doorWord, '이/가')} 급하단 말이야!`) : regPick(reg, `${attachJosa(foodWord, '이/가')} 비었어, 이리 와봐! 밥그릇 쪽으로 같이 가자.`, `${attachJosa(foodWord, '이/가')} 비었어요, 이리 와보세요! 밥그릇 쪽 좀 봐주세요.`, `말만 하지 말고 이리 와봐, ${attachJosa(foodWord, '이/가')} 비었잖아!`) },
  { id: 'cr_rc_02', render: ({ input, reg }) => { const spot = input.bladder > 0.5 ? '문 앞' : '밥그릇 쪽'; return regPick(reg, `말만 하지 말고 잠깐 이리 와봐. ${spot} 좀 같이 보자니까, 지금 그게 급해.`, `잠깐만 이리 와보실래요? ${spot} 좀 같이 봐주셨으면 해요.`, `이리 와봐, ${spot} 보면 딱 알 텐데 왜 안 와.`); } },
  { id: 'cr_rc_03', render: ({ input, reg }) => { const spot = input.bladder > 0.5 ? '현관 문 쪽' : '빈 밥그릇'; return regPick(reg, `나 따라 이리 와봐! ${attachJosa(spot, '을/를')} 꼭 보여주고 싶어.`, `저 따라 이리 와보세요! ${attachJosa(spot, '을/를')} 꼭 봐주셔야 해요.`, `눈치챘으면 이리 와봐, ${attachJosa(spot, '이/가')} 문제잖아.`); } },
  { id: 'cr_rc_04', render: ({ input, foodWord, reg }) => input.bladder > 0.5 ? regPick(reg, '계속 문 쪽 보고 있는 거 보이지? 잠깐만 이리 와봐!', '계속 문 쪽 쳐다보고 있는 거 보이시죠? 이리 와보세요!', '문 앞까지 이리 와봐, 더 못 참겠어!') : regPick(reg, `내가 앞장설 테니까 이리 와봐, ${attachJosa(foodWord, '을/를')} 채워줘야 할 때야!`, `제가 앞장설게요, 이리 와보세요! ${attachJosa(foodWord, '을/를')} 채워주실 때예요.`, `앞장설 테니까 이리 와봐, 밥그릇 텅 비었어.`) },
  { id: 'cr_rc_05', render: ({ input, reg }) => { const spot = input.bladder > 0.5 ? '패드 쪽' : '밥그릇'; return regPick(reg, `자꾸 뒤돌아보며 부르잖아, 이리 와봐! ${attachJosa(spot, '이/가')} 급해.`, `자꾸 뒤돌아보며 부르잖아요, 이리 와보세요! ${attachJosa(spot, '이/가')} 급해요.`, `몇 번이나 부르잖아, 얼른 이리 와봐.`) } },
  { id: 'cr_rc_06', render: ({ input, reg }) => { const spot = input.bladder > 0.5 ? '문 앞' : '식기 앞'; return regPick(reg, `지금 내 시선 따라 이리 와봐, ${spot}에 딱 서 있을게.`, `제 시선 따라 이리 와보세요, ${spot}에서 기다리고 있을게요.`, `${spot}에서 기다릴 테니까 얼른 이리 와봐.`); } },
  { id: 'cr_rc_07', render: ({ input, reg }) => { const what = input.bladder > 0.5 ? '산책 준비' : '밥 챙기기'; return regPick(reg, `잠깐만 하던 거 멈추고 이리 와봐, 지금은 ${attachJosa(what, '이/가')} 제일 급해!`, `잠시만 이리 와보세요, 지금은 ${attachJosa(what, '이/가')} 제일 필요해요!`, `하던 거 잠깐 두고 이리 와봐, 급하단 말이야.`); } },
  { id: 'cr_rc_08', render: ({ input, foodWord, reg }) => input.bladder > 0.5 ? regPick(reg, '문 앞에서 꼬리 흔들고 있으니까 빨리 이리 와봐!', '문 앞에서 기다리고 있으니까 빨리 이리 와보세요!', '문 앞이야, 빨리 이리 와봐!') : regPick(reg, `빈 그릇만 쳐다보고 있잖아, 이리 와봐서 ${attachJosa(foodWord, '을/를')} 챙겨줘!`, `빈 그릇만 쳐다보고 있어요, 이리 와보셔서 ${attachJosa(foodWord, '을/를')} 챙겨주세요!`, `그릇 비어 있는 거 보이지? 이리 와봐!`) },
];

const ANTICIPATE_CORE_POOL: readonly PoolCandidate<PragmaticContext>[] = [
  { id: 'cr_an_01', render: ({ input, foodWord, toyWord, doorWord, reg }) => {
    const map: Record<WtaSlotName, [string, string, string]> = {
      Food: [`지금 ${attachJosa(foodWord, '을/를')} 줄 차례지?`, `지금 ${attachJosa(foodWord, '을/를')} 주실 차례죠?`, `이제 ${attachJosa(foodWord, '을/를')} 줄 차례지? 설마 아니야?`],
      Toy: [`이제 ${attachJosa(toyWord, '을/를')} 던져줄 차례지?`, `이제 ${attachJosa(toyWord, '을/를')} 던져주실 차례죠?`, `${attachJosa(toyWord, '을/를')} 던질 차례지? 빨리 해.`],
      Door: [`우리 곧 ${attachJosa(doorWord, '을/를')} 갈 차례지?`, `곧 ${attachJosa(doorWord, '을/를')} 갈 차례죠?`, `곧 나갈 차례지? 기대해도 돼?`],
      Owner: ['방금 나 부르려고 했지? 딱 맞췄지?', '방금 저 부르시려던 차례죠?', '나 부르려던 거 다 아는데?'],
    };
    const [c, p, g] = map[input.anticipatedSlot ?? 'Food'];
    return regPick(reg, c, p, g);
  }},
  { id: 'cr_an_02', render: ({ input, foodWord, toyWord, doorWord, reg }) => {
    const slot = input.anticipatedSlot ?? 'Food';
    const target = slot === 'Food' ? foodWord : slot === 'Toy' ? toyWord : slot === 'Door' ? doorWord : '나 부르기';
    return regPick(reg, `이 흐름이면 다음엔 분명 ${attachJosa(target, '이/가')} 나올 차례지?`, `이 흐름이면 다음엔 분명 ${attachJosa(target, '이/가')} 나올 차례죠?`, `다음엔 ${attachJosa(target, '이/가')} 나올 차례잖아, 맞지?`);
  }},
  { id: 'cr_an_03', render: ({ input, foodWord, toyWord, reg }) => {
    const target = input.anticipatedSlot === 'Toy' ? toyWord : foodWord;
    return regPick(reg, `벌써 감이 딱 왔어! 곧 ${attachJosa(target, '을/를')} 꺼낼 차례지?`, `벌써 감이 딱 왔어요! 곧 ${attachJosa(target, '을/를')} 꺼내실 차례죠?`, `감이 딱 오는데, 이번엔 헛다리 아니겠지?`);
  }},
  { id: 'cr_an_04', render: ({ input, foodWord, toyWord, reg }) => {
    const target = input.anticipatedSlot === 'Toy' ? toyWord : foodWord;
    return regPick(reg, `네 움직임만 봐도 알아, 이제 ${attachJosa(target, '을/를')} 챙겨줄 차례잖아!`, `움직임만 봐도 알아요, 이제 ${attachJosa(target, '을/를')} 챙겨주실 차례죠!`, `움직임 보면 딱 ${attachJosa(target, '을/를')} 줄 때던데.`);
  }},
  { id: 'cr_an_05', render: ({ input, foodWord, toyWord, reg }) => {
    const target = input.anticipatedSlot === 'Toy' ? toyWord : foodWord;
    return regPick(reg, `미리 자리 잡고 기다리고 있어, ${attachJosa(target, '이/가')} 나올 타이밍 맞지?`, `미리 자리 잡고 기다리고 있어요, ${attachJosa(target, '이/가')} 나올 타이밍 맞죠?`, `미리 기다리고 있는데 설마 그냥 지나가진 않겠지?`);
  }},
  { id: 'cr_an_06', render: ({ reg }) => regPick(reg, '우리 늘 이 순서대로 했잖아, 이번에도 내 예감이 맞을 차례지?', '우리 늘 이 순서대로 했잖아요, 이번에도 예감이 맞을 차례죠?', '늘 이 순서였는데 이번에도 맞겠지?') },
  { id: 'cr_an_07', render: ({ input, foodWord, toyWord, reg }) => {
    const target = input.anticipatedSlot === 'Toy' ? toyWord : foodWord;
    return regPick(reg, `딱 보니까 다음 장면은 ${attachJosa(target, '이랑/랑')} 함께하는 시간이네!`, `딱 보니까 다음은 ${attachJosa(target, '이랑/랑')} 함께하는 시간이네요!`, `다음엔 ${attachJosa(target, '을/를')} 볼 차례지?`);
  }},
  { id: 'cr_an_08', render: ({ reg }) => regPick(reg, '눈치 백 단이지? 네가 다음으로 뭐 하려는지 벌써 눈치챘어!', '제가 눈치가 빠르죠? 다음으로 뭐 하실지 벌써 알 것 같아요!', '다음에 뭐 하려는지 대충 눈치챘어.') },
];

const AFFECTION_CORE_POOL: readonly PoolCandidate<PragmaticContext>[] = [
  { id: 'cr_af_01', render: ({ input, reg }) => {
    const aff = input.affectionBehavior;
    if (aff === 'belly_up') return regPick(reg, '네 옆에 있으니까 완전히 풀어지네. 배 보여줄 테니까 잠깐만 쓰다듬어 줄래?', '곁에 있으니까 완전히 마음이 놓여요. 배 보여드릴 테니 살짝 쓰다듬어 주실래요?', '배는 보여줄게, 대신 살살 만져.');
    if (aff === 'cuddle') return regPick(reg, '오늘은 괜히 네 옆구리에 딱 붙어 있고 싶어. 이대로 조금만 가만히 있자.', '오늘은 괜히 옆구리에 딱 붙어 있고 싶어요. 이대로 조금만 쉬어요.', '옆구리만 살짝 빌릴게, 가만히 있어.');
    if (aff === 'gift_bring') return regPick(reg, '네가 좋아할 것 같아서 아끼는 장난감을 물어왔어! 한번 봐줘.', '좋아하실 것 같아서 아끼는 장난감을 물어왔어요! 한번 보세요.', '여기 장난감 가져왔어, 괜히 챙겨온 거야.');
    return regPick(reg, '조용해서 괜히 네 팔에 코끝을 쓱 부벼봤어, 나 여기 있어!', '조용해서 살짝 기대봤어요, 저 여기 있어요!', '심심해서 슬쩍 건드려봤어, 나 좀 봐.');
  }},
  { id: 'cr_af_02', render: ({ reg }) => regPick(reg, '이만큼 마음 놓고 기댈 수 있는 건 너밖에 없어.', '이렇게 마음 놓고 기댈 수 있어서 참 따뜻해요.', '너니까 이만큼 옆에 붙어 있는 거야.') },
  { id: 'cr_af_03', render: ({ reg }) => regPick(reg, '네 체온이 느껴지니까 세상이 다 느긋해지는 기분이야.', '곁에 있으니까 온몸이 나른하고 포근해요.', '옆이 따뜻해서 그냥 여기 있을래.') },
  { id: 'cr_af_04', render: ({ reg }) => regPick(reg, '가만히 있으면 자꾸 네 쪽으로 몸이 기울어지네, 어쩔 수 없지 뭐.', '가만히 있으면 자꾸 곁으로 다가가게 돼요.', '딱히 애교 부리는 건 아니고 여기가 편해서 그래.') },
  { id: 'cr_af_05', render: ({ reg }) => regPick(reg, '오늘따라 유난히 더 붙어 있고 싶어서 꼬리가 멈추질 않아.', '오늘따라 유난히 곁에 있고 싶어서 기분이 좋아요.', '오늘은 그냥 옆에 좀 붙어 있을래.') },
  { id: 'cr_af_06', render: ({ reg }) => regPick(reg, '네 손등에 턱 살짝 올려둬도 괜찮지? 여기가 내 지정석이야.', '손등에 살짝 기대도 괜찮을까요? 여기가 제일 포근해요.', '여기 내 자리니까 조금만 비켜줘.') },
  { id: 'cr_af_07', render: ({ reg }) => regPick(reg, '아무 말 안 하고 이렇게 기대 있어도 기분이 다 전해지는 것 같아.', '별말 없이 이렇게 곁에 있어도 마음이 참 편해요.', '말 안 해도 그냥 옆에 있으면 돼.') },
  { id: 'cr_af_08', render: ({ reg }) => regPick(reg, '네가 웃어주면 나도 덩달아 배까지 까뒤집고 싶어져!', '웃어주시면 저도 덩달아 기분이 최고로 좋아져요!', '흥, 그렇게 웃어주면 나도 기분 풀리잖아.') },
];

const HUNGER_CORE_POOL: readonly PoolCandidate<PragmaticContext>[] = [
  { id: 'cr_hu_01', render: ({ foodWord, reg }) => regPick(reg, `솔직히 슬슬 배가 고파서 ${attachJosa(foodWord, '이/가')} 자꾸 생각나.`, `솔직히 슬슬 배가 고파서 ${attachJosa(foodWord, '이/가')} 자꾸 생각나요.`, `배고파서 ${attachJosa(foodWord, '이/가')} 자꾸 떠올라, 좀 챙겨줘.`) },
  { id: 'cr_hu_02', render: ({ foodWord, reg }) => regPick(reg, `방금 배에서 작게 소리 난 거 들었어? ${attachJosa(foodWord, '을/를')} 먹을 시간 같아.`, `방금 배에서 소리 난 거 들으셨어요? ${attachJosa(foodWord, '을/를')} 먹을 때가 된 것 같아요.`, `배에서 소리 나잖아, ${attachJosa(foodWord, '을/를')} 줄 때 됐어.`) },
  { id: 'cr_hu_03', render: ({ foodWord, reg }) => regPick(reg, `시선이 자꾸 밥그릇으로 가네, ${attachJosa(foodWord, '을/를')} 조금만 챙겨줄 수 있어?`, `자꾸 밥그릇 쪽으로 눈이 가네요, ${attachJosa(foodWord, '을/를')} 조금 챙겨주실 수 있어요?`, `밥그릇만 쳐다보고 있잖아, ${attachJosa(foodWord, '은/는')} 언제 나와?`) },
  { id: 'cr_hu_04', render: ({ foodWord, reg }) => regPick(reg, `다른 생각 하려는데 머릿속이 온통 ${attachJosa(foodWord, '으로/로')} 가득 찼어.`, `다른 생각 하려는데 자꾸 ${attachJosa(foodWord, '이/가')} 떠올라요.`, `지금은 ${attachJosa(foodWord, '이/가')} 제일 급해, 다른 건 몰라.`) },
  { id: 'cr_hu_05', render: ({ foodWord, reg }) => regPick(reg, `코끝에서 벌써 맛있는 ${attachJosa(foodWord, '이/가')} 스치는 기분이야!`, `왠지 맛있는 ${attachJosa(foodWord, '이/가')} 기다리고 있을 것 같아요!`, `${attachJosa(foodWord, '을/를')} 빨리 먹어야 기운이 날 텐데.`) },
  { id: 'cr_hu_06', render: ({ foodWord, reg }) => regPick(reg, `배가 꽤 출출해졌어, 오늘 ${attachJosa(foodWord, '은/는')} 언제쯤 먹을 수 있을까?`, `배가 꽤 출출해졌어요, 오늘 ${attachJosa(foodWord, '은/는')} 언제 먹을 수 있을까요?`, `출출해 죽겠어, ${attachJosa(foodWord, '은/는')} 아직 멀었어?`) },
  { id: 'cr_hu_07', render: ({ foodWord, reg }) => regPick(reg, `지금 ${attachJosa(foodWord, '을/를')} 한 그릇 뚝딱 비우면 기분이 날아갈 것 같아!`, `지금 ${attachJosa(foodWord, '을/를')} 먹으면 기분이 정말 좋아질 것 같아요!`, `배고프면 예민해지거든, ${attachJosa(foodWord, '을/를')} 좀 줘.`) },
  { id: 'cr_hu_08', render: ({ foodWord, reg }) => regPick(reg, `입맛을 쩝쩝 다시고 있잖아, 나 지금 ${attachJosa(foodWord, '이/가')} 간절해.`, `입맛을 다시고 있어요, 지금 ${attachJosa(foodWord, '이/가')} 정말 먹고 싶거든요.`, `눈빛 보면 알잖아, ${attachJosa(foodWord, '을/를')} 기다리는 중이야.`) },
];

const TOY_CORE_POOL: readonly PoolCandidate<PragmaticContext>[] = [
  { id: 'cr_ty_01', render: ({ toyWord, reg }) => regPick(reg, `가만히 있으려는데 자꾸 ${attachJosa(toyWord, '으로/로')} 눈이 가네. 한 번만 던져주면 안 돼?`, `가만히 있으려는데 자꾸 ${attachJosa(toyWord, '이/가')} 눈에 밟혀요. 한 번만 던져주실래요?`, `${attachJosa(toyWord, '을/를')} 멍하니 보고만 있지 말고 한 번 던져줘.`) },
  { id: 'cr_ty_02', render: ({ toyWord, reg }) => regPick(reg, `지금 당장 ${attachJosa(toyWord, '을/를')} 물고 온 방을 뛰어다니고 싶어!`, `지금 바로 ${attachJosa(toyWord, '을/를')} 쫓아다니며 놀고 싶어요!`, `몸이 근질거려, ${attachJosa(toyWord, '을/를')} 굴려봐.`) },
  { id: 'cr_ty_03', render: ({ toyWord, reg }) => regPick(reg, `${attachJosa(toyWord, '이/가')} 살짝만 움직여도 바로 튀어 나갈 준비가 돼 있어.`, `${attachJosa(toyWord, '이/가')} 움직이면 바로 달려갈 준비가 됐어요!`, `${attachJosa(toyWord, '을/를')} 쥐고 있으면서 왜 안 던져?`) },
  { id: 'cr_ty_04', render: ({ toyWord, reg }) => regPick(reg, `오늘따라 ${attachJosa(toyWord, '이랑/랑')} 신나게 한 판 붙고 싶은 기분이야!`, `오늘따라 ${attachJosa(toyWord, '이랑/랑')} 신나게 놀고 싶은 기분이에요!`, `심심하니까 ${attachJosa(toyWord, '을/를')} 던져봐.`) },
  { id: 'cr_ty_05', render: ({ toyWord, reg }) => regPick(reg, `발끝이 벌써 들썩거려, ${attachJosa(toyWord, '을/를')} 멀리 던져주면 바로 물어올게!`, `발끝이 벌써 들썩거려요, ${attachJosa(toyWord, '을/를')} 던져주시면 바로 물어올게요!`, `멀리 던져봐, 내가 바로 물어올게.`) },
  { id: 'cr_ty_06', render: ({ toyWord, reg }) => regPick(reg, `에너지가 넘쳐서 가만있기 힘드네, ${attachJosa(toyWord, '을/를')} 흔들어 줄래?`, `에너지가 넘쳐서 가만히 있기 힘들어요, ${attachJosa(toyWord, '을/를')} 흔들어 주실래요?`, `가만있기 심심해, ${attachJosa(toyWord, '을/를')} 좀 움직여봐.`) },
  { id: 'cr_ty_07', render: ({ toyWord, reg }) => regPick(reg, `방금 ${attachJosa(toyWord, '이/가')} 반짝하고 시야에 잡혔어, 놓치기 싫은걸!`, `방금 ${attachJosa(toyWord, '이/가')} 눈에 확 들어왔어요, 같이 놀고 싶어요!`, `눈앞에 ${attachJosa(toyWord, '이/가')} 있는데 안 놀고 배겨?`) },
  { id: 'cr_ty_08', render: ({ toyWord, reg }) => regPick(reg, `한 판만 짧게 ${attachJosa(toyWord, '을/를')} 쫓아가고 오면 기분 최고일 것 같아.`, `잠깐만 ${attachJosa(toyWord, '을/를')} 쫓고 오면 기분이 확 풀릴 것 같아요.`, `딱 한 번만 ${attachJosa(toyWord, '을/를')} 던져주면 안 될까?`) },
];

const BLADDER_CORE_POOL: readonly PoolCandidate<PragmaticContext>[] = [
  { id: 'cr_bl_01', render: ({ doorWord, reg }) => regPick(reg, `${attachJosa(doorWord, '이/가')} 지금 좀 급해, 패드나 문 쪽 좀 얼른 봐줘!`, `${attachJosa(doorWord, '이/가')} 지금 조금 급해요, 패드나 문 쪽 좀 봐주세요!`, `지금 꽤 급해, ${attachJosa(doorWord, '으로/로')} 좀 가자!`) },
  { id: 'cr_bl_02', render: ({ reg }) => regPick(reg, '지금 화장실이 꽤 급해서 자꾸 문 쪽을 쳐다보게 돼.', '지금 화장실이 꽤 급해서 자꾸 문 쪽을 보게 돼요.', '화장실 급하단 말이야, 눈치 좀 채줘.') },
  { id: 'cr_bl_03', render: ({ reg }) => regPick(reg, '배변 패드 쪽으로 얼른 다녀와야 마음이 편해질 것 같아.', '배변 패드 쪽으로 얼른 다녀와야 편해질 것 같아요.', '패드 쪽 좀 빨리 봐줘, 급해.') },
  { id: 'cr_bl_04', render: ({ reg }) => regPick(reg, '발을 동동 구르고 있잖아, 잠깐만 바깥이나 패드 쪽 해결해줘!', '지금 조금 급해서 안절부절못하고 있어요, 패드 쪽 좀 봐주세요!', '안절부절못하는 거 보이지? 급해!') },
  { id: 'cr_bl_05', render: ({ doorWord, reg }) => regPick(reg, `지금은 다른 거보다 ${attachJosa(doorWord, '이/가')} 제일 급한 상황이야.`, `지금은 다른 것보다 ${attachJosa(doorWord, '이/가')} 제일 급해요.`, `일단 화장실부터 해결하자, 지금 급해.`) },
  { id: 'cr_bl_06', render: ({ reg }) => regPick(reg, '문하고 너를 번갈아 보는 이유 알겠지? 지금 좀 급해!', '문하고 번갈아 쳐다보는 이유 아시겠죠? 조금 급해요!', '자꾸 문 보잖아, 얼른 해결해줘.') },
  { id: 'cr_bl_07', render: ({ reg }) => regPick(reg, '얼른 화장실만 해결하고 오면 다시 신나게 놀 수 있어!', '얼른 화장실만 해결하고 오면 다시 편하게 놀 수 있어요!', '빨리 다녀와야 편해지겠어.') },
  { id: 'cr_bl_08', render: ({ reg }) => regPick(reg, '지금 조금만 더 기다리면 진짜 힘들 것 같아, 문 쪽 봐줘!', '조금만 더 기다리면 힘들 것 같아요, 패드나 문 쪽 봐주세요!', '더는 못 기다리겠어, 얼른!') },
];

const EATING_CORE_POOL: readonly PoolCandidate<PragmaticContext>[] = [
  { id: 'cr_et_01', render: ({ foodWord, reg }) => regPick(reg, `${attachJosa(foodWord, '을/를')} 먹는 중이야, 너무 맛있어!`, `${attachJosa(foodWord, '을/를')} 먹는 중이에요, 정말 맛있어요!`, `${attachJosa(foodWord, '을/를')} 먹는 중이니까 잠깐만.`) },
  { id: 'cr_et_02', render: ({ foodWord, reg }) => regPick(reg, `오물오물… 오늘 ${attachJosa(foodWord, '이/가')} 유난히 꿀맛이네!`, `오물오물… 오늘 ${attachJosa(foodWord, '이/가')} 유난히 맛있네요!`, `오물오물… 맛은 있네.`) },
  { id: 'cr_et_03', render: ({ foodWord, reg }) => regPick(reg, `지금 한창 ${attachJosa(foodWord, '을/를')} 뚝딱 해치우는 중이라 행복해.`, `지금 한창 ${attachJosa(foodWord, '을/를')} 맛있게 먹는 중이에요.`, `먹는 동안은 방해하지 마, 맛있다.`) },
  { id: 'cr_et_04', render: ({ foodWord, reg }) => regPick(reg, `한 입 먹을 때마다 기운이 쑥쑥 나, ${attachJosa(foodWord, '은/는')} 역시 최고야!`, `한 입 먹을 때마다 기운이 나요, ${attachJosa(foodWord, '은/는')} 정말 최고예요!`, `역시 ${attachJosa(foodWord, '을/를')} 먹어야 기분이 좀 풀리지.`) },
  { id: 'cr_et_05', render: ({ reg }) => regPick(reg, '볼이 빵빵해질 정도로 맛있게 먹는 중이야, 다 먹고 얘기하자!', '맛있게 먹는 중이에요, 얼른 다 먹고 얘기할게요!', '입에 가득 찼어, 다 삼키고 말할게.') },
  { id: 'cr_et_06', render: ({ foodWord, reg }) => regPick(reg, `챙겨준 ${attachJosa(foodWord, '이/가')} 딱 내 취향이야, 남김없이 먹을게.`, `챙겨주신 ${attachJosa(foodWord, '이/가')} 딱 제 취향이에요, 맛있게 먹을게요.`, `그래, 이 정도 ${attachJosa(foodWord, '은/는')} 돼야지.`) },
  { id: 'cr_et_07', render: ({ reg }) => regPick(reg, '냠냠… 배가 채워지니까 세상 부러울 게 없네.', '냠냠… 배가 채워지니까 마음이 참 편해져요.', '냠냠… 이제 좀 살 것 같네.') },
  { id: 'cr_et_08', render: ({ foodWord, reg }) => regPick(reg, `고마워, ${attachJosa(foodWord, '을/를')} 먹으니까 꼬리가 저절로 흔들려!`, `감사해요, ${attachJosa(foodWord, '을/를')} 먹으니까 기분이 너무 좋아요!`, `잘 먹을게, ${attachJosa(foodWord, '은/는')} 합격이야.`) },
];

const MATCHED_WORD_CORE_POOL: readonly PoolCandidate<PragmaticContext>[] = [
  { id: 'cr_mw_01', render: ({ input, safeHeardWord, reg }) => {
    const hw = safeHeardWord;
    const slot = input.matchedSlot ?? 'Owner';
    if (slot === 'Food') return regPick(reg, `${hw}? 벌써 밥그릇 앞에서 기다릴게.`, `${hw}요? 벌써 밥그릇 앞에서 기다릴게요.`, `${hw}? 알았어, 밥그릇 앞에서 기다릴게.`);
    if (slot === 'Toy') return regPick(reg, `${hw}? 얼른 던져줘, 바로 물어올게!`, `${hw}요? 얼른 던져주세요, 바로 물어올게요!`, `${hw}? 말만 말고 한 번 굴려봐.`);
    if (slot === 'Door') return regPick(reg, `${hw}? 벌써 문 앞에 가서 서 있을게!`, `${hw}요? 벌써 문 앞에서 기다리고 있을게요!`, `${hw}? 문 앞에서 딱 기다릴게.`);
    return regPick(reg, `${hw}! 바로 네 옆으로 갈게.`, `${hw}요! 바로 곁으로 갈게요.`, `${hw}? 알았어, 듣고 있어.`);
  }},
  { id: 'cr_mw_02', render: ({ safeHeardWord, reg }) => {
    const v = getCollocationVerb(safeHeardWord);
    return regPick(reg, `${safeHeardWord}? 지금 당장 ${v.desire}!`, `${safeHeardWord}요? 지금 바로 ${v.desirePolite}!`, `${safeHeardWord}? 이번엔 진짜 ${v.askWhen}?`);
  }},
  { id: 'cr_mw_03', render: ({ safeHeardWord, reg }) => regPick(reg, `${safeHeardWord} 소리 들으니까 귀가 딱 서네.`, `${safeHeardWord} 소리 들으니까 귀가 딱 서요.`, `${safeHeardWord}? 진짜 맞는지 볼게.`) },
  { id: 'cr_mw_04', render: ({ safeHeardWord, reg }) => {
    const v = getCollocationVerb(safeHeardWord);
    return regPick(reg, `${safeHeardWord} 얘기 나왔으니 얼른 ${v.request}!`, `${safeHeardWord} 얘기 나왔으니 얼른 ${v.requestPolite}!`, `${safeHeardWord}? 얼른 ${v.request}.`);
  }},
  { id: 'cr_mw_05', render: ({ safeHeardWord, reg }) => regPick(reg, `${attachJosa(safeHeardWord, '이/가')} 제일 반갑지, 벌써 준비됐어!`, `${attachJosa(safeHeardWord, '이/가')} 제일 반가워요, 벌써 준비됐어요!`, `${attachJosa(safeHeardWord, '은/는')} 거절 안 해.`) },
  { id: 'cr_mw_06', render: ({ safeHeardWord, reg }) => regPick(reg, `방금 ${safeHeardWord} 소리 들었지? 꼬리가 멈추질 않네!`, `방금 ${safeHeardWord} 소리 들었어요, 기분이 확 살아나요!`, `${safeHeardWord} 말 꺼냈으면 책임져야 해.`) },
  { id: 'cr_mw_07', render: ({ safeHeardWord, reg }) => {
    const v = getCollocationVerb(safeHeardWord);
    return regPick(reg, `오, ${safeHeardWord}? 나 지금 딱 ${v.desire}!`, `오, ${safeHeardWord}요? 저 지금 딱 ${v.desirePolite}!`, `${safeHeardWord}? 진짜 ${v.askWhen}?`);
  }},
  { id: 'cr_mw_08', render: ({ safeHeardWord, reg }) => regPick(reg, `${attachJosa(safeHeardWord, '은/는')} 듣자마자 몸이 먼저 반응하네!`, `${attachJosa(safeHeardWord, '은/는')} 듣자마자 마음이 들떠요!`, `${attachJosa(safeHeardWord, '이/가')} 들려서 일단 고개는 돌렸어.`) },
];

/**
 * Pronoun / action continuations for Slot ② when Slot ①/③ already mentioned the matched keyword,
 * preventing awkward cross-sentence repetition like "맘마... 맘마...".
 */
const MATCHED_FOLLOWUP_POOL: readonly PoolCandidate<PragmaticContext>[] = [
  { id: 'cr_mf_01', render: ({ input, reg }) => {
    const slot = input.matchedSlot ?? 'Owner';
    if (slot === 'Food') return regPick(reg, '벌써 밥그릇 앞에 가서 앉아 있을게!', '벌써 밥그릇 앞에 가서 앉아 있을게요!', '일단 밥그릇 앞에서 지켜볼게.');
    if (slot === 'Toy') return regPick(reg, '얼른 던져줘, 바로 물어올게!', '얼른 던져주세요, 바로 물어올게요!', '말만 말고 바로 굴려봐.');
    if (slot === 'Door') return regPick(reg, '벌써 문 앞에 가서 서 있을게!', '벌써 문 앞에서 기다릴게요!', '문 앞에서 딱 기다릴게.');
    return regPick(reg, '그 말 들으니까 귀가 딱 서네.', '그 말씀 들으니까 귀가 딱 서요.', '알았어, 바로 귀 기울일게.');
  }},
  { id: 'cr_mf_02', render: ({ input, reg }) => {
    const slot = input.matchedSlot ?? 'Owner';
    if (slot === 'Food') return regPick(reg, '코끝에 벌써 맛있는 냄새가 스치는 것 같아.', '벌써 맛있는 냄새가 나는 것 같아요.', '입맛부터 다시게 만들지 마.');
    if (slot === 'Toy') return regPick(reg, '발끝이 벌써 들썩거리잖아, 바로 쫓아갈게!', '발끝이 들썩거려요, 바로 쫓아갈게요!', '바로 튀어 나갈 준비는 됐어.');
    if (slot === 'Door') return regPick(reg, '발이 근질거려서 문 앞에서 못 참겠는데!', '바깥 나갈 생각에 벌써 들떠요!', '금방 나갈 거 아니면 기대 시키지 마.');
    return regPick(reg, '지금 바로 네 옆으로 딱 붙을게!', '지금 바로 곁으로 갈게요!', '일단 네 쪽으로 고개는 돌렸어.');
  }},
  { id: 'cr_mf_03', render: ({ reg }) => regPick(reg, '그거라면 지금 당장 준비 완료야!', '그거라면 지금 바로 준비됐어요!', '그거 진짜면 지금 바로 움직일게.') },
  { id: 'cr_mf_04', render: ({ reg }) => regPick(reg, '꼬리가 저절로 흔들리잖아, 얼른 가자!', '기분 좋아져서 꼬리가 저절로 흔들려요!', '이번엔 빈말 아니지? 두고 볼게.') },
  { id: 'cr_mf_05', render: ({ reg }) => regPick(reg, '눈 반짝이면서 바로 옆에 앉아 있을게.', '눈 반짝이면서 곁에서 기다릴게요.', '딱 여기 앉아서 지켜보고 있을게.') },
  { id: 'cr_mf_06', render: ({ reg }) => regPick(reg, '그 말 한마디에 기분이 확 살아나네!', '그 한마디에 기분이 확 좋아져요!', '뭐, 그거라면 나도 반갑긴 해.') },
  { id: 'cr_mf_07', render: ({ reg }) => regPick(reg, '망설이지 말고 지금 바로 시작하자!', '망설이지 말고 지금 바로 해요!', '뜸 들이지 말고 어서 보여줘.') },
  { id: 'cr_mf_08', render: ({ reg }) => regPick(reg, '그거 기다리느라 눈을 못 떼겠어.', '그거 기다리느라 눈을 못 떼겠어요.', '말 꺼냈으니까 얼른 챙겨줘.') },
];

const CALM_CORE_POOL: readonly PoolCandidate<PragmaticContext>[] = [
  { id: 'cr_cm_01', render: ({ input, reg }) => (input.bondDepth ?? 0) > 0.65 ? regPick(reg, '너랑 이렇게 마주 보고 얘기하는 게 이젠 제일 편하네.', '이렇게 마주 보고 얘기하는 게 참 편하고 좋아요.', '너랑 마주 보는 건 뭐, 나쁘진 않아.') : regPick(reg, '네가 곁에 있어서 마음이 참 편하고 느긋해.', '곁에 계셔서 마음이 편하고 차분해요.', '그냥 주변 살피면서 쉬고 있었어.') },
  { id: 'cr_cm_02', render: ({ reg }) => regPick(reg, '지금 공기가 딱 기분 좋아서 나른하게 쉬고 있었어.', '지금 분위기가 참 포근해서 느긋하게 쉬고 있었어요.', '별일 없이 가만히 쉬는 중이었어.') },
  { id: 'cr_cm_03', render: ({ reg }) => regPick(reg, '특별한 일 없어도 네가 옆에 있으면 하루가 든든해.', '별일 없어도 곁에 계셔 주시니 마음이 든든해요.', '옆에 있으니까 일단 안심은 돼.') },
  { id: 'cr_cm_04', render: ({ reg }) => regPick(reg, '방 안 냄새랑 소리들을 천천히 느끼면서 평온하게 지내고 있어.', '주변을 천천히 살피며 편안하게 지내고 있어요.', '주변 구경하면서 혼자 시간 보내는 중이야.') },
  { id: 'cr_cm_05', render: ({ reg }) => regPick(reg, '오늘은 마음이 잔잔해서 무슨 얘기든 느긋하게 들을 수 있어.', '오늘은 마음이 차분해서 어떤 얘기든 편하게 들을 수 있어요.', '뭐, 큰일은 없어서 차분하긴 해.') },
  { id: 'cr_cm_06', render: ({ reg }) => regPick(reg, '네 표정이 편안해 보여서 나도 덩달아 기분이 좋아졌어.', '표정이 편안해 보이셔서 저도 덩달아 기분이 좋아졌어요.', '표정 보니까 오늘은 좀 여유 있어 보이네.') },
  { id: 'cr_cm_07', render: ({ reg }) => regPick(reg, '햇살 드는 자리에 앉아 있듯이 마음이 몽글몽글해.', '따뜻한 자리에 앉아 있는 것처럼 마음이 포근해요.', '나른하네, 지금 딱 멍때리기 좋은 때야.') },
  { id: 'cr_cm_08', render: ({ reg }) => regPick(reg, '네 발소리만 들어도 이제는 금방 알아채고 고개가 돌아가.', '발소리만 들어도 금방 알아채고 마음이 놓여요.', '발소리 듣고 네가 온 줄은 알았어.') },
  { id: 'cr_cm_09', render: ({ reg }) => regPick(reg, '아무것도 안 하고 그냥 같이 숨 쉬는 시간도 꽤 좋네.', '아무것도 안 하고 나란히 쉬는 시간도 참 좋아요.', '그냥 조용히 있는 것도 나쁘지 않아.') },
  { id: 'cr_cm_10', render: ({ reg }) => regPick(reg, '기분이 참 부드럽게 가라앉아 있어서 지금이 딱 좋아.', '마음이 부드럽게 안정돼서 지금이 참 좋아요.', '지금 상태는 뭐, 그냥저냥 괜찮아.') },
];

// ---------------------------------------------------------------------------
// SLOT ③: 주인 발화 · 기억 · 약속 · 인과 직감 · 에피소드 콜백 (12+ variants)
// ---------------------------------------------------------------------------

function formatEpisodeCallback(ep: string, reg: SpeechRegister): string {
  if (ep.startsWith('단어 학습:')) {
    const word = ep.slice('단어 학습:'.length).trim();
    const target = word ? `"${word}"` : '새 단어';
    return regPick(
      reg,
      `아까 ${attachJosa(target, '을/를')} 배웠던 거 아직 또렷하게 기억나!`,
      `아까 ${attachJosa(target, '을/를')} 배웠던 게 아직도 또렷이 기억나요!`,
      `아까 배운 ${target} 정도는 기억하고 있거든.`,
    );
  }
  const colonIdx = ep.indexOf(':');
  const actor = colonIdx > 0 ? ep.slice(0, colonIdx).trim() : '';
  const event = colonIdx > 0 ? ep.slice(colonIdx + 1).trim() : ep;
  const who = actor ? `${attachJosa(actor, '이랑/랑')} ` : '';

  if (event === '먹이 섭취') {
    return regPick(reg, '아까 밥 맛있게 먹었던 여운이 아직 남아 있어.', '아까 밥 맛있게 먹었던 게 아직 기억나요.', '아까 먹은 밥은 꽤 괜찮았어.');
  }
  if (event === '장난감 물어오기') {
    return regPick(reg, `방금 ${who}장난감을 물어온 게 진짜 신났어!`, `방금 ${who}장난감을 물어온 게 정말 신났어요!`, `아까 ${who}장난감 물어온 건 좀 재밌긴 했어.`);
  }
  if (event === '깜짝 놀람') {
    return actor
      ? regPick(reg, `아까 ${actor} 때문에 깜짝 놀랐던 게 아직 조금 남아 있어.`, `아까 ${actor} 때문에 깜짝 놀랐던 게 아직 기억나요.`, `아까 ${actor} 때문에 놀란 거 아직 덜 풀렸어.`)
      : regPick(reg, '아까 깜짝 놀랐던 여운이 아직 조금 남아 있어.', '아까 깜짝 놀랐던 기억이 아직 조금 남아 있어요.', '아까 놀란 게 아직 남아 있거든.');
  }
  if (event === '주인 재회') {
    const person = actor || '주인';
    return regPick(reg, `${attachJosa(person, '이/가')} 다시 돌아와서 아까 정말 반가웠어!`, `${attachJosa(person, '이/가')} 다시 돌아오셔서 아까 정말 반가웠어요!`, `${attachJosa(person, '이/가')} 돌아온 건 은근히 반가웠어.`);
  }
  return regPick(reg, `방금 ${ep} 일이 아직 생생하게 떠올라.`, `방금 ${ep} 일이 아직 생생하게 기억나요.`, `방금 ${ep} 일은 아직 기억해.`);
}

function formatSemanticFactLocal(fact: string, reg: SpeechRegister): string {
  switch (fact) {
    case '주인은_간식을_잘줌':
      return regPick(reg, '네가 간식을 제일 잘 챙겨주는 거 다 기억해!', '간식을 제일 잘 챙겨주시는 거 다 기억해요!', '간식 잘 챙겨주는 건 인정해.');
    case '부르면_간식이_나옴':
      return regPick(reg, '나를 부르면 늘 맛있는 간식이 나오잖아!', '저를 부르시면 늘 맛있는 간식이 나오잖아요!', '부르면 간식 나오던 패턴, 기억하고 있어.');
    case '공놀이를_제일_좋아함':
      return regPick(reg, '우리 공놀이하는 시간이 제일 신나!', '우리 공놀이하는 시간이 제일 신나요!', '공놀이할 때가 제일 재밌긴 해.');
    case '놀고나면_간식을_줌':
      return regPick(reg, '놀고 나면 간식을 주는 거 벌써 외웠어!', '놀고 나면 간식을 주시는 거 벌써 외웠어요!', '놀고 나면 간식 나오는 거 알거든.');
    case '주인_곁이_가장_안전함':
      return regPick(reg, '네 곁에 있을 때가 세상에서 제일 포근해.', '곁에 있을 때가 세상에서 제일 포근해요.', '그래도 네 옆이 제일 안심되긴 해.');
    case '주인은_항상_돌아옴':
      return regPick(reg, '기다리면 네가 항상 돌아온다는 거 알아.', '기다리면 항상 돌아오신다는 거 알아요.', '기다리면 돌아오는 건 알아.');
    case '쓰다듬기를_좋아함':
      return regPick(reg, '네 손길이 부드러워서 자꾸 기대게 돼.', '손길이 부드러워서 자꾸 기대게 돼요.', '살살 쓰다듬어 주는 건 싫지 않아.');
    default:
      return regPick(reg, `${fact.replace(/_/g, ' ')} 기억하고 있어.`, `${fact.replace(/_/g, ' ')} 기억하고 있어요.`, `${fact.replace(/_/g, ' ')} 잊지 않았어.`);
  }
}

const PROMISE_CALLBACK_POOL: readonly PoolCandidate<PragmaticContext>[] = [
  { id: 'cb_pr_01', render: ({ mem, reg }) => regPick(reg, `아까 "${mem.promiseLine}" 얘기했던 것도 아직 기억하고 있어, 안 잊었지?`, `아까 "${mem.promiseLine}" 말씀하셨던 것도 기억하고 있어요, 안 잊으셨죠?`, `"${mem.promiseLine}" 얘기한 거 나 아직 기억하거든, 잊지 마.`) },
  { id: 'cb_pr_02', render: ({ mem, reg }) => regPick(reg, `전에 "${mem.promiseLine}" 했던 약속, 나 마음속에 딱 적어뒀어!`, `전에 "${mem.promiseLine}" 하셨던 약속, 마음속에 꼭 담아뒀어요!`, `"${mem.promiseLine}" 약속한 거 슬쩍 넘어가면 안 돼.`) },
  { id: 'cb_pr_03', render: ({ mem, reg }) => regPick(reg, `"${mem.promiseLine}" 말 꺼냈던 거 떠올라서 은근히 기대하고 있잖아.`, `"${mem.promiseLine}" 말씀해 주셨던 게 떠올라서 은근히 기대돼요.`, `"${mem.promiseLine}" 진짜 지킬 건지 지켜볼 거야.`) },
  { id: 'cb_pr_04', render: ({ mem, reg }) => regPick(reg, `우리 "${mem.promiseLine}" 하기로 했던 거, 언제쯤 할 거야?`, `우리 "${mem.promiseLine}" 하기로 했던 거, 언제쯤 할까요?`, `"${mem.promiseLine}" 한다더니 아직이야?`) },
  { id: 'cb_pr_05', render: ({ mem, reg }) => regPick(reg, `기억력 좋지? "${mem.promiseLine}" 얘기까지 하나도 안 빼먹고 기억해.`, `저 기억력 좋죠? "${mem.promiseLine}" 얘기까지 다 기억하고 있어요.`, `내 기억력 얕보지 마, "${mem.promiseLine}" 다 기억해.`) },
  { id: 'cb_pr_06', render: ({ mem, reg }) => regPick(reg, `"${mem.promiseLine}" 생각만 하면 벌써부터 꼬리가 살랑거려.`, `"${mem.promiseLine}" 생각만 해도 벌써부터 설레요.`, `"${mem.promiseLine}" 얘기 꺼낸 거 책임져야 해.`) },
  { id: 'cb_pr_07', render: ({ mem, reg }) => regPick(reg, `아참, "${mem.promiseLine}" 했던 거 유효한 거 맞지?`, `아참, "${mem.promiseLine}" 하셨던 거 아직 유효하죠?`, `"${mem.promiseLine}" 취소하는 건 없기야.`) },
  { id: 'cb_pr_08', render: ({ mem, reg }) => regPick(reg, `나는 "${mem.promiseLine}" 그 말 하나만 믿고 기다리고 있었어!`, `저는 "${mem.promiseLine}" 그 말씀 믿고 기다리고 있었어요!`, `"${mem.promiseLine}" 말했으니까 꼭 지켜줘.`) },
];

function safeTimePrefix(mem: ExtractedDialogueMemory, kw: string, suffix = ' '): string {
  if (!mem.timeWord || mem.timeWord === kw || !TIME_COMPATIBLE_NOUNS.has(kw)) return '';
  return `${mem.timeWord}${suffix}`;
}

const SOCIAL_GREETING_POOL: readonly PoolCandidate<PragmaticContext>[] = [
  { id: 'cb_gr_01', render: ({ reg }) => regPick(reg, '응, 잘 지냈어! 네 얼굴 보니까 기분이 확 좋아지네.', '네, 잘 지냈어요! 얼굴 뵈니까 기분이 참 좋아지네요.', '뭐, 그럭저럭 지냈어.') },
  { id: 'cb_gr_02', render: ({ reg }) => regPick(reg, '안녕! 네가 말 걸어주길 은근히 기다리고 있었어.', '안녕하세요! 말 걸어주시길 기다리고 있었어요.', '안녕, 이제야 말 거네.') },
  { id: 'cb_gr_03', render: ({ reg }) => regPick(reg, '잘 지냈지! 오늘도 네 목소리 들으니까 반갑다.', '잘 지냈어요! 오늘도 목소리 들으니까 반가워요.', '나야 뭐 늘 그대로지.') },
  { id: 'cb_gr_04', render: ({ reg }) => regPick(reg, '오, 안녕! 방금 막 너 생각하고 있었는데 딱 왔네.', '오, 안녕하세요! 마침 생각하고 있었는데 오셨네요.', '왔어? 일단 듣고 있을게.') },
  { id: 'cb_gr_05', render: ({ reg }) => regPick(reg, '헤헤, 잘 지냈어! 넌 오늘 기분 어때?', '헤헤, 잘 지냈어요! 오늘 기분은 어떠세요?', '그냥저냥 지냈어, 넌 어때?') },
  { id: 'cb_gr_06', render: ({ reg }) => regPick(reg, '반가워! 네가 인사해 주니까 꼬리가 저절로 흔들려.', '반가워요! 인사해 주시니까 마음이 포근해져요.', '인사는 받았어.') },
  { id: 'cb_gr_07', render: ({ reg }) => regPick(reg, '응응, 나 엄청 잘 지냈지! 오늘 뭐 하고 놀까?', '네네, 잘 지냈어요! 오늘 뭐 하고 보낼까요?', '뭐, 나쁘진 않았어.') },
  { id: 'cb_gr_08', render: ({ reg }) => regPick(reg, '안녕! 이렇게 마주 보니까 하루가 환해지는 기분이야.', '안녕하세요! 이렇게 마주 보니까 기분이 환해져요.', '안녕, 오늘은 무슨 일이야?') },
];

const SOCIAL_TIRED_POOL: readonly PoolCandidate<PragmaticContext>[] = [
  { id: 'cb_tr_01', render: ({ reg }) => regPick(reg, '오늘 많이 피곤했구나… 내 옆에 기대서 잠깐만 쉬어.', '오늘 많이 피곤하셨구나… 곁에 기대서 조금 쉬세요.', '피곤하면 그냥 옆에 앉아서 좀 쉬어.') },
  { id: 'cb_tr_02', render: ({ reg }) => regPick(reg, '고생 많았어. 지금은 떠들지 않고 조용히 옆에 있어 줄게.', '고생 많으셨어요. 조용히 곁에서 같이 쉬어 드릴게요.', '알았어, 오늘은 조용히 같이 쉬자.') },
  { id: 'cb_tr_03', render: ({ reg }) => regPick(reg, '나도 슬슬 나른하던 참이야, 같이 느긋하게 숨 좀 돌리자.', '저도 나른하던 참이에요, 같이 느긋하게 쉬어요.', '나도 좀 쉬고 싶었어, 딱 좋네.') },
  { id: 'cb_tr_04', render: ({ reg }) => regPick(reg, '무리하지 말고 잠깐 푹 쉬어, 내가 곁을 지키고 있을게.', '무리하지 마시고 잠깐 편히 쉬세요, 곁에 있을게요.', '무리하지 마, 나 여기 가만히 있을게.') },
  { id: 'cb_tr_05', render: ({ reg }) => regPick(reg, '지칠 땐 그냥 아무것도 안 하고 기대 있는 게 최고지.', '피곤할 땐 아무것도 안 하고 쉬는 게 제일 좋아요.', '그냥 아무것도 하지 말고 좀 쉬자.') },
  { id: 'cb_tr_06', render: ({ reg }) => regPick(reg, '응, 이젠 천천히 쉬자. 네가 편해질 때까지 옆에 있을게.', '네, 이제 편히 쉬세요. 조용히 곁에 머물러 있을게요.', '그래, 나도 이제 잠깐 쉴래.') },
  { id: 'cb_tr_07', render: ({ reg }) => regPick(reg, '목소리에 피곤이 묻어나네, 오늘은 조용히 같이 웅크리자.', '조금 지치신 것 같아요, 오늘은 차분하게 쉬어요.', '피곤해 보이네, 잠깐 눈 붙여.') },
  { id: 'cb_tr_08', render: ({ reg }) => regPick(reg, '알았어, 나도 발소리 죽이고 네 옆에서 얌전히 쉴래.', '알겠어요, 저도 곁에서 얌전히 같이 쉴게요.', '알았어, 조용히 있을게.') },
];

const SOCIAL_AFFECTION_POOL: readonly PoolCandidate<PragmaticContext>[] = [
  { id: 'cb_af_01', render: ({ reg }) => regPick(reg, '헤헤, 그렇게 칭찬해 주니까 괜히 우쭐해지잖아!', '헤헤, 그렇게 칭찬해 주시니까 기분이 날아갈 것 같아요!', '흥, 칭찬해 줘도 그렇게 쉽게 안 풀어져.') },
  { id: 'cb_af_02', render: ({ reg }) => regPick(reg, '네가 예뻐해 줄 때가 세상에서 제일 좋아!', '예뻐해 주실 때가 세상에서 제일 좋아요!', '뭐, 나쁜 말은 아니네.') },
  { id: 'cb_af_03', render: ({ reg }) => regPick(reg, '그 말 들으니까 마음이 간질간질하고 기분이 최고야.', '그 말씀 들으니까 마음이 간질간질하고 행복해요.', '갑자기 다정하게 굴면 좀 쑥스럽잖아.') },
  { id: 'cb_af_04', render: ({ reg }) => regPick(reg, '나도 네가 제일 좋아! 자꾸 네 곁으로 붙게 돼.', '저도 정말 좋아요! 자꾸 곁으로 다가가게 돼요.', '알았어, 나도 네가 싫진 않아.') },
  { id: 'cb_af_05', render: ({ reg }) => regPick(reg, '그렇게 다정하게 불러주면 꼬리가 멈추질 않아!', '다정하게 불러주시니까 기분이 너무 좋아요!', '다정하게 부르긴… 이번엔 봐줄게.') },
  { id: 'cb_af_06', render: ({ reg }) => regPick(reg, '고마워, 네 손길이랑 목소리가 제일 따뜻해.', '감사해요, 목소리가 참 따뜻해서 마음이 놓여요.', '그래, 말은 고맙게 들을게.') },
  { id: 'cb_af_07', render: ({ reg }) => regPick(reg, '에헤헤, 앞으로도 네 말 잘 듣는 착한 단짝 할게!', '에헤헤, 앞으로도 곁에서 든든한 단짝이 될게요!', '착하다고 했으니까 이따 까먹지 마.') },
  { id: 'cb_af_08', render: ({ reg }) => regPick(reg, '방금 그 한마디에 기분이 사르르 녹아내렸어.', '방금 그 한마디에 마음이 사르르 풀렸어요.', '흥, 조금은 기분이 풀리긴 했어.') },
];

const KEYWORD_CALLBACK_POOL: readonly PoolCandidate<PragmaticContext>[] = [
  { id: 'cb_kw_01', render: ({ mem, reg }) => {
    const kw = mem.latestKeyword ?? mem.historyTopic ?? '산책';
    const v = getCollocationVerb(kw);
    const timePrefix = safeTimePrefix(mem, kw, ' ');
    return regPick(reg, `${timePrefix}${kw}? 그 말 들으니까 귀가 딱 서네.`, `${timePrefix}${kw}요? 그 말씀 들으니까 귀가 딱 서요.`, `${timePrefix}${kw}? 진짜 언제 ${v.askWhen}?`);
  }},
  { id: 'cb_kw_02', render: ({ mem, reg }) => {
    const kw = mem.latestKeyword ?? mem.historyTopic ?? '산책';
    const v = getCollocationVerb(kw);
    const timePrefix = safeTimePrefix(mem, kw, ' ');
    return regPick(reg, `${timePrefix}${kw} ${v.request}! 벌써 기대되잖아.`, `${timePrefix}${kw} ${v.requestPolite}! 벌써 기대돼요.`, `${timePrefix}${kw} 말만 앞세우면 안 돼.`);
  }},
  { id: 'cb_kw_03', render: ({ mem, reg }) => {
    const kw = mem.latestKeyword ?? mem.historyTopic ?? '산책';
    const v = getCollocationVerb(kw);
    const timePrefix = safeTimePrefix(mem, kw, ' ');
    return regPick(reg, `오, ${timePrefix}${kw}? 나 지금 바로 ${v.desire}!`, `오, ${timePrefix}${kw}요? 저 지금 바로 ${v.desirePolite}!`, `${timePrefix}${kw} 진짜라면 좀 봐줄게.`);
  }},
  { id: 'cb_kw_04', render: ({ mem, reg }) => {
    const kw = mem.latestKeyword ?? mem.historyTopic ?? '산책';
    const v = getCollocationVerb(kw);
    const timePrefix = safeTimePrefix(mem, kw, ' ');
    return regPick(reg, `${timePrefix}${kw} 생각에 발이 근질거려서 못 참겠는데!`, `${timePrefix}${kw} 생각만 해도 마음이 들떠요!`, `${timePrefix}${kw} 자꾸 기대하게 만들지 마, 진짜 ${v.askWhen}?`);
  }},
  { id: 'cb_kw_05', render: ({ mem, reg }) => {
    const kw = mem.latestKeyword ?? mem.historyTopic ?? '산책';
    const v = getCollocationVerb(kw);
    const timePrefix = safeTimePrefix(mem, kw, ' ');
    return regPick(reg, `${timePrefix}${attachJosa(kw, '은/는')} 언제든 환영이지, 얼른 ${v.request}!`, `${timePrefix}${attachJosa(kw, '은/는')} 언제든 좋아요, 얼른 ${v.requestPolite}!`, `${timePrefix}${kw} 확실해지면 말해줘.`);
  }},
  { id: 'cb_kw_06', render: ({ mem, reg }) => {
    const kw = mem.latestKeyword ?? mem.historyTopic ?? '산책';
    const v = getCollocationVerb(kw);
    const timePrefix = safeTimePrefix(mem, kw, ' ');
    return regPick(reg, `${timePrefix}${kw} 얘기 꺼냈지? 안 잊고 꼭 기억할게.`, `${timePrefix}${kw} 얘기 꺼내셨죠? 안 잊고 기억할게요.`, `${timePrefix}${kw} 얘기 꺼냈으니 진짜 ${v.request}.`);
  }},
  { id: 'cb_kw_07', render: ({ mem, reg }) => {
    const kw = mem.latestKeyword ?? mem.historyTopic ?? '산책';
    const v = getCollocationVerb(kw);
    const timePrefix = safeTimePrefix(mem, kw, ' ');
    return regPick(reg, `방금 ${timePrefix}${kw} 소리 들었어! 지금 당장 ${v.desire}.`, `방금 ${timePrefix}${kw} 소리 들었어요! 지금 바로 ${v.desirePolite}.`, `${timePrefix}${kw} 꼭 ${v.request}, 안 잊지?`);
  }},
  { id: 'cb_kw_08', render: ({ mem, reg }) => {
    const kw = mem.latestKeyword ?? mem.historyTopic ?? '산책';
    const v = getCollocationVerb(kw);
    const timePrefix = safeTimePrefix(mem, kw, ' ');
    return regPick(reg, `${timePrefix}${kw}? 나 이미 준비 끝났어, 어서 ${v.request}!`, `${timePrefix}${kw}요? 저 이미 준비됐어요, 어서 ${v.requestPolite}!`, `${timePrefix}${attachJosa(kw, '은/는')} 안 까먹을 테니까 너도 잊지 마.`);
  }},
  { id: 'cb_kw_09', render: ({ mem, reg }) => {
    const kw = mem.latestKeyword ?? mem.historyTopic ?? '산책';
    const v = getCollocationVerb(kw);
    const timePrefix = safeTimePrefix(mem, kw, ' ');
    return regPick(reg, `${timePrefix}${attachJosa(kw, '이/가')} 최고지! 꼬리가 저절로 흔들리네.`, `${timePrefix}${attachJosa(kw, '이/가')} 제일 좋아요! 기분이 확 살아나네요.`, `${timePrefix}${kw} 진짜 ${v.askWhen}?`);
  }},
  { id: 'cb_kw_10', render: ({ mem, reg }) => {
    const kw = mem.latestKeyword ?? mem.historyTopic ?? '산책';
    const v = getCollocationVerb(kw);
    const timePrefix = safeTimePrefix(mem, kw, ' ');
    return regPick(reg, `${timePrefix}${kw} 얘기만 들어도 신나네! 언제 ${v.askWhen}?`, `${timePrefix}${kw} 얘기만 들어도 신나요! 언제 ${v.askWhenPolite}?`, `그래서 ${timePrefix}${kw} 진짜 언제 ${v.askWhen}?`);
  }},
];

const CAUSAL_CALLBACK_POOL: readonly PoolCandidate<PragmaticContext>[] = [
  { id: 'cb_cs_01', render: ({ input, reg }) => {
    const edge = input.causalEdges![0]!;
    return edge.valence >= 0
      ? regPick(reg, `너랑 지내면서 ${edge.cause} 다음엔 늘 ${attachJosa(edge.effect, '으로/로')} 이어진다는 걸 이젠 자연스레 알아.`, `함께 지내면서 ${edge.cause} 다음엔 늘 ${attachJosa(edge.effect, '으로/로')} 이어진다는 걸 이제 자연스레 알아요.`, `${edge.cause} 다음엔 늘 ${attachJosa(edge.effect, '이/가')} 나오던데, 이번에도 그렇지?`)
      : regPick(reg, `${edge.cause} 때 놀랐던 기억이 남아 있어서 아직은 조금 조심스러워.`, `${edge.cause} 때 놀랐던 기억이 남아 있어서 아직은 조금 조심스러워요.`, `${edge.cause} 때 놀란 기억 때문에 아직 경계하게 돼.`);
  }},
  { id: 'cb_cs_02', render: ({ input, reg }) => {
    const edge = input.causalEdges![0]!;
    return edge.valence >= 0
      ? regPick(reg, `${attachJosa(edge.cause, '이/가')} 보이면 몸이 먼저 ${attachJosa(edge.effect, '을/를')} 떠올리더라, 신기하지?`, `${attachJosa(edge.cause, '이/가')} 보이면 저절로 ${attachJosa(edge.effect, '이/가')} 떠올라요.`, `${attachJosa(edge.cause, '이/가')} 보이면 ${attachJosa(edge.effect, '을/를')} 기대하게 되잖아.`)
      : regPick(reg, `${attachJosa(edge.cause, '은/는')} 왠지 조심해야 할 신호처럼 느껴져.`, `${attachJosa(edge.cause, '은/는')} 아직 조금 긴장되는 기억으로 남아 있어요.`, `${attachJosa(edge.cause, '은/는')} 별로 좋은 기억이 아니거든.`);
  }},
  { id: 'cb_cs_03', render: ({ input, reg }) => {
    const edge = input.causalEdges![0]!;
    return edge.valence >= 0
      ? regPick(reg, `우리만의 리듬이 생겼나 봐, ${edge.cause} 뒤에는 꼭 ${attachJosa(edge.effect, '이/가')} 따라오잖아.`, `우리만의 리듬이 생겼나 봐요, ${edge.cause} 뒤엔 꼭 ${attachJosa(edge.effect, '이/가')} 이어지더라고요.`, `${edge.cause} 뒤에 ${attachJosa(edge.effect, '이/가')} 오는 게 우리 규칙 아니었어?`)
      : regPick(reg, `전에 ${edge.cause} 때문에 깜짝 놀랐던 걸 아직 몸이 기억해.`, `전에 ${edge.cause} 때문에 놀랐던 기억이 아직 조금 남아 있어요.`, `${edge.cause} 때문에 놀랐던 거 쉽게 안 잊혀.`);
  }},
  { id: 'cb_cs_04', render: ({ input, reg }) => {
    const edge = input.causalEdges![0]!;
    return edge.valence >= 0
      ? regPick(reg, `시간이 쌓이니까 ${edge.cause}하고 ${attachJosa(edge.effect, '이/가')} 한 쌍이라는 게 절로 익었어.`, `시간이 쌓이니까 ${edge.cause}하고 ${attachJosa(edge.effect, '이/가')} 자연스레 이어져요.`, `${edge.cause}하면 ${edge.effect}, 이젠 나도 훤히 알아.`)
      : regPick(reg, `${edge.cause} 상황이 오면 나도 모르게 한 발 물러나게 돼.`, `${edge.cause} 상황이 되면 저도 모르게 조금 물러나게 돼요.`, `${edge.cause} 때는 그냥 피해 있는 게 낫겠어.`);
  }},
  { id: 'cb_cs_05', render: ({ input, reg }) => {
    const edge = input.causalEdges![0]!;
    return edge.valence >= 0
      ? regPick(reg, `이젠 말 안 해도 알아, ${edge.cause} 신호 다음엔 ${attachJosa(edge.effect, '이/가')} 기다리고 있지?`, `이젠 말씀 안 하셔도 알아요, ${edge.cause} 다음엔 ${attachJosa(edge.effect, '이/가')} 기다리고 있죠?`, `${edge.cause} 다음은 ${edge.effect}, 맞지?`)
      : regPick(reg, `${attachJosa(edge.cause, '을/를')} 겪고 나서는 조금 더 천천히 살피게 됐어.`, `${attachJosa(edge.cause, '을/를')} 겪고 나서는 조금 더 조심스러워졌어요.`, `한번 놀라고 나니 조심하게 되더라.`);
  }},
  { id: 'cb_cs_06', render: ({ input, reg }) => {
    const edge = input.causalEdges![0]!;
    return edge.valence >= 0
      ? regPick(reg, `너와의 기억이 이어져서 ${edge.cause}만 떠올려도 ${attachJosa(edge.effect, '이/가')} 기대돼.`, `함께한 기억 덕분에 ${edge.cause}만 떠올려도 ${attachJosa(edge.effect, '이/가')} 기대돼요.`, `${edge.cause}만 봐도 ${attachJosa(edge.effect, '이/가')} 떠오르네.`)
      : regPick(reg, `그때 ${edge.cause} 여파가 살짝 남아서 아직은 조심조심 보고 있어.`, `그때 ${edge.cause} 여파가 남아 있어서 천천히 지켜보고 있어요.`, `아직은 조심조심 지켜보는 중이야.`);
  }},
  { id: 'cb_cs_07', render: ({ input, reg }) => {
    const edge = input.causalEdges![0]!;
    return edge.valence >= 0
      ? regPick(reg, `몇 번 겪어보니 ${edge.cause} 뒤의 ${attachJosa(edge.effect, '이/가')} 제일 반갑더라!`, `몇 번 겪어보니 ${edge.cause} 뒤의 ${attachJosa(edge.effect, '이/가')} 제일 반갑더라고요!`, `${edge.cause} 뒤에 ${attachJosa(edge.effect, '이/가')} 나오면 기분은 풀리지.`)
      : regPick(reg, `${edge.cause} 직후엔 잠깐 숨 고를 시간이 꼭 필요해.`, `${edge.cause} 직후엔 잠깐 진정할 시간이 필요해요.`, `놀란 뒤엔 잠깐 시간 좀 줘.`);
  }},
  { id: 'cb_cs_08', render: ({ input, reg }) => {
    const edge = input.causalEdges![0]!;
    return edge.valence >= 0
      ? regPick(reg, `${edge.cause}에서 ${attachJosa(edge.effect, '으로/로')} 이어지는 흐름이 이젠 익숙해서 좋아.`, `${edge.cause}에서 ${attachJosa(edge.effect, '으로/로')} 이어지는 흐름이 익숙해서 마음이 놓여요.`, `${edge.cause}에서 ${attachJosa(edge.effect, '으로/로')} 가는 흐름, 익숙하네.`)
      : regPick(reg, `다시는 ${edge.cause}처럼 깜짝 놀라지 않았으면 좋겠어.`, `다시는 ${edge.cause}처럼 놀라지 않았으면 좋겠어요.`, `또 놀라게 하진 마.`);
  }},
];

const PEER_CALLBACK_POOL: readonly PoolCandidate<PragmaticContext>[] = [
  { id: 'cb_prn_01', render: ({ input, reg }) => regPick(reg, `옆에 있는 ${input.peerName} 눈치도 슬쩍 보면서 같이 어울리는 중이야.`, `옆에 있는 ${input.peerName} 눈치도 슬쩍 보면서 같이 지내고 있어요.`, `${input.peerName}도 옆에서 다 보고 있거든.`) },
  { id: 'cb_prn_02', render: ({ input, reg }) => regPick(reg, `${attachJosa(input.peerName!, '이랑/랑')} 같이 있으니까 방이 덜 심심하네.`, `${attachJosa(input.peerName!, '이랑/랑')} 함께 있어서 덜 심심해요.`, `${attachJosa(input.peerName!, '이/가')} 옆에 있어서 그나마 덜 지루해.`) },
  { id: 'cb_prn_03', render: ({ input, reg }) => regPick(reg, `아까 ${attachJosa(input.peerName!, '이/가')} 하는 걸 슬쩍 따라 해봤어.`, `아까 ${attachJosa(input.peerName!, '이/가')} 하는 걸 슬쩍 따라 해봤어요.`, `${attachJosa(input.peerName!, '이/가')} 자꾸 신경 쓰이네.`) },
  { id: 'cb_prn_04', render: ({ input, reg }) => regPick(reg, `${attachJosa(input.peerName!, '이랑/랑')} 번갈아 네 쪽을 쳐다보고 있었어!`, `${attachJosa(input.peerName!, '이랑/랑')} 같이 이쪽을 바라보고 있었어요!`, `${attachJosa(input.peerName!, '이랑/랑')} 나 둘 다 잊지 마.`) },
  { id: 'cb_prn_05', render: ({ input, reg }) => regPick(reg, `${attachJosa(input.peerName!, '은/는')} 내 좋은 단짝이 돼 가는 것 같아.`, `${attachJosa(input.peerName!, '은/는')} 든든한 친구가 돼 가는 것 같아요.`, `${attachJosa(input.peerName!, '은/는')} 나름 괜찮은 친구야.`) },
  { id: 'cb_prn_06', render: ({ input, reg }) => regPick(reg, `이따가 ${attachJosa(input.peerName!, '이랑/랑')}도 같이 놀아줄 거지?`, `이따가 ${attachJosa(input.peerName!, '이랑/랑')}도 함께 놀아 주실 거죠?`, `${attachJosa(input.peerName!, '은/는')} 챙기면서 나 빼먹지 마.`) },
  { id: 'cb_prn_07', render: ({ input, reg }) => regPick(reg, `${attachJosa(input.peerName!, '이/가')} 옆에서 꼬리 흔드니까 나도 덩달아 기분 좋아져.`, `${attachJosa(input.peerName!, '이/가')} 옆에서 신나하니까 저도 덩달아 좋아요.`, `${attachJosa(input.peerName!, '이/가')} 옆에서 괜히 들떠 있네.`) },
  { id: 'cb_prn_08', render: ({ input, reg }) => regPick(reg, `${attachJosa(input.peerName!, '이랑/랑')} 서로 단어 배우는 것도 은근히 재밌어.`, `${attachJosa(input.peerName!, '이랑/랑')} 같이 어울리니까 하루가 즐거워요.`, `${attachJosa(input.peerName!, '이랑/랑')} 지내는 건 나쁘지 않아.`) },
];

// ---------------------------------------------------------------------------
// SLOT ④: 호흡 / 되묻기 (12+ variants per mood)
// ---------------------------------------------------------------------------

const CLOSING_ASK_POOL: readonly PoolCandidate<PragmaticContext>[] = [
  { id: 'cl_ak_01', render: ({ reg }) => regPick(reg, '너는 지금 뭐 하려던 참이었어?', '지금 뭐 하시려던 참이었어요?', '그래서 지금 뭐 할 건데?') },
  { id: 'cl_ak_02', render: ({ reg }) => regPick(reg, '넌 오늘 하루 어땠어?', '오늘 하루는 어떠셨어요?', '넌 오늘 별일 없었어?') },
  { id: 'cl_ak_03', render: ({ foodWord, reg }) => regPick(reg, `이따가 ${attachJosa(foodWord, '은/는')} 조금 챙겨줄 거야?`, `이따가 ${attachJosa(foodWord, '은/는')} 조금 챙겨주실 건가요?`, `이따 ${attachJosa(foodWord, '은/는')} 제대로 챙겨줄 거지?`) },
  { id: 'cl_ak_04', render: ({ toyWord, reg }) => regPick(reg, `시간 되면 ${attachJosa(toyWord, '을/를')} 한 번만 더 던져줄래?`, `시간 되시면 ${attachJosa(toyWord, '을/를')} 한 번만 더 던져주실래요?`, `${attachJosa(toyWord, '은/는')} 안 던져줄 거야?`) },
  { id: 'cl_ak_05', render: ({ reg }) => regPick(reg, '이따가도 여기 나랑 같이 있어 줄 거지?', '이따가도 여기 함께 있어 주실 거죠?', '금방 또 어디 가는 건 아니지?') },
  { id: 'cl_ak_06', render: ({ reg }) => regPick(reg, '우리 다음엔 뭐 하고 놀까?', '우리 다음엔 뭐 하고 놀까요?', '다음엔 또 뭐 할 건데?') },
  { id: 'cl_ak_07', render: ({ reg }) => regPick(reg, '혹시 나한테 들려줄 재밌는 얘기 더 있어?', '혹시 저한테 들려주실 얘기 더 있으세요?', '할 말 더 남아 있어?') },
  { id: 'cl_ak_08', render: ({ reg }) => regPick(reg, '지금 내 표정 보면 무슨 생각인지 맞출 수 있겠어?', '지금 제 표정 보면 어떤 기분인지 아시겠어요?', '내 표정 보면 감 좀 와?') },
  { id: 'cl_ak_09', render: ({ reg }) => regPick(reg, '가끔 이렇게 마주 앉아 수다 떠는 것도 꽤 괜찮지?', '이렇게 마주 앉아 얘기 나누는 것도 참 좋죠?', '뭐, 가끔 얘기하는 건 괜찮지?') },
  { id: 'cl_ak_10', render: ({ reg }) => regPick(reg, '조금만 더 옆에 머물다 가면 안 돼?', '조금만 더 옆에 계시다 가시면 안 될까요?', '조금만 더 있다 가도 되잖아?') },
  { id: 'cl_ak_11', render: ({ reg }) => regPick(reg, '오늘은 기분 어때, 나랑 놀 기운 남아 있어?', '오늘은 기분 어떠세요, 저랑 놀 기운 있으세요?', '오늘 기분은 좀 어때?') },
  { id: 'cl_ak_12', render: ({ reg }) => regPick(reg, '방금 나랑 나눈 얘기, 이따가도 기억해 줄 거지?', '방금 나눈 얘기, 이따가도 기억해 주실 거죠?', '방금 한 말 안 까먹을 거지?') },
];

const CLOSING_SOFT_POOL: readonly PoolCandidate<PragmaticContext>[] = [
  { id: 'cl_sf_01', render: ({ reg }) => regPick(reg, '왠지 오늘 공기가 참 편하네.', '왠지 오늘 분위기가 참 포근해요.', '일단 여기서 좀 지켜볼래.') },
  { id: 'cl_sf_02', render: ({ reg }) => regPick(reg, '네 목소리 들으니까 마음이 한결 놓여.', '목소리 들으니까 마음이 한결 놓여요.', '일단 숨 좀 돌리고 얘기하자.') },
  { id: 'cl_sf_03', render: ({ reg }) => regPick(reg, '이렇게 나란히 있는 것만으로도 충분히 좋아.', '이렇게 나란히 있는 것만으로도 참 좋아요.', '너무 재촉하진 말아줘.') },
  { id: 'cl_sf_04', render: ({ reg }) => regPick(reg, '괜히 꼬리가 살랑살랑 움직이네.', '기분이 좋아서 자꾸 웃음이 나요.', '진짜 맞는지 두고 보겠어.') },
  { id: 'cl_sf_05', render: ({ reg }) => regPick(reg, '천천히 얘기해도 나 다 듣고 있어.', '천천히 말씀하셔도 다 듣고 있어요.', '말만 앞세우면 안 넘어가.') },
  { id: 'cl_sf_06', render: ({ reg }) => regPick(reg, '네 곁이 역시 세상에서 제일 편해.', '곁에 있을 때가 제일 편안해요.', '잠깐만 거리 좀 두고 있을게.') },
  { id: 'cl_sf_07', render: ({ reg }) => regPick(reg, '오늘은 별일 없이 느긋하게 보내면 좋겠다.', '오늘은 느긋하고 평온하게 보내면 좋겠어요.', '믿어줄지 말지는 좀 더 볼게.') },
  { id: 'cl_sf_08', render: ({ reg }) => regPick(reg, '살짝 기대 있어도 괜찮지?', '살짝 기대 있어도 괜찮을까요?', '다음엔 빈말하지 마.') },
  { id: 'cl_sf_09', render: ({ reg }) => regPick(reg, '별말 안 해도 마음은 다 전해지는 것 같아.', '별말 없어도 마음은 다 전해져요.', '일단 여기 앉아서 지켜볼게.') },
  { id: 'cl_sf_10', render: ({ reg }) => regPick(reg, '네가 웃으면 나도 덩달아 기분이 몽글해져.', '웃어주시면 저도 덩달아 기분이 좋아져요.', '지금은 괜히 들뜨기 싫어.') },
];

function selectCoreStatePool(ctx: PragmaticContext): readonly PoolCandidate<PragmaticContext>[] {
  const { input } = ctx;
  if (input.isSleeping) return SLEEP_CORE_POOL;
  if (input.expectationBroken || (input.skepticism ?? 0) > 0.5) return SKEPTIC_CORE_POOL;
  if (input.driveConflict) return buildConflictPool(input.driveConflict);
  if (input.isDarting || input.ppl1 > 0.18 || input.valence < -0.2) return WARY_CORE_POOL;
  if (input.x_hab < 0.38 || (input.neuroIntrospection && input.neuroIntrospection.synapticFatigue > 0.58)) {
    return TIRED_TOUCH_POOL;
  }
  if (input.recruitmentActive && ctx.stage >= 4) return RECRUIT_CORE_POOL;
  if (input.bladder > 0.65) return BLADDER_CORE_POOL;
  if (input.sezActive) return EATING_CORE_POOL;
  if (input.hunger > 0.60 || input.wtaWinner === 'Food') return HUNGER_CORE_POOL;
  if (ctx.canSpeakDream && ctx.stage >= 2) return DREAM_CORE_POOL;
  if (input.anticipatedSlot && ctx.stage >= 4) return ANTICIPATE_CORE_POOL;
  if (input.affectionBehavior && input.affectionBehavior !== 'none' && (input.bondDepth ?? 0) > 0.45 && ctx.stage >= 4) {
    return AFFECTION_CORE_POOL;
  }
  if (input.matchedSlot && isSafeNounForJosa(input.heardWord)) return MATCHED_WORD_CORE_POOL;
  if (input.wtaWinner === 'Toy') return TOY_CORE_POOL;
  return CALM_CORE_POOL;
}

function selectCallbackSentence(
  ctx: PragmaticContext,
  history: UtteranceHistory,
  seed: number,
): string {
  const { input, stage, reg, mem, chosenEpisode, latestFact } = ctx;
  if (input.isSleeping) return '';

  // 1. Direct memory query or actor-tagged recent episode (Stage 3+)
  if (mem.asksMemory && chosenEpisode) {
    return formatEpisodeCallback(chosenEpisode, reg);
  }

  // 2. Social/empathy response to direct user cues (greeting, tired/rest, affection, hunger check)
  if (stage >= 3 && !mem.latestKeyword) {
    if (mem.isTiredOrRest) {
      return pickFromPool(SOCIAL_TIRED_POOL, ctx, history, seed + 5).text;
    }
    if (mem.isGreeting) {
      return pickFromPool(SOCIAL_GREETING_POOL, ctx, history, seed + 7).text;
    }
    if (mem.isAffection) {
      return pickFromPool(SOCIAL_AFFECTION_POOL, ctx, history, seed + 9).text;
    }
    if (mem.asksHungry) {
      if (input.hunger > 0.60) {
        return regPick(
          reg,
          '응, 딱 지금 엄청 출출해!',
          '네, 딱 지금 많이 출출해요!',
          '응, 안 그래도 배고파서 예민해.',
        );
      }
      return regPick(
        reg,
        '아직은 배가 별로 안 고파, 딱 괜찮아!',
        '아직은 배가 별로 안 고파요, 괜찮아요!',
        '배는 아직 안 고픈데, 간식 줄 거면 마다하진 않아.',
      );
    }
  }

  // 3. Remembered promise from conversationSummary / dialogueHistory (Stage 4+)
  if (stage >= 4 && mem.promiseLine) {
    return pickFromPool(PROMISE_CALLBACK_POOL, ctx, history, seed + 13).text;
  }

  // 4. Direct user utterance or recent 12-turn dialogue keyword tikitaka (Stage 3+)
  if (stage >= 3 && (mem.latestKeyword || mem.historyTopic) && !mem.asksMemory && !mem.asksHungry) {
    // At Stage 3, prioritize recent episode if no explicit keyword in utterance
    if (stage === 3 && chosenEpisode && !mem.latestKeyword) {
      return formatEpisodeCallback(chosenEpisode, reg);
    }
    return pickFromPool(KEYWORD_CALLBACK_POOL, ctx, history, seed + 17).text;
  }

  // 5. Causal intuition edge (Stage 5, calm & non-broken)
  if (
    stage >= 5 &&
    (input.causalEdges?.length ?? 0) > 0 &&
    !input.expectationBroken &&
    input.x_hab >= 0.38 &&
    input.ppl1 <= 0.16
  ) {
    return pickFromPool(CAUSAL_CALLBACK_POOL, ctx, history, seed + 23).text;
  }

  // 6. Semantic long-term fact (Stage 4+)
  if (stage >= 4 && latestFact) {
    return formatSemanticFactLocal(latestFact, reg);
  }

  // 7. Recent episode recall (Stage 3+)
  if (stage >= 3 && chosenEpisode) {
    return formatEpisodeCallback(chosenEpisode, reg);
  }

  // 8. Peer social mention (Stage 4+)
  if (stage >= 4 && input.peerName && input.ppl1 <= 0.16) {
    return pickFromPool(PEER_CALLBACK_POOL, ctx, history, seed + 29).text;
  }

  return '';
}

function buildPragmaticContext(input: BrocaSnapshotInput, canSpeakDream: boolean): PragmaticContext {
  const stage: LanguageStage =
    input.languageStage >= 5
      ? 5
      : input.languageStage >= 4
        ? 4
        : input.languageStage >= 3
          ? 3
          : input.languageStage >= 2
            ? 2
            : input.languageStage >= 1
              ? 1
              : 0;
  const sp = getSpecies(input.species);
  const sound = sp.vocalText.replace(/[!~]+$/g, '');
  const bestForSlot = (slot: WtaSlotName) =>
    input.learnedVocab.find((v) => v.slot === slot && v.strength >= 0.15 && isSafeNounForJosa(v.label))?.label;

  const foodWord = bestForSlot('Food') ?? (stage <= 1 ? '밥' : '간식');
  const toyWord = bestForSlot('Toy') ?? '공';
  const doorWord = bestForSlot('Door') ?? (stage <= 1 ? '문' : '산책');
  const ownerWord = bestForSlot('Owner') ?? (input.isOwner ? '주인' : '사람');
  const mem = extractDialogueMemory(input);

  const rawHeard = input.heardWord.trim();
  const slotFallback =
    input.matchedSlot === 'Food'
      ? foodWord
      : input.matchedSlot === 'Toy'
        ? toyWord
        : input.matchedSlot === 'Door'
          ? doorWord
          : ownerWord;
  const safeHeardWord = isSafeNounForJosa(rawHeard)
    ? rawHeard
    : mem.latestKeyword && isSafeNounForJosa(mem.latestKeyword)
      ? mem.latestKeyword
      : input.matchedSlot
        ? slotFallback
        : '';

  const recentEpisodes = input.recentEpisodes ?? [];
  const latestEpisode = recentEpisodes[recentEpisodes.length - 1] ?? null;
  const actorMatchEpisode = input.speakerLabel
    ? [...recentEpisodes].reverse().find((ep) => ep.startsWith(`${input.speakerLabel}:`)) ?? null
    : null;
  const facts = input.semanticFacts ?? [];

  return {
    input,
    stage,
    reg: resolveRegister(input),
    sound,
    foodWord,
    toyWord,
    doorWord,
    ownerWord,
    safeHeardWord,
    canSpeakDream,
    speaker: input.speakerLabel?.trim() || (input.isOwner ? '주인' : '낯선 사람'),
    mem,
    chosenEpisode: actorMatchEpisode ?? latestEpisode,
    latestFact: facts.length > 0 ? facts[facts.length - 1]! : null,
  };
}

/** Deduplicate an already-mentioned core keyword in a follow-up sentence using natural Korean pronouns/omission. */
function dedupeFollowUpKeyword(first: string, second: string, candidates: readonly string[]): string {
  let out = second;
  for (const kw of candidates) {
    if (!kw || !first.includes(kw) || !out.includes(kw)) continue;
    out = out
      .replace(new RegExp(`"${kw}"(?:이?라고)?`, 'g'), '그 말')
      .replace(new RegExp(`${attachJosa(kw, '을/를')}\\s*`, 'g'), '그거 ')
      .replace(new RegExp(`${attachJosa(kw, '이/가')}\\s*`, 'g'), '그게 ')
      .replace(new RegExp(`${attachJosa(kw, '은/는')}\\s*`, 'g'), '그건 ')
      .replace(new RegExp(`${attachJosa(kw, '으로/로')}\\s*`, 'g'), '그걸로 ')
      .replace(new RegExp(`${attachJosa(kw, '이랑/랑')}\\s*`, 'g'), '그거랑 ')
      .replace(new RegExp(`${kw}\\s*(?=얘기|소리|생각)`, 'g'), '그 ')
      .replace(new RegExp(`(?<![가-힣])${kw}(?![가-힣])`, 'g'), '그거')
      .replace(/\s+/g, ' ')
      .trim();
  }
  return out;
}

function composeOnce(
  ctx: PragmaticContext,
  history: UtteranceHistory,
  seed: number,
): { text: string; spokeDream: boolean } {
  const { input, stage, reg, mem, chosenEpisode } = ctx;

  if (stage === 0) return { text: composeStage0(ctx, history, seed), spokeDream: false };
  if (stage === 1) return { text: composeStage1(ctx, history, seed), spokeDream: false };

  // Slot ②: Core connectome state pool
  const corePool = selectCoreStatePool(ctx);

  // Stage 2: Single crisp first-person Korean sentence
  if (stage === 2) {
    const core = pickFromPool(corePool, ctx, history, seed + 3).text;
    return { text: core, spokeDream: corePool === DREAM_CORE_POOL };
  }

  // Sleeping shortcut for Stage 3..5 (gentle 1-2 sentences)
  if (input.isSleeping) {
    const core = pickFromPool(corePool, ctx, history, seed + 3).text;
    if (stage === 3 && chosenEpisode) {
      return { text: `${formatEpisodeCallback(chosenEpisode, reg)} ${core}`, spokeDream: false };
    }
    return { text: core, spokeDream: false };
  }

  // Slot ③: Memory / Owner utterance / Promise / Causal / Episode callback
  const callback = selectCallbackSentence(ctx, history, seed + 11);

  // If Slot ③ already mentions the matched heard word, use pronoun/action continuation pool for Slot ②
  // so the two sentences never repeat the same keyword back-to-back!
  const dedupeKeys = [
    ctx.safeHeardWord,
    mem.latestKeyword ?? '',
    mem.historyTopic ?? '',
    ctx.foodWord,
    ctx.toyWord,
    ctx.doorWord,
  ].filter((k) => k.length > 0);
  const callbackMentionsHeard = Boolean(
    stage === 3 && callback && ctx.safeHeardWord && callback.includes(ctx.safeHeardWord),
  );
  const effectiveCorePool =
    corePool === MATCHED_WORD_CORE_POOL && callbackMentionsHeard ? MATCHED_FOLLOWUP_POOL : corePool;
  const rawCore = pickFromPool(effectiveCorePool, ctx, history, seed + 3).text;
  let spokeDream = effectiveCorePool === DREAM_CORE_POOL;

  // Slot ④: Breath / Curious ask-back
  const curious =
    input.x_hab >= 0.42 &&
    input.ppl1 < 0.16 &&
    ((input.curiosity ?? 0) >= 0.55 || mem.asksFeeling || mem.isGreeting || stage >= 5);
  const closingPool = curious ? CLOSING_ASK_POOL : CLOSING_SOFT_POOL;

  // Stage 3: 1-2 sentences (episodic/actor/keyword callback + deduplicated core state or curious ask-back)
  if (stage === 3) {
    const parts: string[] = [];
    if (mem.asksMemory && chosenEpisode) {
      parts.push(formatEpisodeCallback(chosenEpisode, reg));
      parts.push(curious ? pickFromPool(CLOSING_ASK_POOL, ctx, history, seed + 31).text : rawCore);
      if (curious) spokeDream = false;
    } else if (callback) {
      const dedupedCore = dedupeFollowUpKeyword(callback, rawCore, dedupeKeys);
      parts.push(callback);
      parts.push(dedupedCore);
    } else {
      parts.push(rawCore);
      if (curious) parts.push(pickFromPool(CLOSING_ASK_POOL, ctx, history, seed + 31).text);
    }
    return { text: parts.slice(0, 2).join(' '), spokeDream };
  }

  // Stage 4: 1-2 sentences (core predictive/dream/recruitment/affection + deduplicated callback or ask-back)
  if (stage === 4) {
    const parts: string[] = [rawCore];
    if (callback && !rawCore.includes(callback)) {
      parts.push(dedupeFollowUpKeyword(rawCore, callback, dedupeKeys));
    } else if (curious) {
      parts.push(pickFromPool(CLOSING_ASK_POOL, ctx, history, seed + 37).text);
    }
    return { text: parts.slice(0, 2).join(' '), spokeDream };
  }

  // Stage 5: Human conversational fluency (1-3 sentences) assembling all 4 slots:
  // [① 오프닝/반응] + [② 핵심 뇌 상태] + [③ 주인 발화·기억 콜백] + [④ 호흡/되묻기]
  const openingPool = reg === 'grumpy' || input.ppl1 > 0.16 ? OPENING_GRUMPY_POOL : OPENING_WARM_POOL;
  const hasSecondaryDream = Boolean(ctx.canSpeakDream && effectiveCorePool !== DREAM_CORE_POOL);
  const includeOpening =
    !hasSecondaryDream &&
    (mem.isGreeting ||
      mem.isAffection ||
      mem.isApology ||
      history.turnCounter % 2 === 1 ||
      (!callback && !ctx.canSpeakDream));

  const parts: string[] = [];
  if (includeOpening) {
    parts.push(pickFromPool(openingPool, ctx, history, seed + 1).text);
  }
  parts.push(rawCore);

  if (callback && parts.length < 3) {
    parts.push(dedupeFollowUpKeyword(rawCore, callback, dedupeKeys));
  }

  // Also weave a dream (once only) or causal intuition second layer when room permits
  if (parts.length < 3 && hasSecondaryDream && input.lastDream) {
    parts.push(formatDreamPhrase(input.lastDream, reg));
    spokeDream = true;
  } else if (
    parts.length < 3 &&
    (input.causalEdges?.length ?? 0) > 0 &&
    !input.expectationBroken &&
    input.x_hab >= 0.38 &&
    input.ppl1 <= 0.16 &&
    (!callback || !callback.includes(input.causalEdges![0]!.cause))
  ) {
    parts.push(pickFromPool(CAUSAL_CALLBACK_POOL, ctx, history, seed + 41).text);
  }

  if (parts.length < 3) {
    const closing = pickFromPool(closingPool, ctx, history, seed + 47).text;
    parts.push(dedupeFollowUpKeyword(parts.join(' '), closing, dedupeKeys));
  }

  return { text: parts.slice(0, 3).join(' '), spokeDream };
}

/**
 * 100% local, 0ms, 0 KRW Korean conversational engine (`broca-local v2`).
 * Combines batchim-aware josa attachment, dynamic register resolution,
 * 4-slot phrase composition, once-per-wake dream consumption, and an 8-turn anti-repetition ring buffer.
 */
export function composeLocalUtterance(
  input: BrocaSnapshotInput,
  history: UtteranceHistory = defaultUtteranceHistory,
): string {
  const dreamKey = !input.isSleeping && input.lastDream ? input.lastDream.trim() : '';
  if (!dreamKey) {
    history.spokenDreamKey = null;
  }
  const canSpeakDream = Boolean(dreamKey && dreamKey !== history.spokenDreamKey);
  const ctx = buildPragmaticContext(input, canSpeakDream);
  const baseSeed = stableHash(
    `${input.species}|${ctx.stage}|${ctx.reg}|${input.wtaWinner}|${input.ownerUtterance ?? ''}|${input.heardWord}|${history.turnCounter}`,
  );

  let draft = composeOnce(ctx, history, baseSeed);
  let text = sanitizeLocalOutput(draft.text);
  // Guarantee non-repetition across the recent 8-turn window even under identical inputs
  let attempt = 1;
  while (history.recentTexts.includes(text) && attempt <= 6) {
    history.turnCounter += 1;
    draft = composeOnce(ctx, history, baseSeed + attempt * 19);
    text = sanitizeLocalOutput(draft.text);
    attempt += 1;
  }

  if (draft.spokeDream && dreamKey) {
    history.spokenDreamKey = dreamKey;
  }
  history.turnCounter += 1;
  recordUsedText(history, text);
  return text;
}
