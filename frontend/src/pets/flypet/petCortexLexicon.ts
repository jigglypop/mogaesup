/**
 * Pure-integer Gear/Prime-Torus associative memory & grounded Korean intent bridge
 * for mogaesup island pets.
 *
 * Bridges natural Korean utterances directly to the FlyWire + `gear-cortex` v0.8.1 WASM engine:
 * 1. Normalizes Korean particles/endings ("맘마를", "맘마줘", "산책가자" -> "맘마", "산책").
 * 2. Encodes learned facts `(subject, relation, object)` onto a 6-prime torus `[7, 11, 13, 17, 19, 23]`
 *    using exact integer role-filler phase binding, persisted per pet.
 * 3. Grounds actionable Korean intents ("맘마", "이리와", "놀자", "산책", "자자", "잘했어", "안돼", tricks)
 *    directly into live WASM motor/feeding/reward drives so talking physically moves and conditions the pet.
 * 4. Produces EVERY pet reply strictly from `gear-cortex` WASM `BrocaArea` emergent speech —
 *    zero hardcoded dialogue arrays, zero template composition, zero fake fallback strings.
 */
import {
  extractWordTokens,
  hashWord,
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

const pendingCortexSaves = new Map<string, ReturnType<typeof setTimeout>>();
const cortexMemCache = new Map<string, PetCortexMemory>();

export function loadPetCortexMemory(islandId: string, petId: string): PetCortexMemory {
  const key = cortexStorageKey(islandId, petId);
  const cached = cortexMemCache.get(key);
  if (cached) return { ...cached, favoriteThings: [...cached.favoriteThings], facts: [...cached.facts], knownWords: [...cached.knownWords] };
  try {
    if (typeof window === 'undefined') return emptyMemory();
    const raw = window.localStorage.getItem(key);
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
  const key = cortexStorageKey(islandId, petId);
  cortexMemCache.set(key, { ...mem, favoriteThings: [...mem.favoriteThings], facts: [...mem.facts], knownWords: [...mem.knownWords] });
  if (typeof window === 'undefined') return;
  const existing = pendingCortexSaves.get(key);
  if (existing !== undefined) clearTimeout(existing);
  pendingCortexSaves.set(
    key,
    setTimeout(() => {
      pendingCortexSaves.delete(key);
      try {
        window.localStorage.setItem(key, JSON.stringify(mem));
      } catch {
        // Ignore storage quota/privacy errors
      }
    }, 5000),
  );
}

export function clearPetCortexMemory(islandId: string, petId: string): void {
  const key = cortexStorageKey(islandId, petId);
  cortexMemCache.delete(key);
  const existing = pendingCortexSaves.get(key);
  if (existing !== undefined) {
    clearTimeout(existing);
    pendingCortexSaves.delete(key);
  }
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.removeItem(key);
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

  // Yield out of the click/submit handler so React input clear commits in <5ms (0 Long Tasks!)
  await new Promise<void>((resolve) => { setTimeout(resolve, 0); });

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

  flyPetManager.beginNotifyBatch();
  let nextSnap: FlyPetSnapshot | null = null;
  try {
    flyPetManager.hearPhrase(opts.islandId, opts.petId, phraseTokens);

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

    nextSnap =
      flyPetManager.step(opts.islandId, opts.petId, {
        dt: 0.05,
        ownerX: 0,
        ownerY: 0,
        userIdHash: userHash,
        actionCode: stepAction,
        stimStrength: stepStim,
      }) ?? flyPetManager.getSnapshot(opts.islandId, opts.petId);
  } finally {
    flyPetManager.endNotifyBatch();
  }

  if (!nextSnap) return null;

  flyPetManager.pushDialogueTurn(opts.islandId, opts.petId, 'user', utterance);

  // Yield once between physics/memory step and WASM Broca generation so no single main-thread task exceeds 50ms!
  await new Promise<void>((resolve) => { setTimeout(resolve, 0); });

  // Single-path pure emergent speech: EVERY pet reply comes exclusively from the Rust
  // `gear-cortex` v0.8.1 WASM `BrocaArea` closed loop (IDF damping + semantic anchor locking
  // + real-time OwnerStyleProfile learning + Self-Repair). Zero hardcoded templates or fallbacks.
  flyPetManager.beginNotifyBatch();
  let cortexTalk: PetTalkOutcome | null = null;
  let emergentText = '';
  try {
    cortexTalk = flyPetManager.isReady()
      ? flyPetManager.talkWithCortex(opts.islandId, opts.petId, utterance)
      : null;
    emergentText = cortexTalk?.utterance?.trim() ?? '';
    if (emergentText) {
      flyPetManager.pushDialogueTurn(opts.islandId, opts.petId, 'pet', emergentText);
      flyPetManager.setSpeech(opts.islandId, opts.petId, emergentText, 'broca', 6400);
    } else {
      flyPetManager.setSpeech(opts.islandId, opts.petId, '', 'broca', 0);
    }
  } finally {
    flyPetManager.endNotifyBatch();
  }
  const stage: LanguageStage = Math.min(5, Math.max(0, nextSnap.language_stage)) as LanguageStage;

  const reply: BrocaTranslation = {
    text: emergentText,
    mode: 'broca',
    source: 'pure',
    languageStage: stage,
  };

  return {
    reply,
    intent,
    memory: mem,
    snapshot: nextSnap,
    cortexTalk,
  };
}
