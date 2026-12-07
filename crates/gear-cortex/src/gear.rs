//! Pure-integer Gear16 fixed-point arithmetic and Ch24-bounded 12-prime Multi-EPG torus algebra.
//!
//! v0.3 expands the prime covering space to 12 mutually coprime rings:
//! `PRIMES = [7, 11, 13, 17, 19, 23, 29, 31, 37, 41, 43, 47]` (`TORUS_DIM = 318` bins,
//! LCM = `20,496,326,086,283,047` ~ `2.05e16`) while preserving full `#[serde(default)]`
//! backwards compatibility with v0.1 (6-prime / 90-bin) and v0.2 (8-prime / 150-bin) snapshots.
//!
//! Includes invertible circular phase binding (`bind_role_filler` / `unbind_role_filler`),
//! depth-indexed coprime ring automorphisms (`permute_depth` / `unpermute_depth`), and
//! lossless recursive syntax/expression tree encoding for `(Subject, Verb, Object)` and
//! `(Op, Left, Right)` structures.
//!
//! Zero floating-point types or operations exist in this module.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fmt;

/// Number of mutually coprime rings in the Multi-EPG covering space (v0.3: 12 primes).
pub const NUM_PRIMES: usize = 12;

/// Twelve mutually coprime ring moduli forming the hyper-dimensional covering-space torus.
/// LCM = 7*11*13*17*19*23*29*31*37*41*43*47 = 20,496,326,086,283,047 (~2.05 x 10^16).
pub const PRIMES: [usize; NUM_PRIMES] = [7, 11, 13, 17, 19, 23, 29, 31, 37, 41, 43, 47];

/// Starting bin offset of each prime ring inside the flat 318-bin Multi-EPG torus.
pub const RING_OFFSETS: [usize; NUM_PRIMES] = [0, 7, 18, 31, 48, 67, 90, 119, 150, 187, 228, 271];

/// Total bins across all 12 prime rings (`7+11+13+17+19+23+29+31+37+41+43+47 = 318`).
pub const TORUS_DIM: usize = 318;

/// Largest prime modulus (used for stack-allocated cyclic rotation scratch buffers).
const MAX_PRIME: usize = 47;

/// Q8.8 fixed-point unit (`1.0 == 256`).
pub const GEAR_SCALE: i32 = 256;
/// Shift amount corresponding to `GEAR_SCALE = 1 << 8`.
pub const GEAR_SHIFT: u32 = 8;

/// Ch24 per-bin absolute amplitude ceiling (`1024 == 4.0` in Q8.8).
pub const CH24_CELL_MAX: i16 = 1024;
/// Ch24 per-ring squared L2 energy ceiling (`1024^2 = 1,048,576`).
pub const CH24_RING_ENERGY_CAP: i64 = 1_048_576;
/// Ch24 global APL-like L1 activity cap across all 318 bins.
pub const CH24_TORUS_L1_CAP: i64 = 81_920;

/// 16-bit Q8.8 signed fixed-point lattice value (`raw / 256`).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(transparent)]
pub struct Gear16(pub i16);

impl Gear16 {
    pub const ZERO: Self = Self(0);
    pub const ONE: Self = Self(256);
    pub const HALF: Self = Self(128);
    pub const QUARTER: Self = Self(64);
    pub const NEG_ONE: Self = Self(-256);
    pub const MAX: Self = Self(i16::MAX);
    pub const MIN: Self = Self(i16::MIN);

    #[inline]
    pub const fn from_raw(raw: i16) -> Self {
        Self(raw)
    }

    #[inline]
    pub fn from_int(n: i32) -> Self {
        let scaled = (n as i64).saturating_mul(GEAR_SCALE as i64);
        Self(clamp_i64_to_i16(scaled))
    }

    #[inline]
    pub fn from_ratio(num: i64, den: i64) -> Self {
        if den == 0 {
            return Self::ZERO;
        }
        let scaled = num.saturating_mul(GEAR_SCALE as i64) / den;
        Self(clamp_i64_to_i16(scaled))
    }

    #[inline]
    pub const fn raw(self) -> i16 {
        self.0
    }

    #[inline]
    pub fn sat_add(self, rhs: Self) -> Self {
        Self(self.0.saturating_add(rhs.0))
    }

    #[inline]
    pub fn sat_sub(self, rhs: Self) -> Self {
        Self(self.0.saturating_sub(rhs.0))
    }

    #[inline]
    pub fn sat_mul(self, rhs: Self) -> Self {
        let prod = (self.0 as i64) * (rhs.0 as i64);
        let q = prod / (GEAR_SCALE as i64);
        Self(clamp_i64_to_i16(q))
    }

    #[inline]
    pub fn scale_ratio(self, num: i64, den: i64) -> Self {
        if den == 0 {
            return Self::ZERO;
        }
        let v = (self.0 as i64).saturating_mul(num) / den;
        Self(clamp_i64_to_i16(v))
    }

    #[inline]
    pub fn abs(self) -> Self {
        Self(self.0.saturating_abs())
    }

    #[inline]
    pub fn clamp(self, min: Self, max: Self) -> Self {
        Self(self.0.clamp(min.0, max.0))
    }

    pub fn format_decimal(self) -> String {
        format_q8(self.0 as i32)
    }
}

impl fmt::Display for Gear16 {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.format_decimal())
    }
}

/// Format any Q8.8 integer (`raw / 256`) as a decimal string (`"-1.25"`, `"0.50"`) with zero floats.
pub fn format_q8(raw: i32) -> String {
    let neg = raw < 0;
    let abs_raw = (raw as i64).abs();
    let whole = abs_raw >> GEAR_SHIFT;
    let frac = ((abs_raw & 0xFF) * 100 + 128) >> GEAR_SHIFT;
    let (whole, frac) = if frac >= 100 {
        (whole + 1, 0)
    } else {
        (whole, frac)
    };
    if neg && (whole > 0 || frac > 0) {
        format!("-{whole}.{frac:02}")
    } else {
        format!("{whole}.{frac:02}")
    }
}

