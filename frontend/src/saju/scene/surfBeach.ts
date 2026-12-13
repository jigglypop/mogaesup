import { gearAtan2, gearCos, gearPowRatio, gearSin } from 'thousand/gear';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { parasol } from './arch';
import type { Builder, V3 } from './build';
import { WATER_LEVEL } from './waterLevel';
import { shoreAt, type IslandShape } from './terrain';

export type BoatRide = {
  pose: () => ReturnType<typeof cruisePose>;
  landing: [number, number, number];
};

export function useBeachTrip(id: string | null, shape: IslandShape, bearing: number) {
  const [trip, setTrip] = useState<{ id: string; start: number } | null>(null);
  const started = trip && trip.id === id ? trip.start : null;
  useEffect(() => {
    if (!trip) return;
    if (id !== trip.id) {
      setTrip(null);
      return;
    }
    const timer = setTimeout(() => setTrip(null), Math.max(0, trip.start + TRIP_MS - performance.now()));
    return () => clearTimeout(timer);
  }, [id, trip]);
  const landing = useMemo(() => beachLanding(shape, bearing), [shape, bearing]);
  const ride = useMemo<BoatRide | null>(() => (started === null ? null : {
    pose: () => cruisePose(shape, bearing, performance.now() - started),
    landing,
  }), [started, shape, bearing, landing]);
  const position = useCallback((): [number, number, number] | null => {
    if (!ride) return null;
    const { x, y, z } = ride.pose();
    return [x, y, z];
  }, [ride]);
  const board = () => { if (id) setTrip({ id, start: performance.now() }); };
  return { ride, landing, position, board, returnToBeach: () => setTrip(null) };
}

export const HOME_BEACH = 5 * Math.PI / 8;
export const HARBOR_BEACH = 3 * Math.PI / 4;
export const TRIP_MS = 18_000;
export const SEAT_HEIGHT = 0.33;

/** A short circuit offshore of the beach, between the two neighbouring bridge approaches. */
export function cruisePose(shape: IslandShape, bearing: number, elapsed: number) {
  const turn = Math.max(0, Math.min(1, elapsed / TRIP_MS)) * 2 * Math.PI;
  const point = (angle: number): [number, number] => {
    const direction = bearing + gearSin(angle) * 0.13;
    const radius = shoreAt(shape, direction) + 2.0 + (1 - gearCos(angle)) * 2.6;
    return [radius * gearCos(direction), radius * gearSin(direction)];
  };
  const [x, z] = point(turn);
  const [aheadX, aheadZ] = point(turn + 0.001);
  return { x, y: WATER_LEVEL + 0.06 * gearSin(3 * turn), z, facing: gearAtan2(aheadX - x, aheadZ - z) };
}

export function beachLanding(shape: IslandShape, bearing: number): [number, number, number] {
  const radius = shoreAt(shape, bearing) - 3.2;
  return [gearCos(bearing) * radius, 0, gearSin(bearing) * radius];
}

/** Eight sewn panels drape between oak ribs. The hem falls a little farther
 * in the centre of each panel and meets its neighbours at the rib tips. */
function canvasParasol(b: Builder): void {
  const oak = { surface: 'wood', sides: 6 } as const;
  const fabric = { rough: 0.95, twoSided: true };
  b.cyl(0.014, 1.16, [0, 0.58, 0], '#70492e', oak);
  b.cyl(0.1, 0.05, [0, 0.025, 0], '#4a4542', { sides: 10, rough: 0.8 });
  for (let panel = 0; panel < 8; panel++) {
    const a = panel * Math.PI / 4, end = a + Math.PI / 4;
    const point = (r: number, u: number, hem = 0): V3 => {
      const arch = gearSin(u * Math.PI);
      const drape = 0.2 * gearPowRatio(r, 3, 2) + 0.027 * arch * r + hem * (0.037 + 0.028 * arch);
      const span = 0.72 * r * (1 + arch * 0.032 + (hem ? 0.014 : 0));
      return [
        span * (gearCos(a) * (1 - u) + gearCos(end) * u),
        1.17 - drape,
        span * (gearSin(a) * (1 - u) + gearSin(end) * u),
      ];
    };
    const cloth = panel % 2 ? '#e56a42' : '#ffe8bf';
    const strip = (r: number, hem = 0) => Array.from({ length: 7 }, (_, i) => point(r, 1 - i / 6, hem));
    b.sheet([strip(0.018), strip(0.25), strip(0.5), strip(0.76), strip(1)], cloth, fabric, false,
      (_, i) => i === 0 || i === 6 ? 0.74 : i === 1 || i === 5 ? 1.1 : 0.97);
    b.sheet([strip(1), strip(1, 0.78)], cloth, fabric);
    b.sheet([strip(1, 0.78), strip(1, 1)], '#fff1d3', fabric);
    b.limb([0, 0.25, 0.5, 0.76, 1].map(r => point(r, 0)), [0.005], '#aa7750', oak);
  }
  b.cyl(0.026, 0.044, [0, 1.18, 0], '#aa7750', oak);
}

/** Three longboards with coloured rails, pale stringers and fins, leaned into a timber rack beside two beach mats. */
export function surfCamp(b: Builder, at: V3, bearing: number, detailedParasol = false) {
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
    b.group([-3.1, 0, -0.75], () => {
      if (detailedParasol) canvasParasol(b);
      else parasol(b, [0, 0, 0], '#f16b49');
    }, 0, 1.65);
    for (const [x, color] of [[-2.55, '#227e9c'], [-3.65, '#f99f57']] as const) {
      b.box([0.7, 0.035, 1.58], [x, 0.03, 0.65], color, { rough: 1 });
      for (const z of [0.07, 0.21, 1.09, 1.23]) b.box([0.7, 0.012, 0.055], [x, 0.052, z], '#ffead4', { rough: 1 });
    }
  }, Math.PI / 2 - bearing);
}
