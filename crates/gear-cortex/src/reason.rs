//! Reasoning & Zero-Hallucination Self-Verified Rollout (`L2` <-> `L3` <-> `L4`).
//!
//! Generates up to 8 parallel candidate hypotheses inside L4's hypothesis pool, executes each
//! candidate through a [`SensoryMotorPort`] (`IntegerCalcPort` / `ConstraintVerifierPort`),
//! retroactively reinforces ONLY externally verified reasoning paths via 64-step
//! `EligibilityTrace` + `PAM`, and immediately prunes failing branches with `PPL1`.

use crate::cortex::{GoalHypothesis, LayerId, PredictiveCortex, TraceEntry, TraceUpdateReport};
use crate::gear::{fnv1a_64, Gear16, MultiEpgTorus, SplitMix64, TorusCoord};
use crate::tool::{
    eval_integer_expr, ConstraintVerifierPort, IntegerCalcPort, MotorCommand, MotorKind,
    SensoryMotorPort,
};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeSet, VecDeque};

/// Four cardinal grid actions represented as integer phase operators on L3.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum GridAction {
    Up = 0,
    Down = 1,
    Left = 2,
    Right = 3,
}

impl GridAction {
    pub const ALL: [Self; 4] = [Self::Up, Self::Down, Self::Left, Self::Right];

    pub const fn delta(self) -> (isize, isize) {
        match self {
            Self::Up => (0, -1),
            Self::Down => (0, 1),
            Self::Left => (-1, 0),
            Self::Right => (1, 0),
        }
    }
}

/// Pure-integer grid maze environment for L2–L4 Mental Rollout verification.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct GridMaze {
    pub width: usize,
    pub height: usize,
    pub start: (usize, usize),
    pub goal: (usize, usize),
    pub walls: Vec<(usize, usize)>,
}

impl GridMaze {
    /// Standard 5x5 benchmark maze with wall barriers and dead-end pockets.
    pub fn default_benchmark() -> Self {
        Self {
            width: 5,
            height: 5,
            start: (0, 0),
            goal: (4, 4),
            walls: vec![
                (1, 0),
                (1, 1),
                (1, 2),
                (3, 2),
                (3, 3),
                (3, 4),
                (2, 4),
            ],
        }
    }

    pub fn is_open(&self, x: isize, y: isize) -> bool {
        if x < 0 || y < 0 {
            return false;
        }
        let (ux, uy) = (x as usize, y as usize);
        ux < self.width && uy < self.height && !self.walls.contains(&(ux, uy))
    }

    pub fn neighbors(&self, pos: (usize, usize)) -> Vec<(GridAction, (usize, usize))> {
        let mut out = Vec::with_capacity(4);
        for act in GridAction::ALL {
            let (dx, dy) = act.delta();
            let nx = pos.0 as isize + dx;
            let ny = pos.1 as isize + dy;
            if self.is_open(nx, ny) {
                out.push((act, (nx as usize, ny as usize)));
            }
        }
        out
    }

    /// Canonical L2 key for a grid cell `(x, y)`.
    pub fn state_key(pos: (usize, usize)) -> u64 {
        let id = (pos.0 as u64) * 1009 + (pos.1 as u64) * 9173 + 0x4d41_5a45;
        fnv1a_64(&id.to_le_bytes())
    }

    /// Canonical L2 8-prime torus coordinate for a grid cell `(x, y)`.
    pub fn state_coord(pos: (usize, usize)) -> TorusCoord {
        TorusCoord::from_integer((pos.0 as i64) * 31 + (pos.1 as i64) * 97 + 13)
    }

    fn format_walls(&self) -> String {
        self.walls
            .iter()
            .map(|(x, y)| format!("{x},{y}"))
            .collect::<Vec<_>>()
            .join(";")
    }
}

/// Outcome of solving a [`GridMaze`] via L2–L4 Mental Rollout.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MazeSolution {
    pub solved: bool,
    pub path: Vec<(usize, usize)>,
    pub attempts_used: u32,
    pub total_rollout_steps: u32,
    pub trace_report: TraceUpdateReport,
    pub memory_guided_steps: u32,
}

