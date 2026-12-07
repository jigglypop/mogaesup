//! 4-Layer Local Predictive Coding Cortex (`L1` <-> `L2` <-> `L3` <-> `L4`)
//! with local `PAM`/`PPL1` neuromodulation, 128-step `EligibilityTrace`, and
//! L4 Verified Beam/Tree Rollout (up to 32 branches, depth 8) with Sleep Lemma consolidation.
//!
//! Strictly backprop-free and float-free: all predictions, errors, and synaptic updates
//! operate locally across adjacent layers using `Gear16` integer arithmetic and Ch24 clamping.

use crate::gear::{
    clamp_i64_to_i16, serde_delta12, Ch24Report, Gear16, MultiEpgTorus, TorusCoord, GEAR_SCALE,
    NUM_PRIMES,
};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};

/// Fixed circular-buffer capacity for delayed-reward retrospective credit assignment (v0.3: 128 steps).
pub const TRACE_CAPACITY: usize = 128;

/// Maximum active parallel branches maintained by L4's Verified Beam/Tree Rollout (v0.3: 32 branches).
pub const MAX_L4_BRANCHES: usize = 32;

/// Maximum reasoning depth explored by L4's Verified Beam/Tree Rollout (v0.3: depth 8).
pub const MAX_L4_DEPTH: u8 = 8;

/// Backward-compatible alias for L4 capacity (`MAX_L4_BRANCHES == 32`).
pub const MAX_L4_HYPOTHESES: usize = MAX_L4_BRANCHES;

/// Maximum consolidated reusable proof lemmas retained in long-term cortical memory.
pub const MAX_LEMMAS: usize = 256;

/// Maximum retained short-term hippocampal episodes before sleep consolidation.
pub const MAX_HIPPOCAMPUS_EPISODES: usize = 128;

/// Absolute ceiling for any integer synaptic weight (`8.0` in Q8.8).
pub const MAX_SYNAPSE_WEIGHT: i16 = 2048;

/// Four hierarchical predictive-coding cortical layers.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
pub enum LayerId {
    /// Raw byte / syllable / token stream level.
    L1Token = 0,
    /// Lexical concept / symbol level.
    L2Concept = 1,
    /// Relational rules, transitions, and patterns.
    L3Relation = 2,
    /// High-level goal attractors and multi-step parallel plans.
    L4Goal = 3,
}

impl LayerId {
    pub const ALL: [Self; 4] = [Self::L1Token, Self::L2Concept, Self::L3Relation, Self::L4Goal];

    #[inline]
    pub const fn index(self) -> usize {
        self as usize
    }

    pub const fn label(self) -> &'static str {
        match self {
            Self::L1Token => "L1(토큰/심볼)",
            Self::L2Concept => "L2(개념/어휘)",
            Self::L3Relation => "L3(관계/규칙)",
            Self::L4Goal => "L4(목표/계획)",
        }
    }
}

/// Directed integer synapse connecting `(layer, src_key) -> dst_key` with 12-ring phase shift.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct SynapseEdge {
    pub layer: LayerId,
    pub src_key: u64,
    pub dst_key: u64,
    pub weight: Gear16,
    #[serde(with = "serde_delta12")]
    pub phase_delta: [i16; NUM_PRIMES],
    pub hits: u32,
    pub consolidated: bool,
}

impl Default for SynapseEdge {
    fn default() -> Self {
        Self {
            layer: LayerId::L2Concept,
            src_key: 0,
            dst_key: 0,
            weight: Gear16::ZERO,
            phase_delta: [0; NUM_PRIMES],
            hits: 0,
            consolidated: false,
        }
    }
}

/// Deterministic ordered map key `(layer_index, src_key, dst_key)`.
pub type EdgeKey = (u8, u64, u64);

/// Sparse integer synaptic bank storing predictive couplings across all 4 layers.
/// Uses O(1) skipped runtime hash indices while preserving exact v0.1 JSON layout (`edges: Vec`).
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct SynapseBank {
    pub edges: Vec<SynapseEdge>,
    #[serde(skip)]
    lookup: HashMap<EdgeKey, usize>,
    #[serde(skip)]
    outgoing: HashMap<(u8, u64), Vec<usize>>,
    #[serde(skip)]
    indexed_len: usize,
}

impl PartialEq for SynapseBank {
    fn eq(&self, other: &Self) -> bool {
        self.edges == other.edges
    }
}
impl Eq for SynapseBank {}

impl SynapseBank {
    /// Rebuild internal O(1) lookup & adjacency indices (called automatically after load/prune).
    pub fn rebuild_index(&mut self) {
        self.lookup.clear();
        self.outgoing.clear();
        self.lookup.reserve(self.edges.len());
        for (idx, e) in self.edges.iter().enumerate() {
            let l = e.layer as u8;
            self.lookup.insert((l, e.src_key, e.dst_key), idx);
            self.outgoing.entry((l, e.src_key)).or_default().push(idx);
        }
        self.indexed_len = self.edges.len();
    }

    #[inline]
    fn ensure_index(&mut self) {
        if self.indexed_len != self.edges.len() {
            self.rebuild_index();
        }
    }

