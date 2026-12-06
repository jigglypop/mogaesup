//! WebAssembly (`wasm-bindgen`) entrypoints & native Rust parity test suite for `flypet-wasm`.

pub mod connectome_data;
pub mod sim;

use wasm_bindgen::prelude::*;

use crate::sim::{FlyPetCore, PetParams};

/// Real FlyWire v783 352-neuron connectome pet runtime exposed to JS/TypeScript via `wasm-bindgen`.
#[wasm_bindgen]
pub struct FlyPet {
    core: FlyPetCore,
}

#[wasm_bindgen]
impl FlyPet {
    /// Construct a new pet brain from `"dog"`, `"cat"`, or a `PetParams` JSON string.
    #[wasm_bindgen(constructor)]
    pub fn new(preset_or_params_json: &str) -> Result<FlyPet, JsValue> {
        let params =
            PetParams::from_preset_or_json(preset_or_params_json).map_err(|e| JsValue::from_str(&e))?;
        Ok(FlyPet {
            core: FlyPetCore::new(params, 42),
        })
    }

    /// Construct a new pet brain from a species preset (`"dog"` | `"cat"`) and deterministic seed.
    pub fn new_preset(preset: &str, seed: u32) -> Result<FlyPet, JsValue> {
        let params = PetParams::from_preset_or_json(preset).map_err(|e| JsValue::from_str(&e))?;
        Ok(FlyPet {
            core: FlyPetCore::new(params, seed as u64),
        })
    }

    /// Construct a new pet brain from a custom 8-parameter `PetParams` JSON string and seed.
    pub fn new_custom(params_json: &str, seed: u32) -> Result<FlyPet, JsValue> {
        let params =
            PetParams::from_preset_or_json(params_json).map_err(|e| JsValue::from_str(&e))?;
        Ok(FlyPet {
            core: FlyPetCore::new(params, seed as u64),
        })
    }

    /// Restore a pet brain directly from a previously exported ~1.5 KB JSON state string.
    pub fn from_state_json(state_json: &str) -> Result<FlyPet, JsValue> {
        let core = FlyPetCore::from_state_json(state_json).map_err(|e| JsValue::from_str(&e))?;
        Ok(FlyPet { core })
    }

    /// Advance the 4-circuit FlyWire connectome by `dt` seconds and return a snapshot object.
    ///
    /// Action codes:
    /// - `0`: None / Idle
    /// - `1`: Call
    /// - `2`: Pet / Touch
    /// - `3`: Treat / Food
    /// - `4`: Play / Toy
    /// - `5`: Startle / Scold
    /// - `6`: Owner Absent (Door waiting)
    /// - `7`: Door Reunion
    pub fn step(
        &mut self,
        dt: f32,
        target_x: f32,
        target_y: f32,
        stim_strength: f32,
        user_id_hash: u32,
        action_code: u8,
    ) -> Result<JsValue, JsValue> {
        let snap = self.core.step_action(
            dt as f64,
            target_x as f64,
            target_y as f64,
            stim_strength as f64,
            user_id_hash,
            action_code,
        );
        serde_wasm_bindgen::to_value(&snap).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    /// Export compact ~1.5 KB JSON state (personalized KC->MBON weights + kinematics + params).
    pub fn export_state_json(&self) -> String {
        self.core.export_state_json()
    }

    /// Restore personalized state from JSON previously exported via `export_state_json()`.
    pub fn import_state_json(&mut self, json: &str) -> Result<(), JsValue> {
        self.core
            .import_state_json(json)
            .map_err(|e| JsValue::from_str(&e))
    }

    /// Update internal need level (0.0 .. 1.0) driving the Vocal CPG threshold.
    pub fn set_need(&mut self, need: f32) {
        self.core.need_level = (need as f64).clamp(0.0, 1.0);
    }

    /// Switch species preset or custom tuning parameters while preserving learned synaptic weights.
    pub fn set_params_json(&mut self, preset_or_params_json: &str) -> Result<(), JsValue> {
        let params =
            PetParams::from_preset_or_json(preset_or_params_json).map_err(|e| JsValue::from_str(&e))?;
        self.core.params = params;
        Ok(())
    }

    /// Normalized active preset name (`"dog"`, `"cat"`, or custom).
    pub fn preset_name(&self) -> String {
        self.core.preset_name()
    }

    /// Set home door coordinates (used for CX path-integrated door waiting during absence).
    pub fn set_door_pos(&mut self, x: f32, y: f32) {
        self.core.door_pos = [x as f64, y as f64];
    }

    /// Read-only Mushroom Body valence probe (-1..+1) for any `user_id_hash`.
    pub fn probe_user_valence(&self, user_id_hash: u32) -> f32 {
        self.core.probe_user_valence(user_id_hash).0 as f32
    }

    /// Reset spatial coordinates cleanly while preserving learned synaptic memory.
    pub fn reset_position(&mut self, x: f32, y: f32, heading: f32) {
        self.core
            .set_position(x as f64, y as f64, heading as f64);
        self.core.is_sleeping = false;
        self.core.sleep_pressure = 0.15;
    }

    /// Static FlyWire v783 connectome & Ch24 stability metadata JSON.
    pub fn connectome_info_json() -> String {
        FlyPetCore::connectome_info_json()
    }
}

#[cfg(test)]
mod tests {
    use std::f64::consts::PI;

