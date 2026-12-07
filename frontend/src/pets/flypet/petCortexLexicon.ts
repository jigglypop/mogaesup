/**
 * Pure-integer Gear/Prime-Torus associative language cortex & grounded Korean intent engine
 * for mogaesup island pets.
 *
 * Bridges natural Korean utterances directly to the FlyWire WASM connectome:
 * 1. Normalizes Korean particles/endings ("맘마를", "맘마줘", "산책가자" -> "맘마", "산책").
 * 2. Encodes learned facts `(subject, relation, object)` onto a 6-prime torus `[7, 11, 13, 17, 19, 23]`
 *    using exact integer role-filler phase binding (inspired by `gear-cortex`), persisted per pet.
 * 3. Grounds actionable Korean intents ("맘마", "이리와", "놀자", "산책", "자자", "잘했어", "안돼", tricks)
 *    directly into live WASM motor/feeding/reward drives so talking actually moves and trains the pet.
 * 4. Produces fluent, state-aware, species-flavored Korean replies immediately from turn 1
 *    while preserving `pure` connectome mode and Stage 0..5 growth metrics.
 */
import {
  buildBrocaInput,
  extractWordTokens,
  hashWord,
  translateSpeech,
  type BrocaTranslation,
  type LanguageMode,
  type LanguageStage,
} from './brocaTranslator';
import {
  ACTION,
  flyPetManager,
  hashUserId,
  type FlyPetPreset,
  type FlyPetSnapshot,
  type PetTalkOutcome,
} from './flypetClient';
import { attachJosa, resolveRegister, type SpeechRegister } from './koreanPragmatics';

/** Six prime torus periods (`LCM = 111,546,435`) for integer role-filler binding without floating-point drift. */
export const CORTEX_PRIMES = [7, 11, 13, 17, 19, 23] as const;

export type TorusCoord = readonly [number, number, number, number, number, number];

export interface CortexFact {
  readonly subject: string;
  readonly relation: 'is' | 'likes' | 'has';
  readonly object: string;
  readonly coord: TorusCoord;
  readonly strength: number;
  readonly updatedAt: number;
}

export interface PetCortexMemory {
  ownerName: string | null;
  favoriteThings: string[];
  facts: CortexFact[];
  knownWords: string[];
  turnCount: number;
}

export type UtteranceIntentKind =
  | 'food'
  | 'treat'
  | 'call'
  | 'play'
  | 'walk_potty'
  | 'sleep'
  | 'wake'
  | 'praise'
  | 'scold'
  | 'trick'
  | 'owner_name_teach'
  | 'fact_teach'
  | 'fact_query'
  | 'pet_name_query'
  | 'status_query'
  | 'dream_memory_query'
  | 'why_action_query'
  | 'greeting'
  | 'freeform';

export interface ClassifiedUtterance {
  readonly kind: UtteranceIntentKind;
  readonly stems: readonly string[];
  readonly subject?: string;
  readonly object?: string;
  readonly trick?: string;
}

const CORTEX_STORAGE_PREFIX = 'mogaesup.flypet.cortex.v1.';
const MAX_CORTEX_FACTS = 64;
const MAX_KNOWN_WORDS = 96;

const TRAILING_PARTICLE_RE =
  /(으로부터|에서부터|이라고|라고|이랑|한테|에게|에서|으로|까지|부터|처럼|보다|마저|조차|밖에|이야|예요|이에요|은|는|이|가|을|를|도|만|에|로|랑|야|아)$/;

const TRAILING_CONJ_RE = /(와|과)$/;

const ACTION_SUFFIX_RE = /(먹자|먹어|먹고|줄래|줄게|줘요|줘|가자|갈래|하자|할래|해줘|해요|봐요|봐)$/;

/** Deterministic integer FNV-1a hash projected onto the 6-prime torus (pure integer arithmetic). */
export function encodeTorusCoord(token: string): TorusCoord {
  const norm = token.trim().toLowerCase();
  let h = 0x811c9dc5;
  for (let i = 0; i < norm.length; i++) {
    h ^= norm.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  const u = h >>> 0;
  return [
    u % CORTEX_PRIMES[0],
    ((u >>> 3) ^ (u >>> 11)) % CORTEX_PRIMES[1],
    ((u >>> 5) ^ (u >>> 13)) % CORTEX_PRIMES[2],
    ((u >>> 7) ^ (u >>> 17)) % CORTEX_PRIMES[3],
    ((u >>> 9) ^ (u >>> 19)) % CORTEX_PRIMES[4],
    ((u >>> 11) ^ (u >>> 23)) % CORTEX_PRIMES[5],
  ];
}

/** Exact integer phase binding on the 6-prime torus: `bind(r, f)[i] = (r[i] + f[i]) mod p_i`. */
export function bindTorusRoleFiller(role: TorusCoord, filler: TorusCoord): TorusCoord {
  return [
    (role[0] + filler[0]) % CORTEX_PRIMES[0],
    (role[1] + filler[1]) % CORTEX_PRIMES[1],
    (role[2] + filler[2]) % CORTEX_PRIMES[2],
    (role[3] + filler[3]) % CORTEX_PRIMES[3],
    (role[4] + filler[4]) % CORTEX_PRIMES[4],
    (role[5] + filler[5]) % CORTEX_PRIMES[5],
  ];
}

/** Exact inverse unbinding on the 6-prime torus: `unbind(b, r)[i] = (b[i] - r[i] + p_i) mod p_i`. */
export function unbindTorusRole(bound: TorusCoord, role: TorusCoord): TorusCoord {
  return [
    (bound[0] - role[0] + CORTEX_PRIMES[0]) % CORTEX_PRIMES[0],
    (bound[1] - role[1] + CORTEX_PRIMES[1]) % CORTEX_PRIMES[1],
    (bound[2] - role[2] + CORTEX_PRIMES[2]) % CORTEX_PRIMES[2],
    (bound[3] - role[3] + CORTEX_PRIMES[3]) % CORTEX_PRIMES[3],
    (bound[4] - role[4] + CORTEX_PRIMES[4]) % CORTEX_PRIMES[4],
    (bound[5] - role[5] + CORTEX_PRIMES[5]) % CORTEX_PRIMES[5],
  ];
}

/** Integer torus phase overlap (`0..6`, exact match = 6). */
export function torusMatchScore(a: TorusCoord, b: TorusCoord): number {
  let score = 0;
  for (let i = 0; i < 6; i++) {
    if (a[i] === b[i]) score += 1;
  }
  return score;
}

const ROLE_SUBJECT = encodeTorusCoord('ROLE:SUBJECT');
const ROLE_OBJECT = encodeTorusCoord('ROLE:OBJECT');

/** Strip Korean trailing particles and common request suffixes while keeping core noun stems intact. */
export function normalizeKoreanStem(raw: string): string {
  let s = raw.replace(/[!?.~,'"()[\]{}…]+/g, '').trim();
  if (!s) return '';
  if (s.length >= 3) {
    const withoutAction = s.replace(ACTION_SUFFIX_RE, '');
    if (withoutAction.length >= 1) s = withoutAction;
  }
  if (s.length >= 2) {
    const withoutParticle = s.replace(TRAILING_PARTICLE_RE, '');
    if (withoutParticle.length >= 1) s = withoutParticle;
  }
  if (s.length >= 3) {
    const withoutConj = s.replace(TRAILING_CONJ_RE, '');
    if (withoutConj.length >= 2) s = withoutConj;
  }
  return s.slice(0, 16);
}

/** Extract canonical normalized stems from a Korean/English utterance. */
export function extractNormalizedStems(utterance: string, maxTokens = 6): string[] {
  const cleaned = utterance.replace(/[!?.~,'"()[\]{}…]+/g, ' ').trim();
  if (!cleaned) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const part of cleaned.split(/\s+/)) {
    const stem = normalizeKoreanStem(part);
    if (!stem) continue;
    const key = stem.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(stem);
    }
    if (out.length >= maxTokens) break;
  }
  return out;
}

function emptyMemory(): PetCortexMemory {
  return {
    ownerName: null,
    favoriteThings: [],
    facts: [],
    knownWords: [],
    turnCount: 0,
  };
}

export function cortexStorageKey(islandId: string, petId: string): string {
  return `${CORTEX_STORAGE_PREFIX}${islandId}.${petId}`;
}

export function loadPetCortexMemory(islandId: string, petId: string): PetCortexMemory {
  try {
    if (typeof window === 'undefined') return emptyMemory();
    const raw = window.localStorage.getItem(cortexStorageKey(islandId, petId));
    if (!raw) return emptyMemory();
    const parsed = JSON.parse(raw) as Partial<PetCortexMemory>;
    return {
      ownerName: typeof parsed.ownerName === 'string' && parsed.ownerName.trim() ? parsed.ownerName.trim() : null,
      favoriteThings: Array.isArray(parsed.favoriteThings)
        ? parsed.favoriteThings.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).slice(0, 16)
        : [],
      facts: Array.isArray(parsed.facts) ? parsed.facts.slice(0, MAX_CORTEX_FACTS) : [],
      knownWords: Array.isArray(parsed.knownWords)
        ? parsed.knownWords.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).slice(0, MAX_KNOWN_WORDS)
        : [],
      turnCount: typeof parsed.turnCount === 'number' && Number.isFinite(parsed.turnCount) ? parsed.turnCount : 0,
    };
  } catch {
    return emptyMemory();
  }
}

export function savePetCortexMemory(islandId: string, petId: string, mem: PetCortexMemory): void {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(cortexStorageKey(islandId, petId), JSON.stringify(mem));
  } catch {
    // Ignore storage quota/privacy errors
  }
}

