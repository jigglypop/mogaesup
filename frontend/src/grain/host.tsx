import { pointerRect } from './islandViewport';
import { FiberProvider, useContextBridge } from 'its-fine';
import {
  createContext, useContext, useLayoutEffect, useRef, useState, useSyncExternalStore,
  type ReactNode, type Ref,
} from 'react';
import Reconciler from 'react-reconciler';
import { ConcurrentRoot, ContinuousEventPriority, DefaultEventPriority, DiscreteEventPriority } from 'react-reconciler/constants';
import * as Library from './scene';
import type { Object3D } from './scene';
import type { CanvasProps, DrawConfig, Frame, HostCamera, HostEvents, HostStore, Loop, Renderer, RootState, SceneEvent, Size } from './hostTypes';

export type { Renderer, RootState, CanvasProps, SceneEvent } from './hostTypes';
export const context = createContext<HostStore | null>(null);
function useStore() {
  const current = useContext(context);
  if (!current) throw Error('A scene host is required for frame and scene hooks.');
  return current;
}
const identity = (state: RootState) => state;
export function useThree(): RootState;
export function useThree<T>(select: (state: RootState) => T): T;
export function useThree<T>(select: (state: RootState) => T | RootState = identity) {
  const store = useStore();
  return useSyncExternalStore(store.subscribe, () => select(store.getState()));
}
export function useFrame(fn: Frame, priority = 0) {
  const store = useStore();
  const stable = useRef(fn);
  useLayoutEffect(() => { stable.current = fn; }, [fn]);
  useLayoutEffect(() => store.frame((state, dt) => stable.current(state, dt), priority), [store, priority]);
  return null;
}

// Keep the reconciler tree separate from native scene ancestry. A primitive
// (e.g. a loaded skeleton) can contain children owned by the asset itself.
type Props = Record<string, unknown> & {
  args?: readonly unknown[]; object?: object; ref?: Ref<object>;
  attach?: string | ((parent: object, child: object) => void | (() => void));
  onUpdate?: (value: object) => void;
};
type Handle = {
  kind: string;
  object: object;
  props: Props;
  children: Handle[];
  parent?: Handle;
  restore?: () => void;
  hidden?: boolean;
  defaults: Map<string, unknown>;
};
type Bag = Record<string, unknown>;
const catalogue = new Map<string, new (...args: unknown[]) => object>();
export function extend(constructors: Record<string, unknown>) {
  for (const [key, value] of Object.entries(constructors)) {
    if (typeof value === 'function') catalogue.set(key[0]!.toLowerCase() + key.slice(1), value as new (...args: unknown[]) => object);
  }
}
extend(Library);
const node = (o: object): o is Object3D => !!(o as Object3D).isObject3D;
const same = (a: unknown, b: unknown) => Object.is(a,b) ||
  (Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v,i) => Object.is(v,b[i])));
function nativeObject(kind: string, props: Props) {
  if (kind === 'primitive') {
    if (!props.object) throw Error('A primitive needs a scene object');
    return props.object;
  }
  const Make = catalogue.get(kind);
  if (!Make) throw Error('Unknown scene element <' + kind + '>');
  return new Make(...props.args ?? []);
}
function location(object: object, path: string) {
  const segments = path.split('-');
  const key = segments.pop()!;
  let owner = object as Bag;
  for (const part of segments) {
    if (owner[part] == null) owner[part] = {};
    owner = owner[part] as Bag;
  }
  return { owner, key };
}
const reserved = new Set(['args','object','children','dispose','ref','attach','key']);
type Assignable = {
  set?: (...v: unknown[]) => unknown; copy?: (v: unknown) => unknown;
  clone?: () => unknown; setScalar?: (v: number) => unknown; isColor?: boolean; isVector3?: boolean;
};
function setProperty(item: Handle, path: string, value: unknown) {
  if (reserved.has(path) || /^on[A-Z]/.test(path)) return;
  const {owner,key} = location(item.object,path);
  const current = owner[key] as Assignable | undefined;
  if (!item.defaults.has(path)) {
    if (value === undefined) return;
    item.defaults.set(path, current?.set && current.clone ? current.clone() : current);
  }
  if (value === undefined) value = item.defaults.get(path);
  if (current?.set && Array.isArray(value)) current.set(...value);
  else if (typeof value === 'number' && current?.setScalar) current.setScalar(value);
  else if (typeof value === 'number' && current?.isVector3) current.set?.(value,value,value);
  else if (current?.isColor && (typeof value === 'number' || typeof value === 'string')) current.set?.(value);
  else if (current?.copy && current.set && value && current.constructor === value.constructor) current.copy(value);
  else owner[key] = value;
}
function bind(item: Handle) {
  // Non-enumerable, so serialising an asset does not capture a React tree.
  Object.defineProperty(item.object, '__r3f', { value: item, configurable: true });
  for (const [key,value] of Object.entries(item.props)) setProperty(item,key,value);
}
function make(kind: string, props: Props): Handle {
  const item: Handle = { kind, object: nativeObject(kind,props), props, children: [], defaults: new Map() };
  bind(item);
  return item;
}

