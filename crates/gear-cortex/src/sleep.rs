//! Offline Sleep Replay, Synaptic Pruning, Permanent Consolidation, and Multi-Cortex Merge.
//!
//! High-salience hippocampal episodes (large `prediction_error` or high `PAM` reward)
//! are rapidly replayed across `L1`–`L4` to lock core rules, vocabulary, and reasoning
//! macros into permanent synapses (`consolidated = true`) while pruning weak noise edges.
//!
//! [`merge_cortex`] merges consolidated synapses and supporting lexical memory from another
//! domain-specialized [`GearCortex`] without conflicts while preserving Ch24 stability.

use crate::basal_ganglia::BasalGanglia;
use crate::broca::BrocaArea;
use crate::cerebellum::{
    CerebellumCompiler, CEREBELLUM_CONF_THRESHOLD_Q8, DOMAIN_LANG, DOMAIN_LOGIC, DOMAIN_MATH,
    DOMAIN_PHYSICS,
};
use crate::cortex::{LayerId, PredictiveCortex, MAX_LEMMAS, MAX_SYNAPSE_WEIGHT};
use crate::gear::{fnv1a_64, Gear16, MultiEpgTorus, NUM_PRIMES, PRIMES};
use crate::hippocampus::HippocampusCa3;
use crate::lang::LanguageChannel;
use crate::GearCortex;
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;

/// Minimum absolute integer synapse weight (`0.75` in Q8.8) required to lock into permanent memory.
pub const CONSOLIDATION_WEIGHT_THRESH: i16 = 192;

/// Weak unconsolidated synapses below this absolute weight (`0.35` in Q8.8) with `<= 1` hit are pruned.
pub const PRUNE_WEIGHT_THRESH: i16 = 90;

/// Summary metrics reported after one offline `sleep_consolidate(cycles)` run.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct SleepReport {
    pub cycles: u32,
    pub episodes_replayed: usize,
    pub hippocampus_before: usize,
    pub hippocampus_after: usize,
    pub synapses_before: usize,
    pub synapses_after: usize,
    pub pruned_count: usize,
    pub consolidated_before: usize,
    pub consolidated_after: usize,
    pub vocab_consolidated: usize,
    pub lemmas_consolidated: usize,
    /// Number of Hippocampus CA3 Sharp-Wave Ripples replayed into cortex & cerebellum (v0.5).
    pub ca3_ripples_replayed: usize,
    /// Number of verified CA3 engrams promoted/reinforced into Cerebellum intuition macros (v0.5).
    pub cerebellum_macros_compiled: usize,
    /// Whether Basal Ganglia cumulative fatigue (`stamina_fatigue_q8`) was cleared post-sleep (v0.5).
    pub bg_fatigue_reset: bool,
    /// Number of Broca motor-syntax synapses locked as permanent during Sleep Replay (v0.6).
    pub broca_consolidated: usize,
    /// Number of weak unconsolidated Broca babbling synapses pruned during Sleep Replay (v0.6).
    pub broca_pruned: usize,
    pub all_ch24_stable: bool,
}

impl Default for SleepReport {
    fn default() -> Self {
        Self {
            cycles: 0,
            episodes_replayed: 0,
            hippocampus_before: 0,
            hippocampus_after: 0,
            synapses_before: 0,
            synapses_after: 0,
            pruned_count: 0,
            consolidated_before: 0,
            consolidated_after: 0,
            vocab_consolidated: 0,
            lemmas_consolidated: 0,
            ca3_ripples_replayed: 0,
            cerebellum_macros_compiled: 0,
            bg_fatigue_reset: false,
            broca_consolidated: 0,
            broca_pruned: 0,
            all_ch24_stable: true,
        }
    }
}

