import './saju.css';

import { Fragment, lazy, Suspense, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';

import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';

import { sajuApi, socialApi } from '../api/endpoints';
import type { HomeVisibility, HouseChoice, ProfileChanges, TerrainBlock, TerrainCell, User } from '../api/types';
import { useAuth } from '../auth/AuthProvider';
import { useSignInPath } from '../auth/signIn';
import { NeighborActions, NeighborsTab, useNeighbors } from '../minihome/Ilchons';
import { Loading } from '../pages/Loading';
import { useStored } from '../minihome/stored';
import { Brand, PageShell, TopActions } from '../shell/Shell';
import { Icon } from '../ui/icons';
import { compatOf } from './compat';
import { careApi, useHomeCare, type HomeCare } from './care';
import { treeDay, useChristmasTree } from './christmas';
import { keyOf, pillarsOf, readingOf as chartOf, type Birth } from './engine';
import { flagDesignOf, itemId, MOST_ITEMS, useDecor } from './decor';
import { forgetLegacyHome, readLegacyHome, useMinihome, type Minihome } from './minihome';
import { profileOf, withHouse, type Profile } from './profile';
import type { Resident } from './residents';
import { chartPath, editPath, homePath, routeOf, villagePath, waveOf, ziweiPath } from './routes';
import type { StageFlag } from './scene/Flag';
import { frameOf, NO_INSET, type Inset, type Spot } from './scene/frames';
import type { GuestNote } from './scene/GuestPlaques';
import { Stage, type StageBridge, type StageHandle, type StageHome } from './scene/Stage';
import { HOME_BEACH, useBeachTrip } from './scene/surfBeach';
import { ISLANDS } from './scene/terrain';
import { BeachControls } from './ui/BeachControls';
import { DecorLayer } from './scene/Decor';
import { BeachBoat } from './scene/BeachBoat';
import { Walkers, type WalkerControl } from './scene/Walkers';
import { SELF, useVillageRoom, type Action } from './live';
import { TalkBar } from './ui/TalkBar';
import { ChartPanel } from './ui/ChartPanel';
import { HomePanel, type Bridge } from './ui/HomePanel';
import { CareCard } from './ui/CareCard';
import { CareGarden, type PeerGardenPet, type ToiletGuideOrder } from './scene/CareGarden';
import {
  MAX_YARD_ITEMS,
  defaultIslandYardLayout,
  loadIslandYardLayout,
  saveIslandYardLayout,
  yardItemMeta,
  type IslandYardLayout,
  type YardPlacementKind,
} from './scene/yardPlayground';
import { CARE_YARD } from './scene/estate/layout';
import {
  ACTION,
  PRIMARCH_PRESETS,
  fetchPrimarchBinary,
  flyPetManager,
  hashUserId,
  inferPresetFromBreed,
  type PrimarchId,
} from '../pets/flypet/flypetClient';
import { converseWithIslandPet } from '../pets/flypet/petCortexLexicon';
import {
  addCompanionToRoster,
  applyAppearanceInRoster,
  buildMountedIslandPets,
  loadIslandRoster,
  removeCompanionFromRoster,
  renameCompanionInRoster,
  saveIslandRoster,
  type IslandPetRoster,
  type PetCatalogEntry,
} from '../pets/flypet/petRoster';
import {
  buildSyncedIslandPets,
  islandWorldToEco,
  loadEcoAppearances,
  saveEcoAppearance,
  useEcoIsland,
  weatherEmojiOf,
} from '../pets/flypet/useEcoIsland';
import { ChristmasTree, TREE_TALL } from './scene/ChristmasTree';
import { estateHomeOf, landingsOf } from './scene/estateHome';
import { ChristmasCard, ChristmasComposer, ChristmasLetter, useTreeDesk } from './ui/ChristmasCard';
import { Onboarding } from './ui/Onboarding';
import { DecorCard, GiveFlagCard, type DecorSection, type Placing } from './ui/DecorCard';
import { ElementShelf } from './ui/ElementShelf';
import { CompatGiftCard } from './ui/CompatGiftCard';
import { PictureCard, PictureView, usePicture } from './ui/Picture';
import { PhotoBoardCard } from './ui/PhotoBoardCard';
import { HousePicker } from './ui/HousePicker';
import { TerrainPicker, type Brush } from './ui/TerrainPicker';
import { MOST_LEVELS } from './tiles';
import { PixelIcon } from './ui/PixelIcon';
import { Making, ReadingCard, useReading } from './ui/Reading';
import { SavePicture } from './ui/SavePicture';
import { SaveReport } from './ui/SaveReport';
import { FlagCard, VillagePanel } from './ui/VillagePanel';
import { FLAG_SPOT, flagRaised, plotsOf } from './village';

/** The 명반 comes with the first 자미두수 tab opened: most visits never open it. */
const ZiweiPanel = lazy(() => import('./ui/ZiweiPanel').then((module) => ({ default: module.ZiweiPanel })));

const token = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
/** How much one press of a zoom button brings the picture closer. */
const ZOOM_STEP = 1.3;
/** No cells painted another terrain. */
const NO_TILES: readonly TerrainCell[] = [];
const NO_BLOCKS: readonly TerrainBlock[] = [];
/** No lines hung on the 기념 방명록 yet (another 섬's are not this one's). */
const NO_NOTES: readonly GuestNote[] = [];
/** Default photo board orientation when placed on the island. */
const BOARD_SPOT_TURN = Math.PI / 4;
/** On one's own 섬 there is no bridge to show. */
const NO_BRIDGE: Bridge = { compat: null, canShow: false, shown: false, onShow: () => {} };

/** The house a key of {@link Village}'s names (`style|roof|accent`), none for the empty key. */
function houseOfKey(key: string): HouseChoice | null {
  if (!key) return null;
  const [style, roof, accent] = key.split('|') as [HouseChoice['style'], HouseChoice['roof'], string];
  return { style, roof, accent: (accent || null) as HouseChoice['accent'] };
}

/** A resident's chart, or null for a stored birth this version cannot read. */
function profileOrNull(resident: Resident): Profile | null {
  try {
    return profileOf(resident.birth);
  } catch {
    return null;
  }
}

/**
 * How much of the canvas, which fills the window, lies under the page's own pieces: the top bar, the open panel (a
 * column at the right, or a sheet at the bottom) and the dock. The picture is fitted to what they leave. Measured from
 * the page as it is laid out: `host` is the page's element while it is in the document, so the measuring starts with
 * it (a render that only redirects has none) and again with the one that takes its place.
 */
function useCover(host: HTMLElement | null, panelOpen: boolean, petPanelOpen: boolean): Inset {
  const [cover, setCover] = useState<Inset>(NO_INSET);
  useLayoutEffect(() => {
    if (!host) return undefined;
    const measure = () => {
      const all = host.getBoundingClientRect();
      if (all.width === 0 || all.height === 0) return;
      const box = (selector: string) => host.querySelector(selector)?.getBoundingClientRect() ?? null;
      const bar = box('.mg-topbar');
      const dock = box('.mg-saju-dock');
      const panel = panelOpen ? box('.mg-saju-panel') : null;
      const petPanel = petPanelOpen ? box('.mg-saju-pet-panel') : null;
      const next = { top: bar ? bar.bottom - all.top : 0, right: 0, bottom: dock ? all.bottom - dock.top : 0, left: 0 };
      // A column stands beside the picture; a sheet, which runs the width of the window, lies under the picture.
      if (panel && panel.width < all.width * 0.7) next.right = all.right - panel.left;
      else if (panel) next.bottom = Math.max(next.bottom, all.bottom - panel.top);
      if (petPanel && petPanel.width > 0) {
        if (petPanel.width < all.width * 0.7) next.left = Math.max(0, petPanel.right - all.left);
        else next.bottom = Math.max(next.bottom, all.bottom - petPanel.top);
      }
      setCover((current) => (current.top === next.top && current.right === next.right && current.bottom === next.bottom && current.left === next.left ? current : next));
    };
    measure();
    let rafId = 0;
    const scheduleMeasure = () => {
      if (rafId !== 0) return;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        measure();
      });
    };
    if (typeof ResizeObserver !== 'function') {
      return () => {
        if (rafId !== 0) cancelAnimationFrame(rafId);
      };
    }
    const observer = new ResizeObserver(scheduleMeasure);
    observer.observe(host);
    for (const selector of ['.mg-saju-panel', '.mg-saju-pet-panel', '.mg-saju-dock']) {
      const element = host.querySelector(selector);
      if (element) observer.observe(element);
    }
    return () => {
      if (rafId !== 0) cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, [host, panelOpen, petPanelOpen]);
  return cover;
}

/**
 * Whether the canvas has drawn `username`'s village (it marks itself with whose, see Stage): `host` is the page's
 * element, as for {@link useCover}. Once drawn it stays drawn, for as long as the page shows that 섬.
 */
function useDrawn(host: HTMLElement | null, username: string): boolean {
  const [drawn, setDrawn] = useState<string | null>(null);
  const seen = drawn === username;
  useEffect(() => {
    if (!host || seen) return undefined;
    const check = () => {
      const canvas = host.querySelector<HTMLElement>('.mg-saju-canvas[data-drawn]');
      if (canvas?.dataset['drawn'] === username) setDrawn(username);
    };
    check();
    if (typeof MutationObserver !== 'function') return undefined;
    const observer = new MutationObserver(check);
    observer.observe(host, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-drawn'] });
    return () => observer.disconnect();
  }, [host, seen, username]);
  return seen;
}

/**
 * Whether the story panel starts open: on a phone, upright or on its side, it would cover most of the picture. (The
 * same sizes at which saju.css lays the phone's sheet and the short window's column.)
 */
const panelFits = () => typeof matchMedia !== 'function' || !matchMedia('(max-width: 720px), (max-height: 500px)').matches;

/**
 * `/@username/*`: a member's 섬. The village's canvas fills the window (the member's 사주 home among their
 * 이웃'), and over it float the title and a panel with the story of what the address shows: the home, its chart, or
 * the village.
 */
export default function SajuPage({ username, rest }: { username: string; rest: string }) {
  const { user } = useAuth();
  const signIn = useSignInPath();
  const { search } = useLocation();
  const { state, build, demolish, open, saveProfile, changeAvatar } = useMinihome(username);
  // The 섬 on the page, and the address it was shown for. Going to another 섬 keeps it until the next one has been read:
  // the canvas, its renderer and every shader it has made stay, and the islands both villages share stay built (see
  // Stage, which makes the next village ready out of sight). Its panel waits meanwhile.
  const shown = useRef<{ minihome: Minihome; rest: string; search: string } | null>(null);
  if (state.status === 'ready') shown.current = { minihome: state.minihome, rest, search };
  if (state.status === 'failed') shown.current = null;
  if (state.status === 'loading' && !shown.current) return <Loading />;
  if (state.status === 'failed') {
    // Somewhere else to go: the viewer's own home, unless it is the one that could not be read, or the way in.
    const away = user ? (user.username === username ? null : { to: homePath(user.username), label: '내 집' }) : { to: signIn, label: '로그인' };
    return (
      <PageShell title="섬">
        <section className="mg-glass mg-panel mg-notice">
          <h1 className="mg-title">
            {state.code === 404 ? '없는 섬이에요' : state.code === 403 ? '주인이 닫아 둔 섬이에요' : '섬을 불러오지 못했어요'}
          </h1>
          {/* The heading already says why for a home that is missing or closed, and when no answer came at all. */}
          {state.code !== 404 && state.code !== 403 && state.code !== 0 && <p className="mg-muted">{state.message}</p>}
          {away && (
            <div className="mg-row">
              <Link className="mg-btn is-primary" to={away.to}>
                {away.label}
              </Link>
            </div>
          )}
        </section>
      </PageShell>
    );
  }
  const page = shown.current!;
  return (
    <Village
      minihome={page.minihome}
      viewer={user}
      rest={page.rest}
      search={page.search}
      waiting={state.status === 'loading'}
      onBuild={build}
      onDemolish={demolish}
      onVisibility={open}
      onProfile={saveProfile}
      onAvatar={changeAvatar}
    />
  );
}

function Village({ minihome, viewer, rest, search, waiting, onBuild, onDemolish, onVisibility, onProfile, onAvatar }: {
  minihome: Minihome;
  viewer: User | null;
  rest: string;
  search: string;
  /** The next 섬 is being read: this one's panel waits, and its village stays on the canvas until it comes. */
  waiting: boolean;
  onBuild: (name: string, birth: Birth) => Promise<void>;
  onDemolish: () => Promise<void>;
  onVisibility: (visibility: HomeVisibility, consent?: boolean) => Promise<void>;
  onProfile: (changes: ProfileChanges) => Promise<void>;
  onAvatar: (image: string | null) => Promise<void>;
}) {
  const { view, owner, village: others, mine } = minihome;
  const { username, ownerName } = view.profile;
  // A visitor reads the chart (and the 궁합 drawn from it) once the owner has agreed to share it; the house stands anyway.
  const chartShared = view.isOwner || view.profile.sajuShareConsent !== false;
  const navigate = useNavigate();
  const neighbors = useNeighbors(view, viewer);
  // The page's element, kept in state: what measures the page follows the element that is in the document.
  const [world, setWorld] = useState<HTMLDivElement | null>(null);
  const stage = useRef<StageHandle>(null);
  // Whether the panel starts open is the window's to say, and what the viewer chose since is kept for that kind of
  // window: folding a phone's sheet does not fold a wide window's column.
  const [fits] = useState(panelFits);
  const [panelOpen, setPanelOpen] = useStored<boolean>(fits ? 'saju:panel' : 'saju:sheet', fits);
  // Dedicated Left Pet Panel: starts open when arriving directly at `?view=pet`, otherwise closed with left Pet tab ready.
  const [petPanelOpen, setPetPanelOpen] = useState<boolean>(() => new URLSearchParams(search).get('view') === 'pet');
  // The 명반 is twelve palaces of stars: its panel can be widened for them, and stays as it was left.
  const [roomy, setRoomy] = useStored<boolean>('saju:ziwei-wide', false);
  const cover = useCover(world, panelOpen, petPanelOpen);
  // Folding and opening take the keyboard along: the button pressed goes away with the press, and focus goes to the
  // one that undoes it.
  const panelId = useId();
  const petPanelId = useId();
  const decorId = useId();
  const folder = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const pressed = useRef(false);
  const showPanel = (open: boolean) => {
    pressed.current = true;
    setPanelOpen(open);
    if (!fits && open) setPetPanelOpen(false);
  };
  const showPetPanel = useCallback(
    (open: boolean) => {
      setPetPanelOpen(open);
      if (!fits && open) setPanelOpen(false);
    },
    [fits, setPanelOpen],
  );
  useEffect(() => {
    if (!pressed.current) return;
    pressed.current = false;
    (panelOpen ? folder : opener).current?.focus();
  }, [panelOpen]);
  useEffect(() => {
    if (new URLSearchParams(search).get('view') === 'pet') {
      setPetPanelOpen(true);
    }
  }, [search]);

  // What the owner has placed on the 섬 (see decor), and the house they chose: the decor says it once read, the
  // village until then.
  const decor = useDecor(username, view.isOwner ? view.profile.ownerId : null);
  const chosenHouse = decor.decor ? (decor.decor.house ?? null) : (owner?.house ?? null);
  const houseKey = chosenHouse ? `${chosenHouse.style}|${chosenHouse.roof}|${chosenHouse.accent ?? ''}` : '';
  // Everyone with a home here and what their chart gives, each house as its owner chose it. An answer to an 이웃
  // request or a line in the guestbook leaves these as they are, and with them the homes the canvas draws; so does a
  // save of the decor that keeps the house as it was.
  const host = useMemo(() => {
    const profile = owner && profileOrNull(owner);
    return owner && profile ? { resident: owner, chart: profile.house, profile: withHouse(profile, houseOfKey(houseKey)) } : null;
  }, [owner, houseKey]);
  const around = useMemo(
    () => others.flatMap((resident) => {
      const profile = profileOrNull(resident);
      return profile ? [{ resident, profile: withHouse(profile, resident.house), bridged: resident.neighbour, closed: !resident.visitable, shared: resident.shared }] : [];
    }),
    [others],
  );
  const myProfile = useMemo(() => {
    if (view.isOwner) return host?.profile ?? null;
    const profile = mine && profileOrNull(mine);
    return profile ? withHouse(profile, mine?.house) : null;
  }, [view.isOwner, host, mine]);
  const homes = useMemo<StageHome[]>(() => {
    const plots = plotsOf(around.map(({ resident, profile }) => ({ id: resident.id, element: profile.balance.dominant })));
    return [
      { id: username, x: 0, z: 0, profile: host?.profile ?? null },
      ...plots.flatMap((plot) => {
        const neighbour = around.find(({ resident }) => resident.id === plot.id);
        return neighbour ? [{ id: plot.id, x: plot.x, z: plot.z, profile: neighbour.profile, ...(neighbour.closed ? { closed: true } : {}) }] : [];
      }),
    ];
  }, [username, host, around]);
  // 이웃 are joined by a bridge: one from the owner's home to each of theirs.
  const bridges = useMemo<StageBridge[]>(() => {
    const from = homes[0];
    if (!host || !from) return [];
    return homes.slice(1).flatMap((to) => {
      if (!to.profile || !around.some(({ resident, bridged }) => bridged && resident.id === to.id)) return [];
      const compat = compatOf(host.profile, to.profile);
      return [{ from, to, compat, colors: [token(`--mg-${compat.from}`), token(`--mg-${compat.to}`)] as [string, string] }];
    });
  }, [homes, host, around]);

  const route = routeOf(username, rest, search, { owner: view.isOwner, built: !!host });
  const care = useHomeCare(host && !waiting ? username : null, viewer?.id ?? null);
  // 크리스마스 트리: through December, on a 섬 with a home (see christmas).
  const christmas = useChristmasTree(host && !waiting ? username : null, viewer?.id ?? null);
  // Where the tree stands: where its owner moved it to if the island has room for it there, else its own lawn. The
  // canvas lays the same island out (see HomeEstate), so the two agree.
  const landings = useMemo(() => landingsOf(bridges.map((bridge) => bridge.to)), [bridges]);
  const movedTree = christmas.value?.at ?? null;
  const [movedX, movedZ] = movedTree ?? [null, null];
  const treeWanted = useMemo<readonly [number, number] | null>(() => (movedX === null || movedZ === null ? null : [movedX, movedZ]), [movedX, movedZ]);
  const hostReading = host?.profile.reading ?? null;
  const hostHouse = host?.profile.house ?? null;
  const treeSpot = useMemo(
    () => (christmas.value && hostReading && hostHouse ? estateHomeOf(hostReading, landings, hostHouse, treeWanted ? [treeWanted[0], treeWanted[1]] : null).tree : null),
    [christmas.value, hostReading, hostHouse, landings, treeWanted],
  );
  const treeFits = useCallback(
    (at: readonly [number, number]) => {
      if (!hostReading || !hostHouse) return false;
      const laid = estateHomeOf(hostReading, landings, hostHouse, [at[0], at[1]]).tree;
      return laid[0] === at[0] && laid[1] === at[1];
    },
    [hostReading, hostHouse, landings],
  );
  const aimAtTree = useCallback(() => {
    if (treeSpot) stage.current?.focusItem({ x: treeSpot[0], z: treeSpot[1] }, TREE_TALL);
  }, [treeSpot]);
  // A gift begins to be wrapped: the camera turns to the tree, and a phone's sheet folds away from under the composer.
  const beginGift = useCallback(() => {
    aimAtTree();
    if (!fits) setPanelOpen(false);
  }, [aimAtTree, fits, setPanelOpen]);
  // The tree begins to be moved: a phone's sheet folds away from over the 섬.
  const beginTreeMove = useCallback(() => {
    if (!fits) setPanelOpen(false);
  }, [fits, setPanelOpen]);
  const treeDesk = useTreeDesk({ username, viewerId: viewer?.id ?? null, ownerId: view.isOwner ? view.profile.ownerId : null, christmas, onCompose: beginGift, onMove: beginTreeMove, fits: treeFits });
  const { moveTo: moveTreeTo } = treeDesk;
  const placeTree = useCallback(
    ({ x, z }: { x: number; z: number }) => void moveTreeTo([Math.round(x * 100) / 100, Math.round(z * 100) / 100]),
    [moveTreeTo],
  );
  const treeCardId = useId();
  const careCardId = useId();
  const [peerInvite, setPeerInvite] = useState<{ of: string; active: boolean; primarch: PrimarchId }>({
    of: username,
    active: false,
    primarch: 1,
  });
  const peerActive = view.isOwner && peerInvite.of === username && peerInvite.active;
  const peerPrimarch: PrimarchId = peerInvite.of === username ? peerInvite.primarch : 1;
  const togglePeer = useCallback(() => {
    setPeerInvite((cur) => ({
      of: username,
      active: cur.of === username ? !cur.active : true,
      primarch: cur.of === username ? cur.primarch : 1,
    }));
  }, [username]);
  const changePeerPrimarch = useCallback(
    (primarch: PrimarchId) => {
      setPeerInvite({ of: username, active: true, primarch });
    },
    [username],
  );
  // 24/7 Multi-dog Private Island Ecosystem WebSocket (`primarch-eco-server` over `/api/eco/ws/island/:username`).
  const eco = useEcoIsland(host && route.kind !== 'village' ? username : null);
  const [ecoAppearancesState, setEcoAppearancesState] = useState<{ of: string; map: Record<string, string> }>(() => ({
    of: username,
    map: loadEcoAppearances(username),
  }));
  const ecoAppearances = ecoAppearancesState.of === username ? ecoAppearancesState.map : loadEcoAppearances(username);
  useEffect(() => {
    setEcoAppearancesState((cur) => (cur.of === username ? cur : { of: username, map: loadEcoAppearances(username) }));
  }, [username]);

  // Multi-pet island roster (primary pet + locally mounted additional pets + live appearance swaps + 24/7 eco dogs).
  const [rosterState, setRosterState] = useState<{ of: string; value: IslandPetRoster }>(() => ({
    of: username,
    value: loadIslandRoster(username),
  }));
  const roster = rosterState.of === username ? rosterState.value : loadIslandRoster(username);
  useEffect(() => {
    setRosterState((cur) => (cur.of === username ? cur : { of: username, value: loadIslandRoster(username) }));
  }, [username]);

  const mountedPets = useMemo(
    () => buildSyncedIslandPets(username, care.value?.pet ?? null, roster, eco.state?.dogs, ecoAppearances),
    [username, care.value?.pet, roster, eco.state?.dogs, ecoAppearances],
  );
  const activePet = useMemo(
    () => mountedPets.find((p) => p.id === roster.activePetId) ?? mountedPets[0] ?? null,
    [mountedPets, roster.activePetId],
  );

  const selectIslandPet = useCallback(
    (petId: string) => {
      setRosterState((cur) => {
        const base = cur.of === username ? cur.value : loadIslandRoster(username);
        const next: IslandPetRoster = { ...base, activePetId: petId };
        saveIslandRoster(username, next);
        return { of: username, value: next };
      });
    },
    [username],
  );
  const addIslandCompanion = useCallback(
    (entry: PetCatalogEntry, petNameInput: string, stage: 0 | 1 = 0) => {
      const cleanName = petNameInput.trim().slice(0, 16) || entry.name;
      if (eco.status === 'connected' && eco.state) {
        saveEcoAppearance(username, cleanName, entry.slug);
        setEcoAppearancesState({ of: username, map: loadEcoAppearances(username) });
        eco.actions.spawnDog(cleanName, stage);
        return;
      }
      setRosterState((cur) => {
        const base = cur.of === username ? cur.value : loadIslandRoster(username);
        const { roster: next } = addCompanionToRoster(username, base, { entry, name: cleanName });
        return { of: username, value: next };
      });
    },
    [username, eco.status, eco.state, eco.actions],
  );
  const removeIslandCompanion = useCallback(
    (companionId: string) => {
      setRosterState((cur) => {
        const base = cur.of === username ? cur.value : loadIslandRoster(username);
        const next = removeCompanionFromRoster(username, base, companionId);
        return { of: username, value: next };
      });
    },
    [username],
  );
  const renameIslandCompanion = useCallback(
    (companionId: string, nextName: string) => {
      setRosterState((cur) => {
        const base = cur.of === username ? cur.value : loadIslandRoster(username);
        const next = renameCompanionInRoster(username, base, companionId, nextName);
        return { of: username, value: next };
      });
    },
    [username],
  );
  const swapIslandAppearance = useCallback(
    (targetPetId: string, isPrimary: boolean, entry: PetCatalogEntry) => {
      saveEcoAppearance(username, targetPetId, entry.slug);
      setEcoAppearancesState({ of: username, map: loadEcoAppearances(username) });
      setRosterState((cur) => {
        const base = cur.of === username ? cur.value : loadIslandRoster(username);
        const next = applyAppearanceInRoster(username, base, targetPetId, isPrimary, entry);
        return { of: username, value: next };
      });
      if (flyPetManager.has(username, targetPetId)) {
        flyPetManager.setPreset(username, targetPetId, entry.species);
      }
    },
    [username],
  );

  const petPosRef = useRef<readonly [number, number] | null>(null);
  const stagePet = useMemo(
    () => (activePet ? { id: activePet.id, name: activePet.name, modelUrl: activePet.modelUrl } : null),
    [activePet?.id, activePet?.name, activePet?.modelUrl],
  );
  // Keep active island pet WASM + cortex pre-warmed across pet-panel open/close so first chat & stress toggles have 0 Long Tasks.
  const activePetId = activePet?.id ?? null;
  const activePetBreed = activePet?.breed ?? null;
  const activePetSpecies = activePet?.species ?? null;
  const activePetName = activePet?.name ?? null;
  const viewerId = viewer?.id ?? null;
  useEffect(() => {
    if (!activePetId || !username) return undefined;
    let alive = true;
    let acquired = false;
    void Promise.all([flyPetManager.init(), fetchPrimarchBinary()])
      .then(() => {
        if (!alive) return;
        flyPetManager.acquire(username, activePetId, {
          breed: activePetBreed,
          preset: activePetSpecies ?? inferPresetFromBreed(activePetBreed),
          displayName: activePetName,
        });
        acquired = true;
        flyPetManager.warmupPetCortex(username, activePetId);
        if (!flyPetManager.getSnapshot(username, activePetId)) {
          flyPetManager.step(username, activePetId, {
            dt: 0.05,
            ownerX: 0,
            ownerY: 0,
            userIdHash: hashUserId(viewerId),
          });
        }
      })
      .catch(() => undefined);
    return () => {
      alive = false;
      if (acquired) flyPetManager.release(username, activePetId);
    };
  }, [username, activePetId, activePetBreed, activePetSpecies, activePetName, viewerId]);
  const building = route.kind === 'edit' || (route.kind === 'home' && view.isOwner && !host);
  // 다리 보기: the stage shows the visitor's own home and this one, 이웃, together. It ends with the visit.
  const [bridge, setBridge] = useState({ of: username, shown: false });
  const bridgeShown = bridge.of === username && bridge.shown;
  const setBridgeShown = useCallback((shown: boolean) => setBridge({ of: username, shown }), [username]);
  const joined = !view.isOwner && !!viewer && around.some(({ resident, bridged }) => bridged && resident.id === viewer.username);
  const visitorHome = joined ? (homes.find((home) => home.id === viewer?.username) ?? null) : null;
  // Another page of the 섬 starts at the top of the panel: the tabs of the home differ in the query alone.
  const side = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (side.current) side.current.scrollTop = 0;
  }, [username, rest, search]);

  // The whole village shows on its own page, and around a plot nobody has built on yet.
  const village = route.kind === 'village';
  const wide = village || !host;
  const together = bridgeShown && !wide && !!visitorHome;
  // How many 이웃 the owner has, once their list has been read: until then nobody can say, and nothing here does.
  const neighbours = neighbors.loaded ? neighbors.list.length : null;
  // A village whose owner has ten 이웃 has raised its flag: the island with it stands past the homes.
  const raised = neighbours !== null && flagRaised(neighbours);
  const flagElement = host?.profile.balance.dominant ?? null;
  const flag = useMemo<StageFlag | null>(() => (raised ? { ...FLAG_SPOT, element: flagElement } : null), [raised, flagElement]);
  const frame = useMemo(() => {
    const here = homes[0];
    if (wide || !here) return frameOf(flag ? [...homes, flag] : homes);
    return together && visitorHome ? frameOf([visitorHome, here]) : frameOf([here]);
  }, [homes, wide, together, visitorHome, flag]);

  const visit = useCallback((id: string) => navigate(homePath(id)), [navigate]);
  // The owner's flag flies from their chart, whoever looks. A visitor with a home of their own can give the 섬 theirs.
  // While the owner picks a place for something, a press on the island places it and visits nothing.
  const ownFlag = useMemo(() => (host ? flagDesignOf(host.resident.birth) : null), [host]);
  const board = decor.decor?.photoBoard;
  const photoBoard = useMemo(() => board ? { ...board, url: `/api/homes/${encodeURIComponent(username)}/saju/photo-board/${board.version}` } : null, [board, username]);
  const [openPhoto, setOpenPhoto] = useState<string | null>(null);
  const showBoard = () => setOpenPhoto(photoBoard?.url ?? null);
  const islandDecor = useMemo(() => decor.decor && ({
    items: decor.decor.items, flags: decor.decor.flags, gifts: decor.decor.gifts,
    terrain: decor.decor.terrain ?? 'default',
    tiles: decor.decor.tiles ?? [],
    blocks: decor.decor.blocks ?? [],
    own: ownFlag, character: decor.decor.character?.modelUrl ?? null, photoBoard,
  }), [decor.decor, ownFlag, photoBoard]);
  const giftFlag = useMemo(() => (!view.isOwner && viewer && mine ? flagDesignOf(mine.birth) : null), [view.isOwner, viewer, mine]);
  const [placingFor, setPlacingFor] = useState<{ of: string; placing: Placing | null }>({ of: username, placing: null });
  const [decorTab, setDecorTab] = useState<{ of: string; section: DecorSection }>({ of: username, section: 'items' });
  const decorSection = decorTab.of === username ? decorTab.section : 'items';
  const canDecorate = view.isOwner && !!host && route.kind === 'home' && route.tab === 'home' && !waiting;
  const placing = canDecorate && placingFor.of === username ? placingFor.placing : null;
  const [brushFor, setBrushFor] = useState<{ of: string; brush: Brush | null }>({ of: username, brush: null });
  const brush = canDecorate && !placing && brushFor.of === username ? brushFor.brush : null;
  // Choosing where to leave a keepsake belongs to the 섬 it was begun on: going elsewhere ends it.
  const [leavingOn, setLeavingOn] = useState<string | null>(null);
  const leavingGift = leavingOn === username;
  const setLeavingGift = useCallback((on: boolean | ((was: boolean) => boolean)) => {
    setLeavingOn((was) => ((typeof on === 'function' ? on(was === username) : on) ? username : null));
  }, [username]);
  const [selectedFor, setSelectedFor] = useState<{ of: string; id: string } | null>(null);
  const selectedId = canDecorate && selectedFor?.of === username ? selectedFor.id : null;
  const setPlacing = useCallback((next: Placing | null) => {
    setPlacingFor({ of: username, placing: next });
    if (next && !next.itemId) setSelectedFor(null);
  }, [username]);
  const selectItem = useCallback((id: string | null) => {
    setSelectedFor(id ? { of: username, id } : null);
    setPlacing(null);
  }, [username, setPlacing]);
  const selectOnIsland = useCallback((id: string) => {
    selectItem(id);
    setDecorTab({ of: username, section: 'items' });
    setPanelOpen(true);
    requestAnimationFrame(() => side.current?.querySelector<HTMLElement>('.mg-decor-inspector')?.scrollIntoView?.({ block: 'nearest' }));
  }, [selectItem, setPanelOpen, username]);
  /** Opens the panel at the tree's card and turns the camera to the tree. */
  const showTree = () => {
    setPanelOpen(true);
    aimAtTree();
    requestAnimationFrame(() => document.getElementById(treeCardId)?.scrollIntoView?.({ block: 'start' }));
  };
  const showDecor = () => {
    setPanelOpen(true);
    requestAnimationFrame(() => {
      const editor = document.getElementById(decorId);
      editor?.scrollIntoView?.({ block: 'start' });
      editor?.querySelector<HTMLButtonElement>('[role=tab][aria-selected=true]')?.focus({ preventScroll: true });
    });
  };
  const placeAt = useCallback(
    (spot: Spot) => {
      if (!placing || !decor.decor) return;
      const round = (value: number) => Math.round(value * 100) / 100;
      const items = decor.decor.items;
      const at = { x: round(spot.x), z: round(spot.z) };
      const id = placing.itemId ?? itemId();
      if (placing.itemId) {
        if (!items.some((item) => item.id === id)) return setPlacing(null);
        decor.place(items.map((item) => item.id === id ? { ...item, ...at } : item));
      } else {
        if (items.length >= MOST_ITEMS) return setPlacing(null);
        decor.place([...items, { id, kind: placing.kind, ref: placing.ref, ...at, turn: placing.kind === 'board' ? BOARD_SPOT_TURN : 0 }]);
      }
      selectOnIsland(id);
    },
    [placing, decor, selectOnIsland, setPlacing],
  );
  const paintCells = useCallback((cells: readonly { x: number; z: number }[]) => {
    // The picker's two block tools stack one more on each cell or take one away; its tiles are laid on them.
    if (brush === 'raise' || brush === 'lower') decor.stack(cells, brush === 'raise' ? 1 : -1);
    else if (brush) decor.paint(cells, brush);
  }, [brush, decor]);
  const compat = useMemo(
    () => (!view.isOwner && chartShared && myProfile && host ? compatOf(myProfile, host.profile) : null),
    [view.isOwner, chartShared, myProfile, host],
  );
  const leaveAt = useCallback((spot: Spot) => {
    if (!leavingGift || !viewer || !mine || !host || !compat) return;
    const design = { tone: compat.tone, from: compat.from, to: compat.to };
    const pillars = (birth: Birth) => pillarsOf(chartOf(birth)).map(({ pillar }) => pillar.cn);
    void sajuApi.giveGift(host.resident.id, {
      expectedGiverId: viewer.id, giverBirth: mine.birth, recipientBirth: host.resident.birth, design,
      giverPillars: pillars(mine.birth), recipientPillars: pillars(host.resident.birth), x: spot.x, z: spot.z,
    }).then(() => {
      setLeavingGift(false);
      decor.reload();
    }, () => setLeavingGift(false));
  }, [leavingGift, viewer, mine, host, compat, decor, setLeavingGift]);
  // What this browser kept from the village's first days, for a member who has not built their home here yet.
  const legacy = useMemo(() => (view.isOwner && !owner ? readLegacyHome() : null), [username, view.isOwner, owner]);
  const buildHome = useCallback(
    async (name: string, birth: Birth) => {
      await onBuild(name, birth);
      forgetLegacyHome();
      navigate(homePath(username));
    },
    [onBuild, navigate, username],
  );
  const takeDown = useCallback(async () => {
    await onDemolish();
    navigate(homePath(username));
  }, [onDemolish, navigate, username]);
  // The same home for as long as this village is on the page.
  const wave = useMemo(() => waveOf(around.filter(({ closed }) => !closed).map(({ resident }) => resident.id), viewer?.username ?? null), [around, viewer?.username]);

  const name = host?.resident.name ?? ownerName;
  const title = `${name}의 섬`;
  // The browser's tab, its history and a bookmark say whose 섬 it is.
  useEffect(() => {
    const before = document.title;
    document.title = before ? `${title} · ${before}` : title;
    return () => {
      document.title = before;
    };
  }, [title]);

  // What the server makes for the built home from its birth: the reading of its chart, read once its tabs are opened,
  // and the picture of its island. The owner's are asked for here, and looked at again while they are being made and
  // shown: the reading on its tabs, the picture on the home's (and for the PDF on the reading's).
  const tab = route.kind === 'home' && host && (chartShared || route.tab === 'home' || route.tab === 'pet') ? route.tab : 'home';

  const [yardLayoutState, setYardLayoutState] = useState<{ of: string; value: IslandYardLayout }>(() => ({
    of: username,
    value: loadIslandYardLayout(username),
  }));
  const yardLayout = yardLayoutState.of === username ? yardLayoutState.value : loadIslandYardLayout(username);
  useEffect(() => {
    setYardLayoutState((cur) => (cur.of === username ? cur : { of: username, value: loadIslandYardLayout(username) }));
  }, [username]);

  const [yardPlacingFor, setYardPlacingFor] = useState<{ of: string; kind: YardPlacementKind | null }>({
    of: username,
    kind: null,
  });
  const yardPlacing = view.isOwner && !wide && yardPlacingFor.of === username ? yardPlacingFor.kind : null;
  const setYardPlacing = useCallback(
    (kind: YardPlacementKind | null) => {
      setYardPlacingFor({ of: username, kind });
      if (kind && !fits) setPetPanelOpen(false);
    },
    [username, fits],
  );
  useEffect(() => {
    if (!yardPlacing) return undefined;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setYardPlacing(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [yardPlacing, setYardPlacing]);

  const [walkTogetherFor, setWalkTogetherFor] = useState<{ of: string; on: boolean }>({ of: username, on: false });
  const walkTogether = walkTogetherFor.of === username && walkTogetherFor.on;
  const toggleWalkTogether = useCallback(() => {
    setWalkTogetherFor((cur) => ({ of: username, on: cur.of === username ? !cur.on : true }));
  }, [username]);
  const toiletGuideRef = useRef<ToiletGuideOrder | null>(null);

  const [snowOverride, setSnowOverride] = useStored<boolean>('saju:snow-override', false);
  const toggleSnow = useCallback(() => setSnowOverride((on) => !on), [setSnowOverride]);
  const isSnowingNow = snowOverride || eco.state?.weather.kind === 'Snow';
  const rawTempC = eco.state ? eco.state.weather.temp_c_x10 / 10 : null;
  const effectiveTempC =
    rawTempC !== null
      ? snowOverride && rawTempC > 2.0
        ? Math.min(2.0, Math.round((rawTempC - 3.5) * 10) / 10)
        : rawTempC
      : snowOverride
        ? -0.5
        : null;

  // Visiting another member's island: optionally bring the viewer's own pet(s) along to play!
  const [bringMyPet, setBringMyPet] = useStored<boolean>('saju:visit-bring-pet', false);
  const toggleBringMyPet = useCallback(() => setBringMyPet((on) => !on), [setBringMyPet]);
  const [visitorCareState, setVisitorCareState] = useState<{ of: string; care: HomeCare | null }>({
    of: '',
    care: null,
  });
  const shouldLoadVisitorPets = !view.isOwner && !!viewer && bringMyPet;
  useEffect(() => {
    if (!shouldLoadVisitorPets || !viewer) return undefined;
    if (visitorCareState.of === viewer.username) return undefined;
    const controller = new AbortController();
    void careApi.read(viewer.username, controller.signal).then(
      (val) => {
        if (!controller.signal.aborted) setVisitorCareState({ of: viewer.username, care: val });
      },
      () => {
        if (!controller.signal.aborted) setVisitorCareState({ of: viewer.username, care: null });
      },
    );
    return () => controller.abort();
  }, [shouldLoadVisitorPets, viewer, visitorCareState.of]);

  const visitorPets = useMemo<readonly PeerGardenPet[]>(() => {
    if (!shouldLoadVisitorPets || !viewer) return [];
    const viewerRoster = loadIslandRoster(viewer.username);
    const primary = visitorCareState.of === viewer.username ? (visitorCareState.care?.pet ?? null) : null;
    const ownList = buildMountedIslandPets(primary, viewerRoster).slice(0, 3);
    if (ownList.length > 0) {
      return ownList.map((p) => ({
        ...p,
        id: `visit:${viewer.username}:${p.id}`,
        isVisitorPet: true,
        visitorOwnerName: viewer.displayName,
      }));
    }
    // Always let a signed-in visitor bring a cheerful puppy even before adopting one on their own island
    return [
      {
        id: `visit:${viewer.username}:starter`,
        name: `${viewer.displayName.slice(0, 6)} 멍멍이`,
        breed: '웰시코기',
        species: 'dog',
        modelUrl: '/gltf/pets/welsh-corgi.glb',
        thumbnailUrl: null,
        emoji: '🐶',
        fedToday: true,
        pattedToday: true,
        careDays: 3,
        isVisitorPet: true,
        visitorOwnerName: viewer.displayName,
      },
    ];
  }, [shouldLoadVisitorPets, viewer, visitorCareState]);

  const placeYardAt = useCallback(
    (spot: Spot) => {
      if (!yardPlacing) return;
      const round = (value: number) => Math.round(value * 100) / 100;
      const x = round(spot.x);
      const z = round(spot.z);
      if (yardPlacing === 'bowl') {
        setYardLayoutState((cur) => {
          const base = cur.of === username ? cur.value : loadIslandYardLayout(username);
          const next: IslandYardLayout = { ...base, bowlPos: [x, z] };
          saveIslandYardLayout(username, next);
          return { of: username, value: next };
        });
        // Immediately fill the newly placed bowl so dogs joyfully trot right over to eat!
        for (const p of mountedPets) {
          flyPetManager.fillFoodBowlPreservingCoords(username, p.id, 1.0, {
            stimulateAppetite: true,
          });
        }
        if (eco.status === 'connected' && eco.state) {
          const [ex, ez] = islandWorldToEco(x, z);
          eco.actions.dropFood(ex, ez, 'meal');
        }
        setYardPlacing(null);
        return;
      }
      if (yardPlacing === 'pad') {
        setYardLayoutState((cur) => {
          const base = cur.of === username ? cur.value : loadIslandYardLayout(username);
          const next: IslandYardLayout = { ...base, padPos: [x, z] };
          saveIslandYardLayout(username, next);
          return { of: username, value: next };
        });
        setYardPlacing(null);
        return;
      }
      setYardLayoutState((cur) => {
        const base = cur.of === username ? cur.value : loadIslandYardLayout(username);
        if (base.items.length >= MAX_YARD_ITEMS) return cur;
        const nextItem = {
          id: `yard:${yardPlacing}:${Date.now().toString(36)}:${base.items.length}`,
          kind: yardPlacing,
          x,
          z,
          variant: base.items.filter((it) => it.kind === yardPlacing).length,
        };
        const next: IslandYardLayout = { ...base, items: [...base.items, nextItem] };
        saveIslandYardLayout(username, next);
        return { of: username, value: next };
      });
    },
    [yardPlacing, username, mountedPets, eco.status, eco.state, eco.actions, setYardPlacing],
  );

  const removeYardItem = useCallback(
    (itemIdToRemove: string) => {
      setYardLayoutState((cur) => {
        const base = cur.of === username ? cur.value : loadIslandYardLayout(username);
        const next: IslandYardLayout = {
          ...base,
          items: base.items.filter((it) => it.id !== itemIdToRemove),
        };
        saveIslandYardLayout(username, next);
        return { of: username, value: next };
      });
    },
    [username],
  );

  const resetYardLayout = useCallback(() => {
    const fresh = defaultIslandYardLayout();
    saveIslandYardLayout(username, fresh);
    setYardLayoutState({ of: username, value: fresh });
    setYardPlacing(null);
  }, [username, setYardPlacing]);

  // The home's room: everyone signed in here walks its island as their own guardian dog, and what they say shows over
  // them. The viewer's dog walks where they press the island's ground.
  const movingTree = treeDesk.moving && !wide && !placing && !yardPlacing && !brush && !leavingGift;
  const walking = !!viewer && !wide && !placing && !yardPlacing && !brush && !leavingGift && !movingTree;
  const myDog = myProfile?.guardian.dog ?? '02';
  const start = useMemo<[number, number, number]>(() => {
    const seed = [...(viewer?.id ?? '')].reduce((sum, char) => sum + char.charCodeAt(0), 0);
    return [0.5 + ((seed % 7) - 3) * 0.45, 0, 3.6 + ((seed % 5) - 2) * 0.3];
  }, [viewer?.id]);
  const room = useVillageRoom(username, walking ? (viewer?.id ?? null) : null, myDog, start);
  const beachOpen = route.kind === 'home' && tab === 'home' && !!host && !placing && !brush && !leavingGift && !waiting && !room.elsewhere;
  const trip = useBeachTrip(beachOpen ? username : null, ISLANDS.home, HOME_BEACH);
  // Where the viewer's dog is going (a press on the ground; twice, it runs) and what it was last asked to do.
  const control = useRef<WalkerControl>({ goal: null, run: false, asked: null, at: null });
  /** Where the viewer's dog is, for the camera to follow. */
  const walker = useCallback(() => control.current.at ?? null, []);
  const walkTo = useCallback((spot: Spot, twice: boolean) => {
    control.current.goal = [spot.x, 0, spot.z];
    control.current.run = twice;
  }, []);
  const ask = useCallback((action: Action) => {
    control.current.asked = { action, at: performance.now() };
  }, []);
  // The wave toward the pet alone: what the viewer typed stays over their head, said in full.
  const waveToPet = useCallback(() => {
    if (!walking || trip.ride) return;
    control.current.face = petPosRef.current ?? [CARE_YARD[0] + 0.4, CARE_YARD[1]];
    control.current.asked = { action: 'wave', at: performance.now() };
    control.current.callPulseAt = performance.now();
  }, [walking, trip.ride]);
  const playOwnerCallMotion = useCallback(() => {
    const pet = activePet;
    if (!walking || trip.ride) return;
    waveToPet();
    room.said.set(SELF, {
      id: SELF,
      text: pet ? `${pet.name}, 이리 와!` : '이리 와!',
      until: Date.now() + 2600,
    });
  }, [activePet, walking, trip.ride, room.said, waveToPet]);
  const handleTalkSay = useCallback(
    (line: string): boolean => {
      const sent = room.say(line);
      const pet = activePet;
      const utterance = line.trim().slice(0, 200);
      if (!sent || !utterance) return sent;
      if (eco.status === 'connected' && eco.state) {
        eco.actions.ownerChat(utterance, pet?.ecoDog?.dog_id);
        return sent;
      }
      if (!pet || !flyPetManager.isReady() || !flyPetManager.has(username, pet.id)) return sent;
      void converseWithIslandPet({
        islandId: username,
        petId: pet.id,
        species: 'dog',
        petName: pet.name,
        breed: pet.breed,
        utterance,
        langMode: 'pure',
        isOwner: view.isOwner,
        speakerLabel: view.isOwner ? '주인' : viewer?.displayName || '방문자',
        userId: viewer?.id ?? null,
        onCallMotion: waveToPet,
      });
      return sent;
    },
    [room, activePet, eco.status, eco.state, eco.actions, username, viewer?.id, viewer?.displayName, view.isOwner, waveToPet],
  );
  const aimAtPet = useCallback(() => {
    const p = petPosRef.current ?? [CARE_YARD[0], CARE_YARD[1]];
    stage.current?.focusItem({ x: p[0], z: p[1] }, 1.2);
  }, []);
  const showPet = useCallback(
    (petId?: string) => {
      if (petId) selectIslandPet(petId);
      showPetPanel(true);
      aimAtPet();
    },
    [aimAtPet, selectIslandPet, showPetPanel],
  );
  const peerPets = useMemo<readonly PeerGardenPet[]>(() => {
    const pet = activePet;
    if (!peerActive || !pet) return [];
    const primarchLabel = PRIMARCH_PRESETS[peerPrimarch]?.labelKo.split(' ')[0] ?? '동료';
    const peerUrl = pet.modelUrl.includes('bichon-frise')
      ? '/gltf/pets/welsh-corgi.glb'
      : '/gltf/pets/bichon-frise.glb';
    return [
      {
        id: `peer:${pet.id}:${peerPrimarch}`,
        name: `${primarchLabel} 친구`,
        breed: '강아지',
        species: 'dog',
        modelUrl: peerUrl,
        thumbnailUrl: null,
        emoji: '🐶',
        fedToday: false,
        pattedToday: false,
        careDays: 2,
        primarchId: peerPrimarch,
      },
    ];
  }, [peerActive, peerPrimarch, activePet]);
  const handleCallPet = useCallback(() => {
    playOwnerCallMotion();
    const pet = activePet;
    if (pet) {
      flyPetManager.triggerAction(username, pet.id, ACTION.CALL, {
        userIdHash: hashUserId(viewer?.id ?? null),
      });
    }
    if (eco.status === 'connected' && eco.state) {
      const at = control.current.at;
      const [ex, ez] = at ? islandWorldToEco(at[0], at[2]) : [0, 0];
      eco.actions.callDog(ex, ez, pet?.ecoDog?.dog_id);
    }
  }, [playOwnerCallMotion, activePet, eco.status, eco.state, eco.actions, username, viewer?.id]);
  const handleAccompanyToilet = useCallback(() => {
    const pet = activePet;
    if (!pet) return;
    setWalkTogetherFor({ of: username, on: false });
    const [px, pz] = yardLayout.padPos;
    // Guide owner avatar beside the PeePad AND guide the pet onto the pad together!
    if (walking && !trip.ride) {
      control.current.goal = [px - 0.65, 0, pz + 0.35];
      control.current.run = false;
      room.said.set(SELF, {
        id: SELF,
        text: `${pet.name}, 화장실 같이 가자!`,
        until: Date.now() + 2800,
      });
    }
    toiletGuideRef.current = {
      petId: pet.id,
      untilMs: performance.now() + 14_000,
      relieved: false,
    };
  }, [activePet, username, yardLayout.padPos, walking, trip.ride, room.said]);
  // Space jumps, wherever the page leaves the key to it.
  useEffect(() => {
    if (!walking || trip.ride) return undefined;
    const key = (event: KeyboardEvent) => {
      if (event.code !== 'Space' || event.repeat) return;
      const target = event.target as Element | null;
      if (target?.closest('input, textarea, select, button, a, [contenteditable], main, aside')) return;
      event.preventDefault();
      ask('jump');
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [walking, ask, trip.ride]);
  const talkLayer = useRef<HTMLDivElement>(null);

  // The guestbook's lines, hung as plaques on the island's 기념 방명록: read with the 섬, and again when one is left or
  // taken away. Pressing the frame opens the guestbook, to leave one.
  const [notesRead, setNotesRead] = useState(0);
  const rereadNotes = useCallback(() => setNotesRead((count) => count + 1), []);
  const [notes, setNotes] = useState<{ of: string; list: GuestNote[] }>({ of: '', list: [] });
  useEffect(() => {
    const controller = new AbortController();
    socialApi.guestbook(username, undefined, controller.signal).then(
      (page) => setNotes({ of: username, list: page.entries.map((entry) => ({ id: entry.id, key: entry.author.username })) }),
      () => undefined,
    );
    return () => controller.abort();
  }, [username, notesRead]);
  const onHome = route.kind === 'home' && tab === 'home';
  const openGuestbook = useCallback(() => {
    if (!onHome) navigate(homePath(username));
    setPanelOpen(true);
    window.setTimeout(() => {
      const section = document.querySelector<HTMLElement>('.mg-saju-guestbook');
      section?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      section?.querySelector<HTMLElement>('textarea, a')?.focus({ preventScroll: true });
    }, 80);
  }, [onHome, navigate, username, setPanelOpen]);
  const ownerId = view.isOwner ? view.profile.ownerId : null;
  const birth = host?.resident.birth ?? null;
  const reading = useReading({ username, ownerId, birth, shown: route.kind === 'home' && (tab === 'chart' || tab === 'ziwei') });
  const drawn = useDrawn(world, username);
  const picture = usePicture({
    username,
    ownerId,
    birth,
    profile: host?.profile ?? null,
    decor: islandDecor,
    // The island is complete once it is built and on the canvas, and not while its birth is being entered again.
    complete: drawn && !!islandDecor && route.kind !== 'edit',
    poll: route.kind === 'home',
  });

  if (route.kind === 'redirect') return <Navigate to={route.to} replace />;

  const element = host?.profile.balance.dominant ?? null;
  // The panel widens for the 명반, and a birth without an hour has none.
  const charted = tab === 'ziwei' && !!host?.resident.birth.time;
  const widened = charted && roomy;
  const villagers = host ? [{ ...host, resident: { ...host.resident, avatarUrl: view.profile.avatarUrl ?? null }, bridged: false, shared: chartShared }, ...around] : around;
  // Each tab of the chart opens with its part of the reading; a written one can be saved as a PDF, with the picture.
  const pictureUrl = picture.made?.status === 'ready' ? picture.made.url : null;
  const readingOf = (part: 'saju' | 'ziwei') =>
    host && (
      <ReadingCard
        part={part}
        state={reading}
        owner={view.isOwner}
        onAsk={reading.ask}
        onReload={reading.reload}
        report={(written) => <SaveReport name={host.resident.name} birth={host.resident.birth} reading={written} pictureUrl={pictureUrl} decor={islandDecor} />}
      />
    );

  const canShowLeftPet = Boolean(host && !building && !wide);
  const leftPetVisible = canShowLeftPet && petPanelOpen;

  return (
    <div className={`mg-saju mg-saju-world${panelOpen ? ' has-panel' : ''}${leftPetVisible ? ' has-pet-panel' : ''}${widened ? ' is-roomy' : ''}`} ref={setWorld} data-element={element ?? undefined}>
      {/* The top bar comes first, to the keyboard and to a screen reader too: the labels on the picture come after it. */}
      <header className="mg-topbar">
        <div className="mg-topbar-left">
          <Brand />
          <div className="mg-pill mg-glass mg-saju-bar">
            <span className="mg-saju-bar-mark">
              {view.profile.avatarUrl ? <img className="mg-saju-avatar" src={view.profile.avatarUrl} alt="" width={28} height={28} /> : <PixelIcon name={element ?? 'house'} size={20} />}
            </span>
            <h1 className="mg-saju-bar-title">{title}</h1>
            <p className="mg-saju-visits">
              오늘 <b>{view.visits.today}</b> · 전체 <b>{view.visits.total}</b>
            </p>
          </div>
          {!wide && host && (
            <div className="mg-saju-weather-group">
              {(eco.state || isSnowingNow) && (
                <button
                  type="button"
                  className="mg-pill mg-glass mg-saju-eco-pill"
                  data-eco-topbar
                  title="섬 날씨와 강아지 보기"
                  onClick={() => showPetPanel(!petPanelOpen)}
                >
                  <span>
                    {isSnowingNow ? '❄️' : weatherEmojiOf(eco.state?.weather.kind)}{' '}
                    {isSnowingNow ? '눈' : (eco.state?.weather_label_ko ?? '맑음')}
                    {effectiveTempC !== null ? ` ${effectiveTempC.toFixed(1)}°C` : ''}
                  </span>
                  {eco.state && (
                    <>
                      <span className="mg-eco-sep">·</span>
                      <span>{eco.state.kst_formatted.slice(11)}</span>
                    </>
                  )}
                  <span className="mg-eco-sep">·</span>
                  <b>{mountedPets.length + visitorPets.length}마리</b>
                </button>
              )}
              <button
                type="button"
                className={snowOverride ? 'mg-pill mg-glass mg-saju-snow-btn is-active' : 'mg-pill mg-glass mg-saju-snow-btn'}
                aria-pressed={snowOverride}
                data-topbar-snow
                title={snowOverride ? '눈 그치기' : '섬에 눈 내리기'}
                onClick={toggleSnow}
              >
                ❄️ {snowOverride ? '눈 ON' : '눈'}
              </button>
            </div>
          )}
        </div>
        <TopActions>
          {viewer && !view.isOwner && !wide && (
            <button
              type="button"
              className={bringMyPet ? 'mg-btn is-small mg-saju-action is-active' : 'mg-btn is-small mg-saju-action'}
              aria-pressed={bringMyPet}
              data-topbar-bring-pet
              onClick={toggleBringMyPet}
            >
              <Icon name="paw" /> <span>{bringMyPet ? '내 펫 함께 중' : '내 펫 데리고 놀러가기'}</span>
            </button>
          )}
          {viewer && !view.isOwner && (
            <Link className="mg-btn is-small mg-saju-action is-mine" to={homePath(viewer.username)}>
              <Icon name="home" /> <span>{mine ? '내 집' : '내 집 짓기'}</span>
            </Link>
          )}
          {wave && (
            <Link className="mg-btn is-small mg-saju-action" to={homePath(wave)}>
              <Icon name="wave" /> <span>파도타기</span>
            </Link>
          )}
        </TopActions>
      </header>

      {/* What the page's pieces cover, for what the canvas centres in the part they leave open (see saju.css). */}
      <div
        className="mg-saju-stage"
        data-view={wide ? 'village' : together ? 'bridge' : 'home'}
        style={{ '--mg-cover-top': `${cover.top}px`, '--mg-cover-right': `${cover.right}px`, '--mg-cover-bottom': `${cover.bottom}px`, '--mg-cover-left': `${cover.left}px` } as CSSProperties}
      >
        <Stage
          ref={stage}
          homes={homes}
          bridges={bridges}
          frame={frame}
          inset={cover}
          flag={flag}
          focus={wide ? null : username}
          onVisit={placing || yardPlacing || brush || leavingGift || movingTree ? undefined : visit}
          onPlace={placing ? placeAt : yardPlacing ? placeYardAt : leavingGift ? leaveAt : movingTree ? placeTree : undefined}
          treeAt={treeWanted}
          onPaint={brush ? paintCells : undefined}
          terrain={islandDecor?.terrain ?? 'default'}
          tiles={islandDecor?.tiles ?? NO_TILES}
          blocks={islandDecor?.blocks ?? NO_BLOCKS}
          onSelectItem={canDecorate ? selectOnIsland : undefined}
          onOpenPhoto={photoBoard ? showBoard : undefined}
          notes={notes.of === username ? notes.list : NO_NOTES}
          onBoard={placing || yardPlacing ? undefined : openGuestbook}
          onWalk={walking && !room.elsewhere && !trip.ride ? walkTo : undefined}
          follow={trip.ride ? trip.position : walking && !room.elsewhere ? walker : undefined}
          guardianAway={(walking && view.isOwner && !room.elsewhere) || room.ownerHere}
          christmasTree={!wide ? treeDesk.tree : null}
          activePet={!wide ? stagePet : null}
          decorItems={islandDecor?.items}
          decorFlags={islandDecor?.flags}
          overlay={<div className="mg-saju-walkers" ref={talkLayer} />}
          decor={viewer || islandDecor?.character || photoBoard || !navigator.gpu ? (
            <>
              {islandDecor && <DecorLayer {...islandDecor} selectedId={selectedId} />}
              {!wide && care.value && (
                <CareGarden
                  care={care.value}
                  islandId={username}
                  viewerId={viewer?.id ?? null}
                  targetRef={control}
                  petPosRef={petPosRef}
                  layer={talkLayer}
                  mountedPets={mountedPets}
                  activePetId={activePet?.id ?? null}
                  peerPets={peerPets}
                  visitorPets={visitorPets}
                  visitorStart={start}
                  yardLayout={yardLayout}
                  walkTogether={walkTogether}
                  toiletGuideRef={toiletGuideRef}
                  ecoWeatherKind={eco.state?.weather.kind}
                  snowActive={isSnowingNow}
                  tempC={effectiveTempC}
                  onSelectPet={showPet}
                />
              )}
              {!wide && treeDesk.tree && treeSpot && <ChristmasTree tree={treeDesk.tree} at={treeSpot} draft={treeDesk.draft} onSlot={treeDesk.pickSlot} onGift={treeDesk.pressGift} lit={treeDesk.lit} />}
              {host && (trip.ride || !navigator.gpu) && <BeachBoat shape={ISLANDS.home} bearing={HOME_BEACH} ride={trip.ride} />}
              {walking && (
                <Walkers
                  key={username}
                  room={room}
                  own={room.elsewhere ? null : myDog}
                  name={viewer?.displayName ?? ''}
                  avatar={viewer?.avatarUrl ?? null}
                  start={start}
                  control={control}
                  ride={trip.ride}
                  layer={talkLayer}
                  {...(view.isOwner && view.profile.balloon ? { balloon: view.profile.balloon } : {})}
                />
              )}
            </>
          ) : undefined}
          pins={
            wide &&
            homes.map((home) => {
              const resident = villagers.find((villager) => villager.resident.id === home.id)?.resident;
              if (home.closed) {
                return (
                  <span key={home.id} className="mg-saju-pin is-closed" data-pin={home.id} data-element={home.profile?.balance.dominant} aria-disabled="true">
                    <Icon name="lock" /> {resident?.name ?? '빈 터'}
                  </span>
                );
              }
              return (
                <Link key={home.id} className="mg-saju-pin" data-pin={home.id} data-element={home.profile?.balance.dominant} to={homePath(home.id)} draggable={false}>
                  {resident ? resident.name : '빈 터'}
                  {home.id === viewer?.username && <small>{resident ? '내 집' : '내 집 짓기'}</small>}
                </Link>
              );
            })
          }
        />
      </div>

      {!wide && <ChristmasLetter desk={treeDesk} />}
      {together && compat && (
        <p className="mg-saju-say" role="status">
          {compat.headline}
        </p>
      )}
      <div className="mg-saju-dock" data-own-decor={canDecorate || undefined}>
        {walking && room.connected && <TalkBar log={room.log} others={room.present.length} onSay={handleTalkSay} onMove={ask} movesEnabled={!trip.ride} />}
        {walking && room.elsewhere && (
          <p className="mg-saju-elsewhere mg-glass" role="status">
            다른 창에서 이 섬에 들어와 있어요
            <button className="mg-btn is-small" onClick={room.rejoin}>
              여기서 들어가기
            </button>
          </p>
        )}
        {movingTree && (
          <p className="mg-saju-elsewhere mg-glass" role="status">
            {treeDesk.problem || '트리를 세울 곳을 눌러 주세요'}
            <button className="mg-btn is-small" onClick={treeDesk.cancelMove}>
              취소
            </button>
          </p>
        )}
        {yardPlacing && (
          <p className="mg-saju-elsewhere mg-glass" role="status" data-dock-yard-placing>
            섬 바닥을 눌러{' '}
            {yardPlacing === 'bowl'
              ? '밥그릇을 놓아 주세요 (자동으로 밥이 채워져요)'
              : yardPlacing === 'pad'
                ? '화장실 패드를 놓아 주세요'
                : `${yardItemMeta(yardPlacing).label}을 놓아 주세요 (${yardLayout.items.length}/${MAX_YARD_ITEMS})`}
            <button className="mg-btn is-small" onClick={() => setYardPlacing(null)}>
              완료
            </button>
          </p>
        )}
        {walkTogether && activePet && !yardPlacing && (
          <p className="mg-saju-elsewhere mg-glass" role="status" data-dock-walk-status>
            🦮 {activePet.name}와 산책 중 · 바닥을 눌러 같이 걸어보세요
            <button className="mg-btn is-small" onClick={toggleWalkTogether}>
              산책 마침
            </button>
          </p>
        )}
        {canDecorate && (
          <button className="mg-btn mg-saju-edit" type="button" aria-controls={decorId} disabled={!islandDecor} onClick={showDecor}>
            <Icon name="brush" /> <span>꾸미기</span>
          </button>
        )}
        {host && !wide && activePet && walking && !trip.ride && (
          <button className="mg-btn mg-saju-pet-call" type="button" data-dock-call onClick={handleCallPet}>
            <Icon name="paw" /> <span>부르기</span>
          </button>
        )}
        {/* The tree's button: whoever may hang a gift begins one with it; the owner is shown the tree's card. */}
        {treeDesk.tree && !wide && route.kind === 'home' && route.tab === 'home' && !treeDesk.composing && (
          <button className="mg-btn mg-saju-xmas-open" type="button" onClick={treeDesk.canHang ? () => treeDesk.compose() : showTree}>
            <Icon name="gift" /> <span>{treeDesk.canHang ? '익명 선물 달기' : '트리'}</span> <small>{treeDay(treeDesk.tree, Date.now())}</small>
          </button>
        )}
        {!wide && <ChristmasComposer desk={treeDesk} />}
        <div className="mg-saju-zoom mg-glass" role="group" aria-label="화면">
          <button className="mg-icon-btn is-quiet" aria-label="축소" onClick={() => stage.current?.zoomBy(1 / ZOOM_STEP)}>
            <Icon name="minus" />
          </button>
          <button className="mg-icon-btn is-quiet" aria-label="확대" onClick={() => stage.current?.zoomBy(ZOOM_STEP)}>
            <Icon name="plus" />
          </button>
          <button className="mg-icon-btn is-quiet" aria-label="처음 위치로" title="처음 위치로" onClick={() => stage.current?.resetView()}>
            <Icon name="compass" />
          </button>
        </div>
        {/* The folded panel opens from the end of this row under a sheet, and from a column's head beside one. */}
        {!panelOpen && (
          <button ref={opener} className="mg-btn mg-saju-panel-open" aria-expanded="false" aria-controls={panelId} onClick={() => showPanel(true)}>
            <Icon name="panel" /> <span>{name}의 이야기</span>
          </button>
        )}
      </div>

      {/* The island being drawn off the page, to be drawn again as the home's picture. */}
      {picture.shot}
      {photoBoard && openPhoto === photoBoard.url && <PictureView url={photoBoard.url} alt="전광판 사진" size={photoBoard} onClose={() => setOpenPhoto(null)} />}

      {/* Dedicated Left-Side Pet Tab & Left Slide-Out Panel (separated from the right island menu) */}
      {canShowLeftPet && !petPanelOpen && (
        <button
          type="button"
          className="mg-btn mg-saju-pet-tab"
          data-pet-tab
          aria-expanded="false"
          aria-controls={petPanelId}
          onClick={() => showPetPanel(true)}
        >
          <Icon name="paw" />
          <span>{activePet ? `펫 · ${activePet.name}` : '펫'}</span>
          {mountedPets.length > 1 && <small>{mountedPets.length}</small>}
        </button>
      )}
      {canShowLeftPet && (
        <aside
          id={petPanelId}
          className="mg-saju-pet-panel mg-glass"
          aria-label="펫 패널"
          aria-busy={waiting || undefined}
          inert={waiting}
          hidden={!petPanelOpen}
        >
          <div className="mg-saju-pet-panel-head">
            <span className="mg-saju-pet-panel-title">
              <Icon name="paw" />
              <strong>{activePet ? activePet.name : '펫'}</strong>
              {mountedPets.length > 1 && <small>{mountedPets.length}마리</small>}
            </span>
            <button
              type="button"
              className="mg-icon-btn is-quiet mg-saju-pet-panel-close"
              aria-label="펫 패널 접기"
              aria-expanded="true"
              aria-controls={petPanelId}
              onClick={() => showPetPanel(false)}
            >
              <Icon name="chevronLeft" />
            </button>
          </div>
          <div className="mg-saju-pet-side" tabIndex={0}>
            <CareCard
              key={`${username}:${viewer?.id ?? ''}:pet`}
              id={careCardId}
              mode="pet"
              username={username}
              ownerId={view.isOwner ? view.profile.ownerId : null}
              viewerId={viewer?.id ?? null}
              care={care}
              mountedPets={mountedPets}
              activePetId={activePet?.id ?? null}
              onSelectPet={selectIslandPet}
              onAddCompanion={view.isOwner ? addIslandCompanion : undefined}
              onRemoveCompanion={view.isOwner ? removeIslandCompanion : undefined}
              onRenameCompanion={view.isOwner ? renameIslandCompanion : undefined}
              onSwapAppearance={view.isOwner ? swapIslandAppearance : undefined}
              onFocusPet={aimAtPet}
              onCallPet={handleCallPet}
              peerActive={peerActive}
              peerPrimarch={peerPrimarch}
              onTogglePeer={togglePeer}
              onPeerPrimarchChange={changePeerPrimarch}
              ecoState={eco.state}
              ecoStatus={eco.status}
              ecoActions={eco.actions}
              yardLayout={yardLayout}
              yardPlacing={yardPlacing}
              onStartYardPlace={view.isOwner ? setYardPlacing : undefined}
              onRemoveYardItem={view.isOwner ? removeYardItem : undefined}
              onResetYard={view.isOwner ? resetYardLayout : undefined}
              walkTogether={walkTogether}
              onToggleWalkTogether={view.isOwner ? toggleWalkTogether : undefined}
              onAccompanyToilet={view.isOwner ? handleAccompanyToilet : undefined}
              tempC={effectiveTempC}
              snowActive={snowOverride}
              onToggleSnow={toggleSnow}
              canBringVisitorPet={!view.isOwner && !!viewer}
              bringVisitorPet={bringMyPet}
              onToggleBringVisitorPet={toggleBringMyPet}
            />
          </div>
        </aside>
      )}

      {/* What the 섬 says, beside the picture of it. Folded, the panel stays mounted, keeping what was typed in it. */}
      {/* While the next 섬 is read its panel waits: this one's cannot be used for it. */}
      <main id={panelId} className="mg-saju-panel mg-glass" aria-label={title} aria-busy={waiting || undefined} inert={waiting} hidden={!panelOpen}>
        <button ref={folder} className="mg-icon-btn is-quiet mg-saju-panel-close" aria-label="패널 접기" aria-expanded="true" aria-controls={panelId} onClick={() => showPanel(false)}>
          <Icon name="chevronRight" />
        </button>
        {/* One name, and pressed while the panel is wide. */}
        {charted && (
          <button className="mg-icon-btn is-quiet mg-saju-panel-roomy" aria-label="패널 넓히기" aria-pressed={roomy} onClick={() => setRoomy(!roomy)}>
            <Icon name={roomy ? 'narrow' : 'widen'} />
          </button>
        )}
        <nav className="mg-saju-menu" aria-label="섬 메뉴">
          <Link to={homePath(username)} aria-current={route.kind !== 'village' && (tab === 'home' || tab === 'pet') ? 'page' : undefined}>
            홈
          </Link>
          {host && chartShared && (
            <Link to={chartPath(username)} aria-current={tab === 'chart' ? 'page' : undefined}>
              사주보기
            </Link>
          )}
          {host && chartShared && (
            <Link to={ziweiPath(username)} aria-current={tab === 'ziwei' ? 'page' : undefined}>
              자미두수
            </Link>
          )}
          <Link to={villagePath(username)} aria-current={village ? 'page' : undefined}>
            마을
          </Link>
        </nav>
        {/* The column takes the keyboard's focus, so the arrow and page keys scroll it where nothing in it does. */}
        <div className="mg-saju-side" ref={side} tabIndex={0}>
          {/* Each 섬's own: what was typed or opened in one is not carried to the next. */}
          <Fragment key={username}>
          {building ? (
            <>
              <Onboarding
                key={host ? 'again' : 'first'}
                built={!!host}
                known={owner ?? legacy}
                suggestedName={ownerName}
                cancelTo={homePath(username)}
                onBuild={buildHome}
                onDemolish={takeDown}
              />
              {/* An owner who has not built yet still has a guestbook to read, requests to answer and a door to close. */}
              {route.kind === 'home' && <HomePanel view={view} viewer={viewer} profile={null} neighbors={neighbors} bridge={NO_BRIDGE} onVisibility={onVisibility} onProfile={onProfile} onAvatar={onAvatar} />}
            </>
          ) : village ? (
            <>
              <VillagePanel owner={{ username, name }} villagers={villagers} viewer={viewer?.username ?? null} />
              {neighbours !== null && <FlagCard neighbours={neighbours} />}
              <section aria-label="이웃">
                {neighbors.loaded ? (
                  <NeighborsTab view={view} viewer={viewer} neighbors={neighbors} />
                ) : (
                  // A list not read yet, or one that could not be: what can be done and what went wrong, and no count.
                  <div className="mg-neighbors">
                    <NeighborActions view={view} viewer={viewer} neighbors={neighbors} />
                  </div>
                )}
              </section>
            </>
          ) : tab === 'chart' && host ? (
            <ChartPanel
              profile={host.profile}
              head={readingOf('saju')}
              actions={
                reading.made?.status !== 'ready' && (
                  <SaveReport name={host.resident.name} birth={host.resident.birth} reading={null} pictureUrl={pictureUrl} decor={islandDecor} />
                )
              }
            />
          ) : tab === 'ziwei' && host ? (
            <Suspense fallback={<Making label="불러오는 중" />}>
              <ZiweiPanel birth={host.resident.birth} editTo={view.isOwner ? editPath(username) : null} head={readingOf('ziwei')} />
            </Suspense>
          ) : (
            <HomePanel
              view={view}
              viewer={viewer}
              profile={host?.profile ?? null}
              chartShared={chartShared}
              care={
                <CareCard
                  key={`${username}:${viewer?.id ?? ''}:plant`}
                  mode="plant"
                  username={username}
                  ownerId={view.isOwner ? view.profile.ownerId : null}
                  viewerId={viewer?.id ?? null}
                  care={care}
                />
              }
              season={treeDesk.tree && <ChristmasCard id={treeCardId} desk={treeDesk} />}
              beach={<BeachControls ready={beachOpen && drawn} stage={stage} trip={trip} />}
              picture={
                host && (
                  <PictureCard name={host.resident.name} state={picture} drawing={picture.drawing} owner={view.isOwner} onDraw={picture.draw} onReload={picture.reload} />
                )
              }
              savePicture={
                host && view.isOwner && (
                  <SavePicture name={host.resident.name} profile={host.profile} decor={islandDecor} />
                )
              }
              decor={
                host &&
                (view.isOwner ? (
                  <DecorCard
                    id={decorId}
                    section={decorSection}
                    onSection={(section) => {
                      setDecorTab({ of: username, section });
                      if (section !== 'items') selectItem(null);
                    }}
                    state={decor}
                    own={ownFlag}
                    placing={placing}
                    onPlacing={setPlacing}
                    selectedId={selectedId}
                    onSelect={(id) => {
                      selectItem(id);
                      const item = decor.decor?.items.find((one) => one.id === id);
                      if (item) stage.current?.focusItem({ x: item.x, z: item.z });
                    }}
                    housePick={<HousePicker chart={host.chart} chosen={chosenHouse} onChoose={decor.setHouse} />}
                    terrainPick={(
                      <TerrainPicker
                        value={decor.decor?.terrain ?? 'default'}
                        brush={brush}
                        onBrush={(tile) => setBrushFor({ of: username, brush: tile })}
                        onFill={decor.setTerrain}
                        blocks={decor.decor?.blocks?.length ?? 0}
                        onLevel={() => decor.stack(decor.decor?.blocks ?? [], -MOST_LEVELS)}
                      />
                    )}
                    photoBoard={
                      <PhotoBoardCard
                        photo={photoBoard}
                        onChange={decor.changePhoto}
                        onOpen={showBoard}
                        onPlace={() => {
                          const placed = decor.decor?.items.find((item) => item.kind === 'board');
                          setDecorTab({ of: username, section: 'items' });
                          if (placed) selectItem(placed.id);
                          setPlacing({ kind: 'board', ref: 'photo', label: '사진 전광판', ...(placed ? { itemId: placed.id } : {}) });
                        }}
                      />
                    }
                  >
                    <ElementShelf balance={host.profile.balance} dayMaster={host.profile.dayMaster} placing={placing} onPlacing={setPlacing} full={(decor.decor?.items.length ?? 0) >= MOST_ITEMS} />
                  </DecorCard>
                ) : (
                  <>
                    {photoBoard && <div className="mg-saju-card"><PhotoBoardCard photo={photoBoard} onOpen={showBoard} /></div>}
                    {viewer && mine && compat && (
                      <CompatGiftCard key={`${viewer.id}|${username}|${keyOf(mine.birth)}|${keyOf(host.resident.birth)}`} giverId={viewer.id} giver={mine} recipient={host.resident} compat={compat} leaving={leavingGift} onLeave={() => setLeavingGift((on) => !on)} />
                    )}
                    {giftFlag && <GiveFlagCard key={username} own={giftFlag} onGive={decor.give} />}
                  </>
                ))
              }
              neighbors={neighbors}
              bridge={{ compat, canShow: !!visitorHome, shown: together, onShow: setBridgeShown }}
              onVisibility={onVisibility}
              onProfile={onProfile}
              onAvatar={onAvatar}
              onGuestbook={rereadNotes}
            />
          )}
          </Fragment>
        </div>
      </main>
    </div>
  );
}