function mount(parent: Handle, child: Handle) {
  const a = parent.object, b = child.object;
  const slot = child.props.attach ?? ((b as Bag).isBufferGeometry ? 'geometry' : (b as Bag).isMaterial ? 'material' : undefined);
  if (typeof slot === 'function') {
    child.restore = slot(a,b) ?? undefined;
  } else if (slot) {
    const {owner,key} = location(a,slot);
    const previous = owner[key];
    owner[key] = b;
    child.restore = () => { if (owner[key] === b) owner[key] = previous; };
  } else if (node(a) && node(b)) {
    a.add(b);
    const i = parent.children.indexOf(child);
    const next = parent.children.slice(i + 1).find(other => node(other.object) && other.object.parent === a);
    if (next) {
      const at = a.children.indexOf(next.object as Object3D);
      a.children.splice(a.children.indexOf(b),1);
      a.children.splice(at,0,b);
    }
    child.restore = () => a.remove(b);
  }
}
function unmount(child: Handle) {
  child.restore?.();
  child.restore = undefined;
}
function place(parent: Handle, child: Handle, before?: Handle) {
  if (child === before) return;
  if (child.parent) {
    unmount(child);
    const old = child.parent.children;
    old.splice(old.indexOf(child),1);
  }
  child.parent = parent;
  parent.children.splice(before ? parent.children.indexOf(before) : parent.children.length,0,child);
  if (!child.hidden || node(child.object)) mount(parent,child);
}
function retire(item: Handle, dispose: boolean) {
  const native = item.object as Bag & { dispose?(): void };
  if (native['__r3f'] === item) delete native['__r3f'];
  // Primitive resources belong to the asset cache. Constructor-owned material
  // and geometry children are independent of any shared props on the mesh.
  if (dispose && item.kind !== 'primitive' && !node(native)) native.dispose?.();
}
function prune(item: Handle, dispose = true) {
  unmount(item);
  const owned = dispose && item.props['dispose'] !== null;
  for (const child of item.children) prune(child,owned);
  item.children.length = 0;
  item.parent = undefined;
  retire(item,owned);
}
function remove(parent: Handle, child: Handle) {
  const i = parent.children.indexOf(child);
  if (i >= 0) parent.children.splice(i,1);
  prune(child);
}
function assignRef(ref: Ref<object> | undefined, object: object) {
  if (typeof ref === 'function') ref(object);
  else if (ref) ref.current = object;
}
function update(item: Handle, kind: string, last: Props, next: Props) {
  const rebuild = (kind === 'primitive' && last.object !== next.object) || !same(last.args, next.args);
  const move = rebuild || last.attach !== next.attach;
  if (move) unmount(item);
  if (rebuild) {
    for (const child of item.children) unmount(child);
    retire(item,last['dispose'] !== null);
    item.object = nativeObject(kind,next);
    item.defaults.clear();
    item.props = next;
    bind(item);
    for (const child of item.children) mount(item,child);
    if (last.ref === next.ref) assignRef(next.ref,item.object);
  } else {
    item.props = next;
    for (const key of Object.keys(last)) if (!(key in next)) setProperty(item, key, undefined);
    for (const key of Object.keys(next)) if (!same(last[key],next[key])) setProperty(item,key,next[key]);
  }
  if (move && item.parent) mount(item.parent,item);
  if (item.hidden && node(item.object)) item.object.visible = false;
  next.onUpdate?.(item.object);
}
function setHidden(item: Handle, hidden: boolean) {
  if (!!item.hidden === hidden) return;
  item.hidden = hidden;
  if (node(item.object)) item.object.visible = !hidden && item.props['visible'] !== false;
  else if (hidden) unmount(item);
  else if (item.parent) mount(item.parent,item);
}