    /// Lookup an edge by `(layer, src_key, dst_key)`.
    pub fn get(&self, layer: LayerId, src_key: u64, dst_key: u64) -> Option<&SynapseEdge> {
        if self.indexed_len == self.edges.len() {
            let idx = *self.lookup.get(&(layer as u8, src_key, dst_key))?;
            return self.edges.get(idx);
        }
        self.edges
            .iter()
            .find(|e| e.layer == layer && e.src_key == src_key && e.dst_key == dst_key)
    }

    /// Mutable lookup or creation of an edge in O(1) amortized time.
    pub fn get_or_insert_mut(
        &mut self,
        layer: LayerId,
        src_key: u64,
        dst_key: u64,
        phase_delta: [i16; NUM_PRIMES],
    ) -> &mut SynapseEdge {
        self.ensure_index();
        let key = (layer as u8, src_key, dst_key);
        if let Some(&pos) = self.lookup.get(&key) {
            return &mut self.edges[pos];
        }
        let idx = self.edges.len();
        self.edges.push(SynapseEdge {
            layer,
            src_key,
            dst_key,
            weight: Gear16::ZERO,
            phase_delta,
            hits: 0,
            consolidated: false,
        });
        self.lookup.insert(key, idx);
        self.outgoing.entry((layer as u8, src_key)).or_default().push(idx);
        self.indexed_len = self.edges.len();
        &mut self.edges[idx]
    }

    /// Apply bounded integer weight delta (`+` from PAM, `-` from PPL1).
    pub fn update_weight(
        &mut self,
        layer: LayerId,
        src_key: u64,
        dst_key: u64,
        phase_delta: [i16; NUM_PRIMES],
        delta_w: Gear16,
        increment_hit: bool,
    ) -> i32 {
        let edge = self.get_or_insert_mut(layer, src_key, dst_key, phase_delta);
        let old = edge.weight.raw() as i32;
        let next = (old + delta_w.raw() as i32)
            .clamp(-(MAX_SYNAPSE_WEIGHT as i32), MAX_SYNAPSE_WEIGHT as i32) as i16;
        edge.weight = Gear16(next);
        if increment_hit {
            edge.hits = edge.hits.saturating_add(1);
            edge.phase_delta = phase_delta;
        }
        (next as i32) - old
    }

    /// Return outgoing positive edges from `(layer, src_key)` sorted by descending weight.
    pub fn outgoing_sorted(&self, layer: LayerId, src_key: u64) -> Vec<&SynapseEdge> {
        let mut out: Vec<&SynapseEdge> = if self.indexed_len == self.edges.len() {
            match self.outgoing.get(&(layer as u8, src_key)) {
                Some(indices) => indices
                    .iter()
                    .filter_map(|&idx| self.edges.get(idx))
                    .filter(|e| e.weight.raw() > 0)
                    .collect(),
                None => Vec::new(),
            }
        } else {
            self.edges
                .iter()
                .filter(|e| e.layer == layer && e.src_key == src_key && e.weight.raw() > 0)
                .collect()
        };
        out.sort_by(|a, b| {
            b.weight
                .cmp(&a.weight)
                .then_with(|| b.hits.cmp(&a.hits))
                .then_with(|| a.dst_key.cmp(&b.dst_key))
        });
        out
    }

    /// Highest-weight predicted target key from `(layer, src_key)`.
    pub fn best_target(&self, layer: LayerId, src_key: u64) -> Option<&SynapseEdge> {
        self.outgoing_sorted(layer, src_key).into_iter().next()
    }

    pub fn active_count(&self) -> usize {
        self.edges.iter().filter(|e| e.weight.raw() != 0).count()
    }

    pub fn consolidated_count(&self) -> usize {
        self.edges.iter().filter(|e| e.consolidated).count()
    }

    /// Approximate memory footprint in bytes (vector storage + runtime indices).
    pub fn approx_bytes(&self) -> usize {
        let vec_bytes = self.edges.capacity() * std::mem::size_of::<SynapseEdge>();
        let map_bytes = self.lookup.capacity() * (std::mem::size_of::<EdgeKey>() + std::mem::size_of::<usize>());
        let adj_bytes = self.outgoing.capacity() * (16 + std::mem::size_of::<Vec<usize>>())
            + self
                .outgoing
                .values()
                .map(|v| v.capacity() * std::mem::size_of::<usize>())
                .sum::<usize>();
        vec_bytes + map_bytes + adj_bytes
    }

    /// Build a deterministic ordered index for inspection.
    pub fn to_index(&self) -> BTreeMap<EdgeKey, usize> {
        let mut map = BTreeMap::new();
        for (idx, e) in self.edges.iter().enumerate() {
            map.insert((e.layer as u8, e.src_key, e.dst_key), idx);
        }
        map
    }
}

/// One cortical layer holding live 150-bin torus activation, top-down prediction, and local error.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct CortexLayer {
    pub id: LayerId,
    pub state: MultiEpgTorus,
    pub predicted: MultiEpgTorus,
    pub error: MultiEpgTorus,
    pub active_key: u64,
    pub prev_key: u64,
    pub last_error_norm: i32,
    pub ema_error: Gear16,
}

impl Default for CortexLayer {
    fn default() -> Self {
        Self::new(LayerId::L1Token)
    }
}

impl CortexLayer {
    pub fn new(id: LayerId) -> Self {
        Self {
            id,
            state: MultiEpgTorus::zero(),
            predicted: MultiEpgTorus::zero(),
            error: MultiEpgTorus::zero(),
            active_key: 0,
            prev_key: 0,
            last_error_norm: 0,
            ema_error: Gear16::ZERO,
        }
    }