    use crate::connectome_data::{
        N_UNITS, REAL_FLYWIRE_CONTACTS, REAL_FLYWIRE_EDGES, W_FLY_NNZ, W_PFL3_DNA02,
    };
    use crate::sim::{
        verify_ch24_stability, FlyPetCore, PetParams, Stimulus, N_KC,
    };

    fn train_owner(core: &mut FlyPetCore, seconds: f64) {
        let steps = (seconds / 0.05) as usize;
        for t in 0..steps {
            let stim = Stimulus {
                owner_present: true,
                owner_x: 0.0,
                owner_y: 0.0,
                user_id_hash: Some(0),
                call_signal: if (t % 40) < 10 { 1.0 } else { 0.0 },
                touch_signal: if (t % 60) < 12 { 0.8 } else { 0.0 },
                food_signal: if (t % 80) < 12 { 1.0 } else { 0.0 },
                need_level: 0.15,
                ..Stimulus::default()
            };
            core.step_stimulus(0.05, &stim);
        }
    }

    #[test]
    fn test_ch24_stability_and_real_flywire_csr_integrity() {
        assert_eq!(N_UNITS, 352);
        assert_eq!(REAL_FLYWIRE_EDGES, 8650);
        assert_eq!(REAL_FLYWIRE_CONTACTS, 152325);
        assert_eq!(W_FLY_NNZ, 8656);

        // Real FlyWire v783 contralateral PFL3 -> DNa02 symmetry
        let l_to_l: f32 = W_PFL3_DNA02[0..6].iter().sum();
        let l_to_r: f32 = W_PFL3_DNA02[12..18].iter().sum();
        let r_to_l: f32 = W_PFL3_DNA02[6..12].iter().sum();
        let r_to_r: f32 = W_PFL3_DNA02[18..24].iter().sum();
        assert_eq!(l_to_l, 0.0);
        assert!(l_to_r > 0.9);
        assert!(r_to_l > 0.9);
        assert_eq!(r_to_r, 0.0);

        let ch24 = verify_ch24_stability(0.05, 0.12);
        assert!(ch24.ch24_stable, "Ch24 stability failed: {ch24:?}");
        assert!(ch24.lam_dc_global_inh < 0.0);
        assert!(ch24.lam_f1_cos > 1.0 && ch24.lam_f1_sin > 1.0);
        assert!(ch24.lam_f2_higher < 0.75);
        assert!(ch24.dt_over_tau_linf < 1.0);

        // 2,500-step rotating-target stability & APL 7.5% sparsity check
        let mut core = FlyPetCore::new(PetParams::dog(), 101);
        let mut sum_r = 0.0;
        let mut sum_sp = 0.0;
        for t in 0..2500 {
            let ang = 0.008 * (t as f64);
            let snap = core.step_stimulus(
                0.05,
                &Stimulus {
                    owner_present: true,
                    owner_x: 1.8 * ang.cos(),
                    owner_y: 1.8 * ang.sin(),
                    user_id_hash: Some(0),
                    call_signal: if (t % 50) < 10 { 0.6 } else { 0.0 },
                    ..Stimulus::default()
                },
            );
            assert!(snap.x.is_finite() && snap.bump_r.is_finite());
            sum_r += snap.bump_r;
            sum_sp += snap.kc_sparsity_pct;
        }
        assert!(sum_r / 2500.0 > 0.55);
        let mean_sp = sum_sp / 2500.0;
        assert!((5.0..=10.0).contains(&mean_sp), "APL sparsity={mean_sp}%");
    }

