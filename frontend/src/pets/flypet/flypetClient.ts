/**
 * Typed WebAssembly client, multi-island FlyPet instance manager, and ~1.5 KB
 * localStorage persistence layer for `flypet-wasm` (FlyWire v783 352-neuron connectome).
 *
 * All island pets share a single lazily-initialized WASM module (`W_fly` 352x352 OnceLock),
 * while each `(islandId, petId)` pair keeps its own independent `FlyPet` instance and
 * persisted memory under `mogaesup.flypet.v1.${islandId}.${petId}`.
 */
import initWasm, { FlyPet } from './pkg/flypet_wasm';

export type FlyPetPreset = 'dog' | 'cat';

export const ACTION = {
  IDLE: 0,
  CALL: 1,
  PET: 2,
  TREAT: 3,
  PLAY: 4,
  STARTLE: 5,
  ABSENT: 6,
  DOOR_REUNION: 7,
} as const;

export type ActionCode = (typeof ACTION)[keyof typeof ACTION];

export interface FlyPetSnapshot {
  x: number;
  y: number;
  heading: number;
  epg_heading: number;
  bump_r: number;
  gaze_err_deg: number;
  dist_owner: number;
  dist_door: number;
  speed: number;
  omega: number;
  behavior_state: string;
  valence: number;
  pam: number;
  ppl1: number;
  x_hab: number;
  x_touch: number;
  overstim: number;
  is_sleeping: boolean;
  sleep_pressure: number;
  exr1: number;
  arousal: number;
  need: number;
  vocal_active: boolean;
  cpg_wave: number;
  tail_amp: number;
  purr_amp: number;
  tail_osc: number;
  purr_osc: number;
  vocal: number;
  mbon_app: number;
  mbon_avd: number;
  dna02_l: number;
  dna02_r: number;
  kc_sparsity_pct: number;
  epg_ring: number[];
  epg: number[];
  delta7: number[];
  kc_active_idx: number[];
  kc_active_val: number[];
}

export interface FlyPetConnectomeInfo {
  source: string;
  n_units: number;
  w_fly_nnz: number;
  real_edges: number;
  real_contacts: number;
  pn_kc_nnz: number;
  kc_topk: number;
  ch24: {
    ch24_stable: boolean;
    lam_dc_global_inh: number;
    lam_f1_cos: number;
    lam_f1_sin: number;
    lam_f2_higher: number;
    dt_over_tau_linf: number;
  };
}

export interface UserProfile {
  id: number;
  label: string;
}

export const DEMO_USERS: readonly UserProfile[] = [
  { id: 0, label: '주인' },
  { id: 101, label: '이웃 A' },
  { id: 102, label: '이웃 B' },
  { id: 205, label: '방문자' },
];

export const BEHAVIOR_LABEL: Readonly<Record<string, string>> = {
  sleep: '수면 (dFB)',
  vocal_need: '발성 요구 (Vocal CPG)',
  door_wait: '문 앞 대기 (PFNd/v)',
  retreat: '회피 / 휴식 (PPL1)',
  approach_wag: '꼬리 흔들며 접근',
  snuggle_purr: '안정 / 골골송',
  approach: '접근 중 (PFL3→DNa02)',
  roam: '자유 탐색',
};

export interface FlyPetActionPulse {
  action: ActionCode;
  strength: number;
  untilMs: number;
  targetX?: number;
  targetY?: number;
  userIdHash?: number;
}

export interface IslandPetOptions {
  breed?: string | null;
  preset?: FlyPetPreset;
  initialPos?: readonly [number, number];
}

export interface IslandPetStepInput {
  dt: number;
  ownerX: number;
  ownerY: number;
  userIdHash: number;
  stimStrength?: number;
  actionCode?: ActionCode;
  nowMs?: number;
  /** True when driven by an active 3D/canvas render loop. */
  externalLoop?: boolean;
}

const STORAGE_PREFIX = 'mogaesup.flypet.v1.';
const AUTO_SAVE_DEBOUNCE_MS = 4000;
const UI_NOTIFY_INTERVAL_MS = 80;
const CAT_BREED_PATTERN =
  /cat|feline|kitten|고양이|냥|코숏|페르시안|러시안|샴|스코티시|먼치킨|랙돌|치즈태비|삼색|브리티시|아비시니안|벵갈|노르웨이숲|스핑크스/i;

