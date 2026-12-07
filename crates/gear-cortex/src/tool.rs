//! Unified `SensoryMotorPort` trait abstracting Text CLI, Pure-Integer Calculator,
//! Constraint-Satisfaction Verifier (Zero-Hallucination oracle), and `flypet` 3D environments.

use crate::gear::{fnv1a_64, Gear16, MultiEpgTorus, TorusCoord};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeSet, VecDeque};

/// Modality tag of an incoming sensory observation.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum SensoryChannel {
    Text,
    ToolResult,
    EmbodiedEnv,
}

/// Observation produced by any [`SensoryMotorPort`] implementation.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SensoryPacket {
    pub channel: SensoryChannel,
    pub text: Option<String>,
    pub symbol_key: u64,
    pub torus_hint: Option<MultiEpgTorus>,
    pub reward_pam: Gear16,
    pub penalty_ppl1: Gear16,
}

/// Motor intent category emitted by `GearCortex`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum MotorKind {
    Utterance,
    ToolEval,
    VerifyCheck,
    MathVerify,
    PhysicsVerify,
    EnvAction,
}

/// Action command sent from `GearCortex` to a [`SensoryMotorPort`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MotorCommand {
    pub kind: MotorKind,
    pub text: Option<String>,
    pub action_id: u8,
    pub target_coord: Option<TorusCoord>,
    pub confidence: Gear16,
}

/// Immediate feedback returned by a [`SensoryMotorPort`] after executing a [`MotorCommand`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ActionOutcome {
    pub accepted: bool,
    pub feedback_text: String,
    pub reward_pam: Gear16,
    pub penalty_ppl1: Gear16,
    pub next_observation: Option<SensoryPacket>,
}

/// Unified I/O port trait allowing text CLIs, calculators/verifiers, or `flypet` 3D worlds
/// to plug into the exact same `GearCortex` cognitive loop.
pub trait SensoryMotorPort {
    fn port_name(&self) -> &str;
    fn sense(&mut self) -> Option<SensoryPacket>;
    fn act(&mut self, command: &MotorCommand) -> ActionOutcome;
}

/// Buffered text-CLI port for interactive shells and scripted dialogue tests.
#[derive(Debug, Clone, Default)]
pub struct TextCliPort {
    pub inbox: VecDeque<String>,
    pub outbox: Vec<String>,
}

impl TextCliPort {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn push_input(&mut self, line: impl Into<String>) {
        self.inbox.push_back(line.into());
    }
}

impl SensoryMotorPort for TextCliPort {
    fn port_name(&self) -> &str {
        "text-cli"
    }

    fn sense(&mut self) -> Option<SensoryPacket> {
        let line = self.inbox.pop_front()?;
        let key = fnv1a_64(line.as_bytes());
        Some(SensoryPacket {
            channel: SensoryChannel::Text,
            text: Some(line),
            symbol_key: key,
            torus_hint: None,
            reward_pam: Gear16::ZERO,
            penalty_ppl1: Gear16::ZERO,
        })
    }

    fn act(&mut self, command: &MotorCommand) -> ActionOutcome {
        let msg = command.text.clone().unwrap_or_default();
        self.outbox.push(msg.clone());
        ActionOutcome {
            accepted: true,
            feedback_text: msg,
            reward_pam: Gear16::from_raw(48),
            penalty_ppl1: Gear16::ZERO,
            next_observation: None,
        }
    }
}

/// Pure-integer arithmetic tool port (`+`, `-`, `*`, `/`, `%`, parentheses — zero floats).
#[derive(Debug, Clone, Default)]
pub struct IntegerCalcPort {
    pub queue: VecDeque<String>,
    pub last_result: Option<Result<i64, String>>,
}

impl IntegerCalcPort {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn enqueue_expr(&mut self, expr: impl Into<String>) {
        self.queue.push_back(expr.into());
    }
}

impl SensoryMotorPort for IntegerCalcPort {
    fn port_name(&self) -> &str {
        "integer-calc"
    }

    fn sense(&mut self) -> Option<SensoryPacket> {
        let expr = self.queue.pop_front()?;
        let key = fnv1a_64(expr.as_bytes());
        Some(SensoryPacket {
            channel: SensoryChannel::ToolResult,
            text: Some(expr),
            symbol_key: key,
            torus_hint: None,
            reward_pam: Gear16::ZERO,
            penalty_ppl1: Gear16::ZERO,
        })
    }