    #[test]
    fn test_dog_vs_cat_five_emergent_benchmarks_parity() {
        // ---- Benchmark 1: Owner vs 20 Strangers + 200-user MogaeSup retention ----
        for p in [PetParams::dog(), PetParams::cat()] {
            let mut core = FlyPetCore::new(p, 201);
            train_owner(&mut core, 20.0);
            let owner_v = core.probe_user_valence(0).0;
            let mut pass_cnt = 0;
            for uid in 1..=20u32 {
                if owner_v > core.probe_user_valence(uid).0 + 0.05 {
                    pass_cnt += 1;
                }
            }
            assert!(pass_cnt >= 19, "Owner discrimination {pass_cnt}/20");

            // 200-member MogaeSup stress exposure
            for uid in 1..5u32 {
                for _ in 0..80 {
                    core.step_stimulus(
                        0.05,
                        &Stimulus {
                            user_id_hash: Some(uid),
                            touch_signal: 0.6,
                            food_signal: 0.8,
                            ..Stimulus::default()
                        },
                    );
                }
            }
            for uid in 5..10u32 {
                for _ in 0..80 {
                    core.step_stimulus(
                        0.05,
                        &Stimulus {
                            user_id_hash: Some(uid),
                            startle_signal: 0.9,
                            ..Stimulus::default()
                        },
                    );
                }
            }
            for uid in 10..200u32 {
                for _ in 0..4 {
                    core.step_stimulus(
                        0.05,
                        &Stimulus {
                            user_id_hash: Some(uid),
                            ..Stimulus::default()
                        },
                    );
                }
            }
            let owner_after = core.probe_user_valence(0).0;
            assert!(
                owner_after / owner_v > 0.90,
                "200-user retention dropped: {owner_after}/{owner_v}"
            );
        }

        // ---- Benchmark 2: Call gaze-lock & following standoff distance ----
        let eval_follow = |p: PetParams| -> (Option<f64>, f64) {
            let mut core = FlyPetCore::new(p, 202);
            train_owner(&mut core, 18.0);
            core.set_position(2.5, 0.0, 0.0);
            core.is_sleeping = false;
            core.sleep_pressure = 0.15;
            core.x_hab = [1.0; 4];
            core.overstim_timer = 0.0;
            let mut gaze_s = None;
            let mut tail_d = 0.0;
            for i in 0..300 {
                let t = ((i + 1) as f64) * 0.05;
                let snap = core.step_stimulus(
                    0.05,
                    &Stimulus {
                        owner_present: true,
                        owner_x: 0.0,
                        owner_y: 0.0,
                        user_id_hash: Some(0),
                        call_signal: if t <= 6.0 { 1.0 } else { 0.2 },
                        ..Stimulus::default()
                    },
                );
                if gaze_s.is_none() && snap.gaze_err_deg <= 25.0 {
                    gaze_s = Some(t);
                }
                if i >= 240 {
                    tail_d += snap.dist_owner;
                }
            }
            (gaze_s, tail_d / 60.0)
        };
        let (dog_gaze, dog_dist) = eval_follow(PetParams::dog());
        let (cat_gaze, cat_dist) = eval_follow(PetParams::cat());
        assert!(dog_gaze.is_some() && cat_gaze.is_some());
        assert!(dog_dist < 0.40, "Dog follow dist={dog_dist}");
        assert!(cat_dist > 0.90, "Cat follow dist={cat_dist}");
        assert!(cat_dist - dog_dist > 0.60);

        // ---- Benchmark 3: Continuous petting habituation & 45s cooldown ----
        let eval_pet = |p: PetParams| -> (Option<f64>, f64, f64, f64) {
            let r_t = p.r_target;
            let mut core = FlyPetCore::new(p, 203);
            train_owner(&mut core, 18.0);
            core.set_position(r_t, 0.0, PI);
            core.x_hab = [1.0; 4];
            core.overstim_timer = 0.0;
            core.is_sleeping = false;
            core.sleep_pressure = 0.15;
            let mut diseng = None;
            let mut stay = 0usize;
            for i in 0..360 {
                let snap = core.step_stimulus(
                    0.05,
                    &Stimulus {
                        owner_present: true,
                        owner_x: 0.0,
                        owner_y: 0.0,
                        user_id_hash: Some(0),
                        touch_signal: 1.0,
                        ..Stimulus::default()
                    },
                );
                if snap.overstim < 0.35 && snap.dist_owner <= r_t + 0.45 {
                    stay += 1;
                } else if diseng.is_none() {
                    diseng = Some(((i + 1) as f64) * 0.05);
                }
            }
            let x_end = core.x_hab[0];
            for _ in 0..900 {
                core.step_stimulus(
                    0.05,
                    &Stimulus {
                        owner_present: true,
                        owner_x: 0.0,
                        owner_y: 0.0,
                        user_id_hash: Some(0),
                        ..Stimulus::default()
                    },
                );
            }
            (diseng, 100.0 * (stay as f64) / 360.0, x_end, core.x_hab[0])
        };
        let (dog_dis, dog_stay, _, _) = eval_pet(PetParams::dog());
        let (cat_dis, cat_stay, cat_x_end, cat_x_rec) = eval_pet(PetParams::cat());
        assert!(dog_dis.is_none() && dog_stay >= 95.0);
        assert!(cat_dis.is_some() && cat_dis.unwrap() < 8.0 && cat_stay < 55.0);
        assert!(cat_x_rec > cat_x_end + 0.30);

        // ---- Benchmark 4: Absence door waiting & reunion PAM prediction error ----
        let mut dog = FlyPetCore::new(PetParams::dog(), 204);
        train_owner(&mut dog, 22.0);
        dog.is_sleeping = false;
        dog.sleep_pressure = 0.15;
        dog.x_hab = [1.0; 4];
        let mut routine_pam = 0.0f64;
        let mut routine_tail = 0.0f64;
        for _ in 0..40 {
            let s = dog.step_stimulus(
                0.05,
                &Stimulus {
                    owner_present: true,
                    owner_x: 0.0,
                    owner_y: 0.0,
                    door_x: 3.0,
                    door_y: 0.0,
                    user_id_hash: Some(0),
                    call_signal: 0.8,
                    ..Stimulus::default()
                },
            );
            routine_pam = routine_pam.max(s.pam);
            routine_tail = routine_tail.max(s.tail_amp);
        }
        let mut door_d_sum = 0.0;
        for i in 0..400 {
            let s = dog.step_stimulus(
                0.05,
                &Stimulus {
                    owner_present: false,
                    door_x: 3.0,
                    door_y: 0.0,
                    user_id_hash: None,
                    ..Stimulus::default()
                },
            );
            if i >= 340 {
                door_d_sum += s.dist_door;
            }
        }
        assert!(door_d_sum / 60.0 < 0.70, "Door wait dist={}", door_d_sum / 60.0);
        let mut reunion_pam = 0.0f64;
        let mut reunion_tail = 0.0f64;
        for i in 0..60 {
            let s = dog.step_stimulus(
                0.05,
                &Stimulus {
                    owner_present: true,
                    owner_x: 2.8,
                    owner_y: 0.0,
                    door_x: 3.0,
                    door_y: 0.0,
                    user_id_hash: Some(0),
                    door_sound: if i < 6 { 1.0 } else { 0.0 },
                    call_signal: 0.8,
                    ..Stimulus::default()
                },
            );
            reunion_pam = reunion_pam.max(s.pam);
            reunion_tail = reunion_tail.max(s.tail_amp);
        }
        assert!(reunion_pam / routine_pam.max(1e-6) > 2.0);
        assert!(reunion_tail > routine_tail);

        // ---- Benchmark 5: Need vocalization threshold + sleep duty + ExR1 wakeup ----
        let eval_need_sleep = |p: PetParams| -> (f64, Option<f64>, f64, Option<f64>) {
            let th = p.theta_vocal;
            let mut core = FlyPetCore::new(p, 205);
            train_owner(&mut core, 18.0);
            let mut below_max = 0.0f64;
            let mut onset = None;
            for i in 0..=170 {
                let need = 0.10 + 0.005 * (i as f64);
                core.sleep_pressure = 0.10;
                core.is_sleeping = false;
                let s = core.step_stimulus(
                    0.05,
                    &Stimulus {
                        user_id_hash: Some(0),
                        need_level: need,
                        ..Stimulus::default()
                    },
                );
                if need <= th {
                    below_max = below_max.max(s.vocal);
                } else if onset.is_none() && s.vocal > 0.0 {
                    onset = Some(need);
                }
            }
            core.is_sleeping = false;
            core.sleep_pressure = 0.25;
            let mut slp_cnt = 0usize;
            for _ in 0..2400 {
                let s = core.step_stimulus(
                    0.05,
                    &Stimulus {
                        user_id_hash: Some(0),
                        need_level: 0.15,
                        ..Stimulus::default()
                    },
                );
                if s.is_sleeping {
                    slp_cnt += 1;
                }
            }
            core.is_sleeping = true;
            core.sleep_pressure = 0.70;
            let mut wake_s = None;
            for i in 0..20 {
                let s = core.step_stimulus(
                    0.05,
                    &Stimulus {
                        user_id_hash: Some(0),
                        call_signal: 1.0,
                        door_sound: 1.0,
                        ..Stimulus::default()
                    },
                );
                if !s.is_sleeping {
                    wake_s = Some(((i + 1) as f64) * 0.05);
                    break;
                }
            }
            (below_max, onset, 100.0 * (slp_cnt as f64) / 2400.0, wake_s)
        };
        let (d_bel, d_on, d_slp, d_wk) = eval_need_sleep(PetParams::dog());
        let (c_bel, c_on, c_slp, c_wk) = eval_need_sleep(PetParams::cat());
        assert_eq!(d_bel, 0.0);
        assert_eq!(c_bel, 0.0);
        assert!(c_on.unwrap() < d_on.unwrap());
        assert!(c_slp > d_slp, "Cat sleep {c_slp}% should exceed Dog {d_slp}%");
        assert!(d_wk.unwrap() <= 0.15 && c_wk.unwrap() <= 0.15);
    }

