//! Emergent Broca Area v0.7 — 2-Tier Clause Planner -> 2nd-Order Trigram Motor Syntax,
//! Dual-Reward Arcuate Fasciculus Self-Listening, Korean Syntax Grounding, and `/talk` Self-Repair
//! (Zero Hardcoded Templates, Zero Hardcoded Batchim Rules, Zero Floating Point, Zero `unsafe`).
//!
//! Architecture:
//! 1. **Upper Tier (Clause Planner):** Decomposes an L4 12-prime torus thought (or verified
//!    `ReasoningTree` / `Lemma` / recalled declarative concept) into 1–2 ordered clause residuals
//!    (`Premise -> Conclusion`) represented purely as [`MultiEpgTorus`] coordinates.
//! 2. **Lower Tier (2nd-Order Motor Syntax):** Serializes each clause into a 1D token sequence
//!    purely via learned Ch24-bounded integer motor-syntax synapses
//!    `(clause_residual_hash, prev2_token_id, prev_token_id) -> next_token_id` plus deterministic
//!    integer `Token Babbling`.
//! 3. **Dual-Reward Arcuate Fasciculus Self-Listening:** Feeds emitted tokens back through Wernicke
//!    to measure BOTH semantic reconstruction (`fidelity_q8`) and corpus-learned syntactic fluency
//!    (`fluency_q8`), applies excess-only brevity control above target complexity (`4..=10`), and
//!    updates Broca synapses + 128-step `EligibilityTrace` via local `PAM`/`PPL1` + predictive-error
//!    auditory feedback.
//! 4. **Conversational Closed Loop (`/talk`):** Runs `cognitive_cycle` -> 2-tier Broca utterance ->
//!    self-listening verification -> 1x automatic Self-Repair on threshold miss.

use crate::basal_ganglia::CognitiveStrategy;
use crate::cortex::{EligibilityTrace, LayerId, PredictiveCortex, SynapseBank, TraceEntry};
use crate::gear::{
    fnv1a_64, format_q8, Gear16, MultiEpgTorus, SplitMix64, TorusCoord, GEAR_SCALE, NUM_PRIMES,
    RING_OFFSETS,
};
use crate::lang::{
    token_id_from_hash, LanguageChannel, FILLER_IDF_CEILING_Q8, WERNICKE_BOUNDARY_ID,
};
use crate::sleep::SleepReport;
use crate::thalamus::CognitiveChannel;
use crate::tokenizer::{BilingualTokenizer, LangTag};
use crate::{CognitiveCycleReport, GearCortex};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};

/// Vocabulary view alias backed by [`LanguageChannel`].
pub type Vocab = LanguageChannel;

/// Sentinel token ID representing both Start-Of-Sequence (BOS) and End-Of-Sequence (EOS).
pub const BROCA_EOS_TOKEN_ID: u64 = 0;

/// Maximum motor-syntax transitions stored in [`BrocaArea`] before Ch24-bounded eviction.
pub const BROCA_MAX_SYNAPSES: usize = 4096;

/// Ch24 absolute weight ceiling for any Broca motor-syntax synapse (`4.00` in Q8.8).
pub const BROCA_MAX_WEIGHT_Q8: i16 = 1024;

/// Per-excess-token brevity penalty in Q8.8 applied ONLY above target complexity (`4..=10`).
pub const BROCA_BREVITY_PENALTY_Q8: i32 = 12;

/// Minimum target complexity band so Korean particles & endings are never punished by brevity.
pub const BROCA_TARGET_LEN_MIN: usize = 4;

/// Maximum target complexity band before excess brevity penalty activates.
pub const BROCA_TARGET_LEN_MAX: usize = 10;

/// Minimum Dual-Reward net score to trigger `PAM` reinforcement.
pub const BROCA_SELF_LISTEN_PASS_Q8: i32 = 112;

/// Fluency threshold below which `/talk` triggers 1x Self-Repair re-emission (`0.50` in Q8.8).
pub const BROCA_SELF_REPAIR_FLUENCY_Q8: i32 = 128;

/// Fidelity threshold below which `/talk` triggers 1x Self-Repair re-emission (`0.50` in Q8.8).
pub const BROCA_SELF_REPAIR_FIDELITY_Q8: i32 = 128;

/// Minimum Q8.8 weight to lock a Broca syntax synapse during Sleep Consolidation.
pub const BROCA_CONSOLIDATE_WEIGHT_Q8: i16 = 144;

/// Weak unconsolidated babbling synapses below this weight with `hits <= 1` are pruned on Sleep.
pub const BROCA_PRUNE_WEIGHT_Q8: i16 = 64;

/// Default maximum tokens emitted in one Broca utterance (accommodates particles + compound clauses).
pub const BROCA_DEFAULT_MAX_LEN: usize = 10;

/// Single 2nd-order integer motor-syntax transition
/// `(lang, residual_hash, prev2_token_id, prev_token_id) -> next_token_id`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct BrocaSynapse {
    /// Language context (`Ko` by default for 100% v0.6–v0.7 JSON compatibility).
    pub lang: LangTag,
    pub residual_hash: u64,
    /// Second-order preceding token context (`t-2`, defaults to `0` for v0.6 JSON compatibility).
    pub prev2_token_id: u64,
    pub prev_token_id: u64,
    pub next_token_id: u64,
    pub weight_q8: i16,
    pub hits: u32,
    pub consolidated: bool,
}

impl Default for BrocaSynapse {
    fn default() -> Self {
        Self {
            lang: LangTag::Ko,
            residual_hash: 0,
            prev2_token_id: BROCA_EOS_TOKEN_ID,
            prev_token_id: BROCA_EOS_TOKEN_ID,
            next_token_id: BROCA_EOS_TOKEN_ID,
            weight_q8: 0,
            hits: 0,
            consolidated: false,
        }
    }
}

/// Recorded 2nd-order transition step emitted during one Broca utterance (for 128-step credit assignment).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct BrocaTransition {
    pub lang: LangTag,
    pub residual_hash: u64,
    pub prev2_token_id: u64,
    pub prev_token_id: u64,
    pub next_token_id: u64,
}

/// Discourse role of a clause planned by Broca's upper tier.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub enum ClauseRole {
    Premise,
    #[default]
    Conclusion,
}

/// One semantic clause residual planned by Broca's upper tier (`Clause Planner`).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct ClauseSpec {
    pub role: ClauseRole,
    pub target_coord: TorusCoord,
    pub target_torus: MultiEpgTorus,
    pub target_len: usize,
}

/// Maximum core semantic anchors locked per [`ClausePlan`] (`v0.8.1`).
pub const BROCA_MAX_SEMANTIC_ANCHORS: usize = 8;

/// Minimum anchor coverage (`0.50` in Q8.8) required to pass self-listening when anchors exist.
pub const BROCA_ANCHOR_COVERAGE_PASS_Q8: i32 = 128;

/// Anchor coverage threshold below which `/talk` triggers 1x automatic Self-Repair (`0.625` in Q8.8).
pub const BROCA_SELF_REPAIR_ANCHOR_Q8: i32 = 160;

/// Single high-IDF semantic anchor token extracted from input or cross-lingual torus projection.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct SemanticAnchor {
    pub token_id: u64,
    pub idf_q8: i32,
}

/// Up to 8 core content-word anchors preventing Broca emission from drifting to corpus fillers.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct SemanticAnchorSet {
    pub anchors: Vec<SemanticAnchor>,
}

impl SemanticAnchorSet {
    pub fn is_empty(&self) -> bool {
        self.anchors.is_empty()
    }

    pub fn len(&self) -> usize {
        self.anchors.len()
    }

    /// Insert or refresh an anchor token ID, maintaining descending IDF order capped at 8 entries.
    pub fn push_dedup(&mut self, token_id: u64, idf_q8: i32) {
        if token_id == BROCA_EOS_TOKEN_ID {
            return;
        }
        let clamped_idf = idf_q8.clamp(32, 512);
        if let Some(existing) = self.anchors.iter_mut().find(|a| a.token_id == token_id) {
            if clamped_idf > existing.idf_q8 {
                existing.idf_q8 = clamped_idf;
            }
        } else {
            self.anchors.push(SemanticAnchor {
                token_id,
                idf_q8: clamped_idf,
            });
        }
        self.anchors
            .sort_by(|a, b| b.idf_q8.cmp(&a.idf_q8).then_with(|| a.token_id.cmp(&b.token_id)));
        self.anchors.truncate(BROCA_MAX_SEMANTIC_ANCHORS);
    }

    /// Extract up to 8 high-IDF content-word anchors from `words` in `lang`.
    pub fn extract_for_words(words: &[&str], vocab: &Vocab, lang: LangTag) -> Self {
        let mut set = Self::default();
        let mut fallback: Vec<(u64, i32)> = Vec::new();
        for &w in words {
            if w.trim().is_empty() || BilingualTokenizer::is_function_word(w) {
                continue;
            }
            let h = LanguageChannel::token_hash(w);
            let idf = vocab.token_hash_idf_q8(h, lang);
            if idf > FILLER_IDF_CEILING_Q8 {
                set.push_dedup(h, idf);
            } else {
                fallback.push((h, idf));
            }
        }
        if set.is_empty() {
            for (h, idf) in fallback {
                set.push_dedup(h, idf.max(160));
            }
        }
        let max_for_sent = (words.len() / 2).clamp(1, 4);
        set.anchors.truncate(max_for_sent);
        set
    }

    /// Pure-integer IDF-weighted anchor coverage (`0..=256` in Q8.8) of `emitted_ids`.
    /// Returns `256` when `self` has no anchors (legacy anchorless calls).
    pub fn coverage_q8(&self, emitted_ids: &[u64], vocab: &Vocab) -> i32 {
        if self.anchors.is_empty() {
            return 256;
        }
        if emitted_ids.is_empty() {
            return 0;
        }
        let mut weighted_hits: i64 = 0;
        let mut total_weight: i64 = 0;
        for anc in &self.anchors {
            let w = anc.idf_q8.max(64) as i64;
            total_weight += w;
            if emitted_ids.contains(&anc.token_id) {
                weighted_hits += 256 * w;
                continue;
            }
            let anc_coord = vocab
                .lexicon
                .get(&anc.token_id)
                .map(|e| e.coord)
                .unwrap_or_else(|| TorusCoord::from_hash(anc.token_id));
            let mut best_sim = 0i32;
            for &eid in emitted_ids {
                let e_coord = vocab
                    .lexicon
                    .get(&eid)
                    .map(|e| e.coord)
                    .unwrap_or_else(|| TorusCoord::from_hash(eid));
                let sim = coord_cosine_sim_q8(&anc_coord, &e_coord);
                if sim > best_sim {
                    best_sim = sim;
                }
            }
            if best_sim >= 192 {
                weighted_hits += (best_sim as i64) * w;
            }
        }
        if total_weight == 0 {
            return 256;
        }
        (weighted_hits / total_weight).clamp(0, 256) as i32
    }

    /// Return anchors not directly present in `emitted_ids`.
    pub fn missing_anchors(&self, emitted_ids: &[u64]) -> Vec<SemanticAnchor> {
        self.anchors
            .iter()
            .copied()
            .filter(|a| !emitted_ids.contains(&a.token_id))
            .collect()
    }
}

/// 2-Tier Broca upper-layer Clause Plan (`Premise -> Conclusion` residual sequence) with `LangTag`
/// and optional high-IDF [`SemanticAnchorSet`] (`v0.8.1`).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct ClausePlan {
    pub lang: LangTag,
    pub clauses: Vec<ClauseSpec>,
    pub combined_torus: MultiEpgTorus,
    pub target_complexity: usize,
    pub anchors: SemanticAnchorSet,
}

/// 1D token sequence emitted by [`BrocaArea::emit_sequence`] or [`BrocaArea::emit_clause_plan`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct BrocaUtterance {
    pub lang: LangTag,
    pub token_ids: Vec<u64>,
    pub tokens: Vec<String>,
    pub text: String,
    pub transitions: Vec<BrocaTransition>,
    pub target_coord: TorusCoord,
    pub babble_rate_q8: i32,
    pub clauses_planned: usize,
    pub anchors: SemanticAnchorSet,
}

impl Default for BrocaUtterance {
    fn default() -> Self {
        Self {
            lang: LangTag::Ko,
            token_ids: Vec::new(),
            tokens: Vec::new(),
            text: String::new(),
            transitions: Vec::new(),
            target_coord: TorusCoord::default(),
            babble_rate_q8: 0,
            clauses_planned: 1,
            anchors: SemanticAnchorSet::default(),
        }
    }
}

/// Telemetry from one Dual-Reward Arcuate Fasciculus self-listening closed-loop evaluation.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct SelfListenOutcome {
    pub utterance: BrocaUtterance,
    pub reconstructed: TorusCoord,
    pub fidelity_q8: i32,
    /// Pure-integer Wernicke syntactic fluency score (`0..=256`).
    pub fluency_q8: i32,
    /// Pure-integer IDF-weighted semantic anchor coverage score (`0..=256`, v0.8.1).
    pub anchor_coverage_q8: i32,
    /// Backward-compatible alias mirrored to `fluency_q8`.
    pub fluency_bonus_q8: i32,
    pub brevity_cost_q8: i32,
    pub net_reward_q8: i32,
    pub passed: bool,
    pub pam_q8: i32,
    pub ppl1_q8: i32,
    pub synapses_updated: usize,
}

/// Summary report returned after `/ground` Korean syntax grounding + automatic sleep consolidation.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct GroundSyntaxReport {
    pub sentences_ingested: usize,
    pub tokens_observed: usize,
    pub vocab_size: usize,
    pub bigrams_learned: usize,
    pub trigrams_learned: usize,
    pub engrams_encoded: usize,
    pub sleep_report: SleepReport,
    pub all_ch24_stable: bool,
}

/// Summary report returned after `/babble <rounds>` Dual-Reward self-listening training.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BabbleTrainReport {
    pub rounds: u32,
    pub early_avg_fidelity_q8: i32,
    pub late_avg_fidelity_q8: i32,
    pub early_avg_fluency_q8: i32,
    pub late_avg_fluency_q8: i32,
    pub early_grammar_ratio_pct: u32,
    pub late_grammar_ratio_pct: u32,
    pub early_avg_len_q8: i32,
    pub late_avg_len_q8: i32,
    pub pass_count: u32,
    pub active_broca_synapses: usize,
    pub sample_target: String,
    pub early_sample_utterance: String,
    pub sample_utterance: String,
    pub all_ch24_stable: bool,
}

/// Target concept used in the 2-cortex referential communication game.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ReferentialTarget {
    pub label: String,
    pub token_texts: Vec<String>,
    pub coord: TorusCoord,
}

/// Summary report returned after `/referential <rounds>` 2-cortex communication game.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ReferentialReport {
    pub rounds: u32,
    pub num_targets: usize,
    pub early_success_pct: u32,
    pub late_success_pct: u32,
    pub total_successes: u32,
    pub early_avg_len_q8: i32,
    pub late_avg_len_q8: i32,
    pub early_avg_fluency_q8: i32,
    pub late_avg_fluency_q8: i32,
    pub sample_exchanges: Vec<String>,
    pub all_ch24_stable: bool,
}

/// Summary returned when Sleep Replay consolidates and prunes Broca motor-syntax synapses.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct BrocaSleepSummary {
    pub synapses_before: usize,
    pub synapses_after: usize,
    pub consolidated_count: usize,
    pub pruned_count: usize,
}

/// Complete report from one `/talk`, `/talk-ko`, `/talk-en`, or `/translate` Broca closed-loop turn.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TalkReport {
    pub user_input: String,
    #[serde(default)]
    pub target_lang: LangTag,
    pub cycle: CognitiveCycleReport,
    pub clauses_planned: usize,
    pub initial_utterance: String,
    pub initial_fidelity_q8: i32,
    pub initial_fluency_q8: i32,
    pub utterance: String,
    pub fidelity_q8: i32,
    pub fluency_q8: i32,
    #[serde(default)]
    pub anchor_coverage_q8: i32,
    pub net_reward_q8: i32,
    pub self_repaired: bool,
    pub passed: bool,
    pub pam_q8: i32,
    pub ppl1_q8: i32,
    pub all_ch24_stable: bool,
}

/// Wernicke pure-integer sequence encoder with positional offset:
/// maps a 1D ordered list of `(token_id, coord)` pairs into a Ch24-bounded 12-prime
/// [`MultiEpgTorus`] preserving both lexical identity and order across up to 10 positions.
pub fn wernicke_encode_sequence_offset(
    tokens: &[(u64, TorusCoord)],
    pos_offset: usize,
) -> MultiEpgTorus {
    if tokens.is_empty() {
        return MultiEpgTorus::zero();
    }
    let mut parts = Vec::with_capacity(tokens.len() * 2);
    for (idx, &(_, coord)) in tokens.iter().enumerate() {
        let pos = pos_offset + idx;
        parts.push(MultiEpgTorus::encode_coord(coord, Gear16::from_raw(192)));
        let depth = ((pos % 10) + 1) as u8;
        parts.push(MultiEpgTorus::encode_coord(
            coord.permute_depth(depth),
            Gear16::from_raw(144),
        ));
    }
    MultiEpgTorus::bundle(&parts)
}

/// Wernicke pure-integer sequence encoder starting at position `0`.
pub fn wernicke_encode_sequence(tokens: &[(u64, TorusCoord)]) -> MultiEpgTorus {
    wernicke_encode_sequence_offset(tokens, 0)
}

/// Encode a target sequence of strings through Wernicke into a Ch24-bounded target torus.
pub fn wernicke_encode_words(words: &[&str]) -> MultiEpgTorus {
    wernicke_encode_words_offset(words, 0)
}

/// Encode a target slice of words starting at a given global sequence position offset.
pub fn wernicke_encode_words_offset(words: &[&str], pos_offset: usize) -> MultiEpgTorus {
    let pairs: Vec<(u64, TorusCoord)> = words
        .iter()
        .filter(|w| !w.trim().is_empty())
        .map(|w| {
            let h = LanguageChannel::token_hash(w);
            (h, TorusCoord::from_hash(h))
        })
        .collect();
    wernicke_encode_sequence_offset(&pairs, pos_offset)
}

/// Encode a target slice of words using learned (potentially cross-lingually aligned) lexicon coordinates.
pub fn wernicke_encode_words_vocab_offset(
    words: &[&str],
    vocab: &Vocab,
    pos_offset: usize,
) -> MultiEpgTorus {
    let pairs: Vec<(u64, TorusCoord)> = words
        .iter()
        .filter(|w| !w.trim().is_empty())
        .map(|w| {
            let h = LanguageChannel::token_hash(w);
            let coord = vocab
                .lexicon
                .get(&h)
                .map(|e| e.coord)
                .unwrap_or_else(|| TorusCoord::from_hash(h));
            (h, coord)
        })
        .collect();
    wernicke_encode_sequence_offset(&pairs, pos_offset)
}

/// Encode a target slice of words at offset 0 using learned lexicon coordinates.
pub fn wernicke_encode_words_vocab(words: &[&str], vocab: &Vocab) -> MultiEpgTorus {
    wernicke_encode_words_vocab_offset(words, vocab, 0)
}

/// Pure-integer Q8.8 cosine similarity between two 12-prime coordinates (`-256..=256`).
pub fn coord_cosine_sim_q8(a: &TorusCoord, b: &TorusCoord) -> i32 {
    let ta = MultiEpgTorus::encode_coord(*a, Gear16::ONE);
    let tb = MultiEpgTorus::encode_coord(*b, Gear16::ONE);
    ta.similarity_q8(&tb).raw() as i32
}

/// Emergent 2-Tier Broca motor-speech serialization cortex with Ch24-bounded 2nd-order syntax synapses.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct BrocaArea {
    /// Sparse 2nd-order motor-syntax transitions
    /// `(residual_hash, prev2_token_id, prev_token_id) -> next_token_id`.
    pub motor_syntax_synapses: Vec<BrocaSynapse>,
    /// Lifetime count of utterances emitted.
    pub total_utterances: u64,
    /// Lifetime count of Arcuate Fasciculus self-listening evaluations.
    pub total_self_listens: u64,
    /// Lifetime count of self-listening evaluations that passed (`PAM`).
    pub passed_self_listens: u64,
    /// Lifetime count of automatic Self-Repair re-emissions triggered by self-listening.
    pub total_self_repairs: u64,
    /// Most recent self-listening semantic fidelity in Q8.8 (`-256..=256`).
    pub last_fidelity_q8: i32,
    /// Most recent self-listening Wernicke syntactic fluency in Q8.8 (`0..=256`).
    pub last_fluency_q8: i32,
    /// Most recent emitted 1D token sequence text.
    pub last_utterance: String,
    #[serde(skip)]
    index: HashMap<(u8, u64, u64, u64, u64), usize>,
    #[serde(skip)]
    indexed_len: usize,
}

