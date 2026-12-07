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
use crate::lang::{token_id_from_hash, LanguageChannel, WERNICKE_BOUNDARY_ID};
use crate::sleep::SleepReport;
use crate::thalamus::CognitiveChannel;
use crate::{CognitiveCycleReport, GearCortex};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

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
/// `(residual_hash, prev2_token_id, prev_token_id) -> next_token_id`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct BrocaSynapse {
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

/// 2-Tier Broca upper-layer Clause Plan (`Premise -> Conclusion` residual sequence).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct ClausePlan {
    pub clauses: Vec<ClauseSpec>,
    pub combined_torus: MultiEpgTorus,
    pub target_complexity: usize,
}

/// 1D token sequence emitted by [`BrocaArea::emit_sequence`] or [`BrocaArea::emit_clause_plan`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct BrocaUtterance {
    pub token_ids: Vec<u64>,
    pub tokens: Vec<String>,
    pub text: String,
    pub transitions: Vec<BrocaTransition>,
    pub target_coord: TorusCoord,
    pub babble_rate_q8: i32,
    pub clauses_planned: usize,
}

impl Default for BrocaUtterance {
    fn default() -> Self {
        Self {
            token_ids: Vec::new(),
            tokens: Vec::new(),
            text: String::new(),
            transitions: Vec::new(),
            target_coord: TorusCoord::default(),
            babble_rate_q8: 0,
            clauses_planned: 1,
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

/// Complete report from one `/talk <문장>` conversational Broca closed-loop turn.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TalkReport {
    pub user_input: String,
    pub cycle: CognitiveCycleReport,
    pub clauses_planned: usize,
    pub initial_utterance: String,
    pub initial_fidelity_q8: i32,
    pub initial_fluency_q8: i32,
    pub utterance: String,
    pub fidelity_q8: i32,
    pub fluency_q8: i32,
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
    index: HashMap<(u64, u64, u64, u64), usize>,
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

    /// Rebuild runtime O(1) 2nd-order transition lookup index (called automatically after load/prune).
    pub fn rebuild_index(&mut self) {
        self.index.clear();
        self.index.reserve(self.motor_syntax_synapses.len());
        for (idx, syn) in self.motor_syntax_synapses.iter().enumerate() {
            self.index.insert(
                (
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

    /// Read Q8.8 1st-order motor-syntax weight for `(residual_hash, 0, prev_token_id, next_token_id)`.
    pub fn lookup_weight(&self, residual_hash: u64, prev_token_id: u64, next_token_id: u64) -> i32 {
        self.lookup_weight_trigram(residual_hash, BROCA_EOS_TOKEN_ID, prev_token_id, next_token_id)
    }

    /// Read Q8.8 2nd-order motor-syntax weight for `(residual_hash, prev2_token_id, prev_token_id, next_token_id)`.
    pub fn lookup_weight_trigram(
        &self,
        residual_hash: u64,
        prev2_token_id: u64,
        prev_token_id: u64,
        next_token_id: u64,
    ) -> i32 {
        if self.indexed_len == self.motor_syntax_synapses.len() {
            if let Some(&idx) = self.index.get(&(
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
                s.residual_hash == residual_hash
                    && s.prev2_token_id == prev2_token_id
                    && s.prev_token_id == prev_token_id
                    && s.next_token_id == next_token_id
            })
            .map(|s| s.weight_q8 as i32)
            .unwrap_or(0)
    }

    /// Update a 1st-order motor-syntax synapse weight with strict Ch24 clamping (`[-1024, 1024]`).
    pub fn update_synapse(
        &mut self,
        residual_hash: u64,
        prev_token_id: u64,
        next_token_id: u64,
        delta_q8: i32,
        increment_hit: bool,
    ) {
        self.update_synapse_trigram(
            residual_hash,
            BROCA_EOS_TOKEN_ID,
            prev_token_id,
            next_token_id,
            delta_q8,
            increment_hit,
        );
    }

    /// Update a 2nd-order trigram motor-syntax synapse weight with strict Ch24 clamping (`[-1024, 1024]`).
    pub fn update_synapse_trigram(
        &mut self,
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
        let key = (residual_hash, prev2_token_id, prev_token_id, next_token_id);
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
        let idx_bytes = self.index.capacity() * (std::mem::size_of::<(u64, u64, u64, u64, usize)>() + 8);
        std::mem::size_of::<Self>() + syn_bytes + idx_bytes + self.last_utterance.capacity()
    }

    /// Upper-Tier Clause Planner: construct a 1-or-2 clause residual plan (`Premise -> Conclusion`)
    /// directly from 12-prime [`MultiEpgTorus`] thought representations.
    pub fn plan_clauses(
        premise_torus: Option<&MultiEpgTorus>,
        conclusion_torus: &MultiEpgTorus,
        target_complexity: usize,
    ) -> ClausePlan {
        let complexity = target_complexity.clamp(BROCA_TARGET_LEN_MIN, BROCA_TARGET_LEN_MAX);
        if let Some(prem) = premise_torus {
            if prem.energy_sq() > 0 {
                let c1_len = (complexity / 2).clamp(3, 5);
                let c2_len = complexity.saturating_sub(c1_len).clamp(3, 6);
                let combined = MultiEpgTorus::bundle(&[prem.clone(), conclusion_torus.clone()]);
                return ClausePlan {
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
                };
            }
        }
        ClausePlan {
            clauses: vec![ClauseSpec {
                role: ClauseRole::Conclusion,
                target_coord: conclusion_torus.dominant_coord(),
                target_torus: conclusion_torus.clone(),
                target_len: complexity,
            }],
            combined_torus: conclusion_torus.clone(),
            target_complexity: complexity,
        }
    }

    /// Upper-Tier Clause Planner from an ordered sequence of conceptual words:
    /// decomposes longer causal/compound thoughts (`>= 7` tokens) into `Premise -> Conclusion`
    /// clause residuals on the 12-prime torus while preserving exact global positional alignment.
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
            // Split naturally around midpoint (or right after a causal pivot token if present in middle).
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
            }
        } else {
            ClausePlan {
                clauses: vec![ClauseSpec {
                    role: ClauseRole::Conclusion,
                    target_coord: combined_torus.dominant_coord(),
                    target_torus: combined_torus.clone(),
                    target_len: clean.len().clamp(3, BROCA_TARGET_LEN_MAX),
                }],
                combined_torus,
                target_complexity: complexity,
            }
        }
    }

    /// Serialize a single 12-prime target coordinate `target` into a 1D token sequence
    /// using learned 2nd-order motor-syntax synapses + deterministic integer `Token Babbling`.
    pub fn emit_sequence(
        &mut self,
        target: &TorusCoord,
        vocab: &Vocab,
        babble_rate_q8: i32,
        max_len: usize,
    ) -> BrocaUtterance {
        let target_torus = MultiEpgTorus::encode_coord(*target, Gear16::ONE);
        let seed =
            fnv1a_64(&target.phases) ^ self.total_utterances.wrapping_mul(0x9e37_79b9_7f4a_7c15);
        let mut rng = SplitMix64::new(seed);
        let mut local_trace = EligibilityTrace::default();
        self.emit_sequence_with_torus(
            target,
            &target_torus,
            vocab,
            None,
            &mut rng,
            &mut local_trace,
            self.total_utterances,
            babble_rate_q8,
            max_len,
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
            clauses: vec![ClauseSpec {
                role: ClauseRole::Conclusion,
                target_coord: *target_coord,
                target_torus: target_torus.clone(),
                target_len: cap,
            }],
            combined_torus: target_torus.clone(),
            target_complexity: cap.clamp(BROCA_TARGET_LEN_MIN, BROCA_TARGET_LEN_MAX),
        };
        self.emit_clause_plan(&plan, vocab, synapses_opt, rng, trace, tick, babble_rate_q8, cap)
    }

    /// 2-Tier Broca Motor Emission:
    /// Walks each planned clause (`Premise -> Conclusion`) in `plan`, consulting 2nd-order
    /// `(clause_key, prev2, prev) -> next` Broca motor-syntax synapses + L2 prior + arcuate
    /// semantic residual projection + integer babble noise — with ZERO hardcoded grammar rules.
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

        let mut candidates: Vec<(u64, &str, TorusCoord)> = vocab
            .lexicon
            .values()
            .filter(|e| !e.text.trim().is_empty())
            .map(|e| (e.hash, e.text.as_str(), e.coord))
            .collect();
        candidates.sort_by_key(|a| a.0);

        let clauses_planned = plan.clauses.len().max(1);
        let mut token_ids = Vec::with_capacity(cap);
        let mut tokens = Vec::with_capacity(cap);
        let mut transitions = Vec::with_capacity(cap + 1);
        let mut emitted_pairs: Vec<(u64, TorusCoord)> = Vec::with_capacity(cap);
        let mut prev2_id = BROCA_EOS_TOKEN_ID;
        let mut prev_id = BROCA_EOS_TOKEN_ID;
        let mut terminated_by_eos = false;

        for (clause_idx, clause) in plan.clauses.iter().enumerate() {
            if terminated_by_eos || token_ids.len() >= cap || candidates.is_empty() {
                break;
            }
            let is_last_clause = clause_idx + 1 == plan.clauses.len();
            let clause_key = fnv1a_64(&clause.target_coord.phases)
                ^ ((clause_idx as u64).wrapping_mul(0x517c_c1b7_2722_0a95));
            let clause_budget = if is_last_clause {
                cap.saturating_sub(token_ids.len())
            } else {
                clause
                    .target_len
                    .clamp(2, cap.saturating_sub(token_ids.len() + 2).max(2))
            };

            let mut clause_emitted_pairs: Vec<(u64, TorusCoord)> =
                Vec::with_capacity(clause_budget);
            let clause_start_pos = token_ids.len();

            for _local_pos in 0..clause_budget {
                if token_ids.len() >= cap {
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

                // Evaluate EOS stop option on final clause once at least 1 token has been spoken.
                let mut best_id = BROCA_EOS_TOKEN_ID;
                let mut best_text: Option<&str> = None;
                let mut best_coord = TorusCoord::default();
                let mut best_score = if is_last_clause && !token_ids.is_empty() {
                    let cur_sim = plan
                        .combined_torus
                        .similarity_q8(&emitted_global)
                        .raw() as i32;
                    let eos_tri_spec = self.lookup_weight_trigram(
                        clause_key,
                        prev2_id,
                        prev_id,
                        BROCA_EOS_TOKEN_ID,
                    );
                    let eos_bi_spec = self.lookup_weight_trigram(
                        clause_key,
                        BROCA_EOS_TOKEN_ID,
                        prev_id,
                        BROCA_EOS_TOKEN_ID,
                    ) / 2;
                    let eos_tri_gen = if prev_id != BROCA_EOS_TOKEN_ID {
                        (self.lookup_weight_trigram(0, prev2_id, prev_id, BROCA_EOS_TOKEN_ID) * 3)
                            / 4
                    } else {
                        0
                    };
                    let eos_bi_gen = if prev_id != BROCA_EOS_TOKEN_ID {
                        self.lookup_weight_trigram(
                            0,
                            BROCA_EOS_TOKEN_ID,
                            prev_id,
                            BROCA_EOS_TOKEN_ID,
                        ) / 3
                    } else {
                        0
                    };
                    let eos_noise = sample_babble_noise(rng, babble);
                    let residual_done_bonus = (cur_sim - 196) * 2;
                    eos_tri_spec
                        + eos_bi_spec
                        + eos_tri_gen
                        + eos_bi_gen
                        + residual_done_bonus
                        + eos_noise
                } else if !is_last_clause && clause_emitted_pairs.len() >= 2 {
                    // Clause boundary handoff once Premise clause has reached high local coverage.
                    let local_sim = active_target.similarity_q8(&emitted_local).raw() as i32;
                    if local_sim >= 224 {
                        240
                    } else {
                        i32::MIN / 2
                    }
                } else {
                    i32::MIN / 2
                };

                let depth = ((global_pos % 10) + 1) as u8;
                for &(cand_id, cand_text, cand_coord) in &candidates {
                    let syn_tri_spec =
                        self.lookup_weight_trigram(clause_key, prev2_id, prev_id, cand_id);
                    let syn_bi_spec = self.lookup_weight_trigram(
                        clause_key,
                        BROCA_EOS_TOKEN_ID,
                        prev_id,
                        cand_id,
                    ) / 2;
                    let syn_tri_gen = if prev_id != BROCA_EOS_TOKEN_ID {
                        (self.lookup_weight_trigram(0, prev2_id, prev_id, cand_id) * 3) / 4
                    } else {
                        0
                    };
                    let syn_bi_gen = if prev_id != BROCA_EOS_TOKEN_ID {
                        self.lookup_weight_trigram(0, BROCA_EOS_TOKEN_ID, prev_id, cand_id) / 3
                    } else {
                        0
                    };
                    let l2_prior = synapses_opt
                        .and_then(|s| s.get(LayerId::L2Concept, prev_id, cand_id))
                        .map(|e| (e.weight.raw() as i32) / 8)
                        .unwrap_or(0);

                    // Arcuate semantic projection against remaining clause torus residual AND
                    // 12-prime CRT Coherent Coincidence check on the active clause target torus.
                    let lex_torus = MultiEpgTorus::encode_coord(cand_coord, Gear16::from_raw(192));
                    let pos_torus = MultiEpgTorus::encode_coord(
                        cand_coord.permute_depth(depth),
                        Gear16::from_raw(144),
                    );
                    let cand_torus = MultiEpgTorus::bundle(&[lex_torus, pos_torus]);
                    let sem_align = (residual.dot(&cand_torus) / 5120).clamp(-224, 320) as i32;
                    let coherent_rings = crt_coherent_rings(active_target, &cand_coord, 96);

                    // 12-Prime CRT Semantic Resonance Gate:
                    // A token genuinely active in `active_target` fires coherently on >= 10/12 prime rings;
                    // unrelated off-topic phrases cannot hijack novel thoughts via general syntax momentum!
                    let gen_syntax = syn_tri_gen + syn_bi_gen;
                    let gated_gen_syntax = if coherent_rings >= 10 {
                        gen_syntax.clamp(-256, 320)
                    } else {
                        (gen_syntax / 16).clamp(-48, 16)
                    };
                    let off_topic_penalty = if coherent_rings < 10 {
                        -((160 * (256 - (babble / 2).min(200))) / 256)
                    } else {
                        0
                    };

                    // Absolute refractory penalty on immediate repeat ("달 달"); softer penalty on earlier reuse.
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
            token_ids,
            tokens,
            text,
            transitions,
            target_coord: plan.combined_torus.dominant_coord(),
            babble_rate_q8: babble,
            clauses_planned,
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

    /// Dual-Reward Arcuate Fasciculus self-listening closed loop with explicit target complexity:
    /// - `fidelity_q8 = cosine_sim_q8(target_torus, wernicke_reconstructed)`
    /// - `fluency_q8  = vocab.score_syntactic_fluency_hashes_q8(&utterance.token_ids)`
    /// - `net_reward  = (fidelity_q8 * 3 + fluency_q8 * 2) / 5 - (len_excess * BREVITY_PENALTY_Q8)`
    /// - Applies retrospective `PAM`/`PPL1` + local Wernicke predictive-error feedback onto
    ///   2nd-order `motor_syntax_synapses` and the cortex's 128-step `EligibilityTrace`.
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

        // Pure-integer Wernicke syntactic fluency axis (`0..=256`).
        let fluency_q8 = if !vocab.word_bigrams.is_empty() {
            vocab.score_syntactic_fluency_hashes_q8(&utterance.token_ids)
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

        // Excess-only brevity penalty above target complexity (`4..=10`) so particles & endings thrive!
        let allowed_len = target_complexity.clamp(BROCA_TARGET_LEN_MIN, BROCA_TARGET_LEN_MAX) as i32;
        let len_excess = (utterance.tokens.len() as i32 - allowed_len).max(0);
        let brevity_cost_q8 = len_excess * BROCA_BREVITY_PENALTY_Q8;

        // Dual-Reward fusion: 60% semantic fidelity + 40% Wernicke syntactic fluency - excess length cost.
        let net_reward_q8 = (fidelity_q8 * 3 + fluency_q8 * 2) / 5 - brevity_cost_q8;
        let passed = !utterance.tokens.is_empty() && net_reward_q8 >= BROCA_SELF_LISTEN_PASS_Q8;

        let (pam_q8, ppl1_q8) = if passed {
            (net_reward_q8.clamp(96, 256), 0)
        } else {
            (0, (256 - net_reward_q8.max(0)).clamp(64, 256))
        };

        // Dual-reward retrospective synapse update + Arcuate auditory prediction-error rehearsal.
        let synapses_updated = self.reinforce_transitions_arcuate(
            &utterance.transitions,
            target_torus,
            vocab,
            pam_q8,
            ppl1_q8,
            fidelity_q8,
        );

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
            self.update_synapse_trigram(
                tr.residual_hash,
                tr.prev2_token_id,
                tr.prev_token_id,
                tr.next_token_id,
                delta,
                pam_q8 > 0,
            );
            self.update_synapse_trigram(
                tr.residual_hash,
                BROCA_EOS_TOKEN_ID,
                tr.prev_token_id,
                tr.next_token_id,
                delta / 2,
                pam_q8 > 0,
            );
            // Train residual-agnostic 2nd-order & 1st-order Korean syntax ONLY when `prev != BOS`
            // so no single concept's starter word hijacks unrelated target concepts.
            if tr.prev_token_id != BROCA_EOS_TOKEN_ID {
                self.update_synapse_trigram(
                    0,
                    tr.prev2_token_id,
                    tr.prev_token_id,
                    tr.next_token_id,
                    (delta * 3) / 4,
                    pam_q8 > 0,
                );
                self.update_synapse_trigram(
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

    /// Dual-Reward + Arcuate Fasciculus predictive-coding transition trainer:
    /// - Reinforces Wernicke-fluent transitions with `PAM`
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
        if vocab.word_bigrams.is_empty() {
            return self.reinforce_transitions(transitions, pam_q8, ppl1_q8);
        }

        let n = transitions.len();
        let mut updated = 0usize;

        for (i, tr) in transitions.iter().enumerate() {
            let p2 = to_wernicke_id(tr.prev2_token_id);
            let p1 = to_wernicke_id(tr.prev_token_id);
            let nx = to_wernicke_id(tr.next_token_id);
            let step_fluency = vocab.score_transition_q8(p2, p1, nx);
            // Only apply Wernicke syntactic PPL1 when `p1` actually has learned Korean outgoing
            // transitions (unseen symbolic math/physics tokens like `6*x` use pure PAM/PPL1).
            let p1_has_syntax_prior = p1 != WERNICKE_BOUNDARY_ID
                && vocab.token_out_totals.get(&p1).copied().unwrap_or(0) > 0;
            let bos_target_has_syntax_prior = p1 == WERNICKE_BOUNDARY_ID
                && nx != WERNICKE_BOUNDARY_ID
                && vocab.token_freq_u32.get(&nx).copied().unwrap_or(0) > 0;

            let dist_from_end = (n - 1 - i) as i32;
            let decay_num = (8 - dist_from_end.min(6)).max(2);

            if step_fluency >= 104 || (!p1_has_syntax_prior && !bos_target_has_syntax_prior) {
                // Locally fluent Korean transition OR symbolic math/physics token outside prose grammar.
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
                self.update_synapse_trigram(
                    tr.residual_hash,
                    tr.prev2_token_id,
                    tr.prev_token_id,
                    tr.next_token_id,
                    delta,
                    inc_hit,
                );
                self.update_synapse_trigram(
                    tr.residual_hash,
                    BROCA_EOS_TOKEN_ID,
                    tr.prev_token_id,
                    tr.next_token_id,
                    delta / 2,
                    inc_hit,
                );
                if tr.prev_token_id != BROCA_EOS_TOKEN_ID {
                    self.update_synapse_trigram(
                        0,
                        tr.prev2_token_id,
                        tr.prev_token_id,
                        tr.next_token_id,
                        (delta * 3) / 4,
                        inc_hit,
                    );
                    self.update_synapse_trigram(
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
                // High Wernicke syntactic prediction error -> suppress broken jump via local PPL1!
                let suppress = -((ppl1_q8.max(128) * decay_num) / 16).clamp(24, 96);
                self.update_synapse_trigram(
                    tr.residual_hash,
                    tr.prev2_token_id,
                    tr.prev_token_id,
                    tr.next_token_id,
                    suppress,
                    false,
                );
                if tr.prev_token_id != BROCA_EOS_TOKEN_ID {
                    self.update_synapse_trigram(
                        0,
                        tr.prev2_token_id,
                        tr.prev_token_id,
                        tr.next_token_id,
                        suppress / 2,
                        false,
                    );
                }
                updated += 1;

                // Arcuate Fasciculus auditory prediction-error rehearsal:
                // Find the corpus-predicted continuation leaving `(p2, p1)` that best aligns with `target_torus`
                // (or bridges in 1 hop to a token aligned with `target_torus`).
                let conts = vocab.predicted_continuations(p2, p1);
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
                    // 1-hop lookahead through Wernicke transitions to see if `cand_h` bridges cleanly
                    // (e.g. content -> particle -> next content word in `target_torus`)!
                    let cand_u32 = token_id_from_hash(cand_h);
                    let mut best_hop: Option<(u64, i32)> = None;
                    for (hop_h, hop_flu) in vocab.predicted_continuations(p1, cand_u32).into_iter().take(12) {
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
                    self.update_synapse_trigram(
                        tr.residual_hash,
                        tr.prev2_token_id,
                        tr.prev_token_id,
                        corr_h,
                        nudge,
                        true,
                    );
                    self.update_synapse_trigram(
                        tr.residual_hash,
                        BROCA_EOS_TOKEN_ID,
                        tr.prev_token_id,
                        corr_h,
                        nudge / 2,
                        true,
                    );
                    if tr.prev_token_id != BROCA_EOS_TOKEN_ID {
                        self.update_synapse_trigram(
                            0,
                            tr.prev2_token_id,
                            tr.prev_token_id,
                            corr_h,
                            (nudge * 2) / 3,
                            true,
                        );
                        self.update_synapse_trigram(
                            0,
                            BROCA_EOS_TOKEN_ID,
                            tr.prev_token_id,
                            corr_h,
                            nudge / 3,
                            true,
                        );
                    }
                    updated += 1;

                    // Also prime the 1-hop bridge transition `(prev, corr -> bridge_next)` in 2nd-order memory!
                    if let Some(bridge_h) = bridge_next_opt {
                        if corr_h != BROCA_EOS_TOKEN_ID {
                            self.update_synapse_trigram(
                                tr.residual_hash,
                                tr.prev_token_id,
                                corr_h,
                                bridge_h,
                                36,
                                true,
                            );
                            self.update_synapse_trigram(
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

    // 2. Build internal thought ClausePlan purely as 12-prime torus vectors from recalled CA3 / L3 / verified result.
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

    // 4. Automatic 1x Self-Repair if semantic fidelity or Wernicke syntactic fluency fell below threshold!
    let needs_repair = !sl1.passed
        || sl1.fluency_q8 < BROCA_SELF_REPAIR_FLUENCY_Q8
        || sl1.fidelity_q8 < BROCA_SELF_REPAIR_FIDELITY_Q8;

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
        cycle,
        clauses_planned: plan.clauses.len().max(1),
        initial_utterance,
        initial_fidelity_q8,
        initial_fluency_q8,
        utterance: final_sl.utterance.text,
        fidelity_q8: final_sl.fidelity_q8,
        fluency_q8: final_sl.fluency_q8,
        net_reward_q8: final_sl.net_reward_q8,
        self_repaired,
        passed: final_sl.passed,
        pam_q8: final_sl.pam_q8,
        ppl1_q8: final_sl.ppl1_q8,
        all_ch24_stable,
    }
}

/// Construct an internal 1-or-2 clause [`ClausePlan`] purely as 12-prime torus representations
/// from Hippocampus CA3 recall, Wernicke L3 associations, and verified cognitive-cycle output.
fn build_internal_thought_plan(
    brain: &GearCortex,
    user_input: &str,
    cycle: &CognitiveCycleReport,
) -> ClausePlan {
    // Extract grounded content lexemes from user query (primary) and verified symbolic answers (secondary).
    let user_cues: Vec<u64> = brain
        .lang
        .extract_matching_lexemes(user_input)
        .into_iter()
        .filter(|&h| {
            brain
                .lang
                .text_of(h)
                .is_some_and(|t| !is_function_particle(t))
        })
        .collect();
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
                brain
                    .lang
                    .text_of(h)
                    .is_some_and(|t| !is_function_particle(t))
            })
            .collect()
    } else {
        Vec::new()
    };

    // 1. Search Hippocampus CA3 grounded `[Syntax]` engrams prioritizing user query content overlap!
    let mut best_engram_words: Option<(Vec<String>, i32)> = None;
    for engram in &brain.hippocampus_ca3.engrams {
        let Some(body) = engram.payload_summary.strip_prefix("[Syntax] ") else {
            continue;
        };
        let words: Vec<String> = body.split_whitespace().map(|s| s.to_string()).collect();
        if words.is_empty() {
            continue;
        }
        let mut overlap = 0i32;
        for w in &words {
            if is_function_particle(w) {
                continue;
            }
            let wh = LanguageChannel::token_hash(w);
            if user_cues.contains(&wh) {
                overlap += 192;
            } else if answer_cues.contains(&wh) {
                overlap += 72;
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

    if let Some((words, _)) = best_engram_words {
        let refs: Vec<&str> = words.iter().map(|s| s.as_str()).collect();
        return BrocaArea::plan_clauses_from_words(&refs);
    }

    // 2. Otherwise assemble a thought torus by following Wernicke L3/L2 associative hops from cue lexemes.
    let mut chain_words: Vec<String> = Vec::new();
    for &h in user_cues.iter().chain(answer_cues.iter()).take(2) {
        if let Some(txt) = brain.lang.text_of(h) {
            if !chain_words.iter().any(|w| w == txt) {
                chain_words.push(txt.to_string());
            }
            for assoc in brain.lang.recall_associates(&brain.cortex, txt, 4) {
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
        return BrocaArea::plan_clauses_from_words(&refs);
    }

    // 3. Fallback: encode verified ReasoningTree or active L4 Goal torus directly into a ClausePlan.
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

    let fallback_words: Vec<&str> = DEFAULT_KOREAN_GROUNDING[0].split_whitespace().collect();
    BrocaArea::plan_clauses_from_words(&fallback_words)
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