    #[test]
    fn test_identical_clone_personality_divergence_and_state_json_1_5kb() {
        let mut clone_a = FlyPetCore::new(PetParams::dog(), 777);
        let mut clone_b = FlyPetCore::new(PetParams::dog(), 777);

        let w_diff = |a: &FlyPetCore, b: &FlyPetCore| -> f64 {
            let mut s = 0.0;
            for i in 0..N_KC {
                s += (a.w_kc_app[i] - b.w_kc_app[i]).powi(2)
                    + (a.w_kc_avd[i] - b.w_kc_avd[i]).powi(2);
            }
            s.sqrt()
        };
        assert_eq!(w_diff(&clone_a, &clone_b), 0.0);

        for _ in 0..180 {
            clone_a.step_stimulus(
                0.05,
                &Stimulus {
                    user_id_hash: Some(101),
                    call_signal: 0.8,
                    touch_signal: 0.9,
                    play_signal: 0.8,
                    ..Stimulus::default()
                },
            );
            clone_b.step_stimulus(
                0.05,
                &Stimulus {
                    user_id_hash: Some(101),
                    startle_signal: 0.9,
                    ..Stimulus::default()
                },
            );
        }
        for _ in 0..180 {
            clone_a.step_stimulus(
                0.05,
                &Stimulus {
                    user_id_hash: Some(103),
                    startle_signal: 0.9,
                    ..Stimulus::default()
                },
            );
            clone_b.step_stimulus(
                0.05,
                &Stimulus {
                    user_id_hash: Some(102),
                    call_signal: 0.8,
                    touch_signal: 0.9,
                    food_signal: 0.9,
                    ..Stimulus::default()
                },
            );
        }

        assert!(w_diff(&clone_a, &clone_b) > 1.0);
        assert!(clone_a.probe_user_valence(101).0 > 0.30);
        assert!(clone_a.probe_user_valence(103).0 < -0.25);
        assert!(clone_b.probe_user_valence(101).0 < -0.25);
        assert!(clone_b.probe_user_valence(102).0 > 0.30);

        // Verify compact ~1.5 KB JSON persistence & round-trip fidelity!
        let exported = clone_a.export_state_json();
        let n_bytes = exported.len();
        assert!(
            (1000..=2200).contains(&n_bytes),
            "Expected ~1.5 KB JSON, got {n_bytes} B"
        );
        let mut restored = FlyPetCore::new(PetParams::cat(), 999);
        restored.import_state_json(&exported).expect("import failed");
        assert_eq!(restored.params.name, "Dog");
        assert!(
            (restored.probe_user_valence(101).0 - clone_a.probe_user_valence(101).0).abs() < 2e-3
        );
        assert!(
            (restored.probe_user_valence(103).0 - clone_a.probe_user_valence(103).0).abs() < 2e-3
        );
    }

