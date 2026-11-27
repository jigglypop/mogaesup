import { parasol } from './arch';
import type { Builder, V3 } from './build';
import { WATER_LEVEL } from './mood';
import { shoreAt, type IslandShape } from './terrain';

export const HOME_BEACH = 5 * Math.PI / 8;
export const HARBOR_BEACH = 3 * Math.PI / 4;
export const TRIP_MS = 18_000;
export const SEAT_HEIGHT = 0.33;

/** A short circuit offshore of the beach, between the two neighbouring bridge approaches. */
export function cruisePose(shape: IslandShape, bearing: number, elapsed: number) {
  const turn = Math.max(0, Math.min(1, elapsed / TRIP_MS)) * 2 * Math.PI;
  const point = (angle: number): [number, number] => {
    const direction = bearing + Math.sin(angle) * 0.13;
    const radius = shoreAt(shape, direction) + 2.0 + (1 - Math.cos(angle)) * 2.6;
    return [radius * Math.cos(direction), radius * Math.sin(direction)];
  };
  const [x, z] = point(turn);
  const [aheadX, aheadZ] = point(turn + 0.001);
  return { x, y: WATER_LEVEL + 0.06 * Math.sin(3 * turn), z, facing: Math.atan2(aheadX - x, aheadZ - z) };
}

export function beachLanding(shape: IslandShape, bearing: number): [number, number, number] {
  const radius = shoreAt(shape, bearing) - 3.2;
  return [Math.cos(bearing) * radius, 0, Math.sin(bearing) * radius];
}

/** Three longboards with coloured rails, pale stringers and fins, leaned into a timber rack beside two beach mats. */
export function surfCamp(b: Builder, at: V3, bearing: number) {
  b.group(at, () => {
    const wood = { surface: 'wood' as const, rough: 0.88 };
    b.group([0, 0, 0], () => {
      for (const x of [-1.35, 1.35]) b.box([0.1, 1.35, 0.11], [x, 0.65, -0.28], '#92664b', wood);
      b.box([2.85, 0.11, 0.12], [0, 1.12, -0.28], '#bf956b', wood);
      ['#ed6847', '#24b6ae', '#ffbd42'].forEach((color, i) => {
        b.group([(i - 1) * 0.87, 1.2, 0], () => {
          b.ball(1, [0, 0, 0], color, { scale: [0.39, 1.24, 0.085], detail: 18, rough: 0.45 });
          b.ball(1, [0, 0, 0.07], '#fff0d2', { scale: [0.032, 1.13, 0.02], detail: 10, rough: 0.55 });
          b.box([0.42, 0.11, 0.035], [0, -0.53, 0.073], '#fff0d2', { rough: 0.55 }, [0, 0, -0.24]);
          b.cone(0.13, 0.3, [0, -0.78, -0.14], '#46495b', { sides: 3 }, [Math.PI / 2, 0, 0]);
        }, [-0.16, 0, (i - 1) * 0.08]);
      });
    }, bearing - Math.PI / 4);
    b.group([-3.1, 0, -0.75], () => parasol(b, [0, 0, 0], '#f16b49'), 0, 1.65);
    for (const [x, color] of [[-2.55, '#227e9c'], [-3.65, '#f99f57']] as const) {
      b.box([0.7, 0.035, 1.58], [x, 0.03, 0.65], color, { rough: 1 });
      for (const z of [0.07, 0.21, 1.09, 1.23]) b.box([0.7, 0.012, 0.055], [x, 0.052, z], '#ffead4', { rough: 1 });
    }
  }, Math.PI / 2 - bearing);
}
