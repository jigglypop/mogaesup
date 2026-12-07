//! Emergent Broca Area — Motor Speech Serialization, Arcuate Fasciculus Self-Listening,
//! and 2-Cortex Referential Communication Game (Zero Hardcoded Templates).
//!
//! Serializes L4 12-prime torus thoughts into 1D token sequences purely through learned
//! integer motor-syntax synapses `(residual_hash, prev_token_id) -> next_token_id`,
//! deterministic integer `Token Babbling`, and retrospective 128-step `EligibilityTrace`
//! credit assignment driven by Arcuate Fasciculus self-listening (`PAM` / `PPL1`).
//!
//! Pure-integer Q8.8 arithmetic only (zero floating-point operations, zero `unsafe`).

use crate::cortex::{EligibilityTrace, LayerId, PredictiveCortex, SynapseBank, TraceEntry};
use crate::gear::{
    fnv1a_64, format_q8, Gear16, MultiEpgTorus, SplitMix64, TorusCoord, GEAR_SCALE, NUM_PRIMES,
};
use crate::lang::LanguageChannel;
use crate::GearCortex;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

/// Vocabulary view alias backed by [`LanguageChannel`].
pub type Vocab = LanguageChannel;

/// Sentinel token ID representing both Start-Of-Sequence (BOS) and End-Of-Sequence (EOS).
pub const BROCA_EOS_TOKEN_ID: u64 = 0;

/// Maximum motor-syntax transitions stored in [`BrocaArea`] before pruning.
pub const BROCA_MAX_SYNAPSES: usize = 2048;

/// Ch24 absolute weight ceiling for any Broca motor-syntax synapse (`4.00` in Q8.8).
pub const BROCA_MAX_WEIGHT_Q8: i16 = 1024;

/// Per-token brevity penalty in Q8.8 (`8 / 256 = 0.03125`) encouraging concise utterances.
pub const BROCA_BREVITY_PENALTY_Q8: i32 = 8;

/// Minimum net reward (`fidelity_q8 - len * BREVITY_PENALTY_Q8`) to trigger `PAM` reinforcement.
pub const BROCA_SELF_LISTEN_PASS_Q8: i32 = 112;

/// Minimum absolute Q8.8 weight to lock a Broca syntax synapse during Sleep Consolidation.
pub const BROCA_CONSOLIDATE_WEIGHT_Q8: i16 = 160;

/// Weak unconsolidated babbling synapses below this weight with `hits <= 1` are pruned on Sleep.
pub const BROCA_PRUNE_WEIGHT_Q8: i16 = 64;

/// Default maximum tokens emitted in one Broca utterance.
pub const BROCA_DEFAULT_MAX_LEN: usize = 6;

/// Single integer motor-syntax transition `(residual_hash, prev_token_id) -> next_token_id`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct BrocaSynapse {
    pub residual_hash: u64,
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
            prev_token_id: BROCA_EOS_TOKEN_ID,
            next_token_id: BROCA_EOS_TOKEN_ID,
            weight_q8: 0,
            hits: 0,
            consolidated: false,
        }
    }
}

/// Recorded transition step emitted during one Broca utterance (for 128-step credit assignment).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct BrocaTransition {
    pub residual_hash: u64,
    pub prev_token_id: u64,
    pub next_token_id: u64,
}

/// 1D token sequence emitted by [`BrocaArea::emit_sequence`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BrocaUtterance {
    pub token_ids: Vec<u64>,
    pub tokens: Vec<String>,
    pub text: String,
    pub transitions: Vec<BrocaTransition>,
    pub target_coord: TorusCoord,
    pub babble_rate_q8: i32,
}

/// Telemetry from one Arcuate Fasciculus self-listening closed-loop evaluation.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SelfListenOutcome {
    pub utterance: BrocaUtterance,
    pub reconstructed: TorusCoord,
    pub fidelity_q8: i32,
    pub fluency_bonus_q8: i32,
    pub brevity_cost_q8: i32,
    pub net_reward_q8: i32,
    pub passed: bool,
    pub pam_q8: i32,
    pub ppl1_q8: i32,
    pub synapses_updated: usize,
}

