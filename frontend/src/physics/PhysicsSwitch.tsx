// React Three Fiber 씬(`Scene.tsx`, `arena.tsx`, `Shore.tsx`, `kart`, `character/viewer.tsx`)을
// `IPhysicsWorld` 런타임 스위치(`?physics=cce` 기본, `?physics=rapier` 대조)로 라우팅하는 브릿지.

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from 'react';

import { useFrame } from '../grain/host';
import { FixedStepClock } from 'thousand/switch';
import {
  CuboidCollider as RapierCuboidCollider,
  Physics as RapierPhysics,
  RigidBody as RapierRigidBodyComp,
  type RapierRigidBody,
} from '../grain/bodies';
import { WorldPhysics as GaesupWorldPhysics } from '../grain/runtime';

import {
  bootPhysicsWorld,
  resolvePhysicsBackend,
  type BootedPhysicsWorld,
  type IPhysicsWorld,
  type PhysicsBackendKind,
} from './engine';

export type PhysicsRigidBody = RapierRigidBody;

export interface PhysicsSwitchContextValue {
  readonly backend: PhysicsBackendKind;
  readonly booted: BootedPhysicsWorld | null;
  readonly world: IPhysicsWorld | null;
  readonly simd128: boolean;
}

const PhysicsSwitchContext = createContext<PhysicsSwitchContextValue>({
  backend: 'cce',
  booted: null,
  world: null,
  simd128: false,
});

export function usePhysicsSwitch(): PhysicsSwitchContextValue {
  return useContext(PhysicsSwitchContext);
}

function SwitchedWorldStepper({ world, paused }: { world: IPhysicsWorld | null; paused?: boolean }) {
  const clock = useMemo(() => new FixedStepClock(), [world]);
  useFrame((_, dt) => {
    if (!world || paused) return;
    const count = clock.advance(dt);
    for (let i = 0; i < count; i++) world.step();
  });
  return null;
}

/**
 * `IPhysicsWorld` 런타임 스위치 프로바이더: URL 쿼리(`?physics=cce` | `?physics=rapier`)에 따라
 * Thousand-Hand Zero-FPU SIMD128 또는 Rapier 어댑터를 초기화한다.
 */
export function PhysicsSwitchProvider({
  children,
  gravity = [0, -9.81, 0],
  paused = false,
  stepInFrame = true,
}: {
  children: ReactNode;
  gravity?: [number, number, number];
  paused?: boolean;
  stepInFrame?: boolean;
}) {
  const backend = useMemo(() => resolvePhysicsBackend(), []);
  const [booted, setBooted] = useState<BootedPhysicsWorld | null>(null);
  const gx = gravity[0];
  const gy = gravity[1];
  const gz = gravity[2];

  useEffect(() => {
    let alive = true;
    let instance: BootedPhysicsWorld | null = null;
    void bootPhysicsWorld(backend, { x: gx, y: gy, z: gz }).then(
      (ready) => {
        if (!alive) {
          ready.world.free();
          return;
        }
        instance = ready;
        setBooted(ready);
      },
      () => {
        // jsdom 등 WASM fetch 미지원 단위 테스트 환경에서는 안전하게 무시한다.
      },
    );
    return () => {
      alive = false;
      if (instance) {
        instance.world.free();
        instance = null;
      }
      setBooted(null);
    };
  }, [backend, gx, gy, gz]);

  const value = useMemo<PhysicsSwitchContextValue>(
    () => ({
      backend,
      booted,
      world: booted?.world ?? null,
      simd128: booted?.simd128 ?? false,
    }),
    [backend, booted],
  );

  return (
    <PhysicsSwitchContext.Provider value={value}>
      {stepInFrame && <SwitchedWorldStepper world={value.world} paused={paused} />}
      {children}
    </PhysicsSwitchContext.Provider>
  );
}

/** `Scene.tsx` 에서 `the island runtime` 의 `<WorldPhysics>` 를 `IPhysicsWorld` 스위치로 감싸는 드롭인 래퍼. */
export function SwitchedWorldPhysics(props: ComponentProps<typeof GaesupWorldPhysics>) {
  return (
    <PhysicsSwitchProvider paused={props.paused}>
      <GaesupWorldPhysics {...props} />
    </PhysicsSwitchProvider>
  );
}

/** `character/viewer.tsx` 등에서 `<Physics>` 를 `IPhysicsWorld` 스위치로 감싸는 드롭인 래퍼. */
export function SwitchedPhysics(props: ComponentProps<typeof RapierPhysics>) {
  const gravity = Array.isArray(props.gravity) ? (props.gravity as [number, number, number]) : undefined;
  return (
    <PhysicsSwitchProvider gravity={gravity} paused={props.paused}>
      <RapierPhysics {...props} />
    </PhysicsSwitchProvider>
  );
}

/** `RigidBody` 드롭인 래퍼 (기존 R3F 물리 트리와 `IPhysicsWorld` 스위치를 함께 유지). */
export function SwitchedRigidBody(props: ComponentProps<typeof RapierRigidBodyComp>) {
  return <RapierRigidBodyComp {...props} />;
}

/**
 * `CuboidCollider` 드롭인 래퍼: `IPhysicsWorld` 스위치(`?physics=cce` / `?physics=rapier`)에
 * 정적 박스 콜라이더를 자동 등록·해제하고 기존 R3F 콜라이더도 유지한다.
 */
export function SwitchedCuboidCollider(props: ComponentProps<typeof RapierCuboidCollider>) {
  const { world } = usePhysicsSwitch();
  const handleRef = useRef<number>(-1);
  const args = props.args;
  const hx = args?.[0] ?? 0.5;
  const hy = args?.[1] ?? 0.5;
  const hz = args?.[2] ?? 0.5;
  const pos = props.position;
  const px = Array.isArray(pos) ? Number(pos[0] ?? 0) : 0;
  const py = Array.isArray(pos) ? Number(pos[1] ?? 0) : 0;
  const pz = Array.isArray(pos) ? Number(pos[2] ?? 0) : 0;

  useEffect(() => {
    if (!world) return;
    const h = world.addStaticBox({ x: px, y: py, z: pz }, { x: hx, y: hy, z: hz });
    handleRef.current = h;
    return () => {
      if (handleRef.current >= 0) {
        world.removeBody(handleRef.current);
        handleRef.current = -1;
      }
    };
  }, [world, px, py, pz, hx, hy, hz]);

  return <RapierCuboidCollider {...props} />;
}
