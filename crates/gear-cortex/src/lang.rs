//! Language I/O Channel (`L1` byte/syllable stream <-> `L2` concepts <-> `L3` relations).
//!
//! Learns lexical boundaries and word/relation associations purely from local next-token
//! prediction error (`actual - predicted`) + local `PAM`/`PPL1` signals, and triggers
//! `Token Babbling` whenever `Epistemic Hunger` rises on unseen concepts.

use crate::cortex::{LayerId, PredictiveCortex, ReasoningTree, TraceUpdateReport};
use crate::gear::{
    fnv1a_64, Gear16, MultiEpgTorus, SplitMix64, SvoTriple, TorusCoord, NUM_PRIMES, PRIMES,
};
use crate::tokenizer::{BilingualTokenizer, LangTag, MAX_VOCAB};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};

/// Boundary token ID (BOS / EOS) used by Wernicke n-gram transition tables (`0` is never a real token).
pub const WERNICKE_BOUNDARY_ID: u32 = 0;

/// Ch24 saturation cap for Wernicke n-gram transition counters (prevents unbounded growth over 10k+ ticks).
pub const WERNICKE_NGRAM_COUNT_MAX: u32 = 4096;

/// Hard Ch24 entry ceiling per Wernicke n-gram table (pruned automatically on overflow/sleep).
pub const WERNICKE_MAX_NGRAM_ENTRIES: usize = 65_536;

/// Ch24 saturation cap for cross-lingual alignment link weights (`4.00` in Q8.8).
pub const CROSS_LINGUAL_MAX_WEIGHT: u16 = 1024;

/// Maximum cross-lingual partner links retained per content token.
pub const CROSS_LINGUAL_MAX_PARTNERS: usize = 12;

/// Ch24 saturation cap for per-document IDF counters (`total_docs`, `doc_freq`).
pub const IDF_DOC_COUNT_MAX: u32 = 65_535;

/// Minimum Q8.8 IDF score required for high-precision cross-lingual content-word anchoring
/// once a corpus has accumulated enough documents (`>= 16`).
pub const CROSS_LINK_MIN_IDF_Q8: i32 = 192;

/// Maximum Q8.8 IDF score above which a token is considered a substantive (non-filler) word.
pub const FILLER_IDF_CEILING_Q8: i32 = 128;

/// Ch24 saturation cap for [`OwnerStyleProfile`] statistical transition & ending counts.
pub const OWNER_STYLE_COUNT_MAX: u32 = 1024;

/// Hard Ch24 entry ceiling per table in [`OwnerStyleProfile`].
pub const OWNER_STYLE_MAX_ENTRIES: usize = 4096;

/// Default minimum multi-token owner dialogue turns before style adaptation ramps up
/// (prevents a single typo or 1-word exclamation from flipping speech style).
pub const OWNER_STYLE_MIN_TURNS: u32 = 3;

/// Pure-integer statistical profile of the owner's natural speech endings, transitions, and
/// vocabulary learned incrementally during `/talk` and pet conversations (`v0.8.1`).
///
/// Strictly zero hardcoded string-replacement rules (`~다 -> ~요` forbidden), zero floats,
/// Ch24-bounded, and `#[serde(default)]` for 100% backward compatibility.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct OwnerStyleProfile {
    /// Substantive (`>= 2` tokens) owner dialogue turns observed.
    pub owner_turns_seen: u32,
    /// Minimum substantive turns before owner style bonus activates (default `3`).
    pub min_turns_for_adaptation: u32,
    /// Owner sentence-final token -> EOS frequency (`tok_u32 -> count`, Ch24-capped).
    pub owner_eos_endings: BTreeMap<u32, u32>,
    /// Owner 2-token sentence-final bigram `(prev_u32, last_u32) -> EOS` frequency.
    pub owner_eos_bigrams: BTreeMap<u64, u32>,
    /// Owner bigram & trigram transition counts (`key -> count`, Ch24-capped).
    pub owner_style_transitions: BTreeMap<u64, u32>,
    /// Owner lexical frequency counts (`tok_u32 -> count`, Ch24-capped).
    pub owner_vocab_freq: BTreeMap<u32, u32>,
}

impl Default for OwnerStyleProfile {
    fn default() -> Self {
        Self::new()
    }
}

impl OwnerStyleProfile {
    pub fn new() -> Self {
        Self {
            owner_turns_seen: 0,
            min_turns_for_adaptation: OWNER_STYLE_MIN_TURNS,
            owner_eos_endings: BTreeMap::new(),
            owner_eos_bigrams: BTreeMap::new(),
            owner_style_transitions: BTreeMap::new(),
            owner_vocab_freq: BTreeMap::new(),
        }
    }

    /// Observe one tokenized owner utterance (32-bit Wernicke token IDs).
    /// Single-token exclamations or typos (`len < 2`) do not shift sentence-ending style.
    pub fn observe_owner_utterance(&mut self, tokens: &[u32]) {
        let clean: Vec<u32> = tokens
            .iter()
            .copied()
            .filter(|&t| t != WERNICKE_BOUNDARY_ID)
            .collect();
        if clean.len() < 2 {
            return;
        }
        self.owner_turns_seen = self
            .owner_turns_seen
            .saturating_add(1)
            .min(OWNER_STYLE_COUNT_MAX);

        let mut prev2 = WERNICKE_BOUNDARY_ID;
        let mut prev = WERNICKE_BOUNDARY_ID;
        for &tok in &clean {
            if self.owner_vocab_freq.contains_key(&tok)
                || self.owner_vocab_freq.len() < OWNER_STYLE_MAX_ENTRIES
            {
                let c = self.owner_vocab_freq.entry(tok).or_insert(0);
                *c = c.saturating_add(1).min(OWNER_STYLE_COUNT_MAX);
            }
            if prev != WERNICKE_BOUNDARY_ID {
                let bg = LanguageChannel::word_bigram_key(prev, tok);
                if self.owner_style_transitions.contains_key(&bg)
                    || self.owner_style_transitions.len() < OWNER_STYLE_MAX_ENTRIES
                {
                    let c = self.owner_style_transitions.entry(bg).or_insert(0);
                    *c = c.saturating_add(1).min(OWNER_STYLE_COUNT_MAX);
                }
                if prev2 != WERNICKE_BOUNDARY_ID {
                    let tg = LanguageChannel::word_trigram_key(prev2, prev, tok);
                    if self.owner_style_transitions.contains_key(&tg)
                        || self.owner_style_transitions.len() < OWNER_STYLE_MAX_ENTRIES
                    {
                        let c = self.owner_style_transitions.entry(tg).or_insert(0);
                        *c = c.saturating_add(1).min(OWNER_STYLE_COUNT_MAX);
                    }
                }
            }
            prev2 = prev;
            prev = tok;
        }

        // Accumulate sentence-final ending (last 1–2 tokens -> EOS) purely statistically.
        let last = clean[clean.len() - 1];
        let prev_last = clean[clean.len() - 2];
        if self.owner_eos_endings.contains_key(&last)
            || self.owner_eos_endings.len() < OWNER_STYLE_MAX_ENTRIES
        {
            let c = self.owner_eos_endings.entry(last).or_insert(0);
            *c = c.saturating_add(1).min(OWNER_STYLE_COUNT_MAX);
        }
        let eos_bg = LanguageChannel::word_bigram_key(prev_last, last);
        if self.owner_eos_bigrams.contains_key(&eos_bg)
            || self.owner_eos_bigrams.len() < OWNER_STYLE_MAX_ENTRIES
        {
            let c = self.owner_eos_bigrams.entry(eos_bg).or_insert(0);
            *c = c.saturating_add(1).min(OWNER_STYLE_COUNT_MAX);
        }
        self.prune_if_needed();
    }

    fn prune_if_needed(&mut self) {
        if self.owner_style_transitions.len() >= OWNER_STYLE_MAX_ENTRIES {
            self.owner_style_transitions.retain(|_, &mut c| c >= 2);
        }
        if self.owner_vocab_freq.len() >= OWNER_STYLE_MAX_ENTRIES {
            self.owner_vocab_freq.retain(|_, &mut c| c >= 2);
        }
        if self.owner_eos_endings.len() >= OWNER_STYLE_MAX_ENTRIES {
            self.owner_eos_endings.retain(|_, &mut c| c >= 2);
        }
        if self.owner_eos_bigrams.len() >= OWNER_STYLE_MAX_ENTRIES {
            self.owner_eos_bigrams.retain(|_, &mut c| c >= 2);
        }
    }

    /// Pure-integer adaptation ramp (`0..=256`): stays `0` below `min_turns_for_adaptation`,
    /// then rises smoothly to `256` across subsequent owner dialogue turns.
    #[inline]
    pub fn adaptation_gain_q8(&self) -> i32 {
        let min_turns = self.min_turns_for_adaptation.max(1);
        if self.owner_turns_seen < min_turns {
            return 0;
        }
        let extra = self.owner_turns_seen.saturating_sub(min_turns) + 1;
        (((extra.min(5) as i64) * 256) / 5).clamp(52, 256) as i32
    }

    /// Statistical resonance (`0..=256`) of ending a sentence on `(prev, last) -> EOS`
    /// with the owner's observed speech endings.
    pub fn owner_ending_score_q8(&self, prev: u32, last: u32) -> i32 {
        let gain = self.adaptation_gain_q8();
        if gain == 0 || last == WERNICKE_BOUNDARY_ID || self.owner_eos_endings.is_empty() {
            return 0;
        }
        let total_eos: u64 = self.owner_eos_endings.values().map(|&c| c as u64).sum();
        if total_eos == 0 {
            return 0;
        }
        let c1 = self.owner_eos_endings.get(&last).copied().unwrap_or(0) as u64;
        if c1 == 0 {
            return 0;
        }
        // Ratio + frequency support (pure integer Q8.8).
        let ratio_q8 = ((c1.saturating_mul(256)) / total_eos).min(256) as i32;
        let support_q8 = (96 + (c1.min(6) as i32) * 24).min(240);
        let c2 = if prev != WERNICKE_BOUNDARY_ID {
            self.owner_eos_bigrams
                .get(&LanguageChannel::word_bigram_key(prev, last))
                .copied()
                .unwrap_or(0)
        } else {
            0
        };
        let bg_bonus = if c2 > 0 {
            (28 + (c2.min(4) as i32) * 8).min(56)
        } else {
            0
        };
        let raw = (((ratio_q8 * 2 + support_q8) / 3) + bg_bonus).clamp(0, 256);
        ((raw * gain) / 256).clamp(0, 256)
    }

    /// Statistical step bonus (`0..=96` in Q8.8) for emitting `next` after `(prev2, prev)`.
    pub fn owner_transition_bonus_q8(&self, prev2: u32, prev: u32, next: u32) -> i32 {
        let gain = self.adaptation_gain_q8();
        if gain == 0 {
            return 0;
        }
        if next == WERNICKE_BOUNDARY_ID {
            return ((self.owner_ending_score_q8(prev2, prev) * 3) / 8).clamp(0, 96);
        }
        let mut raw = 0i32;
        if prev != WERNICKE_BOUNDARY_ID {
            let bg = self
                .owner_style_transitions
                .get(&LanguageChannel::word_bigram_key(prev, next))
                .copied()
                .unwrap_or(0);
            if bg > 0 {
                raw += (24 + (bg.min(6) as i32) * 6).min(56);
            }
            if prev2 != WERNICKE_BOUNDARY_ID {
                let tg = self
                    .owner_style_transitions
                    .get(&LanguageChannel::word_trigram_key(prev2, prev, next))
                    .copied()
                    .unwrap_or(0);
                if tg > 0 {
                    raw += (20 + (tg.min(4) as i32) * 6).min(40);
                }
            }
        }
        let vf = self.owner_vocab_freq.get(&next).copied().unwrap_or(0);
        if vf >= 2 {
            raw += (8 + (vf.min(6) as i32) * 4).min(28);
        }
        (((raw.min(96)) * gain) / 256).clamp(0, 96)
    }

    /// Utterance-level statistical owner-style fluency bonus (`0..=96` in Q8.8) used inside
    /// Broca's Dual-Reward Arcuate Fasciculus self-listening loop.
    pub fn owner_style_bonus_q8(&self, tokens: &[u32]) -> i32 {
        let gain = self.adaptation_gain_q8();
        if gain == 0 || tokens.is_empty() {
            return 0;
        }
        let last = tokens[tokens.len() - 1];
        let prev_last = if tokens.len() >= 2 {
            tokens[tokens.len() - 2]
        } else {
            WERNICKE_BOUNDARY_ID
        };
        let end_score = self.owner_ending_score_q8(prev_last, last);

        let mut trans_sum = 0i32;
        let mut vocab_hits = 0i32;
        let mut prev2 = WERNICKE_BOUNDARY_ID;
        let mut prev = WERNICKE_BOUNDARY_ID;
        for &tok in tokens {
            if self.owner_vocab_freq.get(&tok).copied().unwrap_or(0) >= 2 {
                vocab_hits += 1;
            }
            if prev != WERNICKE_BOUNDARY_ID {
                if self
                    .owner_style_transitions
                    .contains_key(&LanguageChannel::word_bigram_key(prev, tok))
                {
                    trans_sum += 18;
                }
                if prev2 != WERNICKE_BOUNDARY_ID
                    && self
                        .owner_style_transitions
                        .contains_key(&LanguageChannel::word_trigram_key(prev2, prev, tok))
                {
                    trans_sum += 16;
                }
            }
            prev2 = prev;
            prev = tok;
        }
        let lex_bonus = (((vocab_hits * 12).min(32) + trans_sum.min(32)) * gain) / 256;
        let end_bonus = (end_score * 3) / 10; // up to ~76
        (end_bonus + lex_bonus / 2).clamp(0, 96)
    }