impl PartialEq for BrocaArea {
    fn eq(&self, other: &Self) -> bool {
        self.motor_syntax_synapses == other.motor_syntax_synapses
            && self.total_utterances == other.total_utterances
            && self.total_self_listens == other.total_self_listens
            && self.passed_self_listens == other.passed_self_listens
            && self.total_self_repairs == other.total_self_repairs
            && self.last_fidelity_q8 == other.last_fidelity_q8
            && self.last_fluency_q8 == other.last_fluency_q8
            && self.last_utterance == other.last_utterance
    }
}
impl Eq for BrocaArea {}

impl Default for BrocaArea {
    fn default() -> Self {
        Self::new()
    }
}

impl BrocaArea {
    pub fn new() -> Self {
        Self {
            motor_syntax_synapses: Vec::new(),
            total_utterances: 0,
            total_self_listens: 0,
            passed_self_listens: 0,
            total_self_repairs: 0,
            last_fidelity_q8: 0,
            last_fluency_q8: 0,
            last_utterance: String::new(),
            index: HashMap::new(),
            indexed_len: 0,
        }
    }

    /// Rebuild runtime O(1) 2nd-order bilingual transition lookup index.
    pub fn rebuild_index(&mut self) {
        self.index.clear();
        self.index.reserve(self.motor_syntax_synapses.len());
        for (idx, syn) in self.motor_syntax_synapses.iter().enumerate() {
            self.index.insert(
                (
                    syn.lang.code(),
                    syn.residual_hash,
                    syn.prev2_token_id,
                    syn.prev_token_id,
                    syn.next_token_id,
                ),
                idx,
            );
        }
        self.indexed_len = self.motor_syntax_synapses.len();
    }

    #[inline]
    fn ensure_index(&mut self) {
        if self.indexed_len != self.motor_syntax_synapses.len() {
            self.rebuild_index();
        }
    }

    /// Read Q8.8 1st-order motor-syntax weight for Korean `(residual_hash, 0, prev_token_id, next_token_id)`.
    pub fn lookup_weight(&self, residual_hash: u64, prev_token_id: u64, next_token_id: u64) -> i32 {
        self.lookup_weight_trigram_lang(
            LangTag::Ko,
            residual_hash,
            BROCA_EOS_TOKEN_ID,
            prev_token_id,
            next_token_id,
        )
    }

    /// Read Q8.8 2nd-order motor-syntax weight for Korean `(residual_hash, prev2, prev, next)`.
    pub fn lookup_weight_trigram(
        &self,
        residual_hash: u64,
        prev2_token_id: u64,
        prev_token_id: u64,
        next_token_id: u64,
    ) -> i32 {
        self.lookup_weight_trigram_lang(
            LangTag::Ko,
            residual_hash,
            prev2_token_id,
            prev_token_id,
            next_token_id,
        )
    }

    /// Read Q8.8 2nd-order bilingual motor-syntax weight for `(lang, residual_hash, prev2, prev, next)`.
    pub fn lookup_weight_trigram_lang(
        &self,
        lang: LangTag,
        residual_hash: u64,
        prev2_token_id: u64,
        prev_token_id: u64,
        next_token_id: u64,
    ) -> i32 {
        if self.indexed_len == self.motor_syntax_synapses.len() {
            if let Some(&idx) = self.index.get(&(
                lang.code(),
                residual_hash,
                prev2_token_id,
                prev_token_id,
                next_token_id,
            )) {
                return self
                    .motor_syntax_synapses
                    .get(idx)
                    .map(|s| s.weight_q8 as i32)
                    .unwrap_or(0);
            }
            return 0;
        }
        self.motor_syntax_synapses
            .iter()
            .find(|s| {
                s.lang == lang
                    && s.residual_hash == residual_hash
                    && s.prev2_token_id == prev2_token_id
                    && s.prev_token_id == prev_token_id
                    && s.next_token_id == next_token_id
            })
            .map(|s| s.weight_q8 as i32)
            .unwrap_or(0)
    }

    /// Update a 1st-order Korean motor-syntax synapse weight with strict Ch24 clamping.
    pub fn update_synapse(
        &mut self,
        residual_hash: u64,
        prev_token_id: u64,
        next_token_id: u64,
        delta_q8: i32,
        increment_hit: bool,
    ) {
        self.update_synapse_trigram_lang(
            LangTag::Ko,
            residual_hash,
            BROCA_EOS_TOKEN_ID,
            prev_token_id,
            next_token_id,
            delta_q8,
            increment_hit,
        );
    }

    /// Update a 2nd-order Korean trigram motor-syntax synapse weight with strict Ch24 clamping.
    pub fn update_synapse_trigram(
        &mut self,
        residual_hash: u64,
        prev2_token_id: u64,
        prev_token_id: u64,
        next_token_id: u64,
        delta_q8: i32,
        increment_hit: bool,
    ) {
        self.update_synapse_trigram_lang(
            LangTag::Ko,
            residual_hash,
            prev2_token_id,
            prev_token_id,
            next_token_id,
            delta_q8,
            increment_hit,
        );
    }

    /// Update a 2nd-order bilingual trigram motor-syntax synapse weight with strict Ch24 clamping.
    #[allow(clippy::too_many_arguments)]
    pub fn update_synapse_trigram_lang(
        &mut self,
        lang: LangTag,
        residual_hash: u64,
        prev2_token_id: u64,
        prev_token_id: u64,
        next_token_id: u64,
        delta_q8: i32,
        increment_hit: bool,
    ) {
        if delta_q8 == 0 && !increment_hit {
            return;
        }
        self.ensure_index();
        let key = (
            lang.code(),
            residual_hash,
            prev2_token_id,
            prev_token_id,
            next_token_id,
        );
        if let Some(&idx) = self.index.get(&key) {
            let s = &mut self.motor_syntax_synapses[idx];
            let next = (s.weight_q8 as i32 + delta_q8)
                .clamp(-(BROCA_MAX_WEIGHT_Q8 as i32), BROCA_MAX_WEIGHT_Q8 as i32)
                as i16;
            s.weight_q8 = next;
            if increment_hit {
                s.hits = s.hits.saturating_add(1);
            }
            return;
        }
        if self.motor_syntax_synapses.len() >= BROCA_MAX_SYNAPSES {
            if let Some((evict_idx, _)) = self
                .motor_syntax_synapses
                .iter()
                .enumerate()
                .min_by_key(|(_, s)| (s.consolidated as u8, s.weight_q8.abs(), s.hits))
            {
                self.motor_syntax_synapses.remove(evict_idx);
                self.rebuild_index();
            }
        }
        let w = delta_q8
            .clamp(-(BROCA_MAX_WEIGHT_Q8 as i32), BROCA_MAX_WEIGHT_Q8 as i32) as i16;
        let idx = self.motor_syntax_synapses.len();
        self.motor_syntax_synapses.push(BrocaSynapse {
            lang,
            residual_hash,
            prev2_token_id,
            prev_token_id,
            next_token_id,
            weight_q8: w,
            hits: if increment_hit { 1 } else { 0 },
            consolidated: false,
        });
        self.index.insert(key, idx);
        self.indexed_len = self.motor_syntax_synapses.len();
    }

    /// Enforce strict Ch24 weight limits on every Broca motor-syntax synapse.
    pub fn clamp_ch24(&mut self) {
        for syn in &mut self.motor_syntax_synapses {
            syn.weight_q8 = syn
                .weight_q8
                .clamp(-BROCA_MAX_WEIGHT_Q8, BROCA_MAX_WEIGHT_Q8);
        }
    }

    /// Verify all Broca synapses satisfy Ch24 bounds and capacity ceilings.
    pub fn verify_ch24(&self) -> bool {
        self.motor_syntax_synapses.len() <= BROCA_MAX_SYNAPSES
            && self
                .motor_syntax_synapses
                .iter()
                .all(|s| s.weight_q8.abs() <= BROCA_MAX_WEIGHT_Q8)
    }

    /// Count of permanently consolidated Broca syntax synapses.
    pub fn consolidated_count(&self) -> usize {
        self.motor_syntax_synapses
            .iter()
            .filter(|s| s.consolidated)
            .count()
    }

    /// Approximate heap memory footprint of [`BrocaArea`] in bytes.
    pub fn approx_memory_bytes(&self) -> usize {
        let syn_bytes = self.motor_syntax_synapses.capacity() * std::mem::size_of::<BrocaSynapse>();
        let idx_bytes = self.index.capacity() * (std::mem::size_of::<(u8, u64, u64, u64, u64, usize)>() + 8);
        std::mem::size_of::<Self>() + syn_bytes + idx_bytes + self.last_utterance.capacity()
    }

    /// Upper-Tier Clause Planner (Korean default, v0.7 API).
    pub fn plan_clauses(
        premise_torus: Option<&MultiEpgTorus>,
        conclusion_torus: &MultiEpgTorus,
        target_complexity: usize,
    ) -> ClausePlan {
        Self::plan_clauses_for_lang(premise_torus, conclusion_torus, target_complexity, LangTag::Ko)
    }

    /// Upper-Tier Bilingual Clause Planner: construct a 1-or-2 clause residual plan
    /// (`Premise -> Conclusion`) directly from 12-prime [`MultiEpgTorus`] thought representations.
    pub fn plan_clauses_for_lang(
        premise_torus: Option<&MultiEpgTorus>,
        conclusion_torus: &MultiEpgTorus,
        target_complexity: usize,
        lang: LangTag,
    ) -> ClausePlan {
        let complexity = target_complexity.clamp(BROCA_TARGET_LEN_MIN, BROCA_TARGET_LEN_MAX);
        if let Some(prem) = premise_torus {
            if prem.energy_sq() > 0 {
                let c1_len = (complexity / 2).clamp(3, 5);
                let c2_len = complexity.saturating_sub(c1_len).clamp(3, 6);
                let combined = MultiEpgTorus::bundle(&[prem.clone(), conclusion_torus.clone()]);
                return ClausePlan {
                    lang,
                    clauses: vec![
                        ClauseSpec {
                            role: ClauseRole::Premise,
                            target_coord: prem.dominant_coord(),
                            target_torus: prem.clone(),
                            target_len: c1_len,
                        },
                        ClauseSpec {
                            role: ClauseRole::Conclusion,
                            target_coord: conclusion_torus.dominant_coord(),
                            target_torus: conclusion_torus.clone(),
                            target_len: c2_len,
                        },
                    ],
                    combined_torus: combined,
                    target_complexity: complexity,
                    anchors: SemanticAnchorSet::default(),
                };
            }
        }
        ClausePlan {
            lang,
            clauses: vec![ClauseSpec {
                role: ClauseRole::Conclusion,
                target_coord: conclusion_torus.dominant_coord(),
                target_torus: conclusion_torus.clone(),
                target_len: complexity,
            }],
            combined_torus: conclusion_torus.clone(),
            target_complexity: complexity,
            anchors: SemanticAnchorSet::default(),
        }
    }

    /// Upper-Tier Clause Planner from an ordered sequence of Korean words (v0.7 API).
    pub fn plan_clauses_from_words(words: &[&str]) -> ClausePlan {
        let clean: Vec<&str> = words
            .iter()
            .copied()
            .filter(|w| !w.trim().is_empty())
            .collect();
        if clean.is_empty() {
            return ClausePlan::default();
        }
        let combined_torus = wernicke_encode_words(&clean);
        let complexity = clean
            .len()
            .clamp(BROCA_TARGET_LEN_MIN, BROCA_TARGET_LEN_MAX);

        if clean.len() >= 7 {
            let mut split = clean.len() / 2;
            for (idx, &w) in clean.iter().enumerate() {
                if (2..clean.len().saturating_sub(2)).contains(&idx)
                    && matches!(w, "때문에" | "따라서" | "이므로" | "이면" | "그리고" | "으로")
                {
                    split = idx + 1;
                    break;
                }
            }
            let c1_torus = wernicke_encode_words_offset(&clean[..split], 0);
            let c2_torus = wernicke_encode_words_offset(&clean[split..], split);
            ClausePlan {
                lang: LangTag::Ko,
                clauses: vec![
                    ClauseSpec {
                        role: ClauseRole::Premise,
                        target_coord: c1_torus.dominant_coord(),
                        target_torus: c1_torus,
                        target_len: split,
                    },
                    ClauseSpec {
                        role: ClauseRole::Conclusion,
                        target_coord: c2_torus.dominant_coord(),
                        target_torus: c2_torus,
                        target_len: clean.len().saturating_sub(split).max(2),
                    },
                ],
                combined_torus,
                target_complexity: complexity,
                anchors: SemanticAnchorSet::default(),
            }
        } else {
            ClausePlan {
                lang: LangTag::Ko,
                clauses: vec![ClauseSpec {
                    role: ClauseRole::Conclusion,
                    target_coord: combined_torus.dominant_coord(),
                    target_torus: combined_torus.clone(),
                    target_len: clean.len().clamp(3, BROCA_TARGET_LEN_MAX),
                }],
                combined_torus,
                target_complexity: complexity,
                anchors: SemanticAnchorSet::default(),
            }
        }
    }

    /// Upper-Tier Bilingual Clause Planner using learned cross-lingually aligned lexicon coordinates
    /// and pure-integer IDF semantic anchors (`v0.8.1`).
    pub fn plan_clauses_from_words_for_lang(
        words: &[&str],
        vocab: &Vocab,
        lang: LangTag,
    ) -> ClausePlan {
        let clean: Vec<&str> = words
            .iter()
            .copied()
            .filter(|w| !w.trim().is_empty())
            .collect();
        if clean.is_empty() {
            return ClausePlan {
                lang,
                ..ClausePlan::default()
            };
        }
        let combined_torus = wernicke_encode_words_vocab(&clean, vocab);
        let complexity = clean
            .len()
            .clamp(BROCA_TARGET_LEN_MIN, BROCA_TARGET_LEN_MAX);
        let anchors = SemanticAnchorSet::extract_for_words(&clean, vocab, lang);

        if clean.len() >= 7 {
            let mut split = clean.len() / 2;
            for (idx, &w) in clean.iter().enumerate() {
                if (2..clean.len().saturating_sub(2)).contains(&idx)
                    && matches!(
                        w,
                        "때문에"
                            | "따라서"
                            | "이므로"
                            | "이면"
                            | "그리고"
                            | "으로"
                            | "because"
                            | "therefore"
                            | "and"
                            | "so"
                            | "when"
                            | "if"
                    )
                {
                    split = idx + 1;
                    break;
                }
            }
            let c1_torus = wernicke_encode_words_vocab_offset(&clean[..split], vocab, 0);
            let c2_torus = wernicke_encode_words_vocab_offset(&clean[split..], vocab, split);
            ClausePlan {
                lang,
                clauses: vec![
                    ClauseSpec {
                        role: ClauseRole::Premise,
                        target_coord: c1_torus.dominant_coord(),
                        target_torus: c1_torus,
                        target_len: split,
                    },
                    ClauseSpec {
                        role: ClauseRole::Conclusion,
                        target_coord: c2_torus.dominant_coord(),
                        target_torus: c2_torus,
                        target_len: clean.len().saturating_sub(split).max(2),
                    },
                ],
                combined_torus,
                target_complexity: complexity,
                anchors,
            }
        } else {
            ClausePlan {
                lang,
                clauses: vec![ClauseSpec {
                    role: ClauseRole::Conclusion,
                    target_coord: combined_torus.dominant_coord(),
                    target_torus: combined_torus.clone(),
                    target_len: clean.len().clamp(3, BROCA_TARGET_LEN_MAX),
                }],
                combined_torus,
                target_complexity: complexity,
                anchors,
            }
        }
    }

    /// Serialize a single 12-prime target coordinate `target` into a Korean 1D token sequence.
    pub fn emit_sequence(
        &mut self,
        target: &TorusCoord,
        vocab: &Vocab,
        babble_rate_q8: i32,
        max_len: usize,
    ) -> BrocaUtterance {
        self.emit_sequence_in_lang(target, LangTag::Ko, vocab, babble_rate_q8, max_len)
    }

    /// Serialize a single 12-prime target coordinate `target` in the specified `lang` (`Ko`/`En`).
    pub fn emit_sequence_in_lang(
        &mut self,
        target: &TorusCoord,
        lang: LangTag,
        vocab: &Vocab,
        babble_rate_q8: i32,
        max_len: usize,
    ) -> BrocaUtterance {
        let target_torus = MultiEpgTorus::encode_coord(*target, Gear16::ONE);
        let seed = fnv1a_64(&target.phases)
            ^ ((lang.code() as u64).wrapping_mul(0x517c_c1b7_2722_0a95))
            ^ self.total_utterances.wrapping_mul(0x9e37_79b9_7f4a_7c15);
        let mut rng = SplitMix64::new(seed);
        let mut local_trace = EligibilityTrace::default();
        let cap = max_len.clamp(1, 16);
        let plan = ClausePlan {
            lang,
            clauses: vec![ClauseSpec {
                role: ClauseRole::Conclusion,
                target_coord: *target,
                target_torus,
                target_len: cap,
            }],
            combined_torus: MultiEpgTorus::encode_coord(*target, Gear16::ONE),
            target_complexity: cap.clamp(BROCA_TARGET_LEN_MIN, BROCA_TARGET_LEN_MAX),
            anchors: SemanticAnchorSet::default(),
        };
        self.emit_clause_plan(
            &plan,
            vocab,
            None,
            &mut rng,
            &mut local_trace,
            self.total_utterances,
            babble_rate_q8,
            cap,
        )
    }

    /// Full torus-aware sequence emission wired to the cortex's 128-step [`EligibilityTrace`]
    /// and optional L2 lexical association priors from [`PredictiveCortex`].
    #[allow(clippy::too_many_arguments)]
    pub fn emit_sequence_with_torus(
        &mut self,
        target_coord: &TorusCoord,
        target_torus: &MultiEpgTorus,
        vocab: &Vocab,
        synapses_opt: Option<&SynapseBank>,
        rng: &mut SplitMix64,
        trace: &mut EligibilityTrace,
        tick: u64,
        babble_rate_q8: i32,
        max_len: usize,
    ) -> BrocaUtterance {
        let cap = max_len.clamp(1, 16);
        let plan = ClausePlan {
            lang: LangTag::Ko,
            clauses: vec![ClauseSpec {
                role: ClauseRole::Conclusion,
                target_coord: *target_coord,
                target_torus: target_torus.clone(),
                target_len: cap,
            }],
            combined_torus: target_torus.clone(),
            target_complexity: cap.clamp(BROCA_TARGET_LEN_MIN, BROCA_TARGET_LEN_MAX),
            anchors: SemanticAnchorSet::default(),
        };
        self.emit_clause_plan(&plan, vocab, synapses_opt, rng, trace, tick, babble_rate_q8, cap)
    }