/// Run `cycles` fast offline Sleep Replay cycles:
/// 1. Rank hippocampal episodes by salience (`pam_peak` & `error_peak`).
/// 2. Replay trajectories to reinforce core rules/vocabulary/reasoning macros & mark permanent edges.
/// 3. Apply Ch24-bounded cortical relaxation homeostasis across all 4 layers.
/// 4. Prune weak, unconsolidated noise synapses and clear the short-term hippocampal buffer.
pub fn sleep_consolidate(
    cortex: &mut PredictiveCortex,
    lang: &mut LanguageChannel,
    cycles: u32,
) -> SleepReport {
    let hippocampus_before = cortex.hippocampus.len();
    let synapses_before = cortex.synapses.active_count();
    let consolidated_before = cortex.synapses.consolidated_count();

    let mut episodes = std::mem::take(&mut cortex.hippocampus);
    episodes.sort_by(|a, b| b.salience.cmp(&a.salience).then_with(|| b.tick.cmp(&a.tick)));

    let effective_cycles = cycles.max(1);
    let mut episodes_replayed: usize = 0;

    if !episodes.is_empty() {
        let ep_count = episodes.len();
        for cycle in 0..effective_cycles {
            let ep = &episodes[(cycle as usize) % ep_count];
            episodes_replayed += 1;

            // Boost proportional to episode salience (high PAM reward or high prediction surprise).
            let boost_raw: i16 = if ep.pam_peak.raw() >= 180 {
                44
            } else if ep.pam_peak.raw() >= 96 || ep.error_peak >= 360 {
                28
            } else {
                16
            };

            for step in &ep.trajectory {
                cortex.synapses.update_weight(
                    step.layer,
                    step.src_key,
                    step.dst_key,
                    step.phase_delta,
                    Gear16(boost_raw),
                    true,
                );
            }

            // Homeostatic Ch24 torus relaxation toward low-noise resting state.
            let rest = MultiEpgTorus::zero();
            for layer in &mut cortex.layers {
                layer.state.step_ring_attractor(&rest, 32);
                layer.predicted = MultiEpgTorus::zero();
                layer.error = MultiEpgTorus::zero();
            }
        }
    } else {
        // Even without episodes, still perform homeostatic relaxation & pruning.
        let rest = MultiEpgTorus::zero();
        for _ in 0..effective_cycles.min(8) {
            for layer in &mut cortex.layers {
                layer.state.step_ring_attractor(&rest, 32);
            }
        }
    }

    // Lock strong, repeatedly reinforced rules/associations into permanent cortical memory.
    let mut anchored_keys = BTreeSet::<u64>::new();
    for edge in &mut cortex.synapses.edges {
        if edge.weight.abs().raw() >= CONSOLIDATION_WEIGHT_THRESH && edge.hits >= 2 {
            edge.consolidated = true;
        }
        if edge.consolidated && matches!(edge.layer, LayerId::L2Concept | LayerId::L3Relation) {
            anchored_keys.insert(edge.src_key);
            anchored_keys.insert(edge.dst_key);
        }
    }

    // Prune weak, unconsolidated noise synapses while keeping every consolidated or strong edge.
    let before_vec_len = cortex.synapses.edges.len();
    cortex.synapses.edges.retain(|edge| {
        if edge.consolidated {
            return true;
        }
        let abs_w = edge.weight.abs().raw();
        !(abs_w < PRUNE_WEIGHT_THRESH && edge.hits <= 1)
    });
    let pruned_count = before_vec_len.saturating_sub(cortex.synapses.edges.len());
    cortex.synapses.rebuild_index();

    // Mark core vocabulary items as consolidated so they resist forgetting.
    let mut vocab_consolidated: usize = 0;
    for entry in lang.lexicon.values_mut() {
        if entry.count >= 2 || anchored_keys.contains(&entry.hash) {
            entry.consolidated = true;
            entry.familiarity = entry.familiarity.max(Gear16::from_raw(192));
        }
        if entry.consolidated {
            vocab_consolidated += 1;
        }
    }
    lang.prune_ngram_tables_ch24();
    lang.rebuild_u32_index();

    // Promote high-PAM verified proofs queued in `pending_lemmas` into permanent reusable lemmas.
    let pending = std::mem::take(&mut cortex.pending_lemmas);
    let mut lemmas_consolidated: usize = 0;
    for lemma in pending {
        if let Some(existing) = cortex
            .lemmas
            .iter_mut()
            .find(|l| l.signature == lemma.signature)
        {
            existing.pam_strength = existing.pam_strength.max(lemma.pam_strength);
            existing.uses = existing.uses.saturating_add(lemma.uses);
        } else {
            if cortex.lemmas.len() >= MAX_LEMMAS {
                cortex.lemmas.remove(0);
            }
            cortex.lemmas.push(lemma);
            lemmas_consolidated += 1;
        }
    }

    // Reset short-term transient buffers and calm neuromodulators post-sleep.
    cortex.trace.clear();
    cortex.pam = cortex.pam.scale_ratio(1, 2);
    cortex.ppl1 = Gear16::ZERO;
    cortex.epistemic_hunger = cortex
        .epistemic_hunger
        .scale_ratio(1, 2)
        .clamp(Gear16::from_raw(24), Gear16::ONE);

    let all_ch24_stable = cortex
        .layers
        .iter()
        .all(|l| l.state.verify_ch24_invariants().stable);

    SleepReport {
        cycles: effective_cycles,
        episodes_replayed,
        hippocampus_before,
        hippocampus_after: cortex.hippocampus.len(),
        synapses_before,
        synapses_after: cortex.synapses.active_count(),
        pruned_count,
        consolidated_before,
        consolidated_after: cortex.synapses.consolidated_count(),
        vocab_consolidated,
        lemmas_consolidated,
        ca3_ripples_replayed: 0,
        cerebellum_macros_compiled: 0,
        bg_fatigue_reset: false,
        broca_consolidated: 0,
        broca_pruned: 0,
        all_ch24_stable,
    }
}

