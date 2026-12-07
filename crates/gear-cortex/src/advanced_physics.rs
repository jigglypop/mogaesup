//! PhD-Level Theoretical Physics Port: Symbolic Variational Mechanics (Euler-Lagrange &
//! Noether's Theorem) and Einstein Tensor Index / Symmetry Verification.
//!
//! Implements [`SensoryMotorPort`] via [`AdvancedPhysicsPort`] using strictly exact
//! [`Rational`] symbolic algebra and combinatorial index analysis (zero floats, zero `unsafe`):
//! 1. `LAGRANGIAN:` — Parses symbolic `L(q, dq)`, derives exact partial derivatives `dL/dq`,
//!    `p = dL/ddq`, Euler-Lagrange equation `d/dt(dL/ddq) - dL/dq == 0`, detects cyclic
//!    coordinates (`dL/dq == 0`) to invoke Noether's Theorem (`p = const`), and derives the
//!    conserved Hamiltonian `H = dq * dL/ddq - L`.
//! 2. `TENSOR:` — Enforces Einstein summation index balance (<= 2 occurrences, strictly 1 upper
//!    and 1 lower dummy pair, exact free-index variance matching across `+`/`-`/`==`), and proves
//!    that full contraction of symmetric x antisymmetric 2-tensors vanishes identically (`== 0`).

use crate::gear::{fnv1a_64, Gear16, MultiEpgTorus, TorusCoord};
use crate::math_port::Rational;
use crate::tool::{ActionOutcome, MotorCommand, SensoryChannel, SensoryMotorPort, SensoryPacket};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet, VecDeque};
use std::fmt;

// ============================================================================
// 1. General Symbolic Polynomials over Q for Variational Mechanics (Lagrangian)
// ============================================================================

/// Monomial represented as a sorted map `variable_name -> positive exponent`.
#[derive(Debug, Clone, Default, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
pub struct SymMonom(pub BTreeMap<String, u8>);

impl SymMonom {
    pub fn one() -> Self {
        Self(BTreeMap::new())
    }

    pub fn var(name: &str) -> Self {
        let mut m = BTreeMap::new();
        m.insert(name.to_string(), 1);
        Self(m)
    }

    pub fn mul(&self, rhs: &Self) -> Result<Self, String> {
        let mut out = self.0.clone();
        for (k, &e) in &rhs.0 {
            let next = out
                .get(k)
                .copied()
                .unwrap_or(0)
                .checked_add(e)
                .ok_or_else(|| "기호 단항식 차수 오버플로우".to_string())?;
            out.insert(k.clone(), next);
        }
        Ok(Self(out))
    }

    pub fn is_one(&self) -> bool {
        self.0.is_empty()
    }
}

/// Exact symbolic multivariate polynomial over `Q` for analytical mechanics.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct SymPoly {
    pub terms: BTreeMap<SymMonom, Rational>,
}

impl SymPoly {
    pub fn zero() -> Self {
        Self {
            terms: BTreeMap::new(),
        }
    }

    pub fn from_const(c: Rational) -> Self {
        let mut p = Self::zero();
        if !c.is_zero() {
            p.terms.insert(SymMonom::one(), c);
        }
        p
    }

    pub fn var(name: &str) -> Self {
        let mut p = Self::zero();
        p.terms.insert(SymMonom::var(name), Rational::ONE);
        p
    }

    pub fn is_zero(&self) -> bool {
        self.terms.is_empty()
    }

    pub fn add(&self, rhs: &Self) -> Result<Self, String> {
        let mut out = self.terms.clone();
        for (m, &c) in &rhs.terms {
            let next = match out.get(m) {
                Some(&cur) => cur.checked_add(c)?,
                None => c,
            };
            if next.is_zero() {
                out.remove(m);
            } else {
                out.insert(m.clone(), next);
            }
        }
        Ok(Self { terms: out })
    }

    pub fn neg(&self) -> Self {
        Self {
            terms: self
                .terms
                .iter()
                .map(|(m, &c)| {
                    (
                        m.clone(),
                        Rational {
                            num: c.num.saturating_neg(),
                            den: c.den,
                        },
                    )
                })
                .collect(),
        }
    }

    pub fn sub(&self, rhs: &Self) -> Result<Self, String> {
        self.add(&rhs.neg())
    }

    pub fn scale(&self, s: Rational) -> Result<Self, String> {
        if s.is_zero() || self.is_zero() {
            return Ok(Self::zero());
        }
        let mut out = BTreeMap::new();
        for (m, &c) in &self.terms {
            let nc = c.checked_mul(s)?;
            if !nc.is_zero() {
                out.insert(m.clone(), nc);
            }
        }
        Ok(Self { terms: out })
    }