    /// 2-Tier Bilingual Broca Motor Emission:
    /// Walks each planned clause (`Premise -> Conclusion`) in `plan`, consulting 2nd-order
    /// `(lang, clause_key, prev2, prev) -> next` Broca motor-syntax synapses + L2 prior + arcuate
    /// semantic residual projection + integer babble noise — with ZERO hardcoded grammar rules.
    /// Automatically uses an exact O(12·V) CRT + Wernicke shortlist when vocab exceeds 256 tokens.
    #[allow(clippy::too_many_arguments)]
    pub fn emit_clause_plan(
        &mut self,
        plan: &ClausePlan,
        vocab: &Vocab,
        synapses_opt: Option<&SynapseBank>,
        rng: &mut SplitMix64,
        trace: &mut EligibilityTrace,
        tick: u64,
        babble_rate_q8: i32,
        max_total_len: usize,
    ) -> BrocaUtterance {
        self.ensure_index();
        let cap = max_total_len.clamp(1, 16);
        let babble = babble_rate_q8.clamp(0, 512);
        let lang = plan.lang;

        let mut candidates: Vec<(u64, &str, TorusCoord)> = vocab
            .lexicon
            .values()
            .filter(|e| {
                !e.text.trim().is_empty()
                    && (lang == LangTag::Mixed
                        || e.lang_tag == lang
                        || e.lang_tag == LangTag::Mixed)
            })
            .map(|e| (e.hash, e.text.as_str(), e.coord))
            .collect();
        if candidates.is_empty() {
            candidates = vocab
                .lexicon
                .values()
                .filter(|e| !e.text.trim().is_empty())
                .map(|e| (e.hash, e.text.as_str(), e.coord))
                .collect();
        }
        candidates.sort_by_key(|a| a.0);
        let use_shortlist = candidates.len() > 256;

        let clauses_planned = plan.clauses.len().max(1);
        let mut token_ids = Vec::with_capacity(cap);
        let mut tokens = Vec::with_capacity(cap);
        let mut transitions = Vec::with_capacity(cap + 1);
        let mut emitted_pairs: Vec<(u64, TorusCoord)> = Vec::with_capacity(cap);
        let mut emitted_anchors: HashSet<u64> = HashSet::with_capacity(plan.anchors.len());
        let mut filler_streak: usize = 0;
        let mut prev2_id = BROCA_EOS_TOKEN_ID;
        let mut prev_id = BROCA_EOS_TOKEN_ID;
        let mut terminated_by_eos = false;

        let owner_gain = vocab.owner_style.adaptation_gain_q8();
        // Reserve 1 extra closing slot when OwnerStyleProfile is active so Broca can close naturally
        // with a statistically learned owner ending without truncating core content.
        let effective_cap = if owner_gain > 0 && cap < 12 {
            cap + 1
        } else {
            cap
        };
        let owner_eos_top: Vec<u64> = if owner_gain > 0 {
            vocab
                .owner_style
                .top_owner_eos_tokens(8)
                .into_iter()
                .filter_map(|(id32, _)| vocab.hash_for_u32(id32))
                .filter(|&h| h != BROCA_EOS_TOKEN_ID)
                .collect()
        } else {
            Vec::new()
        };
        let owner_vocab_top: Vec<u64> = if owner_gain > 0 {
            vocab
                .owner_style
                .top_owner_vocab_tokens(8)
                .into_iter()
                .filter_map(|(id32, _)| vocab.hash_for_u32(id32))
                .filter(|&h| h != BROCA_EOS_TOKEN_ID)
                .collect()
        } else {
            Vec::new()
        };

        for (clause_idx, clause) in plan.clauses.iter().enumerate() {
            if terminated_by_eos || token_ids.len() >= effective_cap || candidates.is_empty() {
                break;
            }
            let is_last_clause = clause_idx + 1 == plan.clauses.len();
            let clause_key = fnv1a_64(&clause.target_coord.phases)
                ^ ((clause_idx as u64).wrapping_mul(0x517c_c1b7_2722_0a95));
            let clause_budget = if is_last_clause {
                effective_cap.saturating_sub(token_ids.len())
            } else {
                clause
                    .target_len
                    .clamp(2, effective_cap.saturating_sub(token_ids.len() + 2).max(2))
            };

            // For large vocabularies (> 256), compute top-96 CRT-aligned candidates for this clause once.
            let clause_crt_top: Vec<(u64, &str, TorusCoord)> = if use_shortlist {
                let target_for_clause = if is_last_clause && plan.clauses.len() == 1 {
                    &plan.combined_torus
                } else {
                    &clause.target_torus
                };
                let mut scored: Vec<(i32, usize)> = candidates
                    .iter()
                    .enumerate()
                    .map(|(idx, &(_, _, c))| (crt_ring_energy(target_for_clause, &c), idx))
                    .collect();
                scored.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
                scored
                    .into_iter()
                    .take(96)
                    .map(|(_, idx)| candidates[idx])
                    .collect()
            } else {
                Vec::new()
            };

            let mut clause_emitted_pairs: Vec<(u64, TorusCoord)> =
                Vec::with_capacity(clause_budget);
            let clause_start_pos = token_ids.len();

            for _local_pos in 0..clause_budget {
                if token_ids.len() >= effective_cap {
                    break;
                }
                let global_pos = token_ids.len();
                let emitted_global = wernicke_encode_sequence(&emitted_pairs);
                let emitted_local =
                    wernicke_encode_sequence_offset(&clause_emitted_pairs, clause_start_pos);
                let active_target = if is_last_clause && plan.clauses.len() == 1 {
                    &plan.combined_torus
                } else {
                    &clause.target_torus
                };
                let residual = if is_last_clause && plan.clauses.len() == 1 {
                    plan.combined_torus.sub(&emitted_global)
                } else {
                    clause.target_torus.sub(&emitted_local)
                };

                let unemitted_anchors: Vec<SemanticAnchor> = plan
                    .anchors
                    .anchors
                    .iter()
                    .copied()
                    .filter(|a| !emitted_anchors.contains(&a.token_id))
                    .collect();
                let unemitted_count = unemitted_anchors.len();
                let p2_u32 = to_wernicke_id(prev2_id);
                let p1_u32 = to_wernicke_id(prev_id);

                // Evaluate EOS stop option on final clause once at least 1 token has been spoken.
                let mut best_id = BROCA_EOS_TOKEN_ID;
                let mut best_text: Option<&str> = None;
                let mut best_coord = TorusCoord::default();
                let mut best_score = if is_last_clause && !token_ids.is_empty() {
                    let cur_sim = plan
                        .combined_torus
                        .similarity_q8(&emitted_global)
                        .raw() as i32;
                    let eos_tri_spec = self.lookup_weight_trigram_lang(
                        lang,
                        clause_key,
                        prev2_id,
                        prev_id,
                        BROCA_EOS_TOKEN_ID,
                    );
                    let eos_bi_spec = self.lookup_weight_trigram_lang(
                        lang,
                        clause_key,
                        BROCA_EOS_TOKEN_ID,
                        prev_id,
                        BROCA_EOS_TOKEN_ID,
                    ) / 2;
                    let eos_tri_gen = if prev_id != BROCA_EOS_TOKEN_ID {
                        (self.lookup_weight_trigram_lang(
                            lang,
                            0,
                            prev2_id,
                            prev_id,
                            BROCA_EOS_TOKEN_ID,
                        ) * 3)
                            / 4
                    } else {
                        0
                    };
                    let eos_bi_gen = if prev_id != BROCA_EOS_TOKEN_ID {
                        self.lookup_weight_trigram_lang(
                            lang,
                            0,
                            BROCA_EOS_TOKEN_ID,
                            prev_id,
                            BROCA_EOS_TOKEN_ID,
                        ) / 3
                    } else {
                        0
                    };
                    let eos_wernicke = if babble < 48 && unemitted_count == 0 {
                        (vocab.score_transition_q8_for_lang(
                            p2_u32,
                            p1_u32,
                            WERNICKE_BOUNDARY_ID,
                            lang,
                        ) * (48 - babble))
                            / 96
                    } else {
                        0
                    };
                    let eos_owner_bonus = if owner_gain > 0 {
                        let end_sc = vocab.owner_style.owner_ending_score_q8(p2_u32, p1_u32);
                        if end_sc > 0 && unemitted_count == 0 {
                            // Cleanly close the sentence right after emitting a learned owner-style ending!
                            (end_sc * 5) / 2
                        } else if unemitted_count == 0
                            && token_ids.len() + 1 < effective_cap
                            && !owner_eos_top.is_empty()
                        {
                            // Wait 1 step so Broca can close with a statistically learned owner ending.
                            -((owner_gain * 240) / 256)
                        } else {
                            0
                        }
                    } else {
                        0
                    };
                    let eos_anchor_guard =
                        if unemitted_count > 0 && token_ids.len() + 1 < effective_cap {
                            -220 * (unemitted_count.min(3) as i32)
                        } else {
                            0
                        };
                    let eos_noise = sample_babble_noise(rng, babble);
                    let residual_done_bonus = (cur_sim - 196) * 2;
                    eos_tri_spec
                        + eos_bi_spec
                        + eos_tri_gen
                        + eos_bi_gen
                        + eos_wernicke
                        + eos_owner_bonus
                        + eos_anchor_guard
                        + residual_done_bonus
                        + eos_noise
                } else if !is_last_clause && clause_emitted_pairs.len() >= 2 {
                    let local_sim = active_target.similarity_q8(&emitted_local).raw() as i32;
                    if local_sim >= 224 {
                        240
                    } else {
                        i32::MIN / 2
                    }
                } else {
                    i32::MIN / 2
                };

                // Build per-step candidate slice (exact full scan for vocab <= 256, fast shortlist for vocab > 256).
                let step_shortlist: Vec<(u64, &str, TorusCoord)> = if use_shortlist {
                    let mut seen: HashSet<u64> = HashSet::with_capacity(192);
                    let mut list: Vec<(u64, &str, TorusCoord)> = Vec::with_capacity(192);
                    // Always include unemitted semantic anchors and their fluent Wernicke continuations!
                    for anc in &unemitted_anchors {
                        if seen.insert(anc.token_id) {
                            if let Some(e) = vocab.lexicon.get(&anc.token_id) {
                                list.push((e.hash, e.text.as_str(), e.coord));
                            }
                        }
                        let anc_u32 = to_wernicke_id(anc.token_id);
                        for (h, _) in vocab
                            .predicted_continuations_for_lang(WERNICKE_BOUNDARY_ID, anc_u32, lang)
                            .into_iter()
                            .take(4)
                        {
                            if h != BROCA_EOS_TOKEN_ID && seen.insert(h) {
                                if let Some(e) = vocab.lexicon.get(&h) {
                                    if lang == LangTag::Mixed
                                        || e.lang_tag == lang
                                        || e.lang_tag == LangTag::Mixed
                                    {
                                        list.push((e.hash, e.text.as_str(), e.coord));
                                    }
                                }
                            }
                        }
                    }
                    // Include statistically learned owner style endings & frequent owner words.
                    for &oh in owner_eos_top.iter().chain(owner_vocab_top.iter()) {
                        if seen.insert(oh) {
                            if let Some(e) = vocab.lexicon.get(&oh) {
                                if lang == LangTag::Mixed
                                    || e.lang_tag == lang
                                    || e.lang_tag == LangTag::Mixed
                                {
                                    list.push((e.hash, e.text.as_str(), e.coord));
                                }
                            }
                        }
                    }
                    for &item in &clause_crt_top {
                        if seen.insert(item.0) {
                            list.push(item);
                        }
                    }
                    for (h, _) in vocab
                        .predicted_continuations_for_lang(p2_u32, p1_u32, lang)
                        .into_iter()
                        .take(48)
                    {
                        if h != BROCA_EOS_TOKEN_ID && seen.insert(h) {
                            if let Some(e) = vocab.lexicon.get(&h) {
                                if lang == LangTag::Mixed
                                    || e.lang_tag == lang
                                    || e.lang_tag == LangTag::Mixed
                                {
                                    list.push((e.hash, e.text.as_str(), e.coord));
                                }
                            }
                        }
                    }
                    if let Some(syn) = synapses_opt {
                        if prev_id != BROCA_EOS_TOKEN_ID {
                            for edge in syn.outgoing_sorted(LayerId::L2Concept, prev_id).into_iter().take(24) {
                                if seen.insert(edge.dst_key) {
                                    if let Some(e) = vocab.lexicon.get(&edge.dst_key) {
                                        if lang == LangTag::Mixed
                                            || e.lang_tag == lang
                                            || e.lang_tag == LangTag::Mixed
                                        {
                                            list.push((e.hash, e.text.as_str(), e.coord));
                                        }
                                    }
                                }
                            }
                        }
                    }
                    list
                } else {
                    Vec::new()
                };
                let eval_slice: &[(u64, &str, TorusCoord)] = if use_shortlist {
                    &step_shortlist
                } else {
                    &candidates
                };

                let depth = ((global_pos % 10) + 1) as u8;
                let anchor_scale = (512 - babble).clamp(128, 512);
                let remaining_slots = effective_cap.saturating_sub(global_pos);
                let anchor_urgent = remaining_slots <= unemitted_count;
                let near_clause_end = is_last_clause
                    && unemitted_count == 0
                    && (token_ids.len() >= 3 || remaining_slots <= 2);
                let prev_is_owner_eos = owner_gain > 0
                    && prev_id != BROCA_EOS_TOKEN_ID
                    && vocab.owner_style.owner_ending_score_q8(p2_u32, p1_u32) > 0;
                for &(cand_id, cand_text, cand_coord) in eval_slice {
                    let cand_u32 = to_wernicke_id(cand_id);
                    let syn_tri_spec = self.lookup_weight_trigram_lang(
                        lang, clause_key, prev2_id, prev_id, cand_id,
                    );
                    let syn_bi_spec = self.lookup_weight_trigram_lang(
                        lang,
                        clause_key,
                        BROCA_EOS_TOKEN_ID,
                        prev_id,
                        cand_id,
                    ) / 2;
                    let syn_tri_gen = if prev_id != BROCA_EOS_TOKEN_ID {
                        (self.lookup_weight_trigram_lang(lang, 0, prev2_id, prev_id, cand_id) * 3)
                            / 4
                    } else {
                        0
                    };
                    let syn_bi_gen = if prev_id != BROCA_EOS_TOKEN_ID {
                        self.lookup_weight_trigram_lang(
                            lang,
                            0,
                            BROCA_EOS_TOKEN_ID,
                            prev_id,
                            cand_id,
                        ) / 3
                    } else {
                        0
                    };
                    let l2_prior = synapses_opt
                        .and_then(|s| s.get(LayerId::L2Concept, prev_id, cand_id))
                        .map(|e| (e.weight.raw() as i32) / 8)
                        .unwrap_or(0);

                    let lex_torus = MultiEpgTorus::encode_coord(cand_coord, Gear16::from_raw(192));
                    let pos_torus = MultiEpgTorus::encode_coord(
                        cand_coord.permute_depth(depth),
                        Gear16::from_raw(144),
                    );
                    let cand_torus = MultiEpgTorus::bundle(&[lex_torus, pos_torus]);
                    let sem_align = (residual.dot(&cand_torus) / 5120).clamp(-224, 320) as i32;
                    let coherent_rings = crt_coherent_rings(active_target, &cand_coord, 96);

                    // v0.8.1 Syntax-Interleaved Semantic Anchor Boost (immediately cleared once emitted!):
                    // Moderate base pull + strong bonus when syntactically fluent or after a function word,
                    // while letting Wernicke particle/connector bridges interleave naturally between anchors.
                    let matched_unemitted = unemitted_anchors
                        .iter()
                        .find(|a| a.token_id == cand_id)
                        .copied();
                    let wernicke_raw =
                        vocab.score_transition_q8_for_lang(p2_u32, p1_u32, cand_u32, lang);
                    let wernicke_step = if babble < 48 {
                        (wernicke_raw * (48 - babble)) / 64
                    } else {
                        0
                    };
                    let cand_is_filler = vocab.is_filler_or_function_hash(cand_id, lang);

                    let mut is_anchor_bridge = false;
                    let anchor_boost_q8 = if let Some(anc) = matched_unemitted {
                        let base = (96 + (anc.idf_q8 / 4)).clamp(112, 224);
                        let fluent_fit = if wernicke_raw >= 104 || prev_id == BROCA_EOS_TOKEN_ID {
                            96
                        } else if filler_streak >= 1 {
                            64
                        } else {
                            0
                        };
                        let urgency = if anchor_urgent { 160 } else { 0 };
                        ((base + fluent_fit + urgency) * anchor_scale) / 512
                    } else if unemitted_count > 0 && babble < 64 && !anchor_urgent {
                        // Fluent syntactic bridge token (e.g. Korean particle or English prep/verb)
                        // connecting `prev` cleanly into an unemitted semantic anchor!
                        let bridges_to_anchor = wernicke_raw >= 104
                            && unemitted_anchors.iter().any(|anc| {
                                vocab.score_transition_q8_for_lang(
                                    p1_u32,
                                    cand_u32,
                                    to_wernicke_id(anc.token_id),
                                    lang,
                                ) >= 104
                            });
                        if bridges_to_anchor && filler_streak < 2 {
                            is_anchor_bridge = true;
                            (136 * anchor_scale) / 512
                        } else {
                            0
                        }
                    } else {
                        0
                    };

                    // v0.8.1 Consecutive low-IDF filler/function-word damping (blocks 3+ filler chains).
                    let filler_penalty = if cand_is_filler && matched_unemitted.is_none() {
                        if filler_streak >= 2 {
                            -224
                        } else if !plan.anchors.is_empty()
                            && vocab.token_idf_q8(cand_u32, lang) <= 96
                            && wernicke_raw < 104
                        {
                            -64
                        } else {
                            0
                        }
                    } else {
                        0
                    };

                    // v0.8.1 Pure-integer statistical OwnerStyleProfile guidance (zero hardcoded rules!):
                    // Contrasts owner-observed EOS endings against non-owner corpus EOS endings
                    // near clause closure so Broca naturally adopts the owner's speech register.
                    let owner_step = if owner_gain > 0 {
                        vocab
                            .owner_style
                            .owner_transition_bonus_q8(p2_u32, p1_u32, cand_u32)
                    } else {
                        0
                    };
                    let owner_end_boost = if owner_gain > 0
                        && near_clause_end
                        && !prev_is_owner_eos
                        && !token_ids.contains(&cand_id)
                    {
                        let end_sc = vocab.owner_style.owner_ending_score_q8(p1_u32, cand_u32);
                        if end_sc > 0 {
                            let final_slot_boost = if remaining_slots <= 2 { 192 } else { 96 };
                            (end_sc * 2) + ((final_slot_boost * owner_gain) / 256)
                        } else if vocab.is_corpus_eos_token_for_lang(cand_id, lang)
                            && !owner_eos_top.is_empty()
                        {
                            // Pure statistical contrast: gently dampen non-owner corpus endings when
                            // the owner consistently ends sentences differently.
                            -((owner_gain * 180) / 256)
                        } else {
                            0
                        }
                    } else {
                        0
                    };

                    let gen_syntax = syn_tri_gen + syn_bi_gen;
                    let gated_gen_syntax = if coherent_rings >= 10 || matched_unemitted.is_some() {
                        gen_syntax.clamp(-256, 320)
                    } else {
                        (gen_syntax / 16).clamp(-48, 16)
                    };
                    let off_topic_penalty = if coherent_rings < 10
                        && matched_unemitted.is_none()
                        && !is_anchor_bridge
                        && owner_end_boost <= 0
                    {
                        -((160 * (256 - (babble / 2).min(200))) / 256)
                    } else {
                        0
                    };

                    let repeat_penalty = if cand_id == prev_id {
                        -384
                    } else if clause_emitted_pairs.iter().any(|&(id, _)| id == cand_id) {
                        -240
                    } else if token_ids.contains(&cand_id) {
                        -128
                    } else {
                        0
                    };

                    let noise = sample_babble_noise(rng, babble);
                    let sem_scaled = (sem_align * (512 - babble / 2)) / 512;
                    let total_score = syn_tri_spec
                        + syn_bi_spec
                        + gated_gen_syntax
                        + l2_prior
                        + wernicke_step
                        + anchor_boost_q8
                        + filler_penalty
                        + owner_step
                        + owner_end_boost
                        + sem_scaled
                        + off_topic_penalty
                        + repeat_penalty
                        + noise;

                    if total_score > best_score {
                        best_score = total_score;
                        best_id = cand_id;
                        best_text = Some(cand_text);
                        best_coord = cand_coord;
                    }
                }

                if best_id == BROCA_EOS_TOKEN_ID {
                    if is_last_clause {
                        let tr = BrocaTransition {
                            lang,
                            residual_hash: clause_key,
                            prev2_token_id: prev2_id,
                            prev_token_id: prev_id,
                            next_token_id: BROCA_EOS_TOKEN_ID,
                        };
                        transitions.push(tr);
                        trace.push(TraceEntry {
                            tick,
                            layer: LayerId::L1Token,
                            src_key: clause_key ^ prev_id,
                            dst_key: BROCA_EOS_TOKEN_ID,
                            phase_delta: [0i16; NUM_PRIMES],
                            strength: Gear16::ONE,
                        });
                        terminated_by_eos = true;
                    }
                    break;
                }

                let tr = BrocaTransition {
                    lang,
                    residual_hash: clause_key,
                    prev2_token_id: prev2_id,
                    prev_token_id: prev_id,
                    next_token_id: best_id,
                };
                transitions.push(tr);
                trace.push(TraceEntry {
                    tick,
                    layer: LayerId::L1Token,
                    src_key: clause_key ^ prev_id ^ prev2_id.rotate_left(7),
                    dst_key: best_id,
                    phase_delta: [0i16; NUM_PRIMES],
                    strength: Gear16::ONE,
                });

                if let Some(txt) = best_text {
                    token_ids.push(best_id);
                    tokens.push(txt.to_string());
                    emitted_pairs.push((best_id, best_coord));
                    clause_emitted_pairs.push((best_id, best_coord));
                    // Immediately clear boost for any anchor just verbalized (prevents repetition!).
                    for anc in &plan.anchors.anchors {
                        if anc.token_id == best_id {
                            emitted_anchors.insert(anc.token_id);
                        } else if !emitted_anchors.contains(&anc.token_id) {
                            let anc_coord = vocab
                                .lexicon
                                .get(&anc.token_id)
                                .map(|e| e.coord)
                                .unwrap_or_else(|| TorusCoord::from_hash(anc.token_id));
                            if coord_cosine_sim_q8(&best_coord, &anc_coord) >= 224 {
                                emitted_anchors.insert(anc.token_id);
                            }
                        }
                    }
                    if vocab.is_filler_or_function_hash(best_id, lang) {
                        filler_streak = filler_streak.saturating_add(1);
                    } else {
                        filler_streak = 0;
                    }
                    prev2_id = prev_id;
                    prev_id = best_id;
                } else {
                    break;
                }
            }
        }

        // Record implicit closing boundary transition when capacity ended cleanly without EOS.
        if !terminated_by_eos && !token_ids.is_empty() {
            let last_key = transitions
                .last()
                .map(|t| t.residual_hash)
                .unwrap_or_else(|| fnv1a_64(&plan.combined_torus.dominant_coord().phases));
            transitions.push(BrocaTransition {
                lang,
                residual_hash: last_key,
                prev2_token_id: prev2_id,
                prev_token_id: prev_id,
                next_token_id: BROCA_EOS_TOKEN_ID,
            });
        }

        let text = tokens.join(" ");
        self.total_utterances = self.total_utterances.saturating_add(1);
        self.last_utterance = text.clone();

        BrocaUtterance {
            lang,
            token_ids,
            tokens,
            text,
            transitions,
            target_coord: plan.combined_torus.dominant_coord(),
            babble_rate_q8: babble,
            clauses_planned,
            anchors: plan.anchors.clone(),
        }
    }

