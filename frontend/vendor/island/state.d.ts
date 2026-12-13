// Island data and state services from 1.7.0-mogaesup.2. MIT, see LICENSE.txt.
import * as THREE from '../../src/grain/scene';
import { Vector3, Camera, Object3D, Mesh, Material } from '../../src/grain/scene';
import * as react from 'react';
import react__default, { RefObject, ReactNode } from 'react';
import * as zustand from 'zustand';
import type { HandBody, Physics, RigidBody } from '../../src/grain/bodies';
import type { IPhysicsWorld } from 'thousand/switch';
type PhysicsProps = react.ComponentProps<typeof Physics> & { interpolate?: boolean };
type RigidBodyProps = react.ComponentProps<typeof RigidBody>;
type RigidBodyTypeString = 'dynamic' | 'fixed' | 'kinematicPosition' | 'kinematicVelocity';
type HandCollider = { handle: number };
type CollisionPayload = { target: HandCollider; other: HandCollider };
type CollisionEnterPayload = CollisionPayload & { flipped: boolean };
import { RootState } from '../../src/grain/host';

type ErrorReportContext = {
    /** Boundary that caught the error, e.g. `frame:camera` or `clock:physics`. */
    source: string;
    /** Registration label or id of the failing callback. */
    label?: string;
    /** Errors from the same callback that were rate-limited since the previous report. */
    suppressed?: number;
};
type ErrorSink = (error: Error, context: ErrorReportContext) => void;
/** What a boundary calls with whatever it caught; a runtime hands its own to the boundaries it owns. */
type ErrorReporter = (error: unknown, context: ErrorReportContext) => void;

type SerializedDomainValue = object | string | number | boolean | null | undefined;
type SaveBlob = {
    version: number;
    savedAt: number;
    domains: Record<string, SerializedDomainValue>;
};
type SaveAdapter = {
    read(slot: string): Promise<SaveBlob | null>;
    write(slot: string, blob: SaveBlob): Promise<void>;
    list(): Promise<string[]>;
    remove(slot: string): Promise<void>;
};
type DomainBinding<T = SerializedDomainValue> = {
    key: string;
    serialize: () => T;
    /** Must restore serialize() output, including after a failed apply. Own only this domain's state. */
    hydrate: (data: T | null | undefined) => void;
    /** Validate and prepare without mutation; return the deferred application. */
    prepareHydrate?: (data: T | null | undefined) => () => void;
    /** serialize() returns a fresh snapshot shared with nothing, so SaveSystem keeps it without another clone. */
    owned?: boolean;
    /** Changes whenever serialize() output may change. Lets unchanged autosaves skip serialization. */
    revision?: () => number;
    /** Returns the domain to a fresh session's state. A load whose save lacks this domain applies it, so no state carries over from the last slot. */
    reset?: () => void;
};
type SaveOptions = {
    /** Skip serialization and storage when every domain reports the revision of this slot's last such write. */
    skipUnchanged?: boolean;
};
type Migration = (blob: SaveBlob) => SaveBlob;
type SaveDiagnosticPhase = 'serialize' | 'hydrate';
type SaveDiagnostic = {
    phase: SaveDiagnosticPhase;
    /** Set when restoring an earlier snapshot itself failed. */
    operation?: 'rollback';
    key: string;
    slot: string;
    error: unknown;
};
type SaveDiagnosticListener = (diagnostic: SaveDiagnostic) => void;
/** Enter only after all domains validate, before any apply. Release after apply/rollback.
 * Both phases are synchronous. A failed guard prevents application; releases always run.
 * Transient effects cancelled on entry are not replayed by rollback.
 * A release failure is reported/thrown without undoing the settled domain result.
 */
type SaveRestoreGuard = () => (() => void) | void;
type SaveSystemOptions = {
    adapter: SaveAdapter;
    defaultSlot?: string;
    currentVersion?: number;
    migrations?: Record<number, Migration>;
    onDiagnostic?: SaveDiagnosticListener;
    /** Receives failed domains and failures of hooks using this system; defaults to the page reporter. */
    report?: ErrorReporter;
};

type AssetKind = 'avatar-body' | 'avatar-part' | 'avatar-animation' | 'characterPart' | 'weapon' | 'material' | 'tile' | 'wall' | 'object3d';
type AssetSlot = 'onepiece' | 'ear' | 'back' | 'bag' | 'hand' | 'faceAccessory' | 'neckAccessory' | 'body' | 'hair' | 'hat' | 'top' | 'bottom' | 'shoes' | 'face' | 'weapon' | 'shield' | 'accessory' | 'glasses';
type AssetColorMap = {
    primary?: string;
    secondary?: string;
    accent?: string;
};
type AssetRecord = {
    id: string;
    name: string;
    kind: AssetKind;
    slot?: AssetSlot;
    url?: string;
    thumbnailUrl?: string;
    previewUrl?: string;
    tags?: string[];
    colors?: AssetColorMap;
    metadata?: Record<string, unknown>;
};
type AssetQuery = {
    kind?: AssetKind;
    slot?: AssetSlot;
    tag?: string;
};
type AssetSource = {
    listAssets: (query?: AssetQuery) => Promise<AssetRecord[]>;
    getAsset: (id: string) => Promise<AssetRecord | undefined>;
    listByKind: (kind: AssetKind) => Promise<AssetRecord[]>;
    listBySlot: (slot: AssetSlot) => Promise<AssetRecord[]>;
};
type AssetCatalogLoadState = 'seed' | 'loading' | 'loaded' | 'fallback';
type AssetCatalogLoadOrigin = 'seed' | 'source';
type AssetCatalogStatus = {
    state: AssetCatalogLoadState;
    origin: AssetCatalogLoadOrigin;
    assetCount: number;
    loadedAt: number | null;
    error: string | null;
    fallbackReason: string | null;
    query?: AssetQuery;
};

/**
 * How imported glTF materials are adjusted for a stylized daylight world:
 * - `keep`: as authored.
 * - `prop`: a metallic factor without a metalness map becomes 0 (glTF defaults it to 1, which reads as black under soft
 *   sky light), and physical materials without transmission become standard ones.
 * - `figure`: fully rough and non-metallic, keeping colour, relief and emission. Generated figures ship glossy
 *   roughness maps whose highlights catch the sky and the sun as white patches.
 */
type ImportedMaterialPolicy = 'keep' | 'prop' | 'figure';

/** Bare earth of a farm plot. `paddy` holds shallow water between its rows; `fallow` grows weeds. */
type FarmSoil = 'tilled' | 'watered' | 'dry' | 'paddy' | 'fallow';
/** What grows in the rows; `none` leaves the soil bare. */
type FarmCrop = 'none' | 'lettuce' | 'cabbage' | 'carrot' | 'potato' | 'tomato' | 'corn' | 'wheat' | 'rice' | 'pumpkin' | 'melon' | 'strawberry' | 'sunflower' | 'tulip' | 'lavender' | 'herb';
/** `sprout`: a pair of seed leaves. `young`: leafy, no fruit or flowers. `ripe`: grown, with fruit, heads or flowers. */
type FarmStage = 'sprout' | 'young' | 'ripe';
/** World axis the rows run along. */
type FarmRows = 'x' | 'z';
/** A plot's open border: a low earth bank, wooden boards, or soil settling into the ground. */
type FarmEdge = 'ridge' | 'wood' | 'none';
/**
 * A farm tile's plot (`objectConfig.farm`). Every field is optional: the soil follows the crop (rice in a paddy), the
 * stage is ripe, rows follow the tile's quarter turn and the edge is a ridge. Neighboring tiles with the same plot join
 * into one bed whose rows run on across them.
 */
type FarmPlotConfig = {
    crop?: FarmCrop;
    soil?: FarmSoil;
    stage?: FarmStage;
    rows?: FarmRows;
    edge?: FarmEdge;
};
declare const BUILDING_FARM_CROP_OPTIONS: BuildingOptionMeta<FarmCrop>[];
declare const BUILDING_FARM_SOIL_OPTIONS: BuildingOptionMeta<FarmSoil>[];
declare const BUILDING_FARM_STAGE_OPTIONS: BuildingOptionMeta<FarmStage>[];
declare const BUILDING_FARM_ROWS_OPTIONS: BuildingOptionMeta<FarmRows>[];
declare const BUILDING_FARM_EDGE_OPTIONS: BuildingOptionMeta<FarmEdge>[];

type Vec3 = {
    x: number;
    y: number;
    z: number;
};
type CellCoord = {
    x: number;
    z: number;
    level: number;
};
type EdgeSide = 'north' | 'east' | 'south' | 'west';
type EdgeCoord = {
    x: number;
    z: number;
    level: number;
    side: EdgeSide;
};

type Season = 'spring' | 'summer' | 'autumn' | 'winter';
type Weekday = 'sun' | 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat';
type GameTime = {
    year: number;
    month: number;
    day: number;
    hour: number;
    minute: number;
    weekday: Weekday;
    season: Season;
    totalMinutes: number;
};
type TimeMode = 'scaled' | 'realtime';
type TimeSerialized = {
    version: number;
    totalMinutes: number;
    startEpochMs: number;
    mode: TimeMode;
    scale: number;
    pausedAt: number | null;
};

type WeatherKind = 'sunny' | 'cloudy' | 'rain' | 'snow' | 'storm' | 'wind';
type WeatherEntry = {
    day: number;
    kind: WeatherKind;
    intensity: number;
};
type WeatherSerialized = {
    version: number;
    current: WeatherEntry | null;
    history: WeatherEntry[];
};

/** `off`: only a manual weather. `auto`: a seeded schedule from the game calendar's season. A season fixes the pool. */
type ClimateMode = 'off' | 'auto' | Season;

interface Position3D {
    x: number;
    y: number;
    z: number;
}
interface Rotation3D {
    x: number;
    y: number;
    z: number;
}
/** How blades look: `lawn` is short, soft and pastel; `tall` is broad, stiff and deeper green with a light crown. */
type GrassProfile = 'lawn' | 'tall';
/** Grass a mesh grows on the box tiles that use it. Node renderers only; the classic WebGL path skips it. */
type MeshGrassConfig = {
    /** Candidate blades per m² before the quality tier scales them; the ragged border thins them. Lawn 16, tall 52. */
    density?: number;
    /** Average blade height in meters. Lawn 0.25, tall 0.55. */
    height?: number;
    /** Defaults to `lawn`. */
    profile?: GrassProfile;
    /** Ground tint the blades take at their roots. Defaults to the mesh color, or a lawn green for textured meshes. */
    color?: string;
};
/**
 * Decoration a mesh scatters over its plain box tiles (no terrain cover), drawn as static models: the same on every
 * client and rebuilt only when tiles or meshes change.
 */
type MeshScatterConfig = {
    /** Catalog model ids; each placement takes one of them. */
    models: string[];
    /** Candidate placements per m² (a jittered grid); the band, patches and placed objects thin them. */
    density: number;
    /** Only beside tiles with this terrain cover, such as `'dirt'` for roadside flowers. */
    near?: TileObjectType;
    /** Meters from those tiles' edge the band spans. Defaults 0.3 to 1.6. */
    margin?: number;
    within?: number;
    /** 0 spreads evenly; toward 1 placements gather in patches. */
    clump?: number;
    /** Scale range on top of the catalog scale. Defaults to [0.8, 1.2]. */
    scale?: [number, number];
    /** Another layout with the same rule. */
    seed?: number;
};
interface MeshConfig {
    id: string;
    assetId?: string;
    color?: string;
    material?: 'STANDARD' | 'GLASS' | 'METAL';
    textureUrl?: string;
    mapTextureUrl?: string;
    normalTextureUrl?: string;
    materialParams?: {
        color?: string;
        mapTextureUrl?: string;
        normalTextureUrl?: string;
        roughness?: number;
        metalness?: number;
        opacity?: number;
        transparent?: boolean;
    };
    roughness?: number;
    metalness?: number;
    opacity?: number;
    transparent?: boolean;
    /**
     * Grows a grass layer on every box tile that uses this mesh. Tall-grass tiles (`objectType: 'grass'`) on such a mesh
     * keep its surface instead of the painted meadow ground.
     */
    grass?: MeshGrassConfig;
    /** Decoration scattered over the plain box tiles that use this mesh. */
    scatter?: MeshScatterConfig[];
}
type BuildingWallKind = 'solid' | 'window' | 'door' | 'arch' | 'half' | 'railing' | 'glass';
type BuildingWallPreset = {
    id: string;
    categoryId: string;
    categoryName: string;
    labelEn: string;
    labelKo: string;
    exteriorColor: string;
    interiorColor: string;
    sideColor: string;
    defaultKind: BuildingWallKind;
    roughness?: number;
    metalness?: number;
};
interface WallConfig {
    id: string;
    position: Position3D;
    rotation: Rotation3D;
    wallGroupId: string;
    materialId?: string;
    /** The grid edge the wall stands on, named north or west; derived from position and rotation when stored. */
    edge?: EdgeCoord;
    wallKind?: BuildingWallKind;
    flipSides?: boolean;
}
interface WallGroupConfig {
    id: string;
    name: string;
    frontMeshId?: string;
    backMeshId?: string;
    sideMeshId?: string;
    defaultWallKind?: BuildingWallKind;
    walls: WallConfig[];
}
type TileObjectType = 'water' | 'grass' | 'sand' | 'snowfield' | 'dirt' | 'farm' | 'none';
type BuildingTreeKind = 'sakura' | 'oak' | 'pine' | 'maple' | 'birch' | 'willow' | 'cypress' | 'dead';
type PlacedObjectType = 'tree' | 'sakura' | 'flag' | 'fire' | 'billboard' | 'model';
/** What a click does in building edit mode: place a new piece, paint the tile or wall clicked, or erase the piece clicked. */
type BuildingTool = 'place' | 'paint' | 'erase';
type TileShapeType = 'box' | 'stairs' | 'round' | 'ramp';
type BuildingModelFallbackKind = 'door' | 'window' | 'fence' | 'lamp' | 'chair' | 'table' | 'bed' | 'storage' | 'mailbox' | 'crafting' | 'shop' | 'generic';
interface ObjectConfig {
    size?: number;
    primaryColor?: string;
    secondaryColor?: string;
    treeKind?: BuildingTreeKind;
    flagTexture?: string;
    flagWidth?: number;
    flagHeight?: number;
    flagStyle?: FlagStyle;
    fireIntensity?: number;
    fireWidth?: number;
    fireHeight?: number;
    fireColor?: string;
    billboardText?: string;
    billboardImageUrl?: string;
    billboardColor?: string;
    billboardWidth?: number;
    billboardHeight?: number;
    billboardScale?: number;
    billboardOffsetY?: number;
    billboardElevation?: number;
    billboardIntensity?: number;
    modelId?: string;
    modelLabel?: string;
    modelUrl?: string;
    modelScale?: number;
    modelColor?: string;
    modelFallbackKind?: BuildingModelFallbackKind;
}
interface PlacedObject {
    id: string;
    type: PlacedObjectType;
    position: Position3D;
    rotation?: number;
    config?: ObjectConfig;
}
interface TileConfig {
    id: string;
    position: Position3D;
    tileGroupId: string;
    materialId?: string;
    cell?: CellCoord;
    footprint?: CellCoord[];
    size?: number;
    rotation?: number;
    shape?: TileShapeType;
    objectType?: TileObjectType;
    objectConfig?: {
        /** Blades per square meter. The mesh layer multiplies this by tile area. */
        grassDensity?: number;
        terrainColor?: string;
        terrainAccentColor?: string;
        /** A `farm` tile's soil, crop, stage, rows and edge. */
        farm?: FarmPlotConfig;
    };
}
interface BuildingBlockConfig {
    id: string;
    position: Position3D;
    cell?: CellCoord;
    size?: {
        x?: number;
        y?: number;
        z?: number;
    };
    materialId?: string;
    tags?: string[];
}
interface BuildingSerializedState {
    version: 1;
    meshes: MeshConfig[];
    wallGroups: WallGroupConfig[];
    tileGroups: TileGroupConfig[];
    blocks: BuildingBlockConfig[];
    objects: PlacedObject[];
    showSnow: boolean;
    showFog: boolean;
    fogColor: string;
    weatherEffect: BuildingWeatherEffect;
    /** Automatic weather while `weatherEffect` is `'none'`; absent in snapshots written before climates, read as `'off'`. */
    climate?: BuildingClimate;
    worldSurface: BuildingWorldSurface;
    /** Absent in snapshots written before categories were persisted. */
    wallCategories?: WallCategory[];
    tileCategories?: TileCategory[];
}
type BuildingWeatherEffect = 'none' | 'snow' | 'rain' | 'storm' | 'wind';
/** `off`: only the picked weather. `auto`: a seeded schedule from the game season. A season fixes the schedule's pool. */
type BuildingClimate = ClimateMode;
type BuildingWorldSurface = 'ground' | 'water';
declare const BUILDING_WALL_KIND_OPTIONS: BuildingOptionMeta<BuildingWallKind>[];
type FlagStyle = 'flag' | 'banner' | 'panel' | 'placard';
type BuildingOptionMeta<T extends string> = {
    type: T;
    labelEn: string;
    labelKo: string;
};
type BuildingTilePreset = {
    id: string;
    categoryId: string;
    categoryName: string;
    labelEn: string;
    labelKo: string;
    color: string;
    material?: MeshConfig['material'];
    roughness?: number;
    metalness?: number;
    opacity?: number;
    transparent?: boolean;
    mapTextureUrl?: string;
};
declare const BUILDING_WALL_PRESETS: BuildingWallPreset[];
declare const BUILDING_TILE_PRESETS: BuildingTilePreset[];
declare const BUILDING_TREE_OPTIONS: BuildingOptionMeta<BuildingTreeKind>[];
declare const BUILDING_TREE_COLOR_PRESETS: Record<BuildingTreeKind, {
    primaryColor: string;
    secondaryColor: string;
}>;
declare const BUILDING_TILE_OBJECT_OPTIONS: BuildingOptionMeta<TileObjectType>[];
declare const BUILDING_TILE_SHAPE_OPTIONS: BuildingOptionMeta<TileShapeType>[];
interface TileGroupConfig {
    id: string;
    name: string;
    floorMeshId: string;
    tiles: TileConfig[];
}
interface WallCategory {
    id: string;
    name: string;
    description?: string;
    wallGroupIds: string[];
}
interface TileCategory {
    id: string;
    name: string;
    description?: string;
    tileGroupIds: string[];
}
interface BuildingSystemState {
    meshes: Map<string, MeshConfig>;
    wallGroups: Map<string, WallGroupConfig>;
    tileGroups: Map<string, TileGroupConfig>;
    blocks: BuildingBlockConfig[];
    wallCategories: Map<string, WallCategory>;
    tileCategories: Map<string, TileCategory>;
    objects: PlacedObject[];
    selectedWallGroupId?: string;
    selectedTileGroupId?: string;
    selectedWallCategoryId?: string;
    selectedTileCategoryId?: string;
    editMode: 'none' | 'wall' | 'world' | 'tile' | 'block' | 'npc' | 'object';
    showGrid: boolean;
    gridSize: number;
    snapToGrid: boolean;
    showSnow: boolean;
    showFog: boolean;
    fogColor: string;
    weatherEffect: BuildingWeatherEffect;
    climate: BuildingClimate;
    worldSurface: BuildingWorldSurface;
}

type AssetState = {
    records: Record<string, AssetRecord>;
    ids: string[];
    isLoading: boolean;
    error: string | null;
    catalogStatus: AssetCatalogStatus;
    selectedId: string | null;
    filter: AssetQuery;
    setFilter: (filter: AssetQuery) => void;
    selectAsset: (id: string | null) => void;
    registerAssets: (assets: AssetRecord[]) => void;
    loadAssets: (source: AssetSource, query?: AssetQuery) => Promise<void>;
    getAsset: (id: string) => AssetRecord | undefined;
    listAssets: (query?: AssetQuery) => AssetRecord[];
    resetAssets: () => void;
};
/** One catalog per world: a load started here only supersedes earlier loads of this store. */
declare function createAssetStore(): zustand.UseBoundStore<zustand.StoreApi<AssetState>>;
type AssetStore = ReturnType<typeof createAssetStore>;

type GameplayAreaConfig = {
    id: string;
    /** Box center in world meters. */
    center: readonly [number, number, number];
    /** Full box size in meters. */
    size: readonly [number, number, number];
};
type Point$2 = {
    x: number;
    y: number;
    z: number;
};
/**
 * Trigger boxes for the rule engine's `enterArea`: `update` reports each area once when the tracked point enters it,
 * like an engine's overlap-begin event, and again only after the point has left.
 */
declare function createGameplayAreas(onEnter: (areaId: string) => void): {
    register(area: GameplayAreaConfig): () => void;
    /** Tests `point` against every area; the runtime calls it once per fixed tick with the player position. */
    update(point: Point$2 | undefined): void;
    /** Forgets who is inside, so a point already in an area enters it again on the next update. */
    reset(): void;
    list: () => GameplayAreaConfig[];
};
type GameplayAreas = ReturnType<typeof createGameplayAreas>;

type GameplayEventId = string;
type GameplayEventTrigger = {
    type: 'manual';
    key: string;
} | {
    type: 'interaction';
    targetId: string;
    action?: string;
} | {
    type: 'enterArea';
    areaId: string;
} | {
    type: 'timeChanged';
    hour?: number;
} | {
    type: 'custom';
    key: string;
};
type GameplayEventCondition = {
    type: 'always';
} | {
    type: 'flagEquals';
    key: string;
    value: string | number | boolean;
} | {
    type: 'custom';
    key: string;
    payload?: Record<string, unknown>;
};
type GameplayEventAction = {
    type: 'showDialog';
    dialogTreeId: string;
    npcId?: string;
} | {
    type: 'toast';
    kind?: 'info' | 'success' | 'warn' | 'error' | 'reward' | 'mail';
    text: string;
} | {
    type: 'setFlag';
    key: string;
    value: string | number | boolean;
} | {
    type: 'emit';
    eventName: string;
    payload?: Record<string, unknown>;
} | {
    type: 'custom';
    key: string;
    payload?: Record<string, unknown>;
};
type GameplayEventPolicy = {
    run?: 'once' | 'repeat';
    cooldownMs?: number;
    requiresServer?: boolean;
};
type GameplayEventBlueprint = {
    id: GameplayEventId;
    name: string;
    description?: string;
    enabled?: boolean;
    trigger: GameplayEventTrigger;
    conditions?: GameplayEventCondition[];
    actions: GameplayEventAction[];
    policy?: GameplayEventPolicy;
    tags?: string[];
};
type GameplayTriggerEvent = {
    type: GameplayEventTrigger['type'];
    key?: string;
    targetId?: string;
    action?: string;
    areaId?: string;
    hour?: number;
    payload?: Record<string, unknown>;
};
type GameplayEventRuntimeState = {
    executedAt: Record<GameplayEventId, number>;
    flags: Record<string, string | number | boolean>;
};
type GameplayEventSerialized = GameplayEventRuntimeState & {
    version: 1;
};
type GameplayEventExecution = {
    blueprintId: GameplayEventId;
    /** Handlers invoked, including an async handler cancelled before it settles. */
    actionCount: number;
    skipped?: string;
};
type GameplayEventContext = {
    blueprint: GameplayEventBlueprint;
    trigger: GameplayTriggerEvent;
    state: GameplayEventRuntimeState;
    now: number;
    /** Custom async handlers should stop their own work when the owning engine is suspended. */
    signal?: AbortSignal;
    /** False after cancellation or completion. Present on engine-created contexts. */
    isCurrent?: () => boolean;
    /** Fast guarded flag write. Returns false for a completed or cancelled execution. */
    setFlag?: (key: string, value: string | number | boolean) => boolean;
};
type GameplayConditionHandler<TCondition extends GameplayEventCondition = GameplayEventCondition> = (condition: TCondition, context: GameplayEventContext) => boolean | Promise<boolean>;
type GameplayActionHandler<TAction extends GameplayEventAction = GameplayEventAction> = (action: TAction, context: GameplayEventContext) => void | Promise<void>;

declare class GameplayEventRegistry {
    private readonly conditions;
    private readonly actions;
    registerCondition<TCondition extends GameplayEventCondition>(type: TCondition['type'], handler: GameplayConditionHandler<TCondition>): void;
    registerAction<TAction extends GameplayEventAction>(type: TAction['type'], handler: GameplayActionHandler<TAction>): void;
    getCondition(type: string): GameplayConditionHandler | undefined;
    getAction(type: string): GameplayActionHandler | undefined;
}

type GameplayEventEngineOptions = {
    blueprints?: GameplayEventBlueprint[];
    registry?: GameplayEventRegistry;
    state?: GameplayEventRuntimeState;
    now?: () => number;
};
declare class GameplayEventEngine {
    private blueprints;
    private readonly registry;
    private readonly now;
    private active;
    private generation;
    private readonly pending;
    readonly state: GameplayEventRuntimeState;
    constructor(options?: GameplayEventEngineOptions);
    setBlueprints(blueprints: GameplayEventBlueprint[]): void;
    getBlueprints(): GameplayEventBlueprint[];
    suspend(): void;
    private invalidate;
    resume(): void;
    serialize(): GameplayEventSerialized;
    /**
     * Save revision from the content of the flag and execution maps, so direct writes to `state` count as changes.
     * Hashing these small maps costs less than serializing them.
     */
    revision(): number;
    prepareHydrate(data: unknown): () => void;
    hydrate(data: unknown): void;
    dispatch(trigger: GameplayTriggerEvent): Promise<GameplayEventExecution[]>;
    /**
     * What running `blueprint` for `trigger` would do now: its policy and conditions are checked against this engine's
     * state, but no action runs and nothing is recorded. Editors test events with it without granting rewards.
     */
    preview(blueprint: GameplayEventBlueprint, trigger: GameplayTriggerEvent): Promise<GameplayEventExecution>;
    /** The run policy (one-time, cooldown, server-only) that keeps a blueprint from running now, if any. */
    private policySkip;
    private executeBlueprint;
}

type AnimationCommand = {
    type: 'play' | 'stop' | 'pause' | 'setWeight' | 'setSpeed' | 'blend' | 'setParameter' | 'trigger';
    animation?: string;
    weight?: number;
    speed?: number;
    duration?: number;
    parameter?: string;
    value?: number | boolean;
};
type AnimationSnapshot = {
    animatorState?: string | null;
    currentAnimation: string;
    isPlaying: boolean;
    weight: number;
    speed: number;
    availableAnimations: string[];
    metrics: {
        activeAnimations: number;
        totalActions: number;
        mixerTime: number;
        lastUpdate: number;
    };
};
type AnimationMetrics = {
    activeAnimations: number;
    totalActions: number;
    currentWeight: number;
    mixerTime: number;
    lastUpdate: number;
    blendProgress: number;
};

type AnimationType = 'character' | 'vehicle' | 'airplane';
type EntityAnimationStates = {
    character: AnimationState;
    vehicle: AnimationState;
    airplane: AnimationState;
};
type AnimationState = {
    current: string;
    default: string;
    store: Record<string, THREE.AnimationAction>;
};
type AnimationSystemState = {
    currentAnimation: string;
    animationMixer: THREE.AnimationMixer | null;
    actions: Map<string, THREE.AnimationAction>;
    isPlaying: boolean;
    currentWeight: number;
    blendDuration: number;
};
type AnimationSystemCallback = (metrics: AnimationMetrics) => void;
type AnimatorLease = {
    readonly id: number;
};

type RuntimeValue = object | string | number | boolean | bigint | symbol | null | undefined;
type RuntimeRecord = Record<string, RuntimeValue>;
type BaseState = {
    lastUpdate: number;
};
type BaseMetrics = {
    frameTime: number;
};
type SystemOptions = {
    initialState?: RuntimeRecord;
    initialMetrics?: RuntimeRecord;
};
type SystemUpdateArgs = {
    deltaTime: number;
};
type IDisposable = {
    dispose(): void;
};
type BridgeEventType = 'register' | 'unregister' | 'execute' | 'snapshot' | 'error';
type BridgeEvent<EngineType, SnapshotType, CommandType> = {
    type: BridgeEventType;
    id: string;
    timestamp: number;
    data?: {
        engine?: EngineType;
        command?: CommandType;
        snapshot?: SnapshotType;
        error?: Error;
    };
};
type BridgeMiddleware<EngineType, SnapshotType, CommandType> = (event: BridgeEvent<EngineType, SnapshotType, CommandType>, next: () => void) => void;

type SystemCapabilities = {
    hasAsync?: boolean;
    hasMetrics?: boolean;
    hasState?: boolean;
    hasEvents?: boolean;
};
type SystemContext = {
    deltaTime: number;
    totalTime: number;
    frameCount: number;
};
type BaseSystem<TState = RuntimeRecord, TMetrics = RuntimeRecord> = {
    /**
     * 시스템 고유 ID
     */
    readonly id?: string;
    /**
     * 시스템 기능 정의
     */
    readonly capabilities?: SystemCapabilities;
    /**
     * 비동기 리소스 초기화
     */
    init(): Promise<void>;
    /**
     * 시스템 시작 (init 이후 호출)
     */
    start?(): Promise<void>;
    /**
     * 매 프레임 업데이트
     * @param context - 프레임 컨텍스트 정보
     */
    update(context: SystemContext): void;
    /**
     * 시스템 일시정지
     */
    pause?(): void;
    /**
     * 시스템 재개
     */
    resume?(): void;
    /**
     * 시스템 리셋
     */
    reset?(): void;
    /**
     * 리소스 정리 및 메모리 해제
     */
    dispose(): void;
    /**
     * 현재 상태 조회
     */
    getState?(): Readonly<TState>;
    /**
     * 메트릭스 조회
     */
    getMetrics?(): Readonly<TMetrics>;
};

type SystemInitializer<ValueType> = ValueType | ((overrides?: RuntimeRecord) => ValueType);
declare abstract class AbstractSystem<StateType extends BaseState = BaseState, MetricsType extends BaseMetrics = BaseMetrics, OptionsType extends SystemOptions = SystemOptions, UpdateArgsType extends SystemUpdateArgs = SystemUpdateArgs> implements BaseSystem<StateType, MetricsType> {
    readonly id?: string;
    readonly capabilities: {
        hasAsync: boolean;
        hasMetrics: boolean;
        hasState: boolean;
        hasEvents: boolean;
    };
    protected state: StateType;
    protected metrics: MetricsType;
    protected options: OptionsType;
    private readonly stateInitializer;
    private readonly metricsInitializer;
    private _isDisposed;
    private _updateCount;
    constructor(defaultState: SystemInitializer<StateType>, defaultMetrics: SystemInitializer<MetricsType>, options?: OptionsType);
    private createInitialState;
    private createInitialMetrics;
    init(): Promise<void>;
    start(): Promise<void>;
    pause(): void;
    resume(): void;
    update(context: SystemContext): void;
    protected createDefaultUpdateArgs(context: SystemContext): SystemUpdateArgs;
    protected abstract createUpdateArgs(context: SystemContext): UpdateArgsType;
    protected performUpdateWithArgs(args: UpdateArgsType): void;
    protected beforeUpdate(args: UpdateArgsType): void;
    protected abstract performUpdate(args: UpdateArgsType): void;
    protected afterUpdate(args: UpdateArgsType): void;
    protected updateMetrics(deltaTime: number): void;
    getState(): Readonly<StateType>;
    getMetrics(): Readonly<MetricsType>;
    get isDisposed(): boolean;
    get updateCount(): number;
    reset(): void;
    protected onReset(): void;
    dispose(): void;
    protected onDispose(): void;
}

type AnimatorParameterType = 'float' | 'bool' | 'trigger';
type AnimatorParameterValue = number | boolean;
type AnimatorParameterDefinition = {
    type: AnimatorParameterType;
    default?: AnimatorParameterValue;
};
type AnimatorConditionOperator = 'greater' | 'less' | 'equals' | 'notEquals' | 'true' | 'false' | 'trigger';
type AnimatorCondition = {
    parameter: string;
    operator: AnimatorConditionOperator;
    value?: number;
};
type AnimatorClipMotion = {
    kind: 'clip';
    clip: string;
    loop?: boolean;
    speed?: number;
};
type AnimatorBlendChild = {
    clip: string;
    threshold: number;
};
type AnimatorBlend1DMotion = {
    kind: 'blend1D';
    parameter: string;
    children: AnimatorBlendChild[];
    loop?: boolean;
    speed?: number;
};
type AnimatorMotion = AnimatorClipMotion | AnimatorBlend1DMotion;
type AnimatorEventDefinition = {
    name: string;
    time: number;
};
type AnimatorStateDefinition = {
    name: string;
    motion: AnimatorMotion;
    events?: AnimatorEventDefinition[];
};
type AnimatorTransitionDefinition = {
    from: string;
    to: string;
    conditions?: AnimatorCondition[];
    duration?: number;
    exitTime?: number;
    canTransitionToSelf?: boolean;
};
type AnimatorLayerBlending = 'override' | 'additive';
type AnimatorMaskDefinition = {
    bones: string[];
    includeDescendants?: boolean;
};
type AnimatorLayerDefinition = {
    name: string;
    defaultState: string;
    states: AnimatorStateDefinition[];
    transitions?: AnimatorTransitionDefinition[];
    weight?: number;
    blending?: AnimatorLayerBlending;
    mask?: AnimatorMaskDefinition;
};
type AnimatorControllerDefinition = {
    id: string;
    parameters?: Record<string, AnimatorParameterDefinition>;
    layers: AnimatorLayerDefinition[];
};
type AnimatorClipBinding = {
    hasClip: (layerIndex: number, clip: string) => boolean;
    getClipDuration: (layerIndex: number, clip: string) => number;
    beginFrame: () => void;
    writeClip: (layerIndex: number, clip: string, time: number, clipWeight: number, layerWeight: number) => void;
    endFrame: () => void;
    dispose: () => void;
};
type AnimatorEvent = {
    controllerId: string;
    layer: string;
    state: string;
    name: string;
};
type AnimatorEventListener = (event: AnimatorEvent) => void;
type AnimatorLayerStatus = {
    name: string;
    state: string;
    normalizedTime: number;
    weight: number;
    override: string | null;
};

declare class AnimatorRuntime {
    readonly controllerId: string;
    private readonly binding;
    private readonly layers;
    private readonly parameters;
    private readonly trackPool;
    private readonly listeners;
    private readonly warnedParameters;
    private enabled;
    private speed;
    private dominantClip;
    private disposed;
    constructor(definition: AnimatorControllerDefinition, binding: AnimatorClipBinding);
    private createLayer;
    setFloat(name: string, value: number): void;
    setBool(name: string, value: boolean): void;
    setTrigger(name: string): void;
    resetTrigger(name: string): void;
    setParameter(name: string, value: AnimatorParameterValue): void;
    getParameter(name: string): AnimatorParameterValue | undefined;
    getParameterNames(): string[];
    private getSlot;
    private warnUnknownParameter;
    onEvent(listener: AnimatorEventListener): () => void;
    setSpeed(speed: number): void;
    getSpeed(): number;
    setLayerWeight(layerIndex: number, weight: number): void;
    getLayerWeight(layerIndex: number): number;
    setEnabled(enabled: boolean): void;
    isEnabled(): boolean;
    getCurrentState(layerIndex?: number): string;
    getDominantClip(): string;
    getLayerStatus(): AnimatorLayerStatus[];
    play(name: string, duration?: number, layerIndex?: number): boolean;
    update(deltaTime: number): boolean;
    private advanceTracks;
    private fireEvents;
    private emit;
    private evaluateTransitions;
    private findTransition;
    private conditionsMet;
    private consumeTriggers;
    private enterState;
    private crossFadeTo;
    private updateFades;
    private removeSilentTracks;
    private isPlayable;
    private getBlendValue;
    private getBlendNormalization;
    private getMotionDuration;
    private clipTime;
    private apply;
    private writeTrack;
    private computeDominantClip;
    refreshBindings(): void;
    dispose(): void;
}

interface AnimationSystemMetrics extends BaseMetrics, AnimationMetrics {
}
interface AnimationSystemStateExt extends BaseState, AnimationSystemState {
}
declare class AnimationSystem extends AbstractSystem<AnimationSystemStateExt, AnimationSystemMetrics> {
    private callbacks;
    private systemType;
    private animationNames;
    private animator;
    private animatorBinding;
    private animatorDefinition;
    private animatorUnsubscribe;
    private readonly animatorLeases;
    private readonly animatorListeners;
    private nextLeaseId;
    private readonly legacyContext;
    private readonly forwardAnimatorEvent;
    constructor(type?: string);
    getSystemType(): string;
    subscribe(callback: AnimationSystemCallback): () => void;
    private notifyCallbacks;
    initializeMixer(object: THREE.Object3D): void;
    addAnimation(name: string, clip: THREE.AnimationClip): void;
    registerAction(name: string, action: THREE.AnimationAction): void;
    unregisterAction(name: string, expected: THREE.AnimationAction): void;
    acquireAnimator(definition: AnimatorControllerDefinition): AnimatorLease;
    releaseAnimator(lease: AnimatorLease): void;
    isAnimatorOwner(lease: AnimatorLease): boolean;
    getAnimator(): AnimatorRuntime | null;
    onAnimatorEvent(listener: AnimatorEventListener): () => void;
    private rebuildAnimator;
    private teardownAnimator;
    private resolveAction;
    private handleActionsChanged;
    private syncAnimatorState;
    playAnimation(name: string, fadeInDuration?: number): void;
    stopAnimation(): void;
    setWeight(weight: number): void;
    setTimeScale(scale: number): void;
    protected performUpdate(context: SystemContext): void;
    protected createUpdateArgs(context: SystemContext): SystemContext;
    updateAnimation(deltaTime: number, lease?: AnimatorLease): void;
    getCurrentAnimation(): string;
    getAnimationList(): string[];
    getMetrics(): AnimationSystemMetrics;
    getState(): Readonly<AnimationSystemStateExt>;
    protected updateMetrics(deltaTime: number): void;
    clearActions(): void;
    protected onDispose(): void;
}

declare abstract class AbstractBridge<EngineType extends IDisposable, SnapshotType, CommandType> {
    protected engines: Map<string, EngineType>;
    protected snapshots: Map<string, Readonly<SnapshotType>>;
    private eventListeners;
    private eventHandlers;
    private middlewares;
    constructor();
    use(middleware: BridgeMiddleware<EngineType, SnapshotType, CommandType>): void;
    protected hasEventObservers(type: BridgeEventType): boolean;
    protected emit(event: BridgeEvent<EngineType, SnapshotType, CommandType>): void;
    on(type: BridgeEventType, handler: (event: BridgeEvent<EngineType, SnapshotType, CommandType>) => void): () => void;
    register(id: string, ...args: RuntimeValue[]): void;
    protected abstract buildEngine(id: string, ...args: RuntimeValue[]): EngineType | null;
    unregister(id: string): void;
    getEngine(id: string): EngineType | undefined;
    execute(id: string, command: CommandType): void;
    protected abstract executeCommand(engine: EngineType, command: CommandType, id: string): void;
    snapshot(id: string): Readonly<SnapshotType> | null;
    protected abstract createSnapshot(engine: EngineType, id: string): SnapshotType | null;
    getCachedSnapshot(id: string): Readonly<SnapshotType> | undefined;
    protected cacheSnapshot(id: string, snapshot: Readonly<SnapshotType>): void;
    subscribe(listener: (snapshot: SnapshotType, id: string) => void): () => void;
    notifyListeners(id: string): void;
    getAllSnapshots(): Map<string, Readonly<SnapshotType>>;
    dispose(): void;
}

/** Development logging a bridge opts into; `VITE_ENABLE_BRIDGE_LOGS=false` and production builds turn it off. */
type CoreBridgeOptions = {
    /** Logs every bridge event. */
    metrics?: boolean;
    /** Logs register, execute and unregister. */
    eventLog?: boolean;
};
declare abstract class CoreBridge<EngineType extends IDisposable, SnapshotType, CommandType> extends AbstractBridge<EngineType, SnapshotType, CommandType> {
    constructor(options?: CoreBridgeOptions);
}

declare class AnimationBridge extends CoreBridge<AnimationSystem, AnimationSnapshot, AnimationCommand> {
    private readonly engineSnapshots;
    constructor();
    private setupEngineSubscriptions;
    protected buildEngine(id: string): AnimationSystem | null;
    registerAnimationAction(type: AnimationType, name: string, action: THREE.AnimationAction): void;
    registerAnimations(type: AnimationType, actions: Record<string, THREE.AnimationAction | null>): void;
    unregisterAnimations(type: AnimationType, actions?: Record<string, THREE.AnimationAction | null>): void;
    protected executeCommand(engine: AnimationSystem, command: AnimationCommand): void;
    protected createSnapshot(engine: AnimationSystem): AnimationSnapshot;
    getMetrics(type: AnimationType): AnimationMetrics | null;
    update(type: AnimationType, deltaTime: number, lease?: AnimatorLease): void;
    tickAnimator(type: AnimationType, deltaTime: number, lease: AnimatorLease): void;
    acquireAnimator(type: AnimationType, definition: AnimatorControllerDefinition): AnimatorLease | null;
    releaseAnimator(type: AnimationType, lease: AnimatorLease): void;
    getAnimator(type: AnimationType): AnimatorRuntime | null;
    setAnimatorParameter(type: AnimationType, name: string, value: AnimatorParameterValue): void;
    setAnimatorTrigger(type: AnimationType, name: string): void;
    onAnimatorEvent(type: AnimationType, listener: AnimatorEventListener): () => void;
    execute(type: AnimationType, command: AnimationCommand): void;
    snapshot(type: AnimationType): AnimationSnapshot | null;
}

type AnimationSlice = {
    animationState: EntityAnimationStates;
    setAnimation: (type: keyof EntityAnimationStates, animation: string) => void;
    resetAnimations: () => void;
    setAnimationAction: (type: keyof EntityAnimationStates, animation: string, action: THREE.AnimationAction) => void;
    getAnimation: (type: keyof EntityAnimationStates) => AnimationState;
    getCurrentAnimation: (type: keyof EntityAnimationStates) => string;
};

type CameraOptionSlice = {
    cameraOption: CameraOptionType;
    setCameraOption: (update: Partial<CameraOptionType>) => void;
    replaceCameraOption: (next: CameraOptionType) => void;
};

type KeyboardState = {
    forward: boolean;
    backward: boolean;
    leftward: boolean;
    rightward: boolean;
    shift: boolean;
    space: boolean;
    keyZ: boolean;
    keyR: boolean;
    keyF: boolean;
    keyE: boolean;
    escape: boolean;
};
type MouseState = {
    target: THREE.Vector3;
    angle: number;
    isActive: boolean;
    /** Set when movement reaches its target. moveTo clears this before starting. */
    hasArrived?: boolean;
    shouldRun: boolean;
    isLookAround?: boolean;
    buttons: {
        left: boolean;
        right: boolean;
        middle: boolean;
    };
    wheel: number;
    position: THREE.Vector2;
};
type GamepadState = {
    connected: boolean;
    leftStick: THREE.Vector2;
    rightStick: THREE.Vector2;
    triggers: {
        left: number;
        right: number;
    };
    buttons: Record<string, boolean>;
    vibration: {
        weak: number;
        strong: number;
    };
};
type TouchState = {
    touches: Array<{
        id: number;
        position: THREE.Vector2;
        force: number;
    }>;
    gestures: {
        pinch: number;
        rotation: number;
        pan: THREE.Vector2;
    };
};

interface InteractionState {
    keyboard: KeyboardState;
    mouse: MouseState;
    gamepad: GamepadState;
    touch: TouchState;
    lastUpdate: number;
    isActive: boolean;
}
interface InteractionConfig {
    sensitivity: {
        mouse: number;
        gamepad: number;
        touch: number;
    };
    deadzone: {
        gamepad: number;
        touch: number;
    };
    smoothing: {
        mouse: number;
        gamepad: number;
    };
    invertY: boolean;
    enableVibration: boolean;
}
interface InteractionMetrics {
    lastUpdate: number;
    inputLatency: number;
    frameTime: number;
    eventCount: number;
    activeInputs: string[];
    performanceScore: number;
}
interface AutomationAction {
    id: string;
    type: 'move' | 'click' | 'wait' | 'key' | 'custom';
    target?: THREE.Vector3;
    key?: string;
    duration?: number;
    delay?: number;
    beforeCallback?: () => void;
    afterCallback?: () => void;
    data?: Record<string, object | string | number | boolean | null | undefined>;
    timestamp?: number;
}
type AutomationQueue = {
    actions: AutomationAction[];
    currentIndex: number;
    isRunning: boolean;
    isPaused: boolean;
    loop: boolean;
    maxRetries: number;
};
interface AutomationSettings {
    throttle: number;
    autoStart: boolean;
    trackProgress: boolean;
    showVisualCues: boolean;
}
interface AutomationState {
    isActive: boolean;
    queue: AutomationQueue;
    currentAction: AutomationAction | null;
    executionStats: {
        totalExecuted: number;
        successRate: number;
        averageTime: number;
        errors: string[];
    };
    settings: AutomationSettings;
}
interface AutomationConfig {
    maxConcurrentActions: number;
    defaultDelay: number;
    retryDelay: number;
    timeoutDuration: number;
    enableLogging: boolean;
    visualCues: {
        showPath: boolean;
        showTargets: boolean;
        lineColor: string;
        targetColor: string;
    };
}
interface AutomationMetrics {
    queueLength: number;
    executionTime: number;
    performance: number;
    memoryUsage: number;
    errorRate: number;
}

type InteractionPayload = object | string | number | boolean | null | undefined;
type BridgeCommand = {
    type: 'input' | 'automation';
    action: string;
    data?: InteractionPayload;
    timestamp?: number;
};
type BridgeState = {
    isActive: boolean;
    lastCommand: BridgeCommand | null;
    commandHistory: BridgeCommand[];
    syncStatus: 'idle' | 'syncing' | 'error';
};

type InteractionSliceState = {
    interaction: InteractionState;
    automation: AutomationState;
    bridge: BridgeState;
    config: {
        interaction: InteractionConfig;
        automation: AutomationConfig;
    };
    metrics: {
        interaction: InteractionMetrics;
        automation: AutomationMetrics;
    };
};
type InteractionActions = {
    updateKeyboard: (updates: Partial<InteractionState['keyboard']>) => void;
    updateMouse: (updates: Partial<InteractionState['mouse']>) => void;
    updateGamepad: (updates: Partial<InteractionState['gamepad']>) => void;
    updateTouch: (updates: Partial<InteractionState['touch']>) => void;
    setInteractionActive: (active: boolean) => void;
    addAutomationAction: (action: Omit<AutomationState['queue']['actions'][0], 'id' | 'timestamp'>) => string;
    removeAutomationAction: (id: string) => void;
    startAutomation: () => void;
    pauseAutomation: () => void;
    resumeAutomation: () => void;
    stopAutomation: () => void;
    clearAutomationQueue: () => void;
    updateAutomationSettings: (settings: Partial<AutomationState['settings']>) => void;
    updateInteractionConfig: (config: Partial<InteractionConfig>) => void;
    updateAutomationConfig: (config: Partial<AutomationConfig>) => void;
    updateInteractionMetrics: (metrics: Partial<InteractionMetrics>) => void;
    updateAutomationMetrics: (metrics: Partial<AutomationMetrics>) => void;
    resetInteractions: () => void;
    setBridgeStatus: (status: BridgeState['syncStatus']) => void;
    addCommandToHistory: (command: BridgeState['commandHistory'][0]) => void;
    dispatchInput: (updates: Partial<MouseState>) => void;
};

type n3 = [number, number, number];

type MeshType = {
    id: string;
    material: string;
    color: string;
    mapTextureUrl: string;
    normalTextureUrl: string;
    meshType: 'none' | 'wall' | 'floor' | 'ceiling';
};
type TileType = {
    id: string;
    position: n3;
    groupId?: string;
    color?: string;
    isCollideable?: boolean;
};
type TileGroupType = {
    id: string;
    mapText: string;
    floorMeshId: string | null;
};
type WallType = {
    id: string;
    position: n3;
    rotation: n3;
    groupId?: string;
};
type WallGroupType = {
    id: string;
};
type InteractableObjectType = {
    id: string;
    url: string;
    name: string;
    objectType: string;
    position: n3;
    rotation: n3;
    scale: n3;
    linkUrl?: string;
    color?: string;
};
type NpcType = {
    id: string;
    username: string | null;
    currentAnimation: string | null;
    position: n3;
    rotation: n3;
    objects: {
        body: InteractableObjectType;
        hat?: InteractableObjectType;
    };
};
type WorldSlice$1 = {
    meshes: Map<string, MeshType>;
    currentMeshId: string | null;
    addMesh: (mesh: MeshType) => void;
    removeMesh: (id: string) => void;
    updateMesh: (id: string, newMesh: Partial<MeshType>) => void;
    setCurrentMeshId: (id: string | null) => void;
    tiles: Map<string, TileType>;
    addTile: (tile: TileType) => void;
    removeTile: (id: string) => void;
    updateTile: (id: string, newTile: Partial<TileType>) => void;
    tileGroups: Map<string, TileGroupType>;
    addTileGroup: (group: TileGroupType) => void;
    removeTileGroup: (groupId: string) => void;
    updateTileGroup: (groupId: string, newGroup: Partial<TileGroupType>) => void;
    addTileToGroup: (groupId: string, tileId: string) => void;
    removeTileFromGroup: (tileId: string) => void;
    walls: Map<string, WallType>;
    addWall: (wall: WallType) => void;
    removeWall: (id: string) => void;
    updateWall: (id: string, newWall: Partial<WallType>) => void;
    wallGroups: Map<string, WallGroupType>;
    addWallGroup: (group: WallGroupType) => void;
    removeWallGroup: (groupId: string) => void;
    updateWallGroup: (groupId: string, newGroup: Partial<WallGroupType>) => void;
    addWallToGroup: (groupId: string, wallId: string) => void;
    removeWallFromGroup: (wallId: string) => void;
    npcs: Map<string, NpcType>;
    addNpc: (npc: NpcType) => void;
    removeNpc: (id: string) => void;
    updateNpc: (id: string, newNpc: Partial<NpcType>) => void;
    interactableObjects: Map<string, InteractableObjectType>;
    addInteractableObject: (obj: InteractableObjectType) => void;
    removeInteractableObject: (id: string) => void;
    updateInteractableObject: (id: string, newObj: Partial<InteractableObjectType>) => void;
};

type ModeType = 'character' | 'vehicle' | 'airplane';
type ControllerType = 'keyboard' | 'clicker' | 'gamepad';
type ControlType = 'thirdPerson' | 'firstPerson' | 'topDown' | 'sideScroll' | 'isometric' | 'fixed' | 'chase';
type ModeState = {
    type: ModeType;
    controller: ControllerType;
    control: ControlType;
};
type ControllerOptionsType = {
    lerp: {
        cameraTurn: number;
        cameraPosition: number;
    };
};
type ModeSlice = {
    mode: ModeState;
    controllerOptions: ControllerOptionsType;
    setMode: (update: Partial<ModeState>) => void;
    setControllerOptions: (update: Partial<ControllerOptionsType>) => void;
    resetMode: () => void;
};

declare const FRAME_PHASES: readonly ['input', 'script', 'prePhysics', 'postPhysics', 'animation', 'lateUpdate', 'camera', 'effects', 'snapshot'];
type FramePhase = (typeof FRAME_PHASES)[number];
declare const AFTER_MOTION_FRAME_ORDER = 10;
type FrameCallback = (delta: number, elapsedMs: number) => void;
type FrameSubscriptionOptions = {
    order?: number;
    throttleMs?: number;
    enabled?: () => boolean;
    label?: string;
};
type FramePhaseMetrics = {
    calls: number;
    totalMs: number;
    lastMs: number;
};

type FramePhaseTimings = Readonly<Record<FramePhase, number>>;
type RenderState = {
    /** Draw calls for both renderer families; retained for API compatibility. */
    calls: number;
    renderInvocations?: number | null;
    counterScope?: 'renderer-frame' | 'last-render' | 'since-reset';
    triangles: number;
    points: number;
    lines: number;
    /** How the canvas draws: WebGPU, `WebGPURenderer`'s WebGL2 fallback, or a classic `WebGLRenderer`. */
    backend?: 'webgpu' | 'webgpu-fallback' | 'webgl';
};
type EngineState = {
    geometries: number;
    textures: number;
    programs: number;
    allocatedBytesEstimate?: number | null;
};
/** The sun's shadow maps as `CascadedSun` set them up. */
type ShadowState = {
    /** Cascades on WebGPU, 1 for the single WebGL map. */
    maps: number;
    mapSize: number;
    /** Redraws a second of the nearest map and of each farther one; `Infinity` means every frame. */
    nearHz: number;
    farHz: number;
};
/** The canvas resolution a quality profile set. */
type ResolutionState = {
    /** Pixel ratio the canvas draws at now. */
    pixelRatio: number;
    /** The profile's ratio: `quality="auto"` lowers the canvas under load and raises it back up to this. */
    maxPixelRatio: number;
    adaptive: boolean;
};
interface PerformanceState {
    performance: {
        render: RenderState;
        engine: EngineState;
    };
    /** Null while no shadow-casting sun is mounted. */
    shadow: ShadowState | null;
    setShadow: (shadow: ShadowState | null) => void;
    /** Null while no quality profile sizes the canvas. */
    resolution: ResolutionState | null;
    setResolution: (resolution: ResolutionState | null) => void;
    /** GPU milliseconds of recent frames from timestamp queries; null where the renderer cannot measure them. */
    gpuMs: number | null;
    setGpuMs: (gpuMs: number | null) => void;
    /**
     * `quality="auto"` found frames held back by the CPU. Systems shed CPU work while it is set: the sun redraws its
     * shadow maps less often and `NPCSystem` draws only the nearest residents.
     */
    cpuBound: boolean;
    setCpuBound: (cpuBound: boolean) => void;
    setPerformance: (performance: {
        render: RenderState;
        engine: EngineState;
    }) => void;
    framePhases: FramePhaseTimings | null;
    setFramePhases: (timings: FramePhaseTimings) => void;
    /** Active consumers of `performance`/`framePhases`; renderer sampling runs only while this is above zero (or when forced on). */
    performanceSamplers: number;
    retainPerformanceSampling: () => () => void;
}

type PhysicsConfigType = {
    angleDelta?: Vector3;
    maxAngle?: Vector3;
    buoyancy?: number | undefined;
    gravityScale?: number;
    maxSpeed?: number;
    accelRatio?: number;
    brakeRatio?: number;
    wheelOffset?: number | undefined;
    jumpSpeed?: number;
    turnSpeed?: number | undefined;
    walkSpeed?: number;
    runSpeed?: number;
    linearDamping?: number;
    jumpGravityScale?: number;
    normalGravityScale?: number;
    airDamping?: number;
    stopDamping?: number;
    navigationAgentRadius?: number | undefined;
    /** Largest supporting slope in radians, default PI / 4. */
    maxGroundSlopeAngle?: number;
    /** Maximum current separation from a solver support contact, in world units (default 0.03). */
    groundContactTolerance?: number;
};

type PhysicsSlice = {
    physics: PhysicsConfigType;
    setPhysics: (update: Partial<PhysicsConfigType>) => void;
    resetPhysics: () => void;
};

type PlainDataValue = object | string | number | boolean | null | undefined;

type GameStatesType = {
    canRide: boolean;
    isRiding: boolean;
    isJumping: boolean;
    isFalling: boolean;
    isMoving: boolean;
    isRunning: boolean;
    isNotMoving: boolean;
    isNotRunning: boolean;
    isOnTheGround: boolean;
    nearbyRideable?: RideableObject | undefined;
    currentRideable?: RideableObject | undefined;
    rideableDistance?: number | undefined;
};
type RideableObject = {
    id: string;
    type: 'rideable';
    objectkey: string;
    objectType: 'vehicle' | 'airplane' | 'boat' | 'bike';
    position?: THREE.Vector3;
    rotation?: THREE.Euler;
    scale?: THREE.Vector3;
    name?: string;
    displayName?: string;
    maxSpeed: number;
    acceleration: number;
    deceleration: number;
    isOccupied: boolean;
    occupant?: string;
    rideMessage?: string;
    exitMessage?: string;
    controls: {
        forward: boolean;
        backward: boolean;
        left: boolean;
        right: boolean;
        brake: boolean;
    };
    physics?: {
        mass: number;
        friction: number;
        restitution: number;
        linearDamping: number;
        angularDamping: number;
    };
};

type rideableType = {
    objectkey: string;
    objectType?: 'vehicle' | 'airplane' | 'boat' | 'bike';
    enableRiding?: boolean;
    isRiderOn?: boolean;
    url?: string;
    characterUrl?: string;
    ridingUrl?: string;
    position?: THREE.Vector3;
    rotation?: THREE.Euler;
    offset?: THREE.Vector3;
    landingOffset?: THREE.Vector3;
    visible?: boolean;
    isOccupied?: boolean;
    vehicleSize?: THREE.Vector3;
    wheelSize?: THREE.Vector3;
    airplaneSize?: THREE.Vector3;
    maxSpeed?: number;
    acceleration?: number;
    deceleration?: number;
    rideMessage?: string;
    exitMessage?: string;
    displayName?: string;
    onRide?: (objectId: string) => void;
    onExit?: (objectId: string) => void;
};

type RideableState = {
    [key: string]: rideableType;
};
type RideableSlice = {
    rideable: RideableState;
    setRideable: (key: string, value: Partial<rideableType>) => void;
    removeRideable: (key: string) => void;
};

type SizesType = Record<string, THREE.Vector3>;
type SizesSlice = {
    sizes: SizesType;
    setSizes: (update: (prev: SizesType) => SizesType) => void;
};

type UrlsState = {
    characterUrl?: string;
    vehicleUrl?: string;
    airplaneUrl?: string;
    ridingUrl?: string;
};
type UrlsSlice = {
    urls: UrlsState;
    setUrls: (update: Partial<UrlsState>) => void;
};

type AnimationStoreSlice = Omit<AnimationSlice, 'getAnimation' | 'getCurrentAnimation'>;
type GaesupState = ModeSlice & UrlsSlice & SizesSlice & RideableSlice & PerformanceState & CameraOptionSlice & PhysicsSlice & AnimationStoreSlice & (InteractionSliceState & InteractionActions) & WorldSlice$1;
type StoreState = GaesupState;

type CollisionHandlerArg = CollisionPayload | CollisionEnterPayload | CollisionUserData | undefined;
type CollisionHandlerFn = (...args: CollisionHandlerArg[]) => void;
type CollisionHandlerValue = CollisionHandlerFn | RuntimeValue;
type CollisionUserData = Record<string, CollisionHandlerValue>;

type OutfitSlot = 'hat' | 'top' | 'bottom' | 'shoes' | 'face' | 'glasses' | 'weapon' | 'accessory';
type LegacyOutfitSlot = Exclude<OutfitSlot, 'weapon' | 'accessory' | 'glasses'>;
type AppearanceColors = {
    body: string;
    hair: string;
    hat: string;
    top: string;
    bottom: string;
    shoes: string;
};
type FaceStyle = 'default' | 'smile' | 'wink' | 'sleepy' | 'surprised';
type HairStyle = 'short' | 'long' | 'cap' | 'bun' | 'spiky';
type Appearance = {
    name: string;
    colors: AppearanceColors;
    face: FaceStyle;
    hair: HairStyle;
};
type CharacterSerializedV1 = {
    version: 1;
    appearance: Appearance;
    outfits: Record<LegacyOutfitSlot, string | null>;
};
type CharacterSerializedV2 = {
    version: 2;
    appearance: Appearance;
    outfits: Record<OutfitSlot, string | null>;
};
type CharacterProfile = {
    appearance: Appearance;
    outfits: Record<OutfitSlot, string | null>;
};
type CharacterSerialized = {
    version: 3;
    activeCharacterId: string;
    characters: Record<string, CharacterProfile>;
};

/** Bone-local transform authored for a rigid GLB (weapon, tool, hat or bag). */
type CharacterBoneAttachment = {
    bone: string;
    position: [number, number, number];
    rotation?: [number, number, number];
    scale?: [number, number, number];
};

type Part = {
    id?: string;
    slot?: string;
    url: string;
    color?: string;
    /** Base-model node names to hide while this part is equipped (from asset `hideBodyRegions`). */
    hideNodeNames?: string[];
    /** Rigid parts follow this named bone; omit for shared-skeleton garments. */
    attachment?: CharacterBoneAttachment;
};
type GroundRay = {
    origin: THREE.Vector3;
    direction: THREE.Vector3;
    length: number;
    dir?: THREE.Vector3;
};
type PhysicsEntityProps = {
    animatorController?: AnimatorControllerDefinition;
    onReady?: () => void;
    onFrame?: () => void;
    onDestroy?: () => void;
    onAnimate?: () => void;
    url: string;
    name?: string;
    position?: THREE.Vector3 | [number, number, number];
    rotation?: THREE.Euler | [number, number, number];
    scale?: THREE.Vector3 | [number, number, number] | number;
    size?: {
        x: number;
        y: number;
        z: number;
    };
    colliderSize?: {
        height: number;
        radius: number;
    };
    isActive: boolean;
    componentType: string;
    /** Background characters: the animation only advances while this radius around the model is in view. */
    animationCullRadius?: number;
    rigidbodyType?: RigidBodyTypeString;
    groundRay?: GroundRay;
    /** Additional support policy for detection-only or one-way physics contacts. */
    groundContactFilter?: (actor: HandCollider, support: HandCollider) => boolean;
    rigidBodyProps?: RigidBodyProps;
    parts?: Part[];
    /**
     * Optional tint color applied to the base model materials.
     * Useful when you want per-entity coloring without adding a separate "part" GLTF.
     */
    baseColor?: string;
    /** Preserve the authored GLTF hierarchy, transforms and materials for imported rigs. */
    modelHierarchy?: boolean;
    /** How the model's imported materials are adjusted; `'figure'` draws generated characters matte. Default `'keep'`. */
    materialPolicy?: ImportedMaterialPolicy;
    /**
     * Hide specific mesh nodes from the base model renderer.
     * Useful when a "part" GLB includes an overlapping mesh (prevents z-fighting/ghosting).
     *
     * The names correspond to glTF node names (e.g. "back", "tee" for the ally assets).
     */
    excludeBaseNodes?: string[];
    rigidBodyRef?: RefObject<HandBody>;
    colliderRef?: RefObject<HandCollider>;
    outerGroupRef?: RefObject<THREE.Group>;
    innerGroupRef?: RefObject<THREE.Group>;
    children?: ReactNode;
    /** Physical attachments stay outside the interpolated visual hierarchy. */
    colliderChildren?: ReactNode;
    userData?: CollisionUserData;
    sensor?: boolean;
    onIntersectionEnter?: (payload: CollisionPayload) => void;
    onIntersectionExit?: (payload: CollisionPayload) => void;
    onCollisionEnter?: (payload: CollisionEnterPayload) => void;
    isNotColliding?: boolean;
    isRiderOn?: boolean;
    enableRiding?: boolean;
    ridingUrl?: string;
    offset?: THREE.Vector3;
    /**
     * Yaw correction for a model whose front is not glTF's +Z (for example `Math.PI` for a model facing -Z). Default 0.
     */
    modelYawOffset?: number;
    currentAnimation?: string;
    controllerOptions?: {
        lerp: {
            cameraTurn: number;
            cameraPosition: number;
        };
    };
};

type MotionType = 'character' | 'vehicle' | 'airplane';
interface MotionState extends BaseState {
    position: THREE.Vector3;
    velocity: THREE.Vector3;
    rotation: THREE.Euler;
    isGrounded: boolean;
    isMoving: boolean;
    speed: number;
    direction: THREE.Vector3;
    isAccelerating?: boolean;
}
interface MotionMetrics extends BaseMetrics {
    currentSpeed: number;
    averageSpeed: number;
    totalDistance: number;
    lastPosition: THREE.Vector3;
    isAccelerating: boolean;
    groundContact: boolean;
    physicsTime: number;
}
interface MotionSystemOptions extends SystemOptions {
    type: MotionType;
}
interface PhysicsSystemState extends BaseState {
    isJumping: boolean;
    isMoving: boolean;
    isRunning: boolean;
}
interface PhysicsSystemMetrics extends BaseMetrics {
    forcesApplied: number;
    dampingChanges: number;
}
type PhysicsSystemOptions = SystemOptions;
type EntityStateRefs = {
    activeState: ActiveStateType;
    gameStates: GameStatesType;
};

interface MotionUpdateArgs extends SystemUpdateArgs {
    rigidBody: HandBody;
    activeState: ActiveStateType;
    gameStates: GameStatesType;
}
declare class MotionSystem extends AbstractSystem<MotionState, MotionMetrics, MotionSystemOptions, MotionUpdateArgs> {
    private readonly motionService;
    private temp;
    private tempQuaternion;
    private tempForce;
    private tempPlanar;
    constructor(options: MotionSystemOptions);
    protected performUpdate(args: MotionUpdateArgs): void;
    protected createUpdateArgs(context: SystemContext): MotionUpdateArgs;
    protected updateMetrics(deltaTime: number): void;
    private extractPhysicsState;
    updatePosition(position: THREE.Vector3, activeState: ActiveStateType): void;
    updateVelocity(velocity: THREE.Vector3, activeState: ActiveStateType, gameStates: GameStatesType): void;
    updateRotation(rotation: THREE.Euler, activeState: ActiveStateType): void;
    syncFromBody(position: THREE.Vector3, velocity: THREE.Vector3, grounded: boolean): void;
    setGrounded(grounded: boolean, activeState: ActiveStateType, gameStates: GameStatesType): void;
    private calculateSpeed;
    calculateJump(config: {
        jumpSpeed: number;
    }, gameStates: GameStatesType): THREE.Vector3;
    /** Steers the velocity toward `movement` at `config.maxSpeed`; a planar move leaves vertical motion to gravity and jumps. */
    applyForce(movement: THREE.Vector3, rigidBody: HandBody, config?: {
        maxSpeed: number;
        acceleration: number;
    }, planar?: boolean): void;
    protected onDispose(): void;
    /**
     * Vector3 헬퍼 - 한 벡터를 다른 벡터로 복사
     */
    private copyVector3;
    /**
     * 조건부 상태 업데이트 - 변경된 경우에만 업데이트
     */
    private updateStateIfChanged;
}

type MotionEntity = {
    system: MotionSystem;
    rigidBody: HandBody;
    type: MotionType;
    dispose: () => void;
};
type MotionCommandType = 'move' | 'jump' | 'stop' | 'turn' | 'setConfig' | 'reset';
type MotionCommandData = {
    movement?: THREE.Vector3;
    direction?: number;
    force?: THREE.Vector3;
    config?: MotionConfig;
};
type MotionCommand = {
    type: MotionCommandType;
    data?: MotionCommandData;
};
type MotionConfig = {
    maxSpeed: number;
    acceleration: number;
    jumpForce: number;
    damping?: number;
    rotationSpeed?: number;
};
type MotionMetricsSnapshot = {
    currentSpeed: number;
    averageSpeed: number;
    totalDistance: number;
    frameTime: number;
    isAccelerating: boolean;
};
type MotionSnapshot = {
    type: MotionType;
    position: THREE.Vector3;
    velocity: THREE.Vector3;
    rotation: THREE.Euler;
    isGrounded: boolean;
    isMoving: boolean;
    speed: number;
    metrics: MotionMetricsSnapshot;
    config: MotionConfig;
};

declare class MotionBridge extends CoreBridge<MotionEntity, MotionSnapshot, MotionCommand> {
    private tempQuaternion;
    private readonly commandGameStates;
    private readonly syncPosition;
    private readonly syncVelocity;
    private playerEntityId;
    constructor();
    private createEmptySnapshot;
    private getOrCreateSnapshot;
    protected buildEngine(_: string, type: MotionType, rigidBody: HandBody): MotionEntity | null;
    protected executeCommand(entity: MotionEntity, command: MotionCommand, entityId: string): void;
    protected createSnapshot(entity: MotionEntity, entityId: string): MotionSnapshot;
    reportGrounded(entityId: string, grounded: boolean): void;
    private resolveGrounded;
    private syncEntity;
    setPlayerEntity(entityId: string | null): void;
    /** The entity the local player drives; null while none is mounted (edit mode), never some other entity. */
    getPlayerEntityId(): string | null;
    unregister(id: string): void;
    getActiveEntities(): string[];
    getRigidBody(entityId: string): HandBody | undefined;
}

type PhysicsInputState = Pick<InteractionState, 'keyboard' | 'mouse'> & {
    gamepad?: InteractionState['gamepad'] | undefined;
};
type PhysicsDispatchPayload = object | string | number | boolean | null | undefined;
type PhysicsDispatchAction = {
    type: string;
    payload?: PhysicsDispatchPayload;
};
interface PhysicsCalcProps {
    rigidBodyRef: RefObject<HandBody>;
    /** Owning Rapier world, required for contact-based ground support. */
    physicsWorld?: IPhysicsWorld;
    groundContactFilter?: PhysicsEntityProps['groundContactFilter'];
    innerGroupRef?: RefObject<THREE.Group>;
    state: RootState;
    delta: number;
    worldContext: StoreState;
    dispatch: (action: PhysicsDispatchAction) => void;
    inputRef: {
        current: PhysicsInputState;
    };
    setKeyboardInput: (input: Partial<PhysicsInputState['keyboard']>) => void;
    setMouseInput: (input: Partial<PhysicsInputState['mouse']>) => void;
    body?: HandBody;
    colliderSize?: PhysicsEntityProps['colliderSize'];
    memo?: {
        direction?: THREE.Vector3;
        directionTarget?: THREE.Vector3;
    };
}
interface PhysicsState {
    gamepad?: InteractionState['gamepad'] | undefined;
    activeState: ActiveStateType;
    gameStates: GameStatesType;
    keyboard: {
        forward: boolean;
        backward: boolean;
        leftward: boolean;
        rightward: boolean;
        shift: boolean;
        space: boolean;
        keyZ: boolean;
        keyR: boolean;
        keyF: boolean;
        keyE: boolean;
        escape: boolean;
    };
    mouse: {
        target: THREE.Vector3;
        angle: number;
        isActive: boolean;
        shouldRun: boolean;
        isLookAround?: boolean;
    };
    automationOption: AutomationState;
    modeType: ModeType;
    delta?: number;
}

type ActiveStateType = {
    euler: THREE.Euler;
    position: THREE.Vector3;
    /** Interpolated position between fixed physics ticks while the body is presented; cameras follow it. */
    presentedPosition?: THREE.Vector3;
    quaternion: THREE.Quaternion;
    isGround: boolean;
    velocity: THREE.Vector3;
    direction: THREE.Vector3;
    dir: THREE.Vector3;
    angular: THREE.Vector3;
};

type CameraCollisionTargets = 'scene' | 'colliders';
/**
 * What the camera does about a mesh between it and the character: `push` moves the camera in front of it, `fade` keeps
 * the camera where it is and turns the mesh see-through until it stops occluding. A mesh (or an ancestor) overrides the
 * option with `userData.cameraCollisionMode`.
 */
type CameraCollisionMode = 'push' | 'fade';
interface CameraBounds {
    minX?: number;
    maxX?: number;
    minY?: number;
    maxY?: number;
    minZ?: number;
    maxZ?: number;
}
interface CameraOption {
    /** World-space shift added after the mode places the camera; the cinematic shake beat writes it. */
    offset?: THREE.Vector3;
    xDistance?: number;
    yDistance?: number;
    zDistance?: number;
    zoom?: number;
    enableZoom?: boolean;
    zoomSpeed?: number;
    minZoom?: number;
    maxZoom?: number;
    focus?: boolean;
    focusTarget?: THREE.Vector3;
    focusDistance?: number;
    focusLerpSpeed?: number;
    enableFocus?: boolean;
    enableCollision?: boolean;
    collisionMargin?: number;
    /** 'colliders' tests only meshes on CAMERA_COLLIDER_LAYER and falls back to the whole scene when none exist. */
    collisionTargets?: CameraCollisionTargets;
    /**
     * How `enableCollision` handles occluders; `push` (default) or `fade`. Fade still pushes for ground (surfaces facing
     * up), meshes marked `userData.cameraCollisionMode: 'push'`, invisible meshes and materials it cannot fade.
     */
    collisionMode?: CameraCollisionMode;
    /** Opacity a faded occluder reaches, 0–1, relative to its own (default 0.3). */
    collisionFadeOpacity?: number;
    smoothing?: {
        position?: number;
        rotation?: number;
        fov?: number;
    };
    fov?: number;
    /** World-space box the camera target stays in; no limit when absent. */
    bounds?: CameraBounds;
    /** Where the `fixed` camera stands. */
    fixedPosition?: THREE.Vector3;
    /**
     * Buttons whose drag orbits the camera: `secondary` (default) the right and middle ones; `all` the primary one too,
     * outside building edit mode. A primary press that turns into a drag ends in no click, so it neither moves a
     * click-to-move character nor clicks what it started on.
     */
    dragOrbit?: 'secondary' | 'all';
}
type CameraOptionType = CameraOption;
type CameraType = 'thirdPerson' | 'firstPerson' | 'topDown' | 'sideScroll' | 'isometric' | 'fixed' | 'chase';
interface CameraConfig {
    shoulderOffset?: THREE.Vector3;
    distance?: {
        x: number;
        y: number;
        z: number;
    };
    smoothing?: {
        position: number;
        rotation: number;
        fov: number;
    };
    enableCollision?: boolean;
    orbitYaw?: number;
    orbitPitch?: number;
    height?: number;
    lockTarget?: boolean;
    followSpeed?: number;
    rotationSpeed?: number;
    constraints?: {
        minDistance?: number;
        maxDistance?: number;
        minAngle?: number;
        maxAngle?: number;
    };
}
interface CameraTransitionCondition {
    type: 'timer' | 'event' | 'distance' | 'custom';
    value?: number | string;
    target?: string;
    callback?: () => boolean;
}
interface CameraState {
    name: string;
    type: CameraType;
    position: THREE.Vector3;
    rotation: THREE.Euler;
    fov: number;
    config: CameraConfig;
    priority: number;
    tags: string[];
}
interface CameraTransition {
    from: string;
    to: string;
    duration: number;
    easing?: string;
    conditions?: CameraTransitionCondition[];
}
type CameraRuntimeState = {
    orbitYaw: number;
    orbitPitch: number;
};
interface CameraSystemState$1 {
    config: CameraSystemConfig$1;
    runtime?: CameraRuntimeState;
    activeController?: ICameraController;
    lastUpdate: number;
}
interface CameraSystemConfig$1 {
    mode: string;
    distance: {
        x: number;
        y: number;
        z: number;
    };
    /** World-space box the camera target stays in; no limit when absent. */
    bounds?: CameraBounds | undefined;
    /** World-space shift added to the placed camera; `undefined` clears it. */
    offset?: {
        x: number;
        y: number;
        z: number;
    } | undefined;
    enableCollision: boolean;
    collisionMargin?: number;
    collisionTargets?: CameraCollisionTargets;
    collisionMode?: CameraCollisionMode;
    collisionFadeOpacity?: number;
    orbitYaw?: number;
    orbitPitch?: number;
    smoothing?: {
        position: number;
        rotation: number;
        fov: number;
    };
    fov?: number;
    focus?: boolean;
    focusTarget?: {
        x: number;
        y: number;
        z: number;
    } | undefined;
    focusDistance?: number;
    focusLerpSpeed?: number;
    zoom?: number;
    xDistance?: number;
    yDistance?: number;
    zDistance?: number;
    fixedPosition?: THREE.Vector3 | undefined;
    fixedLookAt?: THREE.Vector3;
}
interface CameraCalcProps {
    camera: THREE.Camera;
    scene: THREE.Scene;
    deltaTime: number;
    activeState: ActiveStateType;
    /** @deprecated Optional legacy renderer clock. Camera calculations use deltaTime. */
    clock?: THREE.Clock | undefined;
    excludeObjects?: THREE.Object3D[];
}
interface ICameraController {
    name: string;
    defaultConfig: Partial<CameraSystemConfig$1>;
    update(props: CameraCalcProps, state: CameraSystemState$1): void;
    /** Restores what the controller changed in the scene (faded occluders) and frees what it made for that. */
    dispose?(): void;
}

declare const serviceValue: unique symbol;
/** A service id that carries its value type. Registration and lookup share one key, so ids cannot drift apart. */
type ServiceKey<TValue> = string & {
    readonly [serviceValue]?: TValue;
};

type PluginRuntime = 'client' | 'server' | 'both' | 'editor';
type PluginStatus = 'registered' | 'setting-up' | 'ready' | 'disposing' | 'disposed' | 'failed';
interface PluginManifest {
    id: string;
    name: string;
    version: string;
    runtime: PluginRuntime;
    capabilities: string[];
    dependencies?: Record<string, string>;
    optionalDependencies?: Record<string, string>;
}
interface PluginLogger {
    debug(message: string, meta?: unknown): void;
    info(message: string, meta?: unknown): void;
    warn(message: string, meta?: unknown): void;
    error(message: string, meta?: unknown): void;
}
type EventUnsubscribe = () => void;
type EventHandler<TPayload = unknown> = (payload: TPayload) => void;
interface EventBus {
    on<TPayload = unknown>(eventName: string, handler: EventHandler<TPayload>): EventUnsubscribe;
    once<TPayload = unknown>(eventName: string, handler: EventHandler<TPayload>): EventUnsubscribe;
    off<TPayload = unknown>(eventName: string, handler: EventHandler<TPayload>): void;
    emit<TPayload = unknown>(eventName: string, payload: TPayload): void;
    clear(eventName?: string): void;
}
interface RegistryEntry<TValue> {
    id: string;
    value: TValue;
    pluginId?: string;
}
declare const extensionMapBrand: unique symbol;
interface GridExtensionMap {
    readonly [extensionMapBrand]?: never;
}
interface PlacementExtensionMap {
    readonly [extensionMapBrand]?: never;
}
interface AssetExtensionMap {
    readonly [extensionMapBrand]?: never;
}
interface RenderingExtensionMap {
    readonly [extensionMapBrand]?: never;
}
interface InputExtensionMap {
    readonly [extensionMapBrand]?: never;
}
interface InteractionExtensionMap {
    readonly [extensionMapBrand]?: never;
}
interface NPCExtensionMap {
    readonly [extensionMapBrand]?: never;
}
interface BlueprintExtensionMap {
    readonly [extensionMapBrand]?: never;
}
interface EditorExtensionMap {
    readonly [extensionMapBrand]?: never;
}
interface SaveExtensionMap {
    readonly [extensionMapBrand]?: never;
}
interface ServiceExtensionMap {
    readonly [extensionMapBrand]?: never;
}
interface SystemExtensionMap {
    readonly [extensionMapBrand]?: never;
}
interface ComponentExtensionMap {
    readonly [extensionMapBrand]?: never;
}
type KnownExtensionId<TMap extends object> = Extract<keyof TMap, string>;
interface ExtensionRegistry<TValue = unknown, TMap extends object = Record<never, never>> {
    register<TId extends KnownExtensionId<TMap>>(id: TId, value: TMap[TId], pluginId?: string): void;
    register<TKeyed>(key: ServiceKey<TKeyed>, value: TKeyed, pluginId?: string): void;
    register<TId extends string>(id: TId, value: TId extends KnownExtensionId<TMap> ? never : TValue, pluginId?: string): void;
    get<TId extends KnownExtensionId<TMap>>(id: TId): TMap[TId] | undefined;
    get<TKeyed>(key: ServiceKey<TKeyed>): TKeyed | undefined;
    get<TResolved extends TValue = TValue>(id: string): TResolved | undefined;
    require<TId extends KnownExtensionId<TMap>>(id: TId): TMap[TId];
    require<TKeyed>(key: ServiceKey<TKeyed>): TKeyed;
    require<TResolved extends TValue = TValue>(id: string): TResolved;
    has(id: string): boolean;
    remove(id: string): boolean;
    removeByPlugin(pluginId: string): number;
    list(): Array<RegistryEntry<TValue>>;
    clear(): void;
    /** Reports committed mutations; null denotes a bulk change. */
    subscribe?(listener: (id: string | null) => void): () => void;
}
interface PluginExtensionRegistries {
    grid: ExtensionRegistry<unknown, GridExtensionMap>;
    placement: ExtensionRegistry<unknown, PlacementExtensionMap>;
    assets: ExtensionRegistry<unknown, AssetExtensionMap>;
    rendering: ExtensionRegistry<unknown, RenderingExtensionMap>;
    input: ExtensionRegistry<unknown, InputExtensionMap>;
    interactions: ExtensionRegistry<unknown, InteractionExtensionMap>;
    npc: ExtensionRegistry<unknown, NPCExtensionMap>;
    blueprints: ExtensionRegistry<unknown, BlueprintExtensionMap>;
    editor: ExtensionRegistry<unknown, EditorExtensionMap>;
    save: ExtensionRegistry<unknown, SaveExtensionMap>;
    services: ExtensionRegistry<unknown, ServiceExtensionMap>;
    systems: ExtensionRegistry<unknown, SystemExtensionMap>;
    components: ExtensionRegistry<unknown, ComponentExtensionMap>;
}
interface PluginContext extends PluginExtensionRegistries {
    events: EventBus;
    logger: PluginLogger;
    plugins: PluginRegistryApi;
}
interface GaesupPlugin {
    id: string;
    name: string;
    version: string;
    runtime?: PluginRuntime;
    capabilities?: string[];
    dependencies?: PluginDependencyInput[];
    optionalDependencies?: PluginDependencyInput[];
    setup(ctx: PluginContext): void | Promise<void>;
    dispose?(ctx: PluginContext): void | Promise<void>;
}
interface PluginDependencyDeclaration {
    id: string;
    version?: string;
}
type PluginDependencyInput = string | PluginDependencyDeclaration;
type PluginDiagnosticKind = 'capability-conflict' | 'missing-capability';
interface PluginDiagnostic {
    kind: PluginDiagnosticKind;
    message: string;
    pluginIds: string[];
    capabilities: string[];
}
interface PluginRecord {
    plugin: GaesupPlugin;
    manifest: PluginManifest;
    status: PluginStatus;
    error?: unknown;
}
type PluginLifecycleEvent = {
    type: 'setup' | 'dispose';
    pluginId: string;
};
type PluginLifecycleListener = (event: PluginLifecycleEvent) => void;
interface PluginRegistryApi {
    has(id: string): boolean;
    get(id: string): PluginRecord | undefined;
    list(): PluginRecord[];
    status(id: string): PluginStatus | undefined;
    getDiagnostics(): PluginDiagnostic[];
}
interface PluginContextOptions {
    logger?: Partial<PluginLogger>;
    /** Receives errors thrown by event handlers; defaults to the page reporter. */
    report?: ErrorReporter;
    exclusiveCapabilities?: string[];
    capabilityConflicts?: Record<string, string[]>;
    requiredCapabilities?: string[];
}

/** An `InMemoryEventBus` whose event names and payloads come from one event map. */
type TypedEventBus<Events extends Record<string, unknown>> = {
    on<K extends keyof Events & string>(eventName: K, handler: EventHandler<Events[K]>): EventUnsubscribe;
    once<K extends keyof Events & string>(eventName: K, handler: EventHandler<Events[K]>): EventUnsubscribe;
    off<K extends keyof Events & string>(eventName: K, handler: EventHandler<Events[K]>): void;
    emit<K extends keyof Events & string>(eventName: K, payload: Events[K]): void;
    clear(eventName?: keyof Events & string): void;
};

type CameraEventValue = object | string | number | boolean | null | undefined;
type CameraSystemEvents = {
    modeChange: {
        from: string;
        to: string;
    };
    positionUpdate: {
        position: [number, number, number];
        target: [number, number, number];
    };
    configChange: {
        key: string;
        value: CameraEventValue;
    };
    controllerSwitch: {
        from: string;
        to: string;
    };
    error: {
        message: string;
        details?: CameraEventValue;
    };
};
type CameraSystemConfig = {
    mode: string;
    distance: {
        x: number;
        y: number;
        z: number;
    };
    smoothing: {
        position: number;
        rotation: number;
        fov: number;
    };
    fov: number;
    focus?: boolean;
    focusTarget?: {
        x: number;
        y: number;
        z: number;
    } | undefined;
    focusDistance?: number;
    focusLerpSpeed?: number;
    zoom: number;
    enableCollision: boolean;
    collisionMargin?: number;
    collisionTargets?: CameraCollisionTargets;
    collisionMode?: CameraCollisionMode;
    collisionFadeOpacity?: number;
    orbitYaw?: number;
    orbitPitch?: number;
    minDistance?: number;
    /** `undefined` clears a previously configured offset. */
    offset?: {
        x: number;
        y: number;
        z: number;
    } | undefined;
    /** World-space box the camera target stays in; `undefined` removes the limit. */
    bounds?: CameraBounds | undefined;
    /** Where the fixed camera stands; `undefined` falls back to its default. */
    fixedPosition?: THREE.Vector3 | undefined;
    damping?: number;
    enableDamping?: boolean;
};
type CameraSystemState = {
    config: CameraSystemConfig;
    metrics: {
        frameCount: number;
        averageFrameTime: number;
        lastUpdateTime: number;
    };
};
type ICameraSystemMonitor = {
    getState(): CameraSystemState;
    getMetrics(): {
        frameCount: number;
        averageFrameTime: number;
        lastUpdateTime: number;
    };
};
type CameraSystemEmitter = TypedEventBus<CameraSystemEvents>;

declare abstract class BaseCameraSystem implements ICameraSystemMonitor {
    emitter: CameraSystemEmitter;
    protected config: CameraSystemConfig;
    private metrics;
    protected constructor(initialConfig: CameraSystemConfig);
    updateConfig(newConfig: Partial<CameraSystemConfig>): void;
    getConfig(): CameraSystemConfig;
    getState(): CameraSystemState;
    getMetrics(): {
        frameCount: number;
        averageFrameTime: number;
        lastUpdateTime: number;
    };
    protected trackFrameMetrics(deltaTime: number): void;
    protected emitError(message: string, details?: CameraEventValue): void;
    destroy(): void;
    abstract update(deltaTime: number): void;
}

declare class CameraSystem extends BaseCameraSystem {
    private controllers;
    private activeController?;
    private activeControllerMode?;
    private state;
    private readonly runtime;
    private cameraStates;
    private currentCameraStateName;
    private cameraTransitions;
    constructor(config: CameraSystemConfig);
    private createInitialState;
    setOrbit(yaw: number, pitch: number): void;
    getRuntimeState(): Readonly<CameraRuntimeState>;
    private initializeCameraStates;
    registerController(controller: ICameraController): void;
    updateConfig(config: Partial<CameraSystemConfig>): void;
    /** Frame-local orbit input; keep the owned configuration and controller view in sync. */
    updateOrbit(orbitYaw: number, orbitPitch: number): void;
    update(deltaTime: number): void;
    /** Restores what the controllers changed in the scene, such as faded occluders. */
    destroy(): void;
    calculate(props: CameraCalcProps): void;
    getCameraState(name: string): CameraState | undefined;
    getCurrentCameraState(): CameraState | undefined;
    addCameraState(name: string, state: CameraState): void;
    setCameraTransitions(transitions: CameraTransition[]): void;
    switchCameraState(name: string): void;
    private registerControllers;
    private resolveActiveController;
}

type CameraControllerModeOption = Partial<Pick<CameraOptionType, 'xDistance' | 'yDistance' | 'zDistance' | 'fov' | 'enableCollision' | 'enableZoom' | 'zoom' | 'minZoom' | 'maxZoom' | 'zoomSpeed' | 'smoothing'>>;

declare const CAMERA_CONTROLLER_MODE_OPTIONS: Record<CameraType, CameraControllerModeOption>;

declare class PluginRegistry implements PluginRegistryApi {
    private readonly records;
    private readonly setupTasks;
    private readonly setupOrder;
    private readonly lifecycleListeners;
    private readonly options;
    readonly context: PluginContext;
    constructor(options?: PluginContextOptions);
    register(plugin: GaesupPlugin): void;
    use(plugin: GaesupPlugin): Promise<void>;
    setupAll(): Promise<void>;
    setup(id: string): Promise<void>;
    dispose(id: string): Promise<void>;
    disposeAll(): Promise<void>;
    onLifecycle(listener: PluginLifecycleListener): () => void;
    has(id: string): boolean;
    get(id: string): PluginRecord | undefined;
    list(): PluginRecord[];
    status(id: string): PluginStatus | undefined;
    getDiagnostics(): PluginDiagnostic[];
    private setupWithTask;
    private setupInternal;
    private toManifest;
    private toDependencyRecord;
    private toDependencyDeclarations;
    private validateManifest;
    private validateDependencyVersion;
    private reportCapabilityDiagnostics;
    private collectCapabilityDiagnostics;
    private collectCapabilityOwners;
    private removeFromSetupOrder;
    private notifyLifecycle;
    private removePluginExtensions;
}

declare class SaveSystem {
    private adapter;
    private bindings;
    private currentVersion;
    private migrations;
    private defaultSlot;
    private diagnosticListeners;
    private restoreGuards;
    private processing;
    private restoring;
    private restoreGeneration;
    private loading;
    private pendingMutations;
    private savedDomains;
    private bindingGeneration;
    /** Where this system and the save hooks using it report failures. */
    readonly reportError: ErrorReporter;
    constructor(opts: SaveSystemOptions);
    register(binding: DomainBinding): () => void;
    private bindingsChanged;
    has(key: string): boolean;
    getDefaultSlot(): string;
    /** Own an effect boundary through validated application and rollback, never storage I/O. */
    registerRestoreGuard(guard: SaveRestoreGuard): () => void;
    subscribeDiagnostics(listener: SaveDiagnosticListener): () => void;
    /**
     * Returns an iterator over registered domain bindings. Used by helpers
     * such as the visit-room snapshot serializer that need to read the
     * same set of (de)serializers as the autosave layer.
     */
    getBindings(): IterableIterator<DomainBinding>;
    createBlob(slot?: string): SaveBlob;
    private serializeBlob;
    private envelope;
    /**
     * Serializes each domain, reusing `previous` values whose revision has not moved. A domain without a revision
     * is always serialized, since nothing tells whether it changed.
     */
    private serializeDomains;
    hydrateBlob(raw: SaveBlob, slot?: string): boolean;
    /** Invalidates reads from an old world/binding generation without canceling queued writes. */
    cancelPendingLoads(): void;
    /** True through preparation, application and rollback; observers should not interpret these writes as play. */
    isRestoring(): boolean;
    /** True while the current, non-aborted load is waiting for storage. */
    isLoading(): boolean;
    private restoreBlob;
    private applyBlob;
    /**
     * With `skipUnchanged`, only domains whose revision moved since this slot's last such write are serialized, and
     * nothing is written when none moved. A plain save serializes every domain.
     */
    save(slot?: string, options?: SaveOptions): Promise<void>;
    /** An aborted or superseded load returns false without applying the stored domains. */
    load(slot?: string, signal?: AbortSignal): Promise<boolean>;
    list(): Promise<string[]>;
    remove(slot?: string): Promise<void>;
    private enqueueMutation;
    private process;
    private reportDiagnostic;
}

type PluginRuntimeTarget = Exclude<PluginRuntime, 'both'>;

interface InputBackendSnapshot {
    keyboard: KeyboardState;
    mouse: MouseState;
    gamepad?: GamepadState;
    touch?: TouchState;
}
type InputStateListener = (state: InputBackendSnapshot) => void;
interface InputBackend {
    getKeyboard(): KeyboardState;
    getMouse(): MouseState;
    getGamepad?(): GamepadState;
    getTouch?(): TouchState;
    updateKeyboard(input: Partial<KeyboardState>): void;
    updateMouse(input: Partial<MouseState>): void;
    updateGamepad?(input: Partial<GamepadState>): void;
    updateTouch?(input: Partial<TouchState>): void;
    subscribe?(listener: InputStateListener): () => void;
}
type InputAdapter = InputBackend;
interface InputBackendExtension {
    createAdapter: () => InputBackend;
}

declare function buildGaesupStore(interactions?: zustand.StateCreator<InteractionSliceState & InteractionActions, [], [], InteractionSliceState & InteractionActions>): zustand.UseBoundStore<Omit<Omit<zustand.StoreApi<GaesupState>, "devtools" | "setState"> & {
    setState(partial: Partial<GaesupState> | ((state: GaesupState) => Partial<GaesupState> | GaesupState) | GaesupState, replace?: false | undefined, action?: (string | {
        [x: string]: unknown;
        [x: number]: unknown;
        [x: symbol]: unknown;
        type: string;
    }) | undefined): void;
    setState(state: ((state: GaesupState) => GaesupState) | GaesupState, replace: true, action?: (string | {
        [x: string]: unknown;
        [x: number]: unknown;
        [x: symbol]: unknown;
        type: string;
    }) | undefined): void;
    devtools: {
        cleanup: () => void;
    };
}, "subscribe"> & {
    subscribe: {
        (listener: (selectedState: GaesupState, previousSelectedState: GaesupState) => void): () => void;
        <U>(selector: (state: GaesupState) => U, listener: (selectedState: U, previousSelectedState: U) => void, options?: {
            equalityFn?: (a: U, b: U) => boolean;
            fireImmediately?: boolean;
        } | undefined): () => void;
    };
}>;
type GaesupStore = ReturnType<typeof buildGaesupStore>;
declare const GaesupStoreProvider: react.Provider<zustand.UseBoundStore<Omit<Omit<zustand.StoreApi<GaesupState>, "devtools" | "setState"> & {
    setState(partial: Partial<GaesupState> | ((state: GaesupState) => Partial<GaesupState> | GaesupState) | GaesupState, replace?: false | undefined, action?: (string | {
        [x: string]: unknown;
        [x: number]: unknown;
        [x: symbol]: unknown;
        type: string;
    }) | undefined): void;
    setState(state: ((state: GaesupState) => GaesupState) | GaesupState, replace: true, action?: (string | {
        [x: string]: unknown;
        [x: number]: unknown;
        [x: symbol]: unknown;
        type: string;
    }) | undefined): void;
    devtools: {
        cleanup: () => void;
    };
}, "subscribe"> & {
    subscribe: {
        (listener: (selectedState: GaesupState, previousSelectedState: GaesupState) => void): () => void;
        <U>(selector: (state: GaesupState) => U, listener: (selectedState: U, previousSelectedState: U) => void, options?: {
            equalityFn?: (a: U, b: U) => boolean;
            fireImmediately?: boolean;
        } | undefined): () => void;
    };
}> | null>;
/** React reads the nearest world; static methods retain the legacy default store. */
declare const useGaesupStore: zustand.UseBoundStore<Omit<Omit<zustand.StoreApi<GaesupState>, "devtools" | "setState"> & {
    setState(partial: Partial<GaesupState> | ((state: GaesupState) => Partial<GaesupState> | GaesupState) | GaesupState, replace?: false | undefined, action?: (string | {
        [x: string]: unknown;
        [x: number]: unknown;
        [x: symbol]: unknown;
        type: string;
    }) | undefined): void;
    setState(state: ((state: GaesupState) => GaesupState) | GaesupState, replace: true, action?: (string | {
        [x: string]: unknown;
        [x: number]: unknown;
        [x: symbol]: unknown;
        type: string;
    }) | undefined): void;
    devtools: {
        cleanup: () => void;
    };
}, "subscribe"> & {
    subscribe: {
        (listener: (selectedState: GaesupState, previousSelectedState: GaesupState) => void): () => void;
        <U>(selector: (state: GaesupState) => U, listener: (selectedState: U, previousSelectedState: U) => void, options?: {
            equalityFn?: (a: U, b: U) => boolean;
            fireImmediately?: boolean;
        } | undefined): () => void;
    };
}>;
declare const useGaesupStoreApi: () => zustand.UseBoundStore<Omit<Omit<zustand.StoreApi<GaesupState>, "devtools" | "setState"> & {
    setState(partial: Partial<GaesupState> | ((state: GaesupState) => Partial<GaesupState> | GaesupState) | GaesupState, replace?: false | undefined, action?: (string | {
        [x: string]: unknown;
        [x: number]: unknown;
        [x: symbol]: unknown;
        type: string;
    }) | undefined): void;
    setState(state: ((state: GaesupState) => GaesupState) | GaesupState, replace: true, action?: (string | {
        [x: string]: unknown;
        [x: number]: unknown;
        [x: symbol]: unknown;
        type: string;
    }) | undefined): void;
    devtools: {
        cleanup: () => void;
    };
}, "subscribe"> & {
    subscribe: {
        (listener: (selectedState: GaesupState, previousSelectedState: GaesupState) => void): () => void;
        <U>(selector: (state: GaesupState) => U, listener: (selectedState: U, previousSelectedState: U) => void, options?: {
            equalityFn?: (a: U, b: U) => boolean;
            fireImmediately?: boolean;
        } | undefined): () => void;
    };
}>;

type SerializedVector3 = {
    x: number;
    y: number;
    z: number;
};
type SerializedEuler = SerializedVector3 & {
    order: THREE.EulerOrder;
};
type CameraSerializedOptionValue = string | number | boolean | null | undefined | SerializedVector3 | SerializedEuler | CameraSerializedOptionValue[] | {
    [key: string]: CameraSerializedOptionValue;
};
interface CameraSerializedState {
    mode: ModeState;
    cameraOption: {
        [key: string]: CameraSerializedOptionValue;
    };
}
interface CameraSystemExtension {
    System: typeof CameraSystem;
    create: (config: CameraSystemConfig) => CameraSystem;
}
interface CameraSaveExtension {
    key: string;
    serialize: () => CameraSerializedState;
    hydrate: (data: CameraSerializedState | null | undefined) => void;
    prepareHydrate?: (data: CameraSerializedState | null | undefined) => () => void;
}
interface CameraStoreService {
    useStore: typeof useGaesupStore;
    getState: () => CameraSerializedState;
    setMode: (update: Partial<ModeState>) => void;
    setCameraOption: (update: Partial<CameraOptionType>) => void;
}
declare module '../plugins/index.js' {
    interface SystemExtensionMap {
        'camera.system': CameraSystemExtension;
    }
    interface SaveExtensionMap {
        camera: CameraSaveExtension;
    }
    interface ServiceExtensionMap {
        'camera.store': CameraStoreService;
    }
}

type CameraCloseUpTarget = THREE.Vector3 | [number, number, number] | {
    x: number;
    y: number;
    z: number;
};
type CameraCloseUpOptions = {
    focusDistance?: number;
    focusLerpSpeed?: number;
    fov?: number;
    enableCollision?: boolean;
    rememberPrevious?: boolean;
};

type CharacterState = {
    /** Character whose profile is mirrored on the top-level appearance/outfits fields. */
    activeCharacterId: string;
    characters: Record<string, CharacterProfile>;
    /** Mirror of the active character's appearance — kept for the pre-multi-character API. */
    appearance: Appearance;
    /** Mirror of the active character's outfits — kept for the pre-multi-character API. */
    outfits: Record<OutfitSlot, string | null>;
    setActiveCharacter: (characterId: string) => void;
    removeCharacter: (characterId: string) => void;
    getProfile: (characterId?: string) => CharacterProfile;
    setName: (name: string, characterId?: string) => void;
    setColor: (key: keyof AppearanceColors, value: string, characterId?: string) => void;
    setFace: (face: FaceStyle, characterId?: string) => void;
    setHair: (hair: HairStyle, characterId?: string) => void;
    equipOutfit: (slot: OutfitSlot, itemId: string | null, characterId?: string) => void;
    resetAppearance: (characterId?: string) => void;
    getEquippedAssetIds: (characterId?: string) => string[];
    serialize: () => CharacterSerialized;
    hydrate: (data: CharacterSerialized | CharacterSerializedV2 | CharacterSerializedV1 | null | undefined) => void;
    prepareHydrate: (data: CharacterSerialized | CharacterSerializedV2 | CharacterSerializedV1 | null | undefined) => () => void;
};
declare function createCharacterStore(): zustand.UseBoundStore<zustand.StoreApi<CharacterState>>;
type CharacterStore = ReturnType<typeof createCharacterStore>;

type DialogNodeId = string;
type DialogTreeId = string;
/** Game-specific effects and conditions are `custom` entries the game handles through the runner options. */
type DialogEffect = {
    type: 'setFlag';
    key: string;
    value: string | number | boolean;
} | {
    type: 'custom';
    key: string;
    payload?: PlainDataValue;
};
type DialogCondition = {
    type: 'flagEquals';
    key: string;
    value: string | number | boolean;
} | {
    type: 'custom';
    key: string;
    payload?: PlainDataValue;
};
type DialogChoice = {
    text: string;
    next?: DialogNodeId | null;
    effects?: DialogEffect[];
    condition?: DialogCondition;
};
type DialogNode = {
    id: DialogNodeId;
    speaker?: string;
    text: string;
    choices?: DialogChoice[];
    next?: DialogNodeId | null;
    effects?: DialogEffect[];
};
type DialogTree = {
    id: DialogTreeId;
    startId: DialogNodeId;
    nodes: Record<DialogNodeId, DialogNode>;
};
type DialogContext = {
    npcId?: string;
    flags?: Record<string, string | number | boolean>;
};

type SceneId = string;
type SceneEntry = {
    /** World-space spawn position (x,y,z) used after a scene swap. */
    position: [number, number, number];
    /** Yaw angle (radians) used after a scene swap. */
    rotationY?: number;
};
type SceneDescriptor = {
    id: SceneId;
    /** Human readable label for HUDs/debug. */
    name?: string;
    /** Whether this is an interior; toggles default fog/lighting hints. */
    interior?: boolean;
    /**
     * Where to drop the player when entering this scene. When omitted, the
     * player keeps its previous position (used by overlay scenes).
     */
    entry?: SceneEntry;
    /**
     * Optional return point. When the player leaves an interior, this is the
     * position they should be placed at outside (typically right in front of the
     * door). Falls back to the door's prevReturn.
     */
    exit?: SceneEntry;
};
type RoomBounds = {
    min: [number, number, number];
    max: [number, number, number];
};
type RoomDescriptor = {
    id: string;
    sceneId: SceneId;
    name?: string;
    bounds: RoomBounds;
};
type RoomPortalDescriptor = {
    id: string;
    sceneId: SceneId;
    fromRoomId: string;
    toRoomId: string;
    position: [number, number, number];
    radius?: number;
    revealDistance?: number;
};
type SceneSerialized = {
    version: 1;
    current: SceneId;
};

type TransitionState = {
    /** 0 (no fade) → 1 (fully opaque) */
    progress: number;
    /** Color of the fade overlay (e.g. white for daytime, black for night). */
    color: string;
    /** When true, overlay is currently up; consumers can render their UI. */
    active: boolean;
};
type SceneTransitionOptions = {
    entry?: SceneEntry;
    saveReturn?: SceneEntry;
    signal?: AbortSignal;
    /** Called once under the opaque fade, only after this transition commits. */
    onEntered?: (entry: SceneEntry | undefined) => void;
};
type SceneState = {
    current: SceneId;
    /** When mid-transition, the id we are heading to. */
    pending: SceneId | null;
    scenes: Record<SceneId, SceneDescriptor>;
    transition: TransitionState;
    /**
     * Last outdoor return point: stored when leaving the outdoor scene so an
     * interior can warp the player back to where they were.
     */
    lastReturnPoint: SceneEntry | null;
    registerScene: (scene: SceneDescriptor) => void;
    unregisterScene: (id: SceneId) => void;
    goTo: (id: SceneId, options?: SceneTransitionOptions) => Promise<void>;
    cancelTransition: () => void;
    suspendTransitions: () => void;
    resumeTransitions: () => void;
    setTransition: (next: Partial<TransitionState>) => void;
    setReturnPoint: (entry: SceneEntry | null) => void;
    serialize: () => SceneSerialized;
    hydrate: (data: SceneSerialized | null | undefined) => void;
    prepareHydrate: (data: SceneSerialized | null | undefined) => () => void;
};
declare function createSceneStore(): zustand.UseBoundStore<zustand.StoreApi<SceneState>>;
type SceneStore = ReturnType<typeof createSceneStore>;

type CameraCinematicBeat = ({
    kind: 'closeUp' | 'lookAt';
    target: CameraCloseUpTarget;
    durationMs?: number;
} & CameraCloseUpOptions) | ({
    kind: 'dolly';
    target: CameraCloseUpTarget;
    fromDistance?: number;
    toDistance?: number;
    durationMs?: number;
} & Omit<CameraCloseUpOptions, 'focusDistance'>) | ({
    kind: 'orbit';
    target: CameraCloseUpTarget;
    radius: number;
    angleDeg?: number;
    height?: number;
    durationMs?: number;
} & Omit<CameraCloseUpOptions, 'focusDistance'>) | {
    kind: 'shake';
    intensity?: number;
    durationMs?: number;
} | {
    kind: 'fade';
    color?: string;
    direction?: 'in' | 'out' | 'inOut';
    durationMs?: number;
} | {
    kind: 'expression';
    face: string;
    durationMs?: number;
} | {
    kind: 'equip';
    slot?: string;
    itemId: string;
    durationMs?: number;
} | {
    kind: 'dialog';
    treeId: DialogTreeId;
    context?: DialogContext;
    durationMs?: number;
} | {
    kind: 'teleport';
    position: CameraCloseUpTarget;
    durationMs?: number;
} | {
    kind: 'animation';
    name: string;
    durationMs?: number;
} | {
    kind: 'npcMove';
    npcId: string;
    position: CameraCloseUpTarget;
    durationMs?: number;
} | {
    kind: 'event';
    name: string;
    payload?: unknown;
    durationMs?: number;
} | {
    kind: 'restore';
    durationMs?: number;
};
type CameraCinematicOptions = {
    store?: GaesupStore;
    dialogStore?: DialogStore;
    characterStore?: CharacterStore;
    sceneStore?: SceneStore;
    restoreOnComplete?: boolean;
    signal?: AbortSignal;
    onTeleport?: (position: CameraCloseUpTarget) => void;
    onAnimation?: (name: string) => void;
    onNpcMove?: (npcId: string, position: CameraCloseUpTarget) => void;
    onEvent?: (name: string, payload?: unknown) => void;
};
type CameraCinematicPlayback = {
    finished: Promise<void>;
    cancel: () => void;
    readonly state: 'playing' | 'completed' | 'cancelled' | 'failed';
};
type CameraCinematicPlayer = {
    play: (beats: CameraCinematicBeat[], options?: CameraCinematicOptions) => CameraCinematicPlayback;
    cancel: () => void;
    suspend: () => void;
    resume: () => void;
    getStats: () => {
        active: boolean;
        playing: boolean;
        pendingTimers: number;
        started: number;
        completed: number;
        cancelled: number;
        failed: number;
    };
};

type ErrorContext = object | string | number | boolean | null | undefined;
declare global {
    interface Window {
        Sentry?: {
            captureException: (err: Error, context?: ErrorContext) => void;
        };
    }
}

type ClickerMoveOptions = {
    minHeight?: number;
    offsetY?: number;
    useNavigation?: boolean;
    simplifyPath?: boolean;
    waypointThreshold?: number;
    fallbackToDirectOnFail?: boolean;
    agentRadius?: number;
    agentWidth?: number;
    agentDepth?: number;
    clearance?: number;
};

type GaesupControllerProps = Omit<PhysicsEntityProps, 'url' | 'isActive' | 'componentType'> & {
    clickToMove?: boolean;
    enableKeyboard?: boolean;
};

/**
 * A trigger box in the nearest world: when the player enters it, the rule engine receives
 * `{ type: 'enterArea', areaId: id }`. Renders nothing, and does nothing outside a runtime.
 */
declare function GameplayArea({ id, center, size }: GameplayAreaConfig): null;

type InteractableKind = 'pickup' | 'npc' | 'door' | 'shop' | 'storage' | 'tool-target' | 'misc';
type InteractableEntry = {
    id: string;
    kind: InteractableKind;
    label: string;
    position: THREE.Vector3;
    /** Live world position, evaluated during tracking rather than on every React render. */
    getPosition?: () => THREE.Vector3;
    range: number;
    key: string;
    data?: RuntimeRecord;
    onActivate: () => void;
};
type CurrentTarget = {
    id: string;
    label: string;
    key: string;
    distance: number;
} | null;
type InteractablesState = {
    entries: Map<string, InteractableEntry>;
    current: CurrentTarget;
    register: (e: InteractableEntry) => () => void;
    unregister: (id: string) => void;
    updatePosition: (id: string, position: THREE.Vector3) => void;
    getAll: () => InteractableEntry[];
    setCurrent: (t: CurrentTarget) => void;
    activateCurrent: () => boolean;
    track: (position: THREE.Vector3, elapsedMs: number, throttleMs?: number) => void;
    suspend: () => void;
    resume: () => void;
    getStats: () => {
        active: boolean;
        scans: number;
        visited: number;
    };
};
/** `onActivated` hears every successful activation; a runtime turns it into the rule engine's `interaction` trigger. */
declare function createInteractablesStore(active?: boolean, onActivated?: (entry: InteractableEntry) => void): zustand.UseBoundStore<zustand.StoreApi<InteractablesState>>;
type InteractablesStore = ReturnType<typeof createInteractablesStore>;
declare const useInteractablesStoreApi: () => zustand.UseBoundStore<zustand.StoreApi<InteractablesState>>;

type ControllerWrapperProps = GaesupControllerProps & {
    children?: ReactNode;
    clickerOptions?: ClickerMoveOptions;
};
declare function ControllerWrapper(props: ControllerWrapperProps): react.JSX.Element;

type CurrentInteraction = CurrentTarget;
declare function useCurrentInteraction(): CurrentInteraction;
declare function useInteractionKey(enabled?: boolean): void;
type InteractionTrackerProps = {
    throttleMs?: number;
};
declare function InteractionTracker({ throttleMs }?: InteractionTrackerProps): null;

interface RuntimeSaveDiagnostic extends SaveDiagnostic {
    id: number;
    reportedAt: number;
    errorMessage: string;
    message: string;
}
type RuntimeSaveDiagnosticListener = (diagnostic: RuntimeSaveDiagnostic) => void;
type RuntimeSaveDiagnosticsOptions = {
    maxEntries?: number;
};
type RuntimeSaveDiagnosticsService = {
    report(diagnostic: SaveDiagnostic): RuntimeSaveDiagnostic;
    getDiagnostics(): RuntimeSaveDiagnostic[];
    getLatest(): RuntimeSaveDiagnostic | undefined;
    clear(): void;
    subscribe(listener: RuntimeSaveDiagnosticListener): () => void;
};

type SfxId = string;
type SfxDef = {
    id: SfxId;
    url?: string;
    freq?: number;
    duration?: number;
    type?: OscillatorType;
    volume?: number;
};
type BgmId = string;
type BgmTrack = {
    id: BgmId;
    url?: string;
    baseFreq?: number;
    intervalMs?: number;
    pattern?: number[];
    volume?: number;
};
type AudioSerialized = {
    version: number;
    masterMuted: boolean;
    bgmMuted: boolean;
    sfxMuted: boolean;
    masterVolume: number;
    bgmVolume: number;
    sfxVolume: number;
};

type AudioEngineOptions = {
    canPlay?: () => boolean;
};
declare class AudioEngine {
    private readonly options;
    constructor(options?: AudioEngineOptions);
    private ctx;
    private masterGain;
    private bgmGain;
    private sfxGain;
    private bgmInterval;
    private bgmStep;
    private currentBgm;
    private bufferCache;
    private sources;
    private requests;
    private bgmGeneration;
    private bgmPlayback;
    private resumeAt;
    private playbackEnabled;
    private volumes;
    ensure(): boolean;
    resume(): void;
    suspendPlayback(): void;
    resumePlayback(): void;
    canPlay(): boolean;
    getDiagnostics(): {
        contextState: string;
        bgm: string | null;
        activeSources: number;
        pendingRequests: number;
        decodedBuffers: number;
    };
    /** Invalidate gameplay sounds, including decodes already in flight, preserving BGM. */
    cancelSfx(): void;
    setMasterVolume(v: number): void;
    setBgmVolume(v: number): void;
    setSfxVolume(v: number): void;
    playSfx(def: SfxDef): void;
    /** Starts `track`, the one playing fading out over `BGM_FADE_SECONDS` while it fades in. */
    playBgm(track: BgmTrack | null): void;
    /** Stops the BGM at once, or fading it out over `fadeSeconds`; a looping track remembers where it was. */
    stopBgm(fadeSeconds?: number): void;
    /** Release this engine's nodes, pending loads, decoded buffers and AudioContext. */
    dispose(): Promise<void>;
    private fadeOut;
    private rememberPlayback;
    private trackSource;
    private releaseSource;
    private stopSource;
    getCurrentBgmId(): string | null;
    private playFromUrl;
}

type State$2 = {
    masterMuted: boolean;
    bgmMuted: boolean;
    sfxMuted: boolean;
    masterVolume: number;
    bgmVolume: number;
    sfxVolume: number;
    currentBgmId: string | null;
    /** Transient ownership token; not part of saved settings. */
    bgmRevision: number;
    setMaster: (volume: number) => void;
    setBgm: (volume: number) => void;
    setSfx: (volume: number) => void;
    toggleMaster: () => void;
    toggleBgm: () => void;
    toggleSfx: () => void;
    playSfx: (def: SfxDef) => void;
    playBgm: (track: BgmTrack | null) => void;
    stopBgm: () => void;
    apply: () => void;
    serialize: () => AudioSerialized;
    hydrate: (data: AudioSerialized | null | undefined) => void;
    prepareHydrate: (data: AudioSerialized | null | undefined) => () => void;
};
declare function createAudioStore(engine?: AudioEngine): zustand.UseBoundStore<zustand.StoreApi<State$2>>;
type AudioStore = ReturnType<typeof createAudioStore>;

/**
 * Per-tile grass record consumed by the manager. Tiles register on
 * mount and unregister on unmount. The manager owns one camera/weather
 * read per frame and pushes derived values back into each tile via the
 * supplied callbacks, so adding more tiles costs O(N) cheap updates
 * instead of N independent React-Three-Fiber `useFrame` subscriptions.
 */
type GrassTileHandle = {
    id: number;
    /** Local tile width in world units (square). */
    width: number;
    /** Tile height envelope used for bounding sphere/frustum culling. */
    height: number;
    /** World-space center of the tile in XZ. */
    center: THREE.Vector3;
    /** Maximum instance count this tile can ever render. */
    maxInstances: number;
    /** Optional LOD curve (matches old per-tile lod prop). */
    lod?: {
        near?: number;
        far?: number;
        strength?: number;
    };
    /**
     * Called once per management tick with the new render state. Tiles
     * skip uniform writes when nothing changed.
     */
    apply: (state: GrassTileRenderState) => void;
};
/** Deferred grass work, such as a blade layout, stepped nearest to the camera first within the frame budget. */
type GrassBuild = {
    /** World point the camera distance is measured to. */
    center: THREE.Vector3;
    /** Works until `deadline` (a `performance.now()` time); true once finished. */
    step: (deadline: number) => boolean;
};
type GrassTileRenderState = {
    /** True when the tile should be rendered at all this frame. */
    visible: boolean;
    /** Effective instance count after LOD + perf clamp. */
    instanceCount: number;
    /** Animation time (seconds, scaled). */
    time: number;
    /** Sway multiplier from the live wind (`windSway`): about 0.9 calm, 2 windy, near 3 in a storm's gusts. */
    windScale: number;
    /** XZ trample center expressed in world-space. */
    trampleCenter: THREE.Vector3;
    /** Trample strength target (0..1). */
    trampleStrength: number;
};
type GrassManagerSources = {
    trample: () => {
        position: {
            x: number;
            y: number;
            z: number;
        };
        isMoving: boolean;
        isGrounded: boolean;
    } | null;
};
declare class GrassManager {
    private readonly sources;
    constructor(sources?: GrassManagerSources);
    private nextId;
    private tiles;
    private builds;
    private orderedTiles;
    private orderDirty;
    private enabled;
    private sphere;
    private positions;
    private weights;
    private trampleWorld;
    private trampleStrength;
    private hasTrample;
    private lastElapsedTime;
    private lastCameraPosition;
    private lastFrustum;
    private wasmBuffers;
    suspend(): void;
    resume(): void;
    isEnabled(): boolean;
    dispose(): void;
    /** Queues `build` for the ticks, which spend at most `BUILD_BUDGET_MS` each on builds. Returns the cancel. */
    schedule(build: GrassBuild): () => void;
    private runBuilds;
    private hide;
    private apply;
    register(handle: Omit<GrassTileHandle, 'id'>): GrassTileHandle;
    update(id: number, patch: Partial<Omit<GrassTileHandle, 'id' | 'apply'>>): void;
    unregister(id: number): void;
    size(): number;
    /**
     * Run one management tick. Cheap to call from a single shared
     * `useFrame` that lives at the top of the scene; safe to call from
     * multiple drivers: elapsedTime identifies a render frame. Wall-clock
     * throttling would skip valid high-refresh or manually advanced frames.
     */
    tick(args: {
        elapsedTime: number;
        delta: number;
        cameraPosition: THREE.Vector3;
        frustum: THREE.Frustum;
    }): void;
    private ensureCapacity;
    private releaseBuffers;
    private computeWeights;
    private refreshTrample;
}
type GrassManagerType = GrassManager;

type BuildingGpuCullingState = {
    active: boolean;
    version: number;
    camera: {
        viewProjection: readonly number[];
        position: readonly number[];
        coordinateSystem: number;
        reversedDepth: boolean;
    } | null;
    visibleTileGroupIds: Set<string>;
    visibleWallGroupIds: Set<string>;
    visibleBlockIds: Set<string>;
    visibleObjectIds: Set<string>;
    clusterCounts: Uint32Array;
    setResult: (payload: {
        version: number;
        camera?: BuildingGpuCullingState['camera'];
        tileIds: Set<string>;
        wallIds: Set<string>;
        blockIds?: Set<string>;
        objectIds: Set<string>;
        clusterCounts: Uint32Array;
    }) => void;
    reset: () => void;
};
declare function createBuildingCullingStore(): zustand.UseBoundStore<zustand.StoreApi<BuildingGpuCullingState>>;
type BuildingCullingStore = ReturnType<typeof createBuildingCullingStore>;

type BuildingRenderSnapshot = {
    version: number;
    ids: string[];
    kinds: Uint8Array;
    subKinds: Uint8Array;
    centerX: Float32Array;
    centerY: Float32Array;
    centerZ: Float32Array;
    radius: Float32Array;
    cellX: Int16Array;
    cellZ: Int16Array;
    memberCount: Uint16Array;
};

type BuildingIndirectDrawMirror = {
    version: number;
    args: Uint32Array;
    dirtyRanges: Array<{
        start: number;
        end: number;
    }>;
};

type DirtyRange = {
    start: number;
    end: number;
};
type BuildingGpuBufferMirror = {
    version: number;
    count: number;
    spatial: Float32Array;
    meta: Int32Array;
    spatialDirty: DirtyRange[];
    metaDirty: DirtyRange[];
};

type GpuQueueLike = {
    writeBuffer: (buffer: GpuBufferLike, bufferOffset: number, data: ArrayBufferLike | ArrayBufferView) => void;
};
type GpuBufferLike = {
    destroy?: () => void;
};
type GpuDeviceLike = {
    createBuffer: (descriptor: {
        label?: string;
        size: number;
        usage: number;
    }) => GpuBufferLike;
    queue: GpuQueueLike;
};
type BuildingGpuUploadResources = {
    backend: 'none' | 'webgpu';
    uploadedVersion: number;
    spatialBuffer: GpuBufferLike | null;
    metaBuffer: GpuBufferLike | null;
    indirectArgsBuffer: GpuBufferLike | null;
    spatialBytes: number;
    metaBytes: number;
    indirectArgsBytes: number;
    device?: GpuDeviceLike;
    uploadedSpatialVersion?: number;
    uploadedIndirectVersion?: number;
};

type BuildingGpuUploadResourcesUpdate = BuildingGpuUploadResources | ((previous: BuildingGpuUploadResources) => BuildingGpuUploadResources);
type BuildingRenderState = {
    snapshot: BuildingRenderSnapshot;
    gpuMirror: BuildingGpuBufferMirror;
    uploadResources: BuildingGpuUploadResources;
    drawMirror: BuildingIndirectDrawMirror;
    setSnapshot: (snapshot: BuildingRenderSnapshot) => void;
    setGpuMirror: (gpuMirror: BuildingGpuBufferMirror) => void;
    setUploadResources: (update: BuildingGpuUploadResourcesUpdate) => void;
    releaseUploadResources: () => void;
    setDrawMirror: (drawMirror: BuildingIndirectDrawMirror) => void;
    reset: () => void;
};
declare function createBuildingRenderStore(): zustand.UseBoundStore<zustand.StoreApi<BuildingRenderState>>;
type BuildingRenderStore = ReturnType<typeof createBuildingRenderStore>;

type BuildingSystemProps = {
    /** Keep material batches resident on native WebGPU; original meshes handle picking/shadows. */
    gpuResident?: boolean;
    showGrid?: boolean | undefined;
    onWallClick?: (wallId: string) => void;
    onTileClick?: (tileId: string) => void;
    onBlockClick?: (blockId: string) => void;
    onWallDelete?: (wallId: string) => void;
    onTileDelete?: (tileId: string) => void;
    onBlockDelete?: (blockId: string) => void;
};

declare function BuildingController({ showGrid }?: Pick<BuildingSystemProps, 'showGrid'>): react.JSX.Element;

type NavigationConfig = {
    cellSize: number;
    worldMinX: number;
    worldMinZ: number;
    worldMaxX: number;
    worldMaxZ: number;
    maxStepHeight: number;
};
type Waypoint = [number, number, number];
type NavigationAgentSize = {
    /**
     * Circular/capsule footprint radius in world units. This is usually the
     * Rapier capsule radius used by a character controller.
     */
    agentRadius?: number;
    /**
     * Optional rectangular footprint width in world units. When provided it is
     * combined with agentRadius and the wider value wins.
     */
    agentWidth?: number;
    /**
     * Optional rectangular footprint depth in world units. When provided it is
     * combined with agentRadius and the deeper value wins.
     */
    agentDepth?: number;
    /**
     * Extra world-unit padding around the agent. Useful for softer avoidance.
     */
    clearance?: number;
};
type NavigationQueryOptions = NavigationAgentSize & {
    y?: number;
    weighted?: boolean;
};
declare class NavigationSystem {
    private static instance;
    private config;
    private gridWidth;
    private gridHeight;
    private grid;
    private costGrid;
    private heightGrid;
    private hasHeightData;
    private hasBlockedData;
    /** Advances with every walkability or cost change; cached traversal grids and the wasm copy are valid for one. */
    private revision;
    /** Traversal grids per agent footprint, rebuilt in place only after the grid changes. */
    private traversal;
    private synced;
    private wasm;
    private ready;
    private initialization;
    /** Whether the grid is loaded, so `findPath` answers instead of returning no path. */
    get isReady(): boolean;
    private lifecycleGeneration;
    private gridPtr;
    private outPathPtr;
    private readonly outCapacity;
    constructor(config?: Partial<NavigationConfig>);
    static getInstance(config?: Partial<NavigationConfig>): NavigationSystem;
    init(): Promise<boolean>;
    private initialize;
    private deallocateBuffers;
    private releaseBuffers;
    private syncToWasm;
    private cellIndex;
    private isGridCell;
    private setCell;
    worldToGrid(worldX: number, worldZ: number): [number, number];
    private worldToGridX;
    private worldToGridZ;
    gridToWorld(gx: number, gz: number, y?: number): Waypoint;
    private resolveAgentFootprint;
    private footprintOverlapsBlockedCell;
    private canOccupyCell;
    /** Cells the footprint can stand on; with no blocked cell anywhere every cell qualifies, so the grid itself serves. */
    private traversalFor;
    private traversalCostFor;
    setBlocked(worldX: number, worldZ: number, width: number, depth: number): void;
    setWalkable(worldX: number, worldZ: number, width: number, depth: number): void;
    reset(value?: number): void;
    private setRegion;
    setCost(worldX: number, worldZ: number, cost: number): void;
    setHeight(worldX: number, worldZ: number, height: number): void;
    setHeightRegion(worldX: number, worldZ: number, width: number, depth: number, height: number): void;
    setHeightSampler(worldX: number, worldZ: number, width: number, depth: number, sampler: (worldX: number, worldZ: number) => number): void;
    sampleHeight(worldX: number, worldZ: number): number;
    hasNavigationConstraints(): boolean;
    setBlockedFromBox(box: THREE.Box3): void;
    findPath(startX: number, startZ: number, goalX: number, goalZ: number, y?: number | NavigationQueryOptions, weighted?: boolean): Waypoint[];
    private findPathWasm;
    private findPathJS;
    private octileH;
    private canStepBetween;
    hasLineOfSight(startX: number, startZ: number, goalX: number, goalZ: number, options?: NavigationAgentSize): boolean;
    canTraverseSegment(startX: number, startZ: number, goalX: number, goalZ: number, options?: NavigationAgentSize & {
        ignoreStart?: boolean;
    }): boolean;
    smoothPath(waypoints: Waypoint[], start?: Waypoint, goal?: Waypoint, options?: NavigationAgentSize): Waypoint[];
    simplifyPath(waypoints: Waypoint[]): Waypoint[];
    isWalkable(worldX: number, worldZ: number, options?: NavigationAgentSize): boolean;
    getGridDimensions(): {
        width: number;
        height: number;
        cellSize: number;
    };
    dispose(): void;
}

declare function useClickNavigationRoute(): {
    nextClickNavigationRequest: () => number;
    isLatestClickNavigationRequest: (requestId: number) => boolean;
    setClickNavigationRoute: (waypoints: THREE.Vector3[], threshold: number, shouldRun: boolean) => void;
    clearClickNavigationRoute: () => void;
    subscribeClickNavigationRoute: (listener: () => void) => () => void;
    getClickNavigationRoute: () => THREE.Vector3[];
    getClickNavigationSettings: () => Readonly<{
        threshold: number;
        shouldRun: boolean;
    }>;
    consumeReachedClickNavigationWaypoint: (currentPosition: THREE.Vector3) => THREE.Vector3 | null;
};

type ClickNavigationListener = () => void;
declare function createClickNavigationRoute(): {
    nextClickNavigationRequest: () => number;
    isLatestClickNavigationRequest: (requestId: number) => boolean;
    setClickNavigationRoute: (waypoints: THREE.Vector3[], threshold: number, shouldRun: boolean) => void;
    clearClickNavigationRoute: () => void;
    subscribeClickNavigationRoute: (listener: ClickNavigationListener) => () => void;
    getClickNavigationRoute: () => THREE.Vector3[];
    getClickNavigationSettings: () => Readonly<{
        threshold: number;
        shouldRun: boolean;
    }>;
    consumeReachedClickNavigationWaypoint: (currentPosition: THREE.Vector3) => THREE.Vector3 | null;
};
type ClickNavigationRoute = ReturnType<typeof createClickNavigationRoute>;

type NavigationObstacle = {
    id: string;
    x: number;
    z: number;
    width: number;
    depth: number;
};
declare function createNavigationObstacleRegistry(): {
    registerNavigationObstacles: (sourceId: string, obstacles: NavigationObstacle[]) => () => void;
    getNavigationObstacles: () => NavigationObstacle[];
    applyRegisteredNavigationObstacles: (navigation: NavigationSystem) => number;
    getRevision: () => number;
    subscribe: (listener: () => void) => () => void;
    clear: () => void;
};
type NavigationObstacleRegistry = ReturnType<typeof createNavigationObstacleRegistry>;

declare function createBuildingScopeId(prefix: string): string;

type TileMeta = {
    x: number;
    z: number;
    y: number;
    halfSize: number;
};
type WallMeta = {
    x: number;
    z: number;
    rotY: number;
};
declare const buildingCellToWorld: (coord: CellCoord) => Vec3;
declare const edgeToWallTransform: (edge: EdgeCoord) => {
    position: Vec3;
    rotationY: number;
};
declare const tilePositionToCell: (position: Vec3) => CellCoord;
declare const createTileFootprint: (cell: CellCoord, size?: number) => CellCoord[];

type BuildingObjectCatalogItem = {
    id: string;
    label: string;
    category: 'structure' | 'furniture' | 'utility' | 'shop' | 'decor' | 'nature';
    fallbackKind: BuildingModelFallbackKind;
    defaultScale: number;
    defaultColor: string;
    modelUrl?: string;
    /**
     * Shadow casting: `all` cascades for large objects such as trees, `near` (default) for the nearest cascade only, which
     * is all a small prop's shadow needs, or `none`.
     */
    shadow?: 'all' | 'near' | 'none';
};
/** `defaultScale` sizes each model to a 1.7m character: a 2.1m door, a 2.1m bed, a 0.74m table. */
declare const DEFAULT_BUILDING_OBJECT_CATALOG: BuildingObjectCatalogItem[];
declare function getDefaultBuildingObject(id: string): BuildingObjectCatalogItem | undefined;

interface BuildingSaveExtension {
    key: string;
    serialize: () => BuildingSerializedState;
    hydrate: (data: Partial<BuildingSerializedState> | null | undefined) => void;
    prepareHydrate?: (data: Partial<BuildingSerializedState> | null | undefined) => () => void;
    owned?: boolean;
    revision?: () => number;
}
interface BuildingStoreService {
    useStore: typeof useBuildingStore;
    getState: typeof useBuildingStore.getState;
    setState: typeof useBuildingStore.setState;
}
interface BuildingPluginOptions {
    id?: string;
    gridExtensionId?: string;
    placementExtensionId?: string;
    saveExtensionId?: string;
    storeServiceId?: string;
}
declare module '../plugins/index.js' {
    interface SaveExtensionMap {
        building: BuildingSaveExtension;
    }
    interface ServiceExtensionMap {
        'building.store': BuildingStoreService;
    }
}
declare function createBuildingPlugin(options?: BuildingPluginOptions): GaesupPlugin;

type BuildingVisibilityState = {
    initialized: boolean;
    visibleTileGroupIds: Set<string>;
    visibleWallGroupIds: Set<string>;
    visibleBlockIds: Set<string>;
    visibleObjectIds: Set<string>;
    setVisible: (payload: {
        tileIds: Set<string>;
        wallIds: Set<string>;
        blockIds?: Set<string>;
        objectIds: Set<string>;
    }) => void;
    reset: () => void;
};
declare function createBuildingVisibilityStore(): zustand.UseBoundStore<zustand.StoreApi<BuildingVisibilityState>>;
type BuildingVisibilityStore = ReturnType<typeof createBuildingVisibilityStore>;

/** A plot with every choice made. */
type FarmPlot = Required<FarmPlotConfig>;
/**
 * A farm tile's plot from its stored `objectConfig.farm`, any field missing or unknown falling back: the crop's own
 * soil, ripe, rows by the tile's quarter turn, a ridge. Older names (`'carrot-bed'`, `'sprouts'`, stage numbers 0–2)
 * read as today's. Pure: every client reads the same plot from the same save.
 */
declare function readFarmPlot(config: unknown, rotation?: number): FarmPlot;

type GrassMaterialInstance = THREE.Material & { uniforms: Record<string, { value: unknown }> };

declare global {
  namespace React {
    namespace JSX {
      interface IntrinsicElements {
        grassMaterial: {
          ref?: React.RefObject<GrassMaterialInstance | null> | undefined;
          map?: THREE.Texture | null;
          alphaMap?: THREE.Texture | null;
          toneMapped?: boolean;
          side?: THREE.Side;
          transparent?: boolean;
          lights?: boolean;
          tipColor?: THREE.Color;
          bottomColor?: THREE.Color;
        };
      }
    }
  }
}

/**
 * Mutable placement indexes. Immer never drafts class instances, so keeping these maps here instead of in
 * plain store state turns each edit from copying every index entry into an O(changed tiles) update.
 * Hydration fills a fresh instance and swaps it in, keeping prepare/apply rollback intact.
 */
declare class BuildingSpatialIndex {
    readonly tileIndex: Map<number, Set<string>>;
    readonly tileCells: Map<string, number[]>;
    readonly tileMeta: Map<string, TileMeta>;
    readonly wallIndex: Map<number, Set<string>>;
    readonly wallCells: Map<string, number[]>;
    readonly wallMeta: Map<string, WallMeta>;
    readonly placementColumns: Map<number, Set<string>>;
    readonly placementCells: Map<string, readonly CellCoord[]>;
    /**
     * Swaps the entries of `previous` tiles for `next` ones. Every entry is worked out before any is removed, so a
     * tile the index rejects throws with the index untouched, as the store's own state is when its update throws.
     * Cells are copied so an Immer draft never lands here.
     */
    replaceTiles(previous: readonly {
        id: string;
    }[], next: readonly TileConfig[]): void;
    indexTile(tile: TileConfig): void;
    unindexTile(id: string): void;
    /**
     * Swaps the entries of `previous` walls for `next` ones, all or nothing like `replaceTiles`. Walls are found
     * around their center: `hasWallCollision` meets walls on one edge there, facing either way.
     */
    replaceWalls(previous: readonly {
        id: string;
    }[], next: readonly Pick<WallConfig, 'id' | 'position' | 'rotation'>[]): void;
    indexWall(wall: Pick<WallConfig, 'id' | 'position' | 'rotation'>): void;
    unindexWall(id: string): void;
    occupy(id: string, cells: readonly CellCoord[]): void;
    vacate(id: string): void;
    /** Same answer as the placement engine's no-overlap rule, from the candidate columns instead of a rebuilt engine. */
    isOccupied(cells: readonly CellCoord[], ignoreId: string): boolean;
}

interface BuildingStore extends BuildingSystemState {
    initialized: boolean;
    initializeDefaults: () => void;
    spatialIndex: BuildingSpatialIndex;
    hoverPosition: Position3D | null;
    setHoverPosition: (position: Position3D | null) => void;
    /**
     * What a click does in the edit mode: `place` new pieces (default); `paint` the tile clicked with the current floor
     * and ground cover, or the wall clicked with the current wall type and kind; `erase` the piece clicked, objects too.
     */
    buildingTool: BuildingTool;
    setBuildingTool: (tool: BuildingTool) => void;
    /** Paints or erases the piece of the current edit mode with this id, as the tool says; nothing for `place`. */
    applyToolTo: (id: string) => void;
    currentTileMultiplier: number;
    setTileMultiplier: (multiplier: number) => void;
    currentTileHeight: number;
    setTileHeight: (height: number) => void;
    currentTileShape: TileShapeType;
    setTileShape: (shape: TileShapeType) => void;
    currentTileRotation: number;
    setTileRotation: (rotation: number) => void;
    currentTileMaterialId: string | null;
    setCurrentTileMaterialId: (materialId: string | null) => void;
    currentCustomTileName: string;
    currentCustomTileColor: string;
    currentCustomTileTextureUrl: string;
    setCustomTileDraft: (draft: Partial<{
        name: string;
        color: string;
        textureUrl: string;
    }>) => void;
    applyTilePreset: (presetId: string) => void;
    applyCustomTile: () => void;
    currentWallRotation: number;
    setWallRotation: (rotation: number) => void;
    currentWallMaterialId: string | null;
    setCurrentWallMaterialId: (materialId: string | null) => void;
    currentWallKind: BuildingWallKind;
    setWallKind: (kind: BuildingWallKind) => void;
    applyWallPreset: (presetId: string) => void;
    selectedTileObjectType: TileObjectType;
    setSelectedTileObjectType: (type: TileObjectType) => void;
    currentTerrainColor: string;
    currentTerrainAccentColor: string;
    setTerrainColors: (color: string, accentColor?: string) => void;
    /** The plot that placed and painted `farm` tiles take (`objectConfig.farm`); unset fields read as the defaults. */
    currentFarm: FarmPlotConfig;
    setCurrentFarm: (farm: FarmPlotConfig) => void;
    selectedPlacedObjectType: PlacedObjectType | 'none';
    setSelectedPlacedObjectType: (type: PlacedObjectType | 'none') => void;
    selectedModelObjectId: string;
    setSelectedModelObjectId: (id: string) => void;
    currentModelUrl: string;
    setModelUrl: (url: string) => void;
    currentModelScale: number;
    setModelScale: (scale: number) => void;
    currentModelColor: string;
    setModelColor: (color: string) => void;
    selectedWallId: string | null;
    selectedTileId: string | null;
    selectedBlockId: string | null;
    setSelectedWallId: (id: string | null) => void;
    setSelectedTileId: (id: string | null) => void;
    setSelectedBlockId: (id: string | null) => void;
    currentFlagWidth: number;
    currentFlagHeight: number;
    currentFlagImageUrl: string;
    currentFlagStyle: FlagStyle;
    setFlagWidth: (width: number) => void;
    setFlagHeight: (height: number) => void;
    setFlagImageUrl: (url: string) => void;
    setFlagStyle: (style: FlagStyle) => void;
    currentFireIntensity: number;
    currentFireWidth: number;
    currentFireHeight: number;
    currentFireColor: string;
    setFireIntensity: (intensity: number) => void;
    setFireWidth: (width: number) => void;
    setFireHeight: (height: number) => void;
    setFireColor: (color: string) => void;
    currentObjectRotation: number;
    setObjectRotation: (rotation: number) => void;
    currentObjectPrimaryColor: string;
    currentObjectSecondaryColor: string;
    currentTreeKind: BuildingTreeKind;
    setObjectPrimaryColor: (color: string) => void;
    setObjectSecondaryColor: (color: string) => void;
    setTreeKind: (kind: BuildingTreeKind) => void;
    currentBillboardText: string;
    currentBillboardImageUrl: string;
    currentBillboardColor: string;
    currentBillboardWidth: number;
    currentBillboardHeight: number;
    currentBillboardScale: number;
    currentBillboardOffsetY: number;
    currentBillboardElevation: number;
    currentBillboardIntensity: number;
    setBillboardText: (text: string) => void;
    setBillboardImageUrl: (url: string) => void;
    setBillboardColor: (color: string) => void;
    setBillboardWidth: (width: number) => void;
    setBillboardHeight: (height: number) => void;
    setBillboardScale: (scale: number) => void;
    setBillboardOffsetY: (offsetY: number) => void;
    setBillboardElevation: (elevation: number) => void;
    setBillboardIntensity: (intensity: number) => void;
    addObject: (obj: PlacedObject) => void;
    removeObject: (id: string) => void;
    updateObject: (id: string, updates: Partial<PlacedObject>) => void;
    showSnow: boolean;
    setShowSnow: (show: boolean) => void;
    showFog: boolean;
    setShowFog: (show: boolean) => void;
    fogColor: string;
    setFogColor: (color: string) => void;
    weatherEffect: BuildingWeatherEffect;
    setWeatherEffect: (effect: BuildingWeatherEffect) => void;
    climate: BuildingClimate;
    setClimate: (climate: BuildingClimate) => void;
    worldSurface: BuildingWorldSurface;
    setWorldSurface: (surface: BuildingWorldSurface) => void;
    checkTilePosition: (position: Position3D) => boolean;
    checkBlockPosition: (block: Pick<BuildingBlockConfig, 'position' | 'size' | 'cell'>) => boolean;
    checkWallPosition: (position: Position3D, rotation: number) => boolean;
    /**
     * Returns the Y position (m) at which a new tile placed at `position` would
     * rest on top of each existing tile that overlaps the XZ footprint. Returns
     * 0 when nothing is below.
     */
    getSupportHeightAt: (position: Position3D) => number;
    addMesh: (mesh: MeshConfig) => void;
    updateMesh: (id: string, updates: Partial<MeshConfig>) => void;
    removeMesh: (id: string) => void;
    addWallCategory: (category: WallCategory) => void;
    updateWallCategory: (id: string, updates: Partial<WallCategory>) => void;
    removeWallCategory: (id: string) => void;
    setSelectedWallCategory: (id: string) => void;
    addTileCategory: (category: TileCategory) => void;
    updateTileCategory: (id: string, updates: Partial<TileCategory>) => void;
    removeTileCategory: (id: string) => void;
    setSelectedTileCategory: (id: string) => void;
    addWallGroup: (group: WallGroupConfig) => void;
    updateWallGroup: (id: string, updates: Partial<WallGroupConfig>) => void;
    removeWallGroup: (id: string) => void;
    addWall: (groupId: string, wall: WallConfig) => void;
    updateWall: (groupId: string, wallId: string, updates: Partial<WallConfig>) => void;
    moveWallToGroup: (wallId: string, targetGroupId: string) => void;
    removeWall: (groupId: string, wallId: string) => void;
    addTileGroup: (group: TileGroupConfig) => void;
    updateTileGroup: (id: string, updates: Partial<TileGroupConfig>) => void;
    removeTileGroup: (id: string) => void;
    addTile: (groupId: string, tile: TileConfig) => void;
    updateTile: (groupId: string, tileId: string, updates: Partial<TileConfig>) => void;
    removeTile: (groupId: string, tileId: string) => void;
    addBlock: (block: BuildingBlockConfig) => void;
    updateBlock: (blockId: string, updates: Partial<BuildingBlockConfig>) => void;
    removeBlock: (blockId: string) => void;
    setEditMode: (mode: BuildingSystemState['editMode']) => void;
    setShowGrid: (show: boolean) => void;
    setGridSize: (size: number) => void;
    setSnapToGrid: (snap: boolean) => void;
    snapPosition: (position: Position3D) => Position3D;
    isInEditMode: () => boolean;
    serialize: () => BuildingSerializedState;
    hydrate: (data: Partial<BuildingSerializedState> | null | undefined) => void;
    prepareHydrate: (data: Partial<BuildingSerializedState> | null | undefined) => () => void;
}

declare function createBuildingStore(): zustand.UseBoundStore<Omit<zustand.StoreApi<BuildingStore>, "setState"> & {
    setState(nextStateOrUpdater: BuildingStore | Partial<BuildingStore> | ((state: {
        meshes: Map<string, {
            id: string;
            assetId?: string;
            color?: string;
            material?: 'STANDARD' | 'GLASS' | 'METAL';
            textureUrl?: string;
            mapTextureUrl?: string;
            normalTextureUrl?: string;
            materialParams?: {
                color?: string;
                mapTextureUrl?: string;
                normalTextureUrl?: string;
                roughness?: number;
                metalness?: number;
                opacity?: number;
                transparent?: boolean;
            };
            roughness?: number;
            metalness?: number;
            opacity?: number;
            transparent?: boolean;
            grass?: {
                density?: number;
                height?: number;
                profile?: GrassProfile;
                color?: string;
            };
            scatter?: {
                models: string[];
                density: number;
                near?: TileObjectType;
                margin?: number;
                within?: number;
                clump?: number;
                scale?: [number, number];
                seed?: number;
            }[];
        }>;
        wallGroups: Map<string, {
            id: string;
            name: string;
            frontMeshId?: string;
            backMeshId?: string;
            sideMeshId?: string;
            defaultWallKind?: BuildingWallKind;
            walls: {
                id: string;
                position: {
                    x: number;
                    y: number;
                    z: number;
                };
                rotation: {
                    x: number;
                    y: number;
                    z: number;
                };
                wallGroupId: string;
                materialId?: string;
                edge?: {
                    x: number;
                    z: number;
                    level: number;
                    side: EdgeSide;
                };
                wallKind?: BuildingWallKind;
                flipSides?: boolean;
            }[];
        }>;
        tileGroups: Map<string, {
            id: string;
            name: string;
            floorMeshId: string;
            tiles: {
                id: string;
                position: {
                    x: number;
                    y: number;
                    z: number;
                };
                tileGroupId: string;
                materialId?: string;
                cell?: {
                    x: number;
                    z: number;
                    level: number;
                };
                footprint?: {
                    x: number;
                    z: number;
                    level: number;
                }[];
                size?: number;
                rotation?: number;
                shape?: TileShapeType;
                objectType?: TileObjectType;
                objectConfig?: {
                    grassDensity?: number;
                    terrainColor?: string;
                    terrainAccentColor?: string;
                    farm?: {
                        crop?: FarmCrop;
                        soil?: FarmSoil;
                        stage?: FarmStage;
                        rows?: FarmRows;
                        edge?: FarmEdge;
                    };
                };
            }[];
        }>;
        blocks: {
            id: string;
            position: {
                x: number;
                y: number;
                z: number;
            };
            cell?: {
                x: number;
                z: number;
                level: number;
            };
            size?: {
                x?: number;
                y?: number;
                z?: number;
            };
            materialId?: string;
            tags?: string[];
        }[];
        wallCategories: Map<string, {
            id: string;
            name: string;
            description?: string;
            wallGroupIds: string[];
        }>;
        tileCategories: Map<string, {
            id: string;
            name: string;
            description?: string;
            tileGroupIds: string[];
        }>;
        objects: {
            id: string;
            type: PlacedObjectType;
            position: {
                x: number;
                y: number;
                z: number;
            };
            rotation?: number;
            config?: {
                size?: number;
                primaryColor?: string;
                secondaryColor?: string;
                treeKind?: BuildingTreeKind;
                flagTexture?: string;
                flagWidth?: number;
                flagHeight?: number;
                flagStyle?: FlagStyle;
                fireIntensity?: number;
                fireWidth?: number;
                fireHeight?: number;
                fireColor?: string;
                billboardText?: string;
                billboardImageUrl?: string;
                billboardColor?: string;
                billboardWidth?: number;
                billboardHeight?: number;
                billboardScale?: number;
                billboardOffsetY?: number;
                billboardElevation?: number;
                billboardIntensity?: number;
                modelId?: string;
                modelLabel?: string;
                modelUrl?: string;
                modelScale?: number;
                modelColor?: string;
                modelFallbackKind?: BuildingModelFallbackKind;
            };
        }[];
        selectedWallGroupId?: string;
        selectedTileGroupId?: string;
        selectedWallCategoryId?: string;
        selectedTileCategoryId?: string;
        editMode: 'none' | 'wall' | 'world' | 'tile' | 'block' | 'npc' | 'object';
        showGrid: boolean;
        gridSize: number;
        snapToGrid: boolean;
        initialized: boolean;
        initializeDefaults: () => void;
        spatialIndex: {
            tileIndex: Map<number, Set<string>>;
            tileCells: Map<string, number[]>;
            tileMeta: Map<string, {
                x: number;
                z: number;
                y: number;
                halfSize: number;
            }>;
            wallIndex: Map<number, Set<string>>;
            wallCells: Map<string, number[]>;
            wallMeta: Map<string, {
                x: number;
                z: number;
                rotY: number;
            }>;
            placementColumns: Map<number, Set<string>>;
            placementCells: Map<string, {
                x: number;
                z: number;
                level: number;
            }[]>;
            replaceTiles: (previous: readonly {
                id: string;
            }[], next: readonly TileConfig[]) => void;
            indexTile: (tile: TileConfig) => void;
            unindexTile: (id: string) => void;
            replaceWalls: (previous: readonly {
                id: string;
            }[], next: readonly Pick<WallConfig, 'id' | 'position' | 'rotation'>[]) => void;
            indexWall: (wall: Pick<WallConfig, 'id' | 'position' | 'rotation'>) => void;
            unindexWall: (id: string) => void;
            occupy: (id: string, cells: readonly CellCoord[]) => void;
            vacate: (id: string) => void;
            isOccupied: (cells: readonly CellCoord[], ignoreId: string) => boolean;
        };
        hoverPosition: Position3D | null;
        setHoverPosition: (position: Position3D | null) => void;
        buildingTool: BuildingTool;
        setBuildingTool: (tool: BuildingTool) => void;
        applyToolTo: (id: string) => void;
        currentTileMultiplier: number;
        setTileMultiplier: (multiplier: number) => void;
        currentTileHeight: number;
        setTileHeight: (height: number) => void;
        currentTileShape: TileShapeType;
        setTileShape: (shape: TileShapeType) => void;
        currentTileRotation: number;
        setTileRotation: (rotation: number) => void;
        currentTileMaterialId: string | null;
        setCurrentTileMaterialId: (materialId: string | null) => void;
        currentCustomTileName: string;
        currentCustomTileColor: string;
        currentCustomTileTextureUrl: string;
        setCustomTileDraft: (draft: Partial<{
            name: string;
            color: string;
            textureUrl: string;
        }>) => void;
        applyTilePreset: (presetId: string) => void;
        applyCustomTile: () => void;
        currentWallRotation: number;
        setWallRotation: (rotation: number) => void;
        currentWallMaterialId: string | null;
        setCurrentWallMaterialId: (materialId: string | null) => void;
        currentWallKind: BuildingWallKind;
        setWallKind: (kind: BuildingWallKind) => void;
        applyWallPreset: (presetId: string) => void;
        selectedTileObjectType: TileObjectType;
        setSelectedTileObjectType: (type: TileObjectType) => void;
        currentTerrainColor: string;
        currentTerrainAccentColor: string;
        setTerrainColors: (color: string, accentColor?: string) => void;
        currentFarm: {
            crop?: FarmCrop;
            soil?: FarmSoil;
            stage?: FarmStage;
            rows?: FarmRows;
            edge?: FarmEdge;
        };
        setCurrentFarm: (farm: FarmPlotConfig) => void;
        selectedPlacedObjectType: PlacedObjectType | 'none';
        setSelectedPlacedObjectType: (type: PlacedObjectType | 'none') => void;
        selectedModelObjectId: string;
        setSelectedModelObjectId: (id: string) => void;
        currentModelUrl: string;
        setModelUrl: (url: string) => void;
        currentModelScale: number;
        setModelScale: (scale: number) => void;
        currentModelColor: string;
        setModelColor: (color: string) => void;
        selectedWallId: string | null;
        selectedTileId: string | null;
        selectedBlockId: string | null;
        setSelectedWallId: (id: string | null) => void;
        setSelectedTileId: (id: string | null) => void;
        setSelectedBlockId: (id: string | null) => void;
        currentFlagWidth: number;
        currentFlagHeight: number;
        currentFlagImageUrl: string;
        currentFlagStyle: FlagStyle;
        setFlagWidth: (width: number) => void;
        setFlagHeight: (height: number) => void;
        setFlagImageUrl: (url: string) => void;
        setFlagStyle: (style: FlagStyle) => void;
        currentFireIntensity: number;
        currentFireWidth: number;
        currentFireHeight: number;
        currentFireColor: string;
        setFireIntensity: (intensity: number) => void;
        setFireWidth: (width: number) => void;
        setFireHeight: (height: number) => void;
        setFireColor: (color: string) => void;
        currentObjectRotation: number;
        setObjectRotation: (rotation: number) => void;
        currentObjectPrimaryColor: string;
        currentObjectSecondaryColor: string;
        currentTreeKind: BuildingTreeKind;
        setObjectPrimaryColor: (color: string) => void;
        setObjectSecondaryColor: (color: string) => void;
        setTreeKind: (kind: BuildingTreeKind) => void;
        currentBillboardText: string;
        currentBillboardImageUrl: string;
        currentBillboardColor: string;
        currentBillboardWidth: number;
        currentBillboardHeight: number;
        currentBillboardScale: number;
        currentBillboardOffsetY: number;
        currentBillboardElevation: number;
        currentBillboardIntensity: number;
        setBillboardText: (text: string) => void;
        setBillboardImageUrl: (url: string) => void;
        setBillboardColor: (color: string) => void;
        setBillboardWidth: (width: number) => void;
        setBillboardHeight: (height: number) => void;
        setBillboardScale: (scale: number) => void;
        setBillboardOffsetY: (offsetY: number) => void;
        setBillboardElevation: (elevation: number) => void;
        setBillboardIntensity: (intensity: number) => void;
        addObject: (obj: PlacedObject) => void;
        removeObject: (id: string) => void;
        updateObject: (id: string, updates: Partial<PlacedObject>) => void;
        showSnow: boolean;
        setShowSnow: (show: boolean) => void;
        showFog: boolean;
        setShowFog: (show: boolean) => void;
        fogColor: string;
        setFogColor: (color: string) => void;
        weatherEffect: BuildingWeatherEffect;
        setWeatherEffect: (effect: BuildingWeatherEffect) => void;
        climate: BuildingClimate;
        setClimate: (climate: BuildingClimate) => void;
        worldSurface: BuildingWorldSurface;
        setWorldSurface: (surface: BuildingWorldSurface) => void;
        checkTilePosition: (position: Position3D) => boolean;
        checkBlockPosition: (block: Pick<BuildingBlockConfig, 'position' | 'size' | 'cell'>) => boolean;
        checkWallPosition: (position: Position3D, rotation: number) => boolean;
        getSupportHeightAt: (position: Position3D) => number;
        addMesh: (mesh: MeshConfig) => void;
        updateMesh: (id: string, updates: Partial<MeshConfig>) => void;
        removeMesh: (id: string) => void;
        addWallCategory: (category: WallCategory) => void;
        updateWallCategory: (id: string, updates: Partial<WallCategory>) => void;
        removeWallCategory: (id: string) => void;
        setSelectedWallCategory: (id: string) => void;
        addTileCategory: (category: TileCategory) => void;
        updateTileCategory: (id: string, updates: Partial<TileCategory>) => void;
        removeTileCategory: (id: string) => void;
        setSelectedTileCategory: (id: string) => void;
        addWallGroup: (group: WallGroupConfig) => void;
        updateWallGroup: (id: string, updates: Partial<WallGroupConfig>) => void;
        removeWallGroup: (id: string) => void;
        addWall: (groupId: string, wall: WallConfig) => void;
        updateWall: (groupId: string, wallId: string, updates: Partial<WallConfig>) => void;
        moveWallToGroup: (wallId: string, targetGroupId: string) => void;
        removeWall: (groupId: string, wallId: string) => void;
        addTileGroup: (group: TileGroupConfig) => void;
        updateTileGroup: (id: string, updates: Partial<TileGroupConfig>) => void;
        removeTileGroup: (id: string) => void;
        addTile: (groupId: string, tile: TileConfig) => void;
        updateTile: (groupId: string, tileId: string, updates: Partial<TileConfig>) => void;
        removeTile: (groupId: string, tileId: string) => void;
        addBlock: (block: BuildingBlockConfig) => void;
        updateBlock: (blockId: string, updates: Partial<BuildingBlockConfig>) => void;
        removeBlock: (blockId: string) => void;
        setEditMode: (mode: BuildingSystemState['editMode']) => void;
        setShowGrid: (show: boolean) => void;
        setGridSize: (size: number) => void;
        setSnapToGrid: (snap: boolean) => void;
        snapPosition: (position: Position3D) => Position3D;
        isInEditMode: () => boolean;
        serialize: () => BuildingSerializedState;
        hydrate: (data: Partial<BuildingSerializedState> | null | undefined) => void;
        prepareHydrate: (data: Partial<BuildingSerializedState> | null | undefined) => () => void;
    }) => void), shouldReplace?: false): void;
    setState(nextStateOrUpdater: BuildingStore | ((state: {
        meshes: Map<string, {
            id: string;
            assetId?: string;
            color?: string;
            material?: 'STANDARD' | 'GLASS' | 'METAL';
            textureUrl?: string;
            mapTextureUrl?: string;
            normalTextureUrl?: string;
            materialParams?: {
                color?: string;
                mapTextureUrl?: string;
                normalTextureUrl?: string;
                roughness?: number;
                metalness?: number;
                opacity?: number;
                transparent?: boolean;
            };
            roughness?: number;
            metalness?: number;
            opacity?: number;
            transparent?: boolean;
            grass?: {
                density?: number;
                height?: number;
                profile?: GrassProfile;
                color?: string;
            };
            scatter?: {
                models: string[];
                density: number;
                near?: TileObjectType;
                margin?: number;
                within?: number;
                clump?: number;
                scale?: [number, number];
                seed?: number;
            }[];
        }>;
        wallGroups: Map<string, {
            id: string;
            name: string;
            frontMeshId?: string;
            backMeshId?: string;
            sideMeshId?: string;
            defaultWallKind?: BuildingWallKind;
            walls: {
                id: string;
                position: {
                    x: number;
                    y: number;
                    z: number;
                };
                rotation: {
                    x: number;
                    y: number;
                    z: number;
                };
                wallGroupId: string;
                materialId?: string;
                edge?: {
                    x: number;
                    z: number;
                    level: number;
                    side: EdgeSide;
                };
                wallKind?: BuildingWallKind;
                flipSides?: boolean;
            }[];
        }>;
        tileGroups: Map<string, {
            id: string;
            name: string;
            floorMeshId: string;
            tiles: {
                id: string;
                position: {
                    x: number;
                    y: number;
                    z: number;
                };
                tileGroupId: string;
                materialId?: string;
                cell?: {
                    x: number;
                    z: number;
                    level: number;
                };
                footprint?: {
                    x: number;
                    z: number;
                    level: number;
                }[];
                size?: number;
                rotation?: number;
                shape?: TileShapeType;
                objectType?: TileObjectType;
                objectConfig?: {
                    grassDensity?: number;
                    terrainColor?: string;
                    terrainAccentColor?: string;
                    farm?: {
                        crop?: FarmCrop;
                        soil?: FarmSoil;
                        stage?: FarmStage;
                        rows?: FarmRows;
                        edge?: FarmEdge;
                    };
                };
            }[];
        }>;
        blocks: {
            id: string;
            position: {
                x: number;
                y: number;
                z: number;
            };
            cell?: {
                x: number;
                z: number;
                level: number;
            };
            size?: {
                x?: number;
                y?: number;
                z?: number;
            };
            materialId?: string;
            tags?: string[];
        }[];
        wallCategories: Map<string, {
            id: string;
            name: string;
            description?: string;
            wallGroupIds: string[];
        }>;
        tileCategories: Map<string, {
            id: string;
            name: string;
            description?: string;
            tileGroupIds: string[];
        }>;
        objects: {
            id: string;
            type: PlacedObjectType;
            position: {
                x: number;
                y: number;
                z: number;
            };
            rotation?: number;
            config?: {
                size?: number;
                primaryColor?: string;
                secondaryColor?: string;
                treeKind?: BuildingTreeKind;
                flagTexture?: string;
                flagWidth?: number;
                flagHeight?: number;
                flagStyle?: FlagStyle;
                fireIntensity?: number;
                fireWidth?: number;
                fireHeight?: number;
                fireColor?: string;
                billboardText?: string;
                billboardImageUrl?: string;
                billboardColor?: string;
                billboardWidth?: number;
                billboardHeight?: number;
                billboardScale?: number;
                billboardOffsetY?: number;
                billboardElevation?: number;
                billboardIntensity?: number;
                modelId?: string;
                modelLabel?: string;
                modelUrl?: string;
                modelScale?: number;
                modelColor?: string;
                modelFallbackKind?: BuildingModelFallbackKind;
            };
        }[];
        selectedWallGroupId?: string;
        selectedTileGroupId?: string;
        selectedWallCategoryId?: string;
        selectedTileCategoryId?: string;
        editMode: 'none' | 'wall' | 'world' | 'tile' | 'block' | 'npc' | 'object';
        showGrid: boolean;
        gridSize: number;
        snapToGrid: boolean;
        initialized: boolean;
        initializeDefaults: () => void;
        spatialIndex: {
            tileIndex: Map<number, Set<string>>;
            tileCells: Map<string, number[]>;
            tileMeta: Map<string, {
                x: number;
                z: number;
                y: number;
                halfSize: number;
            }>;
            wallIndex: Map<number, Set<string>>;
            wallCells: Map<string, number[]>;
            wallMeta: Map<string, {
                x: number;
                z: number;
                rotY: number;
            }>;
            placementColumns: Map<number, Set<string>>;
            placementCells: Map<string, {
                x: number;
                z: number;
                level: number;
            }[]>;
            replaceTiles: (previous: readonly {
                id: string;
            }[], next: readonly TileConfig[]) => void;
            indexTile: (tile: TileConfig) => void;
            unindexTile: (id: string) => void;
            replaceWalls: (previous: readonly {
                id: string;
            }[], next: readonly Pick<WallConfig, 'id' | 'position' | 'rotation'>[]) => void;
            indexWall: (wall: Pick<WallConfig, 'id' | 'position' | 'rotation'>) => void;
            unindexWall: (id: string) => void;
            occupy: (id: string, cells: readonly CellCoord[]) => void;
            vacate: (id: string) => void;
            isOccupied: (cells: readonly CellCoord[], ignoreId: string) => boolean;
        };
        hoverPosition: Position3D | null;
        setHoverPosition: (position: Position3D | null) => void;
        buildingTool: BuildingTool;
        setBuildingTool: (tool: BuildingTool) => void;
        applyToolTo: (id: string) => void;
        currentTileMultiplier: number;
        setTileMultiplier: (multiplier: number) => void;
        currentTileHeight: number;
        setTileHeight: (height: number) => void;
        currentTileShape: TileShapeType;
        setTileShape: (shape: TileShapeType) => void;
        currentTileRotation: number;
        setTileRotation: (rotation: number) => void;
        currentTileMaterialId: string | null;
        setCurrentTileMaterialId: (materialId: string | null) => void;
        currentCustomTileName: string;
        currentCustomTileColor: string;
        currentCustomTileTextureUrl: string;
        setCustomTileDraft: (draft: Partial<{
            name: string;
            color: string;
            textureUrl: string;
        }>) => void;
        applyTilePreset: (presetId: string) => void;
        applyCustomTile: () => void;
        currentWallRotation: number;
        setWallRotation: (rotation: number) => void;
        currentWallMaterialId: string | null;
        setCurrentWallMaterialId: (materialId: string | null) => void;
        currentWallKind: BuildingWallKind;
        setWallKind: (kind: BuildingWallKind) => void;
        applyWallPreset: (presetId: string) => void;
        selectedTileObjectType: TileObjectType;
        setSelectedTileObjectType: (type: TileObjectType) => void;
        currentTerrainColor: string;
        currentTerrainAccentColor: string;
        setTerrainColors: (color: string, accentColor?: string) => void;
        currentFarm: {
            crop?: FarmCrop;
            soil?: FarmSoil;
            stage?: FarmStage;
            rows?: FarmRows;
            edge?: FarmEdge;
        };
        setCurrentFarm: (farm: FarmPlotConfig) => void;
        selectedPlacedObjectType: PlacedObjectType | 'none';
        setSelectedPlacedObjectType: (type: PlacedObjectType | 'none') => void;
        selectedModelObjectId: string;
        setSelectedModelObjectId: (id: string) => void;
        currentModelUrl: string;
        setModelUrl: (url: string) => void;
        currentModelScale: number;
        setModelScale: (scale: number) => void;
        currentModelColor: string;
        setModelColor: (color: string) => void;
        selectedWallId: string | null;
        selectedTileId: string | null;
        selectedBlockId: string | null;
        setSelectedWallId: (id: string | null) => void;
        setSelectedTileId: (id: string | null) => void;
        setSelectedBlockId: (id: string | null) => void;
        currentFlagWidth: number;
        currentFlagHeight: number;
        currentFlagImageUrl: string;
        currentFlagStyle: FlagStyle;
        setFlagWidth: (width: number) => void;
        setFlagHeight: (height: number) => void;
        setFlagImageUrl: (url: string) => void;
        setFlagStyle: (style: FlagStyle) => void;
        currentFireIntensity: number;
        currentFireWidth: number;
        currentFireHeight: number;
        currentFireColor: string;
        setFireIntensity: (intensity: number) => void;
        setFireWidth: (width: number) => void;
        setFireHeight: (height: number) => void;
        setFireColor: (color: string) => void;
        currentObjectRotation: number;
        setObjectRotation: (rotation: number) => void;
        currentObjectPrimaryColor: string;
        currentObjectSecondaryColor: string;
        currentTreeKind: BuildingTreeKind;
        setObjectPrimaryColor: (color: string) => void;
        setObjectSecondaryColor: (color: string) => void;
        setTreeKind: (kind: BuildingTreeKind) => void;
        currentBillboardText: string;
        currentBillboardImageUrl: string;
        currentBillboardColor: string;
        currentBillboardWidth: number;
        currentBillboardHeight: number;
        currentBillboardScale: number;
        currentBillboardOffsetY: number;
        currentBillboardElevation: number;
        currentBillboardIntensity: number;
        setBillboardText: (text: string) => void;
        setBillboardImageUrl: (url: string) => void;
        setBillboardColor: (color: string) => void;
        setBillboardWidth: (width: number) => void;
        setBillboardHeight: (height: number) => void;
        setBillboardScale: (scale: number) => void;
        setBillboardOffsetY: (offsetY: number) => void;
        setBillboardElevation: (elevation: number) => void;
        setBillboardIntensity: (intensity: number) => void;
        addObject: (obj: PlacedObject) => void;
        removeObject: (id: string) => void;
        updateObject: (id: string, updates: Partial<PlacedObject>) => void;
        showSnow: boolean;
        setShowSnow: (show: boolean) => void;
        showFog: boolean;
        setShowFog: (show: boolean) => void;
        fogColor: string;
        setFogColor: (color: string) => void;
        weatherEffect: BuildingWeatherEffect;
        setWeatherEffect: (effect: BuildingWeatherEffect) => void;
        climate: BuildingClimate;
        setClimate: (climate: BuildingClimate) => void;
        worldSurface: BuildingWorldSurface;
        setWorldSurface: (surface: BuildingWorldSurface) => void;
        checkTilePosition: (position: Position3D) => boolean;
        checkBlockPosition: (block: Pick<BuildingBlockConfig, 'position' | 'size' | 'cell'>) => boolean;
        checkWallPosition: (position: Position3D, rotation: number) => boolean;
        getSupportHeightAt: (position: Position3D) => number;
        addMesh: (mesh: MeshConfig) => void;
        updateMesh: (id: string, updates: Partial<MeshConfig>) => void;
        removeMesh: (id: string) => void;
        addWallCategory: (category: WallCategory) => void;
        updateWallCategory: (id: string, updates: Partial<WallCategory>) => void;
        removeWallCategory: (id: string) => void;
        setSelectedWallCategory: (id: string) => void;
        addTileCategory: (category: TileCategory) => void;
        updateTileCategory: (id: string, updates: Partial<TileCategory>) => void;
        removeTileCategory: (id: string) => void;
        setSelectedTileCategory: (id: string) => void;
        addWallGroup: (group: WallGroupConfig) => void;
        updateWallGroup: (id: string, updates: Partial<WallGroupConfig>) => void;
        removeWallGroup: (id: string) => void;
        addWall: (groupId: string, wall: WallConfig) => void;
        updateWall: (groupId: string, wallId: string, updates: Partial<WallConfig>) => void;
        moveWallToGroup: (wallId: string, targetGroupId: string) => void;
        removeWall: (groupId: string, wallId: string) => void;
        addTileGroup: (group: TileGroupConfig) => void;
        updateTileGroup: (id: string, updates: Partial<TileGroupConfig>) => void;
        removeTileGroup: (id: string) => void;
        addTile: (groupId: string, tile: TileConfig) => void;
        updateTile: (groupId: string, tileId: string, updates: Partial<TileConfig>) => void;
        removeTile: (groupId: string, tileId: string) => void;
        addBlock: (block: BuildingBlockConfig) => void;
        updateBlock: (blockId: string, updates: Partial<BuildingBlockConfig>) => void;
        removeBlock: (blockId: string) => void;
        setEditMode: (mode: BuildingSystemState['editMode']) => void;
        setShowGrid: (show: boolean) => void;
        setGridSize: (size: number) => void;
        setSnapToGrid: (snap: boolean) => void;
        snapPosition: (position: Position3D) => Position3D;
        isInEditMode: () => boolean;
        serialize: () => BuildingSerializedState;
        hydrate: (data: Partial<BuildingSerializedState> | null | undefined) => void;
        prepareHydrate: (data: Partial<BuildingSerializedState> | null | undefined) => () => void;
    }) => void), shouldReplace: true): void;
}>;
type BuildingStoreApi = ReturnType<typeof createBuildingStore>;
/** React uses the nearest runtime; static methods retain the legacy default. */
declare const useBuildingStore: zustand.UseBoundStore<Omit<zustand.StoreApi<BuildingStore>, "setState"> & {
    setState(nextStateOrUpdater: BuildingStore | Partial<BuildingStore> | ((state: {
        meshes: Map<string, {
            id: string;
            assetId?: string;
            color?: string;
            material?: 'STANDARD' | 'GLASS' | 'METAL';
            textureUrl?: string;
            mapTextureUrl?: string;
            normalTextureUrl?: string;
            materialParams?: {
                color?: string;
                mapTextureUrl?: string;
                normalTextureUrl?: string;
                roughness?: number;
                metalness?: number;
                opacity?: number;
                transparent?: boolean;
            };
            roughness?: number;
            metalness?: number;
            opacity?: number;
            transparent?: boolean;
            grass?: {
                density?: number;
                height?: number;
                profile?: GrassProfile;
                color?: string;
            };
            scatter?: {
                models: string[];
                density: number;
                near?: TileObjectType;
                margin?: number;
                within?: number;
                clump?: number;
                scale?: [number, number];
                seed?: number;
            }[];
        }>;
        wallGroups: Map<string, {
            id: string;
            name: string;
            frontMeshId?: string;
            backMeshId?: string;
            sideMeshId?: string;
            defaultWallKind?: BuildingWallKind;
            walls: {
                id: string;
                position: {
                    x: number;
                    y: number;
                    z: number;
                };
                rotation: {
                    x: number;
                    y: number;
                    z: number;
                };
                wallGroupId: string;
                materialId?: string;
                edge?: {
                    x: number;
                    z: number;
                    level: number;
                    side: EdgeSide;
                };
                wallKind?: BuildingWallKind;
                flipSides?: boolean;
            }[];
        }>;
        tileGroups: Map<string, {
            id: string;
            name: string;
            floorMeshId: string;
            tiles: {
                id: string;
                position: {
                    x: number;
                    y: number;
                    z: number;
                };
                tileGroupId: string;
                materialId?: string;
                cell?: {
                    x: number;
                    z: number;
                    level: number;
                };
                footprint?: {
                    x: number;
                    z: number;
                    level: number;
                }[];
                size?: number;
                rotation?: number;
                shape?: TileShapeType;
                objectType?: TileObjectType;
                objectConfig?: {
                    grassDensity?: number;
                    terrainColor?: string;
                    terrainAccentColor?: string;
                    farm?: {
                        crop?: FarmCrop;
                        soil?: FarmSoil;
                        stage?: FarmStage;
                        rows?: FarmRows;
                        edge?: FarmEdge;
                    };
                };
            }[];
        }>;
        blocks: {
            id: string;
            position: {
                x: number;
                y: number;
                z: number;
            };
            cell?: {
                x: number;
                z: number;
                level: number;
            };
            size?: {
                x?: number;
                y?: number;
                z?: number;
            };
            materialId?: string;
            tags?: string[];
        }[];
        wallCategories: Map<string, {
            id: string;
            name: string;
            description?: string;
            wallGroupIds: string[];
        }>;
        tileCategories: Map<string, {
            id: string;
            name: string;
            description?: string;
            tileGroupIds: string[];
        }>;
        objects: {
            id: string;
            type: PlacedObjectType;
            position: {
                x: number;
                y: number;
                z: number;
            };
            rotation?: number;
            config?: {
                size?: number;
                primaryColor?: string;
                secondaryColor?: string;
                treeKind?: BuildingTreeKind;
                flagTexture?: string;
                flagWidth?: number;
                flagHeight?: number;
                flagStyle?: FlagStyle;
                fireIntensity?: number;
                fireWidth?: number;
                fireHeight?: number;
                fireColor?: string;
                billboardText?: string;
                billboardImageUrl?: string;
                billboardColor?: string;
                billboardWidth?: number;
                billboardHeight?: number;
                billboardScale?: number;
                billboardOffsetY?: number;
                billboardElevation?: number;
                billboardIntensity?: number;
                modelId?: string;
                modelLabel?: string;
                modelUrl?: string;
                modelScale?: number;
                modelColor?: string;
                modelFallbackKind?: BuildingModelFallbackKind;
            };
        }[];
        selectedWallGroupId?: string;
        selectedTileGroupId?: string;
        selectedWallCategoryId?: string;
        selectedTileCategoryId?: string;
        editMode: 'none' | 'wall' | 'world' | 'tile' | 'block' | 'npc' | 'object';
        showGrid: boolean;
        gridSize: number;
        snapToGrid: boolean;
        initialized: boolean;
        initializeDefaults: () => void;
        spatialIndex: {
            tileIndex: Map<number, Set<string>>;
            tileCells: Map<string, number[]>;
            tileMeta: Map<string, {
                x: number;
                z: number;
                y: number;
                halfSize: number;
            }>;
            wallIndex: Map<number, Set<string>>;
            wallCells: Map<string, number[]>;
            wallMeta: Map<string, {
                x: number;
                z: number;
                rotY: number;
            }>;
            placementColumns: Map<number, Set<string>>;
            placementCells: Map<string, {
                x: number;
                z: number;
                level: number;
            }[]>;
            replaceTiles: (previous: readonly {
                id: string;
            }[], next: readonly TileConfig[]) => void;
            indexTile: (tile: TileConfig) => void;
            unindexTile: (id: string) => void;
            replaceWalls: (previous: readonly {
                id: string;
            }[], next: readonly Pick<WallConfig, 'id' | 'position' | 'rotation'>[]) => void;
            indexWall: (wall: Pick<WallConfig, 'id' | 'position' | 'rotation'>) => void;
            unindexWall: (id: string) => void;
            occupy: (id: string, cells: readonly CellCoord[]) => void;
            vacate: (id: string) => void;
            isOccupied: (cells: readonly CellCoord[], ignoreId: string) => boolean;
        };
        hoverPosition: Position3D | null;
        setHoverPosition: (position: Position3D | null) => void;
        buildingTool: BuildingTool;
        setBuildingTool: (tool: BuildingTool) => void;
        applyToolTo: (id: string) => void;
        currentTileMultiplier: number;
        setTileMultiplier: (multiplier: number) => void;
        currentTileHeight: number;
        setTileHeight: (height: number) => void;
        currentTileShape: TileShapeType;
        setTileShape: (shape: TileShapeType) => void;
        currentTileRotation: number;
        setTileRotation: (rotation: number) => void;
        currentTileMaterialId: string | null;
        setCurrentTileMaterialId: (materialId: string | null) => void;
        currentCustomTileName: string;
        currentCustomTileColor: string;
        currentCustomTileTextureUrl: string;
        setCustomTileDraft: (draft: Partial<{
            name: string;
            color: string;
            textureUrl: string;
        }>) => void;
        applyTilePreset: (presetId: string) => void;
        applyCustomTile: () => void;
        currentWallRotation: number;
        setWallRotation: (rotation: number) => void;
        currentWallMaterialId: string | null;
        setCurrentWallMaterialId: (materialId: string | null) => void;
        currentWallKind: BuildingWallKind;
        setWallKind: (kind: BuildingWallKind) => void;
        applyWallPreset: (presetId: string) => void;
        selectedTileObjectType: TileObjectType;
        setSelectedTileObjectType: (type: TileObjectType) => void;
        currentTerrainColor: string;
        currentTerrainAccentColor: string;
        setTerrainColors: (color: string, accentColor?: string) => void;
        currentFarm: {
            crop?: FarmCrop;
            soil?: FarmSoil;
            stage?: FarmStage;
            rows?: FarmRows;
            edge?: FarmEdge;
        };
        setCurrentFarm: (farm: FarmPlotConfig) => void;
        selectedPlacedObjectType: PlacedObjectType | 'none';
        setSelectedPlacedObjectType: (type: PlacedObjectType | 'none') => void;
        selectedModelObjectId: string;
        setSelectedModelObjectId: (id: string) => void;
        currentModelUrl: string;
        setModelUrl: (url: string) => void;
        currentModelScale: number;
        setModelScale: (scale: number) => void;
        currentModelColor: string;
        setModelColor: (color: string) => void;
        selectedWallId: string | null;
        selectedTileId: string | null;
        selectedBlockId: string | null;
        setSelectedWallId: (id: string | null) => void;
        setSelectedTileId: (id: string | null) => void;
        setSelectedBlockId: (id: string | null) => void;
        currentFlagWidth: number;
        currentFlagHeight: number;
        currentFlagImageUrl: string;
        currentFlagStyle: FlagStyle;
        setFlagWidth: (width: number) => void;
        setFlagHeight: (height: number) => void;
        setFlagImageUrl: (url: string) => void;
        setFlagStyle: (style: FlagStyle) => void;
        currentFireIntensity: number;
        currentFireWidth: number;
        currentFireHeight: number;
        currentFireColor: string;
        setFireIntensity: (intensity: number) => void;
        setFireWidth: (width: number) => void;
        setFireHeight: (height: number) => void;
        setFireColor: (color: string) => void;
        currentObjectRotation: number;
        setObjectRotation: (rotation: number) => void;
        currentObjectPrimaryColor: string;
        currentObjectSecondaryColor: string;
        currentTreeKind: BuildingTreeKind;
        setObjectPrimaryColor: (color: string) => void;
        setObjectSecondaryColor: (color: string) => void;
        setTreeKind: (kind: BuildingTreeKind) => void;
        currentBillboardText: string;
        currentBillboardImageUrl: string;
        currentBillboardColor: string;
        currentBillboardWidth: number;
        currentBillboardHeight: number;
        currentBillboardScale: number;
        currentBillboardOffsetY: number;
        currentBillboardElevation: number;
        currentBillboardIntensity: number;
        setBillboardText: (text: string) => void;
        setBillboardImageUrl: (url: string) => void;
        setBillboardColor: (color: string) => void;
        setBillboardWidth: (width: number) => void;
        setBillboardHeight: (height: number) => void;
        setBillboardScale: (scale: number) => void;
        setBillboardOffsetY: (offsetY: number) => void;
        setBillboardElevation: (elevation: number) => void;
        setBillboardIntensity: (intensity: number) => void;
        addObject: (obj: PlacedObject) => void;
        removeObject: (id: string) => void;
        updateObject: (id: string, updates: Partial<PlacedObject>) => void;
        showSnow: boolean;
        setShowSnow: (show: boolean) => void;
        showFog: boolean;
        setShowFog: (show: boolean) => void;
        fogColor: string;
        setFogColor: (color: string) => void;
        weatherEffect: BuildingWeatherEffect;
        setWeatherEffect: (effect: BuildingWeatherEffect) => void;
        climate: BuildingClimate;
        setClimate: (climate: BuildingClimate) => void;
        worldSurface: BuildingWorldSurface;
        setWorldSurface: (surface: BuildingWorldSurface) => void;
        checkTilePosition: (position: Position3D) => boolean;
        checkBlockPosition: (block: Pick<BuildingBlockConfig, 'position' | 'size' | 'cell'>) => boolean;
        checkWallPosition: (position: Position3D, rotation: number) => boolean;
        getSupportHeightAt: (position: Position3D) => number;
        addMesh: (mesh: MeshConfig) => void;
        updateMesh: (id: string, updates: Partial<MeshConfig>) => void;
        removeMesh: (id: string) => void;
        addWallCategory: (category: WallCategory) => void;
        updateWallCategory: (id: string, updates: Partial<WallCategory>) => void;
        removeWallCategory: (id: string) => void;
        setSelectedWallCategory: (id: string) => void;
        addTileCategory: (category: TileCategory) => void;
        updateTileCategory: (id: string, updates: Partial<TileCategory>) => void;
        removeTileCategory: (id: string) => void;
        setSelectedTileCategory: (id: string) => void;
        addWallGroup: (group: WallGroupConfig) => void;
        updateWallGroup: (id: string, updates: Partial<WallGroupConfig>) => void;
        removeWallGroup: (id: string) => void;
        addWall: (groupId: string, wall: WallConfig) => void;
        updateWall: (groupId: string, wallId: string, updates: Partial<WallConfig>) => void;
        moveWallToGroup: (wallId: string, targetGroupId: string) => void;
        removeWall: (groupId: string, wallId: string) => void;
        addTileGroup: (group: TileGroupConfig) => void;
        updateTileGroup: (id: string, updates: Partial<TileGroupConfig>) => void;
        removeTileGroup: (id: string) => void;
        addTile: (groupId: string, tile: TileConfig) => void;
        updateTile: (groupId: string, tileId: string, updates: Partial<TileConfig>) => void;
        removeTile: (groupId: string, tileId: string) => void;
        addBlock: (block: BuildingBlockConfig) => void;
        updateBlock: (blockId: string, updates: Partial<BuildingBlockConfig>) => void;
        removeBlock: (blockId: string) => void;
        setEditMode: (mode: BuildingSystemState['editMode']) => void;
        setShowGrid: (show: boolean) => void;
        setGridSize: (size: number) => void;
        setSnapToGrid: (snap: boolean) => void;
        snapPosition: (position: Position3D) => Position3D;
        isInEditMode: () => boolean;
        serialize: () => BuildingSerializedState;
        hydrate: (data: Partial<BuildingSerializedState> | null | undefined) => void;
        prepareHydrate: (data: Partial<BuildingSerializedState> | null | undefined) => () => void;
    }) => void), shouldReplace?: false): void;
    setState(nextStateOrUpdater: BuildingStore | ((state: {
        meshes: Map<string, {
            id: string;
            assetId?: string;
            color?: string;
            material?: 'STANDARD' | 'GLASS' | 'METAL';
            textureUrl?: string;
            mapTextureUrl?: string;
            normalTextureUrl?: string;
            materialParams?: {
                color?: string;
                mapTextureUrl?: string;
                normalTextureUrl?: string;
                roughness?: number;
                metalness?: number;
                opacity?: number;
                transparent?: boolean;
            };
            roughness?: number;
            metalness?: number;
            opacity?: number;
            transparent?: boolean;
            grass?: {
                density?: number;
                height?: number;
                profile?: GrassProfile;
                color?: string;
            };
            scatter?: {
                models: string[];
                density: number;
                near?: TileObjectType;
                margin?: number;
                within?: number;
                clump?: number;
                scale?: [number, number];
                seed?: number;
            }[];
        }>;
        wallGroups: Map<string, {
            id: string;
            name: string;
            frontMeshId?: string;
            backMeshId?: string;
            sideMeshId?: string;
            defaultWallKind?: BuildingWallKind;
            walls: {
                id: string;
                position: {
                    x: number;
                    y: number;
                    z: number;
                };
                rotation: {
                    x: number;
                    y: number;
                    z: number;
                };
                wallGroupId: string;
                materialId?: string;
                edge?: {
                    x: number;
                    z: number;
                    level: number;
                    side: EdgeSide;
                };
                wallKind?: BuildingWallKind;
                flipSides?: boolean;
            }[];
        }>;
        tileGroups: Map<string, {
            id: string;
            name: string;
            floorMeshId: string;
            tiles: {
                id: string;
                position: {
                    x: number;
                    y: number;
                    z: number;
                };
                tileGroupId: string;
                materialId?: string;
                cell?: {
                    x: number;
                    z: number;
                    level: number;
                };
                footprint?: {
                    x: number;
                    z: number;
                    level: number;
                }[];
                size?: number;
                rotation?: number;
                shape?: TileShapeType;
                objectType?: TileObjectType;
                objectConfig?: {
                    grassDensity?: number;
                    terrainColor?: string;
                    terrainAccentColor?: string;
                    farm?: {
                        crop?: FarmCrop;
                        soil?: FarmSoil;
                        stage?: FarmStage;
                        rows?: FarmRows;
                        edge?: FarmEdge;
                    };
                };
            }[];
        }>;
        blocks: {
            id: string;
            position: {
                x: number;
                y: number;
                z: number;
            };
            cell?: {
                x: number;
                z: number;
                level: number;
            };
            size?: {
                x?: number;
                y?: number;
                z?: number;
            };
            materialId?: string;
            tags?: string[];
        }[];
        wallCategories: Map<string, {
            id: string;
            name: string;
            description?: string;
            wallGroupIds: string[];
        }>;
        tileCategories: Map<string, {
            id: string;
            name: string;
            description?: string;
            tileGroupIds: string[];
        }>;
        objects: {
            id: string;
            type: PlacedObjectType;
            position: {
                x: number;
                y: number;
                z: number;
            };
            rotation?: number;
            config?: {
                size?: number;
                primaryColor?: string;
                secondaryColor?: string;
                treeKind?: BuildingTreeKind;
                flagTexture?: string;
                flagWidth?: number;
                flagHeight?: number;
                flagStyle?: FlagStyle;
                fireIntensity?: number;
                fireWidth?: number;
                fireHeight?: number;
                fireColor?: string;
                billboardText?: string;
                billboardImageUrl?: string;
                billboardColor?: string;
                billboardWidth?: number;
                billboardHeight?: number;
                billboardScale?: number;
                billboardOffsetY?: number;
                billboardElevation?: number;
                billboardIntensity?: number;
                modelId?: string;
                modelLabel?: string;
                modelUrl?: string;
                modelScale?: number;
                modelColor?: string;
                modelFallbackKind?: BuildingModelFallbackKind;
            };
        }[];
        selectedWallGroupId?: string;
        selectedTileGroupId?: string;
        selectedWallCategoryId?: string;
        selectedTileCategoryId?: string;
        editMode: 'none' | 'wall' | 'world' | 'tile' | 'block' | 'npc' | 'object';
        showGrid: boolean;
        gridSize: number;
        snapToGrid: boolean;
        initialized: boolean;
        initializeDefaults: () => void;
        spatialIndex: {
            tileIndex: Map<number, Set<string>>;
            tileCells: Map<string, number[]>;
            tileMeta: Map<string, {
                x: number;
                z: number;
                y: number;
                halfSize: number;
            }>;
            wallIndex: Map<number, Set<string>>;
            wallCells: Map<string, number[]>;
            wallMeta: Map<string, {
                x: number;
                z: number;
                rotY: number;
            }>;
            placementColumns: Map<number, Set<string>>;
            placementCells: Map<string, {
                x: number;
                z: number;
                level: number;
            }[]>;
            replaceTiles: (previous: readonly {
                id: string;
            }[], next: readonly TileConfig[]) => void;
            indexTile: (tile: TileConfig) => void;
            unindexTile: (id: string) => void;
            replaceWalls: (previous: readonly {
                id: string;
            }[], next: readonly Pick<WallConfig, 'id' | 'position' | 'rotation'>[]) => void;
            indexWall: (wall: Pick<WallConfig, 'id' | 'position' | 'rotation'>) => void;
            unindexWall: (id: string) => void;
            occupy: (id: string, cells: readonly CellCoord[]) => void;
            vacate: (id: string) => void;
            isOccupied: (cells: readonly CellCoord[], ignoreId: string) => boolean;
        };
        hoverPosition: Position3D | null;
        setHoverPosition: (position: Position3D | null) => void;
        buildingTool: BuildingTool;
        setBuildingTool: (tool: BuildingTool) => void;
        applyToolTo: (id: string) => void;
        currentTileMultiplier: number;
        setTileMultiplier: (multiplier: number) => void;
        currentTileHeight: number;
        setTileHeight: (height: number) => void;
        currentTileShape: TileShapeType;
        setTileShape: (shape: TileShapeType) => void;
        currentTileRotation: number;
        setTileRotation: (rotation: number) => void;
        currentTileMaterialId: string | null;
        setCurrentTileMaterialId: (materialId: string | null) => void;
        currentCustomTileName: string;
        currentCustomTileColor: string;
        currentCustomTileTextureUrl: string;
        setCustomTileDraft: (draft: Partial<{
            name: string;
            color: string;
            textureUrl: string;
        }>) => void;
        applyTilePreset: (presetId: string) => void;
        applyCustomTile: () => void;
        currentWallRotation: number;
        setWallRotation: (rotation: number) => void;
        currentWallMaterialId: string | null;
        setCurrentWallMaterialId: (materialId: string | null) => void;
        currentWallKind: BuildingWallKind;
        setWallKind: (kind: BuildingWallKind) => void;
        applyWallPreset: (presetId: string) => void;
        selectedTileObjectType: TileObjectType;
        setSelectedTileObjectType: (type: TileObjectType) => void;
        currentTerrainColor: string;
        currentTerrainAccentColor: string;
        setTerrainColors: (color: string, accentColor?: string) => void;
        currentFarm: {
            crop?: FarmCrop;
            soil?: FarmSoil;
            stage?: FarmStage;
            rows?: FarmRows;
            edge?: FarmEdge;
        };
        setCurrentFarm: (farm: FarmPlotConfig) => void;
        selectedPlacedObjectType: PlacedObjectType | 'none';
        setSelectedPlacedObjectType: (type: PlacedObjectType | 'none') => void;
        selectedModelObjectId: string;
        setSelectedModelObjectId: (id: string) => void;
        currentModelUrl: string;
        setModelUrl: (url: string) => void;
        currentModelScale: number;
        setModelScale: (scale: number) => void;
        currentModelColor: string;
        setModelColor: (color: string) => void;
        selectedWallId: string | null;
        selectedTileId: string | null;
        selectedBlockId: string | null;
        setSelectedWallId: (id: string | null) => void;
        setSelectedTileId: (id: string | null) => void;
        setSelectedBlockId: (id: string | null) => void;
        currentFlagWidth: number;
        currentFlagHeight: number;
        currentFlagImageUrl: string;
        currentFlagStyle: FlagStyle;
        setFlagWidth: (width: number) => void;
        setFlagHeight: (height: number) => void;
        setFlagImageUrl: (url: string) => void;
        setFlagStyle: (style: FlagStyle) => void;
        currentFireIntensity: number;
        currentFireWidth: number;
        currentFireHeight: number;
        currentFireColor: string;
        setFireIntensity: (intensity: number) => void;
        setFireWidth: (width: number) => void;
        setFireHeight: (height: number) => void;
        setFireColor: (color: string) => void;
        currentObjectRotation: number;
        setObjectRotation: (rotation: number) => void;
        currentObjectPrimaryColor: string;
        currentObjectSecondaryColor: string;
        currentTreeKind: BuildingTreeKind;
        setObjectPrimaryColor: (color: string) => void;
        setObjectSecondaryColor: (color: string) => void;
        setTreeKind: (kind: BuildingTreeKind) => void;
        currentBillboardText: string;
        currentBillboardImageUrl: string;
        currentBillboardColor: string;
        currentBillboardWidth: number;
        currentBillboardHeight: number;
        currentBillboardScale: number;
        currentBillboardOffsetY: number;
        currentBillboardElevation: number;
        currentBillboardIntensity: number;
        setBillboardText: (text: string) => void;
        setBillboardImageUrl: (url: string) => void;
        setBillboardColor: (color: string) => void;
        setBillboardWidth: (width: number) => void;
        setBillboardHeight: (height: number) => void;
        setBillboardScale: (scale: number) => void;
        setBillboardOffsetY: (offsetY: number) => void;
        setBillboardElevation: (elevation: number) => void;
        setBillboardIntensity: (intensity: number) => void;
        addObject: (obj: PlacedObject) => void;
        removeObject: (id: string) => void;
        updateObject: (id: string, updates: Partial<PlacedObject>) => void;
        showSnow: boolean;
        setShowSnow: (show: boolean) => void;
        showFog: boolean;
        setShowFog: (show: boolean) => void;
        fogColor: string;
        setFogColor: (color: string) => void;
        weatherEffect: BuildingWeatherEffect;
        setWeatherEffect: (effect: BuildingWeatherEffect) => void;
        climate: BuildingClimate;
        setClimate: (climate: BuildingClimate) => void;
        worldSurface: BuildingWorldSurface;
        setWorldSurface: (surface: BuildingWorldSurface) => void;
        checkTilePosition: (position: Position3D) => boolean;
        checkBlockPosition: (block: Pick<BuildingBlockConfig, 'position' | 'size' | 'cell'>) => boolean;
        checkWallPosition: (position: Position3D, rotation: number) => boolean;
        getSupportHeightAt: (position: Position3D) => number;
        addMesh: (mesh: MeshConfig) => void;
        updateMesh: (id: string, updates: Partial<MeshConfig>) => void;
        removeMesh: (id: string) => void;
        addWallCategory: (category: WallCategory) => void;
        updateWallCategory: (id: string, updates: Partial<WallCategory>) => void;
        removeWallCategory: (id: string) => void;
        setSelectedWallCategory: (id: string) => void;
        addTileCategory: (category: TileCategory) => void;
        updateTileCategory: (id: string, updates: Partial<TileCategory>) => void;
        removeTileCategory: (id: string) => void;
        setSelectedTileCategory: (id: string) => void;
        addWallGroup: (group: WallGroupConfig) => void;
        updateWallGroup: (id: string, updates: Partial<WallGroupConfig>) => void;
        removeWallGroup: (id: string) => void;
        addWall: (groupId: string, wall: WallConfig) => void;
        updateWall: (groupId: string, wallId: string, updates: Partial<WallConfig>) => void;
        moveWallToGroup: (wallId: string, targetGroupId: string) => void;
        removeWall: (groupId: string, wallId: string) => void;
        addTileGroup: (group: TileGroupConfig) => void;
        updateTileGroup: (id: string, updates: Partial<TileGroupConfig>) => void;
        removeTileGroup: (id: string) => void;
        addTile: (groupId: string, tile: TileConfig) => void;
        updateTile: (groupId: string, tileId: string, updates: Partial<TileConfig>) => void;
        removeTile: (groupId: string, tileId: string) => void;
        addBlock: (block: BuildingBlockConfig) => void;
        updateBlock: (blockId: string, updates: Partial<BuildingBlockConfig>) => void;
        removeBlock: (blockId: string) => void;
        setEditMode: (mode: BuildingSystemState['editMode']) => void;
        setShowGrid: (show: boolean) => void;
        setGridSize: (size: number) => void;
        setSnapToGrid: (snap: boolean) => void;
        snapPosition: (position: Position3D) => Position3D;
        isInEditMode: () => boolean;
        serialize: () => BuildingSerializedState;
        hydrate: (data: Partial<BuildingSerializedState> | null | undefined) => void;
        prepareHydrate: (data: Partial<BuildingSerializedState> | null | undefined) => () => void;
    }) => void), shouldReplace: true): void;
}>;
declare const useBuildingStoreApi: () => zustand.UseBoundStore<Omit<zustand.StoreApi<BuildingStore>, "setState"> & {
    setState(nextStateOrUpdater: BuildingStore | Partial<BuildingStore> | ((state: {
        meshes: Map<string, {
            id: string;
            assetId?: string;
            color?: string;
            material?: 'STANDARD' | 'GLASS' | 'METAL';
            textureUrl?: string;
            mapTextureUrl?: string;
            normalTextureUrl?: string;
            materialParams?: {
                color?: string;
                mapTextureUrl?: string;
                normalTextureUrl?: string;
                roughness?: number;
                metalness?: number;
                opacity?: number;
                transparent?: boolean;
            };
            roughness?: number;
            metalness?: number;
            opacity?: number;
            transparent?: boolean;
            grass?: {
                density?: number;
                height?: number;
                profile?: GrassProfile;
                color?: string;
            };
            scatter?: {
                models: string[];
                density: number;
                near?: TileObjectType;
                margin?: number;
                within?: number;
                clump?: number;
                scale?: [number, number];
                seed?: number;
            }[];
        }>;
        wallGroups: Map<string, {
            id: string;
            name: string;
            frontMeshId?: string;
            backMeshId?: string;
            sideMeshId?: string;
            defaultWallKind?: BuildingWallKind;
            walls: {
                id: string;
                position: {
                    x: number;
                    y: number;
                    z: number;
                };
                rotation: {
                    x: number;
                    y: number;
                    z: number;
                };
                wallGroupId: string;
                materialId?: string;
                edge?: {
                    x: number;
                    z: number;
                    level: number;
                    side: EdgeSide;
                };
                wallKind?: BuildingWallKind;
                flipSides?: boolean;
            }[];
        }>;
        tileGroups: Map<string, {
            id: string;
            name: string;
            floorMeshId: string;
            tiles: {
                id: string;
                position: {
                    x: number;
                    y: number;
                    z: number;
                };
                tileGroupId: string;
                materialId?: string;
                cell?: {
                    x: number;
                    z: number;
                    level: number;
                };
                footprint?: {
                    x: number;
                    z: number;
                    level: number;
                }[];
                size?: number;
                rotation?: number;
                shape?: TileShapeType;
                objectType?: TileObjectType;
                objectConfig?: {
                    grassDensity?: number;
                    terrainColor?: string;
                    terrainAccentColor?: string;
                    farm?: {
                        crop?: FarmCrop;
                        soil?: FarmSoil;
                        stage?: FarmStage;
                        rows?: FarmRows;
                        edge?: FarmEdge;
                    };
                };
            }[];
        }>;
        blocks: {
            id: string;
            position: {
                x: number;
                y: number;
                z: number;
            };
            cell?: {
                x: number;
                z: number;
                level: number;
            };
            size?: {
                x?: number;
                y?: number;
                z?: number;
            };
            materialId?: string;
            tags?: string[];
        }[];
        wallCategories: Map<string, {
            id: string;
            name: string;
            description?: string;
            wallGroupIds: string[];
        }>;
        tileCategories: Map<string, {
            id: string;
            name: string;
            description?: string;
            tileGroupIds: string[];
        }>;
        objects: {
            id: string;
            type: PlacedObjectType;
            position: {
                x: number;
                y: number;
                z: number;
            };
            rotation?: number;
            config?: {
                size?: number;
                primaryColor?: string;
                secondaryColor?: string;
                treeKind?: BuildingTreeKind;
                flagTexture?: string;
                flagWidth?: number;
                flagHeight?: number;
                flagStyle?: FlagStyle;
                fireIntensity?: number;
                fireWidth?: number;
                fireHeight?: number;
                fireColor?: string;
                billboardText?: string;
                billboardImageUrl?: string;
                billboardColor?: string;
                billboardWidth?: number;
                billboardHeight?: number;
                billboardScale?: number;
                billboardOffsetY?: number;
                billboardElevation?: number;
                billboardIntensity?: number;
                modelId?: string;
                modelLabel?: string;
                modelUrl?: string;
                modelScale?: number;
                modelColor?: string;
                modelFallbackKind?: BuildingModelFallbackKind;
            };
        }[];
        selectedWallGroupId?: string;
        selectedTileGroupId?: string;
        selectedWallCategoryId?: string;
        selectedTileCategoryId?: string;
        editMode: 'none' | 'wall' | 'world' | 'tile' | 'block' | 'npc' | 'object';
        showGrid: boolean;
        gridSize: number;
        snapToGrid: boolean;
        initialized: boolean;
        initializeDefaults: () => void;
        spatialIndex: {
            tileIndex: Map<number, Set<string>>;
            tileCells: Map<string, number[]>;
            tileMeta: Map<string, {
                x: number;
                z: number;
                y: number;
                halfSize: number;
            }>;
            wallIndex: Map<number, Set<string>>;
            wallCells: Map<string, number[]>;
            wallMeta: Map<string, {
                x: number;
                z: number;
                rotY: number;
            }>;
            placementColumns: Map<number, Set<string>>;
            placementCells: Map<string, {
                x: number;
                z: number;
                level: number;
            }[]>;
            replaceTiles: (previous: readonly {
                id: string;
            }[], next: readonly TileConfig[]) => void;
            indexTile: (tile: TileConfig) => void;
            unindexTile: (id: string) => void;
            replaceWalls: (previous: readonly {
                id: string;
            }[], next: readonly Pick<WallConfig, 'id' | 'position' | 'rotation'>[]) => void;
            indexWall: (wall: Pick<WallConfig, 'id' | 'position' | 'rotation'>) => void;
            unindexWall: (id: string) => void;
            occupy: (id: string, cells: readonly CellCoord[]) => void;
            vacate: (id: string) => void;
            isOccupied: (cells: readonly CellCoord[], ignoreId: string) => boolean;
        };
        hoverPosition: Position3D | null;
        setHoverPosition: (position: Position3D | null) => void;
        buildingTool: BuildingTool;
        setBuildingTool: (tool: BuildingTool) => void;
        applyToolTo: (id: string) => void;
        currentTileMultiplier: number;
        setTileMultiplier: (multiplier: number) => void;
        currentTileHeight: number;
        setTileHeight: (height: number) => void;
        currentTileShape: TileShapeType;
        setTileShape: (shape: TileShapeType) => void;
        currentTileRotation: number;
        setTileRotation: (rotation: number) => void;
        currentTileMaterialId: string | null;
        setCurrentTileMaterialId: (materialId: string | null) => void;
        currentCustomTileName: string;
        currentCustomTileColor: string;
        currentCustomTileTextureUrl: string;
        setCustomTileDraft: (draft: Partial<{
            name: string;
            color: string;
            textureUrl: string;
        }>) => void;
        applyTilePreset: (presetId: string) => void;
        applyCustomTile: () => void;
        currentWallRotation: number;
        setWallRotation: (rotation: number) => void;
        currentWallMaterialId: string | null;
        setCurrentWallMaterialId: (materialId: string | null) => void;
        currentWallKind: BuildingWallKind;
        setWallKind: (kind: BuildingWallKind) => void;
        applyWallPreset: (presetId: string) => void;
        selectedTileObjectType: TileObjectType;
        setSelectedTileObjectType: (type: TileObjectType) => void;
        currentTerrainColor: string;
        currentTerrainAccentColor: string;
        setTerrainColors: (color: string, accentColor?: string) => void;
        currentFarm: {
            crop?: FarmCrop;
            soil?: FarmSoil;
            stage?: FarmStage;
            rows?: FarmRows;
            edge?: FarmEdge;
        };
        setCurrentFarm: (farm: FarmPlotConfig) => void;
        selectedPlacedObjectType: PlacedObjectType | 'none';
        setSelectedPlacedObjectType: (type: PlacedObjectType | 'none') => void;
        selectedModelObjectId: string;
        setSelectedModelObjectId: (id: string) => void;
        currentModelUrl: string;
        setModelUrl: (url: string) => void;
        currentModelScale: number;
        setModelScale: (scale: number) => void;
        currentModelColor: string;
        setModelColor: (color: string) => void;
        selectedWallId: string | null;
        selectedTileId: string | null;
        selectedBlockId: string | null;
        setSelectedWallId: (id: string | null) => void;
        setSelectedTileId: (id: string | null) => void;
        setSelectedBlockId: (id: string | null) => void;
        currentFlagWidth: number;
        currentFlagHeight: number;
        currentFlagImageUrl: string;
        currentFlagStyle: FlagStyle;
        setFlagWidth: (width: number) => void;
        setFlagHeight: (height: number) => void;
        setFlagImageUrl: (url: string) => void;
        setFlagStyle: (style: FlagStyle) => void;
        currentFireIntensity: number;
        currentFireWidth: number;
        currentFireHeight: number;
        currentFireColor: string;
        setFireIntensity: (intensity: number) => void;
        setFireWidth: (width: number) => void;
        setFireHeight: (height: number) => void;
        setFireColor: (color: string) => void;
        currentObjectRotation: number;
        setObjectRotation: (rotation: number) => void;
        currentObjectPrimaryColor: string;
        currentObjectSecondaryColor: string;
        currentTreeKind: BuildingTreeKind;
        setObjectPrimaryColor: (color: string) => void;
        setObjectSecondaryColor: (color: string) => void;
        setTreeKind: (kind: BuildingTreeKind) => void;
        currentBillboardText: string;
        currentBillboardImageUrl: string;
        currentBillboardColor: string;
        currentBillboardWidth: number;
        currentBillboardHeight: number;
        currentBillboardScale: number;
        currentBillboardOffsetY: number;
        currentBillboardElevation: number;
        currentBillboardIntensity: number;
        setBillboardText: (text: string) => void;
        setBillboardImageUrl: (url: string) => void;
        setBillboardColor: (color: string) => void;
        setBillboardWidth: (width: number) => void;
        setBillboardHeight: (height: number) => void;
        setBillboardScale: (scale: number) => void;
        setBillboardOffsetY: (offsetY: number) => void;
        setBillboardElevation: (elevation: number) => void;
        setBillboardIntensity: (intensity: number) => void;
        addObject: (obj: PlacedObject) => void;
        removeObject: (id: string) => void;
        updateObject: (id: string, updates: Partial<PlacedObject>) => void;
        showSnow: boolean;
        setShowSnow: (show: boolean) => void;
        showFog: boolean;
        setShowFog: (show: boolean) => void;
        fogColor: string;
        setFogColor: (color: string) => void;
        weatherEffect: BuildingWeatherEffect;
        setWeatherEffect: (effect: BuildingWeatherEffect) => void;
        climate: BuildingClimate;
        setClimate: (climate: BuildingClimate) => void;
        worldSurface: BuildingWorldSurface;
        setWorldSurface: (surface: BuildingWorldSurface) => void;
        checkTilePosition: (position: Position3D) => boolean;
        checkBlockPosition: (block: Pick<BuildingBlockConfig, 'position' | 'size' | 'cell'>) => boolean;
        checkWallPosition: (position: Position3D, rotation: number) => boolean;
        getSupportHeightAt: (position: Position3D) => number;
        addMesh: (mesh: MeshConfig) => void;
        updateMesh: (id: string, updates: Partial<MeshConfig>) => void;
        removeMesh: (id: string) => void;
        addWallCategory: (category: WallCategory) => void;
        updateWallCategory: (id: string, updates: Partial<WallCategory>) => void;
        removeWallCategory: (id: string) => void;
        setSelectedWallCategory: (id: string) => void;
        addTileCategory: (category: TileCategory) => void;
        updateTileCategory: (id: string, updates: Partial<TileCategory>) => void;
        removeTileCategory: (id: string) => void;
        setSelectedTileCategory: (id: string) => void;
        addWallGroup: (group: WallGroupConfig) => void;
        updateWallGroup: (id: string, updates: Partial<WallGroupConfig>) => void;
        removeWallGroup: (id: string) => void;
        addWall: (groupId: string, wall: WallConfig) => void;
        updateWall: (groupId: string, wallId: string, updates: Partial<WallConfig>) => void;
        moveWallToGroup: (wallId: string, targetGroupId: string) => void;
        removeWall: (groupId: string, wallId: string) => void;
        addTileGroup: (group: TileGroupConfig) => void;
        updateTileGroup: (id: string, updates: Partial<TileGroupConfig>) => void;
        removeTileGroup: (id: string) => void;
        addTile: (groupId: string, tile: TileConfig) => void;
        updateTile: (groupId: string, tileId: string, updates: Partial<TileConfig>) => void;
        removeTile: (groupId: string, tileId: string) => void;
        addBlock: (block: BuildingBlockConfig) => void;
        updateBlock: (blockId: string, updates: Partial<BuildingBlockConfig>) => void;
        removeBlock: (blockId: string) => void;
        setEditMode: (mode: BuildingSystemState['editMode']) => void;
        setShowGrid: (show: boolean) => void;
        setGridSize: (size: number) => void;
        setSnapToGrid: (snap: boolean) => void;
        snapPosition: (position: Position3D) => Position3D;
        isInEditMode: () => boolean;
        serialize: () => BuildingSerializedState;
        hydrate: (data: Partial<BuildingSerializedState> | null | undefined) => void;
        prepareHydrate: (data: Partial<BuildingSerializedState> | null | undefined) => () => void;
    }) => void), shouldReplace?: false): void;
    setState(nextStateOrUpdater: BuildingStore | ((state: {
        meshes: Map<string, {
            id: string;
            assetId?: string;
            color?: string;
            material?: 'STANDARD' | 'GLASS' | 'METAL';
            textureUrl?: string;
            mapTextureUrl?: string;
            normalTextureUrl?: string;
            materialParams?: {
                color?: string;
                mapTextureUrl?: string;
                normalTextureUrl?: string;
                roughness?: number;
                metalness?: number;
                opacity?: number;
                transparent?: boolean;
            };
            roughness?: number;
            metalness?: number;
            opacity?: number;
            transparent?: boolean;
            grass?: {
                density?: number;
                height?: number;
                profile?: GrassProfile;
                color?: string;
            };
            scatter?: {
                models: string[];
                density: number;
                near?: TileObjectType;
                margin?: number;
                within?: number;
                clump?: number;
                scale?: [number, number];
                seed?: number;
            }[];
        }>;
        wallGroups: Map<string, {
            id: string;
            name: string;
            frontMeshId?: string;
            backMeshId?: string;
            sideMeshId?: string;
            defaultWallKind?: BuildingWallKind;
            walls: {
                id: string;
                position: {
                    x: number;
                    y: number;
                    z: number;
                };
                rotation: {
                    x: number;
                    y: number;
                    z: number;
                };
                wallGroupId: string;
                materialId?: string;
                edge?: {
                    x: number;
                    z: number;
                    level: number;
                    side: EdgeSide;
                };
                wallKind?: BuildingWallKind;
                flipSides?: boolean;
            }[];
        }>;
        tileGroups: Map<string, {
            id: string;
            name: string;
            floorMeshId: string;
            tiles: {
                id: string;
                position: {
                    x: number;
                    y: number;
                    z: number;
                };
                tileGroupId: string;
                materialId?: string;
                cell?: {
                    x: number;
                    z: number;
                    level: number;
                };
                footprint?: {
                    x: number;
                    z: number;
                    level: number;
                }[];
                size?: number;
                rotation?: number;
                shape?: TileShapeType;
                objectType?: TileObjectType;
                objectConfig?: {
                    grassDensity?: number;
                    terrainColor?: string;
                    terrainAccentColor?: string;
                    farm?: {
                        crop?: FarmCrop;
                        soil?: FarmSoil;
                        stage?: FarmStage;
                        rows?: FarmRows;
                        edge?: FarmEdge;
                    };
                };
            }[];
        }>;
        blocks: {
            id: string;
            position: {
                x: number;
                y: number;
                z: number;
            };
            cell?: {
                x: number;
                z: number;
                level: number;
            };
            size?: {
                x?: number;
                y?: number;
                z?: number;
            };
            materialId?: string;
            tags?: string[];
        }[];
        wallCategories: Map<string, {
            id: string;
            name: string;
            description?: string;
            wallGroupIds: string[];
        }>;
        tileCategories: Map<string, {
            id: string;
            name: string;
            description?: string;
            tileGroupIds: string[];
        }>;
        objects: {
            id: string;
            type: PlacedObjectType;
            position: {
                x: number;
                y: number;
                z: number;
            };
            rotation?: number;
            config?: {
                size?: number;
                primaryColor?: string;
                secondaryColor?: string;
                treeKind?: BuildingTreeKind;
                flagTexture?: string;
                flagWidth?: number;
                flagHeight?: number;
                flagStyle?: FlagStyle;
                fireIntensity?: number;
                fireWidth?: number;
                fireHeight?: number;
                fireColor?: string;
                billboardText?: string;
                billboardImageUrl?: string;
                billboardColor?: string;
                billboardWidth?: number;
                billboardHeight?: number;
                billboardScale?: number;
                billboardOffsetY?: number;
                billboardElevation?: number;
                billboardIntensity?: number;
                modelId?: string;
                modelLabel?: string;
                modelUrl?: string;
                modelScale?: number;
                modelColor?: string;
                modelFallbackKind?: BuildingModelFallbackKind;
            };
        }[];
        selectedWallGroupId?: string;
        selectedTileGroupId?: string;
        selectedWallCategoryId?: string;
        selectedTileCategoryId?: string;
        editMode: 'none' | 'wall' | 'world' | 'tile' | 'block' | 'npc' | 'object';
        showGrid: boolean;
        gridSize: number;
        snapToGrid: boolean;
        initialized: boolean;
        initializeDefaults: () => void;
        spatialIndex: {
            tileIndex: Map<number, Set<string>>;
            tileCells: Map<string, number[]>;
            tileMeta: Map<string, {
                x: number;
                z: number;
                y: number;
                halfSize: number;
            }>;
            wallIndex: Map<number, Set<string>>;
            wallCells: Map<string, number[]>;
            wallMeta: Map<string, {
                x: number;
                z: number;
                rotY: number;
            }>;
            placementColumns: Map<number, Set<string>>;
            placementCells: Map<string, {
                x: number;
                z: number;
                level: number;
            }[]>;
            replaceTiles: (previous: readonly {
                id: string;
            }[], next: readonly TileConfig[]) => void;
            indexTile: (tile: TileConfig) => void;
            unindexTile: (id: string) => void;
            replaceWalls: (previous: readonly {
                id: string;
            }[], next: readonly Pick<WallConfig, 'id' | 'position' | 'rotation'>[]) => void;
            indexWall: (wall: Pick<WallConfig, 'id' | 'position' | 'rotation'>) => void;
            unindexWall: (id: string) => void;
            occupy: (id: string, cells: readonly CellCoord[]) => void;
            vacate: (id: string) => void;
            isOccupied: (cells: readonly CellCoord[], ignoreId: string) => boolean;
        };
        hoverPosition: Position3D | null;
        setHoverPosition: (position: Position3D | null) => void;
        buildingTool: BuildingTool;
        setBuildingTool: (tool: BuildingTool) => void;
        applyToolTo: (id: string) => void;
        currentTileMultiplier: number;
        setTileMultiplier: (multiplier: number) => void;
        currentTileHeight: number;
        setTileHeight: (height: number) => void;
        currentTileShape: TileShapeType;
        setTileShape: (shape: TileShapeType) => void;
        currentTileRotation: number;
        setTileRotation: (rotation: number) => void;
        currentTileMaterialId: string | null;
        setCurrentTileMaterialId: (materialId: string | null) => void;
        currentCustomTileName: string;
        currentCustomTileColor: string;
        currentCustomTileTextureUrl: string;
        setCustomTileDraft: (draft: Partial<{
            name: string;
            color: string;
            textureUrl: string;
        }>) => void;
        applyTilePreset: (presetId: string) => void;
        applyCustomTile: () => void;
        currentWallRotation: number;
        setWallRotation: (rotation: number) => void;
        currentWallMaterialId: string | null;
        setCurrentWallMaterialId: (materialId: string | null) => void;
        currentWallKind: BuildingWallKind;
        setWallKind: (kind: BuildingWallKind) => void;
        applyWallPreset: (presetId: string) => void;
        selectedTileObjectType: TileObjectType;
        setSelectedTileObjectType: (type: TileObjectType) => void;
        currentTerrainColor: string;
        currentTerrainAccentColor: string;
        setTerrainColors: (color: string, accentColor?: string) => void;
        currentFarm: {
            crop?: FarmCrop;
            soil?: FarmSoil;
            stage?: FarmStage;
            rows?: FarmRows;
            edge?: FarmEdge;
        };
        setCurrentFarm: (farm: FarmPlotConfig) => void;
        selectedPlacedObjectType: PlacedObjectType | 'none';
        setSelectedPlacedObjectType: (type: PlacedObjectType | 'none') => void;
        selectedModelObjectId: string;
        setSelectedModelObjectId: (id: string) => void;
        currentModelUrl: string;
        setModelUrl: (url: string) => void;
        currentModelScale: number;
        setModelScale: (scale: number) => void;
        currentModelColor: string;
        setModelColor: (color: string) => void;
        selectedWallId: string | null;
        selectedTileId: string | null;
        selectedBlockId: string | null;
        setSelectedWallId: (id: string | null) => void;
        setSelectedTileId: (id: string | null) => void;
        setSelectedBlockId: (id: string | null) => void;
        currentFlagWidth: number;
        currentFlagHeight: number;
        currentFlagImageUrl: string;
        currentFlagStyle: FlagStyle;
        setFlagWidth: (width: number) => void;
        setFlagHeight: (height: number) => void;
        setFlagImageUrl: (url: string) => void;
        setFlagStyle: (style: FlagStyle) => void;
        currentFireIntensity: number;
        currentFireWidth: number;
        currentFireHeight: number;
        currentFireColor: string;
        setFireIntensity: (intensity: number) => void;
        setFireWidth: (width: number) => void;
        setFireHeight: (height: number) => void;
        setFireColor: (color: string) => void;
        currentObjectRotation: number;
        setObjectRotation: (rotation: number) => void;
        currentObjectPrimaryColor: string;
        currentObjectSecondaryColor: string;
        currentTreeKind: BuildingTreeKind;
        setObjectPrimaryColor: (color: string) => void;
        setObjectSecondaryColor: (color: string) => void;
        setTreeKind: (kind: BuildingTreeKind) => void;
        currentBillboardText: string;
        currentBillboardImageUrl: string;
        currentBillboardColor: string;
        currentBillboardWidth: number;
        currentBillboardHeight: number;
        currentBillboardScale: number;
        currentBillboardOffsetY: number;
        currentBillboardElevation: number;
        currentBillboardIntensity: number;
        setBillboardText: (text: string) => void;
        setBillboardImageUrl: (url: string) => void;
        setBillboardColor: (color: string) => void;
        setBillboardWidth: (width: number) => void;
        setBillboardHeight: (height: number) => void;
        setBillboardScale: (scale: number) => void;
        setBillboardOffsetY: (offsetY: number) => void;
        setBillboardElevation: (elevation: number) => void;
        setBillboardIntensity: (intensity: number) => void;
        addObject: (obj: PlacedObject) => void;
        removeObject: (id: string) => void;
        updateObject: (id: string, updates: Partial<PlacedObject>) => void;
        showSnow: boolean;
        setShowSnow: (show: boolean) => void;
        showFog: boolean;
        setShowFog: (show: boolean) => void;
        fogColor: string;
        setFogColor: (color: string) => void;
        weatherEffect: BuildingWeatherEffect;
        setWeatherEffect: (effect: BuildingWeatherEffect) => void;
        climate: BuildingClimate;
        setClimate: (climate: BuildingClimate) => void;
        worldSurface: BuildingWorldSurface;
        setWorldSurface: (surface: BuildingWorldSurface) => void;
        checkTilePosition: (position: Position3D) => boolean;
        checkBlockPosition: (block: Pick<BuildingBlockConfig, 'position' | 'size' | 'cell'>) => boolean;
        checkWallPosition: (position: Position3D, rotation: number) => boolean;
        getSupportHeightAt: (position: Position3D) => number;
        addMesh: (mesh: MeshConfig) => void;
        updateMesh: (id: string, updates: Partial<MeshConfig>) => void;
        removeMesh: (id: string) => void;
        addWallCategory: (category: WallCategory) => void;
        updateWallCategory: (id: string, updates: Partial<WallCategory>) => void;
        removeWallCategory: (id: string) => void;
        setSelectedWallCategory: (id: string) => void;
        addTileCategory: (category: TileCategory) => void;
        updateTileCategory: (id: string, updates: Partial<TileCategory>) => void;
        removeTileCategory: (id: string) => void;
        setSelectedTileCategory: (id: string) => void;
        addWallGroup: (group: WallGroupConfig) => void;
        updateWallGroup: (id: string, updates: Partial<WallGroupConfig>) => void;
        removeWallGroup: (id: string) => void;
        addWall: (groupId: string, wall: WallConfig) => void;
        updateWall: (groupId: string, wallId: string, updates: Partial<WallConfig>) => void;
        moveWallToGroup: (wallId: string, targetGroupId: string) => void;
        removeWall: (groupId: string, wallId: string) => void;
        addTileGroup: (group: TileGroupConfig) => void;
        updateTileGroup: (id: string, updates: Partial<TileGroupConfig>) => void;
        removeTileGroup: (id: string) => void;
        addTile: (groupId: string, tile: TileConfig) => void;
        updateTile: (groupId: string, tileId: string, updates: Partial<TileConfig>) => void;
        removeTile: (groupId: string, tileId: string) => void;
        addBlock: (block: BuildingBlockConfig) => void;
        updateBlock: (blockId: string, updates: Partial<BuildingBlockConfig>) => void;
        removeBlock: (blockId: string) => void;
        setEditMode: (mode: BuildingSystemState['editMode']) => void;
        setShowGrid: (show: boolean) => void;
        setGridSize: (size: number) => void;
        setSnapToGrid: (snap: boolean) => void;
        snapPosition: (position: Position3D) => Position3D;
        isInEditMode: () => boolean;
        serialize: () => BuildingSerializedState;
        hydrate: (data: Partial<BuildingSerializedState> | null | undefined) => void;
        prepareHydrate: (data: Partial<BuildingSerializedState> | null | undefined) => () => void;
    }) => void), shouldReplace: true): void;
}>;

/**
 * Game data definitions by id. The first definition of an id stays: registering the same data again is a no-op and
 * different data under a taken id is ignored with a warning. Readers get deep frozen copies.
 */
declare class DefinitionRegistry<Id extends string, Def extends {
    id: Id;
}> {
    private readonly kind;
    private readonly isValid;
    protected readonly defs: Map<Id, Def>;
    /** `kind` names the id in messages, e.g. `ItemId`; `isValid` rejects definitions readers cannot use. */
    constructor(kind: string, isValid?: (value: unknown) => boolean);
    register(def: Def): void;
    registerAll(defs: readonly Def[]): void;
    get(id: Id): Def | undefined;
    require(id: Id): Def;
    all(): Def[];
    has(id: Id): boolean;
    clear(): void;
}

type DialogRegistry = DefinitionRegistry<DialogTreeId, DialogTree>;

type BrowserGamepad = Pick<Gamepad, 'id' | 'index' | 'connected' | 'mapping' | 'axes' | 'buttons' | 'timestamp'>;
type GamepadSnapshotListener = (pads: ReadonlyArray<BrowserGamepad | null>) => void;
type GamepadSource = {
    subscribe: (listener: GamepadSnapshotListener) => () => void;
};

type KeyType = 'keydown' | 'keyup';
type KeyListener = (event: KeyboardEvent) => void;
declare class WorldInputScope {
    private enabled;
    private keys;
    private blurListeners;
    private connections;
    isEnabled(): boolean;
    isFocused(): boolean;
    suspend(): void;
    resume(): void;
    private connect;
    listen(type: KeyType, listener: KeyListener, capture?: boolean, priority?: number): () => void;
    onBlur(listener: () => void): () => void;
    registerSurface(element: HTMLElement, options?: {
        focusable?: boolean;
    }): () => void;
    /** Useful for overlays and multiple world views sharing one canvas. */
    activate(): void;
    acceptsKeyboard(event: KeyboardEvent): boolean;
    eventSource(event: KeyboardEvent): string;
    dispatchKey(type: KeyType, key: string, source?: string): void;
    /** Internal router entry points. */
    releaseFocus(): void;
    deliver(event: KeyboardEvent, capture: boolean, current: () => boolean): void;
}
declare function createWorldInputScope(): WorldInputScope;

declare const STANDARD_GAMEPAD_BUTTONS: readonly ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'Back', 'Start', 'LeftStick', 'RightStick', 'DPadUp', 'DPadDown', 'DPadLeft', 'DPadRight', 'Guide'];
type GamepadButtonName = typeof STANDARD_GAMEPAD_BUTTONS[number];
type WorldGamepadOptions = {
    enabled?: boolean;
    index?: number;
    deadzone?: number;
    lookSpeed?: number;
    mapping?: {
        axes?: Partial<Record<'leftX' | 'leftY' | 'rightX' | 'rightY', number>>;
        buttons?: Partial<Record<GamepadButtonName, number>>;
    };
    bindings?: Partial<Record<GamepadButtonName, keyof KeyboardState | null>>;
};
/** Maps focused browser input to a world's stable backend without owning a second frame loop. */
declare class WorldGamepadInput {
    private readonly backend;
    private readonly scope;
    private readonly eligible;
    private readonly source?;
    private readonly onManualMovement?;
    private options;
    private running;
    private disconnect;
    private ownership;
    private deviceId;
    private deviceMapping;
    private blocked;
    private blockedLeft;
    private blockedRight;
    private armed;
    private changes;
    private selectedIndex;
    private mappingSupported;
    private state;
    private scratchLeft;
    private scratchRight;
    private generation;
    private inputEpoch;
    constructor(backend: InputAdapter, scope: WorldInputScope, eligible: () => boolean, options?: WorldGamepadOptions, source?: GamepadSource | undefined, onManualMovement?: (() => void) | undefined);
    get lookSpeed(): number;
    configure(options: WorldGamepadOptions): void;
    resume(): void;
    suspend(): void;
    refresh(): void;
    getStats(): {
        active: boolean;
        connected: boolean;
        selectedIndex: number | null;
        mappingSupported: boolean;
        changes: number;
    };
    private copyOptions;
    private stop;
    private release;
    private publish;
    private sample;
}

type InputActionContext = {
    key: string;
    timestamp: number;
    sequence: number;
    source: 'dom' | 'backend';
};
type InputActionBinding = {
    key: string | (() => string | null | undefined);
    execute: (context: InputActionContext) => boolean | void;
    cooldownMs?: number;
};
/** One rising-edge consumer per action ID, shared by mounted views of a world. */
declare class WorldInputActions {
    private readonly backend;
    private readonly scope;
    private readonly now;
    private readonly actions;
    private readonly backendHeld;
    private readonly domHeld;
    private held;
    private blocked;
    private cleanup;
    private connected;
    private enabled;
    private generation;
    private sequence;
    private executions;
    private suppressed;
    constructor(backend: InputBackend, scope: WorldInputScope, enabled?: boolean, now?: () => number);
    register(id: string, definition: InputActionBinding): () => void;
    suspend(): void;
    resume(): void;
    getStats(): {
        active: boolean;
        actions: number;
        registrations: number;
        sequence: number;
        executions: number;
        suppressed: number;
    };
    private readKeyboard;
    private connect;
    private disconnect;
    private keyDown;
    private keyUp;
    private blur;
    private reconcile;
    private report;
    private attempt;
}

/** `cumulative` sources report the change since the last `reset`; `gauge` sources report the current value. */
type StatKind = 'cumulative' | 'gauge';
/** Hot paths keep the handle and do `counter.value += n`; nothing allocates per increment. */
type StatCounter = {
    value: number;
};
type EngineStatsSnapshot = Readonly<Record<string, number>>;
/**
 * Integer engine counters for the acceptance runner, tests and debug HUDs. Values that already exist elsewhere
 * (a clock's tick count, a scheduler's frame number) are registered as sources and read only on `snapshot`.
 */
declare class EngineStats {
    private readonly counters;
    private readonly sources;
    counter(name: string): StatCounter;
    /** Registers a value read at snapshot time. A later registration under the same name replaces it. */
    source(name: string, read: () => number, kind?: StatKind): () => void;
    snapshot(): EngineStatsSnapshot;
    /** Starts a new measurement window: counters return to zero and cumulative sources count from here. */
    reset(): void;
}

declare class EntityStateManager {
    private refs;
    private bodyPlaced;
    constructor();
    getActiveState(): ActiveStateType;
    getGameStates(): GameStatesType;
    getState(): EntityStateRefs;
    /** Records that an active body stands in this world; true when one did before, so the new body takes over from it. */
    claimActiveBody(): boolean;
    updateActiveState(updates: Partial<ActiveStateType>): void;
    updateGameStates(updates: Partial<GameStatesType>): void;
    resetActiveState(): void;
    resetGameStates(): void;
    reset(): void;
    dispose(): void;
}

declare abstract class ForceComponent {
    protected abstract config: PhysicsConfigType;
    abstract update(rigidBody: HandBody, delta: number): void;
}

type PhysicsWorldServices = {
    inputAdapter?: InputAdapter;
    navigation?: NavigationSystem;
    clickNavigation?: ClickNavigationRoute;
};
type PhysicsUpdateStage = 'full' | 'drive';
interface PhysicsUpdateArgs extends SystemUpdateArgs {
    calcProp: PhysicsCalcProps;
    physicsState: PhysicsState;
    stage?: PhysicsUpdateStage;
}
declare class PhysicsSystem extends AbstractSystem<PhysicsSystemState, PhysicsSystemMetrics, PhysicsSystemOptions, PhysicsUpdateArgs> {
    private directionComponent;
    private impulseComponent;
    private gravityComponent;
    private forceComponents;
    private isCurrentlyJumping;
    private lastJumpPressed;
    private lastMovingState;
    private lastRunningState;
    private readonly groundContact;
    private previousMode;
    private tempQuaternion;
    private tempEuler;
    private tempVector;
    private jumpScratch;
    private readonly config;
    constructor(config: PhysicsConfigType, options?: PhysicsSystemOptions, stateManager?: EntityStateManager, services?: PhysicsWorldServices);
    updateConfig(newConfig: Partial<PhysicsConfigType>): void;
    protected performUpdate(args: PhysicsUpdateArgs): void;
    protected createUpdateArgs(context: SystemContext): PhysicsUpdateArgs;
    protected updateMetrics(deltaTime: number): void;
    updateWithArgs(args: PhysicsUpdateArgs): void;
    calculate(calcProp: PhysicsCalcProps, physicsState: PhysicsState): void;
    drive(calcProp: PhysicsCalcProps, physicsState: PhysicsState): void;
    resolve(calcProp: PhysicsCalcProps, physicsState: PhysicsState): void;
    private applyDrive;
    private normalizeModeTransition;
    private applyModeRigidBodySettings;
    private checkGround;
    private checkMoving;
    private freezeInput;
    private resetJumpState;
    private calculateCharacter;
    private calculateVehicle;
    private calculateAirplane;
    addForceComponent(component: ForceComponent): void;
    applyForce(force: THREE.Vector3, rigidBody: HandBody): void;
    calculateMovement(input: {
        forward: boolean;
        backward: boolean;
        leftward: boolean;
        rightward: boolean;
        shift: boolean;
        space: boolean;
        isLookAround?: boolean;
    }, config: PhysicsConfigType, gameStates: GameStatesType, deltaTime: number, out?: THREE.Vector3): THREE.Vector3;
    calculateJump(config: PhysicsConfigType, gameStates: GameStatesType, isGrounded: boolean): THREE.Vector3;
    private updateForces;
    /**
     * Vector3 헬퍼 - 한 벡터를 다른 벡터로 복사
     */
    private copyVector3;
    protected onDispose(): void;
    /**
     * 조건부 상태 업데이트 - 변경된 경우에만 업데이트
     */
    private updateStateIfChanged;
}

type PhysicsBridgeEntity = {
    system: PhysicsSystem;
    dispose: () => void;
};
type PhysicsCommand = {
    type: 'updateConfig';
    data: Partial<PhysicsConfigType>;
};
type PhysicsSnapshot = ReturnType<PhysicsSystem['getState']> & {
    metrics: ReturnType<PhysicsSystem['getMetrics']>;
};
declare class PhysicsBridge extends CoreBridge<PhysicsBridgeEntity, PhysicsSnapshot, PhysicsCommand> {
    private readonly entitySnapshots;
    constructor();
    protected buildEngine(_: string, config: PhysicsConfigType, stateManager?: EntityStateManager, services?: PhysicsWorldServices): PhysicsBridgeEntity | null;
    protected executeCommand(entity: PhysicsBridgeEntity, command: PhysicsCommand, _id: string): void;
    protected createSnapshot(entity: PhysicsBridgeEntity): PhysicsSnapshot;
    updateEntity(id: string, args: PhysicsUpdateArgs): void;
    resolveEntity(id: string, args: PhysicsUpdateArgs): void;
}

interface MotionsPhysicsExtension {
    Bridge: typeof PhysicsBridge;
    createBridge: () => PhysicsBridge;
}
type MotionsInputExtension = InputBackendExtension;
interface MotionsRuntimeOptions {
    physicsExtensionId?: string;
    inputExtensionId?: string;
}
interface MotionsRuntimeService {
    create: (options?: MotionsRuntimeOptions) => MotionsRuntime;
    inputExtensionId?: string;
}
interface MotionsRuntime {
    physicsBridge: PhysicsBridge;
    inputAdapter: InputAdapter;
    events: PluginContext['events'];
    extensionIds: {
        physics: string;
        input: string;
    };
}
declare module '../plugins/index.js' {
    interface SystemExtensionMap {
        'physics.bridge': MotionsPhysicsExtension;
    }
    interface InputExtensionMap {
        'interaction.input': MotionsInputExtension;
    }
    interface ServiceExtensionMap {
        'motions.runtime': MotionsRuntimeService;
    }
}

interface NPCPart {
    id: string;
    type: 'body' | 'hair' | 'top' | 'bottom' | 'shoes' | 'glasses' | 'hat' | 'accessory' | 'weapon';
    category?: 'basic' | 'casual' | 'formal' | 'fantasy' | 'military';
    url: string;
    position?: [number, number, number];
    rotation?: [number, number, number];
    scale?: [number, number, number];
    color?: string;
    metadata?: {
        material?: string;
        texture?: string;
    };
}
interface NPCTemplate {
    id: string;
    name: string;
    description?: string;
    category: 'humanoid' | 'creature' | 'robot';
    fullModelUrl?: string;
    baseParts: NPCPart[];
    clothingParts: NPCPart[];
    accessoryParts?: NPCPart[];
    defaultAnimation?: string;
    defaultClothingSet?: string;
    /** Height in meters the body model is drawn at, measured once in its idle pose, feet on the ground. */
    height?: number;
    /** How the model's imported materials are adjusted; `'figure'` draws generated characters matte. Default `'keep'`. */
    materialPolicy?: ImportedMaterialPolicy;
}
interface ClothingSet {
    id: string;
    name: string;
    category: 'casual' | 'formal' | 'uniform' | 'fantasy' | 'sports';
    parts: NPCPart[];
    thumbnail?: string;
}
interface NPCNavigationState {
    waypoints: [number, number, number][];
    currentIndex: number;
    speed: number;
    state: 'idle' | 'moving' | 'arrived';
}
type NPCBrainMode = 'none' | 'scripted' | 'llm' | 'reinforcement';
interface NPCVolumeConfig {
    /** Total humanoid capsule height in meters. Defaults close to the player volume. */
    height: number;
    /** Capsule radius in meters. */
    radius: number;
    /** Extra proximity sensor radius for interaction/perception. */
    interactionRadius: number;
}
interface NPCBrainConfig {
    mode: NPCBrainMode;
    providerId?: string | undefined;
    policyId?: string | undefined;
    blueprintId?: string | undefined;
    prompt?: string;
    memory?: Record<string, RuntimeValue>;
    autoRespond?: boolean;
}
interface NPCPerceptionConfig {
    enabled: boolean;
    sightRadius: number;
    hearingRadius: number;
    fieldOfView?: number;
}
type NPCBehaviorMode = 'idle' | 'patrol' | 'wander';
interface NPCBehaviorConfig {
    mode: NPCBehaviorMode;
    speed: number;
    /** A patrol walks from its last waypoint back to its first; with `false` it walks back along its waypoints (pacing). */
    loop?: boolean;
    waypoints?: [number, number, number][];
    wanderRadius?: number;
    /** Wandering stays within `wanderRadius` of this point; without it, of where the NPC was placed. */
    home?: [number, number, number];
    waitSeconds?: number;
    /** Seconds it rests at the end of each route (a wander target, a patrol's end) before the next one. */
    pauseSeconds?: number;
    /** Radians a second it turns at; without it, it faces a new direction at once. */
    turnSpeed?: number;
    /** Stops and turns to whoever interacts with it. Default true. */
    faceOnInteract?: boolean;
    /** Radians it looks to either side now and then while it stands. */
    glance?: number;
    /** One-shot clips it plays now and then while standing, about every `everySeconds` (default 20). */
    gestures?: {
        clips: string[];
        everySeconds?: number;
    };
    /** One-shot clip it plays when someone interacts with it; a model without the clip hops. */
    greetAnimation?: string;
    /** Ground speed, in m/s, at which the move clip plays at its own rate; the rate follows `speed` (0.5–2×). */
    strideSpeed?: number;
    idleAnimation?: string;
    moveAnimation?: string;
    arriveAnimation?: string;
}
type NPCAction = {
    type: 'idle';
    animationId?: string;
} | {
    type: 'moveTo';
    target: [number, number, number];
    speed?: number;
    animationId?: string;
} | {
    type: 'patrol';
    waypoints: [number, number, number][];
    speed?: number;
    loop?: boolean;
    animationId?: string;
} | {
    type: 'wander';
    radius?: number;
    speed?: number;
    waitSeconds?: number;
} | {
    type: 'playAnimation';
    animationId: string;
    loop?: boolean;
    speed?: number;
} | {
    type: 'lookAt';
    target: [number, number, number];
} | {
    type: 'speak';
    text: string;
    duration?: number;
} | {
    type: 'interact';
    targetId: string;
} | {
    type: 'remember';
    key: string;
    value: RuntimeValue;
};
type NPCBrainBlueprintCondition = {
    type: 'always';
} | {
    type: 'navigationIdle';
} | {
    type: 'perceivedAny';
}
/** A target came into sight since the NPC's previous decision; `actorsOnly` ignores other NPCs. */
 | {
    type: 'perceivedEntered';
    actorsOnly?: boolean;
} | {
    type: 'memoryEquals';
    key: string;
    value: RuntimeValue;
};
type NPCBrainBlueprintTarget = {
    type: 'point';
    value: [number, number, number];
} | {
    type: 'self';
} | {
    type: 'nearestPerceived';
}
/** The nearest target that came into sight since the previous decision. */
 | {
    type: 'entered';
    actorsOnly?: boolean;
};
type NPCBrainBlueprintNode = {
    id: string;
    type: 'start';
    label?: string;
} | {
    id: string;
    type: 'condition';
    label?: string;
    condition: NPCBrainBlueprintCondition;
} | {
    id: string;
    type: 'action';
    label?: string;
    action: NPCAction | {
        type: 'moveToTarget';
        target: NPCBrainBlueprintTarget;
        speed?: number;
        animationId?: string;
    } | {
        type: 'lookAtTarget';
        target: NPCBrainBlueprintTarget;
    };
};
interface NPCBrainBlueprintEdge {
    id: string;
    source: string;
    target: string;
    branch?: 'true' | 'false' | 'next';
}
interface NPCBrainBlueprint {
    id: string;
    name: string;
    description?: string;
    nodes: NPCBrainBlueprintNode[];
    edges: NPCBrainBlueprintEdge[];
}
interface NPCObservationTarget {
    instanceId: string;
    name: string;
    position: [number, number, number];
    distance: number;
    brainMode: NPCBrainMode;
    /** Set for a non-NPC actor, such as the player, given to `NPCSimulation.setActor`. */
    actor?: boolean;
}
interface NPCObservation {
    instanceId: string;
    templateId: string;
    timestamp: number;
    position: [number, number, number];
    rotation: [number, number, number];
    currentAnimation: string;
    navigationState: NPCNavigationState['state'] | 'none';
    behaviorMode: NPCBehaviorMode;
    brainMode: NPCBrainMode;
    perceptionEnabled: boolean;
    perceived: NPCObservationTarget[];
    /** The point wandering stays around. */
    home?: [number, number, number];
    /** Ids perceived now that were not perceived at this NPC's previous decision. */
    entered?: string[];
    memory?: Record<string, RuntimeValue>;
}
interface NPCBrainDecision {
    source: NPCBrainMode | 'external' | 'blueprint';
    actions: NPCAction[];
    reason?: string;
}
/** One NPC's result of a decision tick; a tick's entries apply in a single store update. */
type NPCDecisionEntry = {
    instanceId: string;
    observation: NPCObservation;
    /** Recorded and executed only when it has actions. */
    decision?: NPCBrainDecision;
};
interface NPCInstance {
    id: string;
    templateId: string;
    name: string;
    position: [number, number, number];
    rotation: [number, number, number];
    scale: [number, number, number];
    currentAnimation?: string;
    currentClothingSetId?: string;
    customParts?: NPCPart[];
    volume?: NPCVolumeConfig;
    brain?: NPCBrainConfig;
    perception?: NPCPerceptionConfig;
    behavior?: NPCBehaviorConfig;
    navigation?: NPCNavigationState;
    metadata?: {
        modelUrl?: string;
        nameTag?: string;
        health?: number;
        level?: number;
        faction?: string;
        dialogue?: string[];
        lastInteractionTargetId?: string;
    };
    events?: NPCEvent[];
}
type NPCEventPayload = {
    type: 'dialogue';
    text: string;
    duration?: number;
} | {
    type: 'animation';
    animationId: string;
    loop?: boolean;
} | {
    type: 'sound';
    soundUrl: string;
    volume?: number;
} | {
    type: 'custom';
    data: RuntimeValue;
};
interface NPCEvent {
    id: string;
    type: 'onClick' | 'onHover' | 'onInteract' | 'onProximity';
    action: 'dialogue' | 'animation' | 'sound' | 'custom';
    payload?: NPCEventPayload;
}
interface NPCCategory {
    id: string;
    name: string;
    description?: string;
    templateIds: string[];
}
interface ClothingCategory {
    id: string;
    name: string;
    description?: string;
    clothingSetIds: string[];
}
interface NPCAnimation {
    id: string;
    name: string;
    url?: string;
    loop?: boolean;
    speed?: number;
}
interface NPCSystemState {
    templates: Map<string, NPCTemplate>;
    instances: Map<string, NPCInstance>;
    categories: Map<string, NPCCategory>;
    clothingSets: Map<string, ClothingSet>;
    clothingCategories: Map<string, ClothingCategory>;
    animations: Map<string, NPCAnimation>;
    brainBlueprints: Map<string, NPCBrainBlueprint>;
    selectedTemplateId?: string;
    selectedCategoryId?: string;
    selectedClothingSetId?: string;
    selectedClothingCategoryId?: string;
    selectedInstanceId?: string;
}

type NPCBrainAdapterContext = {
    instance: NPCInstance;
    observation: NPCObservation;
};
type NPCBrainAdapter = (context: NPCBrainAdapterContext) => NPCBrainDecision | undefined;
declare function createNPCBrainAdapterRegistry(): {
    readonly isActive: boolean;
    register(mode: NPCBrainMode, id: string, adapter: NPCBrainAdapter): () => void;
    resolve(brain: NPCBrainConfig | undefined): NPCBrainAdapter | undefined;
    suspend(): void;
    resume(): void;
    dispose(): void;
};
type NPCBrainAdapterRegistry = ReturnType<typeof createNPCBrainAdapterRegistry>;

type NPCActivity = 'idle' | 'walk' | 'work' | 'shop' | 'sleep' | 'fish' | 'eat' | 'play';
type NPCScheduleEntry = {
    startHour: number;
    endHour: number;
    position: [number, number, number];
    activity?: NPCActivity;
    dialogTreeId?: string;
    rotationY?: number;
    weekdays?: Weekday[];
    seasons?: GameTime['season'][];
};
type NPCSchedule = {
    npcId: string;
    defaultEntry?: Omit<NPCScheduleEntry, 'startHour' | 'endHour'>;
    entries: NPCScheduleEntry[];
};
type ActiveSlot = {
    position: [number, number, number];
    rotationY?: number;
    activity: NPCActivity;
    dialogTreeId?: string;
    source: NPCScheduleEntry | null;
};
declare class SchedulerRegistry {
    private map;
    private listeners;
    subscribe: (listener: () => void) => (() => void);
    private publish;
    register(schedule: NPCSchedule): void;
    unregister(npcId: string): void;
    get(npcId: string): NPCSchedule | undefined;
    resolve(npcId: string, time: GameTime): ActiveSlot | null;
    all(): NPCSchedule[];
    clear(): void;
}

type Point$1 = [number, number, number];

declare const SIMULATION_PHASES: readonly ['commands', 'simulation', 'physics', 'postSimulation', 'publish'];
type SimulationPhase = typeof SIMULATION_PHASES[number];
type FixedTick = {
    tick: number;
    deltaSeconds: number;
    elapsedSeconds: number;
};
/** `tick` is reused across ticks; copy its fields to keep them beyond `update`. */
type ClockSystem = {
    id: string;
    phase: SimulationPhase;
    priority?: number;
    update: (tick: Readonly<FixedTick>) => void;
};
/** Pure fixed-step scheduler shared by rendered and headless world drivers. No browser timer ownership. */
declare class FixedStepClock {
    readonly deltaSeconds: number;
    private readonly maxSubSteps;
    private readonly maxFrameSeconds;
    private registrations;
    private ordered;
    private nextOrder;
    private accumulator;
    private advancing;
    private tickNumber;
    private droppedSeconds;
    private readonly context;
    private readonly report;
    constructor(options?: {
        tickRate?: number;
        maxSubSteps?: number;
        maxFrameSeconds?: number;
        report?: ErrorReporter;
    });
    get tick(): number;
    get elapsedSeconds(): number;
    get interpolationAlpha(): number;
    get deferredSeconds(): number;
    get discardedSeconds(): number;
    get systemCount(): number;
    addSystem(system: ClockSystem): () => void;
    /** Multiple consumers of the same owner share one update. IDs owned by different systems conflict. */
    acquireSystem(system: ClockSystem, owner: object): () => void;
    advance(frameSeconds: number): number;
    /** Deterministic replay/server stepping deliberately bypasses the display catch-up budget. */
    stepTicks(count?: number): void;
    private runTick;
}

type AnimationFrameSource = {
    request: (callback: FrameRequestCallback) => number;
    cancel: (id: number) => void;
};
/** An external frame loop that advances the clock instead of the loop's own animation frame. */
type ClockFrameDriver = {
    advance: (seconds: number) => void;
    release: () => void;
};
/** Reference-counted presentation driver: one RAF callback regardless of the number of consumers. */
declare class AnimationClockLoop {
    readonly clock: FixedStepClock;
    private readonly frames;
    private references;
    private handle;
    private lastTimestamp;
    private generation;
    private leaseGeneration;
    private suspended;
    private drivers;
    constructor(clock: FixedStepClock, frames?: AnimationFrameSource);
    get consumerCount(): number;
    get ownerCount(): number;
    /**
     * Hands clock advancement to an external frame loop (the canvas), so fixed ticks run at a known point of the
     * rendered frame instead of in a separate animation frame. The first attached driver advances; the loop's own
     * animation frame stays off until every driver is released.
     */
    attachDriver(): ClockFrameDriver;
    acquire(): () => void;
    stop(): void;
    /** Runtime deactivation preserves mounted consumers so setup can resume them without a remount. */
    suspend(): void;
    resume(): void;
    private cancelFrame;
    private schedule;
    private frame;
}

type Point = [number, number, number];
type Vector = {
    x: number;
    y: number;
    z: number;
};
type Rotation = Vector & {
    w: number;
};
/** Minimal physics port; simulation does not import a React renderer or a physics binding. */
interface NPCBodyPort {
    isValid(): boolean;
    isKinematic(): boolean;
    setTranslation(position: Vector, wakeUp: boolean): void;
    setRotation(rotation: Rotation, wakeUp: boolean): void;
    setNextKinematicTranslation(position: Vector): void;
    setNextKinematicRotation(rotation: Rotation): void;
}
/** Store port for simulation and adapters, independent of Zustand/React. */
interface NPCSimulationStore {
    getState(): {
        instances: Map<string, NPCInstance>;
        brainBlueprints: Map<string, NPCBrainBlueprint>;
        /** Moves to the next waypoint and records where the NPC stands, in one update. */
        advanceNavigation(id: string, position: Point): void;
        executeInstanceActions(id: string, actions: NPCAction[]): void;
        /** Applies the actions of a whole decision tick in one update; stores without it get per-NPC updates. */
        applyNPCDecisions?(entries: ReadonlyArray<NPCDecisionEntry>): void;
    };
    subscribe(listener: () => void): () => void;
}

/** A one-shot the NPC's model plays; `at` is the clock time it started, which tells repeats apart. */
type NPCGesture = {
    clip: string;
    at: number;
    greeting: boolean;
};
/** Authoritative NPC motion and decisions outlive presentation/LOD. Pose writes never notify React per tick. */
declare class NPCSimulation {
    private readonly store;
    private readonly loop;
    private readonly options;
    private poses;
    private routes;
    private bodies;
    private unsubscribe;
    private releaseClock;
    private releaseSystem;
    private dirty;
    private owners;
    private active;
    private euler;
    private rotation;
    private translation;
    private perception;
    private views;
    private records;
    private recordListeners;
    private speech;
    private speechChanges;
    private gestures;
    private gestureChanges;
    private now;
    /** Non-NPC targets NPCs perceive, such as the player; never decided for, stored or saved. */
    private actors;
    private navigation;
    private movedPoses;
    /** Advances whenever a simulated pose moves; saves use it because moved poses are not in the store. */
    get poseRevision(): number;
    constructor(store: NPCSimulationStore, loop: AnimationClockLoop, options?: {
        adapters?: NPCBrainAdapterRegistry;
        scoped?: boolean;
        /** Routes NPC movement around walls once its grid is ready. */
        navigation?: NavigationSystem;
    });
    /** Compatibility ownership for legacy components without a runtime provider. */
    acquire(): () => void;
    resume(): void;
    suspend(): void;
    private syncClock;
    private reconcile;
    private livePose;
    getPose(id: string): Readonly<{
        position: Point$1;
        rotation: Point$1;
    }> | undefined;
    /** Advances whenever this NPC's pose moves or turns, so a view redraws or wakes only then. */
    getPoseRevision(id: string): number;
    /** Owned snapshot for perception and persistence; callers cannot mutate live pose buffers. */
    snapshotInstances(): Map<string, NPCInstance>;
    /** Routes later movement on `navigation`. Call it again after the grid changes, so routes are planned anew. */
    setNavigation(navigation: NavigationSystem | undefined): void;
    /** Clock seconds of the next decision, gesture, or end of speech or attention; a paused presentation may sleep until then. */
    nextEventAt(): number | undefined;
    /** Adds or moves an actor NPCs can see, such as the player. Its id must not be an NPC id. */
    setActor(id: string, name: string, position: readonly [number, number, number]): void;
    removeActor(id: string): void;
    /** The NPC's last observation and decision. Neither is stored or saved; editors read them here. */
    getRecord(id: string): Readonly<NPCDecisionEntry> | undefined;
    /** Shows `text` above the NPC for `duration` seconds of simulation time. Speech is never stored or saved. */
    speak(id: string, text: string, duration?: number): void;
    /** What the NPC is saying now; `until` is in the clock's elapsed seconds. */
    getSpeech(id: string): Readonly<{
        text: string;
        until: number;
    }> | undefined;
    /** Advances whenever speech starts or ends, so presentation redraws bubbles only then. */
    get speechRevision(): number;
    /** Has the NPC's model play the one-shot `clip`. Gestures are never stored or saved. */
    gesture(id: string, clip: string, greeting?: boolean): void;
    /** The NPC's latest gesture; a model shows each one once, telling repeats apart by `at`. */
    getGesture(id: string): Readonly<NPCGesture> | undefined;
    /** Advances with every gesture, so presentation looks for new ones only then. */
    get gestureRevision(): number;
    /**
     * Someone at `from` interacts with the NPC. Unless its behavior turns `faceOnInteract` off, it stops and turns to
     * them within about 0.3 s, staying so for a few seconds or until it finishes speaking; it plays its `greetAnimation`.
     */
    greet(id: string, from?: readonly [number, number, number]): void;
    /** Whether the NPC stands turned to whoever last interacted with it, its route on hold. */
    isAttending(id: string): boolean;
    subscribeRecords(listener: () => void): () => void;
    /** Store instances at their live poses, rebuilt only for NPCs that moved or changed since the last decision tick. */
    private perceptionView;
    bindBody(id: string, body: NPCBodyPort): () => void;
    private writeTranslation;
    private writeRotation;
    private update;
    /** Turns the NPC toward `target` from where it stands, at its turn speed; walking turns it again toward its next step. */
    face(id: string, target: readonly [number, number, number]): void;
    /** Turns toward the heading, glancing aside now and then while it stands, at its turn speed; without one it snaps. */
    private turn;
    /** While it stands, now and then plays one of its `gestures`, at times and in an order every client draws alike. */
    private idleGesture;
    /** The points to walk toward waypoint `index` (`routeSteps`), kept until the NPC moves on; a waypoint without any is skipped. */
    private route;
    private move;
}

type ReinforcementAdapterConfig = {
    /** Policy server URL. Empty (the default) sends nothing and NPCs use the scripted fallback. */
    endpoint: string;
    apiKey?: string;
    timeoutMs: number;
    minRequestIntervalMs: number;
    headers?: Record<string, string>;
    fallbackToScriptedBehavior: boolean;
};
type ReinforcementAdapterOptions = {
    config?: Partial<ReinforcementAdapterConfig>;
    fetch?: typeof globalThis.fetch;
    /** Monotonic wall time for I/O throttling and response age, independent of simulation pause/rewind. */
    now?: () => number;
    isCurrent?: (context: NPCBrainAdapterContext) => boolean;
    active?: boolean;
};
declare function createReinforcementAdapter(options?: ReinforcementAdapterOptions): {
    adapter: NPCBrainAdapter;
    configure: (updates: Partial<ReinforcementAdapterConfig>) => {
        /** Policy server URL. Empty (the default) sends nothing and NPCs use the scripted fallback. */
        endpoint: string;
        apiKey?: string;
        timeoutMs: number;
        minRequestIntervalMs: number;
        fallbackToScriptedBehavior: boolean;
        headers: {
            [x: string]: string;
        };
    };
    getConfig: () => {
        /** Policy server URL. Empty (the default) sends nothing and NPCs use the scripted fallback. */
        endpoint: string;
        apiKey?: string;
        timeoutMs: number;
        minRequestIntervalMs: number;
        fallbackToScriptedBehavior: boolean;
        headers: {
            [x: string]: string;
        };
    };
    release: (instanceId?: string) => void;
    suspend(): void;
    resume(): void;
    dispose(): void;
    getStats(): {
        active: boolean;
        instances: number;
        pending: number;
        queued: number;
        requests: number;
        discardedResponses: number;
        invalidResponses: number;
        timedOutRequests: number;
        failures: number;
    };
};
type ReinforcementAdapter = ReturnType<typeof createReinforcementAdapter>;

interface NPCStore extends NPCSystemState {
    initialized: boolean;
    initializeDefaults: () => void;
    previewAccessories: {
        hat?: string;
        glasses?: string;
    };
    setPreviewAccessory: (type: 'hat' | 'glasses', id: string | undefined) => void;
    addTemplate: (template: NPCTemplate) => void;
    updateTemplate: (id: string, updates: Partial<NPCTemplate>) => void;
    removeTemplate: (id: string) => void;
    addInstance: (instance: NPCInstance) => void;
    updateInstance: (id: string, updates: Partial<NPCInstance>) => void;
    removeInstance: (id: string) => void;
    addCategory: (category: NPCCategory) => void;
    updateCategory: (id: string, updates: Partial<NPCCategory>) => void;
    removeCategory: (id: string) => void;
    addClothingSet: (set: ClothingSet) => void;
    updateClothingSet: (id: string, updates: Partial<ClothingSet>) => void;
    removeClothingSet: (id: string) => void;
    addClothingCategory: (category: ClothingCategory) => void;
    updateClothingCategory: (id: string, updates: Partial<ClothingCategory>) => void;
    removeClothingCategory: (id: string) => void;
    addAnimation: (animation: NPCAnimation) => void;
    updateAnimation: (id: string, updates: Partial<NPCAnimation>) => void;
    removeAnimation: (id: string) => void;
    addBrainBlueprint: (blueprint: NPCBrainBlueprint) => void;
    updateBrainBlueprint: (id: string, updates: Partial<NPCBrainBlueprint>) => void;
    removeBrainBlueprint: (id: string) => void;
    setSelectedTemplate: (id: string) => void;
    setSelectedCategory: (id: string) => void;
    setSelectedInstance: (id: string) => void;
    setSelectedClothingSet: (id: string) => void;
    setSelectedClothingCategory: (id: string) => void;
    createInstanceFromTemplate: (templateId: string, position: [number, number, number]) => void;
    updateInstancePart: (instanceId: string, partId: string, updates: Partial<NPCPart>) => void;
    changeInstanceClothing: (instanceId: string, clothingSetId: string) => void;
    updateInstanceVolume: (instanceId: string, volume: Partial<NPCVolumeConfig>) => void;
    updateInstanceBrain: (instanceId: string, brain: Partial<NPCBrainConfig>) => void;
    updateInstancePerception: (instanceId: string, perception: Partial<NPCPerceptionConfig>) => void;
    updateInstanceBehavior: (instanceId: string, behavior: Partial<NPCBehaviorConfig>) => void;
    /** Executes the actions of a decision tick's decisions in one update; entries without a decision are skipped. */
    applyNPCDecisions: (entries: ReadonlyArray<NPCDecisionEntry>) => void;
    executeInstanceAction: (instanceId: string, action: NPCAction) => void;
    executeInstanceActions: (instanceId: string, actions: NPCAction[]) => void;
    addInstanceEvent: (instanceId: string, event: NPCEvent) => void;
    removeInstanceEvent: (instanceId: string, eventId: string) => void;
    setNavigation: (instanceId: string, waypoints: [number, number, number][], speed?: number) => void;
    /** Moves to the next waypoint; `position`, when given, is where the NPC stands, in the same update. */
    advanceNavigation: (instanceId: string, position?: [number, number, number]) => void;
    clearNavigation: (instanceId: string) => void;
    updateNavigationPosition: (instanceId: string, position: [number, number, number]) => void;
}

declare function createNPCStore(options?: {
    onInvalidateBrain?: (id?: string) => void;
}): zustand.UseBoundStore<Omit<zustand.StoreApi<NPCStore>, "setState"> & {
    setState(nextStateOrUpdater: NPCStore | Partial<NPCStore> | ((state: {
        templates: Map<string, {
            id: string;
            name: string;
            description?: string;
            category: 'humanoid' | 'creature' | 'robot';
            fullModelUrl?: string;
            baseParts: {
                id: string;
                type: 'body' | 'hair' | 'top' | 'bottom' | 'shoes' | 'glasses' | 'hat' | 'accessory' | 'weapon';
                category?: 'basic' | 'casual' | 'formal' | 'fantasy' | 'military';
                url: string;
                position?: [number, number, number];
                rotation?: [number, number, number];
                scale?: [number, number, number];
                color?: string;
                metadata?: {
                    material?: string;
                    texture?: string;
                };
            }[];
            clothingParts: {
                id: string;
                type: 'body' | 'hair' | 'top' | 'bottom' | 'shoes' | 'glasses' | 'hat' | 'accessory' | 'weapon';
                category?: 'basic' | 'casual' | 'formal' | 'fantasy' | 'military';
                url: string;
                position?: [number, number, number];
                rotation?: [number, number, number];
                scale?: [number, number, number];
                color?: string;
                metadata?: {
                    material?: string;
                    texture?: string;
                };
            }[];
            accessoryParts?: {
                id: string;
                type: 'body' | 'hair' | 'top' | 'bottom' | 'shoes' | 'glasses' | 'hat' | 'accessory' | 'weapon';
                category?: 'basic' | 'casual' | 'formal' | 'fantasy' | 'military';
                url: string;
                position?: [number, number, number];
                rotation?: [number, number, number];
                scale?: [number, number, number];
                color?: string;
                metadata?: {
                    material?: string;
                    texture?: string;
                };
            }[];
            defaultAnimation?: string;
            defaultClothingSet?: string;
            height?: number;
            materialPolicy?: ImportedMaterialPolicy;
        }>;
        instances: Map<string, {
            id: string;
            templateId: string;
            name: string;
            position: [number, number, number];
            rotation: [number, number, number];
            scale: [number, number, number];
            currentAnimation?: string;
            currentClothingSetId?: string;
            customParts?: {
                id: string;
                type: 'body' | 'hair' | 'top' | 'bottom' | 'shoes' | 'glasses' | 'hat' | 'accessory' | 'weapon';
                category?: 'basic' | 'casual' | 'formal' | 'fantasy' | 'military';
                url: string;
                position?: [number, number, number];
                rotation?: [number, number, number];
                scale?: [number, number, number];
                color?: string;
                metadata?: {
                    material?: string;
                    texture?: string;
                };
            }[];
            volume?: {
                height: number;
                radius: number;
                interactionRadius: number;
            };
            brain?: {
                mode: NPCBrainMode;
                providerId?: string | undefined;
                policyId?: string | undefined;
                blueprintId?: string | undefined;
                prompt?: string;
                memory?: {
                    [x: string]: RuntimeValue;
                };
                autoRespond?: boolean;
            };
            perception?: {
                enabled: boolean;
                sightRadius: number;
                hearingRadius: number;
                fieldOfView?: number;
            };
            behavior?: {
                mode: NPCBehaviorMode;
                speed: number;
                loop?: boolean;
                waypoints?: [number, number, number][];
                wanderRadius?: number;
                home?: [number, number, number];
                waitSeconds?: number;
                pauseSeconds?: number;
                turnSpeed?: number;
                faceOnInteract?: boolean;
                glance?: number;
                gestures?: {
                    clips: string[];
                    everySeconds?: number;
                };
                greetAnimation?: string;
                strideSpeed?: number;
                idleAnimation?: string;
                moveAnimation?: string;
                arriveAnimation?: string;
            };
            navigation?: {
                waypoints: [number, number, number][];
                currentIndex: number;
                speed: number;
                state: 'idle' | 'moving' | 'arrived';
            };
            metadata?: {
                modelUrl?: string;
                nameTag?: string;
                health?: number;
                level?: number;
                faction?: string;
                dialogue?: string[];
                lastInteractionTargetId?: string;
            };
            events?: {
                id: string;
                type: 'onClick' | 'onHover' | 'onInteract' | 'onProximity';
                action: 'dialogue' | 'animation' | 'sound' | 'custom';
                payload?: NPCEventPayload;
            }[];
        }>;
        categories: Map<string, {
            id: string;
            name: string;
            description?: string;
            templateIds: string[];
        }>;
        clothingSets: Map<string, {
            id: string;
            name: string;
            category: 'casual' | 'formal' | 'uniform' | 'fantasy' | 'sports';
            parts: {
                id: string;
                type: 'body' | 'hair' | 'top' | 'bottom' | 'shoes' | 'glasses' | 'hat' | 'accessory' | 'weapon';
                category?: 'basic' | 'casual' | 'formal' | 'fantasy' | 'military';
                url: string;
                position?: [number, number, number];
                rotation?: [number, number, number];
                scale?: [number, number, number];
                color?: string;
                metadata?: {
                    material?: string;
                    texture?: string;
                };
            }[];
            thumbnail?: string;
        }>;
        clothingCategories: Map<string, {
            id: string;
            name: string;
            description?: string;
            clothingSetIds: string[];
        }>;
        animations: Map<string, {
            id: string;
            name: string;
            url?: string;
            loop?: boolean;
            speed?: number;
        }>;
        brainBlueprints: Map<string, {
            id: string;
            name: string;
            description?: string;
            nodes: ({
                id: string;
                type: 'start';
                label?: string;
            } | {
                id: string;
                type: 'condition';
                label?: string;
                condition: NPCBrainBlueprintCondition;
            } | {
                id: string;
                type: 'action';
                label?: string;
                action: NPCAction | {
                    type: 'moveToTarget';
                    target: NPCBrainBlueprintTarget;
                    speed?: number;
                    animationId?: string;
                } | {
                    type: 'lookAtTarget';
                    target: NPCBrainBlueprintTarget;
                };
            })[];
            edges: {
                id: string;
                source: string;
                target: string;
                branch?: 'true' | 'false' | 'next';
            }[];
        }>;
        selectedTemplateId?: string;
        selectedCategoryId?: string;
        selectedClothingSetId?: string;
        selectedClothingCategoryId?: string;
        selectedInstanceId?: string;
        initialized: boolean;
        initializeDefaults: () => void;
        previewAccessories: {
            hat?: string;
            glasses?: string;
        };
        setPreviewAccessory: (type: 'hat' | 'glasses', id: string | undefined) => void;
        addTemplate: (template: NPCTemplate) => void;
        updateTemplate: (id: string, updates: Partial<NPCTemplate>) => void;
        removeTemplate: (id: string) => void;
        addInstance: (instance: NPCInstance) => void;
        updateInstance: (id: string, updates: Partial<NPCInstance>) => void;
        removeInstance: (id: string) => void;
        addCategory: (category: NPCCategory) => void;
        updateCategory: (id: string, updates: Partial<NPCCategory>) => void;
        removeCategory: (id: string) => void;
        addClothingSet: (set: ClothingSet) => void;
        updateClothingSet: (id: string, updates: Partial<ClothingSet>) => void;
        removeClothingSet: (id: string) => void;
        addClothingCategory: (category: ClothingCategory) => void;
        updateClothingCategory: (id: string, updates: Partial<ClothingCategory>) => void;
        removeClothingCategory: (id: string) => void;
        addAnimation: (animation: NPCAnimation) => void;
        updateAnimation: (id: string, updates: Partial<NPCAnimation>) => void;
        removeAnimation: (id: string) => void;
        addBrainBlueprint: (blueprint: NPCBrainBlueprint) => void;
        updateBrainBlueprint: (id: string, updates: Partial<NPCBrainBlueprint>) => void;
        removeBrainBlueprint: (id: string) => void;
        setSelectedTemplate: (id: string) => void;
        setSelectedCategory: (id: string) => void;
        setSelectedInstance: (id: string) => void;
        setSelectedClothingSet: (id: string) => void;
        setSelectedClothingCategory: (id: string) => void;
        createInstanceFromTemplate: (templateId: string, position: [number, number, number]) => void;
        updateInstancePart: (instanceId: string, partId: string, updates: Partial<NPCPart>) => void;
        changeInstanceClothing: (instanceId: string, clothingSetId: string) => void;
        updateInstanceVolume: (instanceId: string, volume: Partial<NPCVolumeConfig>) => void;
        updateInstanceBrain: (instanceId: string, brain: Partial<NPCBrainConfig>) => void;
        updateInstancePerception: (instanceId: string, perception: Partial<NPCPerceptionConfig>) => void;
        updateInstanceBehavior: (instanceId: string, behavior: Partial<NPCBehaviorConfig>) => void;
        applyNPCDecisions: (entries: ReadonlyArray<NPCDecisionEntry>) => void;
        executeInstanceAction: (instanceId: string, action: NPCAction) => void;
        executeInstanceActions: (instanceId: string, actions: NPCAction[]) => void;
        addInstanceEvent: (instanceId: string, event: NPCEvent) => void;
        removeInstanceEvent: (instanceId: string, eventId: string) => void;
        setNavigation: (instanceId: string, waypoints: [number, number, number][], speed?: number) => void;
        advanceNavigation: (instanceId: string, position?: [number, number, number]) => void;
        clearNavigation: (instanceId: string) => void;
        updateNavigationPosition: (instanceId: string, position: [number, number, number]) => void;
    }) => void), shouldReplace?: false): void;
    setState(nextStateOrUpdater: NPCStore | ((state: {
        templates: Map<string, {
            id: string;
            name: string;
            description?: string;
            category: 'humanoid' | 'creature' | 'robot';
            fullModelUrl?: string;
            baseParts: {
                id: string;
                type: 'body' | 'hair' | 'top' | 'bottom' | 'shoes' | 'glasses' | 'hat' | 'accessory' | 'weapon';
                category?: 'basic' | 'casual' | 'formal' | 'fantasy' | 'military';
                url: string;
                position?: [number, number, number];
                rotation?: [number, number, number];
                scale?: [number, number, number];
                color?: string;
                metadata?: {
                    material?: string;
                    texture?: string;
                };
            }[];
            clothingParts: {
                id: string;
                type: 'body' | 'hair' | 'top' | 'bottom' | 'shoes' | 'glasses' | 'hat' | 'accessory' | 'weapon';
                category?: 'basic' | 'casual' | 'formal' | 'fantasy' | 'military';
                url: string;
                position?: [number, number, number];
                rotation?: [number, number, number];
                scale?: [number, number, number];
                color?: string;
                metadata?: {
                    material?: string;
                    texture?: string;
                };
            }[];
            accessoryParts?: {
                id: string;
                type: 'body' | 'hair' | 'top' | 'bottom' | 'shoes' | 'glasses' | 'hat' | 'accessory' | 'weapon';
                category?: 'basic' | 'casual' | 'formal' | 'fantasy' | 'military';
                url: string;
                position?: [number, number, number];
                rotation?: [number, number, number];
                scale?: [number, number, number];
                color?: string;
                metadata?: {
                    material?: string;
                    texture?: string;
                };
            }[];
            defaultAnimation?: string;
            defaultClothingSet?: string;
            height?: number;
            materialPolicy?: ImportedMaterialPolicy;
        }>;
        instances: Map<string, {
            id: string;
            templateId: string;
            name: string;
            position: [number, number, number];
            rotation: [number, number, number];
            scale: [number, number, number];
            currentAnimation?: string;
            currentClothingSetId?: string;
            customParts?: {
                id: string;
                type: 'body' | 'hair' | 'top' | 'bottom' | 'shoes' | 'glasses' | 'hat' | 'accessory' | 'weapon';
                category?: 'basic' | 'casual' | 'formal' | 'fantasy' | 'military';
                url: string;
                position?: [number, number, number];
                rotation?: [number, number, number];
                scale?: [number, number, number];
                color?: string;
                metadata?: {
                    material?: string;
                    texture?: string;
                };
            }[];
            volume?: {
                height: number;
                radius: number;
                interactionRadius: number;
            };
            brain?: {
                mode: NPCBrainMode;
                providerId?: string | undefined;
                policyId?: string | undefined;
                blueprintId?: string | undefined;
                prompt?: string;
                memory?: {
                    [x: string]: RuntimeValue;
                };
                autoRespond?: boolean;
            };
            perception?: {
                enabled: boolean;
                sightRadius: number;
                hearingRadius: number;
                fieldOfView?: number;
            };
            behavior?: {
                mode: NPCBehaviorMode;
                speed: number;
                loop?: boolean;
                waypoints?: [number, number, number][];
                wanderRadius?: number;
                home?: [number, number, number];
                waitSeconds?: number;
                pauseSeconds?: number;
                turnSpeed?: number;
                faceOnInteract?: boolean;
                glance?: number;
                gestures?: {
                    clips: string[];
                    everySeconds?: number;
                };
                greetAnimation?: string;
                strideSpeed?: number;
                idleAnimation?: string;
                moveAnimation?: string;
                arriveAnimation?: string;
            };
            navigation?: {
                waypoints: [number, number, number][];
                currentIndex: number;
                speed: number;
                state: 'idle' | 'moving' | 'arrived';
            };
            metadata?: {
                modelUrl?: string;
                nameTag?: string;
                health?: number;
                level?: number;
                faction?: string;
                dialogue?: string[];
                lastInteractionTargetId?: string;
            };
            events?: {
                id: string;
                type: 'onClick' | 'onHover' | 'onInteract' | 'onProximity';
                action: 'dialogue' | 'animation' | 'sound' | 'custom';
                payload?: NPCEventPayload;
            }[];
        }>;
        categories: Map<string, {
            id: string;
            name: string;
            description?: string;
            templateIds: string[];
        }>;
        clothingSets: Map<string, {
            id: string;
            name: string;
            category: 'casual' | 'formal' | 'uniform' | 'fantasy' | 'sports';
            parts: {
                id: string;
                type: 'body' | 'hair' | 'top' | 'bottom' | 'shoes' | 'glasses' | 'hat' | 'accessory' | 'weapon';
                category?: 'basic' | 'casual' | 'formal' | 'fantasy' | 'military';
                url: string;
                position?: [number, number, number];
                rotation?: [number, number, number];
                scale?: [number, number, number];
                color?: string;
                metadata?: {
                    material?: string;
                    texture?: string;
                };
            }[];
            thumbnail?: string;
        }>;
        clothingCategories: Map<string, {
            id: string;
            name: string;
            description?: string;
            clothingSetIds: string[];
        }>;
        animations: Map<string, {
            id: string;
            name: string;
            url?: string;
            loop?: boolean;
            speed?: number;
        }>;
        brainBlueprints: Map<string, {
            id: string;
            name: string;
            description?: string;
            nodes: ({
                id: string;
                type: 'start';
                label?: string;
            } | {
                id: string;
                type: 'condition';
                label?: string;
                condition: NPCBrainBlueprintCondition;
            } | {
                id: string;
                type: 'action';
                label?: string;
                action: NPCAction | {
                    type: 'moveToTarget';
                    target: NPCBrainBlueprintTarget;
                    speed?: number;
                    animationId?: string;
                } | {
                    type: 'lookAtTarget';
                    target: NPCBrainBlueprintTarget;
                };
            })[];
            edges: {
                id: string;
                source: string;
                target: string;
                branch?: 'true' | 'false' | 'next';
            }[];
        }>;
        selectedTemplateId?: string;
        selectedCategoryId?: string;
        selectedClothingSetId?: string;
        selectedClothingCategoryId?: string;
        selectedInstanceId?: string;
        initialized: boolean;
        initializeDefaults: () => void;
        previewAccessories: {
            hat?: string;
            glasses?: string;
        };
        setPreviewAccessory: (type: 'hat' | 'glasses', id: string | undefined) => void;
        addTemplate: (template: NPCTemplate) => void;
        updateTemplate: (id: string, updates: Partial<NPCTemplate>) => void;
        removeTemplate: (id: string) => void;
        addInstance: (instance: NPCInstance) => void;
        updateInstance: (id: string, updates: Partial<NPCInstance>) => void;
        removeInstance: (id: string) => void;
        addCategory: (category: NPCCategory) => void;
        updateCategory: (id: string, updates: Partial<NPCCategory>) => void;
        removeCategory: (id: string) => void;
        addClothingSet: (set: ClothingSet) => void;
        updateClothingSet: (id: string, updates: Partial<ClothingSet>) => void;
        removeClothingSet: (id: string) => void;
        addClothingCategory: (category: ClothingCategory) => void;
        updateClothingCategory: (id: string, updates: Partial<ClothingCategory>) => void;
        removeClothingCategory: (id: string) => void;
        addAnimation: (animation: NPCAnimation) => void;
        updateAnimation: (id: string, updates: Partial<NPCAnimation>) => void;
        removeAnimation: (id: string) => void;
        addBrainBlueprint: (blueprint: NPCBrainBlueprint) => void;
        updateBrainBlueprint: (id: string, updates: Partial<NPCBrainBlueprint>) => void;
        removeBrainBlueprint: (id: string) => void;
        setSelectedTemplate: (id: string) => void;
        setSelectedCategory: (id: string) => void;
        setSelectedInstance: (id: string) => void;
        setSelectedClothingSet: (id: string) => void;
        setSelectedClothingCategory: (id: string) => void;
        createInstanceFromTemplate: (templateId: string, position: [number, number, number]) => void;
        updateInstancePart: (instanceId: string, partId: string, updates: Partial<NPCPart>) => void;
        changeInstanceClothing: (instanceId: string, clothingSetId: string) => void;
        updateInstanceVolume: (instanceId: string, volume: Partial<NPCVolumeConfig>) => void;
        updateInstanceBrain: (instanceId: string, brain: Partial<NPCBrainConfig>) => void;
        updateInstancePerception: (instanceId: string, perception: Partial<NPCPerceptionConfig>) => void;
        updateInstanceBehavior: (instanceId: string, behavior: Partial<NPCBehaviorConfig>) => void;
        applyNPCDecisions: (entries: ReadonlyArray<NPCDecisionEntry>) => void;
        executeInstanceAction: (instanceId: string, action: NPCAction) => void;
        executeInstanceActions: (instanceId: string, actions: NPCAction[]) => void;
        addInstanceEvent: (instanceId: string, event: NPCEvent) => void;
        removeInstanceEvent: (instanceId: string, eventId: string) => void;
        setNavigation: (instanceId: string, waypoints: [number, number, number][], speed?: number) => void;
        advanceNavigation: (instanceId: string, position?: [number, number, number]) => void;
        clearNavigation: (instanceId: string) => void;
        updateNavigationPosition: (instanceId: string, position: [number, number, number]) => void;
    }) => void), shouldReplace: true): void;
}>;
type NPCStoreApi = ReturnType<typeof createNPCStore>;

type RoomVisibilityState = {
    rooms: Map<string, RoomDescriptor>;
    portals: Map<string, RoomPortalDescriptor>;
    currentRoomId: string | null;
    visibleRoomIds: Set<string>;
    initializedSceneId: SceneId | null;
    registerRoom: (room: RoomDescriptor) => void;
    unregisterRoom: (roomId: string) => void;
    registerPortal: (portal: RoomPortalDescriptor) => void;
    unregisterPortal: (portalId: string) => void;
    setVisibleRooms: (sceneId: SceneId, currentRoomId: string | null, visibleRoomIds: Set<string>) => void;
    reset: () => void;
};
declare function createRoomVisibilityStore(): zustand.UseBoundStore<zustand.StoreApi<RoomVisibilityState>>;
type RoomVisibilityStore = ReturnType<typeof createRoomVisibilityStore>;

type TimeListener = (event: {
    kind: 'newDay' | 'newHour';
    time: GameTime;
}) => void;
type TimeState = {
    mode: TimeMode;
    scale: number;
    startEpochMs: number;
    /** Game minutes at the last published minute change. Read `exactMinutes()` for the running fraction. */
    totalMinutes: number;
    paused: boolean;
    /** Changes only when restoring a snapshot, so observers can distinguish restoration from gameplay. */
    hydrationRevision: number;
    time: GameTime;
    listeners: Set<TimeListener>;
    tick: (realDeltaMs: number) => void;
    /** Running game minutes including the fraction since the last publish. Not reactive. */
    exactMinutes: () => number;
    setScale: (scale: number) => void;
    setMode: (mode: TimeMode) => void;
    setTotalMinutes: (totalMinutes: number) => void;
    pause: () => void;
    resume: () => void;
    addListener: (l: TimeListener) => () => void;
    serialize: () => TimeSerialized;
    hydrate: (s: TimeSerialized | null | undefined) => void;
    prepareHydrate: (data: TimeSerialized | null | undefined) => () => void;
};
declare function createTimeStore(): zustand.UseBoundStore<zustand.StoreApi<TimeState>>;
type TimeStore = ReturnType<typeof createTimeStore>;

type State$1 = {
    current: WeatherEntry | null;
    history: WeatherEntry[];
    rollForDay: (day: number, season?: string) => WeatherEntry;
    setWeather: (kind: WeatherKind, intensity?: number, day?: number) => void;
    isPrecipitating: () => boolean;
    fishingBonus: () => number;
    bugBonus: () => number;
    serialize: () => WeatherSerialized;
    hydrate: (data: WeatherSerialized | null | undefined) => void;
    prepareHydrate: (data: WeatherSerialized | null | undefined) => () => void;
};
declare function createWeatherStore(): zustand.UseBoundStore<zustand.StoreApi<State$1>>;
type WeatherStore = ReturnType<typeof createWeatherStore>;
declare const useWeatherStore: zustand.UseBoundStore<zustand.StoreApi<State$1>>;

type WorldObject = {
    id: string;
    position: THREE.Vector3;
    rotation: THREE.Euler;
    scale: THREE.Vector3;
    type: string;
    metadata?: RuntimeRecord;
    /** World-space bounds. Submit geometry/transform changes through updateObject. */
    boundingBox?: THREE.Box3 | undefined;
    isActive?: boolean;
    canInteract?: boolean;
};
type InteractionEvent = {
    type: 'collision' | 'proximity' | 'custom';
    object1Id: string;
    object2Id?: string;
    timestamp: number;
    data?: RuntimeRecord;
};
declare class WorldSystem implements BaseSystem {
    private revision;
    getRevision(): number;
    private objects;
    private interactionEvents;
    private spatial;
    private bounds;
    private ray;
    private rayBounds;
    private rayEnd;
    private nearestPoint;
    private tempVector;
    private nearbyIds;
    private nearbyIds2;
    init(): Promise<void>;
    update(context: SystemContext): void;
    dispose(): void;
    addObject(object: WorldObject): void;
    removeObject(id: string): boolean;
    getObject(id: string): WorldObject | undefined;
    getAllObjects(): WorldObject[];
    getObjectsByType(type: WorldObject['type']): WorldObject[];
    updateObject(id: string, updates: Partial<WorldObject>): boolean;
    getObjectsInRadius(center: THREE.Vector3, radius: number): WorldObject[];
    checkCollisions(objectId: string): WorldObject[];
    processInteraction(event: InteractionEvent): void;
    getRecentEvents(timeWindow?: number): InteractionEvent[];
    clearEvents(): void;
    raycast(origin: THREE.Vector3, direction: THREE.Vector3, maxDistance?: number): {
        object: WorldObject;
        distance: number;
        point: THREE.Vector3;
    } | null;
    cleanup(): void;
}

type WorldCommand = {
    type: 'clearEvents';
} | AddObjectCommand | RemoveObjectCommand | UpdateObjectCommand | SelectObjectCommand | SetInteractionModeCommand | ToggleDebugInfoCommand | InteractCommand | CleanupCommand;
interface AddObjectCommand {
    type: 'addObject';
    data: Omit<WorldObject, 'id'> & {
        id?: string;
    };
}
interface RemoveObjectCommand {
    type: 'removeObject';
    data: {
        id: string;
    };
}
interface UpdateObjectCommand {
    type: 'updateObject';
    data: {
        id: string;
        updates: Partial<WorldObject>;
    };
}
interface SelectObjectCommand {
    type: 'selectObject';
    data: {
        id?: string;
    };
}
interface SetInteractionModeCommand {
    type: 'setInteractionMode';
    data: {
        mode: 'view' | 'edit' | 'interact';
    };
}
interface ToggleDebugInfoCommand {
    type: 'toggleDebugInfo';
}
interface InteractCommand {
    type: 'interact';
    data: {
        objectId: string;
        action: string;
    };
}
interface CleanupCommand {
    type: 'cleanup';
}
interface WorldSnapshot {
    objects: WorldObject[];
    selectedObjectId?: string;
    interactionMode: 'view' | 'edit' | 'interact';
    showDebugInfo: boolean;
    events: InteractionEvent[];
    objectsInRadius?: (center: THREE.Vector3, radius: number) => WorldObject[];
    objectsByType?: (type: WorldObject['type']) => WorldObject[];
    raycast?: (origin: THREE.Vector3, direction: THREE.Vector3) => WorldObject | null;
}
interface WorldBridgeState {
    selectedObjectId?: string;
    interactionMode: 'view' | 'edit' | 'interact';
    showDebugInfo: boolean;
}

type WorldSnapshotQueries = Required<Pick<WorldSnapshot, 'objectsInRadius' | 'objectsByType' | 'raycast'>>;
type WorldSystemEntity = {
    system: WorldSystem;
    state: WorldBridgeState;
    queries: WorldSnapshotQueries;
    revision: number;
    dispose: () => void;
};
declare class WorldBridge extends CoreBridge<WorldSystemEntity, WorldSnapshot, WorldCommand> {
    private enabled;
    private snapshotCache;
    constructor();
    suspend(): void;
    resume(): void;
    execute(id: string, command: WorldCommand): void;
    protected buildEngine(id: string, initialState?: Partial<WorldBridgeState>): WorldSystemEntity | null;
    protected executeCommand(entity: WorldSystemEntity, command: WorldCommand, id: string): void;
    protected createSnapshot(entity: WorldSystemEntity, id: string): WorldSnapshot;
    addObject(id: string, object: Omit<WorldObject, 'id'> & {
        id?: string;
    }): string;
    removeObject(id: string, objectId: string): void;
    updateObject(id: string, objectId: string, updates: Partial<WorldObject>): void;
    selectObject(id: string, objectId?: string): void;
    setInteractionMode(id: string, mode: 'view' | 'edit' | 'interact'): void;
    toggleDebugInfo(id: string): void;
    interact(id: string, objectId: string, action: string): void;
    cleanup(id: string): void;
    clearEvents(id: string): void;
    getObjectsInRadius(id: string, center: THREE.Vector3, radius: number): WorldObject[];
    getObjectsByType(id: string, type: WorldObject['type']): WorldObject[];
    raycast(id: string, origin: THREE.Vector3, direction: THREE.Vector3): WorldObject | null;
}

type WorldView = {
    camera: Camera;
    scene: Object3D;
    surface?: HTMLElement;
    pointer?: {
        x: number;
        y: number;
    };
};
/** DOM focus selects the view used by commands issued outside a Canvas. */
declare class WorldViews {
    private entries;
    private selected;
    private enabled;
    register(view: WorldView): () => void;
    private attach;
    current(): WorldView | null;
    suspend(): void;
    resume(): void;
    dispose(): void;
}

type WorldSliceState = {
    objects: WorldObject[];
    selectedObjectId?: string | undefined;
    interactionMode: 'view' | 'edit' | 'interact';
    showDebugInfo: boolean;
    events: InteractionEvent[];
    loading: boolean;
    error?: string | undefined;
};
interface WorldSlice extends WorldSliceState {
    addObject: (object: Omit<WorldObject, 'id'> & {
        id?: string;
    }) => string;
    activateWorldBridge: () => void;
    deactivateWorldBridge: () => void;
    removeObject: (objectId: string) => boolean;
    updateObject: (objectId: string, updates: Partial<Omit<WorldObject, 'id'>>) => boolean;
    selectObject: (objectId?: string) => void;
    setInteractionMode: (mode: 'view' | 'edit' | 'interact') => void;
    toggleDebugInfo: () => void;
    setError: (error?: string) => void;
    setLoading: (loading: boolean) => void;
    clearEvents: () => void;
    getBridge: () => WorldBridge | null;
    getObjectsInRadius: (center: THREE.Vector3, radius: number) => WorldObject[];
    getObjectsByType: (type: WorldObject['type']) => WorldObject[];
    raycast: (origin: THREE.Vector3, direction: THREE.Vector3) => WorldObject | null;
    interact: (objectId: string, action: string) => void;
    cleanup: () => void;
    addEvent?: (event: InteractionEvent) => void;
    loadState?: (state: Partial<WorldSliceState>) => void;
    saveState?: () => Partial<WorldSliceState>;
}

declare function createWorldObjectStore(worldId?: string, active?: boolean): zustand.UseBoundStore<zustand.StoreApi<WorldSlice>>;
type WorldObjectStore = ReturnType<typeof createWorldObjectStore>;

type RuntimeDomainBinding = DomainBinding<SerializedDomainValue>;
type RuntimePluginTarget = PluginRuntimeTarget;
type RuntimeAssetOptions = {
    source?: AssetSource;
    loadOnCreate?: boolean;
};
type GaesupRuntimeOptions = {
    /** Stable identity for persistent worlds. Omission creates a fresh, isolated transient identity. */
    worldId?: string;
    navigation?: Partial<NavigationConfig>;
    /** Primary input extension shared by the world store, hooks and motion services. */
    inputExtensionId?: string;
    gamepad?: WorldGamepadOptions | false;
    plugins?: GaesupPlugin[];
    pluginRuntime?: RuntimePluginTarget;
    saveSystem?: SaveSystem;
    saveOptions?: SaveSystemOptions;
    saveBindings?: RuntimeDomainBinding[];
    saveDiagnostics?: RuntimeSaveDiagnosticsOptions;
    assets?: RuntimeAssetOptions;
    logger?: Partial<PluginLogger>;
    /**
     * Receives errors caught at this runtime's boundaries (its clock, its canvases' frame callbacks, plugin events, save,
     * interaction commands) from setup until dispose completes. Other worlds and errors outside that window never reach it;
     * they go to the page default (console.error).
     */
    onError?: ErrorSink;
};
type GaesupRuntime = {
    worldId: string;
    /** Reports through `onError` while this runtime is set up; for game code that wants the same routing. */
    reportError: ErrorReporter;
    /** This world's asset catalog; `useAssetStore` under this runtime reads it. */
    assetStore: AssetStore;
    /** Dialog trees this world's `dialogStore` starts from. */
    dialogRegistry: DialogRegistry;
    store: GaesupStore;
    weatherStore: WeatherStore;
    dialogStore: DialogStore;
    audioEngine: AudioEngine;
    audioStore: AudioStore;
    characterStore: CharacterStore;
    sceneStore: SceneStore;
    roomVisibilityStore: RoomVisibilityStore;
    gameplayEventRegistry: GameplayEventRegistry;
    gameplayEvents: GameplayEventEngine;
    /** Trigger boxes checked against the player every fixed tick; entering one dispatches `enterArea`. */
    gameplayAreas: GameplayAreas;
    buildingStore: BuildingStoreApi;
    npcStore: NPCStoreApi;
    npcScheduler: SchedulerRegistry;
    npcSimulation: NPCSimulation;
    npcBrainAdapters: NPCBrainAdapterRegistry;
    npcReinforcement: ReinforcementAdapter;
    buildingRenderStore: BuildingRenderStore;
    buildingCullingStore: BuildingCullingStore;
    buildingVisibilityStore: BuildingVisibilityStore;
    navigationObstacles: NavigationObstacleRegistry;
    navigation: NavigationSystem;
    clickNavigation: ClickNavigationRoute;
    stateManager: EntityStateManager;
    grassManager: GrassManagerType;
    worldObjectStore: WorldObjectStore;
    worldBridge: WorldBridge;
    worldViews: WorldViews;
    inputAdapter: InputAdapter;
    inputScope: WorldInputScope;
    inputActions: WorldInputActions;
    gamepad: WorldGamepadInput;
    interactablesStore: InteractablesStore;
    cinematics: CameraCinematicPlayer;
    readonly motions: MotionsRuntime;
    readonly motionBridge: MotionBridge;
    readonly animationBridge: AnimationBridge;
    isActive: () => boolean;
    getLifecycleRevision: () => number;
    subscribeLifecycle: (listener: () => void) => () => void;
    timeStore: TimeStore;
    clockLoop: AnimationClockLoop;
    /** Engine counters for tests, the acceptance runner and debug HUDs. */
    readonly stats: EngineStats;
    pluginRuntime: RuntimePluginTarget;
    plugins: PluginRegistry;
    save: SaveSystem;
    saveDiagnostics: RuntimeSaveDiagnosticsService;
    loadAssets: () => Promise<void>;
    getService: <TService = unknown>(id: string | ServiceKey<TService>) => TService | undefined;
    requireService: <TService = unknown>(id: string | ServiceKey<TService>) => TService;
    setup: () => Promise<void>;
    dispose: () => Promise<void>;
};

declare function createGaesupRuntime(options?: GaesupRuntimeOptions): GaesupRuntime;

declare function useGaesupRuntime(): GaesupRuntime | null;

interface GaesupRuntimeProviderProps {
    /** Omission inherits the parent world; null explicitly selects the legacy default scope. */
    runtime?: GaesupRuntime | null | undefined;
    revision?: number | undefined;
    children?: ReactNode;
}
declare function GaesupRuntimeProvider({ runtime: providedRuntime, revision: providedRevision, children, }: GaesupRuntimeProviderProps): react.JSX.Element;

declare class FrameScheduler {
    readonly report: ErrorReporter;
    private readonly phases;
    private readonly metrics;
    private sequence;
    private ticking;
    private needsCompaction;
    private metricsEnabled;
    private readonly hosts;
    private generation;
    private frameNumber;
    private lastPhaseIndex;
    /** `report` receives callback failures; a canvas scheduler reports to the runtime that owns its canvas. */
    constructor(report?: ErrorReporter);
    add(phase: FramePhase, callback: FrameCallback, options?: FrameSubscriptionOptions): () => void;
    tick(delta: number, elapsedMs: number): void;
    tickBeforePhysics(delta: number, elapsedMs: number): void;
    tickAfterPhysics(delta: number, elapsedMs: number): void;
    tickPhase(phaseIndex: number, delta: number, elapsedMs: number): void;
    private runEntry;
    private compactPhase;
    private recordMetrics;
    attachHost(token: object): () => void;
    hasHost(): boolean;
    hostCount(): number;
    isTickOwner(token: object): boolean;
    /** Increments once per ticked frame; readers use it to share per-frame work. */
    getFrame(): number;
    private lastActivity;
    /**
     * Something on screen changed without user input (a walking NPC, a moving camera), so an idle frame rate should
     * draw every frame for now.
     */
    markActivity(time?: number): void;
    /** `performance.now()` of the latest {@link markActivity}. */
    getLastActivity(): number;
    getGeneration(): number;
    setMetricsEnabled(enabled: boolean): void;
    isMetricsEnabled(): boolean;
    getMetrics(phase: FramePhase): Readonly<FramePhaseMetrics>;
    resetMetrics(): void;
    count(phase?: FramePhase): number;
    clear(): void;
}

type FrameSchedulerHostProps = {
    scheduler?: FrameScheduler;
    metrics?: boolean;
};
type UseEngineFrameOptions = FrameSubscriptionOptions & {
    scheduler?: FrameScheduler;
    active?: boolean;
};

declare function FrameSchedulerHost({ scheduler: schedulerProp, metrics }: FrameSchedulerHostProps): null;

declare function useEngineFrame(phase: FramePhase, callback: FrameCallback, options?: UseEngineFrameOptions): void;

/** One scheduler per canvas; it reports callback failures to the runtime the canvas was first rendered under. */
declare function useCanvasFrameScheduler(): FrameScheduler;

declare function useInputBackend(): InputAdapter;

type UseStateSystemResult = {
    activeState: ActiveStateType;
    gameStates: GameStatesType;
    updateActiveState: (updates: Partial<ActiveStateType>) => void;
    updateGameStates: (updates: Partial<GameStatesType>) => void;
    resetActiveState: () => void;
    resetGameStates: () => void;
};
declare function useStateSystem(): UseStateSystemResult;

type UseInteractionSystemResult = {
    keyboard: KeyboardState;
    mouse: MouseState;
    updateKeyboard: (updates: Partial<KeyboardState>) => void;
    updateMouse: (updates: Partial<MouseState>) => void;
    dispatchInput: (updates: Partial<MouseState>) => void;
};
declare function useInteractionSystem(): UseInteractionSystemResult;

type NameplatesProps = {
    /** Labels shown at most, nearest first; `maxOnTouch` on touch screens, where they crowd sooner. */
    max?: number;
    maxOnTouch?: number;
    /** Meters from the camera past which no label shows; they fade over the last quarter. */
    range?: number;
};
/**
 * Screen-space name labels over the characters that `useNameplate` registers (residents register their names). One
 * DOM layer beside the canvas holds a label per character and only moves them, so a crowd costs no React renders. The
 * nearest show first; one that would cover a nearer label waits until it is clear.
 */
declare function Nameplates({ max, maxOnTouch, range }: NameplatesProps): null;

type ToastKind = 'info' | 'success' | 'warn' | 'error' | 'reward' | 'mail';
type Toast = {
    id: number;
    kind: ToastKind;
    text: string;
    icon?: string;
    durationMs: number;
    createdAt: number;
};
type State = {
    toasts: Toast[];
    push: (t: Omit<Toast, 'id' | 'createdAt' | 'durationMs'> & {
        durationMs?: number;
    }) => number;
    dismiss: (id: number) => void;
    clear: () => void;
};
declare const useToastStore: zustand.UseBoundStore<zustand.StoreApi<State>>;

type ToastHostProps = {
    position?: 'top-right' | 'top-center';
    max?: number;
};
declare function ToastHost({ position, max }: ToastHostProps): react.JSX.Element;

type UIConfig = {
    minimap: {
        enabled: boolean;
        position: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
        size: number;
        opacity: number;
        showZoom: boolean;
        showCompass: boolean;
        updateInterval: number;
    };
    tooltip: {
        enabled: boolean;
        delay: number;
        fadeSpeed: number;
        maxWidth: number;
        fontSize: number;
    };
    hud: {
        enabled: boolean;
        opacity: number;
        showHealthBar: boolean;
        showManaBar: boolean;
        showExperienceBar: boolean;
    };
    modal: {
        closeOnEscape: boolean;
        closeOnBackdrop: boolean;
        backdropOpacity: number;
    };
    notifications: {
        maxCount: number;
        autoHideDuration: number;
        position: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
    };
    speechBalloon: {
        enabled: boolean;
        fontSize: number;
        padding: number;
        borderRadius: number;
        borderWidth: number;
        borderColor: string;
        maxWidth: number;
        backgroundColor: string;
        textColor: string;
        fadeDistance: number;
        scaleMultiplier: number;
        defaultOffset: {
            x: number;
            y: number;
            z: number;
        };
    };
};

type UIConfigStore = {
    config: UIConfig;
    updateConfig: (partial: Partial<UIConfig>) => void;
    updateMinimapConfig: (config: Partial<UIConfig['minimap']>) => void;
    updateTooltipConfig: (config: Partial<UIConfig['tooltip']>) => void;
    updateHudConfig: (config: Partial<UIConfig['hud']>) => void;
    updateModalConfig: (config: Partial<UIConfig['modal']>) => void;
    updateNotificationsConfig: (config: Partial<UIConfig['notifications']>) => void;
    updateSpeechBalloonConfig: (config: Partial<UIConfig['speechBalloon']>) => void;
    resetConfig: () => void;
};
declare const useUIConfigStore: zustand.UseBoundStore<zustand.StoreApi<UIConfigStore>>;

type PerfTier = 'low' | 'medium' | 'high';
type PerfProfile = {
    tier: PerfTier;
    /** Multiplier applied to instance counts (eg. grass blades, weather particles). */
    instanceScale: number;
    /** Pixel ratio multiplier (clamped). */
    pixelRatio: number;
    /** Shadow map size hint. */
    shadowMapSize: number;
    /** Whether postprocessing/expensive effects should be enabled by default. */
    postprocess: boolean;
};

/** `auto` follows the detected device tier; a tier or a full profile pins it. */
type WorldQuality = 'auto' | PerfTier | PerfProfile;

type WorldPostProcessingProps = {
    /** Preset for the defaults below. `cinematic` is `quality` plus screen-space GI and reflections. */
    quality?: 'performance' | 'balanced' | 'quality' | 'cinematic';
    antialias?: 'none' | 'traa';
    ambientOcclusion?: boolean;
    aoRadius?: number;
    aoSamples?: number;
    aoResolutionScale?: number;
    /**
     * Screen-space global illumination: one bounce of indirect diffuse light with its own occlusion, which takes the
     * place of `ambientOcclusion`. Needs a WebGPU device and a perspective camera; elsewhere it stays off.
     */
    globalIllumination?: boolean;
    /** World units a surface gathers bounced light and occlusion from. */
    giRadius?: number;
    /** Samples along each gathering direction, 1–32. Cost grows with it. */
    giSteps?: number;
    /** Strength of the bounced light. */
    giIntensity?: number;
    /** Fraction of the canvas resolution GI renders at, 0.25–1. */
    giResolutionScale?: number;
    /** Screen-space reflections on metals and glossy surfaces. Needs a WebGPU device; elsewhere it stays off. */
    reflections?: boolean;
    /** World units a reflected ray travels. */
    reflectionDistance?: number;
    /** Ray-march density, 0.05–1. Cost grows with it. */
    reflectionQuality?: number;
    reflectionIntensity?: number;
    /** Fraction of the canvas resolution reflections render at, 0.25–1. */
    reflectionResolutionScale?: number;
    /** Surfaces rougher than this reflect nothing and march no rays. */
    reflectionMaxRoughness?: number;
    /** Increment after teleport, world replacement, or authoritative network correction. */
    historyVersion?: number;
    bloomStrength?: number;
    bloomRadius?: number;
    bloomThreshold?: number;
    saturation?: number;
};

type WorldAssetUrls = Partial<UrlsState> & Partial<{
    character: string;
    vehicle: string;
    airplane: string;
}>;
type WorldCameraOption = Pick<CameraOptionType, 'xDistance' | 'yDistance' | 'zDistance' | 'fov' | 'zoom' | 'enableZoom' | 'minZoom' | 'maxZoom' | 'zoomSpeed' | 'enableCollision' | 'collisionMode' | 'collisionFadeOpacity' | 'dragOrbit'> & {
    type: CameraType;
    /** Orbit distance the x/z distances default to (15). */
    distance?: number;
    height?: number;
    smoothness?: number;
};
interface WorldContainerProps {
    children?: ReactNode;
    runtime?: GaesupRuntime;
    runtimeRevision?: number;
    urls?: WorldAssetUrls;
    cameraOption?: WorldCameraOption;
    mode?: Partial<ModeState> & Pick<ModeState, 'type'>;
}

/**
 * Applies world-related configuration into the shared stores and renders children unchanged.
 */
declare function WorldConfigProvider(props: WorldContainerProps): react.JSX.Element;
declare function GaesupWorldContent({ children, showGrid, showAxes, postProcessing, performance, quality }: {
    children?: ReactNode;
    showGrid?: boolean;
    showAxes?: boolean;
    /** Owns the canvas render loop. Use instead of mounting a second effect composer. */
    postProcessing?: boolean | WorldPostProcessingProps;
    /** Samples renderer stats into the store. Defaults to on outside production; `retainPerformanceSampling` also turns it on. */
    performance?: boolean;
    /**
     * Applies a quality profile: canvas pixel ratio (at most 1.5), shadow map size and post-processing preset, and
     * `postProcessing` stays off on tiers without it. Omit to keep each component's own defaults.
     */
    quality?: WorldQuality;
}): react.JSX.Element;

type WorldPhysicsProps = Omit<PhysicsProps, 'timeStep' | 'updateLoop'>;
/** Thousand-Hand simulation shares the runtime's fixed clock with time, gameplay and networking. */
declare function WorldPhysics({ children, paused, interpolate, ...props }: WorldPhysicsProps): react.JSX.Element;

interface PlayerState {
    name: string;
    color: string;
    position: [number, number, number];
    rotation: [number, number, number, number];
    animation?: string;
    velocity?: [number, number, number];
    modelUrl?: string;
    /**
     * When the sender sampled this state, in milliseconds on its own clock (`performance.now()`). Receivers interpolate
     * on this timeline instead of arrival times, which network jitter bunches up.
     */
    t?: number;
}
/** Settings the multiplayer client reads; `MultiplayerConfig` adds transport, tracking and rendering. */
interface NetworkConfig {
    /** Default reach of chat messages, in meters; `sendChat` can pass its own range. */
    proximityRange: number;
    /** Resends of an unacknowledged reliable message. */
    reliableRetryCount: number;
    /** Milliseconds to wait for an acknowledgement before resending. */
    reliableTimeout: number;
    enableAck: boolean;
    logLevel: 'none' | 'error' | 'warn' | 'info' | 'debug';
    logToConsole: boolean;
    /** Multiplayer drops PlayerUpdate and Chat messages beyond `maxMessagesPerSecond` from each remote peer. */
    enableRateLimit: boolean;
    /** Per remote peer token-bucket budget used when `enableRateLimit` is on. */
    maxMessagesPerSecond: number;
}
interface MultiplayerConfig extends NetworkConfig {
    websocket: {
        url: string;
        reconnectAttempts: number;
        reconnectDelay: number;
        pingInterval: number;
    };
    tracking: {
        updateRate: number;
        velocityThreshold: number;
        sendRateLimit: number;
        interpolationSpeed: number;
    };
    rendering: {
        nameTagHeight: number;
        nameTagSize: number;
        characterScale: number;
        /** Imported glTF materials use the same policy as the local character. Defaults to keep. */
        materialPolicy?: ImportedMaterialPolicy;
        /** Explicitly tint model materials with playerColor; false preserves authored colours. */
        tintCharacter?: boolean;
    };
}
interface MultiplayerConnectionOptions {
    roomId: string;
    playerName: string;
    playerColor: string;
    characterUrl?: string;
}
interface MultiplayerState {
    isConnected: boolean;
    connectionStatus: 'disconnected' | 'connecting' | 'connected' | 'error';
    players: Map<string, PlayerState>;
    localPlayerId: string | null;
    roomId: string | null;
    error: string | null;
    ping: number;
    lastUpdate: number;
}

type Listener = () => void;
/**
 * Remote players keyed by id. The map identity changes only when players join or leave;
 * transform updates replace the entry in place and notify that player's subscribers only,
 * so a 20 Hz network stream never re-renders the scene tree around the avatars.
 * Copies made for membership changes share subscriptions and the latest published states.
 */
declare class LivePlayerMap extends Map<string, PlayerState> {
    private readonly channel;
    constructor(source?: LivePlayerMap | Iterable<readonly [string, PlayerState]>);
    get(id: string): PlayerState | undefined;
    set(id: string, state: PlayerState): this;
    delete(id: string): boolean;
    clear(): void;
    /** Replace a member's state without changing map identity. Returns false for non-members. */
    publish(id: string, state: PlayerState): boolean;
    subscribePlayer(id: string, listener: Listener): () => void;
    notify(id: string): void;
}

interface UseMultiplayerOptions {
    config: MultiplayerConfig;
    characterUrl?: string;
    rigidBodyRef?: RefObject<HandBody>;
    /** The visible character group, including its retained orientation while stopped. */
    visualRotationRef?: RefObject<Object3D | null>;
}
interface UseMultiplayerResult extends MultiplayerState {
    /** Same as `players`; entries stay current between renders and support per-player subscriptions. */
    players: LivePlayerMap;
    connect: (options: MultiplayerConnectionOptions) => void;
    disconnect: () => void;
    startTracking: (playerRef: RefObject<HandBody>) => void;
    stopTracking: () => void;
    updateConfig: (config: Partial<MultiplayerConfig>) => void;
    sendChat: (text: string, options?: {
        range?: number;
        ttlMs?: number;
    }) => void;
    speechByPlayerId: Map<string, string>;
    localSpeechText: string | null;
}
declare function useMultiplayer(options: UseMultiplayerOptions): UseMultiplayerResult;

type RemotePlayersProps = {
    players: ReadonlyMap<string, PlayerState>;
    characterUrl?: string;
    config?: MultiplayerConfig;
    playerRef?: RefObject<HandBody | null>;
    proximityRange?: number;
    speechByPlayerId?: ReadonlyMap<string, string>;
};
/**
 * Mounts remote avatars inside the Canvas. Transform updates never render: they land in each
 * avatar's motion and one shared frame channel moves the bodies. Proximity is sampled from the
 * frame loop so the surrounding scene never re-renders for it.
 */
declare function RemotePlayers({ players, characterUrl, config, playerRef, proximityRange, speechByPlayerId, }: RemotePlayersProps): react__default.JSX.Element;

declare global {
    interface Window {
        CHARACTER_URL?: string;
    }
}

declare const defaultMultiplayerConfig: MultiplayerConfig;

declare function useGameTime(): GameTime;

type CustomDialogEffect = Extract<DialogEffect, {
    type: 'custom';
}>;
type CustomDialogCondition = Extract<DialogCondition, {
    type: 'custom';
}>;
type DialogRunnerOptions = {
    tree: DialogTree;
    context?: DialogContext;
    onCustomEffect?: (effect: CustomDialogEffect, context: DialogContext) => void;
    /** Decides `custom` conditions; without it they hide their choice. */
    evaluateCondition?: (condition: CustomDialogCondition, context: DialogContext) => boolean;
    onFlag?: (key: string, value: string | number | boolean) => void;
};
declare class DialogRunner {
    readonly tree: DialogTree;
    readonly context: DialogContext;
    private currentId;
    private transitioning;
    private readonly options;
    constructor(options: DialogRunnerOptions);
    get current(): DialogNode | null;
    isFinished(): boolean;
    visibleChoices(): DialogChoice[];
    advance(): DialogNode | null;
    choose(index: number): DialogNode | null;
    private move;
    private checkCondition;
    private applyEffect;
}

declare function useAmbientBgm(enabled?: boolean): void;

declare function useWorldInputScope(): WorldInputScope;

declare global {
    interface Navigator {
        deviceMemory?: number;
    }
}

type FrameTimeSummary = {
    fps: number;
    avgMs: number;
    p50Ms: number;
    p95Ms: number;
    maxMs: number;
};
type PerformanceReport = {
    /** Browser frame pacing over the last window, which is what the player feels. */
    frames: FrameTimeSummary;
    /** Frames the canvas drew per second; below `frames.fps` while `IdleFrameRate` throttles. Null without a runtime. */
    drawnFps: number | null;
    /** Fixed simulation ticks per second, 60 while the world runs. Null without a runtime. */
    fixedTicksPerSecond: number | null;
    /** JavaScript heap, where the browser reports it (Chromium). */
    memory: {
        usedMB: number;
        limitMB: number;
    } | null;
    render: RenderState;
    engine: EngineState;
    /** Average CPU milliseconds per frame phase; null in production builds. */
    phases: FramePhaseTimings | null;
    tier: PerfTier;
    /** The sun's shadow maps and how many casters draw into the nearest cascade only; null without a shadow sun. */
    shadow: (ShadowState & {
        nearOnlyCasters: number;
    }) | null;
    /** The canvas pixel ratio and its ceiling; null while no quality profile sizes the canvas. */
    resolution: ResolutionState | null;
    /** GPU milliseconds of recent frames (WebGPU timestamp queries); null where they are not measured. */
    gpuMs: number | null;
    /** Frames held back by the CPU while `quality="auto"` watches; shadows and residents shed work meanwhile. */
    cpuBound: boolean;
};
/**
 * Everything a status panel shows about the nearest world, refreshed every `intervalMs`. While mounted it keeps
 * renderer sampling on, production builds included.
 */
declare function usePerformanceReport(intervalMs?: number): PerformanceReport;

/**
 * Which display frames to draw: every one within `afterMs` of the last activity, then at most `fps` a second. The
 * 10% slack keeps a 60 Hz display at exactly every other frame despite timestamp jitter.
 */
declare function createIdleFrameGate({ fps, afterMs }?: {
    fps?: number;
    afterMs?: number;
}): {
    activity(time: number): void;
    shouldDraw(time: number): boolean;
};

/** `assets` while files download and parse, `shaders` while content compiles ahead of its first draw. */
type WorldLoadStage = 'assets' | 'shaders' | 'ready';
type WorldLoadProgress = {
    stage: WorldLoadStage;
    /** 0 to 1, never going back as more files turn up: downloads fill the first 80%, compiles the rest. */
    progress: number;
    /** Files done and known so far (the Grain cache). */
    loaded: number;
    total: number;
    /** The file loading last. */
    item: string;
};
/**
 * How far the 3D world is from its first complete frame: files through the Grain cache (models and
 * textures), then content compiling behind `CompileGate`. Once ready it stays ready, so assets loading later in play
 * do not bring a loading screen back. Use it outside the canvas, for a loading overlay.
 */
declare function useWorldLoadProgress(): WorldLoadProgress;

/** Shadow map redraws a second: `near` for the closest cascade (or the single WebGL map), `far` for each farther one. */
type ShadowRefreshRate = {
    near: number;
    far: number;
};

type CascadedSunQuality = 'low' | 'medium' | 'high';
type CascadedSunMode = 'uniform' | 'logarithmic' | 'practical';
type CascadedSunProps = {
    position?: THREE.Vector3Tuple;
    color?: THREE.ColorRepresentation;
    intensity?: number;
    /** Defaults to the world quality profile's tier, else `medium`. */
    quality?: CascadedSunQuality;
    castShadow?: boolean;
    cascades?: number;
    maxFar?: number;
    mode?: CascadedSunMode;
    lightMargin?: number;
    fade?: boolean;
    shadowMapSize?: number;
    shadowBias?: number;
    shadowNormalBias?: number;
    shadowRadius?: number;
    /**
     * Shadow redraws a second for the nearest cascade (also the single WebGL map) and for each farther one. A number sets
     * both; `Infinity` redraws every frame. Defaults to the quality tier's rates.
     */
    updateHz?: number | Partial<ShadowRefreshRate>;
};
/**
 * Directional sunlight with native WebGPU cascaded shadows and a single-map WebGL fallback.
 */
declare function CascadedSun({ position, color, intensity, quality: qualityProp, castShadow, cascades, maxFar, mode, lightMargin, fade, shadowMapSize, shadowBias, shadowNormalBias, shadowRadius, updateHz, }: CascadedSunProps): react.JSX.Element;

type SkyEnvironmentProps = {
    /** Color straight up. */
    sky?: THREE.ColorRepresentation;
    /** Color at the horizon, the brightest band. */
    horizon?: THREE.ColorRepresentation;
    /** Color below the horizon, as bounced light from the ground. */
    ground?: THREE.ColorRepresentation;
    /** `scene.environmentIntensity`: how strongly every PBR material picks up this light. */
    intensity?: number;
};
/**
 * Soft daylight from every direction as `scene.environment`. PBR materials get sky-colored fill and reflections, so
 * shaded sides keep their color instead of falling to the ambient term alone.
 */
declare function SkyEnvironment({ sky, horizon, ground, intensity }: SkyEnvironmentProps): null;

type ContactShadowsProps = {
    /** Most shadows drawn, nearest the camera first. */
    max?: number;
    opacity?: number;
    /**
     * Draw them everywhere, as where no shadow map is drawn at all. By default they show in step with a
     * `LightingZone`: indoors, where the sun's shadows fade with its light.
     */
    always?: boolean;
};
/**
 * Soft round shadows under the characters that `useContactShadow` registers (the player and residents): one instanced
 * draw, shrinking as a character leaves the ground. Nothing draws while they are faded out.
 */
declare function ContactShadows({ max, opacity, always }: ContactShadowsProps): react.JSX.Element;

/**
 * How a lighting zone changes the scene's lights while the player stands in it, as multipliers on their levels when no
 * zone applies: indoors most daylight stays outside and the sky fill takes the room's tint.
 */
type LightingProfile = {
    /** Directional lights (the sun). */
    sun?: number;
    /** Hemisphere and ambient lights, whose colors move toward `sky` and `ground`. */
    fill?: number;
    sky?: THREE.ColorRepresentation;
    ground?: THREE.ColorRepresentation;
    /** The scene environment's intensity: sky reflections on every PBR material. */
    environment?: number;
};

type LightingZoneProps = {
    /** Box center and full size in world meters, like a `GameplayArea`. */
    center: readonly [number, number, number];
    size: readonly [number, number, number];
    profile: LightingProfile;
    /** A light inside the zone, this high over its floor (default 2.6 m); it fades in with the zone and casts no shadow. */
    lamp?: {
        color?: THREE.ColorRepresentation;
        intensity: number;
        distance?: number;
        height?: number;
    };
    /** Seconds to blend in or out. */
    blendSeconds?: number;
};
/**
 * A lighting volume: while the player stands in its box the scene's sun, sky fill and environment blend toward
 * `profile` over `blendSeconds`, like an interior with its own light, and back once the player leaves. Its lamp is in
 * the scene from the start at zero intensity, so entering never changes the light count and recompiles nothing.
 */
declare function LightingZone({ center, size, profile, lamp, blendSeconds }: LightingZoneProps): react.JSX.Element | null;

type Rgb = readonly [number, number, number];
type Aabb = {
    min: Vec3;
    max: Vec3;
};
type VoxelSourceBox = Aabb & {
    albedo: Rgb;
    emissive?: Rgb;
};
type GiEnvironment = {
    sunDirection: Vec3;
    sunIrradiance: Rgb;
    skyZenith: Rgb;
    skyHorizon: Rgb;
    skyGround: Rgb;
};

type GiVolumeProps = {
    boxes: readonly VoxelSourceBox[];
    environment: GiEnvironment;
    fineBounds?: Aabb;
    voxelSize?: number;
    probeSpacing?: number;
    raysPerProbe?: number;
    probesPerFrame?: number;
    padding?: number;
    blend?: number;
    uploadIntervalMs?: number;
    /**
     * Trace probes in a Web Worker so the frame never waits for them (default). Where a worker cannot start (no Worker,
     * a content security policy without blob: workers) or it fails, the probes update on the main thread as before.
     */
    worker?: boolean;
    children?: ReactNode;
};

type WorldGiProps = Omit<GiVolumeProps, 'boxes' | 'environment' | 'children'> & {
    /**
     * Sun and sky overrides. Anything left out follows the scene: its first shadow-casting directional light is the
     * sun and its first hemisphere light the sky, read twice a second.
     */
    environment?: Partial<GiEnvironment>;
    /** Scales the indirect light; 0 turns it off without rebuilding the probes. Defaults to 1. */
    intensity?: number;
    /**
     * Which surfaces take indirect light. Defaults to opaque standard (PBR) materials; a material or mesh with
     * `userData.gi = false` is always skipped.
     */
    receives?: (mesh: Mesh, material: Material) => boolean;
};

/**
 * Dynamic global illumination for a gaesup world: the building store becomes the voxel scene, the scene's own sun and
 * sky light the probes, and every opaque standard material receives the indirect light. Mount it inside the world's
 * Canvas (for example under `GaesupWorldContent`). With it on, a flat ambient or hemisphere light counts the sky twice;
 * turn those down. WebGPU renderers only; elsewhere the scene renders without it.
 */
declare function WorldGi({ environment, intensity, receives, uploadIntervalMs, ...volume }: WorldGiProps): react.JSX.Element;

/**
 * '#rgb' 또는 '#rrggbb' sRGB 문자열을 선형 RGB로 변환한다. 해석할 수 없으면 중간 회색을 반환한다.
 */
declare function hexToLinearRgb(hex: string | undefined): Rgb;

type DialogStartOptions = Omit<DialogRunnerOptions, 'tree'>;
type DialogState = {
    runner: DialogRunner | null;
    node: DialogNode | null;
    npcId: string | undefined;
    start: (treeId: DialogTreeId, options?: DialogStartOptions) => boolean;
    advance: () => void;
    choose: (index: number) => void;
    close: () => void;
};
/** Trees start from `registry`; the page registry when no runtime passes its own. */
declare function createDialogStore(registry?: DialogRegistry): zustand.UseBoundStore<zustand.StoreApi<DialogState>>;
type DialogStore = ReturnType<typeof createDialogStore>;

export { AFTER_MOTION_FRAME_ORDER, BUILDING_FARM_CROP_OPTIONS, BUILDING_FARM_EDGE_OPTIONS, BUILDING_FARM_ROWS_OPTIONS, BUILDING_FARM_SOIL_OPTIONS, BUILDING_FARM_STAGE_OPTIONS, BUILDING_TILE_OBJECT_OPTIONS, BUILDING_TILE_PRESETS, BUILDING_TILE_SHAPE_OPTIONS, BUILDING_TREE_COLOR_PRESETS, BUILDING_TREE_OPTIONS, BUILDING_WALL_KIND_OPTIONS, BUILDING_WALL_PRESETS, BuildingController, CAMERA_CONTROLLER_MODE_OPTIONS, CascadedSun, ContactShadows, DEFAULT_BUILDING_OBJECT_CATALOG, FRAME_PHASES, FrameSchedulerHost, ControllerWrapper as GaesupController, GaesupRuntimeProvider, GaesupStoreProvider, WorldConfigProvider as GaesupWorld, GaesupWorldContent, GameplayArea, InteractionTracker, LightingZone, Nameplates, RemotePlayers, SaveSystem, SkyEnvironment, ToastHost, WorldConfigProvider, WorldGi, WorldInputScope, WorldPhysics, buildingCellToWorld, createBuildingPlugin, createBuildingScopeId, createBuildingStore, createGaesupRuntime, createIdleFrameGate, createTileFootprint, createWorldInputScope, defaultMultiplayerConfig, edgeToWallTransform, getDefaultBuildingObject, hexToLinearRgb, readFarmPlot, tilePositionToCell, useAmbientBgm, useBuildingStore, useBuildingStoreApi, useCanvasFrameScheduler, useClickNavigationRoute, useCurrentInteraction, useEngineFrame, useGaesupRuntime, useGaesupStoreApi, useGameTime, useInputBackend, useInteractablesStoreApi, useInteractionKey, useInteractionSystem, useMultiplayer, usePerformanceReport, useStateSystem, useToastStore, useUIConfigStore, useWeatherStore, useWorldInputScope, useWorldLoadProgress };
export type { BuildingBlockConfig, BuildingClimate, BuildingObjectCatalogItem, BuildingOptionMeta, BuildingSerializedState, BuildingTreeKind, BuildingWallKind, BuildingWeatherEffect, CameraOption, CameraOptionType, CameraType, FarmCrop, FarmPlotConfig, FlagStyle, FramePhase, GaesupRuntime, GameplayAreaConfig, GameplayEventBlueprint, GiEnvironment, LightingProfile, MeshConfig, MeshScatterConfig, MultiplayerConfig, NPCAction, NPCBrainDecision, NPCInstance as NPCInstanceData, NPCTemplate, PlacedObject, PlayerState, Position3D, RuntimeDomainBinding, SaveAdapter, SaveBlob, TileCategory, TileConfig, TileGroupConfig, WallCategory, WallConfig, WallGroupConfig, WeatherKind, WorldLoadStage, WorldQuality };
