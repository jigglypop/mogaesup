import { islandViewport, type ViewportSize } from '../../grain/islandViewport';
import { stepIslandFallback, timeWorld } from '../../grain/rewind/island';
import { useLayoutEffect, useMemo, useRef, type ReactNode, type RefObject } from 'react';
import { createRoot, events, extend, useFrame, useThree, type Renderer } from '../../grain/host';
import { Raycaster, Vector2, type Object3D, type PerspectiveCamera } from '../../grain/scene';
import * as THREE from '../../grain/scene';
import { WalkerGroundingContext } from './walkerGround';
import { worldModelPass } from './worldModelPass';
import { POS_SCALE, UNIT_Q14, type CustomWorldSceneInput, type WorldSurface, type WorldCameraFrame } from 'thousand/eye';

import type { TerrainBlock } from '../../api/types';
import { heightsOf } from '../tiles';
import { GroundContext } from './levels';
import { MOGAESUP_TAN_HALF_Y_Q14 } from './mogaesupWorldScene';

type FrameRef = RefObject<WorldCameraFrame | null>;
export type PickActor = (x: number, y: number) => { id?: string; board?: boolean; handled?: boolean } | null;
const TAN = MOGAESUP_TAN_HALF_Y_Q14 / UNIT_Q14;
const CAMERA = { fov: 360 * Math.atan(TAN) / Math.PI, near: 0.05, far: 2400 };

// Use the world engine's submitted perspective, including its panel offset and quantized axes.
export function syncActorCamera(camera: PerspectiveCamera, frame: WorldCameraFrame) {
  const { posQ10: pos, r, u, f, width, height } = frame;
  // The tracer divides *both* pixel axes by the physical height.
  const aspect = width / Math.max(1,height);
  if (camera.aspect !== aspect) {
    camera.aspect = aspect;
    camera.updateProjectionMatrix();
  }
  if (camera.coordinateSystem !== THREE.WebGPUCoordinateSystem) {
    camera.coordinateSystem = THREE.WebGPUCoordinateSystem;
    camera.updateProjectionMatrix();
  }
  camera.matrixAutoUpdate = false;
  camera.matrix.set(
    r[0] / UNIT_Q14, u[0] / UNIT_Q14, -f[0] / UNIT_Q14, pos[0] / POS_SCALE,
    r[1] / UNIT_Q14, u[1] / UNIT_Q14, -f[1] / UNIT_Q14, pos[1] / POS_SCALE,
    r[2] / UNIT_Q14, u[2] / UNIT_Q14, -f[2] / UNIT_Q14, pos[2] / POS_SCALE,
    0, 0, 0, 1,
  );
  camera.position.setFromMatrixPosition(camera.matrix);
  camera.updateMatrixWorld(true);
}

function ActorView({ cameraFrame, pick }: { cameraFrame: FrameRef; pick: RefObject<PickActor | null> }) {
  const { scene, camera } = useThree();
  useFrame(() => {
    if (cameraFrame.current) syncActorCamera(camera as PerspectiveCamera, cameraFrame.current);
  }, -100);
  useLayoutEffect(() => {
    const ray = new Raycaster();
    const point = new Vector2();
    pick.current = (x, y) => {
      ray.setFromCamera(point.set(x, y), camera);
      const hit = ray.intersectObjects(scene.children, true)[0];
      let board = false;
      for (let node: Object3D | null = hit?.object ?? null; node; node = node.parent) {
        const press = node.userData['onPress'];
        if (node.userData['residentControl'] || (typeof press === 'function' && hit && press(hit.point))) return { handled: true };
        if (node.userData['photoBoard']) board = true;
        const id = node.userData['decorId'];
        if (typeof id === 'string') return { id, board };
      }
      return board ? { board } : null;
    };
    return () => { pick.current = null; };
  }, [camera, scene, pick]);
  return null;
}

export type ModelFrame = (surface: WorldSurface) => void;

type Content = {
  cameraFrame: FrameRef;
  blocks: readonly TerrainBlock[];
  children: ReactNode;
  pick: RefObject<PickActor | null>;
};

