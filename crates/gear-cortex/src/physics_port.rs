//! Pure-integer SI Dimensional Analysis & Conservation-Law Physics Verification Port (`PhysicsPort`).
//!
//! Zero floating-point types (`f32`/`f64`) and zero `unsafe` blocks exist in this module.
//! Implements:
//! 1. Exact SI base dimension vector `DimVec = [i8; 5]` (`[M, L, T, I, Θ]`) and formula
//!    dimensional homogeneity verification (`DIM: F == m*a`, `DIM: E == m*c^2`, `DIM: E == m*v^2/2`).
//! 2. Exact `Rational` (`i128`) momentum & kinetic-energy conservation verification for collisions
//!    (`COLLISION: m1,v1,m2,v2 => v1',v2'`).
//! 3. Bijective, bit-exact time-reversible integer-lattice Stormer-Verlet (symplectic) oscillator
//!    simulator & energy-conservation verifier (`SYMPLECTIC: m,k,q0,p0,steps => q_end,p_end`).

use crate::cortex::{
    ConsolidatedLemma, LayerId, PredictiveCortex, ReasoningDomain, ReasoningStep, ReasoningTree,
    TraceEntry, TraceUpdateReport,
};
use crate::gear::{fnv1a_64, BoundTree, Gear16, MultiEpgTorus, SyntaxTree, TorusCoord};
use crate::math_port::{parse_rational, Rational};
use crate::tool::{
    ActionOutcome, MotorCommand, MotorKind, SensoryChannel, SensoryMotorPort, SensoryPacket,
};
use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
use std::fmt;

/// SI base dimension exponent vector: `[M (mass), L (length), T (time), I (current), Θ (temp)]`.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct DimVec(pub [i8; 5]);

impl DimVec {
    pub const DIMENSIONLESS: Self = Self([0, 0, 0, 0, 0]);
    pub const MASS: Self = Self([1, 0, 0, 0, 0]);
    pub const LENGTH: Self = Self([0, 1, 0, 0, 0]);
    pub const TIME: Self = Self([0, 0, 1, 0, 0]);
    pub const CURRENT: Self = Self([0, 0, 0, 1, 0]);
    pub const TEMP: Self = Self([0, 0, 0, 0, 1]);

    pub const VELOCITY: Self = Self([0, 1, -1, 0, 0]);
    pub const ACCEL: Self = Self([0, 1, -2, 0, 0]);
    pub const FORCE: Self = Self([1, 1, -2, 0, 0]);
    pub const MOMENTUM: Self = Self([1, 1, -1, 0, 0]);
    pub const ENERGY: Self = Self([1, 2, -2, 0, 0]);
    pub const POWER: Self = Self([1, 2, -3, 0, 0]);
    pub const AREA: Self = Self([0, 2, 0, 0, 0]);
    pub const VOLUME: Self = Self([0, 3, 0, 0, 0]);
    pub const DENSITY: Self = Self([1, -3, 0, 0, 0]);
    pub const PRESSURE: Self = Self([1, -1, -2, 0, 0]);
    pub const FREQUENCY: Self = Self([0, 0, -1, 0, 0]);
    pub const CHARGE: Self = Self([0, 0, 1, 1, 0]);
    pub const VOLTAGE: Self = Self([1, 2, -3, -1, 0]);
    pub const RESISTANCE: Self = Self([1, 2, -3, -2, 0]);
    pub const MAGNETIC_B: Self = Self([1, 0, -2, -1, 0]);
    pub const SPRING_K: Self = Self([1, 0, -2, 0, 0]);
    pub const GRAV_G: Self = Self([-1, 3, -2, 0, 0]);
    pub const ANG_MOMENTUM: Self = Self([1, 2, -1, 0, 0]);
    pub const BOLTZMANN: Self = Self([1, 2, -2, 0, -1]);

    pub fn checked_mul(self, rhs: Self) -> Result<Self, String> {
        let mut out = [0i8; 5];
        for (i, slot) in out.iter_mut().enumerate() {
            *slot = self.0[i]
                .checked_add(rhs.0[i])
                .ok_or_else(|| "SI 차원 지수 곱셈 오버플로우".to_string())?;
        }
        Ok(Self(out))
    }

    pub fn checked_div(self, rhs: Self) -> Result<Self, String> {
        let mut out = [0i8; 5];
        for (i, slot) in out.iter_mut().enumerate() {
            *slot = self.0[i]
                .checked_sub(rhs.0[i])
                .ok_or_else(|| "SI 차원 지수 나눗셈 오버플로우".to_string())?;
        }
        Ok(Self(out))
    }

    pub fn checked_pow(self, exp: i8) -> Result<Self, String> {
        let mut out = [0i8; 5];
        for (i, slot) in out.iter_mut().enumerate() {
            *slot = self.0[i]
                .checked_mul(exp)
                .ok_or_else(|| "SI 차원 거듭제곱 오버플로우".to_string())?;
        }
        Ok(Self(out))
    }

    pub const fn is_dimensionless(self) -> bool {
        self.0[0] == 0 && self.0[1] == 0 && self.0[2] == 0 && self.0[3] == 0 && self.0[4] == 0
    }
}

impl fmt::Display for DimVec {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        const LABELS: [&str; 5] = ["M", "L", "T", "I", "Θ"];
        let mut parts = Vec::new();
        for (i, &exp) in self.0.iter().enumerate() {
            if exp != 0 {
                parts.push(format!("{}^{}", LABELS[i], exp));
            }
        }
        if parts.is_empty() {
            f.write_str("1 (무차원)")
        } else {
            f.write_str(&parts.join(" "))
        }
    }
}