    /// Compute local `prediction_error = actual - predicted` and update integer EMA error.
    pub fn compute_local_error(&mut self) -> i32 {
        self.error = self.state.sub(&self.predicted);
        let norm = self.error.l2_norm_raw();
        self.last_error_norm = norm;
        let clamped_norm = norm.min(i16::MAX as i32) as i64;
        let ema = ((self.ema_error.raw() as i64) * 7 + clamped_norm) / 8;
        self.ema_error = Gear16(clamp_i64_to_i16(ema));
        norm
    }
}

/// Single step recorded in the 128-step Eligibility Trace circular buffer.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct TraceEntry {
    pub tick: u64,
    pub layer: LayerId,
    pub src_key: u64,
    pub dst_key: u64,
    #[serde(with = "serde_delta12")]
    pub phase_delta: [i16; NUM_PRIMES],
    pub strength: Gear16,
}

impl Default for TraceEntry {
    fn default() -> Self {
        Self {
            tick: 0,
            layer: LayerId::L2Concept,
            src_key: 0,
            dst_key: 0,
            phase_delta: [0; NUM_PRIMES],
            strength: Gear16::ONE,
        }
    }
}

/// Tree node held inside L4's Verified Beam/Tree Rollout (up to 32 branches, depth 8).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct GoalHypothesis {
    pub id: u64,
    pub parent_id: Option<u64>,
    pub depth: u8,
    pub label: String,
    pub rule_applied: String,
    pub justification: String,
    pub goal_coord: TorusCoord,
    pub score_q8: Gear16,
    pub verified: bool,
    pub pruned: bool,
    pub steps: Vec<TraceEntry>,
}

impl Default for GoalHypothesis {
    fn default() -> Self {
        Self {
            id: 0,
            parent_id: None,
            depth: 0,
            label: String::new(),
            rule_applied: String::new(),
            justification: String::new(),
            goal_coord: TorusCoord::default(),
            score_q8: Gear16::ZERO,
            verified: false,
            pruned: false,
            steps: Vec::new(),
        }
    }
}

/// Domain category of a verified reasoning tree used by the compositional explainer & lemma bank.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum ReasoningDomain {
    Math,
    Physics,
    Logic,
    Sequence,
    Maze,
}

impl ReasoningDomain {
    pub const fn label_ko(self) -> &'static str {
        match self {
            Self::Math => "기호 수학",
            Self::Physics => "물리 법칙",
            Self::Logic => "논리 추론",
            Self::Sequence => "수열 추론",
            Self::Maze => "공간 탐색",
        }
    }
}

/// One verified or rejected inference step inside a [`ReasoningTree`].
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct ReasoningStep {
    pub depth: u8,
    pub from_state: String,
    pub to_state: String,
    pub rule_applied: String,
    pub law_or_port: String,
    pub verified: bool,
    pub feedback: String,
}

/// Complete structured proof/reasoning tree emitted by L4 Verified Beam/Tree Rollout,
/// consumed by the Compositional Decoder (`/explain`) and Sleep Lemma consolidation.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct ReasoningTree {
    pub domain: ReasoningDomain,
    pub premise: String,
    pub steps: Vec<ReasoningStep>,
    pub laws_applied: Vec<String>,
    pub pruned_branches: usize,
    pub max_depth_reached: u8,
    pub total_branches_explored: usize,
    pub verified: bool,
    pub conclusion: String,
    pub bound_torus: MultiEpgTorus,
}

impl Default for ReasoningTree {
    fn default() -> Self {
        Self {
            domain: ReasoningDomain::Logic,
            premise: String::new(),
            steps: Vec::new(),
            laws_applied: Vec::new(),
            pruned_branches: 0,
            max_depth_reached: 0,
            total_branches_explored: 0,
            verified: false,
            conclusion: String::new(),
            bound_torus: MultiEpgTorus::zero(),
        }
    }
}

/// Reusable theorem/lemma compressed from verified high-PAM proof trajectories during Sleep Replay.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct ConsolidatedLemma {
    pub signature: String,
    pub domain: ReasoningDomain,
    pub premise: String,
    pub conclusion: String,
    pub step_summary: Vec<String>,
    pub pam_strength: Gear16,
    pub uses: u32,
}

impl Default for ConsolidatedLemma {
    fn default() -> Self {
        Self {
            signature: String::new(),
            domain: ReasoningDomain::Math,
            premise: String::new(),
            conclusion: String::new(),
            step_summary: Vec::new(),
            pam_strength: Gear16::ZERO,
            uses: 0,
        }
    }
}

mod serde_trace128 {
    use super::{TraceEntry, TRACE_CAPACITY};
    use serde::{Deserialize, Deserializer, Serialize, Serializer};

    pub fn serialize<S>(
        slots: &[Option<TraceEntry>; TRACE_CAPACITY],
        serializer: S,
    ) -> Result<S::Ok, S::Error>
    where
        S: Serializer,
    {
        slots.as_slice().serialize(serializer)
    }

    pub fn deserialize<'de, D>(deserializer: D) -> Result<[Option<TraceEntry>; TRACE_CAPACITY], D::Error>
    where
        D: Deserializer<'de>,
    {
        let vec = Vec::<Option<TraceEntry>>::deserialize(deserializer)?;
        let mut arr = [None; TRACE_CAPACITY];
        let count = vec.len().min(TRACE_CAPACITY);
        arr[..count].copy_from_slice(&vec[..count]);
        Ok(arr)
    }
}