    pub fn mul(&self, rhs: &Self) -> Result<Self, String> {
        let mut acc = Self::zero();
        for (ma, &ca) in &self.terms {
            for (mb, &cb) in &rhs.terms {
                let nm = ma.mul(mb)?;
                let nc = ca.checked_mul(cb)?;
                if !nc.is_zero() {
                    let mut single = Self::zero();
                    single.terms.insert(nm, nc);
                    acc = acc.add(&single)?;
                }
            }
        }
        Ok(acc)
    }

    pub fn pow(&self, exp: u32) -> Result<Self, String> {
        if exp > 10 {
            return Err("라그랑지안 다항식 지수 상한(10) 초과".to_string());
        }
        let mut acc = Self::from_const(Rational::ONE);
        let mut base = self.clone();
        let mut e = exp;
        while e > 0 {
            if (e & 1) == 1 {
                acc = acc.mul(&base)?;
            }
            e >>= 1;
            if e > 0 {
                base = base.mul(&base)?;
            }
        }
        Ok(acc)
    }

    /// Exact symbolic partial derivative with respect to `var_name`.
    pub fn partial_diff(&self, var_name: &str) -> Result<Self, String> {
        let mut acc = Self::zero();
        for (m, &c) in &self.terms {
            let Some(&exp) = m.0.get(var_name) else {
                continue;
            };
            if exp == 0 {
                continue;
            }
            let mut next_m = m.0.clone();
            if exp == 1 {
                next_m.remove(var_name);
            } else {
                next_m.insert(var_name.to_string(), exp - 1);
            }
            let nc = c.checked_mul(Rational::from_int(exp as i128))?;
            if !nc.is_zero() {
                let mut single = Self::zero();
                single.terms.insert(SymMonom(next_m), nc);
                acc = acc.add(&single)?;
            }
        }
        Ok(acc)
    }

    /// Exact total time derivative `d/dt f(q, dq) = (df/dq)*dq + (df/ddq)*ddq`.
    pub fn total_time_diff(&self) -> Result<Self, String> {
        let term_q = self.partial_diff("q")?.mul(&Self::var("dq"))?;
        let term_dq = self.partial_diff("dq")?.mul(&Self::var("ddq"))?;
        term_q.add(&term_dq)
    }
}

impl fmt::Display for SymPoly {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        if self.terms.is_empty() {
            return f.write_str("0");
        }
        let mut ordered: Vec<(&SymMonom, Rational)> =
            self.terms.iter().map(|(m, &c)| (m, c)).collect();
        // Order deterministically: ddq terms first, then dq, then q, then constants.
        ordered.sort_by(|(ma, _), (mb, _)| {
            let rank = |m: &SymMonom| -> (u8, u8, u8) {
                (
                    m.0.get("ddq").copied().unwrap_or(0),
                    m.0.get("dq").copied().unwrap_or(0),
                    m.0.get("q").copied().unwrap_or(0),
                )
            };
            rank(mb).cmp(&rank(ma)).then_with(|| ma.cmp(mb))
        });

        let mut first = true;
        for (m, c) in ordered {
            let neg = c.num < 0;
            let abs_c = Rational {
                num: c.num.abs(),
                den: c.den,
            };
            if first {
                if neg {
                    f.write_str("-")?;
                }
                first = false;
            } else if neg {
                f.write_str(" - ")?;
            } else {
                f.write_str(" + ")?;
            }
            if m.is_one() {
                write!(f, "{abs_c}")?;
            } else {
                let mut factors = Vec::new();
                for (name, &e) in &m.0 {
                    if e == 1 {
                        factors.push(name.clone());
                    } else if e > 1 {
                        factors.push(format!("{name}^{e}"));
                    }
                }
                if abs_c == Rational::ONE {
                    f.write_str(&factors.join("*"))?;
                } else {
                    write!(f, "{abs_c}*{}", factors.join("*"))?;
                }
            }
        }
        Ok(())
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum SymTok {
    Int(i128),
    Ident(String),
    Plus,
    Minus,
    Star,
    Slash,
    Caret,
    LParen,
    RParen,
}

fn tokenize_sym(src: &str) -> Result<Vec<SymTok>, String> {
    let bytes = src.as_bytes();
    let mut toks = Vec::new();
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
            let n = src[start..i]
                .parse::<i128>()
                .map_err(|_| format!("정수 파싱 오류: '{}'", &src[start..i]))?;
            toks.push(SymTok::Int(n));
            continue;
        }
        if b.is_ascii_alphabetic() || b == b'_' {
            let start = i;
            while i < bytes.len() && (bytes[i].is_ascii_alphanumeric() || bytes[i] == b'_') {
                i += 1;
            }
            let raw_id = &src[start..i];
            let norm = match raw_id {
                "qdot" | "q_dot" => "dq",
                "qddot" | "q_ddot" => "ddq",
                other => other,
            };
            toks.push(SymTok::Ident(norm.to_string()));
            continue;
        }
        let tok = match b {
            b'+' => SymTok::Plus,
            b'-' => SymTok::Minus,
            b'*' => SymTok::Star,
            b'/' => SymTok::Slash,
            b'^' => SymTok::Caret,
            b'(' => SymTok::LParen,
            b')' => SymTok::RParen,
            _ => return Err(format!("라그랑지안 수식 문자 오류: '{}'", b as char)),
        };
        toks.push(tok);
        i += 1;
    }
    Ok(toks)
}