fn infer_ripple_domain(summary: &str) -> u8 {
    if summary.starts_with("[Math]") {
        DOMAIN_MATH
    } else if summary.starts_with("[Physics]") {
        DOMAIN_PHYSICS
    } else if summary.starts_with("[Logic]") {
        DOMAIN_LOGIC
    } else {
        DOMAIN_LANG
    }
}

/// v0.6 Integrated Sleep Consolidation:
/// Preserves all v0.1–v0.5 cortical replay, pruning, vocabulary locking, lemma promotion,
/// CA3 Sharp-Wave Ripple transfer, Cerebellum macro promotion, and Basal Ganglia fatigue reset,
/// while also consolidating high-fidelity Broca motor-syntax synapses and pruning weak babbles.
pub fn sleep_consolidate_integrated(
    cortex: &mut PredictiveCortex,
    lang: &mut LanguageChannel,
    hippocampus_ca3: &mut HippocampusCa3,
    cerebellum: &mut CerebellumCompiler,
    basal_ganglia: &mut BasalGanglia,
    broca: &mut BrocaArea,
    cycles: u32,
) -> SleepReport {
    let mut report = sleep_consolidate(cortex, lang, cycles);

    let max_ripples = (cycles as usize).clamp(4, 32);
    let ripples = hippocampus_ca3.sample_sharp_wave_ripples(max_ripples);
    let mut cerebellum_macros_compiled = 0usize;

    for engram in &ripples {
        // Transfer high-salience / verified CA3 engram into permanent L3 cortical synapses.
        let src_key = fnv1a_64(&engram.key_coord.phases);
        let dst_key = fnv1a_64(engram.payload_summary.as_bytes());
        let mut phase_delta = [0i16; NUM_PRIMES];
        for (slot, &p) in phase_delta.iter_mut().zip(engram.key_coord.phases.iter()) {
            *slot = p as i16;
        }
        let boost = (engram.salience_q8 / 2).clamp(96, 320) as i16;
        cortex.synapses.update_weight(
            LayerId::L3Relation,
            src_key,
            dst_key,
            phase_delta,
            Gear16::from_raw(boost),
            true,
        );
        if engram.verified || engram.salience_q8 >= CONSOLIDATION_WEIGHT_THRESH as i32 {
            let edge = cortex
                .synapses
                .get_or_insert_mut(LayerId::L3Relation, src_key, dst_key, phase_delta);
            if edge.weight.abs().raw() < CONSOLIDATION_WEIGHT_THRESH {
                edge.weight = Gear16::from_raw(CONSOLIDATION_WEIGHT_THRESH);
            }
            edge.hits = edge.hits.max(2);
            edge.consolidated = true;
        }

        // Promote verified CA3 engrams into fast 1-tick Cerebellum intuition macros using original cue coordinate.
        if engram.verified {
            let domain = infer_ripple_domain(&engram.payload_summary);
            let action = engram
                .payload_summary
                .split_once(" => ")
                .map(|(_, rhs)| rhs.trim().to_string())
                .unwrap_or_else(|| engram.payload_summary.clone());
            cerebellum.compile_from_verified(
                &engram.source_coord,
                domain,
                action,
                engram.salience_q8.max(192),
            );
            cerebellum_macros_compiled += 1;
        }
    }

    cortex.synapses.rebuild_index();
    basal_ganglia.reset_fatigue();
    basal_ganglia.clamp_ch24();
    let broca_rep = broca.sleep_consolidate_synapses();

    report.ca3_ripples_replayed = ripples.len();
    report.cerebellum_macros_compiled = cerebellum_macros_compiled;
    report.bg_fatigue_reset = true;
    report.broca_consolidated = broca_rep.consolidated_count;
    report.broca_pruned = broca_rep.pruned_count;
    report.synapses_after = cortex.synapses.active_count();
    report.consolidated_after = cortex.synapses.consolidated_count();
    report.all_ch24_stable = report.all_ch24_stable
        && hippocampus_ca3.verify_ch24()
        && cerebellum.verify_ch24()
        && basal_ganglia.verify_ch24()
        && broca.verify_ch24();
    report
}