let wasmInitPromise: Promise<void> | null = null;
let wasmReady = false;
let wasmFailed = false;
let cachedInfo: FlyPetConnectomeInfo | null = null;

/** Mark WASM as already initialized (used in Node/Vitest tests after `initSync`). */
export function markFlyPetWasmReady(): void {
  wasmReady = true;
  wasmFailed = false;
  wasmInitPromise = Promise.resolve();
}

export function isFlyPetWasmReady(): boolean {
  return wasmReady;
}

export function hasFlyPetWasmFailed(): boolean {
  return wasmFailed;
}

/** Lazy one-time WASM initializer shared across all islands and pets. */
export async function ensureFlyPetWasm(): Promise<void> {
  if (wasmReady) return;
  if (!wasmInitPromise) {
    wasmInitPromise = initWasm()
      .then(() => {
        wasmReady = true;
        wasmFailed = false;
      })
      .catch((error: unknown) => {
        wasmFailed = true;
        wasmInitPromise = null;
        throw error;
      });
  }
  return wasmInitPromise;
}

/** Deterministic FNV-1a 32-bit hash mapping any account ID or guest tag to `user_id_hash`. */
export function hashUserId(userId?: string | null): number {
  const input = userId && userId.trim().length > 0 ? userId.trim() : 'guest';
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** Automatically maps breed/species label or slug to initial `"dog"` or `"cat"` preset. */
export function inferPresetFromBreed(breed?: string | null): FlyPetPreset {
  if (breed && CAT_BREED_PATTERN.test(breed)) return 'cat';
  return 'dog';
}

export function storageKeyFor(preset: FlyPetPreset): string {
  return `${STORAGE_PREFIX}${preset}`;
}

export function islandStorageKey(islandId: string, petId: string): string {
  return `${STORAGE_PREFIX}${islandId}.${petId}`;
}

function encodeByteLength(text: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).length;
  }
  return text.length;
}

export function savePetState(preset: FlyPetPreset, pet: FlyPet): number {
  const json = pet.export_state_json();
  try {
    window.localStorage.setItem(storageKeyFor(preset), json);
  } catch {
    // Ignore quota/private-mode errors cleanly
  }
  return encodeByteLength(json);
}

export function loadPetState(preset: FlyPetPreset, pet: FlyPet): number | null {
  try {
    const raw = window.localStorage.getItem(storageKeyFor(preset));
    if (!raw) return null;
    pet.import_state_json(raw);
    return encodeByteLength(raw);
  } catch {
    return null;
  }
}

export function clearPetState(preset: FlyPetPreset): void {
  try {
    window.localStorage.removeItem(storageKeyFor(preset));
  } catch {
    // Ignore storage access errors
  }
}

export function readConnectomeInfo(): FlyPetConnectomeInfo {
  if (!cachedInfo) {
    cachedInfo = JSON.parse(FlyPet.connectome_info_json()) as FlyPetConnectomeInfo;
  }
  return cachedInfo;
}

export function createFlyPet(preset: FlyPetPreset): { pet: FlyPet; restoredBytes: number | null } {
  const pet = FlyPet.new_preset(preset, 42);
  pet.set_door_pos(3.0, 0.0);
  const restoredBytes = loadPetState(preset, pet);
  return { pet, restoredBytes };
}

interface ManagedPetRecord {
  key: string;
  islandId: string;
  petId: string;
  preset: FlyPetPreset;
  pet: FlyPet;
  refs: number;
  snapshot: FlyPetSnapshot | null;
  savedBytes: number | null;
  pulse: FlyPetActionPulse | null;
  dirty: boolean;
  saveTimer: ReturnType<typeof setTimeout> | null;
  lastNotifyMs: number;
  lastExternalStepMs: number;
  listeners: Set<() => void>;
}