// A renderer root is a single owned scene. React receives the public geometry
// or transform as its ref and never receives our private Handle.
type Container = { root: Handle; invalidate(): void };
const rootContext = Object.freeze({});
let priority: number = 0;
const nothing = () => {};
const no = () => false;
const empty = () => null;
const hostConfig = {
  rendererVersion: '1.0.0', rendererPackageName: 'thousand-island',
  isPrimaryRenderer: false, supportsMutation: true, supportsPersistence: false,
  supportsHydration: false, supportsMicrotasks: true,
  getRootHostContext: () => rootContext,
  getChildHostContext: () => rootContext,
  getPublicInstance: (item: Handle) => item.object,
  prepareForCommit: empty,
  resetAfterCommit: (host: Container) => host.invalidate(),
  createInstance: make,
  appendInitialChild: place,
  appendChild: place,
  insertBefore: place,
  appendChildToContainer: (host: Container, child: Handle) => place(host.root,child),
  insertInContainerBefore: (host: Container, child: Handle, before: Handle) => place(host.root,child,before),
  removeChild: remove,
  removeChildFromContainer: (host: Container, child: Handle) => remove(host.root,child),
  clearContainer: (host: Container) => {
    for (const child of host.root.children.slice()) remove(host.root,child);
  },
  finalizeInitialChildren: (item: Handle) => !!item.props.onUpdate,
  commitMount: (item: Handle) => item.props.onUpdate?.(item.object),
  commitUpdate: update,
  hideInstance: (item: Handle) => setHidden(item,true),
  unhideInstance: (item: Handle) => setHidden(item,false),
  shouldSetTextContent: no,
  createTextInstance: (text: string) => { throw Error('Use an HTML label for text in a scene: ' + text); },
  commitTextUpdate: nothing, resetTextContent: nothing, hideTextInstance: nothing, unhideTextInstance: nothing,
  preparePortalMount: nothing, detachDeletedInstance: nothing,
  scheduleTimeout: setTimeout, cancelTimeout: clearTimeout, scheduleMicrotask: queueMicrotask, noTimeout: -1,
  setCurrentUpdatePriority: (next: number) => { priority = next; },
  getCurrentUpdatePriority: () => priority,
  resolveUpdatePriority: () => priority || DefaultEventPriority,
  trackSchedulerEvent: nothing, resolveEventType: empty, resolveEventTimeStamp: () => performance.now(),
  shouldAttemptEagerTransition: no, maySuspendCommit: no, maySuspendCommitOnUpdate: no,
  maySuspendCommitInSyncRender: no, preloadInstance: () => true,
  startSuspendingCommit: nothing, suspendInstance: nothing, waitForCommitToBeReady: empty,
  getSuspendedCommitReason: empty,
  NotPendingTransition: null, HostTransitionContext: createContext(null),
  resetFormInstance: nothing, getInstanceFromNode: empty,
  bindToConsole: (name: 'warn' | 'error', args: unknown[]) => () => console[name](...args),
};

// @types/react-reconciler versions predating React 19 describe different
// container and commit signatures. Keep that ABI boundary in one place.
type Reconciler19 = {
  createContainer(host: Container, mode: number, hydration: null, strict: boolean, concurrent: null, prefix: string,
    uncaught: (error: unknown) => void, caught: (error: unknown) => void, recoverable: (error: unknown) => void,
    transition: null): unknown;
  updateContainer(view: ReactNode, root: unknown, parent: null, done?: () => void): void;
};
const reconciler = (Reconciler as unknown as (config: typeof hostConfig) => Reconciler19)(hostConfig);

