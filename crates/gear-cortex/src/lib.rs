//! `gear-cortex` v0.3 — Pure-Integer Gear16/Ch24 Unified Cognitive Kernel.
//!
//! Combines a 12-prime hyper-dimensional covering-space Multi-EPG torus
//! (`PRIMES = [7, 11, 13, 17, 19, 23, 29, 31, 37, 41, 43, 47]`, 318 bins, LCM ~ `2.05e16`),
//! lossless Role-Filler phase binding & nested syntax/expression trees, a 4-layer backprop-free
//! predictive coding cortex (`L1`–`L4`), a 128-step `EligibilityTrace`, L4 Verified Beam/Tree
//! Rollout (up to 32 branches, depth 8), `SymbolicMathPort` (`i128` rationals/polynomials/diff),
//! `PhysicsPort` (SI dimensions + symplectic conservation verifier), Compositional Decoder
//! (`/explain`), streaming corpus ingestion, Sleep Lemma consolidation, multi-cortex merge,
//! and v0.1/v0.2-compatible `#[serde(default)]` JSON persistence.

#![forbid(unsafe_code)]

pub mod cortex;
pub mod gear;
pub mod ingest;
pub mod lang;
pub mod math_port;
pub mod physics_port;
pub mod reason;
pub mod sleep;
pub mod tool;

use crate::cortex::{CortexStats, LayerId, PredictiveCortex, ReasoningDomain, ReasoningStep, ReasoningTree};
use crate::gear::{Gear16, MultiEpgTorus, SplitMix64, TorusCoord};
use crate::ingest::{ingest_corpus_stream as run_ingest_corpus_stream, IngestReport};
use crate::lang::{CompositionalDecoder, ExplanationReport, LangResponse, LanguageChannel};
use crate::math_port::{
    parse_math_problem, solve_math_verified, MathProblem, MathProofResult,
};
use crate::physics_port::{
    parse_physics_problem, solve_physics_verified, PhysicsProblem, PhysicsProofResult,
};
use crate::reason::{
    parse_verify_problem, solve_logic_chain, solve_maze_with_rollout, solve_sequence,
    solve_verified as run_solve_verified, GridMaze, LogicSolution, MazeSolution, SequenceSolution,
    VerifiedProblem, VerifiedSolution,
};
use crate::sleep::{merge_cortex as run_merge_cortex, sleep_consolidate, MergeReport, SleepReport};
use crate::tool::{ActionOutcome, MotorCommand, MotorKind, SensoryChannel, SensoryMotorPort};
use serde::{Deserialize, Serialize};
use std::path::Path;

/// Top-level unified cognitive kernel owning the 4-layer cortex, language channel, and RNG.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct GearCortex {
    pub cortex: PredictiveCortex,
    pub lang: LanguageChannel,
    pub rng: SplitMix64,
    pub sleep_sessions: u32,
    /// Most recent verified/rejected reasoning tree stored for `/explain`.
    pub last_reasoning_tree: Option<ReasoningTree>,
}

impl Default for GearCortex {
    fn default() -> Self {
        Self::new(0x4745_4152_0000_0016)
    }
}

impl GearCortex {
    pub fn new(seed: u64) -> Self {
        Self {
            cortex: PredictiveCortex::new(),
            lang: LanguageChannel::new(),
            rng: SplitMix64::new(seed),
            sleep_sessions: 0,
            last_reasoning_tree: None,
        }
    }

    /// Process natural-language input through L1–L3 with real-time unsupervised learning,
    /// associative recall, and Epistemic Hunger Token Babbling.
    pub fn process_text(&mut self, input: &str) -> LangResponse {
        self.lang
            .process_utterance(&mut self.cortex, &mut self.rng, input)
    }

    /// Recall learned associative/relational targets starting from `seed_word`.
    pub fn recall(&self, seed_word: &str, max_hops: usize) -> Vec<String> {
        self.lang.recall_associates(&self.cortex, seed_word, max_hops)
    }

    /// Solve a grid maze via L2–L4 Mental Rollout with 64-step `EligibilityTrace` reinforcement.
    pub fn solve_maze(&mut self, maze: &GridMaze, max_attempts: u32) -> MazeSolution {
        solve_maze_with_rollout(&mut self.cortex, &mut self.rng, maze, max_attempts)
    }

    /// Infer an exact integer sequence pattern via L2–L4 torus Mental Rollout.
    pub fn solve_sequence(&mut self, seq: &[i64]) -> SequenceSolution {
        solve_sequence(&mut self.cortex, seq)
    }

    /// Solve a multi-hop transitive relational chain via L2–L4 Mental Rollout.
    pub fn solve_logic(&mut self, facts: &[(&str, &str)], start: &str, goal: &str) -> LogicSolution {
        solve_logic_chain(&mut self.cortex, facts, start, goal)
    }

