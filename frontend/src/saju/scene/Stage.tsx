import { createIslandViewport, islandViewport, pointerRect } from '../../grain/islandViewport';
import { waterClock, pressure } from '../../grain/materials/pressure';
import { timeWorld } from '../../grain/rewind/island';
import { GrassMotion } from '../../grain/materials/grass';
import { windField } from '../../grain/materials/wind';
import { effects } from '../../grain/materials/effects';
import { environment } from '../../grain/materials/environment';
import { MaterialTuner } from '../../grain/materials/MaterialTuner';
import { init as initHand } from 'thousand/hand';
import { BuildingTime } from '../../grain/rewind/buildingTime';
import { RewindControls, mode } from '../../grain/rewind/controls';
import { pickAt } from '../../grain/rewind/visual';
import { gearAtan2, gearCos, gearHypot, gearSin } from 'thousand/gear';
import {
  memo,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
  type Ref,
  type RefObject,
} from 'react';

import type { DecorFlag, DecorItem, Terrain, TerrainBlock, TerrainCell } from '../../api/types';
import {
  CeOpticsWorldEngine,
  type HdrFrame,
  type WorldCameraFrame,
} from 'thousand/eye';
import { rotYMatQ14 } from 'thousand/eye';
import { POS_SCALE, UNIT_Q14 } from 'thousand/eye';
import { flyPetManager, hashUserId } from '../../pets/flypet/flypetClient';
import { BrandMark } from '../../ui/BrandMark';
import type { ChristmasTree } from '../christmas';
import type { Compat } from '../compat';
import type { Profile } from '../profile';
import { WorldResidents } from './WorldResidents';
import { ActorLayer, type ModelFrame, type PickActor } from './ActorLayer';
import type { WalkerControl } from './Walkers';
import { directionalCodes, readDrive } from './seaWalker';
import { walkerTerrain } from './walkerTerrain';
import { WATER_LEVEL } from './waterLevel';
import type { StageFlag } from './Flag';
import type { GuestNote } from './GuestPlaques';
import {
  AZIMUTH,
  clampTilt,
  clampZoom,
  dragShift,
  ELEVATION,
  NO_INSET,
  openArea,
  turnedExtent,
  wheelZoom,
  zoomOf,
  zoomShift,
  type Frame,
  type Inset,
  type Spot,
} from './frames';
import {
  MOGAESUP_TAN_HALF_Y_Q14,
  buildMogaesupIslandScene,
  syncDecorGrass,
  worldSceneKey,
  clearMogaesupSceneCaches,
  type ActorModels,
  type BuiltMogaesupScene,
  type MogaesupPetInfo,
} from './mogaesupWorldScene';

/** A home in the village; `closed` when this viewer may not enter its island. */
export type StageHome = {
  id: string;
  x: number;
  z: number;
  profile: Profile | null;
  closed?: boolean;
  place?: 'harbor';
};
/** A bridge the viewer built, from their own home to a neighbour's. */
export type StageBridge = {
  from: StageHome;
  to: StageHome;
  compat: Compat;
  colors: [string, string];
};
/** Pure numeric island footprint (zero Three.js renderer dependency). */
export type IslandShape = { half: number; corner: number; reach: number };
/** An island's ground footprint as the ocean meets it. */
export type StageIsland = IslandShape & { x: number; z: number; beach?: number };

export type StageGaze = {
  turn: number;
  tilt: number;
  pan: Spot;
  zoom: number;
};

export const UNMOVED_GAZE: StageGaze = {
  turn: 0,
  tilt: ELEVATION,
  pan: { x: 0, z: 0 },
  zoom: 1,
};

/** What the page around the canvas can ask of it. */
export type StageHandle = {
  zoomBy: (factor: number) => void;
  focusItem: (spot: Spot, tall?: number) => void;
  followSubject: () => void;
  resetView: () => void;
  /** Optional on legacy handles. Read a raw scene-linear frame, with optional redo. */
  readHdrFrame?: (age?: number, redo?: number) => Promise<HdrFrame>;
  hdrRewindDepth?: () => number;
};

type StageProps = {
  ref?: Ref<StageHandle>;
  /** Allocates GPU history only for callers using frame replay. */
  hdrHistoryFrames?: number;
  temporalAaEnabled?: boolean;
  onDrawn?: (id: string) => void;
  homes: readonly StageHome[];
  bridges: readonly StageBridge[];
  frame: Frame;
  inset?: Inset;
  flag?: StageFlag | null;
  focus: string | null;
  onVisit?: (id: string) => void;
  pins?: ReactNode;
  decor?: ReactNode;
  actorModels?: ActorModels;
  terrain?: Terrain;
  tiles?: readonly TerrainCell[];
  blocks?: readonly TerrainBlock[];
  onPlace?: ((spot: Spot) => void) | undefined;
  onPaint?: ((cells: readonly { x: number; z: number }[]) => void) | undefined;
  onSelectItem?: (id: string) => void;
  onOpenPhoto?: (() => void) | undefined;
  notes?: readonly GuestNote[];
  onBoard?: (() => void) | undefined;
  onWalk?: ((spot: Spot, twice: boolean) => void) | undefined;
  walkerControl?: RefObject<WalkerControl> | undefined;
  follow?: (() => readonly [number, number, number] | null) | undefined;
  guardianAway?: boolean;
  treeAt?: readonly [number, number] | null;
  christmasTree?: ChristmasTree | null;
  activePet?: MogaesupPetInfo | null;
  decorItems?: readonly DecorItem[];
  decorFlags?: readonly DecorFlag[];
  overlay?: ReactNode;
};

import { villageShores } from './ocean/villageShore';
import { coastCamera } from './coastCamera';

const TURN_PER_PIXEL = 0.0026;
const TILT_PER_PIXEL = 0.0026;
const DRAG_PIXELS = 6;
const DOUBLE_MS = 350;
const DOUBLE_PIXELS = 24;
const TAU = Math.PI * 2;
const KEY_MOVE = 560;
const KEY_TURN = 1.5;
const KEY_TILT = 0.9;
const KEY_ZOOM = 1.25;
const CLOSE_IN = 2.6;
const TALL_IN_VIEW = 12;

// A frame callback runs before paint. Leave one paint for the loading card and
// its compositor animation before building the island on the main thread.
function afterLoadingPaint(run: () => void) {
  let frame = requestAnimationFrame(() => {
    frame = requestAnimationFrame(run);
  });
  return () => cancelAnimationFrame(frame);
}

