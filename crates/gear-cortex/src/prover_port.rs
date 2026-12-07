//! Autonomous Conjecture Generator & Lean 4 Formal Theorem Prover Bridge.
//!
//! 1. [`Lean4ProverPort`] implements [`SensoryMotorPort`]:
//!    - Automatically detects an installed `lean` (or `elan`-managed `leanprover/lean4:*`)
//!      binary; when present, writes real `.lean` theorem files and invokes the Lean 4 type
//!      checker (exit code 0 -> `PAM`, failure -> `PPL1`, reporting `backend = Lean4`).
//!    - When offline / no Lean 4 binary is available, falls back deterministically to the
//!      built-in exact algebraic / modular / topology / physics verifier (`backend = BuiltinExact`).
//! 2. [`sleep_conjecture_step`] autonomously recombines consolidated lemmas and symbolic
//!    operators to synthesize novel mathematical & physical conjectures, verifies each via
//!    [`Lean4ProverPort`] / [`AdvancedMathPort`] / [`AdvancedPhysicsPort`], rejects every
//!    false conjecture with `PPL1` (Zero-Hallucination), and promotes every proved theorem
//!    simultaneously into permanent `lemmas`, [`CerebellumCompiler`], and verified `HippocampusCa3`.
//!
//! Pure-integer / exact Rational arithmetic only (zero floats, zero `unsafe`).

use crate::advanced_math::{parse_multipoly, solve_advanced_math_str};
use crate::advanced_physics::solve_advanced_physics_str;
use crate::cerebellum::{DOMAIN_MATH, DOMAIN_PHYSICS};
use crate::cortex::{ConsolidatedLemma, ReasoningDomain, MAX_LEMMAS};
use crate::gear::{fnv1a_64, Gear16, MultiEpgTorus, TorusCoord};
use crate::lang::{LanguageChannel, LexemeEntry};
use crate::math_port::{is_prime_u128, mod_pow_u128};
use crate::tool::{ActionOutcome, MotorCommand, SensoryChannel, SensoryMotorPort, SensoryPacket};
use crate::GearCortex;
use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
use std::fmt;
use std::fs;
use std::process::Command;
use std::sync::atomic::{AtomicU64, Ordering};

static LEAN_TMP_COUNTER: AtomicU64 = AtomicU64::new(1);

/// Verification backend actually executed by [`Lean4ProverPort`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum ProverBackend {
    /// Live external Lean 4 formal type checker (`lean` binary).
    Lean4,
    /// Built-in deterministic exact `i128` / `Rational` algebraic & physics kernel.
    BuiltinExact,
}

impl fmt::Display for ProverBackend {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Lean4 => f.write_str("Lean4"),
            Self::BuiltinExact => f.write_str("BuiltinExact"),
        }
    }
}

/// Outcome of verifying one formal statement through [`Lean4ProverPort`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProverVerification {
    pub statement: String,
    pub accepted: bool,
    pub backend: ProverBackend,
    pub lean_source: Option<String>,
    pub feedback: String,
    pub pam_q8: i32,
    pub ppl1_q8: i32,
}

/// One newly discovered, formally verified theorem produced by [`sleep_conjecture_step`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProvedConjecture {
    pub signature: String,
    pub statement: String,
    pub conclusion: String,
    pub domain: ReasoningDomain,
    pub backend: ProverBackend,
}

/// Summary report returned after `/conjecture <rounds>` or autonomous Sleep Conjecture discovery.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ConjectureReport {
    pub rounds: u32,
    pub backend: ProverBackend,
    pub attempted: usize,
    pub proved_count: usize,
    pub rejected_count: usize,
    pub new_lemmas: Vec<ProvedConjecture>,
    pub cerebellum_compiled: usize,
    pub ca3_verified_recorded: usize,
    pub all_ch24_stable: bool,
}

