//! Hippocampus CA3–CA1 One-Shot Episodic Auto-Associative Attractor Memory.
//!
//! Upgrades episodic storage to a 12-prime covering-torus Dentate Gyrus (DG) pattern
//! separator + CA3 pattern completion memory (up to 512 engrams), enabling instant
//! one-shot encoding and partial-cue recall with **zero catastrophic forgetting** of
//! existing cortical synapses, plus priority Sharp-Wave Ripple sampling during Sleep Replay.
//!
//! Pure-integer Q8.8 arithmetic only (zero floating-point operations, zero `unsafe`).

use crate::gear::{Gear16, MultiEpgTorus, TorusCoord, NUM_PRIMES, PRIMES};
use serde::{Deserialize, Serialize};

/// Maximum number of episodic engrams retained in CA3 before salience-priority eviction.
pub const MAX_CA3_ENGRAMS: usize = 512;

/// Maximum Q8.8 salience stored on any CA3 engram under Ch24 bounds (`4.00`).
pub const CA3_MAX_SALIENCE_Q8: i32 = 1024;

/// Maximum auxiliary token/concept sub-cues stored per multi-token episode for partial recall.
const MAX_SUB_CUES: usize = 6;

/// Single one-shot episodic memory trace stored in the CA3 auto-associative ring.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct EpisodicEngram {
    pub id: u64,
    /// Dentate Gyrus pattern-separated 12-prime coordinate index.
    pub key_coord: TorusCoord,
    /// Original pre-separation 12-prime coordinate used when promoting verified ripples to Cerebellum.
    pub source_coord: TorusCoord,
    /// Human-readable summary of the encoded fact, premise, proof, or dialogue turn.
    pub payload_summary: String,
    /// Q8.8 salience / surprise / reward magnitude (`0..=1024`).
    pub salience_q8: i32,
    /// True if externally verified (Math/Physics/Logic port PASS) or explicitly validated.
    pub verified: bool,
    /// Number of Sharp-Wave Ripple replays performed during Sleep Consolidation.
    pub replay_count: u16,
    /// Cortical tick when this engram was encoded or refreshed.
    pub timestamp_tick: u64,
    /// Optional DG-separated token sub-cues enabling single-word partial cue pattern completion.
    pub sub_cues: Vec<TorusCoord>,
}

/// Hippocampus CA3–CA1 one-shot episodic attractor with Dentate Gyrus pattern separation.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct HippocampusCa3 {
    /// Bounded circular/salience-prioritized engram store (up to 512 traces).
    pub engrams: Vec<EpisodicEngram>,
    /// Deterministic Dentate Gyrus (DG) phase-separation salt.
    pub dg_salt: u32,
    /// Monotonic engram identifier allocator.
    pub next_id: u64,
    /// Lifetime count of one-shot engrams encoded.
    pub total_encoded: u64,
    /// Lifetime count of Sharp-Wave Ripples replayed into cortex & cerebellum.
    pub total_ripples: u64,
}

impl Default for HippocampusCa3 {
    fn default() -> Self {
        Self::new(0x51A7_CA31)
    }
}

impl HippocampusCa3 {
    pub fn new(dg_salt: u32) -> Self {
        Self {
            engrams: Vec::new(),
            dg_salt: if dg_salt == 0 { 0x51A7_CA31 } else { dg_salt },
            next_id: 1,
            total_encoded: 0,
            total_ripples: 0,
        }
    }

    /// Dentate Gyrus (DG) deterministic ring-wise bijective pattern separation on all 12 prime rings:
    /// `sep[k] = (a_k * coord[k] + b_k) mod p_k` with `gcd(a_k, p_k) = 1`.
    ///
    /// Preserves exact overlap on shared prime rings (enabling CA3 pattern completion from
    /// partial cues) while orthogonalizing colliding non-matching rings.
    pub fn pattern_separate(&self, coord: &TorusCoord) -> TorusCoord {
        let mut phases = [0u8; NUM_PRIMES];
        let mut mix = (self.dg_salt as u64).wrapping_mul(0x9e37_79b9_7f4a_7c15) ^ 0xCA31_D9E1;
        for (i, &p) in PRIMES.iter().enumerate() {
            mix = mix.wrapping_mul(0xbf58_476d_1ce4_e5b9).rotate_left(11) ^ ((i as u64) + 17);
            // Every prime in PRIMES is >= 7, so `mult` in `1..p` is guaranteed coprime to `p`.
            let mult = ((mix as usize) % (p - 1)) + 1;
            let shift = ((mix >> 16) as usize) % p;
            let v = ((coord.phases[i] as usize) * mult + shift) % p;
            phases[i] = v as u8;
        }
        TorusCoord { phases }
    }