type Move = 'forward' | 'back' | 'left' | 'right' | 'turnLeft' | 'turnRight' | 'up' | 'down';
const KEYS: Readonly<Record<string, Move>> = {
  KeyW: 'forward',
  ArrowUp: 'forward',
  KeyS: 'back',
  ArrowDown: 'back',
  KeyA: 'left',
  ArrowLeft: 'left',
  KeyD: 'right',
  ArrowRight: 'right',
  KeyQ: 'turnLeft',
  KeyE: 'turnRight',
  KeyR: 'up',
  PageUp: 'up',
  KeyF: 'down',
  PageDown: 'down',
};
const ZOOM_KEYS: Readonly<Record<string, number>> = {
  Equal: KEY_ZOOM,
  NumpadAdd: KEY_ZOOM,
  Minus: 1 / KEY_ZOOM,
  NumpadSubtract: 1 / KEY_ZOOM,
};

function keptByPage(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return !!target.closest(
    'input, textarea, select, [contenteditable=""], [contenteditable="true"], main, [role="dialog"], [role="tablist"], [role="radiogroup"], [role="menu"], [role="listbox"]',
  );
}

function over(island: StageIsland, spot: Spot): boolean {
  const flat = island.half - island.corner;
  const dx = Math.max(Math.abs(spot.x - island.x) - flat, 0);
  const dz = Math.max(Math.abs(spot.z - island.z) - flat, 0);
  return island.corner >= 0 && dx * dx + dz * dz <= island.corner * island.corner;
}

const EMPTY_TILES: readonly TerrainCell[] = [];
const EMPTY_BLOCKS: readonly TerrainBlock[] = [];
const EMPTY_ITEMS: readonly DecorItem[] = [];
const EMPTY_FLAGS: readonly DecorFlag[] = [];

/**
 * Native Thousand-Eye WebGPU World Stage (`CeOpticsWorldEngine` / `ZG1-ZG3`).
 * Renders the authentic `mogaesup` island geometry (`HomeEstate`, `buildHouse`, `buildHome`,
 * `ChristmasTree` + gifts, `Bridge`, `FlagIsland`, `Guardian`, and live `FlyPet`) directly through
 * the 0-Float Morton BLAS/TLAS compute raytracer at strict 1:1 `H_NATIVE_RES` resolution.
 */