impl ConjectureReport {
    pub fn format_summary(&self) -> String {
        format!(
            "[자율 추측 & 형식 검증] backend={} | 시도={} | 증명성공={} (신규정리 +{}, 소뇌컴파일 +{}, CA3검증기록 +{}) | PPL1기각={} | Ch24={}",
            self.backend,
            self.attempted,
            self.proved_count,
            self.new_lemmas.len(),
            self.cerebellum_compiled,
            self.ca3_verified_recorded,
            self.rejected_count,
            if self.all_ch24_stable { "STABLE" } else { "UNSTABLE" }
        )
    }
}

/// Detect whether `lean` (default or an `elan`-installed `leanprover/lean4:*` toolchain) is executable.
#[cfg(target_arch = "wasm32")]
fn detect_lean4_toolchain() -> Option<Option<String>> {
    None
}

/// Detect whether `lean` (default or an `elan`-installed `leanprover/lean4:*` toolchain) is executable.
#[cfg(not(target_arch = "wasm32"))]
fn detect_lean4_toolchain() -> Option<Option<String>> {
    if let Ok(out) = Command::new("lean").arg("--version").output() {
        if out.status.success() {
            return Some(None);
        }
    }
    if let Ok(out) = Command::new("elan").args(["toolchain", "list"]).output() {
        if out.status.success() {
            let stdout = String::from_utf8_lossy(&out.stdout);
            let mut candidates: Vec<String> = stdout
                .lines()
                .map(|l| l.split_whitespace().next().unwrap_or("").trim().to_string())
                .filter(|t| t.contains("lean4"))
                .collect();
            candidates.sort();
            if let Some(latest) = candidates.pop() {
                let plus = format!("+{latest}");
                if let Ok(ver) = Command::new("lean").args([&plus, "--version"]).output() {
                    if ver.status.success() {
                        return Some(Some(plus));
                    }
                }
            }
        }
    }
    None
}

/// [`SensoryMotorPort`] bridging `GearCortex` to the Lean 4 formal type checker (with exact
/// offline `BuiltinExact` fallback).
#[derive(Debug, Clone)]
pub struct Lean4ProverPort {
    pub backend: ProverBackend,
    toolchain_arg: Option<String>,
    pub queue: VecDeque<String>,
    pub checks_passed: u64,
    pub checks_rejected: u64,
}

impl Default for Lean4ProverPort {
    fn default() -> Self {
        Self::new()
    }
}

impl Lean4ProverPort {
    /// Create a prover port that auto-detects Lean 4 (or falls back to `BuiltinExact`).
    pub fn new() -> Self {
        match detect_lean4_toolchain() {
            Some(tc_arg) => Self {
                backend: ProverBackend::Lean4,
                toolchain_arg: tc_arg,
                queue: VecDeque::new(),
                checks_passed: 0,
                checks_rejected: 0,
            },
            None => Self::builtin_only(),
        }
    }

    /// Create an offline exact prover port forced to `ProverBackend::BuiltinExact`.
    pub fn builtin_only() -> Self {
        Self {
            backend: ProverBackend::BuiltinExact,
            toolchain_arg: None,
            queue: VecDeque::new(),
            checks_passed: 0,
            checks_rejected: 0,
        }
    }

    pub fn enqueue(&mut self, stmt: impl Into<String>) {
        self.queue.push_back(stmt.into());
    }

    /// Execute external Lean 4 binary on a generated `.lean` snippet and return `(ok, log)`.
    fn run_lean4_file(&self, lean_code: &str) -> Result<(bool, String), String> {
        let seq = LEAN_TMP_COUNTER.fetch_add(1, Ordering::Relaxed);
        let path = std::env::temp_dir().join(format!(
            "gear_cortex_lean_{}_{seq}.lean",
            std::process::id()
        ));
        fs::write(&path, lean_code).map_err(|e| format!("임시 Lean 파일 쓰기 실패: {e}"))?;

        let mut cmd = Command::new("lean");
        if let Some(tc) = &self.toolchain_arg {
            cmd.arg(tc);
        }
        cmd.arg(&path);
        let output = cmd.output();
        let _ = fs::remove_file(&path);

        match output {
            Ok(out) => {
                if out.status.success() {
                    Ok((true, "Lean 4 형식 타입 검사 통과 (exit 0)".to_string()))
                } else {
                    let stderr = String::from_utf8_lossy(&out.stderr);
                    let stdout = String::from_utf8_lossy(&out.stdout);
                    let msg = format!("{stdout}{stderr}").trim().to_string();
                    Ok((
                        false,
                        if msg.is_empty() {
                            "Lean 4 타입 검사 실패 (PPL1 기각)".to_string()
                        } else {
                            format!("Lean 4 기각: {}", msg.lines().next().unwrap_or("error"))
                        },
                    ))
                }
            }
            Err(e) => Err(format!("Lean 4 실행 실패: {e}")),
        }
    }

