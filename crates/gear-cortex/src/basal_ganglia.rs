//! Basal Ganglia Go/No-Go Meta-Strategy Arbiter (`D1` Direct vs `D2` Indirect Pathways).
//!
//! Decides dynamically across 5 cognitive strategies (`FastCerebellum`, `RecallHippocampus`,
//! `DeepL4Rollout`, `BrocaSpeak`, `TriggerSleep`) via pure-integer `PAM` (Go) vs `PPL1`
//! (No-Go) competition instead of rigid hardcoded branching, while tracking cumulative
//! cognitive fatigue (`stamina_fatigue_q8`) and enforcing strict `Ch24` bounds.
//!
//! Pure-integer Q8.8 arithmetic only (zero floating-point operations, zero `unsafe`).

use crate::cerebellum::CEREBELLUM_CONF_THRESHOLD_Q8;
use crate::gear::format_q8;
use serde::{Deserialize, Serialize};

/// Number of discretized cognitive state buckets (`2^3`: error x hippocampus x cerebellum).
pub const BG_STATE_BUCKETS: usize = 8;

/// Number of competing meta-cognitive strategies arbitrated by the Basal Ganglia.
pub const BG_NUM_STRATEGIES: usize = 5;

/// Ch24 maximum Q8.8 synaptic weight on any D1 Go or D2 No-Go pathway (`4.00`).
pub const BG_MAX_WEIGHT_Q8: i32 = 1024;

/// Ch24 maximum Q8.8 cumulative cognitive fatigue (`4.00`).
pub const BG_MAX_FATIGUE_Q8: i32 = 1024;

/// Fatigue level (`2.50` in Q8.8) above which autonomous Sleep Replay drive surges.
pub const BG_SLEEP_FATIGUE_THRESH_Q8: i32 = 640;

/// Five meta-cognitive execution strategies competing in the Basal Ganglia loop.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
pub enum CognitiveStrategy {
    /// 1-tick compiled cerebellar intuition execution.
    FastCerebellum = 0,
    /// Hippocampus CA3 one-shot episodic pattern completion & context fusion.
    RecallHippocampus = 1,
    /// Full L4 32-branch x depth-8 verified tree rollout + Math/Physics/Logic ports.
    DeepL4Rollout = 2,
    /// Compositional natural-language expression / Broca speech output.
    BrocaSpeak = 3,
    /// Autonomous offline Sleep Replay consolidation when fatigued or saturated.
    TriggerSleep = 4,
}

impl CognitiveStrategy {
    pub const ALL: [Self; BG_NUM_STRATEGIES] = [
        Self::FastCerebellum,
        Self::RecallHippocampus,
        Self::DeepL4Rollout,
        Self::BrocaSpeak,
        Self::TriggerSleep,
    ];

    #[inline]
    pub const fn index(self) -> usize {
        self as usize
    }

    #[inline]
    pub const fn from_index(idx: usize) -> Self {
        match idx {
            0 => Self::FastCerebellum,
            1 => Self::RecallHippocampus,
            2 => Self::DeepL4Rollout,
            3 => Self::BrocaSpeak,
            _ => Self::TriggerSleep,
        }
    }

    pub const fn label(self) -> &'static str {
        match self {
            Self::FastCerebellum => "FastCerebellum",
            Self::RecallHippocampus => "RecallHippocampus",
            Self::DeepL4Rollout => "DeepL4Rollout",
            Self::BrocaSpeak => "BrocaSpeak",
            Self::TriggerSleep => "TriggerSleep",
        }
    }
}

/// Compute one of the 8 discrete Basal Ganglia state buckets (`0..8`) from integer Q8.8 cues:
/// - bit 0 (`1`): high epistemic prediction error (`>= 192`)
/// - bit 1 (`2`): high hippocampal recall / load (`>= 160`)
/// - bit 2 (`4`): high cerebellar compiled confidence (`>= 160`)
#[inline]
pub const fn compute_state_bucket(
    epistemic_error_q8: i32,
    hippocampus_load_q8: i32,
    cerebellum_conf_q8: i32,
) -> usize {
    let b0 = if epistemic_error_q8 >= 192 { 1 } else { 0 };
    let b1 = if hippocampus_load_q8 >= 160 { 2 } else { 0 };
    let b2 = if cerebellum_conf_q8 >= CEREBELLUM_CONF_THRESHOLD_Q8 {
        4
    } else {
        0
    };
    b0 | b1 | b2
}

/// Output of one Basal Ganglia D1 Go / D2 No-Go strategy selection step.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct StrategyDecision {
    pub state_bucket: usize,
    pub selected: CognitiveStrategy,
    pub net_drives_q8: [i32; BG_NUM_STRATEGIES],
    pub winning_drive_q8: i32,
    pub fatigue_q8: i32,
    pub ch24_stable: bool,
}