function StageImpl({
  ref,
  hdrHistoryFrames = 0,
  temporalAaEnabled = true,
  onDrawn,
  homes,
  bridges,
  frame,
  inset = NO_INSET,
  flag = null,
  onVisit,
  pins,
  focus,
  notes,
  onBoard,
  decor,
  actorModels: replacements,
  onSelectItem,
  onOpenPhoto,
  terrain = 'default',
  tiles = EMPTY_TILES,
  blocks = EMPTY_BLOCKS,
  onPlace,
  onPaint,
  onWalk,
  walkerControl,
  follow,
  guardianAway = false,
  treeAt = null,
  christmasTree = null,
  activePet = null,
  decorItems = EMPTY_ITEMS,
  decorFlags = EMPTY_FLAGS,
  overlay,
}: StageProps) {
  const box = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const worldScene = useRef<BuiltMogaesupScene['scene'] | null>(null);
  const modelFrame = useRef<ModelFrame | null>(null);
  const pickActor = useRef<PickActor | null>(null);
  const layer = useRef<HTMLDivElement>(null);
  const engineRef = useRef<CeOpticsWorldEngine | null>(null);

  const gaze = useRef<StageGaze>({ ...UNMOVED_GAZE, pan: { ...UNMOVED_GAZE.pan } });
  const eased = useRef({ turn: 0, tilt: ELEVATION, panX: 0, panZ: 0, zoom: 1 });
  const eyeScratch = useRef<[number, number, number]>([48, 46, 48]);
  const targetScratch = useRef<[number, number, number]>([0, 1.5, 0]);
  const petPosScratch = useRef<[number, number, number]>([0, 0, 0]);
  const lastCamRef = useRef<WorldCameraFrame | null>(null);
  const lastPetStepRef = useRef(0);
  const pxPerMetreRef = useRef(24);

  const village = homes[0]?.id ?? '';
  const villageRef = useRef(village);
  const homesRef = useRef(homes);
  homesRef.current = homes;
  const frameRef = useRef(frame);
  frameRef.current = frame;
  const insetRef = useRef(inset);
  insetRef.current = inset;
  const activePetRef = useRef(activePet);
  activePetRef.current = activePet;
  const onDrawnRef = useRef(onDrawn);
  useLayoutEffect(() => { onDrawnRef.current = onDrawn; }, [onDrawn]);
  const following = useRef(true);
  const followed = useRef(follow);
  followed.current = follow;

  const [generation, setGeneration] = useState(0);
  const losses = useRef(0);
  const [failed, setFailed] = useState(false);
  const [drawnFor, setDrawnFor] = useState<string | null>(null);
  const [paintedGeneration, setPaintedGeneration] = useState(-1);
  const [rendering, setRendering] = useState(false);
  const loadingStatus = rendering ? '첫 화면을 그리는 중' : '섬을 준비하는 중';
  const engineReadyRef = useRef(false);
  const drawn = drawnFor === village && village.length > 0;

  // Content fingerprint so UI toggles (pet panel, chat, snow pill) NEVER rebuild geometry or GPU buffers!
  const hasWebGpu = typeof navigator !== 'undefined' && 'gpu' in navigator;
  const actorModels = decor != null ? replacements : undefined;
  // The legacy graph already contains the actual resident (or its walking owner).
  // Never put a generated placeholder dog in front of that model.
  const skipStandIn = guardianAway || decor != null;
  const sceneKey = useMemo(() => hasWebGpu ? worldSceneKey({
    homes, bridges, flag, terrain, tiles, blocks, treeAt, christmasTree, activePet, guardianAway: skipStandIn, actorModels,
  }) : '', [hasWebGpu, homes, bridges, flag, terrain, tiles, blocks, treeAt, christmasTree, activePet, skipStandIn, actorModels]);

  const sceneInputs = {
    homes, bridges, flag, terrain, tiles, blocks, treeAt, christmasTree, decorItems, decorFlags, activePet, guardianAway: skipStandIn, actorModels,
  };
  const sceneInputsRef = useRef(sceneInputs);
  sceneInputsRef.current = sceneInputs;
  const sceneMetaRef = useRef<Pick<BuiltMogaesupScene, 'petInstIdx' | 'petBasePos' | 'grass' | 'crowns'>>({
    petInstIdx: -1,
    petBasePos: [0, 0, 0],
    grass: [],
  });
  const lastUploadedKeyRef = useRef('');
  const requestRef = useRef({ village, sceneKey, pending: true, notified: false });
  useLayoutEffect(() => {
    villageRef.current = village;
    const previous = requestRef.current;
    const changed = previous.village !== village;
    requestRef.current = {
      village, sceneKey, pending: changed || previous.pending, notified: !changed && previous.notified,
    };
  }, [village, sceneKey]);
  const lastPetPoseRef = useRef<{ x: number; z: number; y: number }>({ x: 0, z: 0, y: -1 });

  useLayoutEffect(() => {
    gaze.current = { ...UNMOVED_GAZE, pan: { ...UNMOVED_GAZE.pan } };
    eased.current = { turn: 0, tilt: ELEVATION, panX: 0, panZ: 0, zoom: 1 };
    following.current = true;
    setDrawnFor(null);
    setRendering(false);
  }, [village]);

  const islands = useMemo<StageIsland[]>(() => villageShores(homes, flag), [homes, flag]);
  const islandsRef = useRef(islands);
  islandsRef.current = islands;
  useLayoutEffect(() => {
    const home = homes[0];
    if (!walkerControl || !home) return;
    const held = walkerControl.current;
    held.area = walkerTerrain(home, islands, bridges, treeAt, !!actorModels?.care);
    return () => { delete held.area; };
  }, [walkerControl, homes, islands, bridges, treeAt, actorModels?.care]);

  const bounds = useRef({ minX: -30, maxX: 30, minZ: -30, maxZ: 30 });
  bounds.current = islands.length > 0
    ? {
        minX: Math.min(...islands.map((island) => island.x - island.half)),
        maxX: Math.max(...islands.map((island) => island.x + island.half)),
        minZ: Math.min(...islands.map((island) => island.z - island.half)),
        maxZ: Math.max(...islands.map((island) => island.z + island.half)),
      }
    : { minX: -30, maxX: 30, minZ: -30, maxZ: 30 };

  const aim = useRef(frame.target);
  aim.current = frame.target;
  const [aimX, , aimZ] = frame.target;
  useEffect(() => {
    gaze.current.pan = { x: 0, z: 0 };
  }, [aimX, aimZ]);

  const moveBy = (shift: Spot) => {
    const { pan } = gaze.current;
    const [x, , z] = aim.current;
    const { minX, maxX, minZ, maxZ } = bounds.current;
    pan.x = Math.min(maxX - x, Math.max(minX - x, pan.x + shift.x));
    pan.z = Math.min(maxZ - z, Math.max(minZ - z, pan.z + shift.z));
  };

  const reset = () => {
    const now = gaze.current;
    gaze.current = {
      turn: Math.round(now.turn / TAU) * TAU,
      tilt: ELEVATION,
      pan: { x: 0, z: 0 },
      zoom: 1,
    };
  };

  const screenToGround = (clientX: number, clientY: number, heightY = 0): Spot | null => {
    const el = box.current;
    if (!el) return null;
    const rect = pointerRect(canvasRef.current ?? el);
    if (rect.width <= 0 || rect.height <= 0) return null;
    const cam = lastCamRef.current;
    if (!cam) {
      const nx = ((clientX - rect.left) / rect.width - 0.5) * 2;
      const ny = ((clientY - rect.top) / rect.height - 0.5) * 2;
      const [tx, , tz] = aim.current;
      const { pan, zoom } = gaze.current;
      const scale = 18 / Math.max(zoom, 0.5);
      return { x: tx + pan.x + nx * scale, z: tz + pan.z + ny * scale };
    }
    const aspect = cam.width / Math.max(cam.height, 1);
    const tanY = MOGAESUP_TAN_HALF_Y_Q14 / UNIT_Q14;
    const tanX = tanY * aspect;
    const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ndcY = 1 - ((clientY - rect.top) / rect.height) * 2;
    const rx = cam.r[0] / UNIT_Q14; const ry = cam.r[1] / UNIT_Q14; const rz = cam.r[2] / UNIT_Q14;
    const ux = cam.u[0] / UNIT_Q14; const uy = cam.u[1] / UNIT_Q14; const uz = cam.u[2] / UNIT_Q14;
    const fx = cam.f[0] / UNIT_Q14; const fy = cam.f[1] / UNIT_Q14; const fz = cam.f[2] / UNIT_Q14;
    const dx = fx + rx * (ndcX * tanX) + ux * (ndcY * tanY);
    const dy = fy + ry * (ndcX * tanX) + uy * (ndcY * tanY);
    const dz = fz + rz * (ndcX * tanX) + uz * (ndcY * tanY);
    if (Math.abs(dy) < 1e-5) return null;
    const ox = cam.posQ10[0] / POS_SCALE;
    const oy = cam.posQ10[1] / POS_SCALE;
    const oz = cam.posQ10[2] / POS_SCALE;
    const t = (heightY - oy) / dy;
    if (t <= 0) return null;
    return { x: ox + dx * t, z: oz + dz * t };
  };

  const zoomAt = (factor: number, x?: number, y?: number) => {
    const before = gaze.current.zoom;
    const after = clampZoom(before * factor);
    gaze.current.zoom = after;
    if (x === undefined || y === undefined || after === before) return;
    if (following.current && followed.current?.()) return;
    const [tx, , tz] = aim.current;
    const { pan } = gaze.current;
    const under = screenToGround(x, y, 0);
    if (under) moveBy(zoomShift(under, { x: tx + pan.x, z: tz + pan.z }, before, after));
  };

  useImperativeHandle(
    ref,
    () => ({
      hdrRewindDepth: () => engineRef.current?.hdrRewindDepth ?? 0,
      readHdrFrame: async (age = 0, redo = 0) => {
        const engine = engineRef.current;
        if (!engine || !engineReadyRef.current) throw new Error('World is not ready');
        return engine.readHdrFrame(age, redo);
      },
      zoomBy: (factor) => {
        gaze.current.zoom = clampZoom(gaze.current.zoom * factor);
      },
      focusItem: ({ x, z }, tall = 1.2) => {
        following.current = false;
        const [tx, , tz] = aim.current;
        moveBy({ x: x - (tx + gaze.current.pan.x), z: z - (tz + gaze.current.pan.z) });
        const targetZoom = tall > TALL_IN_VIEW ? (CLOSE_IN * TALL_IN_VIEW) / tall : CLOSE_IN;
        gaze.current.zoom = clampZoom(Math.max(gaze.current.zoom, targetZoom));
      },
      followSubject: () => {
        gaze.current.zoom = clampZoom(Math.max(CLOSE_IN, gaze.current.zoom));
        following.current = true;
      },
      resetView: () => {
        reset();
      },
    }),
    [],
  );

  // Sync updated island scene ONLY when actual geometry content key changes (0 rebuilds on UI toggles!)
  // Defers cache eviction by 300ms so late boot arrivals (christmasTree/activePet) reuse cached home0/neighbours in <40ms,
  // then releases all temporary BLAS/BVH scratch arrays well before steady-state begins!
  const cacheClearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scheduleCacheClear = () => {
    if (cacheClearTimerRef.current !== null) clearTimeout(cacheClearTimerRef.current);
    cacheClearTimerRef.current = setTimeout(() => {
      cacheClearTimerRef.current = null;
      clearMogaesupSceneCaches();
    }, 300);
  };

  useEffect(() => {
    const engine = engineRef.current;
    if (!sceneKey || !engine || lastUploadedKeyRef.current === sceneKey) return undefined;
    const upload = () => {
      if (engine !== engineRef.current || requestRef.current.sceneKey !== sceneKey) return;
      const built = buildMogaesupIslandScene(sceneInputsRef.current);
      sceneMetaRef.current = { petInstIdx: built.petInstIdx, petBasePos: built.petBasePos, grass: built.grass, crowns: built.crowns ?? [] };
      engine.setCustomScene(built.scene);
      worldScene.current = built.scene;
      lastUploadedKeyRef.current = sceneKey;
      lastPetPoseRef.current = { x: 0, z: 0, y: -1 };
      scheduleCacheClear();
      if (requestRef.current.pending) setRendering(true);
    };
    // A different village shows the meter again. Edits to a visible island stay immediate.
    if (requestRef.current.pending) return afterLoadingPaint(upload);
    upload();
    return undefined;
  }, [sceneKey]);

  useEffect(() => {
    const engine = engineRef.current;
    if (engine && engineReadyRef.current && lastUploadedKeyRef.current === sceneKey) {
      syncDecorGrass(engine, sceneMetaRef.current.grass, decorItems);
    }
  }, [decorItems, sceneKey]);

  useEffect(() => {
    if (!hasWebGpu || failed) return undefined;
    return afterLoadingPaint(() => setPaintedGeneration(generation));
  }, [hasWebGpu, failed, generation]);

  // The native engine owns the only canvas, the GPU device and presentation.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    if (typeof navigator === 'undefined' || !('gpu' in navigator)) {
      const ua = typeof navigator !== 'undefined' ? (navigator as Navigator).userAgent : '';
      if (typeof window !== 'undefined' && !('vitest' in window) && !/jsdom/i.test(ua)) {
        setFailed(true);
      }
      return undefined;
    }

    if (paintedGeneration !== generation) return undefined;
    let alive = true;
    const lastPinState = { layout: islandViewport(canvas), px: 0, py: 0, pz: 0, fx: 0, fy: 0, fz: 0, w: 0, h: 0, count: -1 };

    const updatePins = (cam: WorldCameraFrame) => {
      const host = layer.current;
      if (!host) return;
      const count = host.childElementCount;
      if (count === 0) return;
      const [px, py, pz] = cam.posQ10;
      const [fx, fy, fz] = cam.f;
      if (
        lastPinState.layout === islandViewport(canvas) &&
        lastPinState.count === count &&
        lastPinState.w === cam.width &&
        lastPinState.h === cam.height &&
        lastPinState.px === px &&
        lastPinState.py === py &&
        lastPinState.pz === pz &&
        lastPinState.fx === fx &&
        lastPinState.fy === fy &&
        lastPinState.fz === fz
      ) {
        return;
      }
      lastPinState.layout = islandViewport(canvas);
      lastPinState.count = count;
      lastPinState.w = cam.width;
      lastPinState.h = cam.height;
      lastPinState.px = px;
      lastPinState.py = py;
      lastPinState.pz = pz;
      lastPinState.fx = fx;
      lastPinState.fy = fy;
      lastPinState.fz = fz;

      const cssW = host.clientWidth || cam.width;
      const cssH = host.clientHeight || cam.height;
      const tanXQ14 = Math.max(1, Math.round(MOGAESUP_TAN_HALF_Y_Q14 * cam.width / Math.max(1,cam.height)));
      const list = homesRef.current;
      if (host.scrollLeft || host.scrollTop) host.scrollLeft = host.scrollTop = 0;

      for (const el of host.querySelectorAll<HTMLElement>('[data-pin]')) {
        const home = list.find((item) => item.id === el.dataset['pin']);
        if (!home) continue;
        const wx = Math.round(home.x * POS_SCALE);
        const wz = Math.round(home.z * POS_SCALE);
        const wy = Math.round((home.profile ? 4.4 : 2.2) * POS_SCALE);
        const dx = (wx - px) >> 4;
        const dy = (wy - py) >> 4;
        const dz = (wz - pz) >> 4;
        const vz = (dx * fx + dy * fy + dz * fz) >> 10;
        if (vz < 256) {
          el.style.visibility = 'hidden';
          continue;
        }
        const vx = (dx * cam.r[0] + dy * cam.r[1] + dz * cam.r[2]) >> 10;
        const vy = (dx * cam.u[0] + dy * cam.u[1] + dz * cam.u[2]) >> 10;
        const ndcX = Math.trunc((vx << 12) / Math.max(((vz >> 4) * tanXQ14) >> 10, 1));
        const ndcY = Math.trunc((vy << 12) / Math.max(((vz >> 4) * MOGAESUP_TAN_HALF_Y_Q14) >> 10, 1));
        const sx = ((ndcX + 4096) * cssW) / 8192;
        const sy = ((4096 - ndcY) * cssH) / 8192;
        el.style.transform = `translate(${sx.toFixed(1)}px, ${sy.toFixed(1)}px) translate(-50%, -100%)`;
        const outside = sx < 0 || sx > cssW || sy < 0 || sy > cssH;
        if ((el.style.visibility === 'hidden') !== outside) el.style.visibility = outside ? 'hidden' : '';
        el.dataset['placed'] = '';
      }
    };

    const buildingTime = new BuildingTime();
    let rigidReady = false;
    void initHand().then(() => { rigidReady=true; }).catch(error=>console.error('Island dynamics unavailable',error));
    const grassMotion = new GrassMotion();
    const crownMotion = new GrassMotion();
    const windInput = new Int32Array(80);
    let habitat: typeof sceneMetaRef.current | undefined;
    const windCells=new Int16Array(128*128);
    const sampleWind = (x:number,z:number)=>windField(x,z,timeWorld.tick,windInput,effects.pulses,windCells);
    const sampleCrown = (x:number,z:number)=>sampleWind(x,z)>>3;
    let lastEl:number|undefined,lastAz:number|undefined;
    let cosEl=0,sinEl=0,cosAz=0,sinAz=0;
    const refreshCamera=()=>{if(alive)lastCamRef.current=engine.getCameraSnapshot();};
    const initialKey = sceneKey;
    let initialScene = undefined;
    if (initialKey) {
      const initialBuilt = buildMogaesupIslandScene(sceneInputsRef.current);
      lastUploadedKeyRef.current = initialKey;
      sceneMetaRef.current = { petInstIdx: initialBuilt.petInstIdx, petBasePos: initialBuilt.petBasePos, grass: initialBuilt.grass, crowns: initialBuilt.crowns ?? [] };
      initialScene = initialBuilt.scene;
      worldScene.current = initialScene;
    }
    const engine = new CeOpticsWorldEngine(canvas, (hud) => {
      if (alive && hud.error && !engineReadyRef.current) {
        setFailed(true);
        console.error('Thousand-Eye', hud.error);
      }
    }, undefined, {
      islandMode: true,
      hdrHistoryFrames,
      temporalAaEnabled,
      externalInput: true,
      ...(initialScene ? { initialCustomScene: initialScene } : {}),
      onWorldSurface: surface => {
        if (!alive) return;
        lastCamRef.current = surface.camera;
        updatePins(surface.camera);
        // Borrow the SDK's existing RGB10 display buffer for refraction.
        // The swap-chain texture is render-only and cannot be sampled.
        const {curRawRgbBuf:rawRgb}=engine as unknown as {curRawRgbBuf:GPUBuffer};
        Object.assign(surface,{rawRgb,waterPaths:(engine as unknown as {worldAuxBuf:GPUBuffer}).worldAuxBuf});
        modelFrame.current?.(surface);
      },
      onFirstFrame: () => {
        if (!alive) return;
        scheduleCacheClear();
        engineReadyRef.current = true;
        // Pose updates before the first TLAS exists are ignored. Reconcile the latest edit now.
        if (lastUploadedKeyRef.current === requestRef.current.sceneKey) {
          syncDecorGrass(engine, sceneMetaRef.current.grass, sceneInputsRef.current.decorItems);
        }
      },
      onFrame: (cam) => {
        if (!alive) return;
        if (rigidReady) buildingTime.sync(engine, worldScene);
        const plants=sceneMetaRef.current;
        if(habitat!==plants){
          habitat=plants;
          effects.setPlants(plants.grass,plants.crowns??[]);
        }
        pressure(windInput,timeWorld.tick,timeWorld.entities);
        environment.present();
        // All grass and tree anchors share this snapshot. Reset even when
        // revisiting the same tick because edits can change pressure or gusts.
        windCells.fill(-32768);
        grassMotion.sync(engine, worldScene.current, plants.grass, timeWorld.tick, sampleWind,true,effects.detached);
        if(plants.crowns) crownMotion.sync(engine,worldScene.current,plants.crowns,timeWorld.tick,sampleCrown,true,effects.detached);
        lastCamRef.current = cam;
        const request = requestRef.current;
        if (request.pending && request.village && request.sceneKey === lastUploadedKeyRef.current) {
          // World invokes onFrame before submit and advances frameIndex after submit in the same task.
          queueMicrotask(() => {
            if (!alive || engineRef.current !== engine || !engineReadyRef.current ||
                requestRef.current !== request || !request.pending || lastUploadedKeyRef.current !== request.sceneKey ||
                engine.getCameraSnapshot().frameIndex <= cam.frameIndex) return;
            request.pending = false;
            setDrawnFor(request.village);
            if (!request.notified) {
              request.notified = true;
              onDrawnRef.current?.(request.village);
            }
          });
        }

        // Smooth authentic mogaesup SE 3/4 camera framing (0 per-frame heap allocations!)
        const want = gaze.current;
        const cur = eased.current;
        const curFrame = frameRef.current;
        if (following.current && followed.current) {
          const spot = followed.current();
          if (spot) {
            const [ax, , az] = curFrame.target;
            const { minX, maxX, minZ, maxZ } = bounds.current;
            want.pan.x = Math.min(maxX - ax, Math.max(minX - ax, spot[0] - ax));
            want.pan.z = Math.min(maxZ - az, Math.max(minZ - az, spot[2] - az));
          }
        }
        const alpha = 0.22;
        cur.turn += (want.turn - cur.turn) * alpha;
        cur.tilt += (want.tilt - cur.tilt) * alpha;
        cur.panX += (want.pan.x - cur.panX) * alpha;
        cur.panZ += (want.pan.z - cur.panZ) * alpha;
        cur.zoom += (want.zoom - cur.zoom) * alpha;

        const viewport = islandViewport(canvas);
        const cssW = viewport?.cssWidth || box.current?.clientWidth || cam.width;
        const cssH = viewport?.cssHeight || box.current?.clientHeight || cam.height;
        const open = openArea(cssW, cssH, insetRef.current);
        const ext = turnedExtent(curFrame, cur.turn, cur.tilt);
        const pxPerMetre = Math.max(4, zoomOf(ext, open.width, open.height) * cur.zoom);
        pxPerMetreRef.current = pxPerMetre;

        const az = AZIMUTH + cur.turn;
        const el = clampTilt(cur.tilt);
        if(lastEl!==el){lastEl=el;cosEl=gearCos(el);sinEl=gearSin(el);}
        if(lastAz!==az){lastAz=az;cosAz=gearCos(az);sinAz=gearSin(az);}

        const tanY = MOGAESUP_TAN_HALF_Y_Q14 / UNIT_Q14;
        const dist = Math.max(9.0, Math.min(185.0, ((cssH * 0.5) / pxPerMetre) / tanY));

        // Shift camera target so island center rests dead-center in the open viewport area between panels!
        const shiftRightM = -open.x / pxPerMetre;
        const shiftUpM = open.y / pxPerMetre;
        const rX = cosAz;
        const rZ = -sinAz;
        const uX = -sinEl * sinAz;
        const uY = cosEl;
        const uZ = -sinEl * cosAz;

        const tx = curFrame.target[0] + cur.panX + rX * shiftRightM + uX * shiftUpM;
        const ty = curFrame.target[1] + uY * shiftUpM;
        const tz = curFrame.target[2] + cur.panZ + rZ * shiftRightM + uZ * shiftUpM;

        const ex = tx + cosEl * sinAz * dist;
        const ey = ty + sinEl * dist;
        const ez = tz + cosEl * cosAz * dist;

        const eyeArr = eyeScratch.current;
        const tgtArr = targetScratch.current;
        eyeArr[0] = ex; eyeArr[1] = ey; eyeArr[2] = ez;
        tgtArr[0] = tx; tgtArr[1] = ty; tgtArr[2] = tz;
        const bench = (window as Window & { __coastBench?: { shot: string } }).__coastBench;
        if (bench && ['127.0.0.1','localhost'].includes(location.hostname)) {
          const structures = ('fracture' in bench) ? buildingTime.inspect() : [];
          Object.assign(bench,{structures,physicsTick:timeWorld.tick});
          const group = structures.find(g=>g.id===bench.shot);
          coastCamera(bench.shot, eyeArr, tgtArr, tanY, cam.width / Math.max(1,cam.height), group?.bounds);
        }
        engine.setExternalCamera(eyeArr, tgtArr, false);
        // World applies external camera changes after this callback, before submitting its frame.
        queueMicrotask(refreshCamera);

        // Gently drive live FlyPet dog pose in the front lawn at ~6 Hz (0 heap alloc, single-slot GPU write!)
        const meta = sceneMetaRef.current;
        const pet = activePetRef.current;
        if (meta.petInstIdx >= 0 && pet && flyPetManager.isReady()) {
          const nowMs = performance.now();
          if (nowMs - lastPetStepRef.current >= 160 && flyPetManager.has(villageRef.current, pet.id)) {
            lastPetStepRef.current = nowMs;
            const snap = flyPetManager.step(villageRef.current, pet.id, {
              dt: 0.16,
              ownerX: 0,
              ownerY: 0,
              userIdHash: hashUserId(villageRef.current),
              externalLoop: true,
              nowMs,
            });
            if (snap) {
              const bx = meta.petBasePos[0];
              const bz = meta.petBasePos[2];
              const home0 = homesRef.current[0];
              const wx = (home0?.x ?? 0) + bx + Math.max(-4.5, Math.min(4.5, snap.x * 0.7));
              const wz = (home0?.z ?? 0) + bz + Math.max(-4.5, Math.min(4.5, snap.y * 0.7));
              const pxQ = Math.round(wx * POS_SCALE) | 0;
              const pzQ = Math.round(wz * POS_SCALE) | 0;
              const yawQ16 = (Math.round((((-snap.heading + Math.PI * 0.5) % TAU + TAU) % TAU) * (65536 / TAU)) & 65535);
              const lp = lastPetPoseRef.current;
              if (Math.abs(pxQ - lp.x) > 16 || Math.abs(pzQ - lp.z) > 16 || Math.abs(yawQ16 - lp.y) > 96) {
                lp.x = pxQ; lp.z = pzQ; lp.y = yawQ16;
                const pArr = petPosScratch.current;
                pArr[0] = pxQ; pArr[1] = 0; pArr[2] = pzQ;
                engine.setDynamicInstancePose(meta.petInstIdx, pArr, rotYMatQ14(yawQ16));
              }
            }
          }
        }

      },
      onDeviceLost: () => {
        if (!alive) return;
        engineReadyRef.current = false;
        requestRef.current.pending = true;
        setDrawnFor(null);
        setRendering(false);
        if (losses.current++ < 2) setGeneration((c) => c + 1);
        else setFailed(true);
      },
    });
    initialScene = undefined;
    (engine as CeOpticsWorldEngine & { islandWaterClock:()=>number }).islandWaterClock=()=>waterClock(timeWorld.tick);
    engineRef.current = engine;
    setRendering(true);
    const viewport = createIslandViewport(canvas);
    Object.assign(engine, { islandViewport:viewport });
    return () => {
      viewport.dispose();
      alive = false;
      if (cacheClearTimerRef.current !== null) {
        clearTimeout(cacheClearTimerRef.current);
        cacheClearTimerRef.current = null;
      }
      clearMogaesupSceneCaches();
      engineReadyRef.current = false;
      lastUploadedKeyRef.current = '';
      buildingTime.dispose();
      environment.dispose();
      engine.dispose();
      if (engineRef.current === engine) engineRef.current = null;
    };
  }, [generation, paintedGeneration, failed, hdrHistoryFrames, temporalAaEnabled]);

  // Pointer, wheel, pinch, and keyboard gestures (100% preserved from Stage contract)
  const drag = useRef<{
    pointer: number;
    x: number;
    y: number;
    fromX: number;
    fromY: number;
    kept: boolean;
    turn: boolean;
    click: boolean;
  } | null>(null);
  const touches = useRef(new Map<number, { x: number; y: number }>());
  const spread = useRef(0);
  const middle = useRef<{ x: number; y: number } | null>(null);
  const twist = useRef<number | null>(null);
  const tapped = useRef<{ at: number; x: number; y: number } | null>(null);

  const apart = () => {
    const [a, b] = [...touches.current.values()];
    return a && b ? gearHypot(a.x - b.x, a.y - b.y) : 0;
  };
  const centreOf = () => {
    const [a, b] = [...touches.current.values()];
    return a && b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : null;
  };
  const angleOf = () => {
    const [a, b] = [...touches.current.values()];
    return a && b ? gearAtan2(b.y - a.y, b.x - a.x) : null;
  };

  useEffect(() => {
    const element = box.current;
    if (!element) return undefined;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      if (mode.enabled && mode.scrub(Math.sign(event.deltaY)*8)) return;
      const lines =
        event.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? 16
          : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? 100
            : 1;
      zoomAt(wheelZoom(event.deltaY * lines, event.ctrlKey), event.clientX, event.clientY);
    };
    let last = 1;
    const pinch = (event: Event) => {
      event.preventDefault();
      const { scale, clientX, clientY } = event as Event & {
        scale?: unknown;
        clientX?: number;
        clientY?: number;
      };
      if (typeof scale !== 'number' || !(scale > 0)) return;
      if (event.type === 'gesturechange' && touches.current.size === 0) {
        zoomAt(scale / last, clientX, clientY);
      }
      last = scale;
    };
    const menu = (event: MouseEvent) => {
      if (event.target instanceof HTMLCanvasElement) event.preventDefault();
    };
    element.addEventListener('wheel', wheel, { passive: false });
    element.addEventListener('gesturestart', pinch);
    element.addEventListener('gesturechange', pinch);
    element.addEventListener('contextmenu', menu);
    return () => {
      element.removeEventListener('wheel', wheel);
      element.removeEventListener('gesturestart', pinch);
      element.removeEventListener('gesturechange', pinch);
      element.removeEventListener('contextmenu', menu);
    };
  }, []);

  const pressed = useRef(new Set<Move>());
  const steering = onWalk && !onPlace && !onPaint ? walkerControl : undefined;
  useLayoutEffect(() => {
    const held = new Set<string>();
    const updateDrive = () => {
      if (!steering) return;
      const drive = readDrive(held);
      steering.current.drive = drive;
      if (drive) {
        steering.current.goal = null;
        following.current = true;
      }
    };
    let raf = 0;
    let last = 0;
    const step = (now: number) => {
      const moves = pressed.current;
      if (moves.size === 0) {
        raf = 0;
        return;
      }
      const elapsed = Math.min(0.05, (now - last) / 1000);
      last = now;
      const along = (moves.has('forward') ? 1 : 0) - (moves.has('back') ? 1 : 0);
      const across = (moves.has('right') ? 1 : 0) - (moves.has('left') ? 1 : 0);
      const pxPerMetre = Math.max(4, pxPerMetreRef.current);
      if (along || across) {
        following.current = false;
        const azimuth = AZIMUTH + gaze.current.turn;
        const metres = (KEY_MOVE * elapsed) / pxPerMetre / gearHypot(along, across);
        moveBy({
          x: (-gearSin(azimuth) * along + gearCos(azimuth) * across) * metres,
          z: (-gearCos(azimuth) * along - gearSin(azimuth) * across) * metres,
        });
      }
      const turn = (moves.has('turnLeft') ? 1 : 0) - (moves.has('turnRight') ? 1 : 0);
      if (turn) gaze.current.turn += turn * KEY_TURN * elapsed;
      const rise = (moves.has('up') ? 1 : 0) - (moves.has('down') ? 1 : 0);
      if (rise) gaze.current.tilt = clampTilt(gaze.current.tilt + rise * KEY_TILT * elapsed);
      raf = requestAnimationFrame(step);
    };
    const down = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey || keptByPage(event.target)) return;
      if (steering && !mode.enabled && (directionalCodes.has(event.code) || event.code === 'ShiftLeft' || event.code === 'ShiftRight')) {
        if (directionalCodes.has(event.code)) event.preventDefault();
        if (event.repeat || held.has(event.code)) return;
        held.add(event.code);
        updateDrive();
        return;
      }
      const move = KEYS[event.code];
      const factor = ZOOM_KEYS[event.code];
      if (!move && !factor && event.code !== 'Home') return;
      event.preventDefault();
      if (event.code === 'Home') return reset();
      if (factor) return void zoomAt(factor);
      pressed.current.add(move!);
      if (!raf) {
        last = performance.now();
        raf = requestAnimationFrame(step);
      }
    };
    const up = (event: KeyboardEvent) => {
      if (held.delete(event.code)) updateDrive();
      const move = KEYS[event.code];
      if (move) pressed.current.delete(move);
    };
    const away = () => {
      pressed.current.clear();
      held.clear();
      updateDrive();
    };
    const focusChanged = (event: FocusEvent) => { if (keptByPage(event.target)) away(); };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', away);
    window.addEventListener('focusin', focusChanged);
    document.addEventListener('visibilitychange', away);
    return () => {
      away();
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', away);
      window.removeEventListener('focusin', focusChanged);
      document.removeEventListener('visibilitychange', away);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [steering, village]);

  const press = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'touch') {
      touches.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
      spread.current = apart();
      middle.current = centreOf();
      twist.current = angleOf();
      if (touches.current.size > 1) {
        drag.current = null;
        tapped.current = null;
        delete event.currentTarget.dataset['turning'];
        return;
      }
    }
    const right = event.pointerType === 'mouse' && event.button === 2;
    if (event.pointerType === 'mouse' && event.button !== 0 && !right) return;
    if (!mode.enabled && onPaint && !right && !event.shiftKey) {
      const spot = screenToGround(event.clientX, event.clientY, 0);
      const home = islandsRef.current[0];
      if (spot && home && over(home, spot)) {
        onPaint([{ x: Math.floor(spot.x - home.x), z: Math.floor(spot.z - home.z) }]);
        return;
      }
    }
    drag.current = {
      pointer: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      fromX: event.clientX,
      fromY: event.clientY,
      kept: false,
      turn: right || event.shiftKey,
      click: !(right || event.shiftKey),
    };
  };

  const release = (event: PointerEvent<HTMLDivElement>) => {
    touches.current.delete(event.pointerId);
    spread.current = apart();
    middle.current = centreOf();
    twist.current = angleOf();
    const held = drag.current;
    if (held?.pointer !== event.pointerId) return;
    drag.current = null;
    delete event.currentTarget.dataset['turning'];
    if (held.kept || !held.click || event.type !== 'pointerup' || !(event.target instanceof HTMLCanvasElement)) {
      return;
    }
    if (mode.enabled) {
      const rect = pointerRect(event.target);
      pickAt(event.clientX-rect.left,event.clientY-rect.top,rect.width,rect.height);
      return;
    }
    const spot = screenToGround(event.clientX, event.clientY, 0);
    const home = islandsRef.current[0];
    if (onPlace) {
      if (spot && home && over(home, spot)) onPlace({ x: spot.x - home.x, z: spot.z - home.z });
      return;
    }
    if (pickActor.current) {
      const rect = pointerRect(event.target);
      const hit = pickActor.current(2 * (event.clientX - rect.left) / rect.width - 1, 1 - 2 * (event.clientY - rect.top) / rect.height);
      if (hit?.handled) return;
      if (hit?.id && onSelectItem) return onSelectItem(hit.id);
      if (hit?.board && onOpenPhoto) return onOpenPhoto();
    }
    const now = performance.now();
    const before = tapped.current;
    tapped.current = { at: now, x: event.clientX, y: event.clientY };
    const twice =
      !!before &&
      now - before.at <= DOUBLE_MS &&
      gearHypot(event.clientX - before.x, event.clientY - before.y) <= DOUBLE_PIXELS;
    if (twice) {
      tapped.current = null;
      if (!spot || !islandsRef.current.some((island) => over(island, spot))) return reset();
    }
    if (spot && onWalk && home && over(home, spot)) {
      following.current = true;
      const submerged = (walkerControl?.current.area?.height(spot.x,spot.z) ?? 0) < WATER_LEVEL;
      onWalk(submerged ? screenToGround(event.clientX,event.clientY,WATER_LEVEL) ?? spot : spot, twice);
      return;
    }
    if (spot && onVisit) {
      const targetHome = homesRef.current.find(
        (h, idx) => !h.closed && idx > 0 && islandsRef.current[idx] && over(islandsRef.current[idx]!, spot),
      );
      if (targetHome) return onVisit(targetHome.id);
    }
    // A single tap on open water is a swim destination. Keep the existing
    // double tap to reset, and give neighbour links and editing precedence.
    if (spot && steering && onWalk && !islandsRef.current.some(i => over(i,spot))) {
      const water = screenToGround(event.clientX,event.clientY,WATER_LEVEL);
      if (!water) return;
      following.current = true;
      onWalk(water,false);
    }
  };

  const lost = (event: PointerEvent<HTMLDivElement>) => {
    if (event.target === event.currentTarget) release(event);
  };

  const pull = (event: PointerEvent<HTMLDivElement>) => {
    const finger = touches.current.get(event.pointerId);
    if (finger) {
      finger.x = event.clientX;
      finger.y = event.clientY;
      if (touches.current.size > 1) {
        const now = apart();
        const centre = centreOf();
        const was = middle.current;
        const angle = angleOf();
        if (angle !== null && twist.current !== null) {
          const turned = gearAtan2(gearSin(angle - twist.current), gearCos(angle - twist.current));
          gaze.current.turn += turned;
        }
        twist.current = angle;
        if (centre && was) {
          const [right, down] = [centre.x - was.x, centre.y - was.y];
          const pxPerMetre = Math.max(4, pxPerMetreRef.current);
          if (Math.abs(down) > Math.abs(right) * 1.5 && Math.abs(now - spread.current) < Math.abs(down) * 0.5) {
            gaze.current.tilt = clampTilt(gaze.current.tilt + down * TILT_PER_PIXEL);
          } else if (right * right + down * down > 0.25) {
            following.current = false;
            moveBy(dragShift(right, down, pxPerMetre, AZIMUTH + gaze.current.turn, gaze.current.tilt));
          }
        }
        if (spread.current > 0 && now > 0) zoomAt(now / spread.current, centre?.x, centre?.y);
        spread.current = now;
        middle.current = centre;
        return;
      }
    }
    const held = drag.current;
    if (!held || held.pointer !== event.pointerId) return;
    if (event.pointerType !== 'touch' && event.buttons === 0) return release(event);
    const right = event.clientX - held.x;
    const down = event.clientY - held.y;
    held.x = event.clientX;
    held.y = event.clientY;
    if (held.turn) {
      gaze.current.turn -= right * TURN_PER_PIXEL;
      gaze.current.tilt = clampTilt(gaze.current.tilt + down * TILT_PER_PIXEL);
    } else {
      const pxPerMetre = Math.max(4, pxPerMetreRef.current);
      following.current = false;
      moveBy(dragShift(right, down, pxPerMetre, AZIMUTH + gaze.current.turn, gaze.current.tilt));
    }
    if (!held.kept && gearHypot(event.clientX - held.fromX, event.clientY - held.fromY) > DRAG_PIXELS) {
      held.kept = true;
      event.currentTarget.setPointerCapture(event.pointerId);
      event.currentTarget.dataset['turning'] = '';
    }
  };

  return (
    <div
      className="mg-saju-canvas"
      ref={box}
      data-engine="thousand-eye-world"
      data-drawn={drawn ? village : undefined}
      data-placing={onPlace ? '' : undefined}
      onClickCapture={event=>{if(mode.enabled && event.target instanceof HTMLCanvasElement)event.stopPropagation();}}
      onPointerDown={press}
      onPointerMove={pull}
      onPointerUp={release}
      onPointerCancel={release}
      onLostPointerCapture={lost}
    >
      {failed ? (
        <p className="mg-saju-canvas-failed">이 브라우저에서는 WebGPU 마을을 그릴 수 없어요</p>
      ) : (
        <div className="mg-saju-world-viewport" style={{ position: 'absolute', inset: 0 }}>
          <canvas
            key={generation}
            ref={canvasRef}
            data-engine="thousand-eye-world"
            aria-hidden="true"
            style={{ width: '100%', height: '100%', display: 'block' }}
          />
        </div>
      )}
      {!failed && decor != null && <><RewindControls /><MaterialTuner /></>}
      {!failed && decor != null && (
        <ActorLayer key={generation} worldScene={worldScene} cameraFrame={lastCamRef} blocks={blocks} pick={pickActor} canvas={canvasRef} submit={modelFrame}>
          {homes.some(home => home.profile) ? (
            <>
              <WorldResidents homes={homes} bridges={bridges} focus={focus} guardianAway={guardianAway} treeAt={treeAt} notes={notes} onBoard={onBoard} />
              {decor}
            </>
          ) : decor}
        </ActorLayer>
      )}
      {overlay}
      <div className="mg-saju-pins" ref={layer}>
        {pins}
      </div>
      {!drawn && !failed && (
        <div className="mg-saju-meter" role="progressbar" aria-label="섬 불러오는 중" aria-valuetext={loadingStatus}>
          <div className="mg-loading-card mg-glass">
            <span className="mg-brand-mark" aria-hidden="true">
              <BrandMark />
            </span>
            <b>{loadingStatus}</b>
            <span className="mg-progress is-indeterminate">
              <i />
            </span>
          </div>
        </div>
      )}
    </div>
  );
}

export const Stage = memo(StageImpl);
