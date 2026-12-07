//! `gear-cortex` v0.5 — Pure-Integer Gear16/Ch24 Unified Cognitive Kernel.
//!
//! Losslessly extends v0.1–v0.3 (12-prime 318-bin Multi-EPG torus, lossless Role-Filler
//! binding & syntax/expression trees, 4-layer backprop-free predictive coding cortex,
//! 128-step `EligibilityTrace`, L4 32-branch x depth-8 Verified Tree Rollout, `SymbolicMathPort`,
//! `PhysicsPort`, `CompositionalDecoder`, streaming corpus ingestion, Sleep Lemma consolidation,
//! and multi-cortex merge) with four integrated subcortical / hippocampal cognitive circuits:
//! - **Thalamus / TRN (`thalamus`)**: O(N) salience gating & Winner-Take-Top-K lateral inhibition.
//! - **Hippocampus CA3–CA1 (`hippocampus`)**: 12-prime Dentate Gyrus pattern separation + one-shot
//!   auto-associative recall + Sharp-Wave Ripple replay (0 catastrophic forgetting).
//! - **Cerebellum (`cerebellum`)**: 1-tick Forward-Model intuition compiler from verified proofs
//!   with Climbing Fiber Error (`PPL1`) automatic hallucination pruning.
//! - **Basal Ganglia (`basal_ganglia`)**: D1 Go / D2 No-Go meta-strategy arbiter with cumulative
//!   fatigue tracking and autonomous Sleep Replay triggering.

#![forbid(unsafe_code)]

pub mod basal_ganglia;
pub mod cerebellum;
pub mod cortex;
pub mod gear;
pub mod hippocampus;
pub mod ingest;
pub mod lang;
pub mod math_port;
pub mod physics_port;
pub mod reason;
pub mod sleep;
pub mod thalamus;
pub mod tool;

use crate::basal_ganglia::{
    compute_state_bucket, BasalGanglia, CognitiveStrategy, StrategyDecision,
};
use crate::cerebellum::{
    domain_tag_label, CerebellumCompiler, DOMAIN_BROCA, DOMAIN_LANG, DOMAIN_LOGIC, DOMAIN_MATH,
    DOMAIN_PHYSICS,
};
use crate::cortex::{
    CortexStats, LayerId, PredictiveCortex, ReasoningDomain, ReasoningStep, ReasoningTree,
};
use crate::gear::{Gear16, MultiEpgTorus, SplitMix64, TorusCoord};
use crate::hippocampus::HippocampusCa3;
use crate::ingest::{ingest_corpus_stream as run_ingest_corpus_stream, IngestReport};
use crate::lang::{CompositionalDecoder, ExplanationReport, LangResponse, LanguageChannel};
use crate::math_port::{
    parse_math_problem, parse_poly, solve_math_verified, MathProblem, MathProofResult,
};
use crate::physics_port::{
    eval_dim_expr, parse_physics_problem, solve_physics_verified, PhysicsProblem,
    PhysicsProofResult,
};
use crate::reason::{
    parse_verify_problem, solve_logic_chain, solve_maze_with_rollout, solve_sequence,
    solve_verified as run_solve_verified, GridMaze, LogicSolution, MazeSolution, SequenceSolution,
    VerifiedProblem, VerifiedSolution,
};
use crate::sleep::{
    merge_cortex as run_merge_cortex, sleep_consolidate_integrated, MergeReport, SleepReport,
};
use crate::thalamus::{CognitiveChannel, RoutingDecision, ThalamusRouter, THALAMUS_CHANNELS};
use crate::tool::{ActionOutcome, MotorCommand, MotorKind, SensoryChannel, SensoryMotorPort};
use serde::{Deserialize, Serialize};
use std::path::Path;

/// One recalled episodic trace returned from Hippocampus CA3 during a cognitive cycle.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RecallMatch {
    pub engram_id: u64,
    pub summary: String,
    pub similarity_q8: i32,
    pub verified: bool,
}