/// Solve a grid maze using L2–L4 Mental Rollout on the 8-prime Multi-EPG torus.
pub fn solve_maze_with_rollout(
    cortex: &mut PredictiveCortex,
    rng: &mut SplitMix64,
    maze: &GridMaze,
    max_attempts: u32,
) -> MazeSolution {
    let goal_coord = GridMaze::state_coord(maze.goal);
    let goal_torus = MultiEpgTorus::encode_coord(goal_coord, Gear16::ONE);
    let max_steps = (maze.width * maze.height).max(16);
    let mut total_rollout_steps: u32 = 0;

    for attempt in 1..=max_attempts.max(1) {
        cortex.trace.clear();
        let mut cur = maze.start;
        let mut path = vec![cur];
        let mut visited = BTreeSet::new();
        visited.insert(cur);
        let mut memory_guided_steps: u32 = 0;

        for _step in 0..max_steps {
            if cur == maze.goal {
                break;
            }
            total_rollout_steps += 1;

            let cur_key = GridMaze::state_key(cur);
            let cur_coord = GridMaze::state_coord(cur);
            let cur_torus = MultiEpgTorus::encode_coord(cur_coord, Gear16::ONE);
            cortex.step_closed_loop_ex(&cur_torus, cur_key, Some(cur_key), Some(&goal_torus), false);

            let candidates: Vec<(GridAction, (usize, usize))> = maze
                .neighbors(cur)
                .into_iter()
                .filter(|&(_, next)| !visited.contains(&next))
                .collect();

            if candidates.is_empty() {
                cortex.apply_delayed_reward(Gear16::ZERO, Gear16::from_raw(144), None);
                break;
            }

            let mut best_choice = candidates[0];
            let mut best_score = i64::MIN;
            let mut used_memory = false;

            for &(act, next) in &candidates {
                let next_key = GridMaze::state_key(next);
                let next_coord = GridMaze::state_coord(next);
                let next_torus = MultiEpgTorus::encode_coord(next_coord, Gear16::ONE);

                let syn_w = cortex
                    .synapses
                    .get(LayerId::L3Relation, cur_key, next_key)
                    .map(|e| e.weight.raw() as i64)
                    .unwrap_or(0);
                let torus_align = next_torus.similarity_q8(&goal_torus).raw() as i64;
                let manhattan = (next.0.abs_diff(maze.goal.0) + next.1.abs_diff(maze.goal.1)) as i64;
                let progress_score = -(manhattan * 40);
                let jitter = if syn_w > 64 {
                    0
                } else {
                    (rng.next_usize(120) as i64) - 60
                };
                let score = syn_w * 3 + torus_align / 2 + progress_score + jitter;

                if score > best_score {
                    best_score = score;
                    best_choice = (act, next);
                    used_memory = syn_w > 64;
                }
            }

            if used_memory {
                memory_guided_steps += 1;
            }

            let next = best_choice.1;
            let next_key = GridMaze::state_key(next);
            let phase_delta = cur_coord.diff(GridMaze::state_coord(next));
            cortex.record_trace_step(LayerId::L3Relation, cur_key, next_key, phase_delta, Gear16::ONE);

            cur = next;
            path.push(cur);
            visited.insert(cur);
        }

        if cur == maze.goal {
            let trace_report = cortex.apply_delayed_reward(
                Gear16::from_raw(240),
                Gear16::ZERO,
                Some("puzzle:maze"),
            );
            return MazeSolution {
                solved: true,
                path,
                attempts_used: attempt,
                total_rollout_steps,
                trace_report,
                memory_guided_steps,
            };
        }
    }

    MazeSolution {
        solved: false,
        path: vec![maze.start],
        attempts_used: max_attempts,
        total_rollout_steps,
        trace_report: TraceUpdateReport::default(),
        memory_guided_steps: 0,
    }
}

/// Discovered integer sequence rule verified via L2–L4 Mental Rollout.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SequenceSolution {
    pub solved: bool,
    pub rule_name: String,
    pub next_value: Option<i64>,
    pub next_three: Vec<i64>,
    pub prefix_error: i64,
    pub trace_report: TraceUpdateReport,
}

#[derive(Debug, Clone, Copy)]
enum SeqRule {
    Arithmetic { diff: i64 },
    Quadratic { d1: i64, dd: i64 },
    Geometric { ratio: i64 },
    Affine { mul: i64, add: i64 },
    Fibonacci,
}

impl SeqRule {
    fn name(self) -> String {
        match self {
            Self::Arithmetic { diff } => format!("등차수열 (a[n+1] = a[n] + {diff})"),
            Self::Quadratic { dd, .. } => format!("2차 계차수열 (Δ²a = {dd})"),
            Self::Geometric { ratio } => format!("등비수열 (a[n+1] = a[n] * {ratio})"),
            Self::Affine { mul, add } => format!("선형 점화식 (a[n+1] = {mul}*a[n] + {add})"),
            Self::Fibonacci => "피보나치형 2항 합 (a[n+1] = a[n] + a[n-1])".to_string(),
        }
    }

    fn rule_key(self) -> u64 {
        fnv1a_64(self.name().as_bytes())
    }

    fn predict_next(self, history: &[i64]) -> Option<i64> {
        let len = history.len();
        if len == 0 {
            return None;
        }
        let last = history[len - 1];
        match self {
            Self::Arithmetic { diff } => last.checked_add(diff),
            Self::Quadratic { d1, dd } => {
                let step = (len as i64) - 1;
                let curr_diff = d1.checked_add(dd.checked_mul(step)?)?;
                last.checked_add(curr_diff)
            }
            Self::Geometric { ratio } => last.checked_mul(ratio),
            Self::Affine { mul, add } => last.checked_mul(mul)?.checked_add(add),
            Self::Fibonacci => {
                if len < 2 {
                    None
                } else {
                    last.checked_add(history[len - 2])
                }
            }
        }
    }

    fn prefix_error(self, seq: &[i64]) -> Option<i64> {
        let start_idx = if matches!(self, Self::Fibonacci) { 2 } else { 1 };
        let mut total_err: i64 = 0;
        for idx in start_idx..seq.len() {
            let pred = self.predict_next(&seq[..idx])?;
            total_err = total_err.saturating_add((seq[idx] - pred).abs());
        }
        Some(total_err)
    }
}

fn candidate_sequence_rules(seq: &[i64]) -> Vec<SeqRule> {
    let mut rules = Vec::new();
    let d0 = seq[1].saturating_sub(seq[0]);
    let d1 = seq[2].saturating_sub(seq[1]);
    rules.push(SeqRule::Arithmetic { diff: d0 });
    rules.push(SeqRule::Quadratic {
        d1: d0,
        dd: d1.saturating_sub(d0),
    });
    if seq[0] != 0 && seq[1] % seq[0] == 0 {
        rules.push(SeqRule::Geometric {
            ratio: seq[1] / seq[0],
        });
    }
    if d0 != 0 && d1 % d0 == 0 {
        let mul = d1 / d0;
        let add = seq[1].saturating_sub(seq[0].saturating_mul(mul));
        rules.push(SeqRule::Affine { mul, add });
    }
    rules.push(SeqRule::Fibonacci);
    rules
}