    /// Verify a mathematical/physical/Lean statement via Lean 4 (when available and applicable)
    /// or via the exact built-in verifier (`BuiltinExact`).
    pub fn verify_statement(&mut self, raw: &str) -> ProverVerification {
        let trimmed = raw.trim();

        // 1. Direct Lean 4 code (`LEAN: ...`).
        if let Some(code) = trimmed
            .strip_prefix("LEAN:")
            .or_else(|| trimmed.strip_prefix("lean:"))
        {
            let lean_src = code.trim().to_string();
            if self.backend == ProverBackend::Lean4 {
                if let Ok((ok, msg)) = self.run_lean4_file(&lean_src) {
                    return self.record(trimmed, ok, ProverBackend::Lean4, Some(lean_src), msg);
                }
            }
            return self.record(
                trimmed,
                false,
                ProverBackend::BuiltinExact,
                Some(lean_src),
                "오프라인 BuiltinExact 모드에서는 원시 LEAN 코드를 직접 실행할 수 없습니다".to_string(),
            );
        }

        // 2. Advanced Math (`HOMOLOGY:`, `SNF:`, `LINALG:`, `GROEBNER:`).
        if trimmed.starts_with("HOMOLOGY:")
            || trimmed.starts_with("SNF:")
            || trimmed.starts_with("LINALG:")
            || trimmed.starts_with("GROEBNER:")
        {
            return match solve_advanced_math_str(trimmed) {
                Ok(res) => self.record(
                    trimmed,
                    res.accepted,
                    ProverBackend::BuiltinExact,
                    None,
                    res.answer,
                ),
                Err(e) => self.record(trimmed, false, ProverBackend::BuiltinExact, None, e),
            };
        }

        // 3. Advanced Physics (`LAGRANGIAN:`, `TENSOR:`).
        if trimmed.starts_with("LAGRANGIAN:") || trimmed.starts_with("TENSOR:") {
            return match solve_advanced_physics_str(trimmed) {
                Ok(res) => self.record(
                    trimmed,
                    res.accepted,
                    ProverBackend::BuiltinExact,
                    None,
                    res.answer,
                ),
                Err(e) => self.record(trimmed, false, ProverBackend::BuiltinExact, None, e),
            };
        }

        // 4. Modular arithmetic congruence (`MOD: base^exp mod m == rem`).
        if let Some(rest) = trimmed
            .strip_prefix("MOD:")
            .or_else(|| trimmed.strip_prefix("mod:"))
        {
            if let Some((lhs, rhs)) = rest.trim().split_once("==") {
                if let Some((pow_part, mod_part)) = lhs.split_once("mod") {
                    if let (Some((b_s, e_s)), Ok(m), Ok(expected)) = (
                        pow_part.split_once('^'),
                        mod_part.trim().parse::<u128>(),
                        rhs.trim().parse::<u128>(),
                    ) {
                        if let (Ok(base), Ok(exp)) =
                            (b_s.trim().parse::<u128>(), e_s.trim().parse::<u128>())
                        {
                            let lean_src = format!(
                                "theorem gear_mod_check : (({base} : Nat) ^ {exp}) % {m} = {expected} := by decide\n"
                            );
                            if self.backend == ProverBackend::Lean4 {
                                if let Ok((ok, msg)) = self.run_lean4_file(&lean_src) {
                                    return self.record(
                                        trimmed,
                                        ok,
                                        ProverBackend::Lean4,
                                        Some(lean_src),
                                        msg,
                                    );
                                }
                            }
                            let actual = mod_pow_u128(base, exp, m);
                            let ok = actual == expected;
                            return self.record(
                                trimmed,
                                ok,
                                ProverBackend::BuiltinExact,
                                Some(lean_src),
                                if ok {
                                    format!("BuiltinExact 모듈러 증명 통과: {base}^{exp} ≡ {expected} (mod {m})")
                                } else {
                                    format!("BuiltinExact 기각: {base}^{exp} mod {m} = {actual} != {expected}")
                                },
                            );
                        }
                    }
                }
            }
        }

        // 5. Algebraic identity (`PROVE: lhs == rhs` or `lhs == rhs`) -> Lean 4 `grind` or `BuiltinExact`!
        let cleaned = trimmed
            .strip_prefix("PROVE:")
            .or_else(|| trimmed.strip_prefix("prove:"))
            .or_else(|| trimmed.strip_prefix("PROVE "))
            .or_else(|| trimmed.strip_prefix("prove "))
            .unwrap_or(trimmed)
            .trim();

        if let Some((lhs, rhs)) = cleaned.split_once("==") {
            let lhs_t = lhs.trim();
            let rhs_t = rhs.trim();
            let lean_src = build_lean4_poly_theorem(lhs_t, rhs_t);

            if self.backend == ProverBackend::Lean4 {
                if let Some(code) = &lean_src {
                    if let Ok((ok, msg)) = self.run_lean4_file(code) {
                        return self.record(trimmed, ok, ProverBackend::Lean4, Some(code.clone()), msg);
                    }
                }
            }

            // BuiltinExact multivariate polynomial identity verification over Q[x, y, z].
            return match (parse_multipoly(lhs_t), parse_multipoly(rhs_t)) {
                (Ok(pl), Ok(pr)) => match pl.sub(&pr) {
                    Ok(diff) if diff.is_zero() => self.record(
                        trimmed,
                        true,
                        ProverBackend::BuiltinExact,
                        lean_src,
                        format!("BuiltinExact 대수 항등식 증명 통과: {lhs_t} == {rhs_t}"),
                    ),
                    Ok(diff) => self.record(
                        trimmed,
                        false,
                        ProverBackend::BuiltinExact,
                        lean_src,
                        format!("BuiltinExact 항등식 불일치 기각: 잔차 = {diff}"),
                    ),
                    Err(e) => self.record(trimmed, false, ProverBackend::BuiltinExact, lean_src, e),
                },
                (Err(e), _) | (_, Err(e)) => {
                    self.record(trimmed, false, ProverBackend::BuiltinExact, lean_src, e)
                }
            };
        }

        self.record(
            trimmed,
            false,
            self.backend,
            None,
            format!("검증 가능한 형식 명제가 아닙니다: '{trimmed}'"),
        )
    }

