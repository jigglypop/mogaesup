import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act } from 'react';

import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { mount, type as typeInput } from '../../../__tests__/mount';
import { BrainOverlay } from '../BrainOverlay';
import {
  COLLOCATION_VERB,
  attachJosa,
  buildBrocaInput,
  extractWordToken,
  extractWordTokens,
  getCollocationVerb,
  hashWord,
  isSafeNounForJosa,
  resetLocalUtteranceHistory,
  resolveRegister,
  translateBroca,
  translateSpeech,
} from '../brocaTranslator';
import { FlyPetConnectomeControls } from '../FlyPetConnectomeControls';
import {
  ACTION,
  FlyPetManager,
  PET_ACTION,
  flyPetManager,
  formatMotorComboKo,
  hashUserId,
  inferPresetFromBreed,
  islandStorageKey,
  loadPetState,
  markFlyPetWasmReady,
  readConnectomeInfo,
  readPetPhenotype,
  savePetState,
  type ActionCode,
  type ClickerResult,
  type FlyPetSnapshot,
} from '../flypetClient';
import {
  GRASS_ZONES,
  ISLAND_BALL_RADIUS,
  ISLAND_PROPS,
  IslandCuriosityGrid,
  WATER_ZONE,
  createInitialBallState,
  inspectGrassProximity,
  inspectNearestProp,
  inspectWaterProximity,
  kickIslandBallState,
  stepIslandBallPhysics,
} from '../../../saju/scene/petIslandEnv';
import {
  Bone,
  BoxGeometry,
  Group,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Skeleton,
  SkinnedMesh,
  Uint16BufferAttribute,
  Float32BufferAttribute,
  type WebGLProgramParametersWithUniforms,
  type WebGLRenderer,
} from '../../../grain/scene';
import { adaptBirdRig, applyPhenotypeToBirdRig } from '../birdRig';
import { PetMotion, computeEmergentChannelDelta } from '../petMotion';
import { adaptGlbRig, applyPhenotypeToGlbRig } from '../petRig';
import { type GeneticShaderUniforms } from '../geneticShader';
import {
  clampPetToIsland,
  computeStandoffTarget,
  flyPetHeadingToYaw,
  flyPetToIslandWorld,
  islandWorldToFlyPet,
  separateFromCircle,
  steerAroundRects,
  type IslandRoamLimits,
  type IslandYardBounds,
} from '../islandBridge';
import {
  bindTorusRoleFiller,
  classifyUtteranceIntent,
  converseWithIslandPet,
  encodeTorusCoord,
  normalizeKoreanStem,
  torusMatchScore,
  unbindTorusRole,
} from '../petCortexLexicon';
import {
  addCompanionToRoster,
  applyAppearanceInRoster,
  buildMountedIslandPets,
  emptyIslandRoster,
  getPetCatalog,
  registerCustomPetModel,
  removeCompanionFromRoster,
} from '../petRoster';
import { FlyPet, initSync } from '../pkg/flypet_wasm';
import {
  AVIAN_BONES,
  QUADRUPED_BONES,
  SPECIES_LIST,
  SPECIES_REGISTRY,
  getSpecies,
  inferSpeciesFromBreed,
} from '../speciesRegistry';
import { computeSpeciesPose } from '../speciesRig';