/// Summary report returned after `/babble <rounds>` self-listening training.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BabbleTrainReport {
    pub rounds: u32,
    pub early_avg_fidelity_q8: i32,
    pub late_avg_fidelity_q8: i32,
    pub early_avg_len_q8: i32,
    pub late_avg_len_q8: i32,
    pub pass_count: u32,
    pub active_broca_synapses: usize,
    pub sample_target: String,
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

/// Wernicke pure-integer sequence encoder: maps a 1D ordered list of `(token_id, coord)` pairs
/// into a Ch24-bounded 12-prime [`MultiEpgTorus`] sensitive to both token identity and order.
pub fn wernicke_encode_sequence(tokens: &[(u64, TorusCoord)]) -> MultiEpgTorus {
    if tokens.is_empty() {
        return MultiEpgTorus::zero();
    }
    let mut parts = Vec::with_capacity(tokens.len() * 2);
    for (pos, &(_, coord)) in tokens.iter().enumerate() {
        // Primary lexical identity bump on all 12 prime rings.
        parts.push(MultiEpgTorus::encode_coord(coord, Gear16::from_raw(192)));
        // Order-sensitive depth-permuted positional binding so word order affects cosine fidelity!
        let depth = ((pos % 4) + 1) as u8;
        parts.push(MultiEpgTorus::encode_coord(
            coord.permute_depth(depth),
            Gear16::from_raw(96),
        ));
    }
    MultiEpgTorus::bundle(&parts)
}

/// Encode a target sequence of strings through Wernicke into a Ch24-bounded target torus.
pub fn wernicke_encode_words(words: &[&str]) -> MultiEpgTorus {
    let pairs: Vec<(u64, TorusCoord)> = words
        .iter()
        .filter(|w| !w.trim().is_empty())
        .map(|w| {
            let h = LanguageChannel::token_hash(w);
            (h, TorusCoord::from_hash(h))
        })
        .collect();
    wernicke_encode_sequence(&pairs)
}

/// Pure-integer Q8.8 cosine similarity between two 12-prime coordinates (`-256..=256`).
pub fn coord_cosine_sim_q8(a: &TorusCoord, b: &TorusCoord) -> i32 {
    let ta = MultiEpgTorus::encode_coord(*a, Gear16::ONE);
    let tb = MultiEpgTorus::encode_coord(*b, Gear16::ONE);
    ta.similarity_q8(&tb).raw() as i32
}

/// Emergent Broca motor-speech serialization cortex with Ch24-bounded syntax synapses.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct BrocaArea {
    /// Sparse motor-syntax transitions `(residual_hash, prev_token_id) -> next_token_id`.
    pub motor_syntax_synapses: Vec<BrocaSynapse>,
    /// Lifetime count of utterances emitted.
    pub total_utterances: u64,
    /// Lifetime count of Arcuate Fasciculus self-listening evaluations.
    pub total_self_listens: u64,
    /// Lifetime count of self-listening evaluations that passed (`PAM`).
    pub passed_self_listens: u64,
    /// Most recent self-listening fidelity in Q8.8 (`-256..=256`).
    pub last_fidelity_q8: i32,
    /// Most recent emitted 1D token sequence text.
    pub last_utterance: String,
    #[serde(skip)]
    index: HashMap<(u64, u64, u64), usize>,
    #[serde(skip)]
    indexed_len: usize,
}