#[inline]
pub fn clamp_i64_to_i16(v: i64) -> i16 {
    v.clamp(i16::MIN as i64, i16::MAX as i64) as i16
}

/// Exact integer floor square root via Newton-Raphson iteration (zero floats).
pub fn isqrt_u128(n: u128) -> u128 {
    if n < 2 {
        return n;
    }
    let mut x0 = 1u128 << ((128 - n.leading_zeros()).div_ceil(2));
    loop {
        let x1 = (x0 + n / x0) >> 1;
        if x1 >= x0 {
            return x0;
        }
        x0 = x1;
    }
}

/// Pure-integer approximation of `log2(x)` scaled by 256 (Q8.8) for `x >= 1`.
pub fn ilog2_q8(x: u64) -> i32 {
    if x <= 1 {
        return 0;
    }
    let msb = 63 - x.leading_zeros();
    let base = 1u64 << msb;
    let rem = x - base;
    let frac = ((rem as u128) * 256 / (base as u128)) as i32;
    (msb as i32) * 256 + frac
}

/// Deterministic 64-bit FNV-1a hash for symbols, words, and states.
pub fn fnv1a_64(bytes: &[u8]) -> u64 {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for &b in bytes {
        h ^= b as u64;
        h = h.wrapping_mul(0x0000_0100_0000_01b3);
    }
    h
}

/// Deterministic integer PRNG (`SplitMix64`) used for babbling and mental rollout exploration.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct SplitMix64 {
    pub state: u64,
}

impl Default for SplitMix64 {
    fn default() -> Self {
        Self::new(0x6e65_7572_6f67_6561)
    }
}

impl SplitMix64 {
    pub const fn new(seed: u64) -> Self {
        let s = if seed == 0 {
            0x9e37_79b9_7f4a_7c15
        } else {
            seed
        };
        Self { state: s }
    }

    pub fn next_u64(&mut self) -> u64 {
        self.state = self.state.wrapping_add(0x9e37_79b9_7f4a_7c15);
        let mut z = self.state;
        z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
        z ^ (z >> 31)
    }

    pub fn next_usize(&mut self, upper_exclusive: usize) -> usize {
        if upper_exclusive <= 1 {
            return 0;
        }
        (self.next_u64() as usize) % upper_exclusive
    }
}

/// Backwards-compatible serde codec for `[u8; 12]` (accepts v0.1 6-elem & v0.2 8-elem arrays).
pub mod serde_phases12 {
    use super::{NUM_PRIMES, PRIMES};
    use serde::{Deserialize, Deserializer, Serialize, Serializer};

    pub fn serialize<S>(phases: &[u8; NUM_PRIMES], serializer: S) -> Result<S::Ok, S::Error>
    where
        S: Serializer,
    {
        phases.as_slice().serialize(serializer)
    }

    pub fn deserialize<'de, D>(deserializer: D) -> Result<[u8; NUM_PRIMES], D::Error>
    where
        D: Deserializer<'de>,
    {
        let vec = Vec::<u8>::deserialize(deserializer)?;
        let mut arr = [0u8; NUM_PRIMES];
        for (i, slot) in arr.iter_mut().enumerate() {
            if let Some(&v) = vec.get(i) {
                *slot = (v as usize % PRIMES[i]) as u8;
            }
        }
        Ok(arr)
    }
}

/// Backwards-compatible serde codec for `[i16; 12]` phase deltas (accepts v0.1 6-elem & v0.2 8-elem).
pub mod serde_delta12 {
    use super::NUM_PRIMES;
    use serde::{Deserialize, Deserializer, Serialize, Serializer};

    pub fn serialize<S>(delta: &[i16; NUM_PRIMES], serializer: S) -> Result<S::Ok, S::Error>
    where
        S: Serializer,
    {
        delta.as_slice().serialize(serializer)
    }

    pub fn deserialize<'de, D>(deserializer: D) -> Result<[i16; NUM_PRIMES], D::Error>
    where
        D: Deserializer<'de>,
    {
        let vec = Vec::<i16>::deserialize(deserializer)?;
        let mut arr = [0i16; NUM_PRIMES];
        let n = vec.len().min(NUM_PRIMES);
        arr[..n].copy_from_slice(&vec[..n]);
        Ok(arr)
    }
}

/// Exact coordinate on the 12-prime covering torus
/// `Z_7 x Z_11 x Z_13 x Z_17 x Z_19 x Z_23 x Z_29 x Z_31 x Z_37 x Z_41 x Z_43 x Z_47`.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(default)]
pub struct TorusCoord {
    #[serde(with = "serde_phases12")]
    pub phases: [u8; NUM_PRIMES],
}

impl TorusCoord {
    /// Construct from explicit phases, normalizing each modulo its prime ring.
    pub fn new(raw: [i64; NUM_PRIMES]) -> Self {
        let mut phases = [0u8; NUM_PRIMES];
        for (i, &p) in PRIMES.iter().enumerate() {
            phases[i] = raw[i].rem_euclid(p as i64) as u8;
        }
        Self { phases }
    }

    /// Map an arbitrary 64-bit symbol/token hash onto all 12 prime rings.
    pub fn from_hash(h: u64) -> Self {
        let mut phases = [0u8; NUM_PRIMES];
        let mut mix = h;
        for (i, &p) in PRIMES.iter().enumerate() {
            mix = mix.wrapping_mul(0x9e37_79b9_7f4a_7c15).rotate_left(13) ^ (i as u64 + 1);
            phases[i] = (mix % (p as u64)) as u8;
        }
        Self { phases }
    }

    /// Map a UTF-8 symbol string deterministically onto all 12 prime rings.
    pub fn from_symbol(sym: &str) -> Self {
        Self::from_hash(fnv1a_64(sym.as_bytes()))
    }

    /// Algebraic Chinese Remainder embedding of a signed integer onto the 12-prime covering torus.
    pub fn from_integer(n: i64) -> Self {
        let mut phases = [0u8; NUM_PRIMES];
        for (i, &p) in PRIMES.iter().enumerate() {
            phases[i] = n.rem_euclid(p as i64) as u8;
        }
        Self { phases }
    }