export function clearPetCortexMemory(islandId: string, petId: string): void {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.removeItem(cortexStorageKey(islandId, petId));
  } catch {
    // Ignore storage access errors
  }
}

function upsertCortexFact(
  mem: PetCortexMemory,
  subject: string,
  relation: CortexFact['relation'],
  object: string,
): CortexFact {
  const s = subject.trim().slice(0, 24);
  const o = object.trim().slice(0, 80);
  const coord = bindTorusRoleFiller(
    bindTorusRoleFiller(ROLE_SUBJECT, encodeTorusCoord(s)),
    bindTorusRoleFiller(ROLE_OBJECT, encodeTorusCoord(o)),
  );
  const existingIdx = mem.facts.findIndex((f) => f.subject === s && f.relation === relation);
  const fact: CortexFact = {
    subject: s,
    relation,
    object: o,
    coord,
    strength: existingIdx >= 0 ? Math.min(10, mem.facts[existingIdx]!.strength + 1) : 1,
    updatedAt: Date.now(),
  };
  if (existingIdx >= 0) {
    mem.facts[existingIdx] = fact;
  } else {
    mem.facts.push(fact);
    if (mem.facts.length > MAX_CORTEX_FACTS) {
      mem.facts.shift();
    }
  }
  return fact;
}

/** Find all learned facts relevant to a freeform multi-word utterance via exact substring or 6-prime torus overlap. */
export function findMatchingCortexFacts(
  mem: PetCortexMemory,
  utterance: string,
  stems: readonly string[],
): CortexFact[] {
  const normUtt = utterance.toLowerCase();
  const stemCoords = stems.map((s) => encodeTorusCoord(s));
  const out: CortexFact[] = [];
  const seen = new Set<string>();
  for (const fact of mem.facts) {
    const key = `${fact.subject}:${fact.relation}`;
    if (seen.has(key)) continue;
    const subjLower = fact.subject.toLowerCase();
    const objLower = fact.object.toLowerCase();
    const directHit =
      (subjLower.length >= 2 && normUtt.includes(subjLower)) ||
      (objLower.length >= 2 && normUtt.includes(objLower));
    let torusHit = false;
    if (!directHit && stemCoords.length > 0) {
      const fCoord = encodeTorusCoord(fact.subject);
      for (const sc of stemCoords) {
        if (torusMatchScore(fCoord, sc) >= 5) {
          torusHit = true;
          break;
        }
      }
    }
    if (directHit || torusHit) {
      seen.add(key);
      out.push(fact);
    }
  }
  return out;
}

/** Query the 6-prime torus associative memory for a learned fact matching `subject`. */
export function recallCortexFact(mem: PetCortexMemory, subjectQuery: string): CortexFact | null {
  const raw = subjectQuery.trim();
  const stem = normalizeKoreanStem(raw) || raw;
  if (!raw && !stem) return null;
  const exact = mem.facts.find((f) => f.subject === raw || f.subject === stem);
  if (exact) return exact;
  const targetCoord = encodeTorusCoord(raw || stem);
  let best: CortexFact | null = null;
  let bestScore = 4;
  for (const fact of mem.facts) {
    const score = torusMatchScore(encodeTorusCoord(fact.subject), targetCoord);
    if (score > bestScore) {
      bestScore = score;
      best = fact;
    }
  }
  return best;
}

const FOOD_RE = /(맘마|밥\s*먹|밥\s*줘|밥줄|밥이야|밥먹|사료|식사|식밥|^밥$|밥\?|밥!|먹자|먹을래|배고프지)/;
const TREAT_RE = /(간식|까까|츄르|트릿|육포|고구마|치즈|개껌|맛있)/;
const CALL_RE = /(이리\s*와|일로\s*와|여기\s*와|여기\s*봐|컴온|부르|오라구|이리와)/;
const PLAY_RE = /(놀자|놀아|공놀이|장난감|공\s*던|던져|잡아|술래|뛰어놀)/;
const WALK_POTTY_RE = /(산책|배변|화장실|쉬야|응가|오줌|패드|나가자|밖으로)/;
const SLEEP_RE = /(자자|잘\s*자|코\s*자|낮잠|푹\s*쉬|재워|졸리지|꿈나라)/;
const WAKE_RE = /(일어나|기상|깨어나|눈\s*떠|일어날)/;
const PRAISE_RE = /(잘했어|잘\s*했어|착해|착하다|최고|예뻐|이뻐|귀여워|귀엽|사랑해|고마워|좋아해|멋져|천재|똑똑)/;
const SCOLD_RE = /(^안돼|안\s*돼|하지\s*마|하지마|그만해|혼나|나빠)/;
const TRICK_MATCH_RE = /(앉아|기다려|손\s*줘|^손$|점프|뛰어|돌아|한\s*바퀴|빵야|엎드려|배\s*까|하이파이브)/;
const GREETING_RE = /^(안녕|하이|헬로|반가워|오랜만|다녀왔어|왔어|잘\s*잤어|좋은\s*아침|굿모닝)/;
const STATUS_RE = /(기분\s*어때|어때\??$|배고파\??|배\s*고파|졸려\??|상태|괜찮아|심심해|화장실\s*급|컨디션)/;
const DREAM_MEMORY_RE = /(무슨\s*꿈|꿈\s*꿨|꿈꿨|꿈\s*내용|최근에\s*뭐|방금\s*뭐\s*했|기억나는\s*일|추억)/;
const WHY_ACTION_RE = /(왜\s*그래|왜\s*안\s*먹|왜\s*안먹|왜\s*안\s*와|왜\s*안와|왜\s*짖|어디\s*가|무슨\s*생각|지금\s*뭐\s*해|뭐\s*하고\s*있|뭐해)/;
const PET_NAME_QUERY_RE = /(네\s*이름|너\s*이름|너는\s*누구|넌\s*누구|이름이\s*뭐)/;
const OWNER_NAME_QUERY_RE = /(내\s*이름|나\s*이름|내가\s*누구|주인\s*이름)/;
const OWNER_NAME_TEACH_RE = /^(?:내\s*이름은|나는|난|주인\s*이름은)\s+([가-힣a-zA-Z0-9]{1,16}?)(?:이야|야|이에요|예요|입니다|라고\s*해)?[!?.~]*$/;
const FAVORITE_TEACH_RE = /(?:내가\s*)?좋아하는\s*(?:건|거는|것은|음식은|놀이는)\s+([가-힣a-zA-Z0-9\s]{1,32}?)(?:이야|야|이에요|예요)?[!?.~]*$/;
const FACT_TEACH_RE = /^([가-힣a-zA-Z0-9]{1,16}?)(?:은|는|이|가)\s+([가-힣a-zA-Z0-9\s,·-]{1,64}?)(?:이야|야|이에요|예요|란다|거야|래|라고\s*해)[!?.~]*$/;
const FACT_QUERY_RE = /^([가-힣a-zA-Z0-9]{1,16}?)(?:은|는|이|가)?\s+(?:뭐야|뭔지|무엇|알아|기억해|어때|설명해|말해줘)\??[!?.~]*$/;
const MEMORY_LIST_QUERY_RE = /(뭐\s*배웠|아는\s*단어|기억하는\s*거|뭐\s*알아|기억력|알려준\s*거|다\s*말해)/;