    /// Dual-Reward Arcuate Fasciculus self-listening closed loop (default target complexity band `4..=10`).
    pub fn self_listen_step(
        &mut self,
        target_torus: &MultiEpgTorus,
        utterance: BrocaUtterance,
        vocab: &Vocab,
        cortex: &mut PredictiveCortex,
    ) -> SelfListenOutcome {
        self.self_listen_step_with_complexity(
            target_torus,
            utterance,
            vocab,
            cortex,
            BROCA_TARGET_LEN_MAX,
        )
    }

    /// Dual-Reward + Semantic Anchor Coverage Arcuate Fasciculus self-listening closed loop (`v0.8.1`):
    /// - `fidelity_q8        = cosine_sim_q8(target_torus, wernicke_reconstructed)`
    /// - `anchor_coverage_q8 = utterance.anchors.coverage_q8(&utterance.token_ids, vocab)`
    /// - `fluency_q8         = vocab.score_syntactic_fluency_hashes_q8_for_lang(...) + owner_style_bonus`
    /// - When anchors exist: `net_reward = (fidelity*4 + anchor_coverage*3 + effective_fluency*3)/10 - brevity_cost`
    /// - Otherwise:          `net_reward = (fidelity*3 + effective_fluency*2)/5 - brevity_cost`
    /// - Applies retrospective `PAM`/`PPL1`, Wernicke auditory prediction-error rehearsal, and missing-anchor
    ///   reinforcement onto 2nd-order `motor_syntax_synapses` + 128-step `EligibilityTrace`.
    pub fn self_listen_step_with_complexity(
        &mut self,
        target_torus: &MultiEpgTorus,
        utterance: BrocaUtterance,
        vocab: &Vocab,
        cortex: &mut PredictiveCortex,
        target_complexity: usize,
    ) -> SelfListenOutcome {
        let pairs: Vec<(u64, TorusCoord)> = utterance
            .token_ids
            .iter()
            .map(|&id| {
                let coord = vocab
                    .lexicon
                    .get(&id)
                    .map(|e| e.coord)
                    .unwrap_or_else(|| TorusCoord::from_hash(id));
                (id, coord)
            })
            .collect();

        let reconstructed_torus = wernicke_encode_sequence(&pairs);
        let reconstructed = reconstructed_torus.dominant_coord();
        let fidelity_q8 = target_torus
            .similarity_q8(&reconstructed_torus)
            .raw() as i32;

        // Pure-integer language-specific Wernicke syntactic fluency axis (`0..=256`).
        let lang = utterance.lang;
        let fluency_q8 = if vocab.has_syntax_tables_for_lang(lang) {
            vocab.score_syntactic_fluency_hashes_q8_for_lang(&utterance.token_ids, lang)
        } else {
            // Fallback for bare legacy unit callers that never observed syntax sentences:
            // score purely from existing L2 concept bigrams.
            let mut l2_hits = 0i32;
            let mut l2_steps = 0i32;
            for win in utterance.token_ids.windows(2) {
                l2_steps += 1;
                if let Some(edge) = cortex.synapses.get(LayerId::L2Concept, win[0], win[1]) {
                    if edge.weight.raw() > 0 {
                        l2_hits += 1;
                    }
                }
            }
            if l2_steps > 0 {
                ((l2_hits * 256) / l2_steps).clamp(0, 256)
            } else {
                128
            }
        };

        // Pure-integer statistical owner speech-style bonus (0 when owner_turns_seen < min_turns).
        let emitted_u32: Vec<u32> = utterance
            .token_ids
            .iter()
            .filter(|&&h| h != BROCA_EOS_TOKEN_ID)
            .map(|&h| token_id_from_hash(h))
            .collect();
        let owner_style_bonus_q8 = vocab.owner_style.owner_style_bonus_q8(&emitted_u32);
        let effective_fluency_q8 = (fluency_q8 + owner_style_bonus_q8).min(256);

        // Pure-integer IDF-weighted semantic anchor coverage (`0..=256`, `256` when anchorless).
        let anchor_coverage_q8 = utterance.anchors.coverage_q8(&utterance.token_ids, vocab);

        // Excess-only brevity penalty above target complexity (`4..=10`) so particles & endings thrive!
        let allowed_len = target_complexity.clamp(BROCA_TARGET_LEN_MIN, BROCA_TARGET_LEN_MAX) as i32;
        let len_excess = (utterance.tokens.len() as i32 - allowed_len).max(0);
        let brevity_cost_q8 = len_excess * BROCA_BREVITY_PENALTY_Q8;

        // Reward fusion incorporating IDF semantic anchor coverage & owner speech-style resonance.
        let net_reward_q8 = if !utterance.anchors.is_empty() {
            (fidelity_q8 * 4 + anchor_coverage_q8 * 3 + effective_fluency_q8 * 3) / 10
                - brevity_cost_q8
        } else {
            (fidelity_q8 * 3 + effective_fluency_q8 * 2) / 5 - brevity_cost_q8
        };
        let passed = !utterance.tokens.is_empty()
            && net_reward_q8 >= BROCA_SELF_LISTEN_PASS_Q8
            && (utterance.anchors.is_empty() || anchor_coverage_q8 >= BROCA_ANCHOR_COVERAGE_PASS_Q8);

        let (pam_q8, ppl1_q8) = if passed {
            (net_reward_q8.clamp(96, 256), 0)
        } else {
            (0, (256 - net_reward_q8.max(0)).clamp(64, 256))
        };

        // Dual-reward retrospective synapse update + Arcuate auditory prediction-error rehearsal.
        let mut synapses_updated = self.reinforce_transitions_arcuate(
            &utterance.transitions,
            target_torus,
            vocab,
            pam_q8,
            ppl1_q8,
            fidelity_q8,
        );

        // Missing-anchor Self-Repair priming: reinforce omitted anchors into the clause's
        // motor-syntax transitions so 1x Self-Repair immediately pulls them into the utterance!
        if !utterance.anchors.is_empty() && anchor_coverage_q8 < 224 {
            let missing = utterance.anchors.missing_anchors(&utterance.token_ids);
            let clause_key = utterance
                .transitions
                .first()
                .map(|t| t.residual_hash)
                .unwrap_or_else(|| fnv1a_64(&utterance.target_coord.phases));
            for (idx, anc) in missing.into_iter().take(4).enumerate() {
                let (p2, p1) = if idx == 0 {
                    (BROCA_EOS_TOKEN_ID, BROCA_EOS_TOKEN_ID)
                } else if let Some(tr) = utterance.transitions.get(idx.min(utterance.transitions.len() - 1)) {
                    (tr.prev2_token_id, tr.prev_token_id)
                } else {
                    (BROCA_EOS_TOKEN_ID, BROCA_EOS_TOKEN_ID)
                };
                self.update_synapse_trigram_lang(lang, clause_key, p2, p1, anc.token_id, 72, true);
                synapses_updated += 1;
            }
        }

        // Apply matching PAM/PPL1 to the cortex's 128-step EligibilityTrace.
        if cortex.trace.len > 0 {
            cortex.apply_delayed_reward(
                Gear16::from_raw(pam_q8.min(i16::MAX as i32) as i16),
                Gear16::from_raw(ppl1_q8.min(i16::MAX as i32) as i16),
                Some("broca_self_listen"),
            );
        }

        self.total_self_listens = self.total_self_listens.saturating_add(1);
        if passed {
            self.passed_self_listens = self.passed_self_listens.saturating_add(1);
        }
        self.last_fidelity_q8 = fidelity_q8;
        self.last_fluency_q8 = fluency_q8;

        SelfListenOutcome {
            utterance,
            reconstructed,
            fidelity_q8,
            fluency_q8,
            anchor_coverage_q8,
            fluency_bonus_q8: fluency_q8,
            brevity_cost_q8,
            net_reward_q8,
            passed,
            pam_q8,
            ppl1_q8,
            synapses_updated,
        }
    }

    /// Retrospectively reinforce (`PAM`) or suppress (`PPL1`) a sequence of 2nd-order Broca transitions
    /// (used directly by both self-listening and the 2-cortex referential game).
    pub fn reinforce_transitions(
        &mut self,
        transitions: &[BrocaTransition],
        pam_q8: i32,
        ppl1_q8: i32,
    ) -> usize {
        if transitions.is_empty() {
            return 0;
        }
        let n = transitions.len();
        let mut updated = 0usize;
        for (i, tr) in transitions.iter().enumerate() {
            let dist_from_end = (n - 1 - i) as i32;
            let decay_num = (8 - dist_from_end.min(6)).max(2);
            let delta = if pam_q8 > 0 {
                (pam_q8 * decay_num) / 16
            } else {
                -((ppl1_q8 * decay_num) / 20)
            };
            self.update_synapse_trigram_lang(
                tr.lang,
                tr.residual_hash,
                tr.prev2_token_id,
                tr.prev_token_id,
                tr.next_token_id,
                delta,
                pam_q8 > 0,
            );
            self.update_synapse_trigram_lang(
                tr.lang,
                tr.residual_hash,
                BROCA_EOS_TOKEN_ID,
                tr.prev_token_id,
                tr.next_token_id,
                delta / 2,
                pam_q8 > 0,
            );
            // Train residual-agnostic 2nd-order & 1st-order syntax ONLY when `prev != BOS`
            // so no single concept's starter word hijacks unrelated target concepts.
            if tr.prev_token_id != BROCA_EOS_TOKEN_ID {
                self.update_synapse_trigram_lang(
                    tr.lang,
                    0,
                    tr.prev2_token_id,
                    tr.prev_token_id,
                    tr.next_token_id,
                    (delta * 3) / 4,
                    pam_q8 > 0,
                );
                self.update_synapse_trigram_lang(
                    tr.lang,
                    0,
                    BROCA_EOS_TOKEN_ID,
                    tr.prev_token_id,
                    tr.next_token_id,
                    delta / 3,
                    pam_q8 > 0,
                );
            }
            updated += 1;
        }
        updated
    }

    /// Dual-Reward + Arcuate Fasciculus predictive-coding transition trainer (bilingual KO/EN):
    /// - Reinforces language-specific Wernicke-fluent transitions with `PAM`
    /// - Suppresses ungrammatical jumps (`step_fluency == 0`) with local `PPL1`
    /// - Projects Wernicke's corpus-learned expected continuation (when aligned with `target_torus`)
    ///   back into Broca's 2nd-order motor-syntax synapses (zero hardcoded grammar rules).
    fn reinforce_transitions_arcuate(
        &mut self,
        transitions: &[BrocaTransition],
        target_torus: &MultiEpgTorus,
        vocab: &Vocab,
        pam_q8: i32,
        ppl1_q8: i32,
        fidelity_q8: i32,
    ) -> usize {
        if transitions.is_empty() {
            return 0;
        }
        let lang = transitions[0].lang;
        if !vocab.has_syntax_tables_for_lang(lang) {
            return self.reinforce_transitions(transitions, pam_q8, ppl1_q8);
        }

        let n = transitions.len();
        let mut updated = 0usize;

        for (i, tr) in transitions.iter().enumerate() {
            let p2 = to_wernicke_id(tr.prev2_token_id);
            let p1 = to_wernicke_id(tr.prev_token_id);
            let nx = to_wernicke_id(tr.next_token_id);
            let step_fluency = vocab.score_transition_q8_for_lang(p2, p1, nx, tr.lang);
            let has_syntax_prior = vocab.has_syntax_prior_for_lang(p1, nx, tr.lang);

            let dist_from_end = (n - 1 - i) as i32;
            let decay_num = (8 - dist_from_end.min(6)).max(2);

            if step_fluency >= 104 || !has_syntax_prior {
                let delta = if step_fluency >= 104 {
                    if pam_q8 > 0 {
                        ((pam_q8 * decay_num) / 14) + (step_fluency / 12)
                    } else {
                        14
                    }
                } else if pam_q8 > 0 {
                    (pam_q8 * decay_num) / 16
                } else {
                    -((ppl1_q8 * decay_num) / 20)
                };
                let inc_hit = delta > 0;
                self.update_synapse_trigram_lang(
                    tr.lang,
                    tr.residual_hash,
                    tr.prev2_token_id,
                    tr.prev_token_id,
                    tr.next_token_id,
                    delta,
                    inc_hit,
                );
                self.update_synapse_trigram_lang(
                    tr.lang,
                    tr.residual_hash,
                    BROCA_EOS_TOKEN_ID,
                    tr.prev_token_id,
                    tr.next_token_id,
                    delta / 2,
                    inc_hit,
                );
                if tr.prev_token_id != BROCA_EOS_TOKEN_ID {
                    self.update_synapse_trigram_lang(
                        tr.lang,
                        0,
                        tr.prev2_token_id,
                        tr.prev_token_id,
                        tr.next_token_id,
                        (delta * 3) / 4,
                        inc_hit,
                    );
                    self.update_synapse_trigram_lang(
                        tr.lang,
                        0,
                        BROCA_EOS_TOKEN_ID,
                        tr.prev_token_id,
                        tr.next_token_id,
                        delta / 3,
                        inc_hit,
                    );
                }
                updated += 1;
            } else {
                let suppress = -((ppl1_q8.max(128) * decay_num) / 16).clamp(24, 96);
                self.update_synapse_trigram_lang(
                    tr.lang,
                    tr.residual_hash,
                    tr.prev2_token_id,
                    tr.prev_token_id,
                    tr.next_token_id,
                    suppress,
                    false,
                );
                if tr.prev_token_id != BROCA_EOS_TOKEN_ID {
                    self.update_synapse_trigram_lang(
                        tr.lang,
                        0,
                        tr.prev2_token_id,
                        tr.prev_token_id,
                        tr.next_token_id,
                        suppress / 2,
                        false,
                    );
                }
                updated += 1;

                let conts = vocab.predicted_continuations_for_lang(p2, p1, tr.lang);
                let mut best_correction: Option<(u64, Option<u64>, i32)> = None;
                for (cand_h, cand_flu) in conts.into_iter().take(24) {
                    if cand_h == tr.next_token_id {
                        continue;
                    }
                    if cand_h == BROCA_EOS_TOKEN_ID {
                        if tr.prev_token_id != BROCA_EOS_TOKEN_ID && fidelity_q8 >= 180 {
                            let sc = cand_flu + (fidelity_q8 - 160);
                            if best_correction.is_none_or(|(_, _, bs)| sc > bs) {
                                best_correction = Some((BROCA_EOS_TOKEN_ID, None, sc));
                            }
                        }
                        continue;
                    }
                    let cand_align = token_torus_alignment(target_torus, vocab, cand_h);
                    let cand_u32 = token_id_from_hash(cand_h);
                    let mut best_hop: Option<(u64, i32)> = None;
                    for (hop_h, hop_flu) in vocab
                        .predicted_continuations_for_lang(p1, cand_u32, tr.lang)
                        .into_iter()
                        .take(12)
                    {
                        if hop_h == BROCA_EOS_TOKEN_ID {
                            continue;
                        }
                        let hop_align = token_torus_alignment(target_torus, vocab, hop_h);
                        if hop_align > 16 {
                            let hsc = hop_align + hop_flu / 4;
                            if best_hop.is_none_or(|(_, bh)| hsc > bh) {
                                best_hop = Some((hop_h, hsc));
                            }
                        }
                    }

                    let hop_bonus = best_hop.map(|(_, s)| s).unwrap_or(0);
                    if cand_align > 10 || hop_bonus > 24 {
                        let total_sc = cand_align * 2 + hop_bonus + cand_flu / 3;
                        if best_correction.is_none_or(|(_, _, bs)| total_sc > bs) {
                            best_correction =
                                Some((cand_h, best_hop.map(|(h, _)| h), total_sc));
                        }
                    }
                }

                if let Some((corr_h, bridge_next_opt, _)) = best_correction {
                    let nudge = 48;
                    self.update_synapse_trigram_lang(
                        tr.lang,
                        tr.residual_hash,
                        tr.prev2_token_id,
                        tr.prev_token_id,
                        corr_h,
                        nudge,
                        true,
                    );
                    self.update_synapse_trigram_lang(
                        tr.lang,
                        tr.residual_hash,
                        BROCA_EOS_TOKEN_ID,
                        tr.prev_token_id,
                        corr_h,
                        nudge / 2,
                        true,
                    );
                    if tr.prev_token_id != BROCA_EOS_TOKEN_ID {
                        self.update_synapse_trigram_lang(
                            tr.lang,
                            0,
                            tr.prev2_token_id,
                            tr.prev_token_id,
                            corr_h,
                            (nudge * 2) / 3,
                            true,
                        );
                        self.update_synapse_trigram_lang(
                            tr.lang,
                            0,
                            BROCA_EOS_TOKEN_ID,
                            tr.prev_token_id,
                            corr_h,
                            nudge / 3,
                            true,
                        );
                    }
                    updated += 1;

                    if let Some(bridge_h) = bridge_next_opt {
                        if corr_h != BROCA_EOS_TOKEN_ID {
                            self.update_synapse_trigram_lang(
                                tr.lang,
                                tr.residual_hash,
                                tr.prev_token_id,
                                corr_h,
                                bridge_h,
                                36,
                                true,
                            );
                            self.update_synapse_trigram_lang(
                                tr.lang,
                                0,
                                tr.prev_token_id,
                                corr_h,
                                bridge_h,
                                24,
                                true,
                            );
                            updated += 1;
                        }
                    }
                }
            }
        }

        updated
    }

    /// Offline Sleep Replay consolidation for Broca 2nd-order motor-syntax synapses:
    /// locks high-confidence recurring transitions (`consolidated = true`) and prunes weak babbling noise.
    pub fn sleep_consolidate_synapses(&mut self) -> BrocaSleepSummary {
        let synapses_before = self.motor_syntax_synapses.len();
        for syn in &mut self.motor_syntax_synapses {
            if syn.weight_q8 >= BROCA_CONSOLIDATE_WEIGHT_Q8 && syn.hits >= 2 {
                syn.consolidated = true;
            }
            syn.weight_q8 = syn
                .weight_q8
                .clamp(-BROCA_MAX_WEIGHT_Q8, BROCA_MAX_WEIGHT_Q8);
        }
        let mut pruned = 0usize;
        self.motor_syntax_synapses.retain(|syn| {
            let keep = syn.consolidated
                || syn.weight_q8 >= BROCA_PRUNE_WEIGHT_Q8
                || (syn.weight_q8 > 0 && syn.hits >= 2);
            if !keep {
                pruned += 1;
            }
            keep
        });
        self.rebuild_index();
        let consolidated_count = self.consolidated_count();
        BrocaSleepSummary {
            synapses_before,
            synapses_after: self.motor_syntax_synapses.len(),
            consolidated_count,
            pruned_count: pruned,
        }
    }
}

#[inline]
fn crt_coherent_rings(torus: &MultiEpgTorus, coord: &TorusCoord, min_raw: i16) -> u8 {
    let mut hits = 0u8;
    for (&off, &phase) in RING_OFFSETS.iter().zip(coord.phases.iter()) {
        if torus.bins[off + (phase as usize)].raw() >= min_raw {
            hits += 1;
        }
    }
    hits
}

/// Zero-allocation O(12) integer ring energy probe for fast large-vocabulary candidate shortlisting.
#[inline]
fn crt_ring_energy(torus: &MultiEpgTorus, coord: &TorusCoord) -> i32 {
    let mut sum = 0i32;
    for (&off, &phase) in RING_OFFSETS.iter().zip(coord.phases.iter()) {
        sum += torus.bins[off + (phase as usize)].raw() as i32;
    }
    sum
}

#[inline]
fn to_wernicke_id(hash: u64) -> u32 {
    if hash == BROCA_EOS_TOKEN_ID {
        WERNICKE_BOUNDARY_ID
    } else {
        token_id_from_hash(hash)
    }
}