    /// Exact invertible modular phase rotation on all 12 rings.
    pub fn rotate(self, delta: [i16; NUM_PRIMES]) -> Self {
        let mut phases = [0u8; NUM_PRIMES];
        for (i, &p) in PRIMES.iter().enumerate() {
            let p_i64 = p as i64;
            let shifted = (self.phases[i] as i64 + delta[i] as i64).rem_euclid(p_i64);
            phases[i] = shifted as u8;
        }
        Self { phases }
    }

    /// Invertible phase binding (`role + filler mod p_k`) across all 12 prime rings.
    #[inline]
    pub fn bind(self, filler: Self) -> Self {
        bind_role_filler(self, filler)
    }

    /// Exact inverse phase unbinding (`bound - role mod p_k`) across all 12 prime rings.
    #[inline]
    pub fn unbind(self, role: Self) -> Self {
        unbind_role_filler(self, role)
    }

    /// Non-commutative invertible depth automorphism (`x -> 2^depth * x mod p_k`).
    /// Since every prime in [`PRIMES`] is odd, multiplication by `2` is an exact bijection
    /// with inverse `(p_k + 1) / 2`.
    pub fn permute_depth(self, depth: u8) -> Self {
        if depth == 0 {
            return self;
        }
        let mut phases = self.phases;
        for _ in 0..depth {
            for (i, &p) in PRIMES.iter().enumerate() {
                phases[i] = (((phases[i] as usize) * 2) % p) as u8;
            }
        }
        Self { phases }
    }

    /// Exact inverse of [`Self::permute_depth`]: multiplies by `((p_k + 1) / 2)^depth mod p_k`.
    pub fn unpermute_depth(self, depth: u8) -> Self {
        if depth == 0 {
            return self;
        }
        let mut phases = self.phases;
        for _ in 0..depth {
            for (i, &p) in PRIMES.iter().enumerate() {
                let inv2 = p.div_ceil(2);
                phases[i] = (((phases[i] as usize) * inv2) % p) as u8;
            }
        }
        Self { phases }
    }

    /// Shortest signed circular displacement `(target - self)` on each prime ring.
    pub fn diff(self, target: Self) -> [i16; NUM_PRIMES] {
        let mut out = [0i16; NUM_PRIMES];
        for (i, &p) in PRIMES.iter().enumerate() {
            let p_i = p as i16;
            let half = p_i / 2;
            let mut d = (target.phases[i] as i16 - self.phases[i] as i16).rem_euclid(p_i);
            if d > half {
                d -= p_i;
            }
            out[i] = d;
        }
        out
    }

    /// Sum of shortest circular arc distances across all 12 prime rings.
    pub fn circular_distance(self, other: Self) -> u32 {
        let d = self.diff(other);
        d.iter().map(|&v| v.unsigned_abs() as u32).sum()
    }
}

/// Lossless circular phase binding of a Role coordinate and a Filler coordinate on the 12-prime torus:
/// `bound[k] = (role[k] + filler[k]) mod p_k`.
pub fn bind_role_filler(role_coord: TorusCoord, filler_coord: TorusCoord) -> TorusCoord {
    let mut phases = [0u8; NUM_PRIMES];
    for (i, &p) in PRIMES.iter().enumerate() {
        phases[i] = (((role_coord.phases[i] as usize) + (filler_coord.phases[i] as usize)) % p) as u8;
    }
    TorusCoord { phases }
}

/// Exact inverse phase unbinding recovering the original Filler coordinate from `bound_coord`:
/// `filler[k] = (bound[k] - role[k]) mod p_k`.
pub fn unbind_role_filler(bound_coord: TorusCoord, role_coord: TorusCoord) -> TorusCoord {
    let mut phases = [0u8; NUM_PRIMES];
    for (i, &p) in PRIMES.iter().enumerate() {
        phases[i] = (((bound_coord.phases[i] as usize) + p - (role_coord.phases[i] as usize)) % p) as u8;
    }
    TorusCoord { phases }
}

/// Alias for [`unbind_role_filler`] matching algebraic `bind` / `unbind` notation.
#[inline]
pub fn unbind(bound_coord: TorusCoord, role_coord: TorusCoord) -> TorusCoord {
    unbind_role_filler(bound_coord, role_coord)
}

/// Exact product (LCM) of all 12 coprime ring periods (`20,496,326,086,283,047`).
pub const fn torus_lcm() -> u64 {
    7 * 11 * 13 * 17 * 19 * 23 * 29 * 31 * 37 * 41 * 43 * 47
}

/// Certification summary returned by [`MultiEpgTorus::verify_ch24_invariants`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Ch24Report {
    pub stable: bool,
    pub max_cell_abs: i16,
    pub max_ring_energy: i64,
    pub total_l1: i64,
}

mod serde_bins318 {
    use super::{Gear16, TORUS_DIM};
    use serde::{Deserialize, Deserializer, Serialize, Serializer};

    pub fn serialize<S>(bins: &[Gear16; TORUS_DIM], serializer: S) -> Result<S::Ok, S::Error>
    where
        S: Serializer,
    {
        bins.as_slice().serialize(serializer)
    }

    pub fn deserialize<'de, D>(deserializer: D) -> Result<[Gear16; TORUS_DIM], D::Error>
    where
        D: Deserializer<'de>,
    {
        let vec = Vec::<Gear16>::deserialize(deserializer)?;
        let mut arr = [Gear16::ZERO; TORUS_DIM];
        let count = vec.len().min(TORUS_DIM);
        arr[..count].copy_from_slice(&vec[..count]);
        Ok(arr)
    }
}

/// 318-bin 12-prime Multi-EPG covering-space torus with strict Ch24 energy bounds.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct MultiEpgTorus {
    #[serde(with = "serde_bins318")]
    pub bins: [Gear16; TORUS_DIM],
}