    /// Return top `limit` statistically observed owner sentence-final token IDs `(tok_u32, count)`.
    pub fn top_owner_eos_tokens(&self, limit: usize) -> Vec<(u32, u32)> {
        let mut out: Vec<(u32, u32)> = self
            .owner_eos_endings
            .iter()
            .map(|(&id, &cnt)| (id, cnt))
            .collect();
        out.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
        out.truncate(limit);
        out
    }

    /// Return top `limit` frequently used owner vocabulary token IDs `(tok_u32, count)`.
    pub fn top_owner_vocab_tokens(&self, limit: usize) -> Vec<(u32, u32)> {
        let mut out: Vec<(u32, u32)> = self
            .owner_vocab_freq
            .iter()
            .filter(|(_, &cnt)| cnt >= 2)
            .map(|(&id, &cnt)| (id, cnt))
            .collect();
        out.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
        out.truncate(limit);
        out
    }

    /// Verify all owner style tables satisfy strict Ch24 saturation & capacity limits.
    pub fn verify_ch24(&self) -> bool {
        self.owner_turns_seen <= OWNER_STYLE_COUNT_MAX
            && self.owner_eos_endings.len() <= OWNER_STYLE_MAX_ENTRIES
            && self.owner_eos_bigrams.len() <= OWNER_STYLE_MAX_ENTRIES
            && self.owner_style_transitions.len() <= OWNER_STYLE_MAX_ENTRIES
            && self.owner_vocab_freq.len() <= OWNER_STYLE_MAX_ENTRIES
            && self.owner_eos_endings.values().all(|&c| c <= OWNER_STYLE_COUNT_MAX)
            && self.owner_eos_bigrams.values().all(|&c| c <= OWNER_STYLE_COUNT_MAX)
            && self
                .owner_style_transitions
                .values()
                .all(|&c| c <= OWNER_STYLE_COUNT_MAX)
            && self.owner_vocab_freq.values().all(|&c| c <= OWNER_STYLE_COUNT_MAX)
    }

    /// Approximate heap footprint in bytes.
    pub fn approx_memory_bytes(&self) -> usize {
        std::mem::size_of::<Self>()
            + (self.owner_eos_endings.len() + self.owner_vocab_freq.len()) * 24
            + (self.owner_eos_bigrams.len() + self.owner_style_transitions.len()) * 32
    }
}

/// Deterministic non-zero 32-bit Wernicke token ID derived from a 64-bit token hash.
#[inline]
pub const fn token_id_from_hash(hash: u64) -> u32 {
    let folded = ((hash >> 32) ^ hash) as u32;
    if folded == 0 {
        1
    } else {
        folded
    }
}

/// Shortest signed circular step on prime ring `Z_modulus` from `from` to `to`.
#[inline]
pub fn signed_ring_diff(from: u8, to: u8, modulus: usize) -> i32 {
    let p = modulus as i32;
    let raw = (to as i32 - from as i32).rem_euclid(p);
    if raw * 2 > p {
        raw - p
    } else {
        raw
    }
}

/// Move `src` toward `target` along the shortest circular geodesic on every 12-prime ring
/// by rational fraction `step_num / step_den` (pure integer, Ch24-safe, zero floats).
pub fn step_coord_toward(
    src: TorusCoord,
    target: TorusCoord,
    step_num: i32,
    step_den: i32,
) -> TorusCoord {
    if step_num <= 0 || step_den <= 0 {
        return src;
    }
    let mut phases = src.phases;
    for (r, &p_usize) in PRIMES.iter().enumerate() {
        let d = signed_ring_diff(src.phases[r], target.phases[r], p_usize);
        if d == 0 {
            continue;
        }
        let mut delta = (d * step_num) / step_den;
        if delta == 0 {
            delta = d.signum();
        }
        // Never overshoot the target phase on this ring.
        if delta.abs() > d.abs() {
            delta = d;
        }
        phases[r] = (src.phases[r] as i32 + delta).rem_euclid(p_usize as i32) as u8;
    }
    TorusCoord { phases }
}

/// Compute the exact 12-prime circular midpoint (Shared Semantic Anchor) between `a` and `b`.
pub fn shared_semantic_anchor(a: TorusCoord, b: TorusCoord) -> TorusCoord {
    step_coord_toward(a, b, 1, 2)
}

/// Telemetry returned after aligning one parallel `(ko, en)` sentence pair on the 12-prime torus.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct ParallelPairReport {
    pub ko_tokens: usize,
    pub en_tokens: usize,
    pub aligned_links: usize,
    pub pre_similarity_q8: i32,
    pub post_similarity_q8: i32,
    pub anchor_coord: TorusCoord,
}

/// Lexical concept stored in the L2 vocabulary table.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct LexemeEntry {
    pub hash: u64,
    pub text: String,
    pub coord: TorusCoord,
    pub count: u32,
    pub familiarity: Gear16,
    pub consolidated: bool,
    /// Language tag (`Ko` by default for 100% v0.1–v0.7 JSON backward compatibility).
    pub lang_tag: LangTag,
}

impl Default for LexemeEntry {
    fn default() -> Self {
        Self {
            hash: 0,
            text: String::new(),
            coord: TorusCoord::default(),
            count: 0,
            familiarity: Gear16::ZERO,
            consolidated: false,
            lang_tag: LangTag::Ko,
        }
    }
}

/// Structured output returned after processing a natural-language utterance.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LangResponse {
    pub reply: String,
    pub discovered_tokens: Vec<String>,
    pub novel_tokens: Vec<String>,
    pub recalled_chain: Vec<String>,
    pub babbled: bool,
    pub epistemic_hunger: Gear16,
    pub avg_prediction_error: i32,
    pub trace_report: TraceUpdateReport,
}

/// Pure-integer language adapter driving L1–L3 of [`PredictiveCortex`].
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct LanguageChannel {
    /// Vocabulary indexed by deterministic FNV-1a token hash (capped by `tokenizer.max_vocab`).
    pub lexicon: BTreeMap<u64, LexemeEntry>,
    /// Recent character/syllable bigram frequencies for unsupervised boundary surprise.
    pub char_bigrams: BTreeMap<u64, u32>,
    /// Learned Korean Wernicke token bigram transition counts `((prev_u32 << 32) | cur_u32) -> count`
    /// (includes `BOS -> first` and `last -> EOS` with `WERNICKE_BOUNDARY_ID = 0`).
    pub word_bigrams: BTreeMap<u64, u32>,
    /// Learned Korean Wernicke token trigram transition counts `hash(prev2, prev, cur) -> count`.
    pub word_trigrams: BTreeMap<u64, u32>,
    /// Total outgoing transition count observed per Korean `prev_u32` (including `0` for BOS).
    pub token_out_totals: BTreeMap<u32, u32>,
    /// Total syntax corpus occurrences observed per Korean `token_u32`.
    pub token_freq_u32: BTreeMap<u32, u32>,
    /// Total Korean syntax sentences observed by Wernicke fluency tables.
    pub syntax_sentences_seen: u32,
    /// v0.8 English Wernicke token bigram transition counts.
    pub en_word_bigrams: BTreeMap<u64, u32>,
    /// v0.8 English Wernicke token trigram transition counts.
    pub en_word_trigrams: BTreeMap<u64, u32>,
    /// v0.8 Total outgoing transition count observed per English `prev_u32`.
    pub en_token_out_totals: BTreeMap<u32, u32>,
    /// v0.8 Total syntax corpus occurrences observed per English `token_u32`.
    pub en_token_freq_u32: BTreeMap<u32, u32>,
    /// v0.8 Total English syntax sentences observed by Wernicke fluency tables.
    pub en_syntax_sentences_seen: u32,
    /// v0.8 Pure-integer bilingual Korean/English tokenizer & vocabulary explosion guard.
    pub tokenizer: BilingualTokenizer,
    /// v0.8 Sparse cross-lingual alignment partners (`src_hash -> top-(dst_hash, weight_q8)`).
    pub cross_lingual_links: BTreeMap<u64, Vec<(u64, u16)>>,
    /// v0.8 Cumulative parallel `(ko, en)` sentence pairs aligned on the 12-prime torus.
    pub parallel_pairs_seen: u64,
    /// v0.8.1 Per-document Korean token frequency (`token_u32 -> doc_count`, Ch24-capped) for integer IDF.
    pub ko_doc_freq: BTreeMap<u32, u32>,
    /// v0.8.1 Per-document English token frequency (`token_u32 -> doc_count`, Ch24-capped) for integer IDF.
    pub en_doc_freq: BTreeMap<u32, u32>,
    /// v0.8.1 Total Korean documents observed for integer IDF denominator (Ch24-capped).
    pub ko_total_docs: u32,
    /// v0.8.1 Total English documents observed for integer IDF denominator (Ch24-capped).
    pub en_total_docs: u32,
    /// v0.8.1 Real-time statistical owner speech style profile (endings, transitions, frequent words).
    pub owner_style: OwnerStyleProfile,
    /// Last focused concept hash for conversational continuity.
    pub last_topic_hash: u64,
    /// Total utterances processed.
    pub utterances_seen: u64,
    /// Skipped runtime O(1) reverse map `u32_id -> u64_hash` for fast large-vocab Wernicke lookups.
    #[serde(skip)]
    u32_to_hash: HashMap<u32, u64>,
}

impl PartialEq for LanguageChannel {
    fn eq(&self, other: &Self) -> bool {
        self.lexicon == other.lexicon
            && self.char_bigrams == other.char_bigrams
            && self.word_bigrams == other.word_bigrams
            && self.word_trigrams == other.word_trigrams
            && self.token_out_totals == other.token_out_totals
            && self.token_freq_u32 == other.token_freq_u32
            && self.syntax_sentences_seen == other.syntax_sentences_seen
            && self.en_word_bigrams == other.en_word_bigrams
            && self.en_word_trigrams == other.en_word_trigrams
            && self.en_token_out_totals == other.en_token_out_totals
            && self.en_token_freq_u32 == other.en_token_freq_u32
            && self.en_syntax_sentences_seen == other.en_syntax_sentences_seen
            && self.tokenizer == other.tokenizer
            && self.cross_lingual_links == other.cross_lingual_links
            && self.parallel_pairs_seen == other.parallel_pairs_seen
            && self.ko_doc_freq == other.ko_doc_freq
            && self.en_doc_freq == other.en_doc_freq
            && self.ko_total_docs == other.ko_total_docs
            && self.en_total_docs == other.en_total_docs
            && self.owner_style == other.owner_style
            && self.last_topic_hash == other.last_topic_hash
            && self.utterances_seen == other.utterances_seen
    }
}
impl Eq for LanguageChannel {}

impl LanguageChannel {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn vocab_size(&self) -> usize {
        self.lexicon.len()
    }

    /// Approximate heap memory footprint of the language lexicon & bilingual n-gram tables in bytes.
    pub fn approx_memory_bytes(&self) -> usize {
        let lex_bytes: usize = self
            .lexicon
            .values()
            .map(|e| std::mem::size_of::<LexemeEntry>() + e.text.capacity() + 32)
            .sum();
        let bg_bytes = self.char_bigrams.len() * 32;
        let syn_bytes = (self.word_bigrams.len()
            + self.word_trigrams.len()
            + self.en_word_bigrams.len()
            + self.en_word_trigrams.len())
            * 32
            + (self.token_out_totals.len()
                + self.token_freq_u32.len()
                + self.en_token_out_totals.len()
                + self.en_token_freq_u32.len())
                * 24;
        let cross_bytes: usize = self
            .cross_lingual_links
            .values()
            .map(|v| 40 + v.capacity() * std::mem::size_of::<(u64, u16)>())
            .sum();
        let idf_bytes = (self.ko_doc_freq.len() + self.en_doc_freq.len()) * 24;
        let rev_bytes = self.u32_to_hash.capacity() * 16;
        std::mem::size_of::<Self>()
            + lex_bytes
            + bg_bytes
            + syn_bytes
            + cross_bytes
            + idf_bytes
            + rev_bytes
            + self.tokenizer.approx_memory_bytes()
            + self.owner_style.approx_memory_bytes()
    }

    /// Rebuild runtime O(1) reverse map `u32_id -> u64_hash` (automatically invoked after load/prune).
    pub fn rebuild_u32_index(&mut self) {
        self.u32_to_hash.clear();
        self.u32_to_hash.reserve(self.lexicon.len());
        for &h in self.lexicon.keys() {
            self.u32_to_hash.insert(token_id_from_hash(h), h);
        }
    }

    /// Upsert a token into `self.lexicon` while strictly enforcing `self.tokenizer.max_vocab`.
    /// When the cap is reached, prunes low-frequency unconsolidated noise tokens first; if still full,
    /// returns the deterministic hash/coordinate via hash fallback without expanding `lexicon`.
    pub fn upsert_lexeme_bounded(
        &mut self,
        token: &str,
        lang: LangTag,
        fam_step: i16,
    ) -> (u64, TorusCoord, bool) {
        let h = Self::token_hash(token);
        if let Some(entry) = self.lexicon.get_mut(&h) {
            entry.count = entry.count.saturating_add(1);
            entry.familiarity = entry
                .familiarity
                .sat_add(Gear16::from_raw(fam_step))
                .clamp(Gear16::ZERO, Gear16::ONE);
            if entry.lang_tag != lang && entry.lang_tag != LangTag::Mixed {
                // Only promote to Mixed if the same surface token genuinely appears in both scripts/langs.
                if BilingualTokenizer::detect_token_lang(token) == LangTag::Mixed {
                    entry.lang_tag = LangTag::Mixed;
                }
            }
            let coord = entry.coord;
            self.u32_to_hash.entry(token_id_from_hash(h)).or_insert(h);
            return (h, coord, false);
        }

        let cap = self.tokenizer.max_vocab.clamp(16, MAX_VOCAB);
        if self.lexicon.len() >= cap {
            self.prune_low_frequency_vocab(cap);
        }
        if self.lexicon.len() >= cap {
            // Hard cap hit even after noise pruning -> deterministic hash fallback!
            self.tokenizer.hash_fallback_count =
                self.tokenizer.hash_fallback_count.saturating_add(1);
            return (h, TorusCoord::from_hash(h), true);
        }

        let coord = TorusCoord::from_hash(h);
        let tok_lang = match BilingualTokenizer::detect_token_lang(token) {
            LangTag::Mixed => lang,
            detected => detected,
        };
        self.lexicon.insert(
            h,
            LexemeEntry {
                hash: h,
                text: token.to_string(),
                coord,
                count: 1,
                familiarity: Gear16::from_raw(fam_step.max(40)),
                consolidated: false,
                lang_tag: tok_lang,
            },
        );
        self.u32_to_hash.insert(token_id_from_hash(h), h);
        (h, coord, true)
    }