struct SymParser {
    toks: Vec<SymTok>,
    pos: usize,
}

impl SymParser {
    fn peek(&self) -> Option<&SymTok> {
        self.toks.get(self.pos)
    }

    fn parse_expr(&mut self) -> Result<SymPoly, String> {
        let mut lhs = self.parse_term()?;
        while let Some(tok) = self.peek() {
            match tok {
                SymTok::Plus => {
                    self.pos += 1;
                    let rhs = self.parse_term()?;
                    lhs = lhs.add(&rhs)?;
                }
                SymTok::Minus => {
                    self.pos += 1;
                    let rhs = self.parse_term()?;
                    lhs = lhs.sub(&rhs)?;
                }
                _ => break,
            }
        }
        Ok(lhs)
    }

    fn parse_term(&mut self) -> Result<SymPoly, String> {
        let mut lhs = self.parse_unary()?;
        while let Some(tok) = self.peek() {
            match tok {
                SymTok::Star => {
                    self.pos += 1;
                    let rhs = self.parse_unary()?;
                    lhs = lhs.mul(&rhs)?;
                }
                SymTok::Slash => {
                    self.pos += 1;
                    let rhs = self.parse_unary()?;
                    if rhs.terms.len() != 1 || !rhs.terms.contains_key(&SymMonom::one()) {
                        return Err("라그랑지안 분모는 0이 아닌 상수여야 합니다".to_string());
                    }
                    let c = rhs.terms[&SymMonom::one()];
                    let inv = Rational::ONE.checked_div(c)?;
                    lhs = lhs.scale(inv)?;
                }
                SymTok::Ident(_) | SymTok::LParen => {
                    let rhs = self.parse_unary()?;
                    lhs = lhs.mul(&rhs)?;
                }
                _ => break,
            }
        }
        Ok(lhs)
    }

    fn parse_unary(&mut self) -> Result<SymPoly, String> {
        match self.peek() {
            Some(SymTok::Plus) => {
                self.pos += 1;
                self.parse_unary()
            }
            Some(SymTok::Minus) => {
                self.pos += 1;
                Ok(self.parse_unary()?.neg())
            }
            _ => self.parse_power(),
        }
    }

    fn parse_power(&mut self) -> Result<SymPoly, String> {
        let base = self.parse_primary()?;
        if matches!(self.peek(), Some(SymTok::Caret)) {
            self.pos += 1;
            let exp = match self.peek() {
                Some(SymTok::Int(n)) if *n >= 0 && *n <= 10 => {
                    let e = *n as u32;
                    self.pos += 1;
                    e
                }
                _ => return Err("라그랑지안 지수는 0..=10 정수여야 합니다".to_string()),
            };
            return base.pow(exp);
        }
        Ok(base)
    }

    fn parse_primary(&mut self) -> Result<SymPoly, String> {
        match self.peek().cloned() {
            Some(SymTok::Int(n)) => {
                self.pos += 1;
                Ok(SymPoly::from_const(Rational::from_int(n)))
            }
            Some(SymTok::Ident(name)) => {
                self.pos += 1;
                Ok(SymPoly::var(&name))
            }
            Some(SymTok::LParen) => {
                self.pos += 1;
                let inner = self.parse_expr()?;
                if !matches!(self.peek(), Some(SymTok::RParen)) {
                    return Err("닫는 괄호 ')' 누락".to_string());
                }
                self.pos += 1;
                Ok(inner)
            }
            other => Err(format!("예상치 못한 라그랑지안 토큰: {other:?}")),
        }
    }
}

/// Parse a symbolic Lagrangian expression `L(q, dq)`.
pub fn parse_sym_poly(src: &str) -> Result<SymPoly, String> {
    let toks = tokenize_sym(src)?;
    if toks.is_empty() {
        return Err("빈 라그랑지안 수식입니다".to_string());
    }
    let mut parser = SymParser { toks, pos: 0 };
    let poly = parser.parse_expr()?;
    if parser.pos != parser.toks.len() {
        return Err("해석되지 않은 잔여 라그랑지안 토큰이 있습니다".to_string());
    }
    Ok(poly)
}