fn token_torus_alignment(target_torus: &MultiEpgTorus, vocab: &Vocab, token_hash: u64) -> i32 {
    let coord = vocab
        .lexicon
        .get(&token_hash)
        .map(|e| e.coord)
        .unwrap_or_else(|| TorusCoord::from_hash(token_hash));
    let probe = MultiEpgTorus::encode_coord(coord, Gear16::from_raw(192));
    (target_torus.dot(&probe) / 8192).clamp(-192, 224) as i32
}

#[inline]
fn sample_babble_noise(rng: &mut SplitMix64, babble_rate_q8: i32) -> i32 {
    if babble_rate_q8 <= 0 {
        return 0;
    }
    let span = (babble_rate_q8 as u64) * 2 + 1;
    let raw = (rng.next_u64() % span) as i32;
    raw - babble_rate_q8
}

/// Built-in 50-sentence Korean syntax grounding corpus covering Physics, Math, Topology,
/// Formal Verification, and everyday causal compound sentences (`Premise -> Conclusion`).
/// Particles, connectives, and predicates appear as natural space-separated tokens so Wernicke
/// learns Korean statistical transitions purely from corpus exposure (zero hardcoded grammar rules).
pub const KOREAN_SYNTAX_CORPUS: &[&str] = &[
    // --- Physics & Conservation Laws (16 sentences) ---
    "외력 이 없기 때문에 운동량 은 보존된다",
    "달 의 인력 때문에 바다 에서 파도 가 발생한다",
    "달 의 인력 으로 파도 가 발생한다",
    "닫힌 계 에서는 에너지 의 총합 이 항상 보존된다",
    "에너지 는 형태 가 변하기 때문에 총량 이 보존된다",
    "좌표 가 순환 하기 때문에 운동량 은 보존된다",
    "라그랑지안 이 좌표 에 무관 하므로 운동량 이 보존된다",
    "대칭 텐서 와 반대칭 텐서 의 축약 은 0 으로 사라진다",
    "텐서 의 인덱스 가 3회 중복 되면 규약 위반 으로 기각된다",
    "차원 이 일치 하지 않기 때문에 오류 공식 은 기각된다",
    "질량 이 클수록 물체 의 중력 이 커진다",
    "빛 은 진공 에서 일정한 속도 로 진행한다",
    "마찰 이 작용 하기 때문에 물체 의 속도 가 줄어든다",
    "힘 이 질량 과 가속도 의 곱 으로 결정된다",
    "열 이 높은 곳 에서 낮은 곳 으로 흐른다",
    "압력 이 높아지기 때문에 기체 의 부피 가 줄어든다",
    // --- Mathematics, Topology & Formal Proof (14 sentences) ---
    "사슬 복합체 에서 경계 의 제곱 이 0 이므로 호몰로지 가 성립한다",
    "원환면 torus 의 호몰로지 는 베티 수 2 로 성립한다",
    "클라인 병 의 호몰로지 는 비틀림 2 를 가진다",
    "구면 의 호몰로지 는 비틀림 이 없기 때문에 0 으로 성립한다",
    "그뢰브너 기저 로 나눈 나머지 가 0 이므로 소속 이 증명된다",
    "행렬식 이 0 이 아니므로 역행렬 이 존재한다",
    "다항식 의 미분 으로 도함수 가 계산된다",
    "방정식 의 근 이 대입 검증 을 통과 하므로 해 가 성립한다",
    "정리 가 형식 검증 을 통과 했기 때문에 소뇌 에 저장된다",
    "거짓 추측 은 형식 검증 에서 모순 이 발견 되어 기각된다",
    "합동식 의 나머지 가 일치 하기 때문에 수론 정리 가 성립한다",
    "소수 토러스 의 회전 은 노름 을 보존 한다",
    "기저핵 이 소뇌 직관 을 선택 하므로 응답 이 빨라진다",
    "시상 이 핵심 채널 만 라우팅 하기 때문에 에너지 가 절약된다",
    // --- Nature & Everyday Causal Compound Sentences (20 sentences) ---
    "사과 는 나무 에서 자라는 과일 이다",
    "태양 의 빛 으로 식물 은 산소 를 만든다",
    "광합성 이 일어나기 때문에 숲 에서 산소 가 만들어진다",
    "구름 이 무거워지기 때문에 하늘 에서 비 가 내린다",
    "온도 가 낮아지기 때문에 물 은 얼음 으로 변한다",
    "온도 가 높아지기 때문에 얼음 은 물 로 녹는다",
    "바람 이 불기 때문에 바다 에 물결 이 일어난다",
    "비 가 내리기 때문에 땅 이 촉촉 하게 젖는다",
    "씨앗 이 물 과 빛 을 받기 때문에 싹 이 자란다",
    "지구 가 자전 하기 때문에 낮 과 밤 이 바뀐다",
    "지구 가 공전 하기 때문에 계절 이 순서 대로 변한다",
    "봄 이 오기 때문에 산 과 들 에 꽃 이 핀다",
    "겨울 이 오기 때문에 찬 바람 과 눈 이 내린다",
    "강물 은 산 에서 바다 로 계속 흐른다",
    "불 은 산소 가 필요 하기 때문에 공기 가 없으면 꺼진다",
    "소리 는 공기 의 진동 으로 귀 에 전달된다",
    "거울 은 빛 을 반사 하기 때문에 모습 이 비친다",
    "자석 은 철 을 끌어당기기 때문에 금속 이 붙는다",
    "수면 이 기억 을 정리 하기 때문에 핵심 지식 이 남는다",
    "브로카 가 자가 청취 로 학습 하기 때문에 문장 이 자연스러워진다",
];

/// Compact default Korean syntax grounding seed (used automatically when `/babble` runs before `/ground`).
pub const DEFAULT_KOREAN_GROUNDING: &[&str] = &[
    "외력 이 없기 때문에 운동량 은 보존된다",
    "달 의 인력 으로 파도 가 발생한다",
    "사과 는 나무 에서 자라는 과일 이다",
    "태양 의 빛 으로 식물 은 산소 를 만든다",
    "원환면 torus 의 호몰로지 는 베티 수 2 로 성립한다",
    "다항식 의 미분 으로 도함수 가 계산된다",
    "구름 이 무거워지기 때문에 하늘 에서 비 가 내린다",
    "온도 가 낮아지기 때문에 물 은 얼음 으로 변한다",
];

/// Ground `brain`'s Wernicke transition tables, lexicon, L2/L3 synapses, and Hippocampus CA3
/// with the full 50-sentence Korean syntax corpus, followed by automatic `sleep_consolidate(16)`.
pub fn ground_korean_syntax(brain: &mut GearCortex) -> GroundSyntaxReport {
    let mut tokens_observed = 0usize;
    let mut engrams_encoded = 0usize;

    for &sent in KOREAN_SYNTAX_CORPUS {
        let hashes = brain.lang.ingest_syntax_sentence(&mut brain.cortex, sent);
        tokens_observed += hashes.len();

        // Store declarative Korean knowledge in Hippocampus CA3 keyed by content cues
        // so `/talk` can recall the internal semantic torus cleanly.
        let cue_coords: Vec<TorusCoord> = sent
            .split_whitespace()
            .filter(|w| !is_function_particle(w))
            .map(|w| TorusCoord::from_hash(LanguageChannel::token_hash(w)))
            .collect();
        let words: Vec<&str> = sent.split_whitespace().collect();
        let sent_torus = wernicke_encode_words(&words);
        let sent_coord = sent_torus.dominant_coord();
        brain.cortex.tick = brain.cortex.tick.saturating_add(1);
        brain.hippocampus_ca3.encode_oneshot_with_cues(
            &sent_coord,
            &cue_coords,
            format!("[Syntax] {sent}"),
            224,
            true,
            brain.cortex.tick,
        );
        engrams_encoded += 1;
    }

    let sleep_report = brain.sleep_consolidate(16);
    let all_ch24_stable = sleep_report.all_ch24_stable
        && brain.lang.verify_ch24()
        && brain.broca.verify_ch24();

    GroundSyntaxReport {
        sentences_ingested: KOREAN_SYNTAX_CORPUS.len(),
        tokens_observed,
        vocab_size: brain.lang.vocab_size(),
        bigrams_learned: brain.lang.word_bigrams.len(),
        trigrams_learned: brain.lang.word_trigrams.len(),
        engrams_encoded,
        sleep_report,
        all_ch24_stable,
    }
}

/// Ensure Wernicke (`lang` + L2/L3 synapses + n-gram tables) has Korean lexical/syntactic grounding
/// before babble training or referential games, returning target `(label, words, ClausePlan)` items.
pub fn ensure_korean_grounding(brain: &mut GearCortex) -> Vec<(String, Vec<String>, ClausePlan)> {
    if brain.lang.syntax_sentences_seen == 0 {
        for &sent in DEFAULT_KOREAN_GROUNDING {
            brain.lang.ingest_syntax_sentence(&mut brain.cortex, sent);
        }
    }

    let mut targets = Vec::new();

    // 1. Include verified consolidated lemmas if present (for math/physics theorem verbalization).
    for lemma in brain.cortex.lemmas.iter().take(2) {
        let words: Vec<String> = lemma
            .conclusion
            .split(|c: char| c.is_whitespace() || matches!(c, ',' | '.' | '(' | ')' | '[' | ']'))
            .filter(|s| !s.is_empty())
            .take(6)
            .map(|s| s.to_string())
            .collect();
        if !words.is_empty() {
            for w in &words {
                let h = LanguageChannel::token_hash(w);
                brain.lang.lexicon.entry(h).or_insert_with(|| crate::lang::LexemeEntry {
                    hash: h,
                    text: w.clone(),
                    coord: TorusCoord::from_hash(h),
                    count: 2,
                    familiarity: Gear16::HALF,
                    consolidated: false,
                    lang_tag: BilingualTokenizer::detect_token_lang(w),
                });
            }
            let refs: Vec<&str> = words.iter().map(|s| s.as_str()).collect();
            let plan = BrocaArea::plan_clauses_from_words(&refs);
            targets.push((lemma.signature.clone(), words, plan));
        }
    }

    // 2. Include grounded Korean syntax targets (spanning single clauses and causal compound clauses).
    for &sent in DEFAULT_KOREAN_GROUNDING {
        let words: Vec<String> = sent.split_whitespace().map(|s| s.to_string()).collect();
        for w in &words {
            let h = LanguageChannel::token_hash(w);
            brain.lang.lexicon.entry(h).or_insert_with(|| crate::lang::LexemeEntry {
                hash: h,
                text: w.clone(),
                coord: TorusCoord::from_hash(h),
                count: 2,
                familiarity: Gear16::HALF,
                consolidated: false,
                lang_tag: BilingualTokenizer::detect_token_lang(w),
            });
        }
        let refs: Vec<&str> = words.iter().map(|s| s.as_str()).collect();
        let plan = BrocaArea::plan_clauses_from_words(&refs);
        targets.push((sent.to_string(), words, plan));
    }

    targets
}

/// Evaluation metric ONLY (never used during Broca emission):
/// checks whether an emitted utterance combines at least one particle/connective token
/// with a corpus-attested sentence-ending predicate token (`token -> EOS` count > 0).
fn is_grammatical_particle_predicate_utterance(utterance: &BrocaUtterance, vocab: &Vocab) -> bool {
    if utterance.tokens.len() < 3 {
        return false;
    }
    let has_particle_or_conn = utterance.tokens.iter().any(|t| is_function_particle(t));
    let has_eos_ending = utterance
        .token_ids
        .last()
        .is_some_and(|&id| vocab.is_corpus_eos_token(id));
    has_particle_or_conn && has_eos_ending
}

fn is_function_particle(word: &str) -> bool {
    matches!(
        word,
        "은" | "는"
            | "이"
            | "가"
            | "을"
            | "를"
            | "의"
            | "로"
            | "으로"
            | "에"
            | "에서"
            | "에서는"
            | "와"
            | "과"
            | "때문에"
            | "따라서"
            | "이므로"
            | "이면"
            | "그리고"
    )
}

/// Run `rounds` of Dual-Reward Arcuate Fasciculus self-listening babbling training on `brain`,
/// annealing integer babble noise from exploration to exploitation and measuring early vs late
/// semantic fidelity (`fidelity_q8`), syntactic fluency (`fluency_q8`), grammatical particle+predicate
/// ratio, and direct before/after utterances on the same target concept.
pub fn babble_train(brain: &mut GearCortex, rounds: u32) -> BabbleTrainReport {
    let effective_rounds = rounds.max(8);
    let targets = ensure_korean_grounding(brain);
    let target_count = targets.len().max(1);
    let half = (effective_rounds / 2).max(1);

    // Track the same target concept (index 0) at early vs late stage for honest before/after comparison!
    let showcase_idx = 0usize;
    let showcase_target = targets[showcase_idx].0.clone();
    let mut early_sample_utt = String::new();
    let mut late_sample_utt = String::new();

    let mut early_fid_sum: i64 = 0;
    let mut early_flu_sum: i64 = 0;
    let mut early_len_sum: i64 = 0;
    let mut early_gram_hits: u32 = 0;
    let mut early_n: u32 = 0;

    let mut late_fid_sum: i64 = 0;
    let mut late_flu_sum: i64 = 0;
    let mut late_len_sum: i64 = 0;
    let mut late_gram_hits: u32 = 0;
    let mut late_n: u32 = 0;
    let mut pass_count: u32 = 0;

    for r in 0..effective_rounds {
        let t_idx = (r as usize) % target_count;
        let (_label, _words, plan) = &targets[t_idx];

        // Two-phase integer babble annealing:
        // - Early half: high exploration (`360 -> 64`) -> genuinely noisy/telegraphic babbling
        // - Late half: convergence exploitation (`48 -> 4`) -> emergent 2nd-order Korean syntax
        let babble_q8 = if r < half {
            let early_rem = (half.saturating_sub(1).saturating_sub(r)) as i64;
            let early_den = half.saturating_sub(1).max(1) as i64;
            (64 + (296 * early_rem) / early_den) as i32
        } else {
            let late_span = effective_rounds.saturating_sub(half).max(1);
            let late_idx = r - half;
            let late_rem = (late_span.saturating_sub(1).saturating_sub(late_idx)) as i64;
            let late_den = late_span.saturating_sub(1).max(1) as i64;
            (4 + (44 * late_rem) / late_den) as i32
        };

        brain.cortex.tick = brain.cortex.tick.saturating_add(1);
        let tick = brain.cortex.tick;
        let max_len = plan.target_complexity.clamp(BROCA_TARGET_LEN_MIN, BROCA_TARGET_LEN_MAX);
        let utt = brain.broca.emit_clause_plan(
            plan,
            &brain.lang,
            Some(&brain.cortex.synapses),
            &mut brain.rng,
            &mut brain.cortex.trace,
            tick,
            babble_q8,
            max_len,
        );
        let gram_ok = is_grammatical_particle_predicate_utterance(&utt, &brain.lang);
        let out = brain.broca.self_listen_step_with_complexity(
            &plan.combined_torus,
            utt,
            &brain.lang,
            &mut brain.cortex,
            plan.target_complexity,
        );

        if out.passed {
            pass_count += 1;
        }
        let len_q8 = (out.utterance.tokens.len() as i64) * (GEAR_SCALE as i64);
        if r < half {
            early_fid_sum += out.fidelity_q8 as i64;
            early_flu_sum += out.fluency_q8 as i64;
            early_len_sum += len_q8;
            if gram_ok {
                early_gram_hits += 1;
            }
            early_n += 1;
            if t_idx == showcase_idx && early_sample_utt.is_empty() {
                early_sample_utt = out.utterance.text.clone();
            }
        } else {
            late_fid_sum += out.fidelity_q8 as i64;
            late_flu_sum += out.fluency_q8 as i64;
            late_len_sum += len_q8;
            if gram_ok {
                late_gram_hits += 1;
            }
            late_n += 1;
            if t_idx == showcase_idx {
                late_sample_utt = out.utterance.text.clone();
            }
        }
    }

    if late_sample_utt.is_empty() {
        late_sample_utt = brain.broca.last_utterance.clone();
    }

    let early_avg_fidelity_q8 = if early_n > 0 {
        (early_fid_sum / (early_n as i64)) as i32
    } else {
        0
    };
    let late_avg_fidelity_q8 = if late_n > 0 {
        (late_fid_sum / (late_n as i64)) as i32
    } else {
        early_avg_fidelity_q8
    };
    let early_avg_fluency_q8 = if early_n > 0 {
        (early_flu_sum / (early_n as i64)) as i32
    } else {
        0
    };
    let late_avg_fluency_q8 = if late_n > 0 {
        (late_flu_sum / (late_n as i64)) as i32
    } else {
        early_avg_fluency_q8
    };
    let early_grammar_ratio_pct = (early_gram_hits * 100).checked_div(early_n).unwrap_or(0);
    let late_grammar_ratio_pct = (late_gram_hits * 100).checked_div(late_n).unwrap_or(0);
    let early_avg_len_q8 = if early_n > 0 {
        (early_len_sum / (early_n as i64)) as i32
    } else {
        0
    };
    let late_avg_len_q8 = if late_n > 0 {
        (late_len_sum / (late_n as i64)) as i32
    } else {
        early_avg_len_q8
    };

    BabbleTrainReport {
        rounds: effective_rounds,
        early_avg_fidelity_q8,
        late_avg_fidelity_q8,
        early_avg_fluency_q8,
        late_avg_fluency_q8,
        early_grammar_ratio_pct,
        late_grammar_ratio_pct,
        early_avg_len_q8,
        late_avg_len_q8,
        pass_count,
        active_broca_synapses: brain.broca.motor_syntax_synapses.len(),
        sample_target: showcase_target,
        early_sample_utterance: early_sample_utt,
        sample_utterance: late_sample_utt,
        all_ch24_stable: brain.broca.verify_ch24()
            && brain.lang.verify_ch24()
            && brain.stats().all_ch24_stable,
    }
}

