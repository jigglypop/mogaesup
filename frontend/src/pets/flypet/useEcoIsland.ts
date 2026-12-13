/**
 * React hook & coordinate/roster bridge integrating the 24/7 `primarch-eco-server` WebSocket
 * directly into mogaesup.com's real 3D personal island (`SajuPage` / `CareGarden` / `CareCard`).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { HomeCare } from '../../saju/care';
import {
  EcoWsClient,
  resolveEcoWsUrl,
  type EcoConnectionStatus,
  type EcoDogState,
  type EcoFoodKind,
  type EcoIslandState,
} from './ecoWsClient';
import {
  buildMountedIslandPets,
  getPetCatalog,
  type IslandPetRoster,
  type MountedIslandPet,
  type PetCatalogEntry,
} from './petRoster';

export interface EcoIslandActions {
  readonly spawnDog: (name: string, stage?: 0 | 1) => boolean;
  readonly dropFood: (xMeters: number, zMeters: number, kind?: EcoFoodKind) => boolean;
  readonly callDog: (xMeters: number, zMeters: number, dogId?: string) => boolean;
  readonly ownerChat: (text: string, targetDogId?: string) => boolean;
}

export interface UseEcoIslandResult {
  readonly state: EcoIslandState | null;
  readonly status: EcoConnectionStatus;
  readonly detail: string | null;
  readonly actions: EcoIslandActions;
}

/** Mounted pet entry enriched with optional live 24/7 server `EcoDogState`. */
export type SyncedIslandPet = MountedIslandPet & {
  readonly ecoDog?: EcoDogState;
};

/** Center and scale mapping `primarch-eco-server` `[-4m..+4m]` strictly onto the open sunny front meadow (clear of HOUSE_RECTS z <= 1.0). */
const ECO_WORLD_ORIGIN_X = 0.0;
const ECO_WORLD_ORIGIN_Z = 6.2;
const ECO_WORLD_SCALE = 1.15;

/** Convert `primarch-eco-server` Q8.8 coordinates (`256 = 1.0 m`) into mogaesup 3D island `(x, z)` metres. */
export function ecoToIslandWorld(xQ8: number, zQ8: number): [number, number] {
  const ex = xQ8 / 256;
  const ez = zQ8 / 256;
  return [
    ECO_WORLD_ORIGIN_X + ex * ECO_WORLD_SCALE,
    ECO_WORLD_ORIGIN_Z + ez * ECO_WORLD_SCALE,
  ];
}

/** Convert mogaesup 3D island `(x, z)` metres back into `primarch-eco-server` `[-3.8..+3.8]` metres. */
export function islandWorldToEco(wx: number, wz: number): [number, number] {
  const ex = (wx - ECO_WORLD_ORIGIN_X) / ECO_WORLD_SCALE;
  const ez = (wz - ECO_WORLD_ORIGIN_Z) / ECO_WORLD_SCALE;
  return [
    Math.max(-3.8, Math.min(3.8, ex)),
    Math.max(-3.8, Math.min(3.8, ez)),
  ];
}

const ECO_APPEARANCE_PREFIX = 'mogaesup.eco.appearances.v1.';

