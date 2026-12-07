//! Cerebellum High-Speed Intuition Compiler (Forward Model Macro Cache).
//!
//! Compiles verified reasoning patterns from L4 Verified Tree Rollout and external
//! verification ports (`Math`, `Physics`, `Logic`, `Lang`, `Broca`) into 1-tick
//! 12-prime torus lookup macros. Whenever a cerebellar fast prediction contradicts
//! external verification, Climbing Fiber Error (`PPL1`) immediately suppresses its
//! confidence and auto-prunes hallucinated shortcuts below threshold.
//!
//! Pure-integer Q8.8 arithmetic only (zero floating-point operations, zero `unsafe`).

use crate::gear::{Gear16, MultiEpgTorus, TorusCoord, GEAR_SCALE};
use serde::{Deserialize, Serialize};

/// Maximum compiled intuition macros stored in the Cerebellum (LRU + hit-rate bounded).
pub const MAX_CEREBELLUM_MACROS: usize = 256;

/// Minimum Q8.8 12-prime torus similarity required to fire a compiled cerebellar macro (`200/256 ~= 0.78`).
pub const CEREBELLUM_SIM_THRESHOLD_Q8: i32 = 200;

/// Minimum Q8.8 confidence required for `predict_fast` to emit a compiled macro (`160/256 = 0.625`).
pub const CEREBELLUM_CONF_THRESHOLD_Q8: i32 = 160;

/// Below this Q8.8 confidence after a Climbing Fiber Error (`PPL1`), a macro is pruned immediately.
pub const CEREBELLUM_PRUNE_CONF_Q8: i32 = 64;

/// Maximum Q8.8 macro confidence ceiling under Ch24 invariants (`4.00`).
pub const CEREBELLUM_MAX_CONF_Q8: i32 = 1024;

/// Domain tag constants for [`CompiledMacro::domain_tag`].
pub const DOMAIN_MATH: u8 = 0;
pub const DOMAIN_PHYSICS: u8 = 1;
pub const DOMAIN_LANG: u8 = 2;
pub const DOMAIN_LOGIC: u8 = 3;
pub const DOMAIN_BROCA: u8 = 4;

/// Human-readable domain label for CLI/telemetry output.
pub const fn domain_tag_label(tag: u8) -> &'static str {
    match tag {
        DOMAIN_MATH => "Math",
        DOMAIN_PHYSICS => "Physics",
        DOMAIN_LANG => "Lang",
        DOMAIN_LOGIC => "Logic",
        DOMAIN_BROCA => "Broca",
        _ => "Unknown",
    }
}

/// One compiled 1-tick cerebellar intuition macro (Forward Model).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct CompiledMacro {
    /// 12-prime torus fingerprint of the input problem or context.
    pub signature_coord: TorusCoord,
    /// Domain tag (`DOMAIN_MATH`, `DOMAIN_PHYSICS`, `DOMAIN_LANG`, `DOMAIN_LOGIC`, `DOMAIN_BROCA`).
    pub domain_tag: u8,
    /// Verified answer, transformation rule, or compositional utterance sequence.
    pub compiled_action: String,
    /// Q8.8 reliability confidence (`0..=1024`, Ch24-clamped).
    pub confidence_q8: i32,
    /// Number of verified fast-path hits served by this macro.
    pub hit_count: u32,
    /// Number of Climbing Fiber mismatch errors received by this macro.
    pub miss_count: u32,
    /// Logical LRU clock timestamp when this macro was last compiled or hit.
    pub last_used_tick: u64,
}

impl Default for CompiledMacro {
    fn default() -> Self {
        Self {
            signature_coord: TorusCoord::default(),
            domain_tag: DOMAIN_LANG,
            compiled_action: String::new(),
            confidence_q8: 0,
            hit_count: 0,
            miss_count: 0,
            last_used_tick: 0,
        }
    }
}

impl CompiledMacro {
    /// Integer Q8.8 hit rate (`0..=256`).
    pub fn hit_rate_q8(&self) -> i32 {
        let total = (self.hit_count as i64) + (self.miss_count as i64);
        if total == 0 {
            return GEAR_SCALE;
        }
        (((self.hit_count as i64) * (GEAR_SCALE as i64)) / total).clamp(0, GEAR_SCALE as i64) as i32
    }
}