/// 2-Cortex Referential Communication Game (v0.7 Dual-Reward upgraded):
/// - Only `speaker` sees the secret target `ClausePlan` (SVO/causal proposition or verified Lemma).
/// - `speaker` emits a 1D token sequence `S` via `speaker.broca`.
/// - `listener` receives ONLY `S` and selects among the candidate pool via Wernicke + L3 synapses.
/// - Correct selection + Wernicke fluency rewards BOTH cortices (`PAM`); mismatch suppresses (`PPL1`).
pub fn run_referential_game(
    speaker: &mut GearCortex,
    listener: &mut GearCortex,
    rounds: u32,
) -> ReferentialReport {
    let effective_rounds = rounds.max(8);
    let spk_targets = ensure_korean_grounding(speaker);
    let _ = ensure_korean_grounding(listener);

    let pool: Vec<(String, Vec<String>, ClausePlan, u64)> = spk_targets
        .into_iter()
        .take(6)
        .map(|(label, words, plan)| {
            let key = fnv1a_64(label.as_bytes());
            for w in &words {
                let h = LanguageChannel::token_hash(w);
                listener
                    .lang
                    .lexicon
                    .entry(h)
                    .or_insert_with(|| crate::lang::LexemeEntry {
                        hash: h,
                        text: w.clone(),
                        coord: TorusCoord::from_hash(h),
                        count: 2,
                        familiarity: Gear16::HALF,
                        consolidated: false,
                        lang_tag: BilingualTokenizer::detect_token_lang(w),
                    });
            }
            (label, words, plan, key)
        })
        .collect();

    let n_targets = pool.len().max(1);
    let half = effective_rounds / 2;
    let mut early_hits: u32 = 0;
    let mut early_n: u32 = 0;
    let mut late_hits: u32 = 0;
    let mut late_n: u32 = 0;
    let mut early_len_sum: i64 = 0;
    let mut late_len_sum: i64 = 0;
    let mut early_flu_sum: i64 = 0;
    let mut late_flu_sum: i64 = 0;
    let mut sample_exchanges: Vec<String> = Vec::new();

    for r in 0..effective_rounds {
        let target_idx = (r as usize) % n_targets;
        let (target_label, _, target_plan, target_key) = &pool[target_idx];

        let babble_q8 = if r < half {
            let early_rem = (half.saturating_sub(1).saturating_sub(r)) as i64;
            let early_den = half.saturating_sub(1).max(1) as i64;
            (56 + (304 * early_rem) / early_den) as i32
        } else {
            let late_span = effective_rounds.saturating_sub(half).max(1);
            let late_idx = r - half;
            let late_rem = (late_span.saturating_sub(1).saturating_sub(late_idx)) as i64;
            let late_den = late_span.saturating_sub(1).max(1) as i64;
            (6 + (40 * late_rem) / late_den) as i32
        };

        speaker.cortex.tick = speaker.cortex.tick.saturating_add(1);
        let tick = speaker.cortex.tick;
        let max_len = target_plan
            .target_complexity
            .clamp(BROCA_TARGET_LEN_MIN, BROCA_TARGET_LEN_MAX);
        let utt = speaker.broca.emit_clause_plan(
            target_plan,
            &speaker.lang,
            Some(&speaker.cortex.synapses),
            &mut speaker.rng,
            &mut speaker.cortex.trace,
            tick,
            babble_q8,
            max_len,
        );

        let fluency_q8 = listener
            .lang
            .score_syntactic_fluency_hashes_q8(&utt.token_ids);

        // Listener receives ONLY `utt.token_ids` and chooses the best candidate from `pool`.
        let heard_pairs: Vec<(u64, TorusCoord)> = utt
            .token_ids
            .iter()
            .map(|&id| {
                let c = listener
                    .lang
                    .lexicon
                    .get(&id)
                    .map(|e| e.coord)
                    .unwrap_or_else(|| TorusCoord::from_hash(id));
                (id, c)
            })
            .collect();
        let heard_torus = wernicke_encode_sequence(&heard_pairs);

        let mut best_cand_idx = 0usize;
        let mut best_cand_score = i32::MIN;
        for (c_idx, (_, _, cand_plan, cand_key)) in pool.iter().enumerate() {
            let wernicke_sim = heard_torus
                .similarity_q8(&cand_plan.combined_torus)
                .raw() as i32;
            let mut assoc_score = 0i32;
            for &tid in &utt.token_ids {
                if let Some(edge) =
                    listener.cortex.synapses.get(LayerId::L3Relation, tid, *cand_key)
                {
                    assoc_score += (edge.weight.raw() as i32) / 4;
                }
            }
            let listener_noise = if r < half {
                sample_babble_noise(&mut listener.rng, (babble_q8 / 2).min(180))
            } else {
                0
            };
            let score = wernicke_sim + assoc_score + listener_noise;
            if score > best_cand_score {
                best_cand_score = score;
                best_cand_idx = c_idx;
            }
        }

        let guessed_key = pool[best_cand_idx].3;
        let success = best_cand_idx == target_idx;
        let len_excess = (utt.tokens.len() as i32 - (max_len as i32)).max(0);
        let brevity_pen = len_excess * BROCA_BREVITY_PENALTY_Q8;

        if success {
            let pam = ((256 * 3 + fluency_q8 * 2) / 5 - brevity_pen).clamp(128, 256);
            speaker.broca.reinforce_transitions_arcuate(
                &utt.transitions,
                &target_plan.combined_torus,
                &speaker.lang,
                pam,
                0,
                220,
            );
            for &tid in &utt.token_ids {
                listener.cortex.synapses.update_weight(
                    LayerId::L3Relation,
                    tid,
                    *target_key,
                    [0i16; NUM_PRIMES],
                    Gear16::from_raw(64),
                    true,
                );
            }
            listener.cortex.pam = Gear16::from_raw(pam as i16);
            speaker.cortex.pam = Gear16::from_raw(pam as i16);
        } else {
            let ppl1 = 192;
            speaker.broca.reinforce_transitions_arcuate(
                &utt.transitions,
                &target_plan.combined_torus,
                &speaker.lang,
                0,
                ppl1,
                96,
            );
            for &tid in &utt.token_ids {
                listener.cortex.synapses.update_weight(
                    LayerId::L3Relation,
                    tid,
                    guessed_key,
                    [0i16; NUM_PRIMES],
                    Gear16::from_raw(-48),
                    false,
                );
            }
            listener.cortex.ppl1 = Gear16::from_raw(ppl1 as i16);
            speaker.cortex.ppl1 = Gear16::from_raw(ppl1 as i16);
        }

        let len_q8 = (utt.tokens.len() as i64) * (GEAR_SCALE as i64);
        if r < half {
            early_n += 1;
            if success {
                early_hits += 1;
            }
            early_len_sum += len_q8;
            early_flu_sum += fluency_q8 as i64;
        } else {
            late_n += 1;
            if success {
                late_hits += 1;
            }
            late_len_sum += len_q8;
            late_flu_sum += fluency_q8 as i64;
        }

        if r == 0
            || r + 1 == effective_rounds
            || (r + 2 == effective_rounds && sample_exchanges.len() < 3)
        {
            sample_exchanges.push(format!(
                "R{}: 목표=\"{}\" -> 화자발화=\"{}\" (유창성={}) -> 청자선택=\"{}\" ({})",
                r + 1,
                target_label,
                utt.text,
                format_q8(fluency_q8),
                pool[best_cand_idx].0,
                if success { "PASS/PAM" } else { "MISS/PPL1" }
            ));
        }
    }

    let early_success_pct = (early_hits * 100).checked_div(early_n).unwrap_or(0);
    let late_success_pct = (late_hits * 100).checked_div(late_n).unwrap_or(0);
    let early_avg_len_q8 = if early_n > 0 {
        (early_len_sum / (early_n as i64)) as i32
    } else {
        0
    };
    let late_avg_len_q8 = if late_n > 0 {
        (late_len_sum / (late_n as i64)) as i32
    } else {
        0
    };
    let early_avg_fluency_q8 = if early_n > 0 {
        (early_flu_sum / (early_n as i64)) as i32
    } else {
        0
    };
    let late_avg_fluency_q8 = if late_n > 0 {
        (late_flu_sum / (late_n as i64)) as i32
    } else {
        0
    };

    ReferentialReport {
        rounds: effective_rounds,
        num_targets: n_targets,
        early_success_pct,
        late_success_pct,
        total_successes: early_hits + late_hits,
        early_avg_len_q8,
        late_avg_len_q8,
        early_avg_fluency_q8,
        late_avg_fluency_q8,
        sample_exchanges,
        all_ch24_stable: speaker.broca.verify_ch24()
            && listener.broca.verify_ch24()
            && speaker.lang.verify_ch24()
            && listener.lang.verify_ch24()
            && speaker.stats().all_ch24_stable
            && listener.stats().all_ch24_stable,
    }
}

/// Conversational Broca Closed Loop (`/talk <문장>`):
/// 1. Understand `user_input` through Wernicke & run full `cognitive_cycle`
///    (Thalamus -> Hippocampus CA3 -> Cerebellum / DeepL4 / Math / Physics / Prover).
/// 2. Construct an internal 1-or-2 clause [`ClausePlan`] purely as 12-prime torus vectors
///    (zero hardcoded templates copied to output).
/// 3. Emit response purely via [`BrocaArea::emit_clause_plan`] (`motor_syntax_synapses`).
/// 4. Immediately run Dual-Reward `self_listen_step`; if below fidelity/fluency threshold,
///    execute **1x automatic Self-Repair** re-emission leveraging the `PPL1` + Arcuate correction!
pub fn talk_with_broca(brain: &mut GearCortex, user_input: &str) -> TalkReport {
    let trimmed = user_input.trim();
    if brain.lang.syntax_sentences_seen == 0 {
        let _ = ensure_korean_grounding(brain);
    }

    // 1. Run full integrated cognitive cycle (Thalamus, Hippocampus CA3, Cerebellum, Basal Ganglia, L4).
    let cycle = brain.cognitive_cycle(trimmed);

    // 1b. Observe owner utterance into Wernicke & real-time OwnerStyleProfile (pure statistical, zero templates).
    brain.lang.observe_owner_dialogue(&mut brain.cortex, trimmed);

    // 2. Build internal thought ClausePlan purely as 12-prime torus vectors + high-IDF SemanticAnchorSet.
    let plan = build_internal_thought_plan(brain, trimmed, &cycle);
    let max_len = plan
        .target_complexity
        .clamp(BROCA_TARGET_LEN_MIN, BROCA_TARGET_LEN_MAX);

    // 3. First Broca motor emission purely from learned 2nd-order `motor_syntax_synapses`.
    brain.cortex.tick = brain.cortex.tick.saturating_add(1);
    let tick1 = brain.cortex.tick;
    let draft1 = brain.broca.emit_clause_plan(
        &plan,
        &brain.lang,
        Some(&brain.cortex.synapses),
        &mut brain.rng,
        &mut brain.cortex.trace,
        tick1,
        12,
        max_len,
    );
    let sl1 = brain.broca.self_listen_step_with_complexity(
        &plan.combined_torus,
        draft1,
        &brain.lang,
        &mut brain.cortex,
        plan.target_complexity,
    );

    let initial_utterance = sl1.utterance.text.clone();
    let initial_fidelity_q8 = sl1.fidelity_q8;
    let initial_fluency_q8 = sl1.fluency_q8;

    // 4. Automatic 1x Self-Repair if semantic fidelity, anchor coverage, or Wernicke fluency fell below threshold!
    let needs_repair = !sl1.passed
        || sl1.fluency_q8 < BROCA_SELF_REPAIR_FLUENCY_Q8
        || sl1.fidelity_q8 < BROCA_SELF_REPAIR_FIDELITY_Q8
        || (!plan.anchors.is_empty() && sl1.anchor_coverage_q8 < BROCA_SELF_REPAIR_ANCHOR_Q8);

    let (final_sl, self_repaired) = if needs_repair {
        brain.broca.total_self_repairs = brain.broca.total_self_repairs.saturating_add(1);
        brain.cortex.tick = brain.cortex.tick.saturating_add(1);
        let tick2 = brain.cortex.tick;
        let draft2 = brain.broca.emit_clause_plan(
            &plan,
            &brain.lang,
            Some(&brain.cortex.synapses),
            &mut brain.rng,
            &mut brain.cortex.trace,
            tick2,
            4,
            max_len,
        );
        let sl2 = brain.broca.self_listen_step_with_complexity(
            &plan.combined_torus,
            draft2,
            &brain.lang,
            &mut brain.cortex,
            plan.target_complexity,
        );
        if sl2.net_reward_q8 >= sl1.net_reward_q8 {
            (sl2, true)
        } else {
            (sl1, true)
        }
    } else {
        (sl1, false)
    };

    // Reinforce Thalamus Broca gain & Basal Ganglia BrocaSpeak slot cleanly.
    brain.thalamus.update_gain_from_feedback(
        CognitiveChannel::Broca.index(),
        final_sl.pam_q8,
        final_sl.ppl1_q8,
    );
    let bg_idx = CognitiveStrategy::BrocaSpeak.index();
    brain.basal_ganglia.strategy_counts[bg_idx] =
        brain.basal_ganglia.strategy_counts[bg_idx].saturating_add(1);
    brain.basal_ganglia.reinforce_decision(
        cycle.strategy.state_bucket,
        CognitiveStrategy::BrocaSpeak,
        final_sl.pam_q8,
        final_sl.ppl1_q8,
    );

    let all_ch24_stable = cycle.all_ch24_stable
        && brain.broca.verify_ch24()
        && brain.lang.verify_ch24()
        && brain.thalamus.verify_ch24()
        && brain.basal_ganglia.verify_ch24()
        && brain.stats().all_ch24_stable;

    TalkReport {
        user_input: trimmed.to_string(),
        target_lang: plan.lang,
        cycle,
        clauses_planned: plan.clauses.len().max(1),
        initial_utterance,
        initial_fidelity_q8,
        initial_fluency_q8,
        utterance: final_sl.utterance.text,
        fidelity_q8: final_sl.fidelity_q8,
        fluency_q8: final_sl.fluency_q8,
        anchor_coverage_q8: final_sl.anchor_coverage_q8,
        net_reward_q8: final_sl.net_reward_q8,
        self_repaired,
        passed: final_sl.passed,
        pam_q8: final_sl.pam_q8,
        ppl1_q8: final_sl.ppl1_q8,
        all_ch24_stable,
    }
}

/// Compact default English syntax grounding seed (used only if English Broca runs before corpus ingest).
pub const DEFAULT_ENGLISH_GROUNDING: &[&str] = &[
    "momentum is conserved when no external force acts",
    "the moon pulls the ocean and creates waves",
    "an apple is a sweet fruit from a tree",
    "sunlight helps plants produce oxygen in the forest",
    "water becomes ice when the temperature drops",
    "rain falls from heavy clouds onto the earth",
    "energy changes form and stays conserved",
    "sleep organizes memory and keeps core knowledge",
];

/// Speak directly from a 12-prime torus coordinate `target` in the requested language (`Ko` / `En`)
/// via bilingual Broca motor-syntax emission + Dual-Reward self-listening + 1x Self-Repair.
pub fn speak_in_lang(
    brain: &mut GearCortex,
    target: &TorusCoord,
    lang: LangTag,
) -> SelfListenOutcome {
    ensure_lang_syntax_ready(brain, lang);
    let plan = build_plan_from_coord_for_lang(brain, target, lang);
    let max_len = plan
        .target_complexity
        .clamp(BROCA_TARGET_LEN_MIN, BROCA_TARGET_LEN_MAX);

    brain.cortex.tick = brain.cortex.tick.saturating_add(1);
    let tick1 = brain.cortex.tick;
    let draft1 = brain.broca.emit_clause_plan(
        &plan,
        &brain.lang,
        Some(&brain.cortex.synapses),
        &mut brain.rng,
        &mut brain.cortex.trace,
        tick1,
        10,
        max_len,
    );
    let sl1 = brain.broca.self_listen_step_with_complexity(
        &plan.combined_torus,
        draft1,
        &brain.lang,
        &mut brain.cortex,
        plan.target_complexity,
    );

    let needs_repair = !sl1.passed
        || sl1.fluency_q8 < BROCA_SELF_REPAIR_FLUENCY_Q8
        || sl1.fidelity_q8 < BROCA_SELF_REPAIR_FIDELITY_Q8
        || (!plan.anchors.is_empty() && sl1.anchor_coverage_q8 < BROCA_SELF_REPAIR_ANCHOR_Q8);
    if needs_repair {
        brain.broca.total_self_repairs = brain.broca.total_self_repairs.saturating_add(1);
        brain.cortex.tick = brain.cortex.tick.saturating_add(1);
        let tick2 = brain.cortex.tick;
        let draft2 = brain.broca.emit_clause_plan(
            &plan,
            &brain.lang,
            Some(&brain.cortex.synapses),
            &mut brain.rng,
            &mut brain.cortex.trace,
            tick2,
            2,
            max_len,
        );
        let sl2 = brain.broca.self_listen_step_with_complexity(
            &plan.combined_torus,
            draft2,
            &brain.lang,
            &mut brain.cortex,
            plan.target_complexity,
        );
        if sl2.net_reward_q8 >= sl1.net_reward_q8 {
            return sl2;
        }
    }
    sl1
}

/// Dual-Reward bilingual babble training specifically for `lang` (`Ko` or `En`), sourcing targets
/// from ingested `[Parallel]` / `[Syntax]` CA3 engrams (falling back to compact built-in seeds).
pub fn babble_train_for_lang(
    brain: &mut GearCortex,
    rounds: u32,
    lang: LangTag,
) -> BabbleTrainReport {
    ensure_lang_syntax_ready(brain, lang);
    let effective_rounds = rounds.max(8);

    // Collect grounded target clauses in `lang` from CA3 `[Dialogue]`, `[Parallel]`, and `[Syntax]` engrams first.
    let dialogue_prefix = match lang {
        LangTag::En => "[Dialogue:EN] ",
        LangTag::Ko | LangTag::Mixed => "[Dialogue:KO] ",
    };
    let mut targets: Vec<(String, ClausePlan)> = Vec::new();
    for engram in brain.hippocampus_ca3.engrams.iter().rev() {
        if targets.len() >= 14 {
            break;
        }
        if let Some(body) = engram.payload_summary.strip_prefix(dialogue_prefix) {
            if let Some((_q_s, a_s)) = body.split_once(" ||| ") {
                let tok = brain.lang.tokenizer.tokenize_readonly(a_s.trim(), Some(lang));
                if tok.tokens.len() >= 3 && tok.tokens.len() <= 12 {
                    let refs: Vec<&str> = tok.tokens.iter().map(|s| s.as_str()).collect();
                    let plan = BrocaArea::plan_clauses_from_words_for_lang(&refs, &brain.lang, lang);
                    targets.push((tok.tokens.join(" "), plan));
                }
            }
        } else if let Some(body) = engram.payload_summary.strip_prefix("[Parallel] ") {
            if let Some((ko_s, en_s)) = body.split_once(" ||| ") {
                let raw = match lang {
                    LangTag::En => en_s.trim(),
                    LangTag::Ko | LangTag::Mixed => ko_s.trim(),
                };
                let tok = brain.lang.tokenizer.tokenize_readonly(raw, Some(lang));
                if tok.tokens.len() >= 3 {
                    let refs: Vec<&str> = tok.tokens.iter().map(|s| s.as_str()).collect();
                    let plan = BrocaArea::plan_clauses_from_words_for_lang(&refs, &brain.lang, lang);
                    targets.push((tok.tokens.join(" "), plan));
                }
            }
        } else if lang == LangTag::Ko {
            if let Some(body) = engram.payload_summary.strip_prefix("[Syntax] ") {
                let words: Vec<&str> = body.split_whitespace().collect();
                if words.len() >= 3 {
                    let plan =
                        BrocaArea::plan_clauses_from_words_for_lang(&words, &brain.lang, LangTag::Ko);
                    targets.push((body.to_string(), plan));
                }
            }
        }
    }

    if targets.is_empty() {
        let seeds: &[&str] = match lang {
            LangTag::En => DEFAULT_ENGLISH_GROUNDING,
            LangTag::Ko | LangTag::Mixed => DEFAULT_KOREAN_GROUNDING,
        };
        for &sent in seeds {
            let tok = brain.lang.tokenizer.tokenize_readonly(sent, Some(lang));
            let refs: Vec<&str> = tok.tokens.iter().map(|s| s.as_str()).collect();
            let plan = BrocaArea::plan_clauses_from_words_for_lang(&refs, &brain.lang, lang);
            targets.push((tok.tokens.join(" "), plan));
        }
    }

    let target_count = targets.len().max(1);
    let half = (effective_rounds / 2).max(1);
    let showcase_target = targets[0].0.clone();
    let mut early_sample_utt = String::new();
    let mut late_sample_utt = String::new();

    let mut early_fid_sum: i64 = 0;
    let mut early_flu_sum: i64 = 0;
    let mut early_len_sum: i64 = 0;
    let mut early_gram_hits: u32 = 0;
    let mut early_n: u32 = 0;
    let mut late_fid_sum: i64 = 0;
    let mut late_flu_sum: i64 = 0;
    let mut late_len_sum: i64 = 0;
    let mut late_gram_hits: u32 = 0;
    let mut late_n: u32 = 0;
    let mut pass_count: u32 = 0;

    for r in 0..effective_rounds {
        let t_idx = (r as usize) % target_count;
        let (_label, plan) = &targets[t_idx];
        let babble_q8 = if r < half {
            let early_rem = (half.saturating_sub(1).saturating_sub(r)) as i64;
            let early_den = half.saturating_sub(1).max(1) as i64;
            (64 + (296 * early_rem) / early_den) as i32
        } else {
            let late_span = effective_rounds.saturating_sub(half).max(1);
            let late_idx = r - half;
            let late_rem = (late_span.saturating_sub(1).saturating_sub(late_idx)) as i64;
            let late_den = late_span.saturating_sub(1).max(1) as i64;
            (4 + (44 * late_rem) / late_den) as i32
        };

        brain.cortex.tick = brain.cortex.tick.saturating_add(1);
        let tick = brain.cortex.tick;
        let max_len = plan
            .target_complexity
            .clamp(BROCA_TARGET_LEN_MIN, BROCA_TARGET_LEN_MAX);
        let utt = brain.broca.emit_clause_plan(
            plan,
            &brain.lang,
            Some(&brain.cortex.synapses),
            &mut brain.rng,
            &mut brain.cortex.trace,
            tick,
            babble_q8,
            max_len,
        );
        let gram_ok = if lang == LangTag::En {
            utt.tokens.len() >= 3
                && utt
                    .token_ids
                    .last()
                    .is_some_and(|&id| brain.lang.is_corpus_eos_token_for_lang(id, LangTag::En))
        } else {
            is_grammatical_particle_predicate_utterance(&utt, &brain.lang)
        };
        let out = brain.broca.self_listen_step_with_complexity(
            &plan.combined_torus,
            utt,
            &brain.lang,
            &mut brain.cortex,
            plan.target_complexity,
        );
        if out.passed {
            pass_count += 1;
        }
        let len_q8 = (out.utterance.tokens.len() as i64) * (GEAR_SCALE as i64);
        if r < half {
            early_fid_sum += out.fidelity_q8 as i64;
            early_flu_sum += out.fluency_q8 as i64;
            early_len_sum += len_q8;
            if gram_ok {
                early_gram_hits += 1;
            }
            early_n += 1;
            if t_idx == 0 && early_sample_utt.is_empty() {
                early_sample_utt = out.utterance.text.clone();
            }
        } else {
            late_fid_sum += out.fidelity_q8 as i64;
            late_flu_sum += out.fluency_q8 as i64;
            late_len_sum += len_q8;
            if gram_ok {
                late_gram_hits += 1;
            }
            late_n += 1;
            if t_idx == 0 {
                late_sample_utt = out.utterance.text.clone();
            }
        }
    }

    if late_sample_utt.is_empty() {
        late_sample_utt = brain.broca.last_utterance.clone();
    }

    BabbleTrainReport {
        rounds: effective_rounds,
        early_avg_fidelity_q8: if early_n > 0 { (early_fid_sum / early_n as i64) as i32 } else { 0 },
        late_avg_fidelity_q8: if late_n > 0 { (late_fid_sum / late_n as i64) as i32 } else { 0 },
        early_avg_fluency_q8: if early_n > 0 { (early_flu_sum / early_n as i64) as i32 } else { 0 },
        late_avg_fluency_q8: if late_n > 0 { (late_flu_sum / late_n as i64) as i32 } else { 0 },
        early_grammar_ratio_pct: (early_gram_hits * 100).checked_div(early_n).unwrap_or(0),
        late_grammar_ratio_pct: (late_gram_hits * 100).checked_div(late_n).unwrap_or(0),
        early_avg_len_q8: if early_n > 0 { (early_len_sum / early_n as i64) as i32 } else { 0 },
        late_avg_len_q8: if late_n > 0 { (late_len_sum / late_n as i64) as i32 } else { 0 },
        pass_count,
        active_broca_synapses: brain.broca.motor_syntax_synapses.len(),
        sample_target: showcase_target,
        early_sample_utterance: early_sample_utt,
        sample_utterance: late_sample_utt,
        all_ch24_stable: brain.broca.verify_ch24()
            && brain.lang.verify_ch24()
            && brain.stats().all_ch24_stable,
    }
}