const DEFAULT_PULSE_MS: Readonly<Record<number, number>> = {
  [ACTION.CALL]: 1200,
  [ACTION.PET]: 1400,
  [ACTION.TREAT]: 1600,
  [ACTION.PLAY]: 1400,
  [ACTION.STARTLE]: 950,
  [ACTION.DOOR_REUNION]: 1400,
};

/**
 * Multi-island, multi-pet manager sharing a single WASM `W_fly` connectome table.
 * Each `(islandId, petId)` entry owns an independent `FlyPet` instance persisted at
 * `mogaesup.flypet.v1.${islandId}.${petId}`.
 */
export class FlyPetManager {
  private readonly pets = new Map<string, ManagedPetRecord>();
  private readonly pendingPulses = new Map<string, FlyPetActionPulse>();
  private readonly pendingListeners = new Map<string, Set<() => void>>();
  private unloadBound = false;

  private bindUnload(): void {
    if (this.unloadBound || typeof window === 'undefined') return;
    this.unloadBound = true;
    const flush = () => this.saveAll();
    window.addEventListener('pagehide', flush);
    window.addEventListener('beforeunload', flush);
  }

  private keyOf(islandId: string, petId: string): string {
    return islandStorageKey(islandId, petId);
  }

  async init(): Promise<void> {
    this.bindUnload();
    await ensureFlyPetWasm();
  }

  isReady(): boolean {
    return isFlyPetWasmReady();
  }

  /** Number of currently active island pet instances in memory. */
  get size(): number {
    return this.pets.size;
  }

  has(islandId: string, petId: string): boolean {
    return this.pets.has(this.keyOf(islandId, petId));
  }

  /**
   * Acquire (or reuse) the independent `FlyPet` instance for `(islandId, petId)`.
   * Restores persisted memory from `mogaesup.flypet.v1.${islandId}.${petId}` when present.
   */
  acquire(islandId: string, petId: string, options: IslandPetOptions = {}): FlyPet {
    this.bindUnload();
    const key = this.keyOf(islandId, petId);
    const existing = this.pets.get(key);
    if (existing) {
      existing.refs += 1;
      return existing.pet;
    }

    const fallbackPreset = options.preset ?? inferPresetFromBreed(options.breed);
    const seed = hashUserId(`${islandId}:${petId}`);

    let pet: FlyPet | null = null;
    let savedBytes: number | null = null;
    let preset: FlyPetPreset = fallbackPreset;

    try {
      const raw = typeof window !== 'undefined' ? window.localStorage.getItem(key) : null;
      if (raw) {
        pet = FlyPet.from_state_json(raw);
        savedBytes = encodeByteLength(raw);
        const restoredName = pet.preset_name();
        preset = restoredName === 'cat' ? 'cat' : 'dog';
      }
    } catch {
      pet = null;
      savedBytes = null;
    }

    if (!pet) {
      pet = FlyPet.new_preset(fallbackPreset, seed);
      preset = fallbackPreset;
      if (options.initialPos) {
        pet.reset_position(options.initialPos[0], options.initialPos[1], 0.35);
      }
    }
    pet.set_door_pos(2.4, 0.0);

    const listeners = this.pendingListeners.get(key) ?? new Set<() => void>();
    this.pendingListeners.delete(key);
    const pendingPulse = this.pendingPulses.get(key) ?? null;
    this.pendingPulses.delete(key);

    const record: ManagedPetRecord = {
      key,
      islandId,
      petId,
      preset,
      pet,
      refs: 1,
      snapshot: null,
      savedBytes,
      pulse: pendingPulse,
      dirty: false,
      saveTimer: null,
      lastNotifyMs: 0,
      lastExternalStepMs: 0,
      listeners,
    };
    this.pets.set(key, record);
    this.notify(record);
    return pet;
  }

  /**
   * Release one holder reference. Always flushes persisted JSON immediately;
   * frees the WASM instance once the last holder unmounts or leaves the island.
   */
  release(islandId: string, petId: string): void {
    const key = this.keyOf(islandId, petId);
    const record = this.pets.get(key);
    if (!record) return;
    this.flushRecord(record);
    record.refs = Math.max(0, record.refs - 1);
    if (record.refs === 0) {
      if (record.saveTimer !== null) {
        clearTimeout(record.saveTimer);
        record.saveTimer = null;
      }
      if (record.listeners.size > 0) {
        this.pendingListeners.set(key, record.listeners);
      }
      record.pet.free();
      this.pets.delete(key);
    }
  }

