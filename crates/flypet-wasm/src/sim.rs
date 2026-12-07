//! Pure-Rust 1:1 port of FlyWire v783 352-unit 4-circuit pet connectome dynamics.
//!
//! Zero species `if dog / if cat` conditionals: Dog and Cat share identical biological
//! equations on the real extracted FlyWire v783 connectome and differ solely in 8 synaptic
//! tuning parameters (`PetParams`).

use std::collections::VecDeque;
use std::f64::consts::PI;
use std::sync::OnceLock;

use gear_cortex::pet_brain::{
    PetCognitionDecision, PetCognitiveKernel, PetCortexSummary, PetEnvSensors, PetTalkOutcome,
};
use gear_cortex::GearCortex;
use serde::{Deserialize, Serialize};

/// Real KO/EN colloquial dialogue brain distilled from `songys/Chatbot_data` + `DailyDialog`
/// via `gear-cortex` `/ingest-dialogue` -> `/babble` -> `/export-distilled`, parsed once per
/// WASM module via `OnceLock` and cloned per island pet for instant cold boot.
const DISTILLED_COLLOQUIAL_CORTEX_JSON: &str =
    include_str!("../assets/colloquial_distilled.json");

static DISTILLED_COLLOQUIAL_BASE: OnceLock<GearCortex> = OnceLock::new();

fn distilled_colloquial_base() -> &'static GearCortex {
    DISTILLED_COLLOQUIAL_BASE.get_or_init(|| {
        GearCortex::from_json(DISTILLED_COLLOQUIAL_CORTEX_JSON)
            .unwrap_or_else(|_| GearCortex::new(0x4745_4152_0008))
    })
}

use crate::connectome_data::{
    MASK_KC_APP, MASK_KC_AVD, N_UNITS, PN_KC_COL_IDX, PN_KC_NNZ, PN_KC_ROW_PTR, PN_KC_VAL,
    REAL_FLYWIRE_CONTACTS, REAL_FLYWIRE_EDGES, W_FLY_COL_IDX, W_FLY_NNZ, W_FLY_ROW_PTR, W_FLY_VAL,
    W_PFL3_DNA02, W_RING,
};
use crate::genetics::{
    apply_genome_to_params, breed_with_epigenetics, evaluate_phenotype, DiploidGenome,
    PedigreeInfo, PeerGenetics, PhenotypeReport, PrimarchPreset, LINEAGE_ID_MASK,
};

/// Single read-only FlyWire v783 352×352 connectome table loaded once via `OnceLock`
/// and shared across every island `FlyPet` instance in WASM memory.
#[derive(Debug)]
pub struct SharedConnectome {
    pub w_fly_row_ptr: &'static [u16],
    pub w_fly_col_idx: &'static [u16],
    pub w_fly_val: &'static [f32],
    pub w_ring: &'static [f32],
    pub w_pfl3_dna02: &'static [f32],
    pub pn_kc_row_ptr: &'static [u16],
    pub pn_kc_col_idx: &'static [u8],
    pub pn_kc_val: &'static [f32],
    pub mask_kc_app: &'static [f32],
    pub mask_kc_avd: &'static [f32],
}

static SHARED_CONNECTOME: OnceLock<SharedConnectome> = OnceLock::new();

pub fn shared_connectome() -> &'static SharedConnectome {
    SHARED_CONNECTOME.get_or_init(|| SharedConnectome {
        w_fly_row_ptr: &W_FLY_ROW_PTR,
        w_fly_col_idx: &W_FLY_COL_IDX,
        w_fly_val: &W_FLY_VAL,
        w_ring: &W_RING,
        w_pfl3_dna02: &W_PFL3_DNA02,
        pn_kc_row_ptr: &PN_KC_ROW_PTR,
        pn_kc_col_idx: &PN_KC_COL_IDX,
        pn_kc_val: &PN_KC_VAL,
        mask_kc_app: &MASK_KC_APP,
        mask_kc_avd: &MASK_KC_AVD,
    })
}

pub const N_EPG: usize = 16;
pub const N_PN: usize = 24;
pub const N_KC: usize = 160;
pub const N_MBON: usize = 6;
pub const KC_TOPK: usize = 12; // 12 / 160 = 7.5% APL divisive sparsity band (5-10%)

fn default_g_hunt() -> f64 {
    1.05
}

/// 9-parameter synaptic tuning matrix — ONLY difference between Dog and Cat!
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct PetParams {
    pub name: String,
    pub g_vis: f64,
    pub r_target: f64,
    pub eta_social: f64,
    pub u_dep: f64,
    pub tau_rec: f64,
    pub sigma_cx: f64,
    pub theta_dfb: f64,
    pub theta_vocal: f64,
    #[serde(default = "default_g_hunt")]
    pub g_hunt: f64,
}

impl Default for PetParams {
    fn default() -> Self {
        Self::dog()
    }
}

impl PetParams {
    pub fn dog() -> Self {
        Self {
            name: "Dog".to_string(),
            g_vis: 0.85,
            r_target: 0.20,
            eta_social: 0.15,
            u_dep: 0.05,
            tau_rec: 2.0,
            sigma_cx: 0.05,
            theta_dfb: 0.56,
            theta_vocal: 0.78,
            g_hunt: 1.05,
        }
    }

    pub fn cat() -> Self {
        Self {
            name: "Cat".to_string(),
            g_vis: 0.30,
            r_target: 1.10,
            eta_social: 0.03,
            u_dep: 0.45,
            tau_rec: 45.0,
            sigma_cx: 0.35,
            theta_dfb: 0.36,
            theta_vocal: 0.52,
            g_hunt: 1.65,
        }
    }

    pub fn rabbit() -> Self {
        Self {
            name: "Rabbit".to_string(),
            // Watchful: the furthest standoff, a hand is too much within seconds (PPL1 fires soonest), a moving toy
            // is no prey, and with the owner pulling least it is at the bowl at the least hunger. Kept equal to
            // `speciesRegistry.ts` (a test there compares them).
            g_vis: 0.18,
            r_target: 1.30,
            eta_social: 0.05,
            u_dep: 0.75,
            tau_rec: 30.0,
            sigma_cx: 0.22,
            theta_dfb: 0.42,
            theta_vocal: 0.88,
            g_hunt: 0.15,
        }
    }

    pub fn fox() -> Self {
        Self {
            name: "Fox".to_string(),
            // Curious and restless (the most heading noise), wary of a hand for long but soon back, and the keenest
            // hunter (the highest LC10a gain). Kept equal to `speciesRegistry.ts` (a test there compares them).
            g_vis: 0.50,
            r_target: 0.70,
            eta_social: 0.06,
            u_dep: 0.35,
            tau_rec: 9.0,
            sigma_cx: 0.55,
            theta_dfb: 0.50,
            theta_vocal: 0.64,
            g_hunt: 2.10,
        }
    }

    pub fn bird() -> Self {
        Self {
            name: "Bird".to_string(),
            g_vis: 0.78,
            r_target: 0.55,
            eta_social: 0.10,
            u_dep: 0.18,
            tau_rec: 10.0,
            sigma_cx: 0.28,
            theta_dfb: 0.44,
            theta_vocal: 0.09, // Low threshold -> frequent melodic chirping!
            g_hunt: 1.15,
        }
    }

    pub fn fish() -> Self {
        Self {
            name: "Fish".to_string(),
            g_vis: 0.42,
            r_target: 0.45,
            eta_social: 0.05,
            u_dep: 0.12,
            tau_rec: 8.0,
            sigma_cx: 0.30,
            theta_dfb: 0.50,
            theta_vocal: 0.99, // Silent underwater
            g_hunt: 0.90,
        }
    }

    pub fn from_preset_or_json(spec: &str) -> Result<Self, String> {
        let trimmed = spec.trim();
        let lower = trimmed.to_ascii_lowercase();
        if lower.is_empty() || lower == "dog" {
            return Ok(Self::dog());
        }
        if lower == "cat" {
            return Ok(Self::cat());
        }
        if lower == "rabbit" {
            return Ok(Self::rabbit());
        }
        if lower == "fox" {
            return Ok(Self::fox());
        }
        if lower == "bird" {
            return Ok(Self::bird());
        }
        if lower == "fish" {
            return Ok(Self::fish());
        }
        serde_json::from_str::<PetParams>(trimmed)
            .map_err(|e| format!("invalid preset or PetParams JSON: {e}"))
    }
}

/// Deterministic SplitMix64 + Box-Muller Gaussian PRNG (works identically on native & wasm32).
#[derive(Debug, Clone)]
pub struct FastRng {
    state: u64,
    spare: Option<f64>,
}

impl FastRng {
    pub fn new(seed: u64) -> Self {
        Self {
            state: seed.wrapping_add(0x9E37_79B9_7F4A_7C15),
            spare: None,
        }
    }

    #[inline]
    pub fn next_u64(&mut self) -> u64 {
        self.state = self.state.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.state;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }

    #[inline]
    pub fn next_f64(&mut self) -> f64 {
        // Uniform in (0, 1)
        let u = (self.next_u64() >> 11) as f64 * (1.0 / ((1u64 << 53) as f64));
        u.clamp(1e-12, 1.0 - 1e-12)
    }

    pub fn standard_normal(&mut self) -> f64 {
        if let Some(s) = self.spare.take() {
            return s;
        }
        let u1 = self.next_f64();
        let u2 = self.next_f64();
        let r = (-2.0 * u1.ln()).sqrt();
        let theta = 2.0 * PI * u2;
        self.spare = Some(r * theta.sin());
        r * theta.cos()
    }
}

/// Deterministic 6-of-24 sparse combinatorial PN sensory signature for any `user_id_hash`.
pub fn make_user_signature(user_id_hash: u32) -> [f64; N_PN] {
    let mut rng = FastRng::new(10007u64.wrapping_add(997u64.wrapping_mul(user_id_hash as u64)));
    let mut indices = [0usize; N_PN];
    for (i, slot) in indices.iter_mut().enumerate() {
        *slot = i;
    }
    // Partial Fisher-Yates for 6 distinct PNs
    for i in 0..6 {
        let j = i + ((rng.next_u64() as usize) % (N_PN - i));
        indices.swap(i, j);
    }
    let mut sig = [0.0f64; N_PN];
    for &idx in &indices[..6] {
        sig[idx] = 0.65 + 0.35 * rng.next_f64();
    }
    sig
}

/// Deterministic 6-of-24 sparse combinatorial PN sensory signature for a spoken word (`word_hash`),
/// using a distinct PRNG domain so word patterns remain orthogonal to user ID signatures.
pub fn make_word_signature(word_hash: u32) -> [f64; N_PN] {
    let mut rng = FastRng::new(0x574F_5244u64.wrapping_add(1301u64.wrapping_mul(word_hash as u64)));
    let mut indices = [0usize; N_PN];
    for (i, slot) in indices.iter_mut().enumerate() {
        *slot = i;
    }
    for i in 0..6 {
        let j = i + ((rng.next_u64() as usize) % (N_PN - i));
        indices.swap(i, j);
    }
    let mut sig = [0.0f64; N_PN];
    for &idx in &indices[..6] {
        sig[idx] = 0.70 + 0.30 * rng.next_f64();
    }
    sig
}

/// Default species vocalization hint used when `vocal_active` fires without a strongly bound learned word.
pub fn default_vocal_sound(species_name: &str) -> &'static str {
    match species_name.trim().to_ascii_lowercase().as_str() {
        "cat" => "야옹~",
        "rabbit" => "킁킁",
        "fox" => "캉캉!",
        "bird" => "짹짹!",
        "fish" => "뻐끔",
        _ => "멍!",
    }
}

/// Eligibility trace window (seconds) for classical conditioning between a heard word and reward/action.
pub const WORD_ELIGIBILITY_SECONDS: f64 = 5.0;
/// Duration (seconds) a recognized word sustains its WTA goal drive after being heard.
pub const WORD_DRIVE_SECONDS: f64 = 5.5;
/// Maximum number of strongest learned words persisted in `vocab`.
pub const MAX_VOCAB: usize = 24;
/// Maximum number of recent episodic memory tags retained in the ring buffer.
pub const MAX_EPISODES: usize = 8;
/// Maximum number of owner style tokens imprinted through repeated positive interaction.
pub const MAX_STYLE_TOKENS: usize = 6;
/// Maximum number of long-term semantic facts distilled from recurring episodes & transitions.
pub const MAX_SEMANTIC_FACTS: usize = 12;
/// Maximum number of weighted directed edges stored in the Stage 5 semantic causal graph.
pub const MAX_CAUSAL_GRAPH: usize = 32;
/// Number of canonical interaction events tracked in the v3.0 6×6 causal transition matrix.
pub const N_EVENTS: usize = 6;
pub const EVT_CALL: usize = 0;
pub const EVT_PET: usize = 1;
pub const EVT_TREAT: usize = 2;
pub const EVT_PLAY: usize = 3;
pub const EVT_FEED: usize = 4;
pub const EVT_RELIEVE: usize = 5;

/// Map each canonical event (`0..6`) to its corresponding WTA goal slot (`0=Owner, 1=Toy, 2=Food, 3=Door`).
#[inline]
pub fn event_to_slot(ev: usize) -> u8 {
    match ev {
        EVT_CALL | EVT_PET => SLOT_OWNER as u8,
        EVT_PLAY => SLOT_TOY as u8,
        EVT_TREAT | EVT_FEED => SLOT_FOOD as u8,
        EVT_RELIEVE => SLOT_DOOR as u8,
        _ => SLOT_OWNER as u8,
    }
}

/// Human-readable Korean label for canonical event indices (`0..6`).
#[inline]
pub fn event_name(ev: usize) -> &'static str {
    match ev {
        EVT_CALL => "부르기",
        EVT_PET => "쓰다듬기",
        EVT_TREAT => "간식",
        EVT_PLAY => "놀이",
        EVT_FEED => "식사",
        EVT_RELIEVE => "산책/배변",
        _ => "상호작용",
    }
}

/// One weighted directed edge in the Stage 5 long-term semantic causal graph (up to 32 stored).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct CausalEdge {
    pub cause: String,
    pub effect: String,
    pub weight: f32,
    pub valence: f32,
}

/// Stage 5 neuro-introspection readout surfacing internal RPE, fatigue, dominant drive & epigenetic drift.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct NeuroIntrospection {
    pub rpe: f32,
    pub synaptic_fatigue: f32,
    pub dominant_drive: String,
    pub drift_summary: String,
    pub drift_vector: [f32; 8],
}

/// One learned word entry persisted in compact state JSON & surfaced to BrainOverlay / Broca translator.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct VocabEntry {
    pub hash: u32,
    pub label: String,
    pub slot: u8,
    pub strength: f32,
}

/// Immediate synaptic readout returned by `hear_word(word_hash, raw_label)`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HearWordResult {
    pub hash: u32,
    pub label: String,
    pub matched_slot: Option<u8>,
    pub slot_scores: [f32; 4],
    pub strength: f32,
    pub vocab: Vec<VocabEntry>,
}

/// Ch24 (`CEBrain`) ring-attractor spectral stability metrics verified directly on exported `W_RING`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Ch24Stability {
    pub ch24_stable: bool,
    pub lam_dc_global_inh: f64,
    pub lam_f1_cos: f64,
    pub lam_f1_sin: f64,
    pub lam_f2_higher: f64,
    pub dt_over_tau_linf: f64,
}

pub fn verify_ch24_stability(dt: f64, tau_epg: f64) -> Ch24Stability {
    let mut thetas = [0.0f64; N_EPG];
    for (i, slot) in thetas.iter_mut().enumerate() {
        *slot = 2.0 * PI * (i as f64) / (N_EPG as f64);
    }
    let quad = |v: &[f64; N_EPG]| -> f64 {
        let mut acc = 0.0;
        for i in 0..N_EPG {
            let mut row = 0.0;
            for j in 0..N_EPG {
                row += (W_RING[i * N_EPG + j] as f64) * v[j];
            }
            acc += v[i] * row;
        }
        acc
    };

    let norm0 = (N_EPG as f64).sqrt();
    let norm1 = ((N_EPG as f64) / 2.0).sqrt();
    let mut e0 = [0.0f64; N_EPG];
    let mut c1 = [0.0f64; N_EPG];
    let mut s1 = [0.0f64; N_EPG];
    let mut c2 = [0.0f64; N_EPG];
    for i in 0..N_EPG {
        e0[i] = 1.0 / norm0;
        c1[i] = thetas[i].cos() / norm1;
        s1[i] = thetas[i].sin() / norm1;
        c2[i] = (2.0 * thetas[i]).cos() / norm1;
    }

    let lam_dc = quad(&e0);
    let lam_f1_cos = quad(&c1);
    let lam_f1_sin = quad(&s1);
    let lam_f2 = quad(&c2);

    let mut max_row_l1 = 0.0f64;
    for i in 0..N_EPG {
        let mut s = 0.0;
        for j in 0..N_EPG {
            s += (W_RING[i * N_EPG + j] as f64).abs();
        }
        if s > max_row_l1 {
            max_row_l1 = s;
        }
    }
    let dt_over_tau_linf = (dt / tau_epg) * max_row_l1;
    let stable = lam_dc < 0.0
        && lam_f1_cos.min(lam_f1_sin) > 1.0
        && lam_f2 < 0.75
        && dt_over_tau_linf < 1.0;

    Ch24Stability {
        ch24_stable: stable,
        lam_dc_global_inh: lam_dc,
        lam_f1_cos,
        lam_f1_sin,
        lam_f2_higher: lam_f2,
        dt_over_tau_linf,
    }
}

/// Instantaneous world stimulus fed into one simulation tick.
#[derive(Debug, Clone)]
pub struct Stimulus {
    pub owner_present: bool,
    pub owner_x: f64,
    pub owner_y: f64,
    pub door_x: f64,
    pub door_y: f64,
    pub pad_x: f64,
    pub pad_y: f64,
    pub bowl_x: f64,
    pub bowl_y: f64,
    pub food_amount: f64,
    pub toy_present: bool,
    pub toy_x: f64,
    pub toy_y: f64,
    pub toy_speed: f64,
    pub user_id_hash: Option<u32>,
    pub call_signal: f64,
    pub touch_signal: f64,
    pub food_signal: f64,
    pub play_signal: f64,
    pub startle_signal: f64,
    pub door_sound: f64,
    pub need_level: f64,
    pub relieve_signal: f64,
    /// The tick carries an interaction by its action code (`CALL`, `PET`, `TREAT`, `PLAY` or `STARTLE`), whatever its
    /// strength: it wakes a sleeping pet (see [`is_wake_action`]).
    pub wake_action: bool,
}

impl Default for Stimulus {
    fn default() -> Self {
        Self {
            owner_present: true,
            owner_x: 0.0,
            owner_y: 0.0,
            door_x: 3.0,
            door_y: 0.0,
            pad_x: 2.5,
            pad_y: -1.4,
            bowl_x: -2.0,
            bowl_y: 1.5,
            food_amount: 0.0,
            toy_present: false,
            toy_x: 0.0,
            toy_y: 0.0,
            toy_speed: 0.0,
            user_id_hash: Some(0),
            call_signal: 0.0,
            touch_signal: 0.0,
            food_signal: 0.0,
            play_signal: 0.0,
            startle_signal: 0.0,
            door_sound: 0.0,
            need_level: 0.15,
            relieve_signal: 0.0,
            wake_action: false,
        }
    }
}

/// Action code mapping for the compact JS `step(...)` API.
pub const ACTION_IDLE: u8 = 0;
pub const ACTION_CALL: u8 = 1;
pub const ACTION_PET: u8 = 2;
pub const ACTION_TREAT: u8 = 3;
pub const ACTION_PLAY: u8 = 4;
pub const ACTION_STARTLE: u8 = 5;
pub const ACTION_ABSENT: u8 = 6;
pub const ACTION_DOOR_REUNION: u8 = 7;
pub const ACTION_RELIEVE: u8 = 8;

/// Whether an action code is an interaction that wakes a sleeping pet: `CALL`, `PET`, `TREAT`, `PLAY` or `STARTLE`.
pub fn is_wake_action(action_code: u8) -> bool {
    (ACTION_CALL..=ACTION_STARTLE).contains(&action_code)
}

/// A toy moving faster than this (m/s) wakes a sleeping pet, as an interaction does.
pub const WAKE_TOY_SPEED: f64 = 0.3;
/// How much faster a pet goes and turns than the circuit's first tuning, which walked at a stroll. Its forward speed
/// and its turning rate are raised together, so it follows the same paths, sooner.
pub const PACE: f64 = 1.7;
/// A stimulus signal above this counts as an interaction for waking.
pub const WAKE_SIGNAL_MIN: f64 = 0.05;
/// The ExR1 arousal pulse an interaction or a moving toy injects: over the dFB wake threshold (0.35) at once.
pub const EXR1_WAKE_PULSE: f64 = 0.60;
/// How fast the injected ExR1 pulse fades (seconds).
pub const EXR1_PULSE_TAU: f64 = 0.6;
/// Woken by an interaction, sleep pressure is brought down to this share of the dFB threshold in force: under
/// `theta_dfb`, so the pet stays up to answer instead of dropping off again as the pulse fades.
pub const WAKE_PRESSURE_FRACTION: f64 = 0.5;
/// How long a pet stretches, standing where it lay, right after it wakes (seconds).
pub const WAKE_STRETCH_SECONDS: f64 = 1.8;
/// Biological sNPF hunger threshold required to initiate a new feeding bout at the food bowl.
/// Prevents satiated pets from immediately re-entering SEZ chewing while leftover kibble remains.
pub const SEZ_START_HUNGER: f64 = 0.18;
/// Satiety floor where an active SEZ feeding bout cleanly terminates.
pub const SEZ_STOP_HUNGER: f64 = 0.04;

/// WTA Goal Slot indices (`[Owner, Toy, Food, Door/Safe]`).
pub const SLOT_OWNER: usize = 0;
pub const SLOT_TOY: usize = 1;
pub const SLOT_FOOD: usize = 2;
pub const SLOT_DOOR: usize = 3;

/// v4.2 Orthogonal 4-Channel Motor Primitives (`ch_locomotion`, `ch_posture`, `ch_head_vocal`).
pub const LOCO_IDLE: u8 = 0;
pub const LOCO_HOP: u8 = 1;
pub const LOCO_SPIN_CW: u8 = 2;
pub const LOCO_SPIN_CCW: u8 = 3;
pub const LOCO_DASH_FWD: u8 = 4;
pub const LOCO_BACKSTEP: u8 = 5;
pub const LOCO_SIDE_SHUFFLE: u8 = 6;
pub const N_LOCOMOTION: u8 = 7;

pub const POSTURE_NEUTRAL: u8 = 0;
pub const POSTURE_SIT: u8 = 1;
pub const POSTURE_CROUCH: u8 = 2;
pub const POSTURE_BELLY_UP: u8 = 3;
pub const POSTURE_STRETCH: u8 = 4;
pub const POSTURE_STAND_TALL: u8 = 5;
pub const N_POSTURE: u8 = 6;

pub const HEAD_FOCUS: u8 = 0;
pub const HEAD_TILT: u8 = 1;
pub const HEAD_NOD: u8 = 2;
pub const HEAD_SHAKE_BODY: u8 = 3;
pub const HEAD_VOCAL_CHIRP: u8 = 4;
pub const HEAD_NUDGE_PROP: u8 = 5;
pub const N_HEAD_VOCAL: u8 = 6;

/// Fixed-size 8-slot integer ring buffer covering the 2.5-second (2500 ms) eligibility trace window.
pub const MOTOR_TRACE_SLOTS: usize = 8;
pub const MOTOR_TRACE_WINDOW_MS: u32 = 2500;
pub const MAX_MOTOR_SYNAPSES: usize = 24;
pub const MAX_MOTOR_HABITS: usize = 4;
pub const MOTOR_WEIGHT_MIN: i16 = -600;
pub const MOTOR_WEIGHT_MAX: i16 = 1200;

/// One fixed integer entry in the 8-slot 2.5-second motor eligibility trace ring buffer.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct MotorTraceSlot {
    pub timestamp_ms: u32,
    pub context_hash: u32,
    pub locomotion: u8,
    pub posture: u8,
    pub head_vocal: u8,
    pub valid: bool,
}

/// Associative integer synapse binding a sensory/word context to an orthogonal 3-channel motor tuple.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct MotorSynapse {
    pub context_hash: u32,
    pub locomotion: u8,
    pub posture: u8,
    pub head_vocal: u8,
    pub weight: i16,
    pub consolidated: bool,
}

/// Compact summary returned by `clicker_reward()` and `clicker_correct()`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ClickerResult {
    pub kind: String,
    pub affected: u8,
    pub delta_total: i32,
    pub pam: f32,
    pub ppl1: f32,
    pub skepticism: f32,
    pub active_combo: [u8; 3],
    pub habits: Vec<MotorSynapse>,
}