impl StrategyDecision {
    /// Compact one-line summary for CLI `/cycle` telemetry.
    pub fn format_summary(&self) -> String {
        let scores: Vec<String> = CognitiveStrategy::ALL
            .iter()
            .map(|&s| format!("{}={}", s.label(), format_q8(self.net_drives_q8[s.index()])))
            .collect();
        format!(
            "선택={} (버킷 #{}, 구동={}) | 피로={} | 점수=[{}]",
            self.selected.label(),
            self.state_bucket,
            format_q8(self.winning_drive_q8),
            format_q8(self.fatigue_q8),
            scores.join(", ")
        )
    }
}

fn default_go_weights() -> [[i32; BG_NUM_STRATEGIES]; BG_STATE_BUCKETS] {
    [[160, 144, 176, 128, 96]; BG_STATE_BUCKETS]
}

fn default_nogo_weights() -> [[i32; BG_NUM_STRATEGIES]; BG_STATE_BUCKETS] {
    [[64, 64, 64, 64, 96]; BG_STATE_BUCKETS]
}

/// Basal Ganglia Go (`D1`) / No-Go (`D2`) meta-cognitive strategy selector.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct BasalGanglia {
    /// D1 direct-pathway Go weights `[state_bucket][strategy]` in Q8.8 (`0..=1024`).
    pub go_weights_q8: [[i32; BG_NUM_STRATEGIES]; BG_STATE_BUCKETS],
    /// D2 indirect-pathway No-Go inhibition weights `[state_bucket][strategy]` in Q8.8 (`0..=1024`).
    pub nogo_weights_q8: [[i32; BG_NUM_STRATEGIES]; BG_STATE_BUCKETS],
    /// Cumulative cognitive fatigue in Q8.8 (`0..=1024`); cleared by Sleep Replay.
    pub stamina_fatigue_q8: i32,
    /// Total lifetime arbitration decisions reinforced.
    pub total_decisions: u64,
    /// Count of times each strategy was executed and reinforced.
    pub strategy_counts: [u64; BG_NUM_STRATEGIES],
}

impl Default for BasalGanglia {
    fn default() -> Self {
        Self::new()
    }
}

impl BasalGanglia {
    pub fn new() -> Self {
        Self {
            go_weights_q8: default_go_weights(),
            nogo_weights_q8: default_nogo_weights(),
            stamina_fatigue_q8: 0,
            total_decisions: 0,
            strategy_counts: [0; BG_NUM_STRATEGIES],
        }
    }

    /// Enforce strict Ch24 ceilings across all D1 Go, D2 No-Go, and fatigue registers.
    pub fn clamp_ch24(&mut self) {
        for b in 0..BG_STATE_BUCKETS {
            for s in 0..BG_NUM_STRATEGIES {
                self.go_weights_q8[b][s] = self.go_weights_q8[b][s].clamp(0, BG_MAX_WEIGHT_Q8);
                self.nogo_weights_q8[b][s] = self.nogo_weights_q8[b][s].clamp(0, BG_MAX_WEIGHT_Q8);
            }
        }
        self.stamina_fatigue_q8 = self.stamina_fatigue_q8.clamp(0, BG_MAX_FATIGUE_Q8);
    }

    /// Verify all Basal Ganglia pathways obey Ch24 invariants.
    pub fn verify_ch24(&self) -> bool {
        let weights_ok = self.go_weights_q8.iter().all(|row| {
            row.iter()
                .all(|&w| (0..=BG_MAX_WEIGHT_Q8).contains(&w))
        }) && self.nogo_weights_q8.iter().all(|row| {
            row.iter()
                .all(|&w| (0..=BG_MAX_WEIGHT_Q8).contains(&w))
        });
        weights_ok && (0..=BG_MAX_FATIGUE_Q8).contains(&self.stamina_fatigue_q8)
    }

