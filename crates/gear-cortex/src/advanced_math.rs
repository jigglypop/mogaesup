//! PhD-Level Exact Algebraic Topology, Linear Algebra, and Computational Algebraic Geometry Port.
//!
//! Implements [`SensoryMotorPort`] via [`AdvancedMathPort`] using strictly exact `i128` and
//! [`Rational`] arithmetic (zero floating-point types, zero `unsafe`):
//! 1. `HOMOLOGY:` / `SNF:` — Exact chain-complex axiom check (`d_k * d_{k+1} == 0`, rejecting
//!    violations via `PPL1`), exact unimodular Smith Normal Form (SNF), Betti number `beta_k`,
//!    and torsion invariant factors.
//! 2. `LINALG:` — Exact rational matrix rank, determinant, nullspace basis, and 1x1–4x4
//!    characteristic polynomial via Faddeev-LeVerrier.
//! 3. `GROEBNER:` — Bounded Buchberger algorithm over `Q[x, y, z]` producing monic reduced
//!    Groebner bases and exact multivariate ideal membership (`rem(g, G) == 0`).

use crate::gear::{fnv1a_64, Gear16, TorusCoord};
use crate::math_port::{parse_rational, Poly, Rational};
use crate::tool::{ActionOutcome, MotorCommand, SensoryChannel, SensoryMotorPort, SensoryPacket};
use serde::{Deserialize, Serialize};
use std::cmp::Ordering;
use std::collections::{BTreeMap, VecDeque};
use std::fmt;

// ============================================================================
// 1. Exact Integer Matrices, Smith Normal Form (SNF) & Chain Complex Homology
// ============================================================================

/// Exact integer matrix over `Z` (`i128`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct IntMatrix {
    pub rows: usize,
    pub cols: usize,
    pub data: Vec<Vec<i128>>,
}

impl IntMatrix {
    pub fn new(data: Vec<Vec<i128>>) -> Result<Self, String> {
        let rows = data.len();
        if rows == 0 {
            return Err("빈 정수 행렬입니다".to_string());
        }
        let cols = data[0].len();
        if cols == 0 {
            return Err("열이 비어 있는 정수 행렬입니다".to_string());
        }
        for (r, row) in data.iter().enumerate() {
            if row.len() != cols {
                return Err(format!("행 {r}의 열 길이({})가 {cols}와 일치하지 않습니다", row.len()));
            }
        }
        Ok(Self { rows, cols, data })
    }

    pub fn mul(&self, rhs: &Self) -> Result<Self, String> {
        if self.cols != rhs.rows {
            return Err(format!(
                "행렬 곱 차원 불일치: ({}x{}) * ({}x{})",
                self.rows, self.cols, rhs.rows, rhs.cols
            ));
        }
        let mut out = vec![vec![0i128; rhs.cols]; self.rows];
        for (i, out_row) in out.iter_mut().enumerate() {
            for (j, cell) in out_row.iter_mut().enumerate() {
                let mut acc = 0i128;
                for k in 0..self.cols {
                    let prod = self.data[i][k]
                        .checked_mul(rhs.data[k][j])
                        .ok_or_else(|| "정수 행렬 곱 오버플로우".to_string())?;
                    acc = acc
                        .checked_add(prod)
                        .ok_or_else(|| "정수 행렬 합 오버플로우".to_string())?;
                }
                *cell = acc;
            }
        }
        Self::new(out)
    }

    pub fn is_zero(&self) -> bool {
        self.data
            .iter()
            .all(|row| row.iter().all(|&v| v == 0))
    }
}

/// Result of exact integer Smith Normal Form (`diag(d_1, ..., d_r, 0, ...)` with `d_1 | d_2 | ... | d_r`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SnfResult {
    pub rows: usize,
    pub cols: usize,
    pub invariant_factors: Vec<i128>,
    pub rank: usize,
    pub nullity: usize,
    pub torsion_factors: Vec<i128>,
}