/** Classify a natural Korean utterance into a grounded intent + structured slots. */
export function classifyUtteranceIntent(
  rawUtterance: string,
  petName?: string | null,
): ClassifiedUtterance {
  const text = rawUtterance.trim();
  const stems = extractNormalizedStems(text, 12);
  if (!text) return { kind: 'freeform', stems: [] };

  // 1. Teaching user's name
  const ownerNameMatch = text.match(OWNER_NAME_TEACH_RE);
  if (ownerNameMatch?.[1]) {
    const val = ownerNameMatch[1].trim();
    if (!['배고파', '졸려', '심심해', '행복해', '좋아', '괜찮아', '피곤해'].includes(val)) {
      return { kind: 'owner_name_teach', stems, object: val };
    }
  }

  // 2. Querying owner's name or pet's name
  if (OWNER_NAME_QUERY_RE.test(text)) {
    return { kind: 'fact_query', stems, subject: '__owner_name__' };
  }
  if (PET_NAME_QUERY_RE.test(text)) {
    return { kind: 'pet_name_query', stems };
  }

  // 3. Querying learned words / memory list / dreams / neuro-introspection
  if (MEMORY_LIST_QUERY_RE.test(text)) {
    return { kind: 'fact_query', stems, subject: '__memory_list__' };
  }
  if (DREAM_MEMORY_RE.test(text)) {
    return { kind: 'dream_memory_query', stems };
  }
  if (WHY_ACTION_RE.test(text)) {
    return { kind: 'why_action_query', stems };
  }

  // 4. Teaching preferences ("내가 좋아하는 건 고구마야")
  const favMatch = text.match(FAVORITE_TEACH_RE);
  if (favMatch?.[1]) {
    return { kind: 'fact_teach', stems, subject: '좋아하는것', object: favMatch[1].trim() };
  }

  // 5. Food & Treat (checked early so "맘마", "맘마 먹자", "밥 줘", "간식!" ALWAYS ground immediately!)
  if (FOOD_RE.test(text) || stems.some((s) => s === '맘마' || s === '밥' || s === '사료')) {
    return { kind: 'food', stems };
  }
  if (TREAT_RE.test(text) || stems.some((s) => s === '간식' || s === '까까' || s === '츄르')) {
    return { kind: 'treat', stems };
  }

  // 6. Recall / pet name call
  const cleanPetName = petName?.trim();
  if (
    CALL_RE.test(text) ||
    (cleanPetName && cleanPetName.length >= 1 && (text === cleanPetName || text === `${cleanPetName}!` || text === `${cleanPetName}야` || text === `${cleanPetName}아`))
  ) {
    return { kind: 'call', stems };
  }

  // 7. Tricks ("앉아", "손", "점프", "돌아", "빵야")
  const trickMatch = text.match(TRICK_MATCH_RE);
  if (trickMatch?.[1]) {
    return { kind: 'trick', stems, trick: trickMatch[1].replace(/\s+/g, '') };
  }

  // 8. Core living actions
  if (PLAY_RE.test(text)) return { kind: 'play', stems };
  if (WALK_POTTY_RE.test(text)) return { kind: 'walk_potty', stems };
  if (WAKE_RE.test(text)) return { kind: 'wake', stems };
  if (SLEEP_RE.test(text)) return { kind: 'sleep', stems };
  if (SCOLD_RE.test(text)) return { kind: 'scold', stems };
  if (PRAISE_RE.test(text)) return { kind: 'praise', stems };

  // 9. Fact query ("사과가 뭐야?", "고구마 알아?")
  const factQueryMatch = text.match(FACT_QUERY_RE);
  if (factQueryMatch?.[1]) {
    const subj = factQueryMatch[1].trim();
    if (subj && !['기분', '오늘', '지금', '여기', '상태', '날씨'].includes(subj)) {
      return { kind: 'fact_query', stems, subject: subj };
    }
  }

  // 10. Fact teaching ("사과는 빨갛고 달콤한 과일이야", "모개숲은 우리 섬이야")
  const factTeachMatch = text.match(FACT_TEACH_RE);
  if (factTeachMatch?.[1] && factTeachMatch?.[2] && !text.includes('?')) {
    const subj = factTeachMatch[1].trim();
    const obj = factTeachMatch[2].trim();
    if (
      !['나', '너', '내', '네', '오늘', '지금', '기분'].includes(subj) &&
      !INTERROGATIVE_OBJ_RE.test(obj) &&
      obj.length >= 1
    ) {
      return { kind: 'fact_teach', stems, subject: subj, object: obj };
    }
  }

  // 11. Status check & Greetings
  if (STATUS_RE.test(text)) return { kind: 'status_query', stems };
  if (GREETING_RE.test(text)) return { kind: 'greeting', stems };

  return { kind: 'freeform', stems };
}

function pickVariant(variants: readonly string[], seed: number): string {
  if (variants.length === 0) return '';
  return variants[Math.abs(seed) % variants.length]!;
}

function regLine(reg: SpeechRegister, casual: string, polite: string, grumpy: string): string {
  if (reg === 'polite') return polite;
  if (reg === 'grumpy') return grumpy;
  return casual;
}

function speciesVoiceTag(species: FlyPetPreset): { happy: string; eager: string; soft: string } {
  if (species === 'cat') {
    return { happy: '야옹~', eager: '냐앙!', soft: '골골~' };
  }
  if (species === 'bird') {
    return { happy: '짹짹!', eager: '삐약!', soft: '째액~' };
  }
  return { happy: '멍멍!', eager: '왕!', soft: '헤헤,' };
}