/// Conversational bilingual Broca closed loop (`/talk-ko <문장>` / `/talk-en <sentence>`).
pub fn talk_in_lang(
    brain: &mut GearCortex,
    user_input: &str,
    target_lang: LangTag,
) -> TalkReport {
    let trimmed = user_input.trim();
    let detected = BilingualTokenizer::detect_lang(trimmed);
    if target_lang == LangTag::Ko && detected != LangTag::En && brain.lang.parallel_pairs_seen == 0 {
        return talk_with_broca(brain, trimmed);
    }
    let observe_owner = detected == target_lang || detected == LangTag::Mixed;
    translate_via_torus_inner(brain, trimmed, target_lang, observe_owner)
}

/// Cross-Lingual 12-Prime Torus Translation & Bilingual Broca Emission (`/translate <ko|en> <문장>`):
/// 1. Reads `input` through Wernicke onto the shared 12-prime semantic torus.
/// 2. Projects the semantic torus into `target_lang` purely via aligned 12-prime coordinates,
///    `[Parallel]` Hippocampus CA3 engrams, and IDF-filtered cross-lingual `L3Relation` bridges.
/// 3. Emits `target_lang` purely via [`BrocaArea::emit_clause_plan`] with Dual-Reward
///    `fidelity + anchor_coverage + score_syntactic_fluency_q8_for_lang(target_lang)` and 1x Self-Repair.
pub fn translate_via_torus(
    brain: &mut GearCortex,
    input: &str,
    target_lang: LangTag,
) -> TalkReport {
    translate_via_torus_inner(brain, input, target_lang, false)
}

fn translate_via_torus_inner(
    brain: &mut GearCortex,
    input: &str,
    target_lang: LangTag,
    observe_owner_style: bool,
) -> TalkReport {
    let trimmed = input.trim();
    ensure_lang_syntax_ready(brain, target_lang);

    // 1. Run integrated cognitive cycle on input for Thalamus/CA3/BasalGanglia routing.
    let cycle = brain.cognitive_cycle(trimmed);
    if observe_owner_style {
        brain.lang.observe_owner_dialogue(&mut brain.cortex, trimmed);
    }

    // 2. Lift input onto shared 12-prime semantic torus & plan target-language ClausePlan with IDF anchors.
    let plan = build_cross_lingual_plan(brain, trimmed, target_lang, &cycle);
    let max_len = plan
        .target_complexity
        .clamp(BROCA_TARGET_LEN_MIN, BROCA_TARGET_LEN_MAX);

    // 3. Emit via bilingual Broca motor-syntax synapses.
    brain.cortex.tick = brain.cortex.tick.saturating_add(1);
    let tick1 = brain.cortex.tick;
    let draft1 = brain.broca.emit_clause_plan(
        &plan,
        &brain.lang,
        Some(&brain.cortex.synapses),
        &mut brain.rng,
        &mut brain.cortex.trace,
        tick1,
        10,
        max_len,
    );
    let sl1 = brain.broca.self_listen_step_with_complexity(
        &plan.combined_torus,
        draft1,
        &brain.lang,
        &mut brain.cortex,
        plan.target_complexity,
    );

    let initial_utterance = sl1.utterance.text.clone();
    let initial_fidelity_q8 = sl1.fidelity_q8;
    let initial_fluency_q8 = sl1.fluency_q8;

    // 4. 1x Automatic Self-Repair when fidelity or target-language fluency falls below threshold.
    let needs_repair = !sl1.passed
        || sl1.fluency_q8 < BROCA_SELF_REPAIR_FLUENCY_Q8
        || sl1.fidelity_q8 < BROCA_SELF_REPAIR_FIDELITY_Q8
        || (!plan.anchors.is_empty() && sl1.anchor_coverage_q8 < BROCA_SELF_REPAIR_ANCHOR_Q8);

    let (final_sl, self_repaired) = if needs_repair {
        brain.broca.total_self_repairs = brain.broca.total_self_repairs.saturating_add(1);
        brain.cortex.tick = brain.cortex.tick.saturating_add(1);
        let tick2 = brain.cortex.tick;
        let draft2 = brain.broca.emit_clause_plan(
            &plan,
            &brain.lang,
            Some(&brain.cortex.synapses),
            &mut brain.rng,
            &mut brain.cortex.trace,
            tick2,
            2,
            max_len,
        );
        let sl2 = brain.broca.self_listen_step_with_complexity(
            &plan.combined_torus,
            draft2,
            &brain.lang,
            &mut brain.cortex,
            plan.target_complexity,
        );
        if sl2.net_reward_q8 >= sl1.net_reward_q8 {
            (sl2, true)
        } else {
            (sl1, true)
        }
    } else {
        (sl1, false)
    };

    brain.thalamus.update_gain_from_feedback(
        CognitiveChannel::Broca.index(),
        final_sl.pam_q8,
        final_sl.ppl1_q8,
    );
    let bg_idx = CognitiveStrategy::BrocaSpeak.index();
    brain.basal_ganglia.strategy_counts[bg_idx] =
        brain.basal_ganglia.strategy_counts[bg_idx].saturating_add(1);
    brain.basal_ganglia.reinforce_decision(
        cycle.strategy.state_bucket,
        CognitiveStrategy::BrocaSpeak,
        final_sl.pam_q8,
        final_sl.ppl1_q8,
    );

    let all_ch24_stable = cycle.all_ch24_stable
        && brain.broca.verify_ch24()
        && brain.lang.verify_ch24()
        && brain.thalamus.verify_ch24()
        && brain.basal_ganglia.verify_ch24()
        && brain.stats().all_ch24_stable;

    TalkReport {
        user_input: trimmed.to_string(),
        target_lang,
        cycle,
        clauses_planned: plan.clauses.len().max(1),
        initial_utterance,
        initial_fidelity_q8,
        initial_fluency_q8,
        utterance: final_sl.utterance.text,
        fidelity_q8: final_sl.fidelity_q8,
        fluency_q8: final_sl.fluency_q8,
        anchor_coverage_q8: final_sl.anchor_coverage_q8,
        net_reward_q8: final_sl.net_reward_q8,
        self_repaired,
        passed: final_sl.passed,
        pam_q8: final_sl.pam_q8,
        ppl1_q8: final_sl.ppl1_q8,
        all_ch24_stable,
    }
}

fn ensure_lang_syntax_ready(brain: &mut GearCortex, lang: LangTag) {
    match lang {
        LangTag::Ko => {
            if brain.lang.syntax_sentences_seen == 0 {
                let _ = ensure_korean_grounding(brain);
            }
        }
        LangTag::En => {
            if brain.lang.en_syntax_sentences_seen == 0 {
                for &sent in DEFAULT_ENGLISH_GROUNDING {
                    brain
                        .lang
                        .ingest_bilingual_sentence(&mut brain.cortex, sent, LangTag::En);
                }
            }
        }
        LangTag::Mixed => {
            ensure_lang_syntax_ready(brain, LangTag::Ko);
            ensure_lang_syntax_ready(brain, LangTag::En);
        }
    }
}

/// Build a target-language [`ClausePlan`] from a raw 12-prime [`TorusCoord`] by retrieving the
/// closest aligned target-language CA3 engram or top CRT-resonant `target_lang` lexicon tokens.
fn build_plan_from_coord_for_lang(
    brain: &GearCortex,
    target: &TorusCoord,
    lang: LangTag,
) -> ClausePlan {
    let target_torus = MultiEpgTorus::encode_coord(*target, Gear16::ONE);

    // 1. Check Hippocampus CA3 `[Parallel]` / `[Syntax]` engrams resonating with `target`.
    let mut best_words: Option<(Vec<String>, i32)> = None;
    for engram in &brain.hippocampus_ca3.engrams {
        let candidate_raw = if let Some(body) = engram.payload_summary.strip_prefix("[Parallel] ") {
            body.split_once(" ||| ").map(|(ko_s, en_s)| match lang {
                LangTag::En => en_s.trim(),
                LangTag::Ko | LangTag::Mixed => ko_s.trim(),
            })
        } else if lang == LangTag::Ko {
            engram.payload_summary.strip_prefix("[Syntax] ")
        } else {
            None
        };
        let Some(raw) = candidate_raw else {
            continue;
        };
        let sim = coord_cosine_sim_q8(target, &engram.source_coord);
        if sim >= 96 && best_words.as_ref().is_none_or(|(_, bs)| sim > *bs) {
            let tok = brain.lang.tokenizer.tokenize_readonly(raw, Some(lang));
            if !tok.tokens.is_empty() {
                best_words = Some((tok.tokens, sim));
            }
        }
    }
    if let Some((words, _)) = best_words {
        let refs: Vec<&str> = words.iter().map(|s| s.as_str()).collect();
        return BrocaArea::plan_clauses_from_words_for_lang(&refs, &brain.lang, lang);
    }

    // 2. Otherwise collect top target-language lexemes closest to `target` on the 12-prime torus
    //    and expand via Wernicke `lang` transitions to form a fluent clause residual.
    let mut scored: Vec<(i32, &str)> = brain
        .lang
        .lexicon
        .values()
        .filter(|e| {
            !e.text.trim().is_empty()
                && (lang == LangTag::Mixed || e.lang_tag == lang || e.lang_tag == LangTag::Mixed)
        })
        .map(|e| (crt_ring_energy(&target_torus, &e.coord), e.text.as_str()))
        .collect();
    scored.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(b.1)));
    let mut words: Vec<String> = scored
        .into_iter()
        .take(5)
        .map(|(_, t)| t.to_string())
        .collect();
    if let Some(first) = words.first().cloned() {
        let mut expanded = vec![first.clone()];
        let mut p2 = WERNICKE_BOUNDARY_ID;
        let mut p1 = LanguageChannel::token_u32_id(&first);
        for _ in 0..5 {
            let conts = brain.lang.predicted_continuations_for_lang(p2, p1, lang);
            if let Some((next_h, _)) = conts.into_iter().find(|&(h, _)| {
                h != BROCA_EOS_TOKEN_ID
                    && brain
                        .lang
                        .text_of(h)
                        .is_some_and(|t| !expanded.iter().any(|x| x == t))
            }) {
                if let Some(txt) = brain.lang.text_of(next_h) {
                    expanded.push(txt.to_string());
                    p2 = p1;
                    p1 = token_id_from_hash(next_h);
                    continue;
                }
            }
            break;
        }
        if expanded.len() >= 3 {
            words = expanded;
        }
    }

    if !words.is_empty() {
        let refs: Vec<&str> = words.iter().map(|s| s.as_str()).collect();
        return BrocaArea::plan_clauses_from_words_for_lang(&refs, &brain.lang, lang);
    }

    BrocaArea::plan_clauses_for_lang(None, &target_torus, 6, lang)
}

/// Fold locked `anchors` into `plan.anchors` and reinforce their 12-prime coordinates inside
/// `plan.combined_torus` & the final clause target so semantic fidelity and anchor coverage align.
fn lock_plan_anchors(plan: &mut ClausePlan, anchors: &SemanticAnchorSet, vocab: &Vocab) {
    if anchors.is_empty() {
        return;
    }
    let mut merged = anchors.clone();
    // Keep anchor set focused (up to 4 core content anchors) so Broca retains full syntactic room
    // for particles, prepositions, and sentence-final endings!
    for anc in &plan.anchors.anchors {
        if merged.len() < 4 {
            merged.push_dedup(anc.token_id, anc.idf_q8);
        }
    }
    merged.anchors.truncate(4);
    let mut anc_tori = Vec::with_capacity(anchors.len() + 1);
    anc_tori.push(plan.combined_torus.clone());
    for anc in &merged.anchors {
        let coord = vocab
            .lexicon
            .get(&anc.token_id)
            .map(|e| e.coord)
            .unwrap_or_else(|| TorusCoord::from_hash(anc.token_id));
        anc_tori.push(MultiEpgTorus::encode_coord(coord, Gear16::from_raw(192)));
    }
    let bundled = MultiEpgTorus::bundle(&anc_tori);
    plan.combined_torus = bundled;
    if let Some(last) = plan.clauses.last_mut() {
        let mut clause_tori = Vec::with_capacity(merged.len() + 1);
        clause_tori.push(last.target_torus.clone());
        for anc in &merged.anchors {
            let coord = vocab
                .lexicon
                .get(&anc.token_id)
                .map(|e| e.coord)
                .unwrap_or_else(|| TorusCoord::from_hash(anc.token_id));
            clause_tori.push(MultiEpgTorus::encode_coord(coord, Gear16::from_raw(176)));
        }
        last.target_torus = MultiEpgTorus::bundle(&clause_tori);
        last.target_coord = last.target_torus.dominant_coord();
    }
    plan.anchors = merged;
}