    /// Select the winning cognitive strategy via pure-integer Go/No-Go competition:
    /// `net_drive[s] = go_weight[b][s] - nogo_weight[b][s] + context_drive[s]`.
    pub fn select_strategy(
        &self,
        state_bucket: usize,
        cerebellum_conf_q8: i32,
        hippocampus_load_q8: i32,
        epistemic_error_q8: i32,
    ) -> StrategyDecision {
        let b = state_bucket % BG_STATE_BUCKETS;
        let cereb = cerebellum_conf_q8.clamp(0, BG_MAX_WEIGHT_Q8);
        let hippo = hippocampus_load_q8.clamp(0, BG_MAX_WEIGHT_Q8);
        let err = epistemic_error_q8.clamp(0, BG_MAX_WEIGHT_Q8);
        let fatigue = self.stamina_fatigue_q8.clamp(0, BG_MAX_FATIGUE_Q8);

        let fast_ctx = if cereb >= CEREBELLUM_CONF_THRESHOLD_Q8 {
            cereb + 256
        } else {
            -384
        };
        let recall_ctx = hippo;
        let deep_ctx = err;
        let broca_ctx = 224 - (err / 2);
        let sleep_ctx = if fatigue >= BG_SLEEP_FATIGUE_THRESH_Q8 {
            fatigue + (hippo / 2)
        } else {
            (fatigue / 4) - 192
        };

        let ctx_drives: [i32; BG_NUM_STRATEGIES] =
            [fast_ctx, recall_ctx, deep_ctx, broca_ctx, sleep_ctx];

        let mut net_drives_q8 = [0i32; BG_NUM_STRATEGIES];
        let mut best_idx = 0usize;
        let mut best_val = i32::MIN;

        for s in 0..BG_NUM_STRATEGIES {
            let net = self.go_weights_q8[b][s]
                .saturating_sub(self.nogo_weights_q8[b][s])
                .saturating_add(ctx_drives[s]);
            net_drives_q8[s] = net;
            if net > best_val {
                best_val = net;
                best_idx = s;
            }
        }

        StrategyDecision {
            state_bucket: b,
            selected: CognitiveStrategy::from_index(best_idx),
            net_drives_q8,
            winning_drive_q8: best_val,
            fatigue_q8: fatigue,
            ch24_stable: self.verify_ch24(),
        }
    }

    /// Reinforce the executed strategy using local `PAM` (direct Go D1 LTP / indirect No-Go LTD)
    /// and `PPL1` (indirect No-Go D2 LTP / direct Go LTD) strictly under Ch24 clamping.
    pub fn reinforce_decision(
        &mut self,
        state_bucket: usize,
        strategy: CognitiveStrategy,
        pam_q8: i32,
        ppl1_q8: i32,
    ) {
        let b = state_bucket % BG_STATE_BUCKETS;
        let s = strategy.index();
        let pam = pam_q8.clamp(0, BG_MAX_WEIGHT_Q8);
        let ppl1 = ppl1_q8.clamp(0, BG_MAX_WEIGHT_Q8);

        let go_next = self.go_weights_q8[b][s] + (pam / 4) - (ppl1 / 12);
        let nogo_next = self.nogo_weights_q8[b][s] + (ppl1 / 3) - (pam / 12);

        self.go_weights_q8[b][s] = go_next.clamp(0, BG_MAX_WEIGHT_Q8);
        self.nogo_weights_q8[b][s] = nogo_next.clamp(0, BG_MAX_WEIGHT_Q8);

        // Track metabolic / cognitive stamina fatigue per strategy cost.
        match strategy {
            CognitiveStrategy::FastCerebellum => {
                self.stamina_fatigue_q8 = (self.stamina_fatigue_q8 + 4).clamp(0, BG_MAX_FATIGUE_Q8);
            }
            CognitiveStrategy::RecallHippocampus | CognitiveStrategy::BrocaSpeak => {
                self.stamina_fatigue_q8 =
                    (self.stamina_fatigue_q8 + 16).clamp(0, BG_MAX_FATIGUE_Q8);
            }
            CognitiveStrategy::DeepL4Rollout => {
                self.stamina_fatigue_q8 =
                    (self.stamina_fatigue_q8 + 48).clamp(0, BG_MAX_FATIGUE_Q8);
            }
            CognitiveStrategy::TriggerSleep => {
                self.stamina_fatigue_q8 = 0;
            }
        }

        self.total_decisions = self.total_decisions.saturating_add(1);
        self.strategy_counts[s] = self.strategy_counts[s].saturating_add(1);
    }

    /// Clear cumulative cognitive fatigue after offline Sleep Replay consolidation.
    pub fn reset_fatigue(&mut self) {
        self.stamina_fatigue_q8 = 0;
    }

    /// Mean D1 Go and D2 No-Go weight per strategy across all 8 state buckets (for `/brain`).
    pub fn mean_strategy_weights_q8(&self) -> [(i32, i32); BG_NUM_STRATEGIES] {
        let mut out = [(0i32, 0i32); BG_NUM_STRATEGIES];
        for (s, slot) in out.iter_mut().enumerate() {
            let mut go_sum: i64 = 0;
            let mut nogo_sum: i64 = 0;
            for b in 0..BG_STATE_BUCKETS {
                go_sum += self.go_weights_q8[b][s] as i64;
                nogo_sum += self.nogo_weights_q8[b][s] as i64;
            }
            *slot = (
                (go_sum / BG_STATE_BUCKETS as i64) as i32,
                (nogo_sum / BG_STATE_BUCKETS as i64) as i32,
            );
        }
        out
    }

    /// Approximate memory footprint in bytes.
    pub fn approx_memory_bytes(&self) -> usize {
        std::mem::size_of::<Self>()
    }
}