/// Compute the exact Smith Normal Form of an integer matrix using unimodular row/column
/// Euclidean operations over `i128` (zero floats).
pub fn smith_normal_form(mat: &IntMatrix) -> Result<SnfResult, String> {
    let m = mat.rows;
    let n = mat.cols;
    let mut a = mat.data.clone();
    let max_pivots = m.min(n);
    let mut pivot = 0usize;

    while pivot < max_pivots {
        // Find smallest non-zero absolute entry in submatrix [pivot..m, pivot..n].
        let mut best: Option<(usize, usize, u128)> = None;
        for (r, row) in a.iter().enumerate().skip(pivot) {
            for (c, &val) in row.iter().enumerate().skip(pivot) {
                if val != 0 {
                    let abs_v = val.unsigned_abs();
                    if best.is_none_or(|(_, _, b)| abs_v < b) {
                        best = Some((r, c, abs_v));
                    }
                }
            }
        }
        let Some((br, bc, _)) = best else {
            break;
        };
        if br != pivot {
            a.swap(pivot, br);
        }
        if bc != pivot {
            for row in &mut a {
                row.swap(pivot, bc);
            }
        }

        // Euclidean elimination loop until row `pivot` & col `pivot` are cleared AND pivot divides submatrix.
        for _iter in 0..2048 {
            // 1. Eliminate column `pivot` below pivot.
            let mut changed = false;
            for r in (pivot + 1)..m {
                while a[r][pivot] != 0 {
                    let pval = a[pivot][pivot];
                    let q = a[r][pivot] / pval;
                    let (top, bot) = a.split_at_mut(r);
                    let prow = &top[pivot];
                    let rrow = &mut bot[0];
                    for (rc, &pc) in rrow[pivot..n].iter_mut().zip(&prow[pivot..n]) {
                        let prod = q
                            .checked_mul(pc)
                            .ok_or_else(|| "SNF 행 소거 오버플로우".to_string())?;
                        *rc = rc
                            .checked_sub(prod)
                            .ok_or_else(|| "SNF 행 뺄셈 오버플로우".to_string())?;
                    }
                    changed = true;
                    if a[r][pivot] != 0 {
                        a.swap(pivot, r);
                    }
                }
            }

            // 2. Eliminate row `pivot` to the right of pivot.
            for c in (pivot + 1)..n {
                while a[pivot][c] != 0 {
                    let pval = a[pivot][pivot];
                    let q = a[pivot][c] / pval;
                    for row in a.iter_mut().skip(pivot) {
                        let prod = q
                            .checked_mul(row[pivot])
                            .ok_or_else(|| "SNF 열 소거 오버플로우".to_string())?;
                        row[c] = row[c]
                            .checked_sub(prod)
                            .ok_or_else(|| "SNF 열 뺄셈 오버플로우".to_string())?;
                    }
                    changed = true;
                    if a[pivot][c] != 0 {
                        for row in &mut a {
                            row.swap(pivot, c);
                        }
                    }
                }
            }

            if changed {
                let row_clean = ((pivot + 1)..n).all(|c| a[pivot][c] == 0);
                let col_clean = ((pivot + 1)..m).all(|r| a[r][pivot] == 0);
                if !row_clean || !col_clean {
                    continue;
                }
            }

            // 3. Enforce divisibility across remaining submatrix [pivot+1..m, pivot+1..n].
            let pval = a[pivot][pivot];
            let mut non_div_row: Option<usize> = None;
            'check_div: for (r, row) in a.iter().enumerate().skip(pivot + 1) {
                for &val in row.iter().skip(pivot + 1) {
                    if val % pval != 0 {
                        non_div_row = Some(r);
                        break 'check_div;
                    }
                }
            }
            if let Some(r) = non_div_row {
                let (top, bot) = a.split_at_mut(r);
                let prow = &mut top[pivot];
                let rrow = &bot[0];
                for (pc, &rc) in prow[pivot..n].iter_mut().zip(&rrow[pivot..n]) {
                    *pc = pc
                        .checked_add(rc)
                        .ok_or_else(|| "SNF 나눗셈 정규화 오버플로우".to_string())?;
                }
                continue;
            }
            break;
        }

        if a[pivot][pivot] < 0 {
            for entry in &mut a[pivot][pivot..n] {
                *entry = entry
                    .checked_neg()
                    .ok_or_else(|| "SNF 부호 반전 오버플로우".to_string())?;
            }
        }
        pivot += 1;
    }

    let mut invariant_factors = Vec::new();
    for (idx, row) in a.iter().enumerate().take(max_pivots) {
        let d = row[idx].abs();
        if d > 0 {
            invariant_factors.push(d);
        }
    }
    invariant_factors.sort();
    let rank = invariant_factors.len();
    let nullity = n.saturating_sub(rank);
    let torsion_factors: Vec<i128> = invariant_factors
        .iter()
        .copied()
        .filter(|&d| d > 1)
        .collect();

    Ok(SnfResult {
        rows: m,
        cols: n,
        invariant_factors,
        rank,
        nullity,
        torsion_factors,
    })
}

/// Exact homology group `H_k = ker(d_k) / im(d_{k+1})` computed via Smith Normal Form.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct HomologyResult {
    pub chain_axiom_valid: bool,
    pub betti_number: usize,
    pub torsion_factors: Vec<i128>,
    pub rank_dk: usize,
    pub nullity_dk: usize,
    pub rank_dk_plus_1: usize,
    pub summary: String,
}

/// Verify chain complex axiom `d_k * d_{k+1} == 0` and compute exact `H_k` Betti number & torsion.
pub fn compute_homology(d_k: &IntMatrix, d_k_plus_1: &IntMatrix) -> Result<HomologyResult, String> {
    let comp = d_k.mul(d_k_plus_1)?;
    if !comp.is_zero() {
        return Err("사슬 복합체 공리 위반: d_k * d_{k+1} != 0 (PPL1 기각)".to_string());
    }
    let snf_k = smith_normal_form(d_k)?;
    let snf_next = smith_normal_form(d_k_plus_1)?;
    if snf_next.rank > snf_k.nullity {
        return Err("호몰로지 차원 모순: rank(d_{k+1}) > nullity(d_k)".to_string());
    }
    let betti_number = snf_k.nullity - snf_next.rank;
    let torsion_factors = snf_next.torsion_factors;

    let mut group_parts = Vec::new();
    if betti_number == 1 {
        group_parts.push("Z".to_string());
    } else if betti_number > 1 {
        group_parts.push(format!("Z^{betti_number}"));
    }
    for &t in &torsion_factors {
        group_parts.push(format!("Z/{t}Z"));
    }
    let group_str = if group_parts.is_empty() {
        "0".to_string()
    } else {
        group_parts.join(" ⊕ ")
    };

    let summary = format!(
        "H_k ≅ {group_str} (β_k={betti_number}, torsion={torsion_factors:?}, d^2==0 PASS)"
    );
    Ok(HomologyResult {
        chain_axiom_valid: true,
        betti_number,
        torsion_factors,
        rank_dk: snf_k.rank,
        nullity_dk: snf_k.nullity,
        rank_dk_plus_1: snf_next.rank,
        summary,
    })
}

/// Parse integer matrix text such as `[[1, 2], [3, 4]]` or `[[1,2];[3,4]]`.
pub fn parse_int_matrix(raw: &str) -> Result<IntMatrix, String> {
    let trimmed = raw.trim();
    let inner = trimmed
        .strip_prefix('[')
        .and_then(|s| s.strip_suffix(']'))
        .ok_or_else(|| format!("행렬은 [[...],[...]] 형식이어야 합니다: '{trimmed}'"))?
        .trim();

    let mut rows = Vec::new();
    let mut depth = 0usize;
    let mut start: Option<usize> = None;
    for (idx, ch) in inner.char_indices() {
        match ch {
            '[' => {
                if depth == 0 {
                    start = Some(idx + 1);
                }
                depth += 1;
            }
            ']' => {
                depth = depth.saturating_sub(1);
                if depth == 0 {
                    if let Some(s) = start.take() {
                        let row_str = inner[s..idx].trim();
                        let mut vals = Vec::new();
                        for tok in row_str
                            .split(|c: char| c == ',' || c.is_whitespace())
                            .filter(|t| !t.is_empty())
                        {
                            let v = tok
                                .parse::<i128>()
                                .map_err(|_| format!("행렬 정수 파싱 오류: '{tok}'"))?;
                            vals.push(v);
                        }
                        rows.push(vals);
                    }
                }
            }
            _ => {}
        }
    }
    if rows.is_empty() && !inner.is_empty() {
        // Allow semicolon-separated rows without inner brackets: `[1 2; 3 4]`
        for seg in inner.split(';') {
            let mut vals = Vec::new();
            for tok in seg
                .split(|c: char| c == ',' || c.is_whitespace())
                .filter(|t| !t.is_empty())
            {
                let v = tok
                    .parse::<i128>()
                    .map_err(|_| format!("행렬 정수 파싱 오류: '{tok}'"))?;
                vals.push(v);
            }
            if !vals.is_empty() {
                rows.push(vals);
            }
        }
    }
    IntMatrix::new(rows)
}