/// Full telemetry and verified output of one integrated [`GearCortex::cognitive_cycle`] run.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CognitiveCycleReport {
    pub input: String,
    pub input_coord: TorusCoord,
    pub domain_tag: u8,
    pub routing: RoutingDecision,
    pub hippocampus_recalls: Vec<RecallMatch>,
    pub encoded_engram_id: u64,
    pub cerebellum_matched: bool,
    pub cerebellum_similarity_q8: i32,
    pub cerebellum_confidence_q8: i32,
    pub cerebellum_compiled: bool,
    pub cerebellum_pruned: bool,
    pub strategy: StrategyDecision,
    pub answer: String,
    pub explanation: Option<String>,
    pub verified: bool,
    pub fast_path_hit: bool,
    pub pam_q8: i32,
    pub ppl1_q8: i32,
    pub sleep_triggered: Option<SleepReport>,
    pub all_ch24_stable: bool,
}

#[derive(Debug, Clone)]
enum CycleDispatch {
    Math(MathProblem),
    Physics(PhysicsProblem),
    Verify(VerifiedProblem),
    ExplainLast,
    Language,
}

/// Top-level unified cognitive kernel owning the 4-layer cortex, language channel,
/// Thalamus/TRN router, Hippocampus CA3 one-shot memory, Cerebellum intuition compiler,
/// Basal Ganglia Go/No-Go arbiter, and deterministic integer RNG.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct GearCortex {
    pub cortex: PredictiveCortex,
    pub lang: LanguageChannel,
    pub rng: SplitMix64,
    pub sleep_sessions: u32,
    /// Most recent verified/rejected reasoning tree stored for `/explain`.
    pub last_reasoning_tree: Option<ReasoningTree>,
    /// v0.5 Thalamus / TRN O(N) sparse gating hub.
    pub thalamus: ThalamusRouter,
    /// v0.5 Hippocampus CA3–CA1 one-shot auto-associative episodic memory.
    pub hippocampus_ca3: HippocampusCa3,
    /// v0.5 Cerebellum 1-tick Forward-Model intuition compiler.
    pub cerebellum: CerebellumCompiler,
    /// v0.5 Basal Ganglia D1 Go / D2 No-Go meta-strategy arbiter.
    pub basal_ganglia: BasalGanglia,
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
            thalamus: ThalamusRouter::new(),
            hippocampus_ca3: HippocampusCa3::default(),
            cerebellum: CerebellumCompiler::new(),
            basal_ganglia: BasalGanglia::new(),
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
            .saturating_add(self.thalamus.approx_memory_bytes())
            .saturating_add(self.hippocampus_ca3.approx_memory_bytes())
            .saturating_add(self.cerebellum.approx_memory_bytes())
            .saturating_add(self.basal_ganglia.approx_memory_bytes())
    }

    /// Execute one unified v0.5 cognitive loop integrating all four subcortical/hippocampal circuits:
    /// 1. **Thalamus / TRN** sparse salience routing across 6 cognitive channels.
    /// 2. **Hippocampus CA3** one-shot auto-associative pattern completion recall.
    /// 3. **Cerebellum** 1-tick compiled intuition lookup.
    /// 4. **Basal Ganglia** D1 Go / D2 No-Go strategy arbitration (`FastCerebellum` vs
    ///    `RecallHippocampus` vs `DeepL4Rollout` vs `BrocaSpeak` vs `TriggerSleep`).
    /// 5. Execution of the chosen pathway with cross-verification & Climbing Fiber feedback.
    /// 6. Automatic Cerebellum macro compilation + verified Hippocampus CA3 encoding on pass.
    pub fn cognitive_cycle(&mut self, input: &str) -> CognitiveCycleReport {
        let trimmed = input.trim();
        let canonical = trimmed.split_whitespace().collect::<Vec<_>>().join(" ");
        let dispatch = classify_cycle_input(&canonical);
        let domain_tag = dispatch_domain_tag(&dispatch);
        let token_coords = extract_token_coords(&canonical);
        let input_coord = compute_cycle_coord(&canonical, &dispatch, &token_coords);

        // Estimate 6-channel prediction errors & novelty without mutating long-term weights.
        let lang_err_q8 = self.lang.evaluate_text_error_q8(&self.cortex, &canonical);
        let recalls_raw = self
            .hippocampus_ca3
            .recall_multi_cue(&input_coord, &token_coords, 3);
        let top_recall_sim_q8 = recalls_raw.first().map(|(_, s)| *s).unwrap_or(0);
        let hippocampus_recalls: Vec<RecallMatch> = recalls_raw
            .iter()
            .map(|(e, sim)| RecallMatch {
                engram_id: e.id,
                summary: e.payload_summary.clone(),
                similarity_q8: *sim,
                verified: e.verified,
            })
            .collect();

        // Check Cerebellum 1-tick fast intuition candidate.
        let cereb_lookup = self
            .cerebellum
            .predict_fast_with_index(&input_coord, domain_tag)
            .map(|(idx, m, sim)| (idx, m.compiled_action.clone(), m.confidence_q8, sim));
        let (cerebellum_matched, cerebellum_confidence_q8, cerebellum_similarity_q8) =
            match &cereb_lookup {
                Some((_, _, conf, sim)) => (true, *conf, *sim),
                None => (false, 0, 0),
            };

        let novelty_q8 = (256 - top_recall_sim_q8).clamp(0, 512);
        let mut pred_errors_q8 = [0i32; THALAMUS_CHANNELS];
        pred_errors_q8[CognitiveChannel::LangWernicke.index()] = lang_err_q8.clamp(32, 512);
        pred_errors_q8[CognitiveChannel::Math.index()] = match dispatch {
            CycleDispatch::Math(_) => 448,
            CycleDispatch::Verify(VerifiedProblem::Equation { .. } | VerifiedProblem::Expression { .. }) => 384,
            _ => 32,
        };
        pred_errors_q8[CognitiveChannel::Physics.index()] = match dispatch {
            CycleDispatch::Physics(_) => 464,
            _ => 32,
        };
        pred_errors_q8[CognitiveChannel::Broca.index()] = match dispatch {
            CycleDispatch::ExplainLast => 360,
            CycleDispatch::Language => 192,
            _ => 128,
        };
        pred_errors_q8[CognitiveChannel::Hippocampus.index()] =
            (novelty_q8 / 2 + top_recall_sim_q8 / 2).clamp(64, 448);
        pred_errors_q8[CognitiveChannel::L4Rollout.index()] = match dispatch {
            CycleDispatch::Math(_) | CycleDispatch::Physics(_) | CycleDispatch::Verify(_) => {
                if cerebellum_matched {
                    128
                } else {
                    448
                }
            }
            CycleDispatch::ExplainLast => 96,
            CycleDispatch::Language => (lang_err_q8 / 2).clamp(48, 224),
        };

        // 1. Thalamus / TRN sparse salience gating.
        let routing = self
            .thalamus
            .route_signal(&input_coord, pred_errors_q8, novelty_q8);

        // 2 & 3. Aggregate epistemic error and hippocampal pull for Basal Ganglia arbitration.
        let epistemic_error_q8 = match dispatch {
            CycleDispatch::Math(_) | CycleDispatch::Physics(_) | CycleDispatch::Verify(_) => {
                if cerebellum_matched {
                    144
                } else {
                    416
                }
            }
            CycleDispatch::ExplainLast => 64,
            CycleDispatch::Language => (lang_err_q8 / 2).clamp(48, 256),
        };
        let hippocampus_load_q8 = match dispatch {
            CycleDispatch::Language => {
                // Strong CA3 match pulls Basal Ganglia toward Hippocampal Recall on language cues.
                let recall_pull = if top_recall_sim_q8 >= 192 {
                    top_recall_sim_q8 + 112
                } else {
                    top_recall_sim_q8 / 2
                };
                recall_pull
                    .max(self.hippocampus_ca3.load_q8())
                    .clamp(0, 512)
            }
            _ => self.hippocampus_ca3.load_q8(),
        };

        // 4. Basal Ganglia D1 Go / D2 No-Go strategy selection.
        let state_bucket =
            compute_state_bucket(epistemic_error_q8, hippocampus_load_q8, cerebellum_confidence_q8);
        let strategy = self.basal_ganglia.select_strategy(
            state_bucket,
            cerebellum_confidence_q8,
            hippocampus_load_q8,
            epistemic_error_q8,
        );

        // 5. Execute chosen strategy.
        let answer;
        let mut explanation: Option<String> = None;
        let verified;
        let mut fast_path_hit = false;
        let mut cerebellum_compiled = false;
        let mut cerebellum_pruned = false;
        let mut pam_q8 = 0i32;
        let mut ppl1_q8 = 0i32;
        let mut sleep_triggered: Option<SleepReport> = None;
        let summary_for_ca3;

        match strategy.selected {
            CognitiveStrategy::FastCerebellum => {
                if let Some((idx, compiled_action, _, _)) = cereb_lookup {
                    self.cerebellum.record_hit(idx);
                    answer = compiled_action.clone();
                    verified = true;
                    fast_path_hit = true;
                    pam_q8 = 224;
                    summary_for_ca3 = format!(
                        "[{}] {canonical} => {compiled_action}",
                        domain_tag_label(domain_tag)
                    );
                } else {
                    // Strategy fired FastCerebellum without a macro -> apply PPL1 & fall back safely.
                    ppl1_q8 = 160;
                    let fallback = self.execute_deep_l4(&dispatch, &canonical);
                    answer = fallback.answer;
                    explanation = fallback.explanation;
                    verified = fallback.verified;
                    summary_for_ca3 = fallback.summary;
                }
            }
            CognitiveStrategy::RecallHippocampus => {
                if let Some(hit) = hippocampus_recalls.first() {
                    answer = format!(
                        "[해마 CA3 회상 | 유사도={}/256] {}",
                        hit.similarity_q8, hit.summary
                    );
                    verified = hit.verified || hit.similarity_q8 >= 180;
                    pam_q8 = if verified { 208 } else { 128 };
                    summary_for_ca3 = hit.summary.clone();
                } else {
                    let resp = self.process_text(&canonical);
                    answer = resp.reply;
                    verified = !resp.babbled;
                    pam_q8 = if verified { 144 } else { 64 };
                    ppl1_q8 = if verified { 0 } else { 96 };
                    summary_for_ca3 = format!("[Lang] {canonical}");
                }
            }
            CognitiveStrategy::DeepL4Rollout => {
                let res = self.execute_deep_l4(&dispatch, &canonical);
                answer = res.answer;
                explanation = res.explanation;
                verified = res.verified;
                summary_for_ca3 = res.summary.clone();

                if verified {
                    pam_q8 = 256;
                    // Auto-compile verified reasoning result into 1-tick Cerebellum macro.
                    if matches!(
                        dispatch,
                        CycleDispatch::Math(_) | CycleDispatch::Physics(_) | CycleDispatch::Verify(_)
                    ) {
                        self.cerebellum.compile_from_verified(
                            &input_coord,
                            domain_tag,
                            answer.clone(),
                            pam_q8,
                        );
                        cerebellum_compiled = true;
                    }
                } else {
                    ppl1_q8 = 256;
                    // If a stale Cerebellum macro had matched this now-rejected problem, prune via Climbing Fiber!
                    if let Some((idx, _, _, _)) = cereb_lookup {
                        cerebellum_pruned = self.cerebellum.climbing_fiber_error(idx, ppl1_q8);
                    }
                }
            }
            CognitiveStrategy::BrocaSpeak => {
                if matches!(dispatch, CycleDispatch::ExplainLast) {
                    if let Some(exp) = self.explain_last() {
                        answer = exp.paragraph.clone();
                        explanation = Some(exp.paragraph);
                        verified = true;
                        pam_q8 = 192;
                        summary_for_ca3 = format!("[Broca] {answer}");
                    } else {
                        answer = "설명할 직전 추론 트리가 없습니다.".to_string();
                        verified = false;
                        ppl1_q8 = 96;
                        summary_for_ca3 = format!("[Broca] {canonical}");
                    }
                } else {
                    let resp = self.process_text(&canonical);
                    answer = resp.reply;
                    verified = !resp.babbled;
                    pam_q8 = if verified { 176 } else { 96 };
                    ppl1_q8 = if verified { 0 } else { 64 };
                    summary_for_ca3 = format!("[Lang] {canonical}");
                }
            }
            CognitiveStrategy::TriggerSleep => {
                let sleep_rep = self.sleep_consolidate(16);
                sleep_triggered = Some(sleep_rep);
                // After restorative sleep, resolve the incoming query cleanly.
                let res = self.execute_deep_l4(&dispatch, &canonical);
                answer = res.answer;
                explanation = res.explanation;
                verified = res.verified;
                pam_q8 = if verified { 224 } else { 128 };
                ppl1_q8 = if verified { 0 } else { 128 };
                summary_for_ca3 = res.summary;
                if verified
                    && matches!(
                        dispatch,
                        CycleDispatch::Math(_) | CycleDispatch::Physics(_) | CycleDispatch::Verify(_)
                    )
                {
                    self.cerebellum.compile_from_verified(
                        &input_coord,
                        domain_tag,
                        answer.clone(),
                        pam_q8,
                    );
                    cerebellum_compiled = true;
                }
            }
        }

        // 6. Encode episode into Hippocampus CA3 (one-shot, zero cortical overwrite; avoid duplicating
        //    an already-recalled trace on pure RecallHippocampus hits).
        let salience_q8 = (pam_q8.max(ppl1_q8) + novelty_q8 / 2).clamp(64, 1024);
        let encoded_engram_id = if strategy.selected == CognitiveStrategy::RecallHippocampus
            && !hippocampus_recalls.is_empty()
        {
            hippocampus_recalls[0].engram_id
        } else {
            let engram_summary = if summary_for_ca3.is_empty() {
                canonical.clone()
            } else {
                summary_for_ca3
            };
            self.hippocampus_ca3.encode_oneshot_with_cues(
                &input_coord,
                &token_coords,
                engram_summary,
                salience_q8,
                verified,
                self.cortex.tick,
            )
        };

        // 7. Simultaneous neuromodulatory feedback across Thalamus, Basal Ganglia, and 128-step Trace.
        self.thalamus
            .update_gain_from_feedback(routing.primary_channel.index(), pam_q8, ppl1_q8);
        self.basal_ganglia
            .reinforce_decision(state_bucket, strategy.selected, pam_q8, ppl1_q8);
        if self.cortex.trace.len > 0 && (pam_q8 > 0 || ppl1_q8 > 0) {
            self.cortex.apply_delayed_reward(
                Gear16::from_raw(pam_q8.min(i16::MAX as i32) as i16),
                Gear16::from_raw(ppl1_q8.min(i16::MAX as i32) as i16),
                Some("cognitive_cycle"),
            );
        }

        let all_ch24_stable = self.cortex.layers.iter().all(|l| l.state.verify_ch24_invariants().stable)
            && self.cortex.divergence_count == 0
            && routing.ch24_stable
            && self.thalamus.verify_ch24()
            && self.hippocampus_ca3.verify_ch24()
            && self.cerebellum.verify_ch24()
            && self.basal_ganglia.verify_ch24();

        CognitiveCycleReport {
            input: canonical,
            input_coord,
            domain_tag,
            routing,
            hippocampus_recalls,
            encoded_engram_id,
            cerebellum_matched,
            cerebellum_similarity_q8,
            cerebellum_confidence_q8,
            cerebellum_compiled,
            cerebellum_pruned,
            strategy,
            answer,
            explanation,
            verified,
            fast_path_hit,
            pam_q8,
            ppl1_q8,
            sleep_triggered,
            all_ch24_stable,
        }
    }

    fn execute_deep_l4(&mut self, dispatch: &CycleDispatch, canonical: &str) -> DeepL4Outcome {
        match dispatch {
            CycleDispatch::Math(prob) => {
                let res = self.solve_math(prob);
                let exp = self.explain_tree(&res.reasoning_tree).paragraph;
                let ans = res
                    .answer
                    .clone()
                    .unwrap_or_else(|| format!("검증 기각: {}", res.reasoning_tree.conclusion));
                DeepL4Outcome {
                    summary: format!("[Math] {canonical} => {ans}"),
                    answer: ans,
                    explanation: Some(exp),
                    verified: res.verified,
                }
            }
            CycleDispatch::Physics(prob) => {
                let res = self.solve_physics(prob);
                let exp = self.explain_tree(&res.reasoning_tree).paragraph;
                let ans = res
                    .answer
                    .clone()
                    .unwrap_or_else(|| format!("법칙 위반 기각: {}", res.reasoning_tree.conclusion));
                DeepL4Outcome {
                    summary: format!("[Physics] {canonical} => {ans}"),
                    answer: ans,
                    explanation: Some(exp),
                    verified: res.verified,
                }
            }
            CycleDispatch::Verify(prob) => {
                let sol = self.solve_verified(prob);
                let exp = self.explain_last().map(|e| e.paragraph);
                let ans = sol
                    .answer
                    .clone()
                    .unwrap_or_else(|| format!("검증 실패: {}", sol.verifier_feedback));
                DeepL4Outcome {
                    summary: format!("[Logic] {canonical} => {ans}"),
                    answer: ans,
                    explanation: exp,
                    verified: sol.verified,
                }
            }
            CycleDispatch::ExplainLast => {
                if let Some(exp) = self.explain_last() {
                    DeepL4Outcome {
                        summary: format!("[Broca] {}", exp.paragraph),
                        answer: exp.paragraph.clone(),
                        explanation: Some(exp.paragraph),
                        verified: true,
                    }
                } else {
                    DeepL4Outcome {
                        summary: format!("[Broca] {canonical}"),
                        answer: "설명할 직전 추론 트리가 없습니다.".to_string(),
                        explanation: None,
                        verified: false,
                    }
                }
            }
            CycleDispatch::Language => {
                let resp = self.process_text(canonical);
                DeepL4Outcome {
                    summary: format!("[Lang] {canonical}"),
                    answer: resp.reply,
                    explanation: None,
                    verified: !resp.babbled,
                }
            }
        }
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

    /// Execute offline Sleep Replay, noise pruning, CA3 Sharp-Wave Ripple transfer,
    /// Cerebellum macro promotion, Basal Ganglia fatigue reset, and long-term consolidation.
    pub fn sleep_consolidate(&mut self, cycles: u32) -> SleepReport {
        self.sleep_sessions = self.sleep_sessions.saturating_add(1);
        sleep_consolidate_integrated(
            &mut self.cortex,
            &mut self.lang,
            &mut self.hippocampus_ca3,
            &mut self.cerebellum,
            &mut self.basal_ganglia,
            cycles,
        )
    }

    /// Snapshot live telemetry across all 4 cortical layers and Ch24 invariants.
    pub fn stats(&self) -> CortexStats {
        let extra_mem = self
            .lang
            .approx_memory_bytes()
            .saturating_add(self.thalamus.approx_memory_bytes())
            .saturating_add(self.hippocampus_ca3.approx_memory_bytes())
            .saturating_add(self.cerebellum.approx_memory_bytes())
            .saturating_add(self.basal_ganglia.approx_memory_bytes());
        let mut s = self.cortex.stats(self.lang.vocab_size(), extra_mem);
        s.all_ch24_stable = s.all_ch24_stable
            && self.thalamus.verify_ch24()
            && self.hippocampus_ca3.verify_ch24()
            && self.cerebellum.verify_ch24()
            && self.basal_ganglia.verify_ch24();
        s
    }

    /// Serialize entire cognitive kernel state to JSON (`#[serde(default)]` compatible).
    pub fn to_json(&self) -> Result<String, serde_json::Error> {
        serde_json::to_string_pretty(self)
    }

    /// Deserialize cognitive kernel state from full or partial JSON (`#[serde(default)]`,
    /// backward-compatible with v0.1–v0.4 snapshots).
    pub fn from_json(raw: &str) -> Result<Self, serde_json::Error> {
        let mut loaded: Self = serde_json::from_str(raw)?;
        loaded.cortex.synapses.rebuild_index();
        loaded.thalamus.clamp_ch24();
        loaded.basal_ganglia.clamp_ch24();
        Ok(loaded)
    }
}