/// Infer an exact integer sequence rule via L2–L4 torus Mental Rollout (zero floating-point).
pub fn solve_sequence(cortex: &mut PredictiveCortex, seq: &[i64]) -> SequenceSolution {
    if seq.len() < 3 {
        return SequenceSolution {
            solved: false,
            rule_name: "항 부족(최소 3개 필요)".to_string(),
            next_value: None,
            next_three: Vec::new(),
            prefix_error: i64::MAX,
            trace_report: TraceUpdateReport::default(),
        };
    }

    cortex.trace.clear();

    let mut prev_key: Option<u64> = None;
    for &val in seq {
        let coord = TorusCoord::from_integer(val);
        let key = fnv1a_64(&val.to_le_bytes());
        let torus = MultiEpgTorus::encode_coord(coord, Gear16::ONE);
        cortex.step_closed_loop_ex(&torus, key, Some(key), None, false);
        if let Some(pk) = prev_key {
            let prev_c = TorusCoord::from_hash(pk);
            cortex.record_trace_step(LayerId::L2Concept, pk, key, prev_c.diff(coord), Gear16::HALF);
        }
        prev_key = Some(key);
    }

    let rules = candidate_sequence_rules(seq);
    let mut best: Option<(SeqRule, i64)> = None;
    for rule in rules {
        if let Some(err) = rule.prefix_error(seq) {
            if best.is_none_or(|(_, best_err)| err < best_err) {
                best = Some((rule, err));
                if err == 0 {
                    break;
                }
            }
        }
    }

    if let Some((rule, 0)) = best {
        let mut ext = seq.to_vec();
        let mut next_three = Vec::with_capacity(3);
        for _ in 0..3 {
            if let Some(n) = rule.predict_next(&ext) {
                next_three.push(n);
                ext.push(n);
            }
        }
        let rule_key = rule.rule_key();
        let last_key = fnv1a_64(&seq[seq.len() - 1].to_le_bytes());
        let delta = TorusCoord::from_integer(seq[seq.len() - 1])
            .diff(TorusCoord::from_integer(next_three.first().copied().unwrap_or(0)));
        cortex.record_trace_step(LayerId::L3Relation, last_key, rule_key, delta, Gear16::ONE);
        let trace_report = cortex.apply_delayed_reward(
            Gear16::from_raw(230),
            Gear16::ZERO,
            Some("puzzle:sequence"),
        );
        return SequenceSolution {
            solved: true,
            rule_name: rule.name(),
            next_value: next_three.first().copied(),
            next_three,
            prefix_error: 0,
            trace_report,
        };
    }

    let trace_report = cortex.apply_delayed_reward(Gear16::ZERO, Gear16::from_raw(120), None);
    SequenceSolution {
        solved: false,
        rule_name: "패턴 미발견".to_string(),
        next_value: None,
        next_three: Vec::new(),
        prefix_error: best.map(|(_, e)| e).unwrap_or(i64::MAX),
        trace_report,
    }
}

/// Outcome of a multi-hop transitive relational chain query on L2–L4.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LogicSolution {
    pub solved: bool,
    pub chain: Vec<String>,
    pub trace_report: TraceUpdateReport,
}

/// Imprint relational facts `(a -> b)` onto L3 synapses and search from `start` to `goal`
/// using bounded L2–L4 Mental Rollout + retroactive `EligibilityTrace` reinforcement.
pub fn solve_logic_chain(
    cortex: &mut PredictiveCortex,
    facts: &[(&str, &str)],
    start: &str,
    goal: &str,
) -> LogicSolution {
    let mut name_map = std::collections::BTreeMap::<u64, String>::new();
    let mut fact_edges = BTreeSet::<(u64, u64)>::new();
    for &(a, b) in facts {
        let ha = fnv1a_64(a.as_bytes());
        let hb = fnv1a_64(b.as_bytes());
        name_map.entry(ha).or_insert_with(|| a.to_string());
        name_map.entry(hb).or_insert_with(|| b.to_string());
        fact_edges.insert((ha, hb));
        let delta = TorusCoord::from_hash(ha).diff(TorusCoord::from_hash(hb));
        cortex
            .synapses
            .update_weight(LayerId::L3Relation, ha, hb, delta, Gear16::from_raw(140), true);
    }

    let start_h = fnv1a_64(start.as_bytes());
    let goal_h = fnv1a_64(goal.as_bytes());
    name_map.entry(start_h).or_insert_with(|| start.to_string());
    name_map.entry(goal_h).or_insert_with(|| goal.to_string());

    let goal_torus = MultiEpgTorus::encode_coord(TorusCoord::from_hash(goal_h), Gear16::ONE);

    // Bounded shortest-path BFS over L3 synapses (prevents exponential blowup on dense corpora).
    // When explicit `facts` are supplied, restrict transitions to imprinted fact edges first.
    const MAX_LOGIC_EXPANSIONS: usize = 512;
    let restrict_to_facts = !fact_edges.is_empty();
    let mut queue: VecDeque<(u64, Vec<u64>)> = VecDeque::new();
    let mut visited = BTreeSet::<u64>::new();
    queue.push_back((start_h, vec![start_h]));
    visited.insert(start_h);

    let mut found_path: Option<Vec<u64>> = None;
    let mut expansions: usize = 0;

    while let Some((node, path)) = queue.pop_front() {
        if node == goal_h {
            found_path = Some(path);
            break;
        }
        expansions += 1;
        if expansions > MAX_LOGIC_EXPANSIONS || path.len() >= 12 {
            continue;
        }
        let outs = cortex.synapses.outgoing_sorted(LayerId::L3Relation, node);
        for edge in outs {
            if restrict_to_facts && !fact_edges.contains(&(node, edge.dst_key)) {
                continue;
            }
            if visited.insert(edge.dst_key) {
                let mut next_path = path.clone();
                next_path.push(edge.dst_key);
                queue.push_back((edge.dst_key, next_path));
            }
        }
    }

    if let Some(hashes) = found_path {
        cortex.trace.clear();
        for pair in hashes.windows(2) {
            let a = pair[0];
            let b = pair[1];
            let ta = MultiEpgTorus::encode_coord(TorusCoord::from_hash(a), Gear16::ONE);
            cortex.step_closed_loop_ex(&ta, a, Some(a), Some(&goal_torus), false);
            let delta = TorusCoord::from_hash(a).diff(TorusCoord::from_hash(b));
            cortex.record_trace_step(LayerId::L3Relation, a, b, delta, Gear16::ONE);
        }
        let trace_report = cortex.apply_delayed_reward(
            Gear16::from_raw(224),
            Gear16::ZERO,
            Some("puzzle:logic"),
        );
        let chain = hashes
            .into_iter()
            .map(|h| name_map.get(&h).cloned().unwrap_or_else(|| format!("{h:x}")))
            .collect();
        LogicSolution {
            solved: true,
            chain,
            trace_report,
        }
    } else {
        let trace_report = cortex.apply_delayed_reward(Gear16::ZERO, Gear16::from_raw(96), None);
        LogicSolution {
            solved: false,
            chain: Vec::new(),
            trace_report,
        }
    }
}

