/**
 * Extensible dog-only multi-pet catalog & per-island mounted pet roster for mogaesup.
 *
 * - Exposes all 19 shipped Meshy 3D dog models from `breeds.json`.
 * - Supports registering additional custom `.glb`/`.gltf` dog models at runtime (`registerCustomPetModel`).
 * - Persists each island's mounted companion dogs and live appearance swaps under
 *   `mogaesup.island.roster.v1.${islandId}` so multiple dogs can roam, socialize, and breed together.
 */
import MESHY_BREEDS from '../breeds.json';
import type { HomeCare } from '../../saju/care';
import type { FlyPetPreset, PrimarchId } from './flypetClient';

export interface PetCatalogEntry {
  readonly slug: string;
  readonly name: string;
  readonly species: FlyPetPreset;
  readonly modelUrl: string;
  readonly thumbnailUrl: string | null;
  readonly emoji: string;
  readonly isCustom?: boolean;
}

export interface MountedCompanionPet {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly breed: string;
  readonly species: FlyPetPreset;
  readonly modelUrl: string;
  readonly thumbnailUrl: string | null;
  readonly emoji: string;
  readonly primarchId?: PrimarchId;
  readonly careDays: number;
}

export interface PrimaryPetAppearance {
  readonly slug: string;
  readonly breed: string;
  readonly species: FlyPetPreset;
  readonly modelUrl: string;
  readonly thumbnailUrl: string | null;
  readonly emoji: string;
}

export interface IslandPetRoster {
  readonly primaryAppearance: PrimaryPetAppearance | null;
  readonly companions: readonly MountedCompanionPet[];
  readonly activePetId: string | null;
}

export type MountedIslandPet = NonNullable<HomeCare['pet']> & {
  readonly isPrimary: boolean;
  readonly slug?: string;
  readonly primarchId?: PrimarchId;
  readonly isVisitorPet?: boolean;
  readonly visitorOwnerName?: string;
};

export const MAX_ISLAND_COMPANIONS = 50;

const ROSTER_STORAGE_PREFIX = 'mogaesup.island.roster.v1.';
const CUSTOM_CATALOG_KEY = 'mogaesup.pet.customCatalog.v1';

export function speciesEmoji(_species?: FlyPetPreset): string {
  return '🐶';
}

export function speciesLabelKo(_species?: FlyPetPreset): string {
  return '강아지';
}

const BUILTIN_CATALOG: readonly PetCatalogEntry[] = MESHY_BREEDS
  .filter((entry) => entry.species === 'dog')
  .map((entry) => ({
    slug: entry.slug,
    name: entry.name,
    species: 'dog' as const,
    modelUrl: entry.model,
    thumbnailUrl: entry.thumbnail ?? null,
    emoji: '🐶',
    isCustom: false,
  }));

function loadCustomCatalog(): PetCatalogEntry[] {
  try {
    if (typeof window === 'undefined') return [];
    const raw = window.localStorage.getItem(CUSTOM_CATALOG_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: PetCatalogEntry[] = [];
    for (const item of parsed) {
      if (
        item &&
        typeof item.slug === 'string' &&
        typeof item.name === 'string' &&
        typeof item.modelUrl === 'string'
      ) {
        out.push({
          slug: item.slug,
          name: item.name,
          species: 'dog',
          modelUrl: item.modelUrl,
          thumbnailUrl: typeof item.thumbnailUrl === 'string' ? item.thumbnailUrl : null,
          emoji: '🐶',
          isCustom: true,
        });
      }
    }
    return out;
  } catch {
    return [];
  }
}

function saveCustomCatalog(entries: readonly PetCatalogEntry[]): void {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(CUSTOM_CATALOG_KEY, JSON.stringify(entries));
  } catch {
    // Ignore quota/privacy errors
  }
}

/** Return all mountable 3D dog models: 19 built-in Meshy dog breeds + any custom-registered models. */
export function getPetCatalog(): readonly PetCatalogEntry[] {
  const custom = loadCustomCatalog();
  if (custom.length === 0) return BUILTIN_CATALOG;
  const builtinSlugs = new Set(BUILTIN_CATALOG.map((b) => b.slug));
  return [...BUILTIN_CATALOG, ...custom.filter((c) => !builtinSlugs.has(c.slug))];
}