// ============================================================================
// 2. Exact Rational Linear Algebra (Rank, Determinant, Nullspace, CharPoly)
// ============================================================================

/// Exact matrix over the rational field `Q`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RatMatrix {
    pub rows: usize,
    pub cols: usize,
    pub data: Vec<Vec<Rational>>,
}

impl RatMatrix {
    pub fn new(data: Vec<Vec<Rational>>) -> Result<Self, String> {
        let rows = data.len();
        if rows == 0 {
            return Err("빈 유리수 행렬입니다".to_string());
        }
        let cols = data[0].len();
        if cols == 0 {
            return Err("열이 비어 있는 유리수 행렬입니다".to_string());
        }
        for (r, row) in data.iter().enumerate() {
            if row.len() != cols {
                return Err(format!("행 {r}의 열 길이 불일치"));
            }
        }
        Ok(Self { rows, cols, data })
    }

    pub fn identity(n: usize) -> Self {
        let mut data = vec![vec![Rational::ZERO; n]; n];
        for (i, row) in data.iter_mut().enumerate() {
            row[i] = Rational::ONE;
        }
        Self {
            rows: n,
            cols: n,
            data,
        }
    }

    pub fn mul(&self, rhs: &Self) -> Result<Self, String> {
        if self.cols != rhs.rows {
            return Err("유리수 행렬 곱 차원 불일치".to_string());
        }
        let mut out = vec![vec![Rational::ZERO; rhs.cols]; self.rows];
        for (i, out_row) in out.iter_mut().enumerate() {
            for (j, cell) in out_row.iter_mut().enumerate() {
                let mut acc = Rational::ZERO;
                for k in 0..self.cols {
                    let prod = self.data[i][k].checked_mul(rhs.data[k][j])?;
                    acc = acc.checked_add(prod)?;
                }
                *cell = acc;
            }
        }
        Self::new(out)
    }

    pub fn add_scaled_identity(&self, scalar: Rational) -> Result<Self, String> {
        if self.rows != self.cols {
            return Err("정사각 행렬이 아닙니다".to_string());
        }
        let mut out = self.data.clone();
        for (i, row) in out.iter_mut().enumerate() {
            row[i] = row[i].checked_add(scalar)?;
        }
        Self::new(out)
    }

    pub fn trace(&self) -> Result<Rational, String> {
        if self.rows != self.cols {
            return Err("대각합은 정사각 행렬에서만 정의됩니다".to_string());
        }
        let mut acc = Rational::ZERO;
        for i in 0..self.rows {
            acc = acc.checked_add(self.data[i][i])?;
        }
        Ok(acc)
    }

    /// Exact Gauss-Jordan RREF returning `(rref_matrix, pivot_columns)`.
    pub fn rref(&self) -> Result<(Self, Vec<usize>), String> {
        let mut a = self.data.clone();
        let mut pivots = Vec::new();
        let mut lead_row = 0usize;

        for col in 0..self.cols {
            if lead_row >= self.rows {
                break;
            }
            let Some(piv_r) = (lead_row..self.rows).find(|&r| !a[r][col].is_zero()) else {
                continue;
            };
            a.swap(lead_row, piv_r);
            let piv_val = a[lead_row][col];
            for entry in &mut a[lead_row] {
                *entry = entry.checked_div(piv_val)?;
            }
            for r in 0..self.rows {
                if r == lead_row || a[r][col].is_zero() {
                    continue;
                }
                let factor = a[r][col];
                let piv_row = a[lead_row].clone();
                for (dst, &pv) in a[r].iter_mut().zip(piv_row.iter()) {
                    let sub = factor.checked_mul(pv)?;
                    *dst = dst.checked_sub(sub)?;
                }
            }
            pivots.push(col);
            lead_row += 1;
        }
        Ok((Self::new(a)?, pivots))
    }

    /// Exact determinant over `Q` via Gaussian elimination.
    pub fn determinant(&self) -> Result<Rational, String> {
        if self.rows != self.cols {
            return Err("행렬식은 정사각 행렬에서만 계산됩니다".to_string());
        }
        let n = self.rows;
        let mut a = self.data.clone();
        let mut det = Rational::ONE;

        for col in 0..n {
            let Some(piv_r) = (col..n).find(|&r| !a[r][col].is_zero()) else {
                return Ok(Rational::ZERO);
            };
            if piv_r != col {
                a.swap(col, piv_r);
                det = det.checked_neg()?;
            }
            let piv = a[col][col];
            det = det.checked_mul(piv)?;
            for r in (col + 1)..n {
                if a[r][col].is_zero() {
                    continue;
                }
                let factor = a[r][col].checked_div(piv)?;
                let piv_row = a[col].clone();
                for (dst, &pv) in a[r].iter_mut().zip(piv_row.iter()).skip(col) {
                    let sub = factor.checked_mul(pv)?;
                    *dst = dst.checked_sub(sub)?;
                }
            }
        }
        Ok(det)
    }

    /// Exact nullspace basis vectors satisfying `A * v == 0`.
    pub fn nullspace(&self) -> Result<Vec<Vec<Rational>>, String> {
        let (rref_mat, pivots) = self.rref()?;
        let mut basis = Vec::new();
        for free_col in 0..self.cols {
            if pivots.contains(&free_col) {
                continue;
            }
            let mut v = vec![Rational::ZERO; self.cols];
            v[free_col] = Rational::ONE;
            for (row_idx, &piv_col) in pivots.iter().enumerate() {
                v[piv_col] = rref_mat.data[row_idx][free_col].checked_neg()?;
            }
            basis.push(v);
        }
        Ok(basis)
    }