/// Lookup built-in SI physical symbol dimensions (`[M, L, T, I, Θ]`).
pub fn lookup_symbol_dim(sym: &str) -> Option<(DimVec, &'static str)> {
    let entry = match sym {
        "m" | "m1" | "m2" | "M" | "mass" => (DimVec::MASS, "질량"),
        "x" | "y" | "z" | "d" | "r" | "h" | "l" | "L" | "s" => (DimVec::LENGTH, "길이/변위"),
        "t" | "dt" => (DimVec::TIME, "시간"),
        "I" => (DimVec::CURRENT, "전류"),
        "T" | "theta" | "K" => (DimVec::TEMP, "절대온도"),
        "v" | "v1" | "v2" | "u" | "c" => (DimVec::VELOCITY, "속도/광속"),
        "a" | "g" => (DimVec::ACCEL, "가속도"),
        "F" => (DimVec::FORCE, "힘"),
        "p" => (DimVec::MOMENTUM, "운동량"),
        "E" | "KE" | "PE" | "U" | "W" | "H" => (DimVec::ENERGY, "에너지/일"),
        "P" => (DimVec::POWER, "일률/전력"),
        "A" => (DimVec::AREA, "넓이"),
        "Vol" => (DimVec::VOLUME, "부피"),
        "rho" => (DimVec::DENSITY, "밀도"),
        "press" => (DimVec::PRESSURE, "압력"),
        "f" | "omega" => (DimVec::FREQUENCY, "진동수/각속도"),
        "q" | "Q" => (DimVec::CHARGE, "전하량"),
        "V" => (DimVec::VOLTAGE, "전압"),
        "R" => (DimVec::RESISTANCE, "전기저항"),
        "B" => (DimVec::MAGNETIC_B, "자기장"),
        "k" => (DimVec::SPRING_K, "용수철 상수"),
        "G" => (DimVec::GRAV_G, "만유인력 상수"),
        "hbar" => (DimVec::ANG_MOMENTUM, "각운동량/플랑크 상수"),
        "kB" => (DimVec::BOLTZMANN, "볼츠만 상수"),
        _ => return None,
    };
    Some(entry)
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum DimTok {
    Ident(String),
    Int(i64),
    Plus,
    Minus,
    Star,
    Slash,
    Caret,
    LParen,
    RParen,
}

fn tokenize_dim(src: &str) -> Result<Vec<DimTok>, String> {
    let chars: Vec<char> = src.chars().collect();
    let mut raw = Vec::new();
    let mut i = 0usize;
    while i < chars.len() {
        let ch = chars[i];
        if ch.is_whitespace() {
            i += 1;
            continue;
        }
        if ch.is_ascii_digit() {
            let start = i;
            while i < chars.len() && chars[i].is_ascii_digit() {
                i += 1;
            }
            let s: String = chars[start..i].iter().collect();
            let v = s.parse::<i64>().map_err(|_| format!("정수 상수 범위 초과: '{s}'"))?;
            raw.push(DimTok::Int(v));
            continue;
        }
        if ch.is_ascii_alphabetic() || ch == '_' {
            let start = i;
            while i < chars.len() && (chars[i].is_ascii_alphanumeric() || chars[i] == '_') {
                i += 1;
            }
            let s: String = chars[start..i].iter().collect();
            raw.push(DimTok::Ident(s));
            continue;
        }
        match ch {
            '+' => raw.push(DimTok::Plus),
            '-' => raw.push(DimTok::Minus),
            '*' => raw.push(DimTok::Star),
            '/' => raw.push(DimTok::Slash),
            '^' => raw.push(DimTok::Caret),
            '(' => raw.push(DimTok::LParen),
            ')' => raw.push(DimTok::RParen),
            _ => return Err(format!("지원하지 않는 물리 수식 문자: '{ch}'")),
        }
        i += 1;
    }

    // Insert implicit multiplication between e.g. `2m`, `(m*v)c`.
    let mut out = Vec::with_capacity(raw.len() * 2);
    for tok in raw {
        if let Some(prev) = out.last() {
            let prev_val = matches!(prev, DimTok::Int(_) | DimTok::Ident(_) | DimTok::RParen);
            let cur_val = matches!(tok, DimTok::Ident(_) | DimTok::LParen);
            if prev_val && cur_val {
                out.push(DimTok::Star);
            }
        }
        out.push(tok);
    }
    Ok(out)
}

struct DimParser {
    toks: Vec<DimTok>,
    pos: usize,
}

impl DimParser {
    fn peek(&self) -> Option<&DimTok> {
        self.toks.get(self.pos)
    }

    fn bump(&mut self) -> Option<DimTok> {
        let t = self.toks.get(self.pos).cloned()?;
        self.pos += 1;
        Some(t)
    }

    fn parse_expr(&mut self) -> Result<(DimVec, SyntaxTree), String> {
        let (ld, mut lt) = self.parse_term()?;
        while let Some(tok) = self.peek() {
            let op = match tok {
                DimTok::Plus => "+",
                DimTok::Minus => "-",
                _ => break,
            };
            self.bump();
            let (rd, rt) = self.parse_term()?;
            if ld != rd {
                return Err(format!("덧셈/뺄셈 차원 불일치: [{ld}] {op} [{rd}]"));
            }
            lt = SyntaxTree::op(op, lt, rt);
        }
        Ok((ld, lt))
    }

    fn parse_term(&mut self) -> Result<(DimVec, SyntaxTree), String> {
        let (mut ld, mut lt) = self.parse_unary()?;
        while let Some(tok) = self.peek() {
            let op = match tok {
                DimTok::Star => "*",
                DimTok::Slash => "/",
                _ => break,
            };
            self.bump();
            let (rd, rt) = self.parse_unary()?;
            ld = if op == "*" {
                ld.checked_mul(rd)?
            } else {
                ld.checked_div(rd)?
            };
            lt = SyntaxTree::op(op, lt, rt);
        }
        Ok((ld, lt))
    }

    fn parse_unary(&mut self) -> Result<(DimVec, SyntaxTree), String> {
        match self.peek() {
            Some(DimTok::Plus) => {
                self.bump();
                self.parse_unary()
            }
            Some(DimTok::Minus) => {
                self.bump();
                let (d, t) = self.parse_unary()?;
                Ok((d, SyntaxTree::op("neg", SyntaxTree::leaf("0"), t)))
            }
            _ => self.parse_power(),
        }
    }

    fn parse_power(&mut self) -> Result<(DimVec, SyntaxTree), String> {
        let (base_d, base_t) = self.parse_atom()?;
        if matches!(self.peek(), Some(DimTok::Caret)) {
            self.bump();
            let sign = if matches!(self.peek(), Some(DimTok::Minus)) {
                self.bump();
                -1i64
            } else {
                if matches!(self.peek(), Some(DimTok::Plus)) {
                    self.bump();
                }
                1i64
            };
            let exp_val = match self.bump() {
                Some(DimTok::Int(n)) => sign * n,
                Some(DimTok::LParen) => {
                    let s2 = if matches!(self.peek(), Some(DimTok::Minus)) {
                        self.bump();
                        -1i64
                    } else {
                        1i64
                    };
                    let n = match self.bump() {
                        Some(DimTok::Int(v)) => s2 * v,
                        other => return Err(format!("차원 지수는 정수여야 합니다: {other:?}")),
                    };
                    if !matches!(self.bump(), Some(DimTok::RParen)) {
                        return Err("지수 괄호 ')'가 누락되었습니다".to_string());
                    }
                    sign * n
                }
                other => return Err(format!("차원 거듭제곱 지수는 정수여야 합니다: {other:?}")),
            };
            let exp_i8 = i8::try_from(exp_val)
                .map_err(|_| format!("차원 지수 범위 초과: {exp_val}"))?;
            let res_d = base_d.checked_pow(exp_i8)?;
            Ok((res_d, SyntaxTree::op("^", base_t, SyntaxTree::leaf(exp_i8.to_string()))))
        } else {
            Ok((base_d, base_t))
        }
    }

    fn parse_atom(&mut self) -> Result<(DimVec, SyntaxTree), String> {
        match self.bump() {
            Some(DimTok::Int(n)) => Ok((DimVec::DIMENSIONLESS, SyntaxTree::leaf(n.to_string()))),
            Some(DimTok::Ident(name)) => {
                let (dim, _) = lookup_symbol_dim(&name)
                    .ok_or_else(|| format!("등록되지 않은 물리 기호: '{name}'"))?;
                Ok((dim, SyntaxTree::leaf(name)))
            }
            Some(DimTok::LParen) => {
                let res = self.parse_expr()?;
                if !matches!(self.bump(), Some(DimTok::RParen)) {
                    return Err("닫는 괄호 ')'가 누락되었습니다".to_string());
                }
                Ok(res)
            }
            other => Err(format!("예기치 않은 물리 수식 토큰: {other:?}")),
        }
    }
}

/// Evaluate SI dimensions of a physical formula expression and build its `(Op, Left, Right)` tree.
pub fn eval_dim_expr(expr: &str) -> Result<(DimVec, SyntaxTree), String> {
    let toks = tokenize_dim(expr)?;
    if toks.is_empty() {
        return Err("비어 있는 물리 공식입니다".to_string());
    }
    let mut parser = DimParser { toks, pos: 0 };
    let res = parser.parse_expr()?;
    if parser.pos != parser.toks.len() {
        return Err(format!("해석되지 않은 잔여 토큰: {:?}", &parser.toks[parser.pos..]));
    }
    Ok(res)
}

// ============================================================================
// Pure-Integer Bijective Symplectic Lattice Simulator (Stormer-Verlet on Z^2)
// ============================================================================

/// Symplectic oscillator state `(q, p)` on the integer phase-space lattice `Z^2`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct SymplecticState {
    pub q: i64,
    pub p: i64,
}