/// Full brain + behavioral snapshot returned from `FlyPet::step(...)` / `step_v2(...)`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StepSnapshot {
    pub x: f64,
    pub y: f64,
    pub heading: f64,
    pub epg_heading: f64,
    pub bump_r: f64,
    pub gaze_err_deg: f64,
    pub dist_owner: f64,
    pub dist_door: f64,
    pub speed: f64,
    pub omega: f64,
    pub behavior_state: String,
    pub valence: f64,
    pub pam: f64,
    pub ppl1: f64,
    pub x_hab: f64,
    pub x_touch: f64,
    pub x_hab_toy: f64,
    pub lc10a: f64,
    pub holding_toy: bool,
    pub toy_x: f64,
    pub toy_y: f64,
    pub hunger: f64,
    pub snpf: f64,
    pub food_amount: f64,
    pub sez_active: bool,
    pub sez_osc: f64,
    pub bladder: f64,
    pub gaze_alert_target: String,
    pub u_wta: [f32; 4],
    pub wta_winner: u8,
    pub is_darting: bool,
    pub overstim: f64,
    pub is_sleeping: bool,
    /// Seconds left of the stretch a pet makes right after it wakes: [`WAKE_STRETCH_SECONDS`] on the tick `is_sleeping`
    /// goes from true to false, counting down to 0. The pet stands where it lay until it is over.
    pub wake_stretch_remaining: f64,
    pub sleep_pressure: f64,
    pub exr1: f64,
    pub arousal: f64,
    pub need: f64,
    pub vocal_active: bool,
    pub cpg_wave: f64,
    pub tail_amp: f64,
    pub purr_amp: f64,
    pub tail_osc: f64,
    pub purr_osc: f64,
    pub vocal: f64,
    pub mbon_app: f64,
    pub mbon_avd: f64,
    pub dna02_l: f64,
    pub dna02_r: f64,
    pub kc_sparsity_pct: f64,
    pub epg_ring: Vec<f32>,
    pub epg: Vec<f32>,
    pub delta7: Vec<f32>,
    pub kc_active_idx: Vec<u16>,
    pub kc_active_val: Vec<f32>,
    /// v2.5 pure-connectome language output: strongest bound word for active WTA slot (or species vocal sound) when `vocal_active`.
    pub utterance_hint: String,
    /// Last spoken word currently tracked in eligibility/comprehension memory.
    pub heard_word: String,
    /// Matched WTA slot (`0=Owner, 1=Toy, 2=Food, 3=Door`) if the heard word crossed synaptic comprehension threshold.
    pub matched_slot: Option<u8>,
    /// Top-16 learned words ordered by synaptic strength.
    pub vocab: Vec<VocabEntry>,
    /// v2.6/v3.0 synaptic language maturity stage (`0`: babble, `1`: 2-word, `2`: short sentence, `3`: episodic dialogue, `4`: predictive/semantic).
    pub language_stage: u8,
    /// v2.6 continuous synaptic language maturity index (`0.0..=1.0`).
    pub language_maturity: f32,
    /// v2.6 recent episodic memory ring buffer (up to 8 compact event tags).
    pub recent_episodes: Vec<String>,
    /// v2.7 competing biological drive conflict code (`""` or `"sleepy_and_hungry"`, `"play_vs_hungry"`, `"tired_of_touch"`, `"want_owner_but_wary"`, `"urgent_bladder_play"`).
    pub drive_conflict: String,
    /// v2.7 curiosity / ask-back index (`0.0..=1.0`) driven by `sigma_cx`, arousal, and novelty.
    pub curiosity: f32,
    /// v2.7 owner speech style tokens imprinted via repeated positive interaction (up to 6).
    pub style_tokens: Vec<String>,
    /// v3.0 long-term attachment depth (`0.0..=1.0`), slow accumulation with ultra-slow decay.
    pub bond_depth: f32,
    /// v3.0 emergent active affection state: `"none" | "nudge" | "belly_up" | "cuddle" | "gift_bring"`.
    pub affection_behavior: String,
    /// v3.0 inferred owner behavioral state: `"playful" | "calm" | "away"`.
    pub owner_state: String,
    /// v3.0 causal sequence predicted WTA slot (`0=Owner, 1=Toy, 2=Food, 3=Door`) when `P(next|prev) > 0.55`.
    pub anticipated_slot: Option<u8>,
    /// v3.0 two-stage instrumental recruitment state (approach owner to nudge/vocal, then lead to bowl/door).
    pub recruitment_active: bool,
    /// v3.0 long-term semantic facts distilled from recurring episodes & causal transitions (up to 12).
    pub semantic_facts: Vec<String>,
    /// v4.0 salient episode replayed during sleep and surfaced upon waking (`None` while asleep or faded).
    pub last_dream: Option<String>,
    /// v4.0 instantaneous causal prediction error (`0.0..=1.0`) when an expected slot does not occur within 8 s.
    pub prediction_error: f32,
    /// v4.0 accumulated metacognitive skepticism (`0.0..=1.0`); `> 0.5` raises `r_target` & sets `expectation_broken`.
    pub skepticism: f32,
    /// v4.0 true when `skepticism > 0.5` after repeated or high-confidence broken expectations.
    pub expectation_broken: bool,
    /// v4.0 normalized epigenetic personality drift (`0.0..=1.0`) relative to initial `base_params` (±25% band).
    pub personality_drift: f32,
    /// v4.0 social bond accumulated with nearby peers (`0.0..=1.0`) via `observe_peer(...)`.
    pub peer_bond: f32,
    /// Stage 5 top-8 weighted directed causal edges from the 32-edge semantic causal graph.
    pub causal_edges: Vec<CausalEdge>,
    /// Stage 5 transparent self-introspection readout (RPE, fatigue, dominant drive & drift summary).
    pub neuro_introspection: NeuroIntrospection,
    /// v4.1 genetic generation number (`1` = founder/Primarch, `2+` = bred descendant).
    pub generation: u32,
    /// v4.1 unique 52-bit genetic lineage ID.
    pub lineage_id: u64,
    /// v4.1 Wright-style inbreeding coefficient (`0.0..=1.0`).
    pub inbreeding_coeff: f32,
    /// v4.1 optional Primarch founder preset ID (`0=Solar, 1=Luna, 2=Terra, 3=Aether`).
    pub primarch_id: Option<u8>,
    /// v4.2 Orthogonal motor channel 1: locomotion (`0:Idle, 1:Hop, 2:SpinCw, 3:SpinCcw, 4:DashFwd, 5:Backstep, 6:SideShuffle`).
    pub ch_locomotion: u8,
    /// v4.2 Orthogonal motor channel 2: posture (`0:Neutral, 1:Sit, 2:Crouch, 3:BellyUp, 4:Stretch, 5:StandTall`).
    pub ch_posture: u8,
    /// v4.2 Orthogonal motor channel 3: head/vocal (`0:Focus, 1:HeadTilt, 2:HeadNod, 3:ShakeBody, 4:VocalChirp, 5:NudgeProp`).
    pub ch_head_vocal: u8,
    /// v4.2 Orthogonal motor channel 4: genetic kinetics amplitude/tempo (`vigor`, `chubbiness`, `sleep_drive`).
    pub ch_style_amp: f32,
    /// v4.2 Progress `0.0..=1.0` through the currently executing 4-channel combination bout.
    pub motor_progress: f32,
    /// v4.2 Top-4 learned/sleep-consolidated emergent motor habits for minimal UI badges.
    pub motor_habits: Vec<MotorSynapse>,
}

fn is_false(v: &bool) -> bool {
    !*v
}
fn default_generation() -> u32 {
    1
}
fn is_gen_one(v: &u32) -> bool {
    *v <= 1
}
fn is_zero_u64(v: &u64) -> bool {
    *v == 0
}
fn is_zero_pair_u64(v: &[u64; 2]) -> bool {
    v[0] == 0 && v[1] == 0
}
fn is_zero_quad_u64(v: &[u64; 4]) -> bool {
    v[0] == 0 && v[1] == 0 && v[2] == 0 && v[3] == 0
}

fn default_milli_1000() -> u16 {
    1000
}
fn default_hunger_milli() -> u16 {
    250
}
fn default_bladder_milli() -> u16 {
    100
}
fn default_bond_milli() -> u16 {
    50
}
fn is_default_bond_milli(v: &u16) -> bool {
    *v == 50
}
fn is_zero_u16(v: &u16) -> bool {
    *v == 0
}
fn default_u_wta_milli() -> [u16; 4] {
    [500, 0, 0, 0]
}

fn clamp_epigenetic(val: f64, base: f64, abs_min: f64, abs_max: f64) -> f64 {
    let lo = (base * 0.75).max(abs_min);
    let hi = (base * 1.25).min(abs_max);
    if lo <= hi {
        val.clamp(lo, hi)
    } else {
        base.clamp(abs_min, abs_max)
    }
}

fn params_to_base_milli(p: &PetParams) -> [u16; 8] {
    let m = |v: f64| -> u16 { (v.clamp(0.0, 65.0) * 1000.0).round() as u16 };
    [
        m(p.g_vis),
        m(p.r_target),
        m(p.eta_social),
        m(p.u_dep),
        m(p.tau_rec),
        m(p.sigma_cx),
        m(p.theta_dfb),
        m(p.g_hunt),
    ]
}

fn apply_base_milli(base: &mut PetParams, arr: [u16; 8]) {
    base.g_vis = (arr[0] as f64 / 1000.0).clamp(0.05, 2.0);
    base.r_target = (arr[1] as f64 / 1000.0).clamp(0.05, 3.0);
    base.eta_social = (arr[2] as f64 / 1000.0).clamp(0.005, 0.8);
    base.u_dep = (arr[3] as f64 / 1000.0).clamp(0.01, 0.95);
    base.tau_rec = (arr[4] as f64 / 1000.0).clamp(0.2, 65.0);
    base.sigma_cx = (arr[5] as f64 / 1000.0).clamp(0.01, 1.0);
    base.theta_dfb = (arr[6] as f64 / 1000.0).clamp(0.1, 0.95);
    base.g_hunt = (arr[7] as f64 / 1000.0).clamp(0.1, 3.0);
}

/// Compact ~1.5 KB JSON persistence schema (v2 with full v1 backward compatibility via `#[serde(default)]`).
#[derive(Debug, Clone, Serialize, Deserialize)]
struct PersistedState {
    v: u8,
    p: PetParams,
    pos: [f32; 2],
    hdg: f32,
    xh: [u16; 4],
    sp: u16,
    slp: bool,
    ovm: i16,
    nd: u16,
    #[serde(default = "default_hunger_milli")]
    hg: u16,
    #[serde(default = "default_bladder_milli")]
    bl: u16,
    #[serde(default = "default_milli_1000")]
    xht: u16,
    #[serde(default = "default_u_wta_milli")]
    wta: [u16; 4],
    /// 160 KC -> MBON_app plastic synaptic weights in milli-units (1000 = 1.000).
    wa: Vec<u16>,
    /// 160 KC -> MBON_avd plastic synaptic weights in milli-units (1000 = 1.000).
    wv: Vec<u16>,
    /// v2.5 sparse non-zero KC -> WTA slot weights `(kc_idx, slot, milli_weight)` (backward-compatible via `#[serde(default)]`).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    wks: Vec<(u16, u8, u16)>,
    /// v2.5 top-16 learned vocabulary entries (backward-compatible via `#[serde(default)]`).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    vocab: Vec<VocabEntry>,
    /// v2.6 episodic memory ring buffer (up to 8 event tags, backward-compatible via `#[serde(default)]`).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    ep: Vec<String>,
    /// v2.7 imprinted owner style tokens (up to 6, backward-compatible via `#[serde(default)]`).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    st: Vec<String>,
    /// v3.0 long-term bond depth in milli-units (`0..=1000`, backward-compatible via `#[serde(default)]`).
    #[serde(default = "default_bond_milli", skip_serializing_if = "is_default_bond_milli")]
    bd: u16,
    /// v3.0 sparse non-zero 6×6 causal event transitions `(from_ev, to_ev, tenth_weight)`.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    tr: Vec<(u8, u8, u16)>,
    /// v3.0 long-term semantic facts (up to 12, backward-compatible via `#[serde(default)]`).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    sf: Vec<String>,
    /// v4.0 baseline epigenetic knobs `[g_vis, r_target, eta_social, u_dep, tau_rec, sigma_cx, theta_dfb, g_hunt]` in milli-units.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    bp: Option<[u16; 8]>,
    /// v4.0 epigenetic personality drift in milli-units (`0..=1000`).
    #[serde(default, skip_serializing_if = "is_zero_u16")]
    pd: u16,
    /// v4.0 metacognitive skepticism in milli-units (`0..=1000`).
    #[serde(default, skip_serializing_if = "is_zero_u16")]
    sk: u16,
    /// v4.0 peer social bond in milli-units (`0..=1000`).
    #[serde(default, skip_serializing_if = "is_zero_u16")]
    pb: u16,
    /// v4.0 signed epigenetic drift summary vector (per-mille of base_params, `-250..=+250`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    dv: Option<[i16; 8]>,
    /// Stage 5 semantic causal graph as compact tuples `(cause, effect, centi_weight, milli_valence)` (up to 32).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    cg: Vec<(String, String, u16, i16)>,
    /// Stage 5 explicit unlock flag (backward-compatible via `#[serde(default)]`).
    #[serde(default, skip_serializing_if = "is_false")]
    s5: bool,
    /// v4.1 16-locus diploid chromosome (backward-compatible via `#[serde(default)]`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    genome: Option<DiploidGenome>,
    /// v4.1 genetic generation (`1` = founder, `2+` = bred child).
    #[serde(default = "default_generation", skip_serializing_if = "is_gen_one")]
    generation: u32,
    /// v4.1 52-bit lineage ID.
    #[serde(default, skip_serializing_if = "is_zero_u64")]
    lineage_id: u64,
    /// v4.1 parent lineage IDs `[parent_a, parent_b]`.
    #[serde(default, skip_serializing_if = "is_zero_pair_u64")]
    parent_lineages: [u64; 2],
    /// v4.1 grandparent lineage IDs for multi-generation pedigree inbreeding calculation.
    #[serde(default, skip_serializing_if = "is_zero_quad_u64")]
    grandparent_lineages: [u64; 4],
    /// v4.1 optional Primarch founder ID (`0..=3`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    primarch_id: Option<u8>,
    /// v4.1 Wright-style inbreeding coefficient (`0.0..=1.0`, always present on Primarch/offspring exports).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    inbreeding_coeff: Option<f32>,
    /// v4.1 true when `inbreeding_coeff >= 0.25`.
    #[serde(default, skip_serializing_if = "is_false")]
    inbreeding_warning: bool,
    /// v4.2 top-4 sleep-consolidated long-term motor habits `(context_hash, loco, posture, head, weight)`.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    mh: Vec<(u32, u8, u8, u8, i16)>,
    /// v4.2 learned emergent motor synapses `(context_hash, loco, posture, head, weight)`.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    ms: Vec<(u32, u8, u8, u8, i16)>,
}

/// Core 352-neuron FlyWire v783 pet connectome simulation engine (v4.0).
#[derive(Debug, Clone)]
pub struct FlyPetCore {
    pub connectome: &'static SharedConnectome,
    pub params: PetParams,
    /// v4.0 initial epigenetic anchor knobs (±25% drift reference).
    pub base_params: PetParams,
    pub rng: FastRng,
    pub tau_epg: f64,
    pub tau_forget: f64,
    pub eta_food: f64,
    pub eta_averse: f64,

    // Spatial kinematics & allocentric PFNd/v memory
    pub pos: [f64; 2],
    pub heading: f64,
    pub speed: f64,
    pub omega: f64,
    pub pfnd_pos: [f64; 2],
    pub mem_owner_pos: [f64; 2],
    pub mem_door_pos: [f64; 2],

    // CX & 4-slot FB/hDeltaB WTA state
    pub epg: [f64; N_EPG],
    pub delta7: [f64; N_EPG],
    pub hdeltab: [f64; N_EPG],
    pub pfl3: [f64; 12],
    pub pfl2: [f64; 4],
    pub dna02: [f64; 2],
    pub u_wta: [f64; 4], // [Owner, Toy, Food, Door/Safe]

    // MB plasticity & Tsodyks-Markram habituation state
    pub x_hab: [f64; 4], // [touch, play, call, food]
    pub x_hab_toy: f64,
    pub w_kc_app: [f64; N_KC],
    pub w_kc_avd: [f64; N_KC],
    pub kc: [f64; N_KC],
    pub mbon_app: [f64; N_MBON],
    pub mbon_avd: [f64; N_MBON],
    pub pam_last: f64,
    pub ppl1_last: f64,
    pub absence_time: f64,
    pub last_owner_present: bool,
    pub reunion_boost: f64,
    pub overstim_timer: f64,
    pub startle_timer: f64,
    pub valence: f64,
    pub owner_valence_mem: f64,

    // v2: LC10a visual hunting state
    pub lc10a: f64,
    pub toy_present: bool,
    pub toy_pos: [f64; 2],
    pub toy_speed: f64,
    pub holding_toy: bool,
    pub fetch_deliveries: u32,

    // v2: SEZ / sNPF / NPF feeding & energy state
    pub hunger: f64,
    pub food_amount: f64,
    pub sez_active: bool,
    pub cpg_phase_sez: f64,

    // v2: Bladder / walk physiological need & 1 Hz gaze alternation
    pub bladder: f64,
    pub gaze_alt_phase: f64,
    pub pad_pos: [f64; 2],
    pub relieve_boost: f64,

    // Sleep / Arousal / Need state
    pub sleep_pressure: f64,
    pub is_sleeping: bool,
    pub exr1: f64,
    /// The injected ExR1 arousal pulse (an interaction, a moving toy), fading with [`EXR1_PULSE_TAU`].
    pub exr1_pulse: f64,
    /// Seconds left of the stretch after waking (see [`StepSnapshot::wake_stretch_remaining`]).
    pub wake_stretch_remaining: f64,
    pub arousal: f64,
    pub need_level: f64,

    // Anti-phase CPG phases
    pub cpg_phase_tail: f64,
    pub cpg_phase_purr: f64,
    pub cpg_vocal: f64,
    pub door_pos: [f64; 2],
    pub bowl_pos: [f64; 2],

    // v2.5: Pure-connectome word conditioning (PN -> KC 7.5% -> 5s eligibility trace -> w_kc_slot[160][4])
    pub e_word_kc: [f64; N_KC],
    pub w_kc_slot: [[f64; 4]; N_KC],
    pub word_eligibility_timer: f64,
    pub word_drive_timer: f64,
    pub word_wta_drive: [f64; 4],
    pub last_heard_hash: Option<u32>,
    pub last_heard_label: String,
    pub last_heard_kc: [f64; N_KC],
    pub matched_word_slot: Option<u8>,
    pub food_just_filled_timer: f64,
    pub vocab: Vec<VocabEntry>,
    /// v2.6 episodic memory ring buffer (max 8 recent life events).
    pub episodic_memory: VecDeque<String>,
    /// v2.7 active social actor label (e.g. "주인", "이웃 A") for Who+What episodic tagging.
    pub active_actor_label: String,
    /// v2.7 imprinted owner speech style tokens (max 6).
    pub style_tokens: Vec<String>,
    style_counts: Vec<(u32, String, u16)>,

    // v3.0: Long-term bond, causal sequence prediction, owner state, 2-stage recruitment & semantic memory
    pub bond_depth: f64,
    pub event_transitions: [[f32; N_EVENTS]; N_EVENTS],
    pub last_event_id: Option<u8>,
    prev_tick_event: Option<u8>,
    since_last_event_s: f64,
    event_counts: [u16; N_EVENTS],
    reunion_count: u16,
    prev_owner_pos: [f64; 2],
    owner_pos_initialized: bool,
    owner_motion_ema: f64,
    pub owner_idle_timer: f64,
    pub recruitment_active: bool,
    pub recruitment_phase: u8,
    pub recruitment_timer: f64,
    pub semantic_facts: Vec<String>,

    // v4.0: Sleep replay & dreams, prediction-error metacognition, epigenetic drift & peer contagion
    episode_salience: VecDeque<f32>,
    sleep_replay_timer: f64,
    pending_dream: Option<String>,
    pub last_dream: Option<String>,
    last_dream_timer: f64,
    pending_anticipation_slot: Option<u8>,
    pending_anticipation_prob: f64,
    pending_anticipation_timer: f64,
    pub prediction_error: f64,
    pub skepticism: f64,
    pub trust_boost: f64,
    pub peer_bond: f64,
    pub last_peer_valence: f64,

    // Stage 5: Long-term semantic causal graph (up to 32 edges) & explicit unlock toggle
    pub causal_graph: Vec<CausalEdge>,
    pub stage5_unlocked: bool,

    // v4.1: Modern Genetics (16-locus diploid chromosome, pedigree, Primarch founder & peer partner cache)
    pub genome: DiploidGenome,
    pub generation: u32,
    pub lineage_id: u64,
    pub pedigree: PedigreeInfo,
    pub primarch_id: Option<u8>,
    pub inbreeding_coeff: f32,
    pub genome_custom: bool,
    pub last_peer_genetics: Option<PeerGenetics>,
    pub last_peer_id_hash: Option<u32>,

    // v4.2: 4-Channel Orthogonal Emergent Motor Engine, 2.5s Eligibility Trace & Universal Clicker
    motor_rng: FastRng,
    pub sim_time_ms: u32,
    sim_time_rem_s: f64,
    pub motor_trace: [MotorTraceSlot; MOTOR_TRACE_SLOTS],
    motor_trace_head: usize,
    pub motor_synapses: Vec<MotorSynapse>,
    pub motor_habits: Vec<MotorSynapse>,
    pub active_ch_loco: u8,
    pub active_ch_posture: u8,
    pub active_ch_head: u8,
    pub active_motor_context: u32,
    motor_babble_active: bool,
    motor_elapsed: f64,
    motor_duration: f64,
    motor_cooldown: f64,
    motor_settled_timer: f64,
    word_motor_trigger: bool,
    clicker_pam_pulse: f64,
    clicker_ppl1_pulse: f64,

    // v5.0: Embedded `gear-cortex` v0.7 pure-integer cognitive kernel (Thalamus, Basal Ganglia,
    // Hippocampus CA3, Cerebellum & 2-tier BrocaArea), lazily grounded and persisted separately
    // so `export_state_json()` stays strictly compact (~1.5 KB).
    pub pet_cortex: Option<PetCognitiveKernel>,
    pet_cortex_seed: u64,
}

