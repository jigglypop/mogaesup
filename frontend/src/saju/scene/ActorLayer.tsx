import { useLayoutEffect, useMemo, useRef, type ReactNode, type RefObject } from 'react';
import { createRoot, events, extend, useFrame, useThree, type Renderer } from '@react-three/fiber';
import { Raycaster, Vector2, type Object3D, type PerspectiveCamera } from 'three';
import * as THREE from 'three';
import { WalkerGroundingContext } from './walkerGround';
import { worldModelPass } from './worldModelPass';
import { WebGPURenderer } from 'three/webgpu';
import { POS_SCALE, UNIT_Q14, type WorldSurface, type WorldCameraFrame } from 'thousand/eye';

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
  const aspect = Math.trunc(width * 1024 / Math.max(1, height)) / 1024;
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

// The host sets the swap-chain size at native DPR. Fiber still needs CSS dimensions for labels
// and pointer input, but it must never resize or reconfigure the already-live surface.
class ModelRenderer extends WebGPURenderer {
  override setSize() {}
  override setPixelRatio() {}
}

/** Bind the existing animation graph to the world's canvas, device, depth and frame clock. */
export function ActorLayer({ canvas, submit, ...content }: Content & {
  canvas: RefObject<HTMLCanvasElement | null>;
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
    let gl: ModelRenderer | undefined;
    let pass: ReturnType<typeof worldModelPass> | undefined;
    let draw: ModelFrame | undefined;
    const fail = (error: unknown) => {
      draw = undefined;
      console.error('Island model pass failed', error);
    };
    async function prepare(device: GPUDevice, element: HTMLCanvasElement) {
      extend(THREE as unknown as Parameters<typeof extend>[0]);
      // Three stamps its own name on any canvas borrowed by its backend.
      const name = element.dataset['engine'];
      const renderer = new ModelRenderer({ device, canvas: element });
      if (name) element.dataset['engine'] = name;
      gl = renderer;
      await renderer.init();
      if (disposed) { void renderer.dispose(); return; }
      const graph = createRoot(element);
      await graph.configure({
        gl: renderer as unknown as Renderer, camera: CAMERA, events, frameloop: 'never',
        dpr: 1, flat: true, size: { width: element.clientWidth, height: element.clientHeight, top: 0, left: 0 },
      });
      if (disposed) { graph.unmount(); void renderer.dispose(); return; }
      root.current = graph;
      const store = graph.render(view.current);
      const start = performance.now();
      draw = surface => {
        const state = store.getState();
        if (!state.internal.active) return;
        pass ??= worldModelPass(renderer, surface);
        content.cameraFrame.current = surface.camera;
        state.advance((performance.now() - start) / 1000, false);
        pass.draw(surface, state.scene, state.camera);
      };
    }
    submit.current = surface => {
      if (!started) {
        started = true;
        void prepare(surface.device, host).catch(fail);
      }
      try { draw?.(surface); } catch (error) { fail(error); }
    };
    return () => {
      disposed = true;
      submit.current = null;
      root.current?.unmount();
      root.current = null;
      pass?.dispose();
      if (draw || gl?.hasInitialized()) void gl?.dispose();
    };
  }, [canvas, submit, content.cameraFrame]);
  return null;
}