impl PartialEq for BrocaArea {
    fn eq(&self, other: &Self) -> bool {
        self.motor_syntax_synapses == other.motor_syntax_synapses
            && self.total_utterances == other.total_utterances
            && self.total_self_listens == other.total_self_listens
            && self.passed_self_listens == other.passed_self_listens
            && self.last_fidelity_q8 == other.last_fidelity_q8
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
            last_fidelity_q8: 0,
            last_utterance: String::new(),
            index: HashMap::new(),
            indexed_len: 0,
        }
    }

    /// Rebuild runtime O(1) transition lookup index (called automatically after load/prune).
    pub fn rebuild_index(&mut self) {
        self.index.clear();
        self.index.reserve(self.motor_syntax_synapses.len());
        for (idx, syn) in self.motor_syntax_synapses.iter().enumerate() {
            self.index
                .insert((syn.residual_hash, syn.prev_token_id, syn.next_token_id), idx);
        }
        self.indexed_len = self.motor_syntax_synapses.len();
    }

    #[inline]
    fn ensure_index(&mut self) {
        if self.indexed_len != self.motor_syntax_synapses.len() {
            self.rebuild_index();
        }
    }

    /// Read Q8.8 motor-syntax weight for `(residual_hash, prev_token_id, next_token_id)`.
    pub fn lookup_weight(&self, residual_hash: u64, prev_token_id: u64, next_token_id: u64) -> i32 {
        if self.indexed_len == self.motor_syntax_synapses.len() {
            if let Some(&idx) = self
                .index
                .get(&(residual_hash, prev_token_id, next_token_id))
            {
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
                    && s.prev_token_id == prev_token_id
                    && s.next_token_id == next_token_id
            })
            .map(|s| s.weight_q8 as i32)
            .unwrap_or(0)
    }

    /// Update a motor-syntax synapse weight with strict Ch24 clamping (`[-1024, 1024]`).
    pub fn update_synapse(
        &mut self,
        residual_hash: u64,
        prev_token_id: u64,
        next_token_id: u64,
        delta_q8: i32,
        increment_hit: bool,
    ) {
        self.ensure_index();
        let key = (residual_hash, prev_token_id, next_token_id);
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

    /// Serialize a single 12-prime target coordinate `target` into a 1D token sequence
    /// using learned motor-syntax synapses + deterministic integer `Token Babbling`.
    pub fn emit_sequence(
        &mut self,
        target: &TorusCoord,
        vocab: &Vocab,
        babble_rate_q8: i32,
        max_len: usize,
    ) -> BrocaUtterance {
        let target_torus = MultiEpgTorus::encode_coord(*target, Gear16::ONE);
        let seed = fnv1a_64(&target.phases) ^ self.total_utterances.wrapping_mul(0x9e37_79b9_7f4a_7c15);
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
        self.ensure_index();
        let cap = max_len.clamp(1, 16);
        let babble = babble_rate_q8.clamp(0, 512);

        // Deterministic ordered candidate vocabulary pool (up to 64 active lexemes by familiarity/count).
        let mut candidates: Vec<(u64, &str, TorusCoord)> = vocab
            .lexicon
            .values()
            .filter(|e| !e.text.trim().is_empty())
            .map(|e| (e.hash, e.text.as_str(), e.coord))
            .collect();
        candidates.sort_by_key(|a| a.0);

        let mut token_ids = Vec::with_capacity(cap);
        let mut tokens = Vec::with_capacity(cap);
        let mut transitions = Vec::with_capacity(cap + 1);
        let mut emitted_pairs: Vec<(u64, TorusCoord)> = Vec::with_capacity(cap);
        let mut prev_id = BROCA_EOS_TOKEN_ID;
        let target_sig = fnv1a_64(&target_coord.phases);

        for pos in 0..cap {
            if candidates.is_empty() {
                break;
            }
            let emitted_torus = wernicke_encode_sequence(&emitted_pairs);
            let residual = target_torus.sub(&emitted_torus);
            let residual_hash = fnv1a_64(&residual.dominant_coord().phases) ^ target_sig.rotate_left((pos as u32) * 5);

            // Evaluate EOS option once at least 1 token has been spoken.
            let mut best_id = BROCA_EOS_TOKEN_ID;
            let mut best_text: Option<&str> = None;
            let mut best_coord = TorusCoord::default();
            let mut best_score = if pos >= 1 {
                let cur_sim = target_torus.similarity_q8(&emitted_torus).raw() as i32;
                let eos_syn = self.lookup_weight(residual_hash, prev_id, BROCA_EOS_TOKEN_ID);
                let eos_gen = self.lookup_weight(0, prev_id, BROCA_EOS_TOKEN_ID) / 2;
                let eos_noise = sample_babble_noise(rng, babble);
                let residual_done_bonus = (cur_sim - 165) * 2;
                eos_syn + eos_gen + residual_done_bonus + eos_noise
            } else {
                i32::MIN / 2
            };

            let depth = ((pos % 4) + 1) as u8;
            for &(cand_id, cand_text, cand_coord) in &candidates {
                let syn_spec = self.lookup_weight(residual_hash, prev_id, cand_id);
                let syn_gen = self.lookup_weight(0, prev_id, cand_id) / 2;
                let l2_prior = synapses_opt
                    .and_then(|s| s.get(LayerId::L2Concept, prev_id, cand_id))
                    .map(|e| (e.weight.raw() as i32) / 6)
                    .unwrap_or(0);

                // Arcuate semantic projection: match candidate lexical + positional torus against residual.
                let lex_torus = MultiEpgTorus::encode_coord(cand_coord, Gear16::from_raw(192));
                let pos_torus = MultiEpgTorus::encode_coord(
                    cand_coord.permute_depth(depth),
                    Gear16::from_raw(96),
                );
                let cand_torus = MultiEpgTorus::bundle(&[lex_torus, pos_torus]);
                let sem_align = (residual.dot(&cand_torus) / 8192).clamp(-192, 224) as i32;

                // Suppress repeating an already-emitted token in the same utterance.
                let repeat_penalty = if token_ids.contains(&cand_id) { -220 } else { 0 };
                let noise = sample_babble_noise(rng, babble);

                // When babble rate is high (early untrained babbling), dampen arcuate semantic
                // guidance slightly so babbling genuinely explores before self-listening converges.
                let sem_scaled = (sem_align * (512 - babble / 2)) / 512;
                let total_score =
                    syn_spec + syn_gen + l2_prior + sem_scaled + repeat_penalty + noise;

                if total_score > best_score {
                    best_score = total_score;
                    best_id = cand_id;
                    best_text = Some(cand_text);
                    best_coord = cand_coord;
                }
            }

            let tr = BrocaTransition {
                residual_hash,
                prev_token_id: prev_id,
                next_token_id: best_id,
            };
            transitions.push(tr);
            trace.push(TraceEntry {
                tick,
                layer: LayerId::L1Token,
                src_key: residual_hash ^ prev_id,
                dst_key: best_id,
                phase_delta: [0i16; NUM_PRIMES],
                strength: Gear16::ONE,
            });

            if best_id == BROCA_EOS_TOKEN_ID {
                break;
            }
            if let Some(txt) = best_text {
                token_ids.push(best_id);
                tokens.push(txt.to_string());
                emitted_pairs.push((best_id, best_coord));
                prev_id = best_id;
            } else {
                break;
            }
        }

        let text = tokens.join(" ");
        self.total_utterances = self.total_utterances.saturating_add(1);
        self.last_utterance = text.clone();

        BrocaUtterance {
            token_ids,
            tokens,
            text,
            transitions,
            target_coord: *target_coord,
            babble_rate_q8: babble,
        }
    }

    /// Arcuate Fasciculus self-listening closed loop:
    /// Feeds emitted sequence `utterance` back into Wernicke, computes integer cosine
    /// `fidelity_q8 = cosine_sim_q8(target, reconstructed)`, applies brevity penalty,
    /// and retroactively reinforces (`PAM`) or suppresses (`PPL1`) every Broca syntax
    /// transition in the utterance & 128-step trace.
    pub fn self_listen_step(
        &mut self,
        target_torus: &MultiEpgTorus,
        utterance: BrocaUtterance,
        vocab: &Vocab,
        cortex: &mut PredictiveCortex,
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

        // Korean Wernicke order fluency bonus from grounded L2 bigram synapses.
        let mut fluency_bonus_q8 = 0i32;
        for win in utterance.token_ids.windows(2) {
            if let Some(edge) = cortex.synapses.get(LayerId::L2Concept, win[0], win[1]) {
                if edge.weight.raw() > 0 {
                    fluency_bonus_q8 = (fluency_bonus_q8 + 12).min(36);
                }
            }
        }

        let brevity_cost_q8 = (utterance.tokens.len() as i32) * BROCA_BREVITY_PENALTY_Q8;
        let net_reward_q8 = fidelity_q8 + fluency_bonus_q8 - brevity_cost_q8;
        let passed = !utterance.tokens.is_empty() && net_reward_q8 >= BROCA_SELF_LISTEN_PASS_Q8;

        let (pam_q8, ppl1_q8) = if passed {
            ((net_reward_q8).clamp(96, 256), 0)
        } else {
            (0, (256 - fidelity_q8.max(0)).clamp(64, 256))
        };

        let synapses_updated = self.reinforce_transitions(&utterance.transitions, pam_q8, ppl1_q8);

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

        SelfListenOutcome {
            utterance,
            reconstructed,
            fidelity_q8,
            fluency_bonus_q8,
            brevity_cost_q8,
            net_reward_q8,
            passed,
            pam_q8,
            ppl1_q8,
            synapses_updated,
        }
    }

    /// Retrospectively reinforce (`PAM`) or suppress (`PPL1`) a sequence of Broca transitions
    /// across both residual-specific and general bigram syntax pathways (Ch24-bounded).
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
            // Exponential-like integer recency weighting across the emitted chain.
            let dist_from_end = (n - 1 - i) as i32;
            let decay_num = (8 - dist_from_end.min(6)).max(2);
            let delta = if pam_q8 > 0 {
                (pam_q8 * decay_num) / 16
            } else {
                -((ppl1_q8 * decay_num) / 20)
            };
            self.update_synapse(
                tr.residual_hash,
                tr.prev_token_id,
                tr.next_token_id,
                delta,
                pam_q8 > 0,
            );
            // Also train residual-agnostic word-to-word bigram (`residual_hash = 0`) for word order,
            // excluding BOS (`prev_token_id == BROCA_EOS_TOKEN_ID`) so one concept's starter word
            // never hijacks unrelated target concepts.
            if tr.prev_token_id != BROCA_EOS_TOKEN_ID {
                self.update_synapse(0, tr.prev_token_id, tr.next_token_id, delta / 2, pam_q8 > 0);
            }
            updated += 1;
        }
        updated
    }

    /// Offline Sleep Replay consolidation for Broca motor-syntax synapses:
    /// locks high-confidence recurring transitions (`consolidated = true`) and prunes low-value babbling noise.
    pub fn sleep_consolidate_synapses(&mut self) -> BrocaSleepSummary {
        let synapses_before = self.motor_syntax_synapses.len();
        for syn in &mut self.motor_syntax_synapses {
            if syn.weight_q8 >= BROCA_CONSOLIDATE_WEIGHT_Q8 && syn.hits >= 2 {
                syn.consolidated = true;
            }
        }
        self.motor_syntax_synapses.retain(|syn| {
            if syn.consolidated {
                return true;
            }
            !(syn.weight_q8.abs() < BROCA_PRUNE_WEIGHT_Q8 && syn.hits <= 1)
        });
        self.clamp_ch24();
        self.rebuild_index();
        let synapses_after = self.motor_syntax_synapses.len();
        let consolidated_count = self.consolidated_count();
        BrocaSleepSummary {
            synapses_before,
            synapses_after,
            consolidated_count,
            pruned_count: synapses_before.saturating_sub(synapses_after),
        }
    }

    /// Approximate heap + struct memory footprint in bytes.
    pub fn approx_memory_bytes(&self) -> usize {
        std::mem::size_of::<Self>()
            + self.motor_syntax_synapses.capacity() * std::mem::size_of::<BrocaSynapse>()
            + self.last_utterance.capacity()
    }
}

