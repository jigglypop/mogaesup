/* tslint:disable */
/* eslint-disable */

/**
 * Real FlyWire v783 352-neuron connectome pet runtime exposed to JS/TypeScript via `wasm-bindgen`.
 */
export class FlyPet {
    free(): void;
    [Symbol.dispose](): void;
    /**
     * Static FlyWire v783 connectome & Ch24 stability metadata JSON.
     */
    static connectome_info_json(): string;
    /**
     * Export compact ~1.5 KB JSON state (personalized KC->MBON weights + kinematics + params).
     */
    export_state_json(): string;
    /**
     * Restore a pet brain directly from a previously exported ~1.5 KB JSON state string.
     */
    static from_state_json(state_json: string): FlyPet;
    /**
     * Restore personalized state from JSON previously exported via `export_state_json()`.
     */
    import_state_json(json: string): void;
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
     * Normalized active preset name (`"dog"`, `"cat"`, or custom).
     */
    preset_name(): string;
    /**
     * Read-only Mushroom Body valence probe (-1..+1) for any `user_id_hash`.
     */
    probe_user_valence(user_id_hash: number): number;
    /**
     * Reset spatial coordinates cleanly while preserving learned synaptic memory.
     */
    reset_position(x: number, y: number, heading: number): void;
    /**
     * Set home door coordinates (used for CX path-integrated door waiting during absence).
     */
    set_door_pos(x: number, y: number): void;
    /**
     * Update internal need level (0.0 .. 1.0) driving the Vocal CPG threshold.
     */
    set_need(need: number): void;
    /**
     * Switch species preset or custom tuning parameters while preserving learned synaptic weights.
     */
    set_params_json(preset_or_params_json: string): void;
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
}

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly __wbg_flypet_free: (a: number, b: number) => void;
    readonly flypet_connectome_info_json: () => [number, number];
    readonly flypet_export_state_json: (a: number) => [number, number];
    readonly flypet_from_state_json: (a: number, b: number) => [number, number, number];
    readonly flypet_import_state_json: (a: number, b: number, c: number) => [number, number];
    readonly flypet_new: (a: number, b: number) => [number, number, number];
    readonly flypet_new_custom: (a: number, b: number, c: number) => [number, number, number];
    readonly flypet_new_preset: (a: number, b: number, c: number) => [number, number, number];
    readonly flypet_preset_name: (a: number) => [number, number];
    readonly flypet_probe_user_valence: (a: number, b: number) => number;
    readonly flypet_reset_position: (a: number, b: number, c: number, d: number) => void;
    readonly flypet_set_door_pos: (a: number, b: number, c: number) => void;
    readonly flypet_set_need: (a: number, b: number) => void;
    readonly flypet_set_params_json: (a: number, b: number, c: number) => [number, number];
    readonly flypet_step: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => [number, number, number];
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