    /// Prune unconsolidated singleton noise tokens so `self.lexicon.len() < cap`.
    pub fn prune_low_frequency_vocab(&mut self, cap: usize) -> usize {
        if self.lexicon.len() < cap {
            return 0;
        }
        let target_len = (cap * 7) / 8;
        let before = self.lexicon.len();
        let mut removed = 0usize;

        // Pass 1: drop unconsolidated `count <= 1` noise lexemes first.
        let mut to_remove: Vec<u64> = self
            .lexicon
            .iter()
            .filter(|(_, e)| !e.consolidated && e.count <= 1)
            .map(|(&h, _)| h)
            .collect();
        for h in to_remove.drain(..) {
            if self.lexicon.len() <= target_len {
                break;
            }
            if self.lexicon.remove(&h).is_some() {
                removed += 1;
            }
        }

        // Pass 2: if still at/over cap, drop lowest-count unconsolidated entries.
        if self.lexicon.len() >= cap {
            let mut candidates: Vec<(u32, u64)> = self
                .lexicon
                .iter()
                .filter(|(_, e)| !e.consolidated)
                .map(|(&h, e)| (e.count, h))
                .collect();
            candidates.sort_by_key(|&(c, h)| (c, h));
            for (_, h) in candidates {
                if self.lexicon.len() <= target_len {
                    break;
                }
                if self.lexicon.remove(&h).is_some() {
                    removed += 1;
                }
            }
        }

        if removed > 0 {
            self.tokenizer.pruned_vocab_count = self
                .tokenizer
                .pruned_vocab_count
                .saturating_add(removed as u64);
            self.rebuild_u32_index();
        }
        before.saturating_sub(self.lexicon.len())
    }

    /// Prune singleton noise entries from Wernicke n-gram tables whenever they exceed Ch24 bounds.
    pub fn prune_ngram_tables_ch24(&mut self) {
        if self.word_bigrams.len() > WERNICKE_MAX_NGRAM_ENTRIES {
            self.word_bigrams.retain(|_, &mut c| c >= 2);
        }
        if self.word_trigrams.len() > WERNICKE_MAX_NGRAM_ENTRIES {
            self.word_trigrams.retain(|_, &mut c| c >= 2);
        }
        if self.en_word_bigrams.len() > WERNICKE_MAX_NGRAM_ENTRIES {
            self.en_word_bigrams.retain(|_, &mut c| c >= 2);
        }
        if self.en_word_trigrams.len() > WERNICKE_MAX_NGRAM_ENTRIES {
            self.en_word_trigrams.retain(|_, &mut c| c >= 2);
        }
        if self.ko_doc_freq.len() > MAX_VOCAB {
            self.ko_doc_freq.retain(|_, &mut c| c >= 2);
        }
        if self.en_doc_freq.len() > MAX_VOCAB {
            self.en_doc_freq.retain(|_, &mut c| c >= 2);
        }
        self.tokenizer.prune_freq_cache();
    }

    /// Pure-integer Inverse Document Frequency (`0..=512` in Q8.8, zero floats) for `token_id` in `lang`:
    /// - Rare / core content words -> `256..=512`
    /// - High-frequency fillers & closed-class function words -> `32..=128`
    pub fn token_idf_q8(&self, token_id: u32, lang: LangTag) -> i32 {
        if token_id == WERNICKE_BOUNDARY_ID {
            return 0;
        }
        if lang == LangTag::Mixed {
            let ko_has = self.ko_total_docs > 0 || self.syntax_sentences_seen > 0;
            let en_has = self.en_total_docs > 0 || self.en_syntax_sentences_seen > 0;
            return match (ko_has, en_has) {
                (true, true) => {
                    let ko_s = self.token_idf_q8(token_id, LangTag::Ko);
                    let en_s = self.token_idf_q8(token_id, LangTag::En);
                    ko_s.min(en_s)
                }
                (true, false) => self.token_idf_q8(token_id, LangTag::Ko),
                (false, true) => self.token_idf_q8(token_id, LangTag::En),
                (false, false) => 320,
            };
        }

        let is_func = self
            .hash_for_u32(token_id)
            .and_then(|h| self.text_of(h))
            .is_some_and(BilingualTokenizer::is_function_word);

        let (total_docs, df) = match lang {
            LangTag::En => {
                if self.en_total_docs > 0 {
                    (
                        self.en_total_docs,
                        self.en_doc_freq.get(&token_id).copied().unwrap_or(0),
                    )
                } else {
                    (
                        self.en_syntax_sentences_seen,
                        self.en_token_freq_u32.get(&token_id).copied().unwrap_or(0),
                    )
                }
            }
            LangTag::Ko | LangTag::Mixed => {
                if self.ko_total_docs > 0 {
                    (
                        self.ko_total_docs,
                        self.ko_doc_freq.get(&token_id).copied().unwrap_or(0),
                    )
                } else {
                    (
                        self.syntax_sentences_seen,
                        self.token_freq_u32.get(&token_id).copied().unwrap_or(0),
                    )
                }
            }
        };

        if total_docs == 0 {
            return if is_func { 80 } else { 320 };
        }

        // Pure-integer normalized log2((N + 2) / (df + 1)) in Q8.8 scaled onto [0..=512].
        let num_x256 = ((total_docs as u64) + 2).saturating_mul(256);
        let ratio_x256 = (num_x256 / ((df as u64) + 1)).max(256);
        let log_ratio = crate::gear::ilog2_q8(ratio_x256).saturating_sub(2048).max(0);
        let log_max = crate::gear::ilog2_q8(num_x256).saturating_sub(2048).max(256);
        let mut idf = (((log_ratio as i64) * 512) / (log_max as i64)) as i32;

        // Statistical high-frequency filler damping: tokens appearing in an extreme fraction of
        // corpus sentences (>= 16.7%, or >= 8.3% on large >= 500-doc corpora like TED2020) are
        // damped cleanly into `32..=128` without any hardcoded filler list.
        let is_extreme_filler = (total_docs >= 20
            && (df as u64).saturating_mul(6) >= (total_docs as u64))
            || (total_docs >= 500 && (df as u64).saturating_mul(12) >= (total_docs as u64));
        if is_extreme_filler {
            idf = ((idf * 2) / 3).clamp(32, FILLER_IDF_CEILING_Q8);
        }

        if is_func {
            return (idf / 2).clamp(32, FILLER_IDF_CEILING_Q8);
        }
        idf.clamp(32, 512)
    }

    /// Convenience IDF query taking a 64-bit token hash.
    #[inline]
    pub fn token_hash_idf_q8(&self, hash: u64, lang: LangTag) -> i32 {
        if hash == 0 {
            return 0;
        }
        self.token_idf_q8(token_id_from_hash(hash), lang)
    }

    /// Check whether `token_hash` is a function word or high-frequency corpus filler (`idf <= 128`).
    #[inline]
    pub fn is_filler_or_function_hash(&self, hash: u64, lang: LangTag) -> bool {
        if hash == 0 {
            return true;
        }
        if self
            .text_of(hash)
            .is_some_and(BilingualTokenizer::is_function_word)
        {
            return true;
        }
        self.token_hash_idf_q8(hash, lang) <= FILLER_IDF_CEILING_Q8
    }

    /// Observe one owner dialogue utterance in real time:
    /// - Tokenizes with [`BilingualTokenizer`] (separating Korean endings like `해요/어요/요/야/하자`)
    /// - Upserts owner lexemes & Wernicke transitions
    /// - Updates [`Self::owner_style`] purely statistically (zero hardcoded style conversion rules).
    pub fn observe_owner_dialogue(
        &mut self,
        cortex: &mut PredictiveCortex,
        user_input: &str,
    ) -> Vec<u64> {
        let tokenized = self.tokenizer.tokenize(user_input, None);
        if tokenized.tokens.is_empty() {
            return Vec::new();
        }
        let lang = match tokenized.lang {
            LangTag::En => LangTag::En,
            LangTag::Ko | LangTag::Mixed => LangTag::Ko,
        };
        let mut hashes = Vec::with_capacity(tokenized.tokens.len());
        let mut u32_ids = Vec::with_capacity(tokenized.tokens.len());
        let mut prev_hash: Option<u64> = None;

        for tok in &tokenized.tokens {
            let (h, coord, _) = self.upsert_lexeme_bounded(tok, lang, 48);
            hashes.push(h);
            u32_ids.push(token_id_from_hash(h));
            if let Some(ph) = prev_hash {
                let p_coord = self
                    .lexicon
                    .get(&ph)
                    .map(|e| e.coord)
                    .unwrap_or_else(|| TorusCoord::from_hash(ph));
                cortex.synapses.update_weight(
                    LayerId::L2Concept,
                    ph,
                    h,
                    p_coord.diff(coord),
                    Gear16::from_raw(56),
                    true,
                );
            }
            prev_hash = Some(h);
        }

        // Only update Wernicke transitions & OwnerStyleProfile on multi-token utterances
        // so stray 1-word typos/exclamations never destabilize speech style.
        if u32_ids.len() >= 2 {
            self.observe_syntax_tokens_for_lang(&u32_ids, lang);
            self.owner_style.observe_owner_utterance(&u32_ids);
        }
        hashes
    }

    /// Deterministic non-zero 32-bit Wernicke token ID for a token string.
    #[inline]
    pub fn token_u32_id(token: &str) -> u32 {
        token_id_from_hash(Self::token_hash(token))
    }

    /// Packed 64-bit key for a Wernicke token bigram `(prev -> cur)`.
    #[inline]
    pub const fn word_bigram_key(prev: u32, cur: u32) -> u64 {
        ((prev as u64) << 32) | (cur as u64)
    }

    /// Deterministic 64-bit FNV-1a key for a Wernicke token trigram `(prev2, prev -> cur)`.
    pub fn word_trigram_key(prev2: u32, prev: u32, cur: u32) -> u64 {
        let mut bytes = [0u8; 12];
        bytes[0..4].copy_from_slice(&prev2.to_le_bytes());
        bytes[4..8].copy_from_slice(&prev.to_le_bytes());
        bytes[8..12].copy_from_slice(&cur.to_le_bytes());
        fnv1a_64(&bytes)
    }

    /// Record a sequence of 32-bit Wernicke token IDs into the Korean transition tables (v0.7 API).
    pub fn observe_syntax_tokens(&mut self, tokens: &[u32]) {
        self.observe_syntax_tokens_for_lang(tokens, LangTag::Ko);
    }

    /// Record a sequence of 32-bit Wernicke token IDs into language-separated (`Ko` or `En`)
    /// bigram, trigram, BOS, EOS transition tables and per-document IDF tables (Ch24-capped, zero floats).
    /// Concise sentences (`tokens.len() <= 12`, e.g. Tatoeba) receive priority (`2x`) syntactic transition
    /// reinforcement over verbose long subtitle sentences (`> 12` tokens).
    pub fn observe_syntax_tokens_for_lang(&mut self, tokens: &[u32], lang: LangTag) {
        if tokens.is_empty() {
            return;
        }
        let step_weight: u32 = if tokens.len() <= 12 { 2 } else { 1 };
        let (sentences_seen, bigrams, trigrams, out_totals, token_freq, doc_freq, total_docs) =
            match lang {
                LangTag::En => (
                    &mut self.en_syntax_sentences_seen,
                    &mut self.en_word_bigrams,
                    &mut self.en_word_trigrams,
                    &mut self.en_token_out_totals,
                    &mut self.en_token_freq_u32,
                    &mut self.en_doc_freq,
                    &mut self.en_total_docs,
                ),
                LangTag::Ko | LangTag::Mixed => (
                    &mut self.syntax_sentences_seen,
                    &mut self.word_bigrams,
                    &mut self.word_trigrams,
                    &mut self.token_out_totals,
                    &mut self.token_freq_u32,
                    &mut self.ko_doc_freq,
                    &mut self.ko_total_docs,
                ),
            };

        *sentences_seen = sentences_seen
            .saturating_add(1)
            .min(WERNICKE_NGRAM_COUNT_MAX);
        *total_docs = total_docs.saturating_add(1).min(IDF_DOC_COUNT_MAX);

        // Track unique tokens per sentence for exact integer document frequency (IDF).
        let mut seen_in_doc: Vec<u32> = Vec::with_capacity(tokens.len());

        let mut prev2 = WERNICKE_BOUNDARY_ID;
        let mut prev = WERNICKE_BOUNDARY_ID;
        for &tok in tokens {
            if tok == WERNICKE_BOUNDARY_ID {
                continue;
            }
            if !seen_in_doc.contains(&tok) {
                seen_in_doc.push(tok);
                if doc_freq.contains_key(&tok) || doc_freq.len() < MAX_VOCAB {
                    let df = doc_freq.entry(tok).or_insert(0);
                    *df = df.saturating_add(1).min(IDF_DOC_COUNT_MAX);
                }
            }
            let f = token_freq.entry(tok).or_insert(0);
            *f = f.saturating_add(1).min(WERNICKE_NGRAM_COUNT_MAX);

            let bg_k = Self::word_bigram_key(prev, tok);
            if bigrams.contains_key(&bg_k) || bigrams.len() < WERNICKE_MAX_NGRAM_ENTRIES {
                let bg = bigrams.entry(bg_k).or_insert(0);
                *bg = bg.saturating_add(step_weight).min(WERNICKE_NGRAM_COUNT_MAX);
            }

            let tg_k = Self::word_trigram_key(prev2, prev, tok);
            if trigrams.contains_key(&tg_k) || trigrams.len() < WERNICKE_MAX_NGRAM_ENTRIES {
                let tg = trigrams.entry(tg_k).or_insert(0);
                *tg = tg.saturating_add(step_weight).min(WERNICKE_NGRAM_COUNT_MAX);
            }

            let out_tot = out_totals.entry(prev).or_insert(0);
            *out_tot = out_tot
                .saturating_add(step_weight)
                .min(WERNICKE_NGRAM_COUNT_MAX);

            prev2 = prev;
            prev = tok;
        }

        // Record sentence-ending EOS transition `(prev2, prev -> EOS)`.
        if prev != WERNICKE_BOUNDARY_ID {
            let eos_bg_k = Self::word_bigram_key(prev, WERNICKE_BOUNDARY_ID);
            if bigrams.contains_key(&eos_bg_k) || bigrams.len() < WERNICKE_MAX_NGRAM_ENTRIES {
                let eos_bg = bigrams.entry(eos_bg_k).or_insert(0);
                *eos_bg = eos_bg
                    .saturating_add(step_weight)
                    .min(WERNICKE_NGRAM_COUNT_MAX);
            }

            let eos_tg_k = Self::word_trigram_key(prev2, prev, WERNICKE_BOUNDARY_ID);
            if trigrams.contains_key(&eos_tg_k) || trigrams.len() < WERNICKE_MAX_NGRAM_ENTRIES {
                let eos_tg = trigrams.entry(eos_tg_k).or_insert(0);
                *eos_tg = eos_tg
                    .saturating_add(step_weight)
                    .min(WERNICKE_NGRAM_COUNT_MAX);
            }

            let out_tot = out_totals.entry(prev).or_insert(0);
            *out_tot = out_tot
                .saturating_add(step_weight)
                .min(WERNICKE_NGRAM_COUNT_MAX);
        }
    }

