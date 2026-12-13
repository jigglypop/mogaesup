import { gearAtan2, gearCos, gearPowRatio, gearSin } from 'thousand/gear';
import { COLOR_PAINT, GIFT_SIZE, slotPlace, tierOf, TIERS, TREE, type GiftColor, type GiftWrap, type TreeGift } from '../christmas';
import { Builder, type Build, type Finish, type V3 } from './build';
import { CHRISTMAS_REACH } from './estate/layout';

/** How tall the camera takes the tree to be when it turns to it: up to its star. */
export const TREE_TALL = TREE.height + 0.85;
const QUARTER = Math.PI / 2;
const TAU = Math.PI * 2;
const NEEDLES = ['#1f5a3a', '#256845', '#1a4f33', '#2d7550'] as const;
const SNOW = ['#f4f7fb', '#e6edf6', '#ffffff'] as const;
const BAUBLES = ['#e2b24a', '#d9dde6'] as const;
/** How long the thread a gift hangs by is. */
const THREAD = 0.2;

/**
 * Pure CPU Builder for the island Christmas tree (zero R3F / WebGPURenderer dependency):
 * trunk, folded bough skirts, needle & snow tufts, draped light garlands, baubles, and golden star.
 */
export function treeBuild(): Build {
  const b = new Builder(1225);
  b.dome([CHRISTMAS_REACH, 0.13, CHRISTMAS_REACH], [0, 0, 0], '#f1f5fa', { rough: 1, detail: 32 });
  const trunk = TREE.skirt + 0.55;
  b.cyl(0.21, trunk, [0, trunk / 2, 0], '#5a4030', { top: 0.13, sides: 10, surface: 'bark', rough: 0.95 });
  for (let tier = 0; tier < TIERS; tier++) {
    const { hem, top, radius } = tierOf(tier);
    const tall = top - hem;
    const green = NEEDLES[tier % NEEDLES.length]!;
    const folds = Math.max(5, Math.round(radius * 3));
    const columns = folds * 4;
    const row = (reach: (fold: number) => number, y: (fold: number) => number): V3[] =>
      Array.from({ length: columns }, (_, column) => {
        const angle = (column / columns) * TAU + tier * 0.4;
        const fold = 1 - Math.abs(((column % 4) - 2) / 2);
        return [gearCos(angle) * reach(fold), y(fold), -gearSin(angle) * reach(fold)];
      });
    b.sheet(
      [
        row(() => Math.max(0.05, radius * 0.05), () => top),
        row((fold) => radius * (0.58 - fold * 0.05), () => hem + tall * 0.45),
        row((fold) => radius * (1 - fold * 0.16), (fold) => hem - 0.16 + fold * 0.34),
      ],
      green,
      { rough: 0.95 },
      true,
      (at, column) => (at === 2 ? 1.1 - (1 - Math.abs(((column % 4) - 2) / 2)) * 0.3 : at === 1 ? 0.92 : 0.8),
    );
    b.cyl(radius * 0.78, 0.05, [0, hem + 0.2, 0], '#12301f', { sides: Math.max(10, folds * 2), rough: 1, shadowless: true });
    const tufts = Math.round(16 + radius * 19);
    for (let index = 0; index < tufts; index++) {
      const up = gearPowRatio(b.random(), 17, 10);
      const y = hem + tall * up * 0.9;
      const reach = radius * (1 - up) * b.between(0.88, 1) + 0.04;
      const angle = b.between(0, TAU);
      const [cos, sin] = [gearCos(angle), gearSin(angle)];
      const snowed = b.random() < 0.2 + up * 0.3;
      b.sprig(
        'needle',
        [cos * reach, y + 0.08, sin * reach],
        b.between(0.7, 1),
        b.pick(snowed ? SNOW : NEEDLES),
        [cos, snowed ? 0.9 : -0.2, sin],
        b.between(0, TAU),
        [cos, 0.55, sin],
        snowed ? 1 : b.between(0.8, 1.05),
      );
    }
    const bulbs = Math.max(6, Math.round(radius * TAU));
    const swags = Math.max(3, Math.round(radius * 1.6));
    const cord: V3[] = [];
    for (let index = 0; index <= bulbs * 2; index++) {
      const angle = (index / (bulbs * 2)) * TAU;
      const reach = radius * 0.98 + 0.06;
      const y = hem + 0.46 - Math.abs(gearSin(angle * swags)) * 0.26;
      cord.push([gearCos(angle) * reach, y, gearSin(angle) * reach]);
      if (index % 2 === 1) {
        b.ball(0.07, [gearCos(angle) * (reach + 0.04), y - 0.06, gearSin(angle) * (reach + 0.04)], '#ffe9b8', { glow: '#ffdf9a', power: 3, detail: 6, shadowless: true });
      }
    }
    b.limb(cord, [0.011], '#2a2a22', { sides: 4, shadowless: true });
    for (let index = 0; index < 3 + tier; index++) {
      const y = hem + b.between(0.32, Math.max(0.4, tall * 0.6));
      const angle = b.between(0, TAU);
      const reach = ((radius * (top - y)) / tall) * 0.9 + 0.1;
      b.ball(b.between(0.075, 0.105), [gearCos(angle) * reach, y, gearSin(angle) * reach], b.pick(BAUBLES), { metal: 0.75, rough: 0.22, detail: 10 });
    }
  }
  const star = TREE.height + 0.16;
  b.ball(0.19, [0, star, 0], '#ffd76a', { glow: '#ffc94a', power: 4, detail: 10, shadowless: true });
  for (const [x, y, z] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]] as const) {
    const long = y === 1 ? 0.72 : y === -1 ? 0.36 : 0.52;
    b.cone(0.13, long, [x * (long / 2 + 0.08), star + y * (long / 2 + 0.08), z * (long / 2 + 0.08)], '#ffd76a', { glow: '#ffc94a', power: 4, sides: 4, shadowless: true }, [z * QUARTER, 0, -x * QUARTER + (y === -1 ? Math.PI : 0)]);
  }
  b.lamp([0, star, 0], '#ffd9a0', 2.4, 10);
  b.life({ kind: 'petals', at: [0, TREE.height + 1.0, 0], reach: 3.4, color: '#ffffff' });
  return b.finish();
}

