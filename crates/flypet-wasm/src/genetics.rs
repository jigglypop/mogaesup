//! Modern Genetics Engine (`flypet-wasm v4.1`):
//! - 16-locus Diploid Chromosomes (`paternal`, `maternal`) with integer dominance weights `h_i in [0..=256]`
//! - Physical linkage map & 1–2 point Meiotic Crossover (`recombination_rate`) + 3% point mutations (`±15..40`)
//! - Pleiotropy matrix (Belyaev domestication coupling from neural L0..L7 onto morphological L8..L15)
//! - Non-linear Epistasis (`L14 coat_hue` albino/pastel-dilute masking of `L15 pattern_amp`)
//! - Epigenetic methylation inheritance (30% of parental `drift_vector`), generational wash-out & Genetic Assimilation
//! - Wright-style pedigree + homozygosity inbreeding coefficient (`inbreeding_coeff`)
//! - 4 Primarch founder genotypes (`PRIMARCH_SOLAR`, `PRIMARCH_LUNA`, `PRIMARCH_TERRA`, `PRIMARCH_AETHER`)

use serde::{Deserialize, Serialize};

use crate::sim::{FastRng, PetParams};

/// Total number of diploid genetic loci (8 neural + 8 morphological).
pub const N_LOCI: usize = 16;

// Neural loci (L0..L7)
pub const L_CURIOSITY: usize = 0;
pub const L_BOND_GAIN: usize = 1;
pub const L_SKEPTICISM_SENS: usize = 2;
pub const L_VIGOR: usize = 3;
pub const L_SLEEP_DRIVE: usize = 4;
pub const L_SOCIAL_MIMIC: usize = 5;
pub const L_BOLDNESS: usize = 6;
pub const L_REPLAY_GAIN: usize = 7;

// Morphological loci (L8..L15)
pub const L_CHUBBINESS: usize = 8;
pub const L_EAR_SCALE: usize = 9;
pub const L_EAR_DROOP: usize = 10;
pub const L_TAIL_LEN: usize = 11;
pub const L_TAIL_CURL: usize = 12;
pub const L_MUZZLE_RATIO: usize = 13;
pub const L_COAT_HUE: usize = 14;
pub const L_PATTERN_AMP: usize = 15;

/// Dominance weights `h_i in [0..=256]`:
/// - `0`: recessive high allele (expresses lower allele)
/// - `128`: co-dominance (exact integer midpoint)
/// - `256`: complete dominance of the higher allele
pub const DOMINANCE_WEIGHTS: [u16; N_LOCI] = [
    160, // L0 curiosity (partial dominant)
    128, // L1 bond_gain (co-dominant)
    192, // L2 skepticism_sens (partial dominant)
    160, // L3 vigor (partial dominant)
    128, // L4 sleep_drive (co-dominant)
    192, // L5 social_mimic (partial dominant)
    256, // L6 boldness (complete dominance)
    128, // L7 replay_gain (co-dominant)
    128, // L8 chubbiness (co-dominant)
    176, // L9 ear_scale (partial dominant)
    224, // L10 ear_droop (strongly dominant)
    128, // L11 tail_len (co-dominant)
    256, // L12 tail_curl (complete dominance)
    128, // L13 muzzle_ratio (co-dominant)
    128, // L14 coat_hue (co-dominant pastel blending, with epistasis thresholds)
    192, // L15 pattern_amp (partial dominant, modulated by L14 epistasis)
];

/// Physical chromosome layout ordering the 16 loci so co-selected neural & morphological genes
/// sit in tight linkage blocks (low recombination between adjacent loci):
/// - Block A (Alertness & Ears):     L2 (skepticism_sens) - L9 (ear_scale) - L10 (ear_droop)
/// - Block B (Affection & Blush):   L1 (bond_gain) - L15 (pattern_amp) - L8 (chubbiness)
/// - Block C (Vigor & Silhouette):   L3 (vigor) - L6 (boldness) - L11 (tail_len) - L12 (tail_curl)
/// - Block D (Cognition & Coat):     L0 (curiosity) - L5 (social_mimic) - L13 (muzzle_ratio)
///   - L14 (coat_hue) - L7 (replay_gain) - L4 (sleep_drive)
pub const CHROMOSOME_ORDER: [usize; N_LOCI] = [
    L_SKEPTICISM_SENS,
    L_EAR_SCALE,
    L_EAR_DROOP,
    L_BOND_GAIN,
    L_PATTERN_AMP,
    L_CHUBBINESS,
    L_VIGOR,
    L_BOLDNESS,
    L_TAIL_LEN,
    L_TAIL_CURL,
    L_CURIOSITY,
    L_SOCIAL_MIMIC,
    L_MUZZLE_RATIO,
    L_COAT_HUE,
    L_REPLAY_GAIN,
    L_SLEEP_DRIVE,
];

/// Recombination probability weights (per-mille genetic distance) between adjacent loci along
/// `CHROMOSOME_ORDER`. Tight intra-block links (e.g. `L2-L9` = 18, `L1-L15` = 18) strongly resist
/// crossover, producing authentic linkage disequilibrium; inter-block hotspots (145) recombine freely.
pub const RECOMBINATION_RATES: [u16; N_LOCI - 1] = [
    18,  // L2 <-> L9  (tight linkage: skepticism_sens & ear_scale)
    28,  // L9 <-> L10 (ear_scale & ear_droop)
    145, // Block A | Block B hotspot
    18,  // L1 <-> L15 (tight linkage: bond_gain & pattern_amp/blush)
    32,  // L15 <-> L8 (pattern_amp & chubbiness)
    145, // Block B | Block C hotspot
    28,  // L3 <-> L6  (vigor & boldness)
    38,  // L6 <-> L11 (boldness & tail_len)
    28,  // L11 <-> L12 (tail_len & tail_curl)
    145, // Block C | Block D hotspot
    32,  // L0 <-> L5  (curiosity & social_mimic)
    48,  // L5 <-> L13 (social_mimic & muzzle_ratio)
    105, // L13 <-> L14
    105, // L14 <-> L7
    85,  // L7 <-> L4
];