/// Fixed-size 128-step circular buffer for delayed-reward retrospective credit assignment.
/// Deserializes older 16-slot (v0.1) and 64-slot (v0.2) JSON cleanly with `None`-padding.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct EligibilityTrace {
    #[serde(with = "serde_trace128")]
    pub slots: [Option<TraceEntry>; TRACE_CAPACITY],
    pub head: usize,
    pub len: usize,
}

impl Default for EligibilityTrace {
    fn default() -> Self {
        Self {
            slots: [None; TRACE_CAPACITY],
            head: 0,
            len: 0,
        }
    }
}

impl EligibilityTrace {
    pub fn push(&mut self, entry: TraceEntry) {
        let idx = self.head % TRACE_CAPACITY;
        self.slots[idx] = Some(entry);
        self.head = (idx + 1) % TRACE_CAPACITY;
        if self.len < TRACE_CAPACITY {
            self.len += 1;
        }
    }

    pub fn clear(&mut self) {
        self.slots = [None; TRACE_CAPACITY];
        self.head = 0;
        self.len = 0;
    }

    /// Iterate from most recent (`age = 0`) to oldest (`age = len - 1`).
    pub fn recent_entries(&self) -> Vec<(usize, TraceEntry)> {
        let capped_len = self.len.min(TRACE_CAPACITY);
        let safe_head = self.head % TRACE_CAPACITY;
        let mut out = Vec::with_capacity(capped_len);
        for age in 0..capped_len {
            let idx = (safe_head + TRACE_CAPACITY - 1 - age) % TRACE_CAPACITY;
            if let Some(entry) = self.slots[idx] {
                out.push((age, entry));
            }
        }
        out
    }
}

/// Summary returned when delayed `PAM`/`PPL1` retroactively updates the Eligibility Trace.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct TraceUpdateReport {
    pub entries_updated: usize,
    pub total_weight_delta: i32,
    pub pam_applied: Gear16,
    pub ppl1_applied: Gear16,
}

/// Short-term hippocampal episode queued for offline `sleep_consolidate()` replay.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Episode {
    pub tick: u64,
    pub tag: String,
    pub salience: i32,
    pub pam_peak: Gear16,
    pub error_peak: i32,
    pub trajectory: Vec<TraceEntry>,
}

impl Default for Episode {
    fn default() -> Self {
        Self {
            tick: 0,
            tag: String::new(),
            salience: 0,
            pam_peak: Gear16::ZERO,
            error_peak: 0,
            trajectory: Vec::new(),
        }
    }
}

/// Per-tick closed-loop summary from [`PredictiveCortex::step_closed_loop`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct CortexTickOutcome {
    pub tick: u64,
    pub layer_errors: [i32; 4],
    pub total_error: i32,
    pub pam: Gear16,
    pub ppl1: Gear16,
    pub epistemic_hunger: Gear16,
    pub ch24_stable: bool,
}

/// Aggregate telemetry snapshot exposed by `/stats` and unit tests.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CortexStats {
    pub tick: u64,
    pub layer_errors: [i32; 4],
    pub layer_ema_errors: [Gear16; 4],
    pub layer_entropies: [Gear16; 4],
    pub layer_energies: [i64; 4],
    pub active_synapses: usize,
    pub consolidated_synapses: usize,
    pub hippocampus_episodes: usize,
    pub trace_len: usize,
    pub trace_capacity: usize,
    pub l4_hypothesis_count: usize,
    pub l4_max_branches: usize,
    pub l4_max_depth: u8,
    pub lemma_count: usize,
    pub vocab_size: usize,
    pub memory_bytes: usize,
    pub pam: Gear16,
    pub ppl1: Gear16,
    pub epistemic_hunger: Gear16,
    pub ch24_reports: [Ch24Report; 4],
    pub all_ch24_stable: bool,
}

/// 4-layer bidirectional local predictive-coding cortex with 128-step trace,
/// L4 Verified Beam/Tree Rollout (32 branches x depth 8), and reusable Sleep Lemmas.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct PredictiveCortex {
    pub tick: u64,
    pub layers: [CortexLayer; 4],
    pub synapses: SynapseBank,
    pub trace: EligibilityTrace,
    pub hippocampus: Vec<Episode>,
    /// Up to 32 verified/active tree rollout branches (depth <= 8) maintained in L4.
    pub l4_hypotheses: Vec<GoalHypothesis>,
    /// Permanent reusable theorems/lemmas consolidated during Sleep Replay.
    pub lemmas: Vec<ConsolidatedLemma>,
    /// Recently verified short-term proofs queued for consolidation into `lemmas` on next Sleep.
    pub pending_lemmas: Vec<ConsolidatedLemma>,
    /// Learned global phase-coupling weights across layer boundaries (L4->L3, L3->L2, L2->L1).
    pub boundary_gain: [Gear16; 3],
    pub pam: Gear16,
    pub ppl1: Gear16,
    pub epistemic_hunger: Gear16,
    pub divergence_count: u64,
}

impl Default for PredictiveCortex {
    fn default() -> Self {
        Self::new()
    }
}

