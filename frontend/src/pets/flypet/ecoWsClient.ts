/**
 * Real-time WebSocket client for `primarch-eco-server` (`/ws/island/:island_id`).
 * Connects by default to `VITE_ECO_WS_URL` (fallback `ws://127.0.0.1:8090/ws/island/default`)
 * with automatic reconnect, Snapshot + Delta state sync, and typed owner commands:
 * `spawn_dog`, `drop_food`, `call_dog`, `owner_chat`.
 */
import type { BrainMemoryReport, TokenStepTrace } from './flypetClient';

export type EcoFoodKind = 'meal' | 'treat';

export interface EcoWorldClock {
  unix_secs: number;
  day_index: number;
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  time_slot: number;
  day_phase: number; // 0=낮, 1=노을, 2=밤
}

export interface EcoWeatherState {
  kind: 'Clear' | 'Cloudy' | 'Rain' | 'Snow';
  temp_c_x10: number;
  wind_kph_x10: number;
  wmo_code: number;
  updated_unix_secs: number;
  is_live: boolean;
}

export interface EcoPhysiologyState {
  hunger_q8: number;
  fatigue_q8: number;
  bladder_q8: number;
  novelty_q8: number;
  satiety_q8: number;
  digestion_queue_q8: number;
  is_sleeping: boolean;
  novelty_boost_ticks: number;
  cumulative_walk_q8: number;
  total_meals_eaten: number;
  total_treats_eaten: number;
  total_sleep_consolidations: number;
  total_scent_marks: number;
  last_pam_reward_delta: number;
}

export interface EcoTemporalMemory {
  id: number;
  day_index: number;
  day_delta: number;
  day_label: string;
  time_slot: number;
  time_slot_label: string;
  place_cell_id: number;
  emotion_code: number;
  salience_q8: number;
  concepts: string[];
}

export interface EcoDogState {
  dog_id: string;
  name: string;
  species_id: string;
  stage: number; // 0 = Puppy (유년기), 1 = Adult (성체기)
  stage_label: string;
  body_scale_q8: number;
  genome_bits: number;
  x_q8: number;
  z_q8: number;
  heading_deg: number;
  action_code: number;
  action_label: string;
  emotion_code: number;
  emotion_label: string;
  emotion_motion: string;
  physiology: EcoPhysiologyState;
  neuro_q8: [number, number, number, number, number];
  last_utterance: string;
  last_fluency_q8: number;
  last_fidelity_q8: number;
  token_traces: TokenStepTrace[];
  recent_memories: EcoTemporalMemory[];
  memory_report: BrainMemoryReport & {
    shared_spine_bytes?: number;
    per_dog_primarch_bytes?: number;
    per_dog_sparse_bytes?: number;
  };
  brain_ver: number;
}

export interface EcoIslandResource {
  id: number;
  kind: 'food_bowl' | 'water_pond' | 'dropped_meal' | 'dropped_treat';
  x_q8: number;
  z_q8: number;
  amount: number;
  max_amount: number;
  regen_per_min: number;
}

export interface EcoScentHotspot {
  gx: number;
  gz: number;
  x_q8: number;
  z_q8: number;
  kind: number; // 1=body, 2=urine, 3=meal, 4=treat
  source_dog_id: number;
  intensity_q8: number;
}

export interface EcoIslandEvent {
  seq: number;
  speaker_id: string | null;
  speaker_name: string;
  kind: string;
  text: string;
  kst_time: string;
  token_traces: TokenStepTrace[];
}

export interface EcoIslandState {
  island_id: string;
  owner_id: string;
  name: string;
  tick: number;
  tick_hz: number;
  connected_clients: number;
  shared_spine_bytes: number;
  shared_spine_neurons: number;
  shared_spine_edges: number;
  clock: EcoWorldClock;
  kst_formatted: string;
  weather: EcoWeatherState;
  weather_label_ko: string;
  resources: EcoIslandResource[];
  scent_hotspots: EcoScentHotspot[];
  dogs: EcoDogState[];
  events: EcoIslandEvent[];
}

export type EcoConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'error';

type EcoServerMessage =
  | {
      type: 'snapshot';
      island_id: string;
      owner_id: string;
      name: string;
      tick: number;
      tick_hz: number;
      connected_clients: number;
      shared_spine_bytes: number;
      shared_spine_neurons: number;
      shared_spine_edges: number;
      clock: EcoWorldClock;
      kst_formatted: string;
      weather: EcoWeatherState;
      weather_label_ko: string;
      resources: EcoIslandResource[];
      scent_hotspots: EcoScentHotspot[];
      dogs: EcoDogState[];
      recent_events: EcoIslandEvent[];
    }
  | {
      type: 'delta';
      island_id: string;
      tick: number;
      tick_hz: number;
      connected_clients: number;
      clock: EcoWorldClock;
      kst_formatted: string;
      weather: EcoWeatherState;
      weather_label_ko: string;
      resources: EcoIslandResource[];
      scent_hotspots: EcoScentHotspot[];
      dogs: EcoDogState[];
      new_events: EcoIslandEvent[];
    }
  | { type: 'ack'; command: string; ok: boolean; detail: string }
  | { type: 'error'; message: string };

