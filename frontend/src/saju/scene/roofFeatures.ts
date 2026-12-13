import { gearAtan2, gearCos, gearHypot, gearSin } from 'thousand/gear';
import type { Element } from '../elements';
import { roofOf, type House } from '../profile';
import { gableRoof, windowAt } from './arch';
import type { Builder, V3 } from './build';

// Height of the main ridge above the foundation in each of the five house plans.
const RIDGE: Record<Element, number> = { wood: 4.01, fire: 4.22, earth: 4.06, metal: 3.53, water: 4.17 };
const FINISH: Record<Element, string> = { wood: '#487362', fire: '#ab5941', earth: '#ae8953', metal: '#83959e', water: '#47738a' };
const FRAME = '#433c38';
const BRASS = '#c5a46a';
const SEAM = { metal: 0.55, rough: 0.48, sides: 8 };
const CLADDING = { metal: 0.32, rough: 0.58 };
const TAU = Math.PI * 2;
const GABLES = [[-1.05, 1.35, 0.8], [0.88, 1.8, 1.3]] as const;
const DEPTH = 2.36;
const VERGE = 0.16;
const OVER = 0.13;
const EAVES = 0.17;
const CENTRE_Z = 0.36;

function twinGables(b: Builder, paint: string): void {
  // Two cross-gables meet the main roof at different heights. Their cheeks end inside the original slopes.
  for (const [x, width, rise] of GABLES) {
    b.box([width, 1.35, DEPTH], [x, -0.5, CENTRE_Z], '#d6c3a3', { surface: 'plaster' });
    gableRoof(b, [x, EAVES, CENTRE_Z], {
      width: DEPTH, depth: width, rise, over: OVER, verge: VERGE, wall: '#ddccb1',
      trim: FRAME, cover: { kind: 'plain', color: paint }, ridge: paint, both: true,
    }, Math.PI / 2);
    for (const side of [-1, 1]) {
      const z = CENTRE_Z + side * (DEPTH / 2 + 0.015);
      windowAt(b, [x, 0.12 + rise * 0.11, z], { size: [width * 0.45, 0.58], frame: FRAME }, side === 1 ? 0 : Math.PI);
    }
  }
}

/** Thin clay courses above the plain decks. The World camera can see each
 * slope from underneath, so the original closed roof stays in place. */
export function drawWorldGableCourses(b: Builder, house: House): void {
  if (roofOf(house) !== 'gables') return;
  const paint = FINISH[house.accent ?? house.style];
  const timber = { surface: 'wood', rough: 0.78 } as const;
  for (const [x, width, rise] of GABLES) {
    const angle = gearAtan2(rise, width / 2);
    const cos = gearCos(angle), sin = gearSin(angle);
    const length = (width / 2 + OVER) / cos;
    const columns = 13, rows = Math.ceil(length / 0.31);
    const step = (DEPTH + 2 * VERGE) / columns;
    const course = length / rows;
    const top = RIDGE[house.style] + EAVES + rise;
    for (const side of [-1, 1]) {
      for (let row = 0; row < rows; row++) {
        for (let column = 0; column < columns; column++) {
          const z = CENTRE_Z + (column + 0.5 - columns / 2) * step;
          const end = (row + 1) * course + b.between(0, 0.014);
          const tint = b.between(0.72, 1.25);
          // Roll each tile down into side gutters. The closing lip casts a
          // thin shadow over the next course, even at low winter sun.
          const section = (distance: number, lift: number): V3[] =>
            [0, 0.5, 1].map((u): V3 => {
              const height = lift + (u === 0.5 ? 0.048 : 0);
              return [
                x + side * (distance * cos + height * sin),
                top - distance * sin + height * cos,
                z + side * (0.5 - u) * step,
              ];
            });
          b.sheet([
            section(row * course, 0.046),
            section(end, 0.075),
            section(end, 0.044),
          ], paint, { surface: 'clay', rough: 0.72 }, false,
          (line, i) => tint * (line === 2 ? 0.48 : line === 1 ? 1.18 : 0.83) * (i === 1 ? 1 : 0.76));
        }
      }
      const front = CENTRE_Z + side * (DEPTH / 2 + 0.026);
      const y = RIDGE[house.style] + 0.12 + rise * 0.11;
      b.box([width * 0.55 + 0.14, 0.056, 0.18], [x, y - 0.37, front], '#b39168', timber);
      for (const edge of [-1, 1]) {
        const post = x + edge * (width / 2 - 0.04);
        b.box([0.08, 1.29, 0.065], [post, RIDGE[house.style] - 0.51, front], FRAME, timber);
        // Louvered shutters beside the sash, clear of its window opening.
        const wing = width * 0.15;
        const center = x + edge * (width * 0.225 + 0.063 + wing / 2);
        b.box([wing, 0.66, 0.045], [center, y, front], '#324339', timber);
        for (let slat = -3; slat <= 3; slat++) {
          b.box([wing * 0.84, 0.057, 0.026], [center, y + slat * 0.08, front + 0.028 * side],
            '#5c745e', timber, [-0.36 * side, 0, 0]);
        }
      }
      for (let i = 1; i <= 5; i++) {
        const boardY = y - 0.505 - i * 0.127;
        b.box([width - 0.15, 0.119, 0.022], [x, boardY, front - side * 0.012],
          '#d6b28a', { ...timber, vary: 0.14 });
      }
    }
  }
}