    fn act(&mut self, command: &MotorCommand) -> ActionOutcome {
        let expr = command.text.as_deref().unwrap_or("").trim();
        let res = eval_integer_expr(expr);
        self.last_result = Some(res.clone());
        match res {
            Ok(val) => {
                let coord = TorusCoord::from_integer(val);
                let torus = MultiEpgTorus::encode_coord(coord, Gear16::ONE);
                ActionOutcome {
                    accepted: true,
                    feedback_text: format!("{expr} = {val}"),
                    reward_pam: Gear16::from_raw(192),
                    penalty_ppl1: Gear16::ZERO,
                    next_observation: Some(SensoryPacket {
                        channel: SensoryChannel::ToolResult,
                        text: Some(val.to_string()),
                        symbol_key: fnv1a_64(&val.to_le_bytes()),
                        torus_hint: Some(torus),
                        reward_pam: Gear16::from_raw(128),
                        penalty_ppl1: Gear16::ZERO,
                    }),
                }
            }
            Err(err) => ActionOutcome {
                accepted: false,
                feedback_text: format!("계산 오류: {err}"),
                reward_pam: Gear16::ZERO,
                penalty_ppl1: Gear16::from_raw(180),
                next_observation: None,
            },
        }
    }
}

/// Deterministic constraint-satisfaction & arithmetic verifier port powering Zero-Hallucination
/// Verified Rollout (`EQ:`, `LOGIC:`, `MAZE:` verification commands).
#[derive(Debug, Clone, Default)]
pub struct ConstraintVerifierPort {
    pub checks_run: u64,
    pub checks_passed: u64,
    pub checks_rejected: u64,
}

impl ConstraintVerifierPort {
    pub fn new() -> Self {
        Self::default()
    }

    fn verify_eq(&self, payload: &str) -> Result<String, String> {
        let (lhs, rhs) = payload
            .split_once("==")
            .ok_or_else(|| "등호 '==' 가 필요합니다".to_string())?;
        let lv = eval_integer_expr(lhs.trim())?;
        let rv = eval_integer_expr(rhs.trim())?;
        if lv == rv {
            Ok(format!("검증 통과: {} == {} ({lv})", lhs.trim(), rhs.trim()))
        } else {
            Err(format!("등식 불일치: 좌변={lv} != 우변={rv}"))
        }
    }

    fn verify_logic(&self, payload: &str) -> Result<String, String> {
        // Format: `<a->b;b->c> | <start> | <goal> | <n0->n1->...>`
        let parts: Vec<&str> = payload.split('|').map(str::trim).collect();
        if parts.len() != 4 {
            return Err("LOGIC 검증 형식 오류".to_string());
        }
        let mut allowed = BTreeSet::<(String, String)>::new();
        for fact in parts[0].split(';').map(str::trim).filter(|s| !s.is_empty()) {
            if let Some((a, b)) = fact.split_once("->") {
                allowed.insert((a.trim().to_string(), b.trim().to_string()));
            }
        }
        let expected_start = parts[1];
        let expected_goal = parts[2];
        let chain: Vec<&str> = parts[3]
            .split("->")
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .collect();
        if chain.len() < 2 {
            return Err("증명 경로가 비어 있습니다".to_string());
        }
        if chain.first().copied() != Some(expected_start) || chain.last().copied() != Some(expected_goal) {
            return Err("시작/목표 노드가 일치하지 않습니다".to_string());
        }
        for hop in chain.windows(2) {
            if !allowed.contains(&(hop[0].to_string(), hop[1].to_string())) {
                return Err(format!("근거 없는 추론 단계(환각): {} -> {}", hop[0], hop[1]));
            }
        }
        Ok(format!("논리 연쇄 검증 통과 ({}단계)", chain.len() - 1))
    }

