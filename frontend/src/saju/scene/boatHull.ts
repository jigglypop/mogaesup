import type { Builder, V3 } from './build';
import { SEAT_HEIGHT } from './surfBeach';

/** The launch is drawn about its waterline with its bow pointing along +z.
 * Both renderers and the passenger preview share the same seat and sail. */
export function drawBoatHull(b: Builder): void {
  const stations = [[-1.48, 0.48, 0.32], [-1.0, 0.66, 0.32], [0, 0.72, 0.34], [0.85, 0.56, 0.37], [1.58, 0.065, 0.52]] as const;
  const shell = stations.map(([z, w, y]): V3[] => [[-w, y, z], [-w * 0.82, 0.015, z], [0, -0.27, z], [w * 0.82, 0.015, z], [w, y, z]]);
  const finish = { rough: 0.65, twoSided: true };
  b.sheet(shell, '#197c91', finish);
  // Close both ends beneath the rim. The bow still spans 13 cm at its tip.
  for (const row of [shell[0]!, [...shell[shell.length - 1]!].reverse()]) {
    const y = row[0]![1];
    b.sheet([row, row.map(([x, , z]): V3 => [x, y, z])], '#197c91', finish);
  }
  const floor = stations.map(([z, w]): V3[] => [[-w * 0.85, 0.2, z], [w * 0.85, 0.2, z]]);
  b.sheet(floor, '#b98757', { surface: 'wood', rough: 0.85, twoSided: true });
  for (const side of [-1, 1]) {
    const rim = stations.map(([z, w, y]): V3 => [side * w, y, z]);
    b.limb(rim, rim.map(() => 0.045), '#fff4d9', { sides: 6 });
  }
  b.box([1.2, 0.07, 0.39], [0, SEAT_HEIGHT - 0.035, -0.03], '#dfab71', { surface: 'wood' });
  b.box([1.08, 0.07, 0.3], [0, 0.3, -0.88], '#dfab71', { surface: 'wood' });
  b.cyl(0.038, 3.1, [0, 1.65, 1.08], '#dfab71', { sides: 8, surface: 'wood' });
  const sailRow = (fraction: number): V3[] => {
    const y = 1.28 + 1.85 * fraction;
    const foot = 1 - fraction;
    return [[0, y, 1.07], [0.27 * foot, y, 1.07 - 0.65 * foot], [0.34 * foot, y, 1.05 - 1.47 * foot]];
  };
  const bands = [0, 0.28, 0.46, 0.64, 0.985];
  ['#ffeed3', '#ed754c', '#27a7a5', '#fff3d9'].forEach((color, i) => {
    b.sheet([sailRow(bands[i]!), sailRow(bands[i + 1]!)], color, { rough: 0.95, twoSided: true });
  });
}