  /** Immediately persist `(islandId, petId)` state via `export_state_json()`. */
  flushSave(islandId: string, petId: string): number | null {
    const record = this.pets.get(this.keyOf(islandId, petId));
    if (!record) return null;
    return this.flushRecord(record);
  }

  /** Flush all mounted island pets immediately (e.g. pagehide/unmount). */
  saveAll(): void {
    for (const record of this.pets.values()) {
      this.flushRecord(record);
    }
  }

  /** Advance one island pet by `dt` seconds and return its live connectome snapshot. */
  step(islandId: string, petId: string, input: IslandPetStepInput): FlyPetSnapshot | null {
    const record = this.pets.get(this.keyOf(islandId, petId));
    if (!record) return null;

    const nowMs = input.nowMs ?? (typeof performance !== 'undefined' ? performance.now() : Date.now());
    let actionCode: ActionCode = input.actionCode ?? ACTION.IDLE;
    let stimStrength = input.stimStrength ?? 0;
    let targetX = input.ownerX;
    let targetY = input.ownerY;
    let userIdHash = input.userIdHash;

    const pulse = record.pulse;
    let pulseExpired = false;
    if (pulse) {
      if (nowMs < pulse.untilMs) {
        if (actionCode === ACTION.IDLE) {
          actionCode = pulse.action;
          stimStrength = pulse.strength;
          if (pulse.targetX !== undefined && pulse.targetY !== undefined) {
            targetX = pulse.targetX;
            targetY = pulse.targetY;
          }
          if (pulse.userIdHash !== undefined) {
            userIdHash = pulse.userIdHash;
          }
        }
      } else {
        record.pulse = null;
        pulseExpired = true;
      }
    }

    const prev = record.snapshot;
    const snap = record.pet.step(
      input.dt,
      targetX,
      targetY,
      stimStrength,
      userIdHash,
      actionCode,
    ) as FlyPetSnapshot;

    record.snapshot = snap;
    if (input.externalLoop) {
      record.lastExternalStepMs = nowMs;
    }

    record.dirty = true;
    if (pulseExpired) {
      this.flushRecord(record);
    } else {
      this.scheduleSave(record);
    }

    const stateChanged =
      !prev ||
      prev.behavior_state !== snap.behavior_state ||
      prev.is_sleeping !== snap.is_sleeping ||
      prev.vocal_active !== snap.vocal_active;
    if (stateChanged || nowMs - record.lastNotifyMs >= UI_NOTIFY_INTERVAL_MS) {
      record.lastNotifyMs = nowMs;
      this.notify(record);
    }

    return snap;
  }