    /// Ingest a Korean syntax-grounding sentence preserving space-separated particles,
    /// connectives, and verb endings as first-class vocabulary & Wernicke transition tokens.
    pub fn ingest_syntax_sentence(
        &mut self,
        cortex: &mut PredictiveCortex,
        sentence: &str,
    ) -> Vec<u64> {
        let tokens: Vec<String> = sentence
            .split(|c: char| c.is_whitespace() || is_delimiter(c))
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string())
            .collect();
        if tokens.is_empty() {
            return Vec::new();
        }
        self.utterances_seen = self.utterances_seen.saturating_add(1);

        let mut hashes = Vec::with_capacity(tokens.len());
        let mut u32_ids = Vec::with_capacity(tokens.len());
        let mut prev_hash: Option<u64> = None;
        let mut prev_content: Option<u64> = None;

        for tok in &tokens {
            let (h, coord, _) = self.upsert_lexeme_bounded(tok, LangTag::Ko, 48);
            let id32 = token_id_from_hash(h);
            hashes.push(h);
            u32_ids.push(id32);

            if let Some(ph) = prev_hash {
                let p_coord = self
                    .lexicon
                    .get(&ph)
                    .map(|e| e.coord)
                    .unwrap_or_else(|| TorusCoord::from_hash(ph));
                let delta = p_coord.diff(coord);
                cortex.synapses.update_weight(
                    LayerId::L2Concept,
                    ph,
                    h,
                    delta,
                    Gear16::from_raw(72),
                    true,
                );
                cortex.record_trace_step(LayerId::L2Concept, ph, h, delta, Gear16::HALF);
            }

            if !is_connector_word(tok) {
                if let Some(pc) = prev_content {
                    if pc != h {
                        let pc_coord = self
                            .lexicon
                            .get(&pc)
                            .map(|e| e.coord)
                            .unwrap_or_else(|| TorusCoord::from_hash(pc));
                        let delta = pc_coord.diff(coord);
                        cortex.synapses.update_weight(
                            LayerId::L3Relation,
                            pc,
                            h,
                            delta,
                            Gear16::from_raw(84),
                            true,
                        );
                        cortex.record_trace_step(LayerId::L3Relation, pc, h, delta, Gear16::ONE);
                    }
                }
                prev_content = Some(h);
            }

            let torus = MultiEpgTorus::encode_coord(coord, Gear16::ONE);
            cortex.step_closed_loop_ex(&torus, h, Some(h), None, false);
            prev_hash = Some(h);
        }