function composeIntentReply(
  intent: ClassifiedUtterance,
  snap: FlyPetSnapshot,
  mem: PetCortexMemory,
  species: FlyPetPreset,
  petName: string,
  reg: SpeechRegister,
  seed: number,
): string | null {
  const voice = speciesVoiceTag(species);
  const ownerCall = mem.ownerName ? `${mem.ownerName}` : reg === 'polite' ? '주인님' : '너';
  const bowlHasFood = snap.food_amount > 0.01;
  const bladderHigh = snap.bladder > 0.65;

  switch (intent.kind) {
    case 'food': {
      if (bowlHasFood) {
        if (bladderHigh) {
          return regLine(
            reg,
            `${voice.eager} 맘마! 밥그릇에 맛있는 거 있네~ 근데 지금 화장실도 살짝 급해! 그래도 얼른 가서 한 입 먹을게!`,
            `${voice.eager} 맘마예요! 밥그릇이 채워져 있네요~ 배변도 조금 급하지만 얼른 가서 맛있게 먹을게요!`,
            `맘마는 좋은데 화장실도 급하거든. 일단 밥그릇부터 확인하고 올게.`,
          );
        }
        return pickVariant(
          [
            regLine(
              reg,
              `${voice.happy} 맘마! 밥그릇에 맛있는 밥 있네! 지금 바로 달려가서 냠냠 먹을게!`,
              `${voice.happy} 맘마 시간이군요! 밥그릇에 사료가 가득하네요, 지금 바로 가서 맛있게 먹을게요!`,
              `맘마라고 했지? 마침 배도 좀 고팠어. 지금 밥그릇으로 갈게.`,
            ),
            regLine(
              reg,
              `와, 맘마다! 꼬리가 저절로 흔들려~ 지금 바로 밥그릇 앞으로 총총 달려갈게!`,
              `와, 맘마예요! 꼬리가 저절로 흔들려요~ 지금 바로 밥그릇 앞으로 달려갈게요!`,
              `맘마 냄새 나네. 흥, 지금 바로 가서 먹어줄게.`,
            ),
            regLine(
              reg,
              `${voice.eager} 맘마 소리 제일 좋아! 지금 바로 밥그릇 가서 맛있게 먹을게, 고마워 ${ownerCall}!`,
              `${voice.eager} 맘마 소리가 제일 좋아요! 지금 바로 밥그릇에 가서 맛있게 먹을게요, 감사해요!`,
              `알았어, 맘마 먹으러 갈게. 옆에서 구경해.`,
            ),
          ],
          seed,
        );
      }
      return pickVariant(
        [
          regLine(
            reg,
            `${voice.eager} 맘마! 나도 먹고 싶어서 밥그릇 앞에 왔는데 그릇이 비어 있어~ 밥 채우기 눌러줄래?`,
            `${voice.eager} 맘마예요! 얼른 밥그릇을 봤는데 아직 비어 있어요~ 밥 채우기 눌러주실래요?`,
            `맘마라면서 밥그릇이 텅 비었잖아! 얼른 채워줘.`,
          ),
          regLine(
            reg,
            `${voice.happy} 맘마 얘기 들으니까 벌써 배에서 꼬르륵 소리 나! 빈 밥그릇 채워주면 바로 달려가서 먹을게!`,
            `${voice.happy} 맘마 얘기 들으니까 벌써 기대돼요! 밥그릇 채워주시면 바로 가서 맛있게 먹을게요!`,
            `맘마 줄 거면 빈말 말고 밥그릇부터 채워줘. 기다리고 있을게.`,
          ),
        ],
        seed,
      );
    }

    case 'treat': {
      return pickVariant(
        [
          regLine(
            reg,
            `${voice.happy} 간식이다! 제일 좋아하는 시간이야~ 냠냠, 너무 맛있어!`,
            `${voice.happy} 간식이에요! 제일 좋아하는 시간이에요~ 너무 맛있어요!`,
            `흥, 간식이면 좀 봐줄게. 맛있긴 하네.`,
          ),
          regLine(
            reg,
            `오, 간식 냄새! 눈이 반짝반짝해졌어~ ${ownerCall} 최고야!`,
            `오, 간식 냄새가 나요! 눈이 반짝반짝해졌어요~ 정말 최고예요!`,
            `간식은 언제든 환영이야. 하나만 더 주면 안 돼?`,
          ),
        ],
        seed,
      );
    }

    case 'call': {
      return pickVariant(
        [
          regLine(
            reg,
            `${voice.happy} 나 불렀어? 지금 바로 ${ownerCall} 옆으로 달려가고 있어!`,
            `${voice.happy} 저 부르셨어요? 지금 바로 옆으로 달려가고 있어요!`,
            `알았어, 지금 가고 있으니까 잠깐만 기다려.`,
          ),
          regLine(
            reg,
            `응, ${petName} 여기 있어! 신나서 바로 뛰어가는 중이야~`,
            `네, ${petName} 여기 있어요! 바로 곁으로 달려갈게요~`,
            `불렀으니까 가긴 가는데, 무슨 일인데?`,
          ),
        ],
        seed,
      );
    }

    case 'play': {
      return pickVariant(
        [
          regLine(
            reg,
            `${voice.happy} 놀자 놀자! 장난감 굴려줬네, 지금 바로 잡으러 출동할게!`,
            `${voice.happy} 같이 놀아요! 장난감 쫓아가서 멋지게 물어올게요!`,
            `뭐, 한 번쯤 같이 놀아줄 수는 있지. 어디로 던졌어?`,
          ),
          regLine(
            reg,
            `야호, 놀이 시간이다! 내가 얼마나 빠른지 보여줄게~`,
            `야호, 놀이 시간이에요! 제가 얼마나 빠른지 보여드릴게요~`,
            `장난감 흔들어 봐. 기분 내키면 잡아줄게.`,
          ),
        ],
        seed,
      );
    }

    case 'walk_potty': {
      if (bladderHigh) {
        return regLine(
          reg,
          `${voice.happy} 산책이랑 배변 해결 도와줘서 고마워! 이제 속이 엄청 시원해졌어~`,
          `${voice.happy} 산책이랑 배변 해결 도와주셔서 감사해요! 이제 속이 아주 시원해요~`,
          `휴, 안 그래도 급했는데 딱 맞춰서 해결해 줬네. 고마워.`,
        );
      }
      return pickVariant(
        [
          regLine(
            reg,
            `${voice.happy} 산책 너무 좋아! 섬 한 바퀴 같이 바람 쐬면서 걸을까?`,
            `${voice.happy} 산책 정말 좋아요! 섬을 같이 천천히 둘러볼까요?`,
            `산책? 나쁘지 않네. 네가 먼저 걸어가면 따라갈게.`,
          ),
          regLine(
            reg,
            `지금 배변은 괜찮은데 산책 나가면 기분 최고일 것 같아! 같이 가자~`,
            `지금 배변은 괜찮지만 산책하면 기분이 정말 좋을 것 같아요! 같이 가요~`,
            `화장실은 아직 괜찮아. 그래도 바깥 바람 쐬는 건 좋아.`,
          ),
        ],
        seed,
      );
    }

    case 'sleep': {
      return regLine(
        reg,
        `${voice.soft} 알겠어, 나도 슬슬 눈이 감기네… 포근하게 한숨 잘게. Zzz`,
        `${voice.soft} 네, 슬슬 졸렸는데 포근하게 쉬어볼게요. 좋은 꿈 꿀게요… Zzz`,
        `그래, 딱 쉬고 싶었어. 당분간 조용히 좀 해줘… Zzz`,
      );
    }

    case 'wake': {
      return regLine(
        reg,
        `으으~ 기지개 쭉! 잘 잤어, 이제 눈 번쩍 떴어! 뭐 하고 놀까?`,
        `으으~ 기지개 쭉! 잘 잤어요, 이제 완전히 깼어요! 무엇을 할까요?`,
        `음… 깼어, 깼다고. 눈 좀 비비고 일어날게.`,
      );
    }

    case 'praise': {
      return pickVariant(
        [
          regLine(
            reg,
            `${voice.happy} 헤헤, 칭찬받으니까 기분이 하늘까지 날아갈 것 같아! 나도 ${ownerCall} 정말 좋아해!`,
            `${voice.happy} 칭찬해 주시니까 정말 행복해요! 저도 정말 좋아해요!`,
            `뭐, 내가 좀 잘하긴 하지. 칭찬은 기분 나쁘지 않네.`,
          ),
          regLine(
            reg,
            `${voice.soft} 방금 말 들으니까 마음이 사르르 녹아~ 앞으로도 더 예쁘게 굴게!`,
            `${voice.soft} 따뜻한 말씀 들으니까 마음이 포근해져요~ 더 잘해볼게요!`,
            `흥, 그렇게 말하면 나도 모르게 꼬리가 흔들리잖아.`,
          ),
        ],
        seed,
      );
    }

    case 'scold': {
      return regLine(
        reg,
        `으응… 알았어, 방금 건 안 할게. 미안해, 다음엔 조심할게!`,
        `앗… 알겠어요, 방금 행동은 안 할게요. 다음엔 조심할게요!`,
        `알았어, 안 하면 되잖아. 너무 혼내진 마.`,
      );
    }

    case 'trick': {
      const tr = intent.trick ?? '동작';
      return pickVariant(
        [
          regLine(
            reg,
            `${voice.eager} "${tr}"! 척척 해냈지? 잘했으면 딸깍 칭찬 눌러줘~`,
            `${voice.eager} "${tr}"! 멋지게 해냈어요! 잘했으면 칭찬해 주세요~`,
            `"${tr}" 정도야 식은 죽 먹기지. 간식이나 칭찬 기대해도 돼?`,
          ),
          regLine(
            reg,
            `${voice.happy} "${tr}" 자세 완벽하지? 방금 동작 기억해 둘게!`,
            `${voice.happy} "${tr}" 자세 완벽하죠? 방금 동작 꼭 기억해 둘게요!`,
            `자, "${tr}" 했어. 이제 만족해?`,
          ),
        ],
        seed,
      );
    }

    case 'owner_name_teach': {
      const name = intent.object!;
      return regLine(
        reg,
        `${voice.happy} "${name}"! 머릿속에 꼭꼭 저장해 뒀어~ 이제부터 ${name}이라고 부를게!`,
        `${voice.happy} "${name}"님이시군요! 머릿속에 꼭 기억해 둘게요~`,
        `"${name}"? 알았어, 기억해 둘게. 안 까먹으니까 걱정 마.`,
      );
    }

    case 'fact_teach': {
      const subj = intent.subject!;
      const obj = intent.object!;
      if (subj === '좋아하는것') {
        return regLine(
          reg,
          `오! ${ownerCall}는 ${attachJosa(obj, '을/를')} 좋아하는구나~ 꼭 기억해 둘게!`,
          `오! ${attachJosa(obj, '을/를')} 좋아하시는군요~ 꼭 기억해 둘게요!`,
          `${obj} 좋아한다고? 알았어, 머릿속에 적어둘게.`,
        );
      }
      return regLine(
        reg,
        `아하! ${attachJosa(subj, '은/는')} ${obj}이구나~ 새로 배웠어, 절대 안 까먹을게!`,
        `아하! ${attachJosa(subj, '은/는')} ${obj}이군요~ 새로 배워서 꼭 기억해 둘게요!`,
        `${attachJosa(subj, '은/는')} ${obj}라고? 오케이, 기억해 뒀어.`,
      );
    }

    case 'pet_name_query': {
      return regLine(
        reg,
        `${voice.happy} 내 이름은 ${petName}이야! ${mem.ownerName ? `${mem.ownerName}의 단짝 ` : ''}섬 지킴이지~`,
        `${voice.happy} 제 이름은 ${petName}이에요! 이 섬에서 함께 지내고 있어요~`,
        `내 이름? ${petName}이잖아. 잊어버린 건 아니지?`,
      );
    }

    case 'fact_query': {
      const subj = intent.subject ?? '';
      if (subj === '__owner_name__') {
        if (mem.ownerName) {
          return regLine(
            reg,
            `당연히 기억하지! 네 이름은 ${mem.ownerName}이잖아~`,
            `당연히 기억하죠! 성함은 ${mem.ownerName}님이시잖아요~`,
            `${mem.ownerName}이잖아. 그걸 설마 까먹겠어?`,
          );
        }
        return regLine(
          reg,
          `아직 네 이름을 안 알려줬어! "내 이름은 ○○이야"라고 알려주면 바로 외울게!`,
          `아직 성함을 못 들었어요! "내 이름은 ○○이야"라고 알려주시면 바로 기억할게요!`,
          `아직 안 알려줬잖아. 이름 말해 주면 외워둘게.`,
        );
      }
      if (subj === '__memory_list__') {
        const parts: string[] = [];
        if (mem.ownerName) {
          parts.push(`주인 이름은 ${mem.ownerName}`);
        }
        if (mem.favoriteThings.length > 0) {
          parts.push(`좋아하는 건 ${mem.favoriteThings.join(', ')}`);
        }
        const factList = mem.facts
          .filter((f) => f.subject !== '좋아하는것')
          .map((f) => `${attachJosa(f.subject, '은/는')} ${f.object}`);
        if (factList.length > 0) {
          parts.push(`배운 지식은 ${factList.join(' / ')}`);
        }
        const vocabList = (snap.vocab ?? []).map((v) => v.label);
        if (vocabList.length > 0) {
          parts.push(`익힌 단어는 ${vocabList.join(', ')}`);
        }
        const causalList = (snap.causal_edges ?? []).slice(0, 4).map((e) => `${e.cause}→${e.effect}`);
        if (causalList.length > 0) {
          parts.push(`인과 기억은 ${causalList.join(', ')}`);
        }
        if (snap.last_dream && snap.last_dream.trim()) {
          parts.push(`최근 꿈은 "${snap.last_dream.trim()}"`);
        }
        if (parts.length > 0) {
          return regLine(
            reg,
            `지금 내 머릿속에 기억하고 있는 걸 전부 말해줄게! ${parts.join('. ')}. 더 알려주면 계속 쌓아서 기억할 수 있어!`,
            `지금 기억하고 있는 내용을 모두 말씀드릴게요! ${parts.join('. ')}. 더 알려주시면 계속 기억해 둘게요!`,
            `내가 기억하는 거 다 말해줄까? ${parts.join('. ')}. 이 정도면 꽤 똑똑하지?`,
          );
        }
        return regLine(
          reg,
          `아직 막 배우기 시작해서 머릿속이 깨끗해! "내 이름은 ○○이야"나 "사과는 빨간 과일이야"처럼 편하게 길게 알려주면 전부 기억해 둘게!`,
          `아직 막 배우기 시작했어요! "내 이름은 ○○이야"나 "사과는 과일이야"처럼 알려주시면 전부 기억해 둘게요!`,
          `아직 배운 게 많진 않아. 하나씩 알려주면 다 외워둘게.`,
        );
      }
      const recalled = recallCortexFact(mem, subj);
      if (recalled) {
        const extraFacts = mem.facts
          .filter((f) => f.subject !== recalled.subject && f.subject !== '좋아하는것')
          .slice(-2);
        const extraNote =
          extraFacts.length > 0
            ? ` 참고로 ${extraFacts.map((f) => `${attachJosa(f.subject, '은/는')} ${f.object}`).join(', ')}도 같이 기억하고 있어!`
            : '';
        return regLine(
          reg,
          `기억나! ${attachJosa(recalled.subject, '은/는')} ${recalled.object}이잖아~ 내가 딱 외워뒀지!${extraNote}`,
          `기억나요! ${attachJosa(recalled.subject, '은/는')} ${recalled.object}이라고 알려주셨잖아요~${extraNote}`,
          `${attachJosa(recalled.subject, '은/는')} ${recalled.object}잖아. 나 기억력 좋거든.`,
        );
      }
      return regLine(
        reg,
        `음… ${attachJosa(subj, '은/는')} 아직 내 기억 속에 없어! "${attachJosa(subj, '은/는')} ○○이야"라고 설명해 주면 지금 바로 머릿속에 새겨서 다음엔 대답해 줄게!`,
        `음… ${attachJosa(subj, '은/는')} 아직 배운 기억이 없어요! "${attachJosa(subj, '은/는')} ○○이야"라고 알려주시면 바로 기억해 둘게요!`,
        `${subj}? 아직 안 배운 건데. "${attachJosa(subj, '은/는')} ○○이야"라고 알려줘 봐.`,
      );
    }

    case 'dream_memory_query': {
      const chunks: string[] = [];
      if (snap.last_dream && snap.last_dream.trim()) {
        chunks.push(`최근에 "${snap.last_dream.trim()}" 같은 꿈을 꿨어`);
      }
      const episodes = (snap.recent_episodes ?? []).slice(-3);
      if (episodes.length > 0) {
        chunks.push(`방금 전 기억에는 ${episodes.join(', ')} 같은 일들이 남아 있어`);
      }
      const edges = (snap.causal_edges ?? []).slice(0, 3).map((e) => `${e.cause}→${e.effect}`);
      if (edges.length > 0) {
        chunks.push(`머릿속에서 연결해 둔 흐름은 ${edges.join(', ')}이야`);
      }
      if (chunks.length > 0) {
        return regLine(
          reg,
          `${voice.soft} 내 기억을 꺼내볼게! ${chunks.join('. ')}.`,
          `${voice.soft} 기억을 떠올려 볼게요! ${chunks.join('. ').replace(/어\b/g, '어요').replace(/이야\b/g, '이에요')}.`,
          `기억나는 거? ${chunks.join('. ')}.`,
        );
      }
      return regLine(
        reg,
        `${voice.soft} 아직 깊이 잠들어서 꿈을 꾸거나 큰 사건을 겪진 않았어. 나랑 같이 놀거나 말을 많이 걸어주고 재워주면 꿈속에서 기억이 정리될 거야!`,
        `${voice.soft} 아직 꿈 기억이나 특별한 사건은 쌓이지 않았어요. 함께 놀고 대화한 뒤 쉬게 해 주시면 기억이 생길 거예요!`,
        `아직 딱히 떠오르는 꿈이나 기억은 없어. 앞으로 같이 만들면 되지.`,
      );
    }

    case 'why_action_query': {
      const hungerPct = Math.round(snap.hunger * 100);
      const bowlPct = Math.round(snap.food_amount * 100);
      const bladderPct = Math.round(snap.bladder * 100);
      const focusKo = WTA_SLOT_KO[snap.wta_winner] ?? '주변';
      const reasons: string[] = [];
      if (snap.is_sleeping) {
        reasons.push(`지금은 졸음이 몰려와서 눈을 감고 쉬는 중이야. 자면서 아까 들은 말과 기억을 정리하고 있어`);
      }
      if (snap.bladder > 0.6) {
        reasons.push(`지금 배변 욕구가 ${bladderPct}%라서 다른 것보다 화장실이 제일 신경 쓰여! 배변/산책 해결을 해 주면 바로 속이 편해져서 밥도 잘 먹고 더 신나게 놀 수 있어`);
      } else if (snap.food_amount <= 0.01 && snap.hunger > 0.45) {
        reasons.push(`배고픔이 ${hungerPct}%인데 밥그릇이 비어 있어서(${bowlPct}%) 밥그릇 쪽이 계속 신경 쓰여! 밥그릇을 채워주면 바로 달려가서 먹을게`);
      } else if (snap.food_amount > 0.05 && snap.hunger > 0.35) {
        reasons.push(`밥그릇에 사료가 ${bowlPct}% 담겨 있고 배고픔도 ${hungerPct}%라서 맛있게 먹을 생각 중이야`);
      }
      if ((snap.skepticism ?? 0) > 0.35) {
        reasons.push(`방금 기대했던 일과 조금 달라서 살짝 눈치를 보고 있어. 쓰다듬거나 칭찬해 주면 금방 마음이 풀려`);
      }
      if (reasons.length === 0) {
        reasons.push(
          `지금은 ${focusKo} 쪽에 집중하고 있어! 기분 지수는 ${snap.valence >= 0 ? '+' : ''}${snap.valence.toFixed(2)}, 배고픔 ${hungerPct}%, 밥그릇 ${bowlPct}%, 배변 ${bladderPct}% 상태야`,
        );
      }
      const moodTail =
        snap.valence >= 0.25
          ? ` ${ownerCall} 곁에 있어서 기분은 아주 좋아!`
          : ` 천천히 ${ownerCall} 반응을 살피는 중이야.`;
      return regLine(
        reg,
        `${voice.soft} 솔직하게 내 머릿속 상태를 말해줄게. ${reasons.join('. ')}.${moodTail}`,
        `${voice.soft} 지금 상태를 솔직히 말씀드릴게요. ${reasons.join('. ')}.`,
        `왜 그러냐고? ${reasons.join('. ')}.`,
      );
    }

    case 'status_query': {
      const hungerPct = Math.round(snap.hunger * 100);
      const bowlPct = Math.round(snap.food_amount * 100);
      const bladderPct = Math.round(snap.bladder * 100);
      const focusKo = WTA_SLOT_KO[snap.wta_winner] ?? '주인';
      const moodStr =
        snap.is_sleeping
          ? '조금 졸려서 쉬고 있는 상태야'
          : snap.bladder > 0.65
            ? `화장실이 급해(배변 ${bladderPct}%)`
            : snap.hunger > 0.55
              ? `배가 꼬르륵거려(배고픔 ${hungerPct}%)`
              : snap.valence >= 0.25
                ? '기분이 아주 최고야'
                : '차분하고 편안해';
      const memoryNote =
        mem.facts.length > 0 || (snap.vocab?.length ?? 0) > 0
          ? ` 지금까지 단어 ${snap.vocab?.length ?? 0}개랑 지식 ${mem.facts.length}개를 기억하고 있고,`
          : '';
      return regLine(
        reg,
        `${voice.soft} 지금은 ${moodStr}! 배고픔은 ${hungerPct}%, 밥그릇은 ${bowlPct}%, 배변은 ${bladderPct}%이고 지금은 ${focusKo} 쪽에 마음이 가 있어.${memoryNote} ${ownerCall}랑 같이 있어서 좋아!`,
        `${voice.soft} 지금은 ${moodStr}예요. 배고픔 ${hungerPct}%, 밥그릇 ${bowlPct}%, 배변 ${bladderPct}%이고 ${focusKo} 쪽을 보고 있어요. 함께 있어서 정말 좋아요!`,
        `지금 상태? ${moodStr}. 배고픔 ${hungerPct}%, 밥그릇 ${bowlPct}%, 배변 ${bladderPct}%야.`,
      );
    }

    case 'greeting': {
      const favNote =
        mem.favoriteThings.length > 0
          ? ` 아, 네가 좋아하는 ${mem.favoriteThings[mem.favoriteThings.length - 1]}도 기억하고 있어!`
          : '';
      return pickVariant(
        [
          regLine(
            reg,
            `${voice.happy} 안녕 ${ownerCall}! 섬에서 기다리고 있었어~ 오늘도 같이 놀자!${favNote}`,
            `${voice.happy} 안녕하세요! 섬에서 기다리고 있었어요~ 오늘도 즐겁게 지내요!${favNote}`,
            `어, 왔네. 기다린 건 아니지만 반갑긴 해.`,
          ),
          regLine(
            reg,
            `${voice.soft} 반가워! 마침 네 생각하던 참이었어~ 배고프면 맘마라고 불러줘!`,
            `${voice.soft} 반가워요! 마침 기다리고 있었어요~ 오늘 기분은 어떠세요?`,
            `안녕. 오늘도 별일 없었지?`,
          ),
        ],
        seed,
      );
    }

    default:
      return null;
  }
}