impl Default for MultiEpgTorus {
    fn default() -> Self {
        Self::zero()
    }
}

impl MultiEpgTorus {
    pub const fn zero() -> Self {
        Self {
            bins: [Gear16::ZERO; TORUS_DIM],
        }
    }

    /// Encode a 12-ring `TorusCoord` as localized phase-locked bumps across all 12 prime rings.
    pub fn encode_coord(coord: TorusCoord, amplitude: Gear16) -> Self {
        let mut torus = Self::zero();
        let amp = amplitude.clamp(Gear16::from_raw(-CH24_CELL_MAX), Gear16::from_raw(CH24_CELL_MAX));
        let shoulder = amp.scale_ratio(1, 2);
        for (ring_idx, &p) in PRIMES.iter().enumerate() {
            let off = RING_OFFSETS[ring_idx];
            let center = (coord.phases[ring_idx] as usize) % p;
            let left = (center + p - 1) % p;
            let right = (center + 1) % p;
            torus.bins[off + center] = torus.bins[off + center].sat_add(amp);
            torus.bins[off + left] = torus.bins[off + left].sat_add(shoulder);
            torus.bins[off + right] = torus.bins[off + right].sat_add(shoulder);
        }
        torus.clamp_ch24();
        torus
    }

    /// Crisp single-spike Kronecker encoding on each of the 12 rings for high-SNR holographic bundling.
    pub fn encode_sharp(coord: TorusCoord, amplitude: Gear16) -> Self {
        let mut torus = Self::zero();
        let amp = amplitude.clamp(Gear16::from_raw(-CH24_CELL_MAX), Gear16::from_raw(CH24_CELL_MAX));
        for (ring_idx, &p) in PRIMES.iter().enumerate() {
            let off = RING_OFFSETS[ring_idx];
            let center = (coord.phases[ring_idx] as usize) % p;
            torus.bins[off + center] = amp;
        }
        torus.clamp_ch24();
        torus
    }

    /// Read the winning phase index (argmax) on each of the 12 prime rings.
    pub fn dominant_coord(&self) -> TorusCoord {
        let mut phases = [0u8; NUM_PRIMES];
        for (ring_idx, &p) in PRIMES.iter().enumerate() {
            let off = RING_OFFSETS[ring_idx];
            let slice = &self.bins[off..off + p];
            let mut best_idx = 0usize;
            let mut best_val = slice[0];
            for (idx, &val) in slice.iter().enumerate().skip(1) {
                if val > best_val {
                    best_val = val;
                    best_idx = idx;
                }
            }
            phases[ring_idx] = best_idx as u8;
        }
        TorusCoord { phases }
    }

    /// Norm-preserving exact cyclic rotation of a single prime ring by `shift` bins.
    pub fn rotate_ring(&mut self, ring_idx: usize, shift: i32) {
        if ring_idx >= PRIMES.len() {
            return;
        }
        let p = PRIMES[ring_idx];
        let off = RING_OFFSETS[ring_idx];
        let s = shift.rem_euclid(p as i32) as usize;
        if s == 0 {
            return;
        }
        let mut tmp = [Gear16::ZERO; MAX_PRIME];
        for i in 0..p {
            tmp[(i + s) % p] = self.bins[off + i];
        }
        self.bins[off..off + p].copy_from_slice(&tmp[..p]);
    }

    /// Exact invertible phase-preserving rotation across all 12 prime rings.
    pub fn rotated(&self, shifts: [i16; NUM_PRIMES]) -> Self {
        let mut out = self.clone();
        for (ring_idx, &shift) in shifts.iter().enumerate() {
            out.rotate_ring(ring_idx, shift as i32);
        }
        out
    }

    /// Norm-preserving holographic binding with a role coordinate (circular convolution with delta).
    pub fn bind_role(&self, role_coord: TorusCoord) -> Self {
        let mut shifts = [0i16; NUM_PRIMES];
        for (slot, &phase) in shifts.iter_mut().zip(role_coord.phases.iter()) {
            *slot = phase as i16;
        }
        self.rotated(shifts)
    }

    /// Exact inverse holographic unbinding (`unbind_role(bind_role(t, r), r) == t`).
    pub fn unbind_role(&self, role_coord: TorusCoord) -> Self {
        let mut shifts = [0i16; NUM_PRIMES];
        for (slot, &phase) in shifts.iter_mut().zip(role_coord.phases.iter()) {
            *slot = -(phase as i16);
        }
        self.rotated(shifts)
    }

    /// Bijective depth permutation on every prime ring (`bin[i] -> bin[(2^depth * i) mod p]`).
    pub fn permute_depth(&self, depth: u8) -> Self {
        if depth == 0 {
            return self.clone();
        }
        let mut cur = self.clone();
        let mut tmp = [Gear16::ZERO; MAX_PRIME];
        for _ in 0..depth {
            for (ring_idx, &p) in PRIMES.iter().enumerate() {
                let off = RING_OFFSETS[ring_idx];
                for i in 0..p {
                    tmp[(i * 2) % p] = cur.bins[off + i];
                }
                cur.bins[off..off + p].copy_from_slice(&tmp[..p]);
            }
        }
        cur
    }

    /// Exact inverse depth permutation (`unpermute_depth(permute_depth(t, d), d) == t`).
    pub fn unpermute_depth(&self, depth: u8) -> Self {
        if depth == 0 {
            return self.clone();
        }
        let mut cur = self.clone();
        let mut tmp = [Gear16::ZERO; MAX_PRIME];
        for _ in 0..depth {
            for (ring_idx, &p) in PRIMES.iter().enumerate() {
                let off = RING_OFFSETS[ring_idx];
                let inv2 = p.div_ceil(2);
                for i in 0..p {
                    tmp[(i * inv2) % p] = cur.bins[off + i];
                }
                cur.bins[off..off + p].copy_from_slice(&tmp[..p]);
            }
        }
        cur
    }

