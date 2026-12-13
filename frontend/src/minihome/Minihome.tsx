import './minihome.css';
import './edit/edit.css';

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react';

import type { RapierRigidBody } from '../grain/bodies';

import { DefaultLoadingManager, type Group } from '../grain/scene';

import {
  GaesupWorld,
  ToastHost,
  useAmbientBgm,
  useGameTime,
  useGaesupStoreApi,
  useWeatherStore,
} from '../grain/runtime';

import { ApiRequestError, problemText } from '../api/client';
import { homeApi, lookApi } from '../api/endpoints';
import { followSessionOwner, sessionBelongsTo, trackUnsaved } from '../auth/sessionWork';
import type { CatalogItem, HomeView, Look, ProfileChanges, User } from '../api/types';
import { GameDock } from '../games/GameDock';
import { GameSurface } from '../games/GameSurface';
import { GameWorld } from '../games/GameWorld';
import { GameRoom } from '../games/room';
import { PetButton, PetSheet, usePetIsland } from '../pets/PetPanel';
import { PetWorld } from '../pets/PetWorld';
import { Brand, initialOf, Rail, toneOf, TopActions } from '../shell/Shell';
import { Icon } from '../ui/icons';
import { useTabs } from '../ui/tabs';
import { playerModelUrl } from './character';
import { Decorate } from './Decorate';
import { EditContext, useEditState, useSaver } from './edit/context';
import { EditBar, EditHelp, SaveBanners, StartBanner } from './edit/EditChrome';
import { createEditHistory, readParts, sameParts } from './edit/history';
import { arriveAtStart, changeIsland, createIslandBackup, restoreIsland } from './edit/islandChange';
import { IslandChooser, useIslandChooser } from './edit/IslandChooser';
import { hasUnsaved, heldSavesSettled, leaveIsland, saveUnsaved } from './edit/leave';
import { createIslandSaver } from './edit/save';
import { createEditSession } from './edit/session';
import { useIslandLeaving } from './edit/useIslandLeaving';
import { useIslandStart } from './edit/useIslandStart';
import { Guestbook } from './Guestbook';
import { NeighborsTab, useNeighbors } from './Ilchons';
import { InteractButton } from './InteractButton';
import { templateOf } from './islands';
import { createIslandStore } from './islands/domain';
import { ChatBar, LiveAvatars, LiveRoom, usePresence } from './live';
import { createHomeSaveAdapter } from './persistence';
import { About, minimeOf, ProfileHeader } from './Profile';
import { createGreetingStore, createResidentStore } from './residents';
import { ResidentGreeting, ResidentsWorld } from './ResidentsWorld';
import { Scene, type SceneSettings } from './Scene';
import { SettingsMenu } from './Settings';
import { SharedToast, ShareLink, type Shared } from './ShareLink';
import { StatusPanel } from './StatusPanel';
import { useStored } from './stored';
import { spawnFor } from './village';
import { WEATHER_NOW } from './weather';
import { createMinihomeRuntime, MINIHOME_WORLD_ID } from './world';
import { WorldKeyboard } from './WorldKeyboard';
import { WorldLoading } from './WorldLoading';

// Catalog models and saved islands carry page-relative `gltf/...` URLs; anchor them at the site root for `/@username`.
DefaultLoadingManager.setURLModifier((url) => (url.startsWith('gltf/') ? `/${url}` : url));

/** A north-facing high angle, like a diorama seen from the south; a left drag turns it, a left click walks there. */
const CAMERA = {
  type: 'thirdPerson',
  xDistance: -4,
  yDistance: 10,
  zDistance: -10,
  fov: 42,
  dragOrbit: 'all',
  // Trees and houses between the player and the camera turn see-through; the camera keeps its distance.
  collisionMode: 'fade',
} as const;

type PanelTab = 'guestbook' | 'neighbors' | 'about';
const PANEL_TABS: { id: PanelTab; label: string }[] = [
  { id: 'guestbook', label: '방명록' },
  { id: 'neighbors', label: '이웃' },
  { id: 'about', label: '소개' },
];
const PANEL_TAB_IDS = PANEL_TABS.map((item) => item.id);
/** How long a failed profile change stays on screen; the field it came from keeps its own error. */
const PROFILE_ERROR_MS = 4000;