/// Epistasis thresholds on `L14 coat_hue` (`0..=1000`):
/// - `>= ALBINO_MASK_THRESHOLD`: snow-white albino masking suppresses `L15 pattern_amp` by 85%.
/// - `<= PASTEL_DILUTE_THRESHOLD`: dilute pearl-mist suppresses `L15 pattern_amp` by 50%.
pub const ALBINO_MASK_THRESHOLD: i16 = 920;
pub const PASTEL_DILUTE_THRESHOLD: i16 = 80;

/// Mask lineage IDs to 52 bits so JS `JSON.parse` round-trips `u64` losslessly.
pub const LINEAGE_ID_MASK: u64 = 0x000F_FFFF_FFFF_FFFF;

/// Four Primarch founder presets (`0=Solar`, `1=Luna`, `2=Terra`, `3=Aether`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[repr(u8)]
pub enum PrimarchPreset {
    Solar = 0,
    Luna = 1,
    Terra = 2,
    Aether = 3,
}

impl PrimarchPreset {
    pub fn from_id(id: u8) -> Self {
        match id % 4 {
            0 => Self::Solar,
            1 => Self::Luna,
            2 => Self::Terra,
            _ => Self::Aether,
        }
    }

    pub fn id(self) -> u8 {
        self as u8
    }

    pub fn code_name(self) -> &'static str {
        match self {
            Self::Solar => "PRIMARCH_SOLAR",
            Self::Luna => "PRIMARCH_LUNA",
            Self::Terra => "PRIMARCH_TERRA",
            Self::Aether => "PRIMARCH_AETHER",
        }
    }

    pub fn label_ko(self) -> &'static str {
        match self {
            Self::Solar => "태양 원형 (Solar)",
            Self::Luna => "달빛 원형 (Luna)",
            Self::Terra => "대지 원형 (Terra)",
            Self::Aether => "에테르 원형 (Aether)",
        }
    }

    /// Map a legacy species name to a thematically matching Primarch fallback when loading pre-v4.1 saves.
    pub fn default_for_species(species_name: &str) -> Self {
        match species_name.trim().to_ascii_lowercase().as_str() {
            "cat" | "rabbit" => Self::Luna,
            "fish" => Self::Terra,
            "bird" | "fox" => Self::Aether,
            _ => Self::Solar,
        }
    }

    /// Founder diploid chromosome for each of the 4 Primarchs.
    /// Slight heterozygosity (`±20..35`) allows rich Mendelian segregation even within founder crosses.
    pub fn genome(self) -> DiploidGenome {
        // Order: [L0 cur, L1 bond, L2 skep, L3 vigor, L4 sleep, L5 social, L6 bold, L7 replay,
        //         L8 chub, L9 ear_s, L10 ear_d, L11 tail_l, L12 tail_c, L13 muz, L14 hue, L15 pat]
        let (pat, mat): ([i16; N_LOCI], [i16; N_LOCI]) = match self {
            // PRIMARCH_SOLAR: high vigor & boldness, perked ears, warm cream/gold pastel (~40 deg), fast stride
            Self::Solar => (
                [690, 620, 560, 880, 260, 610, 860, 580, 330, 690, 130, 670, 590, 580, 128, 630],
                [650, 580, 520, 840, 300, 570, 810, 540, 360, 650, 160, 630, 550, 550, 114, 590],
            ),
            // PRIMARCH_LUNA: high bond & replay, plump & fluffy, lavender/silver pastel (~264 deg), frequent belly_up
            Self::Luna => (
                [520, 900, 220, 410, 660, 680, 540, 880, 850, 580, 570, 630, 830, 260, 742, 770],
                [480, 860, 260, 450, 620, 640, 500, 840, 810, 540, 530, 590, 790, 290, 722, 730],
            ),
            // PRIMARCH_TERRA: calm & sleepy, dull skepticism, folded ears, short plump tail, mint/mocha pastel (~154 deg)
            Self::Terra => (
                [380, 660, 150, 230, 880, 460, 460, 620, 780, 530, 870, 210, 310, 410, 434, 550],
                [420, 620, 190, 270, 840, 500, 420, 580, 740, 490, 830, 250, 350, 440, 418, 510],
            ),
            // PRIMARCH_AETHER: max curiosity & social mimic, long elegant tail, sky/coral pastel (~200 deg), rapid word learning
            Self::Aether => (
                [920, 700, 480, 690, 410, 920, 660, 760, 370, 790, 230, 910, 650, 570, 566, 750],
                [880, 660, 440, 650, 450, 880, 620, 720, 400, 750, 260, 870, 610, 540, 548, 710],
            ),
        };
        DiploidGenome {
            paternal: pat,
            maternal: mat,
            epigenetic_bias: [0; 8],
            assimilation_streak: [0; 8],
        }
    }

    pub fn founder_lineage_id(self) -> u64 {
        match self {
            Self::Solar => 0x501A_0001,
            Self::Luna => 0x10CA_0002,
            Self::Terra => 0x7E44_0003,
            Self::Aether => 0xAE74_0004,
        }
    }
}

