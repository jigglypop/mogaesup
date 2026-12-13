import type { Action } from '../live';
import { WATER_LEVEL } from './waterLevel';

type Medium = 'land' | 'wade' | 'swim';
type Pose = {
  x: number; y: number; z: number; facing: number;
  state: Medium | 'inactive' | 'sail';
  depth: number; waterY: number; frame: number; ready: boolean;
  forwardX: number; forwardZ: number; action: Action;
};

// One live local pose for the sea pass, in world metres. y is the support
// level of the feet; a jump or a paddle may lift the animated pose above it.
export const seaWalker: Pose = {
  x: 0, y: 0, z: 0, facing: 0, state: 'inactive',
  depth: 0, waterY: WATER_LEVEL, frame: 0, ready: false,
  forwardX: 0, forwardZ: -1, action: 'idle',
};

export type Drive = { along: number; across: number; run: boolean };
export type WalkArea = {
  height: (x: number, z: number) => number;
  minX: number; maxX: number; minZ: number; maxZ: number;
};
type Capture = { walkerStart?: { x: number; z: number; facing?: number }; walker?: Pose };

export function walkerCapture(): Capture | undefined {
  if (typeof window === 'undefined' || !['127.0.0.1','localhost','[::1]'].includes(window.location.hostname)) return;
  return (window as Window & { __coastBench?: Capture }).__coastBench;
}

export const directionalCodes = new Set(['KeyW','KeyS','KeyA','KeyD','ArrowUp','ArrowDown','ArrowLeft','ArrowRight']);

export function readDrive(held: ReadonlySet<string>): Drive | null {
  const axis = (a: string, b: string) => Number(held.has(a) || held.has(b));
  const along = axis('KeyW','ArrowUp') - axis('KeyS','ArrowDown');
  const across = axis('KeyD','ArrowRight') - axis('KeyA','ArrowLeft');
  return along || across ? { along, across, run: held.has('ShiftLeft') || held.has('ShiftRight') } : null;
}

// The submitted camera's +X axis stays horizontal even at steep pitch.
// Normalise once to remove camera packing error. Its perpendicular is forward.
export function walkBasis(rightX: number, rightZ: number) {
  const n = Math.hypot(rightX,rightZ);
  return n > 1e-6 ? { x: rightZ / n, z: -rightX / n } : { x: 0, z: -1 };
}

export function support(bottom: number) {
  const draft = .68;
  const depth = Math.max(0, WATER_LEVEL - bottom);
  const state: Medium = depth <= 0 ? 'land' : depth < draft ? 'wade' : 'swim';
  const immersion = Math.min(1,depth/draft);
  return { state, depth, immersion, y: Math.max(bottom,WATER_LEVEL-draft) };
}

type Point = [number, number, number];
export function walkStep(
  at: Point, target: Point | null, drive: Drive | null, forward: {x:number; z:number},
  run: boolean, delta: number, immersion: number, area?: WalkArea,
) {
  const dx = drive ? forward.x*drive.along - forward.z*drive.across : target ? target[0]-at[0] : 0;
  const dz = drive ? forward.z*drive.along + forward.x*drive.across : target ? target[2]-at[2] : 0;
  const distance = Math.hypot(dx,dz);
  if (distance < .08 || delta <= 0) return null;
  const fast = drive ? drive.run : run || distance > 5;
  const speed = (fast ? 8.5 : 4.2) * (1-immersion) + (fast ? 3.4 : 2.5) * immersion;
  const step = Math.min(drive ? Infinity : distance,speed*delta) / distance;
  let x = at[0]+step*dx, z = at[2]+step*dz;
  if (area) {
    x = Math.max(area.minX,Math.min(area.maxX,x));
    z = Math.max(area.minZ,Math.min(area.maxZ,z));
  }
  if (Math.abs(x-at[0])+Math.abs(z-at[2]) < 1e-8) return null;
  return { x,z,facing:Math.atan2(x-at[0],z-at[2]),running:fast && immersion < .5 };
}