    /// Stream a local text/markdown/code file or directory in bounded chunks, automatically
    /// running `sleep_consolidate` every `sleep_every_n_chunks` chunks and returning a pure-integer
    /// error/perplexity, synapse-compression, and memory benchmark report.
    pub fn ingest_corpus_stream(
        &mut self,
        path: impl AsRef<Path>,
        sleep_every_n_chunks: usize,
    ) -> Result<IngestReport, String> {
        run_ingest_corpus_stream(self, path.as_ref(), sleep_every_n_chunks)
    }

    /// Execute the Zero-Hallucination Self-Verified Reasoning Loop:
    /// L2–L4 parallel hypothesis rollout -> `SensoryMotorPort` verification ->
    /// `PAM` reinforcement ONLY on verified paths, `PPL1` pruning on every failed branch.
    pub fn solve_verified(&mut self, problem: &VerifiedProblem) -> VerifiedSolution {
        let sol = run_solve_verified(&mut self.cortex, &mut self.rng, problem);
        let (domain, premise) = match problem {
            VerifiedProblem::Equation { lhs, rhs, .. } => {
                (ReasoningDomain::Math, format!("{lhs} == {rhs}"))
            }
            VerifiedProblem::Expression { expr } => (ReasoningDomain::Math, expr.clone()),
            VerifiedProblem::Sequence { terms } => {
                (ReasoningDomain::Sequence, format!("수열 {terms:?}"))
            }
            VerifiedProblem::Logic { start, goal, .. } => {
                (ReasoningDomain::Logic, format!("{start} -> {goal}"))
            }
            VerifiedProblem::Maze { maze } => (
                ReasoningDomain::Maze,
                format!("{}x{} 미로 ({:?} -> {:?})", maze.width, maze.height, maze.start, maze.goal),
            ),
        };
        let tree = ReasoningTree {
            domain,
            premise: premise.clone(),
            steps: vec![ReasoningStep {
                depth: 1,
                from_state: premise,
                to_state: sol
                    .answer
                    .clone()
                    .unwrap_or_else(|| "검증 실패(기각)".to_string()),
                rule_applied: "외부 제약 포트 교차 검증".to_string(),
                law_or_port: sol.verifier_port.clone(),
                verified: sol.verified,
                feedback: sol.verifier_feedback.clone(),
            }],
            laws_applied: vec![format!("{} 포트 제약 검증", sol.verifier_port)],
            pruned_branches: sol.candidates_pruned,
            max_depth_reached: 1,
            total_branches_explored: sol.candidates_generated,
            verified: sol.verified,
            conclusion: sol
                .answer
                .clone()
                .unwrap_or_else(|| sol.verifier_feedback.clone()),
            bound_torus: self.cortex.layer(LayerId::L4Goal).state.clone(),
        };
        self.last_reasoning_tree = Some(tree);
        sol
    }

    /// Parse a textual problem specification (`/verify <problem>`) and run [`Self::solve_verified`].
    pub fn solve_verified_str(&mut self, input: &str) -> Result<VerifiedSolution, String> {
        let problem = parse_verify_problem(input)?;
        Ok(self.solve_verified(&problem))
    }

    /// Run L4 Verified Tree Rollout for symbolic mathematics (`SymbolicMathPort`) and record
    /// the resulting [`ReasoningTree`] for `/explain`.
    pub fn solve_math(&mut self, problem: &MathProblem) -> MathProofResult {
        let res = solve_math_verified(&mut self.cortex, problem);
        self.last_reasoning_tree = Some(res.reasoning_tree.clone());
        res
    }

    /// Parse CLI `/math <문제>` text and run [`Self::solve_math`].
    pub fn solve_math_str(&mut self, input: &str) -> Result<MathProofResult, String> {
        let prob = parse_math_problem(input)?;
        Ok(self.solve_math(&prob))
    }

    /// Run L4 Verified Tree Rollout for SI dimensional analysis & conservation-law physics
    /// (`PhysicsPort`) and record the resulting [`ReasoningTree`] for `/explain`.
    pub fn solve_physics(&mut self, problem: &PhysicsProblem) -> PhysicsProofResult {
        let res = solve_physics_verified(&mut self.cortex, problem);
        self.last_reasoning_tree = Some(res.reasoning_tree.clone());
        res
    }

    /// Parse CLI `/physics <공식 또는 시나리오>` text and run [`Self::solve_physics`].
    pub fn solve_physics_str(&mut self, input: &str) -> Result<PhysicsProofResult, String> {
        let prob = parse_physics_problem(input)?;
        Ok(self.solve_physics(&prob))
    }

    /// Generate a compositional multi-sentence Korean explanation from a [`ReasoningTree`].
    pub fn explain_tree(&self, tree: &ReasoningTree) -> ExplanationReport {
        CompositionalDecoder::explain_reasoning_tree(tree)
    }

    /// Generate a compositional multi-sentence explanation of the most recent reasoning tree (`/explain`).
    pub fn explain_last(&self) -> Option<ExplanationReport> {
        self.last_reasoning_tree
            .as_ref()
            .map(CompositionalDecoder::explain_reasoning_tree)
    }