const WTA_SLOT_KO: readonly string[] = ['주인', '장난감', '밥그릇', '문 앞', '친구'];

const QUESTION_CUE_RE = /(\?|뭐|무엇|뭔지|어디|누구|언제|왜|어떻게|어때|알아|기억|맞아|좋아해|할\s*수\s*있|있어\b|일까)/;
const INTERROGATIVE_OBJ_RE = /^(?:뭐|무엇|뭔지|누구|어디|언제|왜|어때|어떻게|몇|얼마)/;

interface LearnedClauseSummary {
  readonly kind: 'owner_name' | 'favorite' | 'fact';
  readonly subject: string;
  readonly object: string;
}

/** Extract all teachable declarative clauses from a multi-sentence Korean utterance (never questions). */
function extractMultiClauseTeachings(utterance: string): LearnedClauseSummary[] {
  const rawClauses = utterance.match(/[^.!?\n]+[.!?\n]?/g) ?? [];
  const out: LearnedClauseSummary[] = [];
  for (const rawClause of rawClauses) {
    if (rawClause.includes('?')) continue;
    const clause = rawClause.replace(/[.!\n]+$/g, '').trim();
    if (clause.length < 2) continue;
    const ownerMatch = clause.match(OWNER_NAME_TEACH_RE);
    if (ownerMatch?.[1]) {
      const val = ownerMatch[1].trim();
      if (
        !['배고파', '졸려', '심심해', '행복해', '좋아', '괜찮아', '피곤해'].includes(val) &&
        !INTERROGATIVE_OBJ_RE.test(val)
      ) {
        out.push({ kind: 'owner_name', subject: '주인이름', object: val });
        continue;
      }
    }
    const favMatch = clause.match(FAVORITE_TEACH_RE);
    if (favMatch?.[1]) {
      const val = favMatch[1].trim();
      if (!INTERROGATIVE_OBJ_RE.test(val)) {
        out.push({ kind: 'favorite', subject: '좋아하는것', object: val });
        continue;
      }
    }
    const factMatch = clause.match(FACT_TEACH_RE);
    if (factMatch?.[1] && factMatch?.[2]) {
      const subj = factMatch[1].trim();
      const obj = factMatch[2].trim();
      if (
        !['나', '너', '내', '네', '오늘', '지금', '기분'].includes(subj) &&
        !INTERROGATIVE_OBJ_RE.test(obj) &&
        obj.length >= 1
      ) {
        out.push({ kind: 'fact', subject: subj, object: obj });
      }
    }
  }
  return out;
}