    /// Ch24-bounded superposition (bundling) of multiple bound torus vectors.
    pub fn bundle(items: &[Self]) -> Self {
        let mut acc = [0i64; TORUS_DIM];
        for item in items {
            for (slot, &v) in acc.iter_mut().zip(item.bins.iter()) {
                *slot = slot.saturating_add(v.0 as i64);
            }
        }
        let mut out = Self::zero();
        for (dst, &v) in out.bins.iter_mut().zip(acc.iter()) {
            *dst = Gear16(clamp_i64_to_i16(v));
        }
        out.clamp_ch24();
        out
    }

    /// Retrieve the best-matching symbol from a codebook via coherent 12-ring dot similarity.
    pub fn decode_nearest_symbol<'a>(
        &self,
        codebook: &'a [(String, TorusCoord)],
    ) -> Option<(&'a str, Gear16)> {
        let mut best: Option<(&'a str, i64, Gear16)> = None;
        for (sym, coord) in codebook {
            let probe = Self::encode_sharp(*coord, Gear16::ONE);
            let score = self.dot(&probe);
            let sim = self.similarity_q8(&probe);
            match best {
                None => best = Some((sym.as_str(), score, sim)),
                Some((_, best_score, _)) if score > best_score => {
                    best = Some((sym.as_str(), score, sim));
                }
                _ => {}
            }
        }
        best.map(|(s, _, sim)| (s, sim))
    }

    /// Bin-wise saturating difference `self - other` (`actual - predicted`).
    pub fn sub(&self, other: &Self) -> Self {
        let mut out = Self::zero();
        for (dst, (&a, &b)) in out.bins.iter_mut().zip(self.bins.iter().zip(other.bins.iter())) {
            *dst = a.sat_sub(b);
        }
        out
    }

    /// Bin-wise saturating sum clamped by Ch24 energy ceiling.
    pub fn add_clamped(&self, other: &Self) -> Self {
        let mut out = Self::zero();
        for (dst, (&a, &b)) in out.bins.iter_mut().zip(self.bins.iter().zip(other.bins.iter())) {
            *dst = a.sat_add(b);
        }
        out.clamp_ch24();
        out
    }

    /// Blend `(1 - alpha) * self + alpha * target` in Q8.8 (`alpha_q8` in `0..=256`).
    pub fn blend_toward(&mut self, target: &Self, alpha_q8: i16) {
        let a = alpha_q8.clamp(0, GEAR_SCALE as i16) as i64;
        let inv = (GEAR_SCALE as i64) - a;
        for (cur, &tgt) in self.bins.iter_mut().zip(target.bins.iter()) {
            let mixed = ((cur.0 as i64) * inv + (tgt.0 as i64) * a) / (GEAR_SCALE as i64);
            *cur = Gear16(clamp_i64_to_i16(mixed));
        }
        self.clamp_ch24();
    }

    /// Exact integer inner product (`sum_i a_i * b_i`) over all 318 bins.
    pub fn dot(&self, other: &Self) -> i64 {
        let mut acc: i64 = 0;
        for (&a, &b) in self.bins.iter().zip(other.bins.iter()) {
            acc = acc.saturating_add((a.0 as i64) * (b.0 as i64));
        }
        acc
    }

    /// Exact squared L2 energy across the entire 318-bin torus.
    pub fn energy_sq(&self) -> i64 {
        self.dot(self)
    }

    /// Exact squared L2 energy of a single prime ring (`ring_idx` in `0..12`).
    pub fn ring_energy_sq(&self, ring_idx: usize) -> i64 {
        let p = PRIMES[ring_idx];
        let off = RING_OFFSETS[ring_idx];
        let mut acc: i64 = 0;
        for &v in &self.bins[off..off + p] {
            acc = acc.saturating_add((v.0 as i64) * (v.0 as i64));
        }
        acc
    }

    /// Total L1 norm (`sum |b_i|`) in Q8.8 raw units.
    pub fn l1_norm(&self) -> i64 {
        self.bins.iter().map(|v| (v.0 as i64).abs()).sum()
    }

    /// L2 norm in Q8.8 raw units via exact integer square root.
    pub fn l2_norm_raw(&self) -> i32 {
        let e = self.energy_sq().max(0) as u128;
        isqrt_u128(e).min(i32::MAX as u128) as i32
    }

    /// Phase-preserving integer cosine similarity mapped to Q8.8 `[-256, +256]`.
    pub fn similarity_q8(&self, other: &Self) -> Gear16 {
        let ea = self.energy_sq().max(0) as u128;
        let eb = other.energy_sq().max(0) as u128;
        if ea == 0 || eb == 0 {
            return Gear16::ZERO;
        }
        let denom = isqrt_u128(ea.saturating_mul(eb));
        if denom == 0 {
            return Gear16::ZERO;
        }
        let d = self.dot(other);
        let neg = d < 0;
        let mag = ((d.unsigned_abs() as u128).saturating_mul(GEAR_SCALE as u128) / denom)
            .min(GEAR_SCALE as u128) as i16;
        if neg {
            Gear16(-mag)
        } else {
            Gear16(mag)
        }
    }

    /// Enforce strict Ch24 cell, per-ring L2 energy, and global L1 bounds.
    pub fn clamp_ch24(&mut self) {
        for v in &mut self.bins {
            v.0 = v.0.clamp(-CH24_CELL_MAX, CH24_CELL_MAX);
        }

        for (ring_idx, &p) in PRIMES.iter().enumerate() {
            let off = RING_OFFSETS[ring_idx];
            let mut ring_e: i64 = 0;
            for &v in &self.bins[off..off + p] {
                ring_e += (v.0 as i64) * (v.0 as i64);
            }
            if ring_e > CH24_RING_ENERGY_CAP {
                let num = (CH24_RING_ENERGY_CAP as u128) * 4096u128 * 4096u128;
                let scale_q12 = isqrt_u128(num / (ring_e as u128)).min(4096) as i64;
                for v in &mut self.bins[off..off + p] {
                    v.0 = (((v.0 as i64) * scale_q12) / 4096) as i16;
                }
            }
        }

        let total_l1: i64 = self.l1_norm();
        if total_l1 > CH24_TORUS_L1_CAP {
            for v in &mut self.bins {
                v.0 = (((v.0 as i64) * CH24_TORUS_L1_CAP) / total_l1) as i16;
            }
        }
    }

    /// One Ch24-certified integer ring-attractor relaxation step with Mexican-hat local excitation,
    /// global ring mean inhibition (`lambda_DC < 0`), and strict energy clamping.
    pub fn step_ring_attractor(&mut self, drive: &Self, leak_q8: i16) {
        let leak = leak_q8.clamp(16, 240) as i64;
        let retain = (GEAR_SCALE as i64) - leak;
        let mut next = [Gear16::ZERO; TORUS_DIM];

        for (ring_idx, &p) in PRIMES.iter().enumerate() {
            let off = RING_OFFSETS[ring_idx];
            let mut sum: i64 = 0;
            for i in 0..p {
                sum += self.bins[off + i].0 as i64;
            }
            let mean = sum / (p as i64);

            for i in 0..p {
                let c = self.bins[off + i].0 as i64;
                let l = self.bins[off + (i + p - 1) % p].0 as i64;
                let r = self.bins[off + (i + 1) % p].0 as i64;
                let local_rec = (c * 2 + l + r) / 4 - (mean * 3) / 4;
                let drv = drive.bins[off + i].0 as i64;
                let updated = (local_rec * retain + drv * leak) / (GEAR_SCALE as i64);
                next[off + i] = Gear16(clamp_i64_to_i16(updated));
            }
        }

        self.bins = next;
        self.clamp_ch24();
    }

    /// Pure-integer Shannon-like dispersion entropy across all 318 bins, scaled in Q8.8.
    pub fn entropy_q8(&self) -> Gear16 {
        let total: u64 = self.bins.iter().map(|v| (v.0 as i64).unsigned_abs()).sum();
        if total == 0 {
            return Gear16::ZERO;
        }
        let log_total = ilog2_q8(total) as i64;
        let mut weighted_log_sum: i128 = 0;
        for &v in &self.bins {
            let a = (v.0 as i64).unsigned_abs();
            if a > 0 {
                weighted_log_sum += (a as i128) * (ilog2_q8(a) as i128);
            }
        }
        let avg_log = (weighted_log_sum / (total as i128)) as i64;
        let h_q8 = (log_total - avg_log).max(0);
        Gear16(clamp_i64_to_i16(h_q8))
    }

    /// Verify all Ch24 energy & amplitude invariants across all 12 rings.
    pub fn verify_ch24_invariants(&self) -> Ch24Report {
        let mut max_cell_abs: i16 = 0;
        let mut total_l1: i64 = 0;
        for &v in &self.bins {
            let a = v.0.saturating_abs();
            if a > max_cell_abs {
                max_cell_abs = a;
            }
            total_l1 += (v.0 as i64).abs();
        }
        let mut max_ring_energy: i64 = 0;
        for ring_idx in 0..PRIMES.len() {
            let e = self.ring_energy_sq(ring_idx);
            if e > max_ring_energy {
                max_ring_energy = e;
            }
        }
        let stable = max_cell_abs <= CH24_CELL_MAX
            && max_ring_energy <= CH24_RING_ENERGY_CAP
            && total_l1 <= CH24_TORUS_L1_CAP;
        Ch24Report {
            stable,
            max_cell_abs,
            max_ring_energy,
            total_l1,
        }
    }
}