/// Reversible integer-lattice Stormer-Verlet harmonic oscillator (`H = p^2/(2m) + k*q^2/2`).
/// Because every sub-step is a pure shear on `Z^2`, stepping forward `N` steps and reversing
/// `N` steps returns to `(q0, p0)` with **exact zero drift**, while bounding energy tightly.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct SymplecticOscillator {
    pub mass: i64,
    pub spring_k: i64,
    pub step_scale: i64,
}

#[inline]
fn round_div_i64(num: i64, den: i64) -> i64 {
    if den == 0 {
        return 0;
    }
    let half = den / 2;
    if num >= 0 {
        (num + half) / den
    } else {
        (num - half) / den
    }
}

impl SymplecticOscillator {
    pub fn new(mass: i64, spring_k: i64) -> Result<Self, String> {
        if mass <= 0 || spring_k <= 0 {
            return Err("질량 m과 용수철 상수 k는 양의 정수여야 합니다".to_string());
        }
        Ok(Self {
            mass,
            spring_k,
            step_scale: 16,
        })
    }

    /// Scaled integer mechanical energy `2 * m * E(q, p) = p^2 + m * k * q^2`.
    pub fn scaled_energy(self, s: SymplecticState) -> i128 {
        let p2 = (s.p as i128) * (s.p as i128);
        let q2 = (s.q as i128) * (s.q as i128);
        p2 + (self.mass as i128) * (self.spring_k as i128) * q2
    }

    #[inline]
    fn kick(self, q: i64) -> i64 {
        round_div_i64(self.spring_k.saturating_mul(q), 2 * self.step_scale)
    }

    #[inline]
    fn drift(self, p_half: i64) -> i64 {
        round_div_i64(p_half, self.mass.saturating_mul(self.step_scale))
    }

    /// One bijective Kick-Drift-Kick symplectic step forward on `Z^2`.
    pub fn step_forward(self, s: SymplecticState) -> SymplecticState {
        let p_half = s.p.saturating_sub(self.kick(s.q));
        let q_next = s.q.saturating_add(self.drift(p_half));
        let p_next = p_half.saturating_sub(self.kick(q_next));
        SymplecticState {
            q: q_next,
            p: p_next,
        }
    }

    /// Exact algebraic inverse of [`Self::step_forward`] (`step_backward(step_forward(s)) == s`).
    pub fn step_backward(self, s: SymplecticState) -> SymplecticState {
        let p_half = s.p.saturating_add(self.kick(s.q));
        let q_prev = s.q.saturating_sub(self.drift(p_half));
        let p_prev = p_half.saturating_add(self.kick(q_prev));
        SymplecticState {
            q: q_prev,
            p: p_prev,
        }
    }

    /// Simulate `steps` forward and measure max energy drift + exact reverse-time round-trip.
    pub fn simulate(
        self,
        init: SymplecticState,
        steps: usize,
    ) -> (SymplecticState, SymplecticState, i128, i128) {
        let e0 = self.scaled_energy(init);
        let mut cur = init;
        let mut max_drift: i128 = 0;
        for _ in 0..steps {
            cur = self.step_forward(cur);
            let e = self.scaled_energy(cur);
            let d = (e - e0).abs();
            if d > max_drift {
                max_drift = d;
            }
        }
        let end_state = cur;
        for _ in 0..steps {
            cur = self.step_backward(cur);
        }
        (end_state, cur, e0, max_drift)
    }
}

// ============================================================================
// PhysicsPort (SensoryMotorPort implementation)
// ============================================================================

/// Pure-integer SI dimensional consistency & conservation-law physics verifier implementing
/// [`SensoryMotorPort`] (`DIM:`, `COLLISION:`, `SYMPLECTIC:`).
#[derive(Debug, Clone, Default)]
pub struct PhysicsPort {
    pub queue: VecDeque<String>,
    pub checks_run: u64,
    pub checks_passed: u64,
    pub checks_rejected: u64,
}

impl PhysicsPort {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn enqueue_check(&mut self, cmd: impl Into<String>) {
        self.queue.push_back(cmd.into());
    }

    fn verify_dim(&self, payload: &str) -> Result<String, String> {
        let (lhs, rhs) = payload
            .split_once("==")
            .or_else(|| payload.split_once('='))
            .ok_or_else(|| "DIM 형식 오류: 'lhs == rhs'가 필요합니다".to_string())?;
        let (ld, _) = eval_dim_expr(lhs.trim())?;
        let (rd, _) = eval_dim_expr(rhs.trim())?;
        if ld == rd {
            Ok(format!("SI 차원 정합 통과: 좌변 [{ld}] == 우변 [{rd}]"))
        } else {
            Err(format!("SI 차원 불일치 기각: 좌변 [{ld}] != 우변 [{rd}]"))
        }
    }

