import { useLayoutEffect, useMemo, type ReactNode, type RefObject } from 'react';
import { Canvas, useFrame, useThree, type Renderer } from '@react-three/fiber';
import { Raycaster, Vector2, type Object3D, type PerspectiveCamera } from 'three';
import { WebGPURenderer } from 'three/webgpu';
import { POS_SCALE, UNIT_Q14, type WorldCameraFrame } from 'thousand/eye';

import type { TerrainBlock } from '../../api/types';
import { heightsOf } from '../tiles';
import { GroundContext } from './levels';
import { MOGAESUP_TAN_HALF_Y_Q14 } from './mogaesupWorldScene';

type FrameRef = RefObject<WorldCameraFrame | null>;
export type PickActor = (x: number, y: number) => { id?: string; board?: boolean } | null;
const TAN = MOGAESUP_TAN_HALF_Y_Q14 / UNIT_Q14;
const CAMERA = { fov: 360 * Math.atan(TAN) / Math.PI, near: 0.05, far: 2400 };

async function transparentRenderer({ canvas }: { canvas?: unknown }): Promise<Renderer> {
  const renderer = new WebGPURenderer({ canvas: canvas as HTMLCanvasElement, alpha: true, antialias: true });
  await renderer.init();
  renderer.setClearColor(0x000000, 0);
  return renderer as unknown as Renderer;
}

// Use the world engine's submitted perspective, including its panel offset and quantized axes.
export function syncActorCamera(camera: PerspectiveCamera, frame: WorldCameraFrame) {
  const { posQ10: pos, r, u, f, width, height } = frame;
  const aspect = Math.trunc(width * 1024 / Math.max(1, height)) / 1024;
  if (camera.aspect !== aspect) {
    camera.aspect = aspect;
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

/** Only the animated models and placed items live here. The world canvas keeps all scenery and gestures. */
export function ActorLayer({ cameraFrame, blocks, children, pick, host }: {
  cameraFrame: FrameRef;
  blocks: readonly TerrainBlock[];
  children: ReactNode;
  pick: RefObject<PickActor | null>;
  host: RefObject<HTMLDivElement | null>;
}) {
  const ground = useMemo(() => heightsOf(blocks), [blocks]);
  return (
    <div className="mg-saju-actors" style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }} aria-hidden="true">
      <Canvas gl={transparentRenderer} camera={CAMERA} dpr={[1, 1.5]} eventSource={host as RefObject<HTMLDivElement>}>
        <ActorView cameraFrame={cameraFrame} pick={pick} />
        <hemisphereLight args={['#fff8ec', '#a5bfca', 1.55]} />
        <directionalLight position={[-4, 10.2, 8]} color="#fff2dc" intensity={2.3} />
        <GroundContext.Provider value={ground}>{children}</GroundContext.Provider>
      </Canvas>
    </div>
  );
}