impl PredictiveCortex {
    pub fn new() -> Self {
        Self {
            tick: 0,
            layers: [
                CortexLayer::new(LayerId::L1Token),
                CortexLayer::new(LayerId::L2Concept),
                CortexLayer::new(LayerId::L3Relation),
                CortexLayer::new(LayerId::L4Goal),
            ],
            synapses: SynapseBank::default(),
            trace: EligibilityTrace::default(),
            hippocampus: Vec::new(),
            l4_hypotheses: Vec::with_capacity(MAX_L4_BRANCHES),
            lemmas: Vec::new(),
            pending_lemmas: Vec::new(),
            boundary_gain: [Gear16::HALF, Gear16::HALF, Gear16::HALF],
            pam: Gear16::ZERO,
            ppl1: Gear16::ZERO,
            epistemic_hunger: Gear16::QUARTER,
            divergence_count: 0,
        }
    }

    #[inline]
    pub fn layer(&self, id: LayerId) -> &CortexLayer {
        &self.layers[id.index()]
    }

    #[inline]
    pub fn layer_mut(&mut self, id: LayerId) -> &mut CortexLayer {
        &mut self.layers[id.index()]
    }

    /// Clear L4's verified tree branches before starting a new multi-step tree rollout.
    pub fn clear_l4_hypotheses(&mut self) {
        self.l4_hypotheses.clear();
    }

    /// Register or update a tree node in L4's Verified Beam/Tree pool (depth <= 8, up to 32 branches).
    pub fn register_l4_hypothesis(&mut self, mut hyp: GoalHypothesis) {
        hyp.depth = hyp.depth.min(MAX_L4_DEPTH);
        if let Some(existing) = self.l4_hypotheses.iter_mut().find(|h| h.id == hyp.id) {
            *existing = hyp;
        } else if self.l4_hypotheses.len() < MAX_L4_BRANCHES {
            self.l4_hypotheses.push(hyp);
        } else if let Some((min_idx, min_slot)) = self
            .l4_hypotheses
            .iter()
            .enumerate()
            .min_by_key(|(_, h)| (h.verified as u8, (!h.pruned) as u8, h.score_q8))
        {
            if (hyp.verified as u8, (!hyp.pruned) as u8, hyp.score_q8)
                > (min_slot.verified as u8, (!min_slot.pruned) as u8, min_slot.score_q8)
            {
                self.l4_hypotheses[min_idx] = hyp;
            }
        }
        self.l4_hypotheses.sort_by(|a, b| {
            b.verified
                .cmp(&a.verified)
                .then_with(|| a.pruned.cmp(&b.pruned))
                .then_with(|| b.score_q8.cmp(&a.score_q8))
                .then_with(|| a.depth.cmp(&b.depth))
        });
    }

    /// Expand a verified tree branch under `parent_id` if `depth <= MAX_L4_DEPTH`.
    #[allow(clippy::too_many_arguments)]
    pub fn expand_l4_branch(
        &mut self,
        parent_id: Option<u64>,
        depth: u8,
        id: u64,
        label: impl Into<String>,
        rule_applied: impl Into<String>,
        justification: impl Into<String>,
        goal_coord: TorusCoord,
        score_q8: Gear16,
        steps: Vec<TraceEntry>,
    ) -> bool {
        if depth > MAX_L4_DEPTH {
            return false;
        }
        self.register_l4_hypothesis(GoalHypothesis {
            id,
            parent_id,
            depth,
            label: label.into(),
            rule_applied: rule_applied.into(),
            justification: justification.into(),
            goal_coord,
            score_q8,
            verified: false,
            pruned: false,
            steps,
        });
        true
    }

    /// Reconstruct the root-to-leaf ancestor chain inside L4's tree for `leaf_id`.
    pub fn verified_tree_path(&self, leaf_id: u64) -> Vec<GoalHypothesis> {
        let mut chain = Vec::new();
        let mut cursor = Some(leaf_id);
        for _ in 0..=(MAX_L4_DEPTH as usize + 1) {
            let Some(cid) = cursor else {
                break;
            };
            let Some(node) = self.l4_hypotheses.iter().find(|h| h.id == cid) else {
                break;
            };
            chain.push(node.clone());
            cursor = node.parent_id;
        }
        chain.reverse();
        chain
    }

    /// Queue a verified proof as a candidate reusable lemma for consolidation in Sleep Replay.
    pub fn queue_lemma(&mut self, lemma: ConsolidatedLemma) {
        if let Some(existing) = self
            .pending_lemmas
            .iter_mut()
            .find(|l| l.signature == lemma.signature)
        {
            existing.pam_strength = existing.pam_strength.max(lemma.pam_strength);
            existing.uses = existing.uses.saturating_add(1);
            return;
        }
        if self.pending_lemmas.len() >= MAX_LEMMAS {
            self.pending_lemmas.remove(0);
        }
        self.pending_lemmas.push(lemma);
    }

    /// Lookup an already-consolidated reusable lemma by canonical problem signature.
    pub fn lookup_lemma(&self, signature: &str) -> Option<&ConsolidatedLemma> {
        self.lemmas
            .iter()
            .find(|l| l.signature == signature)
            .or_else(|| self.pending_lemmas.iter().find(|l| l.signature == signature))
    }

