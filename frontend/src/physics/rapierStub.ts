// CCE-only 빌드(`VITE_PHYSICS_CCE_ONLY=1`) 시 `@dimforge/rapier3d-compat` 를 대체하는 경량 진입점.
// 실제 물리 연산과 WASM 실행은 전량 `thousand/hand` (Zero-FPU SIMD128) 로 연결된다.

export {
  ActiveEvents,
  CoefficientCombineRule,
  Collider,
  ColliderDesc,
  EventQueue,
  KinematicCharacterController,
  Ray,
  RigidBody,
  RigidBodyDesc,
  RigidBodyType,
  World,
  init,
  version,
} from 'thousand/hand';

export class Vector3 {
  x: number;
  y: number;
  z: number;
  constructor(x: number, y: number, z: number) {
    this.x = x;
    this.y = y;
    this.z = z;
  }
}

export class Quaternion {
  x: number;
  y: number;
  z: number;
  w: number;
  constructor(x: number, y: number, z: number, w: number) {
    this.x = x;
    this.y = y;
    this.z = z;
    this.w = w;
  }
}