        self.observe_syntax_tokens_for_lang(&u32_ids, LangTag::Ko);
        let tag = format!("syntax:{}", tokens[0]);
        cortex.apply_delayed_reward(Gear16::from_raw(144), Gear16::ZERO, Some(&tag));
        hashes
    }

    /// Ingest a single Korean or English sentence using [`BilingualTokenizer`] (particle splitting /
    /// English normalization), updating language-separated Wernicke n-gram tables and L2/L3 synapses
    /// under strict `MAX_VOCAB` and `Ch24` bounds.
    pub fn ingest_bilingual_sentence(
        &mut self,
        cortex: &mut PredictiveCortex,
        sentence: &str,
        lang: LangTag,
    ) -> Vec<u64> {
        let tokenized = self.tokenizer.tokenize(sentence, Some(lang));
        if tokenized.tokens.is_empty() {
            return Vec::new();
        }
        self.utterances_seen = self.utterances_seen.saturating_add(1);

        let mut hashes = Vec::with_capacity(tokenized.tokens.len());
        let mut u32_ids = Vec::with_capacity(tokenized.tokens.len());
        let mut prev_hash: Option<u64> = None;
        let mut prev_content: Option<u64> = None;
        let mut sent_parts = Vec::with_capacity(tokenized.tokens.len());

        for tok in &tokenized.tokens {
            let (h, coord, _) = self.upsert_lexeme_bounded(tok, lang, 40);
            let id32 = token_id_from_hash(h);
            hashes.push(h);
            u32_ids.push(id32);

            if let Some(ph) = prev_hash {
                let p_coord = self
                    .lexicon
                    .get(&ph)
                    .map(|e| e.coord)
                    .unwrap_or_else(|| TorusCoord::from_hash(ph));
                let delta = p_coord.diff(coord);
                cortex.synapses.update_weight(
                    LayerId::L2Concept,
                    ph,
                    h,
                    delta,
                    Gear16::from_raw(56),
                    true,
                );
                cortex.record_trace_step(LayerId::L2Concept, ph, h, delta, Gear16::HALF);
            }

            if !BilingualTokenizer::is_function_word(tok) {
                sent_parts.push(MultiEpgTorus::encode_coord(coord, Gear16::from_raw(192)));
                if let Some(pc) = prev_content {
                    if pc != h {
                        let pc_coord = self
                            .lexicon
                            .get(&pc)
                            .map(|e| e.coord)
                            .unwrap_or_else(|| TorusCoord::from_hash(pc));
                        let delta = pc_coord.diff(coord);
                        cortex.synapses.update_weight(
                            LayerId::L3Relation,
                            pc,
                            h,
                            delta,
                            Gear16::from_raw(64),
                            true,
                        );
                        cortex.record_trace_step(LayerId::L3Relation, pc, h, delta, Gear16::HALF);
                    }
                }
                prev_content = Some(h);
            }

            prev_hash = Some(h);
        }

        // Single sentence-level closed-loop cortical update (fast O(1) per sentence for 20k+ streaming!).
        let sent_torus = if sent_parts.is_empty() {
            let first_c = self
                .lexicon
                .get(&hashes[0])
                .map(|e| e.coord)
                .unwrap_or_else(|| TorusCoord::from_hash(hashes[0]));
            MultiEpgTorus::encode_coord(first_c, Gear16::ONE)
        } else {
            MultiEpgTorus::bundle(&sent_parts)
        };
        let sent_key = fnv1a_64(&sent_torus.dominant_coord().phases);
        cortex.step_closed_loop_ex(&sent_torus, sent_key, Some(hashes[0]), None, false);

        self.observe_syntax_tokens_for_lang(&u32_ids, lang);
        let tag = format!("bi:{}:{}", lang.label(), tokenized.tokens[0]);
        cortex.apply_delayed_reward(Gear16::from_raw(112), Gear16::ZERO, Some(&tag));
        hashes
    }

    /// Encode a tokenized slice onto the 12-prime torus using each token's learned (potentially
    /// cross-lingually aligned!) [`LexemeEntry::coord`], weighting amplitudes by pure-integer IDF
    /// so core content words dominate over high-frequency fillers.
    pub fn encode_tokens_torus(&self, tokens: &[String]) -> MultiEpgTorus {
        if tokens.is_empty() {
            return MultiEpgTorus::zero();
        }
        let mut content_parts = Vec::with_capacity(tokens.len());
        let mut all_parts = Vec::with_capacity(tokens.len());
        for tok in tokens {
            let h = Self::token_hash(tok);
            let (coord, tok_lang) = self
                .lexicon
                .get(&h)
                .map(|e| (e.coord, e.lang_tag))
                .unwrap_or_else(|| {
                    (
                        TorusCoord::from_hash(h),
                        BilingualTokenizer::detect_token_lang(tok),
                    )
                });
            let idf = self.token_idf_q8(token_id_from_hash(h), tok_lang);
            let amp = (64 + (idf * 3) / 8).clamp(64, 256) as i16;
            let t = MultiEpgTorus::encode_coord(coord, Gear16::from_raw(amp));
            if !BilingualTokenizer::is_function_word(tok) && idf > FILLER_IDF_CEILING_Q8 {
                content_parts.push(t.clone());
            }
            all_parts.push(t);
        }
        if !content_parts.is_empty() {
            MultiEpgTorus::bundle(&content_parts)
        } else {
            MultiEpgTorus::bundle(&all_parts)
        }
    }

    /// Read-only semantic 12-prime torus encoding of raw text (tokenized with [`BilingualTokenizer`]).
    pub fn encode_text_torus(&self, text: &str, lang_hint: Option<LangTag>) -> MultiEpgTorus {
        let tok = self.tokenizer.tokenize_readonly(text, lang_hint);
        self.encode_tokens_torus(&tok.tokens)
    }

    /// Measure Q8.8 (`-256..=256`) cross-lingual 12-prime torus cosine similarity between a Korean
    /// sentence and an English sentence using their current learned semantic coordinates.
    pub fn cross_lingual_similarity_q8(&self, ko: &str, en: &str) -> i32 {
        let ko_t = self.encode_text_torus(ko, Some(LangTag::Ko));
        let en_t = self.encode_text_torus(en, Some(LangTag::En));
        ko_t.similarity_q8(&en_t).raw() as i32
    }

    /// Reinforce a bounded cross-lingual alignment link `src_hash -> dst_hash` (`weight_q8 <= 1024`).
    fn reinforce_cross_link(&mut self, src_hash: u64, dst_hash: u64, delta: u16) -> u16 {
        let list = self.cross_lingual_links.entry(src_hash).or_default();
        if let Some(entry) = list.iter_mut().find(|(h, _)| *h == dst_hash) {
            entry.1 = entry.1.saturating_add(delta).min(CROSS_LINGUAL_MAX_WEIGHT);
            let w = entry.1;
            list.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
            return w;
        }
        let w = delta.min(CROSS_LINGUAL_MAX_WEIGHT);
        if list.len() < CROSS_LINGUAL_MAX_PARTNERS {
            list.push((dst_hash, w));
            list.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
            return w;
        }
        if let Some(last) = list.last_mut() {
            if w > last.1 {
                *last = (dst_hash, w);
                list.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
                return w;
            }
        }
        0
    }

    /// Retrieve top cross-lingual aligned partner hashes `(partner_hash, weight_q8)` matching `target_lang`.
    pub fn cross_lingual_partners(&self, src_hash: u64, target_lang: LangTag) -> Vec<(u64, u16)> {
        let Some(links) = self.cross_lingual_links.get(&src_hash) else {
            return Vec::new();
        };
        links
            .iter()
            .copied()
            .filter(|&(dst_h, _)| {
                self.lexicon.get(&dst_h).is_some_and(|e| {
                    target_lang == LangTag::Mixed
                        || e.lang_tag == target_lang
                        || e.lang_tag == LangTag::Mixed
                })
            })
            .collect()
    }

    /// Cross-Lingual Torus Grounding (`ingest_parallel_pair`):
    /// 1. Learns Korean syntax transitions (`LangTag::Ko`) and English syntax transitions (`LangTag::En`)
    ///    in separated Wernicke n-gram tables using [`BilingualTokenizer`].
    /// 2. Computes the 12-prime **Shared Semantic Anchor** for the parallel `(ko, en)` pair and pulls
    ///    aligned Korean/English content coordinates together along shortest circular prime geodesics
    ///    while binding bidirectional `L3Relation` cross-lingual synapses with `PAM` reinforcement.
    pub fn ingest_parallel_pair(
        &mut self,
        cortex: &mut PredictiveCortex,
        ko: &str,
        en: &str,
    ) -> ParallelPairReport {
        let ko_tok = self.tokenizer.tokenize(ko, Some(LangTag::Ko));
        let en_tok = self.tokenizer.tokenize(en, Some(LangTag::En));
        if ko_tok.tokens.is_empty() || en_tok.tokens.is_empty() {
            return ParallelPairReport::default();
        }
        self.parallel_pairs_seen = self.parallel_pairs_seen.saturating_add(1);
        self.utterances_seen = self.utterances_seen.saturating_add(2);

        // 1. Register tokens in bounded lexicon & measure pre-alignment torus cosine similarity.
        let mut ko_hashes = Vec::with_capacity(ko_tok.tokens.len());
        let mut ko_u32 = Vec::with_capacity(ko_tok.tokens.len());
        let mut ko_content: Vec<u64> = Vec::new();
        for tok in &ko_tok.tokens {
            let (h, _, _) = self.upsert_lexeme_bounded(tok, LangTag::Ko, 40);
            ko_hashes.push(h);
            ko_u32.push(token_id_from_hash(h));
            if !BilingualTokenizer::is_function_word(tok) && !ko_content.contains(&h) {
                ko_content.push(h);
            }
        }

        let mut en_hashes = Vec::with_capacity(en_tok.tokens.len());
        let mut en_u32 = Vec::with_capacity(en_tok.tokens.len());
        let mut en_content: Vec<u64> = Vec::new();
        for tok in &en_tok.tokens {
            let (h, _, _) = self.upsert_lexeme_bounded(tok, LangTag::En, 40);
            en_hashes.push(h);
            en_u32.push(token_id_from_hash(h));
            if !BilingualTokenizer::is_function_word(tok) && !en_content.contains(&h) {
                en_content.push(h);
            }
        }

        let pre_ko_torus = self.encode_tokens_torus(&ko_tok.tokens);
        let pre_en_torus = self.encode_tokens_torus(&en_tok.tokens);
        let pre_similarity_q8 = pre_ko_torus.similarity_q8(&pre_en_torus).raw() as i32;

        // 2. Update language-separated Wernicke fluency tables + intra-lingual L2 transitions.
        self.observe_syntax_tokens_for_lang(&ko_u32, LangTag::Ko);
        self.observe_syntax_tokens_for_lang(&en_u32, LangTag::En);

        for win in ko_hashes.windows(2) {
            let c0 = self
                .lexicon
                .get(&win[0])
                .map(|e| e.coord)
                .unwrap_or_else(|| TorusCoord::from_hash(win[0]));
            let c1 = self
                .lexicon
                .get(&win[1])
                .map(|e| e.coord)
                .unwrap_or_else(|| TorusCoord::from_hash(win[1]));
            cortex.synapses.update_weight(
                LayerId::L2Concept,
                win[0],
                win[1],
                c0.diff(c1),
                Gear16::from_raw(56),
                true,
            );
        }
        for win in en_hashes.windows(2) {
            let c0 = self
                .lexicon
                .get(&win[0])
                .map(|e| e.coord)
                .unwrap_or_else(|| TorusCoord::from_hash(win[0]));
            let c1 = self
                .lexicon
                .get(&win[1])
                .map(|e| e.coord)
                .unwrap_or_else(|| TorusCoord::from_hash(win[1]));
            cortex.synapses.update_weight(
                LayerId::L2Concept,
                win[0],
                win[1],
                c0.diff(c1),
                Gear16::from_raw(56),
                true,
            );
        }

        // 3. Cross-Lingual Shared Semantic Anchor alignment + L3Relation PAM binding.
        //    v0.8.1: Filter & prioritize by pure-integer IDF (`token_idf_q8`) so high-frequency
        //    fillers never pollute `cross_lingual_links` or pull content torus coordinates off-topic!
        let is_concise_pair = ko_tok.tokens.len() <= 12 && en_tok.tokens.len() <= 12;
        let idf_gate_ko = if self.ko_total_docs >= 16 {
            CROSS_LINK_MIN_IDF_Q8
        } else {
            FILLER_IDF_CEILING_Q8
        };
        let idf_gate_en = if self.en_total_docs >= 16 {
            CROSS_LINK_MIN_IDF_Q8
        } else {
            FILLER_IDF_CEILING_Q8
        };

        let mut ko_ranked: Vec<(u64, i32, usize)> = ko_content
            .iter()
            .enumerate()
            .map(|(pos, &h)| (h, self.token_hash_idf_q8(h, LangTag::Ko), pos))
            .filter(|&(_, idf, _)| idf >= idf_gate_ko)
            .collect();
        if ko_ranked.is_empty() {
            ko_ranked = ko_content
                .iter()
                .enumerate()
                .map(|(pos, &h)| (h, self.token_hash_idf_q8(h, LangTag::Ko), pos))
                .collect();
        }
        ko_ranked.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.2.cmp(&b.2)));
        ko_ranked.truncate(5);
        ko_ranked.sort_by_key(|&(_, _, pos)| pos);

        let mut en_ranked: Vec<(u64, i32, usize)> = en_content
            .iter()
            .enumerate()
            .map(|(pos, &h)| (h, self.token_hash_idf_q8(h, LangTag::En), pos))
            .filter(|&(_, idf, _)| idf >= idf_gate_en)
            .collect();
        if en_ranked.is_empty() {
            en_ranked = en_content
                .iter()
                .enumerate()
                .map(|(pos, &h)| (h, self.token_hash_idf_q8(h, LangTag::En), pos))
                .collect();
        }
        en_ranked.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.2.cmp(&b.2)));
        en_ranked.truncate(5);
        en_ranked.sort_by_key(|&(_, _, pos)| pos);

        let kc_vec: Vec<(u64, i32)> = if ko_ranked.is_empty() {
            ko_hashes
                .iter()
                .take(3)
                .map(|&h| (h, self.token_hash_idf_q8(h, LangTag::Ko)))
                .collect()
        } else {
            ko_ranked.iter().map(|&(h, idf, _)| (h, idf)).collect()
        };
        let ec_vec: Vec<(u64, i32)> = if en_ranked.is_empty() {
            en_hashes
                .iter()
                .take(3)
                .map(|&h| (h, self.token_hash_idf_q8(h, LangTag::En)))
                .collect()
        } else {
            en_ranked.iter().map(|&(h, idf, _)| (h, idf)).collect()
        };

        let mut aligned_links = 0usize;
        let mut pull_updates: Vec<(u64, TorusCoord, i32)> = Vec::new();
        let kc_len = kc_vec.len().max(1);
        let ec_len = ec_vec.len().max(1);

        // First strengthen IDF-weighted co-occurrence links across core content pairs
        // (concise Tatoeba-style pairs get stronger precision than verbose subtitle lines).
        for (ki, &(kh, k_idf)) in kc_vec.iter().enumerate() {
            let expected_ei = (ki * ec_len) / kc_len;
            let mut best_partner: Option<(u64, u16)> = None;
            for (ei, &(eh, e_idf)) in ec_vec.iter().enumerate() {
                let pos_dist = expected_ei.abs_diff(ei);
                let base_delta: i32 = if pos_dist == 0 {
                    48
                } else if pos_dist == 1 {
                    28
                } else {
                    14
                };
                let idf_scale = ((k_idf + e_idf) / 2).clamp(128, 512);
                let concise_mult = if is_concise_pair { 4 } else { 2 };
                let delta = ((base_delta * idf_scale * concise_mult) / (256 * 3)).clamp(8, 128) as u16;
                let w = self.reinforce_cross_link(kh, eh, delta);
                self.reinforce_cross_link(eh, kh, delta);
                if best_partner.is_none_or(|(_, bw)| w > bw) {
                    best_partner = Some((eh, w));
                }
            }

            if let Some((best_eh, best_w)) = best_partner {
                let k_coord = self
                    .lexicon
                    .get(&kh)
                    .map(|e| e.coord)
                    .unwrap_or_else(|| TorusCoord::from_hash(kh));
                let e_coord = self
                    .lexicon
                    .get(&best_eh)
                    .map(|e| e.coord)
                    .unwrap_or_else(|| TorusCoord::from_hash(best_eh));

                // Shared Semantic Anchor = exact 12-prime circular midpoint between paired concepts.
                let pair_anchor = shared_semantic_anchor(k_coord, e_coord);
                // Stronger geodesic pull as co-occurrence confidence grows, softly damped once
                // already entrenched (`count > 24`) to prevent noisy long-subtitle drift!
                let k_cnt = self.lexicon.get(&kh).map(|e| e.count).unwrap_or(1);
                let e_cnt = self.lexicon.get(&best_eh).map(|e| e.count).unwrap_or(1);
                let base_pull = if best_w >= 96 {
                    4
                } else if best_w >= 48 {
                    3
                } else {
                    2
                };
                let k_pull = if k_cnt > 24 && best_w < 192 { 1 } else { base_pull };
                let e_pull = if e_cnt > 24 && best_w < 192 { 1 } else { base_pull };
                pull_updates.push((kh, pair_anchor, k_pull));
                pull_updates.push((best_eh, pair_anchor, e_pull));

                // Bidirectional L3Relation cross-lingual synapse + PAM trace binding!
                let d_ke = k_coord.diff(e_coord);
                let d_ek = e_coord.diff(k_coord);
                cortex.synapses.update_weight(
                    LayerId::L3Relation,
                    kh,
                    best_eh,
                    d_ke,
                    Gear16::from_raw(84),
                    true,
                );
                cortex.synapses.update_weight(
                    LayerId::L3Relation,
                    best_eh,
                    kh,
                    d_ek,
                    Gear16::from_raw(84),
                    true,
                );
                cortex.record_trace_step(LayerId::L3Relation, kh, best_eh, d_ke, Gear16::ONE);
                cortex.record_trace_step(LayerId::L3Relation, best_eh, kh, d_ek, Gear16::ONE);
                aligned_links += 1;
            }
        }

        // Apply geodesic pulls symmetrically onto `self.lexicon` coordinates.
        for (h, target_anchor, pull_num) in pull_updates {
            if let Some(entry) = self.lexicon.get_mut(&h) {
                entry.coord = step_coord_toward(entry.coord, target_anchor, pull_num, 4);
            }
        }

        // Compute post-alignment shared sentence anchor torus & reinforce cortical attractor.
        let post_ko_torus = self.encode_tokens_torus(&ko_tok.tokens);
        let post_en_torus = self.encode_tokens_torus(&en_tok.tokens);
        let post_similarity_q8 = post_ko_torus.similarity_q8(&post_en_torus).raw() as i32;
        let anchor_torus = MultiEpgTorus::bundle(&[post_ko_torus, post_en_torus]);
        let anchor_coord = anchor_torus.dominant_coord();
        let anchor_key = fnv1a_64(&anchor_coord.phases);

        // Bind sentence-level role-filler anchor for both languages onto the same torus key.
        let ko_sent_key = fnv1a_64(ko.as_bytes());
        let en_sent_key = fnv1a_64(en.as_bytes());
        let bind_delta = [0i16; NUM_PRIMES];
        cortex.synapses.update_weight(
            LayerId::L3Relation,
            ko_sent_key,
            anchor_key,
            bind_delta,
            Gear16::from_raw(96),
            true,
        );
        cortex.synapses.update_weight(
            LayerId::L3Relation,
            en_sent_key,
            anchor_key,
            bind_delta,
            Gear16::from_raw(96),
            true,
        );

        cortex.step_closed_loop_ex(&anchor_torus, anchor_key, Some(anchor_key), None, false);
        let pam_raw = (128 + (post_similarity_q8.max(0) / 3)).clamp(128, 224) as i16;
        cortex.apply_delayed_reward(Gear16::from_raw(pam_raw), Gear16::ZERO, Some("xling_pair"));

        ParallelPairReport {
            ko_tokens: ko_tok.tokens.len(),
            en_tokens: en_tok.tokens.len(),
            aligned_links,
            pre_similarity_q8,
            post_similarity_q8,
            anchor_coord,
        }
    }

    /// Pure-integer Q8.8 (`0..=256`) local transition fluency score for Korean `(prev2, prev -> next)`.
    pub fn score_transition_q8(&self, prev2: u32, prev: u32, next: u32) -> i32 {
        self.score_transition_q8_for_lang(prev2, prev, next, LangTag::Ko)
    }

    /// Language-aware Q8.8 (`0..=256`) local transition fluency score for `(prev2, prev -> next)`.
    pub fn score_transition_q8_for_lang(
        &self,
        prev2: u32,
        prev: u32,
        next: u32,
        lang: LangTag,
    ) -> i32 {
        if prev != WERNICKE_BOUNDARY_ID && prev == next {
            // Immediate identical-token repetition (e.g. "달 달" / "water water") is maximally surprising.
            return 0;
        }
        if lang == LangTag::Mixed {
            let ko_s = self.score_transition_q8_for_lang(prev2, prev, next, LangTag::Ko);
            let en_s = self.score_transition_q8_for_lang(prev2, prev, next, LangTag::En);
            return ko_s.max(en_s);
        }
        let (bigrams, trigrams, out_totals) = match lang {
            LangTag::En => (
                &self.en_word_bigrams,
                &self.en_word_trigrams,
                &self.en_token_out_totals,
            ),
            LangTag::Ko | LangTag::Mixed => (
                &self.word_bigrams,
                &self.word_trigrams,
                &self.token_out_totals,
            ),
        };
        let bg = bigrams
            .get(&Self::word_bigram_key(prev, next))
            .copied()
            .unwrap_or(0);
        let tg = trigrams
            .get(&Self::word_trigram_key(prev2, prev, next))
            .copied()
            .unwrap_or(0);
        let out_tot = out_totals.get(&prev).copied().unwrap_or(0);

        let bg_score = if bg > 0 && out_tot > 0 {
            let cond = (((bg as i64) * 256) / (out_tot as i64)).min(256) as i32;
            let support = (120 + (bg.min(8) as i32) * 10).min(200);
            ((support * 2 + cond) / 3).clamp(104, 212)
        } else {
            0
        };

        let tg_bonus = if tg > 0 {
            (40 + (tg.min(6) as i32) * 4).min(64)
        } else {
            0
        };

        (bg_score + tg_bonus).clamp(0, 256)
    }

    /// Pure-integer Wernicke Syntactic Fluency Scorer (`0..=256` in Q8.8) for Korean (v0.7 API).
    pub fn score_syntactic_fluency_q8(&self, tokens: &[u32]) -> i32 {
        self.score_syntactic_fluency_q8_for_lang(tokens, LangTag::Ko)
    }

    /// Language-aware Pure-Integer Wernicke Syntactic Fluency Scorer (`0..=256` in Q8.8).
    pub fn score_syntactic_fluency_q8_for_lang(&self, tokens: &[u32], lang: LangTag) -> i32 {
        let has_data = match lang {
            LangTag::Ko => !self.word_bigrams.is_empty(),
            LangTag::En => !self.en_word_bigrams.is_empty(),
            LangTag::Mixed => !self.word_bigrams.is_empty() || !self.en_word_bigrams.is_empty(),
        };
        if tokens.is_empty() || !has_data {
            return 0;
        }
        let mut weighted_sum: i64 = 0;
        let mut weight_total: i64 = 0;
        let mut consecutive_dups: i32 = 0;
        let mut total_repeats: i32 = 0;
        let mut attested_internal: usize = 0;
        let mut prev2 = WERNICKE_BOUNDARY_ID;
        let mut prev = WERNICKE_BOUNDARY_ID;

        for (idx, &tok) in tokens.iter().enumerate() {
            if idx > 0 && tok == prev {
                consecutive_dups += 1;
            }
            if idx > 1 && tokens[..idx].contains(&tok) {
                total_repeats += 1;
            }
            let step_q8 = self.score_transition_q8_for_lang(prev2, prev, tok, lang);
            let w: i64 = if idx == 0 { 1 } else { 2 };
            if idx > 0 && step_q8 > 0 {
                attested_internal += 1;
            }
            weighted_sum += (step_q8 as i64) * w;
            weight_total += w;
            prev2 = prev;
            prev = tok;
        }

        // Evaluate natural sentence ending `(prev2, prev -> EOS)` (weight 2).
        let eos_q8 = self.score_transition_q8_for_lang(prev2, prev, WERNICKE_BOUNDARY_ID, lang);
        weighted_sum += (eos_q8 as i64) * 2;
        weight_total += 2;

        let mut score = if weight_total > 0 {
            (weighted_sum / weight_total) as i32
        } else {
            0
        };

        // Repetition penalties driven by local predictability anomalies.
        score -= consecutive_dups * 72;
        score -= (total_repeats.saturating_sub(1)) * 20;

        // If a multi-token sequence has zero corpus-attested internal transitions and zero
        // sentence-final EOS attestation (flat ungrammatical noun list), cap fluency cleanly.
        if tokens.len() >= 3 && attested_internal == 0 && eos_q8 == 0 {
            score = score.min(36);
        }

        score.clamp(0, 256)
    }

    /// Convenience adapter evaluating Korean Wernicke syntactic fluency on 64-bit token hashes.
    pub fn score_syntactic_fluency_hashes_q8(&self, token_hashes: &[u64]) -> i32 {
        self.score_syntactic_fluency_hashes_q8_for_lang(token_hashes, LangTag::Ko)
    }

    /// Convenience adapter evaluating language-specific Wernicke syntactic fluency on 64-bit token hashes.
    pub fn score_syntactic_fluency_hashes_q8_for_lang(
        &self,
        token_hashes: &[u64],
        lang: LangTag,
    ) -> i32 {
        let ids: Vec<u32> = token_hashes
            .iter()
            .filter(|&&h| h != 0)
            .map(|&h| token_id_from_hash(h))
            .collect();
        self.score_syntactic_fluency_q8_for_lang(&ids, lang)
    }

    /// Check whether `token_hash` has been observed closing a Korean sentence (`token -> EOS`).
    pub fn is_corpus_eos_token(&self, token_hash: u64) -> bool {
        self.is_corpus_eos_token_for_lang(token_hash, LangTag::Ko)
    }

    /// Check whether `token_hash` has been observed closing a sentence in `lang` (`token -> EOS`).
    pub fn is_corpus_eos_token_for_lang(&self, token_hash: u64, lang: LangTag) -> bool {
        if token_hash == 0 {
            return false;
        }
        let id = token_id_from_hash(token_hash);
        let key = Self::word_bigram_key(id, WERNICKE_BOUNDARY_ID);
        match lang {
            LangTag::Ko => self.word_bigrams.get(&key).copied().unwrap_or(0) > 0,
            LangTag::En => self.en_word_bigrams.get(&key).copied().unwrap_or(0) > 0,
            LangTag::Mixed => {
                self.word_bigrams.get(&key).copied().unwrap_or(0) > 0
                    || self.en_word_bigrams.get(&key).copied().unwrap_or(0) > 0
            }
        }
    }

    /// Check whether Wernicke has learned any syntax prior for `lang` at `(prev, next)`.
    pub fn has_syntax_prior_for_lang(&self, prev: u32, next: u32, lang: LangTag) -> bool {
        let (out_totals, token_freq) = match lang {
            LangTag::En => (&self.en_token_out_totals, &self.en_token_freq_u32),
            LangTag::Ko | LangTag::Mixed => (&self.token_out_totals, &self.token_freq_u32),
        };
        let p1_has = prev != WERNICKE_BOUNDARY_ID && out_totals.get(&prev).copied().unwrap_or(0) > 0;
        let bos_has = prev == WERNICKE_BOUNDARY_ID
            && next != WERNICKE_BOUNDARY_ID
            && token_freq.get(&next).copied().unwrap_or(0) > 0;
        p1_has || bos_has
    }

    /// Check whether Wernicke has learned any n-gram transitions for `lang`.
    pub fn has_syntax_tables_for_lang(&self, lang: LangTag) -> bool {
        match lang {
            LangTag::Ko => !self.word_bigrams.is_empty(),
            LangTag::En => !self.en_word_bigrams.is_empty(),
            LangTag::Mixed => !self.word_bigrams.is_empty() || !self.en_word_bigrams.is_empty(),
        }
    }

    /// Resolve a 32-bit Wernicke token ID back to its 64-bit lexicon hash (O(1) via reverse cache).
    pub fn hash_for_u32(&self, id: u32) -> Option<u64> {
        if id == WERNICKE_BOUNDARY_ID {
            return Some(0);
        }
        if let Some(&h) = self.u32_to_hash.get(&id) {
            if self.lexicon.contains_key(&h) {
                return Some(h);
            }
        }
        self.lexicon
            .keys()
            .copied()
            .find(|&h| token_id_from_hash(h) == id)
    }

    /// Return Korean corpus-learned next-token continuations leaving `(prev2, prev)`.
    pub fn predicted_continuations(&self, prev2: u32, prev: u32) -> Vec<(u64, i32)> {
        self.predicted_continuations_for_lang(prev2, prev, LangTag::Ko)
    }

    /// Return language-specific corpus-learned next-token continuations `(next_hash, score_q8)`
    /// leaving `(prev2, prev)`, sorted by descending Wernicke fluency score.
    pub fn predicted_continuations_for_lang(
        &self,
        prev2: u32,
        prev: u32,
        lang: LangTag,
    ) -> Vec<(u64, i32)> {
        let bigrams = match lang {
            LangTag::En => &self.en_word_bigrams,
            LangTag::Ko | LangTag::Mixed => &self.word_bigrams,
        };
        let lo = (prev as u64) << 32;
        let hi = lo | 0xFFFF_FFFF;
        let mut out = Vec::new();
        for (&k, &cnt) in bigrams.range(lo..=hi) {
            if cnt == 0 {
                continue;
            }
            let next_id = (k & 0xFFFF_FFFF) as u32;
            let score = self.score_transition_q8_for_lang(prev2, prev, next_id, lang);
            if score > 0 {
                if let Some(h) = self.hash_for_u32(next_id) {
                    out.push((h, score));
                }
            }
        }
        out.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
        out
    }

    /// Extract grounded lexicon token hashes matching raw, tokenizer-split, or particle-stripped
    /// forms of `text` (supports both attached Korean and inflected English queries).
    pub fn extract_matching_lexemes(&self, text: &str) -> Vec<u64> {
        let mut out = Vec::new();
        // 1. Check BilingualTokenizer split/normalized tokens first (handles "운동량은" -> "운동량", "apples" -> "apple").
        let tok_res = self.tokenizer.tokenize_readonly(text, None);
        for t in &tok_res.tokens {
            let h = Self::token_hash(t);
            if self.lexicon.contains_key(&h) && !out.contains(&h) {
                out.push(h);
            }
        }
        // 2. Also check raw whitespace-delimited tokens & 1-2 char surface cuts (preserves v0.7 behavior e.g. "달의" -> "달").
        for raw in text.split(|c: char| c.is_whitespace() || is_delimiter(c)) {
            let trimmed = raw.trim();
            if trimmed.is_empty() {
                continue;
            }
            let h_raw = Self::token_hash(trimmed);
            if self.lexicon.contains_key(&h_raw) && !out.contains(&h_raw) {
                out.push(h_raw);
                continue;
            }
            let norm = normalize_korean_particle(trimmed);
            let h_norm = Self::token_hash(&norm);
            if self.lexicon.contains_key(&h_norm) && !out.contains(&h_norm) {
                out.push(h_norm);
                continue;
            }
            let chars: Vec<char> = trimmed.chars().collect();
            for cut in [2usize, 1usize] {
                if chars.len() > cut {
                    let stem: String = chars[..chars.len() - cut].iter().collect();
                    let h_stem = Self::token_hash(&stem);
                    if self.lexicon.contains_key(&h_stem) && !out.contains(&h_stem) {
                        out.push(h_stem);
                        break;
                    }
                }
            }
        }
        out
    }

    /// Verify all bilingual Wernicke transition counters, vocabulary cap, cross-lingual weights,
    /// and tokenizer state remain within strict Ch24 saturation bounds.
    pub fn verify_ch24(&self) -> bool {
        self.lexicon.len() <= self.tokenizer.max_vocab.clamp(16, MAX_VOCAB)
            && self.tokenizer.verify_ch24()
            && self.syntax_sentences_seen <= WERNICKE_NGRAM_COUNT_MAX
            && self.en_syntax_sentences_seen <= WERNICKE_NGRAM_COUNT_MAX
            && self
                .word_bigrams
                .values()
                .all(|&c| c <= WERNICKE_NGRAM_COUNT_MAX)
            && self
                .word_trigrams
                .values()
                .all(|&c| c <= WERNICKE_NGRAM_COUNT_MAX)
            && self
                .token_out_totals
                .values()
                .all(|&c| c <= WERNICKE_NGRAM_COUNT_MAX)
            && self
                .token_freq_u32
                .values()
                .all(|&c| c <= WERNICKE_NGRAM_COUNT_MAX)
            && self
                .en_word_bigrams
                .values()
                .all(|&c| c <= WERNICKE_NGRAM_COUNT_MAX)
            && self
                .en_word_trigrams
                .values()
                .all(|&c| c <= WERNICKE_NGRAM_COUNT_MAX)
            && self
                .en_token_out_totals
                .values()
                .all(|&c| c <= WERNICKE_NGRAM_COUNT_MAX)
            && self
                .en_token_freq_u32
                .values()
                .all(|&c| c <= WERNICKE_NGRAM_COUNT_MAX)
            && self
                .cross_lingual_links
                .values()
                .all(|v| v.len() <= CROSS_LINGUAL_MAX_PARTNERS && v.iter().all(|&(_, w)| w <= CROSS_LINGUAL_MAX_WEIGHT))
            && self.ko_total_docs <= IDF_DOC_COUNT_MAX
            && self.en_total_docs <= IDF_DOC_COUNT_MAX
            && self.ko_doc_freq.len() <= MAX_VOCAB
            && self.en_doc_freq.len() <= MAX_VOCAB
            && self.ko_doc_freq.values().all(|&c| c <= IDF_DOC_COUNT_MAX)
            && self.en_doc_freq.values().all(|&c| c <= IDF_DOC_COUNT_MAX)
            && self.owner_style.verify_ch24()
    }

    /// Read-only next-token prediction error (integer surprise / log2-perplexity proxy in Q8.8)
    /// over a text chunk without mutating cortical weights.
    ///
    /// Lower is better:
    /// - Exact top-1 L2/L3 prediction match -> `32` (`0.125 bits`)
    /// - Match inside top-3 outgoing edges  -> `192` (`0.75 bits`)
    /// - Known target token, weak link      -> `448` (`1.75 bits`)
    /// - Unseen out-of-vocabulary token     -> `768 + ilog2_q8(vocab + 2) / 2`
    pub fn evaluate_text_error_q8(&self, cortex: &PredictiveCortex, chunk: &str) -> i32 {
        let tokens = fast_tokenize_chunk(chunk);
        if tokens.is_empty() {
            return 0;
        }
        let vocab_penalty = crate::gear::ilog2_q8((self.lexicon.len() as u64) + 2) / 2;
        let mut err_sum: i64 = 0;
        let mut count: i64 = 0;
        let mut prev_h: Option<u64> = None;

        for tok in &tokens {
            let h = Self::token_hash(tok);
            let known = self.lexicon.contains_key(&h);
            let step_err: i64 = if let Some(ph) = prev_h {
                let l2_outs = cortex.synapses.outgoing_sorted(LayerId::L2Concept, ph);
                let l3_outs = cortex.synapses.outgoing_sorted(LayerId::L3Relation, ph);
                let rank_l2 = l2_outs.iter().position(|e| e.dst_key == h);
                let rank_l3 = l3_outs.iter().position(|e| e.dst_key == h);
                let best_rank = match (rank_l2, rank_l3) {
                    (Some(a), Some(b)) => Some(a.min(b)),
                    (Some(a), None) => Some(a),
                    (None, Some(b)) => Some(b),
                    (None, None) => None,
                };
                match best_rank {
                    Some(0) => 32,
                    Some(1) => 128,
                    Some(2) => 224,
                    Some(_) => 352,
                    None if known => 512,
                    None => 768 + vocab_penalty as i64,
                }
            } else if known {
                256
            } else {
                640 + vocab_penalty as i64
            };
            err_sum += step_err;
            count += 1;
            prev_h = Some(h);
        }

        if count > 0 {
            (err_sum / count).min(i32::MAX as i64) as i32
        } else {
            0
        }
    }

    /// High-throughput streaming chunk ingestion for corpus distillation:
    /// updates L2/L3 synapses locally, feeds the 64-step `EligibilityTrace`, and queues
    /// salient episodes for periodic automatic `sleep_consolidate()`.
    pub fn ingest_chunk(&mut self, cortex: &mut PredictiveCortex, chunk: &str) -> (usize, i32) {
        let tokens = fast_tokenize_chunk(chunk);
        if tokens.is_empty() {
            return (0, 0);
        }
        self.utterances_seen = self.utterances_seen.saturating_add(1);
        let pre_err = self.evaluate_text_error_q8(cortex, chunk);

        let mut prev_hash: Option<u64> = None;
        let mut prev_content: Option<u64> = None;
        let mut pred_hits: u32 = 0;

        for tok in &tokens {
            let tok_lang = BilingualTokenizer::detect_token_lang(tok);
            let (h, coord, _) = self.upsert_lexeme_bounded(tok, tok_lang, 40);

            if let Some(ph) = prev_hash {
                if cortex
                    .synapses
                    .best_target(LayerId::L2Concept, ph)
                    .is_some_and(|e| e.dst_key == h)
                {
                    pred_hits += 1;
                }
                let delta = TorusCoord::from_hash(ph).diff(coord);
                cortex.synapses.update_weight(
                    LayerId::L2Concept,
                    ph,
                    h,
                    delta,
                    Gear16::from_raw(64),
                    true,
                );
                cortex.record_trace_step(LayerId::L2Concept, ph, h, delta, Gear16::HALF);
            }

            if !is_connector_word(tok) {
                if let Some(pc) = prev_content {
                    if pc != h {
                        let delta = TorusCoord::from_hash(pc).diff(coord);
                        cortex.synapses.update_weight(
                            LayerId::L3Relation,
                            pc,
                            h,
                            delta,
                            Gear16::from_raw(72),
                            true,
                        );
                        cortex.record_trace_step(LayerId::L3Relation, pc, h, delta, Gear16::ONE);
                    }
                }
                prev_content = Some(h);
            }

            let torus = MultiEpgTorus::encode_coord(coord, Gear16::ONE);
            cortex.step_closed_loop_ex(&torus, h, Some(h), None, false);
            prev_hash = Some(h);
        }

        let u32_ids: Vec<u32> = tokens.iter().map(|t| Self::token_u32_id(t)).collect();
        self.observe_syntax_tokens(&u32_ids);

        // Apply chunk-level local PAM proportional to prediction matches & content richness.
        let pam_raw = if pred_hits > 0 {
            (96 + (pred_hits.min(8) as i16) * 18).min(240)
        } else if tokens.len() >= 3 {
            88
        } else {
            40
        };
        let tag = format!("ingest:{}", tokens[0]);
        cortex.apply_delayed_reward(Gear16::from_raw(pam_raw), Gear16::ZERO, Some(&tag));

        (tokens.len(), pre_err)
    }

    /// Canonical normalized token hash (lowercase UTF-8).
    pub fn token_hash(token: &str) -> u64 {
        fnv1a_64(token.to_lowercase().as_bytes())
    }

    /// Lookup a lexeme by text.
    pub fn lookup(&self, token: &str) -> Option<&LexemeEntry> {
        self.lexicon.get(&Self::token_hash(token))
    }

    /// Lookup a lexeme text by hash.
    pub fn text_of(&self, hash: u64) -> Option<&str> {
        self.lexicon.get(&hash).map(|e| e.text.as_str())
    }

    /// Segment a raw UTF-8 stream into tokens via whitespace/punctuation plus unsupervised
    /// character-bigram surprise peaks (next-symbol prediction error in L1).
    pub fn discover_tokens(&mut self, cortex: &mut PredictiveCortex, input: &str) -> (Vec<String>, i32) {
        let mut tokens = Vec::new();
        let mut current = String::new();
        let mut prev_ch: Option<char> = None;
        let mut error_sum: i64 = 0;
        let mut steps: i64 = 0;

        for ch in input.chars() {
            if ch.is_whitespace() || is_delimiter(ch) {
                if !current.is_empty() {
                    tokens.push(std::mem::take(&mut current));
                }
                prev_ch = None;
                continue;
            }

            let ch_hash = char_hash(ch);
            let ch_torus = MultiEpgTorus::encode_coord(TorusCoord::from_hash(ch_hash), Gear16::HALF);
            let tick_out = cortex.step_closed_loop(&ch_torus, ch_hash, None, None);
            error_sum += tick_out.layer_errors[0] as i64;
            steps += 1;

            if let Some(p) = prev_ch {
                let bg_key = bigram_key(p, ch);
                let seen = self.char_bigrams.get(&bg_key).copied().unwrap_or(0);
                // If an unbroken run is long and a sharp surprise occurs on a script change
                // (e.g. Hangul <-> ASCII/Digit), split cleanly as a discovered boundary.
                let script_switch = char_script_class(p) != char_script_class(ch);
                if script_switch && seen == 0 && current.chars().count() >= 2 {
                    tokens.push(std::mem::take(&mut current));
                }
                let entry = self.char_bigrams.entry(bg_key).or_insert(0);
                *entry = entry.saturating_add(1);
            }

            current.push(ch);
            prev_ch = Some(ch);
        }

        if !current.is_empty() {
            tokens.push(current);
        }

        let avg_err = if steps > 0 {
            (error_sum / steps).min(i32::MAX as i64) as i32
        } else {
            0
        };
        (tokens, avg_err)
    }

    /// Process a full utterance:
    /// 1. Stream characters through L1 & discover lexical boundaries.
    /// 2. Encode each token onto L2 torus, track novelty (`Epistemic Hunger`), and update L2/L3 synapses.
    /// 3. Apply `PAM` on confirmed/repeated structure or `PPL1` on explicit contradiction.
    /// 4. Generate either an associative recall response or a `Token Babbling` curiosity question.
    pub fn process_utterance(
        &mut self,
        cortex: &mut PredictiveCortex,
        rng: &mut SplitMix64,
        input: &str,
    ) -> LangResponse {
        let trimmed = input.trim();
        self.utterances_seen = self.utterances_seen.saturating_add(1);

        let (raw_tokens, char_err) = self.discover_tokens(cortex, trimmed);
        let tokens: Vec<String> = raw_tokens
            .into_iter()
            .map(|t| normalize_korean_particle(&t))
            .filter(|t| !t.is_empty())
            .collect();

        if tokens.is_empty() {
            return LangResponse {
                reply: "입력이 비어 있습니다. 단어, 문장, 또는 /help 를 입력해 주세요.".to_string(),
                discovered_tokens: Vec::new(),
                novel_tokens: Vec::new(),
                recalled_chain: Vec::new(),
                babbled: false,
                epistemic_hunger: cortex.epistemic_hunger,
                avg_prediction_error: 0,
                trace_report: TraceUpdateReport::default(),
            };
        }

        // Detect explicit user feedback markers (`+` / `맞아` / `좋아` vs `-` / `아니` / `틀렸`).
        let is_positive_fb = matches!(trimmed, "+" | "맞아" | "정답" | "좋아" | "ok" | "yes" | "good");
        let is_negative_fb = matches!(trimmed, "-" | "아니" | "틀렸어" | "틀려" | "no" | "wrong");

        if is_positive_fb {
            let report = cortex.apply_delayed_reward(Gear16::from_raw(220), Gear16::ZERO, Some("lang_confirm"));
            return LangResponse {
                reply: format!(
                    "[강화] 최근 경로 {}스텝에 PAM 보상을 소급 반영했습니다 (Δw={:+}, 현재 PAM={}).",
                    report.entries_updated, report.total_weight_delta, cortex.pam
                ),
                discovered_tokens: tokens,
                novel_tokens: Vec::new(),
                recalled_chain: Vec::new(),
                babbled: false,
                epistemic_hunger: cortex.epistemic_hunger,
                avg_prediction_error: char_err,
                trace_report: report,
            };
        }
        if is_negative_fb {
            let report = cortex.apply_delayed_reward(Gear16::ZERO, Gear16::from_raw(200), Some("lang_correct"));
            return LangResponse {
                reply: format!(
                    "[교정] 최근 경로 {}스텝에 PPL1 억제를 소급 반영했습니다 (Δw={:+}, 현재 PPL1={}).",
                    report.entries_updated, report.total_weight_delta, cortex.ppl1
                ),
                discovered_tokens: tokens,
                novel_tokens: Vec::new(),
                recalled_chain: Vec::new(),
                babbled: false,
                epistemic_hunger: cortex.epistemic_hunger,
                avg_prediction_error: char_err,
                trace_report: report,
            };
        }

        let mut novel_tokens = Vec::new();
        let mut token_hashes = Vec::with_capacity(tokens.len());
        let mut l2_error_sum: i64 = 0;
        let mut pred_hits: u32 = 0;
        let mut prev_hash: Option<u64> = None;

        for tok in &tokens {
            let tok_lang = BilingualTokenizer::detect_token_lang(tok);
            let (h, coord, inserted) = self.upsert_lexeme_bounded(tok, tok_lang, 56);
            let is_novel = inserted || self.lexicon.get(&h).is_some_and(|e| e.count <= 1);
            if is_novel {
                novel_tokens.push(tok.clone());
            }

            // Check whether L2 predicted this token from previous token before stepping.
            if let Some(ph) = prev_hash {
                if let Some(best) = cortex.synapses.best_target(LayerId::L2Concept, ph) {
                    if best.dst_key == h {
                        pred_hits += 1;
                    }
                }
            }

            let tok_torus = MultiEpgTorus::encode_coord(coord, Gear16::ONE);
            let out = cortex.step_closed_loop(&tok_torus, h, Some(h), None);
            l2_error_sum += out.layer_errors[1] as i64;

            if let Some(ph) = prev_hash {
                let c_prev = TorusCoord::from_hash(ph);
                let delta = c_prev.diff(coord);
                // Strengthen sequential L2 association strictly via local co-occurrence + accuracy.
                cortex.synapses.update_weight(
                    LayerId::L2Concept,
                    ph,
                    h,
                    delta,
                    Gear16::from_raw(84),
                    true,
                );
                cortex.record_trace_step(LayerId::L2Concept, ph, h, delta, Gear16::ONE);
            }

            prev_hash = Some(h);
            token_hashes.push(h);
        }

        let u32_ids: Vec<u32> = token_hashes
            .iter()
            .map(|&h| token_id_from_hash(h))
            .collect();
        self.observe_syntax_tokens(&u32_ids);

        // Bind relational structure in L3 when a statement contains >= 2 content tokens
        // (e.g. "사과 는 과일" -> L3(사과 -> 과일), "A is B" -> L3(A -> B), or first -> last).
        if token_hashes.len() >= 2 {
            let content_hashes: Vec<u64> = tokens
                .iter()
                .zip(token_hashes.iter())
                .filter(|(t, _)| !is_connector_word(t))
                .map(|(_, &h)| h)
                .collect();
            if content_hashes.len() >= 2 {
                for pair in content_hashes.windows(2) {
                    let s = pair[0];
                    let o = pair[1];
                    if s != o {
                        let delta = TorusCoord::from_hash(s).diff(TorusCoord::from_hash(o));
                        cortex.synapses.update_weight(
                            LayerId::L3Relation,
                            s,
                            o,
                            delta,
                            Gear16::from_raw(128),
                            true,
                        );
                        cortex.record_trace_step(LayerId::L3Relation, s, o, delta, Gear16::ONE);
                    }
                }
            }
        }

        // Compute sentence-level reward: novel relational input receives curiosity-learning PAM;
        // accurate next-token prediction receives stronger confirmation PAM.
        let pam_signal = if pred_hits > 0 {
            Gear16::from_raw((128 + (pred_hits.min(4) as i16) * 28).min(240))
        } else if token_hashes.len() >= 2 {
            Gear16::from_raw(112)
        } else {
            Gear16::from_raw(48)
        };
        let ep_tag = format!("lang:{}", tokens[0]);
        let trace_report = cortex.apply_delayed_reward(pam_signal, Gear16::ZERO, Some(&ep_tag));

        // Update Epistemic Hunger explicitly from novel token ratio.
        let novel_ratio_q8 = Gear16::from_ratio(novel_tokens.len() as i64, tokens.len() as i64);
        if !novel_tokens.is_empty() {
            cortex.epistemic_hunger = cortex
                .epistemic_hunger
                .sat_add(novel_ratio_q8.scale_ratio(3, 4))
                .clamp(Gear16::ZERO, Gear16::ONE);
        } else {
            cortex.epistemic_hunger = cortex
                .epistemic_hunger
                .scale_ratio(5, 8)
                .clamp(Gear16::from_raw(16), Gear16::ONE);
        }

        let focus_idx = tokens
            .iter()
            .position(|t| !is_connector_word(t))
            .unwrap_or(0);
        let focus_token = &tokens[focus_idx];
        let focus_hash = token_hashes[focus_idx];
        self.last_topic_hash = focus_hash;

        // Recall associative chain from L3 relations first, then L2 transitions.
        let recalled_chain = self.recall_associates(cortex, focus_token, 4);
        let avg_pred_err = ((l2_error_sum / (tokens.len() as i64)) + char_err as i64) / 2;

        // High Epistemic Hunger -> Token Babbling (curiosity question / hypothesis).
        let is_question = trimmed.ends_with('?') || trimmed.contains("뭐") || trimmed.contains("무엇");
        let (reply, babbled) = if is_question && !recalled_chain.is_empty() {
            (
                format!(
                    "[회상] '{}' → {} (토러스 연상 신뢰도 PAM={})",
                    focus_token,
                    recalled_chain.join(" → "),
                    cortex.pam
                ),
                false,
            )
        } else if !novel_tokens.is_empty() && recalled_chain.is_empty() {
            let babbled_line = self.babble_curiosity(cortex, rng, &novel_tokens[0]);
            (babbled_line, true)
        } else if !recalled_chain.is_empty() {
            (
                format!(
                    "[학습·연상] '{}' ↔ {} (예측오차={}, 갈증={})",
                    focus_token,
                    recalled_chain.join(" → "),
                    avg_pred_err,
                    cortex.epistemic_hunger
                ),
                false,
            )
        } else {
            let babbled_line = self.babble_curiosity(cortex, rng, focus_token);
            (babbled_line, true)
        };

        LangResponse {
            reply,
            discovered_tokens: tokens,
            novel_tokens,
            recalled_chain,
            babbled,
            epistemic_hunger: cortex.epistemic_hunger,
            avg_prediction_error: avg_pred_err as i32,
            trace_report,
        }
    }

    /// Follow highest-weight L3/L2 synapses starting from `seed_word` up to `max_hops`.
    pub fn recall_associates(
        &self,
        cortex: &PredictiveCortex,
        seed_word: &str,
        max_hops: usize,
    ) -> Vec<String> {
        let mut chain = Vec::new();
        let mut cur = Self::token_hash(&normalize_korean_particle(seed_word));
        let mut visited = vec![cur];

        for _ in 0..max_hops {
            let next_edge = cortex
                .synapses
                .outgoing_sorted(LayerId::L3Relation, cur)
                .into_iter()
                .find(|e| !visited.contains(&e.dst_key))
                .or_else(|| {
                    cortex
                        .synapses
                        .outgoing_sorted(LayerId::L2Concept, cur)
                        .into_iter()
                        .find(|e| !visited.contains(&e.dst_key))
                });
            let Some(edge) = next_edge else {
                break;
            };
            if let Some(txt) = self.text_of(edge.dst_key) {
                chain.push(txt.to_string());
                visited.push(edge.dst_key);
                cur = edge.dst_key;
            } else {
                break;
            }
        }
        chain
    }

    /// Token Babbling triggered by Epistemic Hunger: picks nearest torus neighbor or
    /// stochastic candidate from the lexicon to propose a curiosity question.
    fn babble_curiosity(
        &self,
        cortex: &PredictiveCortex,
        rng: &mut SplitMix64,
        target_word: &str,
    ) -> String {
        let target_h = Self::token_hash(target_word);
        let target_coord = TorusCoord::from_hash(target_h);
        let mut candidates: Vec<(&str, u32)> = self
            .lexicon
            .values()
            .filter(|e| e.hash != target_h && !is_connector_word(&e.text))
            .map(|e| (e.text.as_str(), target_coord.circular_distance(e.coord)))
            .collect();
        candidates.sort_by_key(|&(_, dist)| dist);

        if candidates.is_empty() {
            return format!(
                "[탐구·옹알이] '{}'는 처음 접하는 개념이에요. 어떤 대상이나 규칙과 연결되나요? (갈증={})",
                target_word, cortex.epistemic_hunger
            );
        }

        let top_k = candidates.len().min(3);
        let pick = candidates[rng.next_usize(top_k)].0;
        format!(
            "[탐구·옹알이] '{}'가 '{}'와 관련이 있나요? 관계를 알려주시면 토러스에 연결할게요 (갈증={})",
            target_word, pick, cortex.epistemic_hunger
        )
    }
}

