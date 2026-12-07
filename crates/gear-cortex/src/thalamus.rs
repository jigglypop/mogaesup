//! Thalamus / Thalamic Reticular Nucleus (TRN) Sparse Gating Hub.
//!
//! Replaces O(N^2) dense attention with O(N) salience-driven, winner-take-top-K
//! lateral inhibition across 6 cognitive channels (`Lang/Wernicke`, `Math`, `Physics`,
//! `Broca`, `Hippocampus`, `L4Rollout`) strictly bounded by `Ch24` integer invariants.
//!
//! Pure-integer Q8.8 arithmetic only (zero floating-point operations, zero `unsafe`).

use crate::gear::{format_q8, TorusCoord, GEAR_SCALE};
use serde::{Deserialize, Serialize};

/// Fixed number of cognitive channels gated by the Thalamus / TRN hub.
pub const THALAMUS_CHANNELS: usize = 6;

/// Minimum allowed Q8.8 channel gain (`0.125`), preventing permanent channel death.
pub const THALAMUS_GAIN_MIN_Q8: i32 = 32;

/// Maximum allowed Q8.8 channel gain (`4.00`, matching `CH24_CELL_MAX = 1024`).
pub const THALAMUS_GAIN_MAX_Q8: i32 = 1024;

/// Maximum allowed Q8.8 salience value per channel under Ch24 bounds.
pub const THALAMUS_MAX_SALIENCE_Q8: i32 = 4096;

/// Default per-tick total active bandwidth budget in Q8.8 units (`2.00`).
pub const THALAMUS_DEFAULT_BUDGET_CAP: u16 = 512;

/// Maximum per-tick bandwidth cap under Ch24 invariants (`4.00`).
pub const THALAMUS_MAX_BUDGET_CAP: u16 = 1024;

/// Six cognitive processing channels selectively gated by [`ThalamusRouter`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
pub enum CognitiveChannel {
    LangWernicke = 0,
    Math = 1,
    Physics = 2,
    Broca = 3,
    Hippocampus = 4,
    L4Rollout = 5,
}

impl CognitiveChannel {
    pub const ALL: [Self; THALAMUS_CHANNELS] = [
        Self::LangWernicke,
        Self::Math,
        Self::Physics,
        Self::Broca,
        Self::Hippocampus,
        Self::L4Rollout,
    ];

    #[inline]
    pub const fn index(self) -> usize {
        self as usize
    }

    #[inline]
    pub const fn from_index(idx: usize) -> Self {
        match idx {
            0 => Self::LangWernicke,
            1 => Self::Math,
            2 => Self::Physics,
            3 => Self::Broca,
            4 => Self::Hippocampus,
            _ => Self::L4Rollout,
        }
    }

    pub const fn label(self) -> &'static str {
        match self {
            Self::LangWernicke => "Lang/Wernicke",
            Self::Math => "Math",
            Self::Physics => "Physics",
            Self::Broca => "Broca",
            Self::Hippocampus => "Hippocampus",
            Self::L4Rollout => "L4Rollout",
        }
    }
}

/// Output of one Thalamus/TRN selective routing tick.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RoutingDecision {
    pub input_coord: TorusCoord,
    pub raw_salience_q8: [i32; THALAMUS_CHANNELS],
    pub inhibited_salience_q8: [i32; THALAMUS_CHANNELS],
    pub allocated_q8: [i32; THALAMUS_CHANNELS],
    pub active_mask: u8,
    pub active_channels: Vec<CognitiveChannel>,
    pub primary_channel: CognitiveChannel,
    pub total_allocated_q8: i32,
    pub budget_cap: u16,
    pub ch24_stable: bool,
}

impl RoutingDecision {
    #[inline]
    pub fn is_active(&self, ch: CognitiveChannel) -> bool {
        (self.active_mask & (1u8 << ch.index())) != 0
    }

    /// Compact one-line summary for CLI `/cycle` telemetry.
    pub fn format_summary(&self) -> String {
        let parts: Vec<String> = self
            .active_channels
            .iter()
            .map(|&ch| {
                format!(
                    "{}({})",
                    ch.label(),
                    format_q8(self.allocated_q8[ch.index()])
                )
            })
            .collect();
        format!(
            "주채널={} | 활성=[{}] | 대역={}/{} | mask=0b{:06b}",
            self.primary_channel.label(),
            parts.join(", "),
            format_q8(self.total_allocated_q8),
            format_q8(self.budget_cap as i32),
            self.active_mask
        )
    }
}