export function events(get: () => RootState): HostEvents {
  let down: [number,number] | undefined;
  let hover = new Map<Handle,SceneEvent>();
  const notify = (item: Handle, name: string, event: SceneEvent) => {
    const handler = item.props[name];
    if (typeof handler === 'function') handler(event);
  };
  const dispatch = (event: MouseEvent) => {
    const s = get();
    if (!manager.connected || !s.internal.active) return;
    const prev = priority;
    priority = event.type === 'pointermove' ? ContinuousEventPriority : DiscreteEventPriority;
    try {
      const rect = pointerRect(manager.connected);
      s.pointer.set(2 * (event.clientX-rect.left) / (rect.width || 1) - 1, 1 - 2 * (event.clientY-rect.top) / (rect.height || 1));
      if (event.type === 'pointerdown') down = [event.clientX,event.clientY];
      const delta = down ? Math.hypot(event.clientX-down[0],event.clientY-down[1]) : 0;
      const move = event.type === 'pointermove';
      if (move || event.type === 'pointerleave' || event.type === 'pointercancel') {
        if (!move) {
          for (const [item,hit] of hover) notify(item,'onPointerOut',hit);
          hover.clear();
          return;
        }
      }
      const key = event.type === 'click' ? 'onClick' : event.type === 'pointerdown' ? 'onPointerDown' :
        event.type === 'pointerup' ? 'onPointerUp' : 'onPointerMove';
      s.camera.updateMatrixWorld();
      s.scene.updateMatrixWorld();
      s.raycaster.setFromCamera(s.pointer,s.camera);
      const hits = s.raycaster.intersectObjects(s.scene.children,true);
      const seen = new Map<Handle,SceneEvent>();
      let stopped = false;
      for (const hit of hits) {
        for (let object: Object3D | null = hit.object; object && !stopped; object = object.parent) {
          const item = (object as Object3D & { __r3f?: Handle }).__r3f;
          if (!item || seen.has(item)) continue;
          const pick: SceneEvent = { ...hit, eventObject: object, nativeEvent:event, pointer:s.pointer, delta,
            stopPropagation: () => { stopped = true; } };
          seen.set(item,pick);
          if (move && !hover.has(item)) notify(item,'onPointerOver',pick);
          notify(item,key,pick);
        }
        if (stopped) break;
      }
      if (move) {
        for (const [item,hit] of hover) if (!seen.has(item)) notify(item,'onPointerOut',hit);
        hover = seen;
      }
    } finally { priority = prev; }
  };
  const eventTypes = ['click','pointerdown','pointermove','pointerup','pointerleave','pointercancel'] as const;
  const manager: HostEvents = {
    connected: null,
    connect(target) {
      if (target === manager.connected) return;
      manager.disconnect();
      manager.connected = target;
      for (const key of eventTypes) target.addEventListener(key,dispatch);
    },
    disconnect() {
      if (!manager.connected) return;
      for (const key of eventTypes) manager.connected.removeEventListener(key,dispatch);
      manager.connected = null;
      hover.clear();
    },
  };
  return manager;
}

type GlobalEffect = (time: number) => void;
const effects = { before:new Set<GlobalEffect>(), after:new Set<GlobalEffect>() };
export function addAfterEffect(effect: GlobalEffect) {
  effects.after.add(effect);
  return () => { effects.after.delete(effect); };
}
export function flushGlobalEffects(phase: keyof typeof effects, time: number) {
  for (const effect of effects[phase]) effect(time);
}
export const _roots = new Map<HTMLCanvasElement,{ store: HostStore }>();
export function invalidate() {
  for (const {store} of _roots.values()) store.getState().invalidate();
}
export function advance(time: number, runEffects = true, state?: RootState) {
  if (runEffects) flushGlobalEffects('before',time);
  if (state) state.advance(time,false);
  else for (const {store} of _roots.values()) store.getState().advance(time,false);
  if (runEffects) flushGlobalEffects('after',time);
}