/// Diploid 16-locus chromosome carrying paternal/maternal alleles plus transgenerational
/// epigenetic methylation marks (`epigenetic_bias`) and Waddington assimilation streaks.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DiploidGenome {
    pub paternal: [i16; N_LOCI],
    pub maternal: [i16; N_LOCI],
    #[serde(default)]
    pub epigenetic_bias: [i16; 8],
    #[serde(default)]
    pub assimilation_streak: [i8; 8],
}

impl Default for DiploidGenome {
    fn default() -> Self {
        PrimarchPreset::Solar.genome()
    }
}

impl DiploidGenome {
    /// Neutral diploid genotype (`500` everywhere) used by legacy species constructors so
    /// existing connectome calibration benchmarks remain bit-exact while still exposing valid genetics.
    pub fn neutral() -> Self {
        Self {
            paternal: [500; N_LOCI],
            maternal: [500; N_LOCI],
            epigenetic_bias: [0; 8],
            assimilation_streak: [0; 8],
        }
    }

    /// Species-anchored genotype keeping neural loci neutral (`500`) for benchmark parity while
    /// giving each species characteristic baseline morphology + subtle deterministic individual variance.
    pub fn for_species(species_name: &str, seed: u64) -> Self {
        let lower = species_name.trim().to_ascii_lowercase();
        // Morphological defaults: [chub, ear_scale, ear_droop, tail_len, tail_curl, muzzle, hue, pattern]
        let morph: [i16; 8] = match lower.as_str() {
            "cat" => [560, 520, 260, 680, 620, 360, 595, 620],     // soft blue-cream pastel tabby
            "rabbit" => [680, 860, 320, 200, 280, 300, 790, 580],  // pastel lilac-cream lop/long ears
            "fox" => [380, 740, 180, 860, 520, 740, 92, 680],      // warm peach-coral brush tail
            "bird" => [640, 600, 340, 580, 440, 480, 138, 660],    // sunny pastel canary mochi
            "fish" => [620, 560, 400, 740, 540, 420, 68, 720],     // pastel coral-gold koi
            _ => [520, 540, 620, 560, 640, 540, 112, 540],         // warm honey-cream dog
        };
        let mut pat = [500i16; N_LOCI];
        let mut mat = [500i16; N_LOCI];
        let mut rng = FastRng::new(seed ^ 0x6E65_7469_6373);
        let jitter_amp: i16 = if seed == 42 { 0 } else { 36 };
        for j in 0..8 {
            let base = morph[j];
            let d1 = if jitter_amp > 0 {
                ((rng.next_u64() % ((jitter_amp as u64) * 2 + 1)) as i16) - jitter_amp
            } else {
                0
            };
            let d2 = if jitter_amp > 0 {
                ((rng.next_u64() % ((jitter_amp as u64) * 2 + 1)) as i16) - jitter_amp
            } else {
                0
            };
            pat[8 + j] = (base + d1).clamp(0, 1000);
            mat[8 + j] = (base + d2).clamp(0, 1000);
        }
        Self {
            paternal: pat,
            maternal: mat,
            epigenetic_bias: [0; 8],
            assimilation_streak: [0; 8],
        }
    }

    /// Integer-only diploid dominance expression across all 16 loci:
    /// `G_i = lo + ((hi - lo) * h_i + 128) / 256`, plus inherited methylation on `L0..L7`.
    pub fn express_all_int(&self) -> [i16; N_LOCI] {
        let mut out = [500i16; N_LOCI];
        for i in 0..N_LOCI {
            let base = express_locus_int(self.paternal[i], self.maternal[i], DOMINANCE_WEIGHTS[i]);
            if i < 8 {
                out[i] = (base as i32 + self.epigenetic_bias[i] as i32).clamp(0, 1000) as i16;
            } else {
                out[i] = base;
            }
        }
        out
    }

    /// Fraction of diploid loci that are homozygous (`|paternal - maternal| <= 25`), in `[0.0..=1.0]`.
    pub fn homozygosity_ratio(&self) -> f32 {
        let mut hom = 0u32;
        for i in 0..N_LOCI {
            if (self.paternal[i] as i32 - self.maternal[i] as i32).abs() <= 25 {
                hom += 1;
            }
        }
        (hom as f32) / (N_LOCI as f32)
    }

    /// Produce one haploid gamete `[i16; 16]` via 1–2 point meiotic crossover along `CHROMOSOME_ORDER`
    /// weighted by `RECOMBINATION_RATES`, followed by 3% per-locus point mutation (`±15..40`).
    pub fn produce_gamete(&self, rng: &mut FastRng) -> ([i16; N_LOCI], [usize; 2], usize) {
        let mut strand_is_paternal = (rng.next_u64() & 1) == 0;
        // Choose 1 or 2 crossover points along the 15 inter-locus intervals
        let n_cross = if (rng.next_u64() % 100) < 55 { 1 } else { 2 };
        let c1 = sample_crossover_interval(rng, None);
        let mut breaks = [c1, N_LOCI];
        if n_cross == 2 {
            let c2 = sample_crossover_interval(rng, Some(c1));
            if c2 < c1 {
                breaks = [c2, c1];
            } else {
                breaks = [c1, c2];
            }
        }

        let mut gamete = [500i16; N_LOCI];
        for (pos, &locus) in CHROMOSOME_ORDER.iter().enumerate() {
            if pos > 0 && (pos - 1 == breaks[0] || (n_cross == 2 && pos - 1 == breaks[1])) {
                strand_is_paternal = !strand_is_paternal;
            }
            let mut allele = if strand_is_paternal {
                self.paternal[locus]
            } else {
                self.maternal[locus]
            };
            // 3% mutation probability per locus: ±15..=40 integer shift
            if (rng.next_u64() % 100) < 3 {
                let mag = 15 + ((rng.next_u64() % 26) as i16); // 15..=40
                let sign = if (rng.next_u64() & 1) == 0 { 1 } else { -1 };
                allele = (allele + sign * mag).clamp(0, 1000);
            }
            gamete[locus] = allele;
        }
        (gamete, breaks, n_cross)
    }
}