/// Thalamus / TRN dynamic salience router with winner-take-top-K lateral inhibition.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct ThalamusRouter {
    /// Dynamic Q8.8 gate gain for each of the 6 cognitive channels (Ch24-clamped).
    pub channel_gains_q8: [i32; THALAMUS_CHANNELS],
    /// TRN lateral inhibition strength in Q8.8 (`0..=512`), suppressing non-top-K noise.
    pub trn_inhibition_q8: i32,
    /// Maximum total active bandwidth allocated across all channels per tick (Q8.8).
    pub budget_cap: u16,
    /// Maximum concurrent channels allowed through the TRN gate (Winner-Take-Top-K).
    pub top_k: u8,
    /// Total routing ticks processed.
    pub total_routes: u64,
    /// Total Ch24 invariant violations detected (must remain 0).
    pub divergence_count: u64,
}

impl Default for ThalamusRouter {
    fn default() -> Self {
        Self::new()
    }
}

impl ThalamusRouter {
    pub fn new() -> Self {
        Self {
            channel_gains_q8: [GEAR_SCALE; THALAMUS_CHANNELS],
            trn_inhibition_q8: 96,
            budget_cap: THALAMUS_DEFAULT_BUDGET_CAP,
            top_k: 3,
            total_routes: 0,
            divergence_count: 0,
        }
    }

    /// Enforce Ch24 amplitude/gain invariants across all router parameters.
    pub fn clamp_ch24(&mut self) {
        for g in &mut self.channel_gains_q8 {
            *g = (*g).clamp(THALAMUS_GAIN_MIN_Q8, THALAMUS_GAIN_MAX_Q8);
        }
        self.trn_inhibition_q8 = self.trn_inhibition_q8.clamp(0, 512);
        self.budget_cap = self.budget_cap.clamp(64, THALAMUS_MAX_BUDGET_CAP);
        self.top_k = self.top_k.clamp(1, THALAMUS_CHANNELS as u8);
    }

    /// Verify all Thalamus gains and budget parameters obey Ch24 ceilings.
    pub fn verify_ch24(&self) -> bool {
        let gains_ok = self
            .channel_gains_q8
            .iter()
            .all(|&g| (THALAMUS_GAIN_MIN_Q8..=THALAMUS_GAIN_MAX_Q8).contains(&g));
        let trn_ok = (0..=512).contains(&self.trn_inhibition_q8);
        let budget_ok = (64..=THALAMUS_MAX_BUDGET_CAP).contains(&self.budget_cap);
        gains_ok && trn_ok && budget_ok && self.divergence_count == 0
    }

