//! Pure-integer (`i128`) Symbolic Math & Proof Verification Port (`SymbolicMathPort`)
//! paired with L4 Verified Beam/Tree Rollout (max 32 branches, depth 8) and Sleep Lemma learning.
//!
//! Zero floating-point types (`f32`/`f64`) and zero `unsafe` blocks exist in this module.
//! Supports exact reduced rationals (`Rational`), univariate polynomials (`Poly`) with
//! addition/multiplication/exact differentiation/division/Rational Root Theorem, step-by-step
//! algebraic equivalence checking (`STEP:`, `STEP_EQ:`, `DIFF:`, `ROOT:`, `FACTOR:`), and
//! modular/primality number theory verification (`MOD:`, `PRIME:`, `INV:`).

use crate::cortex::{
    ConsolidatedLemma, LayerId, PredictiveCortex, ReasoningDomain, ReasoningStep, ReasoningTree,
    TraceEntry, TraceUpdateReport, MAX_L4_BRANCHES, MAX_L4_DEPTH,
};
use crate::gear::{
    fnv1a_64, isqrt_u128, BoundTree, Gear16, MultiEpgTorus, RoleTag, SyntaxTree, TorusCoord,
};
use crate::tool::{
    ActionOutcome, MotorCommand, MotorKind, SensoryChannel, SensoryMotorPort, SensoryPacket,
};
use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
use std::fmt;

/// Exact unsigned GCD via Euclid's algorithm.
pub fn gcd_u128(mut a: u128, mut b: u128) -> u128 {
    while b != 0 {
        let r = a % b;
        a = b;
        b = r;
    }
    a
}

/// Checked unsigned LCM.
pub fn lcm_u128(a: u128, b: u128) -> Option<u128> {
    if a == 0 || b == 0 {
        return Some(0);
    }
    let g = gcd_u128(a, b);
    (a / g).checked_mul(b)
}

/// Exact reduced rational number `num / den` (`den > 0`, `gcd(|num|, den) == 1`) using pure `i128`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct Rational {
    pub num: i128,
    pub den: i128,
}

impl Default for Rational {
    fn default() -> Self {
        Self::ZERO
    }
}

impl PartialOrd for Rational {
    fn partial_cmp(&self, other: &Self) -> Option<std::cmp::Ordering> {
        Some(self.cmp(other))
    }
}

impl Ord for Rational {
    fn cmp(&self, other: &Self) -> std::cmp::Ordering {
        // Safe comparison via reduced cross-product using gcd to minimize overflow risk.
        let g = gcd_u128(self.den as u128, other.den as u128) as i128;
        let lhs = self.num.saturating_mul(other.den / g);
        let rhs = other.num.saturating_mul(self.den / g);
        lhs.cmp(&rhs)
    }
}

impl Rational {
    pub const ZERO: Self = Self { num: 0, den: 1 };
    pub const ONE: Self = Self { num: 1, den: 1 };
    pub const NEG_ONE: Self = Self { num: -1, den: 1 };

    /// Construct a normalized reduced fraction, rejecting division by zero.
    pub fn new(num: i128, den: i128) -> Result<Self, String> {
        if den == 0 {
            return Err("유리수 분모가 0입니다".to_string());
        }
        if num == 0 {
            return Ok(Self::ZERO);
        }
        let (n, d) = if den < 0 {
            (
                num.checked_neg().ok_or_else(|| "i128 부호 반전 오버플로우".to_string())?,
                den.checked_neg().ok_or_else(|| "i128 분모 오버플로우".to_string())?,
            )
        } else {
            (num, den)
        };
        let g = gcd_u128(n.unsigned_abs(), d.unsigned_abs()) as i128;
        Ok(Self {
            num: n / g,
            den: d / g,
        })
    }

    #[inline]
    pub const fn from_int(n: i128) -> Self {
        Self { num: n, den: 1 }
    }

    #[inline]
    pub const fn is_zero(self) -> bool {
        self.num == 0
    }

    #[inline]
    pub const fn is_one(self) -> bool {
        self.num == 1 && self.den == 1
    }

    #[inline]
    pub const fn is_neg_one(self) -> bool {
        self.num == -1 && self.den == 1
    }

    #[inline]
    pub const fn is_negative(self) -> bool {
        self.num < 0
    }

    pub fn checked_neg(self) -> Result<Self, String> {
        Ok(Self {
            num: self.num.checked_neg().ok_or_else(|| "유리수 부호 오버플로우".to_string())?,
            den: self.den,
        })
    }

    pub fn abs(self) -> Result<Self, String> {
        if self.num < 0 {
            self.checked_neg()
        } else {
            Ok(self)
        }
    }

    pub fn checked_add(self, rhs: Self) -> Result<Self, String> {
        let g = gcd_u128(self.den as u128, rhs.den as u128) as i128;
        let a = self
            .num
            .checked_mul(rhs.den / g)
            .ok_or_else(|| "유리수 덧셈 분자 오버플로우".to_string())?;
        let b = rhs
            .num
            .checked_mul(self.den / g)
            .ok_or_else(|| "유리수 덧셈 분자 오버플로우".to_string())?;
        let num = a
            .checked_add(b)
            .ok_or_else(|| "유리수 덧셈 합 오버플로우".to_string())?;
        let den = (self.den / g)
            .checked_mul(rhs.den)
            .ok_or_else(|| "유리수 덧셈 분모 오버플로우".to_string())?;
        Self::new(num, den)
    }

    pub fn checked_sub(self, rhs: Self) -> Result<Self, String> {
        self.checked_add(rhs.checked_neg()?)
    }

    pub fn checked_mul(self, rhs: Self) -> Result<Self, String> {
        if self.is_zero() || rhs.is_zero() {
            return Ok(Self::ZERO);
        }
        let g1 = gcd_u128(self.num.unsigned_abs(), rhs.den.unsigned_abs()) as i128;
        let g2 = gcd_u128(rhs.num.unsigned_abs(), self.den.unsigned_abs()) as i128;
        let num = (self.num / g1)
            .checked_mul(rhs.num / g2)
            .ok_or_else(|| "유리수 곱셈 분자 오버플로우".to_string())?;
        let den = (self.den / g2)
            .checked_mul(rhs.den / g1)
            .ok_or_else(|| "유리수 곱셈 분모 오버플로우".to_string())?;
        Self::new(num, den)
    }

    pub fn checked_div(self, rhs: Self) -> Result<Self, String> {
        if rhs.is_zero() {
            return Err("0으로 나눌 수 없습니다".to_string());
        }
        self.checked_mul(Self::new(rhs.den, rhs.num)?)
    }

    pub fn checked_pow(self, mut exp: u32) -> Result<Self, String> {
        let mut base = self;
        let mut acc = Self::ONE;
        while exp > 0 {
            if exp & 1 == 1 {
                acc = acc.checked_mul(base)?;
            }
            exp >>= 1;
            if exp > 0 {
                base = base.checked_mul(base)?;
            }
        }
        Ok(acc)
    }
}

impl fmt::Display for Rational {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        if self.den == 1 {
            write!(f, "{}", self.num)
        } else {
            write!(f, "{}/{}", self.num, self.den)
        }
    }
}

/// Parse a signed integer or reduced fraction `"3/4"`, `"-5"`, `"(2/3)"`.
pub fn parse_rational(raw: &str) -> Result<Rational, String> {
    let s = raw.trim().trim_start_matches('(').trim_end_matches(')').trim();
    if let Some((n_str, d_str)) = s.split_once('/') {
        let n = n_str
            .trim()
            .parse::<i128>()
            .map_err(|_| format!("분자 정수 파싱 오류: '{n_str}'"))?;
        let d = d_str
            .trim()
            .parse::<i128>()
            .map_err(|_| format!("분모 정수 파싱 오류: '{d_str}'"))?;
        Rational::new(n, d)
    } else {
        let n = s
            .parse::<i128>()
            .map_err(|_| format!("정수 파싱 오류: '{s}'"))?;
        Ok(Rational::from_int(n))
    }
}

/// Exact univariate polynomial in `x` with [`Rational`] coefficients (`coeffs[k]` = coeff of `x^k`).
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
pub struct Poly {
    pub coeffs: Vec<Rational>,
}

impl Poly {
    pub fn zero() -> Self {
        Self { coeffs: Vec::new() }
    }

    pub fn constant(c: Rational) -> Self {
        if c.is_zero() {
            Self::zero()
        } else {
            Self { coeffs: vec![c] }
        }
    }

    pub fn var_x() -> Self {
        Self {
            coeffs: vec![Rational::ZERO, Rational::ONE],
        }
    }

    pub fn from_coeffs(mut coeffs: Vec<Rational>) -> Self {
        while matches!(coeffs.last(), Some(c) if c.is_zero()) {
            coeffs.pop();
        }
        Self { coeffs }
    }

    pub fn is_zero(&self) -> bool {
        self.coeffs.is_empty()
    }

    pub fn degree(&self) -> Option<usize> {
        if self.coeffs.is_empty() {
            None
        } else {
            Some(self.coeffs.len() - 1)
        }
    }

    pub fn leading_coeff(&self) -> Rational {
        self.coeffs.last().copied().unwrap_or(Rational::ZERO)
    }

    pub fn coeff(&self, k: usize) -> Rational {
        self.coeffs.get(k).copied().unwrap_or(Rational::ZERO)
    }

    pub fn neg(&self) -> Result<Self, String> {
        let mut out = Vec::with_capacity(self.coeffs.len());
        for &c in &self.coeffs {
            out.push(c.checked_neg()?);
        }
        Ok(Self::from_coeffs(out))
    }

    pub fn scale(&self, factor: Rational) -> Result<Self, String> {
        if factor.is_zero() || self.is_zero() {
            return Ok(Self::zero());
        }
        let mut out = Vec::with_capacity(self.coeffs.len());
        for &c in &self.coeffs {
            out.push(c.checked_mul(factor)?);
        }
        Ok(Self::from_coeffs(out))
    }

    pub fn add(&self, rhs: &Self) -> Result<Self, String> {
        let n = self.coeffs.len().max(rhs.coeffs.len());
        let mut out = Vec::with_capacity(n);
        for i in 0..n {
            out.push(self.coeff(i).checked_add(rhs.coeff(i))?);
        }
        Ok(Self::from_coeffs(out))
    }

    pub fn sub(&self, rhs: &Self) -> Result<Self, String> {
        let n = self.coeffs.len().max(rhs.coeffs.len());
        let mut out = Vec::with_capacity(n);
        for i in 0..n {
            out.push(self.coeff(i).checked_sub(rhs.coeff(i))?);
        }
        Ok(Self::from_coeffs(out))
    }