describe('flypet-wasm JS/TS runtime, multi-island manager & UI', () => {
  beforeAll(() => {
    const wasmPath = resolve(process.cwd(), 'src/pets/flypet/pkg/flypet_wasm_bg.wasm');
    initSync({ module: readFileSync(wasmPath) });
    markFlyPetWasmReady();
  });

  afterEach(() => {
    flyPetManager.disposeAll();
    window.localStorage.clear();
    resetLocalUtteranceHistory();
    vi.restoreAllMocks();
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
    expect(
      [...(overlay?.querySelectorAll('[data-wta-slot]') ?? [])].map((el) => el.getAttribute('data-wta-slot')),
    ).toEqual(['Owner', 'Toy', 'Food', 'Door']);
    expect(overlay?.querySelector('[data-meter="lc10a"]')).not.toBeNull();
    expect(overlay?.querySelector('[data-meter="hunger"]')).not.toBeNull();
    expect(overlay?.querySelector('[data-meter="bladder"]')).not.toBeNull();
    expect(view.container.textContent).not.toContain('초파리');

    const v2Buttons = [
      ...view.container.querySelectorAll<HTMLButtonElement>('[data-flypet-v2]'),
    ];
    expect(v2Buttons.map((b) => b.textContent?.trim())).toEqual([
      '장난감 던지기',
      '장난감 흔들기',
      '밥그릇 채우기',
      '밥그릇 비우기',
      '배변/산책 해결',
    ]);
    for (const btn of v2Buttons) {
      await act(async () => btn.click());
    }

    await view.unmount();
  });

  it('exercises v2 step_v2 LC10a hunting, SEZ feeding, 4-slot WTA, bladder relief, and v1 JSON backward compat', () => {
    const pet = FlyPet.new_preset('dog', 55);
    pet.set_pad_pos(2.5, 0.0);
    pet.set_hunger(0.9);
    pet.set_food_bowl(-1.2, 0.4, 1.0);

    // Moving toy excites LC10a and activates Toy WTA slot
    let snap!: FlyPetSnapshot;
    for (let i = 0; i < 20; i++) {
      snap = pet.step_v2(0.05, 0, 0, 0, 0, ACTION.IDLE, 1.8, 0, 2.2, -1.2, 0.4, 0.0) as FlyPetSnapshot;
    }
    expect(snap.lc10a).toBeGreaterThan(0.5);
    expect(snap.u_wta).toHaveLength(4);
    expect(snap.wta_winner).toBe(1);

    // Full bowl with high hunger wins Food WTA slot
    for (let i = 0; i < 25; i++) {
      snap = pet.step_v2(0.05, 0, 0, 0, 0, ACTION.IDLE, 1.8, 0, 0.0, -1.2, 0.4, 1.0) as FlyPetSnapshot;
    }
    expect(snap.wta_winner).toBe(2);

    // Bladder > theta_vocal triggers vocal + 1Hz gaze alternation, and relieve_bladder resets to 0
    pet.set_bladder(0.9);
    const alertSnap = pet.step_v2(0.05, -2.0, 0, 0, 0, ACTION.IDLE, 1.8, 0, 0, -1.2, 0.4, 0) as FlyPetSnapshot;
    expect(alertSnap.vocal_active).toBe(true);
    expect(alertSnap.gaze_alert_target).not.toBe('none');
    pet.relieve_bladder();
    const relieved = pet.step_v2(0.05, -2.0, 0, 0, 0, ACTION.IDLE, 1.8, 0, 0, -1.2, 0.4, 0) as FlyPetSnapshot;
    expect(relieved.bladder).toBeLessThan(0.02);
    expect(relieved.vocal_active).toBe(false);

    // Legacy v1 JSON (missing hg, bl, xht, wta, g_hunt) imports seamlessly via serde defaults
    const v2Raw = JSON.parse(pet.export_state_json()) as Record<string, unknown>;
    v2Raw['v'] = 1;
    delete v2Raw['hg'];
    delete v2Raw['bl'];
    delete v2Raw['xht'];
    delete v2Raw['wta'];
    delete (v2Raw['p'] as Record<string, unknown>)['g_hunt'];
    const legacyRestored = FlyPet.from_state_json(JSON.stringify(v2Raw));
    const checkSnap = legacyRestored.step(0.05, 0, 0, 0, 0, ACTION.IDLE) as FlyPetSnapshot;
    expect(checkSnap.hunger).toBeCloseTo(0.25, 1);
    expect(checkSnap.bladder).toBeCloseTo(0.1, 1);

    pet.free();
    legacyRestored.free();
  });

  it('registers all 3 Meshy-backed species with rigType, habitat, exact bones, GLB urls, and breed inference', () => {
    expect(SPECIES_LIST.map((s) => s.id)).toEqual(['dog', 'cat', 'bird']);

    const dog = SPECIES_REGISTRY.dog;
    expect(dog.rigType).toBe('quadruped');
    expect(dog.habitat.mode).toBe('ground');
    expect(dog.modelConfig.glb.url).toBe('/gltf/pets/shiba-inu.glb');
    expect([...dog.bones]).toEqual([...QUADRUPED_BONES]);

    const cat = SPECIES_REGISTRY.cat;
    expect(cat.rigType).toBe('quadruped');
    expect(cat.habitat.mode).toBe('ground');
    expect(cat.modelConfig.glb.url).toBe('/gltf/pets/cheese-tabby.glb');
    expect([...cat.bones]).toEqual([...QUADRUPED_BONES]);

    const bird = SPECIES_REGISTRY.bird;
    expect(bird.rigType).toBe('avian');
    expect(bird.habitat.mode).toBe('air');
    expect(bird.habitat.maxY).toBeGreaterThan(bird.habitat.minY);
    expect(bird.modelConfig.glb.url).toBe('/gltf/pets/sparrow.glb');
    expect([...bird.bones]).toEqual(['Root', 'Body', 'Head', 'Beak', 'Wing_L', 'Wing_R', 'Tail']);
    expect([...AVIAN_BONES]).toEqual([...bird.bones]);
    expect(bird.thetaVocal).toBeLessThan(0.15);

    expect(inferSpeciesFromBreed('참새')).toBe('bird');
    expect(inferSpeciesFromBreed('파랑새')).toBe('bird');
    expect(inferSpeciesFromBreed('parrot')).toBe('bird');
    expect(inferSpeciesFromBreed('새')).toBe('bird');
    expect(inferSpeciesFromBreed('치즈태비')).toBe('cat');
    expect(inferSpeciesFromBreed('코숏')).toBe('cat');
    // Must not falsely match '새' inside compound dog names
    expect(inferSpeciesFromBreed('새하얀 강아지')).toBe('dog');
    expect(inferPresetFromBreed('참새')).toBe('bird');
    expect(inferPresetFromBreed('치즈태비')).toBe('cat');
  });

  it('drives bird flight/perch/sleep/peck/chirp via WASM, rig solver, and birdRig genetic shader', () => {
    const birdDef = getSpecies('bird');

    // 1. Bird WASM chirping + flight takeoff -> landing (Perch/Sleep) -> Peck
    const birdPet = FlyPet.new_preset('bird', 701);
    let chirpCount = 0;
    let birdSnap!: FlyPetSnapshot;
    for (let i = 0; i < 16; i++) {
      birdSnap = birdPet.step(0.05, 2.2, 0.0, 0.8, 0, ACTION.CALL) as FlyPetSnapshot;
      if (birdSnap.vocal_active) chirpCount++;
    }
    expect(chirpCount).toBeGreaterThanOrEqual(12);

    let altY = birdDef.habitat.minY;
    let flyPose = computeSpeciesPose(birdDef, { ...birdSnap, speed: 0.95, is_sleeping: false, sez_active: false }, altY, 0.05, 0.1);
    for (let i = 0; i < 20; i++) {
      flyPose = computeSpeciesPose(birdDef, { ...birdSnap, speed: 0.95, is_sleeping: false, sez_active: false }, altY, 0.05, i * 0.05);
      altY = flyPose.altitudeY;
    }
    expect(flyPose.posture).toBe('fly');
    expect(flyPose.altitudeY).toBeGreaterThan(0.5);
    expect(flyPose.bones.Wing_L?.rotZ).toBe(-(flyPose.bones.Wing_R?.rotZ ?? 0));

    // Stop moving -> descends cleanly back to minY (Perch)
    let perchPose = flyPose;
    for (let i = 0; i < 40; i++) {
      perchPose = computeSpeciesPose(birdDef, { ...birdSnap, speed: 0, is_sleeping: false, sez_active: false, is_darting: false }, altY, 0.05, i * 0.05);
      altY = perchPose.altitudeY;
    }
    expect(perchPose.posture).toBe('perch');
    expect(perchPose.altitudeY).toBeCloseTo(birdDef.habitat.minY, 3);

    // Sleep posture
    const sleepPose = computeSpeciesPose(birdDef, { ...birdSnap, speed: 0, is_sleeping: true, sez_active: false, is_darting: false }, altY, 0.05, 1.0);
    expect(sleepPose.posture).toBe('sleep');
    expect(sleepPose.altitudeY).toBeCloseTo(birdDef.habitat.minY, 3);

    // Peck posture during sez_active
    const peckPose = computeSpeciesPose(birdDef, { ...birdSnap, speed: 0, is_sleeping: false, sez_active: true, sez_osc: 0.9, is_darting: false }, altY, 0.05, 1.0);
    expect(peckPose.posture).toBe('peck');
    expect(peckPose.bones.Head?.rotX ?? 0).toBeGreaterThan(0.4);
    expect(peckPose.bones.Beak?.rotX ?? 0).toBeGreaterThan(0.2);

    // 2. Real Meshy sparrow BirdRig adapter + v4.2 genetic shader / bone scaling
    const birdScene = new Group();
    const bBody = new Bone();
    bBody.name = 'body';
    const bHead = new Bone();
    bHead.name = 'head';
    const bWingL = new Bone();
    bWingL.name = 'wing_L';
    const bWingR = new Bone();
    bWingR.name = 'wing_R';
    const bTail = new Bone();
    bTail.name = 'tail';
    const bLegL = new Bone();
    bLegL.name = 'leg_L';
    const bLegR = new Bone();
    bLegR.name = 'leg_R';
    bBody.add(bHead, bWingL, bWingR, bTail);
    birdScene.add(bBody, bLegL, bLegR);
    const birdGeo = new BoxGeometry(0.2, 0.25, 0.3);
    const birdVCount = birdGeo.attributes.position!.count;
    birdGeo.setAttribute('skinIndex', new Uint16BufferAttribute(new Uint16Array(birdVCount * 4), 4));
    const birdWeights = new Float32Array(birdVCount * 4);
    for (let i = 0; i < birdVCount; i++) birdWeights[i * 4] = 1;
    birdGeo.setAttribute('skinWeight', new Float32BufferAttribute(birdWeights, 4));
    const birdMesh = new SkinnedMesh(birdGeo, new MeshStandardMaterial({ color: '#d9b589' }));
    birdMesh.bind(new Skeleton([bBody, bHead, bWingL, bWingR, bTail, bLegL, bLegR]));
    birdScene.add(birdMesh);

    const birdRig = adaptBirdRig(birdScene, { height: 0.34 });
    expect(birdRig).not.toBeNull();
    birdRig!.pose(flyPose, 0.05, 0.6);
    const solarBird = FlyPet.spawn_primarch_species(0, 'bird', 7011);
    const lunaBird = FlyPet.spawn_primarch_species(1, 'bird', 7012);
    applyPhenotypeToBirdRig(birdRig!, readPetPhenotype(solarBird), 1);
    const solarBodyScaleX = bBody.scale.x;
    applyPhenotypeToBirdRig(birdRig!, readPetPhenotype(lunaBird), 1);
    expect(bBody.scale.x).toBeGreaterThan(solarBodyScaleX);
    expect((birdMesh.material as MeshStandardMaterial).userData.__geneticPatched).toBe(true);
    solarBird.free();
    lunaBird.free();
    birdRig!.dispose();

    // Multi-island persistence restores bird & cat preset names cleanly
    const mgr = new FlyPetManager();
    mgr.acquire('sky-island', 'p-bird', { breed: '참새' });
    mgr.acquire('cat-island', 'p-cat', { breed: '치즈태비' });
    expect(mgr.getPreset('sky-island', 'p-bird')).toBe('bird');
    expect(mgr.getPreset('cat-island', 'p-cat')).toBe('cat');
    mgr.release('sky-island', 'p-bird');
    mgr.release('cat-island', 'p-cat');
    mgr.acquire('sky-island', 'p-bird', { breed: '참새' });
    mgr.acquire('cat-island', 'p-cat', { breed: '치즈태비' });
    expect(mgr.getPreset('sky-island', 'p-bird')).toBe('bird');
    expect(mgr.getPreset('cat-island', 'p-cat')).toBe('cat');
    mgr.disposeAll();

    birdPet.free();
  });

  it('learns words via pure connectome conditioning, translates via pure/broca modes, and renders chat + vocab UI', async () => {
    const token = extractWordToken('맘마 먹자!');
    expect(token).toEqual({ hash: hashWord('맘마'), label: '맘마' });

    // 1. WASM pure connectome word conditioning: "맘마" + food -> empty-bowl navigation on word alone
    const pet = FlyPet.new_preset('dog', 801);
    pet.reset_position(0.0, 0.0, 0.0);
    pet.set_food_bowl(-1.5, 0.3, 0.0);

    const before = pet.hear_word(token!.hash, token!.label) as { matched_slot?: number | null; vocab: unknown[] };
    expect(before.matched_slot ?? null).toBeNull();
    expect(before.vocab).toHaveLength(0);

    for (let trial = 0; trial < 3; trial++) {
      pet.hear_word(token!.hash, token!.label);
      pet.set_food_bowl(-1.5, 0.3, 1.0);
      for (let i = 0; i < 24; i++) {
        pet.step_v2(0.05, 0, 0, 1.0, 0, ACTION.TREAT, 0, 0, 0, -1.5, 0.3, 1.0);
      }
    }

    // Empty bowl, zero clicks — spoken word alone switches WTA to Food (2)
    pet.reset_position(0.0, 0.0, 0.0);
    pet.set_food_bowl(-1.5, 0.3, 0.0);
    const after = pet.hear_word(token!.hash, token!.label) as { matched_slot: number | null; vocab: Array<{ label: string; slot: number; strength: number }> };
    expect(after.matched_slot).toBe(2);
    expect(after.vocab.some((v) => v.label === '맘마' && v.slot === 2 && v.strength > 0.25)).toBe(true);

    let snap!: FlyPetSnapshot;
    for (let i = 0; i < 40; i++) {
      snap = pet.step_v2(0.05, 0, 0, 0, 0, ACTION.IDLE, 0, 0, 0, -1.5, 0.3, 0.0) as FlyPetSnapshot;
    }
    expect(snap.wta_winner).toBe(2);

    // 2. Broca translator: default broca mode = 100% local (0 network calls); opt-in useRemoteLlm=true hits /api/pets/broca
    const brocaInput = buildBrocaInput('dog', snap, true, '맘마');
    const mockFetch = vi.fn(async () =>
      new Response(JSON.stringify({ text: '맘마 들렸어, 밥그릇으로 달려가는 중이야!' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const pureOut = await translateSpeech('pure', brocaInput, { fetcher: mockFetch as unknown as typeof fetch });
    expect(mockFetch).not.toHaveBeenCalled();
    expect(pureOut.source).toBe('pure');
    expect(pureOut.text).toContain('맘마');

    const defaultBrocaOut = await translateSpeech('broca', brocaInput, {
      fetcher: mockFetch as unknown as typeof fetch,
    });
    expect(mockFetch).not.toHaveBeenCalled();
    expect(defaultBrocaOut.source).toBe('broca-local');

    const brocaOut = await translateSpeech('broca', brocaInput, {
      fetcher: mockFetch as unknown as typeof fetch,
      useRemoteLlm: true,
    });
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(brocaOut.source).toBe('broca-llm');
    expect(brocaOut.text).toBe('맘마 들렸어, 밥그릇으로 달려가는 중이야!');

    // Synaptic local across language stages (0: babble, 1: 2-word, 2: short sentence, 3: episodic dialogue) with 0 fetch calls
    const unusedFetch = vi.fn(async () => new Response('', { status: 503 }));
    resetLocalUtteranceHistory();
    const stage0Out = await translateSpeech(
      'broca',
      { ...brocaInput, languageStage: 0, hunger: 0.85, matchedSlot: null, heardWord: '' },
      { fetcher: unusedFetch as unknown as typeof fetch },
    );
    expect(stage0Out.source).toBe('broca-local');
    expect(stage0Out.languageStage).toBe(0);
    expect(stage0Out.text.length).toBeLessThanOrEqual(12);

    resetLocalUtteranceHistory();
    const stage1Out = await translateSpeech(
      'broca',
      { ...brocaInput, languageStage: 1, hunger: 0.85, x_hab: 0.9, matchedSlot: null, heardWord: '' },
      { fetcher: unusedFetch as unknown as typeof fetch },
    );
    expect(stage1Out.languageStage).toBe(1);
    expect(stage1Out.text).toBe('맘마 배고파');

    const annoyedOut = await translateSpeech(
      'broca',
      { ...brocaInput, languageStage: 2, x_hab: 0.22, matchedSlot: null, heardWord: '' },
      { fetcher: unusedFetch as unknown as typeof fetch },
    );
    expect(annoyedOut.source).toBe('broca-local');
    expect(annoyedOut.languageStage).toBe(2);
    expect(annoyedOut.text).toContain('귀찮');

    const stage3Out = await translateSpeech(
      'broca',
      {
        ...brocaInput,
        languageStage: 3,
        valence: 0.65,
        x_hab: 0.9,
        recentEpisodes: ['먹이 섭취', '장난감 물어오기'],
        styleTokens: ['맘마'],
      },
      { fetcher: unusedFetch as unknown as typeof fetch },
    );
    expect(stage3Out.languageStage).toBe(3);
    expect(stage3Out.text).toContain('장난감');
    expect(unusedFetch).not.toHaveBeenCalled();

    // Verify opt-in POST /api/pets/broca payload includes languageStage, recentEpisodes, styleTokens
    const inspectFetch = vi.fn(async (_url: string, init?: RequestInit) => {
      const sent = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      expect(sent['languageStage']).toBe(3);
      expect(sent['recentEpisodes']).toEqual(['먹이 섭취', '장난감 물어오기']);
      expect(sent['styleTokens']).toEqual(['맘마']);
      return new Response(JSON.stringify({ text: '방금 공 물어온 거 재밌었어! 맘마도 줄 거야?' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    const stage3Llm = await translateSpeech(
      'broca',
      {
        ...brocaInput,
        languageStage: 3,
        recentEpisodes: ['먹이 섭취', '장난감 물어오기'],
        styleTokens: ['맘마'],
      },
      { fetcher: inspectFetch as unknown as typeof fetch, useRemoteLlm: true },
    );
    expect(stage3Llm.source).toBe('broca-llm');
    expect(inspectFetch).toHaveBeenCalledTimes(1);

    // 3. Embedded UI: chat input, unified Broca Brain mode, speech bubble, BrainOverlay stage/episodes/vocab
    const view = await mount(
      <FlyPetConnectomeControls islandId="lang-island" petId="pet-lang" breed="시바견" userId="u-owner" />,
    );
    const input = view.container.querySelector<HTMLInputElement>('.flypet-chat-input')!;
    const sendBtn = view.container.querySelector<HTMLButtonElement>('[data-flypet-chat-send]')!;
    const pureBtn = view.container.querySelector<HTMLButtonElement>('[data-lang-mode="pure"]')!;
    expect(pureBtn.textContent?.trim()).toBe('브로카 뇌');
    expect(pureBtn.getAttribute('aria-pressed')).toBe('true');
    expect(view.container.querySelector('[data-lang-mode="broca"]')).toBeNull();
    // Speech bubble stays hidden until WASM Broca produces real emergent speech
    expect(view.container.querySelector('[data-flypet-speech]')).toBeNull();

    // Teach "맘마" through FlyPetManager and verify BrainOverlay renders vocab, stage badge & episode tag
    await act(async () => {
      flyPetManager.acquire('lang-island', 'pet-lang', { breed: '시바견' });
      for (let trial = 0; trial < 3; trial++) {
        flyPetManager.hearWord('lang-island', 'pet-lang', token!.hash, token!.label);
        flyPetManager.fillFoodBowl('lang-island', 'pet-lang', -1.2, 0.4, 1.0);
        for (let i = 0; i < 20; i++) {
          flyPetManager.step('lang-island', 'pet-lang', {
            dt: 0.05,
            ownerX: 0,
            ownerY: 0,
            userIdHash: hashUserId('u-owner'),
            stimStrength: 1.0,
            actionCode: ACTION.TREAT,
            nowMs: (trial * 20 + i) * 50,
          });
        }
      }
    });

    await typeInput(input, '맘마 먹자');
    await act(async () => sendBtn.click());
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    const speechEl = view.container.querySelector('[data-flypet-speech]');
    expect(speechEl).not.toBeNull();
    expect(speechEl?.textContent).toContain('브로카 v0.8.1');
    expect(speechEl?.textContent).not.toContain('로컬 자연어');

    const toggle = view.container.querySelector<HTMLButtonElement>('.flypet-xray-toggle')!;
    await act(async () => toggle.click());
    expect(view.container.querySelector('[data-vocab-word="맘마"]')).not.toBeNull();
    expect(view.container.querySelector('[data-language-stage]')).not.toBeNull();
    expect(view.container.querySelector('[data-language-maturity]')).not.toBeNull();
    expect(view.container.querySelector('[data-episode-tag="단어 학습:맘마"]')).not.toBeNull();
    expect(view.container.textContent).not.toContain('초파리');

    await view.unmount();
    pet.free();
  });

  it('supports v2.7 multi-keyword KC superposition, actor episodes, drive conflicts, curiosity ask-back, and 3-turn dialogue memory', async () => {
    const tokens = extractWordTokens('우리 맘마 먹자!');
    expect(tokens.map((t) => t.label)).toEqual(['우리', '맘마', '먹자']);

    const mgr = new FlyPetManager();
    mgr.acquire('v27-island', 'pet-3yo', { breed: '시바견' });

    // Condition "맘마" onto Food slot (2)
    for (let trial = 0; trial < 3; trial++) {
      mgr.hearWord('v27-island', 'pet-3yo', hashWord('맘마'), '맘마');
      mgr.fillFoodBowl('v27-island', 'pet-3yo', -1.2, 0.4, 1.0);
      for (let i = 0; i < 20; i++) {
        mgr.step('v27-island', 'pet-3yo', {
          dt: 0.05,
          ownerX: 0,
          ownerY: 0,
          userIdHash: 0,
          stimStrength: 1.0,
          actionCode: ACTION.TREAT,
          nowMs: (trial * 20 + i) * 50,
        });
      }
    }

    // Multi-keyword phrase where learned word "맘마" is 2nd token
    const phraseRes = mgr.hearPhrase('v27-island', 'pet-3yo', tokens);
    expect(phraseRes?.matched_slot).toBe(2);
    expect(phraseRes?.label).toBe('맘마');

    // Actor-tagged episodic memory ("이웃 A:깜짝 놀람")
    mgr.setActorLabel('v27-island', 'pet-3yo', '이웃 A');
    const startled = mgr.step('v27-island', 'pet-3yo', {
      dt: 0.05,
      ownerX: 0,
      ownerY: 0,
      userIdHash: 101,
      stimStrength: 1.0,
      actionCode: ACTION.STARTLE,
      nowMs: 5000,
    })!;
    expect(startled.recent_episodes).toContain('이웃 A:깜짝 놀람');

    // Rolling 12-turn dialogue memory (max 24 entries) + overflow compression into conversationSummary
    for (let t = 0; t < 15; t++) {
      mgr.pushDialogueTurn(
        'v27-island',
        'pet-3yo',
        'user',
        t === 0 ? '이따 산책 가자, 간식 줄게!' : `공놀이 얘기 ${t}`,
      );
      mgr.pushDialogueTurn('v27-island', 'pet-3yo', 'pet', `대답 ${t} 좋아!`);
    }
    const hist = mgr.getDialogueHistory('v27-island', 'pet-3yo');
    const summary = mgr.getConversationSummary('v27-island', 'pet-3yo');
    expect(hist).toHaveLength(24);
    expect(summary).toContain('주제:');
    expect(summary).toContain('약속:');
    expect(summary).toContain('산책');

    // Stage 3 broca-local reflects drive conflict, actor memory & curiosity follow-up question
    const failFetch = vi.fn(async () => new Response('', { status: 503 }));
    const conflictIn = buildBrocaInput('dog', startled, true, {
      ownerUtterance: '오늘 뭐 했어?',
      dialogueHistory: hist,
      conversationSummary: summary,
      speakerLabel: '이웃 A',
    });
    const conflictOut = await translateSpeech(
      'broca',
      {
        ...conflictIn,
        languageStage: 3,
        driveConflict: 'sleepy_and_hungry',
        curiosity: 0.72,
        x_hab: 0.9,
        ppl1: 0.01,
        valence: 0.5,
      },
      { fetcher: failFetch as unknown as typeof fetch },
    );
    expect(conflictOut.text).toContain('이웃 A');
    expect(conflictOut.text).toContain('?');

    // Stage 3+ LLM payload carries ownerUtterance, 24-entry dialogueHistory, conversationSummary, driveConflict, curiosity
    const inspectFetch = vi.fn(async (_url: string, init?: RequestInit) => {
      const sent = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      expect(sent['ownerUtterance']).toBe('오늘 뭐 했어?');
      expect(sent['driveConflict']).toBe('sleepy_and_hungry');
      expect(sent['curiosity']).toBe(0.72);
      expect(sent['speakerLabel']).toBe('이웃 A');
      expect((sent['dialogueHistory'] as unknown[]).length).toBe(24);
      expect(String(sent['conversationSummary'] ?? '')).toContain('약속:');
      return new Response(JSON.stringify({ text: '아까 이웃 A 때문에 놀랐는데 지금은 졸리고 배고파. 또 놀아줄 거야?' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    const llmOut = await translateSpeech(
      'broca',
      {
        ...conflictIn,
        languageStage: 3,
        driveConflict: 'sleepy_and_hungry',
        curiosity: 0.72,
      },
      { fetcher: inspectFetch as unknown as typeof fetch, useRemoteLlm: true },
    );
    expect(llmOut.source).toBe('broca-llm');
    expect(inspectFetch).toHaveBeenCalledTimes(1);

    mgr.disposeAll();
  });

  it('supports v3.0 bond depth, affection motions, 6x6 causal prediction, 2-stage recruitment, Stage 4 Broca & BrainOverlay HUD', async () => {
    const pet = FlyPet.new_preset('dog', 909);
    pet.reset_position(0.25, 0.0, Math.PI);
    pet.set_bond_depth(0.84);
    pet.set_hunger(0.22);

    // 1. High bond + close + low ppl1 -> belly_up + owner_state='calm'
    const bellySnap = pet.step(0.05, 0, 0, 0, 0, ACTION.IDLE) as FlyPetSnapshot;
    expect(bellySnap.bond_depth).toBeGreaterThan(0.8);
    expect(bellySnap.affection_behavior).toBe('belly_up');
    expect(bellySnap.owner_state).toBe('calm');

    // 3D rig affection poses: quadruped affection blends flow through speciesRig & PetMotion
    const dogDef = getSpecies('dog');
    const bellyPose = computeSpeciesPose(dogDef, bellySnap, 0, 0.05, 0.1);
    expect(bellyPose.blends?.belly).toBe(1);
    const dogMotion = new PetMotion(dogDef.modelConfig.gait!);
    const bellyMotionPose = dogMotion.update(0.1, { ...bellySnap, belly_blend: 1, cuddle_blend: 0 });
    expect(bellyMotionPose.forePlant).toBeGreaterThan(1.0);
    expect(bellyMotionPose.hindPlant).toBeGreaterThan(1.0);
    expect(bellyMotionPose.headPitch).toBeLessThan(0);

    const nudgePose = computeSpeciesPose(
      dogDef,
      { ...bellySnap, affection_behavior: 'nudge' },
      0,
      0.05,
      0.22,
    );
    expect(nudgePose.blends?.nudge).toBe(1);

    const cuddlePose = computeSpeciesPose(
      dogDef,
      { ...bellySnap, affection_behavior: 'cuddle' },
      0,
      0.05,
      0.22,
    );
    expect(cuddlePose.blends?.cuddle).toBe(1);
    const cuddleMotionPose = dogMotion.update(0.1, { ...bellySnap, belly_blend: 0, cuddle_blend: 1 });
    expect(cuddleMotionPose.forePlant).toBeGreaterThan(0.4);
    expect(cuddleMotionPose.hindPlant).toBeGreaterThan(0.4);
    expect(cuddleMotionPose.headPitch).toBeGreaterThan(0.05);

    // 2. 6x6 causal sequence learning: CALL -> TREAT 3 times -> CALL anticipates Food (slot 2)
    const predPet = FlyPet.new_preset('dog', 910);
    predPet.set_food_bowl(-1.8, 0.4, 0.0);
    for (let trial = 0; trial < 3; trial++) {
      for (let i = 0; i < 6; i++) predPet.step(0.05, 0, 0, 1.0, 0, ACTION.CALL);
      for (let i = 0; i < 6; i++) predPet.step(0.05, 0, 0, 0.0, 0, ACTION.IDLE);
      for (let i = 0; i < 6; i++) predPet.step(0.05, 0, 0, 1.0, 0, ACTION.TREAT);
      for (let i = 0; i < 420; i++) {
        predPet.set_hunger(0.22);
        predPet.step(0.05, 0, 0, 0.0, 0, ACTION.IDLE);
      }
    }
    for (let i = 0; i < 4; i++) predPet.step(0.05, 0, 0, 1.0, 0, ACTION.CALL);
    let predSnap!: FlyPetSnapshot;
    let sawFoodAnticipation = false;
    for (let i = 0; i < 20; i++) {
      predSnap = predPet.step(0.05, 0, 0, 0.0, 0, ACTION.IDLE) as FlyPetSnapshot;
      if (predSnap.anticipated_slot === 2) sawFoodAnticipation = true;
    }
    expect(sawFoodAnticipation).toBe(true);
    expect(predSnap.semantic_facts).toContain('부르면_간식이_나옴');

    // 3. 2-stage instrumental recruitment: hunger > 0.65 & empty bowl with distant owner
    const recPet = FlyPet.new_preset('dog', 911);
    recPet.reset_position(1.8, 0.0, Math.PI);
    recPet.set_hunger(0.86);
    recPet.set_food_bowl(-2.0, 0.0, 0.0);
    const recSnap = recPet.step_v2(0.05, 0, 0, 0, 0, ACTION.IDLE, 0, 0, 0, -2.0, 0.0, 0.0) as FlyPetSnapshot;
    expect(recSnap.recruitment_active).toBe(true);

    // 4. Stage 4 Broca local fallback & POST /api/pets/broca payload verification
    const failFetch = vi.fn(async () => new Response('', { status: 503 }));
    const stage4Base = buildBrocaInput('dog', bellySnap, true, { ownerUtterance: '뭐 해?' });
    const recruitOut = await translateSpeech(
      'broca',
      { ...stage4Base, languageStage: 4, recruitmentActive: true, hunger: 0.85, bladder: 0.1 },
      { fetcher: failFetch as unknown as typeof fetch },
    );
    expect(recruitOut.languageStage).toBe(4);
    expect(recruitOut.text).toContain('이리 와봐');

    const anticipateOut = await translateSpeech(
      'broca',
      {
        ...stage4Base,
        languageStage: 4,
        recruitmentActive: false,
        anticipatedSlot: 'Food',
        semanticFacts: ['주인은_간식을_잘줌', '부르면_간식이_나옴'],
      },
      { fetcher: failFetch as unknown as typeof fetch },
    );
    expect(anticipateOut.languageStage).toBe(4);
    expect(anticipateOut.text).toMatch(/차례|타이밍|예감|눈치|다음/);
    expect(anticipateOut.text).toContain('간식');

    const inspectFetch = vi.fn(async (_url: string, init?: RequestInit) => {
      const sent = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      expect(sent['languageStage']).toBe(4);
      expect(sent['bondDepth']).toBeCloseTo(bellySnap.bond_depth, 2);
      expect(sent['affectionBehavior']).toBe('belly_up');
      expect(sent['ownerState']).toBe('calm');
      expect(sent['anticipatedSlot']).toBe('Food');
      expect(sent['recruitmentActive']).toBe(true);
      expect(sent['semanticFacts']).toEqual(['주인은_간식을_잘줌']);
      return new Response(JSON.stringify({ text: '밥그릇 비었어, 이리 와봐! 지금 간식 줄 차례지?' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    const stage4Llm = await translateSpeech(
      'broca',
      {
        ...stage4Base,
        languageStage: 4,
        anticipatedSlot: 'Food',
        recruitmentActive: true,
        semanticFacts: ['주인은_간식을_잘줌'],
      },
      { fetcher: inspectFetch as unknown as typeof fetch, useRemoteLlm: true },
    );
    expect(stage4Llm.source).toBe('broca-llm');
    expect(stage4Llm.languageStage).toBe(4);

    // 5. BrainOverlay renders Bond(%), Affection, Owner State, Anticipation, Recruitment, Lv.4 & semantic facts
    const overlaySnap: FlyPetSnapshot = {
      ...bellySnap,
      language_stage: 4,
      language_maturity: 1.0,
      anticipated_slot: 2,
      recruitment_active: true,
      semantic_facts: ['주인은_간식을_잘줌', '주인_곁이_가장_안전함'],
    };
    const overlayView = await mount(<BrainOverlay snap={overlaySnap} info={readConnectomeInfo()} inline />);
    expect(overlayView.container.querySelector('[data-meter="bond"]')?.textContent).toContain('84%');
    expect(overlayView.container.querySelector('[data-affection="belly_up"]')).not.toBeNull();
    expect(overlayView.container.querySelector('[data-owner-state="calm"]')).not.toBeNull();
    expect(overlayView.container.querySelector('[data-anticipated-slot="Food"]')).not.toBeNull();
    expect(overlayView.container.querySelector('[data-recruitment="active"]')).not.toBeNull();
    expect(overlayView.container.querySelector('[data-language-stage="4"]')?.textContent).toContain('Lv.4');
    expect(overlayView.container.querySelector('[data-semantic-fact="주인은_간식을_잘줌"]')).not.toBeNull();
    expect(overlayView.container.textContent).not.toContain('초파리');

    await overlayView.unmount();
    pet.free();
    predPet.free();
    recPet.free();
  });

  it('supports v4.0 sleep dreams, prediction skepticism, epigenetic drift, peer word contagion & BrainOverlay v4.0 HUD', async () => {
    // 1. Sleep Replay & Dream surfacing upon wake
    const dreamer = FlyPet.new_preset('dog', 941);
    dreamer.reset_position(0.0, 0.0, 0.0);
    dreamer.step(0.05, 0, 0, 1.0, 0, ACTION.STARTLE); // High-salience episode
    dreamer.set_sleep_pressure(0.72);
    // Sleep long enough for Sleep Replay (> 1.5s)
    for (let i = 0; i < 45; i++) {
      dreamer.step(0.05, 0, 0, 0, 0, ACTION.IDLE);
    }
    const wokeSnap = dreamer.step(0.05, 0, 0, 1.0, 0, ACTION.CALL) as FlyPetSnapshot;
    expect(wokeSnap.is_sleeping).toBe(false);
    expect(wokeSnap.last_dream).toBe('깜짝 놀람');

    // 2. Prediction error & skepticism after 8s broken expectation
    const skepPet = FlyPet.new_preset('dog', 942);
    skepPet.set_hunger(0.20);
    for (let trial = 0; trial < 3; trial++) {
      for (let i = 0; i < 6; i++) skepPet.step(0.05, 0, 0, 1.0, 0, ACTION.CALL);
      for (let i = 0; i < 6; i++) skepPet.step(0.05, 0, 0, 0.0, 0, ACTION.IDLE);
      for (let i = 0; i < 6; i++) skepPet.step(0.05, 0, 0, 1.0, 0, ACTION.TREAT);
      for (let i = 0; i < 420; i++) {
        skepPet.set_hunger(0.20);
        skepPet.set_sleep_pressure(0.10);
        skepPet.step(0.05, 0, 0, 0.0, 0, ACTION.IDLE);
      }
    }
    for (let i = 0; i < 4; i++) skepPet.step(0.05, 0, 0, 1.0, 0, ACTION.CALL);
    let brokenSnap!: FlyPetSnapshot;
    for (let i = 0; i < 175; i++) {
      skepPet.set_hunger(0.20);
      skepPet.set_sleep_pressure(0.10);
      brokenSnap = skepPet.step(0.05, 0, 0, 0.0, 0, ACTION.IDLE) as FlyPetSnapshot;
    }
    expect(brokenSnap.skepticism).toBeGreaterThan(0.5);
    expect(brokenSnap.expectation_broken).toBe(true);

    // 3. Epigenetic personality drift from repeated startle + LC10a hunting
    const driftPet = FlyPet.new_preset('dog', 943);
    for (let i = 0; i < 120; i++) {
      driftPet.step(0.05, 0, 0, 1.0, 101, ACTION.STARTLE);
    }
    const driftedSnap = driftPet.step(0.05, 0, 0, 0, 0, ACTION.IDLE) as FlyPetSnapshot;
    expect(driftedSnap.personality_drift).toBeGreaterThan(0.05);

    // 4. Multi-pet island peer contagion via FlyPetManager.syncIslandPeers
    const mgr = new FlyPetManager();
    const petA = mgr.acquire('peer-island', 'pet-a', { breed: '시바견', initialPos: [0.0, 0.0] });
    const petB = mgr.acquire('peer-island', 'pet-b', { breed: '고양이', initialPos: [0.55, 0.05] });
    petA.reset_position(0.0, 0.0, 0.0);
    petB.reset_position(0.55, 0.05, Math.PI);
    const snackHash = hashWord('간식');
    for (let trial = 0; trial < 3; trial++) {
      mgr.hearWord('peer-island', 'pet-a', snackHash, '간식');
      mgr.fillFoodBowl('peer-island', 'pet-a', -1.2, 0.3, 1.0);
      for (let i = 0; i < 20; i++) {
        mgr.step('peer-island', 'pet-a', {
          dt: 0.05,
          ownerX: 0,
          ownerY: 0,
          userIdHash: 0,
          stimStrength: 1.0,
          actionCode: ACTION.TREAT,
          nowMs: (trial * 20 + i) * 50,
        });
      }
    }
    petA.reset_position(0.0, 0.0, 0.0);
    petB.reset_position(0.55, 0.05, Math.PI);
    mgr.step('peer-island', 'pet-a', { dt: 0.05, ownerX: 0, ownerY: 0, userIdHash: 0, nowMs: 10000 });
    mgr.step('peer-island', 'pet-b', { dt: 0.05, ownerX: 0, ownerY: 0, userIdHash: 0, nowMs: 10000 });
    for (let round = 0; round < 5; round++) {
      mgr.syncIslandPeers('peer-island', 11000 + round * 1000, true);
    }
    const snapB = mgr.step('peer-island', 'pet-b', {
      dt: 0.05,
      ownerX: 0,
      ownerY: 0,
      userIdHash: 0,
      nowMs: 18000,
    })!;
    expect(snapB.peer_bond).toBeGreaterThan(0.05);
    const heardByB = mgr.hearWord('peer-island', 'pet-b', snackHash, '간식');
    expect(heardByB?.matched_slot).toBe(2);

    // 5. Broca v4.0 dream & expectation_broken fallback + payload verification
    const failFetch = vi.fn(async () => new Response('', { status: 503 }));
    const dreamIn = buildBrocaInput('dog', wokeSnap, true, { peerName: '나비' });
    const dreamOut = await translateSpeech(
      'broca',
      { ...dreamIn, languageStage: 4, expectationBroken: false, skepticism: 0 },
      { fetcher: failFetch as unknown as typeof fetch },
    );
    expect(dreamOut.text).toContain('꿈');

    const skepticIn = buildBrocaInput('dog', brokenSnap, true);
    const skepticOut = await translateSpeech(
      'broca',
      { ...skepticIn, languageStage: 4 },
      { fetcher: failFetch as unknown as typeof fetch },
    );
    expect(skepticOut.source).toBe('broca-local');
    expect(skepticOut.text).toMatch(/굴더니|서운|삐졌|반신반의|헛걸음|빈말|속아|빈손|안 믿어|기대/);

    const inspectFetch = vi.fn(async (_url: string, init?: RequestInit) => {
      const sent = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      expect(sent['lastDream']).toBe('깜짝 놀람');
      expect(sent['expectationBroken']).toBe(true);
      expect(sent['skepticism']).toBeGreaterThan(0.5);
      expect(sent['personalityDrift']).toBeGreaterThan(0.05);
      expect(sent['peerName']).toBe('나비');
      return new Response(JSON.stringify({ text: '방금 꿈 꿨는데 아까 간식 줄 것처럼 굴더니!' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    const llmV4 = await translateSpeech(
      'broca',
      {
        ...dreamIn,
        languageStage: 4,
        skepticism: brokenSnap.skepticism,
        expectationBroken: true,
        personalityDrift: driftedSnap.personality_drift,
      },
      { fetcher: inspectFetch as unknown as typeof fetch, useRemoteLlm: true },
    );
    expect(llmV4.source).toBe('broca-llm');

    // 6. BrainOverlay v4.0 HUD renders Dream, Skepticism, Personality Drift & Peer Bond
    const overlaySnap: FlyPetSnapshot = {
      ...wokeSnap,
      skepticism: 0.64,
      expectation_broken: true,
      personality_drift: 0.37,
      peer_bond: 0.42,
    };
    const overlayView = await mount(<BrainOverlay snap={overlaySnap} info={readConnectomeInfo()} inline />);
    expect(overlayView.container.querySelector('[data-last-dream="깜짝 놀람"]')).not.toBeNull();
    expect(overlayView.container.querySelector('[data-meter="skepticism"]')?.textContent).toContain('64%');
    expect(overlayView.container.querySelector('[data-meter="personality-drift"]')?.textContent).toContain('37%');
    expect(overlayView.container.querySelector('[data-meter="peer-bond"]')?.textContent).toContain('42%');
    expect(overlayView.container.textContent).not.toContain('초파리');

    await overlayView.unmount();
    mgr.disposeAll();
    dreamer.free();
    skepPet.free();
    driftPet.free();
  });

  it('supports Stage 5 transcendent self-awareness, causal graph, neuro introspection, unrestricted Broca & HUD', async () => {
    const sage = FlyPet.new_preset('dog', 960);
    sage.reset_position(0.0, 0.0, 0.0);
    sage.set_actor_label('이웃 A');
    sage.step(0.05, 0, 0, 1.0, 101, ACTION.STARTLE);
    sage.set_actor_label('주인');
    for (let trial = 0; trial < 3; trial++) {
      for (let i = 0; i < 4; i++) sage.step(0.05, 0, 0, 1.0, 0, ACTION.CALL);
      for (let i = 0; i < 4; i++) sage.step(0.05, 0, 0, 0.0, 0, ACTION.IDLE);
      for (let i = 0; i < 4; i++) sage.step(0.05, 0, 0, 1.0, 0, ACTION.TREAT);
    }

    sage.unlock_stage5(true);
    const snap5 = sage.step(0.05, 0, 0, 0, 0, ACTION.IDLE) as FlyPetSnapshot;
    expect(snap5.language_stage).toBe(5);
    expect(snap5.causal_edges.length).toBeGreaterThan(0);
    expect(snap5.causal_edges.some((e) => e.cause === '부르기' && e.effect === '간식')).toBe(true);
    expect(snap5.neuro_introspection.dominant_drive.length).toBeGreaterThan(0);
    expect(snap5.neuro_introspection.drift_vector).toHaveLength(8);

    // Stage 5 Broca payload & Human Conversational Fluency fallback (strictly hides internal metrics & AI clichés!)
    const failFetch = vi.fn(async () => new Response('', { status: 503 }));
    const summaryText = '주제: 산책, 간식\n약속: 이따 공놀이 하자\n분위기: 다정하고 편하게 농담 주고받는 흐름';
    const s5In = buildBrocaInput('dog', snap5, true, {
      ownerUtterance: '지금 기분이 어때?',
      conversationSummary: summaryText,
      peerName: '나비',
    });
    const s5Local = await translateSpeech('broca', s5In, { fetcher: failFetch as unknown as typeof fetch });
    expect(s5Local.languageStage).toBe(5);
    expect(s5Local.text).toContain('이따 공놀이 하자');
    for (const leaked of ['RPE', 'sNPF', 'PPL1', 'dFB', 'x_hab', 'bond_depth', 'skepticism', '하신', '이해합니다', '도움이 필요']) {
      expect(s5Local.text).not.toContain(leaked);
    }

    const inspectFetch = vi.fn(async (_url: string, init?: RequestInit) => {
      const sent = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      expect(sent['languageStage']).toBe(5);
      expect(sent['conversationSummary']).toBe(summaryText);
      expect(Array.isArray(sent['causalEdges'])).toBe(true);
      expect((sent['causalEdges'] as unknown[]).length).toBeGreaterThan(0);
      expect(sent['neuroIntrospection']).toMatchObject({
        dominantDrive: snap5.neuro_introspection.dominant_drive,
      });
      return new Response(
        JSON.stringify({
          text: '네가 부르면 늘 간식 챙겨주던 게 떠올라서 괜히 기대되네. 아까 공놀이하자던 약속 안 잊었지?',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });
    const s5Llm = await translateSpeech('broca', s5In, {
      fetcher: inspectFetch as unknown as typeof fetch,
      useRemoteLlm: true,
    });
    expect(s5Llm.source).toBe('broca-llm');
    expect(s5Llm.languageStage).toBe(5);

    // BrainOverlay renders Lv.5 badge, Neuro Introspection & Causal Graph edges
    const view = await mount(<BrainOverlay snap={snap5} info={readConnectomeInfo()} inline />);
    expect(view.container.querySelector('[data-language-stage="5"]')?.textContent).toContain('Lv.5 초월적 자기인식');
    expect(view.container.querySelector('[data-neuro-introspection]')).not.toBeNull();
    expect(view.container.querySelector('[data-causal-graph]')).not.toBeNull();
    expect(view.container.querySelector('[data-causal-edge="부르기->간식"]')).not.toBeNull();
    expect(view.container.textContent).not.toContain('초파리');

    await view.unmount();
    sage.free();
  });

  it('runs broca-local v2 with Korean batchim josa, register rules, 0 remote API calls, 5-turn anti-repetition & Stage 0..5 outputs', async () => {
    // 1. Korean batchim-aware particle attachment (`attachJosa`) & dynamic register (`resolveRegister`)
    expect(attachJosa('맘마', '을/를')).toBe('맘마를');
    expect(attachJosa('맘마', '이/가')).toBe('맘마가');
    expect(attachJosa('맘마', '은/는')).toBe('맘마는');
    expect(attachJosa('맘마', '와/과')).toBe('맘마와');
    expect(attachJosa('맘마', '이랑/랑')).toBe('맘마랑');

    expect(attachJosa('공', '을/를')).toBe('공을');
    expect(attachJosa('공', '이/가')).toBe('공이');
    expect(attachJosa('공', '은/는')).toBe('공은');
    expect(attachJosa('공', '와/과')).toBe('공과');
    expect(attachJosa('공', '이랑/랑')).toBe('공이랑');

    expect(attachJosa('간식', '을/를')).toBe('간식을');
    expect(attachJosa('간식', '이/가')).toBe('간식이');
    expect(attachJosa('장난감', '이/가')).toBe('장난감이');
    expect(attachJosa('장난감', '을/를')).toBe('장난감을');

    expect(resolveRegister({ styleTokens: [], bondDepth: 0.2, skepticism: 0, x_hab: 0.9 })).toBe('polite');
    expect(resolveRegister({ styleTokens: ['주인님'], bondDepth: 0.85, skepticism: 0, x_hab: 0.9 })).toBe('polite');
    expect(resolveRegister({ styleTokens: [], bondDepth: 0.65, skepticism: 0, x_hab: 0.9 })).toBe('casual');
    expect(resolveRegister({ styleTokens: ['놀자'], bondDepth: 0.15, skepticism: 0, x_hab: 0.9 })).toBe('casual');
    expect(resolveRegister({ styleTokens: [], bondDepth: 0.8, skepticism: 0.62, x_hab: 0.9 })).toBe('grumpy');
    expect(resolveRegister({ styleTokens: [], bondDepth: 0.8, skepticism: 0.0, x_hab: 0.18 })).toBe('grumpy');

    // 2. Default `broca` mode makes ZERO calls to `/api/pets/broca` (both API and interactive UI)
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      throw new Error('fetch should never be called in default broca-local mode');
    });
    const explicitFetcher = vi.fn(async () => {
      throw new Error('fetcher should never be called without useRemoteLlm=true');
    });

    const pet = FlyPet.new_preset('dog', 990);
    pet.set_bond_depth(0.78);
    const snap = pet.step(0.05, 0, 0, 0, 0, ACTION.IDLE) as FlyPetSnapshot;
    const baseInput = buildBrocaInput('dog', snap, true, {
      ownerUtterance: '내일 산책 갈까?',
      dialogueHistory: [
        { role: 'user', text: '내일 같이 공원에 산책 가자!' },
        { role: 'pet', text: '좋아, 기대돼!' },
      ],
      conversationSummary: '주제: 산책, 간식\n약속: 내일 산책 가자\n분위기: 편안하고 다정한 대화',
    });

    const directOut = await translateBroca(
      { ...baseInput, languageStage: 5 },
      { fetcher: explicitFetcher as unknown as typeof fetch },
    );
    expect(directOut.source).toBe('broca-local');
    expect(directOut.text).toMatch(/산책|내일/);
    expect(explicitFetcher).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();

    // Interactive UI runs exclusively on WASM `gear-cortex` v0.8.1 Broca with 0 network requests & 0 template buttons
    const view = await mount(
      <FlyPetConnectomeControls islandId="local-v2" petId="pet-local" breed="시바견" userId="u-owner" />,
    );
    const pureBtn = view.container.querySelector<HTMLButtonElement>('[data-lang-mode="pure"]')!;
    expect(pureBtn.textContent?.trim()).toBe('브로카 뇌');
    expect(view.container.querySelector('[data-lang-mode="broca"]')).toBeNull();
    const chatInput = view.container.querySelector<HTMLInputElement>('.flypet-chat-input')!;
    const sendBtn = view.container.querySelector<HTMLButtonElement>('[data-flypet-chat-send]')!;
    await typeInput(chatInput, '내일 산책 가자');
    await act(async () => sendBtn.click());
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    const bubble = view.container.querySelector('[data-flypet-speech]');
    expect(bubble).not.toBeNull();
    expect(bubble?.textContent).toContain('브로카 v0.8.1');
    expect(bubble?.textContent).not.toContain('로컬 자연어');
    await view.unmount();

    // 3. Five consecutive identical turns produce 5 distinct utterances with ZERO metric/AI-cliché leaks
    resetLocalUtteranceHistory();
    const forbiddenLeaks = [
      'hunger',
      'RPE',
      'PPL1',
      'sNPF',
      'dFB',
      'x_hab',
      'bond_depth',
      'skepticism',
      'prediction_error',
      '하시는군요',
      '이해합니다',
      '도움이 필요하시면',
      '도움이 필요',
    ];
    const fiveTurnOutputs: string[] = [];
    for (let i = 0; i < 5; i++) {
      const res = await translateSpeech('broca', {
        ...baseInput,
        languageStage: 5,
        bondDepth: 0.78,
        hunger: 0.35,
        x_hab: 0.9,
        ppl1: 0.01,
        curiosity: 0.75,
        ownerUtterance: '내일 산책 갈까?',
        conversationSummary: '주제: 산책, 간식\n약속: 내일 산책 가자\n분위기: 편안함',
      });
      expect(res.source).toBe('broca-local');
      expect(res.text.length).toBeGreaterThan(6);
      for (const banned of forbiddenLeaks) {
        expect(res.text).not.toContain(banned);
      }
      fiveTurnOutputs.push(res.text);
    }
    expect(new Set(fiveTurnOutputs).size).toBe(5);
    expect(fetchSpy).not.toHaveBeenCalled();

    // 4. Stage 0 (babble) through Stage 5 (dream + broken expectation + promise recall + natural speech)
    resetLocalUtteranceHistory();
    const s0 = await translateBroca({ ...baseInput, languageStage: 0, hunger: 0.85, ownerUtterance: '' });
    expect(s0.languageStage).toBe(0);
    expect(s0.text.length).toBeLessThanOrEqual(12);

    const s1 = await translateBroca({
      ...baseInput,
      languageStage: 1,
      hunger: 0.85,
      learnedVocab: [{ label: '맘마', slot: 'Food', strength: 0.8 }],
      ownerUtterance: '',
    });
    expect(s1.languageStage).toBe(1);
    expect(s1.text).toContain('맘마');
    expect(s1.text.split(/\s+/).length).toBeLessThanOrEqual(3);

    const s2 = await translateBroca({
      ...baseInput,
      languageStage: 2,
      bondDepth: 0.2,
      hunger: 0.85,
      learnedVocab: [{ label: '간식', slot: 'Food', strength: 0.8 }],
      ownerUtterance: '',
    });
    expect(s2.languageStage).toBe(2);
    expect(s2.text).toMatch(/요[.!?…]?$/); // polite register for bondDepth < 0.35

    const s3 = await translateBroca({
      ...baseInput,
      languageStage: 3,
      bondDepth: 0.65,
      recentEpisodes: ['주인:장난감 물어오기'],
      ownerUtterance: '아까 뭐 했어?',
      curiosity: 0.8,
    });
    expect(s3.languageStage).toBe(3);
    expect(s3.text).toContain('장난감');
    expect(s3.text).toContain('?');

    const s4 = await translateBroca({
      ...baseInput,
      languageStage: 4,
      bondDepth: 0.8,
      anticipatedSlot: 'Food',
      semanticFacts: ['주인은_간식을_잘줌'],
      conversationSummary: '',
      ownerUtterance: '',
    });
    expect(s4.languageStage).toBe(4);
    expect(s4.text).toContain('간식');

    const s5 = await translateBroca({
      ...baseInput,
      languageStage: 5,
      bondDepth: 0.85,
      lastDream: '장난감 물어오기',
      expectationBroken: true,
      skepticism: 0.72,
      conversationSummary: '주제: 산책\n약속: 내일 산책 가자',
      ownerUtterance: '내일 산책 갈까?',
    });
    expect(s5.languageStage).toBe(5);
    expect(s5.text).toContain('꿈');
    expect(s5.text).toContain('내일 산책 가자');
    for (const banned of forbiddenLeaks) {
      expect(s5.text).not.toContain(banned);
    }
    expect(fetchSpy).not.toHaveBeenCalled();

    pet.free();
  });

  it('verifies v4.0.1 patches: speech wake stability, once-only dreams, POS filter, avian/aquatic/lerp rig fixes', async () => {
    // 1. POS filter blocks pronouns, adverbs, time words & predicate endings from josa slots
    for (const nonNoun of ['오늘', '내일', '어제', '이제', '지금', '우리', '너', '나', '여기', '저기', '좀', '그냥', '진짜', '지냈어', '배고파', '줄게', '쉬자', '피곤하네', '착하다']) {
      expect(isSafeNounForJosa(nonNoun)).toBe(false);
    }
    for (const noun of ['맘마', '공', '간식', '장난감', '산책']) {
      expect(isSafeNounForJosa(noun)).toBe(true);
    }

    // 2. Unlearned speech wakes a sleeping pet on frame 1 and stays awake >= 3s (60 frames)
    const mgr = new FlyPetManager();
    const sleeper = mgr.acquire('v401-sleep', 'pet-1', { breed: '시바견' });
    sleeper.set_sleep_pressure(0.62);
    let nowMs = 1000;
    const asleep = mgr.step('v401-sleep', 'pet-1', { dt: 0.05, ownerX: 0, ownerY: 0, userIdHash: 0, nowMs })!;
    expect(asleep.is_sleeping).toBe(true);

    mgr.hearPhrase('v401-sleep', 'pet-1', extractWordTokens('일어나!', 3));
    for (let f = 1; f <= 60; f++) {
      nowMs += 50;
      const s = mgr.step('v401-sleep', 'pet-1', { dt: 0.05, ownerX: 0, ownerY: 0, userIdHash: 0, nowMs })!;
      expect(s.is_sleeping).toBe(false);
    }

    // 3. lastDream is spoken at most ONCE per wake cycle and yields to hunger > 0.60
    resetLocalUtteranceHistory();
    const awakeSnap = mgr.getSnapshot('v401-sleep', 'pet-1')!;
    const baseIn = buildBrocaInput('dog', awakeSnap, true, { ownerUtterance: '안녕, 잘 지냈어?' });
    const dreamTurn1 = await translateBroca({
      ...baseIn,
      languageStage: 3,
      bondDepth: 0.7,
      hunger: 0.2,
      lastDream: '주인:장난감 물어오기',
    });
    expect(dreamTurn1.text).toContain('꿈');
    expect(dreamTurn1.text).not.toContain('지냈어는');

    const dreamTurn2 = await translateBroca({
      ...baseIn,
      languageStage: 3,
      bondDepth: 0.7,
      hunger: 0.2,
      lastDream: '주인:장난감 물어오기',
      ownerUtterance: '오늘 좀 피곤하네',
    });
    expect(dreamTurn2.text).not.toContain('꿈');
    expect(dreamTurn2.text).not.toContain('오늘이랑');

    resetLocalUtteranceHistory();
    const hungryOverDream = await translateBroca({
      ...baseIn,
      languageStage: 3,
      bondDepth: 0.7,
      hunger: 0.72,
      lastDream: '주인:장난감 물어오기',
      ownerUtterance: '배고파?',
    });
    expect(hungryOverDream.text).not.toContain('꿈');
    expect(hungryOverDream.text).not.toContain('배고파는');
    expect(hungryOverDream.text).not.toContain('배고파를');

    // 4. 3D Rig v4.0.1+: avian belly_up flutter hop (never upside-down) & sleep/cuddle floor clamp, smooth lerp
    const birdDef = getSpecies('bird');
    const dogDef = getSpecies('dog');
    const neutralSnap = {
      speed: 0,
      omega: 0,
      is_sleeping: false,
      sez_active: false,
      sez_osc: 0,
      vocal_active: false,
      cpg_wave: 0,
      food_amount: 0,
      is_darting: false,
    };

    const birdBelly = computeSpeciesPose(birdDef, { ...neutralSnap, affection_behavior: 'belly_up' }, 0, 0.05, 0.2);
    expect(birdBelly.blends?.belly).toBe(1);
    expect(birdBelly.bones.Root?.rotZ ?? 0).toBe(0);
    expect(birdBelly.bones.Body?.posY ?? 0).toBeGreaterThan(0.01);
    expect(birdBelly.bones.Body?.posY ?? 1).toBeLessThanOrEqual(0.06);

    const birdSleep = computeSpeciesPose(birdDef, { ...neutralSnap, is_sleeping: true }, 0, 0.05, 0.5);
    expect(birdSleep.bones.Body?.posY ?? -1).toBeGreaterThanOrEqual(-0.008);
    const birdCuddle = computeSpeciesPose(birdDef, { ...neutralSnap, affection_behavior: 'cuddle' }, 0, 0.05, 0.5);
    expect(birdCuddle.bones.Body?.posY ?? -1).toBeGreaterThanOrEqual(-0.008);

    // Stateful lerp via prevPose prevents 1-frame snap when entering belly_up or nudge
    const dogIdle = computeSpeciesPose(dogDef, { ...neutralSnap, affection_behavior: 'none' }, 0, 0.05, 0.0);
    const dogBellyStep1 = computeSpeciesPose(dogDef, { ...neutralSnap, affection_behavior: 'belly_up' }, 0, 0.05, 0.05, dogIdle);
    expect(dogBellyStep1.blends?.belly ?? 0).toBeGreaterThan(0.1);
    expect(dogBellyStep1.blends?.belly ?? 1).toBeLessThan(0.75);

    const dogNudgeStep1 = computeSpeciesPose(dogDef, { ...neutralSnap, affection_behavior: 'nudge' }, 0, 0.05, 0.22, dogIdle);
    expect(dogNudgeStep1.blends?.nudge ?? 0).toBeGreaterThan(0.1);
    expect(dogNudgeStep1.blends?.nudge ?? 1).toBeLessThan(0.75);

    // 5. v4.0.2 Korean collocations, keyword dedupe, and chibi Feline kinematics (loaf/head-bunt/S-tail)
    expect(COLLOCATION_VERB['간식']?.askWhen).toBe('줄 건데');
    expect(getCollocationVerb('맘마').desire).toBe('먹을래');
    expect(getCollocationVerb('산책').askWhen).toBe('갈 건데');
    expect(getCollocationVerb('공').askWhen).toBe('던져줄 건데');

    resetLocalUtteranceHistory();
    const dedupeIn = buildBrocaInput('dog', awakeSnap, true, {
      heardWord: '맘마',
      ownerUtterance: '맘마 줄까?',
    });
    const dedupeOut = await translateBroca({
      ...dedupeIn,
      languageStage: 3,
      bondDepth: 0.75,
      hunger: 0.2,
      matchedSlot: 'Food',
      learnedVocab: [{ label: '맘마', slot: 'Food', strength: 0.8 }],
    });
    expect((dedupeOut.text.match(/맘마/g) ?? []).length).toBeLessThanOrEqual(1);
    expect(dedupeOut.text).not.toContain('기억하고 있다는 걸');
    expect(dedupeOut.text).not.toContain('내가 배운');

    const catDef = getSpecies('cat');
    const catMotion = new PetMotion(catDef.modelConfig.gait!);
    const catBaseSignals = {
      speed: 0,
      heading: 0,
      epg_heading: 0,
      is_sleeping: false,
      sez_active: false,
      sez_osc: 0,
      lc10a: 0,
      pam: 0.05,
      cpg_wave: 0.4,
      vocal_active: false,
    };
    const catLoaf = computeSpeciesPose(catDef, { ...neutralSnap, affection_behavior: 'cuddle', valence: 0.6 }, 0, 0.05, 0.4);
    expect(catLoaf.blends?.cuddle).toBe(1);
    const catLoafPose = catMotion.update(0.1, { ...catBaseSignals, cuddle_blend: 1, belly_blend: 0 });
    expect(catLoafPose.forePlant).toBeGreaterThan(0.45);
    expect(catLoafPose.hindPlant).toBeGreaterThan(0.45);
    expect(catLoafPose.tailPitch).toBeGreaterThan(0.4);

    const catBunt = computeSpeciesPose(catDef, { ...neutralSnap, affection_behavior: 'nudge', valence: 0.6 }, 0, 0.05, 0.22);
    expect(catBunt.blends?.nudge).toBe(1);

    const catBelly = computeSpeciesPose(catDef, { ...neutralSnap, affection_behavior: 'belly_up', valence: 0.8 }, 0, 0.05, 0.5);
    expect(catBelly.blends?.belly).toBe(1);
    const catBellyPose = catMotion.update(0.1, { ...catBaseSignals, belly_blend: 1, cuddle_blend: 0 });
    expect(catBellyPose.forePlant).toBeGreaterThan(1.0);
    expect(catBellyPose.hindPlant).toBeGreaterThan(1.0);

    mgr.disposeAll();
  });

  it('supports v4.1 diploid genetics, 4 Primarchs, 3D phenotype morphology binding, generational breeding & inbreeding alerts', async () => {
    // 1. Spawn all 4 Primarchs via WASM API & inspect distinct phenotypes
    const solar = FlyPet.spawn_primarch(0);
    const luna = FlyPet.spawn_primarch(1);
    const terra = FlyPet.spawn_primarch(2);
    const aether = FlyPet.spawn_primarch(3);

    const phSolar = readPetPhenotype(solar);
    const phLuna = readPetPhenotype(luna);
    const phTerra = readPetPhenotype(terra);
    const phAether = readPetPhenotype(aether);

    expect(phSolar.primarch_name).toBe('PRIMARCH_SOLAR');
    expect(phLuna.primarch_name).toBe('PRIMARCH_LUNA');
    expect(phTerra.primarch_name).toBe('PRIMARCH_TERRA');
    expect(phAether.primarch_name).toBe('PRIMARCH_AETHER');

    expect(phSolar.morphology.coat_hex).not.toBe(phLuna.morphology.coat_hex);
    expect(phTerra.morphology.ear_droop).toBeGreaterThan(phSolar.morphology.ear_droop + 0.5);
    expect(phLuna.morphology.chubbiness).toBeGreaterThan(phSolar.morphology.chubbiness + 0.3);
    expect(phAether.morphology.tail_len).toBeGreaterThan(phTerra.morphology.tail_len + 0.5);
    expect(phSolar.morphology.stride_scale).toBeGreaterThan(phTerra.morphology.stride_scale + 0.2);

    // 2. Same Meshy GLB rig produces genuinely different 3D proportions & coat hue shift per genotype
    const makeMockGlb = () => {
      const root = new Group();
      const pelvis = new Bone();
      pelvis.name = 'pelvis';
      const tail = new Bone();
      tail.name = 'tail_1';
      pelvis.add(tail);
      root.add(pelvis);
      const geo = new BoxGeometry(0.3, 0.4, 0.5);
      const vc = geo.attributes.position!.count;
      geo.setAttribute('skinIndex', new Uint16BufferAttribute(new Uint16Array(vc * 4), 4));
      const w = new Float32Array(vc * 4);
      for (let i = 0; i < vc; i++) w[i * 4] = 1;
      geo.setAttribute('skinWeight', new Float32BufferAttribute(w, 4));
      const mesh = new SkinnedMesh(geo, new MeshStandardMaterial({ color: '#d8a26a' }));
      mesh.bind(new Skeleton([pelvis, tail]));
      root.add(mesh);
      return { rig: adaptGlbRig(root, { height: 0.62 }), mesh };
    };
    const { rig: rigSolar, mesh: meshSolar } = makeMockGlb();
    const { rig: rigLuna, mesh: meshLuna } = makeMockGlb();
    applyPhenotypeToGlbRig(rigSolar, phSolar, 1);
    applyPhenotypeToGlbRig(rigLuna, phLuna, 1);
    expect(rigLuna.bones.Body!.scale.x).toBeGreaterThan(rigSolar.bones.Body!.scale.x);
    const solarHue = ((meshSolar.material as MeshStandardMaterial).userData.__geneticUniforms as GeneticShaderUniforms).uCoatHueShift.value;
    const lunaHue = ((meshLuna.material as MeshStandardMaterial).userData.__geneticUniforms as GeneticShaderUniforms).uCoatHueShift.value;
    expect(solarHue).not.toBeCloseTo(lunaHue, 2);
    rigSolar.dispose();
    rigLuna.dispose();

    // 3. Direct WASM breed_with_peer + multi-pet FlyPetManager Gen 2 & inbred Gen 3 warning
    solar.set_peer_genetics_json(luna.export_state_json());
    const gen2Json = solar.breed_with_peer(BigInt(4141));
    const gen2Parsed = JSON.parse(gen2Json) as { generation: number; inbreeding_coeff: number };
    expect(gen2Parsed.generation).toBe(2);
    expect(gen2Parsed.inbreeding_coeff).toBeLessThan(0.25);

    const gen2Pet = FlyPet.from_state_json(gen2Json);
    const phGen2 = readPetPhenotype(gen2Pet);
    expect(phGen2.generation).toBe(2);
    expect(phGen2.parent_lineages).toEqual([phSolar.lineage_id, phLuna.lineage_id]);

    // Backcross Gen 2 x Parent Solar -> Gen 3 triggers inbreeding warning
    gen2Pet.set_peer_genetics_json(solar.export_state_json());
    const gen3Json = gen2Pet.breed_with_peer(BigInt(4142));
    const gen3Parsed = JSON.parse(gen3Json) as {
      generation: number;
      inbreeding_coeff: number;
      inbreeding_warning: boolean;
    };
    expect(gen3Parsed.generation).toBe(3);
    expect(gen3Parsed.inbreeding_coeff).toBeGreaterThanOrEqual(0.25);
    expect(gen3Parsed.inbreeding_warning).toBe(true);

    // 4. Multi-pet FlyPetManager breeding flow + BrainOverlay Gen badge
    const mgr = new FlyPetManager();
    mgr.acquire('island-gen', 'pet-a', { preset: 'cat' });
    mgr.acquire('island-gen', 'pet-b', { preset: 'cat' });
    mgr.applyPrimarch('island-gen', 'pet-a', 0);
    mgr.applyPrimarch('island-gen', 'pet-b', 1);
    const bred = mgr.breedWithPeer('island-gen', 'pet-a', { peerPetId: 'pet-b', seed: 55123 });
    expect(bred).not.toBeNull();
    expect(bred!.generation).toBe(2);
    expect(bred!.inbreedingWarning).toBe(false);
    expect(mgr.getPhenotype('island-gen', 'pet-a')?.generation).toBe(2);

    const snap = mgr.step('island-gen', 'pet-a', { dt: 0.05, ownerX: 0, ownerY: 0, userIdHash: 0 })!;
    expect(snap.generation).toBe(2);
    const view = await mount(
      <BrainOverlay snap={snap} info={readConnectomeInfo()} phenotype={bred!.childPhenotype} inline />,
    );
    expect(view.container.querySelector('[data-brain-generation]')?.textContent).toContain('Gen 2');
    await view.unmount();

    solar.free();
    luna.free();
    terra.free();
    aether.free();
    gen2Pet.free();
    mgr.disposeAll();
  });

  it('stops eating once satiated with leftover kibble and supports fill/empty bowl controls', async () => {
    // 1. Satiety hysteresis: hungry pet eats until full, leaves leftover kibble, and stays stopped.
    const cat = new FlyPet('cat');
    cat.reset_position(-1.4, 0.6, 0);
    cat.set_hunger(0.45);
    cat.set_food_bowl(-1.4, 0.6, 1.0);

    let ateTicks = 0;
    let stopped = false;
    let snap = cat.step(0.05, 0.5, 0, 0, 0, ACTION.IDLE) as FlyPetSnapshot;
    for (let i = 0; i < 160; i++) {
      snap = cat.step(0.05, 0.5, 0, 0, 0, ACTION.IDLE) as FlyPetSnapshot;
      if (snap.sez_active) ateTicks += 1;
      else if (ateTicks > 5) {
        stopped = true;
        break;
      }
    }
    expect(ateTicks).toBeGreaterThan(15);
    expect(stopped).toBe(true);
    expect(snap.hunger).toBeLessThanOrEqual(0.06);
    expect(snap.food_amount).toBeGreaterThan(0.4);

    // Next 10 seconds with leftover kibble: must NOT resume eating while full.
    let reentered = 0;
    for (let i = 0; i < 200; i++) {
      snap = cat.step(0.05, 0.5, 0, 0, 0, ACTION.IDLE) as FlyPetSnapshot;
      if (snap.sez_active) reentered += 1;
    }
    expect(reentered).toBe(0);
    cat.free();

    // 2. FlyPetConnectomeControls fill & empty bowl buttons update food_amount immediately.
    flyPetManager.acquire('bowl-island', 'pet-bowl', { preset: 'dog' });
    const view = await mount(
      <FlyPetConnectomeControls
        islandId="bowl-island"
        petId="pet-bowl"
        breed="시바견"
        userId="owner-1"
        treatTarget={[-1.4, 0.6]}
      />,
    );
    const fillBtn = view.container.querySelector<HTMLButtonElement>('[data-flypet-v2="fill-bowl"]')!;
    const emptyBtn = view.container.querySelector<HTMLButtonElement>('[data-flypet-v2="empty-bowl"]')!;
    expect(fillBtn).not.toBeNull();
    expect(emptyBtn).not.toBeNull();
    expect(emptyBtn.disabled).toBe(true);

    await act(async () => {
      fillBtn.click();
    });
    expect(flyPetManager.getSnapshot('bowl-island', 'pet-bowl')?.food_amount).toBeGreaterThan(0.95);
    expect(emptyBtn.disabled).toBe(false);

    await act(async () => {
      emptyBtn.click();
    });
    expect(flyPetManager.getSnapshot('bowl-island', 'pet-bowl')?.food_amount).toBeLessThan(0.01);
    expect(flyPetManager.getSnapshot('bowl-island', 'pet-bowl')?.sez_active).toBe(false);
    expect(emptyBtn.disabled).toBe(true);

    await view.unmount();
    flyPetManager.release('bowl-island', 'pet-bowl');
  });

  it('supports v4.2 4-channel orthogonal kinetics, 2.5s trace clicker UI, Meshy GLB genetic shader & auto-branched bone/FFD deformation', async () => {
    // 1. 4-Channel additive kinetics & genetic kinetics (chubbiness -> squash/roll, vigor -> tempo)
    const chubbyHop = computeEmergentChannelDelta({
      is_sleeping: false,
      sez_active: false,
      ch_locomotion: 1, // Hop
      ch_posture: 0,
      ch_head_vocal: 0,
      ch_style_amp: 1.0,
      motor_progress: 0.94, // near landing trough
      gene_chubbiness: 0.92,
      gene_vigor: 0.35,
    });
    const sleekHop = computeEmergentChannelDelta({
      is_sleeping: false,
      sez_active: false,
      ch_locomotion: 1,
      ch_posture: 0,
      ch_head_vocal: 0,
      ch_style_amp: 1.0,
      motor_progress: 0.94,
      gene_chubbiness: 0.12,
      gene_vigor: 0.35,
    });
    expect(chubbyHop.squashY).toBeLessThan(sleekHop.squashY);
    expect(Math.abs(chubbyHop.bodyRoll)).toBeGreaterThan(Math.abs(sleekHop.bodyRoll));

    // Orthogonal composition: SpinCw (2) + StandTall (5) + HeadTilt (1) simultaneously
    const comboFast = computeEmergentChannelDelta({
      is_sleeping: false,
      sez_active: false,
      ch_locomotion: 2,
      ch_posture: 5,
      ch_head_vocal: 1,
      ch_style_amp: 1.2,
      motor_progress: 0.45,
      gene_chubbiness: 0.5,
      gene_vigor: 0.9,
    });
    const comboSlow = computeEmergentChannelDelta({
      is_sleeping: false,
      sez_active: false,
      ch_locomotion: 2,
      ch_posture: 5,
      ch_head_vocal: 1,
      ch_style_amp: 1.2,
      motor_progress: 0.45,
      gene_chubbiness: 0.5,
      gene_vigor: 0.15,
    });
    expect(Math.abs(comboFast.bodyYaw)).toBeGreaterThan(Math.abs(comboSlow.bodyYaw));
    expect(comboFast.bodyPitch).toBeLessThan(-0.3);
    expect(comboFast.hindPlant).toBeGreaterThan(0.3);
    expect(comboFast.headRoll).toBeGreaterThan(0.3);
    expect(formatMotorComboKo(2, 5, 1)).toBe('우회전+일어서기+갸우뚱');
    expect(formatMotorComboKo(0, 0, 0)).toBe('대기');

    // 2. Meshy GLB Genetic PBR Shader (`onBeforeCompile`) + Skeleton vs Static Mesh FFD auto-branching
    const solar = FlyPet.spawn_primarch(0);
    const luna = FlyPet.spawn_primarch(1);
    const phSolar = readPetPhenotype(solar);
    const phLuna = readPetPhenotype(luna);
    const phAlbino = { ...phLuna, epistasis_mode: 'albino_mask' as const };

    // 2a. Rigged GLB (SkinnedMesh with pelvis, spine_1, head, ear_L, ear_R, fore_upper_L, tail_1) -> bone branch (uFfdEnabled=0)
    const riggedRoot = new Group();
    const pelvis = new Bone();
    pelvis.name = 'pelvis';
    pelvis.position.set(0, 0.28, 0);
    const spine = new Bone();
    spine.name = 'spine_1';
    const head = new Bone();
    head.name = 'head';
    head.position.set(0, 0.14, 0.18);
    const earL = new Bone();
    earL.name = 'ear_L';
    const earR = new Bone();
    earR.name = 'ear_R';
    head.add(earL, earR);
    const tail = new Bone();
    tail.name = 'tail_1';
    tail.position.set(0, 0.04, -0.2);
    const fl = new Bone();
    fl.name = 'fore_upper_L';
    fl.position.set(0.08, 0.2, 0.14);
    pelvis.add(spine, head, tail, fl);
    riggedRoot.add(pelvis);

    const skinGeo = new BoxGeometry(0.3, 0.5, 0.6);
    const vCount = skinGeo.attributes.position!.count;
    skinGeo.setAttribute('skinIndex', new Uint16BufferAttribute(new Uint16Array(vCount * 4), 4));
    const weights = new Float32Array(vCount * 4);
    for (let i = 0; i < vCount; i++) weights[i * 4] = 1;
    skinGeo.setAttribute('skinWeight', new Float32BufferAttribute(weights, 4));
    const skinMat = new MeshStandardMaterial({ color: '#d8a26a' });
    const skinned = new SkinnedMesh(skinGeo, skinMat);
    skinned.bind(new Skeleton([pelvis, spine, head, earL, earR, tail, fl]));
    riggedRoot.add(skinned);

    const rigged = adaptGlbRig(riggedRoot, { height: 0.62 });
    applyPhenotypeToGlbRig(rigged, phSolar, 1);
    expect(rigged.object.userData.__geneticDeformMode).toBe('bone');

    const clonedMat = skinned.material as MeshStandardMaterial;
    expect(clonedMat).not.toBe(skinMat);
    expect(clonedMat.userData.__geneticPatched).toBe(true);
    const boneUniforms = clonedMat.userData.__geneticUniforms as GeneticShaderUniforms;
    expect(boneUniforms.uFfdEnabled.value).toBe(0);

    // Invoke onBeforeCompile directly to verify GLSL injection keeps PBR map_fragment intact
    const mockShader = {
      uniforms: {},
      vertexShader: 'void main() {\n#include <begin_vertex>\n}',
      fragmentShader: 'void main() {\n#include <map_fragment>\n#include <dithering_fragment>\n}',
    } as unknown as WebGLProgramParametersWithUniforms;
    clonedMat.onBeforeCompile(mockShader, {} as WebGLRenderer);
    expect(mockShader.vertexShader).toContain('uFfdEnabled');
    expect(mockShader.vertexShader).toContain('uChubbiness');
    expect(mockShader.vertexShader).toContain('uStrideScale');
    expect(mockShader.vertexShader).toContain('uEarScale');
    expect(mockShader.fragmentShader).toContain('#include <map_fragment>');
    expect(mockShader.fragmentShader).toContain('uCoatHueShift');
    expect(mockShader.fragmentShader).toContain('uEpistasisMode');
    expect(mockShader.fragmentShader).toContain('uPatternAmp');
    expect(mockShader.fragmentShader).toContain('genRgb2Hsl');
    expect(mockShader.fragmentShader).toContain('genRim');

    const solarHue = boneUniforms.uCoatHueShift.value;
    const solarPelvisX = pelvis.scale.x;
    const solarLimbY = fl.scale.y;
    applyPhenotypeToGlbRig(rigged, phAlbino, 1);
    expect(boneUniforms.uEpistasisMode.value).toBe(2);
    expect(boneUniforms.uCoatHueShift.value).not.toBeCloseTo(solarHue, 2);
    expect(pelvis.scale.x).toBeGreaterThan(solarPelvisX); // Luna is chubbier than Solar on outermost torso joint
    expect(spine.scale.x).toBe(1); // Nested spine child does not double-compound torso swell
    expect(fl.scale.y).toBeLessThan(solarLimbY); // Solar has longer stride limbs than Luna
    rigged.dispose();

    // 2b. Static solid mesh (no skeleton, MeshPhysicalMaterial) -> auto-branches to Vertex FFD (uFfdEnabled=1)
    const staticRoot = new Group();
    const staticMat = new MeshPhysicalMaterial({ color: '#c48d56', roughness: 0.7 });
    const staticMesh = new Mesh(new BoxGeometry(0.4, 0.5, 0.6), staticMat);
    staticRoot.add(staticMesh);
    const staticRig = adaptGlbRig(staticRoot, { height: 0.62 });
    applyPhenotypeToGlbRig(staticRig, phLuna, 1);
    expect(staticRig.object.userData.__geneticDeformMode).toBe('ffd');
    const ffdMat = staticMesh.material as MeshPhysicalMaterial;
    const ffdUniforms = ffdMat.userData.__geneticUniforms as GeneticShaderUniforms;
    expect(ffdUniforms.uFfdEnabled.value).toBe(1);
    expect(ffdUniforms.uChubbiness.value).toBeCloseTo(phLuna.morphology.chubbiness, 3);
    expect(ffdUniforms.uStrideScale.value).toBeCloseTo(phLuna.morphology.stride_scale, 3);
    expect(ffdUniforms.uEarScale.value).toBeCloseTo(phLuna.morphology.ear_scale, 3);
    staticRig.dispose();

    // 3. WASM clicker_reward / clicker_correct + FlyPetConnectomeControls UI buttons & habit badges
    const aether = FlyPet.spawn_primarch(3);
    aether.hear_word(hashWord('돌아'), '돌아');
    const babSnap = aether.step(0.05, 0, 0, 0, 0, ACTION.IDLE) as FlyPetSnapshot;
    expect(babSnap.ch_style_amp).toBeGreaterThan(0.5);
    expect(
      (babSnap.ch_locomotion ?? 0) + (babSnap.ch_posture ?? 0) + (babSnap.ch_head_vocal ?? 0),
    ).toBeGreaterThan(0);
    const clickRes = aether.clicker_reward() as ClickerResult;
    expect(clickRes.affected).toBeGreaterThanOrEqual(1);
    expect(clickRes.delta_total).toBeGreaterThan(0);
    expect(clickRes.pam).toBeGreaterThanOrEqual(0.45);
    const corrRes = aether.clicker_correct() as ClickerResult;
    expect(corrRes.ppl1).toBeGreaterThanOrEqual(0.18);
    expect(corrRes.skepticism).toBeLessThanOrEqual(0.35);

    flyPetManager.acquire('v42-island', 'pet-clicker', { preset: 'dog' });
    flyPetManager.hearWord('v42-island', 'pet-clicker', hashWord('앉아'), '앉아');
    flyPetManager.step('v42-island', 'pet-clicker', {
      dt: 0.05,
      ownerX: 0,
      ownerY: 0,
      userIdHash: 0,
    });
    const view = await mount(
      <FlyPetConnectomeControls
        islandId="v42-island"
        petId="pet-clicker"
        breed="시바견"
        userId="owner-1"
      />,
    );
    const rewardBtn = view.container.querySelector<HTMLButtonElement>('[data-flypet-clicker="reward"]')!;
    const correctBtn = view.container.querySelector<HTMLButtonElement>('[data-flypet-clicker="correct"]')!;
    expect(rewardBtn?.textContent?.trim()).toBe('딸깍! 칭찬');
    expect(correctBtn?.textContent?.trim()).toBe('안돼');

    await act(async () => {
      rewardBtn.click();
    });
    const habitsAfterReward = flyPetManager.getSnapshot('v42-island', 'pet-clicker')?.motor_habits ?? [];
    expect(habitsAfterReward.length).toBeGreaterThanOrEqual(1);
    expect(view.container.querySelector('[data-motor-habit]')).not.toBeNull();

    await act(async () => {
      correctBtn.click();
    });
    expect(flyPetManager.getSnapshot('v42-island', 'pet-clicker')?.skepticism).toBeLessThanOrEqual(0.35);
    expect(view.container.querySelector('[data-clicker-feedback]')).not.toBeNull();

    // 4. Embedded genetics drawer live Primarch switching & guest permission guard
    const genToggle = view.container.querySelector<HTMLButtonElement>('[data-genetics-toggle]')!;
    await act(async () => {
      genToggle.click();
    });
    const lunaBtn = view.container.querySelector<HTMLButtonElement>('[data-primarch="1"]')!;
    await act(async () => {
      lunaBtn.click();
    });
    expect(flyPetManager.getPhenotype('v42-island', 'pet-clicker')?.primarch_id).toBe(1);
    await view.unmount();

    const guestView = await mount(
      <FlyPetConnectomeControls
        islandId="v42-island"
        petId="pet-clicker"
        breed="시바견"
        species="dog"
        petName="소금"
        userId="guest-2"
        isOwner={false}
        defaultLangMode="broca"
      />,
    );
    expect(guestView.container.querySelector('[data-genetics-toggle]')).toBeNull();
    expect(guestView.container.querySelector('[data-flypet-clicker="reward"]')).toBeNull();
    expect(guestView.container.querySelector('[data-flypet-v2="fill-bowl"]')).toBeNull();
    expect(guestView.container.querySelector('[data-flypet-action="2"]')).not.toBeNull();
    expect(guestView.container.querySelector('.flypet-chat-input')).not.toBeNull();
    await guestView.unmount();

    flyPetManager.release('v42-island', 'pet-clicker');
    solar.free();
    luna.free();
    aether.free();
  });

  it('supports island-wide roaming, house steering, 4.5s recall pulse, bowl coord sync & streamlined plain controls', async () => {
    const houseRect = { minX: -3.7, maxX: 3.7, minZ: -6.2, maxZ: 1.0 };
    const limits: IslandRoamLimits = {
      shoreRadiusAt: () => 28.0,
      shoreMargin: 2.6,
      rects: [houseRect],
      circles: [
        { x: -3.08, z: 3.35, radius: 0.58 },
        { x: -1.65, z: 3.69, radius: 0.20 },
      ],
    };

    // 1. Free roaming far beyond the old 2.25m yard box across the 28m island
    const [farX, farZ] = clampPetToIsland(14.5, 9.2, limits);
    expect(farX).toBeCloseTo(14.5, 4);
    expect(farZ).toBeCloseTo(9.2, 4);

    // 2. Clamped inside the shoreline margin
    const [shoreX, shoreZ] = clampPetToIsland(40, 0, limits);
    expect(Math.hypot(shoreX, shoreZ)).toBeLessThanOrEqual(25.41);

    // 3. Pushed cleanly outside the house footprint
    const [outX, outZ] = clampPetToIsland(0.2, -0.4, limits);
    expect(
      outX <= houseRect.minX || outX >= houseRect.maxX || outZ <= houseRect.minZ || outZ >= houseRect.maxZ,
    ).toBe(true);

    // 4. Eating standpoint (0.31m in front of bowl) stays unobstructed so SEZ chewing triggers cleanly
    const [eatX, eatZ] = clampPetToIsland(-1.93, 3.83, limits);
    expect(eatX).toBeCloseTo(-1.93, 4);
    expect(eatZ).toBeCloseTo(3.83, 4);

    // 5. Steers around the house box when straight line crosses it; straight line otherwise
    const [wpX, wpZ] = steerAroundRects(0, 4.0, 0, -9.0, [houseRect]);
    expect(Math.abs(wpX)).toBeGreaterThan(houseRect.maxX);
    expect(wpZ).toBeGreaterThanOrEqual(houseRect.minZ - 2);
    const [directX, directZ] = steerAroundRects(-8.0, 4.0, 8.0, 5.0, [houseRect]);
    expect(directX).toBe(8.0);
    expect(directZ).toBe(5.0);

    // 6. 4.5s CALL pulse, sliding recenter preserving valence, and bowl coordinate sync preserving kibble
    const mgr = new FlyPetManager();
    mgr.acquire('roam-island', 'pet-roam', { preset: 'dog', initialPos: [0, 0] });
    mgr.triggerAction('roam-island', 'pet-roam', ACTION.CALL, { nowMs: 1000 });
    expect(mgr.getActivePulseAction('roam-island', 'pet-roam', 3500)?.action).toBe(ACTION.CALL);
    expect(mgr.getActivePulseAction('roam-island', 'pet-roam', 6000)).toBeNull();

    mgr.fillFoodBowl('roam-island', 'pet-roam', 0.0, 0.0, 1.0);
    mgr.recenterLocalPosition('roam-island', 'pet-roam', 0.0, 0.0, 0.25);
    mgr.syncFoodBowlCoords('roam-island', 'pet-roam', 0.05, 0.02);
    const eatSnap = mgr.step('roam-island', 'pet-roam', {
      dt: 0.05,
      ownerX: 0.05,
      ownerY: 0.02,
      userIdHash: 42,
      nowMs: 6500,
    })!;
    // Standing within 0.20m of filled bowl at default hunger=0.25 engages SEZ eating cleanly!
    expect(eatSnap.sez_active).toBe(true);
    expect(eatSnap.food_amount).toBeLessThan(1.0);
    expect(eatSnap.food_amount).toBeGreaterThan(0.9);
    mgr.disposeAll();

    // 7. Streamlined plain controls: compact primary row + collapsible 더보기 drawer + smart bowl toggle
    flyPetManager.acquire('plain-island', 'pet-plain', { preset: 'dog' });
    flyPetManager.step('plain-island', 'pet-plain', { dt: 0.05, ownerX: 0, ownerY: 0, userIdHash: 1 });
    const onCall = vi.fn();
    const onFill = vi.fn();
    const plainView = await mount(
      <FlyPetConnectomeControls
        islandId="plain-island"
        petId="pet-plain"
        breed="시바견"
        userId="owner-1"
        plain
        onAction={onCall}
        onFillBowl={onFill}
      />,
    );
    // Secondary actions stay tucked away until 더보기 is toggled open
    expect(plainView.container.querySelector('[data-more-actions]')).toBeNull();
    expect(plainView.container.querySelector('[data-flypet-v2="toy-throw"]')).toBeNull();
    expect(plainView.container.querySelector('[data-flypet-action="5"]')).toBeNull();
    // Primary row has 부르기, 쓰다듬기, 밥 채우기, 칭찬, 안돼
    expect(plainView.container.querySelector('[data-flypet-action="1"]')?.textContent?.trim()).toBe('부르기');
    expect(plainView.container.querySelector('[data-flypet-v2="fill-bowl"]')?.textContent?.trim()).toBe('밥 채우기');

    await act(async () => {
      plainView.container.querySelector<HTMLButtonElement>('[data-flypet-action="1"]')!.click();
    });
    expect(onCall).toHaveBeenCalledWith(ACTION.CALL);

    await act(async () => {
      plainView.container.querySelector<HTMLButtonElement>('[data-flypet-v2="fill-bowl"]')!.click();
    });
    expect(onFill).toHaveBeenCalledTimes(1);
    // Smart bowl button switches to 밥 비우기 once filled
    expect(plainView.container.querySelector('[data-flypet-v2="empty-bowl"]')?.textContent?.trim()).toBe('밥 비우기');

    // Toggle 더보기 drawer open -> reveals secondary actions
    await act(async () => {
      plainView.container.querySelector<HTMLButtonElement>('[data-more-toggle]')!.click();
    });
    expect(plainView.container.querySelector('[data-more-actions]')).not.toBeNull();
    expect(plainView.container.querySelector('[data-flypet-v2="toy-throw"]')).not.toBeNull();
    expect(plainView.container.querySelector('[data-flypet-action="5"]')).not.toBeNull();

    await plainView.unmount();
    flyPetManager.release('plain-island', 'pet-plain');
  });

  it('enforces owner personal space, responsive "맘마" food cues, Gear-Torus language cortex, extensible multi-pet roster & full FlyPet panel', async () => {
    // 1. Owner-pet non-overlap geometry (never overlaps player avatar even when starting on top of player)
    const [sx, sz] = separateFromCircle(2.0, 3.0, 2.0, 3.0, 1.05, 0.5);
    expect(Math.hypot(sx - 2.0, sz - 3.0)).toBeCloseTo(1.05, 4);
    const [sx2, sz2] = separateFromCircle(2.2, 3.1, 2.0, 3.0, 1.05);
    expect(Math.hypot(sx2 - 2.0, sz2 - 3.0)).toBeGreaterThanOrEqual(1.049);
    const [tx, tz] = computeStandoffTarget(5.0, 3.0, 2.0, 3.0, 1.32);
    expect(tx).toBeCloseTo(3.32, 4);
    expect(tz).toBeCloseTo(3.0, 4);

    // 2. Pure-integer 6-prime torus role-filler binding & Korean stem normalization
    const role = encodeTorusCoord('ROLE:SUBJECT');
    const filler = encodeTorusCoord('사과');
    const bound = bindTorusRoleFiller(role, filler);
    const unbound = unbindTorusRole(bound, role);
    expect(torusMatchScore(unbound, filler)).toBe(6);
    expect(normalizeKoreanStem('맘마를')).toBe('맘마');
    expect(normalizeKoreanStem('맘마줘!')).toBe('맘마');
    expect(normalizeKoreanStem('산책가자')).toBe('산책');
    expect(classifyUtteranceIntent('맘마 먹자!').kind).toBe('food');
    expect(classifyUtteranceIntent('내 이름은 동현이야').kind).toBe('owner_name_teach');
    expect(classifyUtteranceIntent('사과는 과일이야').kind).toBe('fact_teach');

    // 3. Responsive "맘마" cue + pure `gear-cortex` v0.8.1 Broca emergent replies (ZERO hardcoded templates!)
    flyPetManager.acquire('cortex-island', 'pet-1', { preset: 'dog', displayName: '소금' });
    flyPetManager.step('cortex-island', 'pet-1', { dt: 0.05, ownerX: 0, ownerY: 0, userIdHash: 1 });
    flyPetManager.setHunger('cortex-island', 'pet-1', 0.08); // low hunger initially

    const emptyFoodRes = await converseWithIslandPet({
      islandId: 'cortex-island',
      petId: 'pet-1',
      species: 'dog',
      petName: '소금',
      utterance: '맘마!',
      langMode: 'broca',
      isOwner: true,
      userId: 'u-1',
    });
    expect(emptyFoodRes?.intent.kind).toBe('food');
    expect(emptyFoodRes?.cortexTalk).not.toBeNull();
    expect(emptyFoodRes?.cortexTalk?.all_ch24_stable).toBe(true);
    // Exact 1:1 single-path match: UI reply MUST equal WASM Broca emergent utterance (zero template wrapping!)
    expect(emptyFoodRes?.reply.text).toBe(emptyFoodRes?.cortexTalk?.utterance.trim());
    expect(emptyFoodRes?.reply.text.length).toBeGreaterThan(0);
    expect(emptyFoodRes?.reply.text).not.toContain('밥 채우기 눌러');
    const cueAfterEmpty = flyPetManager.getFoodCueState('cortex-island', 'pet-1');
    expect(cueAfterEmpty.fillSeq).toBeGreaterThanOrEqual(1);
    expect(cueAfterEmpty.cueActive).toBe(true);

    // Fill bowl preserving coords & say "맘마 먹자!" -> boosts appetite & emits pure WASM Broca utterance!
    flyPetManager.fillFoodBowlPreservingCoords('cortex-island', 'pet-1', 1.0, { stimulateAppetite: true });
    const fullFoodRes = await converseWithIslandPet({
      islandId: 'cortex-island',
      petId: 'pet-1',
      species: 'dog',
      petName: '소금',
      utterance: '맘마 먹자!',
      langMode: 'broca',
      isOwner: true,
      userId: 'u-1',
    });
    expect(fullFoodRes?.reply.text).toBe(fullFoodRes?.cortexTalk?.utterance.trim());
    expect(fullFoodRes?.snapshot?.hunger).toBeGreaterThanOrEqual(0.24);
    expect(fullFoodRes?.snapshot?.food_amount).toBeGreaterThan(0.5);

    // Multi-clause teaching stores ownerName & facts in 6-prime torus memory while replying strictly via WASM Broca
    const multiLearn = await converseWithIslandPet({
      islandId: 'cortex-island',
      petId: 'pet-1',
      species: 'dog',
      petName: '소금',
      utterance: '내 이름은 동현이야. 사과는 빨갛고 달콤한 가을 과일이야',
      langMode: 'pure',
      isOwner: true,
      userId: 'u-1',
    });
    expect(multiLearn?.reply.source).toBe('pure');
    expect(multiLearn?.reply.text).toBe(multiLearn?.cortexTalk?.utterance.trim());
    expect(multiLearn?.memory.ownerName).toBe('동현');
    expect(multiLearn?.memory.facts.some((f) => f.subject === '사과' && f.object.includes('가을 과일'))).toBe(true);
    expect(multiLearn?.cortexTalk?.all_ch24_stable).toBe(true);

    // Clearing speech hides the bubble cleanly (returns null, zero residual template!)
    flyPetManager.setSpeech('cortex-island', 'pet-1', '', 'broca', 0);
    expect(flyPetManager.getSpeech('cortex-island', 'pet-1')).toBeNull();

    // Real-time owner style learning persists through WASM cortex JSON export/import round-trip!
    for (const line of [
      '오늘 기분이 좋아요',
      '같이 산책 가요',
      '강아지 공놀이 해요',
      '물놀이 정말 재미있어요',
    ]) {
      const turn = await converseWithIslandPet({
        islandId: 'cortex-island',
        petId: 'pet-1',
        species: 'dog',
        petName: '소금',
        utterance: line,
        langMode: 'pure',
        isOwner: true,
        userId: 'u-1',
      });
      expect(turn?.cortexTalk?.all_ch24_stable).toBe(true);
      expect(turn?.reply.text).toBe(turn?.cortexTalk?.utterance.trim());
    }
    flyPetManager.flushSave('cortex-island', 'pet-1');
    const persistedCortexJson = window.localStorage.getItem('mogaesup.flypet.cortex2.v1.cortex-island.pet-1');
    expect(persistedCortexJson).not.toBeNull();
    const persistedCortex = JSON.parse(persistedCortexJson!) as {
      cortex?: { lang?: { owner_style?: { owner_turns_seen?: number; owner_eos_endings?: Record<string, number> } } };
    };
    expect(persistedCortex.cortex?.lang?.owner_style?.owner_turns_seen).toBeGreaterThanOrEqual(4);
    expect(Object.keys(persistedCortex.cortex?.lang?.owner_style?.owner_eos_endings ?? {}).length).toBeGreaterThan(0);

    // 4. Dogs-only extensible multi-pet catalog (19 shipped dog breeds + custom .glb registration + multi-dog roster)
    const builtin = getPetCatalog();
    expect(builtin.length).toBe(19);
    expect(builtin.every((c) => c.species === 'dog')).toBe(true);

    const custom = registerCustomPetModel({
      name: '북극여우강아지',
      species: 'dog',
      modelUrl: '/gltf/pets/custom-fox.glb',
    });
    expect(getPetCatalog().some((c) => c.slug === custom.slug)).toBe(true);

    let roster = emptyIslandRoster();
    const corgiEntry = builtin.find((c) => c.slug === 'welsh-corgi')!;
    const pomEntry = builtin.find((c) => c.slug === 'pomeranian')!;
    roster = addCompanionToRoster('cortex-island', roster, { entry: corgiEntry, name: '코기' }).roster;
    roster = addCompanionToRoster('cortex-island', roster, { entry: pomEntry, name: '포메' }).roster;
    expect(roster.companions).toHaveLength(2);
    roster = applyAppearanceInRoster('cortex-island', roster, 'primary-1', true, custom);
    const mounted = buildMountedIslandPets(
      {
        id: 'primary-1',
        name: '소금',
        breed: '시바견',
        species: 'dog',
        modelUrl: '/gltf/pets/shiba-inu.glb',
        thumbnailUrl: null,
        emoji: '🐶',
        fedToday: false,
        pattedToday: false,
        careDays: 3,
      },
      roster,
    );
    expect(mounted).toHaveLength(3);
    expect(mounted[0]!.modelUrl).toBe('/gltf/pets/custom-fox.glb');
    roster = removeCompanionFromRoster('cortex-island', roster, roster.companions[0]!.id);
    expect(roster.companions).toHaveLength(1);

    // 5. Full island panel mode exposes 2 clean sub-tabs (교감·대화 & 유전자·관리) — NO hunger/bladder sliders, NO X-Ray!
    const fullView = await mount(
      <FlyPetConnectomeControls
        islandId="cortex-island"
        petId="pet-1"
        breed="시바견"
        species="dog"
        petName="소금"
        userId="u-1"
        defaultLangMode="pure"
        fullPanel
      />,
    );
    expect(fullView.container.querySelector('[data-flypet-metrics]')).not.toBeNull();
    expect(fullView.container.querySelector('[data-flypet-extra="absent"]')).not.toBeNull();
    expect(fullView.container.querySelector('[data-quick-phrase="맘마"]')).not.toBeNull();
    expect(fullView.container.querySelector('[data-pet-subtab="care"]')).toBeNull();
    expect(fullView.container.querySelector('[data-pet-subtab="xray"]')).toBeNull();
    expect(fullView.container.querySelector('[aria-label="배고픔 수치"]')).toBeNull();
    expect(fullView.container.querySelector('[aria-label="배변 수치"]')).toBeNull();
    expect(fullView.container.querySelector('.flypet-brain-overlay')).toBeNull();

    // Switch to 유전자·관리 tab -> genetics + manual save + reset exist
    await act(async () => {
      fullView.container.querySelector<HTMLButtonElement>('[data-pet-subtab="genetics"]')!.click();
    });
    expect(fullView.container.querySelector('[data-embed-genetics]')).not.toBeNull();
    expect(fullView.container.querySelector('[data-flypet-save]')).not.toBeNull();
    expect(fullView.container.querySelector('[data-flypet-reset]')).not.toBeNull();

    await fullView.unmount();
    flyPetManager.release('cortex-island', 'pet-1');
  });

  it('embeds real gear-cortex v0.7 Broca + affordances + social bonding + 3D island physics in WASM & UI', async () => {
    // 1. Verify 3D island affordance physics: rolling/bouncing ball, water cove, grass zones, curiosity grid
    const ball = createInitialBallState();
    const limits = {
      shoreRadiusAt: () => 22,
      shoreMargin: 2.5,
      rects: [{ minX: -3.7, maxX: 3.7, minZ: -6.2, maxZ: 1.0 }],
      circles: [],
    };
    kickIslandBallState(ball, 1, 0.5, 4.0, 2.8, 'user', 0);
    const startX = ball.x;
    let peakY = ball.y;
    for (let i = 0; i < 40; i++) {
      stepIslandBallPhysics(ball, 0.03, limits, limits.rects);
      if (ball.y > peakY) peakY = ball.y;
    }
    expect(ball.x).toBeGreaterThan(startX + 0.5);
    expect(peakY).toBeGreaterThan(ISLAND_BALL_RADIUS + 0.15);

    expect(inspectWaterProximity(WATER_ZONE.x, WATER_ZONE.z).inWater).toBe(true);
    expect(inspectGrassProximity(GRASS_ZONES[0]!.x, GRASS_ZONES[0]!.z).inGrass).toBe(true);
    expect(inspectNearestProp(ISLAND_PROPS[0]!.x, ISLAND_PROPS[0]!.z).prop.kind).toBe(1);

    const grid = new IslandCuriosityGrid();
    const initialNovelty = grid.observe(0, 4, 0.5);
    let visitedNovelty = initialNovelty;
    for (let i = 0; i < 12; i++) visitedNovelty = grid.observe(0, 4, 0.5);
    expect(visitedNovelty).toBeLessThan(initialNovelty);
    const [cx, cz] = grid.pickCuriousGoal(0, 4, limits, () => 0.42);
    expect(Math.hypot(cx, cz - 4)).toBeGreaterThan(1.5);

    // 2. Verify real gear-cortex v0.7 embedded inside WASM FlyPet: autonomous affordances, bonding, Broca talk & persistence
    flyPetManager.acquire('v07-island', 'dog-1', { preset: 'dog', displayName: '보리' });
    flyPetManager.step('v07-island', 'dog-1', { dt: 0.05, ownerX: 0, ownerY: 0, userIdHash: 11 });

    // Trigger ball play affordance
    const ballDec = flyPetManager.stepPetEnv(
      'v07-island',
      'dog-1',
      { ball_dist: 0.35, ball_speed: 3.1, ball_interaction: true, allow_speak: true },
      { force: true },
    );
    expect(ballDec).not.toBeNull();
    expect(ballDec!.all_ch24_stable).toBe(true);
    expect(ballDec!.ca3_engrams).toBeGreaterThan(0);
    expect(ballDec!.broca_synapses).toBeGreaterThan(0);

    // Trigger shallow water wading & grass sniffing affordances
    const waterDec = flyPetManager.stepPetEnv(
      'v07-island',
      'dog-1',
      { in_water: true, water_dist: 0, novelty: 0.85, allow_speak: true },
      { force: true },
    );
    expect(waterDec?.all_ch24_stable).toBe(true);
    const grassDec = flyPetManager.stepPetEnv(
      'v07-island',
      'dog-1',
      { in_grass: true, grass_dist: 0, novelty: 0.9, allow_speak: true },
      { force: true },
    );
    expect(grassDec?.all_ch24_stable).toBe(true);

    // Accumulate peer dog social bonding across multiple encounters
    let bondStart = 0;
    let bondEnd = 0;
    for (let i = 0; i < 6; i++) {
      const socialDec = flyPetManager.stepPetEnv(
        'v07-island',
        'dog-1',
        {
          peer_id_hash: 777123,
          peer_dist: 0.85,
          peer_activity: PET_ACTION.BALL_PLAY,
          peer_interaction: true,
          allow_speak: true,
        },
        { force: true },
      );
      if (i === 0) bondStart = socialDec?.peer_bond_q8 ?? 0;
      bondEnd = socialDec?.peer_bond_q8 ?? 0;
      expect(socialDec?.all_ch24_stable).toBe(true);
    }
    expect(bondEnd).toBeGreaterThan(bondStart);
    expect(bondEnd).toBeGreaterThan(20);

    // Real Broca v0.7 /talk closed loop updates synapses & emits emergent Korean speech
    const talkRes = flyPetManager.talkWithCortex('v07-island', 'dog-1', '공 굴리면서 물놀이 같이 하자');
    expect(talkRes).not.toBeNull();
    expect(talkRes!.utterance.trim().length).toBeGreaterThan(0);
    expect(talkRes!.all_ch24_stable).toBe(true);
    expect(talkRes!.broca_synapses).toBeGreaterThan(0);

    // Freeform conversation uses embedded Broca v0.7 & kicks ball on play intent
    const kickBefore = flyPetManager.getBallKickSeq('v07-island', 'dog-1');
    const chatPlay = await converseWithIslandPet({
      islandId: 'v07-island',
      petId: 'dog-1',
      species: 'dog',
      petName: '보리',
      utterance: '공 굴리고 같이 놀자!',
      langMode: 'pure',
      isOwner: true,
      userId: 'u-1',
    });
    expect(chatPlay?.reply.text.trim().length).toBeGreaterThan(0);
    expect(flyPetManager.getBallKickSeq('v07-island', 'dog-1')).toBeGreaterThan(kickBefore);

    // Left pet panel renders live cognitive pills + kick-ball + peer invite controls cleanly
    let peerToggled = false;
    const view = await mount(
      <FlyPetConnectomeControls
        islandId="v07-island"
        petId="dog-1"
        breed="시바견"
        species="dog"
        petName="보리"
        userId="u-1"
        defaultLangMode="pure"
        fullPanel
        peerActive={false}
        onTogglePeer={() => {
          peerToggled = true;
        }}
      />,
    );
    expect(view.container.querySelector('[data-cortex-action]')).not.toBeNull();
    expect(view.container.querySelector('[data-cortex-broca]')).not.toBeNull();
    expect(view.container.querySelector('[data-flypet-v2="kick-ball"]')).not.toBeNull();
    expect(view.container.querySelector('[data-interact-peer-toggle]')).not.toBeNull();

    const seqBeforeClick = flyPetManager.getBallKickSeq('v07-island', 'dog-1');
    await act(async () => {
      view.container.querySelector<HTMLButtonElement>('[data-flypet-v2="kick-ball"]')!.click();
      view.container.querySelector<HTMLButtonElement>('[data-interact-peer-toggle]')!.click();
    });
    expect(flyPetManager.getBallKickSeq('v07-island', 'dog-1')).toBeGreaterThan(seqBeforeClick);
    expect(peerToggled).toBe(true);

    await view.unmount();
    flyPetManager.release('v07-island', 'dog-1');
  });
});