    fn verify_maze(&self, payload: &str) -> Result<String, String> {
        // Format: `<w>x<h> | <wx,wy;...> | <sx,sy> | <gx,gy> | <x0,y0;x1,y1;...>`
        let parts: Vec<&str> = payload.split('|').map(str::trim).collect();
        if parts.len() != 5 {
            return Err("MAZE 검증 형식 오류".to_string());
        }
        let (ws, hs) = parts[0]
            .split_once('x')
            .ok_or_else(|| "격자 크기 형식 오류".to_string())?;
        let w: usize = ws.parse().map_err(|_| "너비 파싱 오류".to_string())?;
        let h: usize = hs.parse().map_err(|_| "높이 파싱 오류".to_string())?;

        let mut walls = BTreeSet::<(usize, usize)>::new();
        for item in parts[1].split(';').map(str::trim).filter(|s| !s.is_empty()) {
            walls.insert(parse_xy(item)?);
        }
        let start = parse_xy(parts[2])?;
        let goal = parse_xy(parts[3])?;
        let mut path = Vec::new();
        for item in parts[4].split(';').map(str::trim).filter(|s| !s.is_empty()) {
            path.push(parse_xy(item)?);
        }
        if path.first().copied() != Some(start) || path.last().copied() != Some(goal) {
            return Err("미로 경로의 출발/도착 좌표 불일치".to_string());
        }
        for &(x, y) in &path {
            if x >= w || y >= h || walls.contains(&(x, y)) {
                return Err(format!("벽/범위 위반 좌표: ({x},{y})"));
            }
        }
        for pair in path.windows(2) {
            let manhattan = pair[0].0.abs_diff(pair[1].0) + pair[0].1.abs_diff(pair[1].1);
            if manhattan != 1 {
                return Err(format!("비연속 이동(텔레포트 환각): {:?} -> {:?}", pair[0], pair[1]));
            }
        }
        Ok(format!("미로 경로 검증 통과 ({}스텝)", path.len() - 1))
    }
}

fn parse_xy(s: &str) -> Result<(usize, usize), String> {
    let (xs, ys) = s
        .split_once(',')
        .ok_or_else(|| format!("좌표 형식 오류: '{s}'"))?;
    let x = xs.trim().parse::<usize>().map_err(|_| format!("x 파싱 오류: '{xs}'"))?;
    let y = ys.trim().parse::<usize>().map_err(|_| format!("y 파싱 오류: '{ys}'"))?;
    Ok((x, y))
}

impl SensoryMotorPort for ConstraintVerifierPort {
    fn port_name(&self) -> &str {
        "constraint-verifier"
    }

    fn sense(&mut self) -> Option<SensoryPacket> {
        None
    }

    fn act(&mut self, command: &MotorCommand) -> ActionOutcome {
        self.checks_run = self.checks_run.saturating_add(1);
        let text = command.text.as_deref().unwrap_or("").trim();
        let res = if let Some(rest) = text.strip_prefix("EQ:") {
            self.verify_eq(rest.trim())
        } else if let Some(rest) = text.strip_prefix("LOGIC:") {
            self.verify_logic(rest.trim())
        } else if let Some(rest) = text.strip_prefix("MAZE:") {
            self.verify_maze(rest.trim())
        } else {
            Err("지원하지 않는 검증 명령 접두사".to_string())
        };

        match res {
            Ok(msg) => {
                self.checks_passed = self.checks_passed.saturating_add(1);
                ActionOutcome {
                    accepted: true,
                    feedback_text: msg,
                    reward_pam: Gear16::from_raw(240),
                    penalty_ppl1: Gear16::ZERO,
                    next_observation: None,
                }
            }
            Err(err) => {
                self.checks_rejected = self.checks_rejected.saturating_add(1);
                ActionOutcome {
                    accepted: false,
                    feedback_text: err,
                    reward_pam: Gear16::ZERO,
                    penalty_ppl1: Gear16::from_raw(208),
                    next_observation: None,
                }
            }
        }
    }
}

/// Pure-integer embodied port mirroring `flypet`'s 4 goal slots (`0:Owner, 1:Toy, 2:Food, 3:Door`)
/// without any 3D/WASM/pet crate dependencies.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct FlyPetEnvPort {
    pub pos_q8: [i32; 2],
    pub goal_slot: u8,
    pub hunger_q8: i16,
    pub valence_q8: i16,
    pub last_action: u8,
    pub pending_stimulus: Option<u8>,
}

