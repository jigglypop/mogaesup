/* tslint:disable */
/* eslint-disable */

/**
 * Real FlyWire v783 352-neuron connectome pet runtime exposed to JS/TypeScript via `wasm-bindgen`.
 */
export class FlyPet {
    free(): void;
    [Symbol.dispose](): void;
    /**
     * v5.2 Apply an offline/online Luna curriculum JSON (`topic_filter`: `""` for all, or e.g. `"ball_play"`).
     */
    apply_luna_curriculum(curriculum_json: string, topic_filter: string): any;
    /**
     * v5.2 External AI Teacher (Luna) single recast/lesson ingestion (`emotion_code`/`action_code`: `-1` for none).
     * Feeds teacher recast + `PPL1`/`PAM` strictly into Broca & Primarch synapses; the dog speaks itself.
     */
    apply_luna_lesson(cue: string, teacher_sentence: string, emotion_code: number, action_code: number, pam_reward_q8: number): any;
    /**
     * v4.1 Apply a Primarch founder genotype (`0..=3`) to this pet while keeping its species archetype.
     */
    apply_primarch(preset_id: number): void;
    /**
     * v4.1 Breed `self` directly with another live `FlyPet` instance and return the child's state JSON.
     */
    breed_with(peer: FlyPet, seed: bigint): string;
    /**
     * v4.1 Breed `self` with its cached nearby peer and return the child's full state JSON
     * (including `genome`, `generation`, `lineage_id`, `parent_lineages`, and `inbreeding_coeff`).
     */
    breed_with_peer(seed: bigint): string;
    /**
     * v4.2 Universal clicker gentle correction: releases mild PPL1 and suppresses recent
     * 4-channel combinations inside the 2.5s trace without spiking skepticism.
     */
    clicker_correct(): any;
    /**
     * v4.2 Universal clicker positive reinforcement: releases PAM dopamine and reinforces
     * recent 4-channel motor combinations inside the 2.5s eligibility trace ring buffer.
     */
    clicker_reward(): any;
    /**
     * Static FlyWire v783 connectome & Ch24 stability metadata JSON.
     */
    static connectome_info_json(): string;
    /**
     * v5.0 Conversational closed loop (`GearCortex::talk`) emitting emergent Broca Korean
     * speech with Dual-Reward self-listening and automatic 1x Self-Repair.
     */
    cortex_talk(user_input: string): any;
    /**
     * v5.3 Unbounded multi-sentence contextual Q&A discourse across the 200 MB segregated brain
     * (natural EOS when Upper Broca intent energy drains, protected against loops via Local GABA).
     */
    cortex_talk_discourse(user_input: string, speaker: string): any;
    /**
     * Configure this individual dog's ~2.5 MB sparse cortical-hippocampal `u64` brain
     * (`1.50 MiB` CA3 + `512 KiB` Lower Broca + `256 KiB` Upper Broca + `~216 KiB` states/bridges)
     * paired with the shared `9.64 MB` Read-Only `Arc<PrimarchSpine>` and return the live memory report.
     */
    enable_sparse_2_5mb_brain(): any;
    /**
     * v5.0 Export embedded `gear-cortex` v0.7 pet brain JSON separately from ~1.5 KB connectome JSON.
     */
    export_cortex_json(): string;
    /**
     * Export compact ~1.5 KB JSON state (personalized KC->MBON weights + kinematics + params).
     */
    export_state_json(): string;
    /**
     * Restore a pet brain directly from a previously exported ~1.5 KB JSON state string.
     */
    static from_state_json(state_json: string): FlyPet;
    /**
     * v5.3 Read live 5-zone memory & `u64` synapse capacity/active telemetry report.
     */
    get_brain_memory_report(): any;
    /**
     * v5.0 Read compact live cognitive summary (active action, drives, peer bonding, Broca/CA3).
     */
    get_pet_cortex_summary(): any;
    /**
     * v4.1 Return JSON string describing neural knobs, 3D morphology, epistasis, generation & lineage.
     */
    get_phenotype_json(): string;
    /**
     * v5.1 Read live `Primarch` `u64` bitfield core stats (neurons, edges, RAM, spikes, EPG phase).
     */
    get_primarch_stats(): any;
    /**
     * v5.2 Dog-to-Dog auditory & linguistic port (`hear_peer_utterance`):
     * imitates novel peer phrases or replies contextually via Broca synapses with cooldown/habituation.
     */
    hear_peer_utterance(peer_id_hash: number, peer_utterance: string, peer_emotion_code: number): any;
    /**
     * v2.7 multi-keyword KC superposition (up to 3 `{ hash, label }` tokens JSON array).
     */
    hear_phrase(tokens_json: string): any;
    /**
     * v2.5 pure-connectome word input: projects `word_hash` into PN(24)->KC(160, 7.5%),
     * maintains a 5s eligibility trace for PAM classical conditioning, and immediately drives
     * the matched WTA slot if already learned.
     */
    hear_word(word_hash: number, raw_label: string): any;
    /**
     * v5.0 Restore embedded `gear-cortex` v0.7 pet brain JSON with strict Ch24 clamping.
     */
    import_cortex_json(json: string): void;
    /**
     * Restore personalized state from JSON previously exported via `export_state_json()`.
     */
    import_state_json(json: string): void;
    /**
     * v5.0 Initialize & lightly ground the embedded `gear-cortex` v0.7 pet brain (Thalamus,
     * Basal Ganglia, Hippocampus CA3, Cerebellum, and 2-tier BrocaArea).
     */
    init_pet_cortex(): void;
    /**
     * v5.3 Real-time Luna <-> Dog continuous dialogue turn (`emotion_code`/`action_code`: `-1` for none):
     * trains all sentences of Luna's paragraph into Lower/Upper Broca + CA3 + Sparse Bridges +
     * Primarch MB, and returns the dog's own multi-sentence Broca reply!
     */
    learn_from_luna_dialogue(dog_prev_utterance: string, luna_paragraph: string, emotion_code: number, action_code: number, pam_q8: number): any;
    /**
     * v5.1 Hot-swap the internal dog brain core to a baked pruned `Primarch` `.pmbf` binary
     * (`primarch_v1_u64.pmbf`), keeping all existing sensory/action/speech interfaces intact.
     */
    load_primarch_bytes(bytes: Uint8Array | number[]): any;
    /**
     * Construct a new pet brain from `"dog"`, `"cat"`, or a `PetParams` JSON string.
     */
    constructor(preset_or_params_json: string);
    /**
     * Construct a new pet brain from a custom 8-parameter `PetParams` JSON string and seed.
     */
    static new_custom(params_json: string, seed: number): FlyPet;
    /**
     * Construct a new pet brain from a species preset (`"dog"` | `"cat"`) and deterministic seed.
     */
    static new_preset(preset: string, seed: number): FlyPet;
    /**
     * v4.0 Pet-to-Pet Social Contagion & Observational Imitation:
     * When within 1.2m of a positively valued peer, weakly transfers `(peer_word_hash, peer_slot)`
     * into `w_kc_slot` at 35% of direct conditioning strength.
     */
    observe_peer(peer_id_hash: number, peer_x: number, peer_y: number, peer_slot: number, peer_word_hash: number, peer_word_label: string): boolean;
    /**
     * Normalized active preset name (`"dog"`, `"cat"`, or custom).
     */
    preset_name(): string;
    /**
     * Read-only Mushroom Body valence probe (-1..+1) for any `user_id_hash`.
     */
    probe_user_valence(user_id_hash: number): number;
    /**
     * Relieve bladder/walk need (`bladder = 0`) with a PAM dopamine reward pulse.
     */
    relieve_bladder(): void;
    /**
     * Reset spatial coordinates cleanly while preserving learned synaptic memory.
     */
    reset_position(x: number, y: number, heading: number): void;
    /**
     * v2.7 set active social actor label (e.g. `"주인"`, `"이웃 A"`) for Who+What episodic memory.
     */
    set_actor_label(label: string): void;
    /**
     * Set internal bladder level (`0..1`) directly.
     */
    set_bladder(bladder: number): void;
    /**
     * v3.0 set long-term attachment depth (`0.0..=1.0`) directly.
     */
    set_bond_depth(bond: number): void;
    /**
     * Set home door coordinates (used for CX path-integrated door waiting during absence).
     */
    set_door_pos(x: number, y: number): void;
    /**
     * Update food bowl coordinates and fill amount (`0..1`) for SEZ/sNPF feeding.
     */
    set_food_bowl(x: number, y: number, amount: number): void;
    /**
     * Set internal hunger level (`0..1`) directly.
     */
    set_hunger(hunger: number): void;
    /**
     * Update internal need level (0.0 .. 1.0) driving the Vocal CPG threshold.
     */
    set_need(need: number): void;
    /**
     * Set pee-pad / walk landmark coordinates for 1 Hz gaze alternation alerts.
     */
    set_pad_pos(x: number, y: number): void;
    /**
     * Switch species preset or custom tuning parameters while preserving learned synaptic weights.
     */
    set_params_json(preset_or_params_json: string): void;
    /**
     * v4.1 Set peer social bond (`0.0..=1.0`) directly for deterministic breeding/social tests.
     */
    set_peer_bond(bond: number): void;
    /**
     * v4.1 Cache partner genetics from a peer's `export_state_json()` or `PeerGenetics` JSON so
     * `breed_with_peer(seed)` performs diploid crossover with that live peer.
     */
    set_peer_genetics_json(peer_state_json: string): void;
    /**
     * v4.0 set sleep pressure (`0.0..=1.0`) directly for circadian / dream replay testing.
     */
    set_sleep_pressure(pressure: number): void;
    /**
     * Update live toy position and speed for LC10a visual hunting.
     */
    set_toy(present: boolean, x: number, y: number, speed: number): void;
    /**
     * v4.1 Spawn one of the 4 founder Primarchs (`0=Solar, 1=Luna, 2=Terra, 3=Aether`).
     */
    static spawn_primarch(preset_id: number): FlyPet;
    /**
     * v4.1 Spawn a Primarch founder (`0..=3`) on any species body plan (`"dog"`, `"cat"`, `"bird"`, `"fish"`, `"fox"`, `"rabbit"`).
     */
    static spawn_primarch_species(preset_id: number, species: string, seed: number): FlyPet;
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
     */
    step(dt: number, target_x: number, target_y: number, stim_strength: number, user_id_hash: number, action_code: number): any;
    /**
     * v5.0 Step the embedded `gear-cortex` v0.7 pet cognitive kernel with live 3D island
     * affordance sensors (ball, props, shallow water, grass/bush, curiosity novelty, peer dog).
     */
    step_pet_env(env_json: string): any;
    /**
     * Extended v2 step accepting live toy `(toy_x, toy_y, toy_speed)` and food `(food_x, food_y, food_amount)` inputs.
     */
    step_v2(dt: number, owner_x: number, owner_y: number, stim_strength: number, user_id_hash: number, action_code: number, toy_x: number, toy_y: number, toy_speed: number, food_x: number, food_y: number, food_amount: number): any;
    /**
     * v5.1 Teach a `(cue -> response)` expression (with optional `action_code` in `0..=7`, or `-1` for none)
     * in 1–2 shots via Broca Dual-Timescale Plasticity + `Primarch` `PAM` R-STDP.
     */
    teach_expression(cue: string, response: string, action_code: number): any;
    /**
     * Stage 5 explicit debug/test unlock toggle (`language_stage = 5` transcendent introspection).
     */
    unlock_stage5(enabled: boolean): void;
    /**
     * Return top-16 learned vocabulary entries as a JSON array string.
     */
    vocab_json(): string;
}

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly __wbg_flypet_free: (a: number, b: number) => void;
    readonly flypet_apply_luna_curriculum: (a: number, b: number, c: number, d: number, e: number) => [number, number, number];
    readonly flypet_apply_luna_lesson: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => [number, number, number];
    readonly flypet_apply_primarch: (a: number, b: number) => void;
    readonly flypet_breed_with: (a: number, b: number, c: bigint) => [number, number];
    readonly flypet_breed_with_peer: (a: number, b: bigint) => [number, number];
    readonly flypet_clicker_correct: (a: number) => [number, number, number];
    readonly flypet_clicker_reward: (a: number) => [number, number, number];
    readonly flypet_connectome_info_json: () => [number, number];
    readonly flypet_cortex_talk: (a: number, b: number, c: number) => [number, number, number];
    readonly flypet_cortex_talk_discourse: (a: number, b: number, c: number, d: number, e: number) => [number, number, number];
    readonly flypet_enable_sparse_2_5mb_brain: (a: number) => [number, number, number];
    readonly flypet_export_cortex_json: (a: number) => [number, number];
    readonly flypet_export_state_json: (a: number) => [number, number];
    readonly flypet_from_state_json: (a: number, b: number) => [number, number, number];
    readonly flypet_get_brain_memory_report: (a: number) => [number, number, number];
    readonly flypet_get_pet_cortex_summary: (a: number) => [number, number, number];
    readonly flypet_get_phenotype_json: (a: number) => [number, number];
    readonly flypet_get_primarch_stats: (a: number) => [number, number, number];
    readonly flypet_hear_peer_utterance: (a: number, b: number, c: number, d: number, e: number) => [number, number, number];
    readonly flypet_hear_phrase: (a: number, b: number, c: number) => [number, number, number];
    readonly flypet_hear_word: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly flypet_import_cortex_json: (a: number, b: number, c: number) => [number, number];
    readonly flypet_import_state_json: (a: number, b: number, c: number) => [number, number];
    readonly flypet_init_pet_cortex: (a: number) => void;
    readonly flypet_learn_from_luna_dialogue: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => [number, number, number];
    readonly flypet_load_primarch_bytes: (a: number, b: number, c: number) => [number, number, number];
    readonly flypet_new: (a: number, b: number) => [number, number, number];
    readonly flypet_new_custom: (a: number, b: number, c: number) => [number, number, number];
    readonly flypet_new_preset: (a: number, b: number, c: number) => [number, number, number];
    readonly flypet_observe_peer: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => number;
    readonly flypet_preset_name: (a: number) => [number, number];
    readonly flypet_probe_user_valence: (a: number, b: number) => number;
    readonly flypet_relieve_bladder: (a: number) => void;
    readonly flypet_reset_position: (a: number, b: number, c: number, d: number) => void;
    readonly flypet_set_actor_label: (a: number, b: number, c: number) => void;
    readonly flypet_set_bladder: (a: number, b: number) => void;
    readonly flypet_set_bond_depth: (a: number, b: number) => void;
    readonly flypet_set_door_pos: (a: number, b: number, c: number) => void;
    readonly flypet_set_food_bowl: (a: number, b: number, c: number, d: number) => void;
    readonly flypet_set_hunger: (a: number, b: number) => void;
    readonly flypet_set_need: (a: number, b: number) => void;
    readonly flypet_set_pad_pos: (a: number, b: number, c: number) => void;
    readonly flypet_set_params_json: (a: number, b: number, c: number) => [number, number];
    readonly flypet_set_peer_bond: (a: number, b: number) => void;
    readonly flypet_set_peer_genetics_json: (a: number, b: number, c: number) => [number, number];
    readonly flypet_set_sleep_pressure: (a: number, b: number) => void;
    readonly flypet_set_toy: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly flypet_spawn_primarch: (a: number) => number;
    readonly flypet_spawn_primarch_species: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly flypet_step: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => [number, number, number];
    readonly flypet_step_pet_env: (a: number, b: number, c: number) => [number, number, number];
    readonly flypet_step_v2: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number, k: number, l: number, m: number) => [number, number, number];
    readonly flypet_teach_expression: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number, number];
    readonly flypet_unlock_stage5: (a: number, b: number) => void;
    readonly flypet_vocab_json: (a: number) => [number, number];
    readonly __wbindgen_malloc: (a: number, b: number) => number;
    readonly __wbindgen_realloc: (a: number, b: number, c: number, d: number) => number;
    readonly __wbindgen_free: (a: number, b: number, c: number) => void;
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __externref_table_dealloc: (a: number) => void;
    readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