const TALL: Record<GiftWrap, number> = { box: 0.8, sock: 1.0, bell: 0.82, star: 1.0, cane: 1.02, ball: 0.94 };
const TRIM: Finish = { rough: 0.6 };
const paperOf = (paper: string): Finish => ({ rough: 0.6, glow: paper, power: 0.4 });

function wrapping(b: Builder, wrap: GiftWrap, color: GiftColor, size: number): void {
  const { paper, ribbon } = COLOR_PAINT[color] ?? COLOR_PAINT.red;
  const lit = paperOf(paper);
  const s = size;
  if (wrap === 'box') {
    b.box([s, s * 0.74, s], [0, s * 0.37, 0], paper, lit);
    b.box([s * 1.03, s * 0.76, s * 0.17], [0, s * 0.375, 0], ribbon, TRIM);
    b.box([s * 0.17, s * 0.76, s * 1.03], [0, s * 0.375, 0], ribbon, TRIM);
    for (const side of [-1, 1]) b.ball(s * 0.13, [side * s * 0.12, s * 0.8, 0], ribbon, { ...TRIM, scale: [1.2, 0.8, 0.7], detail: 8 });
  } else if (wrap === 'sock') {
    b.cyl(s * 0.2, s * 0.62, [0, s * 0.55, 0], paper, { ...lit, sides: 12 });
    b.ball(s * 0.22, [s * 0.14, s * 0.2, 0], paper, { ...lit, scale: [1.5, 0.9, 0.95], detail: 10 });
    b.cyl(s * 0.24, s * 0.2, [0, s * 0.9, 0], ribbon, { ...TRIM, sides: 12 });
  } else if (wrap === 'bell') {
    b.dome([s * 0.36, s * 0.56, s * 0.36], [0, s * 0.2, 0], paper, { ...lit, detail: 12 });
    b.cyl(s * 0.4, s * 0.07, [0, s * 0.22, 0], ribbon, { ...TRIM, sides: 14 });
    b.ball(s * 0.1, [0, s * 0.1, 0], ribbon, { ...TRIM, detail: 8 });
    b.ball(s * 0.07, [0, s * 0.78, 0], ribbon, { ...TRIM, detail: 8 });
  } else if (wrap === 'star') {
    b.ball(s * 0.2, [0, s * 0.5, 0], paper, { ...lit, scale: [1, 1, 0.6], detail: 10 });
    for (let point = 0; point < 5; point++) {
      const angle = QUARTER + (point / 5) * TAU;
      b.cone(s * 0.15, s * 0.36, [gearCos(angle) * s * 0.32, s * 0.5 + gearSin(angle) * s * 0.32, 0], paper, { ...lit, sides: 6 }, [0, 0, angle - QUARTER]);
    }
  } else if (wrap === 'cane') {
    const r = s * 0.075;
    b.limb([[0, 0, 0], [0, s * 0.7, 0], [s * 0.05, s * 0.88, 0], [s * 0.18, s * 0.97, 0], [s * 0.32, s * 0.9, 0], [s * 0.36, s * 0.74, 0]], [r], '#fbf6ee', { ...TRIM, sides: 8 });
    for (let stripe = 0; stripe < 5; stripe++) b.cyl(r * 1.1, s * 0.06, [0, s * (0.1 + stripe * 0.14), 0], paper, { ...lit, sides: 8 });
  } else {
    b.ball(s * 0.4, [0, s * 0.4, 0], paper, { ...lit, detail: 12 });
    b.cyl(s * 0.41, s * 0.05, [0, s * 0.4, 0], ribbon, { ...TRIM, sides: 14 });
    b.cyl(s * 0.1, s * 0.12, [0, s * 0.84, 0], ribbon, { ...TRIM, sides: 8 });
  }
}

export function standingGift(slot: number, wrap: GiftWrap): { at: V3; turn: number; tall: number } {
  const { at, out } = slotPlace(slot);
  const tall = TALL[wrap] * GIFT_SIZE;
  return { at: [at[0], at[1] - tall - THREAD * 0.8, at[2]], turn: gearAtan2(out[0], out[1]), tall };
}

export function hangGift(b: Builder, gift: Pick<TreeGift, 'slot' | 'wrap' | 'color'> & { opened?: boolean }): void {
  const { at, turn, tall } = standingGift(gift.slot, gift.wrap);
  b.group(
    at,
    () => {
      wrapping(b, gift.wrap, gift.color, GIFT_SIZE);
      b.cyl(0.012, THREAD, [0, tall + THREAD * 0.4, 0], '#f3ead8', { ...TRIM, sides: 4, shadowless: true });
      b.life({ kind: 'halo', at: [0, tall / 2, 0], color: (COLOR_PAINT[gift.color] ?? COLOR_PAINT.red).paper, size: GIFT_SIZE * 2.3 });
      if (gift.opened) b.ball(GIFT_SIZE * 0.14, [0, tall + GIFT_SIZE * 0.3, 0], '#fff6dc', { glow: '#ffd98a', power: 5, detail: 8, shadowless: true });
    },
    turn,
  );
}

/** Every gift on the tree, as one build. */
export function giftsBuild(gifts: readonly TreeGift[]): Build {
  const b = new Builder(1224);
  for (const gift of gifts) hangGift(b, gift);
  return b.finish();
}