    #[test]
    fn test_oncelock_shared_connectome_and_snapshot_fields() {
        let mut pet_island_a = FlyPetCore::new(PetParams::dog(), 1001);
        let pet_island_b = FlyPetCore::new(PetParams::cat(), 2002);

        // Single OnceLock read-only W_fly shared by pointer across all island pets!
        assert!(std::ptr::eq(pet_island_a.connectome, pet_island_b.connectome));
        assert_eq!(pet_island_a.connectome.w_fly_val.len(), W_FLY_NNZ);

        pet_island_a.need_level = 0.92;
        let snap = pet_island_a.step_action(0.05, 0.0, 0.0, 1.0, 42, 2);
        assert_eq!(snap.epg_ring.len(), 16);
        assert_eq!(snap.epg_ring, snap.epg);
        assert!(snap.vocal_active);
        assert!(snap.x_hab.is_finite() && (0.0..=1.0).contains(&snap.x_hab));
        assert!(snap.cpg_wave.is_finite());

        // Round-trip directly via FlyPetCore::from_state_json
        let json = pet_island_a.export_state_json();
        let restored = FlyPetCore::from_state_json(&json).expect("from_state_json failed");
        assert!(std::ptr::eq(restored.connectome, pet_island_a.connectome));
        assert_eq!(restored.preset_name(), "dog");
    }
}