function cameraFor(options: DrawConfig): HostCamera {
  const cfg = options.camera;
  if (cfg && 'isCamera' in cfg) return cfg;
  const result = options.orthographic
    ? new Library.OrthographicCamera(-1,1,1,-1,cfg?.near ?? .1,cfg?.far ?? 1000)
    : new Library.PerspectiveCamera(cfg?.fov ?? 75,1,cfg?.near ?? .1,cfg?.far ?? 1000);
  const p = cfg?.position ?? [0,0,5];
  result.position.set(p[0]!,p[1]!,p[2]!);
  result.zoom = cfg?.zoom ?? 1;
  result.lookAt(0,0,0);
  result.updateMatrixWorld();
  return result;
}
function resize(camera: HostCamera, size: Size) {
  if ('isOrthographicCamera' in camera) {
    camera.left = -size.width / 2; camera.right = size.width / 2;
    camera.bottom = -size.height / 2; camera.top = size.height / 2;
  } else camera.aspect = size.width / Math.max(1,size.height);
  camera.updateProjectionMatrix();
}
function ratio(value: DrawConfig['dpr'] = [1,2]) {
  return typeof value === 'number' ? value :
    Math.min(value[1],Math.max(value[0],globalThis.devicePixelRatio || 1));
}


export function createRoot(canvas: HTMLCanvasElement) {
  let disposed = false, made = false, created: DrawConfig['onCreated'];
  let state: RootState;
  let ownRenderer = false;
  let raf: number | undefined, previousTime: number | undefined;
  const changes = new Set<() => void>();
  let frames: { callback: Frame; priority: number }[] = [];
  const get = () => state;
  const store: HostStore = {
    getState: get,
    subscribe(listener) { changes.add(listener); return () => { changes.delete(listener); }; },
    frame(callback, order) {
      const record = {callback,priority:order};
      frames = [...frames,record].sort((a,b) => a.priority-b.priority);
      return () => { frames = frames.filter(v => v !== record); };
    },
  };
  const root = make('scene',{});
  const scene = root.object as Library.Scene;
  function run(time: number, global = true) {
    if (disposed || !state.internal.active) return;
    const manual = state.frameloop === 'never';
    const delta = manual ? time - state.clock.elapsedTime : (time - (previousTime ?? time)) / 1000;
    if (manual) state.clock.elapsedTime = time;
    else { state.clock.elapsedTime += delta; previousTime = time; }
    const subscribers = frames;
    if (global) flushGlobalEffects('before',time);
    for (const entry of subscribers) entry.callback(state,delta);
    if (!subscribers.some(v=>v.priority>0)) state.gl.render(scene,state.camera);
    if (global) flushGlobalEffects('after',time);
  }
  function request() {
    if (disposed || !state?.internal.active || state.frameloop === 'never' || raf !== undefined) return;
    if (state.frameloop !== 'always' && state.internal.frames < 1) return;
    raf = requestAnimationFrame(time => {
      raf = undefined;
      if (disposed || state.frameloop === 'never') return;
      state.internal.frames = Math.max(0,state.internal.frames-1);
      run(time);
      request();
    });
  }
  function invalidateRoot() {
    if (disposed || !state) return;
    state.internal.frames = 1;
    request();
  }
  const fail = (error: unknown) => { console.error('Scene mount failed',error); };
  const container = reconciler.createContainer({root,invalidate:invalidateRoot},ConcurrentRoot,null,false,null,'grain-',fail,fail,fail,null);
  function patch(updates: Partial<RootState>) {
    state = { ...state,...updates };
    for (const notify of changes) notify();
    invalidateRoot();
  }
  function setFrameloop(loop: Loop) {
    if (state.frameloop === loop) return;
    previousTime = undefined;
    patch({frameloop:loop});
  }
  return {
    async configure(options: DrawConfig = {}) {
      if (disposed) return;
      const size = options.size ?? { width:canvas.clientWidth, height:canvas.clientHeight, left:0,top:0 };
      const dpr = ratio(options.dpr ?? state?.viewport.dpr);
      if (!state) {
        const rendererOptions = { canvas, alpha:true, antialias:true, powerPreference:'high-performance' as const };
        const source = options.gl;
        ownRenderer = !source || typeof source === 'function';
        let gl: Renderer;
        if (!source) {
          const { createWorldRenderer } = await import('../rendering/worldRenderer');
          gl = await createWorldRenderer(rendererOptions);
        } else gl = typeof source === 'function' ? await source(rendererOptions) : source;
        if (disposed) {
          if (ownRenderer) gl.dispose?.();
          return;
        }
        const camera = cameraFor(options);
        const manager = (options.events ?? events)(get);
        state = { gl, scene, camera, clock: new Library.Clock(false), raycaster:new Library.Raycaster(),
          pointer:new Library.Vector2(), events:manager, size, viewport:{dpr}, internal:{active:false,frames:0},
          get, frameloop:options.frameloop ?? 'always', invalidate:invalidateRoot, advance:run, setFrameloop };
        if (gl.shadowMap) gl.shadowMap.enabled = !!options.shadows;
        if (options.flat) gl.toneMapping = Library.NoToneMapping;
        created = options.onCreated;
        _roots.set(canvas,{store});
      }
      const loop = options.frameloop ?? state.frameloop;
      const camera = !made || !options.camera ? state.camera : cameraFor(options);
      resize(camera,size);
      state.gl.setPixelRatio?.(dpr);
      state.gl.setSize?.(size.width,size.height,false);
      if (state.frameloop !== loop) previousTime = undefined;
      patch({ camera, size, viewport:{dpr}, frameloop:loop });
    },
    render(view: ReactNode) {
      if (disposed || !state) throw Error('Configure the scene before rendering.');
      if (!made) {
        made = true;
        state.events.connect(canvas);
        created?.(state);
      }
      reconciler.updateContainer(<context.Provider value={store}>{view}</context.Provider>,container,null,() => {
        if (disposed) return;
        state.internal.active = true;
        invalidateRoot();
      });
      return store;
    },
    unmount() {
      if (disposed) return;
      disposed = true;
      if (raf !== undefined) cancelAnimationFrame(raf);
      if (state) {
        state.events.disconnect();
        state.internal.active = false;
      }
      if (_roots.get(canvas)?.store === store) _roots.delete(canvas);
      reconciler.updateContainer(null,container,null,() => {
        if (state && ownRenderer) state.gl.dispose?.();
        changes.clear();
        frames = [];
      });
    },
  };
}