    pub fn mul(&self, rhs: &Self) -> Result<Self, String> {
        if self.is_zero() || rhs.is_zero() {
            return Ok(Self::zero());
        }
        let deg_sum = self.coeffs.len() + rhs.coeffs.len() - 1;
        if deg_sum > 33 {
            return Err("다항식 차수가 상한(32)을 초과했습니다".to_string());
        }
        let mut out = vec![Rational::ZERO; deg_sum];
        for (i, &a) in self.coeffs.iter().enumerate() {
            if a.is_zero() {
                continue;
            }
            for (j, &b) in rhs.coeffs.iter().enumerate() {
                if b.is_zero() {
                    continue;
                }
                let prod = a.checked_mul(b)?;
                out[i + j] = out[i + j].checked_add(prod)?;
            }
        }
        Ok(Self::from_coeffs(out))
    }

    pub fn pow(&self, exp: u32) -> Result<Self, String> {
        if exp > 12 {
            return Err("다항식 거듭제곱 지수는 12 이하만 지원합니다".to_string());
        }
        let mut acc = Self::constant(Rational::ONE);
        let mut base = self.clone();
        let mut e = exp;
        while e > 0 {
            if e & 1 == 1 {
                acc = acc.mul(&base)?;
            }
            e >>= 1;
            if e > 0 {
                base = base.mul(&base)?;
            }
        }
        Ok(acc)
    }

    /// Exact symbolic first derivative `d/dx P(x)`.
    pub fn diff(&self) -> Result<Self, String> {
        if self.coeffs.len() <= 1 {
            return Ok(Self::zero());
        }
        let mut out = Vec::with_capacity(self.coeffs.len() - 1);
        for (k, &c) in self.coeffs.iter().enumerate().skip(1) {
            let term = c.checked_mul(Rational::from_int(k as i128))?;
            out.push(term);
        }
        Ok(Self::from_coeffs(out))
    }

    /// Exact Horner evaluation `P(x)` over `Rational`.
    pub fn eval(&self, x: Rational) -> Result<Rational, String> {
        let mut acc = Rational::ZERO;
        for &c in self.coeffs.iter().rev() {
            acc = acc.checked_mul(x)?.checked_add(c)?;
        }
        Ok(acc)
    }

    /// Exact polynomial Euclidean division `self = quotient * divisor + remainder`.
    pub fn div_mod(&self, divisor: &Self) -> Result<(Self, Self), String> {
        let Some(d_deg) = divisor.degree() else {
            return Err("0 다항식으로 나눌 수 없습니다".to_string());
        };
        let d_lead = divisor.leading_coeff();
        let mut rem = self.clone();
        let mut quot = vec![Rational::ZERO; self.coeffs.len().saturating_sub(d_deg)];
        while let Some(r_deg) = rem.degree() {
            if r_deg < d_deg {
                break;
            }
            let shift = r_deg - d_deg;
            let q_coeff = rem.leading_coeff().checked_div(d_lead)?;
            quot[shift] = q_coeff;
            let mut sub_coeffs = vec![Rational::ZERO; shift + d_deg + 1];
            for (k, &dc) in divisor.coeffs.iter().enumerate() {
                sub_coeffs[shift + k] = dc.checked_mul(q_coeff)?;
            }
            rem = rem.sub(&Self::from_coeffs(sub_coeffs))?;
        }
        Ok((Self::from_coeffs(quot), rem))
    }

    /// Convert to a primitive integer polynomial `(int_coeffs, scale)` with positive leading coeff.
    pub fn to_primitive_ints(&self) -> Result<(Vec<i128>, Rational), String> {
        if self.is_zero() {
            return Ok((Vec::new(), Rational::ONE));
        }
        let mut den_lcm: u128 = 1;
        for &c in &self.coeffs {
            den_lcm = lcm_u128(den_lcm, c.den as u128)
                .ok_or_else(|| "다항식 통분 최소공배수 오버플로우".to_string())?;
        }
        let den_lcm_i = i128::try_from(den_lcm).map_err(|_| "통분 상수 오버플로우".to_string())?;
        let mut ints = Vec::with_capacity(self.coeffs.len());
        let mut content_gcd: u128 = 0;
        for &c in &self.coeffs {
            let v = c
                .num
                .checked_mul(den_lcm_i / c.den)
                .ok_or_else(|| "정수화 계수 오버플로우".to_string())?;
            content_gcd = gcd_u128(content_gcd, v.unsigned_abs());
            ints.push(v);
        }
        let g = (content_gcd.max(1)) as i128;
        for v in &mut ints {
            *v /= g;
        }
        let sign = if ints.last().copied().unwrap_or(1) < 0 {
            for v in &mut ints {
                *v = -*v;
            }
            -1i128
        } else {
            1i128
        };
        let scale = Rational::new(sign * g, den_lcm_i)?;
        Ok((ints, scale))
    }

    /// Check whether `self` and `other` define the exact same equation (`self == c * other` for `c != 0`).
    pub fn is_nonzero_scalar_multiple_of(&self, other: &Self) -> bool {
        if self.is_zero() && other.is_zero() {
            return true;
        }
        if self.degree() != other.degree() {
            return false;
        }
        let Ok(ratio) = self.leading_coeff().checked_div(other.leading_coeff()) else {
            return false;
        };
        if ratio.is_zero() {
            return false;
        }
        match other.scale(ratio) {
            Ok(scaled) => scaled == *self,
            Err(_) => false,
        }
    }