/// Build a target-language [`ClausePlan`] from an input utterance in any language by projecting
/// through the shared 12-prime semantic torus, IDF-filtered cross-lingual links, and concise CA3 engrams.
fn build_cross_lingual_plan(
    brain: &GearCortex,
    input: &str,
    target_lang: LangTag,
    cycle: &CognitiveCycleReport,
) -> ClausePlan {
    let src_tok = brain.lang.tokenizer.tokenize_readonly(input, None);
    let src_torus = brain.lang.encode_tokens_torus(&src_tok.tokens);
    let src_coord = src_torus.dominant_coord();

    // Rank source content words by pure-integer IDF (`token_idf_q8`), excluding function words.
    let mut src_content_ranked: Vec<(u64, i32)> = Vec::new();
    let mut src_fallback_content: Vec<(u64, i32)> = Vec::new();
    for t in &src_tok.tokens {
        if BilingualTokenizer::is_function_word(t) {
            continue;
        }
        let h = LanguageChannel::token_hash(t);
        if src_content_ranked.iter().any(|&(x, _)| x == h)
            || src_fallback_content.iter().any(|&(x, _)| x == h)
        {
            continue;
        }
        let tok_lang = match BilingualTokenizer::detect_token_lang(t) {
            LangTag::Mixed => src_tok.lang,
            other => other,
        };
        let idf = brain.lang.token_hash_idf_q8(h, tok_lang);
        if idf > FILLER_IDF_CEILING_Q8 {
            src_content_ranked.push((h, idf));
        } else {
            src_fallback_content.push((h, idf));
        }
    }
    if src_content_ranked.is_empty() {
        src_content_ranked = src_fallback_content;
    }
    src_content_ranked.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));

    let src_content_hashes: Vec<u64> = src_content_ranked.iter().map(|&(h, _)| h).collect();

    // Build locked target-language SemanticAnchorSet directly from high-IDF input lexemes &
    // IDF-weighted cross-lingual partner projections (blocks filler drift!).
    let mut target_anchors = SemanticAnchorSet::default();
    let mut projected_target_hashes: Vec<u64> = Vec::new();
    for &(sh, s_idf) in &src_content_ranked {
        if let Some(entry) = brain.lang.lexicon.get(&sh) {
            if target_lang == LangTag::Mixed || entry.lang_tag == target_lang {
                let t_idf = brain.lang.token_hash_idf_q8(sh, target_lang).max(s_idf);
                target_anchors.push_dedup(sh, t_idf);
                if !projected_target_hashes.contains(&sh) {
                    projected_target_hashes.push(sh);
                }
                continue;
            }
        }
        let mut partners: Vec<(u64, i64, i32)> = brain
            .lang
            .cross_lingual_partners(sh, target_lang)
            .into_iter()
            .filter_map(|(ph, w)| {
                let txt = brain.lang.text_of(ph)?;
                if BilingualTokenizer::is_function_word(txt) {
                    return None;
                }
                let p_idf = brain.lang.token_hash_idf_q8(ph, target_lang);
                let rank_score = (w as i64) * (p_idf.max(64) as i64);
                Some((ph, rank_score, p_idf))
            })
            .collect();
        partners.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
        // Prefer high-IDF content partners; fall back to top partner if all are moderate IDF.
        let mut chosen_any = false;
        for &(ph, _, p_idf) in partners.iter().take(2) {
            if p_idf > FILLER_IDF_CEILING_Q8 || !chosen_any {
                target_anchors.push_dedup(ph, p_idf.max(224));
                if !projected_target_hashes.contains(&ph) {
                    projected_target_hashes.push(ph);
                }
                chosen_any = true;
                if p_idf >= 256 {
                    // Single sharp high-IDF partner per source content word keeps anchor set crisp.
                    break;
                }
            }
        }
    }

    // 1. Search Hippocampus CA3 `[Parallel]` (and `[Syntax]` for KO) engrams by IDF-weighted
    //    core anchor overlap + conciseness preference + semantic coverage ratio.
    //    An engram only wins if it covers at least half the input's high-IDF content concepts
    //    (prevents an unrelated 1-word-overlap TED subtitle from hijacking compositional queries!).
    let total_src_idf: i32 = src_content_ranked
        .iter()
        .take(4)
        .map(|&(_, idf)| idf.max(128))
        .sum::<i32>()
        .max(128);
    let min_hits_needed: usize = if src_content_ranked.len() >= 3 { 2 } else { 1 };

    let dialogue_prefix = match target_lang {
        LangTag::En => "[Dialogue:EN] ",
        LangTag::Ko | LangTag::Mixed => "[Dialogue:KO] ",
    };
    let is_same_lang_chat = src_tok.lang == target_lang || src_tok.lang == LangTag::Mixed;

    // `(target_words, score, core_hits, is_dialogue_response)`
    let mut best_engram: Option<(Vec<String>, i32, usize, bool)> = None;
    for engram in &brain.hippocampus_ca3.engrams {
        if is_same_lang_chat {
            if let Some(body) = engram.payload_summary.strip_prefix(dialogue_prefix) {
                let Some((q_s, a_s)) = body.split_once(" ||| ") else {
                    continue;
                };
                let q_toks = brain
                    .lang
                    .tokenizer
                    .tokenize_readonly(q_s.trim(), Some(target_lang));
                let a_toks = brain
                    .lang
                    .tokenizer
                    .tokenize_readonly(a_s.trim(), Some(target_lang));
                if a_toks.tokens.is_empty() {
                    continue;
                }
                let mut score = 0i32;
                let mut matched_idf = 0i32;
                let mut core_hits = 0usize;
                let mut seen_matched: Vec<u64> = Vec::new();
                for t in &q_toks.tokens {
                    let h = LanguageChannel::token_hash(t);
                    if seen_matched.contains(&h) || BilingualTokenizer::is_function_word(t) {
                        continue;
                    }
                    if let Some(&(_, s_idf)) = src_content_ranked.iter().find(|&&(sh, _)| sh == h) {
                        score += 144 + s_idf / 2;
                        matched_idf += s_idf.max(128);
                        core_hits += 1;
                        seen_matched.push(h);
                    }
                }
                if core_hits == 0 || matched_idf * 3 < total_src_idf {
                    continue;
                }
                let concise_bonus = if a_toks.tokens.len() <= 10 { 84 } else { 0 };
                let multi_hit_bonus = if core_hits >= 2 {
                    160 * (core_hits as i32 - 1)
                } else {
                    0
                };
                let torus_sim = coord_cosine_sim_q8(&src_coord, &engram.source_coord).max(0) / 3;
                let total = score + concise_bonus + multi_hit_bonus + torus_sim;
                if best_engram.as_ref().is_none_or(|(_, bs, _, _)| total > *bs) {
                    best_engram = Some((a_toks.tokens.clone(), total, core_hits, true));
                }
                continue;
            }
        }
        if let Some(body) = engram.payload_summary.strip_prefix("[Parallel] ") {
            let Some((ko_s, en_s)) = body.split_once(" ||| ") else {
                continue;
            };
            let ko_toks = brain.lang.tokenizer.tokenize_readonly(ko_s.trim(), Some(LangTag::Ko));
            let en_toks = brain.lang.tokenizer.tokenize_readonly(en_s.trim(), Some(LangTag::En));
            let target_toks = match target_lang {
                LangTag::En => &en_toks.tokens,
                LangTag::Ko | LangTag::Mixed => &ko_toks.tokens,
            };
            if target_toks.is_empty() {
                continue;
            }
            let mut score = 0i32;
            let mut matched_idf = 0i32;
            let mut core_hits = 0usize;
            let mut seen_matched: Vec<u64> = Vec::new();
            for t in ko_toks.tokens.iter().chain(en_toks.tokens.iter()) {
                let h = LanguageChannel::token_hash(t);
                if seen_matched.contains(&h) || BilingualTokenizer::is_function_word(t) {
                    continue;
                }
                if let Some(&(_, s_idf)) = src_content_ranked.iter().find(|&&(sh, _)| sh == h) {
                    score += 128 + s_idf / 2;
                    matched_idf += s_idf.max(128);
                    core_hits += 1;
                    seen_matched.push(h);
                } else if let Some(anc) = target_anchors.anchors.iter().find(|a| a.token_id == h) {
                    score += 112 + anc.idf_q8 / 2;
                    matched_idf += anc.idf_q8.max(128);
                    core_hits += 1;
                    seen_matched.push(h);
                }
            }
            if core_hits < min_hits_needed || matched_idf * 2 < total_src_idf {
                continue;
            }
            let concise_bonus = if target_toks.len() <= 10 { 80 } else { 0 };
            let multi_hit_bonus = if core_hits >= 2 { 144 * (core_hits as i32 - 1) } else { 0 };
            let torus_sim = coord_cosine_sim_q8(&src_coord, &engram.source_coord).max(0) / 3;
            let total = score + concise_bonus + multi_hit_bonus + torus_sim;
            if best_engram.as_ref().is_none_or(|(_, bs, _, _)| total > *bs) {
                best_engram = Some((target_toks.clone(), total, core_hits, false));
            }
        } else if target_lang == LangTag::Ko {
            if let Some(body) = engram.payload_summary.strip_prefix("[Syntax] ") {
                let words: Vec<String> = body.split_whitespace().map(|s| s.to_string()).collect();
                let mut overlap = 0i32;
                let mut matched_idf = 0i32;
                let mut core_hits = 0usize;
                for w in &words {
                    if is_function_particle(w) || BilingualTokenizer::is_function_word(w) {
                        continue;
                    }
                    let wh = LanguageChannel::token_hash(w);
                    if src_content_hashes.contains(&wh)
                        || target_anchors.anchors.iter().any(|a| a.token_id == wh)
                    {
                        let w_idf = brain.lang.token_hash_idf_q8(wh, LangTag::Ko);
                        overlap += 112 + w_idf / 2;
                        matched_idf += w_idf.max(128);
                        core_hits += 1;
                    }
                }
                if core_hits >= min_hits_needed && matched_idf * 2 >= total_src_idf {
                    let torus_sim = coord_cosine_sim_q8(&src_coord, &engram.source_coord).max(0) / 4;
                    let total = overlap + torus_sim;
                    if best_engram.as_ref().is_none_or(|(_, bs, _, _)| total > *bs) {
                        best_engram = Some((words, total, core_hits, false));
                    }
                }
            }
        }
    }

    if let Some((words, _, core_hits, is_dialogue)) = best_engram {
        let refs: Vec<&str> = words.iter().map(|s| s.as_str()).collect();
        let mut plan = BrocaArea::plan_clauses_from_words_for_lang(&refs, &brain.lang, target_lang);
        if is_dialogue {
            // Colloquial dialogue response: keep the natural response's own high-IDF anchors
            // so Broca responds conversationally instead of forcing input words back into the reply.
            return plan;
        }
        if core_hits < 2 {
            // Single-word CA3 hit: reinforce input/projected anchors so topic cannot drift!
            lock_plan_anchors(&mut plan, &target_anchors, &brain.lang);
        } else {
            // Strong multi-word parallel CA3 hit: lock only anchors that are same-language input
            // words or present in the matched target sentence so noisy 1-hop links don't pollute it.
            let mut verified_anchors = SemanticAnchorSet::default();
            for anc in &target_anchors.anchors {
                let in_src_direct = src_content_hashes.contains(&anc.token_id);
                let in_matched_words = words
                    .iter()
                    .any(|w| LanguageChannel::token_hash(w) == anc.token_id);
                if in_src_direct || in_matched_words {
                    verified_anchors.push_dedup(anc.token_id, anc.idf_q8);
                }
            }
            lock_plan_anchors(&mut plan, &verified_anchors, &brain.lang);
        }
        return plan;
    }

    // 2. Compositional target-language plan directly from locked high-IDF anchor tokens
    //    + L3 Q->A colloquial dialogue associates (when chatting in same language)
    //    + fluent Wernicke `target_lang` syntactic particles/continuations (zero templates!).
    let mut target_words: Vec<String> = Vec::new();
    let mut response_anchors = target_anchors.clone();
    if is_same_lang_chat {
        // Pull strong L3 Q->A colloquial associative concepts learned from dialogue turns.
        for &th in projected_target_hashes.iter().take(2) {
            for edge in brain
                .cortex
                .synapses
                .outgoing_sorted(LayerId::L3Relation, th)
                .into_iter()
                .take(2)
            {
                if let Some(entry) = brain.lang.lexicon.get(&edge.dst_key) {
                    if (target_lang == LangTag::Mixed || entry.lang_tag == target_lang)
                        && !BilingualTokenizer::is_function_word(&entry.text)
                        && !target_words.iter().any(|w| w == &entry.text)
                    {
                        target_words.push(entry.text.clone());
                        let r_idf = brain.lang.token_hash_idf_q8(entry.hash, target_lang);
                        response_anchors.push_dedup(entry.hash, r_idf.max(200));
                        let p1 = token_id_from_hash(entry.hash);
                        for (nh, _) in brain
                            .lang
                            .predicted_continuations_for_lang(WERNICKE_BOUNDARY_ID, p1, target_lang)
                            .into_iter()
                            .take(2)
                        {
                            if nh != BROCA_EOS_TOKEN_ID {
                                if let Some(nt) = brain.lang.text_of(nh) {
                                    if !target_words.iter().any(|w| w == nt) && target_words.len() < 7
                                    {
                                        target_words.push(nt.to_string());
                                        break;
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    for (idx, &th) in projected_target_hashes.iter().take(4).enumerate() {
        if let Some(txt) = brain.lang.text_of(th) {
            if !target_words.iter().any(|w| w == txt) && target_words.len() < 7 {
                target_words.push(txt.to_string());
            }
            // Pull 1 natural syntactic particle/continuation from Wernicke `target_lang` bigrams
            // (preferring fluent function/verb bridges or EOS endings rather than random rare nouns).
            let p1 = token_id_from_hash(th);
            let is_last_anchor = idx + 1 == projected_target_hashes.len().min(4);
            let conts = brain
                .lang
                .predicted_continuations_for_lang(WERNICKE_BOUNDARY_ID, p1, target_lang);
            let picked = conts
                .iter()
                .copied()
                .find(|&(h, _)| {
                    h != BROCA_EOS_TOKEN_ID
                        && brain.lang.text_of(h).is_some_and(|nt| {
                            !target_words.iter().any(|w| w == nt)
                                && (if is_last_anchor {
                                    brain.lang.is_corpus_eos_token_for_lang(h, target_lang)
                                } else {
                                    BilingualTokenizer::is_function_word(nt)
                                })
                        })
                })
                .or_else(|| {
                    conts.into_iter().find(|&(h, _)| {
                        h != BROCA_EOS_TOKEN_ID
                            && brain
                                .lang
                                .text_of(h)
                                .is_some_and(|nt| !target_words.iter().any(|w| w == nt))
                    })
                });
            if let Some((next_h, _)) = picked {
                if let Some(nt) = brain.lang.text_of(next_h) {
                    if target_words.len() < 8 {
                        target_words.push(nt.to_string());
                    }
                }
            }
        }
    }

    if target_words.len() >= 2 {
        let refs: Vec<&str> = target_words.iter().map(|s| s.as_str()).collect();
        let mut plan = BrocaArea::plan_clauses_from_words_for_lang(&refs, &brain.lang, target_lang);
        lock_plan_anchors(&mut plan, &response_anchors, &brain.lang);
        return plan;
    }

    // 3. Fallback via pure 12-prime torus coordinate resonance in `target_lang`.
    let fallback_coord = if src_torus.energy_sq() > 0 {
        src_coord
    } else {
        cycle.input_coord
    };
    let mut plan = build_plan_from_coord_for_lang(brain, &fallback_coord, target_lang);
    lock_plan_anchors(&mut plan, &target_anchors, &brain.lang);
    plan
}

/// Construct an internal 1-or-2 clause [`ClausePlan`] purely as 12-prime torus representations
/// from Hippocampus CA3 recall (`[Dialogue]` / `[Syntax]`), Wernicke L3 associations, and verified
/// cognitive-cycle output (automatically respecting English when trained on bilingual dialogue).
fn build_internal_thought_plan(
    brain: &GearCortex,
    user_input: &str,
    cycle: &CognitiveCycleReport,
) -> ClausePlan {
    let detected = BilingualTokenizer::detect_lang(user_input);
    let active_lang = if detected == LangTag::En && brain.lang.en_syntax_sentences_seen > 0 {
        LangTag::En
    } else {
        LangTag::Ko
    };
    let dialogue_prefix = match active_lang {
        LangTag::En => "[Dialogue:EN] ",
        LangTag::Ko | LangTag::Mixed => "[Dialogue:KO] ",
    };

    // Extract grounded content lexemes from tokenized user query + lexicon matches.
    let tok_user = brain
        .lang
        .tokenizer
        .tokenize_readonly(user_input, Some(active_lang));
    let mut user_cues: Vec<u64> = Vec::new();
    for t in &tok_user.tokens {
        if is_function_particle(t) || BilingualTokenizer::is_function_word(t) {
            continue;
        }
        let h = LanguageChannel::token_hash(t);
        if brain.lang.lexicon.contains_key(&h) && !user_cues.contains(&h) {
            user_cues.push(h);
        }
    }
    for h in brain.lang.extract_matching_lexemes(user_input) {
        if !user_cues.contains(&h)
            && brain.lang.text_of(h).is_some_and(|t| {
                !is_function_particle(t) && !BilingualTokenizer::is_function_word(t)
            })
        {
            user_cues.push(h);
        }
    }
    let answer_cues: Vec<u64> = if cycle.verified
        && !cycle.answer.starts_with("[해마 CA3 회상")
        && !cycle.answer.starts_with("[회상]")
        && !cycle.answer.starts_with("[학습·연상]")
    {
        brain
            .lang
            .extract_matching_lexemes(&cycle.answer)
            .into_iter()
            .filter(|&h| {
                brain.lang.text_of(h).is_some_and(|t| {
                    !is_function_particle(t) && !BilingualTokenizer::is_function_word(t)
                })
            })
            .collect()
    } else {
        Vec::new()
    };

    // 1. Search Hippocampus CA3 `[Dialogue]` (Q -> A response) and `[Syntax]` engrams by IDF-weighted overlap.
    let mut best_engram_words: Option<(Vec<String>, i32)> = None;
    let mut fallback_dialogue: Option<(Vec<String>, i32)> = None;
    for engram in &brain.hippocampus_ca3.engrams {
        if let Some(body) = engram.payload_summary.strip_prefix(dialogue_prefix) {
            let Some((q_s, a_s)) = body.split_once(" ||| ") else {
                continue;
            };
            let q_toks = brain
                .lang
                .tokenizer
                .tokenize_readonly(q_s.trim(), Some(active_lang));
            let a_toks = brain
                .lang
                .tokenizer
                .tokenize_readonly(a_s.trim(), Some(active_lang));
            if a_toks.tokens.is_empty() {
                continue;
            }
            let torus_sim = coord_cosine_sim_q8(&cycle.input_coord, &engram.source_coord).max(0);
            let fb_score = torus_sim + engram.salience_q8 / 2;
            if fallback_dialogue.as_ref().is_none_or(|&(_, bs)| fb_score > bs) {
                fallback_dialogue = Some((a_toks.tokens.clone(), fb_score));
            }
            let mut overlap = 0i32;
            for w in &q_toks.tokens {
                if is_function_particle(w) || BilingualTokenizer::is_function_word(w) {
                    continue;
                }
                let wh = LanguageChannel::token_hash(w);
                let idf = brain.lang.token_hash_idf_q8(wh, active_lang);
                if user_cues.contains(&wh) {
                    overlap += 144 + idf / 2;
                } else if answer_cues.contains(&wh) {
                    overlap += 48 + idf / 4;
                }
            }
            if overlap == 0 {
                continue;
            }
            let score = overlap + torus_sim / 3;
            if best_engram_words.as_ref().is_none_or(|&(_, bs)| score > bs) {
                best_engram_words = Some((a_toks.tokens, score));
            }
            continue;
        }
        if active_lang == LangTag::Ko {
            let Some(body) = engram.payload_summary.strip_prefix("[Syntax] ") else {
                continue;
            };
            let words: Vec<String> = body.split_whitespace().map(|s| s.to_string()).collect();
            if words.is_empty() {
                continue;
            }
            let mut overlap = 0i32;
            for w in &words {
                if is_function_particle(w) || BilingualTokenizer::is_function_word(w) {
                    continue;
                }
                let wh = LanguageChannel::token_hash(w);
                let idf = brain.lang.token_hash_idf_q8(wh, LangTag::Ko);
                if user_cues.contains(&wh) {
                    overlap += 128 + idf / 2;
                } else if answer_cues.contains(&wh) {
                    overlap += 48 + idf / 4;
                }
            }
            if overlap == 0 {
                continue;
            }
            let torus_sim = coord_cosine_sim_q8(&cycle.input_coord, &engram.source_coord).max(0) / 4;
            let score = overlap + torus_sim;
            if best_engram_words.as_ref().is_none_or(|&(_, bs)| score > bs) {
                best_engram_words = Some((words, score));
            }
        }
    }

    if let Some((words, _)) = best_engram_words {
        let refs: Vec<&str> = words.iter().map(|s| s.as_str()).collect();
        return BrocaArea::plan_clauses_from_words_for_lang(&refs, &brain.lang, active_lang);
    }

    // 2. Assemble a thought torus by following L3 Q->A colloquial links + Wernicke continuations.
    let mut chain_words: Vec<String> = Vec::new();
    for &h in user_cues.iter().chain(answer_cues.iter()).take(2) {
        // First pull learned L3 Q->A colloquial response words in `active_lang`.
        for edge in brain
            .cortex
            .synapses
            .outgoing_sorted(LayerId::L3Relation, h)
            .into_iter()
            .take(3)
        {
            if let Some(entry) = brain.lang.lexicon.get(&edge.dst_key) {
                if (active_lang == LangTag::Mixed || entry.lang_tag == active_lang)
                    && !chain_words.iter().any(|w| w == &entry.text)
                {
                    chain_words.push(entry.text.clone());
                    let p1 = token_id_from_hash(entry.hash);
                    for (nh, _) in brain
                        .lang
                        .predicted_continuations_for_lang(WERNICKE_BOUNDARY_ID, p1, active_lang)
                        .into_iter()
                        .take(2)
                    {
                        if nh != BROCA_EOS_TOKEN_ID {
                            if let Some(nt) = brain.lang.text_of(nh) {
                                if !chain_words.iter().any(|w| w == nt) && chain_words.len() < 7 {
                                    chain_words.push(nt.to_string());
                                    break;
                                }
                            }
                        }
                    }
                }
            }
            if chain_words.len() >= 6 {
                break;
            }
        }
        if let Some(txt) = brain.lang.text_of(h) {
            if !chain_words.iter().any(|w| w == txt) && chain_words.len() < 7 {
                chain_words.push(txt.to_string());
            }
            for assoc in brain.lang.recall_associates(&brain.cortex, txt, 3) {
                if chain_words.len() >= 7 {
                    break;
                }
                if !chain_words.iter().any(|w| w == &assoc) {
                    chain_words.push(assoc);
                }
            }
        }
    }

    if chain_words.len() >= 3 {
        let refs: Vec<&str> = chain_words.iter().map(|s| s.as_str()).collect();
        return BrocaArea::plan_clauses_from_words_for_lang(&refs, &brain.lang, active_lang);
    }

    // 3. Fallback: prefer verified ReasoningTree or resonant learned `[Dialogue]` engram before defaults.
    if let Some(tree) = &brain.last_reasoning_tree {
        let prem_words: Vec<&str> = tree
            .premise
            .split_whitespace()
            .filter(|s| !s.is_empty())
            .take(4)
            .collect();
        let concl_words: Vec<&str> = tree
            .conclusion
            .split_whitespace()
            .filter(|s| !s.is_empty())
            .take(4)
            .collect();
        let prem_t = wernicke_encode_words(&prem_words);
        let concl_t = wernicke_encode_words(&concl_words);
        if concl_t.energy_sq() > 0 {
            return BrocaArea::plan_clauses(
                if prem_t.energy_sq() > 0 {
                    Some(&prem_t)
                } else {
                    None
                },
                &concl_t,
                6,
            );
        }
    }

    if let Some((words, _)) = fallback_dialogue {
        let refs: Vec<&str> = words.iter().map(|s| s.as_str()).collect();
        return BrocaArea::plan_clauses_from_words_for_lang(&refs, &brain.lang, active_lang);
    }

    let fallback_words: Vec<&str> = match active_lang {
        LangTag::En => DEFAULT_ENGLISH_GROUNDING[0].split_whitespace().collect(),
        LangTag::Ko | LangTag::Mixed => DEFAULT_KOREAN_GROUNDING[0].split_whitespace().collect(),
    };
    BrocaArea::plan_clauses_from_words_for_lang(&fallback_words, &brain.lang, active_lang)
}

impl BabbleTrainReport {
    pub fn format_summary(&self) -> String {
        format!(
            "[브로카 자가청취 훈련 완료] rounds={} | 복원도 {} -> {} | 유창성 {} -> {} | 조사·서술어 {}% -> {}% | 평균길이 {} -> {} | 통과={}/{} | 브로카시냅스={} | Ch24={}\n  └ 목표: \"{}\"\n  └ 전(초기): \"{}\"\n  └ 후(수렴): \"{}\"",
            self.rounds,
            format_q8(self.early_avg_fidelity_q8),
            format_q8(self.late_avg_fidelity_q8),
            format_q8(self.early_avg_fluency_q8),
            format_q8(self.late_avg_fluency_q8),
            self.early_grammar_ratio_pct,
            self.late_grammar_ratio_pct,
            format_q8(self.early_avg_len_q8),
            format_q8(self.late_avg_len_q8),
            self.pass_count,
            self.rounds,
            self.active_broca_synapses,
            if self.all_ch24_stable { "STABLE" } else { "UNSTABLE" },
            self.sample_target,
            self.early_sample_utterance,
            self.sample_utterance,
        )
    }
}

impl GroundSyntaxReport {
    pub fn format_summary(&self) -> String {
        format!(
            "[한국어 구문 접지 완료 (/ground)] 문장={} | 관측토큰={} | 어휘={} | 바이그램={} | 트라이그램={} | CA3엔그램=+{} | 수면고정={} | Ch24={}",
            self.sentences_ingested,
            self.tokens_observed,
            self.vocab_size,
            self.bigrams_learned,
            self.trigrams_learned,
            self.engrams_encoded,
            self.sleep_report.consolidated_after,
            if self.all_ch24_stable { "STABLE" } else { "UNSTABLE" }
        )
    }
}

impl ReferentialReport {
    pub fn format_summary(&self) -> String {
        format!(
            "[2-피질 의사소통 게임] rounds={} (후보 {}종) | 성공률 초기 {}% -> 후기 {}% (누적 {}/{}) | 유창성 {} -> {} | 발화길이 {} -> {} | Ch24={}",
            self.rounds,
            self.num_targets,
            self.early_success_pct,
            self.late_success_pct,
            self.total_successes,
            self.rounds,
            format_q8(self.early_avg_fluency_q8),
            format_q8(self.late_avg_fluency_q8),
            format_q8(self.early_avg_len_q8),
            format_q8(self.late_avg_len_q8),
            if self.all_ch24_stable { "STABLE" } else { "UNSTABLE" }
        )
    }
}