    /// Exact characteristic polynomial `det(x*I - A)` for 1x1..4x4 matrices via Faddeev-LeVerrier.
    pub fn characteristic_poly(&self) -> Result<Poly, String> {
        if self.rows != self.cols {
            return Err("특성다항식은 정사각 행렬에서만 정의됩니다".to_string());
        }
        let n = self.rows;
        if n > 4 {
            return Err("특성다항식은 최대 4x4 행렬까지 지원합니다".to_string());
        }
        let mut coeffs = vec![Rational::ZERO; n + 1];
        coeffs[n] = Rational::ONE;

        let mut m_k = self.clone();
        for k in 1..=n {
            let tr = m_k.trace()?;
            let c_next = tr.checked_neg()?.checked_div(Rational::from_int(k as i128))?;
            coeffs[n - k] = c_next;
            if k < n {
                let shifted = m_k.add_scaled_identity(c_next)?;
                m_k = self.mul(&shifted)?;
            }
        }
        Ok(Poly::from_coeffs(coeffs))
    }
}

/// Complete exact rational linear algebra report.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LinAlgResult {
    pub rows: usize,
    pub cols: usize,
    pub rank: usize,
    pub determinant: Option<Rational>,
    pub nullspace: Vec<Vec<Rational>>,
    pub char_poly: Option<String>,
    pub summary: String,
}

/// Parse rational matrix text such as `[[1/2, 1], [0, 2]]`.
pub fn parse_rat_matrix(raw: &str) -> Result<RatMatrix, String> {
    let trimmed = raw.trim();
    let inner = trimmed
        .strip_prefix('[')
        .and_then(|s| s.strip_suffix(']'))
        .ok_or_else(|| format!("유리수 행렬은 [[...],[...]] 형식이어야 합니다: '{trimmed}'"))?
        .trim();

    let mut rows = Vec::new();
    let mut depth = 0usize;
    let mut start: Option<usize> = None;
    for (idx, ch) in inner.char_indices() {
        match ch {
            '[' => {
                if depth == 0 {
                    start = Some(idx + 1);
                }
                depth += 1;
            }
            ']' => {
                depth = depth.saturating_sub(1);
                if depth == 0 {
                    if let Some(s) = start.take() {
                        let row_str = inner[s..idx].trim();
                        let mut vals = Vec::new();
                        for tok in row_str
                            .split(|c: char| c == ',' || c.is_whitespace())
                            .filter(|t| !t.is_empty())
                        {
                            vals.push(parse_rational(tok)?);
                        }
                        rows.push(vals);
                    }
                }
            }
            _ => {}
        }
    }
    RatMatrix::new(rows)
}

/// Compute exact rank, determinant, nullspace basis, and 1x1–4x4 characteristic polynomial.
pub fn analyze_linalg(mat: &RatMatrix) -> Result<LinAlgResult, String> {
    let (_, pivots) = mat.rref()?;
    let rank = pivots.len();
    let nullspace = mat.nullspace()?;
    let determinant = if mat.rows == mat.cols {
        Some(mat.determinant()?)
    } else {
        None
    };
    let char_poly = if mat.rows == mat.cols && mat.rows <= 4 {
        Some(mat.characteristic_poly()?.to_string())
    } else {
        None
    };

    let ns_str: Vec<String> = nullspace
        .iter()
        .map(|v| {
            let items: Vec<String> = v.iter().map(|r| r.to_string()).collect();
            format!("[{}]", items.join(", "))
        })
        .collect();

    let mut parts = vec![format!("rank={rank}")];
    if let Some(d) = determinant {
        parts.push(format!("det={d}"));
    }
    parts.push(format!("nullspace=[{}]", ns_str.join(", ")));
    if let Some(cp) = &char_poly {
        parts.push(format!("charpoly={cp}"));
    }

    Ok(LinAlgResult {
        rows: mat.rows,
        cols: mat.cols,
        rank,
        determinant,
        nullspace,
        char_poly,
        summary: parts.join(" | "),
    })
}

// ============================================================================
// 3. Exact Multivariate Polynomials Q[x, y, z] & Bounded Buchberger Groebner Basis
// ============================================================================

/// Monomial exponent tuple `(e_x, e_y, e_z)` ordered by Graded Lexicographic order (`GrLex`).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct Monom(pub [u8; 3]);

impl Monom {
    pub const ONE: Self = Self([0, 0, 0]);

    #[inline]
    pub const fn total_degree(self) -> u16 {
        (self.0[0] as u16) + (self.0[1] as u16) + (self.0[2] as u16)
    }

    pub fn checked_mul(self, rhs: Self) -> Result<Self, String> {
        let mut out = [0u8; 3];
        for (slot, (&a, &b)) in out.iter_mut().zip(self.0.iter().zip(rhs.0.iter())) {
            *slot = a
                .checked_add(b)
                .ok_or_else(|| "다변수 단항식 차수 오버플로우".to_string())?;
        }
        Ok(Self(out))
    }

    #[inline]
    pub fn divisible_by(self, divisor: Self) -> bool {
        self.0[0] >= divisor.0[0] && self.0[1] >= divisor.0[1] && self.0[2] >= divisor.0[2]
    }

    #[inline]
    pub fn div_exact(self, divisor: Self) -> Option<Self> {
        if !self.divisible_by(divisor) {
            return None;
        }
        Some(Self([
            self.0[0] - divisor.0[0],
            self.0[1] - divisor.0[1],
            self.0[2] - divisor.0[2],
        ]))
    }

    #[inline]
    pub fn lcm(self, rhs: Self) -> Self {
        Self([
            self.0[0].max(rhs.0[0]),
            self.0[1].max(rhs.0[1]),
            self.0[2].max(rhs.0[2]),
        ])
    }

    #[inline]
    pub fn is_coprime(self, rhs: Self) -> bool {
        self.0[0].min(rhs.0[0]) == 0
            && self.0[1].min(rhs.0[1]) == 0
            && self.0[2].min(rhs.0[2]) == 0
    }
}

impl Ord for Monom {
    fn cmp(&self, other: &Self) -> Ordering {
        self.total_degree()
            .cmp(&other.total_degree())
            .then_with(|| self.0.cmp(&other.0))
    }
}

impl PartialOrd for Monom {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

/// Exact multivariate polynomial in `Q[x, y, z]`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct MultiPoly {
    pub terms: BTreeMap<Monom, Rational>,
}