fn char_hash(ch: char) -> u64 {
    let mut buf = [0u8; 4];
    let s = ch.encode_utf8(&mut buf);
    fnv1a_64(s.as_bytes())
}

fn bigram_key(a: char, b: char) -> u64 {
    ((a as u64) << 21) ^ (b as u64)
}

fn char_script_class(ch: char) -> u8 {
    if ('\u{AC00}'..='\u{D7A3}').contains(&ch) {
        1
    } else if ch.is_ascii_digit() {
        2
    } else if ch.is_ascii_alphabetic() {
        3
    } else {
        0
    }
}

fn is_delimiter(ch: char) -> bool {
    matches!(
        ch,
        ',' | '.' | '!' | '?' | ':' | ';' | '(' | ')' | '[' | ']' | '"' | '\'' | '/' | '→' | '='
    )
}

fn is_connector_word(word: &str) -> bool {
    matches!(
        word.to_lowercase().as_str(),
        "은" | "는"
            | "이"
            | "가"
            | "을"
            | "를"
            | "와"
            | "과"
            | "의"
            | "로"
            | "으로"
            | "에"
            | "에서"
            | "에서는"
            | "이다"
            | "때문에"
            | "따라서"
            | "이므로"
            | "이면"
            | "그리고"
            | "is"
            | "are"
            | "a"
            | "the"
            | "to"
    )
}