    fn record(
        &mut self,
        stmt: &str,
        accepted: bool,
        backend: ProverBackend,
        lean_source: Option<String>,
        feedback: String,
    ) -> ProverVerification {
        if accepted {
            self.checks_passed = self.checks_passed.saturating_add(1);
        } else {
            self.checks_rejected = self.checks_rejected.saturating_add(1);
        }
        ProverVerification {
            statement: stmt.to_string(),
            accepted,
            backend,
            lean_source,
            feedback,
            pam_q8: if accepted { 256 } else { 0 },
            ppl1_q8: if accepted { 0 } else { 256 },
        }
    }
}

impl SensoryMotorPort for Lean4ProverPort {
    fn port_name(&self) -> &str {
        "lean4-prover-port"
    }

    fn sense(&mut self) -> Option<SensoryPacket> {
        let stmt = self.queue.pop_front()?;
        let key = fnv1a_64(stmt.as_bytes());
        Some(SensoryPacket {
            channel: SensoryChannel::ToolResult,
            text: Some(stmt),
            symbol_key: key,
            torus_hint: None,
            reward_pam: Gear16::ZERO,
            penalty_ppl1: Gear16::ZERO,
        })
    }

    fn act(&mut self, command: &MotorCommand) -> ActionOutcome {
        let raw = command.text.as_deref().unwrap_or("").trim();
        let res = self.verify_statement(raw);
        let coord = TorusCoord::from_symbol(&res.feedback);
        ActionOutcome {
            accepted: res.accepted,
            feedback_text: format!("[{}] {}", res.backend, res.feedback),
            reward_pam: Gear16::from_raw(res.pam_q8.min(i16::MAX as i32) as i16),
            penalty_ppl1: Gear16::from_raw(res.ppl1_q8.min(i16::MAX as i32) as i16),
            next_observation: if res.accepted {
                Some(SensoryPacket {
                    channel: SensoryChannel::ToolResult,
                    text: Some(res.statement),
                    symbol_key: fnv1a_64(raw.as_bytes()),
                    torus_hint: Some(MultiEpgTorus::encode_coord(coord, Gear16::ONE)),
                    reward_pam: Gear16::ONE,
                    penalty_ppl1: Gear16::ZERO,
                })
            } else {
                None
            },
        }
    }
}