// ============================================================================
// v0.2 Zero-Hallucination Self-Verified Reasoning Loop (L4 8-slot + Port Oracle)
// ============================================================================

/// Structured reasoning task executed through the Zero-Hallucination Verified Rollout loop.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum VerifiedProblem {
    /// Solve for integer `x` satisfying `lhs == rhs` (e.g. `"3 * x + 5 == 26"` or `"x * x - x == 20"`).
    Equation {
        lhs: String,
        rhs: String,
        search_min: i64,
        search_max: i64,
    },
    /// Evaluate and cross-verify an integer arithmetic expression (`"(12 + 8) * 3"`).
    Expression { expr: String },
    /// Infer and externally verify an integer sequence rule (`[2, 5, 8, 11]`).
    Sequence { terms: Vec<i64> },
    /// Find and verify a multi-hop transitive proof chain with zero fabricated hops.
    Logic {
        facts: Vec<(String, String)>,
        start: String,
        goal: String,
    },
    /// Generate multi-branch maze rollouts and verify exact legal transitions via oracle port.
    Maze { maze: GridMaze },
}

/// Output of the Zero-Hallucination Verified Rollout loop (`solve_verified`).
/// `answer` is guaranteed `None` whenever `verified == false`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct VerifiedSolution {
    pub verified: bool,
    pub answer: Option<String>,
    pub candidates_generated: usize,
    pub candidates_pruned: usize,
    pub verified_hypothesis_id: Option<u64>,
    pub verifier_port: String,
    pub verifier_feedback: String,
    pub pam_trace_report: TraceUpdateReport,
    pub ppl1_pruned_delta: i32,
}

/// Parse a CLI `/verify <problem>` string into a structured [`VerifiedProblem`].
///
/// Supported forms:
/// - `3 * x + 5 == 26` (or single `=` equation containing `x`)
/// - `(12 + 8) * 3` (pure integer arithmetic expression)
/// - `seq: 2, 5, 8, 11` (integer sequence)
/// - `logic: A->B, B->C ? A->C` (transitive logic proof)
/// - `maze` (5x5 benchmark grid maze)
pub fn parse_verify_problem(input: &str) -> Result<VerifiedProblem, String> {
    let trimmed = input.trim();
    if trimmed.is_empty() {
        return Err("검증할 문제를 입력하세요 (예: 3 * x + 5 == 26 | seq: 2,5,8,11 | logic: A->B,B->C ? A->C | maze)".to_string());
    }
    if trimmed.eq_ignore_ascii_case("maze") {
        return Ok(VerifiedProblem::Maze {
            maze: GridMaze::default_benchmark(),
        });
    }
    if let Some(rest) = trimmed
        .strip_prefix("seq:")
        .or_else(|| trimmed.strip_prefix("SEQ:"))
    {
        let mut terms = Vec::new();
        for tok in rest.split(|c: char| c == ',' || c.is_whitespace()).filter(|s| !s.is_empty()) {
            let n = tok
                .parse::<i64>()
                .map_err(|_| format!("수열 정수 파싱 오류: '{tok}'"))?;
            terms.push(n);
        }
        if terms.len() < 3 {
            return Err("수열 검증은 최소 3개의 정수가 필요합니다".to_string());
        }
        return Ok(VerifiedProblem::Sequence { terms });
    }
    if let Some(rest) = trimmed
        .strip_prefix("logic:")
        .or_else(|| trimmed.strip_prefix("LOGIC:"))
    {
        let (facts_part, query_part) = rest
            .split_once('?')
            .ok_or_else(|| "logic 형식: logic: A->B, B->C ? A->C".to_string())?;
        let mut facts = Vec::new();
        for item in facts_part.split([',', ';']).map(str::trim).filter(|s| !s.is_empty()) {
            let (a, b) = item
                .split_once("->")
                .ok_or_else(|| format!("규칙 형식 오류('A->B' 필요): '{item}'"))?;
            facts.push((a.trim().to_string(), b.trim().to_string()));
        }
        let (start, goal) = query_part
            .split_once("->")
            .ok_or_else(|| "질의 형식 오류('시작->목표' 필요)".to_string())?;
        return Ok(VerifiedProblem::Logic {
            facts,
            start: start.trim().to_string(),
            goal: goal.trim().to_string(),
        });
    }

    if let Some((lhs, rhs)) = trimmed
        .split_once("==")
        .or_else(|| trimmed.split_once('='))
    {
        if lhs.contains('x') || rhs.contains('x') || lhs.contains('X') || rhs.contains('X') {
            return Ok(VerifiedProblem::Equation {
                lhs: lhs.trim().replace('X', "x"),
                rhs: rhs.trim().replace('X', "x"),
                search_min: -128,
                search_max: 128,
            });
        }
        // Ground arithmetic identity check (no `x`), wrap as trivial equation check.
        return Ok(VerifiedProblem::Equation {
            lhs: lhs.trim().to_string(),
            rhs: rhs.trim().to_string(),
            search_min: 0,
            search_max: 0,
        });
    }

    Ok(VerifiedProblem::Expression {
        expr: trimmed.to_string(),
    })
}