impl MultiPoly {
    pub fn zero() -> Self {
        Self {
            terms: BTreeMap::new(),
        }
    }

    pub fn from_const(c: Rational) -> Self {
        let mut p = Self::zero();
        if !c.is_zero() {
            p.terms.insert(Monom::ONE, c);
        }
        p
    }

    pub fn var(idx: usize) -> Self {
        let mut e = [0u8; 3];
        e[idx] = 1;
        let mut p = Self::zero();
        p.terms.insert(Monom(e), Rational::ONE);
        p
    }

    pub fn is_zero(&self) -> bool {
        self.terms.is_empty()
    }

    pub fn leading_term(&self) -> Option<(Monom, Rational)> {
        self.terms.iter().next_back().map(|(&m, &c)| (m, c))
    }

    pub fn add(&self, rhs: &Self) -> Result<Self, String> {
        let mut out = self.terms.clone();
        for (&m, &c) in &rhs.terms {
            let next = match out.get(&m) {
                Some(&cur) => cur.checked_add(c)?,
                None => c,
            };
            if next.is_zero() {
                out.remove(&m);
            } else {
                out.insert(m, next);
            }
        }
        Ok(Self { terms: out })
    }

    pub fn neg(&self) -> Self {
        let terms = self
            .terms
            .iter()
            .map(|(&m, &c)| {
                (
                    m,
                    Rational {
                        num: c.num.saturating_neg(),
                        den: c.den,
                    },
                )
            })
            .collect();
        Self { terms }
    }

    pub fn sub(&self, rhs: &Self) -> Result<Self, String> {
        self.add(&rhs.neg())
    }

    pub fn mul_term(&self, monom: Monom, coeff: Rational) -> Result<Self, String> {
        if coeff.is_zero() || self.is_zero() {
            return Ok(Self::zero());
        }
        let mut out = BTreeMap::new();
        for (&m, &c) in &self.terms {
            let nm = m.checked_mul(monom)?;
            let nc = c.checked_mul(coeff)?;
            if !nc.is_zero() {
                out.insert(nm, nc);
            }
        }
        Ok(Self { terms: out })
    }

    pub fn mul(&self, rhs: &Self) -> Result<Self, String> {
        let mut acc = Self::zero();
        for (&m, &c) in &self.terms {
            let part = rhs.mul_term(m, c)?;
            acc = acc.add(&part)?;
        }
        Ok(acc)
    }

    pub fn pow(&self, exp: u32) -> Result<Self, String> {
        if exp > 12 {
            return Err("다변수 다항식 지수 상한(12) 초과".to_string());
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

    pub fn monic(&self) -> Result<Self, String> {
        let Some((_, lc)) = self.leading_term() else {
            return Ok(Self::zero());
        };
        let inv = Rational::ONE.checked_div(lc)?;
        self.mul_term(Monom::ONE, inv)
    }

    /// Exact multivariate division returning the normal-form remainder modulo `basis`.
    pub fn reduce_modulo(&self, basis: &[Self]) -> Result<Self, String> {
        let mut p = self.clone();
        let mut rem = Self::zero();

        for _step in 0..512 {
            let Some((lm_p, lc_p)) = p.leading_term() else {
                break;
            };
            let mut reduced = false;
            for g in basis {
                let Some((lm_g, lc_g)) = g.leading_term() else {
                    continue;
                };
                if let Some(q_monom) = lm_p.div_exact(lm_g) {
                    let q_coeff = lc_p.checked_div(lc_g)?;
                    let subtrahend = g.mul_term(q_monom, q_coeff)?;
                    p = p.sub(&subtrahend)?;
                    reduced = true;
                    break;
                }
            }
            if !reduced {
                p.terms.remove(&lm_p);
                let next = match rem.terms.get(&lm_p) {
                    Some(&cur) => cur.checked_add(lc_p)?,
                    None => lc_p,
                };
                if next.is_zero() {
                    rem.terms.remove(&lm_p);
                } else {
                    rem.terms.insert(lm_p, next);
                }
            }
        }
        Ok(rem)
    }
}

impl fmt::Display for MultiPoly {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        if self.terms.is_empty() {
            return f.write_str("0");
        }
        const VARS: [&str; 3] = ["x", "y", "z"];
        let mut first = true;
        for (&m, &c) in self.terms.iter().rev() {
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
            let is_const = m == Monom::ONE;
            let mut var_parts = Vec::new();
            for (idx, &e) in m.0.iter().enumerate() {
                if e == 1 {
                    var_parts.push(VARS[idx].to_string());
                } else if e > 1 {
                    var_parts.push(format!("{}^{e}", VARS[idx]));
                }
            }
            if is_const {
                write!(f, "{abs_c}")?;
            } else if abs_c == Rational::ONE {
                f.write_str(&var_parts.join("*"))?;
            } else {
                write!(f, "{abs_c}*{}", var_parts.join("*"))?;
            }
        }
        Ok(())
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum MpTok {
    Int(i128),
    Var(usize),
    Plus,
    Minus,
    Star,
    Slash,
    Caret,
    LParen,
    RParen,
}

fn tokenize_mp(src: &str) -> Result<Vec<MpTok>, String> {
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
                .map_err(|_| format!("다변수 정수 파싱 오류: '{}'", &src[start..i]))?;
            toks.push(MpTok::Int(n));
            continue;
        }
        let tok = match b {
            b'x' | b'X' => MpTok::Var(0),
            b'y' | b'Y' => MpTok::Var(1),
            b'z' | b'Z' => MpTok::Var(2),
            b'+' => MpTok::Plus,
            b'-' => MpTok::Minus,
            b'*' => MpTok::Star,
            b'/' => MpTok::Slash,
            b'^' => MpTok::Caret,
            b'(' => MpTok::LParen,
            b')' => MpTok::RParen,
            _ => return Err(format!("지원하지 않는 다변수 다항식 문자: '{}'", b as char)),
        };
        toks.push(tok);
        i += 1;
    }
    Ok(toks)
}

struct MpParser {
    toks: Vec<MpTok>,
    pos: usize,
}

impl MpParser {
    fn peek(&self) -> Option<&MpTok> {
        self.toks.get(self.pos)
    }

