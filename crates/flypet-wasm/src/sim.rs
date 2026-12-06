//! Pure-Rust 1:1 port of FlyWire v783 352-unit 4-circuit pet connectome dynamics.
//!
//! Zero species `if dog / if cat` conditionals: Dog and Cat share identical biological
//! equations on the real extracted FlyWire v783 connectome and differ solely in 8 synaptic
//! tuning parameters (`PetParams`).

use std::f64::consts::PI;
use std::sync::OnceLock;

use serde::{Deserialize, Serialize};

use crate::connectome_data::{
    MASK_KC_APP, MASK_KC_AVD, N_UNITS, PN_KC_COL_IDX, PN_KC_NNZ, PN_KC_ROW_PTR, PN_KC_VAL,
    REAL_FLYWIRE_CONTACTS, REAL_FLYWIRE_EDGES, W_FLY_COL_IDX, W_FLY_NNZ, W_FLY_ROW_PTR, W_FLY_VAL,
    W_PFL3_DNA02, W_RING,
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

/// 8-parameter synaptic tuning matrix — ONLY difference between Dog and Cat!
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
    pub bowl_x: f64,
    pub bowl_y: f64,
    pub user_id_hash: Option<u32>,
    pub call_signal: f64,
    pub touch_signal: f64,
    pub food_signal: f64,
    pub play_signal: f64,
    pub startle_signal: f64,
    pub door_sound: f64,
    pub need_level: f64,
}

impl Default for Stimulus {
    fn default() -> Self {
        Self {
            owner_present: true,
            owner_x: 0.0,
            owner_y: 0.0,
            door_x: 3.0,
            door_y: 0.0,
            bowl_x: -2.0,
            bowl_y: 1.5,
            user_id_hash: Some(0),
            call_signal: 0.0,
            touch_signal: 0.0,
            food_signal: 0.0,
            play_signal: 0.0,
            startle_signal: 0.0,
            door_sound: 0.0,
            need_level: 0.15,
        }
    }
}

/// Action code mapping for the compact JS `step(dt, owner_x, owner_y, stim_strength, user_id_hash, action_code)` API.
pub const ACTION_IDLE: u8 = 0;
pub const ACTION_CALL: u8 = 1;
pub const ACTION_PET: u8 = 2;
pub const ACTION_TREAT: u8 = 3;
pub const ACTION_PLAY: u8 = 4;
pub const ACTION_STARTLE: u8 = 5;
pub const ACTION_ABSENT: u8 = 6;
pub const ACTION_DOOR_REUNION: u8 = 7;

/// Full brain + behavioral snapshot returned from `FlyPet::step(...)`.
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
    pub overstim: f64,
    pub is_sleeping: bool,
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
}

/// Compact ~1.5 KB JSON persistence schema (localStorage & future backend DB JSONB compatible).
#[derive(Debug, Clone, Serialize, Deserialize)]
struct PersistedStateV1 {
    v: u8,
    p: PetParams,
    pos: [f32; 2],
    hdg: f32,
    xh: [u16; 4],
    sp: u16,
    slp: bool,
    ovm: i16,
    nd: u16,
    /// 160 KC -> MBON_app plastic synaptic weights in milli-units (1000 = 1.000).
    wa: Vec<u16>,
    /// 160 KC -> MBON_avd plastic synaptic weights in milli-units (1000 = 1.000).
    wv: Vec<u16>,
}

/// Core 352-neuron FlyWire v783 pet connectome simulation engine.
#[derive(Debug, Clone)]
pub struct FlyPetCore {
    pub connectome: &'static SharedConnectome,
    pub params: PetParams,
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

    // CX state
    pub epg: [f64; N_EPG],
    pub delta7: [f64; N_EPG],
    pub hdeltab: [f64; N_EPG],
    pub pfl3: [f64; 12],
    pub pfl2: [f64; 4],
    pub dna02: [f64; 2],

    // MB plasticity & Tsodyks-Markram habituation state
    pub x_hab: [f64; 4], // [touch, play, call, food]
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
    pub valence: f64,
    pub owner_valence_mem: f64,

    // Sleep / Arousal / Need state
    pub sleep_pressure: f64,
    pub is_sleeping: bool,
    pub exr1: f64,
    pub arousal: f64,
    pub need_level: f64,

    // Anti-phase CPG phases
    pub cpg_phase_tail: f64,
    pub cpg_phase_purr: f64,
    pub cpg_vocal: f64,
    pub door_pos: [f64; 2],
    pub bowl_pos: [f64; 2],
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