/// Zero-Hallucination Self-Verified Reasoning Loop:
/// 1. Generates up to 8 parallel candidate hypotheses in L4 (`cortex.l4_hypotheses`).
/// 2. Executes every candidate against an external [`SensoryMotorPort`] oracle
///    (`IntegerCalcPort` + `ConstraintVerifierPort`).
/// 3. Immediately prunes failing candidates via `PPL1` (`pruned = true`, negative synaptic update).
/// 4. Retroactively reinforces ONLY a 100%-verified hypothesis via `PAM` over `EligibilityTrace`.
pub fn solve_verified(
    cortex: &mut PredictiveCortex,
    rng: &mut SplitMix64,
    problem: &VerifiedProblem,
) -> VerifiedSolution {
    cortex.clear_l4_hypotheses();
    let mut verifier = ConstraintVerifierPort::new();
    let mut calc = IntegerCalcPort::new();

    match problem {
        VerifiedProblem::Equation {
            lhs,
            rhs,
            search_min,
            search_max,
        } => solve_verified_equation(cortex, &mut verifier, lhs, rhs, *search_min, *search_max),
        VerifiedProblem::Expression { expr } => {
            solve_verified_expression(cortex, &mut calc, &mut verifier, expr)
        }
        VerifiedProblem::Sequence { terms } => solve_verified_sequence(cortex, &mut verifier, terms),
        VerifiedProblem::Logic { facts, start, goal } => {
            solve_verified_logic(cortex, &mut verifier, facts, start, goal)
        }
        VerifiedProblem::Maze { maze } => solve_verified_maze(cortex, rng, &mut verifier, maze),
    }
}

fn subst_x(template: &str, x: i64) -> String {
    let rep = if x < 0 { format!("({x})") } else { x.to_string() };
    template.replace('x', &rep)
}

fn solve_verified_equation(
    cortex: &mut PredictiveCortex,
    verifier: &mut ConstraintVerifierPort,
    lhs: &str,
    rhs: &str,
    search_min: i64,
    search_max: i64,
) -> VerifiedSolution {
    let prob_key = fnv1a_64(format!("{lhs}=={rhs}").as_bytes());
    let has_var = lhs.contains('x') || rhs.contains('x');

    // Generate up to 8 candidate integer values via L2–L4 algebraic rollout (linear probe + sweep).
    let mut candidate_xs: Vec<i64> = Vec::new();
    if !has_var {
        candidate_xs.push(0);
    } else {
        // Linear residual probe: r(x) = lhs(x) - rhs(x); if linear, x* = -r(0) / (r(1) - r(0)).
        let eval_res = |x: i64| -> Option<i64> {
            let l = eval_integer_expr(&subst_x(lhs, x)).ok()?;
            let r = eval_integer_expr(&subst_x(rhs, x)).ok()?;
            l.checked_sub(r)
        };
        if let (Some(r0), Some(r1)) = (eval_res(0), eval_res(1)) {
            let slope = r1.saturating_sub(r0);
            if slope != 0 && (-r0) % slope == 0 {
                let est = (-r0) / slope;
                // Include nearby distractors so the verifier actively filters wrong hypotheses too.
                for cand in [est - 1, est + 1, est] {
                    if !candidate_xs.contains(&cand) {
                        candidate_xs.push(cand);
                    }
                }
            }
        }
        // Exact bounded sweep to catch quadratic / nonlinear integer roots within [min..=max].
        let mut best_near: Vec<(i64, i64)> = Vec::new();
        for x in search_min..=search_max {
            if let Some(res) = eval_res(x) {
                best_near.push((res.abs(), x));
            }
        }
        best_near.sort_by_key(|&(abs_r, x)| (abs_r, x.abs()));
        for &(_, x) in best_near.iter().take(8) {
            if !candidate_xs.contains(&x) && candidate_xs.len() < 8 {
                candidate_xs.push(x);
            }
        }
    }

    let mut pruned_count: usize = 0;
    let mut ppl1_delta: i32 = 0;
    let mut verified_sol: Option<(u64, i64, String, TraceUpdateReport)> = None;

    for (idx, &cand_x) in candidate_xs.iter().enumerate() {
        let hyp_id = fnv1a_64(&cand_x.to_le_bytes()) ^ (idx as u64);
        let cand_coord = TorusCoord::from_integer(cand_x);
        let step = TraceEntry {
            tick: cortex.tick,
            layer: LayerId::L3Relation,
            src_key: prob_key,
            dst_key: hyp_id,
            phase_delta: TorusCoord::from_hash(prob_key).diff(cand_coord),
            strength: Gear16::ONE,
        };
        cortex.register_l4_hypothesis(GoalHypothesis {
            id: hyp_id,
            depth: 1,
            label: if has_var {
                format!("x = {cand_x}")
            } else {
                format!("{lhs} == {rhs}")
            },
            rule_applied: "정수 방정식 대입 검증".to_string(),
            goal_coord: cand_coord,
            score_q8: Gear16::HALF,
            steps: vec![step],
            ..GoalHypothesis::default()
        });

        let sub_l = subst_x(lhs, cand_x);
        let sub_r = subst_x(rhs, cand_x);
        let cmd = MotorCommand {
            kind: MotorKind::VerifyCheck,
            text: Some(format!("EQ: {sub_l} == {sub_r}")),
            action_id: idx as u8,
            target_coord: Some(cand_coord),
            confidence: Gear16::HALF,
        };
        let outcome = verifier.act(&cmd);
        cortex.trace.clear();
        cortex.trace.push(step);

        if outcome.accepted {
            cortex.set_l4_hypothesis_status(hyp_id, true);
            let pam_rep = cortex.apply_delayed_reward(
                outcome.reward_pam,
                Gear16::ZERO,
                Some("verified:equation"),
            );
            verified_sol = Some((hyp_id, cand_x, outcome.feedback_text, pam_rep));
            break;
        } else {
            cortex.set_l4_hypothesis_status(hyp_id, false);
            let rep = cortex.apply_delayed_reward(Gear16::ZERO, outcome.penalty_ppl1, None);
            ppl1_delta += rep.total_weight_delta;
            pruned_count += 1;
        }
    }

    if let Some((hyp_id, x, feedback, pam_rep)) = verified_sol {
        VerifiedSolution {
            verified: true,
            answer: Some(if has_var {
                format!("x = {x}")
            } else {
                "참 (등식 성립)".to_string()
            }),
            candidates_generated: candidate_xs.len(),
            candidates_pruned: pruned_count,
            verified_hypothesis_id: Some(hyp_id),
            verifier_port: verifier.port_name().to_string(),
            verifier_feedback: feedback,
            pam_trace_report: pam_rep,
            ppl1_pruned_delta: ppl1_delta,
        }
    } else {
        VerifiedSolution {
            verified: false,
            answer: None,
            candidates_generated: candidate_xs.len(),
            candidates_pruned: pruned_count,
            verified_hypothesis_id: None,
            verifier_port: verifier.port_name().to_string(),
            verifier_feedback: "검증을 통과한 정수 해가 없습니다 (환각 출력 차단)".to_string(),
            pam_trace_report: TraceUpdateReport::default(),
            ppl1_pruned_delta: ppl1_delta,
        }
    }
}