    fn verify_collision(&self, payload: &str) -> Result<String, String> {
        // Format: `m1,v1,m2,v2 => v1',v2'`
        let (before, after) = payload
            .split_once("=>")
            .ok_or_else(|| "COLLISION 형식 오류: 'm1,v1,m2,v2 => v1p,v2p'".to_string())?;
        let b: Vec<Rational> = before
            .split(',')
            .map(parse_rational)
            .collect::<Result<Vec<_>, _>>()?;
        let a: Vec<Rational> = after
            .split(',')
            .map(parse_rational)
            .collect::<Result<Vec<_>, _>>()?;
        if b.len() != 4 || a.len() != 2 {
            return Err("COLLISION 인자 개수가 올바르지 않습니다".to_string());
        }
        let (m1, v1, m2, v2) = (b[0], b[1], b[2], b[3]);
        let (v1p, v2p) = (a[0], a[1]);
        if m1 <= Rational::ZERO || m2 <= Rational::ZERO {
            return Err("질량은 양수여야 합니다".to_string());
        }

        // 1. Exact momentum conservation: m1*v1 + m2*v2 == m1*v1' + m2*v2'
        let p_before = m1.checked_mul(v1)?.checked_add(m2.checked_mul(v2)?)?;
        let p_after = m1.checked_mul(v1p)?.checked_add(m2.checked_mul(v2p)?)?;
        if p_before != p_after {
            return Err(format!(
                "운동량 보존법칙 위반: 충돌 전 P={p_before} != 충돌 후 P'={p_after}"
            ));
        }

        // 2. Exact kinetic energy conservation: m1*v1^2 + m2*v2^2 == m1*v1'^2 + m2*v2'^2
        let ke2_before = m1
            .checked_mul(v1.checked_pow(2)?)?
            .checked_add(m2.checked_mul(v2.checked_pow(2)?)?)?;
        let ke2_after = m1
            .checked_mul(v1p.checked_pow(2)?)?
            .checked_add(m2.checked_mul(v2p.checked_pow(2)?)?)?;
        if ke2_before != ke2_after {
            return Err(format!(
                "운동에너지 보존법칙 위반: 충돌 전 2K={ke2_before} != 충돌 후 2K'={ke2_after}"
            ));
        }

        let ke_before = ke2_before.checked_div(Rational::from_int(2))?;
        Ok(format!(
            "탄성 충돌 보존법칙 통과: 운동량 P={p_before} 보존, 운동에너지 K={ke_before} 보존 (v1'={v1p}, v2'={v2p})"
        ))
    }

    fn verify_symplectic(&self, payload: &str) -> Result<String, String> {
        // Format: `m,k,q0,p0,steps => q_end,p_end`
        let (cfg, claimed) = payload
            .split_once("=>")
            .ok_or_else(|| "SYMPLECTIC 형식 오류: 'm,k,q0,p0,steps => q_end,p_end'".to_string())?;
        let c: Vec<i64> = cfg
            .split(',')
            .map(|s| s.trim().parse::<i64>().map_err(|_| format!("정수 파싱 오류: '{s}'")))
            .collect::<Result<Vec<_>, _>>()?;
        let t: Vec<i64> = claimed
            .split(',')
            .map(|s| s.trim().parse::<i64>().map_err(|_| format!("정수 파싱 오류: '{s}'")))
            .collect::<Result<Vec<_>, _>>()?;
        if c.len() != 5 || t.len() != 2 {
            return Err("SYMPLECTIC 인자 개수가 올바르지 않습니다".to_string());
        }
        let osc = SymplecticOscillator::new(c[0], c[1])?;
        let init = SymplecticState { q: c[2], p: c[3] };
        let steps = (c[4].max(0) as usize).min(4096);
        let prop = SymplecticState { q: t[0], p: t[1] };

        let (actual_end, reversed, e0, max_drift) = osc.simulate(init, steps);
        let prop_e = osc.scaled_energy(prop);
        let prop_drift = (prop_e - e0).abs();

        // First check whether proposed state violates energy conservation (> 5% of initial energy).
        if e0 > 0 && prop_drift * 100 > e0 * 5 {
            return Err(format!(
                "심플렉틱 에너지 보존법칙 위반: 초기 2mE={e0} vs 가설 2mE={prop_e} (편차 {prop_drift})"
            ));
        }
        if prop != actual_end {
            return Err(format!(
                "심플렉틱 궤적 불일치: 가설 ({},{}) != 이산 해밀턴 궤적 ({},{})",
                prop.q, prop.p, actual_end.q, actual_end.p
            ));
        }
        if reversed != init {
            return Err("시간 가역성 검증 실패".to_string());
        }
        Ok(format!(
            "심플렉틱 보존 검증 통과: {steps}스텝 후 (q={}, p={}), 시간가역 오차=0, 2mE={e0} (최대편차 {max_drift})",
            actual_end.q, actual_end.p
        ))
    }
}

impl SensoryMotorPort for PhysicsPort {
    fn port_name(&self) -> &str {
        "physics-verifier"
    }

    fn sense(&mut self) -> Option<SensoryPacket> {
        let cmd = self.queue.pop_front()?;
        let key = fnv1a_64(cmd.as_bytes());
        Some(SensoryPacket {
            channel: SensoryChannel::ToolResult,
            text: Some(cmd),
            symbol_key: key,
            torus_hint: None,
            reward_pam: Gear16::ZERO,
            penalty_ppl1: Gear16::ZERO,
        })
    }