/// Exact Euler-Lagrange equation & Noether conservation theorem analysis result.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LagrangianResult {
    pub lagrangian: String,
    pub dl_dq: String,
    pub conjugate_momentum: String,
    pub euler_lagrange_lhs: String,
    pub euler_lagrange_eq: String,
    pub cyclic_coordinate: bool,
    pub noether_conserved_momentum: Option<String>,
    pub hamiltonian_energy: String,
    pub verified: bool,
    pub summary: String,
}

/// Derive Euler-Lagrange equation `d/dt(dL/ddq) - dL/dq == 0`, detect cyclic coordinate
/// Noether momentum conservation (`dL/dq == 0 => p = const`), and compute conserved energy `H`.
pub fn analyze_lagrangian(raw_expr: &str, claimed_eom: Option<&str>) -> Result<LagrangianResult, String> {
    let l_poly = parse_sym_poly(raw_expr)?;
    let dl_dq = l_poly.partial_diff("q")?;
    let p_poly = l_poly.partial_diff("dq")?;
    let dt_p = p_poly.total_time_diff()?;
    let el_lhs = dt_p.sub(&dl_dq)?;
    let hamiltonian = SymPoly::var("dq").mul(&p_poly)?.sub(&l_poly)?;

    let cyclic_coordinate = dl_dq.is_zero();
    let p_str = p_poly.to_string();
    let noether_conserved_momentum = if cyclic_coordinate && !p_poly.is_zero() {
        Some(format!("p = {p_str} = const (순환좌표 q -> 뇌터 정리 운동량 보존)"))
    } else {
        None
    };

    let el_eq = format!("{el_lhs} == 0");
    let mut verified = true;
    let mut claim_note = String::new();
    if let Some(claim) = claimed_eom {
        let (cl_l, cl_r) = claim
            .split_once("==")
            .or_else(|| claim.split_once('='))
            .ok_or_else(|| "주장된 운동방정식에는 '=='가 필요합니다".to_string())?;
        let claim_diff = parse_sym_poly(cl_l)?.sub(&parse_sym_poly(cl_r)?)?;
        let eq_direct = el_lhs.sub(&claim_diff)?.is_zero();
        let eq_neg = el_lhs.add(&claim_diff)?.is_zero();
        verified = eq_direct || eq_neg;
        if !verified {
            claim_note = format!(" | 주장 불일치(PPL1 기각): 실제 E-L은 {el_eq}");
        }
    }

    let noether_str = noether_conserved_momentum
        .as_deref()
        .unwrap_or("비순환좌표(q 의존)");
    let summary = format!(
        "E-L: {el_eq} | ∂L/∂q={dl_dq}, p=∂L/∂dq={p_str} | 뇌터: {noether_str} | 에너지 H={hamiltonian}{claim_note}"
    );

    Ok(LagrangianResult {
        lagrangian: l_poly.to_string(),
        dl_dq: dl_dq.to_string(),
        conjugate_momentum: p_str,
        euler_lagrange_lhs: el_lhs.to_string(),
        euler_lagrange_eq: el_eq,
        cyclic_coordinate,
        noether_conserved_momentum,
        hamiltonian_energy: hamiltonian.to_string(),
        verified,
        summary,
    })
}

// ============================================================================
// 2. Einstein Tensor Index Balance & Symmetric x Antisymmetric Contraction Guard
// ============================================================================