    fn parse_expr(&mut self) -> Result<MultiPoly, String> {
        let mut lhs = self.parse_term()?;
        while let Some(tok) = self.peek() {
            match tok {
                MpTok::Plus => {
                    self.pos += 1;
                    let rhs = self.parse_term()?;
                    lhs = lhs.add(&rhs)?;
                }
                MpTok::Minus => {
                    self.pos += 1;
                    let rhs = self.parse_term()?;
                    lhs = lhs.sub(&rhs)?;
                }
                _ => break,
            }
        }
        Ok(lhs)
    }

    fn parse_term(&mut self) -> Result<MultiPoly, String> {
        let mut lhs = self.parse_unary()?;
        while let Some(tok) = self.peek() {
            match tok {
                MpTok::Star => {
                    self.pos += 1;
                    let rhs = self.parse_unary()?;
                    lhs = lhs.mul(&rhs)?;
                }
                MpTok::Slash => {
                    self.pos += 1;
                    let rhs = self.parse_unary()?;
                    if rhs.terms.len() != 1 || !rhs.terms.contains_key(&Monom::ONE) {
                        return Err("다항식 나눗셈 분모는 0이 아닌 상수여야 합니다".to_string());
                    }
                    let c = rhs.terms[&Monom::ONE];
                    let inv = Rational::ONE.checked_div(c)?;
                    lhs = lhs.mul_term(Monom::ONE, inv)?;
                }
                MpTok::Var(_) | MpTok::LParen => {
                    // Implicit multiplication (`2x`, `x(y+1)`).
                    let rhs = self.parse_unary()?;
                    lhs = lhs.mul(&rhs)?;
                }
                _ => break,
            }
        }
        Ok(lhs)
    }

    fn parse_unary(&mut self) -> Result<MultiPoly, String> {
        match self.peek() {
            Some(MpTok::Plus) => {
                self.pos += 1;
                self.parse_unary()
            }
            Some(MpTok::Minus) => {
                self.pos += 1;
                Ok(self.parse_unary()?.neg())
            }
            _ => self.parse_power(),
        }
    }

    fn parse_power(&mut self) -> Result<MultiPoly, String> {
        let base = self.parse_primary()?;
        if matches!(self.peek(), Some(MpTok::Caret)) {
            self.pos += 1;
            let exp = match self.peek() {
                Some(MpTok::Int(n)) if *n >= 0 && *n <= 12 => {
                    let e = *n as u32;
                    self.pos += 1;
                    e
                }
                _ => return Err("지수는 0..=12 정수여야 합니다".to_string()),
            };
            return base.pow(exp);
        }
        Ok(base)
    }

    fn parse_primary(&mut self) -> Result<MultiPoly, String> {
        match self.peek().cloned() {
            Some(MpTok::Int(n)) => {
                self.pos += 1;
                Ok(MultiPoly::from_const(Rational::from_int(n)))
            }
            Some(MpTok::Var(v)) => {
                self.pos += 1;
                Ok(MultiPoly::var(v))
            }
            Some(MpTok::LParen) => {
                self.pos += 1;
                let inner = self.parse_expr()?;
                if !matches!(self.peek(), Some(MpTok::RParen)) {
                    return Err("닫는 괄호 ')'가 누락되었습니다".to_string());
                }
                self.pos += 1;
                Ok(inner)
            }
            other => Err(format!("예상치 못한 다변수 다항식 토큰: {other:?}")),
        }
    }
}

/// Parse a multivariate polynomial in `Q[x, y, z]`.
pub fn parse_multipoly(src: &str) -> Result<MultiPoly, String> {
    let toks = tokenize_mp(src)?;
    if toks.is_empty() {
        return Err("빈 다변수 다항식입니다".to_string());
    }
    let mut parser = MpParser { toks, pos: 0 };
    let poly = parser.parse_expr()?;
    if parser.pos != parser.toks.len() {
        return Err("해석되지 않은 잔여 다변수 토큰이 있습니다".to_string());
    }
    Ok(poly)
}

fn s_polynomial(f: &MultiPoly, g: &MultiPoly) -> Result<MultiPoly, String> {
    let Some((lm_f, lc_f)) = f.leading_term() else {
        return Ok(MultiPoly::zero());
    };
    let Some((lm_g, lc_g)) = g.leading_term() else {
        return Ok(MultiPoly::zero());
    };
    let lcm = lm_f.lcm(lm_g);
    let mf = lcm.div_exact(lm_f).unwrap_or(Monom::ONE);
    let mg = lcm.div_exact(lm_g).unwrap_or(Monom::ONE);
    let p1 = f.mul_term(mf, Rational::ONE.checked_div(lc_f)?)?;
    let p2 = g.mul_term(mg, Rational::ONE.checked_div(lc_g)?)?;
    p1.sub(&p2)
}

/// Reduced Groebner basis + optional ideal membership report.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct GroebnerResult {
    pub basis: Vec<String>,
    pub member_query: Option<String>,
    pub remainder: Option<String>,
    pub in_ideal: Option<bool>,
    pub summary: String,
}

