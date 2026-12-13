import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { RENDERER_LOST_EVENT } from '../rendering/worldRenderer';
import { useHandWorld, type HandBody } from './bodies';
import { useFrame, useThree } from './host';
import { Raycaster, Vector2, Mesh, MeshStandardMaterial, PerspectiveCamera, type Group, type Object3D, type Vector3 } from './scene';

export function useRendererRecovery() {
  const [key, remount] = useState(0);
  useEffect(() => {
    const restart = () => remount(previous => previous + 1);
    window.addEventListener(RENDERER_LOST_EVENT, restart);
    return () => window.removeEventListener(RENDERER_LOST_EVENT, restart);
  }, []);
  return key;
}

/** Preview material tweaks are reversible, including when several meshes share one material. */
export function normalizeImportedMaterials(root: Object3D, _purpose: 'figure') {
  const saved = new Map<MeshStandardMaterial, { metalness: number; roughness: number }>();
  root.traverse(node => {
    if (!(node instanceof Mesh)) return;
    for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
      if (!(material instanceof MeshStandardMaterial) || saved.has(material)) continue;
      const { metalness, roughness } = material;
      saved.set(material, { metalness, roughness });
      material.metalness = Math.min(.25, metalness);
      material.roughness = Math.max(.55, roughness);
      material.needsUpdate = true;
    }
  });
  return () => {
    for (const [material, values] of saved) Object.assign(material, values, { needsUpdate: true });
    saved.clear();
  };
}

interface CameraOption {
  xDistance: number; yDistance: number; zDistance: number; fov: number;
  zoom: number; minZoom: number; maxZoom: number; zoomSpeed: number; enableZoom: boolean;
}
interface View {
  model: Object3D;
  cameraOption?: CameraOption;
  active: boolean;
  setInteractionActive(value: boolean): void;
}
const ViewContext = createContext<View | null>(null);

export function ViewWorld({ children, model, cameraOption }: {
  children: ReactNode; model: Object3D; cameraOption?: CameraOption;
}) {
  const state = useMemo<View>(() => ({
    model, cameraOption, active: false,
    setInteractionActive(value) { this.active = value; },
  }), [model, cameraOption]);
  return <ViewContext.Provider value={state}>{children}</ViewContext.Provider>;
}

export function useViewStore() {
  const view = useContext(ViewContext);
  if (!view) throw Error('The preview model must be inside ViewWorld');
  return view;
}

const controls = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowRight', 'ArrowLeft', 'ShiftLeft', 'ShiftRight', 'Space']);