    fn act(&mut self, command: &MotorCommand) -> ActionOutcome {
        self.checks_run = self.checks_run.saturating_add(1);
        let text = command.text.as_deref().unwrap_or("").trim();
        let res = if let Some(rest) = text.strip_prefix("DIM:") {
            self.verify_dim(rest.trim())
        } else if let Some(rest) = text.strip_prefix("COLLISION:") {
            self.verify_collision(rest.trim())
        } else if let Some(rest) = text.strip_prefix("SYMPLECTIC:") {
            self.verify_symplectic(rest.trim())
        } else {
            Err("지원하지 않는 PhysicsPort 명령 접두사".to_string())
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

// ============================================================================
// L4 Verified Tree Rollout for Physics (/physics <공식 또는 시나리오>)
// ============================================================================

/// Structured physics reasoning scenario parsed from `/physics <입력>`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum PhysicsProblem {
    /// Dimensional analysis formula consistency check (`F == m*a`, `E == m*v^2/2`, `E == m*v`).
    Formula { lhs: String, rhs: String },
    /// 1D elastic collision solved & verified against momentum + kinetic energy conservation.
    ElasticCollision {
        m1: Rational,
        v1: Rational,
        m2: Rational,
        v2: Rational,
        claimed: Option<(Rational, Rational)>,
    },
    /// Reversible integer-lattice symplectic harmonic oscillator trajectory verification.
    SymplecticOscillator {
        mass: i64,
        spring_k: i64,
        q0: i64,
        p0: i64,
        steps: usize,
    },
}

/// Complete verified physics result returned by [`solve_physics_verified`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PhysicsProofResult {
    pub verified: bool,
    pub answer: Option<String>,
    pub branches_explored: usize,
    pub branches_pruned: usize,
    pub pam_trace_report: TraceUpdateReport,
    pub ppl1_pruned_delta: i32,
    pub reasoning_tree: ReasoningTree,
}

fn extract_kv_map(rest: &str) -> std::collections::BTreeMap<String, String> {
    let mut map = std::collections::BTreeMap::new();
    for tok in rest.split(|c: char| c.is_whitespace() || c == ',').filter(|s| !s.is_empty()) {
        if let Some((k, v)) = tok.split_once('=') {
            map.insert(k.trim().to_lowercase(), v.trim().to_string());
        }
    }
    map
}

/// Parse CLI `/physics <공식 또는 시나리오>` input into a [`PhysicsProblem`].
pub fn parse_physics_problem(input: &str) -> Result<PhysicsProblem, String> {
    let trimmed = input.trim();
    if trimmed.is_empty() {
        return Err("물리 공식이나 시나리오를 입력하세요 (예: E == m*v^2/2 | collision m1=2 v1=6 m2=4 v2=0 | oscillator m=1 k=1 q0=1000 p0=0 steps=64)".to_string());
    }

    for prefix in ["collision", "COLLISION", "충돌"] {
        if let Some(rest) = trimmed.strip_prefix(prefix) {
            let (left_part, claimed_part) = match rest.split_once("=>") {
                Some((a, b)) => (a, Some(b)),
                None => (rest, None),
            };
            let kv = extract_kv_map(left_part);
            let get_r = |k: &str, default: i128| -> Result<Rational, String> {
                match kv.get(k) {
                    Some(v) => parse_rational(v),
                    None => Ok(Rational::from_int(default)),
                }
            };
            let m1 = get_r("m1", 2)?;
            let v1 = get_r("v1", 6)?;
            let m2 = get_r("m2", 4)?;
            let v2 = get_r("v2", 0)?;
            let claimed = if let Some(cp) = claimed_part {
                let ckv = extract_kv_map(cp);
                let v1p = ckv
                    .get("v1'")
                    .or_else(|| ckv.get("v1p"))
                    .ok_or_else(|| "충돌 후 속도 v1' (또는 v1p)이 필요합니다".to_string())?;
                let v2p = ckv
                    .get("v2'")
                    .or_else(|| ckv.get("v2p"))
                    .ok_or_else(|| "충돌 후 속도 v2' (또는 v2p)이 필요합니다".to_string())?;
                Some((parse_rational(v1p)?, parse_rational(v2p)?))
            } else {
                None
            };
            return Ok(PhysicsProblem::ElasticCollision {
                m1,
                v1,
                m2,
                v2,
                claimed,
            });
        }
    }

    for prefix in ["oscillator", "symplectic", "SYMPLECTIC", "진동자", "심플렉틱"] {
        if let Some(rest) = trimmed.strip_prefix(prefix) {
            let kv = extract_kv_map(rest);
            let get_i = |k: &str, default: i64| -> Result<i64, String> {
                match kv.get(k) {
                    Some(v) => v.parse::<i64>().map_err(|_| format!("{k} 정수 파싱 오류: '{v}'")),
                    None => Ok(default),
                }
            };
            return Ok(PhysicsProblem::SymplecticOscillator {
                mass: get_i("m", 1)?,
                spring_k: get_i("k", 1)?,
                q0: get_i("q0", 1000)?,
                p0: get_i("p0", 0)?,
                steps: (get_i("steps", 64)?.max(1) as usize).min(4096),
            });
        }
    }

    let cleaned = trimmed
        .strip_prefix("DIM:")
        .or_else(|| trimmed.strip_prefix("dim:"))
        .unwrap_or(trimmed)
        .trim();
    if let Some((lhs, rhs)) = cleaned
        .split_once("==")
        .or_else(|| cleaned.split_once('='))
    {
        return Ok(PhysicsProblem::Formula {
            lhs: lhs.trim().to_string(),
            rhs: rhs.trim().to_string(),
        });
    }

    Err("물리 공식에는 '=' 또는 '=='가 필요합니다 (예: F == m*a, E == m*v^2/2, collision ..., oscillator ...)".to_string())
}

fn check_physics_port(port: &mut PhysicsPort, cmd_text: String) -> ActionOutcome {
    let cmd = MotorCommand {
        kind: MotorKind::PhysicsVerify,
        text: Some(cmd_text),
        action_id: 0,
        target_coord: None,
        confidence: Gear16::ONE,
    };
    port.act(&cmd)
}

/// Execute L4 Verified Tree Rollout for dimensional analysis, elastic collisions, or
/// symplectic mechanics, rejecting every dimensional/conservation violation via `PPL1`.
pub fn solve_physics_verified(
    cortex: &mut PredictiveCortex,
    problem: &PhysicsProblem,
) -> PhysicsProofResult {
    cortex.clear_l4_hypotheses();
    let mut port = PhysicsPort::new();

    match problem {
        PhysicsProblem::Formula { lhs, rhs } => solve_physics_formula(cortex, &mut port, lhs, rhs),
        PhysicsProblem::ElasticCollision {
            m1,
            v1,
            m2,
            v2,
            claimed,
        } => solve_physics_collision(cortex, &mut port, *m1, *v1, *m2, *v2, *claimed),
        PhysicsProblem::SymplecticOscillator {
            mass,
            spring_k,
            q0,
            p0,
            steps,
        } => solve_physics_symplectic(cortex, &mut port, *mass, *spring_k, *q0, *p0, *steps),
    }
}

fn solve_physics_formula(
    cortex: &mut PredictiveCortex,
    port: &mut PhysicsPort,
    lhs: &str,
    rhs: &str,
) -> PhysicsProofResult {
    let premise = format!("{lhs} == {rhs}");
    let lhs_eval = eval_dim_expr(lhs);
    let rhs_eval = eval_dim_expr(rhs);

    let bound_torus = match (&lhs_eval, &rhs_eval) {
        (Ok((_, lt)), Ok((_, rt))) => {
            BoundTree::encode(&SyntaxTree::op("==", lt.clone(), rt.clone())).root_torus
        }
        _ => BoundTree::encode(&SyntaxTree::op(
            "==",
            SyntaxTree::leaf(lhs),
            SyntaxTree::leaf(rhs),
        ))
        .root_torus,
    };

    let root_id = fnv1a_64(premise.as_bytes());
    let root_coord = TorusCoord::from_hash(root_id);
    cortex.expand_l4_branch(
        None,
        0,
        root_id,
        premise.clone(),
        "물리 공식 트리 바인딩",
        "12소수 토러스 차원 분석",
        root_coord,
        Gear16::ONE,
        Vec::new(),
    );

    let mut steps = Vec::new();
    if let Ok((ld, _)) = &lhs_eval {
        steps.push(ReasoningStep {
            depth: 1,
            from_state: format!("좌변({lhs})"),
            to_state: format!("[{ld}]"),
            rule_applied: "SI 기본 차원 벡터 [M, L, T, I, Θ] 분해".to_string(),
            law_or_port: "PhysicsPort(DIM)".to_string(),
            verified: true,
            feedback: format!("좌변 차원 = [{ld}]"),
        });
    }
    if let Ok((rd, _)) = &rhs_eval {
        steps.push(ReasoningStep {
            depth: 2,
            from_state: format!("우변({rhs})"),
            to_state: format!("[{rd}]"),
            rule_applied: "SI 기본 차원 벡터 [M, L, T, I, Θ] 분해".to_string(),
            law_or_port: "PhysicsPort(DIM)".to_string(),
            verified: true,
            feedback: format!("우변 차원 = [{rd}]"),
        });
    }

    let out = check_physics_port(port, format!("DIM: {lhs} == {rhs}"));
    let cid = fnv1a_64(format!("dim:{premise}").as_bytes());
    let c_coord = TorusCoord::from_hash(cid);
    let t_step = TraceEntry {
        tick: cortex.tick,
        layer: LayerId::L3Relation,
        src_key: root_id,
        dst_key: cid,
        phase_delta: root_coord.diff(c_coord),
        strength: Gear16::ONE,
    };
    cortex.expand_l4_branch(
        Some(root_id),
        3,
        cid,
        out.feedback_text.clone(),
        "차원 동차성(Dimensional Homogeneity) 검증",
        out.feedback_text.clone(),
        c_coord,
        if out.accepted { Gear16::ONE } else { Gear16::ZERO },
        vec![t_step],
    );
    cortex.set_l4_hypothesis_status(cid, out.accepted);
    cortex.trace.clear();
    cortex.trace.push(t_step);

    if out.accepted {
        let pam_rep =
            cortex.apply_delayed_reward(out.reward_pam, Gear16::ZERO, Some("physics:dim:verified"));
        let dim_str = lhs_eval
            .map(|(d, _)| d.to_string())
            .unwrap_or_else(|_| "정합".to_string());
        steps.push(ReasoningStep {
            depth: 3,
            from_state: premise.clone(),
            to_state: format!("차원 정합 [{dim_str}]"),
            rule_applied: "SI 차원 동차성 일치".to_string(),
            law_or_port: "PhysicsPort(DIM)".to_string(),
            verified: true,
            feedback: out.feedback_text.clone(),
        });
        cortex.queue_lemma(ConsolidatedLemma {
            signature: format!("physics:dim:{premise}"),
            domain: ReasoningDomain::Physics,
            premise: premise.clone(),
            conclusion: format!("차원 정합 [{dim_str}]"),
            step_summary: vec![out.feedback_text.clone()],
            pam_strength: Gear16::from_raw(240),
            uses: 1,
        });
        PhysicsProofResult {
            verified: true,
            answer: Some(format!("차원 정합 통과 [{dim_str}]")),
            branches_explored: 2,
            branches_pruned: 0,
            pam_trace_report: pam_rep,
            ppl1_pruned_delta: 0,
            reasoning_tree: ReasoningTree {
                domain: ReasoningDomain::Physics,
                premise,
                steps,
                laws_applied: vec!["SI 기본 차원 동차성 법칙 (DIM)".to_string()],
                pruned_branches: 0,
                max_depth_reached: 3,
                total_branches_explored: 2,
                verified: true,
                conclusion: format!("양변이 모두 [{dim_str}] 차원으로 일치하여 물리적으로 정합함"),
                bound_torus,
            },
        }
    } else {
        let rep = cortex.apply_delayed_reward(Gear16::ZERO, out.penalty_ppl1, None);
        steps.push(ReasoningStep {
            depth: 3,
            from_state: premise.clone(),
            to_state: "차원 오류 (기각)".to_string(),
            rule_applied: "SI 차원 불일치 검출 및 PPL1 기각".to_string(),
            law_or_port: "PhysicsPort(DIM)".to_string(),
            verified: false,
            feedback: out.feedback_text.clone(),
        });
        PhysicsProofResult {
            verified: false,
            answer: None,
            branches_explored: 2,
            branches_pruned: 1,
            pam_trace_report: TraceUpdateReport::default(),
            ppl1_pruned_delta: rep.total_weight_delta,
            reasoning_tree: ReasoningTree {
                domain: ReasoningDomain::Physics,
                premise,
                steps,
                laws_applied: vec!["SI 차원 동차성 법칙 위반 (PPL1 기각)".to_string()],
                pruned_branches: 1,
                max_depth_reached: 3,
                total_branches_explored: 2,
                verified: false,
                conclusion: out.feedback_text,
                bound_torus,
            },
        }
    }
}

fn solve_physics_collision(
    cortex: &mut PredictiveCortex,
    port: &mut PhysicsPort,
    m1: Rational,
    v1: Rational,
    m2: Rational,
    v2: Rational,
    claimed: Option<(Rational, Rational)>,
) -> PhysicsProofResult {
    let premise = format!("1차원 탄성 충돌 (m1={m1}, v1={v1}, m2={m2}, v2={v2})");
    let bound_torus = BoundTree::encode(&SyntaxTree::op(
        "collision",
        SyntaxTree::op("*", SyntaxTree::leaf(m1.to_string()), SyntaxTree::leaf(v1.to_string())),
        SyntaxTree::op("*", SyntaxTree::leaf(m2.to_string()), SyntaxTree::leaf(v2.to_string())),
    ))
    .root_torus;

    let Ok(m_sum) = m1.checked_add(m2) else {
        return rejected_physics_result(premise, "질량 합 오버플로우".to_string(), bound_torus, 1, 1, 0, Vec::new());
    };
    if m1 <= Rational::ZERO || m2 <= Rational::ZERO || m_sum.is_zero() {
        return rejected_physics_result(premise, "질량은 양수여야 합니다".to_string(), bound_torus, 1, 1, 0, Vec::new());
    }

    // Build candidate post-collision pairs:
    // If user explicitly supplied a claimed outcome, verify only that claim;
    // otherwise generate inelastic/non-conservative distractors + exact elastic solution so L4 prunes violations!
    let mut candidates: Vec<(&'static str, Rational, Rational)> = Vec::new();
    if let Some((cv1, cv2)) = claimed {
        candidates.push(("제시된 충돌 가설 검증", cv1, cv2));
    } else {
        // Distractor 1: Totally inelastic sticking (conserves momentum, VIOLATES kinetic energy unless v1==v2).
        if let (Ok(p_tot), Ok(v_cm)) = (
            m1.checked_mul(v1).and_then(|a| m2.checked_mul(v2).and_then(|b| a.checked_add(b))),
            m1.checked_mul(v1)
                .and_then(|a| m2.checked_mul(v2).and_then(|b| a.checked_add(b)))
                .and_then(|p| p.checked_div(m_sum)),
        ) {
            let _ = p_tot;
            if v1 != v2 {
                candidates.push(("비탄성 합체 가설(에너지 보존 위반 필터링)", v_cm, v_cm));
            }
        }
        // Distractor 2: Momentum-violating velocity swap with +1 boost.
        if let Ok(bad_v2) = v1.checked_add(Rational::ONE) {
            candidates.push(("운동량 위반 가설(보존법칙 필터링)", v2, bad_v2));
        }
        // Exact analytic elastic collision solution:
        // v1' = ((m1 - m2)*v1 + 2*m2*v2) / (m1 + m2)
        // v2' = ((m2 - m1)*v2 + 2*m1*v1) / (m1 + m2)
        let exact = (|| -> Result<(Rational, Rational), String> {
            let two = Rational::from_int(2);
            let v1p = m1
                .checked_sub(m2)?
                .checked_mul(v1)?
                .checked_add(two.checked_mul(m2)?.checked_mul(v2)?)?
                .checked_div(m_sum)?;
            let v2p = m2
                .checked_sub(m1)?
                .checked_mul(v2)?
                .checked_add(two.checked_mul(m1)?.checked_mul(v1)?)?
                .checked_div(m_sum)?;
            Ok((v1p, v2p))
        })();
        if let Ok((ev1, ev2)) = exact {
            candidates.push(("운동량·운동에너지 동시 보존 해", ev1, ev2));
        }
    }

    let root_id = fnv1a_64(premise.as_bytes());
    let root_coord = TorusCoord::from_hash(root_id);
    cortex.expand_l4_branch(
        None,
        0,
        root_id,
        premise.clone(),
        "충돌 초기 상태 인코딩",
        "운동량 P, 에너지 K 계산",
        root_coord,
        Gear16::ONE,
        Vec::new(),
    );

    let mut steps = Vec::new();
    let mut explored = 1usize;
    let mut pruned = 0usize;
    let mut ppl1_delta = 0i32;

    for (idx, &(rule_name, cand_v1, cand_v2)) in candidates.iter().enumerate() {
        let cid = fnv1a_64(format!("coll:{cand_v1}:{cand_v2}:{idx}").as_bytes());
        let c_coord = TorusCoord::from_integer((cand_v1.num ^ (cand_v2.num << 8)) as i64);
        let t_step = TraceEntry {
            tick: cortex.tick,
            layer: LayerId::L3Relation,
            src_key: root_id,
            dst_key: cid,
            phase_delta: root_coord.diff(c_coord),
            strength: Gear16::ONE,
        };
        explored += 1;
        cortex.expand_l4_branch(
            Some(root_id),
            1,
            cid,
            format!("v1'={cand_v1}, v2'={cand_v2}"),
            rule_name,
            "PhysicsPort(COLLISION) 검증",
            c_coord,
            Gear16::HALF,
            vec![t_step],
        );

        let out = check_physics_port(
            port,
            format!("COLLISION: {m1},{v1},{m2},{v2} => {cand_v1},{cand_v2}"),
        );
        cortex.trace.clear();
        cortex.trace.push(t_step);
        if out.accepted {
            cortex.set_l4_hypothesis_status(cid, true);
            let pam_rep = cortex.apply_delayed_reward(
                out.reward_pam,
                Gear16::ZERO,
                Some("physics:collision:verified"),
            );
            steps.push(ReasoningStep {
                depth: 1,
                from_state: format!("(v1={v1}, v2={v2})"),
                to_state: format!("(v1'={cand_v1}, v2'={cand_v2})"),
                rule_applied: rule_name.to_string(),
                law_or_port: "PhysicsPort(COLLISION)".to_string(),
                verified: true,
                feedback: out.feedback_text.clone(),
            });
            let ans = format!("v1' = {cand_v1}, v2' = {cand_v2}");
            cortex.queue_lemma(ConsolidatedLemma {
                signature: format!("physics:collision:{m1}:{v1}:{m2}:{v2}"),
                domain: ReasoningDomain::Physics,
                premise: premise.clone(),
                conclusion: ans.clone(),
                step_summary: vec![out.feedback_text],
                pam_strength: Gear16::from_raw(240),
                uses: 1,
            });
            return PhysicsProofResult {
                verified: true,
                answer: Some(ans.clone()),
                branches_explored: explored,
                branches_pruned: pruned,
                pam_trace_report: pam_rep,
                ppl1_pruned_delta: ppl1_delta,
                reasoning_tree: ReasoningTree {
                    domain: ReasoningDomain::Physics,
                    premise,
                    steps,
                    laws_applied: vec![
                        "선운동량 보존법칙 (m1*v1 + m2*v2 = const)".to_string(),
                        "탄성 운동에너지 보존법칙 (1/2*m1*v1^2 + 1/2*m2*v2^2 = const)".to_string(),
                    ],
                    pruned_branches: pruned,
                    max_depth_reached: 1,
                    total_branches_explored: explored,
                    verified: true,
                    conclusion: format!("충돌 후 속도는 {ans}"),
                    bound_torus,
                },
            };
        } else {
            cortex.set_l4_hypothesis_status(cid, false);
            let rep = cortex.apply_delayed_reward(Gear16::ZERO, out.penalty_ppl1, None);
            ppl1_delta += rep.total_weight_delta;
            pruned += 1;
            steps.push(ReasoningStep {
                depth: 1,
                from_state: format!("(v1={v1}, v2={v2})"),
                to_state: format!("(v1'={cand_v1}, v2'={cand_v2}) 기각"),
                rule_applied: rule_name.to_string(),
                law_or_port: "PhysicsPort(COLLISION)".to_string(),
                verified: false,
                feedback: out.feedback_text,
            });
        }
    }

    rejected_physics_result(
        premise,
        "운동량 및 에너지 보존법칙을 만족하는 충돌 결과가 없습니다 (PPL1 기각)".to_string(),
        bound_torus,
        explored,
        pruned,
        ppl1_delta,
        steps,
    )
}

fn solve_physics_symplectic(
    cortex: &mut PredictiveCortex,
    port: &mut PhysicsPort,
    mass: i64,
    spring_k: i64,
    q0: i64,
    p0: i64,
    steps_n: usize,
) -> PhysicsProofResult {
    let premise = format!("정수 심플렉틱 조화진동자 (m={mass}, k={spring_k}, q0={q0}, p0={p0}, steps={steps_n})");
    let bound_torus = BoundTree::encode(&SyntaxTree::op(
        "symplectic",
        SyntaxTree::leaf(format!("q0={q0}")),
        SyntaxTree::leaf(format!("p0={p0}")),
    ))
    .root_torus;

    let osc = match SymplecticOscillator::new(mass, spring_k) {
        Ok(o) => o,
        Err(e) => {
            return rejected_physics_result(premise, e, bound_torus, 1, 1, 0, Vec::new());
        }
    };
    let init = SymplecticState { q: q0, p: p0 };
    let (end_state, _rev, e0, max_drift) = osc.simulate(init, steps_n);

    // Candidate 0: deliberately energy-inflated Euler-like drifting hypothesis (must be pruned by PPL1!).
    // Candidate 1: exact bijective Stormer-Verlet symplectic endpoint.
    let bad_state = SymplecticState {
        q: end_state.q.saturating_mul(2).saturating_add(500),
        p: end_state.p.saturating_mul(2).saturating_add(500),
    };
    let candidates = [
        ("에너지 발산 비심플렉틱 가설(보존법칙 필터링)", bad_state),
        ("가역 정수 격자 Stormer-Verlet 심플렉틱 적분", end_state),
    ];

    let root_id = fnv1a_64(premise.as_bytes());
    let root_coord = TorusCoord::from_hash(root_id);
    cortex.expand_l4_branch(
        None,
        0,
        root_id,
        premise.clone(),
        "위상공간 초기 상태 (q0, p0) 바인딩",
        format!("초기 2mE={e0}"),
        root_coord,
        Gear16::ONE,
        Vec::new(),
    );

    let mut steps = Vec::new();
    let mut explored = 1usize;
    let mut pruned = 0usize;
    let mut ppl1_delta = 0i32;

    for (idx, &(rule_name, cand)) in candidates.iter().enumerate() {
        let cid = fnv1a_64(format!("symp:{}:{}:{idx}", cand.q, cand.p).as_bytes());
        let c_coord = TorusCoord::from_integer(cand.q ^ (cand.p << 8));
        let t_step = TraceEntry {
            tick: cortex.tick,
            layer: LayerId::L3Relation,
            src_key: root_id,
            dst_key: cid,
            phase_delta: root_coord.diff(c_coord),
            strength: Gear16::ONE,
        };
        explored += 1;
        cortex.expand_l4_branch(
            Some(root_id),
            1,
            cid,
            format!("(q={}, p={})", cand.q, cand.p),
            rule_name,
            "PhysicsPort(SYMPLECTIC) 검증",
            c_coord,
            Gear16::HALF,
            vec![t_step],
        );

        let out = check_physics_port(
            port,
            format!("SYMPLECTIC: {mass},{spring_k},{q0},{p0},{steps_n} => {},{}", cand.q, cand.p),
        );
        cortex.trace.clear();
        cortex.trace.push(t_step);
        if out.accepted {
            cortex.set_l4_hypothesis_status(cid, true);
            let pam_rep = cortex.apply_delayed_reward(
                out.reward_pam,
                Gear16::ZERO,
                Some("physics:symplectic:verified"),
            );
            steps.push(ReasoningStep {
                depth: 1,
                from_state: format!("(q0={q0}, p0={p0}, 2mE={e0})"),
                to_state: format!("(q={}, p={}, 최대에너지편차={max_drift}, 가역오차=0)", cand.q, cand.p),
                rule_applied: rule_name.to_string(),
                law_or_port: "PhysicsPort(SYMPLECTIC)".to_string(),
                verified: true,
                feedback: out.feedback_text,
            });
            let ans = format!("q = {}, p = {} (2mE={e0}, 최대편차={max_drift}, 시간가역 오차=0)", cand.q, cand.p);
            return PhysicsProofResult {
                verified: true,
                answer: Some(ans.clone()),
                branches_explored: explored,
                branches_pruned: pruned,
                pam_trace_report: pam_rep,
                ppl1_pruned_delta: ppl1_delta,
                reasoning_tree: ReasoningTree {
                    domain: ReasoningDomain::Physics,
                    premise,
                    steps,
                    laws_applied: vec![
                        "이산 해밀턴 심플렉틱 면적·시간가역 보존법칙".to_string(),
                        "역학적 에너지 유계 보존 (SYMPLECTIC)".to_string(),
                    ],
                    pruned_branches: pruned,
                    max_depth_reached: 1,
                    total_branches_explored: explored,
                    verified: true,
                    conclusion: format!("{steps_n}스텝 심플렉틱 궤적 결과는 {ans}"),
                    bound_torus,
                },
            };
        } else {
            cortex.set_l4_hypothesis_status(cid, false);
            let rep = cortex.apply_delayed_reward(Gear16::ZERO, out.penalty_ppl1, None);
            ppl1_delta += rep.total_weight_delta;
            pruned += 1;
            steps.push(ReasoningStep {
                depth: 1,
                from_state: format!("(q0={q0}, p0={p0})"),
                to_state: format!("(q={}, p={}) 기각", cand.q, cand.p),
                rule_applied: rule_name.to_string(),
                law_or_port: "PhysicsPort(SYMPLECTIC)".to_string(),
                verified: false,
                feedback: out.feedback_text,
            });
        }
    }

    rejected_physics_result(
        premise,
        "심플렉틱 보존법칙을 통과한 궤적이 없습니다".to_string(),
        bound_torus,
        explored,
        pruned,
        ppl1_delta,
        steps,
    )
}

fn rejected_physics_result(
    premise: String,
    reason: String,
    bound_torus: MultiEpgTorus,
    branches_explored: usize,
    branches_pruned: usize,
    ppl1_pruned_delta: i32,
    steps: Vec<ReasoningStep>,
) -> PhysicsProofResult {
    PhysicsProofResult {
        verified: false,
        answer: None,
        branches_explored,
        branches_pruned,
        pam_trace_report: TraceUpdateReport::default(),
        ppl1_pruned_delta,
        reasoning_tree: ReasoningTree {
            domain: ReasoningDomain::Physics,
            premise,
            steps,
            laws_applied: vec!["물리 법칙 위반 차단 (PPL1 기각)".to_string()],
            pruned_branches: branches_pruned,
            max_depth_reached: 1,
            total_branches_explored: branches_explored,
            verified: false,
            conclusion: reason,
            bound_torus,
        },
    }
}