impl FlyPetCore {
    pub fn new(params: PetParams, seed: u64) -> Self {
        let init_pos = [1.5, 0.5];
        let init_heading = PI;
        let mut epg = [0.0f64; N_EPG];
        let mut max_e = 1e-12f64;
        for (i, slot) in epg.iter_mut().enumerate() {
            let th = 2.0 * PI * (i as f64) / (N_EPG as f64);
            let v = (th - init_heading).cos().max(0.0);
            *slot = v;
            if v > max_e {
                max_e = v;
            }
        }
        for v in &mut epg {
            *v /= max_e;
        }

        let base_params = params.clone();
        let genome = DiploidGenome::for_species(&params.name, seed);
        let lineage_id = ((seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) ^ 0x464C_5950_4554)
            & LINEAGE_ID_MASK)
            .max(1);
        let pedigree = PedigreeInfo::founder(lineage_id);
        Self {
            connectome: shared_connectome(),
            params,
            base_params,
            rng: FastRng::new(seed),
            tau_epg: 0.12,
            tau_forget: 3600.0,
            eta_food: 0.12,
            eta_averse: 0.18,
            pos: init_pos,
            heading: init_heading,
            speed: 0.0,
            omega: 0.0,
            pfnd_pos: init_pos,
            mem_owner_pos: [0.0, 0.0],
            mem_door_pos: [3.0, 0.0],
            epg,
            delta7: [0.0; N_EPG],
            hdeltab: [0.0; N_EPG],
            pfl3: [0.0; 12],
            pfl2: [0.0; 4],
            dna02: [0.0; 2],
            u_wta: [0.8, 0.0, 0.0, 0.0],
            x_hab: [1.0; 4],
            x_hab_toy: 1.0,
            w_kc_app: [1.0; N_KC],
            w_kc_avd: [1.0; N_KC],
            kc: [0.0; N_KC],
            mbon_app: [0.0; N_MBON],
            mbon_avd: [0.0; N_MBON],
            pam_last: 0.0,
            ppl1_last: 0.0,
            absence_time: 0.0,
            last_owner_present: true,
            reunion_boost: 0.0,
            overstim_timer: 0.0,
            startle_timer: 0.0,
            valence: 0.0,
            owner_valence_mem: 0.0,
            lc10a: 0.0,
            toy_present: false,
            toy_pos: [0.0, 0.0],
            toy_speed: 0.0,
            holding_toy: false,
            fetch_deliveries: 0,
            hunger: 0.25,
            food_amount: 0.0,
            sez_active: false,
            cpg_phase_sez: 0.0,
            bladder: 0.10,
            gaze_alt_phase: 0.0,
            pad_pos: [2.5, -1.4],
            relieve_boost: 0.0,
            sleep_pressure: 0.20,
            is_sleeping: false,
            exr1: 0.0,
            exr1_pulse: 0.0,
            wake_stretch_remaining: 0.0,
            arousal: 0.50,
            need_level: 0.15,
            cpg_phase_tail: 0.0,
            cpg_phase_purr: 0.0,
            cpg_vocal: 0.0,
            door_pos: [3.0, 0.0],
            bowl_pos: [-2.0, 1.5],
            e_word_kc: [0.0; N_KC],
            w_kc_slot: [[0.0; 4]; N_KC],
            word_eligibility_timer: 0.0,
            word_drive_timer: 0.0,
            word_wta_drive: [0.0; 4],
            last_heard_hash: None,
            last_heard_label: String::new(),
            last_heard_kc: [0.0; N_KC],
            matched_word_slot: None,
            food_just_filled_timer: 0.0,
            vocab: Vec::new(),
            episodic_memory: VecDeque::with_capacity(MAX_EPISODES),
            active_actor_label: String::new(),
            style_tokens: Vec::new(),
            style_counts: Vec::new(),
            bond_depth: 0.05,
            event_transitions: [[0.0; N_EVENTS]; N_EVENTS],
            last_event_id: None,
            prev_tick_event: None,
            since_last_event_s: 99.0,
            event_counts: [0; N_EVENTS],
            reunion_count: 0,
            prev_owner_pos: [0.0, 0.0],
            owner_pos_initialized: false,
            owner_motion_ema: 0.0,
            owner_idle_timer: 0.0,
            recruitment_active: false,
            recruitment_phase: 0,
            recruitment_timer: 0.0,
            semantic_facts: Vec::new(),
            episode_salience: VecDeque::with_capacity(MAX_EPISODES),
            sleep_replay_timer: 0.0,
            pending_dream: None,
            last_dream: None,
            last_dream_timer: 0.0,
            pending_anticipation_slot: None,
            pending_anticipation_prob: 0.0,
            pending_anticipation_timer: 0.0,
            prediction_error: 0.0,
            skepticism: 0.0,
            trust_boost: 0.0,
            peer_bond: 0.0,
            last_peer_valence: 0.0,
            causal_graph: Vec::new(),
            stage5_unlocked: false,
            genome,
            generation: 1,
            lineage_id,
            pedigree,
            primarch_id: None,
            inbreeding_coeff: 0.0,
            genome_custom: false,
            last_peer_genetics: None,
            last_peer_id_hash: None,
            motor_rng: FastRng::new(seed ^ 0x4D4F_544F_5234),
            sim_time_ms: 0,
            sim_time_rem_s: 0.0,
            motor_trace: [MotorTraceSlot::default(); MOTOR_TRACE_SLOTS],
            motor_trace_head: 0,
            motor_synapses: Vec::new(),
            motor_habits: Vec::new(),
            active_ch_loco: LOCO_IDLE,
            active_ch_posture: POSTURE_NEUTRAL,
            active_ch_head: HEAD_FOCUS,
            active_motor_context: 0,
            motor_babble_active: false,
            motor_elapsed: 0.0,
            motor_duration: 1.4,
            motor_cooldown: 2.4,
            motor_settled_timer: 0.0,
            word_motor_trigger: false,
            clicker_pam_pulse: 0.0,
            clicker_ppl1_pulse: 0.0,
            pet_cortex: None,
            pet_cortex_seed: seed ^ 0x4745_4152_0007,
        }
    }

    /// v4.1 Spawn one of the 4 founder Primarchs (`0=Solar, 1=Luna, 2=Terra, 3=Aether`).
    pub fn spawn_primarch(preset_id: u8) -> Self {
        Self::spawn_primarch_with_params(preset_id, PetParams::dog(), 42 + (preset_id as u64) * 997)
    }

    /// v4.1 Spawn one of the 4 founder Primarchs on any species body plan (`PetParams`).
    pub fn spawn_primarch_with_params(preset_id: u8, species_base: PetParams, seed: u64) -> Self {
        let primarch = PrimarchPreset::from_id(preset_id);
        let genome = primarch.genome();
        let modulated = apply_genome_to_params(&species_base, &genome);
        let mut core = Self::new(modulated, seed);
        core.genome = genome;
        core.generation = 1;
        core.lineage_id = primarch.founder_lineage_id() ^ ((seed & 0xFFFF) << 32);
        core.lineage_id = (core.lineage_id & LINEAGE_ID_MASK).max(1);
        core.pedigree = PedigreeInfo::founder(core.lineage_id);
        core.primarch_id = Some(primarch.id());
        core.inbreeding_coeff = 0.0;
        core.genome_custom = true;
        core
    }

    /// v4.1 Apply a Primarch founder genotype to an existing pet while keeping its species label.
    pub fn apply_primarch(&mut self, preset_id: u8) {
        let primarch = PrimarchPreset::from_id(preset_id);
        let species_base = PetParams::from_preset_or_json(&self.params.name).unwrap_or_else(|_| self.base_params.clone());
        let genome = primarch.genome();
        let modulated = apply_genome_to_params(&species_base, &genome);
        self.base_params = modulated.clone();
        self.params = modulated;
        self.genome = genome;
        self.generation = 1;
        self.lineage_id = primarch.founder_lineage_id();
        self.pedigree = PedigreeInfo::founder(self.lineage_id);
        self.primarch_id = Some(primarch.id());
        self.inbreeding_coeff = 0.0;
        self.genome_custom = true;
    }

    /// v4.1 Extract a compact `PeerGenetics` snapshot of `self` for partner breeding.
    pub fn to_peer_genetics(&self) -> PeerGenetics {
        let (drift_vector, _) = self.compute_drift_vector_and_summary();
        PeerGenetics {
            genome: self.genome.clone(),
            pedigree: self.pedigree,
            generation: self.generation,
            drift_vector,
            species_name: self.params.name.clone(),
            primarch_id: self.primarch_id,
        }
    }

    /// v4.1 Cache partner genetics directly from another `FlyPetCore`.
    pub fn set_peer_genetics_from_core(&mut self, peer: &FlyPetCore) {
        self.last_peer_genetics = Some(peer.to_peer_genetics());
    }

    /// v4.1 Cache partner genetics from a peer's `export_state_json()` or `PeerGenetics` JSON string.
    pub fn set_peer_genetics_json(&mut self, json: &str) -> Result<(), String> {
        if let Ok(pg) = serde_json::from_str::<PeerGenetics>(json) {
            self.last_peer_genetics = Some(pg);
            return Ok(());
        }
        let peer_core = Self::from_state_json(json)?;
        self.last_peer_genetics = Some(peer_core.to_peer_genetics());
        Ok(())
    }

    /// v4.1 Evaluate live neural + 3D morphological phenotype (with dominance, pleiotropy & epistasis).
    pub fn phenotype_report(&self) -> PhenotypeReport {
        evaluate_phenotype(
            &self.genome,
            &self.params,
            self.generation,
            self.pedigree,
            self.primarch_id,
            self.inbreeding_coeff,
        )
    }

    /// v4.1 Return JSON string of the complete neural + 3D morphological phenotype & lineage report.
    pub fn get_phenotype_json(&self) -> String {
        serde_json::to_string(&self.phenotype_report()).unwrap_or_else(|_| "{}".to_string())
    }

    /// v4.1 Breed `self` with a given partner `PeerGenetics`, returning a full child `PersistedState`
    /// JSON string (containing `genome`, `generation`, `lineage_id`, `parent_lineages`, and `inbreeding_coeff`).
    pub fn breed_with_peer_genetics(&self, peer: &PeerGenetics, seed: u64) -> String {
        let (drift_a, _) = self.compute_drift_vector_and_summary();
        let outcome = breed_with_epigenetics(
            &self.genome,
            &drift_a,
            self.pedigree,
            &peer.genome,
            &peer.drift_vector,
            peer.pedigree,
            seed,
        );

        let species_base =
            PetParams::from_preset_or_json(&self.params.name).unwrap_or_else(|_| self.base_params.clone());
        let child_params = apply_genome_to_params(&species_base, &outcome.child_genome);
        let mut child = Self::new(child_params, seed ^ outcome.child_pedigree.lineage_id);
        child.genome = outcome.child_genome;
        child.generation = self.generation.max(peer.generation).saturating_add(1);
        child.pedigree = outcome.child_pedigree;
        child.lineage_id = outcome.child_pedigree.lineage_id;
        child.primarch_id = None;
        child.inbreeding_coeff = outcome.inbreeding_coeff;
        child.genome_custom = true;
        child.bond_depth = 0.20;
        child.push_episode(format!("세대 탄생:Gen {}", child.generation));
        child.export_state_json()
    }

    /// v4.1 Breed `self` directly with another live `FlyPetCore` instance.
    pub fn breed_with_core(&self, peer: &FlyPetCore, seed: u64) -> String {
        let pg = peer.to_peer_genetics();
        self.breed_with_peer_genetics(&pg, seed)
    }

    /// v4.1 Breed `self` with its cached nearby peer (or an outbred partner derived from the last
    /// observed peer hash if no explicit partner snapshot was registered yet).
    pub fn breed_with_peer(&self, seed: u64) -> String {
        if let Some(ref peer) = self.last_peer_genetics {
            return self.breed_with_peer_genetics(peer, seed);
        }
        let peer_hash = self.last_peer_id_hash.unwrap_or(1) as u64;
        let alt_id = match self.primarch_id {
            Some(pid) => (pid + 1 + ((peer_hash as u8) % 3)) % 4,
            None => (peer_hash as u8) % 4,
        };
        let primarch = PrimarchPreset::from_id(alt_id);
        let fallback = PeerGenetics {
            genome: primarch.genome(),
            pedigree: PedigreeInfo::founder(
                (primarch.founder_lineage_id() ^ (peer_hash << 16)) & LINEAGE_ID_MASK,
            ),
            generation: self.generation,
            drift_vector: [0.0; 8],
            species_name: self.params.name.clone(),
            primarch_id: Some(primarch.id()),
        };
        self.breed_with_peer_genetics(&fallback, seed)
    }

    pub fn set_position(&mut self, x: f64, y: f64, heading: f64) {
        self.pos = [x, y];
        self.pfnd_pos = [x, y];
        self.heading = heading;
        for i in 0..N_EPG {
            let th = 2.0 * PI * (i as f64) / (N_EPG as f64);
            self.epg[i] = (th - heading).cos().max(0.0);
        }
    }

    /// Real FlyWire v783 sparse PN -> KC CSR expansion + APL global divisive inhibition (7.5% top-12).
    pub fn compute_kc_apl(&self, pn_vec: &[f64; N_PN]) -> ([f64; N_KC], f64) {
        let mut raw = [0.0f64; N_KC];
        let mut total_drive = 0.0f64;
        let conn = self.connectome;
        for (i, slot) in raw.iter_mut().enumerate() {
            let start = conn.pn_kc_row_ptr[i] as usize;
            let end = conn.pn_kc_row_ptr[i + 1] as usize;
            let mut acc = 0.0f64;
            for idx in start..end {
                let col = conn.pn_kc_col_idx[idx] as usize;
                acc += (conn.pn_kc_val[idx] as f64) * pn_vec[col];
            }
            *slot = acc;
            total_drive += acc;
        }
        if total_drive < 1e-9 {
            return ([0.0; N_KC], 0.0);
        }

        // Exact top-K winner-take-all set by APL divisive inhibition (12 / 160 = 7.5%)
        let mut order = [0usize; N_KC];
        for (i, slot) in order.iter_mut().enumerate() {
            *slot = i;
        }
        order.sort_by(|&a, &b| {
            raw[b]
                .partial_cmp(&raw[a])
                .unwrap_or(std::cmp::Ordering::Equal)
                .then_with(|| a.cmp(&b))
        });
        let mut active = [0.0f64; N_KC];
        let mut norm_sq = 0.0f64;
        for &idx in &order[..KC_TOPK] {
            if raw[idx] > 0.0 {
                active[idx] = raw[idx];
                norm_sq += raw[idx] * raw[idx];
            }
        }
        let inv_norm = 1.0 / (norm_sq.sqrt() + 1e-12);
        for v in &mut active {
            *v *= inv_norm;
        }
        (active, total_drive / (N_KC as f64))
    }

    /// Read-only Mushroom Body valence probe for `user_id_hash` (no synaptic modification).
    pub fn probe_user_valence(&self, user_id_hash: u32) -> (f64, f64, f64) {
        let sig = make_user_signature(user_id_hash);
        let (kc, _) = self.compute_kc_apl(&sig);
        let mut app_sum = 0.0;
        let mut avd_sum = 0.0;
        let conn = self.connectome;
        for m in 0..N_MBON {
            let base = m * N_KC;
            let mut a = 0.0;
            let mut v = 0.0;
            for (i, &kci) in kc.iter().enumerate() {
                if kci > 0.0 {
                    a += self.w_kc_app[i] * (conn.mask_kc_app[base + i] as f64) * kci;
                    v += self.w_kc_avd[i] * (conn.mask_kc_avd[base + i] as f64) * kci;
                }
            }
            app_sum += a;
            avd_sum += v;
        }
        let app = app_sum / (N_MBON as f64);
        let avd = avd_sum / (N_MBON as f64);
        let val = (app - avd) / (app + avd + 1e-9);
        (val, app, avd)
    }

    pub fn decoded_epg_heading(&self) -> (f64, f64) {
        let mut cx = 0.0;
        let mut sy = 0.0;
        let mut s = 1e-12;
        for i in 0..N_EPG {
            let th = 2.0 * PI * (i as f64) / (N_EPG as f64);
            cx += self.epg[i] * th.cos();
            sy += self.epg[i] * th.sin();
            s += self.epg[i];
        }
        (sy.atan2(cx), cx.hypot(sy) / s)
    }

    /// Evaluate rows 16..32 (Delta7) from the full exported 352x352 `W_fly` CSR!
    fn update_delta7_from_w_fly_csr(&mut self) {
        let conn = self.connectome;
        for local_i in 0..N_EPG {
            let row = 16 + local_i;
            let start = conn.w_fly_row_ptr[row] as usize;
            let end = conn.w_fly_row_ptr[row + 1] as usize;
            let mut acc = 0.0f64;
            for idx in start..end {
                let col = conn.w_fly_col_idx[idx] as usize;
                if col < N_EPG {
                    acc += (conn.w_fly_val[idx] as f64) * self.epg[col];
                }
            }
            self.delta7[local_i] = acc.max(0.0);
        }
    }

    /// Advance by `dt` seconds (automatically sub-stepping at `<= 0.05s` to guarantee Ch24 non-crossing!).
    pub fn step_stimulus(&mut self, dt: f64, stim: &Stimulus) -> StepSnapshot {
        let clamped_dt = dt.clamp(1e-4, 0.5);
        let n_sub = ((clamped_dt / 0.05).ceil() as usize).max(1);
        let sub_dt = clamped_dt / (n_sub as f64);
        let mut sub_stim = stim.clone();
        let mut snap = None;
        for _ in 0..n_sub {
            snap = Some(self.step_sub(sub_dt, &sub_stim));
            sub_stim.food_amount = self.food_amount;
        }
        snap.unwrap()
    }

    /// Update toy state for stateful 6-arg `step(...)` callers.
    pub fn set_toy(&mut self, present: bool, x: f64, y: f64, speed: f64) {
        self.toy_present = present;
        self.toy_pos = [x.clamp(-3.8, 3.8), y.clamp(-3.8, 3.8)];
        self.toy_speed = speed.max(0.0);
        if !present {
            self.holding_toy = false;
            self.toy_speed = 0.0;
        }
    }

    /// Update food bowl position and fill level (`0..1`) for SEZ/sNPF feeding.
    pub fn set_food_bowl(&mut self, x: f64, y: f64, amount: f64) {
        self.bowl_pos = [x.clamp(-3.8, 3.8), y.clamp(-3.8, 3.8)];
        let next = amount.clamp(0.0, 1.0);
        if next > self.food_amount + 0.05 {
            self.food_just_filled_timer = 2.0;
        } else if next <= 0.01 {
            self.sez_active = false;
            self.food_just_filled_timer = 0.0;
        }
        self.food_amount = next;
    }

    /// Evaluate the 4 WTA slot readouts `[Owner, Toy, Food, Door]` for a sparse KC pattern.
    pub fn slot_scores_for_kc(&self, word_kc: &[f64; N_KC]) -> [f64; 4] {
        let mut scores = [0.0f64; 4];
        for (i, &kci) in word_kc.iter().enumerate() {
            if kci > 0.0 {
                for (s, slot_acc) in scores.iter_mut().enumerate() {
                    *slot_acc += self.w_kc_slot[i][s] * kci;
                }
            }
        }
        scores
    }

    /// Set the current social actor label (e.g. `"주인"`, `"이웃 A"`, `"방문자"`) so social
    /// episodic memories bind both Who and What. Empty string resets to actor-neutral tags.
    pub fn set_actor_label(&mut self, label: &str) {
        self.active_actor_label = label.trim().chars().take(12).collect();
    }

    fn format_social_episode(&self, event: &str) -> String {
        if self.active_actor_label.is_empty() {
            event.to_string()
        } else {
            format!("{}:{event}", self.active_actor_label)
        }
    }

    fn record_style_exposure(&mut self, hash: u32, label: &str) {
        if label.is_empty() || label == "..." {
            return;
        }
        // Only imprint style tokens during neutral-to-positive attachment/reward states
        if self.valence < -0.05 && self.owner_valence_mem < 0.10 {
            return;
        }
        let next_count = if let Some(entry) = self.style_counts.iter_mut().find(|e| e.0 == hash) {
            entry.2 = entry.2.saturating_add(1);
            entry.1 = label.to_string();
            entry.2
        } else {
            if self.style_counts.len() >= 32 {
                self.style_counts.remove(0);
            }
            self.style_counts.push((hash, label.to_string(), 1));
            1
        };
        if next_count >= 2 {
            self.style_tokens.retain(|s| s != label);
            self.style_tokens.insert(0, label.to_string());
            if self.style_tokens.len() > MAX_STYLE_TOKENS {
                self.style_tokens.truncate(MAX_STYLE_TOKENS);
            }
        }
    }

    /// Push one compact event tag into the 8-slot episodic memory ring buffer with emotional salience,
    /// avoiding immediate consecutive duplicates.
    pub fn push_episode(&mut self, tag: String) {
        let salience = (self.pam_last + self.ppl1_last + self.reunion_boost * 0.6).max(0.15) as f32;
        self.push_salient_episode(tag, salience);
    }

    /// Push one compact episode tag with an explicit PAM/PPL1 emotional salience weight.
    pub fn push_salient_episode(&mut self, tag: String, salience: f32) {
        let trimmed = tag.trim();
        if trimmed.is_empty() {
            return;
        }
        let clamped_sal = salience.clamp(0.05, 5.0);
        if self.episodic_memory.back().map(|s| s.as_str()) == Some(trimmed) {
            if let Some(last_s) = self.episode_salience.back_mut() {
                if clamped_sal > *last_s {
                    *last_s = clamped_sal;
                }
            }
            return;
        }
        while self.episodic_memory.len() >= MAX_EPISODES {
            self.episodic_memory.pop_front();
            self.episode_salience.pop_front();
        }
        self.episodic_memory.push_back(trimmed.to_string());
        self.episode_salience.push_back(clamped_sal);
    }

    /// v4.0 Sleep Replay & Synaptic Homeostasis:
    /// Replays the highest-salience episode during sleep, consolidates strong `w_kc_slot` &
    /// `event_transitions` weights by +5%, prunes sub-threshold noise synapses, and queues `pending_dream`.
    pub fn run_sleep_replay(&mut self) {
        // 1. Pick highest-salience episode (recency breaks ties)
        let mut best_ep: Option<String> = None;
        let mut best_sal: f32 = -1.0;
        for (idx, ep) in self.episodic_memory.iter().enumerate() {
            let sal = self.episode_salience.get(idx).copied().unwrap_or(0.25);
            if sal >= best_sal {
                best_sal = sal;
                best_ep = Some(ep.clone());
            }
        }
        if best_ep.is_none() {
            best_ep = self.semantic_facts.last().cloned();
        }
        if let Some(dream_ep) = best_ep {
            self.pending_dream = Some(dream_ep);
        }

        // 2. Consolidate strong w_kc_slot weights (+5% * replay_gain) & prune sub-threshold noise (< 0.06)
        let replay_gain = self.phenotype_report().neural.replay_gain as f64;
        let replay_mult = 1.0 + 0.05 * replay_gain;
        let mut slot_changed = false;
        for row in &mut self.w_kc_slot {
            for w in row.iter_mut() {
                if *w >= 0.20 {
                    *w = (*w * replay_mult).min(1.80);
                    slot_changed = true;
                } else if *w > 0.0 && *w < 0.06 {
                    let pruned = *w * 0.78;
                    *w = if pruned < 0.015 { 0.0 } else { pruned };
                    slot_changed = true;
                }
            }
        }
        if slot_changed && !self.vocab.is_empty() {
            let entries: Vec<(u32, String)> = self
                .vocab
                .iter()
                .map(|e| (e.hash, e.label.clone()))
                .collect();
            for (h, lbl) in entries {
                let (wkc, _) = self.compute_kc_apl(&make_word_signature(h));
                let scores = self.slot_scores_for_kc(&wkc);
                let mut best_s = 0usize;
                let mut best_v = scores[0];
                for (s, &v) in scores.iter().enumerate().skip(1) {
                    if v > best_v {
                        best_v = v;
                        best_s = s;
                    }
                }
                let strength = ((best_v / 2.2).clamp(0.0, 1.0) * 1000.0).round() as f32 / 1000.0;
                if let Some(entry) = self.vocab.iter_mut().find(|e| e.hash == h) {
                    entry.slot = best_s as u8;
                    entry.strength = strength;
                    if !lbl.is_empty() {
                        entry.label = lbl;
                    }
                }
            }
            self.vocab.retain(|e| e.strength >= 0.04);
            self.vocab.sort_by(|a, b| {
                b.strength
                    .partial_cmp(&a.strength)
                    .unwrap_or(std::cmp::Ordering::Equal)
                    .then_with(|| a.hash.cmp(&b.hash))
            });
        }

        // 3. Consolidate strong 6×6 causal transitions (+5%) & prune weak noise transitions
        for row in &mut self.event_transitions {
            let row_sum: f32 = row.iter().sum();
            if row_sum <= 1e-4 {
                continue;
            }
            for w in row.iter_mut() {
                if *w <= 0.0 {
                    continue;
                }
                let ratio = *w / row_sum;
                if *w >= 1.5 && ratio >= 0.45 {
                    *w = (*w * 1.05).min(60.0);
                } else if ratio < 0.15 && *w < 1.0 {
                    let pruned = *w * 0.80;
                    *w = if pruned < 0.20 { 0.0 } else { pruned };
                }
            }
        }
        // 4. Consolidate strong Stage 5 causal graph edges (+5%) & prune weak noise edges
        for edge in &mut self.causal_graph {
            if edge.weight >= 1.2 {
                edge.weight = (edge.weight * 1.05).min(10.0);
            } else if edge.weight < 0.20 {
                edge.weight *= 0.80;
            }
        }
        self.causal_graph.retain(|e| e.weight >= 0.10);
        if let Some(dream) = self.pending_dream.clone() {
            self.upsert_causal_edge(&dream, "수면 기억 공고화", 0.45, self.valence as f32);
        }
        // 5. v4.2 Consolidate top-4 rewarded 4-channel motor combinations into long-term habits
        self.consolidate_motor_habits(replay_gain);
        self.consolidate_semantic_facts();
    }

    /// v4.2 Record one `(context_hash, locomotion, posture, head_vocal)` event into the fixed
    /// 8-slot integer Eligibility Trace ring buffer stamped with `self.sim_time_ms`.
    pub fn record_motor_trace(
        &mut self,
        context_hash: u32,
        locomotion: u8,
        posture: u8,
        head_vocal: u8,
    ) {
        let loco = locomotion % N_LOCOMOTION;
        let post = posture % N_POSTURE;
        let head = head_vocal % N_HEAD_VOCAL;
        self.motor_trace[self.motor_trace_head] = MotorTraceSlot {
            timestamp_ms: self.sim_time_ms,
            context_hash,
            locomotion: loco,
            posture: post,
            head_vocal: head,
            valid: true,
        };
        self.motor_trace_head = (self.motor_trace_head + 1) % MOTOR_TRACE_SLOTS;
    }

    /// Query the current integer synaptic weight for `(context_hash, loco, posture, head)`.
    pub fn motor_synapse_weight(
        &self,
        context_hash: u32,
        locomotion: u8,
        posture: u8,
        head_vocal: u8,
    ) -> i16 {
        let mut best: i16 = 0;
        let mut found = false;
        for syn in self.motor_synapses.iter().chain(self.motor_habits.iter()) {
            if syn.context_hash == context_hash
                && syn.locomotion == locomotion
                && syn.posture == posture
                && syn.head_vocal == head_vocal
                && (!found || syn.weight.abs() > best.abs())
            {
                best = syn.weight;
                found = true;
            }
        }
        best
    }

    fn adjust_motor_synapse(
        &mut self,
        context_hash: u32,
        locomotion: u8,
        posture: u8,
        head_vocal: u8,
        delta: i16,
    ) {
        if delta == 0 {
            return;
        }
        if let Some(existing) = self.motor_synapses.iter_mut().find(|s| {
            s.context_hash == context_hash
                && s.locomotion == locomotion
                && s.posture == posture
                && s.head_vocal == head_vocal
        }) {
            existing.weight =
                (existing.weight as i32 + delta as i32).clamp(MOTOR_WEIGHT_MIN as i32, MOTOR_WEIGHT_MAX as i32) as i16;
        } else {
            if self.motor_synapses.len() >= MAX_MOTOR_SYNAPSES {
                // Evict the lowest-magnitude unconsolidated synapse
                if let Some((min_idx, _)) = self
                    .motor_synapses
                    .iter()
                    .enumerate()
                    .min_by_key(|(_, s)| (s.consolidated as u8, s.weight.abs()))
                {
                    self.motor_synapses.remove(min_idx);
                }
            }
            self.motor_synapses.push(MotorSynapse {
                context_hash,
                locomotion,
                posture,
                head_vocal,
                weight: (delta as i32).clamp(MOTOR_WEIGHT_MIN as i32, MOTOR_WEIGHT_MAX as i32) as i16,
                consolidated: false,
            });
        }
        // Keep consolidated habit copy aligned if the user corrects or further reinforces it
        if let Some(habit) = self.motor_habits.iter_mut().find(|h| {
            h.context_hash == context_hash
                && h.locomotion == locomotion
                && h.posture == posture
                && h.head_vocal == head_vocal
        }) {
            habit.weight =
                (habit.weight as i32 + delta as i32).clamp(MOTOR_WEIGHT_MIN as i32, MOTOR_WEIGHT_MAX as i32) as i16;
        }
        self.motor_habits.retain(|h| h.weight > 0);
    }

    /// Integer quadratic recency decay (`Q8`: `256` at `age=0ms`, `16` at `age=2500ms`, `0` if `>2500ms`).
    #[inline]
    fn motor_trace_decay_q8(age_ms: u32) -> i32 {
        if age_ms > MOTOR_TRACE_WINDOW_MS {
            return 0;
        }
        let remain = (MOTOR_TRACE_WINDOW_MS - age_ms) as u64;
        let win = MOTOR_TRACE_WINDOW_MS as u64;
        16 + ((remain * remain * 240) / (win * win)) as i32
    }

    /// v4.2 Universal Clicker Reward (`[딸깍! 칭찬]`):
    /// Releases PAM dopamine and reinforces all 4-channel combinations inside the 2.5s eligibility
    /// trace ring buffer with exact integer recency decay (fresher actions get stronger credit).
    pub fn clicker_reward(&mut self) -> ClickerResult {
        self.clicker_pam_pulse = (self.clicker_pam_pulse + 0.58).min(1.25);
        self.pam_last = self.pam_last.max(0.48);
        self.exr1_pulse = self.exr1_pulse.max(EXR1_WAKE_PULSE * 0.85);
        if self.valence >= -0.15 {
            self.bond_depth = (self.bond_depth + 0.014).clamp(0.0, 1.0);
        }
        self.skepticism = (self.skepticism - 0.05).max(0.0);

        let now = self.sim_time_ms;
        let has_recent = self.motor_trace.iter().any(|slot| {
            slot.valid && now.saturating_sub(slot.timestamp_ms) <= MOTOR_TRACE_WINDOW_MS
        });
        if !has_recent
            && (self.active_ch_loco != LOCO_IDLE
                || self.active_ch_posture != POSTURE_NEUTRAL
                || self.active_ch_head != HEAD_FOCUS)
        {
            self.record_motor_trace(
                self.active_motor_context,
                self.active_ch_loco,
                self.active_ch_posture,
                self.active_ch_head,
            );
        }

        let mut affected = 0u8;
        let mut delta_total = 0i32;
        let trace_copy = self.motor_trace;
        for slot in &trace_copy {
            if !slot.valid {
                continue;
            }
            let age_ms = now.saturating_sub(slot.timestamp_ms);
            let q8 = Self::motor_trace_decay_q8(age_ms);
            if q8 <= 0 {
                continue;
            }
            let delta = ((180 * q8 + 128) / 256).max(12) as i16;
            self.adjust_motor_synapse(
                slot.context_hash,
                slot.locomotion,
                slot.posture,
                slot.head_vocal,
                delta,
            );
            affected = affected.saturating_add(1);
            delta_total += delta as i32;
        }
        if affected > 0 {
            self.push_salient_episode("클리커 칭찬".to_string(), 0.72);
            self.upsert_causal_edge("창발 동작", "클리커 칭찬", 0.55, 0.85);
        }

        ClickerResult {
            kind: "reward".to_string(),
            affected,
            delta_total,
            pam: self.pam_last as f32,
            ppl1: self.ppl1_last as f32,
            skepticism: self.skepticism as f32,
            active_combo: [self.active_ch_loco, self.active_ch_posture, self.active_ch_head],
            habits: self.top_motor_habits(),
        }
    }

    /// v4.2 Universal Clicker Correction (`[안돼]`):
    /// Releases mild PPL1 and suppresses recent combinations inside the 2.5s eligibility trace
    /// ring buffer without triggering excessive `skepticism` / `expectation_broken` spikes.
    pub fn clicker_correct(&mut self) -> ClickerResult {
        self.clicker_ppl1_pulse = (self.clicker_ppl1_pulse + 0.22).min(0.42);
        self.ppl1_last = self.ppl1_last.max(0.20);
        // Gentle correction guard: cap any skepticism nudge well below the 0.50 expectation_broken threshold
        if self.skepticism < 0.30 {
            self.skepticism = (self.skepticism + 0.015).min(0.30);
        }

        let now = self.sim_time_ms;
        let has_recent = self.motor_trace.iter().any(|slot| {
            slot.valid && now.saturating_sub(slot.timestamp_ms) <= MOTOR_TRACE_WINDOW_MS
        });
        if !has_recent
            && (self.active_ch_loco != LOCO_IDLE
                || self.active_ch_posture != POSTURE_NEUTRAL
                || self.active_ch_head != HEAD_FOCUS)
        {
            self.record_motor_trace(
                self.active_motor_context,
                self.active_ch_loco,
                self.active_ch_posture,
                self.active_ch_head,
            );
        }

        let mut affected = 0u8;
        let mut delta_total = 0i32;
        let trace_copy = self.motor_trace;
        for slot in &trace_copy {
            if !slot.valid {
                continue;
            }
            let age_ms = now.saturating_sub(slot.timestamp_ms);
            let q8 = Self::motor_trace_decay_q8(age_ms);
            if q8 <= 0 {
                continue;
            }
            let delta = -(((160 * q8 + 128) / 256).max(10) as i16);
            self.adjust_motor_synapse(
                slot.context_hash,
                slot.locomotion,
                slot.posture,
                slot.head_vocal,
                delta,
            );
            affected = affected.saturating_add(1);
            delta_total += delta as i32;
        }
        // Immediately halt an unwanted active babbling trick so correction is visibly responsive
        if self.motor_babble_active {
            self.motor_babble_active = false;
            self.motor_elapsed = 0.0;
            self.motor_cooldown = 1.8;
            self.active_ch_loco = LOCO_IDLE;
            self.active_ch_posture = POSTURE_NEUTRAL;
            self.active_ch_head = HEAD_FOCUS;
        }

        ClickerResult {
            kind: "correct".to_string(),
            affected,
            delta_total,
            pam: self.pam_last as f32,
            ppl1: self.ppl1_last as f32,
            skepticism: self.skepticism as f32,
            active_combo: [self.active_ch_loco, self.active_ch_posture, self.active_ch_head],
            habits: self.top_motor_habits(),
        }
    }

    /// Consolidate top-4 positively rewarded 4-channel combinations into long-term `motor_habits`
    /// during Sleep Replay while pruning weak noisy motor synapses.
    pub fn consolidate_motor_habits(&mut self, replay_gain: f64) {
        let boost_pct = (5.0 * replay_gain.clamp(0.5, 2.0)).round() as i32;
        for syn in &mut self.motor_synapses {
            if syn.weight >= 100 {
                let boosted = (syn.weight as i32 * (100 + boost_pct) + 50) / 100;
                syn.weight = boosted.clamp(MOTOR_WEIGHT_MIN as i32, MOTOR_WEIGHT_MAX as i32) as i16;
            } else if syn.weight.abs() < 40 {
                syn.weight = ((syn.weight as i32 * 75) / 100) as i16;
            }
        }
        self.motor_synapses.retain(|s| s.weight.abs() >= 15);

        let mut candidates: Vec<MotorSynapse> = Vec::new();
        for syn in self.motor_synapses.iter().chain(self.motor_habits.iter()) {
            if syn.weight < 80 {
                continue;
            }
            if let Some(existing) = candidates.iter_mut().find(|c| {
                c.context_hash == syn.context_hash
                    && c.locomotion == syn.locomotion
                    && c.posture == syn.posture
                    && c.head_vocal == syn.head_vocal
            }) {
                if syn.weight > existing.weight {
                    existing.weight = syn.weight;
                }
                existing.consolidated = true;
            } else {
                candidates.push(MotorSynapse {
                    consolidated: true,
                    ..*syn
                });
            }
        }
        candidates.sort_by(|a, b| {
            b.weight
                .cmp(&a.weight)
                .then_with(|| a.context_hash.cmp(&b.context_hash))
                .then_with(|| a.locomotion.cmp(&b.locomotion))
                .then_with(|| a.posture.cmp(&b.posture))
                .then_with(|| a.head_vocal.cmp(&b.head_vocal))
        });
        candidates.truncate(MAX_MOTOR_HABITS);
        self.motor_habits = candidates;
        for h in &self.motor_habits {
            if let Some(syn) = self.motor_synapses.iter_mut().find(|s| {
                s.context_hash == h.context_hash
                    && s.locomotion == h.locomotion
                    && s.posture == h.posture
                    && s.head_vocal == h.head_vocal
            }) {
                syn.consolidated = true;
                syn.weight = syn.weight.max(h.weight);
            }
        }
    }

    /// Return up to 4 top consolidated / strongly reinforced emergent motor habits for UI display.
    pub fn top_motor_habits(&self) -> Vec<MotorSynapse> {
        let mut merged: Vec<MotorSynapse> = self.motor_habits.clone();
        for syn in &self.motor_synapses {
            if syn.weight < 60 {
                continue;
            }
            if let Some(existing) = merged.iter_mut().find(|m| {
                m.context_hash == syn.context_hash
                    && m.locomotion == syn.locomotion
                    && m.posture == syn.posture
                    && m.head_vocal == syn.head_vocal
            }) {
                if syn.weight > existing.weight {
                    existing.weight = syn.weight;
                }
            } else {
                merged.push(*syn);
            }
        }
        merged.sort_by(|a, b| {
            b.consolidated
                .cmp(&a.consolidated)
                .then_with(|| b.weight.cmp(&a.weight))
                .then_with(|| a.locomotion.cmp(&b.locomotion))
                .then_with(|| a.posture.cmp(&b.posture))
                .then_with(|| a.head_vocal.cmp(&b.head_vocal))
        });
        merged.truncate(MAX_MOTOR_HABITS);
        merged
    }

    fn compute_motor_context_hash(&self, wta_winner: usize, owner_present: bool, dist_owner: f64) -> u32 {
        if self.word_eligibility_timer > 0.0 || self.word_drive_timer > 0.0 {
            if let Some(word_hash) = self.last_heard_hash {
                return (word_hash & 0x00FF_FFFF) | 0x0100_0000;
            }
        }
        let prox: u32 = if !owner_present {
            0
        } else if dist_owner <= self.params.r_target + 0.65 {
            1
        } else {
            2
        };
        ((wta_winner as u32) & 0xF) | (prox << 4)
    }

    /// Integer roulette over learned/consolidated motor synapses + ε-babbling exploration.
    fn select_emergent_motor_combo(
        &mut self,
        context_hash: u32,
        curiosity: f32,
        gene_curiosity: f32,
    ) -> (u8, u8, u8) {
        let mut scored: Vec<(u8, u8, u8, u32)> = Vec::new();
        let mut best_weight: i16 = 0;

        for syn in self.motor_habits.iter().chain(self.motor_synapses.iter()) {
            if syn.weight <= 20 {
                continue;
            }
            let ctx_mult: u32 = if syn.context_hash == context_hash {
                4
            } else if syn.consolidated {
                2
            } else {
                1
            };
            let score = (syn.weight as u32).saturating_mul(ctx_mult).max(1);
            if syn.context_hash == context_hash && syn.weight > best_weight {
                best_weight = syn.weight;
            } else if best_weight == 0 && syn.weight > best_weight {
                best_weight = syn.weight / 2;
            }
            if let Some(existing) = scored.iter_mut().find(|c| {
                c.0 == syn.locomotion && c.1 == syn.posture && c.2 == syn.head_vocal
            }) {
                existing.3 = existing.3.max(score);
            } else {
                scored.push((syn.locomotion, syn.posture, syn.head_vocal, score));
            }
        }

        // Exploration probability in integer per-mille [120..1000]: shrinks as rewarded habits strengthen
        let cur_boost = (((curiosity.clamp(0.0, 1.0) + gene_curiosity.clamp(0.0, 1.0)) * 0.5) * 260.0)
            .round() as u32;
        let eps_permille: u32 = if scored.is_empty() {
            1000
        } else if best_weight >= 320 {
            (120 + cur_boost / 3).min(240)
        } else if best_weight >= 150 {
            (220 + cur_boost / 2).min(420)
        } else {
            (480 + cur_boost).min(780)
        };

        let roll = (self.motor_rng.next_u64() % 1000) as u32;
        if !scored.is_empty() && roll >= eps_permille {
            let total: u64 = scored.iter().map(|c| c.3 as u64).sum::<u64>().max(1);
            let mut pick = self.motor_rng.next_u64() % total;
            let mut chosen = (scored[0].0, scored[0].1, scored[0].2);
            for &(l, p, h, s) in &scored {
                let sw = s as u64;
                if pick < sw {
                    chosen = (l, p, h);
                    break;
                }
                pick -= sw;
            }
            // Playful single-channel creative mutation when curiosity is high (12% chance)
            if curiosity > 0.55 && (self.motor_rng.next_u64() % 100) < 12 {
                match self.motor_rng.next_u64() % 3 {
                    0 => chosen.0 = (self.motor_rng.next_u64() % N_LOCOMOTION as u64) as u8,
                    1 => chosen.1 = (self.motor_rng.next_u64() % N_POSTURE as u64) as u8,
                    _ => chosen.2 = (self.motor_rng.next_u64() % N_HEAD_VOCAL as u64) as u8,
                }
            }
            if chosen.1 == POSTURE_BELLY_UP && (chosen.0 == LOCO_DASH_FWD || chosen.0 == LOCO_HOP) {
                chosen.0 = LOCO_IDLE;
            }
            return chosen;
        }

        // Exploration branch: Motor Babbling across 3 orthogonal channels, avoiding strongly suppressed combos
        let mut fallback = (LOCO_HOP, POSTURE_NEUTRAL, HEAD_TILT);
        for _ in 0..5 {
            let mut l = (self.motor_rng.next_u64() % N_LOCOMOTION as u64) as u8;
            let p = (self.motor_rng.next_u64() % N_POSTURE as u64) as u8;
            let h = (self.motor_rng.next_u64() % N_HEAD_VOCAL as u64) as u8;
            if p == POSTURE_BELLY_UP && (l == LOCO_DASH_FWD || l == LOCO_HOP) {
                l = LOCO_IDLE;
            }
            if l == LOCO_IDLE && p == POSTURE_NEUTRAL && h == HEAD_FOCUS {
                l = 1 + ((self.motor_rng.next_u64() % (N_LOCOMOTION as u64 - 1)) as u8);
            }
            fallback = (l, p, h);
            let w = self.motor_synapse_weight(context_hash, l, p, h);
            if w > -100 {
                return (l, p, h);
            }
        }
        fallback
    }

    #[allow(clippy::too_many_arguments)]
    fn step_motor_channels(
        &mut self,
        dt: f64,
        stim: &Stimulus,
        wta_winner: usize,
        dist_owner: f64,
        curiosity: f32,
        stretching: bool,
        is_darting: bool,
        vocal_active: bool,
        affection_behavior: &str,
        pheno: &PhenotypeReport,
    ) -> (u8, u8, u8, f32, f32) {
        let vigor_n = (pheno.neural.vigor - 0.5).clamp(-0.5, 0.5);
        let chub_n = (pheno.morphology.chubbiness - 0.5).clamp(-0.5, 0.5);
        let sleep_n = (pheno.neural.sleep_drive - 1.0).clamp(-0.45, 0.50);
        let ch_style_amp = (((1.0 + 0.42 * vigor_n + 0.24 * chub_n - 0.26 * sleep_n)
            .clamp(0.55, 1.55)
            * 1000.0)
            .round())
            / 1000.0;

        let ctx_hash = self.compute_motor_context_hash(wta_winner, stim.owner_present, dist_owner);
        self.active_motor_context = ctx_hash;

        // Hard biological states override babbling cleanly
        if self.is_sleeping {
            self.motor_babble_active = false;
            self.motor_elapsed = 0.0;
            self.active_ch_loco = LOCO_IDLE;
            self.active_ch_posture = POSTURE_CROUCH;
            self.active_ch_head = HEAD_FOCUS;
            return (LOCO_IDLE, POSTURE_CROUCH, HEAD_FOCUS, ch_style_amp, 0.0);
        }
        if stretching {
            self.motor_babble_active = false;
            let prog = (1.0 - (self.wake_stretch_remaining / WAKE_STRETCH_SECONDS)).clamp(0.0, 1.0) as f32;
            self.active_ch_loco = LOCO_IDLE;
            self.active_ch_posture = POSTURE_STRETCH;
            self.active_ch_head = HEAD_FOCUS;
            return (LOCO_IDLE, POSTURE_STRETCH, HEAD_FOCUS, ch_style_amp, prog);
        }
        if self.sez_active {
            self.motor_babble_active = false;
            self.active_ch_loco = LOCO_IDLE;
            self.active_ch_posture = POSTURE_CROUCH;
            self.active_ch_head = HEAD_NOD;
            let prog = ((self.cpg_phase_sez / (2.0 * PI)).clamp(0.0, 1.0)) as f32;
            return (LOCO_IDLE, POSTURE_CROUCH, HEAD_NOD, ch_style_amp, prog);
        }
        if is_darting {
            self.motor_babble_active = false;
            self.active_ch_loco = LOCO_DASH_FWD;
            self.active_ch_posture = POSTURE_CROUCH;
            self.active_ch_head = HEAD_SHAKE_BODY;
            let prog = (1.0 - (self.startle_timer / 1.2)).clamp(0.0, 1.0) as f32;
            return (LOCO_DASH_FWD, POSTURE_CROUCH, HEAD_SHAKE_BODY, ch_style_amp, prog);
        }

        // Advance active emergent 4-channel bout
        if self.motor_babble_active {
            self.motor_elapsed += dt;
            if self.motor_elapsed >= self.motor_duration {
                self.motor_babble_active = false;
                self.motor_elapsed = 0.0;
                let base_cd = (3.4 - 1.3 * pheno.neural.curiosity as f64 - 0.6 * vigor_n as f64
                    + 0.8 * sleep_n as f64)
                    .clamp(1.2, 4.8);
                self.motor_cooldown = base_cd;
                self.active_ch_loco = LOCO_IDLE;
                self.active_ch_posture = POSTURE_NEUTRAL;
                self.active_ch_head = HEAD_FOCUS;
            } else {
                let prog = (((self.motor_elapsed / self.motor_duration.max(0.2)).clamp(0.0, 1.0)
                    * 1000.0)
                    .round() as f32)
                    / 1000.0;
                return (
                    self.active_ch_loco,
                    self.active_ch_posture,
                    self.active_ch_head,
                    ch_style_amp,
                    prog,
                );
            }
        }

        self.motor_cooldown = (self.motor_cooldown - dt).max(0.0);

        // Trigger a new emergent 4-channel combination immediately on verbal cue, or once settled (>= 1.2s)
        let word_triggered = self.word_motor_trigger;
        self.word_motor_trigger = false;
        if self.speed < 0.22 {
            self.motor_settled_timer = (self.motor_settled_timer + dt).min(10.0);
        } else {
            self.motor_settled_timer = 0.0;
        }
        let settled = self.motor_settled_timer >= 1.2;
        let user_stim = settled
            && (stim.call_signal > 0.25
                || stim.play_signal > 0.25
                || stim.touch_signal > 0.30
                || stim.food_signal > 0.25);
        let high_curiosity = settled && (curiosity >= 0.32 || pheno.neural.curiosity >= 0.58);
        let should_babble = word_triggered
            || (user_stim && self.motor_cooldown <= 0.35)
            || (high_curiosity && self.motor_cooldown <= 0.0 && stim.owner_present);

        if should_babble {
            let (l, p, h) = self.select_emergent_motor_combo(ctx_hash, curiosity, pheno.neural.curiosity);
            let dur = (1.55 / (0.72 + 0.56 * pheno.neural.vigor as f64)).clamp(0.90, 2.15);
            self.active_ch_loco = l;
            self.active_ch_posture = p;
            self.active_ch_head = h;
            self.motor_babble_active = true;
            self.motor_elapsed = dt.min(dur * 0.25);
            self.motor_duration = dur;
            self.record_motor_trace(ctx_hash, l, p, h);
            let prog = (((self.motor_elapsed / dur).clamp(0.0, 1.0) * 1000.0).round() as f32) / 1000.0;
            return (l, p, h, ch_style_amp, prog);
        }

        // Baseline organic expression on the 4 channels when not actively babbling
        let prev_combo = (self.active_ch_loco, self.active_ch_posture, self.active_ch_head);
        let loco = if wta_winner == SLOT_TOY && self.lc10a > 0.35 {
            LOCO_DASH_FWD
        } else {
            LOCO_IDLE
        };
        let posture = match affection_behavior {
            "belly_up" => POSTURE_BELLY_UP,
            "cuddle" => POSTURE_CROUCH,
            _ => POSTURE_NEUTRAL,
        };
        let head = if affection_behavior == "nudge" {
            HEAD_NUDGE_PROP
        } else if vocal_active {
            HEAD_VOCAL_CHIRP
        } else if affection_behavior == "belly_up" || affection_behavior == "cuddle" {
            HEAD_TILT
        } else {
            HEAD_FOCUS
        };
        self.active_ch_loco = loco;
        self.active_ch_posture = posture;
        self.active_ch_head = head;
        if (loco, posture, head) != prev_combo
            && (loco != LOCO_IDLE || posture != POSTURE_NEUTRAL || head != HEAD_FOCUS)
        {
            self.record_motor_trace(ctx_hash, loco, posture, head);
        }
        (loco, posture, head, ch_style_amp, 0.0)
    }

    /// Stage 5 explicit debug/test unlock toggle for transcendent introspection (`language_stage = 5`).
    pub fn unlock_stage5(&mut self, enabled: bool) {
        self.stage5_unlocked = enabled;
    }

    /// Upsert a weighted directed edge into the 32-edge semantic causal graph.
    pub fn upsert_causal_edge(&mut self, cause: &str, effect: &str, delta_weight: f32, valence: f32) {
        let c: String = cause.trim().chars().take(28).collect();
        let e: String = effect.trim().chars().take(28).collect();
        if c.is_empty() || e.is_empty() || c == e {
            return;
        }
        let dw = delta_weight.clamp(0.05, 4.0);
        let val = valence.clamp(-1.0, 1.0);
        if let Some(existing) = self
            .causal_graph
            .iter_mut()
            .find(|edge| edge.cause == c && edge.effect == e)
        {
            existing.weight = (((existing.weight + dw).clamp(0.05, 10.0) * 100.0).round()) / 100.0;
            existing.valence =
                ((((existing.valence * 0.7 + val * 0.3).clamp(-1.0, 1.0)) * 100.0).round()) / 100.0;
            return;
        }
        if self.causal_graph.len() >= MAX_CAUSAL_GRAPH {
            if let Some((min_idx, _)) = self.causal_graph.iter().enumerate().min_by(|a, b| {
                a.1.weight
                    .partial_cmp(&b.1.weight)
                    .unwrap_or(std::cmp::Ordering::Equal)
            }) {
                self.causal_graph.remove(min_idx);
            }
        }
        self.causal_graph.push(CausalEdge {
            cause: c,
            effect: e,
            weight: (dw * 100.0).round() / 100.0,
            valence: (val * 100.0).round() / 100.0,
        });
    }

    /// Return the top-`limit` causal graph edges ordered by weight descending.
    pub fn top_causal_edges(&self, limit: usize) -> Vec<CausalEdge> {
        let mut sorted = self.causal_graph.clone();
        sorted.sort_by(|a, b| {
            b.weight
                .partial_cmp(&a.weight)
                .unwrap_or(std::cmp::Ordering::Equal)
                .then_with(|| a.cause.cmp(&b.cause))
        });
        sorted.truncate(limit);
        sorted
    }

    /// Compute the signed relative epigenetic drift vector (`-0.25..=+0.25`) across all 8 knobs
    /// and a compact human-readable summary string.
    pub fn compute_drift_vector_and_summary(&self) -> ([f32; 8], String) {
        const LABELS: [&str; 8] = [
            "g_vis",
            "r_target",
            "eta_social",
            "u_dep",
            "tau_rec",
            "sigma_cx",
            "theta_dfb",
            "g_hunt",
        ];
        let pairs = [
            (self.params.g_vis, self.base_params.g_vis),
            (self.params.r_target, self.base_params.r_target),
            (self.params.eta_social, self.base_params.eta_social),
            (self.params.u_dep, self.base_params.u_dep),
            (self.params.tau_rec, self.base_params.tau_rec),
            (self.params.sigma_cx, self.base_params.sigma_cx),
            (self.params.theta_dfb, self.base_params.theta_dfb),
            (self.params.g_hunt, self.base_params.g_hunt),
        ];
        let mut vec = [0.0f32; 8];
        let mut notable: Vec<(f32, String)> = Vec::new();
        for (idx, (cur, base)) in pairs.iter().enumerate() {
            let rel = ((*cur - *base) / base.abs().max(0.01)).clamp(-0.25, 0.25);
            let rounded = ((rel * 1000.0).round() as f32) / 1000.0;
            vec[idx] = rounded;
            let pct = (rounded * 100.0).round() as i32;
            if pct.abs() >= 2 {
                let sign = if pct > 0 { "+" } else { "" };
                notable.push((rounded.abs(), format!("{} {}{}%", LABELS[idx], sign, pct)));
            }
        }
        notable.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));
        let summary = if notable.is_empty() {
            "초기 균형".to_string()
        } else {
            notable
                .into_iter()
                .take(3)
                .map(|(_, s)| s)
                .collect::<Vec<_>>()
                .join(", ")
        };
        (vec, summary)
    }

    /// v4.0 normalized epigenetic personality drift (`0.0..=1.0`) across the 8 evolved knobs
    /// relative to the initial `base_params` (±25% maximum drift band).
    pub fn compute_personality_drift(&self) -> f32 {
        let pairs = [
            (self.params.g_vis, self.base_params.g_vis),
            (self.params.r_target, self.base_params.r_target),
            (self.params.eta_social, self.base_params.eta_social),
            (self.params.u_dep, self.base_params.u_dep),
            (self.params.tau_rec, self.base_params.tau_rec),
            (self.params.sigma_cx, self.base_params.sigma_cx),
            (self.params.theta_dfb, self.base_params.theta_dfb),
            (self.params.g_hunt, self.base_params.g_hunt),
        ];
        let mut max_rel = 0.0f64;
        let mut sum_rel = 0.0f64;
        for (cur, base) in pairs {
            let rel = (cur - base).abs() / base.abs().max(0.01);
            if rel > max_rel {
                max_rel = rel;
            }
            sum_rel += rel;
        }
        let mean_rel = sum_rel / (pairs.len() as f64);
        let norm = (0.65 * (max_rel / 0.25) + 0.35 * (mean_rel / 0.25)).clamp(0.0, 1.0);
        ((norm * 1000.0).round() as f32 / 1000.0).clamp(0.0, 1.0)
    }

    /// v4.0 Pet-to-Pet Social Contagion & Observational Imitation:
    /// Within 1.2m of a positively valued peer, transfers `(peer_word_hash, peer_slot)` into
    /// `w_kc_slot` at 35% of direct classical-conditioning strength and grows `peer_bond`.
    pub fn observe_peer(
        &mut self,
        peer_id_hash: u32,
        peer_x: f64,
        peer_y: f64,
        peer_slot: u8,
        peer_word_hash: u32,
        peer_word_label: &str,
    ) -> bool {
        if self.is_sleeping {
            return false;
        }
        let dist = (peer_x - self.pos[0]).hypot(peer_y - self.pos[1]);
        if dist > 1.2 {
            return false;
        }

        let (initial_val, _, _) = self.probe_user_valence(peer_id_hash);
        // Peaceful close proximity gently builds positive peer familiarity unless peer was aversive
        if self.ppl1_last < 0.15 && self.overstim_timer < 0.25 && initial_val >= -0.08 {
            let peer_sig = make_user_signature(peer_id_hash);
            let (peer_kc, _) = self.compute_kc_apl(&peer_sig);
            let social_pam = 0.08 * (0.45 + self.params.eta_social / 0.15);
            for (i, &kci) in peer_kc.iter().enumerate() {
                if kci > 0.0 {
                    self.w_kc_avd[i] = (self.w_kc_avd[i] - 0.55 * social_pam * kci).clamp(0.05, 1.5);
                }
            }
        }

        let (peer_valence, _, _) = self.probe_user_valence(peer_id_hash);
        self.last_peer_valence = peer_valence;
        self.last_peer_id_hash = Some(peer_id_hash);
        if peer_valence <= 0.0 {
            return false;
        }

        let social_mimic = self.phenotype_report().neural.social_mimic as f64;
        self.peer_bond =
            (self.peer_bond + 0.035 * (1.25 - dist).max(0.10) * social_mimic).clamp(0.0, 1.0);

        let clean_label: String = peer_word_label.trim().chars().take(24).collect();
        if peer_word_hash == 0 || clean_label.is_empty() || (peer_slot as usize) >= 4 {
            return true;
        }

        let was_known = self.vocab.iter().any(|e| e.hash == peer_word_hash);
        let (word_kc, _) = self.compute_kc_apl(&make_word_signature(peer_word_hash));
        // 35% of direct classical conditioning strength, modulated by L5 social_mimic genotype
        let imitate_lr = 0.35 * 0.40 * (0.50 + 0.50 * peer_valence.clamp(0.0, 1.0)) * social_mimic;
        let slot_idx = peer_slot as usize;
        for (i, &kci) in word_kc.iter().enumerate() {
            if kci > 0.0 {
                self.w_kc_slot[i][slot_idx] =
                    (self.w_kc_slot[i][slot_idx] + imitate_lr * kci).clamp(0.0, 1.8);
            }
        }
        self.refresh_vocab_entry(peer_word_hash, &clean_label, &word_kc);
        if !was_known && self.vocab.iter().any(|e| e.hash == peer_word_hash) {
            self.push_salient_episode(format!("동료 모방:{clean_label}"), 0.55);
            self.upsert_causal_edge("동료 관찰", &format!("모방:{clean_label}"), 0.75, peer_valence as f32);
        }
        true
    }

    /// Append a unique long-term semantic fact (max 12), rotating oldest if full.
    pub fn push_semantic_fact(&mut self, fact: &str) {
        let trimmed = fact.trim();
        if trimmed.is_empty() || self.semantic_facts.iter().any(|f| f == trimmed) {
            return;
        }
        if self.semantic_facts.len() >= MAX_SEMANTIC_FACTS {
            self.semantic_facts.remove(0);
        }
        self.semantic_facts.push(trimmed.to_string());
    }

    /// Compress recurring interaction frequencies and strong 6×6 causal transitions into semantic facts.
    pub fn consolidate_semantic_facts(&mut self) {
        if self.event_counts[EVT_TREAT] >= 3 {
            self.push_semantic_fact("주인은_간식을_잘줌");
        }
        if self.event_counts[EVT_PLAY] >= 3 || self.fetch_deliveries >= 2 {
            self.push_semantic_fact("공놀이를_제일_좋아함");
        }
        if self.event_counts[EVT_PET] >= 3 && self.valence >= 0.10 {
            self.push_semantic_fact("쓰다듬기를_좋아함");
        }
        if self.event_counts[EVT_FEED] >= 3 {
            self.push_semantic_fact("밥그릇_자리를_기억함");
        }
        if self.event_counts[EVT_RELIEVE] >= 2 {
            self.push_semantic_fact("산책_후엔_기분이_좋음");
        }
        if self.bond_depth >= 0.65 && self.owner_valence_mem >= 0.20 {
            self.push_semantic_fact("주인_곁이_가장_안전함");
        }
        if self.reunion_count >= 2 {
            self.push_semantic_fact("주인은_항상_돌아옴");
        }
        for from in 0..N_EVENTS {
            let row_sum: f32 = self.event_transitions[from].iter().sum();
            if row_sum < 2.0 {
                continue;
            }
            for to in 0..N_EVENTS {
                let p = self.event_transitions[from][to] / row_sum;
                if p > 0.55 {
                    let fact = match (from, to) {
                        (EVT_CALL, EVT_TREAT) | (EVT_CALL, EVT_FEED) => Some("부르면_간식이_나옴"),
                        (EVT_CALL, EVT_PLAY) => Some("부르면_놀아줌"),
                        (EVT_CALL, EVT_PET) => Some("부르면_쓰다듬어줌"),
                        (EVT_PLAY, EVT_TREAT) | (EVT_PLAY, EVT_FEED) => Some("놀고나면_간식을_줌"),
                        (EVT_PET, EVT_TREAT) => Some("애교부리면_간식을_줌"),
                        (EVT_FEED, EVT_RELIEVE) => Some("밥먹고_산책을_감"),
                        (EVT_TREAT, EVT_PLAY) => Some("간식후엔_공놀이를_함"),
                        _ => None,
                    };
                    if let Some(f) = fact {
                        self.push_semantic_fact(f);
                    }
                }
            }
        }
    }

    /// Predict the most probable successor event given `from_ev` if `P(next | from_ev) > 0.55`
    /// with sufficient causal evidence (`row_sum >= 2.0`).
    pub fn predict_anticipated_event(&self, from_ev: usize) -> Option<(usize, f64)> {
        if from_ev >= N_EVENTS {
            return None;
        }
        let row = &self.event_transitions[from_ev];
        let row_sum: f32 = row.iter().sum();
        if row_sum < 2.0 {
            return None;
        }
        let mut best_to = 0usize;
        let mut best_val = 0.0f32;
        for (to, &v) in row.iter().enumerate() {
            if v > best_val {
                best_val = v;
                best_to = to;
            }
        }
        let prob = (best_val / row_sum) as f64;
        if prob > 0.55 {
            Some((best_to, prob))
        } else {
            None
        }
    }

    /// Compute v2.6/v3.0 continuous synaptic language maturity (`0.0..=1.0`) and stage (`0..=4`)
    /// from learned `vocab` count, `w_kc_slot` L2 norm, `W_kc_mbon` plastic divergence,
    /// long-term `bond_depth`, and episodic/semantic consolidation.
    pub fn compute_language_growth(&self) -> (u8, f32) {
        let learned_count = self.vocab.iter().filter(|e| e.strength >= 0.10).count();
        let learned_f = learned_count as f64;
        let vocab_score = (learned_f / 6.0).clamp(0.0, 1.0);

        let w_slot_l2 = self
            .w_kc_slot
            .iter()
            .flat_map(|row| row.iter())
            .map(|&w| w * w)
            .sum::<f64>()
            .sqrt();
        let slot_norm_score = (w_slot_l2 / 4.2).clamp(0.0, 1.0);

        let mut mbon_delta_sq = 0.0f64;
        for i in 0..N_KC {
            mbon_delta_sq += (self.w_kc_app[i] - 1.0).powi(2) + (self.w_kc_avd[i] - 1.0).powi(2);
        }
        let mbon_delta_score = (mbon_delta_sq.sqrt() / 3.2).clamp(0.0, 1.0);

        let raw = (0.42 * vocab_score + 0.35 * slot_norm_score + 0.23 * mbon_delta_score).clamp(0.0, 1.0);
        let maturity = ((raw * 1000.0).round() as f32 / 1000.0).clamp(0.0, 1.0);

        // v4.0 Stage 5: transcendent self-awareness (explicit unlock OR bond > 0.80 & vocab >= 18 & drift > 0.05)
        if self.stage5_unlocked
            || (self.bond_depth > 0.80
                && self.vocab.len() >= 18
                && self.compute_personality_drift() > 0.05)
        {
            return (5, 1.0);
        }

        // v3.0 Stage 4: deep bond + rich vocabulary (>= 14) + accumulated episodic/semantic memory
        if self.bond_depth > 0.65
            && self.vocab.len() >= 14
            && learned_count >= 10
            && (self.episodic_memory.len() >= 4 || !self.semantic_facts.is_empty())
        {
            return (4, 1.0);
        }

        let stage = if maturity >= 0.75 {
            3
        } else if maturity >= 0.48 {
            2
        } else if maturity >= 0.22 {
            1
        } else {
            0
        };
        (stage, maturity)
    }

    fn refresh_vocab_entry(&mut self, hash: u32, label: &str, word_kc: &[f64; N_KC]) {
        let scores = self.slot_scores_for_kc(word_kc);
        let mut best_s = 0usize;
        let mut best_v = scores[0];
        for (s, &v) in scores.iter().enumerate().skip(1) {
            if v > best_v {
                best_v = v;
                best_s = s;
            }
        }
        let strength = ((best_v / 2.2).clamp(0.0, 1.0) * 1000.0).round() as f32 / 1000.0;
        let mut newly_learned = false;
        if let Some(entry) = self.vocab.iter_mut().find(|e| e.hash == hash) {
            entry.slot = best_s as u8;
            entry.strength = strength;
            if !label.is_empty() {
                entry.label = label.to_string();
            }
        } else if strength >= 0.05 {
            self.vocab.push(VocabEntry {
                hash,
                label: label.to_string(),
                slot: best_s as u8,
                strength,
            });
            newly_learned = true;
        }
        self.vocab.retain(|e| e.strength >= 0.04);
        self.vocab.sort_by(|a, b| {
            b.strength
                .partial_cmp(&a.strength)
                .unwrap_or(std::cmp::Ordering::Equal)
                .then_with(|| a.hash.cmp(&b.hash))
        });
        if self.vocab.len() > MAX_VOCAB {
            self.vocab.truncate(MAX_VOCAB);
        }
        if newly_learned && !label.is_empty() {
            self.push_episode(format!("단어 학습:{label}"));
        }
    }

    /// Inject an ExR1 arousal pulse whenever speech arrives (learned or unlearned) and pay down
    /// sleep pressure below the dFB sleep threshold if currently asleep so the pet stays awake.
    fn wake_from_speech(&mut self) {
        self.exr1_pulse = self.exr1_pulse.max(EXR1_WAKE_PULSE);
        if self.is_sleeping {
            let dist_owner = (self.mem_owner_pos[0] - self.pos[0])
                .hypot(self.mem_owner_pos[1] - self.pos[1]);
            let safe_owner_bonus = 0.12 * self.valence.max(0.0) * (-dist_owner / 0.60).exp();
            let eff_dfb_thresh = (self.params.theta_dfb - safe_owner_bonus).max(0.0);
            self.sleep_pressure = self.sleep_pressure.min(0.48 * eff_dfb_thresh);
        }
    }

    /// v2.5 pure-connectome word input:
    /// Projects `word_hash` into PN(24) -> KC(160, top 7.5% = 12 sparse active), refreshes the
    /// 5-second eligibility trace `e_word_kc`, and reads `w_kc_slot[160][4]` to drive WTA slots
    /// immediately if the word has already been learned via classical conditioning.
    pub fn hear_word(&mut self, word_hash: u32, raw_label: &str) -> HearWordResult {
        let clean_label: String = raw_label.trim().chars().take(24).collect();
        let label = if clean_label.is_empty() {
            "...".to_string()
        } else {
            clean_label
        };

        let pn_word = make_word_signature(word_hash);
        let (word_kc, _) = self.compute_kc_apl(&pn_word);

        for (e_slot, &kci) in self.e_word_kc.iter_mut().zip(word_kc.iter()) {
            *e_slot = (*e_slot * 0.35 + kci).clamp(0.0, 1.5);
        }
        self.word_eligibility_timer = WORD_ELIGIBILITY_SECONDS;
        self.last_heard_hash = Some(word_hash);
        self.last_heard_label = label.clone();
        self.last_heard_kc = word_kc;
        self.record_style_exposure(word_hash, &label);
        if self.valence >= -0.05 || self.owner_valence_mem >= 0.05 {
            self.bond_depth = (self.bond_depth + 0.018).clamp(0.0, 1.0);
        }
        self.wake_from_speech();
        self.word_motor_trigger = true;

        // Vocal-mimic plasticity (continuous function of theta_vocal: low-threshold vocalizers like
        // birds rapidly acquire auditory echo traces onto Owner even from pure spoken repetition!)
        if !self.is_sleeping && self.params.theta_vocal < 0.20 {
            let echo_lr = (0.20 - self.params.theta_vocal) * 1.65;
            for (i, &kci) in word_kc.iter().enumerate() {
                if kci > 0.0 {
                    self.w_kc_slot[i][SLOT_OWNER] =
                        (self.w_kc_slot[i][SLOT_OWNER] + echo_lr * kci).clamp(0.0, 1.8);
                }
            }
            self.refresh_vocab_entry(word_hash, &label, &word_kc);
        }

        let scores = self.slot_scores_for_kc(&word_kc);
        let mut best_s = 0usize;
        let mut best_v = scores[0];
        for (s, &v) in scores.iter().enumerate().skip(1) {
            if v > best_v {
                best_v = v;
                best_s = s;
            }
        }
        let match_thresh = if self.params.theta_vocal < 0.20 {
            0.14
        } else {
            0.22
        };
        if best_v >= match_thresh {
            self.matched_word_slot = Some(best_s as u8);
            self.word_wta_drive = [
                (scores[0] * 1.15).clamp(0.0, 2.6),
                (scores[1] * 1.15).clamp(0.0, 2.6),
                (scores[2] * 1.15).clamp(0.0, 2.6),
                (scores[3] * 1.15).clamp(0.0, 2.6),
            ];
            self.word_drive_timer = WORD_DRIVE_SECONDS;
            self.exr1_pulse = self.exr1_pulse.max(EXR1_WAKE_PULSE);
            self.refresh_vocab_entry(word_hash, &label, &word_kc);
        } else {
            self.matched_word_slot = None;
            self.word_wta_drive = [0.0; 4];
            self.word_drive_timer = 0.0;
        }

        let strength = ((best_v / 2.2).clamp(0.0, 1.0) * 1000.0).round() as f32 / 1000.0;
        HearWordResult {
            hash: word_hash,
            label,
            matched_slot: self.matched_word_slot,
            slot_scores: [
                scores[0] as f32,
                scores[1] as f32,
                scores[2] as f32,
                scores[3] as f32,
            ],
            strength,
            vocab: self.vocab.clone(),
        }
    }

    /// v2.7 multi-keyword KC superposition (up to 3 tokens from a sentence):
    /// Superposes eligibility traces for all keywords simultaneously and activates the strongest
    /// recognized learned word across the entire phrase (e.g. "이리와 맘마 먹자" -> detects "맘마"!).
    pub fn hear_phrase(&mut self, tokens: &[(u32, String)]) -> HearWordResult {
        let valid: Vec<(u32, String)> = tokens
            .iter()
            .filter_map(|(h, raw)| {
                let lbl: String = raw.trim().chars().take(24).collect();
                if lbl.is_empty() {
                    None
                } else {
                    Some((*h, lbl))
                }
            })
            .take(3)
            .collect();
        if valid.is_empty() {
            return HearWordResult {
                hash: 0,
                label: String::new(),
                matched_slot: None,
                slot_scores: [0.0; 4],
                strength: 0.0,
                vocab: self.vocab.clone(),
            };
        }
        if valid.len() == 1 {
            return self.hear_word(valid[0].0, &valid[0].1);
        }

        let mut superposed_e = [0.0f64; N_KC];
        let mut combined_scores = [0.0f64; 4];
        let mut best_token_idx = 0usize;
        let mut best_token_score = -1.0f64;
        let mut best_token_kc = [0.0f64; N_KC];
        let mut best_slot = 0usize;

        for (idx, (hash, label)) in valid.iter().enumerate() {
            let pn_word = make_word_signature(*hash);
            let (word_kc, _) = self.compute_kc_apl(&pn_word);
            for (acc, &kci) in superposed_e.iter_mut().zip(word_kc.iter()) {
                *acc = (*acc + 0.75 * kci).clamp(0.0, 1.5);
            }
            self.record_style_exposure(*hash, label);

            if !self.is_sleeping && self.params.theta_vocal < 0.20 {
                let echo_lr = (0.20 - self.params.theta_vocal) * 1.25;
                for (i, &kci) in word_kc.iter().enumerate() {
                    if kci > 0.0 {
                        self.w_kc_slot[i][SLOT_OWNER] =
                            (self.w_kc_slot[i][SLOT_OWNER] + echo_lr * kci).clamp(0.0, 1.8);
                    }
                }
                self.refresh_vocab_entry(*hash, label, &word_kc);
            }

            let sc = self.slot_scores_for_kc(&word_kc);
            let mut local_best = 0.0f64;
            let mut local_slot = 0usize;
            for (s, &v) in sc.iter().enumerate() {
                combined_scores[s] = (combined_scores[s] + v).clamp(0.0, 3.0);
                if v > local_best {
                    local_best = v;
                    local_slot = s;
                }
            }
            if local_best > best_token_score {
                best_token_score = local_best;
                best_token_idx = idx;
                best_token_kc = word_kc;
                best_slot = local_slot;
            }
        }

        for (e_slot, &sup) in self.e_word_kc.iter_mut().zip(superposed_e.iter()) {
            *e_slot = (*e_slot * 0.35 + sup).clamp(0.0, 1.5);
        }
        self.word_eligibility_timer = WORD_ELIGIBILITY_SECONDS;
        let (chosen_hash, chosen_label) = valid[best_token_idx].clone();
        self.last_heard_hash = Some(chosen_hash);
        self.last_heard_label = chosen_label.clone();
        self.last_heard_kc = best_token_kc;
        if self.valence >= -0.05 || self.owner_valence_mem >= 0.05 {
            self.bond_depth = (self.bond_depth + 0.022).clamp(0.0, 1.0);
        }
        self.wake_from_speech();
        self.word_motor_trigger = true;

        let match_thresh = if self.params.theta_vocal < 0.20 {
            0.14
        } else {
            0.22
        };
        if best_token_score >= match_thresh {
            self.matched_word_slot = Some(best_slot as u8);
            self.word_wta_drive = [
                (combined_scores[0] * 1.15).clamp(0.0, 2.6),
                (combined_scores[1] * 1.15).clamp(0.0, 2.6),
                (combined_scores[2] * 1.15).clamp(0.0, 2.6),
                (combined_scores[3] * 1.15).clamp(0.0, 2.6),
            ];
            self.word_drive_timer = WORD_DRIVE_SECONDS;
            self.exr1_pulse = self.exr1_pulse.max(EXR1_WAKE_PULSE);
            self.refresh_vocab_entry(chosen_hash, &chosen_label, &best_token_kc);
        } else {
            self.matched_word_slot = None;
            self.word_wta_drive = [0.0; 4];
            self.word_drive_timer = 0.0;
        }

        let strength = ((best_token_score.max(0.0) / 2.2).clamp(0.0, 1.0) * 1000.0).round() as f32 / 1000.0;
        HearWordResult {
            hash: chosen_hash,
            label: chosen_label,
            matched_slot: self.matched_word_slot,
            slot_scores: [
                combined_scores[0] as f32,
                combined_scores[1] as f32,
                combined_scores[2] as f32,
                combined_scores[3] as f32,
            ],
            strength,
            vocab: self.vocab.clone(),
        }
    }

    /// Update pee-pad / walk landmark position.
    pub fn set_pad_pos(&mut self, x: f64, y: f64) {
        self.pad_pos = [x.clamp(-3.8, 3.8), y.clamp(-3.8, 3.8)];
    }

    /// Relieve bladder/walk need immediately with a PAM dopamine reward pulse.
    pub fn relieve_bladder(&mut self) {
        self.bladder = 0.0;
        self.cpg_vocal = 0.0;
        self.relieve_boost = 1.0;
    }

    /// Compact JS-friendly action entrypoint (backward-compatible 6-arg v1 signature,
    /// automatically integrating stateful v2 toy/food/pad/bladder circuits).
    pub fn step_action(
        &mut self,
        dt: f64,
        owner_x: f64,
        owner_y: f64,
        stim_strength: f64,
        user_id_hash: u32,
        action_code: u8,
    ) -> StepSnapshot {
        let s = stim_strength.clamp(0.0, 1.0);
        let mut stim = Stimulus {
            owner_present: action_code != ACTION_ABSENT,
            owner_x,
            owner_y,
            door_x: self.door_pos[0],
            door_y: self.door_pos[1],
            pad_x: self.pad_pos[0],
            pad_y: self.pad_pos[1],
            bowl_x: self.bowl_pos[0],
            bowl_y: self.bowl_pos[1],
            food_amount: self.food_amount,
            toy_present: self.toy_present,
            toy_x: self.toy_pos[0],
            toy_y: self.toy_pos[1],
            toy_speed: self.toy_speed,
            user_id_hash: if action_code == ACTION_ABSENT {
                None
            } else {
                Some(user_id_hash)
            },
            need_level: self.need_level,
            wake_action: is_wake_action(action_code),
            ..Stimulus::default()
        };
        match action_code {
            ACTION_CALL => stim.call_signal = s,
            ACTION_PET => stim.touch_signal = s,
            ACTION_TREAT => {
                stim.food_signal = s;
                stim.bowl_x = owner_x;
                stim.bowl_y = owner_y;
            }
            ACTION_PLAY => stim.play_signal = s,
            ACTION_STARTLE => stim.startle_signal = s,
            ACTION_ABSENT => {
                stim.owner_present = false;
                stim.door_x = self.door_pos[0];
                stim.door_y = self.door_pos[1];
            }
            ACTION_DOOR_REUNION => {
                stim.owner_present = true;
                stim.door_sound = s;
                stim.call_signal = 0.8 * s;
            }
            ACTION_RELIEVE => {
                stim.relieve_signal = s.max(0.5);
            }
            _ => {}
        }
        let snap = self.step_stimulus(dt, &stim);
        // Gentle floor friction decay on stateful toy speed when not held
        if self.toy_present && !self.holding_toy {
            self.toy_speed *= (-dt.clamp(1e-4, 0.5) * 0.55).exp();
            if self.toy_speed < 0.02 {
                self.toy_speed = 0.0;
            }
        }
        snap
    }

    /// Extended v2 step accepting live toy `(toy_x, toy_y, toy_speed)` and food `(food_x, food_y, food_amount)` inputs.
    #[allow(clippy::too_many_arguments)]
    pub fn step_v2(
        &mut self,
        dt: f64,
        owner_x: f64,
        owner_y: f64,
        stim_strength: f64,
        user_id_hash: u32,
        action_code: u8,
        toy_x: f64,
        toy_y: f64,
        toy_speed: f64,
        food_x: f64,
        food_y: f64,
        food_amount: f64,
    ) -> StepSnapshot {
        let s = stim_strength.clamp(0.0, 1.0);
        self.bowl_pos = [food_x.clamp(-3.8, 3.8), food_y.clamp(-3.8, 3.8)];
        let clamped_food = food_amount.clamp(0.0, 1.0);
        if clamped_food > self.food_amount + 0.05 {
            self.food_just_filled_timer = 2.0;
        }
        self.food_amount = clamped_food;
        let toy_present = toy_speed > 0.0 || self.toy_present || self.holding_toy;
        if !self.holding_toy {
            self.toy_pos = [toy_x.clamp(-3.8, 3.8), toy_y.clamp(-3.8, 3.8)];
            self.toy_speed = toy_speed.max(0.0);
        }
        self.toy_present = toy_present;

        let mut stim = Stimulus {
            owner_present: action_code != ACTION_ABSENT,
            owner_x,
            owner_y,
            door_x: self.door_pos[0],
            door_y: self.door_pos[1],
            pad_x: self.pad_pos[0],
            pad_y: self.pad_pos[1],
            bowl_x: self.bowl_pos[0],
            bowl_y: self.bowl_pos[1],
            food_amount: clamped_food,
            toy_present,
            toy_x: self.toy_pos[0],
            toy_y: self.toy_pos[1],
            toy_speed: self.toy_speed,
            user_id_hash: if action_code == ACTION_ABSENT {
                None
            } else {
                Some(user_id_hash)
            },
            need_level: self.need_level,
            wake_action: is_wake_action(action_code),
            ..Stimulus::default()
        };
        match action_code {
            ACTION_CALL => stim.call_signal = s,
            ACTION_PET => stim.touch_signal = s,
            ACTION_TREAT => {
                stim.food_signal = s;
                stim.bowl_x = food_x;
                stim.bowl_y = food_y;
            }
            ACTION_PLAY => stim.play_signal = s,
            ACTION_STARTLE => stim.startle_signal = s,
            ACTION_ABSENT => {
                stim.owner_present = false;
            }
            ACTION_DOOR_REUNION => {
                stim.owner_present = true;
                stim.door_sound = s;
                stim.call_signal = 0.8 * s;
            }
            ACTION_RELIEVE => {
                stim.relieve_signal = s.max(0.5);
            }
            _ => {}
        }
        self.step_stimulus(dt, &stim)
    }

    fn step_sub(&mut self, dt: f64, stim: &Stimulus) -> StepSnapshot {
        let p = self.params.clone();

        // Advance integer millisecond clock for 2.5s eligibility trace ring buffer
        self.sim_time_rem_s += dt;
        let add_ms = (self.sim_time_rem_s * 1000.0).floor() as u32;
        if add_ms > 0 {
            self.sim_time_ms = self.sim_time_ms.saturating_add(add_ms);
            self.sim_time_rem_s -= (add_ms as f64) / 1000.0;
        }

        // ------------------------------------------------------------------
        // A. Tsodyks-Markram Short-Term Synaptic Depression / Habituation
        //    dx_k/dt = (1 - x_k) / tau_rec - u_dep * x_k * s_k(t)
        // ------------------------------------------------------------------
        let s_vec = [
            stim.touch_signal,
            stim.play_signal,
            stim.call_signal,
            stim.food_signal,
        ];
        let rec_rate = 1.0 / p.tau_rec.max(0.1);
        for (x_slot, &s_val) in self.x_hab.iter_mut().zip(s_vec.iter()) {
            let dep_rate = p.u_dep * s_val * 0.75;
            let next_x = (*x_slot + dt * rec_rate) / (1.0 + dt * (rec_rate + dep_rate));
            *x_slot = next_x.clamp(0.0, 1.0);
        }
        let [x_touch, x_play, x_call, x_food] = self.x_hab;
        let eff_touch = x_touch * stim.touch_signal;
        let eff_play = x_play * stim.play_signal;
        let eff_call = x_call * stim.call_signal;
        let eff_food = x_food * stim.food_signal;

        let overstim_drive = ((0.48 - x_touch) * 2.2).max(0.0) * stim.touch_signal;
        self.overstim_timer =
            (self.overstim_timer * (-dt / 4.0).exp() + overstim_drive * dt * 3.0).max(0.0);
        // Universal Giant-Fiber / Mauthner startle escape reflex (immediate sharp Dart turn)
        let was_darting = self.startle_timer > 0.15 && !self.is_sleeping;
        self.startle_timer =
            (self.startle_timer * (-dt / 0.85).exp() + stim.startle_signal * dt * 4.5).clamp(0.0, 1.2);
        let is_darting = self.startle_timer > 0.15 && !self.is_sleeping;
        if !was_darting && is_darting {
            let tag = self.format_social_episode("깜짝 놀람");
            self.push_salient_episode(tag, 0.95);
            let cause = self.format_social_episode("놀래킴");
            self.upsert_causal_edge(&cause, "경계/회피", 0.85, -0.80);
        }

        // ------------------------------------------------------------------
        // A2. v2 Visual Hunting (LC10a) + Toy Tsodyks-Markram Habituation
        //     LC10a = g_hunt * toy_speed * x_hab_toy (fast motion excites, stop decays)
        // ------------------------------------------------------------------
        let dx_ow_pre = stim.owner_x - self.pos[0];
        let dy_ow_pre = stim.owner_y - self.pos[1];
        let dist_owner_pre = dx_ow_pre.hypot(dy_ow_pre);

        let toy_present_eff = stim.toy_present || self.holding_toy;
        if !self.holding_toy && stim.toy_present {
            self.toy_pos = [stim.toy_x, stim.toy_y];
            self.toy_speed = stim.toy_speed.max(0.0);
        }
        let toy_stim_drive = if toy_present_eff {
            (stim.toy_speed.max(0.0) * 0.5).min(1.5)
                + if self.holding_toy { 1.35 } else { 0.0 }
                + 0.35 * stim.play_signal
        } else {
            0.0
        };
        let toy_dep_rate = p.u_dep * 1.25 * toy_stim_drive;
        self.x_hab_toy = ((self.x_hab_toy + dt * rec_rate)
            / (1.0 + dt * (rec_rate + toy_dep_rate)))
            .clamp(0.0, 1.0);

        let lc10a_target = if toy_present_eff && !self.holding_toy && !self.is_sleeping {
            (p.g_hunt * stim.toy_speed.max(0.0) * self.x_hab_toy).clamp(0.0, 2.5)
        } else {
            0.0
        };
        self.lc10a += (dt / 0.18).min(1.0) * (lc10a_target - self.lc10a);

        let dist_toy_pre = (self.toy_pos[0] - self.pos[0]).hypot(self.toy_pos[1] - self.pos[1]);
        let mut hunt_pam_bonus = 0.0;
        if !self.holding_toy
            && stim.toy_present
            && !self.is_sleeping
            && dist_toy_pre <= 0.18
            && self.x_hab_toy > 0.45
            && (self.lc10a > 0.08 || stim.toy_speed > 0.05 || stim.play_signal > 0.2)
        {
            self.holding_toy = true;
            hunt_pam_bonus += 0.16;
            self.params.g_hunt = clamp_epigenetic(
                self.params.g_hunt + 0.035 * self.base_params.g_hunt,
                self.base_params.g_hunt,
                0.10,
                3.0,
            );
        }
        if self.holding_toy {
            // Habituation drop (emerges rapidly for high u_dep / long tau_rec)
            if self.x_hab_toy < 0.42 || self.is_sleeping {
                self.holding_toy = false;
                self.toy_speed = 0.0;
            } else if stim.owner_present && dist_owner_pre <= 0.45 && self.valence >= 0.0 {
                // Delivered toy right to the owner's feet (emerges for low r_target + slow habituation)
                self.holding_toy = false;
                self.toy_pos = [
                    self.pos[0] + 0.14 * self.heading.cos(),
                    self.pos[1] + 0.14 * self.heading.sin(),
                ];
                self.toy_speed = 0.0;
                self.fetch_deliveries = self.fetch_deliveries.saturating_add(1);
                let tag = self.format_social_episode("장난감 물어오기");
                self.push_salient_episode(tag, 1.15);
                let cause = self.format_social_episode("공놀이");
                self.upsert_causal_edge(&cause, "보상/애착", 0.95, 0.85);
                self.params.g_hunt = clamp_epigenetic(
                    self.params.g_hunt + 0.05 * self.base_params.g_hunt,
                    self.base_params.g_hunt,
                    0.10,
                    3.0,
                );
                hunt_pam_bonus += 0.32 * (0.4 + p.eta_social / 0.15);
            }
        }

        // ------------------------------------------------------------------
        // A3. v2 Feeding & Energy (SEZ / sNPF / NPF) + Bladder Accumulation
        // ------------------------------------------------------------------
        let hunger_rate = if self.is_sleeping { 0.0004 } else { 0.0018 };
        self.hunger = (self.hunger + dt * hunger_rate).clamp(0.0, 1.0);
        let snpf = self.hunger;

        let avail_food = stim.food_amount.max(self.food_amount).clamp(0.0, 1.0);
        let dist_food_pre = (stim.bowl_x - self.pos[0]).hypot(stim.bowl_y - self.pos[1]);
        let mut sez_pam_bonus = 0.0;
        let mut post_meal_sleep_add = 0.0;
        let mut sez_osc = 0.0;

        let was_sez_active = self.sez_active;
        let hungry_for_bite = if was_sez_active {
            self.hunger > SEZ_STOP_HUNGER
        } else {
            self.hunger >= SEZ_START_HUNGER
        };
        if dist_food_pre <= 0.20
            && avail_food > 0.01
            && !self.is_sleeping
            && self.wake_stretch_remaining <= 0.0
            && (hungry_for_bite || stim.food_signal > 0.1)
        {
            self.sez_active = true;
            if !was_sez_active {
                self.push_episode("먹이 섭취".to_string());
            }
            self.cpg_phase_sez = (self.cpg_phase_sez + dt * 2.0 * PI * 3.2) % (2.0 * PI);
            sez_osc = self.cpg_phase_sez.sin();
            let bite = (0.14 * dt).min(avail_food);
            self.food_amount = (avail_food - bite).max(0.0);
            self.hunger = (self.hunger - 0.18 * dt).max(0.0);
            sez_pam_bonus = 0.34 * (0.4 + snpf);
            post_meal_sleep_add = 0.020 * dt;
            self.bladder = (self.bladder + 0.010 * dt).clamp(0.0, 1.0);
        } else {
            self.sez_active = false;
        }

        // Physiological bladder accumulation & relief reward
        if stim.relieve_signal > 0.2 {
            self.bladder = 0.0;
            self.relieve_boost = self.relieve_boost.max(stim.relieve_signal.clamp(0.5, 1.0));
        } else {
            let bladder_rate = if self.is_sleeping { 0.00025 } else { 0.0012 };
            self.bladder = (self.bladder + dt * bladder_rate).clamp(0.0, 1.0);
        }
        let relieve_pam_bonus = 0.38 * self.relieve_boost * (0.5 + p.eta_social / 0.15);
        self.relieve_boost *= (-dt / 1.5).exp();

        // ------------------------------------------------------------------
        // B. Mushroom Body (PN -> KC CSR + APL -> MBON, Anti-Hebbian LTD, MBON->DAN Error)
        // ------------------------------------------------------------------
        if stim.owner_present && !self.last_owner_present && self.absence_time >= 5.0 {
            self.reunion_boost = (0.4 + 0.06 * self.absence_time).min(1.5);
            self.absence_time = 0.0;
            self.reunion_count = self.reunion_count.saturating_add(1);
            let tag = self.format_social_episode("주인 재회");
            self.push_episode(tag);
            self.consolidate_semantic_facts();
        } else if !stim.owner_present {
            self.absence_time += dt;
        }
        self.last_owner_present = stim.owner_present;
        self.reunion_boost *= (-dt / 3.0).exp();

        let pn_vec = match stim.user_id_hash {
            Some(uid) => make_user_signature(uid),
            None => [0.0; N_PN],
        };
        let (kc, _apl_val) = self.compute_kc_apl(&pn_vec);
        self.kc = kc;

        let mut kc_any = false;
        let mut kc_nz = 0usize;
        for &v in &self.kc {
            if v > 0.0 {
                kc_any = true;
                kc_nz += 1;
            }
        }

        let mut app_mean = 0.0;
        let mut avd_mean = 0.0;
        let conn = self.connectome;
        for m in 0..N_MBON {
            let base = m * N_KC;
            let mut a = 0.0;
            let mut v = 0.0;
            if kc_any {
                for i in 0..N_KC {
                    if self.kc[i] > 0.0 {
                        a += self.w_kc_app[i] * (conn.mask_kc_app[base + i] as f64) * self.kc[i];
                        v += self.w_kc_avd[i] * (conn.mask_kc_avd[base + i] as f64) * self.kc[i];
                    }
                }
            }
            self.mbon_app[m] = a;
            self.mbon_avd[m] = v;
            app_mean += a;
            avd_mean += v;
        }
        app_mean /= N_MBON as f64;
        avd_mean /= N_MBON as f64;

        if kc_any {
            self.valence = (app_mean - avd_mean) / (app_mean + avd_mean + 1e-9);
        } else {
            self.valence *= (-dt / 5.0).exp();
        }
        if stim.owner_present && stim.user_id_hash == Some(0) {
            self.owner_valence_mem = (self.owner_valence_mem * 0.999).max(self.valence);
        } else if stim.owner_present && self.valence > self.owner_valence_mem {
            self.owner_valence_mem = self.valence;
        }

        let pred_error_pam = (1.0 - 0.72 * self.valence.max(0.0)).max(0.12);
        let social_rew = p.eta_social * (eff_touch + 0.65 * eff_call);
        let food_play_rew = self.eta_food * (1.2 * eff_food + 0.70 * eff_play);
        let reunion_rew =
            (0.35 + 0.65 * p.eta_social / 0.15) * self.reunion_boost * (0.5 + stim.call_signal);
        let surprise_mult = 1.0 + 1.8 * (eff_food + self.reunion_boost);
        let food_fill_pam = if self.word_eligibility_timer > 0.0 && self.food_just_filled_timer > 0.0 {
            0.28
        } else {
            0.0
        };
        let dan_pam = (social_rew * pred_error_pam
            + food_play_rew * (0.5 + 0.5 * pred_error_pam)
            + reunion_rew
            + hunt_pam_bonus
            + sez_pam_bonus
            + relieve_pam_bonus
            + food_fill_pam)
            * surprise_mult
            + self.clicker_pam_pulse;

        let pred_error_ppl1 = (1.0 + 0.72 * self.valence.min(0.0)).max(0.12);
        let dan_ppl1 = self.eta_averse * (stim.startle_signal + 0.35 * overstim_drive) * pred_error_ppl1
            + self.clicker_ppl1_pulse;
        self.clicker_pam_pulse *= (-dt / 0.65).exp();
        if self.clicker_pam_pulse < 0.005 {
            self.clicker_pam_pulse = 0.0;
        }
        self.clicker_ppl1_pulse *= (-dt / 0.55).exp();
        if self.clicker_ppl1_pulse < 0.005 {
            self.clicker_ppl1_pulse = 0.0;
        }

        self.pam_last = dan_pam;
        self.ppl1_last = dan_ppl1;

        // v3.0 Long-term attachment (bond_depth): slow PAM / close-sleep accumulation, ultra-slow decay
        let close_sleep_bond = if self.is_sleeping
            && stim.owner_present
            && dist_owner_pre <= p.r_target + 0.85
            && self.valence >= -0.05
        {
            0.003
        } else {
            0.0
        };
        let full_pheno = self.phenotype_report();
        let neural_pheno = &full_pheno.neural;
        let gene_bond_mult = neural_pheno.bond_gain as f64;
        let gene_skep_mult = neural_pheno.skepticism_sens as f64;
        let gene_stride_scale = neural_pheno.stride_scale as f64;
        let gene_sleep_mult = neural_pheno.sleep_drive as f64;
        let gene_social_mult = neural_pheno.social_mimic as f64;
        let gene_belly_bias = neural_pheno.belly_up_bias as f64;

        let bond_gain = dt * (0.045 * dan_pam.min(1.8) + close_sleep_bond) * gene_bond_mult;
        let bond_loss = if dan_ppl1 > 0.12 {
            dt * 0.012 * dan_ppl1
        } else {
            0.0
        };
        self.bond_depth =
            (self.bond_depth * (-dt / 86400.0).exp() + bond_gain - bond_loss).clamp(0.0, 1.0);
        if self.bond_depth >= 0.65 && self.owner_valence_mem >= 0.20 {
            self.push_semantic_fact("주인_곁이_가장_안전함");
        }

        // v4.0 Epigenetic Knob Drift (±25% around initial base_params; zero species if/else)
        if self.bond_depth > 0.60 && !is_darting && dan_ppl1 < 0.08 {
            let bond_excess = self.bond_depth - 0.60;
            self.params.u_dep = clamp_epigenetic(
                self.params.u_dep - dt * 0.0045 * bond_excess * self.base_params.u_dep,
                self.base_params.u_dep,
                0.01,
                0.95,
            );
            self.params.r_target = clamp_epigenetic(
                self.params.r_target - dt * 0.0045 * bond_excess * self.base_params.r_target,
                self.base_params.r_target,
                0.05,
                3.0,
            );
            self.params.eta_social = clamp_epigenetic(
                self.params.eta_social + dt * 0.003 * bond_excess * self.base_params.eta_social,
                self.base_params.eta_social,
                0.005,
                0.80,
            );
        }
        if dan_ppl1 > 0.10 || is_darting {
            let stress = dan_ppl1 + if is_darting { 0.25 } else { 0.0 };
            self.params.sigma_cx = clamp_epigenetic(
                self.params.sigma_cx + dt * 0.022 * stress * self.base_params.sigma_cx,
                self.base_params.sigma_cx,
                0.01,
                1.0,
            );
            self.params.r_target = clamp_epigenetic(
                self.params.r_target + dt * 0.014 * stress * self.base_params.r_target,
                self.base_params.r_target,
                0.05,
                3.0,
            );
            self.params.g_vis = clamp_epigenetic(
                self.params.g_vis - dt * 0.008 * stress * self.base_params.g_vis,
                self.base_params.g_vis,
                0.05,
                2.0,
            );
        }
        if self.lc10a > 0.50 && !self.is_sleeping {
            self.params.g_hunt = clamp_epigenetic(
                self.params.g_hunt + dt * 0.014 * self.lc10a * self.base_params.g_hunt,
                self.base_params.g_hunt,
                0.10,
                3.0,
            );
        }

        // Anti-Hebbian LTD (dw_ij/dt = -eta * KC_i * DAN_j + (w_0 - w_ij) / tau_forget)
        if kc_any {
            let decay = 1.0 / self.tau_forget;
            for i in 0..N_KC {
                let kci = self.kc[i];
                self.w_kc_avd[i] =
                    (self.w_kc_avd[i] + dt * (-2.8 * dan_pam * kci + (1.0 - self.w_kc_avd[i]) * decay))
                        .clamp(0.05, 1.5);
                self.w_kc_app[i] =
                    (self.w_kc_app[i] + dt * (-2.8 * dan_ppl1 * kci + (1.0 - self.w_kc_app[i]) * decay))
                        .clamp(0.05, 1.5);
            }
        }

        // v2.5 Classical Word Conditioning: reinforce w_kc_slot[160][4] proportional to PAM
        // when a reinforcing slot event occurs within 5 s of hear_word(...)!
        if self.word_eligibility_timer > 0.0 {
            let slot_event: [f64; 4] = [
                eff_call
                    .max(eff_touch)
                    .max(stim.door_sound)
                    .max(if self.reunion_boost > 0.35 { 0.8 } else { 0.0 }),
                eff_play
                    .max((self.lc10a * 0.7).min(1.0))
                    .max(if self.holding_toy { 0.9 } else { 0.0 }),
                eff_food
                    .max(stim.food_signal)
                    .max(if self.sez_active { 1.0 } else { 0.0 })
                    .max(if self.food_just_filled_timer > 0.0 { 0.85 } else { 0.0 }),
                stim.relieve_signal
                    .max(self.relieve_boost)
                    .max(if !stim.owner_present { 0.55 } else { 0.0 }),
            ];
            let vocal_plasticity = (1.0 + (0.45 - p.theta_vocal).max(0.0) * 3.5) * gene_social_mult;
            let mut learned_any = false;
            for (s, &ev) in slot_event.iter().enumerate() {
                if ev > 0.12 {
                    let dopa = (dan_pam + 0.14 * ev).min(1.6);
                    let lr = dt * 0.65 * vocal_plasticity * dopa * ev;
                    for (i, &ei) in self.e_word_kc.iter().enumerate() {
                        if ei > 1e-4 {
                            self.w_kc_slot[i][s] =
                                (self.w_kc_slot[i][s] + lr * ei).clamp(0.0, 1.8);
                            for other in 0..4 {
                                if other != s {
                                    self.w_kc_slot[i][other] = (self.w_kc_slot[i][other]
                                        * (1.0 - 0.15 * lr * ei).max(0.0))
                                    .clamp(0.0, 1.8);
                                }
                            }
                        }
                    }
                    learned_any = true;
                }
            }
            if learned_any {
                if let Some(wh) = self.last_heard_hash {
                    let lbl = self.last_heard_label.clone();
                    let wkc = self.last_heard_kc;
                    self.refresh_vocab_entry(wh, &lbl, &wkc);
                }
            }
            self.word_eligibility_timer = (self.word_eligibility_timer - dt).max(0.0);
            if self.word_eligibility_timer <= 0.0 {
                self.e_word_kc = [0.0; N_KC];
            } else {
                let e_dec = (-dt / WORD_ELIGIBILITY_SECONDS).exp();
                for e_slot in &mut self.e_word_kc {
                    *e_slot *= e_dec;
                }
            }
        }
        self.food_just_filled_timer = (self.food_just_filled_timer - dt).max(0.0);
        self.word_drive_timer = (self.word_drive_timer - dt).max(0.0);
        if self.word_drive_timer <= 0.0 {
            self.word_wta_drive = [0.0; 4];
            self.matched_word_slot = None;
        }

        // ------------------------------------------------------------------
        // C. Sleep / Arousal / Need Gate (ER5 + dFB + ExR1)
        // ------------------------------------------------------------------
        let dx_ow = stim.owner_x - self.pos[0];
        let dy_ow = stim.owner_y - self.pos[1];
        let dist_owner = dx_ow.hypot(dy_ow);

        let eff_need = stim.need_level.max(self.bladder);

        // Wake arousal: a call, a touch, a treat, play or a startle (action codes 1-5, or their signals), or a toy
        // moving faster than WAKE_TOY_SPEED, injects an ExR1 pulse that clears the dFB wake threshold at once.
        let interaction = stim
            .call_signal
            .max(stim.touch_signal)
            .max(stim.food_signal)
            .max(stim.play_signal)
            .max(stim.startle_signal);

        // v3.0 Owner state inference ("playful" | "calm" | "away") from motion & interaction interval
        let owner_state: &'static str = if !stim.owner_present {
            self.owner_motion_ema *= (-dt / 1.5).exp();
            self.owner_idle_timer = 0.0;
            "away"
        } else {
            let owner_vel = if self.owner_pos_initialized {
                ((stim.owner_x - self.prev_owner_pos[0])
                    .hypot(stim.owner_y - self.prev_owner_pos[1])
                    / dt.max(1e-4))
                .clamp(0.0, 4.0)
            } else {
                0.0
            };
            self.prev_owner_pos = [stim.owner_x, stim.owner_y];
            self.owner_pos_initialized = true;
            self.owner_motion_ema += (dt / 0.8).min(1.0) * (owner_vel - self.owner_motion_ema);
            let active_input = interaction > 0.05
                || (toy_present_eff && stim.toy_speed > 0.25)
                || stim.food_signal > 0.05
                || stim.relieve_signal > 0.10
                || self.word_eligibility_timer > WORD_ELIGIBILITY_SECONDS - 0.35;
            if active_input || self.owner_motion_ema > 0.35 {
                self.owner_idle_timer = 0.0;
            } else {
                self.owner_idle_timer = (self.owner_idle_timer + dt).min(600.0);
            }
            if stim.play_signal > 0.15
                || (toy_present_eff && stim.toy_speed > 0.35)
                || self.owner_motion_ema > 0.32
                || stim.call_signal > 0.35
            {
                "playful"
            } else {
                "calm"
            }
        };

        // v3.0 6×6 Causal event transition learning & sequence anticipation (P(next | prev) > 0.55)
        let current_event: Option<u8> = if stim.relieve_signal > 0.25 || self.relieve_boost > 0.85 {
            Some(EVT_RELIEVE as u8)
        } else if stim.food_signal > 0.30 {
            Some(EVT_TREAT as u8)
        } else if self.sez_active || self.food_just_filled_timer > 1.75 {
            Some(EVT_FEED as u8)
        } else if stim.play_signal > 0.30 || (toy_present_eff && stim.toy_speed > 0.60) {
            Some(EVT_PLAY as u8)
        } else if stim.touch_signal > 0.30 {
            Some(EVT_PET as u8)
        } else if stim.call_signal > 0.30 || stim.door_sound > 0.30 {
            Some(EVT_CALL as u8)
        } else {
            None
        };
        if let Some(ev) = current_event {
            if self.prev_tick_event != Some(ev) {
                self.event_counts[ev as usize] = self.event_counts[ev as usize].saturating_add(1);
                if let Some(prev_ev) = self.last_event_id {
                    if prev_ev != ev && self.since_last_event_s <= 20.0 {
                        let cell = &mut self.event_transitions[prev_ev as usize][ev as usize];
                        *cell = (*cell + 1.0).min(60.0);
                        self.upsert_causal_edge(
                            event_name(prev_ev as usize),
                            event_name(ev as usize),
                            0.65,
                            self.valence as f32,
                        );
                    }
                }
                self.last_event_id = Some(ev);
                self.since_last_event_s = 0.0;
                self.consolidate_semantic_facts();
            }
        }
        self.prev_tick_event = current_event;
        if current_event.is_none() {
            self.since_last_event_s = (self.since_last_event_s + dt).min(300.0);
        }
        let (anticipated_slot, anticipated_prob): (Option<u8>, f64) =
            if stim.owner_present && !self.is_sleeping && !is_darting && self.since_last_event_s <= 6.0
            {
                if let Some(last_ev) = self.last_event_id {
                    if let Some((next_ev, prob)) = self.predict_anticipated_event(last_ev as usize) {
                        (Some(event_to_slot(next_ev)), prob)
                    } else {
                        (None, 0.0)
                    }
                } else {
                    (None, 0.0)
                }
            } else {
                (None, 0.0)
            };

        // v4.0 Prediction-Error Metacognition & Skepticism (8-second expectation window)
        self.prediction_error = (self.prediction_error * (-dt / 6.0).exp()).clamp(0.0, 1.0);
        self.trust_boost = (self.trust_boost * (-dt / 4.0).exp()).clamp(0.0, 1.0);
        self.skepticism = (self.skepticism * (-dt / 45.0).exp()).clamp(0.0, 1.0);
        if self.pending_anticipation_slot.is_none() {
            if let Some(aslot) = anticipated_slot {
                if anticipated_prob > 0.55 && stim.owner_present && !self.is_sleeping {
                    self.pending_anticipation_slot = Some(aslot);
                    self.pending_anticipation_prob = anticipated_prob;
                    self.pending_anticipation_timer = 0.0;
                }
            }
        }
        if let Some(expected_slot) = self.pending_anticipation_slot {
            let slot_fulfilled = match expected_slot as usize {
                SLOT_OWNER => {
                    stim.touch_signal > 0.25
                        || (self.pending_anticipation_timer > 0.6
                            && stim.call_signal > 0.35
                            && self.prev_tick_event != Some(EVT_CALL as u8))
                }
                SLOT_TOY => {
                    stim.play_signal > 0.25
                        || (toy_present_eff && stim.toy_speed > 0.40)
                        || self.holding_toy
                }
                SLOT_FOOD => {
                    stim.food_signal > 0.25 || self.sez_active || self.food_just_filled_timer > 1.5
                }
                SLOT_DOOR => stim.relieve_signal > 0.25 || self.relieve_boost > 0.60,
                _ => false,
            };
            if slot_fulfilled {
                // Expectation confirmed: boost trust & reduce skepticism!
                self.trust_boost = (self.trust_boost + 0.45).min(1.0);
                self.skepticism = (self.skepticism - 0.35).max(0.0);
                self.prediction_error *= 0.25;
                self.bond_depth = (self.bond_depth + 0.015).clamp(0.0, 1.0);
                self.upsert_causal_edge("예측 적중", "신뢰 강화", 0.60, 0.70);
                self.pending_anticipation_slot = None;
                self.pending_anticipation_timer = 0.0;
            } else if !stim.owner_present || self.is_sleeping {
                self.pending_anticipation_slot = None;
                self.pending_anticipation_timer = 0.0;
            } else {
                self.pending_anticipation_timer += dt;
                if self.pending_anticipation_timer >= 8.0 {
                    // 8 seconds elapsed without expected event -> prediction error & skepticism jump!
                    let prob_scale = self.pending_anticipation_prob.clamp(0.55, 1.0);
                    self.prediction_error = (self.prediction_error + 0.65 * prob_scale).min(1.0);
                    self.skepticism =
                        (self.skepticism + (0.30 + 0.32 * prob_scale) * gene_skep_mult).min(1.0);
                    self.upsert_causal_edge("기대 불일치", "의심/거리두기", 0.75, -0.60);
                    self.pending_anticipation_slot = None;
                    self.pending_anticipation_timer = 0.0;
                }
            }
        }
        let expectation_broken = self.skepticism > 0.50;
        let wake_drive = stim.wake_action
            || interaction > WAKE_SIGNAL_MIN
            || (toy_present_eff && stim.toy_speed > WAKE_TOY_SPEED);
        self.exr1_pulse *= (-dt / EXR1_PULSE_TAU).exp();
        if wake_drive {
            self.exr1_pulse = self.exr1_pulse.max(EXR1_WAKE_PULSE);
        }

        self.exr1 = 0.9 * stim.call_signal * (0.4 + p.g_vis)
            + 0.85 * stim.door_sound
            + 0.9 * stim.food_signal
            + 1.0 * stim.startle_signal
            + 0.7 * (eff_need - p.theta_vocal).max(0.0)
            + 0.55 * self.lc10a.min(1.2)
            + 0.5 * self.reunion_boost
            + self.exr1_pulse;

        if self.is_sleeping {
            let discharge_rate = 0.012 + 0.025 * p.theta_dfb;
            self.sleep_pressure = (self.sleep_pressure - dt * discharge_rate).max(0.0);
        } else {
            self.sleep_pressure = (self.sleep_pressure
                + dt * 0.050 * gene_sleep_mult * (0.72 - self.sleep_pressure)
                + post_meal_sleep_add)
                .min(0.72);
        }

        let safe_owner_bonus = if stim.owner_present {
            0.12 * self.valence.max(0.0) * (-dist_owner / 0.60).exp()
        } else {
            0.0
        };
        let eff_dfb_thresh = p.theta_dfb - safe_owner_bonus;
        if wake_drive {
            // The sleep debt is paid down under theta_dfb: woken, the pet stays up to answer what woke it.
            self.sleep_pressure = self
                .sleep_pressure
                .min(WAKE_PRESSURE_FRACTION * eff_dfb_thresh.max(0.0));
        }

        let was_sleeping = self.is_sleeping;
        if !self.is_sleeping {
            if self.sleep_pressure >= eff_dfb_thresh
                && self.exr1 < 0.25
                && self.overstim_timer < 0.2
                && !self.sez_active
                && !self.holding_toy
            {
                self.is_sleeping = true;
            }
        } else if self.sleep_pressure <= 0.14 || self.exr1 >= 0.35 {
            self.is_sleeping = false;
        }

        // Waking (true -> false) starts the stretch & surfaces the most salient replayed dream;
        // while asleep, periodic Sleep Replay consolidates strong synapses (+5%) and prunes noise!
        if was_sleeping && !self.is_sleeping {
            self.wake_stretch_remaining = WAKE_STRETCH_SECONDS;
            self.sleep_replay_timer = 0.0;
            if let Some(dream) = self.pending_dream.take() {
                self.last_dream = Some(dream);
                self.last_dream_timer = 18.0;
            }
        } else if self.is_sleeping {
            self.wake_stretch_remaining = 0.0;
            self.sleep_replay_timer += dt;
            let replay_due = if self.pending_dream.is_none() {
                self.sleep_replay_timer >= 1.2
            } else {
                self.sleep_replay_timer >= 2.5
            };
            if replay_due {
                self.sleep_replay_timer = 0.0;
                self.run_sleep_replay();
            }
        } else {
            if self.wake_stretch_remaining > 0.0 {
                self.wake_stretch_remaining = (self.wake_stretch_remaining - dt).max(0.0);
            }
            if self.last_dream_timer > 0.0 {
                self.last_dream_timer = (self.last_dream_timer - dt).max(0.0);
                if self.last_dream_timer <= 0.0 {
                    self.last_dream = None;
                }
            }
        }
        let stretching = self.wake_stretch_remaining > 0.0;

        let target_arousal = if self.is_sleeping {
            0.05
        } else {
            (0.25
                + 0.45 * (eff_call + eff_play + self.reunion_boost + stim.startle_signal)
                + 0.35 * self.lc10a.min(1.2)
                + 0.30 * dan_pam)
                .min(1.0)
        };
        self.arousal += (dt / 0.8) * (target_arousal - self.arousal);

        // ------------------------------------------------------------------
        // D. Central Complex + 4-Slot FB/hDeltaB WTA Competition
        //    Slots: [0: Owner, 1: Toy, 2: Food, 3: Door/Safe]
        // ------------------------------------------------------------------
        self.mem_door_pos = [stim.door_x, stim.door_y];
        self.pad_pos = [stim.pad_x, stim.pad_y];
        if stim.owner_present {
            self.mem_owner_pos = [stim.owner_x, stim.owner_y];
        } else {
            // Owner absent: Owner goal vector decays/locks smoothly onto door coordinates
            let decay_k = (dt / 0.8).min(1.0);
            self.mem_owner_pos[0] += decay_k * (self.mem_door_pos[0] - self.mem_owner_pos[0]);
            self.mem_owner_pos[1] += decay_k * (self.mem_door_pos[1] - self.mem_owner_pos[1]);
        }

        let is_retreating = stim.owner_present
            && (self.valence < -0.15 || self.overstim_timer > 0.35 || is_darting);
        let (owner_slot_pos, mut owner_slot_r) = if !stim.owner_present {
            (self.mem_owner_pos, (0.6 * p.r_target).max(0.35))
        } else if is_retreating {
            let ax = self.pos[0] - stim.owner_x;
            let ay = self.pos[1] - stim.owner_y;
            let an = ax.hypot(ay);
            let (ux, uy) = if an > 1e-6 {
                (ax / an, ay / an)
            } else {
                (1.0, 0.0)
            };
            (
                [
                    stim.owner_x + ux * (p.r_target + 1.4),
                    stim.owner_y + uy * (p.r_target + 1.4),
                ],
                0.25,
            )
        } else if self.holding_toy {
            ([stim.owner_x, stim.owner_y], p.r_target)
        } else {
            let skeptic_standoff = if expectation_broken {
                0.14 * self.skepticism
            } else {
                0.0
            };
            (
                [stim.owner_x, stim.owner_y],
                p.r_target + 1.0 * (1.0 - x_touch) * (1.0 - x_touch) + skeptic_standoff,
            )
        };

        let bladder_thresh = p.theta_vocal.max(0.50);
        let bladder_alert = self.bladder > bladder_thresh && !self.is_sleeping;
        let door_or_pad_pos = if bladder_alert {
            self.pad_pos
        } else {
            self.mem_door_pos
        };

        // v3.0 Two-Stage Instrumental Behavior (Owner Recruitment / Lead):
        // Stage 0: approach distant owner to nudge/vocal; Stage 1: shuttle between target (empty bowl or door/pad) and owner
        let recruit_target_slot: Option<usize> = if stim.owner_present
            && !self.is_sleeping
            && !is_darting
            && !self.sez_active
            && !self.holding_toy
            && self.overstim_timer < 0.25
            && self.valence >= -0.10
        {
            if self.hunger > 0.65 && avail_food <= 0.01 && stim.food_signal < 0.10 {
                Some(SLOT_FOOD)
            } else if bladder_alert {
                Some(SLOT_DOOR)
            } else {
                None
            }
        } else {
            None
        };
        let mut recruit_boost = [0.0f64; 4];
        if let Some(target_slot) = recruit_target_slot {
            let target_pos = if target_slot == SLOT_FOOD {
                [stim.bowl_x, stim.bowl_y]
            } else {
                door_or_pad_pos
            };
            let dist_target = (target_pos[0] - self.pos[0]).hypot(target_pos[1] - self.pos[1]);
            if !self.recruitment_active && (dist_owner > p.r_target + 0.45 || dist_target > 0.45) {
                self.recruitment_active = true;
                self.recruitment_phase = 0;
                self.recruitment_timer = 0.0;
            }
            if self.recruitment_active {
                self.recruitment_timer += dt;
                if self.recruitment_phase == 0 {
                    owner_slot_r = owner_slot_r.min(p.r_target.max(0.25));
                    recruit_boost[SLOT_OWNER] = 1.45;
                    if (dist_owner <= p.r_target + 0.50 && self.recruitment_timer >= 0.45)
                        || self.recruitment_timer >= 4.0
                    {
                        self.recruitment_phase = 1;
                        self.recruitment_timer = 0.0;
                    }
                } else {
                    let lead_to_target = (self.recruitment_timer % 4.2) < 2.6;
                    if lead_to_target {
                        recruit_boost[target_slot] = 1.55;
                    } else {
                        recruit_boost[SLOT_OWNER] = 1.30;
                    }
                }
            }
        } else {
            self.recruitment_active = false;
            self.recruitment_phase = 0;
            self.recruitment_timer = 0.0;
        }

        let slot_pos: [[f64; 2]; 4] = [
            owner_slot_pos,
            self.toy_pos,
            [stim.bowl_x, stim.bowl_y],
            door_or_pad_pos,
        ];
        let slot_r: [f64; 4] = [
            owner_slot_r,
            0.0,
            0.05,
            (0.6 * p.r_target).max(0.35),
        ];

        // Excitatory drives for each of the 4 goal slots (zero species if/else!)
        // Learned word synaptic outputs (w_kc_slot * word_kc), anticipation, and recruitment add into I_k!
        let word_fade = (self.word_drive_timer / 1.5).clamp(0.0, 1.0);
        let word_boost = [
            self.word_wta_drive[0] * word_fade,
            self.word_wta_drive[1] * word_fade,
            self.word_wta_drive[2] * word_fade,
            self.word_wta_drive[3] * word_fade,
        ];
        let mut anticipate_boost = [0.0f64; 4];
        if !self.recruitment_active && !is_retreating && stim.call_signal < 0.35 && stim.touch_signal < 0.35 {
            if let Some(aslot) = anticipated_slot {
                let idx = aslot as usize;
                if idx < 4 {
                    anticipate_boost[idx] = 0.95 * anticipated_prob;
                }
            }
        }
        let calm_affection_pull = if owner_state == "calm"
            && self.owner_idle_timer >= 2.0
            && self.bond_depth > 0.55
            && !self.is_sleeping
            && !is_retreating
            && x_touch > 0.50
        {
            0.25 * (self.bond_depth - 0.50)
        } else {
            0.0
        };
        let playful_toy_bonus = if owner_state == "playful" && toy_present_eff && !self.holding_toy {
            0.15 * self.bond_depth
        } else {
            0.0
        };

        let i_owner_base = if !stim.owner_present {
            0.0
        } else if is_retreating {
            1.15
        } else {
            let base = 0.28
                + 0.55 * p.g_vis
                + 0.45 * self.valence.max(0.0)
                + 0.45 * stim.call_signal
                + calm_affection_pull;
            let fetch_return = if self.holding_toy {
                0.95 * (0.20 + p.g_vis + 0.65 * self.valence.max(0.0))
            } else {
                0.0
            };
            (base + fetch_return).clamp(0.0, 2.2)
        };
        let i_owner = (i_owner_base
            + word_boost[SLOT_OWNER]
            + anticipate_boost[SLOT_OWNER]
            + recruit_boost[SLOT_OWNER])
            .clamp(0.0, 2.6);

        let i_toy_base = if toy_present_eff && !self.holding_toy {
            (1.15 * self.lc10a + 0.45 * eff_play * p.g_hunt + playful_toy_bonus).clamp(0.0, 2.4)
        } else {
            0.0
        };
        let i_toy = (i_toy_base
            + word_boost[SLOT_TOY]
            + anticipate_boost[SLOT_TOY]
            + recruit_boost[SLOT_TOY])
            .clamp(0.0, 2.6);

        let has_food = avail_food > 0.01 || stim.food_signal > 0.2;
        let wants_bowl = self.sez_active || self.hunger >= SEZ_START_HUNGER || stim.food_signal > 0.1;
        let i_food_base = if has_food && wants_bowl {
            let food_avail = avail_food.max(stim.food_signal);
            (0.25 + 1.55 * snpf * food_avail + 0.95 * stim.food_signal).clamp(0.0, 2.5)
        } else {
            0.0
        };
        let i_food = (i_food_base
            + word_boost[SLOT_FOOD]
            + anticipate_boost[SLOT_FOOD]
            + recruit_boost[SLOT_FOOD])
            .clamp(0.0, 2.6);

        let i_door_base = if !stim.owner_present && self.owner_valence_mem > 0.15 {
            (0.60 + 1.05 * self.owner_valence_mem).clamp(0.0, 2.2)
        } else if bladder_alert {
            let urgency =
                ((self.bladder - bladder_thresh) / (1.0 - bladder_thresh).max(0.05)).clamp(0.0, 1.0);
            0.35 + 0.70 * urgency
        } else {
            0.04
        };
        let i_door = (i_door_base
            + word_boost[SLOT_DOOR]
            + anticipate_boost[SLOT_DOOR]
            + recruit_boost[SLOT_DOOR])
            .clamp(0.0, 2.6);

        let wta_drives = [i_owner, i_toy, i_food, i_door];
        let tau_wta = 0.16;
        let beta_inh = 0.88; // Strictly < 1.0: mathematically guarantees zero hysteresis lock-in!
        let old_u = self.u_wta;
        let u_sum_all: f64 = old_u.iter().sum();
        for k in 0..4 {
            let others = u_sum_all - old_u[k];
            let drive = (wta_drives[k] - beta_inh * others).max(0.0);
            self.u_wta[k] = (old_u[k] + (dt / tau_wta) * (-old_u[k] + drive)).clamp(0.0, 2.5);
        }

        let mut wta_winner: usize = SLOT_OWNER;
        let mut max_u = -1.0f64;
        for (k, &uk) in self.u_wta.iter().enumerate() {
            if uk > max_u {
                max_u = uk;
                wta_winner = k;
            }
        }

        let u_sq_total: f64 = self.u_wta.iter().map(|&u| u * u).sum();
        let (goal_pos, eff_r_target) = if u_sq_total > 1e-6 {
            let mut gx = 0.0;
            let mut gy = 0.0;
            let mut gr = 0.0;
            for k in 0..4 {
                let w = (self.u_wta[k] * self.u_wta[k]) / u_sq_total;
                gx += w * slot_pos[k][0];
                gy += w * slot_pos[k][1];
                gr += w * slot_r[k];
            }
            ([gx, gy], gr)
        } else {
            (self.pos, p.r_target)
        };

        let slot_urg: [f64; 4] = [
            if !stim.owner_present {
                0.0
            } else if is_retreating {
                0.90
            } else {
                (0.30
                    + 0.55 * p.g_vis
                    + 0.45 * self.valence.max(0.0)
                    + 0.40 * stim.call_signal
                    + 0.55 * word_boost[SLOT_OWNER].min(1.0)
                    + if self.holding_toy { 0.35 } else { 0.0 }
                    + if recruit_boost[SLOT_OWNER] > 0.1 { 0.45 } else { 0.0 }
                    + 0.40 * anticipate_boost[SLOT_OWNER].min(1.0))
                    .min(1.0)
            },
            (0.65
                + 0.45 * self.lc10a
                + 0.45 * word_boost[SLOT_TOY].min(1.0)
                + 0.40 * anticipate_boost[SLOT_TOY].min(1.0))
                .min(1.15),
            (0.65
                + 0.50 * snpf
                + 0.40 * stim.food_signal
                + 0.45 * word_boost[SLOT_FOOD].min(1.0)
                + if recruit_boost[SLOT_FOOD] > 0.1 { 0.35 } else { 0.0 }
                + 0.40 * anticipate_boost[SLOT_FOOD].min(1.0))
                .min(1.0),
            if !stim.owner_present && self.owner_valence_mem > 0.15 {
                (0.35 + 0.65 * self.owner_valence_mem).min(1.0)
            } else if bladder_alert || recruit_boost[SLOT_DOOR] > 0.1 {
                0.70
            } else if word_boost[SLOT_DOOR] > 0.15 {
                (0.55 + 0.40 * word_boost[SLOT_DOOR].min(1.0)).min(1.0)
            } else if anticipate_boost[SLOT_DOOR] > 0.1 {
                (0.55 * anticipated_prob).min(1.0)
            } else {
                0.0
            },
        ];
        let goal_urgency = if u_sq_total > 1e-6 {
            let mut acc = 0.0;
            for (k, &urg_k) in slot_urg.iter().enumerate() {
                acc += ((self.u_wta[k] * self.u_wta[k]) / u_sq_total) * urg_k;
            }
            acc
        } else {
            0.0
        };

        let vgx = goal_pos[0] - self.pfnd_pos[0];
        let vgy = goal_pos[1] - self.pfnd_pos[1];
        let dist_goal = vgx.hypot(vgy);
        let theta_goal = if dist_goal > 1e-6 {
            vgy.atan2(vgx)
        } else {
            self.heading
        };

        // 1 Hz Gaze Alternation (EPG target alternates between Owner and Door/Pad when bladder > theta_vocal,
        // or between Owner and empty bowl during hungry recruitment Phase 1, or anticipates predicted slot)
        let (theta_epg_target, gaze_alert_target) = if bladder_alert && stim.owner_present {
            self.gaze_alt_phase = (self.gaze_alt_phase + dt * 2.0 * PI * 1.0) % (2.0 * PI);
            if self.gaze_alt_phase.sin() >= 0.0 {
                let dpx = door_or_pad_pos[0] - self.pfnd_pos[0];
                let dpy = door_or_pad_pos[1] - self.pfnd_pos[1];
                let th = if dpx.hypot(dpy) > 1e-6 {
                    dpy.atan2(dpx)
                } else {
                    theta_goal
                };
                (th, "door_pad")
            } else {
                let dox = stim.owner_x - self.pfnd_pos[0];
                let doy = stim.owner_y - self.pfnd_pos[1];
                let th = if dox.hypot(doy) > 1e-6 {
                    doy.atan2(dox)
                } else {
                    theta_goal
                };
                (th, "owner")
            }
        } else if self.recruitment_active && self.recruitment_phase == 1 && stim.owner_present {
            self.gaze_alt_phase = (self.gaze_alt_phase + dt * 2.0 * PI * 1.0) % (2.0 * PI);
            if self.gaze_alt_phase.sin() >= 0.0 {
                let dpx = stim.bowl_x - self.pfnd_pos[0];
                let dpy = stim.bowl_y - self.pfnd_pos[1];
                let th = if dpx.hypot(dpy) > 1e-6 {
                    dpy.atan2(dpx)
                } else {
                    theta_goal
                };
                (th, "food_bowl")
            } else {
                let dox = stim.owner_x - self.pfnd_pos[0];
                let doy = stim.owner_y - self.pfnd_pos[1];
                let th = if dox.hypot(doy) > 1e-6 {
                    doy.atan2(dox)
                } else {
                    theta_goal
                };
                (th, "owner")
            }
        } else if let Some(aslot) = anticipated_slot {
            if anticipated_prob > 0.55 && stim.call_signal < 0.35 && stim.touch_signal < 0.35 {
                let pos = slot_pos[aslot as usize];
                let ax = pos[0] - self.pfnd_pos[0];
                let ay = pos[1] - self.pfnd_pos[1];
                let th = if ax.hypot(ay) > 1e-6 {
                    ay.atan2(ax)
                } else {
                    theta_goal
                };
                (th, "none")
            } else {
                (theta_goal, "none")
            }
        } else {
            (theta_goal, "none")
        };

        let cue_strength = if bladder_alert {
            1.15
        } else if stim.owner_present
            || stim.door_sound > 0.0
            || self.lc10a > 0.1
            || has_food
            || word_fade > 0.05
        {
            0.35 + 0.85 * stim.call_signal
                + 0.5 * stim.door_sound
                + 0.4 * self.lc10a.min(1.0)
                + 0.55 * word_fade
        } else {
            0.15
        };

        // EPG Ring Attractor update (exact §2.1 equation!)
        let old_epg = self.epg;
        let mut next_epg = [0.0f64; N_EPG];
        for i in 0..N_EPG {
            let th = 2.0 * PI * (i as f64) / (N_EPG as f64);
            self.hdeltab[i] = (th - theta_goal).cos().max(0.0) * dist_goal.min(1.0);
            let i_target = cue_strength * (th - theta_epg_target).cos().max(0.0);

            let mut ring_sum = 0.0;
            for (j, &epg_j) in old_epg.iter().enumerate() {
                ring_sum += (conn.w_ring[i * N_EPG + j] as f64) * epg_j;
            }
            // PEN1 antisymmetric circular shift
            let ip = (i + 1) % N_EPG;
            let im = (i + N_EPG - 1) % N_EPG;
            let pen1_shift = 0.5 * (old_epg[ip] - old_epg[im]);

            let xi = self.rng.standard_normal();
            let drive = ring_sum
                + (p.g_vis.max(if bladder_alert { 0.85 } else { 0.0 })) * 0.45 * i_target
                + self.omega * 0.25 * pen1_shift
                + p.sigma_cx * 0.22 * xi;
            let act = drive.max(0.0).tanh();
            next_epg[i] = (old_epg[i] + (dt / self.tau_epg) * (-old_epg[i] + act)).clamp(0.0, 1.5);
        }
        self.epg = next_epg;
        self.update_delta7_from_w_fly_csr();

        let (epg_heading, bump_r) = self.decoded_epg_heading();

        // PFL3 L/R phase comparators -> real FlyWire contralateral W_PFL3_DNA02!
        let ang_err = wrap_angle(theta_goal - self.heading);
        let left_drive = (-ang_err).sin().max(0.0);
        let right_drive = ang_err.sin().max(0.0);
        for k in 0..6 {
            let ph = 2.0 * PI * (k as f64) / 6.0;
            let w = 0.5 + 0.5 * ph.cos();
            self.pfl3[k] = left_drive * w;
            self.pfl3[6 + k] = right_drive * w;
        }
        for d in 0..2 {
            let mut acc = 0.0;
            for j in 0..12 {
                acc += (conn.w_pfl3_dna02[d * 12 + j] as f64) * self.pfl3[j];
            }
            self.dna02[d] = acc;
        }
        let turn_cmd = self.dna02[0] - self.dna02[1];

        // PFL2 forward/stop distance gate -> DNp09
        let align_cos = ang_err.cos().max(0.0);
        let dist_gate = ((dist_goal - eff_r_target) / 0.35).clamp(0.0, 1.0);
        let fwd_cmd = if self.sez_active {
            0.0
        } else {
            align_cos * dist_gate * goal_urgency
        };
        self.pfl2 = [fwd_cmd; 4];

        if self.is_sleeping || self.sez_active || stretching {
            // Asleep, chewing, or stretching right after waking: the pet stays where it is.
            self.omega = 0.0;
            self.speed = 0.0;
        } else {
            let explore_turn = p.sigma_cx * 1.4 * self.rng.standard_normal();
            let mut turn_gain = if wta_winner == SLOT_TOY || wta_winner == SLOT_FOOD {
                (0.55 + 0.75 * p.g_vis).max(0.95)
            } else {
                0.35 + 0.85 * p.g_vis
            };
            if is_darting {
                turn_gain *= 1.85;
            }
            // Giant-Fiber / Mauthner C-start symmetry-breaking escape turn kick
            let dart_turn_kick = if is_darting && turn_cmd.abs() < 0.35 {
                let sign = if ang_err >= 0.0 { 1.0 } else { -1.0 };
                sign * 3.1 * PACE * self.startle_timer.min(1.0)
            } else {
                0.0
            };
            let max_omega = PACE * if is_darting { 6.2 } else { 3.5 };
            self.omega =
                (PACE * 3.2 * turn_cmd * turn_gain + dart_turn_kick + explore_turn).clamp(-max_omega, max_omega);
            let roam_bias = if dist_goal <= eff_r_target + 0.15 && self.overstim_timer > 0.2 {
                0.18 * p.sigma_cx
            } else {
                0.0
            };
            let dart_boost = if is_darting {
                0.95 * self.startle_timer.min(1.0)
            } else {
                0.0
            };
            let max_speed = PACE
                * if is_darting {
                    2.45 * gene_stride_scale
                } else if wta_winner == SLOT_TOY {
                    1.85 * gene_stride_scale
                } else {
                    1.60 * gene_stride_scale
                };
            self.speed = (PACE * (1.35 * fwd_cmd + roam_bias + dart_boost) * gene_stride_scale)
                .clamp(0.0, max_speed);
        }

        self.heading = wrap_angle(self.heading + self.omega * dt);
        self.pos[0] = (self.pos[0] + self.speed * self.heading.cos() * dt).clamp(-4.0, 4.0);
        self.pos[1] = (self.pos[1] + self.speed * self.heading.sin() * dt).clamp(-4.0, 4.0);
        self.pfnd_pos = self.pos;

        // Carry toy in mouth if holding
        if self.holding_toy {
            self.toy_pos = [
                (self.pos[0] + 0.12 * self.heading.cos()).clamp(-3.8, 3.8),
                (self.pos[1] + 0.12 * self.heading.sin()).clamp(-3.8, 3.8),
            ];
            self.toy_speed = 0.0;
        }

        // ------------------------------------------------------------------
        // E. Anti-Phase Pet CPG Oscillators (Tail/Play, Purr/Calm, Vocal/Need)
        // ------------------------------------------------------------------
        let app_pos = self.valence.max(0.0);
        let tail_amp = if self.is_sleeping {
            0.0
        } else {
            app_pos * (self.arousal - 0.20).max(0.0) * (1.0 + 1.2 * self.reunion_boost)
        };
        let skeptical_guard = self.skepticism > 0.45 || expectation_broken;
        let purr_amp = if skeptical_guard {
            0.0
        } else {
            app_pos
                * (0.85 - self.arousal).max(0.0)
                * if dist_owner <= p.r_target + 0.6 || self.is_sleeping {
                    1.0
                } else {
                    0.3
                }
        };
        let cpg_freq_tail = if is_darting { 7.5 } else { 4.5 };
        self.cpg_phase_tail = (self.cpg_phase_tail + dt * 2.0 * PI * cpg_freq_tail) % (2.0 * PI);
        self.cpg_phase_purr = (self.cpg_phase_purr + dt * 2.0 * PI * 1.2) % (2.0 * PI);
        let tail_osc = tail_amp * self.cpg_phase_tail.sin();
        let purr_osc = purr_amp * self.cpg_phase_purr.sin();
        let loco_amp = if self.is_sleeping {
            0.0
        } else {
            (0.14 + 0.36 * self.speed + if is_darting { 0.48 } else { 0.0 }).min(0.95)
        };
        let loco_osc = loco_amp * self.cpg_phase_tail.sin();

        let recruit_vocal_need = if self.recruitment_active
            && p.theta_vocal < 0.95
            && (self.recruitment_phase == 1 || dist_owner <= p.r_target + 0.85)
        {
            eff_need.max((p.theta_vocal + 0.14).min(1.0))
        } else {
            eff_need
        };
        self.cpg_vocal = if recruit_vocal_need > p.theta_vocal && !self.is_sleeping {
            ((recruit_vocal_need - p.theta_vocal) / (1.0 - p.theta_vocal).max(0.05)).min(1.0)
        } else {
            0.0
        };

        let gaze_err_deg = wrap_angle(theta_epg_target - epg_heading).abs() * 180.0 / PI;
        let dist_door = (self.mem_door_pos[0] - self.pos[0]).hypot(self.mem_door_pos[1] - self.pos[1]);

        let behavior_state = if self.is_sleeping {
            "sleep"
        } else if stretching {
            "wake_stretch"
        } else if is_darting {
            "dart"
        } else if self.sez_active {
            "eating"
        } else if bladder_alert && self.cpg_vocal > 0.05 {
            "bladder_alert"
        } else if self.cpg_vocal > 0.05 {
            "vocal_need"
        } else if self.holding_toy && wta_winner == SLOT_OWNER {
            "fetch_return"
        } else if !self.holding_toy && wta_winner == SLOT_TOY && self.lc10a > 0.10 {
            "chase_toy"
        } else if wta_winner == SLOT_FOOD && (avail_food > 0.01 || word_boost[SLOT_FOOD] > 0.18) {
            "seek_food"
        } else if !stim.owner_present && self.owner_valence_mem > 0.15 {
            "door_wait"
        } else if self.valence < -0.15 || self.overstim_timer > 0.35 {
            "retreat"
        } else if tail_amp > 0.18 {
            "approach_wag"
        } else if !skeptical_guard && purr_amp > 0.12 && dist_owner <= p.r_target + 0.55 {
            "snuggle_purr"
        } else if self.speed > 0.15 {
            "approach"
        } else {
            "roam"
        };

        let mut kc_active_idx = Vec::with_capacity(KC_TOPK);
        let mut kc_active_val = Vec::with_capacity(KC_TOPK);
        for i in 0..N_KC {
            if self.kc[i] > 0.0 {
                kc_active_idx.push(i as u16);
                kc_active_val.push(self.kc[i] as f32);
            }
        }

        let epg_f32: Vec<f32> = self.epg.iter().map(|&v| v as f32).collect();
        let u_wta_f32: [f32; 4] = [
            self.u_wta[0] as f32,
            self.u_wta[1] as f32,
            self.u_wta[2] as f32,
            self.u_wta[3] as f32,
        ];

        let vocal_active = self.cpg_vocal > 0.05;
        let recall_thresh: f32 = if p.theta_vocal < 0.20 { 0.10 } else { 0.24 };
        let utterance_hint = if vocal_active {
            let slot_best = self
                .vocab
                .iter()
                .find(|e| e.slot as usize == wta_winner && e.strength >= recall_thresh);
            let chosen = slot_best.or_else(|| {
                if p.theta_vocal < 0.20 {
                    self.vocab.iter().find(|e| e.strength >= recall_thresh)
                } else {
                    None
                }
            });
            match chosen {
                Some(entry) => format!("{}!", entry.label),
                None => default_vocal_sound(&p.name).to_string(),
            }
        } else {
            String::new()
        };

        let (language_stage, language_maturity) = self.compute_language_growth();
        let recent_episodes: Vec<String> = self.episodic_memory.iter().cloned().collect();
        let drive_conflict = if self.is_sleeping {
            ""
        } else if self.sleep_pressure >= 0.72 * p.theta_dfb && self.hunger >= 0.55 {
            "sleepy_and_hungry"
        } else if self.lc10a >= 0.35 && self.hunger >= 0.55 {
            "play_vs_hungry"
        } else if self.bladder > bladder_thresh * 0.85 && (self.lc10a > 0.25 || self.holding_toy) {
            "urgent_bladder_play"
        } else if x_touch < 0.42 && self.valence > 0.15 {
            "tired_of_touch"
        } else if stim.owner_present && self.valence < -0.10 && self.u_wta[SLOT_OWNER] > 0.25 {
            "want_owner_but_wary"
        } else {
            ""
        };
        let curiosity = if self.is_sleeping {
            0.0f32
        } else {
            let novel_word = if self.matched_word_slot.is_none() && self.word_eligibility_timer > 0.0 {
                0.32
            } else {
                0.0
            };
            let novel_person = if self.valence.abs() < 0.12 && stim.owner_present {
                0.14
            } else {
                0.0
            };
            (((0.45 * p.sigma_cx + 0.38 * self.arousal + novel_word + novel_person).clamp(0.0, 1.0)
                * 1000.0)
                .round() as f32)
                / 1000.0
        };

        let affection_behavior: &'static str = if !stim.owner_present
            || is_darting
            || self.overstim_timer >= 0.20
            || self.ppl1_last >= 0.10
        {
            "none"
        } else if self.is_sleeping {
            if !skeptical_guard
                && self.bond_depth > 0.55
                && dist_owner <= p.r_target + 0.85
                && self.valence >= -0.05
            {
                "cuddle"
            } else {
                "none"
            }
        } else if self.holding_toy
            && self.bond_depth > 0.50
            && self.valence >= 0.0
            && wta_winner == SLOT_OWNER
        {
            "gift_bring"
        } else if self.recruitment_active
            && self.recruitment_phase == 0
            && dist_owner <= p.r_target + 0.85
        {
            "nudge"
        } else if self.sez_active || self.recruitment_active {
            "none"
        } else if !skeptical_guard
            && self.bond_depth > (0.70 - gene_belly_bias).clamp(0.45, 0.85)
            && dist_owner <= p.r_target + 0.55
            && self.valence >= 0.0
            && !(owner_state == "calm"
                && self.owner_idle_timer >= 2.5
                && self.sleep_pressure >= 0.50 * p.theta_dfb)
        {
            "belly_up"
        } else if owner_state == "calm"
            && self.owner_idle_timer >= 2.0
            && self.bond_depth > 0.55
            && self.valence >= -0.05
        {
            if !skeptical_guard
                && dist_owner <= p.r_target + 0.55
                && (self.sleep_pressure >= 0.45 * p.theta_dfb || self.arousal < 0.35)
            {
                "cuddle"
            } else if !skeptical_guard {
                "nudge"
            } else {
                "none"
            }
        } else {
            "none"
        };
        let bond_depth_f32 = ((self.bond_depth.clamp(0.0, 1.0) * 1000.0).round() as f32) / 1000.0;
        let prediction_error_f32 =
            ((self.prediction_error.clamp(0.0, 1.0) * 1000.0).round() as f32) / 1000.0;
        let skepticism_f32 = ((self.skepticism.clamp(0.0, 1.0) * 1000.0).round() as f32) / 1000.0;
        let personality_drift = self.compute_personality_drift();
        let peer_bond_f32 = ((self.peer_bond.clamp(0.0, 1.0) * 1000.0).round() as f32) / 1000.0;
        let exposed_dream = if self.is_sleeping {
            None
        } else {
            self.last_dream.clone()
        };
        let (drift_vector, drift_summary) = self.compute_drift_vector_and_summary();
        let rpe = (((dan_pam - dan_ppl1 - self.prediction_error * 0.8 + self.trust_boost * 0.5)
            .clamp(-1.0, 1.0)
            * 1000.0)
            .round() as f32)
            / 1000.0;
        let synaptic_fatigue =
            (((1.0 - x_touch.min(self.x_hab_toy)).clamp(0.0, 1.0) * 1000.0).round() as f32) / 1000.0;
        let dominant_drive = if self.is_sleeping {
            "Sleep(dFB)"
        } else if is_darting {
            "Escape(PPL1)"
        } else if self.recruitment_active {
            if self.bladder > bladder_thresh {
                "Recruit(Bladder)"
            } else {
                "Recruit(Hunger)"
            }
        } else {
            match wta_winner {
                SLOT_TOY => "Toy(LC10a)",
                SLOT_FOOD => "Food(sNPF)",
                SLOT_DOOR => "Door(Safe/Bladder)",
                _ => "Owner(Social)",
            }
        };
        let causal_edges = self.top_causal_edges(8);
        let neuro_introspection = NeuroIntrospection {
            rpe,
            synaptic_fatigue,
            dominant_drive: dominant_drive.to_string(),
            drift_summary,
            drift_vector,
        };
        let (ch_locomotion, ch_posture, ch_head_vocal, ch_style_amp, motor_progress) = self
            .step_motor_channels(
                dt,
                stim,
                wta_winner,
                dist_owner,
                curiosity,
                stretching,
                is_darting,
                vocal_active,
                affection_behavior,
                &full_pheno,
            );
        let motor_habits = self.top_motor_habits();

        StepSnapshot {
            x: self.pos[0],
            y: self.pos[1],
            heading: self.heading,
            epg_heading,
            bump_r,
            gaze_err_deg,
            dist_owner,
            dist_door,
            speed: self.speed,
            omega: self.omega,
            behavior_state: behavior_state.to_string(),
            valence: self.valence,
            pam: self.pam_last,
            ppl1: self.ppl1_last,
            x_hab: x_touch,
            x_touch,
            x_hab_toy: self.x_hab_toy,
            lc10a: self.lc10a,
            holding_toy: self.holding_toy,
            toy_x: self.toy_pos[0],
            toy_y: self.toy_pos[1],
            hunger: self.hunger,
            snpf,
            food_amount: self.food_amount,
            sez_active: self.sez_active,
            sez_osc,
            bladder: self.bladder,
            gaze_alert_target: gaze_alert_target.to_string(),
            u_wta: u_wta_f32,
            wta_winner: wta_winner as u8,
            is_darting,
            overstim: self.overstim_timer,
            is_sleeping: self.is_sleeping,
            wake_stretch_remaining: self.wake_stretch_remaining,
            sleep_pressure: self.sleep_pressure,
            exr1: self.exr1,
            arousal: self.arousal,
            need: recruit_vocal_need,
            vocal_active,
            cpg_wave: tail_osc + purr_osc + loco_osc + if self.sez_active { 0.35 * sez_osc } else { 0.0 },
            tail_amp,
            purr_amp,
            tail_osc,
            purr_osc,
            vocal: self.cpg_vocal,
            mbon_app: app_mean,
            mbon_avd: avd_mean,
            dna02_l: self.dna02[0],
            dna02_r: self.dna02[1],
            kc_sparsity_pct: 100.0 * (kc_nz as f64) / (N_KC as f64),
            epg_ring: epg_f32.clone(),
            epg: epg_f32,
            delta7: self.delta7.iter().map(|&v| v as f32).collect(),
            kc_active_idx,
            kc_active_val,
            utterance_hint,
            heard_word: self.last_heard_label.clone(),
            matched_slot: self.matched_word_slot,
            vocab: self.vocab.clone(),
            language_stage,
            language_maturity,
            recent_episodes,
            drive_conflict: drive_conflict.to_string(),
            curiosity,
            style_tokens: self.style_tokens.clone(),
            bond_depth: bond_depth_f32,
            affection_behavior: affection_behavior.to_string(),
            owner_state: owner_state.to_string(),
            anticipated_slot,
            recruitment_active: self.recruitment_active,
            semantic_facts: self.semantic_facts.clone(),
            last_dream: exposed_dream,
            prediction_error: prediction_error_f32,
            skepticism: skepticism_f32,
            expectation_broken,
            personality_drift,
            peer_bond: peer_bond_f32,
            causal_edges,
            neuro_introspection,
            generation: self.generation,
            lineage_id: self.lineage_id,
            inbreeding_coeff: ((self.inbreeding_coeff.clamp(0.0, 1.0) * 1000.0).round()) / 1000.0,
            primarch_id: self.primarch_id,
            ch_locomotion,
            ch_posture,
            ch_head_vocal,
            ch_style_amp,
            motor_progress,
            motor_habits,
        }
    }

    /// Construct a fresh `FlyPetCore` directly from persisted ~1.5 KB JSON state.
    pub fn from_state_json(json: &str) -> Result<Self, String> {
        let mut core = Self::new(PetParams::dog(), 42);
        core.import_state_json(json)?;
        Ok(core)
    }

    /// Return the normalized species preset label (`"dog"`, `"cat"`, `"rabbit"`, `"fox"`, `"bird"`, `"fish"`, or custom name).
    pub fn preset_name(&self) -> String {
        let lower = self.params.name.trim().to_ascii_lowercase();
        match lower.as_str() {
            "dog" | "cat" | "rabbit" | "fox" | "bird" | "fish" => lower,
            _ => self.params.name.clone(),
        }
    }

    /// Export compact ~1.5 KB personalized state JSON (v2, backward-compatible with v1 imports).
    pub fn export_state_json(&self) -> String {
        let to_milli = |v: f64| -> u16 { (v.clamp(0.0, 2.0) * 1000.0).round() as u16 };
        let mut wks: Vec<(u16, u8, u16)> = Vec::new();
        for (i, row) in self.w_kc_slot.iter().enumerate() {
            for (s, &w) in row.iter().enumerate() {
                if w > 0.005 {
                    wks.push((i as u16, s as u8, to_milli(w)));
                }
            }
        }
        let mut tr: Vec<(u8, u8, u16)> = Vec::new();
        for (from, row) in self.event_transitions.iter().enumerate() {
            for (to, &w) in row.iter().enumerate() {
                if w > 0.05 {
                    tr.push((from as u8, to as u8, (w.clamp(0.0, 60.0) * 10.0).round() as u16));
                }
            }
        }
        let drift = self.compute_personality_drift();
        let pd = (drift.clamp(0.0, 1.0) * 1000.0).round() as u16;
        let bp = if pd > 5 {
            Some(params_to_base_milli(&self.base_params))
        } else {
            None
        };
        let dv = if pd > 5 {
            let (dvec, _) = self.compute_drift_vector_and_summary();
            let mut arr = [0i16; 8];
            for (dst, &v) in arr.iter_mut().zip(dvec.iter()) {
                *dst = (v.clamp(-0.25, 0.25) * 1000.0).round() as i16;
            }
            Some(arr)
        } else {
            None
        };
        let payload = PersistedState {
            v: 2,
            p: self.params.clone(),
            pos: [
                (self.pos[0] * 1000.0).round() as f32 / 1000.0,
                (self.pos[1] * 1000.0).round() as f32 / 1000.0,
            ],
            hdg: (self.heading * 1000.0).round() as f32 / 1000.0,
            xh: [
                to_milli(self.x_hab[0]),
                to_milli(self.x_hab[1]),
                to_milli(self.x_hab[2]),
                to_milli(self.x_hab[3]),
            ],
            sp: to_milli(self.sleep_pressure),
            slp: self.is_sleeping,
            ovm: (self.owner_valence_mem.clamp(-1.0, 1.0) * 1000.0).round() as i16,
            nd: to_milli(self.need_level),
            hg: to_milli(self.hunger),
            bl: to_milli(self.bladder),
            xht: to_milli(self.x_hab_toy),
            wta: [
                to_milli(self.u_wta[0]),
                to_milli(self.u_wta[1]),
                to_milli(self.u_wta[2]),
                to_milli(self.u_wta[3]),
            ],
            wa: self.w_kc_app.iter().map(|&w| to_milli(w)).collect(),
            wv: self.w_kc_avd.iter().map(|&w| to_milli(w)).collect(),
            wks,
            vocab: self.vocab.iter().take(MAX_VOCAB).cloned().collect(),
            ep: self.episodic_memory.iter().take(MAX_EPISODES).cloned().collect(),
            st: self.style_tokens.iter().take(MAX_STYLE_TOKENS).cloned().collect(),
            bd: (self.bond_depth.clamp(0.0, 1.0) * 1000.0).round() as u16,
            tr,
            sf: self.semantic_facts.iter().take(MAX_SEMANTIC_FACTS).cloned().collect(),
            bp,
            pd,
            sk: (self.skepticism.clamp(0.0, 1.0) * 1000.0).round() as u16,
            pb: (self.peer_bond.clamp(0.0, 1.0) * 1000.0).round() as u16,
            dv,
            cg: self
                .top_causal_edges(MAX_CAUSAL_GRAPH)
                .into_iter()
                .filter(|e| e.weight >= 0.80)
                .map(|e| {
                    (
                        e.cause,
                        e.effect,
                        (e.weight.clamp(0.0, 10.0) * 100.0).round() as u16,
                        (e.valence.clamp(-1.0, 1.0) * 1000.0).round() as i16,
                    )
                })
                .collect(),
            s5: self.stage5_unlocked,
            genome: if self.genome_custom {
                Some(self.genome.clone())
            } else {
                None
            },
            generation: self.generation,
            lineage_id: if self.genome_custom { self.lineage_id } else { 0 },
            parent_lineages: if self.genome_custom {
                self.pedigree.parent_lineages
            } else {
                [0, 0]
            },
            grandparent_lineages: if self.genome_custom {
                self.pedigree.grandparent_lineages
            } else {
                [0; 4]
            },
            primarch_id: self.primarch_id,
            inbreeding_coeff: if self.genome_custom {
                Some(((self.inbreeding_coeff.clamp(0.0, 1.0) * 1000.0).round()) / 1000.0)
            } else {
                None
            },
            inbreeding_warning: self.genome_custom && self.inbreeding_coeff >= 0.25,
            mh: self
                .motor_habits
                .iter()
                .take(MAX_MOTOR_HABITS)
                .map(|h| (h.context_hash, h.locomotion, h.posture, h.head_vocal, h.weight))
                .collect(),
            ms: self
                .motor_synapses
                .iter()
                .filter(|s| s.weight.abs() >= 25)
                .take(12)
                .map(|s| (s.context_hash, s.locomotion, s.posture, s.head_vocal, s.weight))
                .collect(),
        };
        serde_json::to_string(&payload).unwrap_or_else(|_| "{}".to_string())
    }

    /// Restore personalized state from compact ~1.5 KB JSON (supports v1, v2, v2.5, v3.0 & v4.0 payloads!).
    pub fn import_state_json(&mut self, json: &str) -> Result<(), String> {
        let st: PersistedState =
            serde_json::from_str(json).map_err(|e| format!("invalid state json: {e}"))?;
        if (st.v != 1 && st.v != 2) || st.wa.len() != N_KC || st.wv.len() != N_KC {
            return Err(format!(
                "unsupported state version={} or KC len ({}/{})",
                st.v,
                st.wa.len(),
                st.wv.len()
            ));
        }
        self.params = st.p;
        self.base_params = self.params.clone();
        if let Some(base_arr) = st.bp {
            apply_base_milli(&mut self.base_params, base_arr);
        }
        self.set_position(st.pos[0] as f64, st.pos[1] as f64, st.hdg as f64);
        for k in 0..4 {
            self.x_hab[k] = (st.xh[k] as f64 / 1000.0).clamp(0.0, 1.0);
            self.u_wta[k] = (st.wta[k] as f64 / 1000.0).clamp(0.0, 1.5);
        }
        self.sleep_pressure = (st.sp as f64 / 1000.0).clamp(0.0, 1.0);
        self.is_sleeping = st.slp;
        self.owner_valence_mem = (st.ovm as f64 / 1000.0).clamp(-1.0, 1.0);
        self.need_level = (st.nd as f64 / 1000.0).clamp(0.0, 1.0);
        self.hunger = (st.hg as f64 / 1000.0).clamp(0.0, 1.0);
        self.bladder = (st.bl as f64 / 1000.0).clamp(0.0, 1.0);
        self.x_hab_toy = (st.xht as f64 / 1000.0).clamp(0.0, 1.0);
        for i in 0..N_KC {
            self.w_kc_app[i] = (st.wa[i] as f64 / 1000.0).clamp(0.05, 1.5);
            self.w_kc_avd[i] = (st.wv[i] as f64 / 1000.0).clamp(0.05, 1.5);
        }
        self.w_kc_slot = [[0.0; 4]; N_KC];
        for (kc_idx, slot, milli) in st.wks {
            if (kc_idx as usize) < N_KC && (slot as usize) < 4 {
                self.w_kc_slot[kc_idx as usize][slot as usize] =
                    (milli as f64 / 1000.0).clamp(0.0, 1.8);
            }
        }
        self.vocab = st.vocab.into_iter().take(MAX_VOCAB).collect();
        self.episodic_memory = st.ep.into_iter().take(MAX_EPISODES).collect();
        self.episode_salience = VecDeque::from(vec![0.35f32; self.episodic_memory.len()]);
        self.style_tokens = st.st.into_iter().take(MAX_STYLE_TOKENS).collect();
        self.bond_depth = (st.bd as f64 / 1000.0).clamp(0.0, 1.0);
        self.event_transitions = [[0.0; N_EVENTS]; N_EVENTS];
        for (from_ev, to_ev, tenth) in st.tr {
            if (from_ev as usize) < N_EVENTS && (to_ev as usize) < N_EVENTS {
                self.event_transitions[from_ev as usize][to_ev as usize] =
                    (tenth as f32 / 10.0).clamp(0.0, 60.0);
            }
        }
        self.semantic_facts = st.sf.into_iter().take(MAX_SEMANTIC_FACTS).collect();
        self.skepticism = (st.sk as f64 / 1000.0).clamp(0.0, 1.0);
        self.peer_bond = (st.pb as f64 / 1000.0).clamp(0.0, 1.0);
        self.causal_graph = st
            .cg
            .into_iter()
            .take(MAX_CAUSAL_GRAPH)
            .map(|(cause, effect, cw, mv)| CausalEdge {
                cause,
                effect,
                weight: (cw as f32 / 100.0).clamp(0.05, 10.0),
                valence: (mv as f32 / 1000.0).clamp(-1.0, 1.0),
            })
            .collect();
        self.stage5_unlocked = st.s5;
        let _ = st.dv;
        // v4.1 Backward-compatible genetics restore: legacy v1..v4.0 JSON maps seamlessly onto a founder Primarch genome!
        if let Some(restored_genome) = st.genome {
            self.genome = restored_genome;
            self.generation = st.generation.max(1);
            let lid = if st.lineage_id != 0 {
                st.lineage_id & LINEAGE_ID_MASK
            } else {
                PrimarchPreset::default_for_species(&self.params.name).founder_lineage_id()
            };
            self.lineage_id = lid;
            self.pedigree = PedigreeInfo {
                lineage_id: lid,
                parent_lineages: st.parent_lineages,
                grandparent_lineages: st.grandparent_lineages,
            };
            self.primarch_id = st.primarch_id;
            self.inbreeding_coeff = st.inbreeding_coeff.unwrap_or(0.0).clamp(0.0, 1.0);
            self.genome_custom = true;
        } else {
            let fallback_primarch = PrimarchPreset::default_for_species(&self.params.name);
            self.genome = fallback_primarch.genome();
            self.generation = st.generation.max(1);
            self.lineage_id = fallback_primarch.founder_lineage_id();
            self.pedigree = PedigreeInfo::founder(self.lineage_id);
            self.primarch_id = Some(fallback_primarch.id());
            self.inbreeding_coeff = 0.0;
            self.genome_custom = false;
        }
        self.last_peer_genetics = None;
        self.last_peer_id_hash = None;
        self.e_word_kc = [0.0; N_KC];
        self.word_eligibility_timer = 0.0;
        self.word_drive_timer = 0.0;
        self.word_wta_drive = [0.0; 4];
        self.matched_word_slot = None;
        self.recruitment_active = false;
        self.recruitment_phase = 0;
        self.recruitment_timer = 0.0;
        self.sleep_replay_timer = 0.0;
        self.pending_dream = None;
        self.last_dream = None;
        self.last_dream_timer = 0.0;
        self.pending_anticipation_slot = None;
        self.pending_anticipation_timer = 0.0;
        self.prediction_error = 0.0;
        self.trust_boost = 0.0;
        self.motor_habits = st
            .mh
            .into_iter()
            .take(MAX_MOTOR_HABITS)
            .map(|(ctx, l, p, h, w)| MotorSynapse {
                context_hash: ctx,
                locomotion: l % N_LOCOMOTION,
                posture: p % N_POSTURE,
                head_vocal: h % N_HEAD_VOCAL,
                weight: w.clamp(MOTOR_WEIGHT_MIN, MOTOR_WEIGHT_MAX),
                consolidated: true,
            })
            .collect();
        self.motor_synapses = st
            .ms
            .into_iter()
            .take(MAX_MOTOR_SYNAPSES)
            .map(|(ctx, l, p, h, w)| {
                let is_cons = self.motor_habits.iter().any(|mh| {
                    mh.context_hash == ctx
                        && mh.locomotion == (l % N_LOCOMOTION)
                        && mh.posture == (p % N_POSTURE)
                        && mh.head_vocal == (h % N_HEAD_VOCAL)
                });
                MotorSynapse {
                    context_hash: ctx,
                    locomotion: l % N_LOCOMOTION,
                    posture: p % N_POSTURE,
                    head_vocal: h % N_HEAD_VOCAL,
                    weight: w.clamp(MOTOR_WEIGHT_MIN, MOTOR_WEIGHT_MAX),
                    consolidated: is_cons,
                }
            })
            .collect();
        self.motor_trace = [MotorTraceSlot::default(); MOTOR_TRACE_SLOTS];
        self.motor_trace_head = 0;
        self.motor_babble_active = false;
        self.motor_elapsed = 0.0;
        self.motor_cooldown = 2.4;
        self.motor_settled_timer = 0.0;
        self.clicker_pam_pulse = 0.0;
        self.clicker_ppl1_pulse = 0.0;
        Ok(())
    }

    pub fn connectome_info_json() -> String {
        let ch24 = verify_ch24_stability(0.05, 0.12);
        serde_json::json!({
            "source": "FlyWire v783",
            "n_units": N_UNITS,
            "w_fly_nnz": W_FLY_NNZ,
            "real_edges": REAL_FLYWIRE_EDGES,
            "real_contacts": REAL_FLYWIRE_CONTACTS,
            "pn_kc_nnz": PN_KC_NNZ,
            "kc_topk": KC_TOPK,
            "ch24": ch24,
        })
        .to_string()
    }

    /// Ensure the embedded `gear-cortex` v0.8.1 pet cognitive kernel is initialized from the
    /// distilled KO/EN colloquial dialogue snapshot (parsed once via `OnceLock`, zero bookish seeds).
    pub fn ensure_pet_cortex(&mut self) -> &mut PetCognitiveKernel {
        let seed = self.pet_cortex_seed;
        self.pet_cortex.get_or_insert_with(|| {
            PetCognitiveKernel::from_distilled_cortex(distilled_colloquial_base().clone(), seed)
        })
    }

    /// Step the embedded `gear-cortex` v0.7 cognitive kernel using live 3D island affordance
    /// sensors JSON, converting floats cleanly to Q8.8 pure-integer coordinates at the FFI boundary.
    pub fn step_pet_env_json(&mut self, env_json: &str) -> Result<PetCognitionDecision, String> {
        #[derive(Debug, Default, Deserialize)]
        #[serde(default)]
        struct EnvInput {
            ball_dist: f64,
            ball_speed: f64,
            ball_interaction: bool,
            prop_dist: f64,
            prop_kind: u8,
            prop_interaction: bool,
            in_water: bool,
            water_dist: f64,
            in_grass: bool,
            grass_dist: f64,
            novelty: f64,
            peer_id_hash: u32,
            peer_dist: f64,
            peer_activity: u8,
            peer_interaction: bool,
            owner_dist: f64,
            user_talk_salience: f64,
            allow_speak: bool,
        }

        let input: EnvInput = serde_json::from_str(env_json)
            .map_err(|e| format!("invalid pet env json: {e}"))?;
        let to_q8 = |v: f64, max_q8: i32| -> i32 {
            if !v.is_finite() {
                return max_q8;
            }
            ((v * 256.0).round() as i32).clamp(0, max_q8)
        };
        let sensors = PetEnvSensors {
            hunger_q8: to_q8(self.hunger, 256),
            fatigue_q8: to_q8(self.sleep_pressure, 256),
            ball_dist_q8: if input.ball_dist <= 0.0 && !input.ball_interaction {
                4096
            } else {
                to_q8(input.ball_dist, 4096)
            },
            ball_speed_q8: to_q8(input.ball_speed, 1024),
            ball_interaction: input.ball_interaction,
            prop_dist_q8: if input.prop_kind == 0 {
                4096
            } else {
                to_q8(input.prop_dist, 4096)
            },
            prop_kind: input.prop_kind,
            prop_interaction: input.prop_interaction,
            in_water: input.in_water,
            water_dist_q8: if input.in_water {
                0
            } else if input.water_dist <= 0.0 {
                4096
            } else {
                to_q8(input.water_dist, 4096)
            },
            in_grass: input.in_grass,
            grass_dist_q8: if input.in_grass {
                0
            } else if input.grass_dist <= 0.0 {
                4096
            } else {
                to_q8(input.grass_dist, 4096)
            },
            novelty_q8: to_q8(input.novelty, 256),
            peer_id_hash: input.peer_id_hash,
            peer_dist_q8: if input.peer_id_hash == 0 {
                4096
            } else {
                to_q8(input.peer_dist, 4096)
            },
            peer_activity: input.peer_activity,
            peer_interaction: input.peer_interaction,
            owner_dist_q8: if input.owner_dist <= 0.0 {
                4096
            } else {
                to_q8(input.owner_dist, 4096)
            },
            user_talk_salience_q8: to_q8(input.user_talk_salience, 256),
        };

        let decision = self
            .ensure_pet_cortex()
            .step_pet_cognition(&sensors, input.allow_speak);

        // Synchronize emergent peer bond & positive PAM gently back into the connectome runtime.
        if decision.peer_bond_q8 > 0 {
            let bond_f = (decision.peer_bond_q8 as f64) / 256.0;
            self.peer_bond = self.peer_bond.max(bond_f).clamp(0.0, 1.0);
        }
        if decision.pam_q8 > 0 {
            let boost = ((decision.pam_q8 as f64) / 256.0) * 0.25;
            self.clicker_pam_pulse = self.clicker_pam_pulse.max(boost);
        }

        Ok(decision)
    }

    /// Run the real `gear-cortex` v0.7 `/talk` closed loop (`cognitive_cycle` -> 2-tier Broca ->
    /// Dual-Reward self-listening -> Self-Repair -> Hippocampus CA3 update).
    pub fn cortex_talk(&mut self, user_input: &str) -> PetTalkOutcome {
        let outcome = self.ensure_pet_cortex().talk_to_pet(user_input, None);
        if outcome.passed {
            self.clicker_pam_pulse = self.clicker_pam_pulse.max(0.22);
        }
        outcome
    }

    /// Compact read-only telemetry summary of the embedded `gear-cortex` v0.7 pet kernel.
    pub fn pet_cortex_summary(&mut self) -> PetCortexSummary {
        self.ensure_pet_cortex().summary()
    }

    /// Export the embedded `gear-cortex` v0.7 pet brain as standalone JSON (persisted separately
    /// from the ~1.5 KB connectome snapshot).
    pub fn export_cortex_json(&self) -> String {
        match &self.pet_cortex {
            Some(c) => serde_json::to_string(c).unwrap_or_else(|_| "{}".to_string()),
            None => String::new(),
        }
    }

    /// Restore the embedded `gear-cortex` v0.7 pet brain from JSON (with Ch24 clamping).
    pub fn import_cortex_json(&mut self, json: &str) -> Result<(), String> {
        if json.trim().is_empty() || json.trim() == "{}" {
            return Ok(());
        }
        let mut parsed: PetCognitiveKernel = serde_json::from_str(json)
            .map_err(|e| format!("invalid pet cortex json: {e}"))?;
        parsed.clamp_ch24();
        self.pet_cortex = Some(parsed);
        Ok(())
    }
}

#[inline]
fn wrap_angle(a: f64) -> f64 {
    ((a + PI).rem_euclid(2.0 * PI)) - PI
}