struct DeepL4Outcome {
    answer: String,
    explanation: Option<String>,
    summary: String,
    verified: bool,
}

fn classify_cycle_input(canonical: &str) -> CycleDispatch {
    let trimmed = canonical.trim();
    if trimmed.is_empty() {
        return CycleDispatch::Language;
    }
    if matches!(trimmed, "설명" | "설명해" | "설명해줘" | "/explain" | "explain") {
        return CycleDispatch::ExplainLast;
    }

    // 1. Explicit Physics prefixes.
    for prefix in [
        "collision",
        "COLLISION",
        "충돌",
        "oscillator",
        "OSCILLATOR",
        "진동자",
        "DIM:",
        "dim:",
    ] {
        if trimmed.starts_with(prefix) {
            if let Ok(p) = parse_physics_problem(trimmed) {
                return CycleDispatch::Physics(p);
            }
        }
    }

    // 2. Explicit Math prefixes / modular arithmetic.
    for prefix in [
        "diff ", "DIFF ", "미분 ", "prove ", "step ", "STEP ", "증명 ", "prime ", "PRIME ",
        "소수 ", "inv ", "INV ", "역원 ",
    ] {
        if trimmed.starts_with(prefix) {
            if let Ok(m) = parse_math_problem(trimmed) {
                return CycleDispatch::Math(m);
            }
        }
    }
    if trimmed.contains(" mod ") {
        if let Ok(m) = parse_math_problem(trimmed) {
            return CycleDispatch::Math(m);
        }
    }

    // 3. Explicit Verify / Logic / Sequence / Maze prefixes.
    if trimmed.eq_ignore_ascii_case("maze")
        || trimmed.starts_with("seq:")
        || trimmed.starts_with("SEQ:")
        || trimmed.starts_with("logic:")
        || trimmed.starts_with("LOGIC:")
    {
        if let Ok(v) = parse_verify_problem(trimmed) {
            return CycleDispatch::Verify(v);
        }
    }

    // 4. Equations (`lhs == rhs` or `lhs = rhs`): disambiguate univariate polynomial Math vs SI Physics!
    if let Some((lhs, rhs)) = trimmed
        .split_once("==")
        .or_else(|| trimmed.split_once('='))
    {
        let lhs_t = lhs.trim();
        let rhs_t = rhs.trim();
        if !lhs_t.is_empty() && !rhs_t.is_empty() {
            if parse_poly(lhs_t).is_ok() && parse_poly(rhs_t).is_ok() {
                if let Ok(m) = parse_math_problem(trimmed) {
                    return CycleDispatch::Math(m);
                }
            }
            if eval_dim_expr(lhs_t).is_ok() && eval_dim_expr(rhs_t).is_ok() {
                if let Ok(p) = parse_physics_problem(trimmed) {
                    return CycleDispatch::Physics(p);
                }
            }
        }
    }

    // 5. Pure arithmetic expressions (e.g. `(12 + 8) * 3`).
    let has_digit = trimmed.chars().any(|c| c.is_ascii_digit());
    let has_op = trimmed
        .chars()
        .any(|c| matches!(c, '+' | '-' | '*' | '/'));
    if has_digit && has_op {
        if let Ok(v) = parse_verify_problem(trimmed) {
            return CycleDispatch::Verify(v);
        }
    }

    CycleDispatch::Language
}