/// Cerebellum Forward-Model Intuition Compiler with Climbing Fiber LTD auto-pruning.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct CerebellumCompiler {
    /// Up to 256 compiled 1-tick intuition macros managed by LRU + hit-rate eviction.
    pub macros: Vec<CompiledMacro>,
    /// Lifetime count of fast-path hits.
    pub total_hits: u64,
    /// Lifetime count of Climbing Fiber error events.
    pub total_misses: u64,
    /// Lifetime count of hallucinated/stale macros pruned by Climbing Fiber error.
    pub total_pruned: u64,
    /// Monotonic logical LRU clock.
    pub clock_tick: u64,
}

impl Default for CerebellumCompiler {
    fn default() -> Self {
        Self::new()
    }
}

impl CerebellumCompiler {
    pub fn new() -> Self {
        Self {
            macros: Vec::new(),
            total_hits: 0,
            total_misses: 0,
            total_pruned: 0,
            clock_tick: 0,
        }
    }

    /// 1-tick fast intuition lookup returning the best matching compiled macro and its
    /// Q8.8 similarity if `similarity >= CEREBELLUM_SIM_THRESHOLD_Q8` AND
    /// `confidence_q8 >= CEREBELLUM_CONF_THRESHOLD_Q8`.
    pub fn predict_fast(&self, cue: &TorusCoord, domain_tag: u8) -> Option<(&CompiledMacro, i32)> {
        self.predict_fast_with_index(cue, domain_tag)
            .map(|(_, m, sim)| (m, sim))
    }

    /// Indexed variant of [`Self::predict_fast`] returning `(macro_idx, &CompiledMacro, sim_q8)`
    /// so callers can update hit statistics or apply [`Self::climbing_fiber_error`].
    pub fn predict_fast_with_index(
        &self,
        cue: &TorusCoord,
        domain_tag: u8,
    ) -> Option<(usize, &CompiledMacro, i32)> {
        if self.macros.is_empty() {
            return None;
        }
        let cue_torus = MultiEpgTorus::encode_coord(*cue, Gear16::ONE);
        let mut best: Option<(usize, &CompiledMacro, i32)> = None;

        for (idx, m) in self.macros.iter().enumerate() {
            if m.domain_tag != domain_tag || m.confidence_q8 < CEREBELLUM_CONF_THRESHOLD_Q8 {
                continue;
            }
            let sig_torus = MultiEpgTorus::encode_coord(m.signature_coord, Gear16::ONE);
            let sim_q8 = cue_torus.similarity_q8(&sig_torus).raw() as i32;
            if sim_q8 < CEREBELLUM_SIM_THRESHOLD_Q8 {
                continue;
            }
            match best {
                None => best = Some((idx, m, sim_q8)),
                Some((_, bm, bsim)) => {
                    if (sim_q8, m.confidence_q8, m.hit_count)
                        > (bsim, bm.confidence_q8, bm.hit_count)
                    {
                        best = Some((idx, m, sim_q8));
                    }
                }
            }
        }
        best
    }

    /// Record a verified fast-path hit on `macro_idx`, incrementing hit count and LRU clock.
    pub fn record_hit(&mut self, macro_idx: usize) {
        if let Some(m) = self.macros.get_mut(macro_idx) {
            self.clock_tick = self.clock_tick.saturating_add(1);
            m.hit_count = m.hit_count.saturating_add(1);
            m.last_used_tick = self.clock_tick;
            m.confidence_q8 = (m.confidence_q8 + 16).clamp(0, CEREBELLUM_MAX_CONF_Q8);
            self.total_hits = self.total_hits.saturating_add(1);
        }
    }