/** The island's clock and the sky over it now. */
function TimeChip() {
  const time = useGameTime();
  const kind = useWeatherStore((state) => state.current?.kind ?? 'sunny');
  const day = time.hour >= 6 && time.hour < 18;
  const hour = time.hour % 12 === 0 ? 12 : time.hour % 12;
  const sky = WEATHER_NOW[kind];
  return (
    <span className="mg-pill mg-glass mg-time">
      <Icon name={kind === 'sunny' && !day ? 'moon' : sky.icon} />
      {sky.label} · {time.hour < 12 ? '오전' : '오후'} {hour}:{String(time.minute).padStart(2, '0')}
    </span>
  );
}

function Bgm({ enabled }: { enabled: boolean }) {
  useAmbientBgm(enabled);
  return null;
}

/** Follows the viewer's choice of what happens when something hides the player. */
function CameraOcclusion({ fade }: { fade: boolean }) {
  const store = useGaesupStoreApi();
  useEffect(() => {
    store.getState().setCameraOption({ collisionMode: fade ? 'fade' : 'push' });
  }, [store, fade]);
  return null;
}

function IslandPill({ view, minimes }: { view: HomeView; minimes: CatalogItem[] }) {
  const { profile } = view;
  const presence = usePresence();
  const minime = minimeOf(view, minimes);
  return (
    <div className="mg-pill mg-glass mg-island-pill">
      <span className="mg-avatar is-round">{minime?.thumbnailUrl ? <img src={minime.thumbnailUrl} alt="" /> : profile.emoji}</span>
      <div className="mg-island-name">
        <h1>{profile.title}</h1>
        <small>@{profile.username}</small>
      </div>
      {presence.connected && presence.count > 1 && (
        <span className="mg-chip is-soft mg-presence">
          <i className="mg-dot" /> {presence.count}명 함께
        </span>
      )}
      {!view.isOwner && <span className="mg-badge">놀러 옴</span>}
    </div>
  );
}

export type MinihomeProps = {
  view: HomeView;
  viewer: User | null;
  /** The 미니미 the viewer walks the island as: the owner's own, or the visitor's. */
  viewerMinime: string;
  /** The speech balloon the viewer talks in, theirs on every island (the default when not given). */
  viewerBalloon?: string;
  minimes: CatalogItem[];
  /** Furniture copied in from the character studio, for the decorating drawer. */
  studioItems: CatalogItem[];
  /** Published 주민: residents the island draws, and the owner may add. */
  npcItems: CatalogItem[];
  /** The viewer's own look from the wardrobe, which they walk as while they wear it. */
  viewerLook: Look | null;
  onLook: (look: Look | null) => void;
  /** The owner's decorating mode, at `/@username/edit`. */
  editing: boolean;
  onView: (view: HomeView) => void;
};