    /// Mark an L4 hypothesis as externally verified (`passed == true`) or pruned (`passed == false`).
    pub fn set_l4_hypothesis_status(&mut self, id: u64, passed: bool) {
        if let Some(h) = self.l4_hypotheses.iter_mut().find(|h| h.id == id) {
            h.verified = passed;
            h.pruned = !passed;
            if passed {
                h.score_q8 = h.score_q8.sat_add(Gear16::ONE);
            } else {
                h.score_q8 = h.score_q8.sat_sub(Gear16::ONE);
            }
        }
    }

    /// Advance one full bidirectional closed-loop tick across L1 <-> L2 <-> L3 <-> L4.
    pub fn step_closed_loop(
        &mut self,
        l1_input: &MultiEpgTorus,
        l1_key: u64,
        l2_key_opt: Option<u64>,
        goal_bias: Option<&MultiEpgTorus>,
    ) -> CortexTickOutcome {
        self.step_closed_loop_ex(l1_input, l1_key, l2_key_opt, goal_bias, true)
    }

    /// Extended closed-loop tick allowing internal L2–L4 Mental Rollout to keep all 64
    /// `EligibilityTrace` slots dedicated to reasoning transitions.
    pub fn step_closed_loop_ex(
        &mut self,
        l1_input: &MultiEpgTorus,
        l1_key: u64,
        l2_key_opt: Option<u64>,
        goal_bias: Option<&MultiEpgTorus>,
        record_sensory_trace: bool,
    ) -> CortexTickOutcome {
        self.tick = self.tick.saturating_add(1);

        // 1. Top-down predictions across layer boundaries (L4 -> L3 -> L2 -> L1).
        for top_idx in (1..4).rev() {
            let bot_idx = top_idx - 1;
            let src_key = self.layers[top_idx].active_key;
            let gain = self.boundary_gain[bot_idx];
            let predicted = if let Some(edge) = self.synapses.best_target(LayerId::ALL[top_idx], src_key) {
                let mut rotated = self.layers[top_idx].state.rotated(edge.phase_delta);
                rotated.blend_toward(
                    &MultiEpgTorus::encode_coord(TorusCoord::from_hash(edge.dst_key), Gear16::ONE),
                    96,
                );
                rotated
            } else {
                let mut scaled = MultiEpgTorus::zero();
                scaled.blend_toward(&self.layers[top_idx].state, gain.raw().clamp(32, 200));
                scaled
            };
            self.layers[bot_idx].predicted = predicted;
        }
        let l4_prev = self.layers[3].state.clone();
        self.layers[3].predicted = l4_prev;

        // 2. Apply sensory observation at L1 and optional goal attractor at L4.
        let prev_l1_key = self.layers[0].active_key;
        self.layers[0].prev_key = prev_l1_key;
        self.layers[0].active_key = l1_key;
        self.layers[0].state.step_ring_attractor(l1_input, 160);

        if let Some(goal) = goal_bias {
            self.layers[3].state.step_ring_attractor(goal, 128);
        }

        // 3. Compute local prediction error at L1 and propagate bottom-up L1 -> L2 -> L3 -> L4.
        let mut layer_errors = [0i32; 4];
        layer_errors[0] = self.layers[0].compute_local_error();

        let prev_l2_key = self.layers[1].active_key;
        let l2_key = l2_key_opt.unwrap_or(l1_key);
        self.layers[1].prev_key = prev_l2_key;
        self.layers[1].active_key = l2_key;

        let l1_err = self.layers[0].error.clone();
        let l1_state = self.layers[0].state.clone();
        let l2_drive = l1_state.add_clamped(&l1_err);
        self.layers[1].state.step_ring_attractor(&l2_drive, 120);
        layer_errors[1] = self.layers[1].compute_local_error();

        let prev_l3_key = self.layers[2].active_key;
        let l3_key = prev_l2_key.rotate_left(7) ^ l2_key;
        self.layers[2].prev_key = prev_l3_key;
        self.layers[2].active_key = l3_key;

        let l2_err = self.layers[1].error.clone();
        let l2_state = self.layers[1].state.clone();
        let l3_drive = l2_state.add_clamped(&l2_err);
        self.layers[2].state.step_ring_attractor(&l3_drive, 96);
        layer_errors[2] = self.layers[2].compute_local_error();

        let prev_l4_key = self.layers[3].active_key;
        let l4_key = self.layers[3].state.dominant_coord();
        let l4_hash = crate::gear::fnv1a_64(&l4_key.phases);
        self.layers[3].prev_key = prev_l4_key;
        self.layers[3].active_key = l4_hash;

        let l3_err = self.layers[2].error.clone();
        let l3_state = self.layers[2].state.clone();
        let l4_drive = if let Some(goal) = goal_bias {
            goal.add_clamped(&l3_err)
        } else {
            l3_state.add_clamped(&l3_err)
        };
        self.layers[3].state.step_ring_attractor(&l4_drive, 80);
        layer_errors[3] = self.layers[3].compute_local_error();

        // 4. Local PAM (prediction match) & PPL1 (prediction mismatch) neuromodulators.
        let total_error: i32 = layer_errors.iter().copied().fold(0i32, i32::saturating_add);
        let l1_sim = self.layers[0].state.similarity_q8(&self.layers[0].predicted);
        let l2_sim = self.layers[1].state.similarity_q8(&self.layers[1].predicted);
        let avg_sim = ((l1_sim.raw() as i32) + (l2_sim.raw() as i32)) / 2;

        let instant_pam = if avg_sim > 64 {
            Gear16::from_raw((avg_sim.min(256)) as i16)
        } else {
            Gear16::ZERO
        };
        let instant_ppl1 = if avg_sim < 48 && total_error > 240 {
            Gear16::from_raw(((total_error / 12).min(256)) as i16)
        } else {
            Gear16::ZERO
        };

        self.pam = Gear16(clamp_i64_to_i16(
            ((self.pam.raw() as i64) * 3 + (instant_pam.raw() as i64)) / 4,
        ));
        self.ppl1 = Gear16(clamp_i64_to_i16(
            ((self.ppl1.raw() as i64) * 3 + (instant_ppl1.raw() as i64)) / 4,
        ));

        let hunger_target: i64 = if total_error > 420 {
            ((total_error as i64) / 8).min(256)
        } else if avg_sim > 110 {
            24
        } else {
            96
        };
        self.epistemic_hunger = Gear16(clamp_i64_to_i16(
            ((self.epistemic_hunger.raw() as i64) * 5 + hunger_target * 3) / 8,
        ));

        // 5. Local integer synaptic updates at adjacent boundaries (no backprop).
        if prev_l1_key != 0 && l1_key != 0 {
            let c_prev = TorusCoord::from_hash(prev_l1_key);
            let c_curr = TorusCoord::from_hash(l1_key);
            let delta = c_prev.diff(c_curr);
            let local_dw = self.local_delta_weight(instant_pam, instant_ppl1);
            self.synapses
                .update_weight(LayerId::L1Token, prev_l1_key, l1_key, delta, local_dw, true);
            if record_sensory_trace {
                self.trace.push(TraceEntry {
                    tick: self.tick,
                    layer: LayerId::L1Token,
                    src_key: prev_l1_key,
                    dst_key: l1_key,
                    phase_delta: delta,
                    strength: Gear16::HALF,
                });
            }
        }

        if prev_l2_key != 0 && l2_key != 0 {
            let c_prev = TorusCoord::from_hash(prev_l2_key);
            let c_curr = TorusCoord::from_hash(l2_key);
            let delta = c_prev.diff(c_curr);
            let local_dw = self.local_delta_weight(instant_pam, instant_ppl1);
            self.synapses
                .update_weight(LayerId::L2Concept, prev_l2_key, l2_key, delta, local_dw, true);
            if record_sensory_trace {
                self.trace.push(TraceEntry {
                    tick: self.tick,
                    layer: LayerId::L2Concept,
                    src_key: prev_l2_key,
                    dst_key: l2_key,
                    phase_delta: delta,
                    strength: Gear16::ONE,
                });
            }
        }

        for (idx, gain) in self.boundary_gain.iter_mut().enumerate() {
            let err = layer_errors[idx];
            let step: i16 = if err > 320 { 4 } else if err < 90 { -2 } else { 0 };
            *gain = Gear16(gain.raw().saturating_add(step).clamp(32, 224));
        }

        // 6. Verify Ch24 stability across all 4 layers on every tick.
        let mut all_stable = true;
        for layer in &mut self.layers {
            layer.state.clamp_ch24();
            if !layer.state.verify_ch24_invariants().stable {
                all_stable = false;
                self.divergence_count = self.divergence_count.saturating_add(1);
            }
        }

        CortexTickOutcome {
            tick: self.tick,
            layer_errors,
            total_error,
            pam: self.pam,
            ppl1: self.ppl1,
            epistemic_hunger: self.epistemic_hunger,
            ch24_stable: all_stable,
        }
    }

