import { describe, expect, it, vi } from 'vitest';
import { EcoWsClient, resolveEcoWsUrl, type EcoIslandState } from '../ecoWsClient';

class FakeWebSocket {
  static OPEN = 1;
  readyState = FakeWebSocket.OPEN;
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;
  url: string;

  constructor(url: string) {
    this.url = url;
    setTimeout(() => this.onopen?.(), 0);
  }

  send(data: string) {
    this.sent.push(data);
  }

  close() {
    this.readyState = 3;
    this.onclose?.();
  }
}

describe('ecoWsClient', () => {
  it('resolves default island websocket url cleanly for localhost and production', () => {
    const url = resolveEcoWsUrl('my-island');
    expect(url).toContain('/ws/island/my-island');

    const origWindow = globalThis.window;
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        location: {
          protocol: 'https:',
          hostname: 'mogaesup.com',
          host: 'mogaesup.com',
        },
      },
    });
    try {
      expect(resolveEcoWsUrl('default')).toBe('wss://mogaesup.com/api/eco/ws/island/default');
    } finally {
      Object.defineProperty(globalThis, 'window', {
        configurable: true,
        value: origWindow,
      });
    }
  });

  it('applies Snapshot + Delta and sends spawn_dog / drop_food / call_dog / owner_chat commands', () => {
    const origWs = globalThis.WebSocket;
    let lastSocket: FakeWebSocket | null = null;
    (globalThis as unknown as { WebSocket: unknown }).WebSocket = class extends FakeWebSocket {
      constructor(url: string) {
        super(url);
        lastSocket = this;
      }
    };

    try {
      const states: EcoIslandState[] = [];
      const statuses: string[] = [];
      const client = new EcoWsClient(
        'ws://127.0.0.1:8090/ws/island/default',
        (s) => states.push(s),
        (st) => statuses.push(st),
      );
      client.connect();
      expect(lastSocket).not.toBeNull();

      const sock = lastSocket as unknown as FakeWebSocket;
      sock.onmessage?.({
        data: JSON.stringify({
          type: 'snapshot',
          island_id: '00000000-0000-4000-8000-000000000001',
          owner_id: 'default',
          name: 'default의 비밀 섬',
          tick: 1,
          tick_hz: 20,
          connected_clients: 1,
          shared_spine_bytes: 9592304,
          shared_spine_neurons: 14706,
          shared_spine_edges: 1180655,
          clock: {
            unix_secs: 1765020000,
            day_index: 20428,
            year: 2025,
            month: 12,
            day: 6,
            hour: 15,
            minute: 0,
            time_slot: 1,
            day_phase: 0,
          },
          kst_formatted: '2025-12-06 15:00',
          weather: {
            kind: 'Clear',
            temp_c_x10: 180,
            wind_kph_x10: 60,
            wmo_code: 0,
            updated_unix_secs: 1765020000,
            is_live: true,
          },
          weather_label_ko: '맑음',
          resources: [],
          scent_hotspots: [],
          dogs: [],
          recent_events: [],
        }),
      });

      expect(states.length).toBe(1);
      expect(states[0]?.tick_hz).toBe(20);
      expect(states[0]?.kst_formatted).toBe('2025-12-06 15:00');

      expect(client.spawnDog('별이', 0)).toBe(true);
      expect(client.dropFood(0.5, -0.3, 'treat')).toBe(true);
      expect(client.callDog(1.2, 0.4, 'dog-1')).toBe(true);
      expect(client.ownerChat('주인 이름은 동환이야', 'dog-1')).toBe(true);

      const parsed = sock.sent.map((s) => JSON.parse(s));
      expect(parsed[0]).toEqual({ type: 'spawn_dog', name: '별이', stage: 0 });
      expect(parsed[1]).toEqual({ type: 'drop_food', x: 0.5, z: -0.3, kind: 'treat' });
      expect(parsed[2]).toEqual({ type: 'call_dog', x: 1.2, z: 0.4, dog_id: 'dog-1' });
      expect(parsed[3]).toEqual({ type: 'owner_chat', text: '주인 이름은 동환이야', target_dog_id: 'dog-1' });

      client.disconnect();
      expect(statuses).toContain('disconnected');
    } finally {
      (globalThis as unknown as { WebSocket: unknown }).WebSocket = origWs;
      vi.restoreAllMocks();
    }
  });
});