/// Convert simple integer polynomial identity `lhs == rhs` in `(x, y, z)` to a valid zero-import
/// Lean 4 theorem proved by `by grind`.
fn build_lean4_poly_theorem(lhs: &str, rhs: &str) -> Option<String> {
    // Reject rational division `/` in Int theorem generation (handled by BuiltinExact over Q).
    if lhs.contains('/') || rhs.contains('/') {
        return None;
    }
    let clean = |s: &str| -> Option<String> {
        let mut out = String::with_capacity(s.len() + 8);
        for ch in s.chars() {
            if ch.is_ascii_alphanumeric()
                || matches!(ch, '+' | '-' | '*' | '^' | '(' | ')' | ' ')
            {
                out.push(ch);
            } else {
                return None;
            }
        }
        Some(out)
    };
    let l = clean(lhs)?;
    let r = clean(rhs)?;
    Some(format!(
        "theorem gear_conjecture (x y z : Int) : ({l}) = ({r}) := by grind\n"
    ))
}

struct GeneratedConjecture {
    signature: String,
    query: String,
    domain: ReasoningDomain,
    cerebellum_domain: u8,
    summary_words: Vec<String>,
}

/// Synthesize one novel mathematical or physical conjecture by combining existing lemmas
/// and deterministic algebraic / topological / variational / tensor templates.
fn synthesize_conjecture(brain: &mut GearCortex, round_idx: u32) -> GeneratedConjecture {
    let salt = brain.rng.next_u64() ^ ((brain.cortex.lemmas.len() as u64) << 8);
    let kind = (round_idx + (salt as u32 % 5)) % 6;

    match kind {
        // 0: Novel binomial square / cube identity (verified via Lean 4 `grind` or BuiltinExact).
        0 => {
            let a = ((salt % 7) + 2) as i64;
            let b = (((salt >> 4) % 5) + 1) as i64;
            let lhs = format!("({b}*x + {a})^2");
            let rhs = format!("{}*x^2 + {}*x + {}", b * b, 2 * a * b, a * a);
            GeneratedConjecture {
                signature: format!("conj_binom:{b}x+{a}"),
                query: format!("PROVE: {lhs} == {rhs}"),
                domain: ReasoningDomain::Math,
                cerebellum_domain: DOMAIN_MATH,
                summary_words: vec![
                    "대수".to_string(),
                    "항등식".to_string(),
                    "증명".to_string(),
                    "성립".to_string(),
                ],
            }
        }
        // 1: Novel Fermat's Little Theorem instance `a^(p-1) mod p == 1` (verified via Lean 4 `decide`).
        1 => {
            const SMALL_PRIMES: [u128; 6] = [5, 7, 11, 13, 17, 19];
            let p = SMALL_PRIMES[(salt as usize) % SMALL_PRIMES.len()];
            let a = ((salt >> 8) as u128 % (p - 2)) + 2;
            debug_assert!(is_prime_u128(p));
            GeneratedConjecture {
                signature: format!("conj_fermat:{a}^{}_mod_{p}", p - 1),
                query: format!("MOD: {a}^{} mod {p} == 1", p - 1),
                domain: ReasoningDomain::Math,
                cerebellum_domain: DOMAIN_MATH,
                summary_words: vec![
                    "페르마".to_string(),
                    "소수".to_string(),
                    "합동".to_string(),
                    "성립".to_string(),
                ],
            }
        }
        // 2: Novel two-variable algebraic identity `(x + a*y)*(x - a*y) == x^2 - a^2*y^2`.
        2 => {
            let a = ((salt % 6) + 2) as i64;
            GeneratedConjecture {
                signature: format!("conj_diffsq:{a}"),
                query: format!("PROVE: (x + {a}*y)*(x - {a}*y) == x^2 - {}*y^2", a * a),
                domain: ReasoningDomain::Math,
                cerebellum_domain: DOMAIN_MATH,
                summary_words: vec![
                    "합차".to_string(),
                    "다항식".to_string(),
                    "항등식".to_string(),
                    "증명".to_string(),
                ],
            }
        }
        // 3: Novel variational Lagrangian + Noether conservation conjecture.
        3 => {
            let coeff = ((salt % 5) + 1) as i64;
            if (salt & 1) == 0 {
                // Cyclic free-particle Lagrangian -> Noether momentum conservation!
                GeneratedConjecture {
                    signature: format!("conj_lagrangian_free:{coeff}"),
                    query: format!("LAGRANGIAN: {coeff}/2*m*dq^2"),
                    domain: ReasoningDomain::Physics,
                    cerebellum_domain: DOMAIN_PHYSICS,
                    summary_words: vec![
                        "라그랑지안".to_string(),
                        "뇌터".to_string(),
                        "운동량".to_string(),
                        "보존".to_string(),
                    ],
                }
            } else {
                // Harmonic oscillator Lagrangian -> exact Euler-Lagrange equation!
                GeneratedConjecture {
                    signature: format!("conj_lagrangian_sho:{coeff}"),
                    query: format!("LAGRANGIAN: 1/2*m*dq^2 - {coeff}/2*k*q^2"),
                    domain: ReasoningDomain::Physics,
                    cerebellum_domain: DOMAIN_PHYSICS,
                    summary_words: vec![
                        "라그랑지안".to_string(),
                        "진동자".to_string(),
                        "운동방정식".to_string(),
                        "성립".to_string(),
                    ],
                }
            }
        }
        // 4: Symmetric x Antisymmetric tensor contraction vanishing conjecture.
        4 => {
            let query = if (salt & 1) == 0 {
                "TENSOR: S^{mu,nu} * A_{mu,nu} == 0"
            } else {
                "TENSOR: g_{a,b} * F^{a,b} == 0"
            };
            GeneratedConjecture {
                signature: format!("conj_tensor_vanish:{}", salt & 1),
                query: query.to_string(),
                domain: ReasoningDomain::Physics,
                cerebellum_domain: DOMAIN_PHYSICS,
                summary_words: vec![
                    "텐서".to_string(),
                    "대칭".to_string(),
                    "축약".to_string(),
                    "소거".to_string(),
                ],
            }
        }
        // 5: Adversarial false conjecture probe (proves Zero-Hallucination PPL1 rejection!).
        _ => {
            let a = ((salt % 5) + 2) as i64;
            GeneratedConjecture {
                signature: format!("conj_false_probe:{a}"),
                query: format!("PROVE: (x + {a})^2 == x^2 + {}", a * a),
                domain: ReasoningDomain::Math,
                cerebellum_domain: DOMAIN_MATH,
                summary_words: vec!["오류".to_string(), "기각".to_string()],
            }
        }
    }
}

