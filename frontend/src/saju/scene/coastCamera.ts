import {seaWalker} from './seaWalker';
import { gearCos, gearSin } from 'thousand/gear';
type Point = [number, number, number];

// Local @ydh2244 fixture only. Existing beach, sea, rock shelf and meadow.
// The application camera is unchanged except with the loopback capture driver.
const shots: Record<string, [number, number, number, number, number, number]> = {
  wide: [0, 1.35, 1, 59, -.42, .775],
  beach: [-9.45,.4,25.35,11.6,-.36,.59],
  stones: [-4.89,.13,29.33,3.65,-.34,.38],
  sandLow: [-7.95,.05,27.5,20,.17,.64],
  sandMid: [-7.95,.05,27.5,6,.17,.64],
  sandHigh: [-7.95,.05,27.5,1.6,.17,.64],
  macro: [-7.75,.01,27.35,.265,.39,.515],
  grains: [-7.95,.05,27.5,1.43,.46,.32],
  foam: [-7.95,-.19,29.72,1.94,.68,.49],
  pond: [4.85,.1,6.35,4.65,-.62,.72],
  medium: [-7, .25, 27, 15, -.76, .51],
  close: [11, .24, 28.15, 4.2, -.13, .39],
  splash: [-8.3, .05, 32.4, 2.25, .29, .27],
  sand: [-10.81, -.18, 29.3, 4.6, -1.0, .51],
  grove: [-3, 1.6, -20.6, 8.7, 2.35, .37],
  ocean: [11, -.15, 31, 13, .85, .78],
  maple: [10.5, 2.53, 3, 6.75, -.53, .24],
  canopy: [10.35, 3.36, 4, 2.85, -.48, .21],
  wade: [-7.7, .18, 29.63, 4.55, -.12, .53],
  clear: [-7.9, -.21, 31.1, 4.85, .5, .65],
  meadow: [5,.64,14,4.5,-.48,.24],
  well: [-3468/2048, 39/2048, 26684/2048, 2820/720, -.59, .83],
  'grass-closeup': [5,.58,14,2.3,-.4,.18],
  hull: [-12.1,.46,30.24,5.25,-.36,.61],
  orchard: [5.46, .93, 2.45, 2.8,-.41,.28],
  bonsai: [-1.92,1,8.1,3.2,.86,.36],
  blades: [5,.58,14,2.3,-.4,.18],
  brazier: [6.7,.52,2.45,1.75,-.68,.24],
  copper: [2.22,.56,9.24,1.9,.25,.36],
  lawn: [7,.62,26,4.8,-.2,.35],
  yard: [3, 1, 3, 16, -.75, .615],
};
export function coastCamera(shot: string, eye: Point, target: Point, tanY: number, aspect: number, bounds?:readonly [number,number,number,number,number,number]) {
  const [x, y, z, span, yaw, pitch] = bounds
    ? [(bounds[0]+bounds[3])/2048, (bounds[1]+bounds[4])/2048, (bounds[2]+bounds[5])/2048,
       Math.max(2.45, (bounds[3]-bounds[0])/780,(bounds[4]-bounds[1])/540,(bounds[5]-bounds[2])/720),
       -.59,shot.startsWith('bridge:')?.83:shot.startsWith('lantern:')?.69:.47] as const
    : shot==='swimmer'
    ? [seaWalker.x, .09, seaWalker.z, 2.9, -.12, .38] as const
    : shots[shot] ?? shots.medium!;
  const dist = span * Math.max(1, (16 / 9) / aspect) / (2 * tanY);
  target[0] = x; target[1] = y; target[2] = z;
  eye[0] = x + dist * gearCos(pitch) * gearSin(yaw);
  eye[1] = y + dist * gearSin(pitch);
  eye[2] = z + dist * gearCos(pitch) * gearCos(yaw);
}