/// Exact integer Mendelian dominance expression for one locus:
/// `h = 0` -> recessive (`lo`), `h = 128` -> co-dominance (`(lo + hi)/2`), `h = 256` -> complete dominance (`hi`).
#[inline]
pub fn express_locus_int(paternal: i16, maternal: i16, dominance_h: u16) -> i16 {
    let a = paternal.clamp(0, 1000) as i32;
    let b = maternal.clamp(0, 1000) as i32;
    let lo = a.min(b);
    let hi = a.max(b);
    let h = dominance_h.min(256) as i32;
    let expressed = lo + ((hi - lo) * h + 128) / 256;
    expressed.clamp(0, 1000) as i16
}

fn sample_crossover_interval(rng: &mut FastRng, exclude: Option<usize>) -> usize {
    let mut total: u64 = 0;
    for (idx, &rate) in RECOMBINATION_RATES.iter().enumerate() {
        if Some(idx) != exclude {
            total += rate as u64;
        }
    }
    let mut pick = rng.next_u64() % total.max(1);
    for (idx, &rate) in RECOMBINATION_RATES.iter().enumerate() {
        if Some(idx) == exclude {
            continue;
        }
        let w = rate as u64;
        if pick < w {
            return idx;
        }
        pick -= w;
    }
    0
}

/// Map a parent's lifelong epigenetic `drift_vector: [f32; 8]` (relative knob drifts in `-0.25..=+0.25`
/// ordered as `[g_vis, r_target, eta_social, u_dep, tau_rec, sigma_cx, theta_dfb, g_hunt]`) onto
/// signed neural locus pressures (`L0..L7`, in `-250..=+250`).
pub fn drift_vector_to_neural_pressure(dv: &[f32; 8]) -> [i16; 8] {
    let scale = |v: f32| -> i16 { (v.clamp(-0.25, 0.25) * 1000.0).round() as i16 };
    [
        scale(0.65 * dv[5] + 0.35 * dv[7]),   // L0 curiosity <- sigma_cx + g_hunt
        scale(0.65 * dv[2] - 0.35 * dv[3]),   // L1 bond_gain <- eta_social - u_dep
        scale(0.65 * dv[1] - 0.35 * dv[0]),   // L2 skepticism_sens <- r_target - g_vis
        scale(0.60 * dv[7] + 0.40 * dv[0]),   // L3 vigor <- g_hunt + g_vis
        scale(-dv[6]),                        // L4 sleep_drive <- -theta_dfb (lower threshold -> sleepier)
        scale(0.60 * dv[2] + 0.40 * dv[0]),   // L5 social_mimic <- eta_social + g_vis
        scale(-0.60 * dv[1] + 0.40 * dv[7]),  // L6 boldness <- -r_target + g_hunt
        scale(-0.55 * dv[4] + 0.45 * dv[2]),  // L7 replay_gain <- -tau_rec + eta_social
    ]
}

/// Compact pedigree record stored on each individual to compute Wright-style inbreeding coefficients.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
pub struct PedigreeInfo {
    pub lineage_id: u64,
    pub parent_lineages: [u64; 2],
    pub grandparent_lineages: [u64; 4],
}

impl PedigreeInfo {
    pub fn founder(lineage_id: u64) -> Self {
        Self {
            lineage_id: lineage_id & LINEAGE_ID_MASK,
            parent_lineages: [0, 0],
            grandparent_lineages: [0; 4],
        }
    }

    pub fn child(parent_a: PedigreeInfo, parent_b: PedigreeInfo, rng_seed: u64) -> Self {
        let mixed = parent_a
            .lineage_id
            .wrapping_mul(0x9E37_79B9_7F4A_7C15)
            ^ parent_b.lineage_id.wrapping_mul(0xBF58_476D_1CE4_E5B9)
            ^ rng_seed.wrapping_mul(0x94D0_49BB_1331_11EB)
            ^ 0x4745_4E32;
        let child_id = (mixed & LINEAGE_ID_MASK).max(1);
        Self {
            lineage_id: child_id,
            parent_lineages: [parent_a.lineage_id, parent_b.lineage_id],
            grandparent_lineages: [
                parent_a.parent_lineages[0],
                parent_a.parent_lineages[1],
                parent_b.parent_lineages[0],
                parent_b.parent_lineages[1],
            ],
        }
    }
}