/**
 * Unrestricted Pure-Brain Compositional Decoder:
 * Answers everything the live neural connectome + 6-prime Gear-Torus memory actually knows or feels,
 * using full multi-sentence Korean with zero artificial `단문`/stage length truncation.
 */
function composePureBrainReply(params: {
  utterance: string;
  intent: ClassifiedUtterance;
  learnedClauses: readonly LearnedClauseSummary[];
  snap: FlyPetSnapshot;
  mem: PetCortexMemory;
  species: FlyPetPreset;
  petName: string;
  heardWord: string;
  peerName: string;
  reg: SpeechRegister;
  seed: number;
}): string {
  const { utterance, intent, learnedClauses, snap, mem, species, petName, heardWord, peerName, reg, seed } = params;
  const voice = speciesVoiceTag(species);
  const ownerCall = mem.ownerName ? mem.ownerName : reg === 'polite' ? '주인님' : '너';
  const hungerPct = Math.round(snap.hunger * 100);
  const bowlPct = Math.round(snap.food_amount * 100);
  const bladderPct = Math.round(snap.bladder * 100);
  const focusKo = WTA_SLOT_KO[snap.wta_winner] ?? '주인';

  // 1. Multi-clause teaching confirmation ("내 이름은 ○○이야. 사과는 과일이야")
  if (learnedClauses.length >= 2) {
    const confirmations = learnedClauses.map((item) => {
      if (item.kind === 'owner_name') return `네 이름은 "${item.object}"`;
      if (item.kind === 'favorite') return `좋아하는 건 "${item.object}"`;
      return `${attachJosa(item.subject, '은/는')} "${item.object}"`;
    });
    return `${voice.happy} 방금 알려준 ${confirmations.length}가지를 전부 머릿속에 새겨뒀어! ${confirmations.join(', ')} — 이제 언제든 물어보면 바로 대답해 줄 수 있어!`;
  }

  // 2. Grounded intent reply (food, treat, call, play, walk_potty, sleep, wake, praise, scold, trick,
  //    owner_name_teach, fact_teach, fact_query, pet_name_query, status_query, dream_memory_query,
  //    why_action_query, greeting) — enriched with live brain context, zero short-sentence cap!
  const grounded = composeIntentReply(intent, snap, mem, species, petName, reg, seed);
  if (grounded) {
    const extras: string[] = [];
    if (intent.kind === 'food' && snap.food_amount > 0.01 && snap.bladder <= 0.65) {
      extras.push(`지금 밥그릇 ${bowlPct}%에 배고픔 ${hungerPct}%라서 딱 먹기 좋아!`);
    }
    if (intent.kind === 'wake' && snap.last_dream && snap.last_dream.trim()) {
      extras.push(`방금 자면서 "${snap.last_dream.trim()}" 꿈을 꿨어!`);
    }
    if (intent.kind === 'greeting' && snap.bladder > 0.65) {
      extras.push(`참, 지금 배변이 ${bladderPct}%라서 화장실도 조금 급해!`);
    }
    if (intent.kind === 'greeting' && peerName) {
      extras.push(`마당에 ${peerName} 친구도 같이 있어서 덜 심심했어.`);
    }
    return extras.length > 0 ? `${grounded} ${extras.join(' ')}` : grounded;
  }

  // 3. Unrestricted freeform pure-brain reasoning: synthesize EVERY grounded fact, vocab link,
  //    causal edge, bodily sensation, and associative memory the pure brain holds!
  const sentences: string[] = [];
  const matchedFacts = findMatchingCortexFacts(mem, utterance, intent.stems);
  const matchedVocab = (snap.vocab ?? []).filter((v) => {
    const lbl = v.label.toLowerCase();
    return lbl.length >= 2 && (utterance.toLowerCase().includes(lbl) || intent.stems.some((s) => s.toLowerCase() === lbl));
  });
  const matchedFavs = mem.favoriteThings.filter((fav) => utterance.toLowerCase().includes(fav.toLowerCase()));
  const isQuestion = QUESTION_CUE_RE.test(utterance);

  // Clause A: Recalled Gear-Torus facts, favorites, or WASM learned vocabulary
  if (matchedFacts.length > 0) {
    const factExprs = matchedFacts.map((f) =>
      f.subject === '좋아하는것'
        ? `${ownerCall}가 좋아하는 ${f.object}`
        : `${attachJosa(f.subject, '은/는')} ${f.object}`,
    );
    sentences.push(`${voice.happy} 방금 말한 내용 머릿속에서 떠올랐어! ${factExprs.join(', ')}이라고 기억하고 있거든.`);
  } else if (matchedFavs.length > 0) {
    sentences.push(`${voice.happy} ${matchedFavs.join(', ')} 얘기네! ${ownerCall}가 좋아한다고 알려준 거 기억하고 있어.`);
  } else if (matchedVocab.length > 0) {
    const v = matchedVocab[0]!;
    const slotKo = WTA_SLOT_KO[v.slot] ?? '기억';
    sentences.push(`${voice.happy} "${v.label}" 단어 알아! 내 신경망에서 ${slotKo} 쪽 기억이랑 연결되어 있어.`);
  } else if (isQuestion) {
    const topic = intent.stems.find((s) => s.length >= 2 && !['오늘', '지금', '여기', '저기', '진짜', '정말', '혹시'].includes(s)) ?? heardWord;
    if (topic) {
      sentences.push(
        `${voice.soft} "${topic}"에 대해서는 아직 정확히 배운 기억이 없어서 섣불리 지어내진 않을게. "${attachJosa(topic, '은/는')} ○○이야"처럼 알려주면 내 기억에 바로 새겨서 다음엔 대답해 줄 수 있어!`,
      );
    } else {
      sentences.push(`${voice.soft} 방금 물어본 건 아직 내 머릿속에 저장된 지식이 없어. 직접 알려주면 하나씩 배워서 기억해 둘게!`);
    }
  } else {
    const topicList = intent.stems.filter((s) => s.length >= 2).slice(0, 3);
    const topicEcho = topicList.length > 0 ? `"${topicList.join(', ')}"` : heardWord ? `"${heardWord}"` : '네 목소리';
    sentences.push(
      regLine(
        reg,
        `${voice.soft} ${ownerCall}가 해 준 ${topicEcho} 얘기 귀 쫑긋 세우고 잘 들었어!`,
        `${voice.soft} 말씀해 주신 ${topicEcho} 이야기 귀 기울여 잘 들었어요!`,
        `${topicEcho} 얘기구나. 다 듣고 있으니까 계속 말해 봐.`,
      ),
    );
  }

  // Clause B: Honest real-time physiological & emotional state from live FlyWire connectome
  if (snap.is_sleeping) {
    sentences.push(`지금은 조금 졸려서 눈을 감고 쉬는 중이지만, ${ownerCall} 목소리는 포근하게 들려.`);
  } else if (snap.bladder > 0.65) {
    sentences.push(`참, 지금 배변이 ${bladderPct}%라서 화장실이 좀 급한 상태야! 배변/산책 해결을 도와주면 훨씬 편안해질 거야.`);
  } else if (snap.hunger > 0.55) {
    sentences.push(
      bowlPct > 5
        ? `지금 배가 좀 고파서(배고픔 ${hungerPct}%) ${bowlPct}% 채워진 밥그릇 쪽도 슬쩍 신경 쓰이네.`
        : `지금 배가 좀 고픈데(배고픔 ${hungerPct}%) 밥그릇이 비어 있어. 나중에 "맘마"라고 불러주고 채워주면 신나서 먹을게!`,
    );
  } else if (snap.valence >= 0.3) {
    sentences.push(`지금 기분이 아주 좋고(애착 +${snap.valence.toFixed(2)}) ${focusKo} 쪽을 바라보면서 꼬리를 흔들고 있어!`);
  } else {
    sentences.push(`지금은 ${focusKo} 쪽을 바라보면서 차분하게 ${ownerCall}랑 대화하는 중이야.`);
  }

  // Clause C: Associative recall (peer, causal edge, or recent dream when relevant)
  if (peerName) {
    sentences.push(`옆 마당에는 ${peerName} 친구도 같이 지내고 있어.`);
  } else if ((snap.causal_edges?.length ?? 0) > 0 && sentences.length < 3) {
    const edge = snap.causal_edges![0]!;
    sentences.push(`최근에는 "${edge.cause}" 하면 "${edge.effect}" 쪽이 바로 떠오르게 됐어.`);
  } else if (snap.last_dream && snap.last_dream.trim() && sentences.length < 3) {
    sentences.push(`아까 쉰 뒤에는 "${snap.last_dream.trim()}" 꿈도 머릿속에 남아 있어.`);
  }

  return sentences.join(' ');
}