/// Autonomous Sleep Conjecture Engine:
/// Synthesizes novel conjectures without human prompts, verifies them through
/// [`Lean4ProverPort`] (real Lean 4 if available, else `BuiltinExact`) + advanced ports,
/// rejects false ones with `PPL1`, and promotes every verified theorem into:
/// - `brain.cortex.lemmas` (permanent reusable [`ConsolidatedLemma`]),
/// - `brain.cerebellum` (1-tick fast intuition macro),
/// - `brain.hippocampus_ca3` (`verified = true` engram).
pub fn sleep_conjecture_step(brain: &mut GearCortex, rounds: u32) -> ConjectureReport {
    let mut prover = Lean4ProverPort::new();
    sleep_conjecture_with_prover(brain, &mut prover, rounds)
}

/// Variant of [`sleep_conjecture_step`] accepting an explicit [`Lean4ProverPort`] (e.g. for tests).
pub fn sleep_conjecture_with_prover(
    brain: &mut GearCortex,
    prover: &mut Lean4ProverPort,
    rounds: u32,
) -> ConjectureReport {
    let effective_rounds = rounds.max(1);
    let mut attempted = 0usize;
    let mut proved_count = 0usize;
    let mut rejected_count = 0usize;
    let mut cerebellum_compiled = 0usize;
    let mut ca3_verified_recorded = 0usize;
    let mut new_lemmas = Vec::new();
    let mut reported_backend = prover.backend;

    for r in 0..effective_rounds {
        let cand = synthesize_conjecture(brain, r);
        attempted += 1;

        let ver = prover.verify_statement(&cand.query);
        if ver.backend == ProverBackend::Lean4 {
            reported_backend = ProverBackend::Lean4;
        }

        if ver.accepted {
            proved_count += 1;

            // 1. Permanently promote verified theorem into `cortex.lemmas` (deduplicated).
            let already_known = brain
                .cortex
                .lemmas
                .iter()
                .any(|l| l.signature == cand.signature);
            if !already_known {
                if brain.cortex.lemmas.len() >= MAX_LEMMAS {
                    brain.cortex.lemmas.remove(0);
                }
                brain.cortex.lemmas.push(ConsolidatedLemma {
                    signature: cand.signature.clone(),
                    domain: cand.domain,
                    premise: cand.query.clone(),
                    conclusion: ver.feedback.clone(),
                    step_summary: vec![format!("[{}] {}", ver.backend, ver.feedback)],
                    pam_strength: Gear16::ONE,
                    uses: 1,
                });
                new_lemmas.push(ProvedConjecture {
                    signature: cand.signature.clone(),
                    statement: cand.query.clone(),
                    conclusion: ver.feedback.clone(),
                    domain: cand.domain,
                    backend: ver.backend,
                });
            }

            // 2. Compile immediately into Cerebellum 1-tick fast intuition cache.
            let cue_coord = TorusCoord::from_symbol(&cand.query);
            brain.cerebellum.compile_from_verified(
                &cue_coord,
                cand.cerebellum_domain,
                ver.feedback.clone(),
                ver.pam_q8,
            );
            cerebellum_compiled += 1;

            // 3. Record verified theorem in Hippocampus CA3 (`verified = true`).
            let prefix = match cand.domain {
                ReasoningDomain::Physics => "Physics",
                _ => "Math",
            };
            brain.hippocampus_ca3.encode_oneshot(
                &cue_coord,
                format!("[{prefix}] {} => {}", cand.query, ver.feedback),
                ver.pam_q8,
                true,
                brain.cortex.tick,
            );
            ca3_verified_recorded += 1;

            // 4. Ground theorem keywords into lexicon so BrocaArea can verbalize new discoveries.
            for w in &cand.summary_words {
                let h = LanguageChannel::token_hash(w);
                brain.lang.lexicon.entry(h).or_insert_with(|| LexemeEntry {
                    hash: h,
                    text: w.clone(),
                    coord: TorusCoord::from_hash(h),
                    count: 2,
                    familiarity: Gear16::HALF,
                    consolidated: true,
                    lang_tag: crate::tokenizer::BilingualTokenizer::detect_token_lang(w),
                });
            }
            brain.cortex.pam = Gear16::ONE;
        } else {
            rejected_count += 1;
            brain.cortex.ppl1 = Gear16::ONE;
        }
    }

    ConjectureReport {
        rounds: effective_rounds,
        backend: reported_backend,
        attempted,
        proved_count,
        rejected_count,
        new_lemmas,
        cerebellum_compiled,
        ca3_verified_recorded,
        all_ch24_stable: brain.stats().all_ch24_stable && brain.broca.verify_ch24(),
    }
}
