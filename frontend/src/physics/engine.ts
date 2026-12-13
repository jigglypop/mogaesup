// `F:\mogaesup` 물리 엔진 런타임 스위치(`?physics=cce` 기본, `?physics=rapier` 대조) 및
// Zero-Copy `SharedRenderBuffer` → Three.js / WebGPU `InstancedMesh` 직접 동기화 브릿지.

import type { InstancedMesh } from 'three';

import { init as initCceWasm, simd128Enabled, type Vec3 } from 'thousand/hand';
import {
  CcePhysicsAdapter,
  createPhysicsWorld,
  selectPhysicsBackend,
  type CharacterMoveResult,
  type IPhysicsWorld,
  type PhysicsBackendKind,
} from 'thousand/switch';

export type { CharacterMoveResult, IPhysicsWorld, PhysicsBackendKind, Vec3 };

export interface BootedPhysicsWorld {
  readonly backend: PhysicsBackendKind;
  readonly simd128: boolean;
  readonly world: IPhysicsWorld;
  readonly cceAdapter: CcePhysicsAdapter | null;
}

/** URL 쿼리(`?physics=cce` | `?physics=rapier`) 및 빌드 플래그(`VITE_PHYSICS_CCE_ONLY`)로 물리 백엔드를 결정한다. 기본값은 `cce`. */
export function resolvePhysicsBackend(search?: string): PhysicsBackendKind {
  if (import.meta.env.VITE_PHYSICS_CCE_ONLY === '1') return 'cce';
  return selectPhysicsBackend(search);
}

/** 선택된 백엔드만 초기화해 `IPhysicsWorld` 인스턴스를 생성한다. */
export async function bootPhysicsWorld(
  backend: PhysicsBackendKind = resolvePhysicsBackend(),
  gravity: Vec3 = { x: 0, y: -9.81, z: 0 },
): Promise<BootedPhysicsWorld> {
  if (backend === 'rapier' && import.meta.env.VITE_PHYSICS_CCE_ONLY !== '1') {
    const rapier = await import('@dimforge/rapier3d-compat');
    await rapier.init();
    const world = createPhysicsWorld('rapier', gravity, rapier);
    return { backend: 'rapier', simd128: false, world, cceAdapter: null };
  }
  await initCceWasm();
  const world = createPhysicsWorld('cce', gravity);
  return {
    backend: 'cce',
    simd128: simd128Enabled(),
    world,
    cceAdapter: world instanceof CcePhysicsAdapter ? world : null,
  };
}

/**
 * Zero-Copy `SharedRenderBuffer`(`Float32Array`, stride 8: `[px,py,pz,qx,qy,qz,qw,flags]`)를
 * Three.js / WebGPU `InstancedMesh.instanceMatrix.array` 에 직접 4×4 행렬로 기록한다.
 * 프레임당 JS 임시 객체(`Vector3`, `Quaternion`, `Matrix4`) 할당이 0건이다.
 */
export function syncInstancedMeshZeroCopy(
  view: Float32Array,
  rawBodyIds: Int32Array,
  scales: Float32Array,
  mesh: InstancedMesh,
): number {
  const out = mesh.instanceMatrix.array as Float32Array;
  const count = rawBodyIds.length;
  const viewLen = view.length;
  for (let i = 0; i < count; i += 1) {
    const rawId = rawBodyIds[i]!;
    const off = rawId * 8;
    if (rawId < 0 || off + 7 >= viewLen) continue;
    const px = view[off]!;
    const py = view[off + 1]!;
    const pz = view[off + 2]!;
    const qx = view[off + 3]!;
    const qy = view[off + 4]!;
    const qz = view[off + 5]!;
    const qw = view[off + 6]!;
    const sOff = i * 3;
    const sx = scales[sOff]!;
    const sy = scales[sOff + 1]!;
    const sz = scales[sOff + 2]!;

    const x2 = qx + qx;
    const y2 = qy + qy;
    const z2 = qz + qz;
    const xx = qx * x2;
    const xy = qx * y2;
    const xz = qx * z2;
    const yy = qy * y2;
    const yz = qy * z2;
    const zz = qz * z2;
    const wx = qw * x2;
    const wy = qw * y2;
    const wz = qw * z2;

    const m = i * 16;
    out[m] = (1 - (yy + zz)) * sx;
    out[m + 1] = (xy + wz) * sx;
    out[m + 2] = (xz - wy) * sx;
    out[m + 3] = 0;
    out[m + 4] = (xy - wz) * sy;
    out[m + 5] = (1 - (xx + zz)) * sy;
    out[m + 6] = (yz + wx) * sy;
    out[m + 7] = 0;
    out[m + 8] = (xz + wy) * sz;
    out[m + 9] = (yz - wx) * sz;
    out[m + 10] = (1 - (xx + yy)) * sz;
    out[m + 11] = 0;
    out[m + 12] = px;
    out[m + 13] = py;
    out[m + 14] = pz;
    out[m + 15] = 1;
  }
  mesh.instanceMatrix.needsUpdate = true;
  return count;
}

/**
 * 대조군(`?physics=rapier`) `InstancedMesh` 동기화: `IPhysicsWorld.getBodyPose` 를 읽어 동일한 행렬 배열에 기록한다.
 */
export function syncInstancedMeshFromWorld(
  world: IPhysicsWorld,
  handles: Int32Array,
  scales: Float32Array,
  mesh: InstancedMesh,
): number {
  const out = mesh.instanceMatrix.array as Float32Array;
  const count = handles.length;
  for (let i = 0; i < count; i += 1) {
    const pose = world.getBodyPose(handles[i]!);
    const px = pose.pos.x;
    const py = pose.pos.y;
    const pz = pose.pos.z;
    const qx = pose.rot.x;
    const qy = pose.rot.y;
    const qz = pose.rot.z;
    const qw = pose.rot.w;
    const sOff = i * 3;
    const sx = scales[sOff]!;
    const sy = scales[sOff + 1]!;
    const sz = scales[sOff + 2]!;

    const x2 = qx + qx;
    const y2 = qy + qy;
    const z2 = qz + qz;
    const xx = qx * x2;
    const xy = qx * y2;
    const xz = qx * z2;
    const yy = qy * y2;
    const yz = qy * z2;
    const zz = qz * z2;
    const wx = qw * x2;
    const wy = qw * y2;
    const wz = qw * z2;

    const m = i * 16;
    out[m] = (1 - (yy + zz)) * sx;
    out[m + 1] = (xy + wz) * sx;
    out[m + 2] = (xz - wy) * sx;
    out[m + 3] = 0;
    out[m + 4] = (xy - wz) * sy;
    out[m + 5] = (1 - (xx + zz)) * sy;
    out[m + 6] = (yz + wx) * sy;
    out[m + 7] = 0;
    out[m + 8] = (xz + wy) * sz;
    out[m + 9] = (yz - wx) * sz;
    out[m + 10] = (1 - (xx + yy)) * sz;
    out[m + 11] = 0;
    out[m + 12] = px;
    out[m + 13] = py;
    out[m + 14] = pz;
    out[m + 15] = 1;
  }
  mesh.instanceMatrix.needsUpdate = true;
  return count;
}