/** Validate a custom GLB/GLTF model URL (relative `/gltf/...` or https URL ending in `.glb`/`.gltf`). */
export function isValidPetModelUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  if (!/\.(glb|gltf)(\?.*)?$/i.test(trimmed)) return false;
  return trimmed.startsWith('/') || /^https?:\/\//i.test(trimmed);
}

/** Register an extensible custom 3D `.glb`/`.gltf` dog model into the catalog. */
export function registerCustomPetModel(input: {
  name: string;
  species?: FlyPetPreset;
  modelUrl: string;
  thumbnailUrl?: string | null;
}): PetCatalogEntry {
  const cleanName = input.name.trim().slice(0, 20);
  const cleanUrl = input.modelUrl.trim();
  if (!cleanName) throw new Error('모델 이름을 입력해 주세요.');
  if (!isValidPetModelUrl(cleanUrl)) {
    throw new Error('올바른 .glb 또는 .gltf 모델 경로를 입력해 주세요.');
  }
  const slugBase = cleanName
    .toLowerCase()
    .replace(/[^a-z0-9가-힣]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'custom-dog';
  const slug = `custom-${slugBase}-${Date.now().toString(36).slice(-4)}`;
  const entry: PetCatalogEntry = {
    slug,
    name: cleanName,
    species: 'dog',
    modelUrl: cleanUrl,
    thumbnailUrl: input.thumbnailUrl?.trim() || null,
    emoji: '🐶',
    isCustom: true,
  };
  const next = [...loadCustomCatalog(), entry];
  saveCustomCatalog(next);
  return entry;
}

export function findCatalogEntryByUrlOrSlug(modelUrl?: string | null, slug?: string | null): PetCatalogEntry | null {
  const catalog = getPetCatalog();
  if (slug) {
    const bySlug = catalog.find((c) => c.slug === slug);
    if (bySlug) return bySlug;
  }
  if (modelUrl) {
    const byUrl = catalog.find((c) => c.modelUrl === modelUrl);
    if (byUrl) return byUrl;
  }
  return null;
}

export function rosterStorageKey(islandId: string): string {
  return `${ROSTER_STORAGE_PREFIX}${islandId}`;
}

export function emptyIslandRoster(): IslandPetRoster {
  return {
    primaryAppearance: null,
    companions: [],
    activePetId: null,
  };
}

export function loadIslandRoster(islandId: string): IslandPetRoster {
  try {
    if (typeof window === 'undefined') return emptyIslandRoster();
    const raw = window.localStorage.getItem(rosterStorageKey(islandId));
    if (!raw) return emptyIslandRoster();
    const parsed = JSON.parse(raw) as Partial<IslandPetRoster>;
    const companions: MountedCompanionPet[] = Array.isArray(parsed.companions)
      ? parsed.companions
          .filter(
            (c): c is MountedCompanionPet =>
              Boolean(c) &&
              typeof c.id === 'string' &&
              typeof c.name === 'string' &&
              typeof c.modelUrl === 'string' &&
              c.species === 'dog',
          )
          .slice(0, MAX_ISLAND_COMPANIONS)
      : [];
    const pa = parsed.primaryAppearance;
    const primaryAppearance: PrimaryPetAppearance | null =
      pa &&
      typeof pa.slug === 'string' &&
      typeof pa.breed === 'string' &&
      typeof pa.modelUrl === 'string' &&
      pa.species === 'dog'
        ? pa
        : null;
    return {
      primaryAppearance,
      companions,
      activePetId: typeof parsed.activePetId === 'string' ? parsed.activePetId : null,
    };
  } catch {
    return emptyIslandRoster();
  }
}

export function saveIslandRoster(islandId: string, roster: IslandPetRoster): void {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(rosterStorageKey(islandId), JSON.stringify(roster));
  } catch {
    // Ignore quota/privacy errors
  }
}