export interface ConverseWithPetOptions {
  readonly islandId: string;
  readonly petId: string;
  readonly species: FlyPetPreset;
  readonly petName?: string | null;
  readonly breed?: string | null;
  readonly utterance: string;
  readonly langMode: LanguageMode;
  readonly isOwner: boolean;
  readonly speakerLabel?: string;
  readonly userId?: string | null;
  readonly onCallMotion?: () => void;
}

export interface ConverseWithPetResult {
  readonly reply: BrocaTranslation;
  readonly intent: ClassifiedUtterance;
  readonly memory: PetCortexMemory;
  readonly snapshot: FlyPetSnapshot | null;
  /** Real `gear-cortex` v0.7 `talk()` closed-loop telemetry (2-tier Broca + Dual-Reward self-listening + Self-Repair). */
  readonly cortexTalk?: PetTalkOutcome | null;
}

/**
 * Unified upgraded island pet conversation pipeline:
 * grounds Korean intents directly into FlyWire WASM drives + Gear-Torus associative memory
 * and returns unrestricted, brain-grounded Korean replies immediately in both `pure` and `broca` modes.
 */
export async function converseWithIslandPet(
  opts: ConverseWithPetOptions,
): Promise<ConverseWithPetResult | null> {
  const utterance = opts.utterance.trim().slice(0, 240);
  if (!utterance) return null;

  const displayPetName = opts.petName?.trim() || opts.breed?.trim() || '펫';
  const userHash = hashUserId(opts.userId ?? null);
  const speakerLabel = opts.speakerLabel ?? (opts.isOwner ? '주인' : '방문자');

  if (!flyPetManager.has(opts.islandId, opts.petId)) {
    flyPetManager.acquire(opts.islandId, opts.petId, {
      breed: opts.breed ?? null,
      preset: opts.species,
      displayName: displayPetName,
    });
  }
  flyPetManager.setActorLabel(opts.islandId, opts.petId, speakerLabel);

  const intent = classifyUtteranceIntent(utterance, displayPetName);
  const mem = loadPetCortexMemory(opts.islandId, opts.petId);
  mem.turnCount += 1;

  // Persist learned stems, names, preferences & multi-clause facts in the 6-prime torus cortex
  for (const stem of intent.stems) {
    if (stem.length >= 2 && !mem.knownWords.includes(stem)) {
      mem.knownWords.push(stem);
      if (mem.knownWords.length > MAX_KNOWN_WORDS) mem.knownWords.shift();
    }
  }
  const learnedClauses = extractMultiClauseTeachings(utterance);
  if (learnedClauses.length > 0) {
    for (const item of learnedClauses) {
      if (item.kind === 'owner_name') {
        mem.ownerName = item.object;
      } else if (item.kind === 'favorite') {
        upsertCortexFact(mem, '좋아하는것', 'likes', item.object);
        if (!mem.favoriteThings.includes(item.object)) {
          mem.favoriteThings.push(item.object);
          if (mem.favoriteThings.length > 16) mem.favoriteThings.shift();
        }
      } else {
        upsertCortexFact(mem, item.subject, 'is', item.object);
      }
    }
  } else if (intent.kind === 'owner_name_teach' && intent.object) {
    mem.ownerName = intent.object;
  } else if (intent.kind === 'fact_teach' && intent.subject && intent.object) {
    upsertCortexFact(mem, intent.subject, intent.subject === '좋아하는것' ? 'likes' : 'is', intent.object);
    if (intent.subject === '좋아하는것' && !mem.favoriteThings.includes(intent.object)) {
      mem.favoriteThings.push(intent.object);
      if (mem.favoriteThings.length > 16) mem.favoriteThings.shift();
    }
  }
  savePetCortexMemory(opts.islandId, opts.petId, mem);

  // Build normalized + raw tokens for WASM PN->KC word projection (keeping "맘마" canonical!)
  const rawTokens = extractWordTokens(utterance, 4);
  const phraseTokens: Array<{ hash: number; label: string }> = [];
  const seenLabels = new Set<string>();
  const pushToken = (label: string) => {
    const clean = label.trim().slice(0, 16);
    if (!clean || seenLabels.has(clean.toLowerCase()) || phraseTokens.length >= 4) return;
    seenLabels.add(clean.toLowerCase());
    phraseTokens.push({ hash: hashWord(clean), label: clean });
  };
  if (intent.kind === 'food') pushToken('맘마');
  else if (intent.kind === 'treat') pushToken('간식');
  else if (intent.kind === 'play') pushToken('놀자');
  else if (intent.kind === 'walk_potty') pushToken('산책');
  for (const s of intent.stems) pushToken(s);
  for (const r of rawTokens) pushToken(r.label);
  if (phraseTokens.length === 0) return null;

  const heard = flyPetManager.hearPhrase(opts.islandId, opts.petId, phraseTokens);

  // Ground actionable intents straight into real WASM behaviors so talking moves & conditions the pet!
  let stepAction: typeof ACTION[keyof typeof ACTION] = ACTION.IDLE;
  let stepStim = 0;
  if (intent.kind === 'food') {
    const cue = flyPetManager.triggerFoodCue(opts.islandId, opts.petId, {
      minHungerIfBowlFilled: 0.28,
      userIdHash: userHash,
    });
    if (cue.bowlHasFood) {
      // Condition "맘마" -> Food slot inside WASM right as the pet runs to eat!
      stepAction = ACTION.TREAT;
      stepStim = 0.85;
    } else {
      stepAction = ACTION.CALL;
      stepStim = 0.35;
    }
  } else if (intent.kind === 'treat') {
    flyPetManager.triggerFoodCue(opts.islandId, opts.petId, {
      minHungerIfBowlFilled: 0.26,
      userIdHash: userHash,
    });
    flyPetManager.triggerAction(opts.islandId, opts.petId, ACTION.TREAT, { userIdHash: userHash });
    stepAction = ACTION.TREAT;
    stepStim = 1.0;
  } else if (intent.kind === 'call') {
    opts.onCallMotion?.();
    flyPetManager.triggerAction(opts.islandId, opts.petId, ACTION.CALL, { userIdHash: userHash });
    stepAction = ACTION.CALL;
    stepStim = 1.0;
  } else if (intent.kind === 'play') {
    const ang = ((mem.turnCount * 1.37) % (Math.PI * 1.4)) - Math.PI * 0.7;
    flyPetManager.throwToy(opts.islandId, opts.petId, Math.cos(ang) * 1.45, Math.sin(ang) * 1.1, 2.2);
    flyPetManager.kickIslandBall(opts.islandId, opts.petId);
    flyPetManager.triggerAction(opts.islandId, opts.petId, ACTION.PLAY, { userIdHash: userHash });
    stepAction = ACTION.PLAY;
    stepStim = 0.9;
  } else if (intent.kind === 'walk_potty') {
    const curSnap = flyPetManager.getSnapshot(opts.islandId, opts.petId);
    if ((curSnap?.bladder ?? 0) > 0.4) {
      flyPetManager.relieveBladder(opts.islandId, opts.petId, userHash);
      stepAction = ACTION.RELIEVE;
      stepStim = 1.0;
    } else {
      flyPetManager.triggerAction(opts.islandId, opts.petId, ACTION.CALL, {
        strength: 0.55,
        durationMs: 1400,
        userIdHash: userHash,
      });
    }
  } else if (intent.kind === 'sleep') {
    flyPetManager.setSleepPressure(opts.islandId, opts.petId, 0.86);
  } else if (intent.kind === 'wake') {
    flyPetManager.setSleepPressure(opts.islandId, opts.petId, 0.05);
    flyPetManager.triggerAction(opts.islandId, opts.petId, ACTION.CALL, {
      strength: 0.65,
      durationMs: 1200,
      userIdHash: userHash,
    });
    stepAction = ACTION.CALL;
    stepStim = 0.65;
  } else if (intent.kind === 'praise') {
    flyPetManager.clickerReward(opts.islandId, opts.petId);
    flyPetManager.triggerAction(opts.islandId, opts.petId, ACTION.PET, { userIdHash: userHash });
    stepAction = ACTION.PET;
    stepStim = 0.9;
  } else if (intent.kind === 'scold') {
    flyPetManager.clickerCorrect(opts.islandId, opts.petId);
  } else if (intent.kind === 'trick' && intent.trick) {
    flyPetManager.hearWord(opts.islandId, opts.petId, hashWord(intent.trick), intent.trick);
    flyPetManager.triggerAction(opts.islandId, opts.petId, ACTION.PLAY, {
      strength: 0.55,
      durationMs: 1200,
      userIdHash: userHash,
    });
  }

  const nextSnap =
    flyPetManager.step(opts.islandId, opts.petId, {
      dt: 0.05,
      ownerX: 0,
      ownerY: 0,
      userIdHash: userHash,
      actionCode: stepAction,
      stimStrength: stepStim,
    }) ?? flyPetManager.getSnapshot(opts.islandId, opts.petId);

  if (!nextSnap) return null;

  const historySnapshot = [...flyPetManager.getDialogueHistory(opts.islandId, opts.petId)];
  const summarySnapshot = flyPetManager.getConversationSummary(opts.islandId, opts.petId);
  flyPetManager.pushDialogueTurn(opts.islandId, opts.petId, 'user', utterance);

  const peerName = flyPetManager.getNearestPeerName(opts.islandId, opts.petId);
  const heardWord = heard?.label ?? phraseTokens[0]!.label;
  const baseInput = buildBrocaInput(opts.species, nextSnap, opts.isOwner && !!opts.userId, {
    heardWord,
    ownerUtterance: utterance,
    dialogueHistory: historySnapshot,
    conversationSummary: summarySnapshot,
    speakerLabel,
    peerName,
  });

  const reg = resolveRegister(baseInput);
  const seed = hashWord(`${utterance}:${mem.turnCount}:${opts.petId}`);
  let reply: BrocaTranslation;

  // Run the real Rust `gear-cortex` v0.7 `/talk` closed loop every turn so Hippocampus CA3 & Broca synapses learn live.
  const cortexTalk = flyPetManager.talkWithCortex(opts.islandId, opts.petId, utterance);
  const useEmergentBrocaReply =
    Boolean(cortexTalk?.utterance && cortexTalk.utterance.trim().length >= 4 && cortexTalk.fluency_q8 >= 96) &&
    learnedClauses.length === 0 &&
    !matchesStructuredIntent(intent.kind);

  if (opts.langMode === 'pure') {
    const pureText = useEmergentBrocaReply && cortexTalk
      ? cortexTalk.utterance
      : composePureBrainReply({
          utterance,
          intent,
          learnedClauses,
          snap: nextSnap,
          mem,
          species: opts.species,
          petName: displayPetName,
          heardWord,
          peerName,
          reg,
          seed,
        });
    const pureStage: LanguageStage =
      nextSnap.language_stage >= 5
        ? 5
        : (Math.max(nextSnap.language_stage, mem.facts.length > 0 || mem.turnCount >= 3 ? 4 : 3) as LanguageStage);
    reply = {
      text: pureText,
      mode: 'pure',
      source: 'pure',
      languageStage: pureStage,
    };
  } else {
    const intentReply =
      useEmergentBrocaReply && cortexTalk
        ? cortexTalk.utterance
        : learnedClauses.length >= 2
          ? composePureBrainReply({
              utterance,
              intent,
              learnedClauses,
              snap: nextSnap,
              mem,
              species: opts.species,
              petName: displayPetName,
              heardWord,
              peerName,
              reg,
              seed,
            })
          : composeIntentReply(
              intent,
              nextSnap,
              mem,
              opts.species,
              displayPetName,
              reg,
              seed,
            );
    if (intentReply) {
      const upgradedStage: LanguageStage =
        nextSnap.language_stage >= 5
          ? 5
          : Math.max(nextSnap.language_stage, mem.turnCount >= 6 ? 4 : 3) as LanguageStage;
      reply = {
        text: intentReply,
        mode: 'broca',
        source: 'broca-local',
        languageStage: upgradedStage,
      };
    } else {
      // Elevate local conversational fluency on the island so freeform chat is always natural Korean (Lv.3~5),
      // weaving remembered cortex facts into semanticFacts!
      const cortexFactsText = mem.facts.slice(-6).map((f) => `${f.subject}_${f.object}`);
      const boostedStage: LanguageStage =
        nextSnap.language_stage >= 5
          ? 5
          : Math.max(nextSnap.language_stage, mem.turnCount >= 6 || mem.facts.length > 0 ? 4 : 3) as LanguageStage;
      reply = await translateSpeech('broca', {
        ...baseInput,
        languageStage: boostedStage,
        semanticFacts: [...(baseInput.semanticFacts ?? []), ...cortexFactsText].slice(0, 12),
      });
    }
  }

  flyPetManager.pushDialogueTurn(opts.islandId, opts.petId, 'pet', reply.text);
  flyPetManager.setSpeech(opts.islandId, opts.petId, reply.text, reply.mode, 6400);

  return {
    reply,
    intent,
    memory: mem,
    snapshot: nextSnap,
    cortexTalk,
  };
}

function matchesStructuredIntent(kind: UtteranceIntentKind): boolean {
  return (
    kind === 'food' ||
    kind === 'treat' ||
    kind === 'owner_name_teach' ||
    kind === 'fact_teach' ||
    kind === 'fact_query' ||
    kind === 'pet_name_query' ||
    kind === 'why_action_query' ||
    kind === 'dream_memory_query'
  );
}
