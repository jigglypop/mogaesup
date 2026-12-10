/* @ts-self-types="./flypet_wasm.d.ts" */

/**
 * Real FlyWire v783 352-neuron connectome pet runtime exposed to JS/TypeScript via `wasm-bindgen`.
 */
export class FlyPet {
    static __wrap(ptr) {
        const obj = Object.create(FlyPet.prototype);
        obj.__wbg_ptr = ptr;
        FlyPetFinalization.register(obj, obj.__wbg_ptr, obj);
        return obj;
    }
    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        FlyPetFinalization.unregister(this);
        return ptr;
    }
    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_flypet_free(ptr, 0);
    }
    /**
     * v5.2 Apply an offline/online Luna curriculum JSON (`topic_filter`: `""` for all, or e.g. `"ball_play"`).
     * @param {string} curriculum_json
     * @param {string} topic_filter
     * @returns {any}
     */
    apply_luna_curriculum(curriculum_json, topic_filter) {
        let ptr0, len0, ptr1, len1;
        try {
            ptr0 = passStringToWasm0(curriculum_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
            len0 = WASM_VECTOR_LEN;
            ptr1 = passStringToWasm0(topic_filter, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
            len1 = WASM_VECTOR_LEN;
        } catch (e) {
            if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 1, 1); }
            if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 1, 1); }
            throw e;
        }
        const ret = wasm.flypet_apply_luna_curriculum(this.__wbg_ptr, ptr0, len0, ptr1, len1);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * v5.2 External AI Teacher (Luna) single recast/lesson ingestion (`emotion_code`/`action_code`: `-1` for none).
     * Feeds teacher recast + `PPL1`/`PAM` strictly into Broca & Primarch synapses; the dog speaks itself.
     * @param {string} cue
     * @param {string} teacher_sentence
     * @param {number} emotion_code
     * @param {number} action_code
     * @param {number} pam_reward_q8
     * @returns {any}
     */
    apply_luna_lesson(cue, teacher_sentence, emotion_code, action_code, pam_reward_q8) {
        const val3 = +emotion_code;
        const val4 = +action_code;
        const val5 = +pam_reward_q8;
        let ptr0, len0, ptr1, len1;
        try {
            ptr0 = passStringToWasm0(cue, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
            len0 = WASM_VECTOR_LEN;
            ptr1 = passStringToWasm0(teacher_sentence, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
            len1 = WASM_VECTOR_LEN;
        } catch (e) {
            if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 1, 1); }
            if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 1, 1); }
            throw e;
        }
        const ret = wasm.flypet_apply_luna_lesson(this.__wbg_ptr, ptr0, len0, ptr1, len1, val3, val4, val5);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * v4.1 Apply a Primarch founder genotype (`0..=3`) to this pet while keeping its species archetype.
     * @param {number} preset_id
     */
    apply_primarch(preset_id) {
        wasm.flypet_apply_primarch(this.__wbg_ptr, preset_id);
    }
    /**
     * v4.1 Breed `self` directly with another live `FlyPet` instance and return the child's state JSON.
     * @param {FlyPet} peer
     * @param {bigint} seed
     * @returns {string}
     */
    breed_with(peer, seed) {
        let deferred1_0;
        let deferred1_1;
        try {
            _assertClass(peer, FlyPet);
            const ret = wasm.flypet_breed_with(this.__wbg_ptr, peer.__wbg_ptr, seed);
            deferred1_0 = ret[0];
            deferred1_1 = ret[1];
            return getStringFromWasm0(ret[0], ret[1]);
        } finally {
            wasm.__wbindgen_free(deferred1_0, deferred1_1, 1);
        }
    }
    /**
     * v4.1 Breed `self` with its cached nearby peer and return the child's full state JSON
     * (including `genome`, `generation`, `lineage_id`, `parent_lineages`, and `inbreeding_coeff`).
     * @param {bigint} seed
     * @returns {string}
     */
    breed_with_peer(seed) {
        let deferred1_0;
        let deferred1_1;
        try {
            const ret = wasm.flypet_breed_with_peer(this.__wbg_ptr, seed);
            deferred1_0 = ret[0];
            deferred1_1 = ret[1];
            return getStringFromWasm0(ret[0], ret[1]);
        } finally {
            wasm.__wbindgen_free(deferred1_0, deferred1_1, 1);
        }
    }
    /**
     * v4.2 Universal clicker gentle correction: releases mild PPL1 and suppresses recent
     * 4-channel combinations inside the 2.5s trace without spiking skepticism.
     * @returns {any}
     */
    clicker_correct() {
        const ret = wasm.flypet_clicker_correct(this.__wbg_ptr);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * v4.2 Universal clicker positive reinforcement: releases PAM dopamine and reinforces
     * recent 4-channel motor combinations inside the 2.5s eligibility trace ring buffer.
     * @returns {any}
     */
    clicker_reward() {
        const ret = wasm.flypet_clicker_reward(this.__wbg_ptr);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Static FlyWire v783 connectome & Ch24 stability metadata JSON.
     * @returns {string}
     */
    static connectome_info_json() {
        let deferred1_0;
        let deferred1_1;
        try {
            const ret = wasm.flypet_connectome_info_json();
            deferred1_0 = ret[0];
            deferred1_1 = ret[1];
            return getStringFromWasm0(ret[0], ret[1]);
        } finally {
            wasm.__wbindgen_free(deferred1_0, deferred1_1, 1);
        }
    }
    /**
     * v5.0 Conversational closed loop (`GearCortex::talk`) emitting emergent Broca Korean
     * speech with Dual-Reward self-listening and automatic 1x Self-Repair.
     * @param {string} user_input
     * @returns {any}
     */
    cortex_talk(user_input) {
        const ptr0 = passStringToWasm0(user_input, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.flypet_cortex_talk(this.__wbg_ptr, ptr0, len0);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * v5.3 Unbounded multi-sentence contextual Q&A discourse across the 200 MB segregated brain
     * (natural EOS when Upper Broca intent energy drains, protected against loops via Local GABA).
     * @param {string} user_input
     * @param {string} speaker
     * @returns {any}
     */
    cortex_talk_discourse(user_input, speaker) {
        let ptr0, len0, ptr1, len1;
        try {
            ptr0 = passStringToWasm0(user_input, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
            len0 = WASM_VECTOR_LEN;
            ptr1 = passStringToWasm0(speaker, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
            len1 = WASM_VECTOR_LEN;
        } catch (e) {
            if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 1, 1); }
            if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 1, 1); }
            throw e;
        }
        const ret = wasm.flypet_cortex_talk_discourse(this.__wbg_ptr, ptr0, len0, ptr1, len1);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Configure this individual dog's ~2.5 MB sparse cortical-hippocampal `u64` brain
     * (`1.50 MiB` CA3 + `512 KiB` Lower Broca + `256 KiB` Upper Broca + `~216 KiB` states/bridges)
     * paired with the shared `9.64 MB` Read-Only `Arc<PrimarchSpine>` and return the live memory report.
     * @returns {any}
     */
    enable_sparse_2_5mb_brain() {
        const ret = wasm.flypet_enable_sparse_2_5mb_brain(this.__wbg_ptr);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * v5.0 Export embedded `gear-cortex` v0.7 pet brain JSON separately from ~1.5 KB connectome JSON.
     * @returns {string}
     */
    export_cortex_json() {
        let deferred1_0;
        let deferred1_1;
        try {
            const ret = wasm.flypet_export_cortex_json(this.__wbg_ptr);
            deferred1_0 = ret[0];
            deferred1_1 = ret[1];
            return getStringFromWasm0(ret[0], ret[1]);
        } finally {
            wasm.__wbindgen_free(deferred1_0, deferred1_1, 1);
        }
    }
    /**
     * Export compact ~1.5 KB JSON state (personalized KC->MBON weights + kinematics + params).
     * @returns {string}
     */
    export_state_json() {
        let deferred1_0;
        let deferred1_1;
        try {
            const ret = wasm.flypet_export_state_json(this.__wbg_ptr);
            deferred1_0 = ret[0];
            deferred1_1 = ret[1];
            return getStringFromWasm0(ret[0], ret[1]);
        } finally {
            wasm.__wbindgen_free(deferred1_0, deferred1_1, 1);
        }
    }
    /**
     * Restore a pet brain directly from a previously exported ~1.5 KB JSON state string.
     * @param {string} state_json
     * @returns {FlyPet}
     */
    static from_state_json(state_json) {
        const ptr0 = passStringToWasm0(state_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.flypet_from_state_json(ptr0, len0);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return FlyPet.__wrap(ret[0]);
    }
    /**
     * v5.3 Read live 5-zone memory & `u64` synapse capacity/active telemetry report.
     * @returns {any}
     */
    get_brain_memory_report() {
        const ret = wasm.flypet_get_brain_memory_report(this.__wbg_ptr);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * v5.0 Read compact live cognitive summary (active action, drives, peer bonding, Broca/CA3).
     * @returns {any}
     */
    get_pet_cortex_summary() {
        const ret = wasm.flypet_get_pet_cortex_summary(this.__wbg_ptr);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * v4.1 Return JSON string describing neural knobs, 3D morphology, epistasis, generation & lineage.
     * @returns {string}
     */
    get_phenotype_json() {
        let deferred1_0;
        let deferred1_1;
        try {
            const ret = wasm.flypet_get_phenotype_json(this.__wbg_ptr);
            deferred1_0 = ret[0];
            deferred1_1 = ret[1];
            return getStringFromWasm0(ret[0], ret[1]);
        } finally {
            wasm.__wbindgen_free(deferred1_0, deferred1_1, 1);
        }
    }
    /**
     * v5.1 Read live `Primarch` `u64` bitfield core stats (neurons, edges, RAM, spikes, EPG phase).
     * @returns {any}
     */
    get_primarch_stats() {
        const ret = wasm.flypet_get_primarch_stats(this.__wbg_ptr);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * v5.2 Dog-to-Dog auditory & linguistic port (`hear_peer_utterance`):
     * imitates novel peer phrases or replies contextually via Broca synapses with cooldown/habituation.
     * @param {number} peer_id_hash
     * @param {string} peer_utterance
     * @param {number} peer_emotion_code
     * @returns {any}
     */
    hear_peer_utterance(peer_id_hash, peer_utterance, peer_emotion_code) {
        const val2 = +peer_id_hash;
        const val3 = +peer_emotion_code;
        const ptr0 = passStringToWasm0(peer_utterance, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.flypet_hear_peer_utterance(this.__wbg_ptr, val2, ptr0, len0, val3);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * v2.7 multi-keyword KC superposition (up to 3 `{ hash, label }` tokens JSON array).
     * @param {string} tokens_json
     * @returns {any}
     */
    hear_phrase(tokens_json) {
        const ptr0 = passStringToWasm0(tokens_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.flypet_hear_phrase(this.__wbg_ptr, ptr0, len0);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * v2.5 pure-connectome word input: projects `word_hash` into PN(24)->KC(160, 7.5%),
     * maintains a 5s eligibility trace for PAM classical conditioning, and immediately drives
     * the matched WTA slot if already learned.
     * @param {number} word_hash
     * @param {string} raw_label
     * @returns {any}
     */
    hear_word(word_hash, raw_label) {
        const val2 = +word_hash;
        const ptr0 = passStringToWasm0(raw_label, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.flypet_hear_word(this.__wbg_ptr, val2, ptr0, len0);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * v5.0 Restore embedded `gear-cortex` v0.7 pet brain JSON with strict Ch24 clamping.
     * @param {string} json
     */
    import_cortex_json(json) {
        const ptr0 = passStringToWasm0(json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.flypet_import_cortex_json(this.__wbg_ptr, ptr0, len0);
        if (ret[1]) {
            throw takeFromExternrefTable0(ret[0]);
        }
    }
    /**
     * Restore personalized state from JSON previously exported via `export_state_json()`.
     * @param {string} json
     */
    import_state_json(json) {
        const ptr0 = passStringToWasm0(json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.flypet_import_state_json(this.__wbg_ptr, ptr0, len0);
        if (ret[1]) {
            throw takeFromExternrefTable0(ret[0]);
        }
    }
    /**
     * v5.0 Initialize & lightly ground the embedded `gear-cortex` v0.7 pet brain (Thalamus,
     * Basal Ganglia, Hippocampus CA3, Cerebellum, and 2-tier BrocaArea).
     */
    init_pet_cortex() {
        wasm.flypet_init_pet_cortex(this.__wbg_ptr);
    }
    /**
     * v5.3 Real-time Luna <-> Dog continuous dialogue turn (`emotion_code`/`action_code`: `-1` for none):
     * trains all sentences of Luna's paragraph into Lower/Upper Broca + CA3 + Sparse Bridges +
     * Primarch MB, and returns the dog's own multi-sentence Broca reply!
     * @param {string} dog_prev_utterance
     * @param {string} luna_paragraph
     * @param {number} emotion_code
     * @param {number} action_code
     * @param {number} pam_q8
     * @returns {any}
     */
    learn_from_luna_dialogue(dog_prev_utterance, luna_paragraph, emotion_code, action_code, pam_q8) {
        const val3 = +emotion_code;
        const val4 = +action_code;
        const val5 = +pam_q8;
        let ptr0, len0, ptr1, len1;
        try {
            ptr0 = passStringToWasm0(dog_prev_utterance, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
            len0 = WASM_VECTOR_LEN;
            ptr1 = passStringToWasm0(luna_paragraph, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
            len1 = WASM_VECTOR_LEN;
        } catch (e) {
            if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 1, 1); }
            if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 1, 1); }
            throw e;
        }
        const ret = wasm.flypet_learn_from_luna_dialogue(this.__wbg_ptr, ptr0, len0, ptr1, len1, val3, val4, val5);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * v5.1 Hot-swap the internal dog brain core to a baked pruned `Primarch` `.pmbf` binary
     * (`primarch_v1_u64.pmbf`), keeping all existing sensory/action/speech interfaces intact.
     * @param {Uint8Array | number[]} bytes
     * @returns {any}
     */
    load_primarch_bytes(bytes) {
        const ptr0 = passArray8ToWasm0(bytes, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.flypet_load_primarch_bytes(this.__wbg_ptr, ptr0, len0);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Construct a new pet brain from `"dog"`, `"cat"`, or a `PetParams` JSON string.
     * @param {string} preset_or_params_json
     */
    constructor(preset_or_params_json) {
        const ptr0 = passStringToWasm0(preset_or_params_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.flypet_new(ptr0, len0);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        this.__wbg_ptr = ret[0];
        FlyPetFinalization.register(this, this.__wbg_ptr, this);
        return this;
    }
    /**
     * Construct a new pet brain from a custom 8-parameter `PetParams` JSON string and seed.
     * @param {string} params_json
     * @param {number} seed
     * @returns {FlyPet}
     */
    static new_custom(params_json, seed) {
        const val2 = +seed;
        const ptr0 = passStringToWasm0(params_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.flypet_new_custom(ptr0, len0, val2);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return FlyPet.__wrap(ret[0]);
    }
    /**
     * Construct a new pet brain from a species preset (`"dog"` | `"cat"`) and deterministic seed.
     * @param {string} preset
     * @param {number} seed
     * @returns {FlyPet}
     */
    static new_preset(preset, seed) {
        const val2 = +seed;
        const ptr0 = passStringToWasm0(preset, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.flypet_new_preset(ptr0, len0, val2);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return FlyPet.__wrap(ret[0]);
    }
    /**
     * v4.0 Pet-to-Pet Social Contagion & Observational Imitation:
     * When within 1.2m of a positively valued peer, weakly transfers `(peer_word_hash, peer_slot)`
     * into `w_kc_slot` at 35% of direct conditioning strength.
     * @param {number} peer_id_hash
     * @param {number} peer_x
     * @param {number} peer_y
     * @param {number} peer_slot
     * @param {number} peer_word_hash
     * @param {string} peer_word_label
     * @returns {boolean}
     */
    observe_peer(peer_id_hash, peer_x, peer_y, peer_slot, peer_word_hash, peer_word_label) {
        const val2 = +peer_id_hash;
        const val3 = +peer_x;
        const val4 = +peer_y;
        const val5 = +peer_slot;
        const val6 = +peer_word_hash;
        const ptr0 = passStringToWasm0(peer_word_label, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.flypet_observe_peer(this.__wbg_ptr, val2, val3, val4, val5, val6, ptr0, len0);
        return ret !== 0;
    }
    /**
     * Normalized active preset name (`"dog"`, `"cat"`, or custom).
     * @returns {string}
     */
    preset_name() {
        let deferred1_0;
        let deferred1_1;
        try {
            const ret = wasm.flypet_preset_name(this.__wbg_ptr);
            deferred1_0 = ret[0];
            deferred1_1 = ret[1];
            return getStringFromWasm0(ret[0], ret[1]);
        } finally {
            wasm.__wbindgen_free(deferred1_0, deferred1_1, 1);
        }
    }
    /**
     * Read-only Mushroom Body valence probe (-1..+1) for any `user_id_hash`.
     * @param {number} user_id_hash
     * @returns {number}
     */
    probe_user_valence(user_id_hash) {
        const ret = wasm.flypet_probe_user_valence(this.__wbg_ptr, user_id_hash);
        return ret;
    }
    /**
     * Relieve bladder/walk need (`bladder = 0`) with a PAM dopamine reward pulse.
     */
    relieve_bladder() {
        wasm.flypet_relieve_bladder(this.__wbg_ptr);
    }
    /**
     * Reset spatial coordinates cleanly while preserving learned synaptic memory.
     * @param {number} x
     * @param {number} y
     * @param {number} heading
     */
    reset_position(x, y, heading) {
        wasm.flypet_reset_position(this.__wbg_ptr, x, y, heading);
    }
    /**
     * v2.7 set active social actor label (e.g. `"주인"`, `"이웃 A"`) for Who+What episodic memory.
     * @param {string} label
     */
    set_actor_label(label) {
        const ptr0 = passStringToWasm0(label, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        wasm.flypet_set_actor_label(this.__wbg_ptr, ptr0, len0);
    }
    /**
     * Set internal bladder level (`0..1`) directly.
     * @param {number} bladder
     */
    set_bladder(bladder) {
        wasm.flypet_set_bladder(this.__wbg_ptr, bladder);
    }
    /**
     * v3.0 set long-term attachment depth (`0.0..=1.0`) directly.
     * @param {number} bond
     */
    set_bond_depth(bond) {
        wasm.flypet_set_bond_depth(this.__wbg_ptr, bond);
    }
    /**
     * Set home door coordinates (used for CX path-integrated door waiting during absence).
     * @param {number} x
     * @param {number} y
     */
    set_door_pos(x, y) {
        wasm.flypet_set_door_pos(this.__wbg_ptr, x, y);
    }
    /**
     * Update food bowl coordinates and fill amount (`0..1`) for SEZ/sNPF feeding.
     * @param {number} x
     * @param {number} y
     * @param {number} amount
     */
    set_food_bowl(x, y, amount) {
        wasm.flypet_set_food_bowl(this.__wbg_ptr, x, y, amount);
    }
    /**
     * Set internal hunger level (`0..1`) directly.
     * @param {number} hunger
     */
    set_hunger(hunger) {
        wasm.flypet_set_hunger(this.__wbg_ptr, hunger);
    }
    /**
     * Update internal need level (0.0 .. 1.0) driving the Vocal CPG threshold.
     * @param {number} need
     */
    set_need(need) {
        wasm.flypet_set_need(this.__wbg_ptr, need);
    }
    /**
     * Set pee-pad / walk landmark coordinates for 1 Hz gaze alternation alerts.
     * @param {number} x
     * @param {number} y
     */
    set_pad_pos(x, y) {
        wasm.flypet_set_pad_pos(this.__wbg_ptr, x, y);
    }
    /**
     * Switch species preset or custom tuning parameters while preserving learned synaptic weights.
     * @param {string} preset_or_params_json
     */
    set_params_json(preset_or_params_json) {
        const ptr0 = passStringToWasm0(preset_or_params_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.flypet_set_params_json(this.__wbg_ptr, ptr0, len0);
        if (ret[1]) {
            throw takeFromExternrefTable0(ret[0]);
        }
    }
    /**
     * v4.1 Set peer social bond (`0.0..=1.0`) directly for deterministic breeding/social tests.
     * @param {number} bond
     */
    set_peer_bond(bond) {
        wasm.flypet_set_peer_bond(this.__wbg_ptr, bond);
    }
    /**
     * v4.1 Cache partner genetics from a peer's `export_state_json()` or `PeerGenetics` JSON so
     * `breed_with_peer(seed)` performs diploid crossover with that live peer.
     * @param {string} peer_state_json
     */
    set_peer_genetics_json(peer_state_json) {
        const ptr0 = passStringToWasm0(peer_state_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.flypet_set_peer_genetics_json(this.__wbg_ptr, ptr0, len0);
        if (ret[1]) {
            throw takeFromExternrefTable0(ret[0]);
        }
    }
    /**
     * v4.0 set sleep pressure (`0.0..=1.0`) directly for circadian / dream replay testing.
     * @param {number} pressure
     */
    set_sleep_pressure(pressure) {
        wasm.flypet_set_sleep_pressure(this.__wbg_ptr, pressure);
    }
    /**
     * Update live toy position and speed for LC10a visual hunting.
     * @param {boolean} present
     * @param {number} x
     * @param {number} y
     * @param {number} speed
     */
    set_toy(present, x, y, speed) {
        wasm.flypet_set_toy(this.__wbg_ptr, present, x, y, speed);
    }
    /**
     * v4.1 Spawn one of the 4 founder Primarchs (`0=Solar, 1=Luna, 2=Terra, 3=Aether`).
     * @param {number} preset_id
     * @returns {FlyPet}
     */
    static spawn_primarch(preset_id) {
        const ret = wasm.flypet_spawn_primarch(preset_id);
        return FlyPet.__wrap(ret);
    }
    /**
     * v4.1 Spawn a Primarch founder (`0..=3`) on any species body plan (`"dog"`, `"cat"`, `"bird"`, `"fish"`, `"fox"`, `"rabbit"`).
     * @param {number} preset_id
     * @param {string} species
     * @param {number} seed
     * @returns {FlyPet}
     */
    static spawn_primarch_species(preset_id, species, seed) {
        const val2 = +preset_id;
        const val3 = +seed;
        const ptr0 = passStringToWasm0(species, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.flypet_spawn_primarch_species(val2, ptr0, len0, val3);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return FlyPet.__wrap(ret[0]);
    }
    /**
     * Advance the 4-circuit FlyWire connectome by `dt` seconds and return a snapshot object.
     *
     * Action codes:
     * - `0`: None / Idle
     * - `1`: Call
     * - `2`: Pet / Touch
     * - `3`: Treat / Food
     * - `4`: Play / Toy
     * - `5`: Startle / Scold
     * - `6`: Owner Absent (Door waiting)
     * - `7`: Door Reunion
     * @param {number} dt
     * @param {number} target_x
     * @param {number} target_y
     * @param {number} stim_strength
     * @param {number} user_id_hash
     * @param {number} action_code
     * @returns {any}
     */
    step(dt, target_x, target_y, stim_strength, user_id_hash, action_code) {
        const ret = wasm.flypet_step(this.__wbg_ptr, dt, target_x, target_y, stim_strength, user_id_hash, action_code);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * v5.0 Step the embedded `gear-cortex` v0.7 pet cognitive kernel with live 3D island
     * affordance sensors (ball, props, shallow water, grass/bush, curiosity novelty, peer dog).
     * @param {string} env_json
     * @returns {any}
     */
    step_pet_env(env_json) {
        const ptr0 = passStringToWasm0(env_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.flypet_step_pet_env(this.__wbg_ptr, ptr0, len0);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Extended v2 step accepting live toy `(toy_x, toy_y, toy_speed)` and food `(food_x, food_y, food_amount)` inputs.
     * @param {number} dt
     * @param {number} owner_x
     * @param {number} owner_y
     * @param {number} stim_strength
     * @param {number} user_id_hash
     * @param {number} action_code
     * @param {number} toy_x
     * @param {number} toy_y
     * @param {number} toy_speed
     * @param {number} food_x
     * @param {number} food_y
     * @param {number} food_amount
     * @returns {any}
     */
    step_v2(dt, owner_x, owner_y, stim_strength, user_id_hash, action_code, toy_x, toy_y, toy_speed, food_x, food_y, food_amount) {
        const ret = wasm.flypet_step_v2(this.__wbg_ptr, dt, owner_x, owner_y, stim_strength, user_id_hash, action_code, toy_x, toy_y, toy_speed, food_x, food_y, food_amount);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * v5.1 Teach a `(cue -> response)` expression (with optional `action_code` in `0..=7`, or `-1` for none)
     * in 1–2 shots via Broca Dual-Timescale Plasticity + `Primarch` `PAM` R-STDP.
     * @param {string} cue
     * @param {string} response
     * @param {number} action_code
     * @returns {any}
     */
    teach_expression(cue, response, action_code) {
        const val3 = +action_code;
        let ptr0, len0, ptr1, len1;
        try {
            ptr0 = passStringToWasm0(cue, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
            len0 = WASM_VECTOR_LEN;
            ptr1 = passStringToWasm0(response, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
            len1 = WASM_VECTOR_LEN;
        } catch (e) {
            if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 1, 1); }
            if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 1, 1); }
            throw e;
        }
        const ret = wasm.flypet_teach_expression(this.__wbg_ptr, ptr0, len0, ptr1, len1, val3);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Stage 5 explicit debug/test unlock toggle (`language_stage = 5` transcendent introspection).
     * @param {boolean} enabled
     */
    unlock_stage5(enabled) {
        wasm.flypet_unlock_stage5(this.__wbg_ptr, enabled);
    }
    /**
     * Return top-16 learned vocabulary entries as a JSON array string.
     * @returns {string}
     */
    vocab_json() {
        let deferred1_0;
        let deferred1_1;
        try {
            const ret = wasm.flypet_vocab_json(this.__wbg_ptr);
            deferred1_0 = ret[0];
            deferred1_1 = ret[1];
            return getStringFromWasm0(ret[0], ret[1]);
        } finally {
            wasm.__wbindgen_free(deferred1_0, deferred1_1, 1);
        }
    }
}
if (Symbol.dispose) FlyPet.prototype[Symbol.dispose] = FlyPet.prototype.free;
function __wbg_get_imports() {
    const import0 = {
        __proto__: null,
        __wbg_Error_208446807d0d1e30: function(arg0, arg1) {
            const ret = Error(getStringFromWasm0(arg0, arg1));
            return ret;
        },
        __wbg_String_8564e559799eccda: function(arg0, arg1) {
            const ret = String(arg1);
            const ptr1 = passStringToWasm0(ret, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
            const len1 = WASM_VECTOR_LEN;
            getDataViewMemory0().setInt32((arg0 >>> 0) + 4 * 1, len1, true);
            getDataViewMemory0().setInt32((arg0 >>> 0) + 4 * 0, ptr1, true);
        },
        __wbg___wbindgen_throw_4c88d8bf264fd984: function(arg0, arg1) {
            throw new Error(getStringFromWasm0(arg0, arg1));
        },
        __wbg_new_37eb45aaf5eeb820: function() {
            const ret = new Array();
            return ret;
        },
        __wbg_new_cd4348290afae586: function() {
            const ret = new Object();
            return ret;
        },
        __wbg_set_d2d33b52458e984a: function(arg0, arg1, arg2) {
            arg0[arg1 >>> 0] = arg2;
        },
        __wbg_set_e4b9a833d288759a: function(arg0, arg1, arg2) {
            arg0[arg1] = arg2;
        },
        __wbindgen_generic_0000000000000001: function(arg0) {
            // Cast intrinsic for `F64 -> Externref`.
            const ret = arg0;
            return ret;
        },
        __wbindgen_generic_0000000000000002: function(arg0, arg1) {
            // Cast intrinsic for `Ref(String) -> Externref`.
            const ret = getStringFromWasm0(arg0, arg1);
            return ret;
        },
        __wbindgen_generic_0000000000000003: function(arg0) {
            // Cast intrinsic for `U64 -> Externref`.
            const ret = BigInt.asUintN(64, arg0);
            return ret;
        },
        __wbindgen_init_externref_table: function() {
            const table = wasm.__wbindgen_externrefs;
            table.set(0, undefined);
            table.set(1024, undefined);
            table.set(1025, null);
            table.set(1026, true);
            table.set(1027, false);
        },
    };
    return {
        __proto__: null,
        "./flypet_wasm_bg.js": import0,
    };
}

const FlyPetFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_flypet_free(ptr, 1));

function _assertClass(instance, klass) {
    if (!(instance instanceof klass)) {
        throw new Error(`expected instance of ${klass.name}`);
    }
}

let cachedDataViewMemory0 = null;
function getDataViewMemory0() {
    if (cachedDataViewMemory0 === null || cachedDataViewMemory0.buffer.detached === true || (cachedDataViewMemory0.buffer.detached === undefined && cachedDataViewMemory0.buffer !== wasm.memory.buffer)) {
        cachedDataViewMemory0 = new DataView(wasm.memory.buffer);
    }
    return cachedDataViewMemory0;
}

function getStringFromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    return decodeText(getUint8ArrayMemory0().subarray(ptr, ptr + len));
}

let cachedUint8ArrayMemory0 = null;
function getUint8ArrayMemory0() {
    if (cachedUint8ArrayMemory0 === null || cachedUint8ArrayMemory0.byteLength === 0) {
        cachedUint8ArrayMemory0 = new Uint8Array(wasm.memory.buffer);
    }
    return cachedUint8ArrayMemory0;
}

function passArray8ToWasm0(arg, malloc) {
    const ptr = malloc(arg.length * 1, 1) >>> 0;
    getUint8ArrayMemory0().set(arg, ptr / 1);
    WASM_VECTOR_LEN = arg.length;
    return ptr;
}

function passStringToWasm0(arg, malloc, realloc) {
    if (realloc === undefined) {
        const buf = cachedTextEncoder.encode(arg);
        const ptr = malloc(buf.length, 1) >>> 0;
        getUint8ArrayMemory0().subarray(ptr, ptr + buf.length).set(buf);
        WASM_VECTOR_LEN = buf.length;
        return ptr;
    }

    let len = arg.length;
    let ptr = malloc(len, 1) >>> 0;

    const mem = getUint8ArrayMemory0();

    let offset = 0;

    for (; offset < len; offset++) {
        const code = arg.charCodeAt(offset);
        if (code > 0x7F) break;
        mem[ptr + offset] = code;
    }
    if (offset !== len) {
        if (offset !== 0) {
            arg = arg.slice(offset);
        }
        ptr = realloc(ptr, len, len = offset + arg.length * 3, 1) >>> 0;
        const view = getUint8ArrayMemory0().subarray(ptr + offset, ptr + len);
        const ret = cachedTextEncoder.encodeInto(arg, view);

        offset += ret.written;
        ptr = realloc(ptr, len, offset, 1) >>> 0;
    }

    WASM_VECTOR_LEN = offset;
    return ptr;
}

function takeFromExternrefTable0(idx) {
    const value = wasm.__wbindgen_externrefs.get(idx);
    wasm.__externref_table_dealloc(idx);
    return value;
}

let cachedTextDecoder = new TextDecoder('utf-8', { ignoreBOM: true });
cachedTextDecoder.decode();
const MAX_SAFARI_DECODE_BYTES = 2146435072;
let numBytesDecoded = 0;
function decodeText(bytes) {
    numBytesDecoded += bytes.length;
    if (numBytesDecoded >= MAX_SAFARI_DECODE_BYTES) {
        cachedTextDecoder = new TextDecoder('utf-8', { ignoreBOM: true });
        cachedTextDecoder.decode();
        numBytesDecoded = bytes.length;
    }
    return cachedTextDecoder.decode(bytes);
}

const cachedTextEncoder = new TextEncoder();

if (!('encodeInto' in cachedTextEncoder)) {
    cachedTextEncoder.encodeInto = function (arg, view) {
        const buf = cachedTextEncoder.encode(arg);
        view.set(buf);
        return {
            read: arg.length,
            written: buf.length
        };
    };
}

let WASM_VECTOR_LEN = 0;

let wasmModule, wasmInstance, wasm;
function __wbg_finalize_init(instance, module) {
    wasmInstance = instance;
    wasm = instance.exports;
    wasmModule = module;
    cachedDataViewMemory0 = null;
    cachedUint8ArrayMemory0 = null;
    wasm.__wbindgen_start();
    return wasm;
}

async function __wbg_load(module, imports) {
    if (typeof Response === 'function' && module instanceof Response) {
        if (!module.ok) {
            throw new Error(`failed to fetch Wasm: ${module.status} ${module.statusText} fetching '${module.url}'`);
        }

        if (typeof WebAssembly.instantiateStreaming === 'function') {
            try {
                return await WebAssembly.instantiateStreaming(module, imports);
            } catch (e) {
                const validResponse = expectedResponseType(module.type);

                if (validResponse && module.headers.get('Content-Type') !== 'application/wasm') {
                    console.warn("`WebAssembly.instantiateStreaming` failed because your server does not serve Wasm with `application/wasm` MIME type. Falling back to `WebAssembly.instantiate` which is slower. Original error:\n", e);

                } else { throw e; }
            }
        }

        const bytes = await module.arrayBuffer();
        return await WebAssembly.instantiate(bytes, imports);
    } else {
        const instance = await WebAssembly.instantiate(module, imports);

        if (instance instanceof WebAssembly.Instance) {
            return { instance, module };
        } else {
            return instance;
        }
    }

    function expectedResponseType(type) {
        switch (type) {
            case 'basic': case 'cors': case 'default': return true;
        }
        return false;
    }
}

function initSync(module) {
    if (wasm !== undefined) return wasm;


    if (module !== undefined) {
        if (Object.getPrototypeOf(module) === Object.prototype) {
            ({module} = module)
        } else {
            console.warn('using deprecated parameters for `initSync()`; pass a single object instead')
        }
    }

    const imports = __wbg_get_imports();
    if (!(module instanceof WebAssembly.Module)) {
        module = new WebAssembly.Module(module);
    }
    const instance = new WebAssembly.Instance(module, imports);
    return __wbg_finalize_init(instance, module);
}

let __wbg_init_promise;
async function __wbg_init(module_or_path) {
    if (wasm !== undefined) return wasm;
    if (__wbg_init_promise === undefined) {
        __wbg_init_promise = __wbg_init_once(module_or_path);
        __wbg_init_promise.catch(() => { __wbg_init_promise = undefined; });
    }
    return __wbg_init_promise;
}

async function __wbg_init_once(module_or_path) {

    if (module_or_path !== undefined) {
        if (Object.getPrototypeOf(module_or_path) === Object.prototype) {
            ({module_or_path} = module_or_path)
        } else {
            console.warn('using deprecated parameters for the initialization function; pass a single object instead')
        }
    }

    if (module_or_path === undefined) {
        module_or_path = new URL('flypet_wasm_bg.wasm', import.meta.url);
    }
    const imports = __wbg_get_imports();

    if (typeof module_or_path === 'string' || (typeof Request === 'function' && module_or_path instanceof Request) || (typeof URL === 'function' && module_or_path instanceof URL)) {
        module_or_path = fetch(module_or_path);
    }

    const { instance, module } = await __wbg_load(await module_or_path, imports);

    return __wbg_finalize_init(instance, module);
}

export { initSync, __wbg_init as default };