/// Contravariant (upper `^`) vs Covariant (lower `_`) tensor index slot.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
pub struct TensorSlot {
    pub name: String,
    pub upper: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum TensorSymmetry {
    General,
    Symmetric,
    Antisymmetric,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct TensorFactor {
    symbol: String,
    slots: Vec<TensorSlot>,
    symmetry: TensorSymmetry,
}

fn infer_tensor_symmetry(symbol: &str) -> TensorSymmetry {
    if matches!(symbol, "S" | "g" | "eta" | "G" | "h")
        || symbol.starts_with("S_")
        || symbol.starts_with("sym_")
    {
        TensorSymmetry::Symmetric
    } else if matches!(symbol, "A" | "F" | "eps" | "Omega")
        || symbol.starts_with("A_")
        || symbol.starts_with("antisym_")
    {
        TensorSymmetry::Antisymmetric
    } else {
        TensorSymmetry::General
    }
}

fn parse_index_group(src: &str, pos: &mut usize) -> Result<Vec<String>, String> {
    let bytes = src.as_bytes();
    if *pos >= bytes.len() {
        return Err("텐서 인덱스 기호 뒤에 인덱스 이름이 필요합니다".to_string());
    }
    if bytes[*pos] == b'{' {
        *pos += 1;
        let start = *pos;
        while *pos < bytes.len() && bytes[*pos] != b'}' {
            *pos += 1;
        }
        if *pos >= bytes.len() {
            return Err("텐서 인덱스 닫는 중괄호 '}' 누락".to_string());
        }
        let inner = &src[start..*pos];
        *pos += 1;
        let list: Vec<String> = inner
            .split(|c: char| c == ',' || c.is_whitespace())
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string())
            .collect();
        if list.is_empty() {
            return Err("빈 텐서 인덱스 그룹 '{}'".to_string());
        }
        Ok(list)
    } else {
        let start = *pos;
        while *pos < bytes.len() && bytes[*pos].is_ascii_alphanumeric() {
            *pos += 1;
        }
        if *pos == start {
            return Err("유효한 텐서 인덱스 이름이 없습니다".to_string());
        }
        Ok(vec![src[start..*pos].to_string()])
    }
}

fn parse_tensor_factor(raw: &str) -> Result<Option<TensorFactor>, String> {
    let s = raw.trim();
    if s.is_empty() {
        return Err("빈 텐서 항입니다".to_string());
    }
    // Pure integer/rational scalar factor (e.g. `0`, `1`, `2`, `1/2`).
    if s.chars().all(|c| c.is_ascii_digit() || c == '/' || c == '-') {
        return Ok(None);
    }

    let bytes = s.as_bytes();
    let mut pos = 0usize;
    while pos < bytes.len() && (bytes[pos].is_ascii_alphanumeric() || bytes[pos] == b'_') {
        // Stop before `_` if it introduces a covariant index group `_{...}` or `_a` when symbol already started!
        if bytes[pos] == b'_' && pos > 0 {
            let next = bytes.get(pos + 1).copied();
            if next == Some(b'{') || (pos == 1 && next.is_some_and(|c| c.is_ascii_alphabetic())) {
                break;
            }
            // Also break on `_` unless symbol is `sym_` or `antisym_` or `S_` or `A_` followed by non-brace tag
            if !matches!(&s[..pos], "sym" | "antisym") {
                break;
            }
        }
        pos += 1;
    }
    if pos == 0 {
        return Err(format!("텐서 기호 파싱 실패: '{s}'"));
    }
    let symbol = s[..pos].to_string();
    let mut slots = Vec::new();
    while pos < bytes.len() {
        match bytes[pos] {
            b'^' => {
                pos += 1;
                for idx_name in parse_index_group(s, &mut pos)? {
                    slots.push(TensorSlot {
                        name: idx_name,
                        upper: true,
                    });
                }
            }
            b'_' => {
                pos += 1;
                for idx_name in parse_index_group(s, &mut pos)? {
                    slots.push(TensorSlot {
                        name: idx_name,
                        upper: false,
                    });
                }
            }
            b' ' | b'\t' => pos += 1,
            other => {
                return Err(format!(
                    "텐서 '{symbol}' 뒤에 예상치 못한 문자 '{}'",
                    other as char
                ));
            }
        }
    }

    let symmetry = infer_tensor_symmetry(&symbol);
    Ok(Some(TensorFactor {
        symbol,
        slots,
        symmetry,
    }))
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct AnalyzedTensorTerm {
    free_slots: Vec<TensorSlot>,
    dummy_indices: Vec<String>,
    vanishes_by_symmetry: bool,
    is_literal_zero: bool,
}

fn analyze_tensor_term(term_str: &str) -> Result<AnalyzedTensorTerm, String> {
    let trimmed = term_str.trim();
    if trimmed == "0" || trimmed == "-0" || trimmed == "+0" {
        return Ok(AnalyzedTensorTerm {
            free_slots: Vec::new(),
            dummy_indices: Vec::new(),
            vanishes_by_symmetry: false,
            is_literal_zero: true,
        });
    }

    let mut factors = Vec::new();
    let mut has_zero_scalar = false;
    for part in trimmed.split('*') {
        let p = part.trim();
        if p == "0" {
            has_zero_scalar = true;
            continue;
        }
        if let Some(f) = parse_tensor_factor(p)? {
            factors.push(f);
        }
    }

    // Validate Einstein index counts: each index name appears at most twice,
    // and if twice it MUST be 1 upper (contravariant) + 1 lower (covariant).
    let mut counts: BTreeMap<String, (usize, usize)> = BTreeMap::new(); // (upper_cnt, lower_cnt)
    for f in &factors {
        for slot in &f.slots {
            let entry = counts.entry(slot.name.clone()).or_insert((0, 0));
            if slot.upper {
                entry.0 += 1;
            } else {
                entry.1 += 1;
            }
        }
    }

    let mut free_slots = Vec::new();
    let mut dummy_indices = Vec::new();
    let mut dummy_set = BTreeSet::new();

    for (name, (up, lo)) in &counts {
        let total = up + lo;
        if total > 2 {
            return Err(format!(
                "아인슈타인 합 규약 위반: 인덱스 '{name}'가 {total}회 중복 출현 (최대 2회 허용, PPL1 기각)"
            ));
        }
        if total == 2 {
            if *up != 1 || *lo != 1 {
                return Err(format!(
                    "공변/반변 쌍 위반: 더미 인덱스 '{name}'는 상첨자 1회·하첨자 1회여야 합니다 (상={up}, 하={lo}, PPL1 기각)"
                ));
            }
            dummy_indices.push(name.clone());
            dummy_set.insert(name.clone());
        } else {
            free_slots.push(TensorSlot {
                name: name.clone(),
                upper: *up == 1,
            });
        }
    }
    free_slots.sort();

    // Detect Symmetric 2-tensor contracted on BOTH indices with an Antisymmetric 2-tensor -> identically 0!
    let mut vanishes_by_symmetry = has_zero_scalar;
    for i in 0..factors.len() {
        for j in (i + 1)..factors.len() {
            let a = &factors[i];
            let b = &factors[j];
            let sym_antisym_pair = (a.symmetry == TensorSymmetry::Symmetric
                && b.symmetry == TensorSymmetry::Antisymmetric)
                || (a.symmetry == TensorSymmetry::Antisymmetric
                    && b.symmetry == TensorSymmetry::Symmetric);
            if !sym_antisym_pair || a.slots.len() != 2 || b.slots.len() != 2 {
                continue;
            }
            let a0 = &a.slots[0].name;
            let a1 = &a.slots[1].name;
            let b0 = &b.slots[0].name;
            let b1 = &b.slots[1].name;
            let distinct = a0 != a1;
            let same_pair = (a0 == b0 && a1 == b1) || (a0 == b1 && a1 == b0);
            if distinct && same_pair && dummy_set.contains(a0) && dummy_set.contains(a1) {
                vanishes_by_symmetry = true;
            }
        }
    }

    Ok(AnalyzedTensorTerm {
        free_slots,
        dummy_indices,
        vanishes_by_symmetry,
        is_literal_zero: false,
    })
}

fn split_tensor_sum(side: &str) -> Vec<&str> {
    let mut terms = Vec::new();
    let bytes = side.as_bytes();
    let mut depth = 0usize;
    let mut start = 0usize;
    for (idx, &b) in bytes.iter().enumerate() {
        match b {
            b'{' => depth += 1,
            b'}' => depth = depth.saturating_sub(1),
            b'+' | b'-' if depth == 0 && idx > start => {
                let seg = side[start..idx].trim();
                if !seg.is_empty() {
                    terms.push(seg);
                }
                start = idx + 1;
            }
            _ => {}
        }
    }
    let tail = side[start..].trim();
    if !tail.is_empty() {
        terms.push(tail);
    }
    terms
}

fn analyze_tensor_side(side: &str) -> Result<(Vec<TensorSlot>, Vec<String>, bool, bool), String> {
    let raw_terms = split_tensor_sum(side);
    if raw_terms.is_empty() {
        return Err("빈 텐서 표현식입니다".to_string());
    }
    let mut expected_free: Option<Vec<TensorSlot>> = None;
    let mut all_dummies = BTreeSet::new();
    let mut all_zero = true;
    let mut sym_zero = false;

    for t in raw_terms {
        let info = analyze_tensor_term(t)?;
        for d in info.dummy_indices {
            all_dummies.insert(d);
        }
        if info.vanishes_by_symmetry {
            sym_zero = true;
        }
        if !info.is_literal_zero && !info.vanishes_by_symmetry {
            all_zero = false;
        }
        if !info.is_literal_zero {
            match &expected_free {
                None => expected_free = Some(info.free_slots),
                Some(exp) if exp != &info.free_slots => {
                    return Err(format!(
                        "덧셈 항 간 자유 인덱스 불일치: {exp:?} != {:?} (PPL1 기각)",
                        info.free_slots
                    ));
                }
                _ => {}
            }
        }
    }

    Ok((
        expected_free.unwrap_or_default(),
        all_dummies.into_iter().collect(),
        all_zero,
        sym_zero,
    ))
}

/// Result of Einstein tensor index balance & symmetry verification.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TensorVerifyResult {
    pub valid: bool,
    pub free_indices: Vec<TensorSlot>,
    pub dummy_indices: Vec<String>,
    pub vanishes_by_symmetry: bool,
    pub summary: String,
}

/// Verify a tensor expression or equation (`TENSOR: ...`) under Einstein summation rules
/// and symmetric x antisymmetric contraction vanishing.
pub fn verify_tensor_expr(raw: &str) -> TensorVerifyResult {
    let trimmed = raw.trim();
    if let Some((lhs, rhs)) = trimmed.split_once("==").or_else(|| trimmed.split_once('=')) {
        let lhs_res = analyze_tensor_side(lhs.trim());
        let rhs_res = analyze_tensor_side(rhs.trim());
        match (lhs_res, rhs_res) {
            (Ok((l_free, l_dum, l_zero, l_sym)), Ok((r_free, r_dum, r_zero, r_sym))) => {
                let mut dummies = l_dum;
                for d in r_dum {
                    if !dummies.contains(&d) {
                        dummies.push(d);
                    }
                }
                let rhs_is_literal_zero = rhs.trim() == "0";
                let lhs_is_literal_zero = lhs.trim() == "0";

                if rhs_is_literal_zero {
                    if l_zero {
                        return TensorVerifyResult {
                            valid: true,
                            free_indices: l_free,
                            dummy_indices: dummies,
                            vanishes_by_symmetry: l_sym,
                            summary: if l_sym {
                                format!(
                                    "텐서 대칭×반대칭 축약 항등 소거 증명 완료: {trimmed} (PASS)"
                                )
                            } else {
                                format!("텐서 등식 정합 통과: {trimmed}")
                            },
                        };
                    }
                    return TensorVerifyResult {
                        valid: false,
                        free_indices: l_free,
                        dummy_indices: dummies,
                        vanishes_by_symmetry: false,
                        summary: format!(
                            "텐서 항등 소거 근거 없음: 좌변이 대칭×반대칭 소거 항이 아닙니다 ({trimmed}, PPL1 기각)"
                        ),
                    };
                }

                if l_sym && !r_zero && !lhs_is_literal_zero {
                    return TensorVerifyResult {
                        valid: false,
                        free_indices: l_free,
                        dummy_indices: dummies,
                        vanishes_by_symmetry: true,
                        summary: format!(
                            "텐서 모순(PPL1 기각): 대칭×반대칭 축약 좌변은 항등적으로 0이나 우변이 비영입니다 ({trimmed})"
                        ),
                    };
                }

                if l_free != r_free {
                    return TensorVerifyResult {
                        valid: false,
                        free_indices: l_free.clone(),
                        dummy_indices: dummies,
                        vanishes_by_symmetry: l_sym || r_sym,
                        summary: format!(
                            "자유 인덱스 불일치(PPL1 기각): 좌변 {l_free:?} != 우변 {r_free:?}"
                        ),
                    };
                }

                TensorVerifyResult {
                    valid: true,
                    free_indices: l_free.clone(),
                    dummy_indices: dummies.clone(),
                    vanishes_by_symmetry: l_sym || r_sym,
                    summary: format!(
                        "아인슈타인 인덱스 정합 통과: 자유={l_free:?}, 더미={dummies:?} ({trimmed})"
                    ),
                }
            }
            (Err(e), _) | (_, Err(e)) => TensorVerifyResult {
                valid: false,
                free_indices: Vec::new(),
                dummy_indices: Vec::new(),
                vanishes_by_symmetry: false,
                summary: e,
            },
        }
    } else {
        match analyze_tensor_side(trimmed) {
            Ok((free, dummies, all_zero, sym_zero)) => TensorVerifyResult {
                valid: true,
                free_indices: free.clone(),
                dummy_indices: dummies.clone(),
                vanishes_by_symmetry: sym_zero,
                summary: if sym_zero || all_zero {
                    format!(
                        "아인슈타인 정합 통과 + 대칭×반대칭 축약 결과 == 0 (더미={dummies:?})"
                    )
                } else {
                    format!("아인슈타인 인덱스 정합 통과: 자유={free:?}, 더미={dummies:?}")
                },
            },
            Err(e) => TensorVerifyResult {
                valid: false,
                free_indices: Vec::new(),
                dummy_indices: Vec::new(),
                vanishes_by_symmetry: false,
                summary: e,
            },
        }
    }
}

// ============================================================================
// 3. Unified Parser & `AdvancedPhysicsPort` (`SensoryMotorPort` implementation)
// ============================================================================

/// Structured output returned by [`solve_advanced_physics_str`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AdvancedPhysicsOutcome {
    pub accepted: bool,
    pub category: String,
    pub answer: String,
    pub noether_conserved: Option<String>,
    pub pam_q8: i32,
    pub ppl1_q8: i32,
}

