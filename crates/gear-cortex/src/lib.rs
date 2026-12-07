//! `gear-cortex` v0.6 — Pure-Integer Gear16/Ch24 Unified Cognitive Kernel.
//!
//! Losslessly extends v0.1–v0.5 (12-prime 318-bin Multi-EPG torus, lossless Role-Filler
//! binding & syntax/expression trees, 4-layer predictive coding cortex, 128-step
//! `EligibilityTrace`, L4 32-branch x depth-8 Verified Tree Rollout, `SymbolicMathPort`,
//! `PhysicsPort`, `CompositionalDecoder`, `ThalamusRouter`, `HippocampusCa3`,
//! `CerebellumCompiler`, and `BasalGanglia`) with v0.6 modules:
//! - **Emergent Broca Area (`broca`)**: zero-template motor-syntax serialization, Arcuate
//!   Fasciculus self-listening (`PAM`/`PPL1`), and 2-cortex referential communication games.
//! - **PhD Algebraic Topology / LinAlg / Groebner Port (`advanced_math`)**: exact integer SNF,
//!   chain-complex homology (`d^2 == 0`, Betti numbers, torsion), rational determinant/nullspace/
//!   characteristic polynomial, and bounded Buchberger Groebner bases over `Q[x, y, z]`.
//! - **PhD Theoretical Physics Port (`advanced_physics`)**: symbolic Lagrangian Euler-Lagrange
//!   derivation + Noether cyclic momentum conservation + Einstein tensor index/symmetry guard.
//! - **Autonomous Conjecture Engine & Lean 4 Bridge (`prover_port`)**: live Lean 4 type-checker
//!   bridge (with `BuiltinExact` offline fallback) promoting verified discoveries directly into
//!   permanent lemmas, `CerebellumCompiler`, and verified `HippocampusCa3`.

#![forbid(unsafe_code)]

pub mod advanced_math;
pub mod advanced_physics;
pub mod basal_ganglia;
pub mod broca;
pub mod cerebellum;
pub mod cortex;
pub mod gear;
pub mod hippocampus;
pub mod ingest;
pub mod lang;
pub mod math_port;
pub mod pet_brain;
pub mod physics_port;
pub mod prover_port;
pub mod reason;
pub mod sleep;
pub mod thalamus;
pub mod tokenizer;
pub mod tool;

use crate::advanced_math::{solve_advanced_math_str, AdvancedMathOutcome};
use crate::advanced_physics::{solve_advanced_physics_str, AdvancedPhysicsOutcome};
use crate::basal_ganglia::{
    compute_state_bucket, BasalGanglia, CognitiveStrategy, StrategyDecision,
};
use crate::broca::{
    babble_train as run_babble_train, babble_train_for_lang as run_babble_train_for_lang,
    ensure_korean_grounding, ground_korean_syntax as run_ground_korean_syntax,
    run_referential_game as execute_referential_game, speak_in_lang as run_speak_in_lang,
    talk_in_lang as run_talk_in_lang, talk_with_broca,
    translate_via_torus as run_translate_via_torus, wernicke_encode_words, BabbleTrainReport,
    BrocaArea, GroundSyntaxReport, ReferentialReport, SelfListenOutcome, TalkReport,
    BROCA_DEFAULT_MAX_LEN,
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
use crate::ingest::{
    distill_snapshot as run_distill_snapshot,
    export_distilled_snapshot_file as run_export_distilled_snapshot_file,
    ingest_corpus_file as run_ingest_corpus_file,
    ingest_corpus_stream as run_ingest_corpus_stream,
    ingest_dialogue_pairs_file as run_ingest_dialogue_pairs_file,
    ingest_dialogue_pairs_slice as run_ingest_dialogue_pairs_slice,
    ingest_parallel_file as run_ingest_parallel_file, CorpusFileIngestReport,
    DialogueIngestReport, DistillReport, IngestReport, ParallelIngestReport,
};
use crate::lang::{
    CompositionalDecoder, ExplanationReport, LangResponse, LanguageChannel, ParallelPairReport,
};
use crate::tokenizer::LangTag;
use crate::math_port::{
    parse_math_problem, parse_poly, solve_math_verified, MathProblem, MathProofResult,
};
use crate::physics_port::{
    eval_dim_expr, parse_physics_problem, solve_physics_verified, PhysicsProblem,
    PhysicsProofResult,
};
use crate::prover_port::{sleep_conjecture_step, ConjectureReport, Lean4ProverPort};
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
    pub broca_utterance: Option<String>,
    pub broca_fidelity_q8: Option<i32>,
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
    AdvancedMath(String),
    AdvancedPhysics(String),
    FormalProver(String),
    Verify(VerifiedProblem),
    BrocaSpeak,
    ExplainLast,
    Language,
}