// ============================================================================
// Recursive Role-Filler Tree Binding: (Subject, Verb, Object) & (Op, Left, Right)
// ============================================================================

/// Canonical structural roles mapped to well-separated 12-prime torus coordinates.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
pub enum RoleTag {
    Subject,
    Verb,
    Object,
    Op,
    Left,
    Right,
    Premise,
    Law,
    Conclusion,
}

impl RoleTag {
    /// Deterministic 12-prime torus coordinate uniquely identifying this structural role.
    pub fn coord(self) -> TorusCoord {
        let tag = match self {
            Self::Subject => "ROLE::SUBJECT::v3",
            Self::Verb => "ROLE::VERB::v3",
            Self::Object => "ROLE::OBJECT::v3",
            Self::Op => "ROLE::OP::v3",
            Self::Left => "ROLE::LEFT::v3",
            Self::Right => "ROLE::RIGHT::v3",
            Self::Premise => "ROLE::PREMISE::v3",
            Self::Law => "ROLE::LAW::v3",
            Self::Conclusion => "ROLE::CONCLUSION::v3",
        };
        TorusCoord::from_symbol(tag)
    }
}

/// Flat `(Subject, Verb, Object)` proposition frame encoded as a single 12-prime holographic torus.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SvoTriple {
    pub subject: String,
    pub verb: String,
    pub object: String,
}

impl SvoTriple {
    pub fn new(
        subject: impl Into<String>,
        verb: impl Into<String>,
        object: impl Into<String>,
    ) -> Self {
        Self {
            subject: subject.into(),
            verb: verb.into(),
            object: object.into(),
        }
    }

    /// Encode `(Subject, Verb, Object)` into one 318-bin holographic superposition via circular binding.
    pub fn encode_torus(&self) -> MultiEpgTorus {
        let s = MultiEpgTorus::encode_sharp(TorusCoord::from_symbol(&self.subject), Gear16::ONE)
            .bind_role(RoleTag::Subject.coord());
        let v = MultiEpgTorus::encode_sharp(TorusCoord::from_symbol(&self.verb), Gear16::ONE)
            .bind_role(RoleTag::Verb.coord());
        let o = MultiEpgTorus::encode_sharp(TorusCoord::from_symbol(&self.object), Gear16::ONE)
            .bind_role(RoleTag::Object.coord());
        MultiEpgTorus::bundle(&[s, v, o])
    }

