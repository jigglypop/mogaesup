import { describe, expect, it } from 'vitest';
import { HARBOR_ISLAND } from '../scene/harbor';
import { beachLanding, cruisePose, HARBOR_BEACH, HOME_BEACH, TRIP_MS } from '../scene/surfBeach';
import { ISLANDS, shoreAt, type IslandShape } from '../scene/terrain';
import { plotsOf } from '../village';

const clearance = (shape: IslandShape, x: number, z: number) =>
  Math.hypot(x, z) - shoreAt(shape, Math.atan2(z, x));

describe('서퍼비치 항로', () => {
  const plots = plotsOf(Array.from({ length: 8 }, (_, i) => ({ id: String(i), element: 'wood' })));
  for (const [name, shape, bearing] of [['사주 집', ISLANDS.home, HOME_BEACH], ['공용섬', HARBOR_ISLAND, HARBOR_BEACH]] as const) {
    it(`${name}의 배가 물 위로 출항해 같은 자리로 돌아오고 승객은 모래 위에 내린다`, () => {
      const departure = cruisePose(shape, bearing, 0);
      const mid = cruisePose(shape, bearing, TRIP_MS / 2);
      expect(Math.hypot(mid.x - departure.x, mid.z - departure.z)).toBeGreaterThan(4);
      const end = cruisePose(shape, bearing, TRIP_MS);
      expect(end.x).toBeCloseTo(departure.x);
      expect(end.z).toBeCloseTo(departure.z);
      expect(end.facing).toBeCloseTo(departure.facing);
      for (let time = 0; time <= TRIP_MS; time += 100) {
        const { x, z, facing } = cruisePose(shape, bearing, time);
        expect(Number.isFinite(facing)).toBe(true);
        expect(clearance(shape, x, z)).toBeGreaterThan(1.8);
        if (shape === ISLANDS.home) {
          for (const plot of plots) expect(clearance(ISLANDS.neighbour, x - plot.x, z - plot.z)).toBeGreaterThan(1);
        }
      }
      const [x, , z] = beachLanding(shape, bearing);
      expect(clearance(shape, x, z)).toBeLessThan(-2.5);
    });
  }
});