impl Default for FlyPetEnvPort {
    fn default() -> Self {
        Self {
            pos_q8: [0, 0],
            goal_slot: 0,
            hunger_q8: 64,
            valence_q8: 64,
            last_action: 0,
            pending_stimulus: None,
        }
    }
}

impl FlyPetEnvPort {
    pub fn new() -> Self {
        Self::default()
    }

    /// Queue an incoming embodied action stimulus (`1:Call, 2:Pet, 3:Treat, 4:Play, 5:Startle`).
    pub fn queue_stimulus(&mut self, stim_code: u8) {
        self.pending_stimulus = Some(stim_code);
    }
}

impl SensoryMotorPort for FlyPetEnvPort {
    fn port_name(&self) -> &str {
        "flypet-embodied"
    }

    fn sense(&mut self) -> Option<SensoryPacket> {
        let stim = self.pending_stimulus.take()?;
        let coord = TorusCoord::new([
            (self.pos_q8[0] / 32) as i64,
            (self.pos_q8[1] / 32) as i64,
            stim as i64,
            self.goal_slot as i64,
            (self.hunger_q8 / 16) as i64,
            (self.valence_q8 / 16) as i64,
            ((self.pos_q8[0] + self.pos_q8[1]) / 32) as i64,
            self.last_action as i64,
            ((self.pos_q8[0] - self.pos_q8[1]) / 32) as i64,
            (self.hunger_q8 + self.valence_q8) as i64,
            (stim as i64) * 3 + (self.goal_slot as i64),
            (self.last_action as i64) * 5 + (stim as i64),
        ]);
        let torus = MultiEpgTorus::encode_coord(coord, Gear16::ONE);
        let key = fnv1a_64(&[stim, self.goal_slot]);
        Some(SensoryPacket {
            channel: SensoryChannel::EmbodiedEnv,
            text: None,
            symbol_key: key,
            torus_hint: Some(torus),
            reward_pam: if matches!(stim, 1..=4) {
                Gear16::from_raw(128)
            } else {
                Gear16::ZERO
            },
            penalty_ppl1: if stim == 5 {
                Gear16::from_raw(192)
            } else {
                Gear16::ZERO
            },
        })
    }

    fn act(&mut self, command: &MotorCommand) -> ActionOutcome {
        self.last_action = command.action_id;
        self.goal_slot = command.action_id % 4;
        match self.goal_slot {
            0 => {
                self.pos_q8[0] = self.pos_q8[0].saturating_add(32);
                self.valence_q8 = self.valence_q8.saturating_add(16).clamp(-256, 256);
            }
            1 => {
                self.pos_q8[1] = self.pos_q8[1].saturating_add(48);
                self.valence_q8 = self.valence_q8.saturating_add(12).clamp(-256, 256);
            }
            2 => {
                self.hunger_q8 = self.hunger_q8.saturating_sub(32).clamp(0, 256);
                self.valence_q8 = self.valence_q8.saturating_add(20).clamp(-256, 256);
            }
            _ => {
                self.pos_q8[0] = self.pos_q8[0].saturating_sub(24);
            }
        }
        ActionOutcome {
            accepted: true,
            feedback_text: format!(
                "flypet slot={} pos=({},{}) hunger={} valence={}",
                self.goal_slot, self.pos_q8[0], self.pos_q8[1], self.hunger_q8, self.valence_q8
            ),
            reward_pam: Gear16::from_raw(96),
            penalty_ppl1: Gear16::ZERO,
            next_observation: None,
        }
    }
}