    /// Merge all `consolidated` synapses and supporting lexicon from another domain-specialized
    /// [`GearCortex`] conflict-free while maintaining Ch24 stability.
    pub fn merge_cortex(&mut self, other: &Self) -> MergeReport {
        run_merge_cortex(self, other)
    }

    /// Approximate total heap + struct memory footprint in bytes.
    pub fn approx_memory_bytes(&self) -> usize {
        self.cortex
            .approx_memory_bytes()
            .saturating_add(self.lang.approx_memory_bytes())
    }

    /// Run one unified `sense -> 4-layer cortex -> act -> delayed reward` step on any
    /// [`SensoryMotorPort`] (Text CLI, Integer Calculator, or `flypet` 3D environment).
    pub fn interact_port(&mut self, port: &mut dyn SensoryMotorPort) -> Option<ActionOutcome> {
        let packet = port.sense()?;

        let command = match packet.channel {
            SensoryChannel::Text => {
                let text = packet.text.as_deref().unwrap_or("");
                let resp = self.process_text(text);
                MotorCommand {
                    kind: MotorKind::Utterance,
                    text: Some(resp.reply),
                    action_id: 0,
                    target_coord: Some(self.cortex.layer(LayerId::L2Concept).state.dominant_coord()),
                    confidence: self.cortex.pam.max(Gear16::HALF),
                }
            }
            SensoryChannel::ToolResult => {
                let expr = packet.text.clone().unwrap_or_default();
                let coord = TorusCoord::from_hash(packet.symbol_key);
                let torus = packet
                    .torus_hint
                    .unwrap_or_else(|| MultiEpgTorus::encode_coord(coord, Gear16::ONE));
                self.cortex
                    .step_closed_loop(&torus, packet.symbol_key, Some(packet.symbol_key), None);
                MotorCommand {
                    kind: MotorKind::ToolEval,
                    text: Some(expr),
                    action_id: 0,
                    target_coord: Some(coord),
                    confidence: Gear16::ONE,
                }
            }
            SensoryChannel::EmbodiedEnv => {
                let coord = TorusCoord::from_hash(packet.symbol_key);
                let torus = packet
                    .torus_hint
                    .unwrap_or_else(|| MultiEpgTorus::encode_coord(coord, Gear16::ONE));
                let tick = self
                    .cortex
                    .step_closed_loop(&torus, packet.symbol_key, Some(packet.symbol_key), None);
                // Select embodied goal slot (0..4) from winning L4 torus phase.
                let l4_coord = self.cortex.layer(LayerId::L4Goal).state.dominant_coord();
                let slot = l4_coord.phases[0] % 4;
                if packet.reward_pam.raw() > 0 || packet.penalty_ppl1.raw() > 0 {
                    self.cortex.apply_delayed_reward(
                        packet.reward_pam,
                        packet.penalty_ppl1,
                        Some(port.port_name()),
                    );
                }
                MotorCommand {
                    kind: MotorKind::EnvAction,
                    text: None,
                    action_id: slot,
                    target_coord: Some(l4_coord),
                    confidence: tick.pam.max(Gear16::QUARTER),
                }
            }
        };

        let outcome = port.act(&command);

        // Apply outcome feedback through the 64-step Eligibility Trace.
        if outcome.reward_pam.raw() > 0 || outcome.penalty_ppl1.raw() > 0 {
            self.cortex.apply_delayed_reward(
                outcome.reward_pam,
                outcome.penalty_ppl1,
                Some(port.port_name()),
            );
        }
        if let Some(next_obs) = &outcome.next_observation {
            let next_torus = next_obs.torus_hint.clone().unwrap_or_else(|| {
                MultiEpgTorus::encode_coord(TorusCoord::from_hash(next_obs.symbol_key), Gear16::ONE)
            });
            self.cortex.step_closed_loop(
                &next_torus,
                next_obs.symbol_key,
                Some(next_obs.symbol_key),
                None,
            );
        }

        Some(outcome)
    }

    /// Execute offline Sleep Replay, noise pruning, and long-term consolidation.
    pub fn sleep_consolidate(&mut self, cycles: u32) -> SleepReport {
        self.sleep_sessions = self.sleep_sessions.saturating_add(1);
        sleep_consolidate(&mut self.cortex, &mut self.lang, cycles)
    }

    /// Snapshot live telemetry across all 4 cortical layers and Ch24 invariants.
    pub fn stats(&self) -> CortexStats {
        self.cortex
            .stats(self.lang.vocab_size(), self.lang.approx_memory_bytes())
    }

    /// Serialize entire cognitive kernel state to JSON (`#[serde(default)]` compatible).
    pub fn to_json(&self) -> Result<String, serde_json::Error> {
        serde_json::to_string_pretty(self)
    }

    /// Deserialize cognitive kernel state from full or partial JSON (`#[serde(default)]`,
    /// backward-compatible with v0.1 6-prime/90-bin/16-trace snapshots).
    pub fn from_json(raw: &str) -> Result<Self, serde_json::Error> {
        let mut loaded: Self = serde_json::from_str(raw)?;
        loaded.cortex.synapses.rebuild_index();
        Ok(loaded)
    }
}