  /** Queue an interaction stimulus pulse (Call/Pet/Treat/Play/Startle) for an island pet. */
  triggerAction(
    islandId: string,
    petId: string,
    action: ActionCode,
    options: {
      strength?: number;
      durationMs?: number;
      targetX?: number;
      targetY?: number;
      userIdHash?: number;
      nowMs?: number;
    } = {},
  ): void {
    const key = this.keyOf(islandId, petId);
    const nowMs = options.nowMs ?? (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const durationMs = options.durationMs ?? DEFAULT_PULSE_MS[action] ?? 1100;
    const pulse: FlyPetActionPulse = {
      action,
      strength: options.strength ?? 1.0,
      untilMs: nowMs + durationMs,
      ...(options.targetX !== undefined ? { targetX: options.targetX } : {}),
      ...(options.targetY !== undefined ? { targetY: options.targetY } : {}),
      ...(options.userIdHash !== undefined ? { userIdHash: options.userIdHash } : {}),
    };

    const record = this.pets.get(key);
    if (!record) {
      this.pendingPulses.set(key, pulse);
      return;
    }
    record.pulse = pulse;
    record.dirty = true;
    this.scheduleSave(record);
    this.notify(record);
  }

  /** Switch species tuning parameters (`"dog"` | `"cat"`) while keeping learned synaptic weights. */
  setPreset(islandId: string, petId: string, preset: FlyPetPreset): void {
    const record = this.pets.get(this.keyOf(islandId, petId));
    if (!record) return;
    record.pet.set_params_json(preset);
    record.preset = preset;
    this.flushRecord(record);
    this.notify(record);
  }

  /** Clear persisted memory for `(islandId, petId)` and recreate a fresh connectome brain. */
  resetPet(islandId: string, petId: string, preset?: FlyPetPreset): void {
    const key = this.keyOf(islandId, petId);
    try {
      window.localStorage.removeItem(key);
    } catch {
      // Ignore storage access errors
    }
    const record = this.pets.get(key);
    if (!record) return;
    const nextPreset = preset ?? record.preset;
    const seed = hashUserId(`${islandId}:${petId}`);
    record.pet.free();
    record.pet = FlyPet.new_preset(nextPreset, seed);
    record.pet.set_door_pos(2.4, 0.0);
    record.preset = nextPreset;
    record.snapshot = null;
    record.pulse = null;
    this.flushRecord(record);
    this.notify(record);
  }

  getSnapshot(islandId: string, petId: string): FlyPetSnapshot | null {
    return this.pets.get(this.keyOf(islandId, petId))?.snapshot ?? null;
  }

  getPreset(islandId: string, petId: string): FlyPetPreset {
    return this.pets.get(this.keyOf(islandId, petId))?.preset ?? 'dog';
  }

  getSavedBytes(islandId: string, petId: string): number | null {
    return this.pets.get(this.keyOf(islandId, petId))?.savedBytes ?? null;
  }

  isExternallyDriven(islandId: string, petId: string, nowMs?: number): boolean {
    const record = this.pets.get(this.keyOf(islandId, petId));
    if (!record || record.lastExternalStepMs === 0) return false;
    const now = nowMs ?? (typeof performance !== 'undefined' ? performance.now() : Date.now());
    return now - record.lastExternalStepMs < 350;
  }

  probeUserValence(islandId: string, petId: string, userIdHash: number): number {
    const record = this.pets.get(this.keyOf(islandId, petId));
    return record ? record.pet.probe_user_valence(userIdHash) : 0;
  }

  subscribe(islandId: string, petId: string, listener: () => void): () => void {
    const key = this.keyOf(islandId, petId);
    const record = this.pets.get(key);
    if (record) {
      record.listeners.add(listener);
      return () => {
        record.listeners.delete(listener);
      };
    }
    let set = this.pendingListeners.get(key);
    if (!set) {
      set = new Set();
      this.pendingListeners.set(key, set);
    }
    set.add(listener);
    return () => {
      const current = this.pets.get(key)?.listeners ?? this.pendingListeners.get(key);
      current?.delete(listener);
    };
  }

  disposeAll(): void {
    for (const record of this.pets.values()) {
      this.flushRecord(record);
      if (record.saveTimer !== null) {
        clearTimeout(record.saveTimer);
        record.saveTimer = null;
      }
      record.pet.free();
    }
    this.pets.clear();
    this.pendingPulses.clear();
    this.pendingListeners.clear();
  }

  private scheduleSave(record: ManagedPetRecord): void {
    if (record.saveTimer !== null) return;
    record.saveTimer = setTimeout(() => {
      record.saveTimer = null;
      if (record.dirty) {
        this.flushRecord(record);
      }
    }, AUTO_SAVE_DEBOUNCE_MS);
  }

  private flushRecord(record: ManagedPetRecord): number {
    if (record.saveTimer !== null) {
      clearTimeout(record.saveTimer);
      record.saveTimer = null;
    }
    const json = record.pet.export_state_json();
    try {
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(record.key, json);
      }
    } catch {
      // Ignore quota/private-mode errors cleanly
    }
    record.dirty = false;
    record.savedBytes = encodeByteLength(json);
    return record.savedBytes;
  }

  private notify(record: ManagedPetRecord): void {
    for (const listener of record.listeners) {
      listener();
    }
  }
}

/** App-wide singleton sharing one WASM connectome across every island pet. */
export const flyPetManager = new FlyPetManager();

export { FlyPet };