/** Add an additional companion pet (from the 31-model catalog or a custom GLB) onto the island. */
export function addCompanionToRoster(
  islandId: string,
  roster: IslandPetRoster,
  input: { entry: PetCatalogEntry; name: string; primarchId?: PrimarchId },
): { roster: IslandPetRoster; added: MountedCompanionPet } {
  if (roster.companions.length >= MAX_ISLAND_COMPANIONS) {
    throw new Error(`추가 펫은 최대 ${MAX_ISLAND_COMPANIONS}마리까지 함께 키울 수 있어요.`);
  }
  const cleanName = input.name.trim().slice(0, 16) || input.entry.name;
  const id = `mount:${input.entry.slug}:${Date.now().toString(36)}:${roster.companions.length + 1}`;
  const added: MountedCompanionPet = {
    id,
    name: cleanName,
    slug: input.entry.slug,
    breed: input.entry.name,
    species: input.entry.species,
    modelUrl: input.entry.modelUrl,
    thumbnailUrl: input.entry.thumbnailUrl,
    emoji: input.entry.emoji,
    ...(input.primarchId !== undefined ? { primarchId: input.primarchId } : {}),
    careDays: 1,
  };
  const next: IslandPetRoster = {
    ...roster,
    companions: [...roster.companions, added],
    activePetId: added.id,
  };
  saveIslandRoster(islandId, next);
  return { roster: next, added };
}

/** Remove an additional locally-mounted companion pet (never touches the primary server pet). */
export function removeCompanionFromRoster(
  islandId: string,
  roster: IslandPetRoster,
  companionId: string,
): IslandPetRoster {
  const remaining = roster.companions.filter((c) => c.id !== companionId);
  const next: IslandPetRoster = {
    ...roster,
    companions: remaining,
    activePetId: roster.activePetId === companionId ? null : roster.activePetId,
  };
  saveIslandRoster(islandId, next);
  return next;
}

/** Rename an additional locally-mounted companion pet. */
export function renameCompanionInRoster(
  islandId: string,
  roster: IslandPetRoster,
  companionId: string,
  nextName: string,
): IslandPetRoster {
  const trimmed = nextName.trim().slice(0, 16);
  if (!trimmed) return roster;
  const next: IslandPetRoster = {
    ...roster,
    companions: roster.companions.map((c) => (c.id === companionId ? { ...c, name: trimmed } : c)),
  };
  saveIslandRoster(islandId, next);
  return next;
}

/** Swap the 3D model/breed appearance of either the primary pet or a mounted companion live. */
export function applyAppearanceInRoster(
  islandId: string,
  roster: IslandPetRoster,
  targetPetId: string,
  isPrimary: boolean,
  entry: PetCatalogEntry,
): IslandPetRoster {
  const next: IslandPetRoster = isPrimary
    ? {
        ...roster,
        primaryAppearance: {
          slug: entry.slug,
          breed: entry.name,
          species: entry.species,
          modelUrl: entry.modelUrl,
          thumbnailUrl: entry.thumbnailUrl,
          emoji: entry.emoji,
        },
      }
    : {
        ...roster,
        companions: roster.companions.map((c) =>
          c.id === targetPetId
            ? {
                ...c,
                slug: entry.slug,
                breed: entry.name,
                species: entry.species,
                modelUrl: entry.modelUrl,
                thumbnailUrl: entry.thumbnailUrl,
                emoji: entry.emoji,
              }
            : c,
        ),
      };
  saveIslandRoster(islandId, next);
  return next;
}

/** Combine the server primary pet (with optional appearance override) and all mounted companions into one live list. */
export function buildMountedIslandPets(
  primaryPet: HomeCare['pet'],
  roster: IslandPetRoster,
): readonly MountedIslandPet[] {
  const out: MountedIslandPet[] = [];
  if (primaryPet) {
    const ov = roster.primaryAppearance;
    out.push({
      ...primaryPet,
      ...(ov
        ? {
            breed: ov.breed,
            species: ov.species,
            modelUrl: ov.modelUrl,
            thumbnailUrl: ov.thumbnailUrl,
            emoji: ov.emoji,
            slug: ov.slug,
          }
        : {
            slug: findCatalogEntryByUrlOrSlug(primaryPet.modelUrl)?.slug,
          }),
      isPrimary: true,
    });
  }
  for (const comp of roster.companions) {
    out.push({
      id: comp.id,
      name: comp.name,
      breed: comp.breed,
      species: comp.species,
      modelUrl: comp.modelUrl,
      thumbnailUrl: comp.thumbnailUrl,
      emoji: comp.emoji,
      fedToday: false,
      pattedToday: false,
      careDays: comp.careDays,
      slug: comp.slug,
      ...(comp.primarchId !== undefined ? { primarchId: comp.primarchId } : {}),
      isPrimary: false,
    });
  }
  return out;
}