/// Pure-integer recursive-descent arithmetic evaluator (`+`, `-`, `*`, `/`, `%`, unary `-`, parens).
pub fn eval_integer_expr(input: &str) -> Result<i64, String> {
    let tokens = tokenize_expr(input)?;
    if tokens.is_empty() {
        return Err("빈 수식".to_string());
    }
    let mut pos = 0usize;
    let val = parse_add_sub(&tokens, &mut pos)?;
    if pos != tokens.len() {
        return Err("남은 토큰이 있습니다".to_string());
    }
    Ok(val)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ExprTok {
    Num(i64),
    Plus,
    Minus,
    Star,
    Slash,
    Percent,
    LParen,
    RParen,
}

fn tokenize_expr(input: &str) -> Result<Vec<ExprTok>, String> {
    let mut out = Vec::new();
    let bytes = input.as_bytes();
    let mut i = 0usize;
    while i < bytes.len() {
        let b = bytes[i];
        if b.is_ascii_whitespace() {
            i += 1;
            continue;
        }
        if b.is_ascii_digit() {
            let start = i;
            while i < bytes.len() && bytes[i].is_ascii_digit() {
                i += 1;
            }
            let s = std::str::from_utf8(&bytes[start..i]).map_err(|_| "UTF-8 오류".to_string())?;
            let n = s.parse::<i64>().map_err(|_| "정수 범위 초과".to_string())?;
            out.push(ExprTok::Num(n));
            continue;
        }
        let tok = match b {
            b'+' => ExprTok::Plus,
            b'-' => ExprTok::Minus,
            b'*' => ExprTok::Star,
            b'/' => ExprTok::Slash,
            b'%' => ExprTok::Percent,
            b'(' => ExprTok::LParen,
            b')' => ExprTok::RParen,
            _ => return Err(format!("허용되지 않은 문자: '{}'", b as char)),
        };
        out.push(tok);
        i += 1;
    }
    Ok(out)
}

fn parse_add_sub(tokens: &[ExprTok], pos: &mut usize) -> Result<i64, String> {
    let mut lhs = parse_mul_div(tokens, pos)?;
    while *pos < tokens.len() {
        match tokens[*pos] {
            ExprTok::Plus => {
                *pos += 1;
                let rhs = parse_mul_div(tokens, pos)?;
                lhs = lhs.checked_add(rhs).ok_or_else(|| "덧셈 오버플로우".to_string())?;
            }
            ExprTok::Minus => {
                *pos += 1;
                let rhs = parse_mul_div(tokens, pos)?;
                lhs = lhs.checked_sub(rhs).ok_or_else(|| "뺄셈 오버플로우".to_string())?;
            }
            _ => break,
        }
    }
    Ok(lhs)
}

fn parse_mul_div(tokens: &[ExprTok], pos: &mut usize) -> Result<i64, String> {
    let mut lhs = parse_unary(tokens, pos)?;
    while *pos < tokens.len() {
        match tokens[*pos] {
            ExprTok::Star => {
                *pos += 1;
                let rhs = parse_unary(tokens, pos)?;
                lhs = lhs.checked_mul(rhs).ok_or_else(|| "곱셈 오버플로우".to_string())?;
            }
            ExprTok::Slash => {
                *pos += 1;
                let rhs = parse_unary(tokens, pos)?;
                if rhs == 0 {
                    return Err("0으로 나눌 수 없습니다".to_string());
                }
                lhs = lhs.checked_div(rhs).ok_or_else(|| "나눗셈 오버플로우".to_string())?;
            }
            ExprTok::Percent => {
                *pos += 1;
                let rhs = parse_unary(tokens, pos)?;
                if rhs == 0 {
                    return Err("0으로 나머지를 구할 수 없습니다".to_string());
                }
                lhs = lhs.checked_rem(rhs).ok_or_else(|| "나머지 오버플로우".to_string())?;
            }
            _ => break,
        }
    }
    Ok(lhs)
}

fn parse_unary(tokens: &[ExprTok], pos: &mut usize) -> Result<i64, String> {
    if *pos < tokens.len() && tokens[*pos] == ExprTok::Minus {
        *pos += 1;
        let v = parse_unary(tokens, pos)?;
        return v.checked_neg().ok_or_else(|| "부호 반전 오버플로우".to_string());
    }
    parse_primary(tokens, pos)
}

fn parse_primary(tokens: &[ExprTok], pos: &mut usize) -> Result<i64, String> {
    if *pos >= tokens.len() {
        return Err("예기치 않은 수식 끝".to_string());
    }
    match tokens[*pos] {
        ExprTok::Num(n) => {
            *pos += 1;
            Ok(n)
        }
        ExprTok::LParen => {
            *pos += 1;
            let v = parse_add_sub(tokens, pos)?;
            if *pos >= tokens.len() || tokens[*pos] != ExprTok::RParen {
                return Err("닫는 괄호 ')'가 없습니다".to_string());
            }
            *pos += 1;
            Ok(v)
        }
        _ => Err("잘못된 수식 문법".to_string()),
    }
}