    /// Record a reasoning/language transition into the 64-step Eligibility Trace.
    pub fn record_trace_step(
        &mut self,
        layer: LayerId,
        src_key: u64,
        dst_key: u64,
        phase_delta: [i16; NUM_PRIMES],
        strength: Gear16,
    ) {
        self.trace.push(TraceEntry {
            tick: self.tick,
            layer,
            src_key,
            dst_key,
            phase_delta,
            strength,
        });
    }

    /// Retroactively reinforce (`pam_reward > 0`) or suppress (`ppl1_penalty > 0`) every step
    /// stored in the 64-step `EligibilityTrace` circular buffer with integer exponential decay.
    pub fn apply_delayed_reward(
        &mut self,
        pam_reward: Gear16,
        ppl1_penalty: Gear16,
        episode_tag: Option<&str>,
    ) -> TraceUpdateReport {
        let entries = self.trace.recent_entries();
        let mut total_delta: i32 = 0;
        let mut updated: usize = 0;

        // Smooth integer decay `29 / 32` per step so all 64 trace slots receive meaningful credit.
        let mut decay_q8: i64 = GEAR_SCALE as i64;
        let net_mod = (pam_reward.raw() as i64) - (ppl1_penalty.raw() as i64);

        for (_age, entry) in &entries {
            let scaled = (net_mod * decay_q8 * (entry.strength.raw() as i64))
                / ((GEAR_SCALE as i64) * (GEAR_SCALE as i64));
            let dw_raw = if scaled == 0 && net_mod != 0 {
                if net_mod > 0 { 4 } else { -4 }
            } else {
                clamp_i64_to_i16(scaled)
            };
            let dw = Gear16(dw_raw);
            let actual_delta = self.synapses.update_weight(
                entry.layer,
                entry.src_key,
                entry.dst_key,
                entry.phase_delta,
                dw,
                net_mod > 0,
            );
            total_delta += actual_delta;
            updated += 1;
            decay_q8 = ((decay_q8 * 31) / 32).max(12);
        }

        self.pam = self
            .pam
            .sat_add(pam_reward.scale_ratio(1, 2))
            .clamp(Gear16::ZERO, Gear16::from_raw(512));
        self.ppl1 = self
            .ppl1
            .sat_add(ppl1_penalty.scale_ratio(1, 2))
            .clamp(Gear16::ZERO, Gear16::from_raw(512));

        let err_peak = self
            .layers
            .iter()
            .map(|l| l.last_error_norm)
            .max()
            .unwrap_or(0);
        if !entries.is_empty() && (pam_reward.raw() >= 64 || err_peak >= 360) {
            let trajectory: Vec<TraceEntry> = entries.into_iter().rev().map(|(_, e)| e).collect();
            let salience = (pam_reward.raw() as i32) * 3 + err_peak;
            self.push_episode(Episode {
                tick: self.tick,
                tag: episode_tag.unwrap_or("episode").to_string(),
                salience,
                pam_peak: pam_reward,
                error_peak: err_peak,
                trajectory,
            });
        }

        TraceUpdateReport {
            entries_updated: updated,
            total_weight_delta: total_delta,
            pam_applied: pam_reward,
            ppl1_applied: ppl1_penalty,
        }
    }