/** One home's island. Its runtime is this home's alone; mount it under a `key` per home. */
export default function Minihome({ view, viewer, viewerMinime, viewerBalloon, minimes, studioItems, npcItems, viewerLook, onLook, editing, onView }: MinihomeProps) {
  const { profile, isOwner } = view;
  const [saved, setSaved] = useState(false);
  const [shared, setShared] = useState<Shared | null>(null);
  const [profileError, setProfileError] = useState('');
  const profileWrites = useRef<Promise<void>>(Promise.resolve());
  const latestLook = useRef(viewerLook);
  latestLook.current = viewerLook;
  const active = useRef(true);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  // The island's runtime and, around it, its saving, undo history and (for the owner) decorating session.
  const [world] = useState(() => {
    const adapter = createHomeSaveAdapter({ username: profile.username, ownerId: profile.ownerId, worldId: MINIHOME_WORLD_ID, writable: isOwner });
    const residents = createResidentStore();
    const island = createIslandStore();
    const greetings = createGreetingStore();
    const runtime = createMinihomeRuntime(adapter, residents, island, (error, context) => console.error(`[island ${context.source}]`, error));
    // The island from before the owner's last change of kind, kept to go back to.
    const backup = isOwner ? createIslandBackup({ username: profile.username, ownerId: profile.ownerId }) : null;
    const saver = createIslandSaver({ system: runtime.save, adapter, writable: isOwner });
    const history = createEditHistory(runtime.buildingStore);
    const labels = new Map(studioItems.map((item) => [item.id, item.label]));
    const session = isOwner ? createEditSession(runtime, history, labels) : null;
    let released = false;
    let stopSession = () => {};
    // Until the island is let go (left with nothing unsaved, or dropped), signing out saves its edits first and asks
    // before losing what could not be saved.
    const untrack = isOwner ? trackUnsaved(() => !saver.disposed && hasUnsaved(saver.getState()), () => saveUnsaved(saver)) : () => {};
    const release = () => {
      if (released) return;
      released = true;
      untrack(); stopSession(); adapter.dispose(); backup?.dispose();
      void runtime.dispose().catch((error: unknown) => console.error(error));
    };
    // Someone else signing in (or a sign-out) ends this owner's island; the owner signing in again after their session
    // lapsed saves what waited for it, here or after leaving.
    if (isOwner) stopSession = followSessionOwner(profile.ownerId, () => { adapter.dispose(); saver.dispose(); }, () => void saver.flush());
    // An earlier visit to this island may still be saving what it was left with; this one reads the island after that.
    const start = { load: () => heldSavesSettled(profile.username).then(() => saver.load()) };
    return { runtime, saver, start, history, session, residents, greetings, release, island, adapter, backup };
  });
  const { runtime, saver, session, residents, greetings } = world;
  const { failed: startFailed, retry: retryStart } = useIslandStart({ runtime, saver: world.start, history: world.history });
  // Set when the owner chose to leave without edits that could not be saved.
  const discarding = useRef(false);
  useEffect(() => {
    const { history } = world;
    const unwatch = runtime.buildingStore.subscribe((state, previous) => {
      if (!sameParts(readParts(state), readParts(previous))) saver.changed();
    });
    const unwatchResidents = world.residents.subscribe(saver.changed);
    // Rule flags (a chat's choices) change outside the building store; a slow look catches them.
    const poll = window.setInterval(saver.changed, 5000);
    return () => {
      unwatch();
      unwatchResidents();
      window.clearInterval(poll);
      const { release } = world;
      // Leaving the page in the app (another island, 둘러보기, Back) must not drop unsaved edits: they are saved first, and
      // while they cannot be, the island stays in the background, retrying, until they are.
      if (isOwner) leaveIsland(saver, release, discarding.current, profile.username);
      history.stop();
      world.session?.dispose();
      if (!isOwner) {
        saver.dispose();
        release();
      }
    };
  }, [world, runtime, saver, isOwner]);
  const saverState = useSaver(saver);
  const editActive = useEditState(session, (state) => state.active);

  const [settings, setSettings] = useStored<SceneSettings>('scene', {
    quality: 'auto',
    postProcessing: false,
    idleThrottle: true,
  });
  // On a phone, upright or on its side, the panel covers most of the world, so it starts folded there.
  const [panelOpen, setPanelOpen] = useStored<boolean>('panel', !matchMedia('(max-width: 720px), (max-height: 500px)').matches);
  const [tab, setTab] = useState<PanelTab>('guestbook');
  const tabs = useTabs(PANEL_TAB_IDS, tab, setTab);
  // Folding or unfolding the panel by its button leaves the keyboard on the button that brings it back.
  const sideOpen = useRef<HTMLButtonElement>(null);
  const sideClose = useRef<HTMLButtonElement>(null);
  const panelToggled = useRef(false);
  const togglePanel = (open: boolean) => {
    panelToggled.current = true;
    setPanelOpen(open);
  };
  useEffect(() => {
    if (!panelToggled.current) return;
    panelToggled.current = false;
    (panelOpen ? sideClose : sideOpen).current?.focus();
  }, [panelOpen]);
  const [bgm, setBgm] = useState(false);
  const [performance, setPerformance] = useState(false);
  const neighbors = useNeighbors(view, viewer);
  const decorating = editing && isOwner;
  const characterUrl = playerModelUrl(viewerLook, viewerMinime, minimes);
  const urls = useMemo(() => ({ characterUrl }), [characterUrl]);
  // A visitor starts beside the crossroads, not inside the owner standing on it. Where is decided once: a session that
  // lapses and signs in again (or a sign-in on the island) must not move the player.
  const [spawn] = useState(() => spawnFor(isOwner ? null : (viewer?.username ?? null)));
  const playerRef = useRef<RapierRigidBody>(null!);
  const visualRotationRef = useRef<Group>(null!);
  // The kind of island: its sky, rooms and arrival areas. An owner whose island was never saved picks one first (asked
  // once, when it has loaded); 섬 바꾸기 in the drawer opens the same chooser.
  const islandId = useSyncExternalStore(world.island.subscribe, world.island.getState);
  const template = templateOf(islandId);
  const chooser = useIslandChooser(isOwner, saverState.phase, world.adapter);
  const islandChange = useMemo(
    () =>
      world.backup && {
        ...world,
        backup: world.backup,
        arrive: () => arriveAtStart(playerRef.current, session?.getState().active ? session : null),
      },
    [world, session],
  );
  // The same elements on every render, so the memoized scene skips the renders of this page (the panels, the live room).
  const visitors = useMemo(() => <LiveAvatars playerRef={playerRef} />, []);
  const gameWorld = useMemo(() => <GameWorld playerRef={playerRef} />, []);
  const building = useCallback(() => runtime.buildingStore.getState().serialize(), [runtime]);
  const residentsWorld = useMemo(
    () => <ResidentsWorld runtime={runtime} residents={residents} items={npcItems} greetings={greetings} />,
    [runtime, residents, npcItems, greetings],
  );
  // The island's pet: its owner trains it on this page; everyone else sees it where the owner's page relays it.
  const pets = usePetIsland({ username: profile.username, ownerId: profile.ownerId, isOwner });
  const petWorld = useMemo(
    () => pets.home && <PetWorld home={pets.home} runtime={runtime} decorating={decorating} />,
    [pets.home, runtime, decorating],
  );
  const changeSettings = useCallback(
    (next: Partial<SceneSettings>) => setSettings((current) => ({ ...current, ...next })),
    [setSettings],
  );
  // `silent`: the change comes from a field that shows its own error (the autosaved title and status), so no toast.
  const updateProfile = useCallback(
    (changes: ProfileChanges, { silent = false }: { silent?: boolean } = {}) => {
      const write = profileWrites.current.catch(() => undefined).then(async () => {
        if (!sessionBelongsTo(profile.ownerId)) throw new ApiRequestError(409, 'owner_changed', '계정이 바뀌어 저장을 중단했어요.');
        const updated = await homeApi.update({ ...changes, expectedOwnerId: profile.ownerId });
        if (!active.current || !sessionBelongsTo(profile.ownerId)) return;
        onView(updated);
        if (changes.minime && latestLook.current?.worn) {
          latestLook.current = { ...latestLook.current, worn: false };
          onLook(latestLook.current);
        }
        setProfileError('');
      });
      profileWrites.current = write;
      void write.catch((error: unknown) => { if (active.current && !silent) setProfileError(problemText(error)); });
      return write;
    },
    [onView, onLook, profile.ownerId],
  );
  // The link preview's picture, in turn with the other profile saves; its control shows what went wrong itself.
  const saveThumbnail = useCallback(
    (image: string | null) => {
      const write = profileWrites.current.catch(() => undefined).then(async () => {
        if (!sessionBelongsTo(profile.ownerId)) throw new ApiRequestError(409, 'owner_changed', '계정이 바뀌어 저장을 중단했어요.');
        const expectedOwnerId = profile.ownerId;
        const updated = image === null ? await homeApi.removeThumbnail({ expectedOwnerId }) : await homeApi.setThumbnail({ expectedOwnerId, image });
        if (active.current && sessionBelongsTo(profile.ownerId)) onView(updated);
      });
      profileWrites.current = write;
      return write;
    },
    [onView, profile.ownerId],
  );
  const canvasBox = useRef<HTMLDivElement>(null);
  const islandCanvas = useCallback(() => canvasBox.current?.querySelector('canvas') ?? null, []);
  const wearLook = useCallback(() => {
    const write = profileWrites.current.catch(() => undefined).then(async () => {
      if (!sessionBelongsTo(profile.ownerId)) throw new ApiRequestError(409, 'owner_changed', '계정이 바뀌어 저장을 중단했어요.');
      const { look } = await lookApi.wear(true);
      if (active.current && sessionBelongsTo(profile.ownerId)) { latestLook.current = look; onLook(look); setProfileError(''); }
    });
    profileWrites.current = write;
    void write.catch((error: unknown) => { if (active.current) setProfileError(problemText(error)); });
    return write;
  }, [onLook, profile.ownerId]);
  const home = `/@${profile.username}`;
  const save = useCallback(
    () =>
      saver.save().then((ok) => {
        if (ok) setSaved(true);
        return ok;
      }),
    [saver],
  );
  const saveNow = useCallback(() => void save(), [save]);
  const reloaded = () => {
    world.history.stop();
    world.history.start();
  };
  // Leaving saves first (see useIslandLeaving). Going to the island itself keeps it open, so edits the owner chose to
  // leave without go at once (the stored island is loaded again); any other page closes it, and closing drops them.
  const { leave } = useIslandLeaving({
    saver,
    save,
    owner: isOwner,
    decorating,
    editing,
    username: profile.username,
    discarding,
    onReloaded: reloaded,
  });
  const exit = () => leave(home);
  useEffect(() => {
    if (!saved) return undefined;
    const timer = setTimeout(() => setSaved(false), 2200);
    return () => clearTimeout(timer);
  }, [saved]);
  useEffect(() => {
    if (!shared) return undefined;
    const timer = setTimeout(() => setShared(null), 2200);
    return () => clearTimeout(timer);
  }, [shared]);
  useEffect(() => {
    if (!profileError) return undefined;
    const timer = setTimeout(() => setProfileError(''), PROFILE_ERROR_MS);
    return () => clearTimeout(timer);
  }, [profileError]);
  // Hiding the tab saves; closing or reloading it with edits still unsaved asks first.
  const unsaved = decorating && (saverState.dirty || saverState.saving);
  useEffect(() => {
    if (!isOwner) return undefined;
    const hidden = () => {
      if (document.visibilityState === 'hidden') void saver.flush();
    };
    document.addEventListener('visibilitychange', hidden);
    window.addEventListener('pagehide', saver.flush);
    return () => {
      document.removeEventListener('visibilitychange', hidden);
      window.removeEventListener('pagehide', saver.flush);
    };
  }, [isOwner, saver]);
  // Only while there is something to ask about (as edit/leave.ts does): a page with a beforeunload listener is one
  // Firefox does not keep for Back and Forward. The flushes above save the rest.
  useEffect(() => {
    if (!unsaved) return undefined;
    const leaving = (event: BeforeUnloadEvent) => {
      void saver.flush();
      event.preventDefault();
    };
    window.addEventListener('beforeunload', leaving);
    return () => window.removeEventListener('beforeunload', leaving);
  }, [saver, unsaved]);

  return (
    <GaesupWorld runtime={runtime} urls={urls} cameraOption={CAMERA}>
      <Bgm enabled={bgm} />
      <CameraOcclusion fade={settings.cameraFade ?? true} />
      <LiveRoom username={profile.username} viewer={viewer} viewerBalloon={viewerBalloon} characterUrl={characterUrl} playerRef={playerRef} visualRotationRef={visualRotationRef}>
        <GameRoom username={profile.username} viewer={viewer} building={building} playerRef={playerRef} decorating={decorating}>
          <GameSurface className={`mg-world${decorating ? ' is-editing' : ''}${panelOpen ? ' has-panel' : ''}`} style={{ '--mg-island-sky': template.sky.background } as CSSProperties}>
            <div className="mg-world-canvas" ref={canvasBox}>
              {/* The canvas reads the decorating session for its in-world tools (R3F bridges the context). */}
              <EditContext.Provider value={decorating ? session : null}>
                <Scene
                  {...settings}
                  playerRef={playerRef}
                  visualRotationRef={visualRotationRef}
                  spawn={spawn}
                  visitors={visitors}
                  residents={residentsWorld}
                  pet={petWorld}
                  game={gameWorld}
                  template={template}
                />
              </EditContext.Provider>
            </div>
            <WorldLoading />
            <WorldKeyboard enabled={!decorating} />

            {decorating && session ? (
              <>
                <EditBar view={view} session={session} saver={saver} onSave={saveNow} onExit={exit} />
                <Rail />
                {saverState.phase === 'ready' || editActive ? (
                  <Decorate session={session} studioItems={studioItems} residents={residents} npcItems={npcItems} onChangeIsland={chooser.change} ownerId={profile.ownerId} />
                ) : (
                  <p className="mg-edit-wait mg-glass" role="status">
                    {saverState.phase === 'loading' && !startFailed ? '섬을 불러오는 중이에요.' : '섬을 불러오지 못했어요.'}
                  </p>
                )}
                <EditHelp session={session} />
              </>
            ) : (
              <>
                <header className="mg-topbar">
                  <div className="mg-topbar-left">
                    <Brand />
                    <IslandPill view={view} minimes={minimes} />
                    <TimeChip />
                  </div>
                  <TopActions>
                    <ShareLink username={profile.username} onShared={setShared} />
                    {isOwner && <PetButton pets={pets} />}
                    {viewer && <GameDock />}
                    <SettingsMenu settings={settings} onChange={changeSettings} bgm={bgm} onBgm={setBgm} onPerformance={() => setPerformance(true)} />
                  </TopActions>
                </header>
                <Rail />
              </>
            )}

            {/* Folded, on another tab or under the decorating tools, the panel stays mounted, keeping what was typed in it. */}
            <aside className="mg-side mg-glass" aria-label={`${profile.ownerName}의 섬`} hidden={decorating || !panelOpen}>
              <button ref={sideClose} className="mg-icon-btn is-quiet mg-side-close" aria-label="패널 접기" onClick={() => togglePanel(false)}>
                <Icon name="chevronRight" />
              </button>
              <ProfileHeader
                view={view}
                minimes={minimes}
                neighbors={neighbors.list.length}
                onEdit={() => setTab('about')}
              />
              <div className="mg-tabs" {...tabs.list} aria-label="섬 이야기">
                {PANEL_TABS.map((item) => (
                  <button key={item.id} {...tabs.tab(item.id)}>
                    {item.label}
                    {item.id === 'neighbors' && neighbors.received.length > 0 && <span className="mg-badge is-paid">{neighbors.received.length}</span>}
                  </button>
                ))}
              </div>
              <div className="mg-side-body" {...tabs.panel('guestbook')}>
                <Guestbook username={profile.username} viewer={viewer} />
              </div>
              <div className="mg-side-body" {...tabs.panel('neighbors')}>
                <NeighborsTab view={view} viewer={viewer} neighbors={neighbors} />
              </div>
              <div className="mg-side-body" {...tabs.panel('about')}>
                <About view={view} minimes={minimes} look={viewerLook} onUpdate={updateProfile} onWearLook={wearLook} onThumbnail={isOwner ? saveThumbnail : undefined} islandCanvas={islandCanvas} />
              </div>
            </aside>

            {!decorating && (
              <>
                {!panelOpen && (
                  <button ref={sideOpen} className="mg-btn mg-side-open" onClick={() => togglePanel(true)}>
                    <span className="mg-avatar is-round" data-tone={toneOf(profile.username)}>
                      {initialOf(profile.ownerName)}
                    </span>
                    <span className="mg-side-open-label">{profile.ownerName}의 섬 이야기</span>
                  </button>
                )}

                <div className="mg-world-bottom">
                  {isOwner && <PetSheet pets={pets} playerRef={playerRef} />}
                  <ResidentGreeting greetings={greetings} />
                  <InteractButton />
                  <ChatBar signedIn={!!viewer} onOwnerLine={isOwner ? pets.chat : undefined} />
                </div>
                {performance && <StatusPanel onClose={() => setPerformance(false)} />}
              </>
            )}

            {saved && (
              <p className="mg-toast mg-glass" role="status">
                <Icon name="check" /> 섬을 저장했어요
              </p>
            )}
            <SharedToast shared={shared} />
            {startFailed && <StartBanner onRetry={retryStart} />}
            {profileError && <p className="mg-toast mg-glass mg-error" role="alert">{profileError}</p>}
            <SaveBanners saver={saver} editing={decorating} onReloaded={reloaded} />
            {chooser.mode && islandChange && (
              <IslandChooser
                mode={chooser.mode}
                current={islandId}
                onChange={(id) => changeIsland(islandChange, id)}
                onRestore={() => restoreIsland(islandChange)}
                loadPrevious={islandChange.backup.read}
                onKeep={saver.save}
                onClose={chooser.close}
              />
            )}
            <ToastHost position="top-center" />
          </GameSurface>
        </GameRoom>
      </LiveRoom>
    </GaesupWorld>
  );
}