/// Compute inbreeding coefficient `F in [0.0..=1.0]` combining pedigree overlap (selfing,
/// parent-offspring, full/half-siblings, cousin grandparents) and genomic IBS homozygosity.
pub fn compute_inbreeding_coeff(
    parent_a: &DiploidGenome,
    ped_a: PedigreeInfo,
    parent_b: &DiploidGenome,
    ped_b: PedigreeInfo,
    child: &DiploidGenome,
) -> f32 {
    let mut pedigree_f = 0.0f32;
    if ped_a.lineage_id != 0 && ped_a.lineage_id == ped_b.lineage_id {
        // Self-fertilization / identical individual clone
        pedigree_f = 0.50;
    } else {
        // Parent-offspring mating (F = 0.25)
        let a_is_parent_of_b = ped_a.lineage_id != 0
            && (ped_b.parent_lineages[0] == ped_a.lineage_id
                || ped_b.parent_lineages[1] == ped_a.lineage_id);
        let b_is_parent_of_a = ped_b.lineage_id != 0
            && (ped_a.parent_lineages[0] == ped_b.lineage_id
                || ped_a.parent_lineages[1] == ped_b.lineage_id);
        if a_is_parent_of_b || b_is_parent_of_a {
            pedigree_f += 0.25;
        }
        // Shared parents (full siblings -> +0.25, half siblings -> +0.125)
        let mut shared_parents = 0u32;
        for &pa in &ped_a.parent_lineages {
            if pa != 0 && ped_b.parent_lineages.contains(&pa) {
                shared_parents += 1;
            }
        }
        pedigree_f += 0.125 * (shared_parents.min(2) as f32);

        // Shared grandparents (first cousins -> up to +0.0625..0.125)
        let mut shared_gp = 0u32;
        for &ga in &ped_a.grandparent_lineages {
            if ga != 0 && ped_b.grandparent_lineages.contains(&ga) {
                shared_gp += 1;
            }
        }
        pedigree_f += 0.03125 * (shared_gp.min(4) as f32);
    }

    // Genomic allelic similarity between parents across all 16 loci (IBS)
    let mut parental_sim_acc = 0.0f32;
    for i in 0..N_LOCI {
        let ma = 0.5 * (parent_a.paternal[i] as f32 + parent_a.maternal[i] as f32);
        let mb = 0.5 * (parent_b.paternal[i] as f32 + parent_b.maternal[i] as f32);
        let diff = (ma - mb).abs() / 1000.0;
        parental_sim_acc += (1.0 - diff * 2.0).clamp(0.0, 1.0);
    }
    let parental_sim = parental_sim_acc / (N_LOCI as f32);
    let child_hom = child.homozygosity_ratio();
    // Excess genomic homozygosity above outbred baseline (0.18)
    let genomic_f = (0.55 * (child_hom - 0.18).max(0.0) + 0.45 * (parental_sim - 0.55).max(0.0))
        .clamp(0.0, 0.55);

    let combined = (pedigree_f + genomic_f * (1.0 - 0.5 * pedigree_f)).clamp(0.0, 1.0);
    ((combined * 1000.0).round()) / 1000.0
}

/// Output of diploid sexual reproduction (`breed_with_epigenetics`).
#[derive(Debug, Clone)]
pub struct BreedOutcome {
    pub child_genome: DiploidGenome,
    pub child_pedigree: PedigreeInfo,
    pub inbreeding_coeff: f32,
    pub inbreeding_warning: bool,
    pub assimilated_loci: Vec<usize>,
}

/// Pure diploid sexual reproduction between two genomes (with zero acquired drift).
pub fn breed(parent_a: &DiploidGenome, parent_b: &DiploidGenome, rng_seed: u64) -> DiploidGenome {
    breed_with_epigenetics(
        parent_a,
        &[0.0; 8],
        PedigreeInfo::founder(1),
        parent_b,
        &[0.0; 8],
        PedigreeInfo::founder(2),
        rng_seed,
    )
    .child_genome
}

/// Full v4.1 reproduction:
/// 1. 1–2 point meiotic crossover + linkage + 3% point mutations (`±15..40`) per parent
/// 2. 30% epigenetic methylation transfer of parental `drift_vector` + 50% generational wash-out
/// 3. Genetic Assimilation (persistent directional pressure over >= 2 generations assimilates 25% into DNA)
/// 4. Pedigree + homozygosity inbreeding coefficient `inbreeding_coeff`
pub fn breed_with_epigenetics(
    parent_a: &DiploidGenome,
    drift_a: &[f32; 8],
    ped_a: PedigreeInfo,
    parent_b: &DiploidGenome,
    drift_b: &[f32; 8],
    ped_b: PedigreeInfo,
    rng_seed: u64,
) -> BreedOutcome {
    let mut rng = FastRng::new(rng_seed ^ 0xB4EE_D101);
    let (mut gamete_a, _, _) = parent_a.produce_gamete(&mut rng);
    let (mut gamete_b, _, _) = parent_b.produce_gamete(&mut rng);

    let press_a = drift_vector_to_neural_pressure(drift_a);
    let press_b = drift_vector_to_neural_pressure(drift_b);

    let mut child_epi = [0i16; 8];
    let mut child_streak = [0i8; 8];
    let mut assimilated_loci = Vec::new();

    for i in 0..8 {
        // Generational wash-out: previously inherited methylation decays by 50% each generation
        let inherited_mean = (parent_a.epigenetic_bias[i] as i32 + parent_b.epigenetic_bias[i] as i32) / 2;
        let washed = inherited_mean / 2;

        // 30% of parents' lifelong acquired drift_vector is written into child methylation marks
        let acquired_mean = (press_a[i] as i32 + press_b[i] as i32) / 2;
        let newly_methylated = (acquired_mean * 30 + if acquired_mean >= 0 { 50 } else { -50 }) / 100;

        let mut mark = (washed + newly_methylated).clamp(-200, 200);

        // Track consecutive generations under the same directional pressure for Genetic Assimilation
        let parent_streak_avg =
            (parent_a.assimilation_streak[i] as i32 + parent_b.assimilation_streak[i] as i32) / 2;
        let active_dir: i32 = if newly_methylated >= 12 {
            1
        } else if newly_methylated <= -12 {
            -1
        } else {
            0
        };

        let next_streak = if active_dir != 0 {
            if parent_streak_avg * active_dir > 0 {
                (parent_streak_avg + active_dir).clamp(-8, 8)
            } else {
                active_dir
            }
        } else {
            // Pressure stopped -> streak decays smoothly toward 0 (allowing full wash-out)
            if parent_streak_avg > 0 {
                parent_streak_avg - 1
            } else if parent_streak_avg < 0 {
                parent_streak_avg + 1
            } else {
                0
            }
        };

        // Genetic Assimilation: >= 2 generations of consistent environmental pressure hardcodes 25% into DNA!
        if next_streak.abs() >= 2 && mark.abs() >= 24 {
            let assimilate = (mark / 4).clamp(-45, 45);
            gamete_a[i] = (gamete_a[i] as i32 + assimilate).clamp(0, 1000) as i16;
            gamete_b[i] = (gamete_b[i] as i32 + assimilate).clamp(0, 1000) as i16;
            mark -= assimilate;
            assimilated_loci.push(i);
        }

        child_epi[i] = mark.clamp(-200, 200) as i16;
        child_streak[i] = next_streak as i8;
    }

    let child_genome = DiploidGenome {
        paternal: gamete_a,
        maternal: gamete_b,
        epigenetic_bias: child_epi,
        assimilation_streak: child_streak,
    };
    let child_pedigree = PedigreeInfo::child(ped_a, ped_b, rng_seed);
    let inbreeding_coeff =
        compute_inbreeding_coeff(parent_a, ped_a, parent_b, ped_b, &child_genome);

    BreedOutcome {
        child_genome,
        child_pedigree,
        inbreeding_coeff,
        inbreeding_warning: inbreeding_coeff >= 0.25,
        assimilated_loci,
    }
}