export function loadEcoAppearances(islandId: string): Record<string, string> {
  try {
    if (typeof window === 'undefined') return {};
    const raw = window.localStorage.getItem(`${ECO_APPEARANCE_PREFIX}${islandId}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export function saveEcoAppearance(islandId: string, dogKey: string, slug: string): void {
  try {
    if (typeof window === 'undefined') return;
    const cur = loadEcoAppearances(islandId);
    cur[dogKey] = slug;
    window.localStorage.setItem(`${ECO_APPEARANCE_PREFIX}${islandId}`, JSON.stringify(cur));
  } catch {
    // Ignore storage quota / privacy errors
  }
}

export function weatherEmojiOf(kind: string | undefined): string {
  switch (kind) {
    case 'Rain':
      return '🌧️';
    case 'Snow':
      return '❄️';
    case 'Cloudy':
      return '☁️';
    default:
      return '☀️';
  }
}

/**
 * Merge live 24/7 `primarch-eco-server` dogs with the island's adopted pet & 19-breed 3D Meshy catalog.
 * Every server dog receives a real rigged 3D GLB dog breed model on mogaesup.com's real 3D island.
 */
export function buildSyncedIslandPets(
  islandId: string,
  primaryPet: HomeCare['pet'],
  roster: IslandPetRoster,
  ecoDogs: readonly EcoDogState[] | null | undefined,
  appearanceMap?: Record<string, string>,
): readonly SyncedIslandPet[] {
  const localMounted = buildMountedIslandPets(primaryPet, roster);
  if (!ecoDogs || ecoDogs.length === 0) {
    return localMounted;
  }

  const catalog = getPetCatalog();
  const appearances = appearanceMap ?? loadEcoAppearances(islandId);
  const pickBreed = (dog: EcoDogState, idx: number): PetCatalogEntry | null => {
    const byId = appearances[dog.dog_id] ?? appearances[dog.name];
    if (byId) {
      const hit = catalog.find((c) => c.slug === byId);
      if (hit) return hit;
    }
    const localComp = roster.companions.find((c) => c.name === dog.name);
    if (localComp) {
      const hit = catalog.find((c) => c.slug === localComp.slug || c.modelUrl === localComp.modelUrl);
      if (hit) return hit;
    }
    if (idx === 0 && localMounted[0]) {
      const hit = catalog.find(
        (c) => c.modelUrl === localMounted[0]!.modelUrl || c.slug === localMounted[0]!.slug,
      );
      if (hit) return hit;
    }
    if (catalog.length === 0) return null;
    const seed = Math.abs((dog.genome_bits | 0) + idx * 7);
    const preferredSlugs = ['shiba-inu', 'bichon-frise', 'welsh-corgi', 'pomeranian', 'golden-retriever', 'samoyed'];
    if (idx < preferredSlugs.length) {
      const pref = catalog.find((c) => c.slug === preferredSlugs[idx]);
      if (pref) return pref;
    }
    return catalog[seed % catalog.length] ?? catalog[0] ?? null;
  };

  return ecoDogs.map((dog, idx): SyncedIslandPet => {
    const primary = idx === 0 ? primaryPet : null;
    const chosen = pickBreed(dog, idx);
    const localFallback = idx === 0 ? localMounted[0] : undefined;
    return {
      id: dog.dog_id,
      name: dog.name,
      breed: chosen?.name ?? localFallback?.breed ?? '시바견',
      species: 'dog',
      modelUrl: chosen?.modelUrl ?? localFallback?.modelUrl ?? '/gltf/pets/shiba-inu.glb',
      thumbnailUrl: chosen?.thumbnailUrl ?? localFallback?.thumbnailUrl ?? null,
      emoji: '🐶',
      fedToday: primary?.fedToday ?? dog.physiology.total_meals_eaten > 0,
      pattedToday: primary?.pattedToday ?? false,
      careDays: primary?.careDays ?? (dog.stage === 1 ? 7 : 1),
      ...(chosen?.slug ? { slug: chosen.slug } : {}),
      isPrimary: idx === 0,
      ecoDog: dog,
    };
  });
}

function hasUrgentEcoStateChange(prev: EcoIslandState | null, next: EcoIslandState): boolean {
  if (!prev) return true;
  if (prev.dogs.length !== next.dogs.length) return true;
  if (prev.weather.kind !== next.weather.kind || prev.weather.temp_c_x10 !== next.weather.temp_c_x10) return true;
  if (prev.resources.length !== next.resources.length) return true;
  const prevLastSeq = prev.events[prev.events.length - 1]?.seq ?? 0;
  const nextLastSeq = next.events[next.events.length - 1]?.seq ?? 0;
  if (prevLastSeq !== nextLastSeq) return true;
  for (let i = 0; i < next.dogs.length; i++) {
    const a = prev.dogs[i];
    const b = next.dogs[i]!;
    if (
      !a ||
      a.dog_id !== b.dog_id ||
      a.name !== b.name ||
      a.stage !== b.stage ||
      a.last_utterance !== b.last_utterance ||
      a.physiology.is_sleeping !== b.physiology.is_sleeping
    ) {
      return true;
    }
  }
  return false;
}

function shouldAutoConnectEcoWs(): boolean {
  if (typeof window === 'undefined') return false;
  const envUrl = (import.meta.env as Record<string, string | undefined>)?.['VITE_ECO_WS_URL'];
  if (envUrl && envUrl.trim().length > 0) return true;
  const qs = new URLSearchParams(window.location.search);
  // The optional live pet service requires a configured endpoint or an explicit opt-in.
  return qs.get('eco') === '1';
}

/**
 * Subscribe to the live 24/7 `primarch-eco-server` WebSocket for `islandId`.
 * Throttles passive 10 Hz server deltas to prevent 3D scene React re-render storms while still
 * propagating roster, weather, resource, and speech/event updates instantaneously.
 */
export function useEcoIsland(islandId: string | null): UseEcoIslandResult {
  const [state, setState] = useState<EcoIslandState | null>(null);
  const [status, setStatus] = useState<EcoConnectionStatus>('disconnected');
  const [detail, setDetail] = useState<string | null>(null);
  const clientRef = useRef<EcoWsClient | null>(null);
  const latestCommittedRef = useRef<EcoIslandState | null>(null);
  const lastCommitMsRef = useRef<number>(0);

  useEffect(() => {
    if (!islandId || typeof window === 'undefined' || typeof WebSocket === 'undefined' || !shouldAutoConnectEcoWs()) {
      clientRef.current?.disconnect();
      clientRef.current = null;
      latestCommittedRef.current = null;
      lastCommitMsRef.current = 0;
      setState(null);
      setStatus('disconnected');
      setDetail(null);
      return undefined;
    }
    latestCommittedRef.current = null;
    lastCommitMsRef.current = 0;
    const url = resolveEcoWsUrl(islandId);
    const client = new EcoWsClient(
      url,
      (next) => {
        const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
        const urgent = hasUrgentEcoStateChange(latestCommittedRef.current, next);
        if (urgent || now - lastCommitMsRef.current >= 2000) {
          latestCommittedRef.current = next;
          lastCommitMsRef.current = now;
          setState(next);
        }
      },
      (st, det) => {
        setStatus((prev) => (prev === st ? prev : st));
        const nextDet = det ?? null;
        setDetail((prev) => (prev === nextDet ? prev : nextDet));
      },
    );
    clientRef.current = client;
    client.connect();
    return () => {
      client.disconnect();
      if (clientRef.current === client) {
        clientRef.current = null;
      }
    };
  }, [islandId]);

  const spawnDog = useCallback((name: string, stage: 0 | 1 = 0) => {
    return clientRef.current?.spawnDog(name, stage) ?? false;
  }, []);
  const dropFood = useCallback((xMeters: number, zMeters: number, kind: EcoFoodKind = 'treat') => {
    return clientRef.current?.dropFood(xMeters, zMeters, kind) ?? false;
  }, []);
  const callDog = useCallback((xMeters: number, zMeters: number, dogId?: string) => {
    return clientRef.current?.callDog(xMeters, zMeters, dogId) ?? false;
  }, []);
  const ownerChat = useCallback((text: string, targetDogId?: string) => {
    return clientRef.current?.ownerChat(text, targetDogId) ?? false;
  }, []);

  const actions = useMemo<EcoIslandActions>(
    () => ({ spawnDog, dropFood, callDog, ownerChat }),
    [spawnDog, dropFood, callDog, ownerChat],
  );

  return { state, status, detail, actions };
}