/// Summary metrics reported after merging consolidated synapses from another [`GearCortex`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MergeReport {
    pub donor_consolidated_seen: usize,
    pub added_synapses: usize,
    pub merged_synapses: usize,
    pub conflicts_resolved: usize,
    pub added_vocab: usize,
    pub merged_vocab: usize,
    pub total_synapses_after: usize,
    pub consolidated_after: usize,
    pub all_ch24_stable: bool,
}

#[inline]
fn wrap_signed_delta(val: i64, modulus: i64) -> i64 {
    let mut rem = val.rem_euclid(modulus);
    if rem > modulus / 2 {
        rem -= modulus;
    }
    rem
}

/// Conflict-free multi-cortex synapse merge protocol:
/// merges all `consolidated = true` synapses (and supporting consolidated vocabulary/bigrams)
/// from `other` into `target`, preserving both domains while guaranteeing Ch24 bounded stability.
pub fn merge_cortex(target: &mut GearCortex, other: &GearCortex) -> MergeReport {
    target.cortex.synapses.rebuild_index();

    let mut donor_consolidated_seen: usize = 0;
    let mut added_synapses: usize = 0;
    let mut merged_synapses: usize = 0;
    let mut conflicts_resolved: usize = 0;
    let mut referenced_keys = BTreeSet::<u64>::new();

    for donor in other.cortex.synapses.edges.iter().filter(|e| e.consolidated) {
        donor_consolidated_seen += 1;
        referenced_keys.insert(donor.src_key);
        referenced_keys.insert(donor.dst_key);

        let exists = target
            .cortex
            .synapses
            .get(donor.layer, donor.src_key, donor.dst_key)
            .is_some();

        if !exists {
            let slot = target.cortex.synapses.get_or_insert_mut(
                donor.layer,
                donor.src_key,
                donor.dst_key,
                donor.phase_delta,
            );
            slot.weight = donor.weight;
            slot.phase_delta = donor.phase_delta;
            slot.hits = donor.hits.max(1);
            slot.consolidated = true;
            added_synapses += 1;
            continue;
        }

        let dst = target.cortex.synapses.get_or_insert_mut(
            donor.layer,
            donor.src_key,
            donor.dst_key,
            donor.phase_delta,
        );
        let w_a = dst.weight.raw() as i64;
        let w_b = donor.weight.raw() as i64;
        let h_a = dst.hits.max(1) as i64;
        let h_b = donor.hits.max(1) as i64;
        let max_w = MAX_SYNAPSE_WEIGHT as i64;

        let same_sign_or_zero = w_a == 0 || w_b == 0 || (w_a > 0) == (w_b > 0);
        if same_sign_or_zero {
            let merged_w = if w_a == 0 {
                dst.phase_delta = donor.phase_delta;
                w_b
            } else if w_b == 0 {
                w_a
            } else {
                // Evidence-weighted average + constructive synergy on matching sign.
                let weighted_avg = (w_a * h_a + w_b * h_b) / (h_a + h_b);
                let sign = if w_a > 0 { 1i64 } else { -1i64 };
                let dominant_mag = w_a.abs().max(w_b.abs());
                let bonus = w_a.abs().min(w_b.abs()) / 8;
                let mag = weighted_avg.abs().max(dominant_mag).saturating_add(bonus);

                // Circular weighted integer phase average per prime ring.
                let mut merged_phase = [0i16; NUM_PRIMES];
                for i in 0..NUM_PRIMES {
                    let p = PRIMES[i] as i64;
                    let a_d = dst.phase_delta[i] as i64;
                    let b_d = donor.phase_delta[i] as i64;
                    let diff = wrap_signed_delta(b_d - a_d, p);
                    merged_phase[i] =
                        wrap_signed_delta(a_d + (diff * h_b) / (h_a + h_b), p) as i16;
                }
                dst.phase_delta = merged_phase;
                sign * mag
            };
            dst.weight = Gear16(merged_w.clamp(-max_w, max_w) as i16);
            dst.hits = dst.hits.saturating_add(donor.hits);
            dst.consolidated = true;
            merged_synapses += 1;
        } else {
            // Opposite-sign cross-domain conflict: keep higher-evidence side with damped weight.
            let ev_a = w_a.abs().saturating_mul(h_a);
            let ev_b = w_b.abs().saturating_mul(h_b);
            if ev_b > ev_a {
                let sign = if w_b > 0 { 1i64 } else { -1i64 };
                let damped = ((ev_b - ev_a / 2) / h_b).max(CONSOLIDATION_WEIGHT_THRESH as i64 / 2);
                dst.weight = Gear16((sign * damped).clamp(-max_w, max_w) as i16);
                dst.phase_delta = donor.phase_delta;
            } else {
                let sign = if w_a > 0 { 1i64 } else { -1i64 };
                let damped = ((ev_a - ev_b / 2) / h_a).max(CONSOLIDATION_WEIGHT_THRESH as i64 / 2);
                dst.weight = Gear16((sign * damped).clamp(-max_w, max_w) as i16);
            }
            dst.hits = dst.hits.max(donor.hits);
            dst.consolidated = true;
            conflicts_resolved += 1;
        }
    }

    // Merge consolidated vocabulary and any lexeme referenced by merged L2/L3 synapses.
    let mut added_vocab: usize = 0;
    let mut merged_vocab: usize = 0;
    for (&hash, entry) in &other.lang.lexicon {
        if !entry.consolidated && !referenced_keys.contains(&hash) {
            continue;
        }
        if let Some(existing) = target.lang.lexicon.get_mut(&hash) {
            existing.count = existing.count.saturating_add(entry.count);
            existing.familiarity = existing.familiarity.max(entry.familiarity);
            existing.consolidated = existing.consolidated || entry.consolidated;
            merged_vocab += 1;
        } else {
            let mut cloned = entry.clone();
            cloned.consolidated = true;
            target.lang.lexicon.insert(hash, cloned);
            added_vocab += 1;
        }
    }

    // Merge recurring character bigrams (count >= 2) to preserve subword boundary priors.
    for (&bg_key, &count) in &other.lang.char_bigrams {
        if count >= 2 {
            let slot = target.lang.char_bigrams.entry(bg_key).or_insert(0);
            *slot = slot.saturating_add(count);
        }
    }

    // Merge Wernicke syntax bigram/trigram transition statistics under Ch24 saturation bounds.
    let ngram_cap = crate::lang::WERNICKE_NGRAM_COUNT_MAX;
    for (&k, &c) in &other.lang.word_bigrams {
        let slot = target.lang.word_bigrams.entry(k).or_insert(0);
        *slot = slot.saturating_add(c).min(ngram_cap);
    }
    for (&k, &c) in &other.lang.word_trigrams {
        let slot = target.lang.word_trigrams.entry(k).or_insert(0);
        *slot = slot.saturating_add(c).min(ngram_cap);
    }
    for (&k, &c) in &other.lang.token_out_totals {
        let slot = target.lang.token_out_totals.entry(k).or_insert(0);
        *slot = slot.saturating_add(c).min(ngram_cap);
    }
    for (&k, &c) in &other.lang.token_freq_u32 {
        let slot = target.lang.token_freq_u32.entry(k).or_insert(0);
        *slot = slot.saturating_add(c).min(ngram_cap);
    }
    target.lang.syntax_sentences_seen = target
        .lang
        .syntax_sentences_seen
        .saturating_add(other.lang.syntax_sentences_seen)
        .min(ngram_cap);

    // Merge consolidated reusable proof lemmas from donor without duplicates.
    for lemma in &other.cortex.lemmas {
        if let Some(existing) = target
            .cortex
            .lemmas
            .iter_mut()
            .find(|l| l.signature == lemma.signature)
        {
            existing.pam_strength = existing.pam_strength.max(lemma.pam_strength);
            existing.uses = existing.uses.saturating_add(lemma.uses);
        } else if target.cortex.lemmas.len() < MAX_LEMMAS {
            target.cortex.lemmas.push(lemma.clone());
        }
    }

    // Merge high-confidence Cerebellum macros from donor without overwriting stronger local macros.
    for m in &other.cerebellum.macros {
        if m.confidence_q8 >= CEREBELLUM_CONF_THRESHOLD_Q8 {
            target.cerebellum.compile_from_verified(
                &m.signature_coord,
                m.domain_tag,
                m.compiled_action.clone(),
                m.confidence_q8.min(256),
            );
        }
    }

    // Merge consolidated 2nd-order Broca motor-syntax synapses from donor cleanly under Ch24 bounds.
    for syn in &other.broca.motor_syntax_synapses {
        if syn.consolidated {
            target.broca.update_synapse_trigram(
                syn.residual_hash,
                syn.prev2_token_id,
                syn.prev_token_id,
                syn.next_token_id,
                (syn.weight_q8 as i32) / 2,
                true,
            );
        }
    }
    target.broca.clamp_ch24();

    target.cortex.synapses.rebuild_index();
    for layer in &mut target.cortex.layers {
        layer.state.clamp_ch24();
    }
    target.thalamus.clamp_ch24();
    target.basal_ganglia.clamp_ch24();
    let all_ch24_stable = target
        .cortex
        .layers
        .iter()
        .all(|l| l.state.verify_ch24_invariants().stable)
        && target.cortex.divergence_count == 0
        && target.lang.verify_ch24()
        && target.thalamus.verify_ch24()
        && target.hippocampus_ca3.verify_ch24()
        && target.cerebellum.verify_ch24()
        && target.basal_ganglia.verify_ch24()
        && target.broca.verify_ch24();

    MergeReport {
        donor_consolidated_seen,
        added_synapses,
        merged_synapses,
        conflicts_resolved,
        added_vocab,
        merged_vocab,
        total_synapses_after: target.cortex.synapses.active_count(),
        consolidated_after: target.cortex.synapses.consolidated_count(),
        all_ch24_stable,
    }
}