    /// Compile a verified L4 Tree Rollout / Port result into a 1-tick cerebellar macro.
    /// If a matching macro already exists, strengthens its confidence under Ch24 bounds.
    pub fn compile_from_verified(
        &mut self,
        cue: &TorusCoord,
        domain_tag: u8,
        verified_result: String,
        pam_q8: i32,
    ) {
        if verified_result.trim().is_empty() {
            return;
        }
        self.clock_tick = self.clock_tick.saturating_add(1);
        let pam = pam_q8.clamp(32, CEREBELLUM_MAX_CONF_Q8);
        let cue_torus = MultiEpgTorus::encode_coord(*cue, Gear16::ONE);

        // Search for an existing macro with matching domain & high torus fingerprint similarity.
        let mut match_idx: Option<usize> = None;
        let mut best_sim: i32 = CEREBELLUM_SIM_THRESHOLD_Q8 - 1;
        for (idx, m) in self.macros.iter().enumerate() {
            if m.domain_tag != domain_tag {
                continue;
            }
            let sig_torus = MultiEpgTorus::encode_coord(m.signature_coord, Gear16::ONE);
            let sim = cue_torus.similarity_q8(&sig_torus).raw() as i32;
            if sim > best_sim {
                best_sim = sim;
                match_idx = Some(idx);
            }
        }

        if let Some(idx) = match_idx {
            let m = &mut self.macros[idx];
            if m.compiled_action == verified_result {
                m.confidence_q8 = (m.confidence_q8 + pam / 2).clamp(0, CEREBELLUM_MAX_CONF_Q8);
                m.hit_count = m.hit_count.saturating_add(1);
            } else {
                m.signature_coord = *cue;
                m.compiled_action = verified_result;
                m.confidence_q8 = (CEREBELLUM_CONF_THRESHOLD_Q8 + pam / 2)
                    .clamp(CEREBELLUM_CONF_THRESHOLD_Q8, CEREBELLUM_MAX_CONF_Q8);
                m.miss_count = 0;
            }
            m.last_used_tick = self.clock_tick;
            return;
        }

        if self.macros.len() >= MAX_CEREBELLUM_MACROS {
            // Evict macro with lowest combined (hit_rate_q8, confidence_q8, last_used_tick).
            if let Some((evict_idx, _)) = self
                .macros
                .iter()
                .enumerate()
                .min_by_key(|(_, m)| (m.hit_rate_q8(), m.confidence_q8, m.last_used_tick))
            {
                self.macros.remove(evict_idx);
            }
        }

        let init_conf = (CEREBELLUM_CONF_THRESHOLD_Q8 + pam / 2)
            .clamp(CEREBELLUM_CONF_THRESHOLD_Q8, CEREBELLUM_MAX_CONF_Q8);

        self.macros.push(CompiledMacro {
            signature_coord: *cue,
            domain_tag,
            compiled_action: verified_result,
            confidence_q8: init_conf,
            hit_count: 1,
            miss_count: 0,
            last_used_tick: self.clock_tick,
        });
    }

    /// Climbing Fiber Error (`PPL1`) signal when a fast cerebellar prediction contradicts
    /// verification: sharply dampens confidence and automatically prunes the macro if
    /// `confidence_q8 < CEREBELLUM_PRUNE_CONF_Q8`. Returns `true` if the macro was pruned.
    pub fn climbing_fiber_error(&mut self, macro_idx: usize, error_q8: i32) -> bool {
        if macro_idx >= self.macros.len() {
            return false;
        }
        let err = error_q8.abs().clamp(64, CEREBELLUM_MAX_CONF_Q8);
        // Strong climbing-fiber LTD (1.5x error shock) prevents hallucinated intuition persistence.
        let decay = (err * 3) / 2;
        self.total_misses = self.total_misses.saturating_add(1);
        let pruned = {
            let m = &mut self.macros[macro_idx];
            m.miss_count = m.miss_count.saturating_add(1);
            m.confidence_q8 = (m.confidence_q8 - decay).max(0);
            m.confidence_q8 < CEREBELLUM_PRUNE_CONF_Q8
        };
        if pruned {
            self.macros.remove(macro_idx);
            self.total_pruned = self.total_pruned.saturating_add(1);
        }
        pruned
    }

    /// Overall lifetime Q8.8 hit rate across all cerebellar queries (`0..=256`).
    pub fn hit_rate_q8(&self) -> i32 {
        let total = self.total_hits.saturating_add(self.total_misses);
        if total == 0 {
            return 0;
        }
        (((self.total_hits as u128) * (GEAR_SCALE as u128)) / (total as u128))
            .min(GEAR_SCALE as u128) as i32
    }

    /// Verify all cerebellar macros obey Ch24 confidence ceilings and capacity limits.
    pub fn verify_ch24(&self) -> bool {
        self.macros.len() <= MAX_CEREBELLUM_MACROS
            && self
                .macros
                .iter()
                .all(|m| (0..=CEREBELLUM_MAX_CONF_Q8).contains(&m.confidence_q8))
    }

    /// Approximate heap + struct memory footprint in bytes.
    pub fn approx_memory_bytes(&self) -> usize {
        let items: usize = self
            .macros
            .iter()
            .map(|m| std::mem::size_of::<CompiledMacro>() + m.compiled_action.capacity())
            .sum();
        std::mem::size_of::<Self>() + items
    }
}