    /// Recover `(Subject, Verb, Object)` purely by circularly unbinding each role from the torus bundle.
    pub fn decode_from_torus(
        bundle: &MultiEpgTorus,
        codebook: &[(String, TorusCoord)],
    ) -> Option<Self> {
        let (subj, _) = bundle
            .unbind_role(RoleTag::Subject.coord())
            .decode_nearest_symbol(codebook)?;
        let (verb, _) = bundle
            .unbind_role(RoleTag::Verb.coord())
            .decode_nearest_symbol(codebook)?;
        let (obj, _) = bundle
            .unbind_role(RoleTag::Object.coord())
            .decode_nearest_symbol(codebook)?;
        Some(Self {
            subject: subj.to_string(),
            verb: verb.to_string(),
            object: obj.to_string(),
        })
    }
}

/// Recursive syntactic / mathematical / logical tree supporting arbitrarily nested
/// `(Subject, Verb, Object)` sentences and `(Op, Left, Right)` expressions.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum SyntaxTree {
    Leaf(String),
    Svo {
        subject: Box<SyntaxTree>,
        verb: Box<SyntaxTree>,
        object: Box<SyntaxTree>,
    },
    OpTree {
        op: String,
        left: Box<SyntaxTree>,
        right: Box<SyntaxTree>,
    },
}

impl SyntaxTree {
    pub fn leaf(sym: impl Into<String>) -> Self {
        Self::Leaf(sym.into())
    }

    pub fn svo(subject: Self, verb: Self, object: Self) -> Self {
        Self::Svo {
            subject: Box::new(subject),
            verb: Box::new(verb),
            object: Box::new(object),
        }
    }

    pub fn op(op: impl Into<String>, left: Self, right: Self) -> Self {
        Self::OpTree {
            op: op.into(),
            left: Box::new(left),
            right: Box::new(right),
        }
    }

    /// Collect all leaf & operator symbol coordinates into a decoding codebook.
    pub fn collect_codebook(&self, out: &mut BTreeMap<TorusCoord, String>) {
        match self {
            Self::Leaf(sym) => {
                out.insert(TorusCoord::from_symbol(sym), sym.clone());
            }
            Self::Svo {
                subject,
                verb,
                object,
            } => {
                subject.collect_codebook(out);
                verb.collect_codebook(out);
                object.collect_codebook(out);
            }
            Self::OpTree { op, left, right } => {
                out.insert(TorusCoord::from_symbol(op), op.clone());
                left.collect_codebook(out);
                right.collect_codebook(out);
            }
        }
    }
}

/// Discriminant tag for an encoded node inside [`BoundTree`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum BoundNodeKind {
    Leaf,
    Svo,
    OpTree,
}

/// Phase-bound node record: stores ONLY the role-filler bound & depth-permuted coordinate,
/// so decoding MUST execute exact [`unbind_role_filler`] and [`TorusCoord::unpermute_depth`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BoundNodeFrame {
    pub id: usize,
    pub parent: Option<(usize, RoleTag)>,
    pub depth: u8,
    pub kind: BoundNodeKind,
    /// `bind_role_filler(role.coord(), raw_coord.permute_depth(depth))` for Leaf / Op label.
    pub bound_symbol_coord: Option<TorusCoord>,
    /// Holographic Ch24-bounded 12-prime torus representation of this subtree.
    pub subtree_torus: MultiEpgTorus,
}

/// Lossless recursive 12-prime torus binding of an arbitrary [`SyntaxTree`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BoundTree {
    pub root_torus: MultiEpgTorus,
    pub root_coord: TorusCoord,
    pub frames: Vec<BoundNodeFrame>,
}

impl BoundTree {
    /// Encode a nested `(Subject, Verb, Object)` or `(Op, Left, Right)` tree via recursive
    /// `bind_role_filler` + `permute_depth` onto the 12-prime covering torus.
    pub fn encode(tree: &SyntaxTree) -> Self {
        let mut frames = Vec::new();
        let (root_torus, root_coord) = encode_node_rec(tree, None, 0, &mut frames);
        Self {
            root_torus,
            root_coord,
            frames,
        }
    }

    /// Losslessly reconstruct the nested [`SyntaxTree`] by executing exact `unbind_role_filler`
    /// and `unpermute_depth` at every node against `codebook`.
    pub fn decode(&self, codebook: &BTreeMap<TorusCoord, String>) -> Result<SyntaxTree, String> {
        if self.frames.is_empty() {
            return Err("빈 BoundTree 입니다".to_string());
        }
        decode_node_rec(&self.frames, 0, codebook)
    }
}