/// Evaluate a `LAGRANGIAN:` or `TENSOR:` specification and return a verified or `PPL1`-rejected outcome.
pub fn solve_advanced_physics_str(input: &str) -> Result<AdvancedPhysicsOutcome, String> {
    let trimmed = input.trim();
    if let Some(rest) = trimmed
        .strip_prefix("LAGRANGIAN:")
        .or_else(|| trimmed.strip_prefix("lagrangian:"))
    {
        let r = rest.trim();
        let (l_part, claim_part) = match r.split_once("=>") {
            Some((a, b)) => (a.trim(), Some(b.trim())),
            None => (r, None),
        };
        let res = analyze_lagrangian(l_part, claim_part)?;
        return Ok(AdvancedPhysicsOutcome {
            accepted: res.verified,
            category: "LAGRANGIAN".to_string(),
            answer: res.summary,
            noether_conserved: res.noether_conserved_momentum,
            pam_q8: if res.verified { 256 } else { 0 },
            ppl1_q8: if res.verified { 0 } else { 256 },
        });
    }

    if let Some(rest) = trimmed
        .strip_prefix("TENSOR:")
        .or_else(|| trimmed.strip_prefix("tensor:"))
    {
        let res = verify_tensor_expr(rest.trim());
        return Ok(AdvancedPhysicsOutcome {
            accepted: res.valid,
            category: "TENSOR".to_string(),
            answer: res.summary,
            noether_conserved: None,
            pam_q8: if res.valid { 256 } else { 0 },
            ppl1_q8: if res.valid { 0 } else { 256 },
        });
    }

    Err("지원 형식: LAGRANGIAN: 1/2*m*dq^2 - 1/2*k*q^2 | TENSOR: S^{mu,nu} * A_{mu,nu} == 0"
        .to_string())
}