    /// Push a short-term episode into the bounded hippocampal buffer.
    pub fn push_episode(&mut self, ep: Episode) {
        if self.hippocampus.len() >= MAX_HIPPOCAMPUS_EPISODES {
            if let Some((min_idx, _)) = self
                .hippocampus
                .iter()
                .enumerate()
                .min_by_key(|(_, e)| e.salience)
            {
                self.hippocampus.remove(min_idx);
            }
        }
        self.hippocampus.push(ep);
    }

    /// Approximate memory footprint in bytes for benchmark telemetry.
    pub fn approx_memory_bytes(&self) -> usize {
        let base = std::mem::size_of::<Self>();
        let syn = self.synapses.approx_bytes();
        let hippo: usize = self.hippocampus.capacity() * std::mem::size_of::<Episode>()
            + self
                .hippocampus
                .iter()
                .map(|e| e.tag.capacity() + e.trajectory.capacity() * std::mem::size_of::<TraceEntry>())
                .sum::<usize>();
        let hyps: usize = self.l4_hypotheses.capacity() * std::mem::size_of::<GoalHypothesis>()
            + self
                .l4_hypotheses
                .iter()
                .map(|h| {
                    h.label.capacity()
                        + h.rule_applied.capacity()
                        + h.justification.capacity()
                        + h.steps.capacity() * std::mem::size_of::<TraceEntry>()
                })
                .sum::<usize>();
        let lem: usize = (self.lemmas.capacity() + self.pending_lemmas.capacity())
            * std::mem::size_of::<ConsolidatedLemma>();
        base + syn + hippo + hyps + lem
    }

    /// Collect comprehensive telemetry for `/stats` and diagnostics.
    pub fn stats(&self, vocab_size: usize, extra_mem_bytes: usize) -> CortexStats {
        let mut layer_errors = [0i32; 4];
        let mut layer_ema_errors = [Gear16::ZERO; 4];
        let mut layer_entropies = [Gear16::ZERO; 4];
        let mut layer_energies = [0i64; 4];
        let mut ch24_reports = [Ch24Report {
            stable: true,
            max_cell_abs: 0,
            max_ring_energy: 0,
            total_l1: 0,
        }; 4];

        for (i, layer) in self.layers.iter().enumerate() {
            layer_errors[i] = layer.last_error_norm;
            layer_ema_errors[i] = layer.ema_error;
            layer_entropies[i] = layer.state.entropy_q8();
            layer_energies[i] = layer.state.energy_sq();
            ch24_reports[i] = layer.state.verify_ch24_invariants();
        }
        let all_ch24_stable = ch24_reports.iter().all(|r| r.stable) && self.divergence_count == 0;

        CortexStats {
            tick: self.tick,
            layer_errors,
            layer_ema_errors,
            layer_entropies,
            layer_energies,
            active_synapses: self.synapses.active_count(),
            consolidated_synapses: self.synapses.consolidated_count(),
            hippocampus_episodes: self.hippocampus.len(),
            trace_len: self.trace.len.min(TRACE_CAPACITY),
            trace_capacity: TRACE_CAPACITY,
            l4_hypothesis_count: self.l4_hypotheses.len(),
            l4_max_branches: MAX_L4_BRANCHES,
            l4_max_depth: MAX_L4_DEPTH,
            lemma_count: self.lemmas.len(),
            vocab_size,
            memory_bytes: self.approx_memory_bytes().saturating_add(extra_mem_bytes),
            pam: self.pam,
            ppl1: self.ppl1,
            epistemic_hunger: self.epistemic_hunger,
            ch24_reports,
            all_ch24_stable,
        }
    }

    #[inline]
    fn local_delta_weight(&self, pam: Gear16, ppl1: Gear16) -> Gear16 {
        let raw = 24i32 + (pam.raw() as i32) / 4 - (ppl1.raw() as i32) / 6;
        Gear16(raw.clamp(-128, 128) as i16)
    }
}