function Actors({ cameraFrame, pick, blocks, children }: Content) {
  const ground = useMemo(() => heightsOf(blocks), [blocks]);
  // The world clock advances animation. Presentation is owned by the world pass below.
  useFrame(() => {}, 1);
  return (
    <>
      <ActorView cameraFrame={cameraFrame} pick={pick} />
      <hemisphereLight args={['#ecf5ff', '#b8b1a9', 1.5]} />
      <directionalLight position={[-1.39, 6.02, -7.87]} color="#fff2dc" intensity={2.1} />
      <GroundContext.Provider value={ground}>
        <WalkerGroundingContext.Provider value={true}>{children}</WalkerGroundingContext.Provider>
      </GroundContext.Provider>
    </>
  );
}

/** Bind the existing animation graph to the world's canvas, device, depth and frame clock. */
export function ActorLayer({ canvas, submit, worldScene, ...content }: Content & {
  canvas: RefObject<HTMLCanvasElement | null>;
  worldScene: RefObject<CustomWorldSceneInput | null>;
  submit: RefObject<ModelFrame | null>;
}) {
  const view = useRef<ReactNode>(null);
  const root = useRef<ReturnType<typeof createRoot> | null>(null);
  useLayoutEffect(() => {
    view.current = <Actors {...content} />;
    root.current?.render(view.current);
  });
  useLayoutEffect(() => {
    const host = canvas.current;
    if (!host) return;
    let disposed = false;
    let started = false;
    let pass: ReturnType<typeof worldModelPass> | undefined;
    let draw: ModelFrame | undefined;
    const fail = (error: unknown) => {
      draw = undefined;
      console.error('Island model pass failed', error);
    };
    async function prepare(element: HTMLCanvasElement) {
      extend(THREE as unknown as Parameters<typeof extend>[0]);
      // Fiber owns animation, picking and transforms only. The parent world already
      // owns the physical canvas and calls the native renderer after advance().
      const renderer = { domElement: element, setSize() {}, setPixelRatio() {}, render() {} };
      const graph = createRoot(element);
      let current = islandViewport(element);
      const measurement = (size?:ViewportSize) => ({
        dpr:size?.dpr ?? 1, size:{ width:size?.cssWidth ?? element.clientWidth, height:size?.cssHeight ?? element.clientHeight,
          top:size?.rect.top ?? 0, left:size?.rect.left ?? 0 },
      });
      await graph.configure({
        gl: renderer as unknown as Renderer, camera: CAMERA, events, frameloop: 'never',
        flat:true, ...measurement(current),
      });
      if (disposed) { graph.unmount(); return; }
      root.current = graph;
      const store = graph.render(view.current);
      let fixedTick = 0;
      draw = surface => {
        const size=islandViewport(element);
        if (size && size!==current) {
          // An existing host reconfigures layout synchronously without replacing its graph or camera.
          current=size;
          void graph.configure(measurement(size)).catch(fail);
        }
        const state = store.getState();
        if (!state.internal.active || !worldScene.current) return;
        if (!pass?.matches(surface)) {
          pass?.dispose();
          pass = worldModelPass(surface);
        }
        content.cameraFrame.current = surface.camera;
        // The host transports seconds. Advance by one fixed simulation quantum.
        if (!timeWorld.globalHeld) ++fixedTick;
        state.advance(fixedTick / 60, false);
        if (!timeWorld.globalHeld) stepIslandFallback(1 / 60);
        pass.draw(surface, state.scene, state.camera, worldScene.current);
      };
    }
    submit.current = surface => {
      if (!started) {
        started = true;
        void prepare(host).catch(fail);
      }
      try { draw?.(surface); } catch (error) { fail(error); }
    };
    return () => {
      disposed = true;
      submit.current = null;
      root.current?.unmount();
      root.current = null;
      pass?.dispose();
    };
  }, [canvas, submit, content.cameraFrame, worldScene]);
  return null;
}