/// [`SensoryMotorPort`] exposing symbolic Lagrangian mechanics, Noether's Theorem,
/// and Einstein tensor verification to `GearCortex`.
#[derive(Debug, Clone, Default)]
pub struct AdvancedPhysicsPort {
    pub queue: VecDeque<String>,
    pub checks_passed: u64,
    pub checks_rejected: u64,
}

impl AdvancedPhysicsPort {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn enqueue(&mut self, query: impl Into<String>) {
        self.queue.push_back(query.into());
    }
}

impl SensoryMotorPort for AdvancedPhysicsPort {
    fn port_name(&self) -> &str {
        "advanced-physics-port"
    }

    fn sense(&mut self) -> Option<SensoryPacket> {
        let q = self.queue.pop_front()?;
        let key = fnv1a_64(q.as_bytes());
        Some(SensoryPacket {
            channel: SensoryChannel::ToolResult,
            text: Some(q),
            symbol_key: key,
            torus_hint: None,
            reward_pam: Gear16::ZERO,
            penalty_ppl1: Gear16::ZERO,
        })
    }

    fn act(&mut self, command: &MotorCommand) -> ActionOutcome {
        let raw = command.text.as_deref().unwrap_or("").trim();
        match solve_advanced_physics_str(raw) {
            Ok(res) if res.accepted => {
                self.checks_passed = self.checks_passed.saturating_add(1);
                let coord = TorusCoord::from_symbol(&res.answer);
                ActionOutcome {
                    accepted: true,
                    feedback_text: res.answer,
                    reward_pam: Gear16::from_raw(res.pam_q8.min(i16::MAX as i32) as i16),
                    penalty_ppl1: Gear16::ZERO,
                    next_observation: Some(SensoryPacket {
                        channel: SensoryChannel::ToolResult,
                        text: Some(raw.to_string()),
                        symbol_key: fnv1a_64(raw.as_bytes()),
                        torus_hint: Some(MultiEpgTorus::encode_coord(coord, Gear16::ONE)),
                        reward_pam: Gear16::ONE,
                        penalty_ppl1: Gear16::ZERO,
                    }),
                }
            }
            Ok(res) => {
                self.checks_rejected = self.checks_rejected.saturating_add(1);
                ActionOutcome {
                    accepted: false,
                    feedback_text: res.answer,
                    reward_pam: Gear16::ZERO,
                    penalty_ppl1: Gear16::from_raw(res.ppl1_q8.min(i16::MAX as i32) as i16),
                    next_observation: None,
                }
            }
            Err(err) => {
                self.checks_rejected = self.checks_rejected.saturating_add(1);
                ActionOutcome {
                    accepted: false,
                    feedback_text: err,
                    reward_pam: Gear16::ZERO,
                    penalty_ppl1: Gear16::ONE,
                    next_observation: None,
                }
            }
        }
    }
}