    /// Encode a new episodic trace in 1 tick without modifying any cortical synapses
    /// (zero catastrophic forgetting).
    pub fn encode_oneshot(
        &mut self,
        coord: &TorusCoord,
        summary: String,
        salience_q8: i32,
        verified: bool,
        tick: u64,
    ) -> u64 {
        self.encode_oneshot_with_cues(coord, &[], summary, salience_q8, verified, tick)
    }

    /// Extended one-shot encoding that also indexes up to 6 auxiliary token/concept sub-cues
    /// so partial single-word queries complete the full episode.
    pub fn encode_oneshot_with_cues(
        &mut self,
        coord: &TorusCoord,
        raw_sub_cues: &[TorusCoord],
        summary: String,
        salience_q8: i32,
        verified: bool,
        tick: u64,
    ) -> u64 {
        let key_coord = self.pattern_separate(coord);
        let clamped_salience = salience_q8.clamp(0, CA3_MAX_SALIENCE_Q8);
        let sub_cues: Vec<TorusCoord> = raw_sub_cues
            .iter()
            .take(MAX_SUB_CUES)
            .map(|c| self.pattern_separate(c))
            .collect();

        // Refresh existing identical engram instead of duplicating memory slots.
        if let Some(existing) = self
            .engrams
            .iter_mut()
            .find(|e| e.key_coord == key_coord && e.payload_summary == summary)
        {
            existing.salience_q8 = existing.salience_q8.max(clamped_salience);
            existing.verified = existing.verified || verified;
            existing.timestamp_tick = tick;
            if existing.sub_cues.is_empty() && !sub_cues.is_empty() {
                existing.sub_cues = sub_cues;
            }
            return existing.id;
        }

        if self.engrams.len() >= MAX_CA3_ENGRAMS {
            // Salience-first eviction protecting verified high-salience memories.
            if let Some((evict_idx, _)) = self
                .engrams
                .iter()
                .enumerate()
                .min_by_key(|(_, e)| (e.verified as u8, e.salience_q8, e.timestamp_tick))
            {
                self.engrams.remove(evict_idx);
            }
        }

        let id = self.next_id.max(1);
        self.next_id = id.saturating_add(1);
        self.total_encoded = self.total_encoded.saturating_add(1);

        self.engrams.push(EpisodicEngram {
            id,
            key_coord,
            source_coord: *coord,
            payload_summary: summary,
            salience_q8: clamped_salience,
            verified,
            replay_count: 0,
            timestamp_tick: tick,
            sub_cues,
        });
        id
    }

    /// CA3 auto-associative Pattern Completion: O(N) 12-prime torus integer cosine similarity
    /// scan returning the top `top_k` matching engrams with Q8.8 similarity (`-256..=256`).
    pub fn recall_pattern_complete(
        &self,
        cue: &TorusCoord,
        top_k: usize,
    ) -> Vec<(&EpisodicEngram, i32)> {
        if top_k == 0 || self.engrams.is_empty() {
            return Vec::new();
        }
        let dg_cue = self.pattern_separate(cue);
        let cue_torus = MultiEpgTorus::encode_coord(dg_cue, Gear16::ONE);

        let mut scored: Vec<(&EpisodicEngram, i32)> = Vec::with_capacity(self.engrams.len());
        for engram in &self.engrams {
            let main_torus = MultiEpgTorus::encode_coord(engram.key_coord, Gear16::ONE);
            let mut best_sim = cue_torus.similarity_q8(&main_torus).raw() as i32;

            // Check auxiliary token sub-cues for partial-fragment pattern completion.
            for sub in &engram.sub_cues {
                let sub_torus = MultiEpgTorus::encode_coord(*sub, Gear16::ONE);
                let sub_sim = (cue_torus.similarity_q8(&sub_torus).raw() as i32 * 7) / 8;
                if sub_sim > best_sim {
                    best_sim = sub_sim;
                }
            }

            if best_sim > 0 {
                scored.push((engram, best_sim));
            }
        }

        scored.sort_by(|(ea, sa), (eb, sb)| {
            sb.cmp(sa)
                .then_with(|| eb.verified.cmp(&ea.verified))
                .then_with(|| eb.salience_q8.cmp(&ea.salience_q8))
                .then_with(|| eb.timestamp_tick.cmp(&ea.timestamp_tick))
        });
        scored.truncate(top_k);
        scored
    }