/// Top-level unified cognitive kernel owning the 4-layer cortex, language channel,
/// Thalamus/TRN router, Hippocampus CA3 one-shot memory, Cerebellum intuition compiler,
/// Basal Ganglia Go/No-Go arbiter, emergent Broca Area, and deterministic integer RNG.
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
    /// v0.6 Emergent Broca motor-speech serialization area with Arcuate self-listening.
    pub broca: BrocaArea,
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
            broca: BrocaArea::new(),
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
            .saturating_add(self.broca.approx_memory_bytes())
    }

    /// Ground Wernicke's Korean syntax transitions (50-sentence science/math/everyday corpus)
    /// + Hippocampus CA3 declarative engrams + automatic Sleep Consolidation (`/ground`).
    pub fn ground_korean_syntax(&mut self) -> GroundSyntaxReport {
        run_ground_korean_syntax(self)
    }

    /// Conversational Broca Closed Loop (`/talk <문장>`):
    /// `cognitive_cycle` -> 2-tier Broca utterance -> Dual-Reward self-listening -> 1x Self-Repair.
    pub fn talk(&mut self, user_input: &str) -> TalkReport {
        talk_with_broca(self, user_input)
    }

    /// v0.8 Bilingual conversational Broca loop (`/talk-ko` / `/talk-en`).
    pub fn talk_in_lang(&mut self, user_input: &str, target_lang: LangTag) -> TalkReport {
        run_talk_in_lang(self, user_input, target_lang)
    }

    /// v0.8 Cross-lingual 12-prime torus translation via bilingual Broca (`/translate <ko|en> <문장>`).
    pub fn translate_via_torus(&mut self, input: &str, target_lang: LangTag) -> TalkReport {
        run_translate_via_torus(self, input, target_lang)
    }

    /// v0.8 Emit speech directly from a 12-prime coordinate `target` in `lang` (`Ko` or `En`).
    pub fn speak_in_lang(&mut self, target: &TorusCoord, lang: LangTag) -> SelfListenOutcome {
        run_speak_in_lang(self, target, lang)
    }

    /// v0.8 Align a single Korean–English parallel sentence pair on the shared 12-prime torus.
    pub fn ingest_parallel_pair(&mut self, ko: &str, en: &str) -> ParallelPairReport {
        let rep = self.lang.ingest_parallel_pair(&mut self.cortex, ko, en);
        if rep.ko_tokens > 0 && rep.en_tokens > 0 {
            let ko_toks = self.lang.tokenizer.tokenize_readonly(ko, Some(LangTag::Ko));
            let en_toks = self.lang.tokenizer.tokenize_readonly(en, Some(LangTag::En));
            let mut cue_coords = Vec::new();
            for t in ko_toks
                .tokens
                .iter()
                .chain(en_toks.tokens.iter())
                .filter(|t| !crate::tokenizer::BilingualTokenizer::is_function_word(t))
                .take(8)
            {
                let h = LanguageChannel::token_hash(t);
                if let Some(entry) = self.lang.lexicon.get(&h) {
                    cue_coords.push(entry.coord);
                }
            }
            self.cortex.tick = self.cortex.tick.saturating_add(1);
            self.hippocampus_ca3.encode_oneshot_with_cues(
                &rep.anchor_coord,
                &cue_coords,
                format!("[Parallel] {ko} ||| {en}"),
                208,
                true,
                self.cortex.tick,
            );
        }
        rep
    }

    /// v0.8 Stream a `ko<TAB>en` parallel TSV/TXT file with periodic automatic Sleep Consolidation.
    pub fn ingest_parallel_file(
        &mut self,
        path: impl AsRef<Path>,
        max_lines: Option<usize>,
    ) -> Result<ParallelIngestReport, String> {
        run_ingest_parallel_file(self, path.as_ref(), max_lines)
    }

    /// v0.8 Stream a large monolingual (`Ko` or `En`) sentence corpus file with periodic Sleep Consolidation.
    pub fn ingest_corpus_file(
        &mut self,
        path: impl AsRef<Path>,
        lang: LangTag,
        max_lines: Option<usize>,
    ) -> Result<CorpusFileIngestReport, String> {
        run_ingest_corpus_file(self, path.as_ref(), lang, max_lines)
    }

    /// Stream a tab-separated colloquial dialogue file (`Q<TAB>A`) in `lang` (`Ko` or `En`),
    /// learning colloquial Wernicke transitions, L3 Q->A associative synapses, and salient CA3
    /// `[Dialogue]` engrams with automatic lightweight Sleep Consolidation every 1,000 pairs.
    pub fn ingest_dialogue_pairs_file(
        &mut self,
        path: impl AsRef<Path>,
        lang: LangTag,
        max_lines: Option<usize>,
    ) -> Result<DialogueIngestReport, String> {
        run_ingest_dialogue_pairs_file(self, path.as_ref(), lang, max_lines)
    }

    /// In-memory colloquial `(Q, A)` dialogue turn ingestion helper.
    pub fn ingest_dialogue_pairs_slice(
        &mut self,
        pairs: &[(&str, &str)],
        lang: LangTag,
    ) -> DialogueIngestReport {
        run_ingest_dialogue_pairs_slice(self, pairs, lang)
    }

    /// Compress and distill this trained kernel into a compact, Ch24-stable snapshot retaining
    /// top high-frequency colloquial vocabulary, Wernicke transitions, L2/L3/Broca synapses, and
    /// concise CA3 dialogue engrams.
    pub fn distill_snapshot(&self, max_vocab: usize, max_synapses: usize) -> (Self, DistillReport) {
        run_distill_snapshot(self, max_vocab, max_synapses)
    }

    /// Distill this trained kernel and write its compact JSON snapshot directly to `path`.
    pub fn export_distilled_snapshot_file(
        &self,
        path: impl AsRef<Path>,
        max_vocab: usize,
        max_synapses: usize,
    ) -> Result<DistillReport, String> {
        run_export_distilled_snapshot_file(self, path.as_ref(), max_vocab, max_synapses)
    }

    /// Serialize entire cognitive kernel state to compact JSON (zero whitespace overhead).
    pub fn to_compact_json(&self) -> Result<String, serde_json::Error> {
        serde_json::to_string(self)
    }

    /// Train the emergent Broca area via Arcuate Fasciculus self-listening babbling (`/babble`).
    pub fn babble_train(&mut self, rounds: u32) -> BabbleTrainReport {
        run_babble_train(self, rounds)
    }

    /// v0.8 Language-specific Dual-Reward self-listening babbling (`Ko` or `En`).
    pub fn babble_train_for_lang(&mut self, rounds: u32, lang: LangTag) -> BabbleTrainReport {
        run_babble_train_for_lang(self, rounds, lang)
    }

    /// Run a 2-cortex referential communication game between `self` (Speaker) and `listener` (`/referential`).
    pub fn run_referential_game(&mut self, listener: &mut Self, rounds: u32) -> ReferentialReport {
        execute_referential_game(self, listener, rounds)
    }

    /// Verbalize the active L4 cortical thought (or latest verified theorem) via emergent Broca
    /// serialization + Dual-Reward Arcuate Fasciculus self-listening, feeding `PAM`/`PPL1` back to
    /// `Thalamus` (`Broca` channel) and `BasalGanglia` (`BrocaSpeak`).
    pub fn speak_thought(&mut self) -> SelfListenOutcome {
        let targets = ensure_korean_grounding(self);
        let l4_torus = self.cortex.layer(LayerId::L4Goal).state.clone();
        let target_torus = if let Some(lemma) = self.cortex.lemmas.last() {
            let words: Vec<&str> = lemma
                .conclusion
                .split(|c: char| c.is_whitespace() || matches!(c, ',' | '.' | '(' | ')' | '[' | ']'))
                .filter(|s| !s.is_empty())
                .take(6)
                .collect();
            if !words.is_empty() {
                wernicke_encode_words(&words)
            } else if l4_torus.energy_sq() > 0 {
                l4_torus
            } else {
                targets[0].2.combined_torus.clone()
            }
        } else if l4_torus.energy_sq() > 0 {
            l4_torus
        } else {
            targets[0].2.combined_torus.clone()
        };

        let target_coord = target_torus.dominant_coord();
        self.cortex.tick = self.cortex.tick.saturating_add(1);
        let tick = self.cortex.tick;
        let utt = self.broca.emit_sequence_with_torus(
            &target_coord,
            &target_torus,
            &self.lang,
            Some(&self.cortex.synapses),
            &mut self.rng,
            &mut self.cortex.trace,
            tick,
            16,
            BROCA_DEFAULT_MAX_LEN,
        );
        let outcome =
            self.broca
                .self_listen_step(&target_torus, utt, &self.lang, &mut self.cortex);

        self.thalamus.update_gain_from_feedback(
            CognitiveChannel::Broca.index(),
            outcome.pam_q8,
            outcome.ppl1_q8,
        );
        let bucket = compute_state_bucket(32, self.hippocampus_ca3.load_q8(), 0);
        self.basal_ganglia.reinforce_decision(
            bucket,
            CognitiveStrategy::BrocaSpeak,
            outcome.pam_q8,
            outcome.ppl1_q8,
        );
        outcome
    }

    /// Evaluate PhD-level algebraic topology (`HOMOLOGY:`/`SNF:`), exact rational linear algebra
    /// (`LINALG:`), or multivariate Groebner bases (`GROEBNER:`) via `AdvancedMathPort`.
    pub fn solve_advanced_math(&mut self, input: &str) -> Result<AdvancedMathOutcome, String> {
        let res = solve_advanced_math_str(input)?;
        let cue = TorusCoord::from_symbol(input.trim());
        if res.accepted {
            self.cerebellum
                .compile_from_verified(&cue, DOMAIN_MATH, res.answer.clone(), res.pam_q8);
            self.hippocampus_ca3.encode_oneshot(
                &cue,
                format!("[Math] {} => {}", input.trim(), res.answer),
                res.pam_q8,
                true,
                self.cortex.tick,
            );
            self.cortex.pam = Gear16::ONE;
        } else {
            self.cortex.ppl1 = Gear16::ONE;
        }
        Ok(res)
    }

    /// Evaluate PhD-level symbolic variational mechanics (`LAGRANGIAN:`) or Einstein tensor
    /// index/symmetry checks (`TENSOR:`) via `AdvancedPhysicsPort`.
    pub fn solve_advanced_physics(&mut self, input: &str) -> Result<AdvancedPhysicsOutcome, String> {
        let res = solve_advanced_physics_str(input)?;
        let cue = TorusCoord::from_symbol(input.trim());
        if res.accepted {
            self.cerebellum
                .compile_from_verified(&cue, DOMAIN_PHYSICS, res.answer.clone(), res.pam_q8);
            self.hippocampus_ca3.encode_oneshot(
                &cue,
                format!("[Physics] {} => {}", input.trim(), res.answer),
                res.pam_q8,
                true,
                self.cortex.tick,
            );
            self.cortex.pam = Gear16::ONE;
        } else {
            self.cortex.ppl1 = Gear16::ONE;
        }
        Ok(res)
    }

    /// Run autonomous conjecture generation + formal verification (Lean 4 / BuiltinExact),
    /// promoting proved theorems into permanent `lemmas`, `Cerebellum`, and verified `HippocampusCa3`.
    pub fn sleep_conjecture(&mut self, rounds: u32) -> ConjectureReport {
        sleep_conjecture_step(self, rounds)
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
            CycleDispatch::Math(_)
            | CycleDispatch::AdvancedMath(_)
            | CycleDispatch::FormalProver(_) => 448,
            CycleDispatch::Verify(
                VerifiedProblem::Equation { .. } | VerifiedProblem::Expression { .. },
            ) => 384,
            _ => 32,
        };
        pred_errors_q8[CognitiveChannel::Physics.index()] = match dispatch {
            CycleDispatch::Physics(_) | CycleDispatch::AdvancedPhysics(_) => 464,
            _ => 32,
        };
        pred_errors_q8[CognitiveChannel::Broca.index()] = match dispatch {
            CycleDispatch::BrocaSpeak | CycleDispatch::ExplainLast => 420,
            CycleDispatch::Language => 192,
            _ => 128,
        };
        pred_errors_q8[CognitiveChannel::Hippocampus.index()] =
            (novelty_q8 / 2 + top_recall_sim_q8 / 2).clamp(64, 448);
        pred_errors_q8[CognitiveChannel::L4Rollout.index()] = match dispatch {
            CycleDispatch::Math(_)
            | CycleDispatch::Physics(_)
            | CycleDispatch::AdvancedMath(_)
            | CycleDispatch::AdvancedPhysics(_)
            | CycleDispatch::FormalProver(_)
            | CycleDispatch::Verify(_) => {
                if cerebellum_matched {
                    128
                } else {
                    448
                }
            }
            CycleDispatch::BrocaSpeak | CycleDispatch::ExplainLast => 64,
            CycleDispatch::Language => (lang_err_q8 / 2).clamp(48, 224),
        };

        // 1. Thalamus / TRN sparse salience gating.
        let routing = self
            .thalamus
            .route_signal(&input_coord, pred_errors_q8, novelty_q8);

        // 2 & 3. Aggregate epistemic error and hippocampal pull for Basal Ganglia arbitration.
        let epistemic_error_q8 = match dispatch {
            CycleDispatch::Math(_)
            | CycleDispatch::Physics(_)
            | CycleDispatch::AdvancedMath(_)
            | CycleDispatch::AdvancedPhysics(_)
            | CycleDispatch::FormalProver(_)
            | CycleDispatch::Verify(_) => {
                if cerebellum_matched {
                    144
                } else {
                    416
                }
            }
            CycleDispatch::BrocaSpeak | CycleDispatch::ExplainLast => 32,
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
            CycleDispatch::BrocaSpeak | CycleDispatch::ExplainLast => 0,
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
        let mut broca_utterance: Option<String> = None;
        let mut broca_fidelity_q8: Option<i32> = None;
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
                        CycleDispatch::Math(_)
                            | CycleDispatch::Physics(_)
                            | CycleDispatch::AdvancedMath(_)
                            | CycleDispatch::AdvancedPhysics(_)
                            | CycleDispatch::FormalProver(_)
                            | CycleDispatch::Verify(_)
                    ) {
                        self.cerebellum.compile_from_verified(
                            &input_coord,
                            domain_tag,
                            answer.clone(),
                            pam_q8,
                        );
                        cerebellum_compiled = true;
                    }
                    // If Broca already has learned motor-syntax synapses, emit an emergent verbal tag.
                    if !self.broca.motor_syntax_synapses.is_empty() && self.lang.vocab_size() > 0 {
                        let target_torus = MultiEpgTorus::encode_coord(input_coord, Gear16::ONE);
                        let tick = self.cortex.tick;
                        let utt = self.broca.emit_sequence_with_torus(
                            &input_coord,
                            &target_torus,
                            &self.lang,
                            Some(&self.cortex.synapses),
                            &mut self.rng,
                            &mut self.cortex.trace,
                            tick,
                            8,
                            4,
                        );
                        let sl = self.broca.self_listen_step(
                            &target_torus,
                            utt,
                            &self.lang,
                            &mut self.cortex,
                        );
                        broca_utterance = Some(sl.utterance.text);
                        broca_fidelity_q8 = Some(sl.fidelity_q8);
                        self.thalamus.update_gain_from_feedback(
                            CognitiveChannel::Broca.index(),
                            sl.pam_q8,
                            sl.ppl1_q8,
                        );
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
                // Direct connection to emergent 2-tier BrocaArea + Dual-Reward Arcuate self_listen_step!
                let targets = ensure_korean_grounding(self);
                let plan = if matches!(dispatch, CycleDispatch::ExplainLast) {
                    if let Some(tree) = &self.last_reasoning_tree {
                        BrocaArea::plan_clauses(None, &tree.bound_torus, BROCA_DEFAULT_MAX_LEN)
                    } else {
                        targets[0].2.clone()
                    }
                } else if let Some(lemma) = self.cortex.lemmas.last() {
                    let words: Vec<&str> = lemma
                        .conclusion
                        .split(|c: char| {
                            c.is_whitespace() || matches!(c, ',' | '.' | '(' | ')' | '[' | ']')
                        })
                        .filter(|s| !s.is_empty())
                        .take(6)
                        .collect();
                    if !words.is_empty() {
                        BrocaArea::plan_clauses_from_words(&words)
                    } else {
                        targets[0].2.clone()
                    }
                } else if self.cortex.layer(LayerId::L4Goal).state.energy_sq() > 0 {
                    BrocaArea::plan_clauses(
                        None,
                        &self.cortex.layer(LayerId::L4Goal).state,
                        BROCA_DEFAULT_MAX_LEN,
                    )
                } else {
                    targets[0].2.clone()
                };
                self.cortex.tick = self.cortex.tick.saturating_add(1);
                let tick = self.cortex.tick;
                let utt = self.broca.emit_clause_plan(
                    &plan,
                    &self.lang,
                    Some(&self.cortex.synapses),
                    &mut self.rng,
                    &mut self.cortex.trace,
                    tick,
                    16,
                    BROCA_DEFAULT_MAX_LEN,
                );
                let sl = self.broca.self_listen_step_with_complexity(
                    &plan.combined_torus,
                    utt,
                    &self.lang,
                    &mut self.cortex,
                    plan.target_complexity,
                );
                broca_utterance = Some(sl.utterance.text.clone());
                broca_fidelity_q8 = Some(sl.fidelity_q8);
                pam_q8 = sl.pam_q8;
                ppl1_q8 = sl.ppl1_q8;
                verified = sl.passed;
                self.thalamus.update_gain_from_feedback(
                    CognitiveChannel::Broca.index(),
                    sl.pam_q8,
                    sl.ppl1_q8,
                );

                if matches!(dispatch, CycleDispatch::ExplainLast) {
                    if let Some(exp) = self.explain_last() {
                        explanation = Some(exp.paragraph.clone());
                        answer = format!(
                            "[브로카 발화: \"{}\" (복원도={}/256, 유창성={}/256)] {}",
                            sl.utterance.text, sl.fidelity_q8, sl.fluency_q8, exp.paragraph
                        );
                    } else {
                        answer = format!(
                            "[브로카 발화 | 복원도={}/256, 유창성={}/256] {}",
                            sl.fidelity_q8, sl.fluency_q8, sl.utterance.text
                        );
                    }
                } else {
                    answer = format!(
                        "[브로카 발화 | 복원도={}/256, 유창성={}/256] {}",
                        sl.fidelity_q8, sl.fluency_q8, sl.utterance.text
                    );
                }
                summary_for_ca3 = format!("[Broca] {}", sl.utterance.text);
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
                        CycleDispatch::Math(_)
                            | CycleDispatch::Physics(_)
                            | CycleDispatch::AdvancedMath(_)
                            | CycleDispatch::AdvancedPhysics(_)
                            | CycleDispatch::FormalProver(_)
                            | CycleDispatch::Verify(_)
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
            && self.lang.verify_ch24()
            && routing.ch24_stable
            && self.thalamus.verify_ch24()
            && self.hippocampus_ca3.verify_ch24()
            && self.cerebellum.verify_ch24()
            && self.basal_ganglia.verify_ch24()
            && self.broca.verify_ch24();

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
            broca_utterance,
            broca_fidelity_q8,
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
            CycleDispatch::AdvancedMath(raw) => match solve_advanced_math_str(raw) {
                Ok(res) => DeepL4Outcome {
                    summary: format!("[Math] {canonical} => {}", res.answer),
                    answer: res.answer,
                    explanation: None,
                    verified: res.accepted,
                },
                Err(e) => DeepL4Outcome {
                    summary: format!("[Math] {canonical} => 오류: {e}"),
                    answer: e,
                    explanation: None,
                    verified: false,
                },
            },
            CycleDispatch::AdvancedPhysics(raw) => match solve_advanced_physics_str(raw) {
                Ok(res) => DeepL4Outcome {
                    summary: format!("[Physics] {canonical} => {}", res.answer),
                    answer: res.answer,
                    explanation: None,
                    verified: res.accepted,
                },
                Err(e) => DeepL4Outcome {
                    summary: format!("[Physics] {canonical} => 오류: {e}"),
                    answer: e,
                    explanation: None,
                    verified: false,
                },
            },
            CycleDispatch::FormalProver(raw) => {
                let mut prover = Lean4ProverPort::new();
                let res = prover.verify_statement(raw);
                let ans = format!("[{}] {}", res.backend, res.feedback);
                DeepL4Outcome {
                    summary: format!("[Math] {canonical} => {ans}"),
                    answer: ans,
                    explanation: res.lean_source,
                    verified: res.accepted,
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
            CycleDispatch::BrocaSpeak => {
                let sl = self.speak_thought();
                DeepL4Outcome {
                    summary: format!("[Broca] {}", sl.utterance.text),
                    answer: sl.utterance.text,
                    explanation: None,
                    verified: sl.passed,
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
    /// Cerebellum macro promotion, Basal Ganglia fatigue reset, Broca syntax consolidation,
    /// and long-term cortical consolidation.
    pub fn sleep_consolidate(&mut self, cycles: u32) -> SleepReport {
        self.sleep_sessions = self.sleep_sessions.saturating_add(1);
        sleep_consolidate_integrated(
            &mut self.cortex,
            &mut self.lang,
            &mut self.hippocampus_ca3,
            &mut self.cerebellum,
            &mut self.basal_ganglia,
            &mut self.broca,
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
            .saturating_add(self.basal_ganglia.approx_memory_bytes())
            .saturating_add(self.broca.approx_memory_bytes());
        let mut s = self.cortex.stats(self.lang.vocab_size(), extra_mem);
        s.all_ch24_stable = s.all_ch24_stable
            && self.lang.verify_ch24()
            && self.thalamus.verify_ch24()
            && self.hippocampus_ca3.verify_ch24()
            && self.cerebellum.verify_ch24()
            && self.basal_ganglia.verify_ch24()
            && self.broca.verify_ch24();
        s
    }

    /// Serialize entire cognitive kernel state to JSON (`#[serde(default)]` compatible).
    pub fn to_json(&self) -> Result<String, serde_json::Error> {
        serde_json::to_string_pretty(self)
    }

    /// Deserialize cognitive kernel state from full or partial JSON (`#[serde(default)]`,
    /// backward-compatible with v0.1–v0.7 snapshots).
    pub fn from_json(raw: &str) -> Result<Self, serde_json::Error> {
        let mut loaded: Self = serde_json::from_str(raw)?;
        loaded.cortex.synapses.rebuild_index();
        loaded.lang.rebuild_u32_index();
        loaded.thalamus.clamp_ch24();
        loaded.basal_ganglia.clamp_ch24();
        loaded.broca.clamp_ch24();
        loaded.broca.rebuild_index();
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
    if matches!(trimmed, "발화" | "말해봐" | "말해" | "/speak" | "speak") {
        return CycleDispatch::BrocaSpeak;
    }
    if matches!(trimmed, "설명" | "설명해" | "설명해줘" | "/explain" | "explain") {
        return CycleDispatch::ExplainLast;
    }

    // 0a. PhD-level Advanced Math prefixes (`HOMOLOGY:`, `SNF:`, `LINALG:`, `GROEBNER:`).
    for prefix in [
        "HOMOLOGY:",
        "homology:",
        "SNF:",
        "snf:",
        "LINALG:",
        "linalg:",
        "GROEBNER:",
        "groebner:",
    ] {
        if trimmed.starts_with(prefix) {
            return CycleDispatch::AdvancedMath(trimmed.to_string());
        }
    }

    // 0b. PhD-level Advanced Physics prefixes (`LAGRANGIAN:`, `TENSOR:`).
    for prefix in ["LAGRANGIAN:", "lagrangian:", "TENSOR:", "tensor:"] {
        if trimmed.starts_with(prefix) {
            return CycleDispatch::AdvancedPhysics(trimmed.to_string());
        }
    }

    // 0c. Direct Lean 4 / Formal Prover prefixes (`LEAN:`, `PROVE:`, `MOD:`).
    for prefix in ["LEAN:", "lean:", "PROVE:", "prove:", "MOD:", "mod:"] {
        if trimmed.starts_with(prefix) {
            return CycleDispatch::FormalProver(trimmed.to_string());
        }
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
        CycleDispatch::Math(_)
        | CycleDispatch::AdvancedMath(_)
        | CycleDispatch::FormalProver(_) => DOMAIN_MATH,
        CycleDispatch::Physics(_) | CycleDispatch::AdvancedPhysics(_) => DOMAIN_PHYSICS,
        CycleDispatch::Verify(
            VerifiedProblem::Equation { .. } | VerifiedProblem::Expression { .. },
        ) => DOMAIN_MATH,
        CycleDispatch::Verify(_) => DOMAIN_LOGIC,
        CycleDispatch::BrocaSpeak | CycleDispatch::ExplainLast => DOMAIN_BROCA,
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