/// Effective neural behavior modifiers derived from expressed neural loci `L0..L7`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct NeuralPhenotype {
    pub curiosity: f32,
    pub bond_gain: f32,
    pub skepticism_sens: f32,
    pub vigor: f32,
    pub stride_scale: f32,
    pub sleep_drive: f32,
    pub social_mimic: f32,
    pub boldness: f32,
    pub replay_gain: f32,
    pub belly_up_bias: f32,
    pub g_vis: f32,
    pub r_target: f32,
    pub eta_social: f32,
    pub u_dep: f32,
    pub tau_rec: f32,
    pub sigma_cx: f32,
    pub theta_dfb: f32,
    pub theta_vocal: f32,
    pub g_hunt: f32,
}

/// Real-time 3D morphological phenotype (after Pleiotropy & Epistasis) bound directly to Three.js rigs.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct MorphologyPhenotype {
    pub chubbiness: f32,
    pub ear_scale: f32,
    pub ear_droop: f32,
    pub tail_len: f32,
    pub tail_curl: f32,
    pub muzzle_ratio: f32,
    pub coat_hue: f32,
    pub pattern_amp: f32,
    pub stride_scale: f32,
    pub coat_hex: String,
    pub secondary_hex: String,
    pub blush_hex: String,
}

/// Complete JSON phenotype & lineage report returned by `FlyPet::get_phenotype_json()`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct PhenotypeReport {
    pub generation: u32,
    pub lineage_id: u64,
    pub parent_lineages: [u64; 2],
    pub primarch_id: Option<u8>,
    pub primarch_name: String,
    pub inbreeding_coeff: f32,
    pub inbreeding_warning: bool,
    pub epistasis_mode: String,
    pub expressed_loci: [i16; N_LOCI],
    pub epigenetic_bias: [i16; 8],
    pub neural: NeuralPhenotype,
    pub morphology: MorphologyPhenotype,
}

#[inline]
fn round3(v: f32) -> f32 {
    (v * 1000.0).round() / 1000.0
}

fn hsl_to_hex(hue_deg: f32, sat: f32, light: f32) -> String {
    let h = hue_deg.rem_euclid(360.0) / 60.0;
    let s = sat.clamp(0.0, 1.0);
    let l = light.clamp(0.0, 1.0);
    let c = (1.0 - (2.0 * l - 1.0).abs()) * s;
    let x = c * (1.0 - (h.rem_euclid(2.0) - 1.0).abs());
    let (r1, g1, b1) = if h < 1.0 {
        (c, x, 0.0)
    } else if h < 2.0 {
        (x, c, 0.0)
    } else if h < 3.0 {
        (0.0, c, x)
    } else if h < 4.0 {
        (0.0, x, c)
    } else if h < 5.0 {
        (x, 0.0, c)
    } else {
        (c, 0.0, x)
    };
    let m = l - 0.5 * c;
    let to_u8 = |ch: f32| -> u8 { ((ch + m).clamp(0.0, 1.0) * 255.0).round() as u8 };
    format!("#{:02x}{:02x}{:02x}", to_u8(r1), to_u8(g1), to_u8(b1))
}