function glasshouse(b: Builder, paint: string): void {
  // The attic sits astride the ridge. The cheeks continue below its visible base down to the roof.
  b.box([3.25, 1.8, 1.3], [0.08, -0.025, 0], '#cbdacb', { surface: 'plaster' });
  for (const side of [-1, 1]) {
    windowAt(b, [0.08, 0.45, side * 0.655], { size: [3.08, 0.66], frame: paint, bars: [7, 1] }, side === 1 ? 0 : Math.PI);
    windowAt(b, [0.08 + side * 1.63, 0.45, 0], { size: [1.12, 0.66], frame: paint, bars: [3, 1] }, side * Math.PI / 2);
  }
  const run = 0.8;
  const rise = 0.53;
  const pitch = gearAtan2(rise, run);
  for (const side of [-1, 1]) {
    const z = side * run / 2;
    const turn: V3 = [side * pitch, 0, 0];
    b.box([3.55, 0.065, gearHypot(rise, run)], [0.08, 0.88 + rise / 2, z], '#8eb5b4', { metal: 0.36, rough: 0.3 }, turn);
    for (let mullion = 0; mullion <= 7; mullion++) {
      b.box([0.036, 0.085, gearHypot(rise, run)], [-1.67 + mullion * 0.5, 0.9 + rise / 2, z], paint, CLADDING, turn);
    }
  }
  b.prism([3.25, rise, 1.3], [0.08, 0.87, 0], '#a2c1bd', CLADDING);
  b.box([3.58, 0.1, 0.1], [0.08, 1.42, 0], paint, CLADDING);
}

function observatory(b: Builder, paint: string): void {
  // The drum is offset to the east, clear of the blue house's chimney in the west.
  b.group([0.52, 0, 0], () => {
    b.cyl(1.16, 1.82, [0, -0.09, 0], '#ddd0af', { surface: 'plaster', sides: 20 });
    for (const y of [0.17, 0.8]) b.cyl(1.23, 0.1, [0, y, 0], FRAME, { ...CLADDING, sides: 32 });
    for (let index = 0; index < 10; index++) {
      const turn = index * TAU / 10;
      windowAt(b, [gearSin(turn) * 1.16, 0.49, gearCos(turn) * 1.16], { size: [0.46, 0.4], bars: [1, 1], frame: FRAME }, turn);
    }
    b.dome([1.32, 1.23, 1.32], [0, 0.85, 0], paint, { ...CLADDING, detail: 28 });
    for (let rib = 0; rib < 8; rib++) {
      const turn = rib * TAU / 8;
      const line = Array.from({ length: 9 }, (_, index): V3 => {
        const angle = index * Math.PI / 16;
        const radius = gearCos(angle) * 1.325;
        return [gearSin(turn) * radius, 0.85 + gearSin(angle) * 1.235, gearCos(turn) * radius];
      });
      b.limb(line, [0.024], BRASS, SEAM);
    }
    b.ball(0.095, [0, 2.12, 0], BRASS, SEAM);
  });
}

function lanternTower(b: Builder, paint: string): void {
  b.group([0.65, 0, 0], () => {
    const octagon = Math.PI / 8;
    b.cyl(0.87, 2.12, [0, -0.01, 0], '#ead9bc', { top: 0.68, sides: 8, surface: 'plaster' }, octagon);
    for (const [height, radius] of [[0.32, 0.83], [0.97, 0.92], [1.89, 0.87]] as const) {
      b.cyl(radius, 0.13, [0, height, 0], paint, { ...CLADDING, sides: 8 }, octagon);
    }
    for (let wall = 0; wall < 8; wall++) {
      const turn = wall * TAU / 8;
      b.pane([0.55, 0.85], [0.67 * gearSin(turn), 1.43, 0.67 * gearCos(turn)], 'lantern', 1.7, turn);
      b.cyl(0.034, 0.95, [0.73 * gearSin(turn + octagon), 1.43, 0.73 * gearCos(turn + octagon)], FRAME, SEAM);
    }
    b.cone(1.06, 0.9, [0, 2.4, 0], paint, { ...CLADDING, sides: 8 }, octagon);
    b.ball(0.08, [0, 2.89, 0], BRASS, SEAM);
  });
}

/** A day master's roof, finished in the chart's second element. Every piece stays above the existing building lot. */
export function drawRoofFeature(b: Builder, house: House): void {
  const paint = FINISH[house.accent ?? house.style];
  b.group([0, RIDGE[house.style], 0], () => {
    switch (roofOf(house)) {
      case 'gables': return twinGables(b, paint);
      case 'glasshouse': return glasshouse(b, paint);
      case 'dome': return observatory(b, paint);
      case 'lantern': return lanternTower(b, paint);
      case 'ridge':
        b.box([3.52, 0.22, 0.32], [0, 0.2, 0], paint, { surface: 'clay' });
        for (const side of [-1, 1]) {
          b.limb([[side * 1.36, 0.25, 0], [side * 1.66, 0.31, 0], [side * 1.88, 0.49, 0], [side * 1.99, 0.7, 0]], [0.11, 0.105, 0.075, 0.025], paint, { sides: 10, surface: 'clay' });
        }
    }
  });
}