export function Canvas(props: CanvasProps) {
  return <FiberProvider><CanvasContents {...props} /></FiberProvider>;
}

function CanvasContents({children: content, className, style, 'aria-hidden': hidden, ...config}: CanvasProps) {
  const Bridge = useContextBridge();
  const children = <Bridge>{content}</Bridge>;
  const holder = useRef<HTMLCanvasElement>(null);
  const live = useRef<ReturnType<typeof createRoot> | null>(null);
  const latest = useRef({config,children});
  const [failed, setFailed] = useState<Error>();
  if (failed) throw failed;
  useLayoutEffect(() => {
    latest.current = { config,children };
    live.current?.render(children);
  });
  useLayoutEffect(() => {
    const target = holder.current;
    if (!target) return;
    let active = true;
    const root = createRoot(target);
    const fail = (e: unknown) => { if (active) setFailed(e instanceof Error ? e : Error(String(e))); };
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => {
      if (active && live.current === root) void root.configure({dpr:latest.current.config.dpr}).catch(fail);
    }) : undefined;
    void root.configure(latest.current.config).then(() => {
      if (!active) return;
      live.current = root;
      root.render(latest.current.children);
      observer?.observe(target);
    }).catch(fail);
    return () => {
      active = false;
      observer?.disconnect();
      live.current = null;
      root.unmount();
    };
  },[]);
  return <div style={{position:'relative',width:'100%',height:'100%',overflow:'hidden', ...style}}
    className={className} aria-hidden={hidden}>
    <canvas ref={holder} style={{width:'100%', height:'100%', display:'block'}} />
  </div>;
}