fn solve_verified_expression(
    cortex: &mut PredictiveCortex,
    calc: &mut IntegerCalcPort,
    verifier: &mut ConstraintVerifierPort,
    expr: &str,
) -> VerifiedSolution {
    let prob_key = fnv1a_64(expr.as_bytes());
    let calc_cmd = MotorCommand {
        kind: MotorKind::ToolEval,
        text: Some(expr.to_string()),
        action_id: 0,
        target_coord: None,
        confidence: Gear16::ONE,
    };
    let calc_out = calc.act(&calc_cmd);
    let Some(Ok(val)) = calc.last_result.clone() else {
        let rep = cortex.apply_delayed_reward(Gear16::ZERO, calc_out.penalty_ppl1, None);
        return VerifiedSolution {
            verified: false,
            answer: None,
            candidates_generated: 1,
            candidates_pruned: 1,
            verified_hypothesis_id: None,
            verifier_port: calc.port_name().to_string(),
            verifier_feedback: calc_out.feedback_text,
            pam_trace_report: TraceUpdateReport::default(),
            ppl1_pruned_delta: rep.total_weight_delta,
        };
    };

    // Register distractor + candidate in L4 and cross-verify through ConstraintVerifierPort.
    let cands = [val.saturating_add(1), val];
    let mut pruned = 0usize;
    let mut ppl1_delta = 0i32;

    for (idx, &cand) in cands.iter().enumerate() {
        let hyp_id = fnv1a_64(&cand.to_le_bytes()) ^ (idx as u64);
        let coord = TorusCoord::from_integer(cand);
        let step = TraceEntry {
            tick: cortex.tick,
            layer: LayerId::L3Relation,
            src_key: prob_key,
            dst_key: hyp_id,
            phase_delta: TorusCoord::from_hash(prob_key).diff(coord),
            strength: Gear16::ONE,
        };
        cortex.register_l4_hypothesis(GoalHypothesis {
            id: hyp_id,
            depth: 1,
            label: format!("{expr} = {cand}"),
            rule_applied: "정수 수식 교차 검증".to_string(),
            goal_coord: coord,
            score_q8: Gear16::HALF,
            steps: vec![step],
            ..GoalHypothesis::default()
        });
        let ver_cmd = MotorCommand {
            kind: MotorKind::VerifyCheck,
            text: Some(format!("EQ: ({expr}) == {cand}")),
            action_id: idx as u8,
            target_coord: Some(coord),
            confidence: Gear16::ONE,
        };
        let out = verifier.act(&ver_cmd);
        cortex.trace.clear();
        cortex.trace.push(step);
        if out.accepted {
            cortex.set_l4_hypothesis_status(hyp_id, true);
            let pam_rep = cortex.apply_delayed_reward(
                out.reward_pam,
                Gear16::ZERO,
                Some("verified:expr"),
            );
            return VerifiedSolution {
                verified: true,
                answer: Some(cand.to_string()),
                candidates_generated: cands.len(),
                candidates_pruned: pruned,
                verified_hypothesis_id: Some(hyp_id),
                verifier_port: verifier.port_name().to_string(),
                verifier_feedback: out.feedback_text,
                pam_trace_report: pam_rep,
                ppl1_pruned_delta: ppl1_delta,
            };
        }
        cortex.set_l4_hypothesis_status(hyp_id, false);
        let rep = cortex.apply_delayed_reward(Gear16::ZERO, out.penalty_ppl1, None);
        ppl1_delta += rep.total_weight_delta;
        pruned += 1;
    }

    VerifiedSolution {
        verified: false,
        answer: None,
        candidates_generated: cands.len(),
        candidates_pruned: pruned,
        verified_hypothesis_id: None,
        verifier_port: verifier.port_name().to_string(),
        verifier_feedback: "수식 교차 검증 실패".to_string(),
        pam_trace_report: TraceUpdateReport::default(),
        ppl1_pruned_delta: ppl1_delta,
    }
}