#[inline]
fn sample_babble_noise(rng: &mut SplitMix64, babble_rate_q8: i32) -> i32 {
    if babble_rate_q8 <= 0 {
        return 0;
    }
    let raw = ((rng.next_u64() % 513) as i32) - 256;
    (raw * babble_rate_q8) / GEAR_SCALE
}

/// Default grounded Korean + STEM concept seeds used when a fresh brain runs `/babble` or `/referential`.
const DEFAULT_KOREAN_GROUNDING: &[&str] = &[
    "운동량 보존 법칙 성립",
    "에너지 차원 정합 통과",
    "사과 과일 나무 열매",
    "태양 빛 광합성 산소",
    "파도 달 인력 발생",
    "다항식 미분 도함수 증명",
];

/// Ensure Wernicke (`lang` + L2 synapses) has Korean lexical grounding before babble training.
pub fn ensure_korean_grounding(brain: &mut GearCortex) -> Vec<(String, Vec<String>, MultiEpgTorus)> {
    if brain.lang.vocab_size() < 8 {
        for &sent in DEFAULT_KOREAN_GROUNDING {
            brain.process_text(sent);
        }
    }

    let mut targets = Vec::new();
    // 1. Include verified consolidated lemmas if present.
    for lemma in brain.cortex.lemmas.iter().take(4) {
        let words: Vec<String> = lemma
            .conclusion
            .split(|c: char| c.is_whitespace() || matches!(c, ',' | '.' | '(' | ')' | '[' | ']'))
            .filter(|s| !s.is_empty())
            .take(4)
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
            let torus = wernicke_encode_words(&refs);
            targets.push((lemma.signature.clone(), words, torus));
        }
    }

    // 2. Always include grounded Korean propositions so Broca converges onto Korean syntax & lexemes.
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
        let torus = wernicke_encode_words(&refs);
        targets.push((sent.to_string(), words, torus));
    }

    targets
}