        Self {
            connectome: shared_connectome(),
            params,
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
            x_hab: [1.0; 4],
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
            valence: 0.0,
            owner_valence_mem: 0.0,
            sleep_pressure: 0.20,
            is_sleeping: false,
            exr1: 0.0,
            arousal: 0.50,
            need_level: 0.15,
            cpg_phase_tail: 0.0,
            cpg_phase_purr: 0.0,
            cpg_vocal: 0.0,
            door_pos: [3.0, 0.0],
            bowl_pos: [-2.0, 1.5],
        }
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
        let mut snap = None;
        for _ in 0..n_sub {
            snap = Some(self.step_sub(sub_dt, stim));
        }
        snap.unwrap()
    }

    /// Compact JS-friendly action entrypoint.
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
            bowl_x: self.bowl_pos[0],
            bowl_y: self.bowl_pos[1],
            user_id_hash: if action_code == ACTION_ABSENT {
                None
            } else {
                Some(user_id_hash)
            },
            need_level: self.need_level,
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
            _ => {}
        }
        self.step_stimulus(dt, &stim)
    }

    fn step_sub(&mut self, dt: f64, stim: &Stimulus) -> StepSnapshot {
        let p = self.params.clone();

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

        // ------------------------------------------------------------------
        // B. Mushroom Body (PN -> KC CSR + APL -> MBON, Anti-Hebbian LTD, MBON->DAN Error)
        // ------------------------------------------------------------------
        if stim.owner_present && !self.last_owner_present && self.absence_time >= 5.0 {
            self.reunion_boost = (0.4 + 0.06 * self.absence_time).min(1.5);
            self.absence_time = 0.0;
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
        let dan_pam = (social_rew * pred_error_pam
            + food_play_rew * (0.5 + 0.5 * pred_error_pam)
            + reunion_rew)
            * surprise_mult;

        let pred_error_ppl1 = (1.0 + 0.72 * self.valence.min(0.0)).max(0.12);
        let dan_ppl1 = self.eta_averse * (stim.startle_signal + 0.35 * overstim_drive) * pred_error_ppl1;

        self.pam_last = dan_pam;
        self.ppl1_last = dan_ppl1;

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

        // ------------------------------------------------------------------
        // C. Sleep / Arousal / Need Gate (ER5 + dFB + ExR1)
        // ------------------------------------------------------------------
        let dx_ow = stim.owner_x - self.pos[0];
        let dy_ow = stim.owner_y - self.pos[1];
        let dist_owner = dx_ow.hypot(dy_ow);

        self.exr1 = 0.9 * stim.call_signal * (0.4 + p.g_vis)
            + 0.85 * stim.door_sound
            + 0.9 * stim.food_signal
            + 1.0 * stim.startle_signal
            + 0.7 * (stim.need_level - p.theta_vocal).max(0.0)
            + 0.5 * self.reunion_boost;

        if self.is_sleeping {
            let discharge_rate = 0.012 + 0.025 * p.theta_dfb;
            self.sleep_pressure = (self.sleep_pressure - dt * discharge_rate).max(0.0);
        } else {
            self.sleep_pressure =
                (self.sleep_pressure + dt * 0.050 * (0.72 - self.sleep_pressure)).min(0.72);
        }

        let safe_owner_bonus = if stim.owner_present {
            0.12 * self.valence.max(0.0) * (-dist_owner / 0.60).exp()
        } else {
            0.0
        };
        let eff_dfb_thresh = p.theta_dfb - safe_owner_bonus;

        if !self.is_sleeping {
            if self.sleep_pressure >= eff_dfb_thresh && self.exr1 < 0.25 && self.overstim_timer < 0.2 {
                self.is_sleeping = true;
            }
        } else if self.sleep_pressure <= 0.14 || self.exr1 >= 0.35 {
            self.is_sleeping = false;
        }

        let target_arousal = if self.is_sleeping {
            0.05
        } else {
            (0.25
                + 0.45 * (eff_call + eff_play + self.reunion_boost + stim.startle_signal)
                + 0.30 * dan_pam)
                .min(1.0)
        };
        self.arousal += (dt / 0.8) * (target_arousal - self.arousal);

        // ------------------------------------------------------------------
        // D. Central Complex (EPG + Delta7 + PEN1 + PFNd/v + hDeltaB + PFL3/2 -> DNa02/DNp09)
        // ------------------------------------------------------------------
        self.mem_door_pos = [stim.door_x, stim.door_y];
        if stim.owner_present {
            self.mem_owner_pos = [stim.owner_x, stim.owner_y];
        }

        let (goal_pos, goal_urgency, eff_r_target) = if stim.food_signal > 0.2 {
            ([stim.bowl_x, stim.bowl_y], 1.0, 0.20)
        } else if stim.owner_present {
            if self.valence < -0.15 || self.overstim_timer > 0.35 {
                let ax = self.pos[0] - stim.owner_x;
                let ay = self.pos[1] - stim.owner_y;
                let an = ax.hypot(ay);
                let (ux, uy) = if an > 1e-6 { (ax / an, ay / an) } else { (1.0, 0.0) };
                (
                    [
                        stim.owner_x + ux * (p.r_target + 1.4),
                        stim.owner_y + uy * (p.r_target + 1.4),
                    ],
                    0.9,
                    0.25,
                )
            } else {
                let urg = (0.30
                    + 0.55 * p.g_vis
                    + 0.45 * self.valence.max(0.0)
                    + 0.4 * stim.call_signal)
                    .min(1.0);
                let eff_r = p.r_target + 1.0 * (1.0 - x_touch) * (1.0 - x_touch);
                ([stim.owner_x, stim.owner_y], urg, eff_r)
            }
        } else if self.owner_valence_mem > 0.15 {
            (
                self.mem_door_pos,
                (0.35 + 0.65 * self.owner_valence_mem).min(1.0),
                (0.6 * p.r_target).max(0.35),
            )
        } else {
            (self.pos, 0.0, p.r_target)
        };

        let vgx = goal_pos[0] - self.pfnd_pos[0];
        let vgy = goal_pos[1] - self.pfnd_pos[1];
        let dist_goal = vgx.hypot(vgy);
        let theta_goal = if dist_goal > 1e-6 {
            vgy.atan2(vgx)
        } else {
            self.heading
        };

        let cue_strength = if stim.owner_present || stim.door_sound > 0.0 {
            0.35 + 0.85 * stim.call_signal + 0.5 * stim.door_sound
        } else {
            0.15
        };

        // EPG Ring Attractor update (exact §2.1 equation!)
        let old_epg = self.epg;
        let mut next_epg = [0.0f64; N_EPG];
        for i in 0..N_EPG {
            let th = 2.0 * PI * (i as f64) / (N_EPG as f64);
            self.hdeltab[i] = (th - theta_goal).cos().max(0.0) * dist_goal.min(1.0);
            let i_target = cue_strength * (th - theta_goal).cos().max(0.0);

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
                + p.g_vis * 0.45 * i_target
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
        let fwd_cmd = align_cos * dist_gate * goal_urgency;
        self.pfl2 = [fwd_cmd; 4];

        if self.is_sleeping {
            self.omega = 0.0;
            self.speed = 0.0;
        } else {
            let explore_turn = p.sigma_cx * 1.4 * self.rng.standard_normal();
            self.omega = (3.2 * turn_cmd * (0.35 + 0.85 * p.g_vis) + explore_turn).clamp(-3.5, 3.5);
            let roam_bias = if dist_goal <= eff_r_target + 0.15 && self.overstim_timer > 0.2 {
                0.18 * p.sigma_cx
            } else {
                0.0
            };
            self.speed = (1.35 * fwd_cmd + roam_bias).clamp(0.0, 1.6);
        }

        self.heading = wrap_angle(self.heading + self.omega * dt);
        self.pos[0] = (self.pos[0] + self.speed * self.heading.cos() * dt).clamp(-4.0, 4.0);
        self.pos[1] = (self.pos[1] + self.speed * self.heading.sin() * dt).clamp(-4.0, 4.0);
        self.pfnd_pos = self.pos;

        // ------------------------------------------------------------------
        // E. Anti-Phase Pet CPG Oscillators (Tail/Play, Purr/Calm, Vocal/Need)
        // ------------------------------------------------------------------
        let app_pos = self.valence.max(0.0);
        let tail_amp = if self.is_sleeping {
            0.0
        } else {
            app_pos * (self.arousal - 0.20).max(0.0) * (1.0 + 1.2 * self.reunion_boost)
        };
        let purr_amp = app_pos
            * (0.85 - self.arousal).max(0.0)
            * if dist_owner <= p.r_target + 0.6 || self.is_sleeping {
                1.0
            } else {
                0.3
            };
        self.cpg_phase_tail = (self.cpg_phase_tail + dt * 2.0 * PI * 4.5) % (2.0 * PI);
        self.cpg_phase_purr = (self.cpg_phase_purr + dt * 2.0 * PI * 1.2) % (2.0 * PI);
        let tail_osc = tail_amp * self.cpg_phase_tail.sin();
        let purr_osc = purr_amp * self.cpg_phase_purr.sin();

        self.cpg_vocal = if stim.need_level > p.theta_vocal && !self.is_sleeping {
            ((stim.need_level - p.theta_vocal) / (1.0 - p.theta_vocal).max(0.05)).min(1.0)
        } else {
            0.0
        };

        let gaze_err_deg = wrap_angle(theta_goal - epg_heading).abs() * 180.0 / PI;
        let dist_door = (self.mem_door_pos[0] - self.pos[0]).hypot(self.mem_door_pos[1] - self.pos[1]);

        let behavior_state = if self.is_sleeping {
            "sleep"
        } else if self.cpg_vocal > 0.05 {
            "vocal_need"
        } else if !stim.owner_present && self.owner_valence_mem > 0.15 {
            "door_wait"
        } else if self.valence < -0.15 || self.overstim_timer > 0.35 {
            "retreat"
        } else if tail_amp > 0.18 {
            "approach_wag"
        } else if purr_amp > 0.12 && dist_owner <= p.r_target + 0.55 {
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
            overstim: self.overstim_timer,
            is_sleeping: self.is_sleeping,
            sleep_pressure: self.sleep_pressure,
            exr1: self.exr1,
            arousal: self.arousal,
            need: stim.need_level,
            vocal_active: self.cpg_vocal > 0.05,
            cpg_wave: tail_osc + purr_osc,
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
        }
    }

    /// Construct a fresh `FlyPetCore` directly from persisted ~1.5 KB JSON state.
    pub fn from_state_json(json: &str) -> Result<Self, String> {
        let mut core = Self::new(PetParams::dog(), 42);
        core.import_state_json(json)?;
        Ok(core)
    }

    /// Return the normalized species preset label (`"dog"`, `"cat"`, or custom name).
    pub fn preset_name(&self) -> String {
        let lower = self.params.name.trim().to_ascii_lowercase();
        if lower == "cat" {
            "cat".to_string()
        } else if lower == "dog" {
            "dog".to_string()
        } else {
            self.params.name.clone()
        }
    }

    /// Export compact ~1.5 KB personalized state JSON (for localStorage & backend DB).
    pub fn export_state_json(&self) -> String {
        let to_milli = |v: f64| -> u16 { (v.clamp(0.0, 2.0) * 1000.0).round() as u16 };
        let payload = PersistedStateV1 {
            v: 1,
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
            wa: self.w_kc_app.iter().map(|&w| to_milli(w)).collect(),
            wv: self.w_kc_avd.iter().map(|&w| to_milli(w)).collect(),
        };
        serde_json::to_string(&payload).unwrap_or_else(|_| "{}".to_string())
    }

    /// Restore personalized state from compact ~1.5 KB JSON.
    pub fn import_state_json(&mut self, json: &str) -> Result<(), String> {
        let st: PersistedStateV1 =
            serde_json::from_str(json).map_err(|e| format!("invalid state json: {e}"))?;
        if st.v != 1 || st.wa.len() != N_KC || st.wv.len() != N_KC {
            return Err(format!(
                "unsupported state version={} or KC len ({}/{})",
                st.v,
                st.wa.len(),
                st.wv.len()
            ));
        }
        self.params = st.p;
        self.set_position(st.pos[0] as f64, st.pos[1] as f64, st.hdg as f64);
        for k in 0..4 {
            self.x_hab[k] = (st.xh[k] as f64 / 1000.0).clamp(0.0, 1.0);
        }
        self.sleep_pressure = (st.sp as f64 / 1000.0).clamp(0.0, 1.0);
        self.is_sleeping = st.slp;
        self.owner_valence_mem = (st.ovm as f64 / 1000.0).clamp(-1.0, 1.0);
        self.need_level = (st.nd as f64 / 1000.0).clamp(0.0, 1.0);
        for i in 0..N_KC {
            self.w_kc_app[i] = (st.wa[i] as f64 / 1000.0).clamp(0.05, 1.5);
            self.w_kc_avd[i] = (st.wv[i] as f64 / 1000.0).clamp(0.05, 1.5);
        }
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
}

#[inline]
fn wrap_angle(a: f64) -> f64 {
    ((a + PI).rem_euclid(2.0 * PI)) - PI
}