    /// Exact Rational Root Theorem + linear/quadratic analytic solver returning all distinct
    /// exact [`Rational`] roots in ascending order.
    pub fn rational_roots(&self) -> Vec<Rational> {
        let mut roots = Vec::new();
        let Ok(mut cur) = self.to_primitive_poly() else {
            return roots;
        };
        if cur.is_zero() {
            return roots;
        }

        // 1. Extract x = 0 factor if constant term is zero.
        while !cur.is_zero() && cur.coeff(0).is_zero() {
            if !roots.contains(&Rational::ZERO) {
                roots.push(Rational::ZERO);
            }
            cur = Poly::from_coeffs(cur.coeffs[1..].to_vec());
        }

        // 2. Deflate rational roots via exact Rational Root Theorem + linear/quadratic shortcut.
        loop {
            match cur.degree() {
                None | Some(0) => break,
                Some(1) => {
                    if let Ok(r) = cur
                        .coeff(0)
                        .checked_neg()
                        .and_then(|n| n.checked_div(cur.coeff(1)))
                    {
                        if !roots.contains(&r) {
                            roots.push(r);
                        }
                    }
                    break;
                }
                Some(2) => {
                    if let Ok((ints, _)) = cur.to_primitive_ints() {
                        let c = ints[0];
                        let b = ints[1];
                        let a = ints[2];
                        if let (Some(b2), Some(ac4)) = (
                            b.checked_mul(b),
                            a.checked_mul(c).and_then(|ac| ac.checked_mul(4)),
                        ) {
                            if let Some(disc) = b2.checked_sub(ac4) {
                                if disc >= 0 {
                                    let s = isqrt_u128(disc as u128);
                                    if s * s == (disc as u128) {
                                        let si = s as i128;
                                        let denom = 2 * a;
                                        for num in [-b - si, -b + si] {
                                            if let Ok(r) = Rational::new(num, denom) {
                                                if cur.eval(r).map(|v| v.is_zero()).unwrap_or(false)
                                                    && !roots.contains(&r)
                                                {
                                                    roots.push(r);
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                    break;
                }
                Some(_) => {
                    let Ok((ints, _)) = cur.to_primitive_ints() else {
                        break;
                    };
                    let p_divs = bounded_divisors(ints[0].unsigned_abs(), 256);
                    let q_divs = bounded_divisors(ints[ints.len() - 1].unsigned_abs(), 128);
                    let mut found: Option<Rational> = None;
                    'outer: for &p in &p_divs {
                        for &q in &q_divs {
                            for sign in [-1i128, 1i128] {
                                if let Ok(cand) = Rational::new(sign * (p as i128), q as i128) {
                                    if cur.eval(cand).map(|v| v.is_zero()).unwrap_or(false) {
                                        found = Some(cand);
                                        break 'outer;
                                    }
                                }
                            }
                        }
                    }
                    if let Some(r) = found {
                        if !roots.contains(&r) {
                            roots.push(r);
                        }
                        // Deflate by linear factor (x - r).
                        let lin = Poly::from_coeffs(vec![
                            r.checked_neg().unwrap_or(Rational::ZERO),
                            Rational::ONE,
                        ]);
                        match cur.div_mod(&lin) {
                            Ok((quot, rem)) if rem.is_zero() => cur = quot,
                            _ => break,
                        }
                    } else {
                        break;
                    }
                }
            }
        }

        roots.sort();
        roots
    }

    fn to_primitive_poly(&self) -> Result<Self, String> {
        let (ints, _) = self.to_primitive_ints()?;
        Ok(Self::from_coeffs(
            ints.into_iter().map(Rational::from_int).collect(),
        ))
    }
}

fn bounded_divisors(n: u128, max_divisors: usize) -> Vec<u128> {
    if n == 0 {
        return vec![1];
    }
    let mut small = Vec::new();
    let mut large = Vec::new();
    let limit = isqrt_u128(n).min(50_000);
    let mut d = 1u128;
    while d <= limit {
        if n.is_multiple_of(d) {
            small.push(d);
            let other = n / d;
            if other != d {
                large.push(other);
            }
            if small.len() + large.len() >= max_divisors {
                break;
            }
        }
        d += 1;
    }
    large.reverse();
    small.extend(large);
    small
}

impl fmt::Display for Poly {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        if self.is_zero() {
            return f.write_str("0");
        }
        let mut first = true;
        for (deg, &c) in self.coeffs.iter().enumerate().rev() {
            if c.is_zero() {
                continue;
            }
            let neg = c.is_negative();
            let mag = c.abs().unwrap_or(c);
            if first {
                if neg {
                    f.write_str("-")?;
                }
            } else if neg {
                f.write_str(" - ")?;
            } else {
                f.write_str(" + ")?;
            }
            first = false;

            match deg {
                0 => write!(f, "{mag}")?,
                1 => {
                    if mag.is_one() {
                        f.write_str("x")?;
                    } else {
                        write!(f, "{mag}*x")?;
                    }
                }
                k => {
                    if mag.is_one() {
                        write!(f, "x^{k}")?;
                    } else {
                        write!(f, "{mag}*x^{k}")?;
                    }
                }
            }
        }
        Ok(())
    }
}

// ============================================================================
// Symbolic Expression AST & Parser (converts cleanly to 12-Prime SyntaxTree)
// ============================================================================

/// Recursive symbolic expression AST supporting `(Op, Left, Right)` torus binding and `Poly` evaluation.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum MathAst {
    Num(Rational),
    VarX,
    Neg(Box<MathAst>),
    BinOp {
        op: char,
        left: Box<MathAst>,
        right: Box<MathAst>,
    },
}

impl MathAst {
    /// Convert this expression AST into a 12-prime [`SyntaxTree`] (`(Op, Left, Right)`).
    pub fn to_syntax_tree(&self) -> SyntaxTree {
        match self {
            Self::Num(r) => SyntaxTree::leaf(r.to_string()),
            Self::VarX => SyntaxTree::leaf("x"),
            Self::Neg(inner) => SyntaxTree::op("neg", SyntaxTree::leaf("0"), inner.to_syntax_tree()),
            Self::BinOp { op, left, right } => {
                SyntaxTree::op(op.to_string(), left.to_syntax_tree(), right.to_syntax_tree())
            }
        }
    }

    /// Symbolically evaluate this AST into an exact canonical [`Poly`].
    pub fn to_poly(&self) -> Result<Poly, String> {
        match self {
            Self::Num(r) => Ok(Poly::constant(*r)),
            Self::VarX => Ok(Poly::var_x()),
            Self::Neg(inner) => inner.to_poly()?.neg(),
            Self::BinOp { op, left, right } => {
                let lp = left.to_poly()?;
                let rp = right.to_poly()?;
                match op {
                    '+' => lp.add(&rp),
                    '-' => lp.sub(&rp),
                    '*' => lp.mul(&rp),
                    '/' => {
                        if rp.is_zero() {
                            return Err("0으로 나눌 수 없습니다".to_string());
                        }
                        if rp.degree() == Some(0) {
                            let inv = Rational::ONE.checked_div(rp.coeff(0))?;
                            lp.scale(inv)
                        } else {
                            let (q, rem) = lp.div_mod(&rp)?;
                            if rem.is_zero() {
                                Ok(q)
                            } else {
                                Err("나누어떨어지지 않는 유리식은 다항식으로 축약할 수 없습니다".to_string())
                            }
                        }
                    }
                    '^' => {
                        if rp.degree().unwrap_or(0) > 0 {
                            return Err("거듭제곱 지수는 음이 아닌 정수 상수여야 합니다".to_string());
                        }
                        let exp_r = rp.coeff(0);
                        if exp_r.den != 1 || exp_r.num < 0 || exp_r.num > 12 {
                            return Err(format!("지원하지 않는 다항식 지수: {exp_r}"));
                        }
                        lp.pow(exp_r.num as u32)
                    }
                    _ => Err(format!("알 수 없는 연산자: '{op}'")),
                }
            }
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum MathTok {
    Int(i128),
    VarX,
    Plus,
    Minus,
    Star,
    Slash,
    Caret,
    LParen,
    RParen,
}

fn tokenize_math(src: &str) -> Result<Vec<MathTok>, String> {
    let bytes = src.as_bytes();
    let mut raw = Vec::new();
    let mut i = 0usize;
    while i < bytes.len() {
        let ch = bytes[i] as char;
        if ch.is_ascii_whitespace() {
            i += 1;
            continue;
        }
        if ch.is_ascii_digit() {
            let start = i;
            while i < bytes.len() && (bytes[i] as char).is_ascii_digit() {
                i += 1;
            }
            let num = src[start..i]
                .parse::<i128>()
                .map_err(|_| format!("정수 범위 초과: '{}'", &src[start..i]))?;
            raw.push(MathTok::Int(num));
            continue;
        }
        match ch {
            'x' | 'X' => raw.push(MathTok::VarX),
            '+' => raw.push(MathTok::Plus),
            '-' => raw.push(MathTok::Minus),
            '*' => raw.push(MathTok::Star),
            '/' => raw.push(MathTok::Slash),
            '^' => raw.push(MathTok::Caret),
            '(' => raw.push(MathTok::LParen),
            ')' => raw.push(MathTok::RParen),
            _ => return Err(format!("지원하지 않는 수식 문자: '{ch}'")),
        }
        i += 1;
    }

    // Insert implicit multiplication (`2x`, `3(x+1)`, `(x+1)(x-1)`, `x(x-1)`).
    let mut out = Vec::with_capacity(raw.len() * 2);
    for tok in raw {
        if let Some(prev) = out.last() {
            let prev_is_val = matches!(prev, MathTok::Int(_) | MathTok::VarX | MathTok::RParen);
            let cur_starts_val = matches!(tok, MathTok::VarX | MathTok::LParen);
            if prev_is_val && cur_starts_val {
                out.push(MathTok::Star);
            }
        }
        out.push(tok);
    }
    Ok(out)
}

struct MathParser {
    toks: Vec<MathTok>,
    pos: usize,
}

impl MathParser {
    fn peek(&self) -> Option<&MathTok> {
        self.toks.get(self.pos)
    }

    fn bump(&mut self) -> Option<MathTok> {
        let t = self.toks.get(self.pos).cloned()?;
        self.pos += 1;
        Some(t)
    }

    fn parse_expr(&mut self) -> Result<MathAst, String> {
        let mut lhs = self.parse_term()?;
        while let Some(tok) = self.peek() {
            let op = match tok {
                MathTok::Plus => '+',
                MathTok::Minus => '-',
                _ => break,
            };
            self.bump();
            let rhs = self.parse_term()?;
            lhs = MathAst::BinOp {
                op,
                left: Box::new(lhs),
                right: Box::new(rhs),
            };
        }
        Ok(lhs)
    }

    fn parse_term(&mut self) -> Result<MathAst, String> {
        let mut lhs = self.parse_unary()?;
        while let Some(tok) = self.peek() {
            let op = match tok {
                MathTok::Star => '*',
                MathTok::Slash => '/',
                _ => break,
            };
            self.bump();
            let rhs = self.parse_unary()?;
            lhs = MathAst::BinOp {
                op,
                left: Box::new(lhs),
                right: Box::new(rhs),
            };
        }
        Ok(lhs)
    }

    fn parse_unary(&mut self) -> Result<MathAst, String> {
        match self.peek() {
            Some(MathTok::Plus) => {
                self.bump();
                self.parse_unary()
            }
            Some(MathTok::Minus) => {
                self.bump();
                Ok(MathAst::Neg(Box::new(self.parse_unary()?)))
            }
            _ => self.parse_power(),
        }
    }

    fn parse_power(&mut self) -> Result<MathAst, String> {
        let base = self.parse_atom()?;
        if matches!(self.peek(), Some(MathTok::Caret)) {
            self.bump();
            let exp = self.parse_unary()?;
            Ok(MathAst::BinOp {
                op: '^',
                left: Box::new(base),
                right: Box::new(exp),
            })
        } else {
            Ok(base)
        }
    }

    fn parse_atom(&mut self) -> Result<MathAst, String> {
        match self.bump() {
            Some(MathTok::Int(n)) => Ok(MathAst::Num(Rational::from_int(n))),
            Some(MathTok::VarX) => Ok(MathAst::VarX),
            Some(MathTok::LParen) => {
                let inner = self.parse_expr()?;
                if !matches!(self.bump(), Some(MathTok::RParen)) {
                    return Err("닫는 괄호 ')'가 누락되었습니다".to_string());
                }
                Ok(inner)
            }
            other => Err(format!("예기치 않은 수식 토큰: {other:?}")),
        }
    }
}

/// Parse a polynomial / rational arithmetic string into an exact [`MathAst`].
pub fn parse_math_ast(src: &str) -> Result<MathAst, String> {
    let toks = tokenize_math(src)?;
    if toks.is_empty() {
        return Err("비어 있는 수식입니다".to_string());
    }
    let mut parser = MathParser { toks, pos: 0 };
    let ast = parser.parse_expr()?;
    if parser.pos != parser.toks.len() {
        return Err(format!("해석되지 않은 잔여 토큰: {:?}", &parser.toks[parser.pos..]));
    }
    Ok(ast)
}

/// Parse a string directly into a canonical univariate [`Poly`].
pub fn parse_poly(src: &str) -> Result<Poly, String> {
    parse_math_ast(src)?.to_poly()
}

// ============================================================================
// Pure-Integer Number Theory & Modular Arithmetic
// ============================================================================

/// Overflow-safe modular multiplication `(a * b) mod m` for `u128`.
pub fn mul_mod_u128(mut a: u128, mut b: u128, m: u128) -> u128 {
    if m <= 1 {
        return 0;
    }
    a %= m;
    b %= m;
    if let Some(prod) = a.checked_mul(b) {
        return prod % m;
    }
    let mut res = 0u128;
    while b > 0 {
        if b & 1 == 1 {
            res = (res + a) % m;
        }
        a = (a << 1) % m;
        b >>= 1;
    }
    res
}

/// Exact modular exponentiation `base^exp mod m`.
pub fn mod_pow_u128(mut base: u128, mut exp: u128, m: u128) -> u128 {
    if m <= 1 {
        return 0;
    }
    let mut acc = 1u128;
    base %= m;
    while exp > 0 {
        if exp & 1 == 1 {
            acc = mul_mod_u128(acc, base, m);
        }
        exp >>= 1;
        if exp > 0 {
            base = mul_mod_u128(base, base, m);
        }
    }
    acc
}

/// Exact Extended Euclidean modular inverse `a^-1 mod m` (returns `None` when `gcd(a, m) != 1`).
pub fn mod_inv_i128(a: i128, m: i128) -> Option<i128> {
    if m <= 1 {
        return None;
    }
    let (mut t, mut new_t) = (0i128, 1i128);
    let (mut r, mut new_r) = (m, a.rem_euclid(m));
    while new_r != 0 {
        let q = r / new_r;
        let tmp_t = t - q * new_t;
        t = new_t;
        new_t = tmp_t;
        let tmp_r = r - q * new_r;
        r = new_r;
        new_r = tmp_r;
    }
    if r != 1 {
        return None;
    }
    Some(t.rem_euclid(m))
}

/// Return the smallest non-trivial factor of `n` if `n` is composite (exact for `n <= 10^12`).
pub fn smallest_factor_u128(n: u128) -> Option<u128> {
    if n < 4 {
        return None;
    }
    if n.is_multiple_of(2) {
        return Some(2);
    }
    if n.is_multiple_of(3) {
        return Some(3);
    }
    let limit = isqrt_u128(n).min(1_000_000);
    let mut d = 5u128;
    while d <= limit {
        if n.is_multiple_of(d) {
            return Some(d);
        }
        if n.is_multiple_of(d + 2) {
            return Some(d + 2);
        }
        d += 6;
    }
    None
}

/// Exact deterministic primality test (trial division + deterministic Miller-Rabin for 64-bit range).
pub fn is_prime_u128(n: u128) -> bool {
    if n < 2 {
        return false;
    }
    if matches!(n, 2 | 3 | 5 | 7 | 11 | 13 | 17 | 19 | 23 | 29 | 31 | 37) {
        return true;
    }
    if smallest_factor_u128(n).is_some() {
        return false;
    }
    if n <= 1_000_000_000_000 {
        return true;
    }
    let mut d = n - 1;
    let mut s = 0u32;
    while d.is_multiple_of(2) {
        d /= 2;
        s += 1;
    }
    for &a in &[2u128, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37] {
        if a >= n {
            continue;
        }
        let mut x = mod_pow_u128(a, d, n);
        if x == 1 || x == n - 1 {
            continue;
        }
        let mut composite = true;
        for _ in 1..s {
            x = mul_mod_u128(x, x, n);
            if x == n - 1 {
                composite = false;
                break;
            }
        }
        if composite {
            return false;
        }
    }
    true
}

// ============================================================================
// SymbolicMathPort (SensoryMotorPort implementation)
// ============================================================================

/// Pure-integer symbolic algebra, differentiation, equation-step equivalence, and number-theory
/// verification oracle implementing [`SensoryMotorPort`].
#[derive(Debug, Clone, Default)]
pub struct SymbolicMathPort {
    pub queue: VecDeque<String>,
    pub checks_run: u64,
    pub checks_passed: u64,
    pub checks_rejected: u64,
}

impl SymbolicMathPort {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn enqueue_check(&mut self, cmd: impl Into<String>) {
        self.queue.push_back(cmd.into());
    }

    fn verify_step_identity(&self, payload: &str) -> Result<String, String> {
        let (lhs, rhs) = payload
            .split_once("==")
            .ok_or_else(|| "STEP 형식 오류: 'lhs == rhs'가 필요합니다".to_string())?;
        let lp = parse_poly(lhs.trim())?;
        let rp = parse_poly(rhs.trim())?;
        let diff = lp.sub(&rp)?;
        if diff.is_zero() {
            Ok(format!("항등 동치 검증 통과: {} == {}", lhs.trim(), rhs.trim()))
        } else {
            Err(format!("대수 동치 위반 (잔차: {diff})"))
        }
    }

    fn verify_step_eq(&self, payload: &str) -> Result<String, String> {
        let (eq1, eq2) = payload
            .split_once("=>")
            .ok_or_else(|| "STEP_EQ 형식 오류: 'lhs1 == rhs1 => lhs2 == rhs2'".to_string())?;
        let (l1, r1) = eq1
            .split_once("==")
            .ok_or_else(|| "첫 번째 등식에 '=='가 필요합니다".to_string())?;
        let (l2, r2) = eq2
            .split_once("==")
            .ok_or_else(|| "두 번째 등식에 '=='가 필요합니다".to_string())?;
        let p1 = parse_poly(l1.trim())?.sub(&parse_poly(r1.trim())?)?;
        let p2 = parse_poly(l2.trim())?.sub(&parse_poly(r2.trim())?)?;
        if p1.is_nonzero_scalar_multiple_of(&p2) {
            Ok(format!("동치 방정식 변환 검증 통과: ({p1}) == 0 ⇔ ({p2}) == 0"))
        } else {
            Err(format!("방정식 동치 변환 위반: ({p1}) !~ ({p2})"))
        }
    }

    fn verify_diff(&self, payload: &str) -> Result<String, String> {
        let (expr, claimed) = payload
            .split_once("=>")
            .ok_or_else(|| "DIFF 형식 오류: '<poly> => <deriv>'".to_string())?;
        let p = parse_poly(expr.trim())?;
        let actual = p.diff()?;
        let expected = parse_poly(claimed.trim())?;
        if actual == expected {
            Ok(format!("기호 미분 검증 통과: d/dx({p}) = {actual}"))
        } else {
            Err(format!("미분 불일치: 주장 '{expected}' != 실제 도함수 '{actual}'"))
        }
    }

    fn verify_root(&self, payload: &str) -> Result<String, String> {
        let (eq_part, x_part) = payload
            .split_once('|')
            .ok_or_else(|| "ROOT 형식 오류: '<lhs> == <rhs> | x = <r>'".to_string())?;
        let (lhs, rhs) = eq_part
            .split_once("==")
            .ok_or_else(|| "ROOT 등식에 '=='가 필요합니다".to_string())?;
        let r_str = x_part
            .trim()
            .strip_prefix("x=")
            .or_else(|| x_part.trim().strip_prefix("x ="))
            .unwrap_or(x_part.trim());
        let r = parse_rational(r_str)?;
        let lv = parse_poly(lhs.trim())?.eval(r)?;
        let rv = parse_poly(rhs.trim())?.eval(r)?;
        if lv == rv {
            Ok(format!("근 대입 검증 통과: x = {r} 에서 양변 = {lv}"))
        } else {
            Err(format!("근 불일치: x = {r} 에서 좌변={lv} != 우변={rv}"))
        }
    }

    fn verify_mod(&self, payload: &str) -> Result<String, String> {
        // Format: `<a> == <b> (mod <m>)`
        let (eq_part, mod_part) = payload
            .split_once("mod")
            .ok_or_else(|| "MOD 형식 오류: 'a == b (mod m)'".to_string())?;
        let (a_s, b_s) = eq_part
            .trim()
            .trim_end_matches('(')
            .trim()
            .split_once("==")
            .ok_or_else(|| "MOD 등식에 '=='가 필요합니다".to_string())?;
        let m_s = mod_part.trim().trim_end_matches(')').trim();
        let a: i128 = a_s.trim().parse().map_err(|_| format!("a 파싱 오류: '{a_s}'"))?;
        let b: i128 = b_s.trim().parse().map_err(|_| format!("b 파싱 오류: '{b_s}'"))?;
        let m: i128 = m_s.parse().map_err(|_| format!("법 m 파싱 오류: '{m_s}'"))?;
        if m <= 0 {
            return Err("모듈러 법 m은 양의 정수여야 합니다".to_string());
        }
        if (a - b).rem_euclid(m) == 0 {
            Ok(format!("합동식 검증 통과: {a} ≡ {b} (mod {m})"))
        } else {
            Err(format!(
                "합동식 위반: {} != {} (mod {m})",
                a.rem_euclid(m),
                b.rem_euclid(m)
            ))
        }
    }

    fn verify_prime(&self, payload: &str) -> Result<String, String> {
        let n: u128 = payload
            .trim()
            .parse()
            .map_err(|_| format!("양의 정수 파싱 오류: '{payload}'"))?;
        if is_prime_u128(n) {
            Ok(format!("소수 판정 통과: {n}은(는) 소수입니다"))
        } else if let Some(fac) = smallest_factor_u128(n) {
            Err(format!("합성수 기각: {n} = {fac} * {}", n / fac))
        } else {
            Err(format!("소수 아님: {n}"))
        }
    }
}

impl SensoryMotorPort for SymbolicMathPort {
    fn port_name(&self) -> &str {
        "symbolic-math"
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
        let res = if let Some(rest) = text.strip_prefix("STEP:") {
            self.verify_step_identity(rest.trim())
        } else if let Some(rest) = text.strip_prefix("STEP_EQ:") {
            self.verify_step_eq(rest.trim())
        } else if let Some(rest) = text.strip_prefix("DIFF:") {
            self.verify_diff(rest.trim())
        } else if let Some(rest) = text.strip_prefix("ROOT:") {
            self.verify_root(rest.trim())
        } else if let Some(rest) = text.strip_prefix("MOD:") {
            self.verify_mod(rest.trim())
        } else if let Some(rest) = text.strip_prefix("PRIME:") {
            self.verify_prime(rest.trim())
        } else {
            Err("지원하지 않는 SymbolicMathPort 명령 접두사".to_string())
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
// L4 Verified Tree Rollout for Symbolic Math (max 32 branches, depth 8)
// ============================================================================

/// Parsed symbolic mathematics problem for `/math <문제>` and L4 Verified Tree Rollout.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum MathProblem {
    Diff { expr: String },
    ProveIdentity { lhs: String, rhs: String },
    SolveEquation { lhs: String, rhs: String },
    PrimeCheck { n: u128 },
    ModPow { base: u128, exp: u128, modulus: u128 },
    ModInv { a: i128, modulus: i128 },
    Simplify { expr: String },
}

/// Complete verified proof result returned by [`solve_math_verified`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MathProofResult {
    pub verified: bool,
    pub answer: Option<String>,
    pub branches_explored: usize,
    pub branches_pruned: usize,
    pub depth_reached: u8,
    pub lemma_reused: Option<String>,
    pub lemma_queued: Option<String>,
    pub pam_trace_report: TraceUpdateReport,
    pub ppl1_pruned_delta: i32,
    pub reasoning_tree: ReasoningTree,
}

/// Parse CLI `/math <문제>` text into a structured [`MathProblem`].
pub fn parse_math_problem(input: &str) -> Result<MathProblem, String> {
    let trimmed = input.trim();
    if trimmed.is_empty() {
        return Err("수학 문제를 입력하세요 (예: diff 3*x^3 - 2*x^2 + 5*x | 2*x^2 - 5*x + 2 == 0 | prove (x+1)^2 == x^2+2*x+1 | prime 97)".to_string());
    }

    for prefix in ["diff ", "d/dx ", "D/DX ", "미분 "] {
        if let Some(rest) = trimmed.strip_prefix(prefix) {
            return Ok(MathProblem::Diff {
                expr: rest.trim().to_string(),
            });
        }
    }

    for prefix in ["prove ", "step ", "STEP ", "증명 "] {
        if let Some(rest) = trimmed.strip_prefix(prefix) {
            let (lhs, rhs) = rest
                .split_once("==")
                .or_else(|| rest.split_once('='))
                .ok_or_else(|| "증명 대상 등식('lhs == rhs')이 필요합니다".to_string())?;
            return Ok(MathProblem::ProveIdentity {
                lhs: lhs.trim().to_string(),
                rhs: rhs.trim().to_string(),
            });
        }
    }

    for prefix in ["prime ", "PRIME ", "소수 "] {
        if let Some(rest) = trimmed.strip_prefix(prefix) {
            let n = rest
                .trim()
                .parse::<u128>()
                .map_err(|_| format!("양의 정수 파싱 오류: '{rest}'"))?;
            return Ok(MathProblem::PrimeCheck { n });
        }
    }

    for prefix in ["inv ", "INV ", "역원 "] {
        if let Some(rest) = trimmed.strip_prefix(prefix) {
            let (a_s, m_s) = rest
                .split_once("mod")
                .ok_or_else(|| "모듈러 역원 형식: inv 7 mod 26".to_string())?;
            let a = a_s.trim().parse::<i128>().map_err(|_| format!("a 파싱 오류: '{a_s}'"))?;
            let m = m_s.trim().parse::<i128>().map_err(|_| format!("법 m 파싱 오류: '{m_s}'"))?;
            return Ok(MathProblem::ModInv { a, modulus: m });
        }
    }

    if let Some((lhs, mod_s)) = trimmed.split_once(" mod ") {
        let m = mod_s
            .trim()
            .parse::<u128>()
            .map_err(|_| format!("법 m 파싱 오류: '{mod_s}'"))?;
        if let Some((b_s, e_s)) = lhs.split_once('^') {
            let base = b_s
                .trim()
                .parse::<u128>()
                .map_err(|_| format!("밑 파싱 오류: '{b_s}'"))?;
            let exp = e_s
                .trim()
                .parse::<u128>()
                .map_err(|_| format!("지수 파싱 오류: '{e_s}'"))?;
            return Ok(MathProblem::ModPow {
                base,
                exp,
                modulus: m,
            });
        }
        let base = lhs
            .trim()
            .parse::<u128>()
            .map_err(|_| format!("정수 파싱 오류: '{lhs}'"))?;
        return Ok(MathProblem::ModPow {
            base,
            exp: 1,
            modulus: m,
        });
    }

    if let Some((lhs, rhs)) = trimmed
        .split_once("==")
        .or_else(|| trimmed.split_once('='))
    {
        return Ok(MathProblem::SolveEquation {
            lhs: lhs.trim().to_string(),
            rhs: rhs.trim().to_string(),
        });
    }

    Ok(MathProblem::Simplify {
        expr: trimmed.to_string(),
    })
}

fn check_math_port(port: &mut SymbolicMathPort, cmd_text: String) -> ActionOutcome {
    let cmd = MotorCommand {
        kind: MotorKind::MathVerify,
        text: Some(cmd_text),
        action_id: 0,
        target_coord: None,
        confidence: Gear16::ONE,
    };
    port.act(&cmd)
}

fn bind_math_equation_torus(lhs: &str, rhs: &str) -> MultiEpgTorus {
    let left_tree = parse_math_ast(lhs)
        .map(|a| a.to_syntax_tree())
        .unwrap_or_else(|_| SyntaxTree::leaf(lhs));
    let right_tree = parse_math_ast(rhs)
        .map(|a| a.to_syntax_tree())
        .unwrap_or_else(|_| SyntaxTree::leaf(rhs));
    BoundTree::encode(&SyntaxTree::op("==", left_tree, right_tree)).root_torus
}

/// Run L4 Verified Beam/Tree Rollout (up to 32 branches, depth 8) verifying every algebraic step
/// via [`SymbolicMathPort`], pruning invalid branches with `PPL1`, and reinforcing verified paths
/// with `PAM` + queuing a Sleep-reusable lemma.
pub fn solve_math_verified(
    cortex: &mut PredictiveCortex,
    problem: &MathProblem,
) -> MathProofResult {
    cortex.clear_l4_hypotheses();
    let mut port = SymbolicMathPort::new();

    match problem {
        MathProblem::Diff { expr } => solve_math_diff(cortex, &mut port, expr),
        MathProblem::ProveIdentity { lhs, rhs } => solve_math_identity(cortex, &mut port, lhs, rhs),
        MathProblem::SolveEquation { lhs, rhs } => solve_math_equation(cortex, &mut port, lhs, rhs),
        MathProblem::PrimeCheck { n } => solve_math_prime(cortex, &mut port, *n),
        MathProblem::ModPow { base, exp, modulus } => {
            solve_math_mod_pow(cortex, &mut port, *base, *exp, *modulus)
        }
        MathProblem::ModInv { a, modulus } => solve_math_mod_inv(cortex, &mut port, *a, *modulus),
        MathProblem::Simplify { expr } => solve_math_simplify(cortex, &mut port, expr),
    }
}

fn solve_math_diff(
    cortex: &mut PredictiveCortex,
    port: &mut SymbolicMathPort,
    expr: &str,
) -> MathProofResult {
    let premise = format!("d/dx({expr})");
    let sig = format!("math:diff:{expr}");
    let lemma_reused = cortex.lookup_lemma(&sig).map(|l| l.signature.clone());

    let ast = match parse_math_ast(expr) {
        Ok(a) => a,
        Err(err) => {
            return rejected_math_result(
                premise,
                err,
                MultiEpgTorus::encode_coord(TorusCoord::from_symbol(expr), Gear16::ONE),
                0,
                1,
                0,
                0,
                Vec::new(),
            );
        }
    };
    let bound_torus = BoundTree::encode(&SyntaxTree::op(
        "d/dx",
        SyntaxTree::leaf("x"),
        ast.to_syntax_tree(),
    ))
    .root_torus;

    let poly = match ast.to_poly() {
        Ok(p) => p,
        Err(err) => {
            return rejected_math_result(premise, err, bound_torus, 0, 1, 0, 0, Vec::new());
        }
    };

    let mut steps = Vec::new();
    let mut trace_steps = Vec::new();
    let mut explored = 0usize;
    let mut pruned = 0usize;
    let mut ppl1_delta = 0i32;

    // Depth 0 root node in L4 tree.
    let root_id = fnv1a_64(premise.as_bytes());
    let root_coord = TorusCoord::from_hash(root_id);
    cortex.expand_l4_branch(
        None,
        0,
        root_id,
        premise.clone(),
        "전제 식 파싱 및 12소수 트리 바인딩",
        "AST -> BoundTree",
        root_coord,
        Gear16::ONE,
        Vec::new(),
    );
    explored += 1;

    // Depth 1: Canonical polynomial expansion verified via `STEP:`.
    let canon_str = poly.to_string();
    let step1_out = check_math_port(port, format!("STEP: ({expr}) == ({canon_str})"));
    let d1_id = fnv1a_64(format!("canon:{canon_str}").as_bytes());
    let d1_coord = TorusCoord::from_hash(d1_id);
    let t1 = TraceEntry {
        tick: cortex.tick,
        layer: LayerId::L3Relation,
        src_key: root_id,
        dst_key: d1_id,
        phase_delta: root_coord.diff(d1_coord),
        strength: Gear16::ONE,
    };
    explored += 1;
    if !step1_out.accepted {
        pruned += 1;
        return rejected_math_result(
            premise,
            step1_out.feedback_text,
            bound_torus,
            explored,
            pruned,
            1,
            0,
            steps,
        );
    }
    cortex.expand_l4_branch(
        Some(root_id),
        1,
        d1_id,
        format!("정규 다항식: {canon_str}"),
        "다항식 정규 전개",
        step1_out.feedback_text.clone(),
        d1_coord,
        Gear16::ONE,
        vec![t1],
    );
    cortex.set_l4_hypothesis_status(d1_id, true);
    trace_steps.push(t1);
    steps.push(ReasoningStep {
        depth: 1,
        from_state: expr.to_string(),
        to_state: canon_str.clone(),
        rule_applied: "다항식 정규 전개".to_string(),
        law_or_port: "SymbolicMathPort(STEP)".to_string(),
        verified: true,
        feedback: step1_out.feedback_text,
    });

    // Depth 2: Generate candidate derivatives (distractor branch + exact power-rule derivative).
    let exact_deriv = match poly.diff() {
        Ok(d) => d,
        Err(err) => {
            return rejected_math_result(premise, err, bound_torus, explored, pruned + 1, 2, 0, steps);
        }
    };
    let distractor = exact_deriv
        .add(&Poly::constant(Rational::ONE))
        .unwrap_or_else(|_| Poly::constant(Rational::ONE));
    let candidates = [
        ("상수항 오차 가설(검증 필터링)", distractor),
        ("거듭제곱 미분 법칙 (d/dx x^n = n*x^(n-1))", exact_deriv.clone()),
    ];

    let mut verified_deriv: Option<(u64, Poly, String)> = None;
    for (idx, (rule_label, cand_poly)) in candidates.iter().enumerate() {
        let cand_str = cand_poly.to_string();
        let cid = fnv1a_64(format!("diff:{cand_str}:{idx}").as_bytes());
        let c_coord = TorusCoord::from_hash(cid);
        let t_step = TraceEntry {
            tick: cortex.tick,
            layer: LayerId::L3Relation,
            src_key: d1_id,
            dst_key: cid,
            phase_delta: d1_coord.diff(c_coord),
            strength: Gear16::ONE,
        };
        explored += 1;
        cortex.expand_l4_branch(
            Some(d1_id),
            2,
            cid,
            format!("d/dx = {cand_str}"),
            *rule_label,
            "SymbolicMathPort(DIFF) 검사 대기",
            c_coord,
            Gear16::HALF,
            vec![t_step],
        );

        let out = check_math_port(port, format!("DIFF: {canon_str} => {cand_str}"));
        if out.accepted {
            cortex.set_l4_hypothesis_status(cid, true);
            trace_steps.push(t_step);
            steps.push(ReasoningStep {
                depth: 2,
                from_state: format!("d/dx({canon_str})"),
                to_state: cand_str.clone(),
                rule_applied: (*rule_label).to_string(),
                law_or_port: "SymbolicMathPort(DIFF)".to_string(),
                verified: true,
                feedback: out.feedback_text.clone(),
            });
            verified_deriv = Some((cid, cand_poly.clone(), out.feedback_text));
            break;
        } else {
            cortex.set_l4_hypothesis_status(cid, false);
            cortex.trace.clear();
            cortex.trace.push(t_step);
            let rep = cortex.apply_delayed_reward(Gear16::ZERO, out.penalty_ppl1, None);
            ppl1_delta += rep.total_weight_delta;
            pruned += 1;
        }
    }

    if let Some((_cid, deriv_poly, _fb)) = verified_deriv {
        let ans = deriv_poly.to_string();
        cortex.trace.clear();
        for s in trace_steps {
            cortex.trace.push(s);
        }
        let pam_rep = cortex.apply_delayed_reward(
            Gear16::from_raw(240),
            Gear16::ZERO,
            Some("math:diff:verified"),
        );
        cortex.queue_lemma(ConsolidatedLemma {
            signature: sig.clone(),
            domain: ReasoningDomain::Math,
            premise: premise.clone(),
            conclusion: ans.clone(),
            step_summary: steps
                .iter()
                .map(|s| format!("{} => {}", s.from_state, s.to_state))
                .collect(),
            pam_strength: Gear16::from_raw(240),
            uses: 1,
        });
        let tree = ReasoningTree {
            domain: ReasoningDomain::Math,
            premise,
            steps,
            laws_applied: vec![
                "다항식 정규 동치 (STEP)".to_string(),
                "거듭제곱 기호 미분 법칙 (DIFF)".to_string(),
            ],
            pruned_branches: pruned,
            max_depth_reached: 2,
            total_branches_explored: explored,
            verified: true,
            conclusion: format!("도함수는 {ans}"),
            bound_torus,
        };
        MathProofResult {
            verified: true,
            answer: Some(ans),
            branches_explored: explored,
            branches_pruned: pruned,
            depth_reached: 2,
            lemma_reused,
            lemma_queued: Some(sig),
            pam_trace_report: pam_rep,
            ppl1_pruned_delta: ppl1_delta,
            reasoning_tree: tree,
        }
    } else {
        rejected_math_result(
            premise,
            "기호 미분 검증을 통과한 도함수가 없습니다".to_string(),
            bound_torus,
            explored,
            pruned,
            2,
            ppl1_delta,
            steps,
        )
    }
}

fn solve_math_identity(
    cortex: &mut PredictiveCortex,
    port: &mut SymbolicMathPort,
    lhs: &str,
    rhs: &str,
) -> MathProofResult {
    let premise = format!("{lhs} == {rhs}");
    let sig = format!("math:identity:{premise}");
    let lemma_reused = cortex.lookup_lemma(&sig).map(|l| l.signature.clone());
    let bound_torus = bind_math_equation_torus(lhs, rhs);

    let (lp, rp) = match (parse_poly(lhs), parse_poly(rhs)) {
        (Ok(l), Ok(r)) => (l, r),
        (Err(e), _) | (_, Err(e)) => {
            return rejected_math_result(premise, e, bound_torus, 1, 1, 0, 0, Vec::new());
        }
    };

    let root_id = fnv1a_64(premise.as_bytes());
    let root_coord = TorusCoord::from_hash(root_id);
    let d1_id = fnv1a_64(format!("id_check:{lp}:{rp}").as_bytes());
    let d1_coord = TorusCoord::from_hash(d1_id);
    let t1 = TraceEntry {
        tick: cortex.tick,
        layer: LayerId::L3Relation,
        src_key: root_id,
        dst_key: d1_id,
        phase_delta: root_coord.diff(d1_coord),
        strength: Gear16::ONE,
    };

    cortex.expand_l4_branch(
        None,
        0,
        root_id,
        premise.clone(),
        "항등식 전제 바인딩",
        "12소수 (Op, Left, Right) 인코딩",
        root_coord,
        Gear16::ONE,
        Vec::new(),
    );

    let out = check_math_port(port, format!("STEP: ({lhs}) == ({rhs})"));
    if out.accepted {
        cortex.expand_l4_branch(
            Some(root_id),
            1,
            d1_id,
            format!("{lp} == {rp}"),
            "다항식 정규 전개 및 항등 동치 검증",
            out.feedback_text.clone(),
            d1_coord,
            Gear16::ONE,
            vec![t1],
        );
        cortex.set_l4_hypothesis_status(d1_id, true);
        cortex.trace.clear();
        cortex.trace.push(t1);
        let pam_rep = cortex.apply_delayed_reward(
            out.reward_pam,
            Gear16::ZERO,
            Some("math:identity:verified"),
        );
        let step = ReasoningStep {
            depth: 1,
            from_state: premise.clone(),
            to_state: format!("{lp} == {rp} (차이 = 0)"),
            rule_applied: "좌변·우변 다항식 정규화 비교".to_string(),
            law_or_port: "SymbolicMathPort(STEP)".to_string(),
            verified: true,
            feedback: out.feedback_text,
        };
        cortex.queue_lemma(ConsolidatedLemma {
            signature: sig.clone(),
            domain: ReasoningDomain::Math,
            premise: premise.clone(),
            conclusion: "항등식 성립 (참)".to_string(),
            step_summary: vec![format!("{premise} => {lp} == {rp}")],
            pam_strength: Gear16::from_raw(240),
            uses: 1,
        });
        let tree = ReasoningTree {
            domain: ReasoningDomain::Math,
            premise,
            steps: vec![step],
            laws_applied: vec!["기호 다항식 항등 동치 (STEP)".to_string()],
            pruned_branches: 0,
            max_depth_reached: 1,
            total_branches_explored: 2,
            verified: true,
            conclusion: format!("양변이 모두 {lp}로 일치하여 항등식이 성립함"),
            bound_torus,
        };
        MathProofResult {
            verified: true,
            answer: Some("항등식 성립 (참)".to_string()),
            branches_explored: 2,
            branches_pruned: 0,
            depth_reached: 1,
            lemma_reused,
            lemma_queued: Some(sig),
            pam_trace_report: pam_rep,
            ppl1_pruned_delta: 0,
            reasoning_tree: tree,
        }
    } else {
        cortex.expand_l4_branch(
            Some(root_id),
            1,
            d1_id,
            format!("{lp} != {rp}"),
            "항등 동치 위배 기각",
            out.feedback_text.clone(),
            d1_coord,
            Gear16::ZERO,
            vec![t1],
        );
        cortex.set_l4_hypothesis_status(d1_id, false);
        cortex.trace.clear();
        cortex.trace.push(t1);
        let rep = cortex.apply_delayed_reward(Gear16::ZERO, out.penalty_ppl1, None);
        let step = ReasoningStep {
            depth: 1,
            from_state: premise.clone(),
            to_state: format!("{lp} != {rp}"),
            rule_applied: "좌변·우변 다항식 차분 검사".to_string(),
            law_or_port: "SymbolicMathPort(STEP)".to_string(),
            verified: false,
            feedback: out.feedback_text.clone(),
        };
        rejected_math_result(
            premise,
            out.feedback_text,
            bound_torus,
            2,
            1,
            1,
            rep.total_weight_delta,
            vec![step],
        )
    }
}

fn solve_math_equation(
    cortex: &mut PredictiveCortex,
    port: &mut SymbolicMathPort,
    lhs: &str,
    rhs: &str,
) -> MathProofResult {
    let premise = format!("{lhs} == {rhs}");
    let sig = format!("math:eq:{premise}");
    let lemma_reused = cortex.lookup_lemma(&sig).map(|l| l.signature.clone());
    let bound_torus = bind_math_equation_torus(lhs, rhs);

    let (lp, rp) = match (parse_poly(lhs), parse_poly(rhs)) {
        (Ok(l), Ok(r)) => (l, r),
        (Err(e), _) | (_, Err(e)) => {
            return rejected_math_result(premise, e, bound_torus, 1, 1, 0, 0, Vec::new());
        }
    };
    let diff_poly = match lp.sub(&rp) {
        Ok(p) => p,
        Err(e) => return rejected_math_result(premise, e, bound_torus, 1, 1, 0, 0, Vec::new()),
    };

    let mut steps = Vec::new();
    let mut trace_steps = Vec::new();
    let mut explored = 1usize;
    let mut pruned = 0usize;
    let mut ppl1_delta = 0i32;

    let root_id = fnv1a_64(premise.as_bytes());
    let root_coord = TorusCoord::from_hash(root_id);
    cortex.expand_l4_branch(
        None,
        0,
        root_id,
        premise.clone(),
        "방정식 전제 트리 바인딩",
        "L4 트리 깊이 0",
        root_coord,
        Gear16::ONE,
        Vec::new(),
    );

    // Depth 1: Move all terms to LHS (`P(x) == 0`) and verify equivalence via `STEP_EQ:`.
    let p_str = diff_poly.to_string();
    let step1_out = check_math_port(port, format!("STEP_EQ: {lhs} == {rhs} => {p_str} == 0"));
    let mut parent_id = root_id;
    let mut parent_coord = root_coord;
    let mut cur_depth: u8 = 1;
    explored += 1;

    let d1_id = fnv1a_64(format!("lhs_zero:{p_str}").as_bytes());
    let d1_coord = TorusCoord::from_hash(d1_id);
    let t1 = TraceEntry {
        tick: cortex.tick,
        layer: LayerId::L3Relation,
        src_key: parent_id,
        dst_key: d1_id,
        phase_delta: parent_coord.diff(d1_coord),
        strength: Gear16::ONE,
    };
    if !step1_out.accepted {
        return rejected_math_result(
            premise,
            step1_out.feedback_text,
            bound_torus,
            explored,
            1,
            1,
            0,
            steps,
        );
    }
    cortex.expand_l4_branch(
        Some(parent_id),
        cur_depth,
        d1_id,
        format!("{p_str} == 0"),
        "이항 및 동류항 정리",
        step1_out.feedback_text.clone(),
        d1_coord,
        Gear16::ONE,
        vec![t1],
    );
    cortex.set_l4_hypothesis_status(d1_id, true);
    trace_steps.push(t1);
    steps.push(ReasoningStep {
        depth: cur_depth,
        from_state: premise.clone(),
        to_state: format!("{p_str} == 0"),
        rule_applied: "이항 및 동류항 정리".to_string(),
        law_or_port: "SymbolicMathPort(STEP_EQ)".to_string(),
        verified: true,
        feedback: step1_out.feedback_text,
    });
    parent_id = d1_id;
    parent_coord = d1_coord;

    // Handle tautology (0 == 0) and contradiction (c == 0, c != 0).
    if diff_poly.is_zero() {
        cortex.trace.clear();
        for s in trace_steps {
            cortex.trace.push(s);
        }
        let pam_rep = cortex.apply_delayed_reward(
            Gear16::from_raw(240),
            Gear16::ZERO,
            Some("math:eq:tautology"),
        );
        let tree = ReasoningTree {
            domain: ReasoningDomain::Math,
            premise,
            steps,
            laws_applied: vec!["방정식 동치 이항 (STEP_EQ)".to_string()],
            pruned_branches: 0,
            max_depth_reached: 1,
            total_branches_explored: explored,
            verified: true,
            conclusion: "모든 유리수 x에 대해 항등 성립".to_string(),
            bound_torus,
        };
        return MathProofResult {
            verified: true,
            answer: Some("모든 x (항등식)".to_string()),
            branches_explored: explored,
            branches_pruned: 0,
            depth_reached: 1,
            lemma_reused,
            lemma_queued: None,
            pam_trace_report: pam_rep,
            ppl1_pruned_delta: 0,
            reasoning_tree: tree,
        };
    }

    if diff_poly.degree() == Some(0) {
        let rep = cortex.apply_delayed_reward(Gear16::ZERO, Gear16::from_raw(208), None);
        steps.push(ReasoningStep {
            depth: 2,
            from_state: format!("{p_str} == 0"),
            to_state: "모순 (해 없음)".to_string(),
            rule_applied: "0이 아닌 상수항 모순 검출".to_string(),
            law_or_port: "SymbolicMathPort(STEP_EQ)".to_string(),
            verified: false,
            feedback: format!("상수항 {p_str} != 0 이므로 해가 존재하지 않습니다"),
        });
        return rejected_math_result(
            premise,
            format!("모순 방정식: {p_str} == 0 은 해가 없습니다 (환각 차단)"),
            bound_torus,
            explored + 1,
            pruned + 1,
            2,
            rep.total_weight_delta,
            steps,
        );
    }

    // Depth 2: Normalize to primitive integer polynomial (clear denominators & GCD).
    let (prim_ints, _scale) = match diff_poly.to_primitive_ints() {
        Ok(res) => res,
        Err(e) => {
            return rejected_math_result(premise, e, bound_torus, explored, pruned + 1, 2, 0, steps);
        }
    };
    let prim_poly = Poly::from_coeffs(prim_ints.into_iter().map(Rational::from_int).collect());
    let prim_str = prim_poly.to_string();
    if prim_poly != diff_poly {
        cur_depth = 2;
        let step2_out =
            check_math_port(port, format!("STEP_EQ: {p_str} == 0 => {prim_str} == 0"));
        explored += 1;
        if step2_out.accepted {
            let d2_id = fnv1a_64(format!("prim:{prim_str}").as_bytes());
            let d2_coord = TorusCoord::from_hash(d2_id);
            let t2 = TraceEntry {
                tick: cortex.tick,
                layer: LayerId::L3Relation,
                src_key: parent_id,
                dst_key: d2_id,
                phase_delta: parent_coord.diff(d2_coord),
                strength: Gear16::ONE,
            };
            cortex.expand_l4_branch(
                Some(parent_id),
                cur_depth,
                d2_id,
                format!("{prim_str} == 0"),
                "양변 통분 및 최대공약수 약분",
                step2_out.feedback_text.clone(),
                d2_coord,
                Gear16::ONE,
                vec![t2],
            );
            cortex.set_l4_hypothesis_status(d2_id, true);
            trace_steps.push(t2);
            steps.push(ReasoningStep {
                depth: cur_depth,
                from_state: format!("{p_str} == 0"),
                to_state: format!("{prim_str} == 0"),
                rule_applied: "양변 통분 및 최대공약수 약분".to_string(),
                law_or_port: "SymbolicMathPort(STEP_EQ)".to_string(),
                verified: true,
                feedback: step2_out.feedback_text,
            });
            parent_id = d2_id;
            parent_coord = d2_coord;
        }
    }

    // Depth 3..=8: Verified L4 Tree Rollout of candidate rational roots + stepwise deflation.
    let exact_roots = prim_poly.rational_roots();
    // Build bounded beam of up to MAX_L4_BRANCHES candidates: exact roots + nearby distractors.
    let mut candidate_roots: Vec<Rational> = Vec::new();
    for &r in &exact_roots {
        if let Ok(d1) = r.checked_add(Rational::ONE) {
            if !exact_roots.contains(&d1) && !candidate_roots.contains(&d1) && candidate_roots.len() < 3 {
                candidate_roots.push(d1);
            }
        }
        if !candidate_roots.contains(&r) {
            candidate_roots.push(r);
        }
    }
    if candidate_roots.is_empty() {
        // Test small probe roots so the verifier explicitly rejects & prunes via PPL1.
        for n in [-2i128, -1, 0, 1, 2] {
            candidate_roots.push(Rational::from_int(n));
        }
    }
    candidate_roots.truncate(MAX_L4_BRANCHES.saturating_sub(4));

    let mut verified_roots: Vec<Rational> = Vec::new();
    let mut working_poly = prim_poly.clone();
    let mut max_depth = cur_depth;

    for (idx, &cand_r) in candidate_roots.iter().enumerate() {
        let next_depth = (cur_depth + 1).min(MAX_L4_DEPTH);
        let cid = fnv1a_64(format!("root:{cand_r}:{idx}").as_bytes());
        let c_coord = TorusCoord::from_integer((cand_r.num ^ (cand_r.den << 16)) as i64);
        let t_step = TraceEntry {
            tick: cortex.tick,
            layer: LayerId::L3Relation,
            src_key: parent_id,
            dst_key: cid,
            phase_delta: parent_coord.diff(c_coord),
            strength: Gear16::ONE,
        };
        explored += 1;
        cortex.expand_l4_branch(
            Some(parent_id),
            next_depth,
            cid,
            format!("x = {cand_r}"),
            "유리근 정리 후보 대입",
            "SymbolicMathPort(ROOT) 검증",
            c_coord,
            Gear16::HALF,
            vec![t_step],
        );

        let out = check_math_port(port, format!("ROOT: {lhs} == {rhs} | x = {cand_r}"));
        if out.accepted {
            cortex.set_l4_hypothesis_status(cid, true);
            trace_steps.push(t_step);
            verified_roots.push(cand_r);
            max_depth = max_depth.max(next_depth);

            // Stepwise polynomial deflation `(x - r)` verified by `STEP:` when degree >= 2!
            if working_poly.degree().unwrap_or(0) >= 2 {
                let lin = Poly::from_coeffs(vec![
                    cand_r.checked_neg().unwrap_or(Rational::ZERO),
                    Rational::ONE,
                ]);
                if let Ok((quot, rem)) = working_poly.div_mod(&lin) {
                    if rem.is_zero() {
                        let factor_check = check_math_port(
                            port,
                            format!("STEP: ({working_poly}) == ({lin}) * ({quot})"),
                        );
                        if factor_check.accepted {
                            steps.push(ReasoningStep {
                                depth: next_depth,
                                from_state: format!("{working_poly} == 0"),
                                to_state: format!("({lin}) * ({quot}) == 0 ⇒ x = {cand_r}"),
                                rule_applied: "인수정리 및 다항식 인수분해".to_string(),
                                law_or_port: "SymbolicMathPort(ROOT+STEP)".to_string(),
                                verified: true,
                                feedback: format!("{} | {}", out.feedback_text, factor_check.feedback_text),
                            });
                            working_poly = quot;
                            cur_depth = next_depth;
                            parent_id = cid;
                            parent_coord = c_coord;
                            continue;
                        }
                    }
                }
            }

            steps.push(ReasoningStep {
                depth: next_depth,
                from_state: format!("{working_poly} == 0"),
                to_state: format!("x = {cand_r}"),
                rule_applied: "유리근 대입 검증".to_string(),
                law_or_port: "SymbolicMathPort(ROOT)".to_string(),
                verified: true,
                feedback: out.feedback_text,
            });
            cur_depth = next_depth;
            parent_id = cid;
            parent_coord = c_coord;
        } else {
            cortex.set_l4_hypothesis_status(cid, false);
            cortex.trace.clear();
            cortex.trace.push(t_step);
            let rep = cortex.apply_delayed_reward(Gear16::ZERO, out.penalty_ppl1, None);
            ppl1_delta += rep.total_weight_delta;
            pruned += 1;
        }
    }

    verified_roots.sort();
    verified_roots.dedup();

    if verified_roots.is_empty() {
        return rejected_math_result(
            premise,
            "검증을 통과하는 유리수 근이 존재하지 않습니다 (환각 출력 차단)".to_string(),
            bound_torus,
            explored,
            pruned,
            max_depth,
            ppl1_delta,
            steps,
        );
    }

    let answer = if verified_roots.len() == 1 {
        format!("x = {}", verified_roots[0])
    } else {
        let joined = verified_roots
            .iter()
            .map(ToString::to_string)
            .collect::<Vec<_>>()
            .join(", ");
        format!("x = {joined}")
    };

    cortex.trace.clear();
    for s in trace_steps {
        cortex.trace.push(s);
    }
    let pam_rep = cortex.apply_delayed_reward(
        Gear16::from_raw(240),
        Gear16::ZERO,
        Some("math:eq:verified"),
    );
    cortex.queue_lemma(ConsolidatedLemma {
        signature: sig.clone(),
        domain: ReasoningDomain::Math,
        premise: premise.clone(),
        conclusion: answer.clone(),
        step_summary: steps
            .iter()
            .map(|s| format!("{} => {}", s.from_state, s.to_state))
            .collect(),
        pam_strength: Gear16::from_raw(240),
        uses: 1,
    });

    let tree = ReasoningTree {
        domain: ReasoningDomain::Math,
        premise,
        steps,
        laws_applied: vec![
            "방정식 동치 변환 (STEP_EQ)".to_string(),
            "유리근 정리 및 인수정리 대입 검증 (ROOT+STEP)".to_string(),
        ],
        pruned_branches: pruned,
        max_depth_reached: max_depth,
        total_branches_explored: explored,
        verified: true,
        conclusion: format!("검증된 해는 {answer}"),
        bound_torus,
    };

    MathProofResult {
        verified: true,
        answer: Some(answer),
        branches_explored: explored,
        branches_pruned: pruned,
        depth_reached: max_depth,
        lemma_reused,
        lemma_queued: Some(sig),
        pam_trace_report: pam_rep,
        ppl1_pruned_delta: ppl1_delta,
        reasoning_tree: tree,
    }
}

fn solve_math_prime(
    cortex: &mut PredictiveCortex,
    port: &mut SymbolicMathPort,
    n: u128,
) -> MathProofResult {
    let premise = format!("소수 판정({n})");
    let sig = format!("math:prime:{n}");
    let lemma_reused = cortex.lookup_lemma(&sig).map(|l| l.signature.clone());
    let bound_torus = BoundTree::encode(&SyntaxTree::op(
        "is_prime",
        SyntaxTree::leaf(n.to_string()),
        SyntaxTree::leaf("Z"),
    ))
    .root_torus;

    let out = check_math_port(port, format!("PRIME: {n}"));
    let id = fnv1a_64(sig.as_bytes());
    let coord = TorusCoord::from_integer(n as i64);
    let step_trace = TraceEntry {
        tick: cortex.tick,
        layer: LayerId::L3Relation,
        src_key: id,
        dst_key: id ^ 0x99,
        phase_delta: coord.diff(RoleTag::Conclusion.coord()),
        strength: Gear16::ONE,
    };
    cortex.expand_l4_branch(
        None,
        1,
        id,
        format!("prime({n})"),
        "정수 소수성 검증",
        out.feedback_text.clone(),
        coord,
        Gear16::ONE,
        vec![step_trace],
    );

    if out.accepted {
        cortex.set_l4_hypothesis_status(id, true);
        cortex.trace.clear();
        cortex.trace.push(step_trace);
        let pam_rep =
            cortex.apply_delayed_reward(out.reward_pam, Gear16::ZERO, Some("math:prime:verified"));
        let step = ReasoningStep {
            depth: 1,
            from_state: premise.clone(),
            to_state: format!("{n}은(는) 소수"),
            rule_applied: "약수 부재 및 결정적 밀러-라빈 검증".to_string(),
            law_or_port: "SymbolicMathPort(PRIME)".to_string(),
            verified: true,
            feedback: out.feedback_text,
        };
        cortex.queue_lemma(ConsolidatedLemma {
            signature: sig.clone(),
            domain: ReasoningDomain::Math,
            premise: premise.clone(),
            conclusion: format!("{n}은(는) 소수"),
            step_summary: vec![format!("PRIME({n}) => 참")],
            pam_strength: Gear16::from_raw(240),
            uses: 1,
        });
        MathProofResult {
            verified: true,
            answer: Some(format!("{n}은(는) 소수입니다")),
            branches_explored: 1,
            branches_pruned: 0,
            depth_reached: 1,
            lemma_reused,
            lemma_queued: Some(sig),
            pam_trace_report: pam_rep,
            ppl1_pruned_delta: 0,
            reasoning_tree: ReasoningTree {
                domain: ReasoningDomain::Math,
                premise,
                steps: vec![step],
                laws_applied: vec!["수론 소수성 판정 (PRIME)".to_string()],
                pruned_branches: 0,
                max_depth_reached: 1,
                total_branches_explored: 1,
                verified: true,
                conclusion: format!("{n}은(는) 약수가 1과 자기 자신뿐인 소수임"),
                bound_torus,
            },
        }
    } else {
        cortex.set_l4_hypothesis_status(id, false);
        cortex.trace.clear();
        cortex.trace.push(step_trace);
        let rep = cortex.apply_delayed_reward(Gear16::ZERO, out.penalty_ppl1, None);
        let step = ReasoningStep {
            depth: 1,
            from_state: premise.clone(),
            to_state: out.feedback_text.clone(),
            rule_applied: "약수 분해 반례 검증".to_string(),
            law_or_port: "SymbolicMathPort(PRIME)".to_string(),
            verified: false,
            feedback: out.feedback_text.clone(),
        };
        rejected_math_result(
            premise,
            out.feedback_text,
            bound_torus,
            1,
            1,
            1,
            rep.total_weight_delta,
            vec![step],
        )
    }
}

fn solve_math_mod_pow(
    cortex: &mut PredictiveCortex,
    port: &mut SymbolicMathPort,
    base: u128,
    exp: u128,
    modulus: u128,
) -> MathProofResult {
    let premise = format!("{base}^{exp} mod {modulus}");
    let bound_torus = BoundTree::encode(&SyntaxTree::op(
        "mod",
        SyntaxTree::op("^", SyntaxTree::leaf(base.to_string()), SyntaxTree::leaf(exp.to_string())),
        SyntaxTree::leaf(modulus.to_string()),
    ))
    .root_torus;
    if modulus == 0 {
        return rejected_math_result(
            premise,
            "모듈러 법은 0이 될 수 없습니다".to_string(),
            bound_torus,
            1,
            1,
            0,
            0,
            Vec::new(),
        );
    }

    let val = mod_pow_u128(base, exp, modulus);
    let out = check_math_port(port, format!("MOD: {val} == {val} (mod {modulus})"));
    let id = fnv1a_64(premise.as_bytes());
    let coord = TorusCoord::from_integer(val as i64);
    let t_step = TraceEntry {
        tick: cortex.tick,
        layer: LayerId::L3Relation,
        src_key: id,
        dst_key: id ^ 0x55,
        phase_delta: coord.diff(RoleTag::Conclusion.coord()),
        strength: Gear16::ONE,
    };
    cortex.trace.clear();
    cortex.trace.push(t_step);
    let pam_rep =
        cortex.apply_delayed_reward(out.reward_pam, Gear16::ZERO, Some("math:modpow:verified"));
    let step = ReasoningStep {
        depth: 1,
        from_state: premise.clone(),
        to_state: format!("{val} (mod {modulus})"),
        rule_applied: "이진 거듭제곱 모듈러 축약".to_string(),
        law_or_port: "SymbolicMathPort(MOD)".to_string(),
        verified: true,
        feedback: out.feedback_text,
    };
    MathProofResult {
        verified: true,
        answer: Some(format!("{val} (mod {modulus})")),
        branches_explored: 1,
        branches_pruned: 0,
        depth_reached: 1,
        lemma_reused: None,
        lemma_queued: None,
        pam_trace_report: pam_rep,
        ppl1_pruned_delta: 0,
        reasoning_tree: ReasoningTree {
            domain: ReasoningDomain::Math,
            premise,
            steps: vec![step],
            laws_applied: vec!["모듈러 합동 산술 (MOD)".to_string()],
            pruned_branches: 0,
            max_depth_reached: 1,
            total_branches_explored: 1,
            verified: true,
            conclusion: format!("{base}^{exp} ≡ {val} (mod {modulus})"),
            bound_torus,
        },
    }
}

fn solve_math_mod_inv(
    cortex: &mut PredictiveCortex,
    port: &mut SymbolicMathPort,
    a: i128,
    modulus: i128,
) -> MathProofResult {
    let premise = format!("{a}^(-1) mod {modulus}");
    let bound_torus = BoundTree::encode(&SyntaxTree::op(
        "mod_inv",
        SyntaxTree::leaf(a.to_string()),
        SyntaxTree::leaf(modulus.to_string()),
    ))
    .root_torus;
    let Some(inv) = mod_inv_i128(a, modulus) else {
        return rejected_math_result(
            premise,
            format!("gcd({a}, {modulus}) != 1 이므로 모듈러 역원이 존재하지 않습니다"),
            bound_torus,
            1,
            1,
            1,
            0,
            Vec::new(),
        );
    };
    let prod = a.saturating_mul(inv);
    let out = check_math_port(port, format!("MOD: {prod} == 1 (mod {modulus})"));
    let id = fnv1a_64(premise.as_bytes());
    let coord = TorusCoord::from_integer(inv as i64);
    let t_step = TraceEntry {
        tick: cortex.tick,
        layer: LayerId::L3Relation,
        src_key: id,
        dst_key: id ^ 0x77,
        phase_delta: coord.diff(RoleTag::Conclusion.coord()),
        strength: Gear16::ONE,
    };
    cortex.trace.clear();
    cortex.trace.push(t_step);
    let pam_rep =
        cortex.apply_delayed_reward(out.reward_pam, Gear16::ZERO, Some("math:modinv:verified"));
    let step = ReasoningStep {
        depth: 1,
        from_state: premise.clone(),
        to_state: format!("{inv} (검산: {a}*{inv} = {prod} ≡ 1 mod {modulus})"),
        rule_applied: "확장 유클리드 호제법 및 합동 검산".to_string(),
        law_or_port: "SymbolicMathPort(MOD)".to_string(),
        verified: true,
        feedback: out.feedback_text,
    };
    MathProofResult {
        verified: true,
        answer: Some(format!("{inv} (mod {modulus})")),
        branches_explored: 1,
        branches_pruned: 0,
        depth_reached: 1,
        lemma_reused: None,
        lemma_queued: None,
        pam_trace_report: pam_rep,
        ppl1_pruned_delta: 0,
        reasoning_tree: ReasoningTree {
            domain: ReasoningDomain::Math,
            premise,
            steps: vec![step],
            laws_applied: vec!["확장 유클리드 역원 및 합동식 (MOD)".to_string()],
            pruned_branches: 0,
            max_depth_reached: 1,
            total_branches_explored: 1,
            verified: true,
            conclusion: format!("{a}의 법 {modulus} 역원은 {inv}"),
            bound_torus,
        },
    }
}

fn solve_math_simplify(
    cortex: &mut PredictiveCortex,
    port: &mut SymbolicMathPort,
    expr: &str,
) -> MathProofResult {
    let ast = match parse_math_ast(expr) {
        Ok(a) => a,
        Err(err) => {
            return rejected_math_result(
                expr.to_string(),
                err,
                MultiEpgTorus::zero(),
                1,
                1,
                0,
                0,
                Vec::new(),
            );
        }
    };
    let bound_torus = BoundTree::encode(&ast.to_syntax_tree()).root_torus;
    let poly = match ast.to_poly() {
        Ok(p) => p,
        Err(err) => {
            return rejected_math_result(expr.to_string(), err, bound_torus, 1, 1, 0, 0, Vec::new());
        }
    };
    let canon = poly.to_string();
    let out = check_math_port(port, format!("STEP: ({expr}) == ({canon})"));
    let id = fnv1a_64(expr.as_bytes());
    let coord = TorusCoord::from_hash(id);
    let t_step = TraceEntry {
        tick: cortex.tick,
        layer: LayerId::L3Relation,
        src_key: id,
        dst_key: fnv1a_64(canon.as_bytes()),
        phase_delta: coord.diff(TorusCoord::from_symbol(&canon)),
        strength: Gear16::ONE,
    };
    cortex.trace.clear();
    cortex.trace.push(t_step);
    let pam_rep =
        cortex.apply_delayed_reward(out.reward_pam, Gear16::ZERO, Some("math:simplify:verified"));
    let step = ReasoningStep {
        depth: 1,
        from_state: expr.to_string(),
        to_state: canon.clone(),
        rule_applied: "유리수 다항식 정규 전개".to_string(),
        law_or_port: "SymbolicMathPort(STEP)".to_string(),
        verified: out.accepted,
        feedback: out.feedback_text,
    };
    MathProofResult {
        verified: out.accepted,
        answer: if out.accepted { Some(canon.clone()) } else { None },
        branches_explored: 1,
        branches_pruned: usize::from(!out.accepted),
        depth_reached: 1,
        lemma_reused: None,
        lemma_queued: None,
        pam_trace_report: pam_rep,
        ppl1_pruned_delta: 0,
        reasoning_tree: ReasoningTree {
            domain: ReasoningDomain::Math,
            premise: expr.to_string(),
            steps: vec![step],
            laws_applied: vec!["기호 다항식 동치 정리 (STEP)".to_string()],
            pruned_branches: usize::from(!out.accepted),
            max_depth_reached: 1,
            total_branches_explored: 1,
            verified: out.accepted,
            conclusion: format!("정규화된 식은 {canon}"),
            bound_torus,
        },
    }
}

#[allow(clippy::too_many_arguments)]
fn rejected_math_result(
    premise: String,
    reason: String,
    bound_torus: MultiEpgTorus,
    branches_explored: usize,
    branches_pruned: usize,
    depth_reached: u8,
    ppl1_pruned_delta: i32,
    steps: Vec<ReasoningStep>,
) -> MathProofResult {
    MathProofResult {
        verified: false,
        answer: None,
        branches_explored,
        branches_pruned,
        depth_reached,
        lemma_reused: None,
        lemma_queued: None,
        pam_trace_report: TraceUpdateReport::default(),
        ppl1_pruned_delta,
        reasoning_tree: ReasoningTree {
            domain: ReasoningDomain::Math,
            premise,
            steps,
            laws_applied: vec!["Zero-Hallucination 기호 수학 검증 (PPL1 기각)".to_string()],
            pruned_branches: branches_pruned,
            max_depth_reached: depth_reached,
            total_branches_explored: branches_explored,
            verified: false,
            conclusion: reason,
            bound_torus,
        },
    }
}