/// Fast UTF-8 chunk tokenizer handling text, markdown, and code identifiers cleanly.
pub fn fast_tokenize_chunk(chunk: &str) -> Vec<String> {
    let mut tokens = Vec::new();
    let mut current = String::new();
    let mut prev_class: u8 = 0;

    for ch in chunk.chars() {
        if ch.is_whitespace() || is_delimiter(ch) || matches!(ch, '#' | '*' | '`' | '{' | '}' | '<' | '>' | '|' | '\\' | '~') {
            if !current.is_empty() {
                let norm = normalize_korean_particle(&current);
                if !norm.is_empty() {
                    tokens.push(norm);
                }
                current.clear();
            }
            prev_class = 0;
            continue;
        }
        let cls = char_script_class(ch);
        if prev_class != 0 && cls != prev_class && current.chars().count() >= 2 {
            let norm = normalize_korean_particle(&current);
            if !norm.is_empty() {
                tokens.push(norm);
            }
            current.clear();
        }
        current.push(ch);
        prev_class = cls;
    }
    if !current.is_empty() {
        let norm = normalize_korean_particle(&current);
        if !norm.is_empty() {
            tokens.push(norm);
        }
    }
    tokens
}

/// Strip common Korean topic/subject/copula suffixes from a token when stem length >= 2 chars
/// so `"사과는 과일이다"` normalizes cleanly to `"사과"`, `"과일"`.
fn normalize_korean_particle(raw: &str) -> String {
    let chars: Vec<char> = raw.chars().collect();
    if chars.len() >= 4 {
        let tail2: String = chars[chars.len() - 2..].iter().collect();
        if matches!(tail2.as_str(), "이다" | "이야" | "에서" | "으로") {
            return chars[..chars.len() - 2].iter().collect();
        }
    }
    if chars.len() >= 3 {
        let last = chars[chars.len() - 1];
        if matches!(last, '은' | '는' | '가' | '을' | '를' | '도') {
            return chars[..chars.len() - 1].iter().collect();
        }
    }
    raw.to_string()
}