/// Run `rounds` of self-listening Arcuate Fasciculus babbling training on `brain`,
/// annealing integer babble noise from exploration to exploitation and measuring
/// early vs late reconstruction fidelity (`fidelity_q8`) and brevity.
pub fn babble_train(brain: &mut GearCortex, rounds: u32) -> BabbleTrainReport {
    let effective_rounds = rounds.max(4);
    let targets = ensure_korean_grounding(brain);
    let target_count = targets.len().max(1);
    let half = (effective_rounds / 2).max(1);

    let mut early_fid_sum: i64 = 0;
    let mut early_len_sum: i64 = 0;
    let mut early_n: i64 = 0;
    let mut late_fid_sum: i64 = 0;
    let mut late_len_sum: i64 = 0;
    let mut late_n: i64 = 0;
    let mut pass_count: u32 = 0;
    let mut last_sample_target = String::new();
    let mut last_sample_utt = String::new();

    for r in 0..effective_rounds {
        let (label, _words, torus) = &targets[(r as usize) % target_count];
        let coord = torus.dominant_coord();

        // Pure-integer annealing of babble noise: starts high (360) for genuine exploration,
        // decays cleanly toward 16 as learned Broca syntax synapses take over!
        let remaining = (effective_rounds - 1 - r) as i64;
        let denom = (effective_rounds.saturating_sub(1)).max(1) as i64;
        let babble_q8 = (16 + (344 * remaining) / denom) as i32;

        brain.cortex.tick = brain.cortex.tick.saturating_add(1);
        let tick = brain.cortex.tick;
        let utt = brain.broca.emit_sequence_with_torus(
            &coord,
            torus,
            &brain.lang,
            Some(&brain.cortex.synapses),
            &mut brain.rng,
            &mut brain.cortex.trace,
            tick,
            babble_q8,
            BROCA_DEFAULT_MAX_LEN,
        );
        let out = brain
            .broca
            .self_listen_step(torus, utt, &brain.lang, &mut brain.cortex);

        if out.passed {
            pass_count += 1;
        }
        let len_q8 = (out.utterance.tokens.len() as i64) * (GEAR_SCALE as i64);
        if r < half {
            early_fid_sum += out.fidelity_q8 as i64;
            early_len_sum += len_q8;
            early_n += 1;
        } else {
            late_fid_sum += out.fidelity_q8 as i64;
            late_len_sum += len_q8;
            late_n += 1;
        }

        last_sample_target = label.clone();
        last_sample_utt = out.utterance.text;
    }

    let early_avg_fidelity_q8 = if early_n > 0 {
        (early_fid_sum / early_n) as i32
    } else {
        0
    };
    let late_avg_fidelity_q8 = if late_n > 0 {
        (late_fid_sum / late_n) as i32
    } else {
        early_avg_fidelity_q8
    };
    let early_avg_len_q8 = if early_n > 0 {
        (early_len_sum / early_n) as i32
    } else {
        0
    };
    let late_avg_len_q8 = if late_n > 0 {
        (late_len_sum / late_n) as i32
    } else {
        early_avg_len_q8
    };

    BabbleTrainReport {
        rounds: effective_rounds,
        early_avg_fidelity_q8,
        late_avg_fidelity_q8,
        early_avg_len_q8,
        late_avg_len_q8,
        pass_count,
        active_broca_synapses: brain.broca.motor_syntax_synapses.len(),
        sample_target: last_sample_target,
        sample_utterance: last_sample_utt,
        all_ch24_stable: brain.broca.verify_ch24() && brain.stats().all_ch24_stable,
    }
}