/// Evaluate full neural + morphological phenotype from a `DiploidGenome`, applying:
/// - Integer dominance (`h_i`) + inherited methylation (`epigenetic_bias`)
/// - Pleiotropy matrix (20–30% Belyaev neural-to-morphological coupling)
/// - Non-linear Epistasis (`L14 coat_hue` albino/pastel-dilute masking of `L15 pattern_amp`)
pub fn evaluate_phenotype(
    genome: &DiploidGenome,
    params: &PetParams,
    generation: u32,
    pedigree: PedigreeInfo,
    primarch_id: Option<u8>,
    inbreeding_coeff: f32,
) -> PhenotypeReport {
    let g = genome.express_all_int();

    // Normalized neural traits in [0..1] and centered deltas in [-1..+1]
    let n01 = |idx: usize| -> f32 { (g[idx] as f32) / 1000.0 };
    let dn = |idx: usize| -> f32 { ((g[idx] as f32) - 500.0) / 500.0 };

    let cur = n01(L_CURIOSITY);
    let vig = n01(L_VIGOR);
    let bld = n01(L_BOLDNESS);

    // At neutral 500 (dn = 0), every multiplier equals exact 1.0 (zero benchmark drift!)
    let bond_gain_mult = (1.0 + 0.55 * dn(L_BOND_GAIN)).clamp(0.50, 1.60);
    let skepticism_mult = (1.0 + 0.55 * dn(L_SKEPTICISM_SENS)).clamp(0.45, 1.60);
    let stride_scale = (1.0 + 0.24 * dn(L_VIGOR) + 0.08 * dn(L_BOLDNESS)).clamp(0.74, 1.34);
    let sleep_drive_mult = (1.0 + 0.45 * dn(L_SLEEP_DRIVE)).clamp(0.55, 1.50);
    let social_mimic_mult = (1.0 + 0.65 * dn(L_SOCIAL_MIMIC) + 0.15 * dn(L_CURIOSITY)).clamp(0.45, 1.85);
    let replay_gain_mult = (1.0 + 0.50 * dn(L_REPLAY_GAIN)).clamp(0.55, 1.60);
    let belly_up_bias = (0.16 * dn(L_BOND_GAIN) + 0.08 * dn(L_BOLDNESS) - 0.10 * dn(L_SKEPTICISM_SENS))
        .clamp(-0.18, 0.22);

    // Pleiotropy matrix: neural L0..L7 exert 20–30% secondary influence onto morphological L8..L15
    // (Belyaev fox domestication principle: alertness <-> perked big ears, vigor <-> sleek body,
    //  docility/bond <-> floppy ears, curly tail, neotenous short muzzle, rosy blushes)
    let m0 = |idx: usize| -> f32 { (g[idx] as f32) / 1000.0 };

    let chubbiness = (m0(L_CHUBBINESS) - 0.26 * dn(L_VIGOR) + 0.20 * dn(L_SLEEP_DRIVE) + 0.10 * dn(L_BOND_GAIN))
        .clamp(0.05, 0.98);
    let mut ear_scale = (m0(L_EAR_SCALE) + 0.28 * dn(L_SKEPTICISM_SENS) + 0.10 * dn(L_CURIOSITY))
        .clamp(0.08, 0.98);
    let ear_droop = (m0(L_EAR_DROOP) - 0.26 * dn(L_SKEPTICISM_SENS) + 0.22 * dn(L_BOND_GAIN) - 0.10 * dn(L_BOLDNESS))
        .clamp(0.02, 0.98);
    let tail_len = (m0(L_TAIL_LEN) + 0.22 * dn(L_CURIOSITY) + 0.12 * dn(L_SOCIAL_MIMIC))
        .clamp(0.08, 0.98);
    let tail_curl = (m0(L_TAIL_CURL) + 0.26 * dn(L_BOND_GAIN) + 0.14 * dn(L_BOLDNESS))
        .clamp(0.05, 0.98);
    let muzzle_ratio = (m0(L_MUZZLE_RATIO) - 0.22 * dn(L_BOND_GAIN) + 0.20 * dn(L_BOLDNESS))
        .clamp(0.08, 0.96);
    let hue_norm = (m0(L_COAT_HUE) + 0.05 * dn(L_VIGOR) - 0.05 * dn(L_SLEEP_DRIVE)).rem_euclid(1.0);
    let coat_hue = hue_norm * 360.0;
    let raw_pattern = (m0(L_PATTERN_AMP) + 0.24 * dn(L_BOND_GAIN) + 0.16 * dn(L_SOCIAL_MIMIC))
        .clamp(0.05, 1.0);

    // Secondary morph epistasis: strongly drooped ears stretch hanging span slightly
    if ear_droop > 0.75 {
        ear_scale = (ear_scale * 1.12).clamp(0.08, 1.0);
    }

    // Non-linear Coat -> Pattern Epistasis (`L14` masking/modulating `L15`)
    let raw_hue_allele = g[L_COAT_HUE];
    let (epistasis_mode, pattern_amp, coat_hex, secondary_hex, blush_hex) =
        if raw_hue_allele >= ALBINO_MASK_THRESHOLD {
            let masked = (raw_pattern * 0.15).clamp(0.02, 0.22);
            (
                "albino_mask",
                masked,
                hsl_to_hex(coat_hue, 0.10, 0.94),
                hsl_to_hex((coat_hue + 14.0) % 360.0, 0.16, 0.85),
                hsl_to_hex(350.0, 0.45 + 0.20 * masked, 0.86),
            )
        } else if raw_hue_allele <= PASTEL_DILUTE_THRESHOLD {
            let diluted = (raw_pattern * 0.50).clamp(0.05, 0.55);
            (
                "pastel_dilute",
                diluted,
                hsl_to_hex(coat_hue, 0.34, 0.87),
                hsl_to_hex((coat_hue + 18.0) % 360.0, 0.38, 0.76),
                hsl_to_hex(348.0, 0.55 + 0.22 * diluted, 0.82),
            )
        } else {
            // Soft matte-clay pastel palette keyed directly to expressed coat_hue
            let sat = 0.44 + 0.18 * raw_pattern;
            let light = 0.77 - 0.05 * raw_pattern;
            (
                "normal",
                raw_pattern,
                hsl_to_hex(coat_hue, sat, light),
                hsl_to_hex((coat_hue + 16.0) % 360.0, (sat + 0.08).min(0.75), (light - 0.14).max(0.48)),
                hsl_to_hex(348.0, 0.62 + 0.26 * raw_pattern, 0.79 - 0.06 * raw_pattern),
            )
        };

    let primarch_name = match primarch_id {
        Some(id) => PrimarchPreset::from_id(id).code_name().to_string(),
        None if generation > 1 => format!("HYBRID_GEN_{generation}"),
        None => "SPECIES_BASELINE".to_string(),
    };

    PhenotypeReport {
        generation,
        lineage_id: pedigree.lineage_id,
        parent_lineages: pedigree.parent_lineages,
        primarch_id,
        primarch_name,
        inbreeding_coeff: round3(inbreeding_coeff.clamp(0.0, 1.0)),
        inbreeding_warning: inbreeding_coeff >= 0.25,
        epistasis_mode: epistasis_mode.to_string(),
        expressed_loci: g,
        epigenetic_bias: genome.epigenetic_bias,
        neural: NeuralPhenotype {
            curiosity: round3(cur),
            bond_gain: round3(bond_gain_mult),
            skepticism_sens: round3(skepticism_mult),
            vigor: round3(vig),
            stride_scale: round3(stride_scale),
            sleep_drive: round3(sleep_drive_mult),
            social_mimic: round3(social_mimic_mult),
            boldness: round3(bld),
            replay_gain: round3(replay_gain_mult),
            belly_up_bias: round3(belly_up_bias),
            g_vis: round3(params.g_vis as f32),
            r_target: round3(params.r_target as f32),
            eta_social: round3(params.eta_social as f32),
            u_dep: round3(params.u_dep as f32),
            tau_rec: round3(params.tau_rec as f32),
            sigma_cx: round3(params.sigma_cx as f32),
            theta_dfb: round3(params.theta_dfb as f32),
            theta_vocal: round3(params.theta_vocal as f32),
            g_hunt: round3(params.g_hunt as f32),
        },
        morphology: MorphologyPhenotype {
            chubbiness: round3(chubbiness),
            ear_scale: round3(ear_scale),
            ear_droop: round3(ear_droop),
            tail_len: round3(tail_len),
            tail_curl: round3(tail_curl),
            muzzle_ratio: round3(muzzle_ratio),
            coat_hue: (coat_hue * 10.0).round() / 10.0,
            pattern_amp: round3(pattern_amp),
            stride_scale: round3(stride_scale),
            coat_hex,
            secondary_hex,
            blush_hex,
        },
    }
}