    /// Selectively route an incoming torus signal in O(N) using prediction error,
    /// channel gain, novelty bonus, and TRN Winner-Take-Top-K lateral inhibition.
    pub fn route_signal(
        &mut self,
        input_coord: &TorusCoord,
        prediction_errors_q8: [i32; THALAMUS_CHANNELS],
        novelty_q8: i32,
    ) -> RoutingDecision {
        self.clamp_ch24();
        self.total_routes = self.total_routes.saturating_add(1);

        let clamped_novelty = novelty_q8.clamp(0, THALAMUS_GAIN_MAX_Q8) as i64;
        let mut raw_salience_q8 = [0i32; THALAMUS_CHANNELS];

        for i in 0..THALAMUS_CHANNELS {
            let abs_err = (prediction_errors_q8[i] as i64).abs().min(THALAMUS_MAX_SALIENCE_Q8 as i64);
            let gain = self.channel_gains_q8[i] as i64;
            // Deterministic 12-prime phase coupling gives each channel subtle coordinate selectivity (0..24).
            let phase_resonance =
                ((input_coord.phases[i] as i64 + input_coord.phases[i + 6] as i64) % 24).min(24);
            // Novelty boosts salience across channels, with slightly stronger gain on Hippocampus & L4.
            let novelty_weight = if i == CognitiveChannel::Hippocampus.index()
                || i == CognitiveChannel::L4Rollout.index()
            {
                3i64
            } else {
                2i64
            };
            let novelty_bonus = (clamped_novelty * novelty_weight) / 8 + phase_resonance;
            let sal = ((abs_err * gain) / (GEAR_SCALE as i64))
                .saturating_add(novelty_bonus)
                .clamp(0, THALAMUS_MAX_SALIENCE_Q8 as i64);
            raw_salience_q8[i] = sal as i32;
        }

        // Rank channels deterministically by descending salience, then gain, then channel index.
        let mut order: [usize; THALAMUS_CHANNELS] = [0, 1, 2, 3, 4, 5];
        order.sort_by(|&a, &b| {
            raw_salience_q8[b]
                .cmp(&raw_salience_q8[a])
                .then_with(|| self.channel_gains_q8[b].cmp(&self.channel_gains_q8[a]))
                .then_with(|| a.cmp(&b))
        });

        let k = (self.top_k as usize).clamp(1, THALAMUS_CHANNELS);
        let top_slice = &order[..k];
        let top_sum: i64 = top_slice.iter().map(|&idx| raw_salience_q8[idx] as i64).sum();
        let top_mean: i64 = if k > 0 { top_sum / (k as i64) } else { 0 };
        let trn_inh = self.trn_inhibition_q8 as i64;

        // TRN lateral inhibition: suppress all channels outside Top-K to 0, and inhibit weak
        // tail members inside Top-K relative to dominant winners.
        let mut inhibited_salience_q8 = [0i32; THALAMUS_CHANNELS];
        let mut active_mask: u8 = 0;
        let mut active_channels = Vec::with_capacity(k);

        for (rank, &idx) in top_slice.iter().enumerate() {
            let s = raw_salience_q8[idx] as i64;
            let inhibited = if rank == 0 {
                // Primary winner always survives TRN if any signal exists.
                s.max(1)
            } else {
                let lateral = (top_mean * trn_inh) / (GEAR_SCALE as i64);
                (s - lateral).max(0)
            };
            if inhibited > 0 {
                inhibited_salience_q8[idx] = inhibited.min(THALAMUS_MAX_SALIENCE_Q8 as i64) as i32;
                active_mask |= 1u8 << idx;
                active_channels.push(CognitiveChannel::from_index(idx));
            }
        }

        let primary_channel = active_channels
            .first()
            .copied()
            .unwrap_or_else(|| CognitiveChannel::from_index(order[0]));

        // Normalize active channels into integer Q8.8 allocations strictly within `budget_cap`.
        let mut allocated_q8 = [0i32; THALAMUS_CHANNELS];
        let cap = self.budget_cap as i64;
        let active_sum: i64 = active_channels
            .iter()
            .map(|ch| inhibited_salience_q8[ch.index()] as i64)
            .sum();

        let mut total_allocated: i64 = 0;
        if active_sum > 0 {
            for &ch in &active_channels {
                let share = (inhibited_salience_q8[ch.index()] as i64 * cap) / active_sum;
                allocated_q8[ch.index()] = share as i32;
                total_allocated += share;
            }
            let remainder = cap - total_allocated;
            if remainder > 0 {
                allocated_q8[primary_channel.index()] += remainder as i32;
                total_allocated += remainder;
            }
        } else {
            allocated_q8[primary_channel.index()] = cap as i32;
            total_allocated = cap;
        }

        let ch24_stable = total_allocated <= cap
            && allocated_q8.iter().all(|&a| a >= 0 && a <= cap as i32)
            && self.verify_ch24();
        if !ch24_stable {
            self.divergence_count = self.divergence_count.saturating_add(1);
        }

        RoutingDecision {
            input_coord: *input_coord,
            raw_salience_q8,
            inhibited_salience_q8,
            allocated_q8,
            active_mask,
            active_channels,
            primary_channel,
            total_allocated_q8: total_allocated as i32,
            budget_cap: self.budget_cap,
            ch24_stable,
        }
    }

    /// Update a channel's Thalamic gate gain from local `PAM` (verification pass)
    /// and `PPL1` (misfire / verification failure) feedback with strict Ch24 clamping.
    pub fn update_gain_from_feedback(&mut self, channel: usize, pam_q8: i32, ppl1_q8: i32) {
        if channel >= THALAMUS_CHANNELS {
            return;
        }
        let pam = pam_q8.clamp(0, THALAMUS_GAIN_MAX_Q8);
        let ppl1 = ppl1_q8.clamp(0, THALAMUS_GAIN_MAX_Q8);
        // Gentle homeostatic pull prevents drift while PAM strengthens and PPL1 inhibits.
        let cur = self.channel_gains_q8[channel];
        let homeostasis = (GEAR_SCALE - cur) / 64;
        let delta = (pam / 8) - (ppl1 / 6) + homeostasis;
        self.channel_gains_q8[channel] =
            (cur + delta).clamp(THALAMUS_GAIN_MIN_Q8, THALAMUS_GAIN_MAX_Q8);
    }

    /// Approximate memory footprint in bytes.
    pub fn approx_memory_bytes(&self) -> usize {
        std::mem::size_of::<Self>()
    }
}