    /// Multi-cue pattern completion helper (e.g., querying across all tokens in a sentence).
    pub fn recall_multi_cue(
        &self,
        primary_cue: &TorusCoord,
        extra_cues: &[TorusCoord],
        top_k: usize,
    ) -> Vec<(&EpisodicEngram, i32)> {
        if top_k == 0 || self.engrams.is_empty() {
            return Vec::new();
        }
        let mut cue_tori: Vec<MultiEpgTorus> = Vec::with_capacity(1 + extra_cues.len().min(MAX_SUB_CUES));
        cue_tori.push(MultiEpgTorus::encode_coord(
            self.pattern_separate(primary_cue),
            Gear16::ONE,
        ));
        for c in extra_cues.iter().take(MAX_SUB_CUES) {
            cue_tori.push(MultiEpgTorus::encode_coord(
                self.pattern_separate(c),
                Gear16::ONE,
            ));
        }

        let mut scored: Vec<(&EpisodicEngram, i32)> = Vec::with_capacity(self.engrams.len());
        for engram in &self.engrams {
            let main_torus = MultiEpgTorus::encode_coord(engram.key_coord, Gear16::ONE);
            let mut best_sim = cue_tori[0].similarity_q8(&main_torus).raw() as i32;

            for ct in &cue_tori {
                let s = (ct.similarity_q8(&main_torus).raw() as i32 * 7) / 8;
                if s > best_sim {
                    best_sim = s;
                }
                for sub in &engram.sub_cues {
                    let sub_torus = MultiEpgTorus::encode_coord(*sub, Gear16::ONE);
                    let sub_sim = (ct.similarity_q8(&sub_torus).raw() as i32 * 7) / 8;
                    if sub_sim > best_sim {
                        best_sim = sub_sim;
                    }
                }
            }
            if best_sim > 0 {
                scored.push((engram, best_sim));
            }
        }

        scored.sort_by(|(ea, sa), (eb, sb)| {
            sb.cmp(sa)
                .then_with(|| eb.verified.cmp(&ea.verified))
                .then_with(|| eb.salience_q8.cmp(&ea.salience_q8))
                .then_with(|| eb.timestamp_tick.cmp(&ea.timestamp_tick))
        });
        scored.truncate(top_k);
        scored
    }

    /// Priority Sharp-Wave Ripple sampler for offline Sleep Replay.
    /// Selects verified and high-salience engrams (preferring less-replayed traces),
    /// increments their `replay_count`, and returns them for cortical & cerebellar consolidation.
    pub fn sample_sharp_wave_ripples(&mut self, max_ripples: usize) -> Vec<EpisodicEngram> {
        if max_ripples == 0 || self.engrams.is_empty() {
            return Vec::new();
        }
        let mut indices: Vec<usize> = (0..self.engrams.len()).collect();
        indices.sort_by(|&a, &b| {
            let ea = &self.engrams[a];
            let eb = &self.engrams[b];
            eb.verified
                .cmp(&ea.verified)
                .then_with(|| eb.salience_q8.cmp(&ea.salience_q8))
                .then_with(|| ea.replay_count.cmp(&eb.replay_count))
                .then_with(|| eb.timestamp_tick.cmp(&ea.timestamp_tick))
        });
        indices.truncate(max_ripples);

        let mut out = Vec::with_capacity(indices.len());
        for idx in indices {
            let e = &mut self.engrams[idx];
            e.replay_count = e.replay_count.saturating_add(1);
            self.total_ripples = self.total_ripples.saturating_add(1);
            out.push(e.clone());
        }
        out
    }

    /// Current hippocampal occupancy ratio in Q8.8 (`0..=256`).
    pub fn load_q8(&self) -> i32 {
        ((self.engrams.len() as i64 * 256) / (MAX_CA3_ENGRAMS as i64)).clamp(0, 256) as i32
    }

    /// Count of verified engrams currently held in CA3.
    pub fn verified_count(&self) -> usize {
        self.engrams.iter().filter(|e| e.verified).count()
    }

    /// Verify all CA3 engrams obey Ch24 salience ceilings and capacity limits.
    pub fn verify_ch24(&self) -> bool {
        self.engrams.len() <= MAX_CA3_ENGRAMS
            && self
                .engrams
                .iter()
                .all(|e| (0..=CA3_MAX_SALIENCE_Q8).contains(&e.salience_q8))
    }

    /// Approximate heap + struct memory footprint in bytes.
    pub fn approx_memory_bytes(&self) -> usize {
        let items: usize = self
            .engrams
            .iter()
            .map(|e| {
                std::mem::size_of::<EpisodicEngram>()
                    + e.payload_summary.capacity()
                    + e.sub_cues.capacity() * std::mem::size_of::<TorusCoord>()
            })
            .sum();
        std::mem::size_of::<Self>() + items
    }
}
