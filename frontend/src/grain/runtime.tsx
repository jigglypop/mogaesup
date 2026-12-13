import {
  useEffect, useMemo, useRef, useState, useSyncExternalStore,
  type ComponentProps, type ReactNode, type RefObject,
} from 'react';
import {
  FrameSchedulerHost, useGaesupStoreApi, type GiEnvironment, type MultiplayerConfig,
  type PlayerState, type WorldQuality,
} from '../../vendor/island/state.js';
import { useFrame, useThree } from './host';
import { CanvasTexture, Group, Quaternion, Vector3 } from './scene';
import { ModelInstance, useLeasedModel } from './leasedModel';
import { Physics, type HandBody } from './bodies';
import { ViewController, ViewWorld, useViewStore } from './view';

export * from '../../vendor/island/state.js';
export { gltfAssetCache, useWorldLoadProgress } from './leasedModel';
export { useRendererRecovery } from './view';

export function WorldPhysics(props: ComponentProps<typeof Physics>) {
  return <Physics {...props} />;
}

type WorldContent = { children: ReactNode; quality?: WorldQuality; postProcessing?: boolean | object };
export function GaesupWorldContent({ children, quality }: WorldContent) {
  return <><FrameSchedulerHost metrics={quality === 'auto'} />{children}</>;
}

export function CascadedSun({ position, color, intensity }: {
  position: readonly number[]; color?: string; intensity?: number;
}) {
  return <directionalLight castShadow position={position} color={color} intensity={intensity} />;
}

export function SkyEnvironment({ sky, ground, intensity }: { sky?: string; ground?: string; intensity?: number }) {
  return <hemisphereLight args={[sky, ground, intensity ?? 1]} />;
}
export function WorldGi({ environment }: { environment: Partial<GiEnvironment> }) {
  return <hemisphereLight args={[0xffffff, 0x999999, 1]} color={environment.skyZenith} groundColor={environment.skyGround} />;
}

function KeyboardFocus() {
  const canvas = useThree(state => state.gl.domElement);
  const view = useViewStore();
  useEffect(() => {
    canvas.tabIndex = 0;
    const enter = () => { canvas.focus(); view.setInteractionActive(true); };
    const leave = () => view.setInteractionActive(false);
    canvas.addEventListener('pointerdown', enter);
    canvas.addEventListener('focus', enter);
    canvas.addEventListener('blur', leave);
    return () => {
      canvas.removeEventListener('pointerdown', enter);
      canvas.removeEventListener('focus', enter);
      canvas.removeEventListener('blur', leave);
      leave();
    };
  }, [canvas, view]);
  return null;
}

export function GaesupController({ position, scale, innerGroupRef, rigidBodyRef, materialPolicy, clickToMove }: {
  position: readonly [number, number, number]; scale: number; materialPolicy: 'figure';
  rigidBodyRef: RefObject<HandBody>; innerGroupRef: RefObject<Group>;
  clickToMove: boolean; modelHierarchy: boolean;
}) {
  const store = useGaesupStoreApi();
  const url = useSyncExternalStore(store.subscribe, () => store.getState().urls.characterUrl);
  const model = useLeasedModel(url);
  const outer = useRef<Group>(null);
  const [x, y, z] = position;
  const spawn = useMemo(() => new Vector3(x, y, z), [x, y, z]);
  const camera = useMemo(() => ({
    xDistance: -4, yDistance: 10, zDistance: -10, fov: 42, zoom: 1, minZoom: .4, maxZoom: 2, zoomSpeed: .001, enableZoom: true,
  }), []);
  const [clip, setClip] = useState('idle');
  useFrame(() => {
    const velocity = rigidBodyRef.current?.linvel();
    if (!velocity) return;
    const walking = Math.hypot(velocity.x, velocity.z);
    const next = velocity.y > 1 ? 'jump' : walking > 5 ? 'run' : walking > .1 ? 'walk' : 'idle';
    if (clip !== next) setClip(next);
  });
  if (!model) return null;
  return <ViewWorld model={model.scene} cameraOption={camera}>
    <KeyboardFocus />
    <ViewController position={spawn} colliderSize={{ radius: .32, height: 1.7 }}
      rigidBodyRef={rigidBodyRef} innerGroupRef={innerGroupRef} outerGroupRef={outer}
      clickToMove={clickToMove}>
      <group scale={scale}><ModelInstance asset={model} figure={materialPolicy === 'figure'} clip={clip} /></group>
    </ViewController>
  </ViewWorld>;
}

function Nameplate({ label, height }: { label: string; height: number }) {
  const map = useMemo(() => {
    const surface = document.createElement('canvas');
    surface.width = 320;
    surface.height = 64;
    const pen = surface.getContext('2d')!;
    pen.font = 'bold 32px sans-serif';
    pen.textAlign = 'center';
    pen.strokeStyle = '#28263a';
    pen.lineWidth = 6;
    pen.strokeText(label, 160, 44, 310);
    pen.fillStyle = 'white';
    pen.fillText(label, 160, 44, 310);
    return new CanvasTexture(surface);
  }, [label]);
  useEffect(() => () => map.dispose(), [map]);
  return <sprite position={[0, height, 0]} scale={[2.5, .5, 1]}>
    <spriteMaterial map={map} transparent depthWrite={false} />
  </sprite>;
}

type Peers = { players: ReadonlyMap<string, PlayerState>; config?: MultiplayerConfig; playerRef?: RefObject<HandBody | null> };
function RemoteFigure({ id, players, config, playerRef }: Peers & { id: string }) {
  const initial = players.get(id);
  const [appearance, setAppearance] = useState(initial);
  const rendered = useRef<Group>(null);
  const rotation = useMemo(() => new Quaternion(), []);
  const model = useLeasedModel(appearance?.modelUrl);
  const rendering = config?.rendering;
  useFrame((_, delta) => {
    const sample = players.get(id);
    const group = rendered.current;
    if (!sample || !group) return;
    if (!appearance || sample.modelUrl !== appearance.modelUrl || sample.animation !== appearance.animation ||
        sample.name !== appearance.name || sample.color !== appearance.color) setAppearance(sample);
    const [x, y, z] = sample.position;
    const at = playerRef?.current?.translation();
    group.visible = !at || Math.hypot(at.x - x, at.z - z) <= (config?.proximityRange ?? Infinity);
    const alpha = 1 - Math.exp(-delta * (config?.tracking.interpolationSpeed ?? 16));
    group.position.x += (x - group.position.x) * alpha;
    group.position.y += (y - group.position.y) * alpha;
    group.position.z += (z - group.position.z) * alpha;
    group.quaternion.slerp(rotation.set(...sample.rotation), alpha);
  });
  if (!appearance) return null;
  return <group ref={rendered} position={appearance.position} quaternion={appearance.rotation}>
    {model && <group scale={rendering?.characterScale ?? 1}>
      <ModelInstance asset={model} clip={appearance.animation}
        figure={rendering?.materialPolicy === 'figure'}
        tint={rendering?.tintCharacter ? appearance.color : undefined} />
    </group>}
    <Nameplate label={appearance.name} height={rendering?.nameTagHeight ?? 2} />
  </group>;
}

export function RemotePlayers(props: Peers) {
  return <>{Array.from(props.players.keys(), id => <RemoteFigure key={id} id={id} {...props} />)}</>;
}
