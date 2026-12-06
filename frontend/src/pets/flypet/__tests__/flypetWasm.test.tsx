import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act } from 'react';

import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { mount } from '../../../__tests__/mount';
import { FlyPetConnectomeControls } from '../FlyPetConnectomeControls';
import {
  ACTION,
  FlyPetManager,
  flyPetManager,
  hashUserId,
  inferPresetFromBreed,
  islandStorageKey,
  loadPetState,
  markFlyPetWasmReady,
  readConnectomeInfo,
  savePetState,
  type ActionCode,
  type FlyPetSnapshot,
} from '../flypetClient';
import {
  flyPetHeadingToYaw,
  flyPetToIslandWorld,
  islandWorldToFlyPet,
  type IslandYardBounds,
} from '../islandBridge';
import { FlyPet, initSync } from '../pkg/flypet_wasm';

describe('flypet-wasm JS/TS runtime, multi-island manager & UI', () => {
  beforeAll(() => {
    const wasmPath = resolve(process.cwd(), 'src/pets/flypet/pkg/flypet_wasm_bg.wasm');
    initSync({ module: readFileSync(wasmPath) });
    markFlyPetWasmReady();
  });

  afterEach(() => {
    flyPetManager.disposeAll();
    window.localStorage.clear();
  });

  it('loads real FlyWire v783 352-unit connectome metadata with Ch24 stability', () => {
    const info = readConnectomeInfo();
    expect(info.source).toBe('FlyWire v783');
    expect(info.n_units).toBe(352);
    expect(info.real_edges).toBe(8650);
    expect(info.real_contacts).toBe(152325);
    expect(info.ch24.ch24_stable).toBe(true);
  });

  it('exposes exact step fields, diverges dog vs cat habituation, and round-trips ~1.5 KB JSON', () => {
    const dog = FlyPet.new_preset('dog', 11);
    const cat = FlyPet.new_preset('cat', 11);
    dog.reset_position(0.2, 0.0, Math.PI);
    cat.reset_position(1.1, 0.0, Math.PI);

    let dogSnap!: FlyPetSnapshot;
    let catSnap!: FlyPetSnapshot;
    for (let i = 0; i < 120; i++) {
      dogSnap = dog.step(0.05, 0.0, 0.0, 1.0, 0, ACTION.PET) as FlyPetSnapshot;
      catSnap = cat.step(0.05, 0.0, 0.0, 1.0, 0, ACTION.PET) as FlyPetSnapshot;
    }

    expect(dogSnap.epg_ring).toHaveLength(16);
    expect(dogSnap.kc_active_idx.length).toBe(12);
    expect(dogSnap.kc_sparsity_pct).toBeCloseTo(7.5, 1);
    expect(typeof dogSnap.vocal_active).toBe('boolean');
    expect(Number.isFinite(dogSnap.cpg_wave)).toBe(true);
    expect(dogSnap.x_hab).toBeGreaterThan(0.9);
    expect(catSnap.x_hab).toBeLessThan(0.3);
    expect(dog.probe_user_valence(0)).toBeGreaterThan(0.2);

    const bytes = savePetState('dog', dog);
    expect(bytes).toBeGreaterThanOrEqual(1100);
    expect(bytes).toBeLessThanOrEqual(2100);

    const restored = FlyPet.new_preset('cat', 99);
    const loadedBytes = loadPetState('dog', restored);
    expect(loadedBytes).toBe(bytes);
    expect(restored.probe_user_valence(0)).toBeCloseTo(dog.probe_user_valence(0), 2);

    dog.free();
    cat.free();
    restored.free();
  });

  it('isolates per-island pets under mogaesup.flypet.v1.${islandId}.${petId} and auto-maps species presets', () => {
    expect(inferPresetFromBreed('시바견')).toBe('dog');
    expect(inferPresetFromBreed('골든리트리버')).toBe('dog');
    expect(inferPresetFromBreed('러시안블루 고양이')).toBe('cat');
    expect(inferPresetFromBreed('scottish-cat')).toBe('cat');

    const mgr = new FlyPetManager();
    const userHash = hashUserId('u-sol');

    mgr.acquire('sol', 'pet-dog', { breed: '시바견' });
    mgr.acquire('noeul', 'pet-cat', { breed: '코숏 고양이' });
    expect(mgr.size).toBe(2);
    expect(mgr.getPreset('sol', 'pet-dog')).toBe('dog');
    expect(mgr.getPreset('noeul', 'pet-cat')).toBe('cat');

    for (let i = 0; i < 120; i++) {
      mgr.step('sol', 'pet-dog', {
        dt: 0.05,
        ownerX: 0,
        ownerY: 0,
        userIdHash: userHash,
        stimStrength: 1.0,
        actionCode: ACTION.TREAT,
        nowMs: i * 50,
      });
      mgr.step('noeul', 'pet-cat', {
        dt: 0.05,
        ownerX: 0,
        ownerY: 0,
        userIdHash: userHash,
        stimStrength: 1.0,
        actionCode: ACTION.STARTLE,
        nowMs: i * 50,
      });
    }

    const solVal = mgr.probeUserValence('sol', 'pet-dog', userHash);
    const noeulVal = mgr.probeUserValence('noeul', 'pet-cat', userHash);
    expect(solVal).toBeGreaterThan(0.2);
    expect(noeulVal).toBeLessThan(-0.15);

    // Release immediately saves each pet under its exact island-scoped localStorage key
    mgr.release('sol', 'pet-dog');
    mgr.release('noeul', 'pet-cat');
    expect(mgr.size).toBe(0);

    const solKey = islandStorageKey('sol', 'pet-dog');
    const noeulKey = islandStorageKey('noeul', 'pet-cat');
    expect(solKey).toBe('mogaesup.flypet.v1.sol.pet-dog');
    expect(noeulKey).toBe('mogaesup.flypet.v1.noeul.pet-cat');
    expect(window.localStorage.getItem(solKey)).toBeTruthy();
    expect(window.localStorage.getItem(noeulKey)).toBeTruthy();

    // Re-acquiring restores each island's distinct learned memory & preset
    mgr.acquire('sol', 'pet-dog', { breed: '시바견' });
    mgr.acquire('noeul', 'pet-cat', { breed: '코숏 고양이' });
    expect(mgr.probeUserValence('sol', 'pet-dog', userHash)).toBeCloseTo(solVal, 2);
    expect(mgr.probeUserValence('noeul', 'pet-cat', userHash)).toBeCloseTo(noeulVal, 2);
    expect(mgr.getPreset('noeul', 'pet-cat')).toBe('cat');
    mgr.disposeAll();
  });

  it('maps island coordinates bidirectionally and clamps strictly within walkable bounds and clear of obstacles', () => {
    const bounds: IslandYardBounds = {
      originX: -2.5,
      originZ: 3.35,
      worldPerFlyMeter: 0.72,
      radiusX: 2.25,
      radiusZ: 1.95,
      obstacles: [
        { x: -3.08, z: 3.35, radius: 0.62 },
        { x: -1.65, z: 3.69, radius: 0.46 },
      ],
    };

    const [fx, fy] = islandWorldToFlyPet(-2.0, 4.1, bounds);
    const [wx, wz] = flyPetToIslandWorld(fx, fy, bounds);
    expect(wx).toBeCloseTo(-2.0, 2);
    expect(wz).toBeCloseTo(4.1, 2);

    // Extreme FlyPet coordinates stay strictly inside the lawn ellipse
    const [cx, cz] = flyPetToIslandWorld(4.0, -4.0, bounds);
    const ellip =
      ((cx - bounds.originX) / bounds.radiusX) ** 2 +
      ((cz - bounds.originZ) / bounds.radiusZ) ** 2;
    expect(ellip).toBeLessThanOrEqual(1.0001);

    // Point placed directly on plant pot is pushed clear of keepout radius
    const [ox, oz] = flyPetToIslandWorld((-3.08 - bounds.originX) / 0.72, 0, bounds);
    expect(Math.hypot(ox - -3.08, oz - 3.35)).toBeGreaterThanOrEqual(0.619);

    // Cardinal heading -> Three.js yaw mapping
    expect(flyPetHeadingToYaw(0)).toBeCloseTo(Math.PI / 2, 5);
    expect(flyPetHeadingToYaw(Math.PI / 2)).toBeCloseTo(0, 5);
  });

  it('renders 5 connectome actions and keeps BrainOverlay X-Ray OFF by default until toggled', async () => {
    const fired: ActionCode[] = [];
    const onAction = vi.fn((code: ActionCode) => {
      fired.push(code);
    });
    const view = await mount(
      <FlyPetConnectomeControls
        islandId="sol"
        petId="pet-a"
        breed="시바견"
        userId="u-sol"
        onAction={onAction}
      />,
    );

    const toggle = view.container.querySelector<HTMLButtonElement>('.flypet-xray-toggle');
    expect(toggle?.getAttribute('aria-pressed')).toBe('false');
    expect(view.container.querySelector('.flypet-brain-overlay')).toBeNull();

    const actionButtons = [
      ...view.container.querySelectorAll<HTMLButtonElement>('[data-flypet-action]'),
    ];
    expect(actionButtons.map((b) => b.textContent?.trim())).toEqual([
      '부르기',
      '쓰다듬기',
      '간식',
      '놀아주기',
      '놀래키기',
    ]);

    for (const btn of actionButtons) {
      await act(async () => btn.click());
    }
    expect(fired).toEqual([
      ACTION.CALL,
      ACTION.PET,
      ACTION.TREAT,
      ACTION.PLAY,
      ACTION.STARTLE,
    ]);

    await act(async () => toggle?.click());
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(toggle?.getAttribute('aria-pressed')).toBe('true');
    const overlay = view.container.querySelector('.flypet-brain-overlay');
    expect(overlay).not.toBeNull();
    expect(overlay?.querySelectorAll('.flypet-kc-cell')).toHaveLength(160);
    expect(view.container.textContent).not.toContain('초파리');

    await view.unmount();
  });
});