/// 2-Cortex Referential Communication Game:
/// - Only `speaker` sees the secret target concept (SVO proposition or verified Math/Physics Lemma).
/// - `speaker` emits a 1D token sequence `S` via `speaker.broca`.
/// - `listener` receives ONLY `S` and selects among the candidate pool via Wernicke + L2 synapses.
/// - Correct selection rewards BOTH cortices (`PAM`); mismatch suppresses BOTH (`PPL1`).
pub fn run_referential_game(
    speaker: &mut GearCortex,
    listener: &mut GearCortex,
    rounds: u32,
) -> ReferentialReport {
    let effective_rounds = rounds.max(8);
    let spk_targets = ensure_korean_grounding(speaker);
    let _ = ensure_korean_grounding(listener);

    // Build shared candidate target pool (SVO propositions + any verified lemmas from speaker).
    let pool: Vec<(String, Vec<String>, MultiEpgTorus, u64)> = spk_targets
        .into_iter()
        .take(6)
        .map(|(label, words, torus)| {
            let key = fnv1a_64(label.as_bytes());
            // Ensure listener knows all vocabulary words so it can hear speaker's 1D token stream.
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
            (label, words, torus, key)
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
    let mut sample_exchanges: Vec<String> = Vec::new();

    for r in 0..effective_rounds {
        let target_idx = (r as usize) % n_targets;
        let (target_label, _, target_torus, target_key) = &pool[target_idx];
        let target_coord = target_torus.dominant_coord();

        // Two-phase integer babble annealing:
        // - Early half: genuine babbling exploration (`360 -> 56`)
        // - Late half: learned Broca motor-syntax exploitation (`48 -> 8`)
        let babble_q8 = if r < half {
            let early_rem = (half.saturating_sub(1).saturating_sub(r)) as i64;
            let early_den = half.saturating_sub(1).max(1) as i64;
            (56 + (304 * early_rem) / early_den) as i32
        } else {
            let late_span = effective_rounds.saturating_sub(half).max(1);
            let late_idx = r - half;
            let late_rem = (late_span.saturating_sub(1).saturating_sub(late_idx)) as i64;
            let late_den = late_span.saturating_sub(1).max(1) as i64;
            (8 + (40 * late_rem) / late_den) as i32
        };

        speaker.cortex.tick = speaker.cortex.tick.saturating_add(1);
        let tick = speaker.cortex.tick;
        let utt = speaker.broca.emit_sequence_with_torus(
            &target_coord,
            target_torus,
            &speaker.lang,
            Some(&speaker.cortex.synapses),
            &mut speaker.rng,
            &mut speaker.cortex.trace,
            tick,
            babble_q8,
            5,
        );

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
        for (c_idx, (_, _, cand_torus, cand_key)) in pool.iter().enumerate() {
            let wernicke_sim = heard_torus.similarity_q8(cand_torus).raw() as i32;
            let mut assoc_score = 0i32;
            for &tid in &utt.token_ids {
                if let Some(edge) = listener.cortex.synapses.get(LayerId::L3Relation, tid, *cand_key)
                {
                    assoc_score += (edge.weight.raw() as i32) / 4;
                }
            }
            // During early exploration, listener also carries slight initial noise before grounding locks.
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
        let brevity_pen = (utt.tokens.len() as i32) * BROCA_BREVITY_PENALTY_Q8;

        if success {
            let pam = (256 - brevity_pen).clamp(128, 256);
            speaker.broca.reinforce_transitions(&utt.transitions, pam, 0);
            // Listener strengthens token -> target concept synapses on successful communication!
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
            speaker.broca.reinforce_transitions(&utt.transitions, 0, ppl1);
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
        } else {
            late_n += 1;
            if success {
                late_hits += 1;
            }
            late_len_sum += len_q8;
        }

        if r == 0 || r + 1 == effective_rounds || (r + 2 == effective_rounds && sample_exchanges.len() < 3) {
            sample_exchanges.push(format!(
                "R{}: 목표=\"{}\" -> 화자발화=\"{}\" -> 청자선택=\"{}\" ({})",
                r + 1,
                target_label,
                utt.text,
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

    ReferentialReport {
        rounds: effective_rounds,
        num_targets: n_targets,
        early_success_pct,
        late_success_pct,
        total_successes: early_hits + late_hits,
        early_avg_len_q8,
        late_avg_len_q8,
        sample_exchanges,
        all_ch24_stable: speaker.broca.verify_ch24()
            && listener.broca.verify_ch24()
            && speaker.stats().all_ch24_stable
            && listener.stats().all_ch24_stable,
    }
}

impl BabbleTrainReport {
    pub fn format_summary(&self) -> String {
        format!(
            "[브로카 자가청취 훈련 완료] rounds={} | 복원도 {} -> {} | 평균길이 {} -> {} | 통과={}/{} | 브로카시냅스={} | 예시(\"{}\" -> \"{}\") | Ch24={}",
            self.rounds,
            format_q8(self.early_avg_fidelity_q8),
            format_q8(self.late_avg_fidelity_q8),
            format_q8(self.early_avg_len_q8),
            format_q8(self.late_avg_len_q8),
            self.pass_count,
            self.rounds,
            self.active_broca_synapses,
            self.sample_target,
            self.sample_utterance,
            if self.all_ch24_stable { "STABLE" } else { "UNSTABLE" }
        )
    }
}

impl ReferentialReport {
    pub fn format_summary(&self) -> String {
        format!(
            "[2-피질 의사소통 게임] rounds={} (후보 {}종) | 성공률 초기 {}% -> 후기 {}% (누적 {}/{}) | 발화길이 {} -> {} | Ch24={}",
            self.rounds,
            self.num_targets,
            self.early_success_pct,
            self.late_success_pct,
            self.total_successes,
            self.rounds,
            format_q8(self.early_avg_len_q8),
            format_q8(self.late_avg_len_q8),
            if self.all_ch24_stable { "STABLE" } else { "UNSTABLE" }
        )
    }
}