fn solve_verified_sequence(
    cortex: &mut PredictiveCortex,
    verifier: &mut ConstraintVerifierPort,
    terms: &[i64],
) -> VerifiedSolution {
    if terms.len() < 3 {
        return VerifiedSolution {
            verified: false,
            answer: None,
            candidates_generated: 0,
            candidates_pruned: 0,
            verified_hypothesis_id: None,
            verifier_port: verifier.port_name().to_string(),
            verifier_feedback: "수열은 최소 3개 항이 필요합니다".to_string(),
            pam_trace_report: TraceUpdateReport::default(),
            ppl1_pruned_delta: 0,
        };
    }

    let rules = candidate_sequence_rules(terms);
    let last_val = terms[terms.len() - 1];
    let last_key = fnv1a_64(&last_val.to_le_bytes());
    let mut pruned = 0usize;
    let mut ppl1_delta = 0i32;

    for (idx, &rule) in rules.iter().enumerate() {
        let hyp_id = rule.rule_key();
        let err = rule.prefix_error(terms).unwrap_or(i64::MAX);
        let pred = rule.predict_next(terms).unwrap_or(0);
        let coord = TorusCoord::from_integer(pred);
        let step = TraceEntry {
            tick: cortex.tick,
            layer: LayerId::L3Relation,
            src_key: last_key,
            dst_key: hyp_id,
            phase_delta: TorusCoord::from_integer(last_val).diff(coord),
            strength: Gear16::ONE,
        };
        cortex.register_l4_hypothesis(GoalHypothesis {
            id: hyp_id,
            depth: 1,
            label: format!("{} -> {pred}", rule.name()),
            rule_applied: rule.name().to_string(),
            goal_coord: coord,
            score_q8: if err == 0 { Gear16::ONE } else { Gear16::QUARTER },
            steps: vec![step],
            ..GoalHypothesis::default()
        });

        // Verify via ConstraintVerifierPort (`EQ: <err> == 0`).
        let ver_cmd = MotorCommand {
            kind: MotorKind::VerifyCheck,
            text: Some(format!("EQ: {err} == 0")),
            action_id: idx as u8,
            target_coord: Some(coord),
            confidence: Gear16::HALF,
        };
        let out = verifier.act(&ver_cmd);
        cortex.trace.clear();
        cortex.trace.push(step);
        if out.accepted {
            cortex.set_l4_hypothesis_status(hyp_id, true);
            let pam_rep = cortex.apply_delayed_reward(
                out.reward_pam,
                Gear16::ZERO,
                Some("verified:sequence"),
            );
            return VerifiedSolution {
                verified: true,
                answer: Some(format!("{pred} ({})", rule.name())),
                candidates_generated: rules.len(),
                candidates_pruned: pruned,
                verified_hypothesis_id: Some(hyp_id),
                verifier_port: verifier.port_name().to_string(),
                verifier_feedback: format!("전항 오차 0 검증 통과: 다음 항 = {pred}"),
                pam_trace_report: pam_rep,
                ppl1_pruned_delta: ppl1_delta,
            };
        }
        cortex.set_l4_hypothesis_status(hyp_id, false);
        let rep = cortex.apply_delayed_reward(Gear16::ZERO, out.penalty_ppl1, None);
        ppl1_delta += rep.total_weight_delta;
        pruned += 1;
    }

    VerifiedSolution {
        verified: false,
        answer: None,
        candidates_generated: rules.len(),
        candidates_pruned: pruned,
        verified_hypothesis_id: None,
        verifier_port: verifier.port_name().to_string(),
        verifier_feedback: "오차 0을 만족하는 정수 수열 규칙이 없습니다 (환각 차단)".to_string(),
        pam_trace_report: TraceUpdateReport::default(),
        ppl1_pruned_delta: ppl1_delta,
    }
}

fn solve_verified_logic(
    cortex: &mut PredictiveCortex,
    verifier: &mut ConstraintVerifierPort,
    facts: &[(String, String)],
    start: &str,
    goal: &str,
) -> VerifiedSolution {
    let fact_refs: Vec<(&str, &str)> = facts.iter().map(|(a, b)| (a.as_str(), b.as_str())).collect();
    let facts_serialized = facts
        .iter()
        .map(|(a, b)| format!("{a}->{b}"))
        .collect::<Vec<_>>()
        .join(";");

    // Build candidate chains: 1) unverified direct-jump hallucination candidate (tested & pruned if invalid),
    // 2) actual L2-L4 rollout proof chain.
    let mut candidate_chains: Vec<Vec<String>> = vec![vec![start.to_string(), goal.to_string()]];
    let rollout = solve_logic_chain(cortex, &fact_refs, start, goal);
    if rollout.solved && rollout.chain != candidate_chains[0] {
        candidate_chains.push(rollout.chain);
    }

    let mut pruned = 0usize;
    let mut ppl1_delta = 0i32;

    for (idx, chain) in candidate_chains.iter().enumerate() {
        let joined = chain.join("->");
        let hyp_id = fnv1a_64(joined.as_bytes()) ^ (idx as u64);
        let mut steps = Vec::new();
        for hop in chain.windows(2) {
            let a = fnv1a_64(hop[0].as_bytes());
            let b = fnv1a_64(hop[1].as_bytes());
            steps.push(TraceEntry {
                tick: cortex.tick,
                layer: LayerId::L3Relation,
                src_key: a,
                dst_key: b,
                phase_delta: TorusCoord::from_hash(a).diff(TorusCoord::from_hash(b)),
                strength: Gear16::ONE,
            });
        }
        cortex.register_l4_hypothesis(GoalHypothesis {
            id: hyp_id,
            depth: (chain.len().saturating_sub(1)).min(8) as u8,
            label: joined.clone(),
            rule_applied: "이행적 논리 연쇄".to_string(),
            goal_coord: TorusCoord::from_hash(fnv1a_64(goal.as_bytes())),
            score_q8: Gear16::HALF,
            steps: steps.clone(),
            ..GoalHypothesis::default()
        });

        let ver_cmd = MotorCommand {
            kind: MotorKind::VerifyCheck,
            text: Some(format!("LOGIC: {facts_serialized} | {start} | {goal} | {joined}")),
            action_id: idx as u8,
            target_coord: None,
            confidence: Gear16::HALF,
        };
        let out = verifier.act(&ver_cmd);
        cortex.trace.clear();
        for s in steps {
            cortex.trace.push(s);
        }

        if out.accepted {
            cortex.set_l4_hypothesis_status(hyp_id, true);
            let pam_rep = cortex.apply_delayed_reward(
                out.reward_pam,
                Gear16::ZERO,
                Some("verified:logic"),
            );
            return VerifiedSolution {
                verified: true,
                answer: Some(chain.join(" → ")),
                candidates_generated: candidate_chains.len(),
                candidates_pruned: pruned,
                verified_hypothesis_id: Some(hyp_id),
                verifier_port: verifier.port_name().to_string(),
                verifier_feedback: out.feedback_text,
                pam_trace_report: pam_rep,
                ppl1_pruned_delta: ppl1_delta,
            };
        }
        cortex.set_l4_hypothesis_status(hyp_id, false);
        let rep = cortex.apply_delayed_reward(Gear16::ZERO, out.penalty_ppl1, None);
        ppl1_delta += rep.total_weight_delta;
        pruned += 1;
    }

    VerifiedSolution {
        verified: false,
        answer: None,
        candidates_generated: candidate_chains.len(),
        candidates_pruned: pruned,
        verified_hypothesis_id: None,
        verifier_port: verifier.port_name().to_string(),
        verifier_feedback: "검증 가능한 논리 증명 경로가 없습니다 (환각 차단)".to_string(),
        pam_trace_report: TraceUpdateReport::default(),
        ppl1_pruned_delta: ppl1_delta,
    }
}

