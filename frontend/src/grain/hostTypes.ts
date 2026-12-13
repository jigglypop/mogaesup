import type { CSSProperties, ReactNode, Ref } from 'react';
import type { Camera, Clock, DirectionalLight, Group, InstancedMesh, Mesh, Object3D, OrthographicCamera,
  PerspectiveCamera, PointLight, Raycaster, Scene, Vector2, Vector3 } from './scene';
import type * as Library from './scene';

export type Loop = 'always' | 'never' | 'demand';
export type Size = { width: number; height: number; left: number; top: number };
export type HostCamera = OrthographicCamera | PerspectiveCamera;
export type Frame = (state: RootState, delta: number) => void;
export interface Renderer {
  domElement: HTMLCanvasElement;
  outputColorSpace: string;
  toneMapping: number;
  shadowMap?: { enabled: boolean; type?: number };
  setClearColor(color: number, alpha?: number): void;
  setPixelRatio(ratio: number): void;
  setSize(width: number, height: number, updateStyle?: boolean): void;
  render(scene: Scene, camera: Camera): void;
  dispose?(): void;
}
export interface HostEvents {
  connected: HTMLElement | null;
  connect(target: HTMLElement): void;
  disconnect(): void;
}
export interface RootState {
  gl: Renderer;
  scene: Scene;
  camera: HostCamera;
  clock: Clock;
  pointer: Vector2;
  raycaster: Raycaster;
  size: Size;
  viewport: { dpr: number };
  events: HostEvents;
  internal: { active: boolean; frames: number };
  frameloop: Loop;
  get(): RootState;
  setFrameloop(loop: Loop): void;
  invalidate(): void;
  advance(time: number, effects?: boolean): void;
}
export interface HostStore {
  getState(): RootState;
  subscribe(listener: () => void): () => void;
  frame(fn: Frame, priority: number): () => void;
}
export type DrawConfig = {
  size?: Size;
  gl?: Renderer | ((options: {canvas: HTMLCanvasElement; antialias: boolean; alpha: boolean; powerPreference: 'high-performance'}) => Renderer | Promise<Renderer>);
  orthographic?: boolean;
  camera?: HostCamera | { position?: readonly number[]; fov?: number; near?: number; far?: number; zoom?: number };
  dpr?: number | readonly [number, number];
  flat?: boolean;
  shadows?: boolean | string | object;
  frameloop?: Loop;
  events?: (get: () => RootState) => HostEvents;
  onCreated?: (state: RootState) => void;
};
export interface CanvasProps extends DrawConfig {
  className?: string;
  style?: CSSProperties;
  children?: ReactNode;
  'aria-hidden'?: boolean | 'true' | 'false';
}

export type SceneEvent = {
  object: Object3D; eventObject: Object3D; point: Vector3; distance: number;
  instanceId?: number; delta: number; nativeEvent: MouseEvent; pointer: Vector2;
  stopPropagation(): void;
};
type NodeProps<T = Object3D> = {
  [key: string]: unknown;
  ref?: Ref<T>;
  children?: ReactNode;
  args?: readonly unknown[];
  attach?: string | ((parent: object, child: object) => void | (() => void));
  onUpdate?: (object: T) => void;
  onClick?: (event: SceneEvent) => void;
  onPointerOver?: (event: SceneEvent) => void;
  onPointerOut?: (event: SceneEvent) => void;
  onPointerDown?: (event: SceneEvent) => void;
  onPointerMove?: (event: SceneEvent) => void;
  onPointerUp?: (event: SceneEvent) => void;
};
type NativeProps<Name extends string> =
  Name extends keyof typeof Library
  ? (typeof Library)[Name] extends abstract new (...args: never[]) => infer T ? NodeProps<T> : NodeProps
  : NodeProps;
declare module 'react' {
  namespace JSX {
    interface IntrinsicElements {
      primitive: NodeProps & { object: object };
      group: NodeProps<Group>;
      mesh: NodeProps<Mesh>;
      instancedMesh: NodeProps<InstancedMesh>;
      sprite: NativeProps<'Sprite'>;
      spriteMaterial: NativeProps<'SpriteMaterial'>;
      lineSegments: NativeProps<'LineSegments'>;
      gridHelper: NativeProps<'GridHelper'>;
      directionalLight: NodeProps<DirectionalLight>;
      pointLight: NodeProps<PointLight>;
      hemisphereLight: NativeProps<'HemisphereLight'>;
      ambientLight: NativeProps<'AmbientLight'>;
      orthographicCamera: NodeProps<OrthographicCamera>;
      color: NativeProps<'Color'>;
      fog: NativeProps<'Fog'>;
      cylinderGeometry: NativeProps<'CylinderGeometry'>;
      sphereGeometry: NativeProps<'SphereGeometry'>;
      boxGeometry: NativeProps<'BoxGeometry'>;
      coneGeometry: NativeProps<'ConeGeometry'>;
      icosahedronGeometry: NativeProps<'IcosahedronGeometry'>;
      capsuleGeometry: NativeProps<'CapsuleGeometry'>;
      circleGeometry: NativeProps<'CircleGeometry'>;
      ringGeometry: NativeProps<'RingGeometry'>;
      planeGeometry: NativeProps<'PlaneGeometry'>;
      meshBasicMaterial: NativeProps<'MeshBasicMaterial'>;
      meshStandardMaterial: NativeProps<'MeshStandardMaterial'>;
    }
  }
}