fn dispatch_domain_tag(dispatch: &CycleDispatch) -> u8 {
    match dispatch {
        CycleDispatch::Math(_) => DOMAIN_MATH,
        CycleDispatch::Physics(_) => DOMAIN_PHYSICS,
        CycleDispatch::Verify(VerifiedProblem::Equation { .. } | VerifiedProblem::Expression { .. }) => {
            DOMAIN_MATH
        }
        CycleDispatch::Verify(_) => DOMAIN_LOGIC,
        CycleDispatch::ExplainLast => DOMAIN_BROCA,
        CycleDispatch::Language => DOMAIN_LANG,
    }
}

fn extract_token_coords(canonical: &str) -> Vec<TorusCoord> {
    let mut out = Vec::new();
    for tok in canonical
        .split(|c: char| {
            c.is_whitespace() || matches!(c, ',' | '.' | '!' | '?' | ':' | ';' | '(' | ')' | '"')
        })
        .filter(|s| {
            !s.is_empty()
                && s.chars().any(|c| c.is_alphanumeric())
                && !matches!(*s, "==" | "=" | "+" | "-" | "*" | "/" | "->" | "=>")
        })
        .take(6)
    {
        out.push(TorusCoord::from_symbol(tok));
    }
    out
}

fn compute_cycle_coord(
    canonical: &str,
    dispatch: &CycleDispatch,
    token_coords: &[TorusCoord],
) -> TorusCoord {
    match dispatch {
        CycleDispatch::Language if token_coords.len() >= 2 => {
            let tori: Vec<MultiEpgTorus> = token_coords
                .iter()
                .map(|c| MultiEpgTorus::encode_coord(*c, Gear16::ONE))
                .collect();
            MultiEpgTorus::bundle(&tori).dominant_coord()
        }
        _ => TorusCoord::from_symbol(canonical),
    }
}