// ============================================================================
// v0.3 Compositional Role-Filler Sentence Generator & Reasoning Tree Explainer
// ============================================================================

/// Discourse relation connector linking clauses in a compositional explanation.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum CausalLink {
    Premise,
    Transform,
    LawApplied,
    PrunedCounterexample,
    Conclusion,
    Rejection,
}

impl CausalLink {
    pub const fn connector_ko(self, step_index: usize) -> &'static str {
        match self {
            Self::Premise => "먼저",
            Self::Transform => {
                if step_index == 0 {
                    "다음으로"
                } else {
                    "이어서"
                }
            }
            Self::LawApplied => "이 과정에서",
            Self::PrunedCounterexample => "한편",
            Self::Conclusion => "따라서 결론적으로",
            Self::Rejection => "그 결과",
        }
    }
}

/// One `(Subject, Verb, Object)` proposition bound onto the 12-prime covering torus.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BoundClause {
    pub link: CausalLink,
    pub svo: SvoTriple,
    pub bound_torus: MultiEpgTorus,
}

/// Structured natural-language explanation generated by [`CompositionalDecoder`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ExplanationReport {
    pub sentences: Vec<String>,
    pub paragraph: String,
    pub clauses: Vec<BoundClause>,
    pub bound_summary_torus: MultiEpgTorus,
}

/// Pure-integer Korean final-consonant (받침) particle selector for fluent sentence assembly.
pub fn attach_korean_particle(word: &str, with_batchim: &str, without_batchim: &str) -> String {
    let trimmed = word.trim();
    let Some(last) = trimmed.chars().rev().find(|c| !matches!(c, ')' | ']' | '\'' | '"' | '.')) else {
        return format!("{trimmed}{without_batchim}");
    };
    let has_batchim = if ('\u{AC00}'..='\u{D7A3}').contains(&last) {
        !((last as u32) - 0xAC00).is_multiple_of(28)
    } else if last.is_ascii_digit() {
        matches!(last, '0' | '1' | '3' | '6' | '7' | '8')
    } else {
        matches!(last.to_ascii_lowercase(), 'l' | 'm' | 'n' | 'r' | 'k' | 'p' | 't')
    };
    if has_batchim {
        format!("{trimmed}{with_batchim}")
    } else {
        format!("{trimmed}{without_batchim}")
    }
}

/// Compositional Decoder transforming 12-prime Role-Filler bound `(Subject, Verb, Object)` frames
/// and verified L4 [`ReasoningTree`] structures into multi-sentence Korean explanations.
#[derive(Debug, Clone, Default)]
pub struct CompositionalDecoder;

impl CompositionalDecoder {
    /// Encode one `(Subject, Verb, Object)` clause onto the 12-prime holographic torus.
    pub fn encode_clause(
        link: CausalLink,
        subject: impl Into<String>,
        verb: impl Into<String>,
        object: impl Into<String>,
    ) -> BoundClause {
        let svo = SvoTriple::new(subject, verb, object);
        let bound_torus = svo.encode_torus();
        BoundClause {
            link,
            svo,
            bound_torus,
        }
    }

    /// Decode `(Subject, Verb, Object)` back via torus unbinding against `codebook` and render
    /// a grammatically well-formed Korean sentence with causal connectors and batchim particles.
    pub fn decode_and_render_clause(
        clause: &BoundClause,
        codebook: &[(String, TorusCoord)],
        step_index: usize,
    ) -> String {
        let decoded =
            SvoTriple::decode_from_torus(&clause.bound_torus, codebook).unwrap_or_else(|| clause.svo.clone());
        let conn = clause.link.connector_ko(step_index);
        let subj = attach_korean_particle(&decoded.subject, "은", "는");
        let obj = attach_korean_particle(&decoded.object, "을", "를");
        format!("{conn} {subj} {obj} {}.", decoded.verb)
    }

    /// Compose a sequence of 12-prime bound clauses into a coherent multi-sentence explanation.
    pub fn compose_discourse(clauses: &[BoundClause]) -> ExplanationReport {
        // Build symbol codebook from all bound clause roles so decoding exercises true torus unbinding.
        let mut codebook: Vec<(String, TorusCoord)> = Vec::new();
        let mut push_sym = |s: &str| {
            if !codebook.iter().any(|(existing, _)| existing == s) {
                codebook.push((s.to_string(), TorusCoord::from_symbol(s)));
            }
        };
        for c in clauses {
            push_sym(&c.svo.subject);
            push_sym(&c.svo.verb);
            push_sym(&c.svo.object);
        }

        let mut sentences = Vec::with_capacity(clauses.len());
        let mut transform_idx = 0usize;
        for c in clauses {
            let idx = if c.link == CausalLink::Transform {
                let cur = transform_idx;
                transform_idx += 1;
                cur
            } else {
                0
            };
            sentences.push(Self::decode_and_render_clause(c, &codebook, idx));
        }

        let tori: Vec<MultiEpgTorus> = clauses.iter().map(|c| c.bound_torus.clone()).collect();
        let bound_summary_torus = MultiEpgTorus::bundle(&tori);
        let paragraph = sentences.join(" ");

        ExplanationReport {
            sentences,
            paragraph,
            clauses: clauses.to_vec(),
            bound_summary_torus,
        }
    }

    /// Translate any verified (or rejected) [`ReasoningTree`] into a structured multi-sentence
    /// Korean natural-language explanation covering:
    /// Premise -> Verified Transformation Steps -> Applied Laws/Dimensions/Conservation ->
    /// Pruned Counterexamples -> Conclusion.
    pub fn explain_reasoning_tree(tree: &ReasoningTree) -> ExplanationReport {
        let mut clauses = Vec::new();
        let domain_label = tree.domain.label_ko();

        // 1. Premise clause.
        clauses.push(Self::encode_clause(
            CausalLink::Premise,
            format!("{domain_label} 추론 엔진"),
            "전제로 설정했다",
            format!("'{}'", tree.premise),
        ));

        // 2. Verified transformation steps.
        let verified_steps: Vec<_> = tree.steps.iter().filter(|s| s.verified).collect();
        for step in &verified_steps {
            clauses.push(Self::encode_clause(
                CausalLink::Transform,
                format!("{} 적용 단계(깊이 {})", step.rule_applied, step.depth),
                format!("{}로 검증 변환했다", step.to_state),
                format!("'{}' 상태", step.from_state),
            ));
        }

        // 3. Applied laws / dimensions / conservation rules.
        if !tree.laws_applied.is_empty() {
            clauses.push(Self::encode_clause(
                CausalLink::LawApplied,
                "외부 검증 포트",
                "엄격히 확인했다",
                tree.laws_applied.join(" 및 "),
            ));
        }

        // 4. Pruned counterexamples via PPL1 (if any).
        if tree.pruned_branches > 0 {
            clauses.push(Self::encode_clause(
                CausalLink::PrunedCounterexample,
                "PPL1 억제 회로",
                "즉시 가지치기하여 환각을 차단했다",
                format!("오류·법칙 위반 가설 {}개 분기", tree.pruned_branches),
            ));
        }

        // 5. Conclusion or Rejection.
        if tree.verified {
            clauses.push(Self::encode_clause(
                CausalLink::Conclusion,
                format!("{domain_label} 검증 트리"),
                "최종 증명했다",
                tree.conclusion.clone(),
            ));
        } else {
            clauses.push(Self::encode_clause(
                CausalLink::Rejection,
                "Zero-Hallucination 게이트",
                "안전하게 기각했다",
                format!("검증 실패 사유({})", tree.conclusion),
            ));
        }

        let mut report = Self::compose_discourse(&clauses);
        if tree.bound_torus.energy_sq() > 0 {
            report.bound_summary_torus =
                MultiEpgTorus::bundle(&[report.bound_summary_torus, tree.bound_torus.clone()]);
        }
        report
    }
}