/** Keyboard movement is scoped to the focused preview. Only the fixed-step solver advances the capsule. */
export function ViewController({ clickToMove, position, colliderSize, rigidBodyRef, outerGroupRef, innerGroupRef, children }: {
  clickToMove?: boolean; position: Vector3; colliderSize: { height: number; radius: number };
  rigidBodyRef: RefObject<HandBody | null>; outerGroupRef: RefObject<Group | null>; innerGroupRef: RefObject<Group | null>;
  children: ReactNode;
}) {
  const sim = useHandWorld();
  const view = useViewStore();
  const canvas = useThree(state => state.gl.domElement);
  const camera = useThree(state => state.camera);
  const { radius, height } = colliderSize;
  const zoom = useRef(1);
  useLayoutEffect(() => {
    const { world, clock, before, after } = sim;
    const outer = outerGroupRef.current!, inner = innerGroupRef.current!;
    const option = view.cameraOption;
    if (option && camera instanceof PerspectiveCamera) {
      zoom.current = option.zoom;
      camera.fov = option.fov;
      camera.updateProjectionMatrix();
    }
    const half = Math.max(0, height / 2 - radius);
    const center = half + radius;
    const id = world.addKinematicCapsule({ x: position.x, y: position.y + center, z: position.z }, half, radius);
    const keys = new Set<string>();
    let target: { x: number; z: number } | undefined;
    const aim = (event: MouseEvent) => {
      if (!clickToMove) return;
      const frame = canvas.getBoundingClientRect();
      const mouse = new Vector2((event.clientX - frame.x) * 2 / frame.width - 1, 1 - (event.clientY - frame.y) * 2 / frame.height);
      const caster = new Raycaster();
      caster.setFromCamera(mouse, camera);
      const { origin, direction } = caster.ray;
      if (direction.y >= -.0001) return;
      const t = (outer.position.y - origin.y) / direction.y;
      if (t > 0) target = { x: origin.x + direction.x * t, z: origin.z + direction.z * t };
    };
    canvas.addEventListener('click', aim);
    const down = (event: KeyboardEvent) => {
      if (!view.active || !controls.has(event.code) || event.metaKey || event.ctrlKey || event.altKey) return;
      keys.add(event.code);
      event.preventDefault();
    };
    const up = (event: KeyboardEvent) => { keys.delete(event.code); };
    const reset = () => { keys.clear(); target = undefined; };
    const wheel = (event: WheelEvent) => {
      if (!option?.enableZoom) return;
      zoom.current = Math.min(option.maxZoom, Math.max(option.minZoom, zoom.current * Math.exp(-event.deltaY * option.zoomSpeed)));
      event.preventDefault();
    };
    canvas.addEventListener('keydown', down);
    canvas.addEventListener('keyup', up);
    canvas.addEventListener('blur', reset);
    window.addEventListener('blur', reset);
    canvas.addEventListener('wheel', wheel, { passive: false });

    const velocity = { x: 0, y: 0, z: 0 };
    let grounded = false;
    const sync = () => {
      const { pos } = world.getBodyPose(id);
      outer.position.set(pos.x, pos.y - center, pos.z);
    };
    const api: HandBody = {
      translation: () => ({ x: outer.position.x, y: outer.position.y, z: outer.position.z }),
      linvel: () => velocity,
      setTranslation(at) {
        world.setTranslation(id, { x: at.x, y: at.y + center, z: at.z });
        sync();
      },
      setLinvel(v) { Object.assign(velocity, v); world.setLinearVelocity(id, v); },
      setAngvel(v) { world.setAngularVelocity(id, v); },
      wakeUp() { world.wakeBody(id); },
      linearDamping: () => 0,
    };
    rigidBodyRef.current = api;
    sync();
    const held = (key: string, alt: string) => Number(keys.has(key) || keys.has(alt));
    const step = () => {
      if (!view.active) keys.clear();
      const right = held('KeyD', 'ArrowRight') - held('KeyA', 'ArrowLeft');
      const down = held('KeyS', 'ArrowDown') - held('KeyW', 'ArrowUp');
      if (right || down || !view.active) target = undefined;
      const xBack = option?.xDistance ?? 0, zBack = option?.zDistance ?? 1;
      let x = right * zBack + down * xBack;
      let z = down * zBack - right * xBack;
      if (target) {
        x = target.x - outer.position.x;
        z = target.z - outer.position.z;
        if (Math.hypot(x, z) < .08) { target = undefined; x = z = 0; }
      }
      const speed = (held('ShiftLeft', 'ShiftRight') ? 6.5 : 3) / (Math.hypot(x, z) || 1);
      if (grounded && keys.delete('Space')) velocity.y = 4.8;
      velocity.y += sim.gravity.y / clock.hz;
      const move = world.moveCharacter(id, {
        x: x * speed / clock.hz, y: velocity.y / clock.hz, z: z * speed / clock.hz,
      }, .2, grounded && velocity.y <= 0 ? .12 : 0);
      grounded = move.grounded;
      velocity.x = move.dx * clock.hz;
      velocity.z = move.dz * clock.hz;
      if (grounded && velocity.y < 0) velocity.y = 0;
      if (x || z) inner.rotation.y = Math.atan2(-x, -z);
    };
    before.add(step);
    after.add(sync);
    return () => {
      before.delete(step);
      after.delete(sync);
      if (sim.alive) world.removeBody(id);
      if (rigidBodyRef.current === api) rigidBodyRef.current = null;
      canvas.removeEventListener('click', aim);
      canvas.removeEventListener('keydown', down);
      canvas.removeEventListener('keyup', up);
      canvas.removeEventListener('blur', reset);
      window.removeEventListener('blur', reset);
      canvas.removeEventListener('wheel', wheel);
    };
  }, [clickToMove, camera, canvas, sim, view, position, radius, height, outerGroupRef, innerGroupRef, rigidBodyRef]);
  useFrame(() => {
    const at = outerGroupRef.current?.position;
    const option = view.cameraOption;
    if (!option || !at) return;
    const targetY = at.y + .55 * height;
    camera.position.set(at.x + option.xDistance / zoom.current,
      targetY + (option.yDistance - .55 * height) / zoom.current,
      at.z + option.zDistance / zoom.current);
    camera.lookAt(at.x, targetY, at.z);
  }, -30);
  return <group ref={outerGroupRef}><group ref={innerGroupRef}>{children}</group></group>;
}