fn solve_verified_maze(
    cortex: &mut PredictiveCortex,
    rng: &mut SplitMix64,
    verifier: &mut ConstraintVerifierPort,
    maze: &GridMaze,
) -> VerifiedSolution {
    // Candidate 0: deliberately illegal direct jump (start -> goal) to prove verifier rejects hallucinations!
    let mut candidate_paths: Vec<Vec<(usize, usize)>> = vec![vec![maze.start, maze.goal]];
    let rollout = solve_maze_with_rollout(cortex, rng, maze, 60);
    if rollout.solved {
        candidate_paths.push(rollout.path);
    }

    let walls_str = maze.format_walls();
    let mut pruned = 0usize;
    let mut ppl1_delta = 0i32;

    for (idx, path) in candidate_paths.iter().enumerate() {
        let path_str = path
            .iter()
            .map(|(x, y)| format!("{x},{y}"))
            .collect::<Vec<_>>()
            .join(";");
        let hyp_id = fnv1a_64(path_str.as_bytes()) ^ (idx as u64);
        let mut steps = Vec::new();
        for pair in path.windows(2) {
            let a = GridMaze::state_key(pair[0]);
            let b = GridMaze::state_key(pair[1]);
            steps.push(TraceEntry {
                tick: cortex.tick,
                layer: LayerId::L3Relation,
                src_key: a,
                dst_key: b,
                phase_delta: GridMaze::state_coord(pair[0]).diff(GridMaze::state_coord(pair[1])),
                strength: Gear16::ONE,
            });
        }
        cortex.register_l4_hypothesis(GoalHypothesis {
            id: hyp_id,
            depth: (path.len().saturating_sub(1)).min(8) as u8,
            label: format!("maze_path({} steps)", path.len().saturating_sub(1)),
            rule_applied: "미로 인접 전이 검증".to_string(),
            goal_coord: GridMaze::state_coord(maze.goal),
            score_q8: Gear16::HALF,
            steps: steps.clone(),
            ..GoalHypothesis::default()
        });

        let ver_cmd = MotorCommand {
            kind: MotorKind::VerifyCheck,
            text: Some(format!(
                "MAZE: {}x{} | {} | {},{} | {},{} | {}",
                maze.width, maze.height, walls_str, maze.start.0, maze.start.1, maze.goal.0, maze.goal.1, path_str
            )),
            action_id: idx as u8,
            target_coord: Some(GridMaze::state_coord(maze.goal)),
            confidence: Gear16::HALF,
        };
        let out = verifier.act(&ver_cmd);
        cortex.trace.clear();
        for s in steps {
            cortex.trace.push(s);
        }

        if out.accepted {
            cortex.set_l4_hypothesis_status(hyp_id, true);
            let pam_rep = cortex.apply_delayed_reward(
                out.reward_pam,
                Gear16::ZERO,
                Some("verified:maze"),
            );
            return VerifiedSolution {
                verified: true,
                answer: Some(format!("{path:?}")),
                candidates_generated: candidate_paths.len(),
                candidates_pruned: pruned,
                verified_hypothesis_id: Some(hyp_id),
                verifier_port: verifier.port_name().to_string(),
                verifier_feedback: out.feedback_text,
                pam_trace_report: pam_rep,
                ppl1_pruned_delta: ppl1_delta,
            };
        }
        cortex.set_l4_hypothesis_status(hyp_id, false);
        let rep = cortex.apply_delayed_reward(Gear16::ZERO, out.penalty_ppl1, None);
        ppl1_delta += rep.total_weight_delta;
        pruned += 1;
    }

    VerifiedSolution {
        verified: false,
        answer: None,
        candidates_generated: candidate_paths.len(),
        candidates_pruned: pruned,
        verified_hypothesis_id: None,
        verifier_port: verifier.port_name().to_string(),
        verifier_feedback: "검증된 미로 경로를 찾지 못했습니다 (환각 차단)".to_string(),
        pam_trace_report: TraceUpdateReport::default(),
        ppl1_pruned_delta: ppl1_delta,
    }
}