/// Bounded Buchberger algorithm over `Q[x, y, z]` producing a monic reduced Groebner basis.
pub fn compute_groebner_basis(generators: &[MultiPoly]) -> Result<Vec<MultiPoly>, String> {
    let mut basis: Vec<MultiPoly> = Vec::new();
    for g in generators {
        if !g.is_zero() {
            basis.push(g.monic()?);
        }
    }
    if basis.is_empty() {
        return Err("그뢰브너 기저를 계산할 비영(non-zero) 다항식이 필요합니다".to_string());
    }

    let mut pairs: VecDeque<(usize, usize)> = VecDeque::new();
    for i in 0..basis.len() {
        for j in (i + 1)..basis.len() {
            pairs.push_back((i, j));
        }
    }

    const MAX_BASIS: usize = 32;
    const MAX_ITERS: usize = 256;
    let mut iters = 0usize;

    while let Some((i, j)) = pairs.pop_front() {
        if iters >= MAX_ITERS || basis.len() >= MAX_BASIS {
            break;
        }
        iters += 1;

        // Buchberger's first criterion: skip S-pair if leading monomials are coprime.
        if let (Some((lm_i, _)), Some((lm_j, _))) =
            (basis[i].leading_term(), basis[j].leading_term())
        {
            if lm_i.is_coprime(lm_j) {
                continue;
            }
        }

        let sp = s_polynomial(&basis[i], &basis[j])?;
        let rem = sp.reduce_modulo(&basis)?;
        if !rem.is_zero() {
            let new_idx = basis.len();
            basis.push(rem.monic()?);
            for k in 0..new_idx {
                pairs.push_back((k, new_idx));
            }
        }
    }

    // Minimalize: drop any generator whose LT is divisible by another generator's LT.
    let mut minimal: Vec<MultiPoly> = Vec::new();
    for i in 0..basis.len() {
        let Some((lm_i, _)) = basis[i].leading_term() else {
            continue;
        };
        let redundant = basis.iter().enumerate().any(|(j, bj)| {
            if i == j {
                return false;
            }
            let Some((lm_j, _)) = bj.leading_term() else {
                return false;
            };
            lm_i.divisible_by(lm_j) && (lm_i != lm_j || j < i)
        });
        if !redundant {
            minimal.push(basis[i].clone());
        }
    }

    // Auto-reduce each basis element modulo the others to produce the unique reduced basis.
    let mut reduced: Vec<MultiPoly> = Vec::with_capacity(minimal.len());
    for i in 0..minimal.len() {
        let others: Vec<MultiPoly> = minimal
            .iter()
            .enumerate()
            .filter(|&(j, _)| j != i)
            .map(|(_, p)| p.clone())
            .collect();
        let r = minimal[i].reduce_modulo(&others)?.monic()?;
        if !r.is_zero() {
            reduced.push(r);
        }
    }
    reduced.sort_by(|a, b| a.leading_term().map(|t| t.0).cmp(&b.leading_term().map(|t| t.0)));
    Ok(reduced)
}

/// Compute reduced Groebner basis and optionally test whether `query` belongs to the ideal.
pub fn evaluate_groebner(
    generators: &[MultiPoly],
    query: Option<&MultiPoly>,
) -> Result<GroebnerResult, String> {
    let basis = compute_groebner_basis(generators)?;
    let basis_strs: Vec<String> = basis.iter().map(|p| p.to_string()).collect();

    if let Some(q) = query {
        let rem = q.reduce_modulo(&basis)?;
        let in_ideal = rem.is_zero();
        let rem_str = rem.to_string();
        let summary = if in_ideal {
            format!(
                "아이디얼 소속 확인 (rem == 0) | G = [{}]",
                basis_strs.join(", ")
            )
        } else {
            format!(
                "아이디얼 비소속 (rem = {rem_str} != 0, PPL1 기각) | G = [{}]",
                basis_strs.join(", ")
            )
        };
        Ok(GroebnerResult {
            basis: basis_strs,
            member_query: Some(q.to_string()),
            remainder: Some(rem_str),
            in_ideal: Some(in_ideal),
            summary,
        })
    } else {
        let summary = format!("축약 그뢰브너 기저 G = [{}]", basis_strs.join(", "));
        Ok(GroebnerResult {
            basis: basis_strs,
            member_query: None,
            remainder: None,
            in_ideal: None,
            summary,
        })
    }
}

// ============================================================================
// 4. Unified Parser & `AdvancedMathPort` (`SensoryMotorPort` implementation)
// ============================================================================

/// Parsed query accepted by [`AdvancedMathPort`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AdvancedMathQuery {
    Snf(IntMatrix),
    Homology { d_k: IntMatrix, d_k_plus_1: IntMatrix, label: String },
    LinAlg(RatMatrix),
    Groebner { generators: Vec<MultiPoly>, member: Option<MultiPoly> },
}

/// Structured output returned by [`solve_advanced_math_str`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AdvancedMathOutcome {
    pub accepted: bool,
    pub category: String,
    pub answer: String,
    pub pam_q8: i32,
    pub ppl1_q8: i32,
}

fn preset_homology_matrices(name: &str) -> Option<(IntMatrix, IntMatrix, &'static str)> {
    match name.to_ascii_lowercase().as_str() {
        "torus" | "t2" | "원환면" => Some((
            IntMatrix::new(vec![vec![0, 0]]).ok()?,
            IntMatrix::new(vec![vec![0], vec![0]]).ok()?,
            "Torus T^2 H_1",
        )),
        "sphere" | "s2" | "구" => Some((
            IntMatrix::new(vec![vec![1, -1], vec![-1, 1]]).ok()?,
            IntMatrix::new(vec![vec![1], vec![1]]).ok()?,
            "Sphere S^2 H_1",
        )),
        "klein" | "클라인병" => Some((
            IntMatrix::new(vec![vec![0, 0]]).ok()?,
            IntMatrix::new(vec![vec![0], vec![2]]).ok()?,
            "Klein Bottle H_1",
        )),
        "rp2" | "사영평면" => Some((
            IntMatrix::new(vec![vec![0]]).ok()?,
            IntMatrix::new(vec![vec![2]]).ok()?,
            "Real Projective Plane RP^2 H_1",
        )),
        _ => None,
    }
}

fn extract_bracket_matrix_after<'a>(src: &'a str, key: &str) -> Option<&'a str> {
    let pos = src.find(key)?;
    let tail = src[pos + key.len()..].trim_start();
    let start = tail.find('[')?;
    let bytes = tail.as_bytes();
    let mut depth = 0usize;
    for (idx, &b) in bytes.iter().enumerate().skip(start) {
        if b == b'[' {
            depth += 1;
        } else if b == b']' {
            depth = depth.saturating_sub(1);
            if depth == 0 {
                return Some(&tail[start..=idx]);
            }
        }
    }
    None
}