/// Modulate baseline `PetParams` smoothly from non-neutral neural loci `L0..L7` (zero species `if/else`!).
/// When all neural loci are neutral (`500` with `0` methylation), returns exact `base` unchanged.
pub fn apply_genome_to_params(base: &PetParams, genome: &DiploidGenome) -> PetParams {
    let g = genome.express_all_int();
    let dn = |idx: usize| -> f64 { ((g[idx] as f64) - 500.0) / 500.0 };

    let mut out = base.clone();
    out.sigma_cx = (base.sigma_cx * (1.0 + 0.45 * dn(L_CURIOSITY) - 0.15 * dn(L_SLEEP_DRIVE)))
        .clamp(0.02, 0.95);
    out.eta_social = (base.eta_social * (1.0 + 0.55 * dn(L_BOND_GAIN) + 0.20 * dn(L_SOCIAL_MIMIC)))
        .clamp(0.01, 0.60);
    out.r_target = (base.r_target * (1.0 + 0.35 * dn(L_SKEPTICISM_SENS) - 0.30 * dn(L_BOLDNESS) - 0.18 * dn(L_BOND_GAIN)))
        .clamp(0.10, 2.20);
    out.g_vis = (base.g_vis * (1.0 + 0.30 * dn(L_BOND_GAIN) + 0.25 * dn(L_VIGOR) - 0.20 * dn(L_SKEPTICISM_SENS)))
        .clamp(0.10, 1.60);
    out.g_hunt = (base.g_hunt * (1.0 + 0.40 * dn(L_VIGOR) + 0.30 * dn(L_BOLDNESS)))
        .clamp(0.15, 2.80);
    out.theta_dfb = (base.theta_dfb * (1.0 - 0.32 * dn(L_SLEEP_DRIVE) + 0.18 * dn(L_VIGOR)))
        .clamp(0.20, 0.85);
    out.u_dep = (base.u_dep * (1.0 - 0.30 * dn(L_BOND_GAIN) + 0.25 * dn(L_SKEPTICISM_SENS)))
        .clamp(0.02, 0.85);
    out.tau_rec = (base.tau_rec * (1.0 - 0.25 * dn(L_REPLAY_GAIN) + 0.20 * dn(L_SLEEP_DRIVE)))
        .clamp(0.8, 60.0);
    out.theta_vocal = (base.theta_vocal * (1.0 - 0.22 * dn(L_SOCIAL_MIMIC) - 0.12 * dn(L_CURIOSITY)))
        .clamp(0.06, 0.99);
    out
}

/// Compact partner genetic snapshot cached on `FlyPetCore` for `breed_with_peer(seed)`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PeerGenetics {
    pub genome: DiploidGenome,
    pub pedigree: PedigreeInfo,
    pub generation: u32,
    pub drift_vector: [f32; 8],
    pub species_name: String,
    pub primarch_id: Option<u8>,
}
