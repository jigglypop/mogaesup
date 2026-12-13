import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { FixedStepClock } from 'thousand/switch';
import { bootPhysicsWorld, type IPhysicsWorld, type Vec3 } from '../physics/engine';
import { useFrame } from './host';
import { Box3, Group, Quaternion, Vector3 } from './scene';

type Triple = readonly [number, number, number];

export interface HandBody {
  translation(): Vec3;
  linvel(): Vec3;
  linearDamping(): number;
  setTranslation(at: Vec3, wake: boolean): void;
  setLinvel(v: Vec3, wake: boolean): void;
  setAngvel(v: Vec3, wake: boolean): void;
  wakeUp(): void;
}
export type RapierRigidBody = HandBody;

interface Simulation {
  readonly world: IPhysicsWorld;
  readonly clock: FixedStepClock;
  readonly before: Set<() => void>;
  readonly after: Set<() => void>;
  readonly gravity: Vec3;
  alive: boolean;
}
const Hand = createContext<Simulation | null>(null);

export function useHandWorld() {
  const simulation = useContext(Hand);
  if (!simulation) throw Error('A collider or controller must be inside Physics');
  return simulation;
}

/** Every mounted preview owns one Thousand-Hand world and one fixed-step clock. */
export function Physics({ gravity = [0, -9.81, 0], paused = false, children }: {
  gravity?: Triple; paused?: boolean; children: ReactNode;
}) {
  const [x, y, z] = gravity;
  const [sim, setSim] = useState<Simulation>();
  const [failure, setFailure] = useState<Error>();
  useEffect(() => {
    let active = true;
    let instance: Simulation | undefined;
    const gravity = { x, y, z };
    void bootPhysicsWorld('cce', gravity).then(({ world }) => {
      if (!active) { world.free(); return; }
      instance = { world, gravity, clock: new FixedStepClock(60), before: new Set(), after: new Set(), alive: true };
      world.setRecordHistory(false);
      setSim(instance);
    }).catch(error => {
      if (active) setFailure(error instanceof Error ? error : Error(String(error)));
    });
    return () => {
      active = false;
      if (instance) {
        instance.alive = false;
        instance.world.free();
      }
    };
  }, [x, y, z]);
  useFrame((_, dt) => {
    if (paused || !sim?.alive) return;
    for (let n = sim.clock.advance(dt); n > 0; --n) {
      for (const update of sim.before) update();
      sim.world.step();
      for (const publish of sim.after) publish();
    }
  }, -75);
  if (failure) throw failure;
  return sim?.alive && sim.gravity.x === x && sim.gravity.y === y && sim.gravity.z === z
    ? <Hand.Provider value={sim}>{children}</Hand.Provider> : null;
}

interface Transform {
  position?: Triple;
  rotation?: Triple;
  friction?: number;
  restitution?: number;
}

/** A fixed grouping can either infer its box from the attached meshes or contain explicit colliders. */
export function RigidBody({ children, colliders, position, rotation, friction, restitution }: Transform & {
  children: ReactNode; type: 'fixed'; colliders: 'cuboid' | false;
}) {
  const ref = useRef<Group>(null);
  const sim = useHandWorld();
  useLayoutEffect(() => {
    if (!ref.current || !colliders) return;
    ref.current.updateWorldMatrix(true, true);
    const box = new Box3().setFromObject(ref.current);
    if (box.isEmpty()) return;
    const handle = sim.world.addStaticBox(box.getCenter(new Vector3()), box.getSize(new Vector3()).multiplyScalar(.5), friction, restitution);
    return () => { if (sim.alive) sim.world.removeBody(handle); };
  }, [sim, colliders, friction, restitution, position, rotation, children]);
  return <group ref={ref} position={position} rotation={rotation}>{children}</group>;
}

export function CuboidCollider({ args, position = [0, 0, 0], rotation = [0, 0, 0], friction, restitution }: Transform & {
  args: Triple;
}) {
  const ref = useRef<Group>(null);
  const sim = useHandWorld();
  const [hx, hy, hz] = args, [x, y, z] = position, [rx, ry, rz] = rotation;
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    node.updateWorldMatrix(true, false);
    const scale = node.getWorldScale(new Vector3());
    const half = { x: Math.abs(hx * scale.x), y: Math.abs(hy * scale.y), z: Math.abs(hz * scale.z) };
    const handle = sim.world.addStaticBox(node.getWorldPosition(new Vector3()), half, friction, restitution, node.getWorldQuaternion(new Quaternion()));
    return () => { if (sim.alive) sim.world.removeBody(handle); };
  }, [sim, hx, hy, hz, x, y, z, rx, ry, rz, friction, restitution]);
  return <group ref={ref} position={position} rotation={rotation} />;
}