/// Parse `HOMOLOGY:`, `SNF:`, `LINALG:`, or `GROEBNER:` queries.
pub fn parse_advanced_math_query(raw: &str) -> Result<AdvancedMathQuery, String> {
    let trimmed = raw.trim();
    if let Some(rest) = trimmed
        .strip_prefix("SNF:")
        .or_else(|| trimmed.strip_prefix("snf:"))
    {
        return Ok(AdvancedMathQuery::Snf(parse_int_matrix(rest.trim())?));
    }

    if let Some(rest) = trimmed
        .strip_prefix("HOMOLOGY:")
        .or_else(|| trimmed.strip_prefix("homology:"))
    {
        let r = rest.trim();
        if let Some((d1, d2, label)) = preset_homology_matrices(r) {
            return Ok(AdvancedMathQuery::Homology {
                d_k: d1,
                d_k_plus_1: d2,
                label: label.to_string(),
            });
        }
        let d1_str = extract_bracket_matrix_after(r, "d1=")
            .or_else(|| extract_bracket_matrix_after(r, "dk="))
            .ok_or_else(|| {
                "HOMOLOGY 형식: HOMOLOGY: torus|sphere|klein|rp2 또는 HOMOLOGY: d1=[[...]] d2=[[...]]".to_string()
            })?;
        let d2_str = extract_bracket_matrix_after(r, "d2=")
            .or_else(|| extract_bracket_matrix_after(r, "dk1="))
            .ok_or_else(|| "HOMOLOGY: d2=[[...]] 행렬이 필요합니다".to_string())?;
        return Ok(AdvancedMathQuery::Homology {
            d_k: parse_int_matrix(d1_str)?,
            d_k_plus_1: parse_int_matrix(d2_str)?,
            label: "Custom Chain Complex".to_string(),
        });
    }

    if let Some(rest) = trimmed
        .strip_prefix("LINALG:")
        .or_else(|| trimmed.strip_prefix("linalg:"))
    {
        let r = rest.trim();
        let mat_slice = r
            .find('[')
            .map(|idx| &r[idx..])
            .ok_or_else(|| "LINALG: [[...],[...]] 행렬이 필요합니다".to_string())?;
        return Ok(AdvancedMathQuery::LinAlg(parse_rat_matrix(mat_slice)?));
    }

    if let Some(rest) = trimmed
        .strip_prefix("GROEBNER:")
        .or_else(|| trimmed.strip_prefix("groebner:"))
    {
        let r = rest.trim();
        if let Some(after_ideal) = r.strip_prefix("ideal(").or_else(|| r.strip_prefix("IDEAL(")) {
            let close_ideal = after_ideal
                .find(')')
                .ok_or_else(|| "ideal(...) 닫는 괄호가 필요합니다".to_string())?;
            let gen_part = &after_ideal[..close_ideal];
            let tail = after_ideal[close_ideal + 1..].trim();
            let mut gens = Vec::new();
            for item in gen_part.split(',').filter(|s| !s.trim().is_empty()) {
                gens.push(parse_multipoly(item)?);
            }
            let member = if let Some(after_m) = tail
                .strip_prefix("member(")
                .or_else(|| tail.strip_prefix("MEMBER("))
            {
                let close_m = after_m
                    .rfind(')')
                    .ok_or_else(|| "member(...) 닫는 괄호가 필요합니다".to_string())?;
                Some(parse_multipoly(&after_m[..close_m])?)
            } else {
                None
            };
            return Ok(AdvancedMathQuery::Groebner {
                generators: gens,
                member,
            });
        }
        let mut gens = Vec::new();
        for item in r.split(',').filter(|s| !s.trim().is_empty()) {
            gens.push(parse_multipoly(item)?);
        }
        return Ok(AdvancedMathQuery::Groebner {
            generators: gens,
            member: None,
        });
    }

    Err("지원 형식: HOMOLOGY: ... | SNF: ... | LINALG: ... | GROEBNER: ...".to_string())
}

/// Evaluate an advanced math specification and return a verified or `PPL1`-rejected outcome.
pub fn solve_advanced_math_str(input: &str) -> Result<AdvancedMathOutcome, String> {
    let query = parse_advanced_math_query(input)?;
    match query {
        AdvancedMathQuery::Snf(mat) => {
            let res = smith_normal_form(&mat)?;
            Ok(AdvancedMathOutcome {
                accepted: true,
                category: "SNF".to_string(),
                answer: format!(
                    "SNF 불변인자={:?} | rank={} | nullity={} | torsion={:?}",
                    res.invariant_factors, res.rank, res.nullity, res.torsion_factors
                ),
                pam_q8: 256,
                ppl1_q8: 0,
            })
        }
        AdvancedMathQuery::Homology {
            d_k,
            d_k_plus_1,
            label,
        } => match compute_homology(&d_k, &d_k_plus_1) {
            Ok(res) => Ok(AdvancedMathOutcome {
                accepted: true,
                category: "HOMOLOGY".to_string(),
                answer: format!("[{label}] {}", res.summary),
                pam_q8: 256,
                ppl1_q8: 0,
            }),
            Err(err) => Ok(AdvancedMathOutcome {
                accepted: false,
                category: "HOMOLOGY".to_string(),
                answer: err,
                pam_q8: 0,
                ppl1_q8: 256,
            }),
        },
        AdvancedMathQuery::LinAlg(mat) => {
            let res = analyze_linalg(&mat)?;
            Ok(AdvancedMathOutcome {
                accepted: true,
                category: "LINALG".to_string(),
                answer: res.summary,
                pam_q8: 256,
                ppl1_q8: 0,
            })
        }
        AdvancedMathQuery::Groebner { generators, member } => {
            let res = evaluate_groebner(&generators, member.as_ref())?;
            let accepted = res.in_ideal.unwrap_or(true);
            Ok(AdvancedMathOutcome {
                accepted,
                category: "GROEBNER".to_string(),
                answer: res.summary,
                pam_q8: if accepted { 256 } else { 0 },
                ppl1_q8: if accepted { 0 } else { 256 },
            })
        }
    }
}

/// [`SensoryMotorPort`] wrapper exposing PhD-level exact algebraic topology, linear algebra,
/// and Groebner basis verification to `GearCortex`.
#[derive(Debug, Clone, Default)]
pub struct AdvancedMathPort {
    pub queue: VecDeque<String>,
    pub checks_passed: u64,
    pub checks_rejected: u64,
}

impl AdvancedMathPort {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn enqueue(&mut self, query: impl Into<String>) {
        self.queue.push_back(query.into());
    }
}

impl SensoryMotorPort for AdvancedMathPort {
    fn port_name(&self) -> &str {
        "advanced-math-port"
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
        match solve_advanced_math_str(raw) {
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
                        torus_hint: Some(crate::gear::MultiEpgTorus::encode_coord(
                            coord,
                            Gear16::ONE,
                        )),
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