fn encode_node_rec(
    node: &SyntaxTree,
    parent: Option<(usize, RoleTag)>,
    depth: u8,
    frames: &mut Vec<BoundNodeFrame>,
) -> (MultiEpgTorus, TorusCoord) {
    let id = frames.len();
    let role_for_binding = parent.map(|(_, r)| r).unwrap_or(RoleTag::Premise);

    match node {
        SyntaxTree::Leaf(sym) => {
            let sym_coord = TorusCoord::from_symbol(sym);
            let bound_coord = bind_role_filler(role_for_binding.coord(), sym_coord.permute_depth(depth));
            let torus = MultiEpgTorus::encode_sharp(sym_coord, Gear16::ONE)
                .permute_depth(depth)
                .bind_role(role_for_binding.coord());
            frames.push(BoundNodeFrame {
                id,
                parent,
                depth,
                kind: BoundNodeKind::Leaf,
                bound_symbol_coord: Some(bound_coord),
                subtree_torus: torus.clone(),
            });
            (torus, bound_coord)
        }
        SyntaxTree::Svo {
            subject,
            verb,
            object,
        } => {
            frames.push(BoundNodeFrame {
                id,
                parent,
                depth,
                kind: BoundNodeKind::Svo,
                bound_symbol_coord: None,
                subtree_torus: MultiEpgTorus::zero(),
            });
            let next_d = depth.saturating_add(1);
            let (ts, cs) = encode_node_rec(subject, Some((id, RoleTag::Subject)), next_d, frames);
            let (tv, cv) = encode_node_rec(verb, Some((id, RoleTag::Verb)), next_d, frames);
            let (to, co) = encode_node_rec(object, Some((id, RoleTag::Object)), next_d, frames);

            let combined = MultiEpgTorus::bundle(&[ts, tv, to])
                .permute_depth(depth)
                .bind_role(role_for_binding.coord());
            let coord = bind_role_filler(bind_role_filler(cs, cv), co).permute_depth(depth);
            frames[id].subtree_torus = combined.clone();
            (combined, coord)
        }
        SyntaxTree::OpTree { op, left, right } => {
            let op_coord = TorusCoord::from_symbol(op);
            let bound_op = bind_role_filler(RoleTag::Op.coord(), op_coord.permute_depth(depth));
            frames.push(BoundNodeFrame {
                id,
                parent,
                depth,
                kind: BoundNodeKind::OpTree,
                bound_symbol_coord: Some(bound_op),
                subtree_torus: MultiEpgTorus::zero(),
            });
            let next_d = depth.saturating_add(1);
            let op_torus = MultiEpgTorus::encode_sharp(op_coord, Gear16::ONE)
                .permute_depth(depth)
                .bind_role(RoleTag::Op.coord());
            let (tl, cl) = encode_node_rec(left, Some((id, RoleTag::Left)), next_d, frames);
            let (tr, cr) = encode_node_rec(right, Some((id, RoleTag::Right)), next_d, frames);

            let combined = MultiEpgTorus::bundle(&[op_torus, tl, tr])
                .permute_depth(depth)
                .bind_role(role_for_binding.coord());
            let coord = bind_role_filler(bind_role_filler(bound_op, cl), cr).permute_depth(depth);
            frames[id].subtree_torus = combined.clone();
            (combined, coord)
        }
    }
}

fn decode_node_rec(
    frames: &[BoundNodeFrame],
    id: usize,
    codebook: &BTreeMap<TorusCoord, String>,
) -> Result<SyntaxTree, String> {
    let frame = frames
        .get(id)
        .ok_or_else(|| format!("잘못된 BoundTree 노드 인덱스: {id}"))?;
    let role = frame.parent.map(|(_, r)| r).unwrap_or(RoleTag::Premise);

    match frame.kind {
        BoundNodeKind::Leaf => {
            let bound = frame
                .bound_symbol_coord
                .ok_or_else(|| "Leaf 노드에 바인딩 좌표가 없습니다".to_string())?;
            let raw = unbind_role_filler(bound, role.coord()).unpermute_depth(frame.depth);
            let sym = codebook
                .get(&raw)
                .ok_or_else(|| format!("코드북에서 심볼 좌표를 복원할 수 없습니다: {:?}", raw.phases))?;
            Ok(SyntaxTree::Leaf(sym.clone()))
        }
        BoundNodeKind::Svo => {
            let child_of = |tag: RoleTag| -> Result<usize, String> {
                frames
                    .iter()
                    .find(|f| f.parent == Some((id, tag)))
                    .map(|f| f.id)
                    .ok_or_else(|| format!("SVO 자식 슬롯 누락: {tag:?}"))
            };
            let s = decode_node_rec(frames, child_of(RoleTag::Subject)?, codebook)?;
            let v = decode_node_rec(frames, child_of(RoleTag::Verb)?, codebook)?;
            let o = decode_node_rec(frames, child_of(RoleTag::Object)?, codebook)?;
            Ok(SyntaxTree::svo(s, v, o))
        }
        BoundNodeKind::OpTree => {
            let bound_op = frame
                .bound_symbol_coord
                .ok_or_else(|| "OpTree 노드에 연산자 바인딩 좌표가 없습니다".to_string())?;
            let raw_op = unbind_role_filler(bound_op, RoleTag::Op.coord()).unpermute_depth(frame.depth);
            let op_sym = codebook
                .get(&raw_op)
                .ok_or_else(|| format!("연산자 좌표 복원 실패: {:?}", raw_op.phases))?;
            let child_of = |tag: RoleTag| -> Result<usize, String> {
                frames
                    .iter()
                    .find(|f| f.parent == Some((id, tag)))
                    .map(|f| f.id)
                    .ok_or_else(|| format!("OpTree 자식 슬롯 누락: {tag:?}"))
            };
            let left = decode_node_rec(frames, child_of(RoleTag::Left)?, codebook)?;
            let right = decode_node_rec(frames, child_of(RoleTag::Right)?, codebook)?;
            Ok(SyntaxTree::op(op_sym.clone(), left, right))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prime_torus_12ring_rotation_and_binding_are_exact() {
        assert_eq!(PRIMES.iter().sum::<usize>(), TORUS_DIM);
        assert_eq!(TORUS_DIM, 318);
        assert_eq!(torus_lcm(), 20_496_326_086_283_047);

        let coord = TorusCoord::from_integer(1_234_567_890);
        let torus = MultiEpgTorus::encode_coord(coord, Gear16::ONE);
        let shift = [3, -5, 4, -7, 8, -11, 13, -15, 17, -19, 21, -23];
        let rotated = torus.rotated(shift);
        assert_eq!(torus.energy_sq(), rotated.energy_sq());

        let back = rotated.rotated([-3, 5, -4, 7, -8, 11, -13, 15, -17, 19, -21, 23]);
        assert_eq!(torus, back);
        assert_eq!(torus.similarity_q8(&back), Gear16::ONE);

        // Exact role-filler coordinate binding + unbinding + depth permutation invertibility.
        let role = RoleTag::Subject.coord();
        let filler = TorusCoord::from_symbol("에너지");
        let bound = bind_role_filler(role, filler);
        assert_eq!(unbind(bound, role), filler);
        assert_eq!(filler.permute_depth(5).unpermute_depth(5), filler);
    }

    #[test]
    fn ch24_clamping_prevents_overflow_under_max_excitation() {
        let mut t = MultiEpgTorus {
            bins: [Gear16::MAX; TORUS_DIM],
        };
        t.clamp_ch24();
        let report = t.verify_ch24_invariants();
        assert!(report.stable, "Ch24 failed: {report:?}");
    }
}