export function resolveEcoWsUrl(islandId = 'default'): string {
  const envUrl = (import.meta.env.VITE_ECO_WS_URL as string | undefined)?.trim();
  if (envUrl) {
    if (envUrl.includes('/ws/island/')) return envUrl;
    return `${envUrl.replace(/\/+$/, '')}/ws/island/${encodeURIComponent(islandId)}`;
  }
  if (typeof window !== 'undefined') {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const hostname = window.location.hostname || '127.0.0.1';
    if (hostname === 'localhost' || hostname === '127.0.0.1') {
      return `${proto}//${hostname}:8090/ws/island/${encodeURIComponent(islandId)}`;
    }
    return `${proto}//${window.location.host}/api/eco/ws/island/${encodeURIComponent(islandId)}`;
  }
  return `ws://127.0.0.1:8090/ws/island/${encodeURIComponent(islandId)}`;
}

export class EcoWsClient {
  private ws: WebSocket | null = null;
  private state: EcoIslandState | null = null;
  private closed = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempts = 0;
  private readonly url: string;
  private readonly onState: (state: EcoIslandState) => void;
  private readonly onStatus: (status: EcoConnectionStatus, detail?: string) => void;

  constructor(
    url: string,
    onState: (state: EcoIslandState) => void,
    onStatus: (status: EcoConnectionStatus, detail?: string) => void,
  ) {
    this.url = url;
    this.onState = onState;
    this.onStatus = onStatus;
  }

  connect(): void {
    this.closed = false;
    this.openSocket();
  }

  disconnect(): void {
    this.closed = true;
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.onStatus('disconnected');
  }

  private openSocket(): void {
    if (this.closed) return;
    if (this.reconnectAttempts === 0) {
      this.onStatus('connecting');
    }
    try {
      const ws = new WebSocket(this.url);
      this.ws = ws;

      ws.onopen = () => {
        if (this.closed) {
          ws.close();
          return;
        }
        this.reconnectAttempts = 0;
        this.onStatus('connected');
      };

      ws.onmessage = (ev) => {
        if (typeof ev.data !== 'string') return;
        try {
          const msg = JSON.parse(ev.data) as EcoServerMessage;
          if (msg.type === 'snapshot') {
            this.state = {
              island_id: msg.island_id,
              owner_id: msg.owner_id,
              name: msg.name,
              tick: msg.tick,
              tick_hz: msg.tick_hz,
              connected_clients: msg.connected_clients,
              shared_spine_bytes: msg.shared_spine_bytes,
              shared_spine_neurons: msg.shared_spine_neurons,
              shared_spine_edges: msg.shared_spine_edges,
              clock: msg.clock,
              kst_formatted: msg.kst_formatted,
              weather: msg.weather,
              weather_label_ko: msg.weather_label_ko,
              resources: msg.resources,
              scent_hotspots: msg.scent_hotspots,
              dogs: msg.dogs,
              events: msg.recent_events.slice(-60),
            };
            this.onState(this.state);
          } else if (msg.type === 'delta' && this.state) {
            const mergedEvents =
              msg.new_events.length > 0
                ? [...this.state.events, ...msg.new_events].slice(-80)
                : this.state.events;
            this.state = {
              ...this.state,
              tick: msg.tick,
              tick_hz: msg.tick_hz,
              connected_clients: msg.connected_clients,
              clock: msg.clock,
              kst_formatted: msg.kst_formatted,
              weather: msg.weather,
              weather_label_ko: msg.weather_label_ko,
              resources: msg.resources,
              scent_hotspots: msg.scent_hotspots,
              dogs: msg.dogs,
              events: mergedEvents,
            };
            this.onState(this.state);
          } else if (msg.type === 'error') {
            this.onStatus('error', msg.message);
          }
        } catch {
          // ignore malformed frames
        }
      };

      ws.onerror = () => {
        if (this.reconnectAttempts === 0) {
          this.onStatus('error', 'WebSocket 연결 오류 (로컬 WASM 폴백 가능)');
        }
      };

      ws.onclose = () => {
        this.ws = null;
        if (!this.closed) {
          if (this.reconnectAttempts === 0) {
            this.onStatus('disconnected', '재연결 대기 중...');
          }
          const delayMs = Math.min(30000, 4000 * (1 << Math.min(this.reconnectAttempts, 3)));
          this.reconnectAttempts += 1;
          this.reconnectTimer = setTimeout(() => this.openSocket(), delayMs);
        }
      };
    } catch (err) {
      this.onStatus('error', err instanceof Error ? err.message : String(err));
    }
  }

  private sendJson(payload: Record<string, unknown>): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify(payload));
    return true;
  }

  spawnDog(name: string, stage: 0 | 1 = 0): boolean {
    return this.sendJson({ type: 'spawn_dog', name, stage });
  }

  dropFood(x: number, z: number, kind: EcoFoodKind): boolean {
    return this.sendJson({ type: 'drop_food', x, z, kind });
  }

  callDog(x: number, z: number, dogId?: string): boolean {
    return this.sendJson({
      type: 'call_dog',
      x,
      z,
      ...(dogId ? { dog_id: dogId } : {}),
    });
  }

  ownerChat(text: string, targetDogId?: string): boolean {
    return this.sendJson({
      type: 'owner_chat',
      text,
      ...(targetDogId ? { target_dog_id: targetDogId } : {}),
    });
  }
}
