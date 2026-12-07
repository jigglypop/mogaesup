//! WebAssembly (`wasm-bindgen`) entrypoints & native Rust parity test suite for `flypet-wasm`.

pub mod connectome_data;
pub mod genetics;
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

    /// Extended v2 step accepting live toy `(toy_x, toy_y, toy_speed)` and food `(food_x, food_y, food_amount)` inputs.
    #[allow(clippy::too_many_arguments)]
    pub fn step_v2(
        &mut self,
        dt: f32,
        owner_x: f32,
        owner_y: f32,
        stim_strength: f32,
        user_id_hash: u32,
        action_code: u8,
        toy_x: f32,
        toy_y: f32,
        toy_speed: f32,
        food_x: f32,
        food_y: f32,
        food_amount: f32,
    ) -> Result<JsValue, JsValue> {
        let snap = self.core.step_v2(
            dt as f64,
            owner_x as f64,
            owner_y as f64,
            stim_strength as f64,
            user_id_hash,
            action_code,
            toy_x as f64,
            toy_y as f64,
            toy_speed as f64,
            food_x as f64,
            food_y as f64,
            food_amount as f64,
        );
        serde_wasm_bindgen::to_value(&snap).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    /// Update live toy position and speed for LC10a visual hunting.
    pub fn set_toy(&mut self, present: bool, x: f32, y: f32, speed: f32) {
        self.core.set_toy(present, x as f64, y as f64, speed as f64);
    }

    /// Update food bowl coordinates and fill amount (`0..1`) for SEZ/sNPF feeding.
    pub fn set_food_bowl(&mut self, x: f32, y: f32, amount: f32) {
        self.core
            .set_food_bowl(x as f64, y as f64, amount as f64);
    }

    /// Set pee-pad / walk landmark coordinates for 1 Hz gaze alternation alerts.
    pub fn set_pad_pos(&mut self, x: f32, y: f32) {
        self.core.pad_pos = [x as f64, y as f64];
    }

    /// Set internal hunger level (`0..1`) directly.
    pub fn set_hunger(&mut self, hunger: f32) {
        self.core.hunger = (hunger as f64).clamp(0.0, 1.0);
    }

    /// Set internal bladder level (`0..1`) directly.
    pub fn set_bladder(&mut self, bladder: f32) {
        self.core.bladder = (bladder as f64).clamp(0.0, 1.0);
    }

    /// Relieve bladder/walk need (`bladder = 0`) with a PAM dopamine reward pulse.
    pub fn relieve_bladder(&mut self) {
        self.core.relieve_bladder();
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
        self.core.base_params = params.clone();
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

    /// v2.5 pure-connectome word input: projects `word_hash` into PN(24)->KC(160, 7.5%),
    /// maintains a 5s eligibility trace for PAM classical conditioning, and immediately drives
    /// the matched WTA slot if already learned.
    pub fn hear_word(&mut self, word_hash: u32, raw_label: &str) -> Result<JsValue, JsValue> {
        let res = self.core.hear_word(word_hash, raw_label);
        serde_wasm_bindgen::to_value(&res).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    /// v2.7 multi-keyword KC superposition (up to 3 `{ hash, label }` tokens JSON array).
    pub fn hear_phrase(&mut self, tokens_json: &str) -> Result<JsValue, JsValue> {
        #[derive(serde::Deserialize)]
        struct TokenInput {
            hash: u32,
            label: String,
        }
        let parsed: Vec<TokenInput> = serde_json::from_str(tokens_json)
            .map_err(|e| JsValue::from_str(&format!("invalid tokens_json: {e}")))?;
        let pairs: Vec<(u32, String)> = parsed.into_iter().map(|t| (t.hash, t.label)).collect();
        let res = self.core.hear_phrase(&pairs);
        serde_wasm_bindgen::to_value(&res).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    /// v2.7 set active social actor label (e.g. `"주인"`, `"이웃 A"`) for Who+What episodic memory.
    pub fn set_actor_label(&mut self, label: &str) {
        self.core.set_actor_label(label);
    }

    /// v3.0 set long-term attachment depth (`0.0..=1.0`) directly.
    pub fn set_bond_depth(&mut self, bond: f32) {
        self.core.bond_depth = (bond as f64).clamp(0.0, 1.0);
    }

    /// v4.0 set sleep pressure (`0.0..=1.0`) directly for circadian / dream replay testing.
    pub fn set_sleep_pressure(&mut self, pressure: f32) {
        self.core.sleep_pressure = (pressure as f64).clamp(0.0, 1.0);
    }

    /// Stage 5 explicit debug/test unlock toggle (`language_stage = 5` transcendent introspection).
    pub fn unlock_stage5(&mut self, enabled: bool) {
        self.core.unlock_stage5(enabled);
    }

    /// v4.0 Pet-to-Pet Social Contagion & Observational Imitation:
    /// When within 1.2m of a positively valued peer, weakly transfers `(peer_word_hash, peer_slot)`
    /// into `w_kc_slot` at 35% of direct conditioning strength.
    pub fn observe_peer(
        &mut self,
        peer_id_hash: u32,
        peer_x: f32,
        peer_y: f32,
        peer_slot: u8,
        peer_word_hash: u32,
        peer_word_label: &str,
    ) -> bool {
        self.core.observe_peer(
            peer_id_hash,
            peer_x as f64,
            peer_y as f64,
            peer_slot,
            peer_word_hash,
            peer_word_label,
        )
    }

    /// Return top-16 learned vocabulary entries as a JSON array string.
    pub fn vocab_json(&self) -> String {
        serde_json::to_string(&self.core.vocab).unwrap_or_else(|_| "[]".to_string())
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

    /// v4.1 Spawn one of the 4 founder Primarchs (`0=Solar, 1=Luna, 2=Terra, 3=Aether`).
    pub fn spawn_primarch(preset_id: u8) -> FlyPet {
        FlyPet {
            core: FlyPetCore::spawn_primarch(preset_id),
        }
    }

    /// v4.1 Spawn a Primarch founder (`0..=3`) on any species body plan (`"dog"`, `"cat"`, `"bird"`, `"fish"`, `"fox"`, `"rabbit"`).
    pub fn spawn_primarch_species(preset_id: u8, species: &str, seed: u32) -> Result<FlyPet, JsValue> {
        let params =
            PetParams::from_preset_or_json(species).map_err(|e| JsValue::from_str(&e))?;
        Ok(FlyPet {
            core: FlyPetCore::spawn_primarch_with_params(preset_id, params, seed as u64),
        })
    }

    /// v4.1 Apply a Primarch founder genotype (`0..=3`) to this pet while keeping its species archetype.
    pub fn apply_primarch(&mut self, preset_id: u8) {
        self.core.apply_primarch(preset_id);
    }

    /// v4.1 Cache partner genetics from a peer's `export_state_json()` or `PeerGenetics` JSON so
    /// `breed_with_peer(seed)` performs diploid crossover with that live peer.
    pub fn set_peer_genetics_json(&mut self, peer_state_json: &str) -> Result<(), JsValue> {
        self.core
            .set_peer_genetics_json(peer_state_json)
            .map_err(|e| JsValue::from_str(&e))
    }

    /// v4.1 Breed `self` with its cached nearby peer and return the child's full state JSON
    /// (including `genome`, `generation`, `lineage_id`, `parent_lineages`, and `inbreeding_coeff`).
    pub fn breed_with_peer(&self, seed: u64) -> String {
        self.core.breed_with_peer(seed)
    }

    /// v4.1 Breed `self` directly with another live `FlyPet` instance and return the child's state JSON.
    pub fn breed_with(&self, peer: &FlyPet, seed: u64) -> String {
        self.core.breed_with_core(&peer.core, seed)
    }

    /// v4.1 Return JSON string describing neural knobs, 3D morphology, epistasis, generation & lineage.
    pub fn get_phenotype_json(&self) -> String {
        self.core.get_phenotype_json()
    }

    /// v4.1 Set peer social bond (`0.0..=1.0`) directly for deterministic breeding/social tests.
    pub fn set_peer_bond(&mut self, bond: f32) {
        self.core.peer_bond = (bond as f64).clamp(0.0, 1.0);
    }

    /// v4.2 Universal clicker positive reinforcement: releases PAM dopamine and reinforces
    /// recent 4-channel motor combinations inside the 2.5s eligibility trace ring buffer.
    pub fn clicker_reward(&mut self) -> Result<JsValue, JsValue> {
        let res = self.core.clicker_reward();
        serde_wasm_bindgen::to_value(&res).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    /// v4.2 Universal clicker gentle correction: releases mild PPL1 and suppresses recent
    /// 4-channel combinations inside the 2.5s trace without spiking skepticism.
    pub fn clicker_correct(&mut self) -> Result<JsValue, JsValue> {
        let res = self.core.clicker_correct();
        serde_wasm_bindgen::to_value(&res).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    /// v5.0 Initialize & lightly ground the embedded `gear-cortex` v0.7 pet brain (Thalamus,
    /// Basal Ganglia, Hippocampus CA3, Cerebellum, and 2-tier BrocaArea).
    pub fn init_pet_cortex(&mut self) {
        let _ = self.core.ensure_pet_cortex();
    }

    /// v5.0 Step the embedded `gear-cortex` v0.7 pet cognitive kernel with live 3D island
    /// affordance sensors (ball, props, shallow water, grass/bush, curiosity novelty, peer dog).
    pub fn step_pet_env(&mut self, env_json: &str) -> Result<JsValue, JsValue> {
        let decision = self
            .core
            .step_pet_env_json(env_json)
            .map_err(|e| JsValue::from_str(&e))?;
        serde_wasm_bindgen::to_value(&decision).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    /// v5.0 Conversational closed loop (`GearCortex::talk`) emitting emergent Broca Korean
    /// speech with Dual-Reward self-listening and automatic 1x Self-Repair.
    pub fn cortex_talk(&mut self, user_input: &str) -> Result<JsValue, JsValue> {
        let res = self.core.cortex_talk(user_input);
        serde_wasm_bindgen::to_value(&res).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    /// v5.0 Read compact live cognitive summary (active action, drives, peer bonding, Broca/CA3).
    pub fn get_pet_cortex_summary(&mut self) -> Result<JsValue, JsValue> {
        let summary = self.core.pet_cortex_summary();
        serde_wasm_bindgen::to_value(&summary).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    /// v5.0 Export embedded `gear-cortex` v0.7 pet brain JSON separately from ~1.5 KB connectome JSON.
    pub fn export_cortex_json(&self) -> String {
        self.core.export_cortex_json()
    }

    /// v5.0 Restore embedded `gear-cortex` v0.7 pet brain JSON with strict Ch24 clamping.
    pub fn import_cortex_json(&mut self, json: &str) -> Result<(), JsValue> {
        self.core
            .import_cortex_json(json)
            .map_err(|e| JsValue::from_str(&e))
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

    #[test]
    fn test_v2_lc10a_hunting_dog_fetch_vs_cat_abandonment() {
        let mut dog = FlyPetCore::new(PetParams::dog(), 301);
        let mut cat = FlyPetCore::new(PetParams::cat(), 301);
        train_owner(&mut dog, 20.0);
        train_owner(&mut cat, 20.0);

        dog.set_position(0.25, 0.0, 0.0);
        cat.set_position(0.25, 0.0, 0.0);
        dog.is_sleeping = false;
        cat.is_sleeping = false;
        dog.sleep_pressure = 0.12;
        cat.sleep_pressure = 0.12;
        dog.x_hab_toy = 1.0;
        cat.x_hab_toy = 1.0;

        // First verify LC10a rises with toy_speed and decays when stopped
        let s_fast = cat.step_v2(0.05, 0.0, 0.0, 0.0, 0, 0, 1.4, 0.0, 2.2, -2.0, 1.5, 0.0);
        let s_dog_fast = dog.step_v2(0.05, 0.0, 0.0, 0.0, 0, 0, 1.4, 0.0, 2.2, -2.0, 1.5, 0.0);
        assert!(s_fast.lc10a > s_dog_fast.lc10a);

        // Simulate active toy chase, catch (<= 0.18m), and post-catch behavior
        let mut dog_caught = false;
        let mut cat_caught = false;
        let mut cat_dropped = false;
        for step_idx in 0..320 {
            let speed = if step_idx < 90 { 1.8 } else { 0.4 };
            let sd = dog.step_v2(0.05, 0.0, 0.0, 0.0, 0, 0, 1.4, 0.0, speed, -2.0, 1.5, 0.0);
            let sc = cat.step_v2(0.05, 0.0, 0.0, 0.0, 0, 0, 1.4, 0.0, speed, -2.0, 1.5, 0.0);
            if sd.holding_toy {
                dog_caught = true;
            }
            if sc.holding_toy {
                cat_caught = true;
            } else if cat_caught {
                cat_dropped = true;
            }
        }

        assert!(dog_caught, "Dog should catch moving toy via LC10a");
        assert!(cat_caught, "Cat should catch moving toy via LC10a");
        assert!(
            dog.fetch_deliveries >= 1,
            "Dog should emergently fetch toy back to owner (deliveries={})",
            dog.fetch_deliveries
        );
        assert!(
            cat_dropped && cat.fetch_deliveries == 0,
            "Cat should habituate rapidly and abandon toy without fetching (dropped={cat_dropped}, deliveries={})",
            cat.fetch_deliveries
        );
        assert!(dog.x_hab_toy > cat.x_hab_toy + 0.30);

        // Verify LC10a decays cleanly toward 0 when toy stops moving
        let before_stop = dog.lc10a;
        let mut after_stop = before_stop;
        for _ in 0..40 {
            let s = dog.step_v2(0.05, 0.0, 0.0, 0.0, 0, 0, 1.4, 0.0, 0.0, -2.0, 1.5, 0.0);
            after_stop = s.lc10a;
        }
        assert!(after_stop < 0.05, "LC10a should decay when toy stops: {after_stop}");
    }

    #[test]
    fn test_v2_sez_snpf_feeding_and_post_meal_sleep() {
        let mut dog = FlyPetCore::new(PetParams::dog(), 302);
        let mut cat = FlyPetCore::new(PetParams::cat(), 302);
        train_owner(&mut dog, 14.0);
        train_owner(&mut cat, 14.0);

        for pet in [&mut dog, &mut cat] {
            pet.set_position(0.0, 0.0, 0.0);
            pet.is_sleeping = false;
            pet.sleep_pressure = 0.16;
            pet.hunger = 0.88;
            pet.set_food_bowl(-1.4, 0.6, 1.0);
        }

        let mut dog_ate = false;
        let mut cat_ate = false;
        let mut dog_max_pam = 0.0f64;
        let mut cat_max_pam = 0.0f64;
        let dog_sleep_before = dog.sleep_pressure;
        let cat_sleep_before = cat.sleep_pressure;

        for _ in 0..220 {
            let sd = dog.step_action(0.05, 0.0, 0.0, 0.0, 0, 0);
            let sc = cat.step_action(0.05, 0.0, 0.0, 0.0, 0, 0);
            if sd.sez_active {
                dog_ate = true;
                dog_max_pam = dog_max_pam.max(sd.pam);
            }
            if sc.sez_active {
                cat_ate = true;
                cat_max_pam = cat_max_pam.max(sc.pam);
            }
        }

        assert!(dog_ate && cat_ate, "Both hungry dog & cat should navigate to bowl and trigger SEZ CPG");
        assert!(dog.hunger < 0.55 && cat.hunger < 0.55, "Hunger should decrease after SEZ feeding");
        assert!(dog.food_amount < 0.85 && cat.food_amount < 0.85, "Bowl food_amount should decrease");
        assert!(dog_max_pam > 0.15 && cat_max_pam > 0.15, "SEZ feeding should trigger PAM dopamine reward");
        assert!(dog.sleep_pressure > dog_sleep_before);
        assert!(cat.sleep_pressure > cat_sleep_before);

        // Post-meal quiet rest: Cat's lower theta_dfb causes earlier post-meal sleep than Dog
        let mut dog_slept_at = None;
        let mut cat_slept_at = None;
        for step in 0..300 {
            let sd = dog.step_action(0.05, 0.0, 0.0, 0.0, 0, 0);
            let sc = cat.step_action(0.05, 0.0, 0.0, 0.0, 0, 0);
            if dog_slept_at.is_none() && sd.is_sleeping {
                dog_slept_at = Some(step);
            }
            if cat_slept_at.is_none() && sc.is_sleeping {
                cat_slept_at = Some(step);
            }
        }
        assert!(cat_slept_at.is_some(), "Cat should fall asleep post-meal");
        if let Some(d_step) = dog_slept_at {
            assert!(cat_slept_at.unwrap() < d_step);
        }
    }

    #[test]
    fn test_v2_wta_4slot_competition_and_absent_door_lock() {
        let mut dog = FlyPetCore::new(PetParams::dog(), 303);
        train_owner(&mut dog, 16.0);
        dog.is_sleeping = false;
        dog.sleep_pressure = 0.10;
        dog.hunger = 0.10;

        // Slot 0: Owner wins under normal presence
        let mut snap = dog.step_action(0.05, 0.0, 0.0, 1.0, 0, 1);
        for _ in 0..20 {
            snap = dog.step_action(0.05, 0.0, 0.0, 1.0, 0, 1);
        }
        assert_eq!(snap.wta_winner, 0);

        // Slot 1: Moving toy wins Toy WTA slot (the toy far enough that the dog has not caught it within the second:
        // a dog with the toy in its mouth carries it to its owner, whatever is in the bowl)
        for _ in 0..20 {
            snap = dog.step_v2(0.05, 0.0, 0.0, 0.0, 0, 0, 3.6, 0.0, 2.2, -2.0, 1.5, 0.0);
        }
        assert_eq!(snap.wta_winner, 1);
        assert!(!snap.holding_toy);

        // Slot 2: High hunger + full bowl wins Food WTA slot
        dog.hunger = 0.92;
        for _ in 0..25 {
            snap = dog.step_v2(0.05, 0.0, 0.0, 0.0, 0, 0, 3.6, 0.0, 0.0, -2.0, 1.5, 1.0);
        }
        assert_eq!(snap.wta_winner, 2);

        // Slot 3: Owner leaves -> Owner target decays/locks to Door and Door slot wins
        dog.hunger = 0.10;
        dog.set_food_bowl(-2.0, 1.5, 0.0);
        for _ in 0..120 {
            snap = dog.step_action(0.05, 0.0, 0.0, 0.0, 0, 6);
        }
        assert_eq!(snap.wta_winner, 3);
        assert!(
            (dog.mem_owner_pos[0] - dog.door_pos[0]).hypot(dog.mem_owner_pos[1] - dog.door_pos[1]) < 0.05
        );
    }

    #[test]
    fn test_v2_bladder_1hz_gaze_alternation_and_v1_json_compat() {
        let mut dog = FlyPetCore::new(PetParams::dog(), 304);
        let mut cat = FlyPetCore::new(PetParams::cat(), 304);
        train_owner(&mut dog, 12.0);
        train_owner(&mut cat, 12.0);

        for pet in [&mut dog, &mut cat] {
            pet.set_position(0.0, 0.0, 0.0);
            pet.set_pad_pos(2.5, 0.0);
            pet.is_sleeping = false;
            pet.sleep_pressure = 0.10;
            pet.need_level = 0.10;
            pet.bladder = 0.65; // Between Cat theta_vocal (0.52) and Dog theta_vocal (0.78)
        }

        let sd_mid = dog.step_action(0.05, -2.0, 0.0, 0.0, 0, 0);
        let sc_mid = cat.step_action(0.05, -2.0, 0.0, 0.0, 0, 0);
        assert!(!sd_mid.vocal_active && sd_mid.gaze_alert_target == "none");
        assert!(sc_mid.vocal_active && sc_mid.gaze_alert_target != "none");

        // Push Dog bladder above 0.78 -> Vocal CPG fires & 1 Hz EPG gaze alternates Owner <-> Door/Pad!
        dog.bladder = 0.88;
        let mut saw_owner = false;
        let mut saw_door_pad = false;
        let mut min_cos = 1.0f64;
        let mut max_cos = -1.0f64;
        for _ in 0..60 {
            // 3.0 seconds = 3 full 1 Hz cycles
            let s = dog.step_action(0.05, -2.0, 0.0, 0.0, 0, 0);
            assert!(s.vocal_active);
            if s.gaze_alert_target == "owner" {
                saw_owner = true;
            } else if s.gaze_alert_target == "door_pad" {
                saw_door_pad = true;
            }
            min_cos = min_cos.min(s.epg_heading.cos());
            max_cos = max_cos.max(s.epg_heading.cos());
        }
        assert!(saw_owner && saw_door_pad, "Expected 1 Hz gaze alternation between owner and door/pad");
        assert!(
            max_cos - min_cos > 0.6,
            "EPG heading should swing visibly during 1 Hz gaze alternation (span={})",
            max_cos - min_cos
        );

        // Relieve bladder (action 8) resets bladder to 0, silences vocal, and triggers PAM reward
        let relieved = dog.step_action(0.05, -2.0, 0.0, 1.0, 0, 8);
        assert!(relieved.bladder < 0.01);
        assert!(!relieved.vocal_active);
        assert!(relieved.pam > 0.25);

        // Verify v2 state round-trip (hunger, bladder, x_hab_toy, u_wta) AND v1 backward compatibility!
        dog.hunger = 0.73;
        dog.bladder = 0.41;
        dog.x_hab_toy = 0.62;
        dog.u_wta = [0.2, 0.9, 0.1, 0.0];
        let v2_json = dog.export_state_json();
        assert!((1050..=2300).contains(&v2_json.len()), "v2 JSON len={}", v2_json.len());
        let restored_v2 = FlyPetCore::from_state_json(&v2_json).expect("v2 restore failed");
        assert!((restored_v2.hunger - 0.73).abs() < 2e-3);
        assert!((restored_v2.bladder - 0.41).abs() < 2e-3);
        assert!((restored_v2.x_hab_toy - 0.62).abs() < 2e-3);
        assert!((restored_v2.u_wta[1] - 0.9).abs() < 2e-3);

        // Strict legacy v1 JSON (missing hg, bl, xht, wta, g_hunt) loads cleanly via #[serde(default)]
        let mut legacy_val: serde_json::Value = serde_json::from_str(&v2_json).unwrap();
        let obj = legacy_val.as_object_mut().unwrap();
        obj.insert("v".to_string(), serde_json::json!(1));
        obj.remove("hg");
        obj.remove("bl");
        obj.remove("xht");
        obj.remove("wta");
        obj.get_mut("p")
            .unwrap()
            .as_object_mut()
            .unwrap()
            .remove("g_hunt");
        let legacy_json = legacy_val.to_string();
        let restored_v1 = FlyPetCore::from_state_json(&legacy_json).expect("v1 compat failed");
        assert!((restored_v1.hunger - 0.25).abs() < 1e-3);
        assert!((restored_v1.bladder - 0.10).abs() < 1e-3);
        assert!((restored_v1.x_hab_toy - 1.0).abs() < 1e-3);
        assert!((restored_v1.params.g_hunt - 1.05).abs() < 1e-3);
    }

    #[test]
    fn test_wake_arousal_pulse_pressure_reset_and_wake_stretch() {
        use crate::sim::{is_wake_action, WAKE_STRETCH_SECONDS};

        // Codes 1-5 (call, pet, treat, play, startle) are the interactions that wake.
        for code in 0u8..=8 {
            assert_eq!(is_wake_action(code), (1..=5).contains(&code), "code {code}");
        }

        for preset in [PetParams::dog(), PetParams::cat()] {
            let theta_dfb = preset.theta_dfb;
            for code in 1u8..=5 {
                let mut core = FlyPetCore::new(preset.clone(), 401);
                train_owner(&mut core, 6.0);
                core.set_position(1.2, 0.4, 0.0);
                core.is_sleeping = true;
                core.sleep_pressure = 0.70;
                core.wake_stretch_remaining = 0.0;

                // Asleep and left alone, it sleeps on.
                let quiet = core.step_action(0.05, 0.0, 0.0, 0.0, 0, 0);
                assert!(quiet.is_sleeping, "{} code {code}", preset.name);
                assert_eq!(quiet.wake_stretch_remaining, 0.0);
                assert_eq!(quiet.behavior_state, "sleep");

                // One tick of the interaction: the ExR1 pulse clears the wake threshold, the sleep debt drops under
                // theta_dfb, and the stretch begins where the pet lay.
                let woke = core.step_action(0.05, 0.0, 0.0, 1.0, 0, code);
                assert!(!woke.is_sleeping, "{} code {code} did not wake", preset.name);
                assert!(woke.exr1 >= 0.35, "exr1={}", woke.exr1);
                assert!(
                    woke.sleep_pressure <= 0.5 * theta_dfb + 1e-9 && woke.sleep_pressure < theta_dfb,
                    "sleep_pressure={} theta_dfb={theta_dfb}",
                    woke.sleep_pressure
                );
                assert!((woke.wake_stretch_remaining - WAKE_STRETCH_SECONDS).abs() < 1e-9);
                assert_eq!(woke.speed, 0.0);
                assert_eq!(woke.behavior_state, "wake_stretch");

                // Left alone again, it stretches for 1.8 s without walking, and does not drop off again for a while.
                let mut last = woke.wake_stretch_remaining;
                let mut stretch_ticks = 0usize;
                for _ in 0..120 {
                    let s = core.step_action(0.05, 0.0, 0.0, 0.0, 0, 0);
                    assert!(!s.is_sleeping, "{} code {code} fell asleep again", preset.name);
                    assert!(s.wake_stretch_remaining <= last);
                    if s.wake_stretch_remaining > 0.0 {
                        stretch_ticks += 1;
                        assert_eq!(s.speed, 0.0);
                        assert_eq!(s.behavior_state, "wake_stretch");
                    }
                    last = s.wake_stretch_remaining;
                }
                assert_eq!(last, 0.0);
                assert!((35..=36).contains(&stretch_ticks), "stretch ticks={stretch_ticks}");
            }

            // A toy moving faster than 0.3 m/s wakes as an interaction does; a slower one does not.
            let mut core = FlyPetCore::new(preset.clone(), 402);
            core.set_position(0.0, 0.0, 0.0);
            core.is_sleeping = true;
            core.sleep_pressure = 0.70;
            let slow = core.step_v2(0.05, 0.0, 0.0, 0.0, 0, 0, 1.5, 0.5, 0.29, -2.0, 1.5, 0.0);
            assert!(slow.is_sleeping);
            let fast = core.step_v2(0.05, 0.0, 0.0, 0.0, 0, 0, 1.5, 0.5, 0.31, -2.0, 1.5, 0.0);
            assert!(!fast.is_sleeping);
            assert!(fast.sleep_pressure < theta_dfb);
            assert!((fast.wake_stretch_remaining - WAKE_STRETCH_SECONDS).abs() < 1e-9);

            // An awake pet that is touched does not stretch: there was no waking.
            let mut awake = FlyPetCore::new(preset.clone(), 403);
            awake.is_sleeping = false;
            awake.sleep_pressure = 0.20;
            let touched = awake.step_action(0.05, 0.0, 0.0, 1.0, 0, 2);
            assert!(!touched.is_sleeping);
            assert_eq!(touched.wake_stretch_remaining, 0.0);
        }

        // Waking by itself (the sleep debt run down) stretches too.
        let mut dog = FlyPetCore::new(PetParams::dog(), 404);
        dog.is_sleeping = true;
        dog.sleep_pressure = 0.16;
        let mut woke = None;
        for _ in 0..200 {
            let s = dog.step_action(0.05, 0.0, 0.0, 0.0, 0, 0);
            if !s.is_sleeping {
                woke = Some(s.wake_stretch_remaining);
                break;
            }
        }
        assert!((woke.expect("the dog never woke") - WAKE_STRETCH_SECONDS).abs() < 1e-9);
    }

    #[test]
    fn test_v2_species_presets_bird_chirp_and_fish_dart() {
        for name in ["dog", "cat", "rabbit", "fox", "bird", "fish"] {
            let p = PetParams::from_preset_or_json(name).expect("preset load failed");
            let core = FlyPetCore::new(p, 501);
            assert_eq!(core.preset_name(), name);
        }

        // Bird: lowered theta_vocal (0.13) -> frequent chirping even at baseline need_level = 0.15,
        // and triggers SEZ pecking when eating at food bowl.
        let mut bird = FlyPetCore::new(PetParams::bird(), 502);
        assert!(bird.params.theta_vocal < 0.15);
        bird.is_sleeping = false;
        bird.sleep_pressure = 0.10;
        let mut bird_chirps = 0usize;
        for _ in 0..20 {
            let s = bird.step_action(0.05, 0.5, 0.0, 0.0, 0, 0);
            if s.vocal_active {
                bird_chirps += 1;
            }
        }
        assert!(bird_chirps >= 15, "Bird should chirp frequently: {bird_chirps}/20");

        bird.set_position(-1.0, 0.0, 0.0);
        bird.hunger = 0.70;
        bird.set_food_bowl(-1.05, 0.0, 1.0);
        let bird_eat = bird.step_action(0.05, 0.5, 0.0, 0.0, 0, 0);
        assert!(bird_eat.sez_active, "Bird should trigger SEZ pecking at bowl");

        // Fish: silent underwater (theta_vocal = 0.99), continuous locomotor cpg_wave,
        // rises/navigates to food (food_amount > 0), and sharply darts on Startle (action 5).
        let mut fish = FlyPetCore::new(PetParams::fish(), 503);
        assert!(fish.params.theta_vocal >= 0.95);
        fish.is_sleeping = false;
        fish.sleep_pressure = 0.10;
        fish.set_position(0.8, 0.0, PI);

        let mut max_cpg_swim = 0.0f64;
        for _ in 0..20 {
            let s = fish.step_v2(0.05, 0.0, 0.0, 0.0, 0, 0, 0.0, 0.0, 0.0, -0.5, 0.0, 0.0);
            assert!(!s.vocal_active, "Fish should stay silent underwater");
            max_cpg_swim = max_cpg_swim.max(s.cpg_wave.abs());
        }
        assert!(max_cpg_swim > 0.05, "Fish should emit continuous locomotor cpg_wave: {max_cpg_swim}");

        // Startle triggers immediate Giant-Fiber / Mauthner Dart burst with sharp |omega| & speed
        let mut saw_dart = false;
        let mut max_dart_omega = 0.0f64;
        let mut max_dart_speed = 0.0f64;
        for i in 0..10 {
            let code = if i < 3 { 5 } else { 0 };
            let str_v = if i < 3 { 1.0 } else { 0.0 };
            let s = fish.step_action(0.05, 0.0, 0.0, str_v, 0, code);
            if s.is_darting {
                saw_dart = true;
                assert_eq!(s.behavior_state, "dart");
                max_dart_omega = max_dart_omega.max(s.omega.abs());
                max_dart_speed = max_dart_speed.max(s.speed);
            }
        }
        assert!(saw_dart, "Fish should enter is_darting on Startle");
        assert!(max_dart_omega > 1.5, "Fish Dart should make sharp turn: omega={max_dart_omega}");
        assert!(max_dart_speed > 0.5, "Fish Dart should burst speed: speed={max_dart_speed}");
    }

    #[test]
    fn test_v25_pure_connectome_word_conditioning_and_bowl_navigation() {
        const MAMMA_HASH: u32 = 0x1A2B_3C4D;
        const ANNYEONG_HASH: u32 = 0x55AA_1234;

        let mut dog = FlyPetCore::new(PetParams::dog(), 601);
        dog.set_position(0.0, 0.0, 0.0);
        dog.set_food_bowl(-1.6, 0.4, 0.0);
        dog.is_sleeping = false;
        dog.sleep_pressure = 0.10;
        dog.hunger = 0.25;

        // 1. Before learning: pet does NOT understand "맘마" and does NOT run to the empty bowl
        let pre_hear = dog.hear_word(MAMMA_HASH, "맘마");
        assert_eq!(pre_hear.matched_slot, None);
        assert!(pre_hear.vocab.is_empty());
        let mut pre_snap = dog.step_v2(0.05, 0.0, 0.0, 0.0, 0, 0, 0.0, 0.0, 0.0, -1.6, 0.4, 0.0);
        for _ in 0..25 {
            pre_snap = dog.step_v2(0.05, 0.0, 0.0, 0.0, 0, 0, 0.0, 0.0, 0.0, -1.6, 0.4, 0.0);
        }
        assert_ne!(pre_snap.wta_winner, 2, "Unlearned word must not drive Food WTA");

        // 2. Classical conditioning: say "맘마", then pair with food/treat within 5s window (3 trials)
        for _ in 0..3 {
            dog.hear_word(MAMMA_HASH, "맘마");
            dog.set_food_bowl(-1.6, 0.4, 1.0);
            for _ in 0..24 {
                dog.step_v2(0.05, 0.0, 0.0, 1.0, 0, 3, 0.0, 0.0, 0.0, -1.6, 0.4, 1.0);
            }
        }
        assert!(
            dog.vocab.iter().any(|e| e.hash == MAMMA_HASH && e.label == "맘마" && e.slot == 2 && e.strength > 0.25),
            "Expected '맘마' strongly bound to Food slot (2), got {:?}",
            dog.vocab
        );

        // 3. Comprehension test: EMPTY bowl (food_amount = 0.0), NO clicks/actions — word ALONE!
        dog.set_position(0.0, 0.0, 0.0);
        dog.set_food_bowl(-1.6, 0.4, 0.0);
        dog.hunger = 0.20;
        dog.sleep_pressure = 0.10;
        dog.is_sleeping = false;
        let post_hear = dog.hear_word(MAMMA_HASH, "맘마");
        assert_eq!(post_hear.matched_slot, Some(2), "Learned word should immediately match Food slot");

        let mut saw_food_wta = false;
        let mut min_dist_bowl = f64::MAX;
        for _ in 0..85 {
            let navigated_snap =
                dog.step_v2(0.05, 0.0, 0.0, 0.0, 0, 0, 0.0, 0.0, 0.0, -1.6, 0.4, 0.0);
            if navigated_snap.wta_winner == 2 {
                saw_food_wta = true;
            }
            let d = (navigated_snap.x - (-1.6)).hypot(navigated_snap.y - 0.4);
            if d < min_dist_bowl {
                min_dist_bowl = d;
            }
        }
        assert!(saw_food_wta, "Spoken '맘마' alone should win Food WTA slot");
        assert!(
            min_dist_bowl < 0.45,
            "Spoken '맘마' alone should steer pet to empty food bowl (min_dist={min_dist_bowl:.3}m)"
        );

        // 4. Vocal CPG emits learned word as utterance_hint when vocal_active & Food WTA wins
        dog.need_level = 0.92;
        dog.hear_word(MAMMA_HASH, "맘마");
        let mut vocal_snap = dog.step_v2(0.05, 0.0, 0.0, 0.0, 0, 0, 0.0, 0.0, 0.0, -1.6, 0.4, 0.0);
        for _ in 0..15 {
            vocal_snap = dog.step_v2(0.05, 0.0, 0.0, 0.0, 0, 0, 0.0, 0.0, 0.0, -1.6, 0.4, 0.0);
        }
        assert!(vocal_snap.vocal_active);
        assert_eq!(vocal_snap.utterance_hint, "맘마!");

        // 5. Persistence round-trip keeps vocab & w_kc_slot intact
        let saved = dog.export_state_json();
        let mut restored = FlyPetCore::from_state_json(&saved).expect("v2.5 restore failed");
        let restored_hear = restored.hear_word(MAMMA_HASH, "맘마");
        assert_eq!(restored_hear.matched_slot, Some(2));
        assert!(restored.vocab.iter().any(|e| e.label == "맘마" && e.slot == 2));

        // 6. Bird / avian rapid vocal mimicry (low theta_vocal echoes owner words quickly)
        let mut bird = FlyPetCore::new(PetParams::bird(), 602);
        bird.is_sleeping = false;
        bird.sleep_pressure = 0.10;
        bird.hear_word(ANNYEONG_HASH, "안녕");
        bird.hear_word(ANNYEONG_HASH, "안녕");
        let bird_snap = bird.step_action(0.05, 0.0, 0.0, 0.0, 0, 0);
        assert!(bird_snap.vocal_active);
        assert_eq!(bird_snap.utterance_hint, "안녕!");
    }

    #[test]
    fn test_v26_language_stages_and_episodic_memory() {
        let mut dog = FlyPetCore::new(PetParams::dog(), 707);
        dog.is_sleeping = false;
        dog.sleep_pressure = 0.10;

        // Stage 0 at adoption: 0 words, untouched MBON, empty episodic buffer
        let s0 = dog.step_action(0.05, 0.0, 0.0, 0.0, 0, 0);
        assert_eq!(s0.language_stage, 0);
        assert!(s0.language_maturity < 0.05);
        assert!(s0.recent_episodes.is_empty());

        // Bond with owner (shapes W_kc_mbon) + teach 1 word -> Stage 1 (2-word telegraphic)
        train_owner(&mut dog, 16.0);
        dog.hear_word(0x1001, "맘마");
        dog.set_food_bowl(-1.2, 0.3, 1.0);
        for _ in 0..30 {
            dog.step_v2(0.05, 0.0, 0.0, 1.0, 0, 3, 0.0, 0.0, 0.0, -1.2, 0.3, 1.0);
        }
        let s1 = dog.step_action(0.05, 0.0, 0.0, 0.0, 0, 0);
        assert!(
            s1.language_stage >= 1 && s1.language_maturity >= 0.22,
            "Expected Stage >= 1, got stage={} mat={}",
            s1.language_stage,
            s1.language_maturity
        );
        assert!(s1.recent_episodes.iter().any(|e| e == "단어 학습:맘마"));

        // Teach 5 more words across slots to reach Stage 2 -> Stage 3
        let words: &[(u32, &str, u8)] = &[
            (0x1002, "간식", 3),
            (0x1003, "공", 4),
            (0x1004, "이리와", 1),
            (0x1005, "산책", 8),
            (0x1006, "좋아", 2),
        ];
        for &(h, lbl, act) in words {
            for _ in 0..3 {
                dog.hear_word(h, lbl);
                for _ in 0..24 {
                    dog.step_action(0.05, 0.0, 0.0, 1.0, 0, act);
                }
            }
        }
        let s3 = dog.step_action(0.05, 0.0, 0.0, 0.0, 0, 0);
        assert_eq!(
            s3.language_stage, 3,
            "Expected Stage 3 at full vocabulary & MBON bond, got stage={} mat={}",
            s3.language_stage, s3.language_maturity
        );
        assert!(s3.language_maturity >= 0.75);

        // Trigger eating, startle, and reunion episodes + verify 8-item ring buffer cap
        dog.set_position(-1.2, 0.3, 0.0);
        dog.hunger = 0.85;
        dog.set_food_bowl(-1.2, 0.3, 1.0);
        dog.step_action(0.05, 0.0, 0.0, 0.0, 0, 0);
        dog.step_action(0.05, 0.0, 0.0, 1.0, 0, 5); // startle
        for _ in 0..110 {
            dog.step_action(0.05, 0.0, 0.0, 0.0, 0, 6); // owner absent > 5s
        }
        let reunion_snap = dog.step_action(0.05, 0.0, 0.0, 1.0, 0, 7);
        assert!(reunion_snap.recent_episodes.len() <= 8);
        assert!(reunion_snap.recent_episodes.iter().any(|e| e == "먹이 섭취"));
        assert!(reunion_snap.recent_episodes.iter().any(|e| e == "깜짝 놀람"));
        assert!(reunion_snap.recent_episodes.iter().any(|e| e == "주인 재회"));

        // Persistence round-trip preserves recent_episodes, language_stage & language_maturity
        let saved = dog.export_state_json();
        let mut restored = FlyPetCore::from_state_json(&saved).expect("v2.6 restore failed");
        let after = restored.step_action(0.05, 0.0, 0.0, 0.0, 0, 0);
        assert_eq!(after.language_stage, 3);
        assert_eq!(after.recent_episodes, reunion_snap.recent_episodes);
    }

    #[test]
    fn test_v27_multiword_kc_superposition_conflicts_and_actor_episodes() {
        let mut dog = FlyPetCore::new(PetParams::dog(), 708);
        dog.is_sleeping = false;
        dog.sleep_pressure = 0.10;
        train_owner(&mut dog, 10.0);

        // Teach "맘마" -> Food (slot 2)
        for _ in 0..3 {
            dog.hear_word(0x2001, "맘마");
            dog.set_food_bowl(-1.4, 0.3, 1.0);
            for _ in 0..24 {
                dog.step_v2(0.05, 0.0, 0.0, 1.0, 0, 3, 0.0, 0.0, 0.0, -1.4, 0.3, 1.0);
            }
        }

        // Multi-keyword phrase where learned word "맘마" is 2nd token ("우리 맘마 먹자")!
        let phrase = vec![
            (0x2099, "우리".to_string()),
            (0x2001, "맘마".to_string()),
            (0x2098, "먹자".to_string()),
        ];
        let res = dog.hear_phrase(&phrase);
        assert_eq!(res.matched_slot, Some(2));
        assert_eq!(res.label, "맘마");

        // Repeat affectionate style word -> imprinted into style_tokens
        dog.hear_word(0x2099, "우리");
        let styled_snap = dog.step_action(0.05, 0.0, 0.0, 0.0, 0, 0);
        assert!(styled_snap.style_tokens.iter().any(|s| s == "우리"));

        // Actor-tagged episodic memory ("이웃 A:깜짝 놀람")
        dog.set_actor_label("이웃 A");
        let startle_snap = dog.step_action(0.05, 0.0, 0.0, 1.0, 101, 5);
        assert!(
            startle_snap.recent_episodes.iter().any(|e| e == "이웃 A:깜짝 놀람"),
            "Expected actor-tagged episode, got {:?}",
            startle_snap.recent_episodes
        );

        // Drive conflict detection: sleepy + hungry simultaneously
        dog.sleep_pressure = 0.45; // >= 0.72 * 0.56 (0.403)
        dog.hunger = 0.75;
        dog.is_sleeping = false;
        let conflict_snap = dog.step_action(0.05, 0.0, 0.0, 0.0, 0, 0);
        assert_eq!(conflict_snap.drive_conflict, "sleepy_and_hungry");
        assert!(conflict_snap.curiosity > 0.0 && conflict_snap.curiosity <= 1.0);

        // Style tokens persist across export/import JSON round-trip
        let saved = dog.export_state_json();
        let mut restored = FlyPetCore::from_state_json(&saved).expect("v2.7 restore failed");
        let restored_snap = restored.step_action(0.05, 0.0, 0.0, 0.0, 0, 0);
        assert!(restored_snap.style_tokens.iter().any(|s| s == "우리"));
    }

    #[test]
    fn test_v30_bond_affection_transitions_recruitment_and_stage4() {
        let mut dog = FlyPetCore::new(PetParams::dog(), 808);
        dog.is_sleeping = false;
        dog.sleep_pressure = 0.12;
        let initial_bond = dog.bond_depth;

        // 1. Long-term bond naturally accumulates via positive interaction + close sleep + dialogue
        train_owner(&mut dog, 20.0);
        dog.hear_word(0x3001, "사랑해");
        let after_train_bond = dog.bond_depth;
        assert!(
            after_train_bond > initial_bond + 0.08,
            "Bond should accumulate with PAM & positive dialogue: {} -> {}",
            initial_bond,
            after_train_bond
        );
        // Sleeping right beside the owner also gently deepens bond_depth
        dog.set_position(0.25, 0.0, PI);
        dog.is_sleeping = true;
        dog.sleep_pressure = 0.65;
        for _ in 0..40 {
            dog.step_action(0.05, 0.0, 0.0, 0.0, 0, 0);
        }
        assert!(
            dog.bond_depth > after_train_bond + 0.003 && dog.bond_depth < after_train_bond + 0.015,
            "Close owner sleep should gently deepen bond at 1/5 rate: {} -> {}",
            after_train_bond,
            dog.bond_depth
        );

        // 2. Active affection emergence: belly_up (bond > 0.7 + close + ppl1 < 0.1), nudge & cuddle (calm idle)
        dog.bond_depth = 0.82;
        dog.set_position(0.25, 0.0, PI);
        dog.is_sleeping = false;
        dog.sleep_pressure = 0.15;
        dog.hunger = 0.20;
        let belly_snap = dog.step_action(0.05, 0.0, 0.0, 0.0, 0, 0);
        assert_eq!(belly_snap.affection_behavior, "belly_up");
        assert_eq!(belly_snap.owner_state, "calm");

        // Owner calm & idle at a distance -> nudge; close & sleeping -> cuddle
        dog.set_position(1.35, 0.0, PI);
        dog.owner_idle_timer = 3.0;
        let nudge_snap = dog.step_action(0.05, 0.0, 0.0, 0.0, 0, 0);
        assert_eq!(nudge_snap.affection_behavior, "nudge");

        dog.set_position(0.25, 0.0, PI);
        dog.is_sleeping = true;
        dog.sleep_pressure = 0.65;
        let cuddle_snap = dog.step_action(0.05, 0.0, 0.0, 0.0, 0, 0);
        assert_eq!(cuddle_snap.affection_behavior, "cuddle");

        // Owner away state detection
        dog.is_sleeping = false;
        dog.sleep_pressure = 0.12;
        let away_snap = dog.step_action(0.05, 0.0, 0.0, 0.0, 0, 6);
        assert_eq!(away_snap.owner_state, "away");
        assert_eq!(away_snap.affection_behavior, "none");

        // 3. Causal 6×6 sequence prediction: repeat CALL -> TREAT 3 times -> CALL anticipates Food (slot 2)
        let mut pred_dog = FlyPetCore::new(PetParams::dog(), 809);
        pred_dog.is_sleeping = false;
        pred_dog.sleep_pressure = 0.10;
        pred_dog.hunger = 0.25;
        pred_dog.set_food_bowl(-1.8, 0.4, 0.0);
        for _ in 0..3 {
            // CALL burst
            for _ in 0..6 {
                pred_dog.step_action(0.05, 0.0, 0.0, 1.0, 0, 1);
            }
            // Brief idle gap
            for _ in 0..6 {
                pred_dog.step_action(0.05, 0.0, 0.0, 0.0, 0, 0);
            }
            // TREAT burst
            for _ in 0..6 {
                pred_dog.step_action(0.05, 0.0, 0.0, 1.0, 0, 3);
            }
            // Gap long enough to reset between episodes (> 20s)
            for _ in 0..420 {
                pred_dog.step_action(0.05, 0.0, 0.0, 0.0, 0, 0);
                pred_dog.sleep_pressure = 0.10;
                pred_dog.is_sleeping = false;
                pred_dog.hunger = 0.25;
            }
        }
        // Now CALL once, then observe immediate anticipation toward Food slot (2)!
        for _ in 0..4 {
            pred_dog.step_action(0.05, 0.0, 0.0, 1.0, 0, 1);
        }
        let mut anticipated_food = false;
        let mut steered_food_wta = false;
        for _ in 0..25 {
            let s = pred_dog.step_action(0.05, 0.0, 0.0, 0.0, 0, 0);
            if s.anticipated_slot == Some(2) {
                anticipated_food = true;
            }
            if s.wta_winner == 2 {
                steered_food_wta = true;
            }
        }
        assert!(anticipated_food, "CALL -> TREAT pattern should predict anticipated_slot = Some(2)");
        assert!(steered_food_wta, "Anticipation should preemptively drive Food WTA slot");
        assert!(
            pred_dog.semantic_facts.iter().any(|f| f == "부르면_간식이_나옴"),
            "Expected distilled causal fact, got {:?}",
            pred_dog.semantic_facts
        );
        assert!(
            pred_dog.semantic_facts.iter().any(|f| f == "주인은_간식을_잘줌"),
            "Expected distilled frequency fact, got {:?}",
            pred_dog.semantic_facts
        );

        // 4. Two-stage instrumental recruitment: hunger > 0.65 & empty bowl with distant owner
        let mut rec_dog = FlyPetCore::new(PetParams::dog(), 810);
        train_owner(&mut rec_dog, 12.0);
        rec_dog.is_sleeping = false;
        rec_dog.sleep_pressure = 0.10;
        rec_dog.hunger = 0.85;
        rec_dog.set_food_bowl(-2.0, 0.0, 0.0);
        rec_dog.set_position(1.8, 0.0, PI); // Far from owner at (0, 0)
        let mut saw_phase0_nudge = false;
        let mut saw_phase1_lead_bowl = false;
        for _ in 0..140 {
            let s = rec_dog.step_v2(0.05, 0.0, 0.0, 0.0, 0, 0, 0.0, 0.0, 0.0, -2.0, 0.0, 0.0);
            assert!(s.recruitment_active, "Empty bowl + high hunger should trigger recruitment");
            if rec_dog.recruitment_phase == 0 && s.affection_behavior == "nudge" {
                saw_phase0_nudge = true;
            }
            if rec_dog.recruitment_phase == 1 && s.wta_winner == 2 {
                saw_phase1_lead_bowl = true;
            }
        }
        assert!(saw_phase0_nudge, "Recruitment Phase 0 should approach owner and nudge");
        assert!(saw_phase1_lead_bowl, "Recruitment Phase 1 should lead toward empty food bowl");

        // 5. Stage 4 language growth (bond > 0.65 & vocab >= 14 & episodes) + JSON persistence round-trip
        let vocab_words: &[(u32, &str, u8)] = &[
            (0x4001, "맘마", 3),
            (0x4002, "간식", 3),
            (0x4003, "물", 3),
            (0x4004, "밥", 3),
            (0x4005, "공", 4),
            (0x4006, "놀자", 4),
            (0x4007, "장난감", 4),
            (0x4008, "물어와", 4),
            (0x4009, "이리와", 1),
            (0x400A, "앉아", 1),
            (0x400B, "좋아", 2),
            (0x400C, "사랑해", 2),
            (0x400D, "산책", 8),
            (0x400E, "문", 8),
        ];
        pred_dog.bond_depth = 0.80;
        pred_dog.owner_valence_mem = 0.50;
        for &(h, lbl, act) in vocab_words {
            for _ in 0..2 {
                pred_dog.hear_word(h, lbl);
                for _ in 0..16 {
                    pred_dog.step_action(0.05, 0.0, 0.0, 1.0, 0, act);
                }
            }
        }
        let s4 = pred_dog.step_action(0.05, 0.0, 0.0, 0.0, 0, 0);
        assert_eq!(
            s4.language_stage, 4,
            "Expected Stage 4 with bond={} vocab={} ep={:?}",
            s4.bond_depth,
            s4.vocab.len(),
            s4.recent_episodes
        );
        assert!(s4.semantic_facts.iter().any(|f| f == "주인_곁이_가장_안전함"));

        let saved = pred_dog.export_state_json();
        let mut restored = FlyPetCore::from_state_json(&saved).expect("v3.0 restore failed");
        let after = restored.step_action(0.05, 0.0, 0.0, 0.0, 0, 0);
        assert!((after.bond_depth - s4.bond_depth).abs() < 0.02);
        assert_eq!(after.language_stage, 4);
        assert_eq!(after.semantic_facts, s4.semantic_facts);
        assert!(restored.predict_anticipated_event(0).is_some());
    }

    #[test]
    fn test_v40_sleep_dreams_skepticism_epigenetic_drift_and_peer_contagion() {
        // 1. Sleep Replay & Dreams: consolidates strong w_kc_slot & transitions (+5%), prunes noise, surfaces last_dream on wake
        let mut sleeper = FlyPetCore::new(PetParams::dog(), 901);
        sleeper.is_sleeping = false;
        sleeper.sleep_pressure = 0.10;
        sleeper.push_salient_episode("먹이 섭취".to_string(), 0.35);
        sleeper.push_salient_episode("주인:장난감 물어오기".to_string(), 1.35);
        sleeper.w_kc_slot[5][2] = 0.60; // Strong synapse -> should consolidate (+5%)
        sleeper.w_kc_slot[9][1] = 0.03; // Sub-threshold noise -> should prune
        sleeper.event_transitions[0][2] = 3.0; // Strong CALL -> TREAT -> consolidate (+5%)
        sleeper.event_transitions[0][4] = 0.25; // Weak noise transition -> prune

        // Enter sleep and let Sleep Replay fire (> 1.5s)
        sleeper.is_sleeping = true;
        sleeper.sleep_pressure = 0.68;
        let mut asleep_snap = sleeper.step_action(0.05, 0.0, 0.0, 0.0, 0, 0);
        for _ in 0..35 {
            asleep_snap = sleeper.step_action(0.05, 0.0, 0.0, 0.0, 0, 0);
        }
        assert!(asleep_snap.is_sleeping);
        assert_eq!(asleep_snap.last_dream, None, "Dream should surface on wake, not while asleep");
        assert!(sleeper.w_kc_slot[5][2] > 0.62, "Strong w_kc_slot should consolidate +5%: {}", sleeper.w_kc_slot[5][2]);
        assert!(sleeper.w_kc_slot[9][1] < 0.025, "Noise w_kc_slot should be pruned: {}", sleeper.w_kc_slot[9][1]);
        assert!(sleeper.event_transitions[0][2] > 3.10, "Strong transition should consolidate +5%");
        assert!(sleeper.event_transitions[0][4] < 0.22, "Noise transition should be pruned");

        // Wake up via call -> surfaces highest-salience dream!
        let woke = sleeper.step_action(0.05, 0.0, 0.0, 1.0, 0, 1);
        assert!(!woke.is_sleeping);
        assert_eq!(woke.last_dream.as_deref(), Some("주인:장난감 물어오기"));

        // 2. Prediction Error & Skepticism: broken 8s CALL -> TREAT promise raises skepticism > 0.5 & expectation_broken
        let mut skep = FlyPetCore::new(PetParams::dog(), 902);
        skep.is_sleeping = false;
        skep.sleep_pressure = 0.10;
        skep.hunger = 0.20;
        for _ in 0..3 {
            for _ in 0..6 {
                skep.step_action(0.05, 0.0, 0.0, 1.0, 0, 1); // CALL
            }
            for _ in 0..6 {
                skep.step_action(0.05, 0.0, 0.0, 0.0, 0, 0);
            }
            for _ in 0..6 {
                skep.step_action(0.05, 0.0, 0.0, 1.0, 0, 3); // TREAT
            }
            for _ in 0..420 {
                skep.sleep_pressure = 0.10;
                skep.is_sleeping = false;
                skep.hunger = 0.20;
                skep.step_action(0.05, 0.0, 0.0, 0.0, 0, 0);
            }
        }
        // Now break the promise: CALL, then wait 8.5s with NO TREAT!
        for _ in 0..4 {
            skep.step_action(0.05, 0.0, 0.0, 1.0, 0, 1);
        }
        let mut broken_snap = skep.step_action(0.05, 0.0, 0.0, 0.0, 0, 0);
        for _ in 0..175 {
            skep.sleep_pressure = 0.10;
            skep.is_sleeping = false;
            skep.hunger = 0.20;
            broken_snap = skep.step_action(0.05, 0.0, 0.0, 0.0, 0, 0);
        }
        assert!(
            broken_snap.skepticism > 0.50 && broken_snap.expectation_broken,
            "Broken expectation after 8s should raise skepticism > 0.5: skep={} err={}",
            broken_snap.skepticism,
            broken_snap.prediction_error
        );
        assert!(broken_snap.prediction_error > 0.20);

        // Fulfilling the next CALL -> TREAT triggers trust_boost & decays skepticism!
        let skep_before_confirm = skep.skepticism;
        for _ in 0..4 {
            skep.step_action(0.05, 0.0, 0.0, 1.0, 0, 1);
        }
        for _ in 0..4 {
            skep.step_action(0.05, 0.0, 0.0, 0.0, 0, 0);
        }
        skep.step_action(0.05, 0.0, 0.0, 1.0, 0, 3);
        assert!(skep.trust_boost > 0.30, "Fulfilled expectation should trigger trust_boost");
        assert!(
            skep.skepticism < skep_before_confirm - 0.20,
            "Fulfilled expectation should reduce skepticism: {} -> {}",
            skep_before_confirm,
            skep.skepticism
        );

        // 3. Epigenetic Knob Drift (±25% band) + JSON persistence
        let mut bonded = FlyPetCore::new(PetParams::cat(), 903);
        let init_u_dep = bonded.base_params.u_dep;
        let init_r_target = bonded.base_params.r_target;
        bonded.bond_depth = 0.92;
        for _ in 0..400 {
            bonded.sleep_pressure = 0.10;
            bonded.is_sleeping = false;
            bonded.step_action(0.05, 0.0, 0.0, 0.0, 0, 0);
        }
        assert!(bonded.params.u_dep < init_u_dep, "High bond should reduce u_dep");
        assert!(bonded.params.r_target < init_r_target, "High bond should shrink r_target");
        assert!(bonded.params.u_dep >= init_u_dep * 0.75 - 1e-6);
        assert!(bonded.params.r_target >= init_r_target * 0.75 - 1e-6);

        let mut startled = FlyPetCore::new(PetParams::dog(), 904);
        let init_sigma = startled.base_params.sigma_cx;
        let init_hunt = startled.base_params.g_hunt;
        for _ in 0..160 {
            startled.step_action(0.05, 0.0, 0.0, 1.0, 101, 5); // repeated startle
        }
        assert!(startled.params.sigma_cx > init_sigma, "Repeated startle should increase sigma_cx");
        assert!(startled.params.sigma_cx <= init_sigma * 1.25 + 1e-6);

        // LC10a hunting boosts g_hunt within +25%
        for _ in 0..120 {
            startled.step_v2(0.05, 0.0, 0.0, 0.0, 0, 0, 1.2, 0.0, 2.2, -2.0, 1.5, 0.0);
        }
        assert!(startled.params.g_hunt > init_hunt, "LC10a hunting should increase g_hunt");
        assert!(startled.params.g_hunt <= init_hunt * 1.25 + 1e-6);
        let drift_snap = startled.step_action(0.05, 0.0, 0.0, 0.0, 0, 0);
        assert!(drift_snap.personality_drift > 0.05);

        let saved = startled.export_state_json();
        let restored = FlyPetCore::from_state_json(&saved).expect("v4.0 restore failed");
        assert!(
            (restored.compute_personality_drift() - drift_snap.personality_drift).abs() < 0.02,
            "Personality drift should persist cleanly across JSON round-trip"
        );

        // 4. Pet-to-Pet Social Contagion (observe_peer within 1.2m transfers words at ~35% strength)
        const SNACK_HASH: u32 = 0x51A0_0001;
        let mut peer_b = FlyPetCore::new(PetParams::dog(), 905);
        peer_b.set_position(0.0, 0.0, 0.0);
        peer_b.is_sleeping = false;
        peer_b.sleep_pressure = 0.10;

        // Out of range (> 1.2m) -> ignored
        assert!(!peer_b.observe_peer(777, 2.2, 0.0, 2, SNACK_HASH, "간식"));
        assert!(peer_b.vocab.is_empty());

        // Within 1.2m of friendly peer -> builds positive peer_valence & transfers ("간식", slot=2)
        for _ in 0..4 {
            assert!(peer_b.observe_peer(777, 0.65, 0.10, 2, SNACK_HASH, "간식"));
        }
        let peer_snap = peer_b.step_action(0.05, 0.0, 0.0, 0.0, 0, 0);
        assert!(peer_snap.peer_bond > 0.05);
        let heard = peer_b.hear_word(SNACK_HASH, "간식");
        assert_eq!(
            heard.matched_slot,
            Some(2),
            "Peer-imitated word should match Food slot (2): scores={:?}",
            heard.slot_scores
        );

        // Hostile / negatively conditioned peer -> NO observational transfer!
        let mut peer_c = FlyPetCore::new(PetParams::dog(), 906);
        peer_c.set_position(0.0, 0.0, 0.0);
        for _ in 0..80 {
            peer_c.step_action(0.05, 0.0, 0.0, 1.0, 888, 5); // startle from peer 888
        }
        assert!(peer_c.probe_user_valence(888).0 < -0.15);
        assert!(!peer_c.observe_peer(888, 0.4, 0.0, 2, SNACK_HASH, "간식"));
        assert!(peer_c.vocab.is_empty(), "Must not imitate negatively valued peer");
    }

    #[test]
    fn test_v40_stage5_causal_graph_introspection_and_unlock() {
        let mut dog = FlyPetCore::new(PetParams::dog(), 955);
        dog.is_sleeping = false;
        dog.sleep_pressure = 0.10;

        // 1. Causal graph builds from transitions, actor startle & sleep consolidation; top-8 exposed & <= 32 cap
        dog.set_actor_label("이웃 A");
        dog.step_action(0.05, 0.0, 0.0, 1.0, 101, 5); // startle edge
        dog.set_actor_label("주인");
        for _ in 0..3 {
            for _ in 0..4 {
                dog.step_action(0.05, 0.0, 0.0, 1.0, 0, 1); // CALL
            }
            for _ in 0..4 {
                dog.step_action(0.05, 0.0, 0.0, 0.0, 0, 0);
            }
            for _ in 0..4 {
                dog.step_action(0.05, 0.0, 0.0, 1.0, 0, 3); // TREAT
            }
        }
        // Push > 32 synthetic edges to verify hard 32-edge cap & top-8 sort
        for k in 0..36u32 {
            dog.upsert_causal_edge(&format!("원인{k}"), &format!("결과{k}"), 0.2 + 0.02 * (k as f32), 0.3);
        }
        assert!(dog.causal_graph.len() <= 32);

        let snap_mid = dog.step_action(0.05, 0.0, 0.0, 0.0, 0, 0);
        assert_eq!(snap_mid.causal_edges.len(), 8);
        assert!(snap_mid.causal_edges[0].weight >= snap_mid.causal_edges[7].weight);
        assert!(snap_mid.causal_edges.iter().any(|e| e.cause == "부르기" && e.effect == "간식"));
        assert!(snap_mid.neuro_introspection.rpe.is_finite());
        assert!((0.0..=1.0).contains(&snap_mid.neuro_introspection.synaptic_fatigue));
        assert!(!snap_mid.neuro_introspection.dominant_drive.is_empty());

        // 2. Explicit unlock_stage5(true) immediately elevates language_stage to 5
        dog.unlock_stage5(true);
        let s5_toggle = dog.step_action(0.05, 0.0, 0.0, 0.0, 0, 0);
        assert_eq!(s5_toggle.language_stage, 5);
        dog.unlock_stage5(false);

        // 3. Organic Stage 5 unlock: bond_depth > 0.80 && vocab.len() >= 18 && personality_drift > 0.05
        let mut sage = FlyPetCore::new(PetParams::dog(), 956);
        sage.bond_depth = 0.88;
        sage.owner_valence_mem = 0.65;
        // Drift g_hunt & sigma_cx beyond 0.05
        for _ in 0..100 {
            sage.step_v2(0.05, 0.0, 0.0, 0.0, 0, 0, 1.2, 0.0, 2.2, -2.0, 1.5, 0.0);
        }
        let words18: &[(u32, &str, u8)] = &[
            (0x5001, "맘마", 3), (0x5002, "간식", 3), (0x5003, "물", 3), (0x5004, "밥", 3),
            (0x5005, "사료", 3), (0x5006, "공", 4), (0x5007, "놀자", 4), (0x5008, "장난감", 4),
            (0x5009, "물어와", 4), (0x500A, "던져", 4), (0x500B, "이리와", 1), (0x500C, "앉아", 1),
            (0x500D, "기다려", 1), (0x500E, "좋아", 2), (0x500F, "사랑해", 2), (0x5010, "착해", 2),
            (0x5011, "산책", 8), (0x5012, "문", 8),
        ];
        for &(h, lbl, act) in words18 {
            for _ in 0..2 {
                sage.hear_word(h, lbl);
                for _ in 0..16 {
                    sage.step_action(0.05, 0.0, 0.0, 1.0, 0, act);
                }
            }
        }
        sage.bond_depth = 0.88;
        let s5_org = sage.step_action(0.05, 0.0, 0.0, 0.0, 0, 0);
        assert!(s5_org.vocab.len() >= 18, "vocab len={}", s5_org.vocab.len());
        assert!(s5_org.personality_drift > 0.05, "drift={}", s5_org.personality_drift);
        assert_eq!(s5_org.language_stage, 5, "Organic Stage 5 unlock should trigger");
        assert!(s5_org.neuro_introspection.drift_summary != "초기 균형");

        // 4. Persistence round-trip preserves reinforced causal_graph, stage5_unlocked, and drift_summary
        let saved = sage.export_state_json();
        let mut restored = FlyPetCore::from_state_json(&saved).expect("stage5 restore failed");
        let after = restored.step_action(0.05, 0.0, 0.0, 0.0, 0, 0);
        assert_eq!(after.language_stage, 5);
        assert!(!after.causal_edges.is_empty());
        assert!((after.personality_drift - s5_org.personality_drift).abs() < 0.02);
    }

    #[test]
    fn test_v401_speech_wake_no_relapse_skeptic_affection_guard_and_slow_sleep_bond() {
        // 1. Unlearned speech wakes sleeping pet on frame 1 AND keeps it awake for >= 3s (no 0.55s relapse)
        let mut pet = FlyPetCore::new(PetParams::dog(), 4011);
        pet.set_position(0.2, 0.0, 0.0);
        pet.sleep_pressure = 0.62;
        let asleep = pet.step_action(0.05, 0.0, 0.0, 0.0, 0, 0);
        assert!(asleep.is_sleeping, "Pet should enter sleep at high sleep_pressure");

        pet.hear_phrase(&[(0x9911, "일어나".to_string())]);
        let woke = pet.step_action(0.05, 0.0, 0.0, 0.0, 0, 0);
        assert!(!woke.is_sleeping, "Unlearned chat must wake sleeping pet on frame 1");
        for frame in 2..=60 {
            let s = pet.step_action(0.05, 0.0, 0.0, 0.0, 0, 0);
            assert!(
                !s.is_sleeping,
                "Pet must not relapse back to sleep after speech wake (relapsed at frame {frame})"
            );
        }

        // 2. Skepticism > 0.45 suppresses belly_up, cuddle, and snuggle_purr
        let mut skep = FlyPetCore::new(PetParams::dog(), 4012);
        skep.set_position(0.2, 0.0, 0.0);
        skep.bond_depth = 0.90;
        skep.valence = 0.85;
        skep.owner_valence_mem = 0.85;
        skep.skepticism = 0.60;
        let s_skep = skep.step_action(0.05, 0.0, 0.0, 0.0, 0, 0);
        assert_ne!(s_skep.affection_behavior, "belly_up");
        assert_ne!(s_skep.affection_behavior, "cuddle");
        assert_ne!(s_skep.behavior_state, "snuggle_purr");

        // 3. 5 minutes of close idle/sleep does not saturate bond_depth to 1.000
        let mut sleeper = FlyPetCore::new(PetParams::dog(), 4013);
        sleeper.set_position(0.2, 0.0, 0.0);
        sleeper.valence = 0.2;
        sleeper.bond_depth = 0.10;
        for _ in 0..6000 {
            sleeper.step_action(0.05, 0.0, 0.0, 0.0, 0, 0);
        }
        assert!(
            sleeper.bond_depth < 0.85,
            "5 minutes of close sleep should not saturate bond_depth (got {})",
            sleeper.bond_depth
        );
    }

    #[test]
    fn test_v41_diploid_dominance_meiotic_crossover_and_linkage() {
        use crate::genetics::{
            breed, express_locus_int, DiploidGenome, L_BOND_GAIN, L_EAR_SCALE, L_PATTERN_AMP,
            L_SKEPTICISM_SENS, L_SLEEP_DRIVE, N_LOCI,
        };

        // 1. Exact integer Mendelian dominance weights h in [0..=256]
        assert_eq!(express_locus_int(200, 800, 0), 200);   // recessive
        assert_eq!(express_locus_int(200, 800, 128), 500); // exact co-dominance
        assert_eq!(express_locus_int(200, 800, 192), 650); // 75% partial dominance
        assert_eq!(express_locus_int(200, 800, 256), 800); // complete dominance
        assert_eq!(express_locus_int(800, 200, 256), 800); // symmetric w.r.t. paternal/maternal

        // 2. Meiotic 1-2 point crossover & tight linkage disequilibrium (L2-L9 and L1-L15)
        let het_parent = DiploidGenome {
            paternal: [900; N_LOCI],
            maternal: [100; N_LOCI],
            epigenetic_bias: [0; 8],
            assimilation_streak: [0; 8],
        };
        let mut linked_l2_l9_same = 0usize;
        let mut linked_l1_l15_same = 0usize;
        let mut unlinked_l2_l4_same = 0usize;
        let mut crossover_observed = 0usize;
        let mut mutation_count = 0usize;
        let trials = 600usize;
        for seed in 1..=(trials as u64) {
            let mut rng = crate::sim::FastRng::new(seed * 7919);
            let (gamete, _breaks, n_cross) = het_parent.produce_gamete(&mut rng);
            assert!(n_cross == 1 || n_cross == 2);
            let is_pat = |locus: usize| gamete[locus] > 500;
            if is_pat(L_SKEPTICISM_SENS) == is_pat(L_EAR_SCALE) {
                linked_l2_l9_same += 1;
            }
            if is_pat(L_BOND_GAIN) == is_pat(L_PATTERN_AMP) {
                linked_l1_l15_same += 1;
            }
            if is_pat(L_SKEPTICISM_SENS) == is_pat(L_SLEEP_DRIVE) {
                unlinked_l2_l4_same += 1;
            }
            let any_pat = (0..N_LOCI).any(&is_pat);
            let any_mat = (0..N_LOCI).any(|l| !is_pat(l));
            if any_pat && any_mat {
                crossover_observed += 1;
            }
            for &allele in &gamete {
                if allele != 900 && allele != 100 {
                    let delta = (allele - 900).abs().min((allele - 100).abs());
                    assert!((15..=40).contains(&delta), "Mutation magnitude out of [15..40]: {delta}");
                    mutation_count += 1;
                }
            }
        }
        assert!(crossover_observed > trials * 95 / 100, "Crossover must occur: {crossover_observed}/{trials}");
        assert!(
            linked_l2_l9_same > trials * 88 / 100,
            "L2-L9 should co-inherit tightly: {linked_l2_l9_same}/{trials}"
        );
        assert!(
            linked_l1_l15_same > trials * 88 / 100,
            "L1-L15 should co-inherit tightly: {linked_l1_l15_same}/{trials}"
        );
        assert!(
            unlinked_l2_l4_same < linked_l2_l9_same - 120,
            "Distant loci L2-L4 ({unlinked_l2_l4_same}) must recombine far more than linked L2-L9 ({linked_l2_l9_same})"
        );
        // Expected mutations: 600 * 16 * 0.03 = 288 (verify within realistic binomial band)
        assert!(
            (180..=420).contains(&mutation_count),
            "Expected ~3% mutation rate (~288), got {mutation_count}"
        );

        // 3. Direct breed() produces valid diploid child combining both parents
        let child = breed(&het_parent, &DiploidGenome::neutral(), 12345);
        assert!(child.paternal.iter().all(|&a| (0..=1000).contains(&a)));
        assert!(child.maternal.iter().all(|&a| (0..=1000).contains(&a)));
    }

    #[test]
    fn test_v41_pleiotropy_belyaev_epistasis_and_epigenetic_assimilation() {
        use crate::genetics::{
            breed_with_epigenetics, evaluate_phenotype, DiploidGenome, PedigreeInfo,
            ALBINO_MASK_THRESHOLD, L_BOND_GAIN, L_COAT_HUE, L_PATTERN_AMP, L_SKEPTICISM_SENS,
            L_VIGOR, PASTEL_DILUTE_THRESHOLD,
        };

        let p = PetParams::dog();
        let ped = PedigreeInfo::founder(1);

        // 1. Belyaev Pleiotropy: raising neural L2 (skepticism_sens) enlarges ear_scale & perks ear_droop!
        let base_g = DiploidGenome::neutral();
        let mut alert_g = DiploidGenome::neutral();
        alert_g.paternal[L_SKEPTICISM_SENS] = 950;
        alert_g.maternal[L_SKEPTICISM_SENS] = 950;
        let ph_base = evaluate_phenotype(&base_g, &p, 1, ped, None, 0.0);
        let ph_alert = evaluate_phenotype(&alert_g, &p, 1, ped, None, 0.0);
        assert!(
            ph_alert.morphology.ear_scale > ph_base.morphology.ear_scale + 0.20,
            "High L2 skepticism must enlarge ears via pleiotropy: {} vs {}",
            ph_alert.morphology.ear_scale,
            ph_base.morphology.ear_scale
        );
        assert!(
            ph_alert.morphology.ear_droop < ph_base.morphology.ear_droop - 0.18,
            "High L2 skepticism must perk ears (lower droop): {} vs {}",
            ph_alert.morphology.ear_droop,
            ph_base.morphology.ear_droop
        );

        // 2. Belyaev Pleiotropy: high L3 vigor yields sleeker body & faster stride_scale;
        //    high L1 bond_gain yields curlier tail, shorter baby muzzle & brighter blush/pattern!
        let mut vigor_g = DiploidGenome::neutral();
        vigor_g.paternal[L_VIGOR] = 950;
        vigor_g.maternal[L_VIGOR] = 950;
        let ph_vigor = evaluate_phenotype(&vigor_g, &p, 1, ped, None, 0.0);
        assert!(ph_vigor.morphology.chubbiness < ph_base.morphology.chubbiness - 0.18);
        assert!(ph_vigor.morphology.stride_scale > ph_base.morphology.stride_scale + 0.15);

        let mut docile_g = DiploidGenome::neutral();
        docile_g.paternal[L_BOND_GAIN] = 950;
        docile_g.maternal[L_BOND_GAIN] = 950;
        let ph_docile = evaluate_phenotype(&docile_g, &p, 1, ped, None, 0.0);
        assert!(ph_docile.morphology.tail_curl > ph_base.morphology.tail_curl + 0.18);
        assert!(ph_docile.morphology.muzzle_ratio < ph_base.morphology.muzzle_ratio - 0.15);
        assert!(ph_docile.morphology.pattern_amp > ph_base.morphology.pattern_amp + 0.15);

        // 3. Non-linear Epistasis: L14 albino threshold masks high L15 pattern_amp by ~85%!
        let mut high_pat = DiploidGenome::neutral();
        high_pat.paternal[L_PATTERN_AMP] = 920;
        high_pat.maternal[L_PATTERN_AMP] = 920;
        high_pat.paternal[L_COAT_HUE] = 500;
        high_pat.maternal[L_COAT_HUE] = 500;
        let ph_normal = evaluate_phenotype(&high_pat, &p, 1, ped, None, 0.0);
        assert_eq!(ph_normal.epistasis_mode, "normal");
        assert!(ph_normal.morphology.pattern_amp > 0.80);

        let mut albino = high_pat.clone();
        albino.paternal[L_COAT_HUE] = ALBINO_MASK_THRESHOLD + 40;
        albino.maternal[L_COAT_HUE] = ALBINO_MASK_THRESHOLD + 40;
        let ph_albino = evaluate_phenotype(&albino, &p, 1, ped, None, 0.0);
        assert_eq!(ph_albino.epistasis_mode, "albino_mask");
        assert!(
            ph_albino.morphology.pattern_amp < 0.22,
            "Albino epistasis must mask high L15 pattern_amp, got {}",
            ph_albino.morphology.pattern_amp
        );

        let mut dilute = high_pat.clone();
        dilute.paternal[L_COAT_HUE] = PASTEL_DILUTE_THRESHOLD - 30;
        dilute.maternal[L_COAT_HUE] = PASTEL_DILUTE_THRESHOLD - 30;
        let ph_dilute = evaluate_phenotype(&dilute, &p, 1, ped, None, 0.0);
        assert_eq!(ph_dilute.epistasis_mode, "pastel_dilute");
        assert!(ph_dilute.morphology.pattern_amp < ph_normal.morphology.pattern_amp * 0.65);

        // 4. Epigenetic methylation inheritance (30%), wash-out & Genetic Assimilation!
        let strong_bond_drift: [f32; 8] = [0.10, -0.15, 0.25, -0.20, 0.0, 0.0, 0.0, 0.0];
        let g1 = breed_with_epigenetics(
            &base_g,
            &strong_bond_drift,
            PedigreeInfo::founder(10),
            &base_g,
            &strong_bond_drift,
            PedigreeInfo::founder(20),
            4101,
        );
        assert!(
            g1.child_genome.epigenetic_bias[L_BOND_GAIN] >= 50,
            "30% of parental drift must methylate child L1 bond_gain (got {})",
            g1.child_genome.epigenetic_bias[L_BOND_GAIN]
        );
        // Without continued pressure, methylation washes out across next generation
        let g2_wash = breed_with_epigenetics(
            &g1.child_genome,
            &[0.0; 8],
            g1.child_pedigree,
            &g1.child_genome,
            &[0.0; 8],
            PedigreeInfo::founder(30),
            4102,
        );
        assert!(
            g2_wash.child_genome.epigenetic_bias[L_BOND_GAIN]
                < g1.child_genome.epigenetic_bias[L_BOND_GAIN],
            "Methylation must wash out when environmental pressure stops"
        );
        // With sustained pressure in Gen 2, Genetic Assimilation writes shift permanently into DNA!
        let g2_assim = breed_with_epigenetics(
            &g1.child_genome,
            &strong_bond_drift,
            g1.child_pedigree,
            &g1.child_genome,
            &strong_bond_drift,
            PedigreeInfo::founder(40),
            4103,
        );
        assert!(
            g2_assim.assimilated_loci.contains(&L_BOND_GAIN),
            "Sustained pressure over 2 generations must trigger Genetic Assimilation on L1"
        );
        let dna_mean = (g2_assim.child_genome.paternal[L_BOND_GAIN] as i32
            + g2_assim.child_genome.maternal[L_BOND_GAIN] as i32)
            / 2;
        assert!(
            dna_mean > 510,
            "Assimilated DNA alleles on L1 should rise above 500 baseline (got {dna_mean})"
        );
    }

    #[test]
    fn test_v41_primarchs_breeding_inbreeding_and_serde_backward_compat() {
        use crate::genetics::PhenotypeReport;

        // 1. All 4 Primarch founders produce distinct morphology & neural signatures
        let solar = FlyPetCore::spawn_primarch(0);
        let luna = FlyPetCore::spawn_primarch(1);
        let terra = FlyPetCore::spawn_primarch(2);
        let aether = FlyPetCore::spawn_primarch(3);

        let ph_s: PhenotypeReport = serde_json::from_str(&solar.get_phenotype_json()).unwrap();
        let ph_l: PhenotypeReport = serde_json::from_str(&luna.get_phenotype_json()).unwrap();
        let ph_t: PhenotypeReport = serde_json::from_str(&terra.get_phenotype_json()).unwrap();
        let ph_a: PhenotypeReport = serde_json::from_str(&aether.get_phenotype_json()).unwrap();

        assert_eq!(ph_s.primarch_name, "PRIMARCH_SOLAR");
        assert_eq!(ph_l.primarch_name, "PRIMARCH_LUNA");
        assert_eq!(ph_t.primarch_name, "PRIMARCH_TERRA");
        assert_eq!(ph_a.primarch_name, "PRIMARCH_AETHER");

        // Solar: high vigor/stride, perked ears (low droop)
        assert!(ph_s.neural.stride_scale > ph_t.neural.stride_scale + 0.20);
        assert!(ph_s.morphology.ear_droop < ph_t.morphology.ear_droop - 0.50);
        // Luna: plump & high belly_up bias
        assert!(ph_l.morphology.chubbiness > ph_s.morphology.chubbiness + 0.30);
        assert!(ph_l.neural.belly_up_bias > 0.08);
        // Terra: short tail, drooped ears, high sleep drive
        assert!(ph_t.morphology.tail_len < ph_a.morphology.tail_len - 0.50);
        assert!(ph_t.neural.sleep_drive > ph_s.neural.sleep_drive + 0.30);
        // Aether: highest curiosity & social mimicry, long elegant tail
        assert!(ph_a.neural.social_mimic > ph_t.neural.social_mimic + 0.35);
        assert!(ph_a.morphology.tail_len > 0.85);

        // 2. Outbred cross (Solar x Luna) via set_peer_genetics_json + breed_with_peer
        let mut solar_mut = solar.clone();
        solar_mut
            .set_peer_genetics_json(&luna.export_state_json())
            .expect("peer genetics cache failed");
        let child_json = solar_mut.breed_with_peer(9001);
        let child_val: serde_json::Value = serde_json::from_str(&child_json).unwrap();
        let outbred_f = child_val["inbreeding_coeff"].as_f64().unwrap() as f32;
        assert_eq!(child_val["generation"].as_u64(), Some(2));
        assert!(
            outbred_f < 0.25,
            "Outbred Solar x Luna should have low inbreeding_coeff (< 0.25), got {outbred_f}"
        );

        let child = FlyPetCore::from_state_json(&child_json).expect("child restore failed");
        assert_eq!(child.generation, 2);
        assert_eq!(child.pedigree.parent_lineages, [solar.lineage_id, luna.lineage_id]);

        // 3. Inbred backcross (Child x Parent Solar) must raise inbreeding_coeff >= 0.25 & warning!
        let mut child_mut = child.clone();
        child_mut.set_peer_genetics_from_core(&solar);
        let inbred_json = child_mut.breed_with_peer(9002);
        let inbred_val: serde_json::Value = serde_json::from_str(&inbred_json).unwrap();
        let inbred_f = inbred_val["inbreeding_coeff"].as_f64().unwrap() as f32;
        assert_eq!(inbred_val["generation"].as_u64(), Some(3));
        assert!(
            inbred_f >= 0.25,
            "Parent-offspring backcross must yield inbreeding_coeff >= 0.25, got {inbred_f}"
        );
        assert_eq!(inbred_val["inbreeding_warning"].as_bool(), Some(true));

        // 4. Legacy v1/v4.0 JSON backward compatibility via #[serde(default)]
        let legacy_pet = FlyPetCore::new(PetParams::cat(), 555);
        let legacy_json = legacy_pet.export_state_json();
        assert!(
            !legacy_json.contains("\"genome\""),
            "Default legacy pet export should omit genome to stay ~1.5 KB"
        );
        let restored_legacy =
            FlyPetCore::from_state_json(&legacy_json).expect("legacy restore failed");
        assert_eq!(restored_legacy.generation, 1);
        assert_eq!(restored_legacy.preset_name(), "cat");
        assert!(restored_legacy.primarch_id.is_some());
        assert_eq!(restored_legacy.genome.paternal.len(), 16);
    }

    #[test]
    fn test_satiety_hysteresis_and_empty_bowl_stop() {
        // 1. A moderately hungry pet eats from a full bowl until satiated, leaves leftover food,
        //    stops SEZ chewing, and walks away instead of looping at the bowl.
        let mut cat = FlyPetCore::new(PetParams::cat(), 4101);
        train_owner(&mut cat, 10.0);
        cat.set_position(-1.35, 0.6, 0.0);
        cat.is_sleeping = false;
        cat.sleep_pressure = 0.05;
        cat.hunger = 0.50;
        cat.set_food_bowl(-1.4, 0.6, 1.0);

        let mut ate_ticks = 0usize;
        let mut finished_at = None;
        for step in 0..160 {
            let s = cat.step_action(0.05, 0.5, 0.0, 0.0, 0, 0);
            if s.sez_active {
                ate_ticks += 1;
            } else if ate_ticks > 5 && finished_at.is_none() {
                finished_at = Some(step);
                break;
            }
        }
        assert!(ate_ticks > 20, "Hungry pet should eat a full meal ({ate_ticks} ticks)");
        assert!(finished_at.is_some(), "Pet should finish eating once satiated");
        assert!(cat.hunger <= 0.06, "Hunger should settle at satiety floor: {}", cat.hunger);
        assert!(
            cat.food_amount > 0.35,
            "Leftover kibble should remain in full bowl: {}",
            cat.food_amount
        );

        // Stay satiated for 12 full seconds (240 ticks) even with leftover kibble in the bowl!
        let mut reentered_sez = 0usize;
        let mut last_snap = cat.step_action(0.05, 0.5, 0.0, 0.0, 0, 0);
        for _ in 0..240 {
            cat.sleep_pressure = 0.05;
            cat.is_sleeping = false;
            last_snap = cat.step_action(0.05, 0.5, 0.0, 0.0, 0, 0);
            if last_snap.sez_active {
                reentered_sez += 1;
            }
        }
        assert_eq!(
            reentered_sez, 0,
            "Satiated pet must NOT resume eating leftover kibble while full"
        );
        assert_ne!(
            last_snap.wta_winner, 2,
            "Satiated pet should release Food WTA slot and move away from bowl"
        );

        // 2. Emptying the bowl mid-meal immediately halts SEZ chewing.
        let mut dog = FlyPetCore::new(PetParams::dog(), 4102);
        dog.set_position(-1.4, 0.6, 0.0);
        dog.is_sleeping = false;
        dog.sleep_pressure = 0.05;
        dog.hunger = 0.80;
        dog.set_food_bowl(-1.4, 0.6, 1.0);
        let eating = dog.step_action(0.05, 0.5, 0.0, 0.0, 0, 0);
        assert!(eating.sez_active, "Hungry dog at full bowl should eat");

        dog.set_food_bowl(-1.4, 0.6, 0.0);
        assert!(!dog.sez_active, "Emptying bowl must immediately clear sez_active");
        let after_empty = dog.step_action(0.05, 0.5, 0.0, 0.0, 0, 0);
        assert!(!after_empty.sez_active);
        assert!(after_empty.food_amount <= 0.001);
    }

    #[test]
    fn test_v42_orthogonal_channels_trace_decay_clicker_babbling_and_sleep_habits() {
        use crate::sim::{
            HEAD_FOCUS, HEAD_NOD, HEAD_SHAKE_BODY, HEAD_TILT, HEAD_VOCAL_CHIRP, LOCO_BACKSTEP,
            LOCO_DASH_FWD, LOCO_HOP, LOCO_IDLE, LOCO_SIDE_SHUFFLE, LOCO_SPIN_CCW, LOCO_SPIN_CW,
            MAX_MOTOR_HABITS, MOTOR_TRACE_SLOTS, POSTURE_BELLY_UP, POSTURE_CROUCH, POSTURE_NEUTRAL,
            POSTURE_SIT, POSTURE_STAND_TALL, POSTURE_STRETCH,
        };

        // 1. Genetic ch_style_amp differentiates Solar (high vigor) vs Terra (high sleep_drive)
        let mut solar = FlyPetCore::spawn_primarch(0);
        let mut terra = FlyPetCore::spawn_primarch(2);
        let snap_s = solar.step_action(0.05, 0.0, 0.0, 0.0, 0, 0);
        let snap_t = terra.step_action(0.05, 0.0, 0.0, 0.0, 0, 0);
        assert!(
            snap_s.ch_style_amp > snap_t.ch_style_amp + 0.15,
            "Solar ch_style_amp ({}) should exceed Terra ({})",
            snap_s.ch_style_amp,
            snap_t.ch_style_amp
        );

        // 2. 2.5s (2500ms) 8-slot integer Eligibility Trace time-decay monotonicity & expiry
        let mut pet = FlyPetCore::new(PetParams::dog(), 4201);
        let ctx: u32 = 0x0100_ABCD;
        pet.sim_time_ms = 0;
        pet.record_motor_trace(ctx, LOCO_BACKSTEP, POSTURE_CROUCH, HEAD_FOCUS); // age 2900ms -> expired!
        pet.sim_time_ms = 1200;
        pet.record_motor_trace(ctx, LOCO_HOP, POSTURE_SIT, HEAD_NOD); // age 1700ms
        pet.sim_time_ms = 2400;
        pet.record_motor_trace(ctx, LOCO_SIDE_SHUFFLE, POSTURE_NEUTRAL, HEAD_TILT); // age 500ms
        pet.sim_time_ms = 2900;
        pet.record_motor_trace(ctx, LOCO_SPIN_CW, POSTURE_STAND_TALL, HEAD_VOCAL_CHIRP); // age 0ms

        let rew = pet.clicker_reward();
        assert_eq!(rew.affected, 3, "Only 3 events within 2500ms window should receive credit");
        assert!(rew.pam >= 0.45, "clicker_reward must release PAM dopamine");

        let w_expired = pet.motor_synapse_weight(ctx, LOCO_BACKSTEP, POSTURE_CROUCH, HEAD_FOCUS);
        let w_old = pet.motor_synapse_weight(ctx, LOCO_HOP, POSTURE_SIT, HEAD_NOD);
        let w_mid = pet.motor_synapse_weight(ctx, LOCO_SIDE_SHUFFLE, POSTURE_NEUTRAL, HEAD_TILT);
        let w_fresh = pet.motor_synapse_weight(ctx, LOCO_SPIN_CW, POSTURE_STAND_TALL, HEAD_VOCAL_CHIRP);
        assert_eq!(w_expired, 0, "Event older than 2500ms must receive 0 credit");
        assert!(w_old > 0, "1700ms event should get positive credit: {w_old}");
        assert!(
            w_fresh > w_mid && w_mid > w_old,
            "Strict integer time-decay required: fresh({w_fresh}) > mid({w_mid}) > old({w_old})"
        );

        // Ring buffer 8-slot wrap-around safety (12 inserts into 8 slots)
        for i in 0..12u32 {
            pet.sim_time_ms = 3000 + i * 50;
            pet.record_motor_trace(ctx, (i % 7) as u8, (i % 6) as u8, (i % 6) as u8);
        }
        assert_eq!(pet.motor_trace.len(), MOTOR_TRACE_SLOTS);
        assert!(pet.motor_trace.iter().all(|s| s.valid));

        // 3. clicker_correct() suppresses weight & releases mild PPL1 WITHOUT skepticism spike!
        let mut corr_pet = FlyPetCore::new(PetParams::dog(), 4202);
        corr_pet.sim_time_ms = 1000;
        corr_pet.record_motor_trace(ctx, LOCO_DASH_FWD, POSTURE_CROUCH, HEAD_SHAKE_BODY);
        let mut last_corr = corr_pet.clicker_correct();
        for _ in 0..14 {
            last_corr = corr_pet.clicker_correct();
        }
        let w_suppressed =
            corr_pet.motor_synapse_weight(ctx, LOCO_DASH_FWD, POSTURE_CROUCH, HEAD_SHAKE_BODY);
        assert!(w_suppressed < -200, "Suppressed combo should go negative: {w_suppressed}");
        assert!(last_corr.ppl1 >= 0.18, "clicker_correct must release mild PPL1");
        assert!(
            last_corr.skepticism <= 0.35,
            "Repeated clicker_correct must NOT spike skepticism: {}",
            last_corr.skepticism
        );
        let after_corr = corr_pet.step_action(0.05, 0.0, 0.0, 0.0, 0, 0);
        assert!(
            !after_corr.expectation_broken,
            "clicker_correct must not trigger expectation_broken"
        );

        // 4. Motor babbling + learned habit exploitation under spoken word cue
        let mut learner = FlyPetCore::spawn_primarch(3); // Aether: high curiosity
        learner.is_sleeping = false;
        learner.sleep_pressure = 0.05;
        let word_hash: u32 = 0x0042_7788;
        let word_ctx: u32 = (word_hash & 0x00FF_FFFF) | 0x0100_0000;
        // Strongly reward (SpinCw, StandTall, HeadTilt) and suppress (Backstep, Crouch, ShakeBody)
        for rep in 0..4 {
            learner.sim_time_ms = 5000 + rep * 20;
            learner.record_motor_trace(word_ctx, LOCO_SPIN_CW, POSTURE_STAND_TALL, HEAD_TILT);
            learner.clicker_reward();
        }
        learner.sim_time_ms = 9000; // let previous trace expire (>2500ms)
        learner.record_motor_trace(word_ctx, LOCO_BACKSTEP, POSTURE_CROUCH, HEAD_SHAKE_BODY);
        learner.clicker_correct();
        learner.clicker_correct();

        let mut rewarded_hits = 0usize;
        let mut suppressed_hits = 0usize;
        let mut saw_progress = false;
        for _ in 0..32 {
            learner.hear_word(word_hash, "돌아");
            let s1 = learner.step_action(0.05, 0.0, 0.0, 0.0, 0, 0);
            if s1.motor_progress > 0.0 {
                saw_progress = true;
            }
            if s1.ch_locomotion == LOCO_SPIN_CW
                && s1.ch_posture == POSTURE_STAND_TALL
                && s1.ch_head_vocal == HEAD_TILT
            {
                rewarded_hits += 1;
            }
            if s1.ch_locomotion == LOCO_BACKSTEP
                && s1.ch_posture == POSTURE_CROUCH
                && s1.ch_head_vocal == HEAD_SHAKE_BODY
            {
                suppressed_hits += 1;
            }
            // Let the bout finish cleanly
            for _ in 0..45 {
                learner.sleep_pressure = 0.05;
                learner.is_sleeping = false;
                learner.step_action(0.05, 0.0, 0.0, 0.0, 0, 0);
            }
        }
        assert!(saw_progress, "Active 4-channel bout must advance motor_progress > 0");
        assert!(
            rewarded_hits >= 14,
            "Rewarded combo should dominate verbal cue selection: {rewarded_hits}/32"
        );
        assert_eq!(
            suppressed_hits, 0,
            "Suppressed combo should be avoided during babbling/exploitation"
        );

        // 5. Sleep Replay consolidates top-4 habits + #[serde(default)] persistence round-trip
        let mut sleeper = FlyPetCore::new(PetParams::cat(), 4205);
        let combos = [
            (LOCO_HOP, POSTURE_SIT, HEAD_TILT, 3),
            (LOCO_SPIN_CW, POSTURE_STAND_TALL, HEAD_VOCAL_CHIRP, 4),
            (LOCO_SPIN_CCW, POSTURE_STRETCH, HEAD_NOD, 2),
            (LOCO_SIDE_SHUFFLE, POSTURE_NEUTRAL, HEAD_SHAKE_BODY, 5),
            (LOCO_DASH_FWD, POSTURE_CROUCH, HEAD_FOCUS, 1),
            (LOCO_IDLE, POSTURE_BELLY_UP, HEAD_TILT, 2),
        ];
        for (idx, &(l, p, h, reps)) in combos.iter().enumerate() {
            sleeper.sim_time_ms = ((idx + 1) as u32) * 4000; // isolate each combo outside prior 2.5s window
            sleeper.record_motor_trace(ctx, l, p, h);
            for _ in 0..reps {
                sleeper.clicker_reward();
            }
        }
        sleeper.run_sleep_replay();
        assert_eq!(
            sleeper.motor_habits.len(),
            MAX_MOTOR_HABITS,
            "Sleep Replay must consolidate exactly top-4 habits"
        );
        assert!(sleeper.motor_habits.iter().all(|h| h.consolidated));
        assert!(
            sleeper.motor_habits[0].weight >= sleeper.motor_habits[1].weight
                && sleeper.motor_habits[1].weight >= sleeper.motor_habits[2].weight
                && sleeper.motor_habits[2].weight >= sleeper.motor_habits[3].weight,
            "Consolidated habits must be ordered by descending weight"
        );
        assert_eq!(sleeper.motor_habits[0].locomotion, LOCO_SIDE_SHUFFLE);

        // Round-trip persistence
        let saved = sleeper.export_state_json();
        let restored = FlyPetCore::from_state_json(&saved).expect("v4.2 state restore failed");
        assert_eq!(restored.motor_habits.len(), MAX_MOTOR_HABITS);
        assert_eq!(restored.motor_habits[0].locomotion, LOCO_SIDE_SHUFFLE);
        assert_eq!(restored.motor_habits[0].weight, sleeper.motor_habits[0].weight);

        // Legacy v1..v4.1 JSON without "mh"/"ms" deserializes cleanly via #[serde(default)]
        let mut legacy_val: serde_json::Value = serde_json::from_str(&saved).unwrap();
        let obj = legacy_val.as_object_mut().unwrap();
        obj.remove("mh");
        obj.remove("ms");
        let legacy_restored =
            FlyPetCore::from_state_json(&legacy_val.to_string()).expect("legacy v4.1 compat failed");
        assert!(legacy_restored.motor_habits.is_empty());
        assert!(legacy_restored.motor_synapses.is_empty());
    }

    #[test]
    fn test_distilled_colloquial_pet_cortex_boot_speech_and_owner_style() {
        let start = std::time::Instant::now();
        let mut dog = FlyPetCore::new(PetParams::dog(), 8081);
        let kernel = dog.ensure_pet_cortex();
        let boot_ms = start.elapsed().as_millis();
        assert!(kernel.colloquial_base, "flypet-wasm must boot from distilled colloquial brain");
        assert!(kernel.verify_ch24(), "distilled colloquial pet cortex must be Ch24 STABLE");
        assert!(
            kernel.cortex.lang.vocab_size() >= 300,
            "distilled colloquial brain should carry rich KO/EN vocab"
        );
        assert!(
            boot_ms < 500,
            "cold boot from embedded distilled colloquial snapshot took {boot_ms} ms"
        );

        // Autonomous 3D island affordance speech (ball & water) emerges purely from colloquial base
        let ball_dec = dog
            .step_pet_env_json(
                r#"{"ball_dist":0.35,"ball_speed":2.8,"ball_interaction":true,"allow_speak":true}"#,
            )
            .expect("ball env step");
        assert!(ball_dec.all_ch24_stable);
        assert!(
            ball_dec.broca_utterance.as_deref().is_some_and(|s| !s.trim().is_empty()),
            "ball play must emit colloquial Broca speech: {ball_dec:?}"
        );

        // Conversational KO & EN talk + real-time OwnerStyleProfile accumulation
        let ko_out = dog.cortex_talk("오늘 기분이 어때?");
        assert!(ko_out.all_ch24_stable && !ko_out.utterance.trim().is_empty());
        let en_out = dog.cortex_talk("Let's go for a walk together");
        assert!(en_out.all_ch24_stable && !en_out.utterance.trim().is_empty());

        for line in [
            "우리 같이 공놀이 해요",
            "물놀이 정말 좋아요",
            "산책 같이 가요",
            "기분이 너무 좋아요",
        ] {
            let r = dog.cortex_talk(line);
            assert!(r.all_ch24_stable && !r.utterance.trim().is_empty());
        }
        let exported = dog.export_cortex_json();
        assert!(exported.contains("\"colloquial_base\":true"));
        assert!(exported.contains("\"owner_turns_seen\""));

        let mut dog2 = FlyPetCore::new(PetParams::dog(), 8082);
        dog2.import_cortex_json(&exported).expect("reimport cortex json");
        assert!(dog2.ensure_pet_cortex().verify_ch24());
    }
}
