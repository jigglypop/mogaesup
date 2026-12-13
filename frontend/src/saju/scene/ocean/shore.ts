import { gearCos, gearExp, gearHypot, gearSin } from 'thousand/gear';
import { WATER_LEVEL } from '../waterLevel';

// Where the lake meets the islands. Every island's waterline runs round a rounded square about its middle, and its bank
// falls through it from the lawn to the lake's bed. From those shapes alone (no picture of the depths is drawn) every
// point of the lake knows how far it is from the nearest shore: where the swell calms and where the waves break; and how
// the bed lies away from the islands' own ground: sand in a shoal at the foot of every bank, falling to a floor between
// the islands and to the open sea's bed beyond them. What the water shows of it is read from the picture itself (see
// surface).

/**
 * An island as the lake sees it: its middle, the half-size and corner radius of the rounded square its waterline runs
 * round, and how far from its middle its ground reaches under the water on a straight side (terrain's IslandShape).
 * `beach` is the bearing (radians from +x toward +z) its beach lies at, where its bank runs a shelf of sand out under
 * the water (estate/coast's sandy bank); an island of rock all round has none.
 */
export type OceanIsland = { x: number; z: number; half: number; corner: number; reach: number; beach?: number };

/** The lake's bed at the foot of an island's bank, and how far inside and outside the waterline's square the bank begins and ends (terrain's Site.height). */
export const BED = -1.5;
const LAWN_INSIDE = 0.5;
const BED_OUTSIDE = 1.5;
/** At most this many islands are shaded; a village has its own, ten 이웃 and the flag's. */
export const MAX_ISLANDS = 16;

/** The sand of the lake's bed, which every bank goes down into: what an island's ground is painted toward under the water. */
export const BED_SAND = '#f0e1b8';
/**
 * The bed's sand lies this high: a hand over the foot of the banks (an island's ground is cut off a little above BED),
 * so a bank goes down into it and no edge of an island's ground is left showing.
 */
export const SHOAL = BED + 0.12;
/** The floor between the islands, and over how many metres past an apron the shoal falls to it. */
export const FLOOR = -3.1;
export const SHELVING = 7;
/** The open sea's bed, and from how far past an apron to how far the floor falls to it. */
export const DEEP = -7.4;
export const FALL = [5, 34] as const;
/** The water never stands lower over the bed than this, in a trough. */
export const KEEL = 0.42;
/**
 * An island's apron: how far outside its waterline's square its own ground may still lie over the bed (a rocky bank
 * reaches it within two metres of the square, the waterline's wander counted in), where the shoal is kept level.
 */
export const APRON = 2.4;
/**
 * How much wider the apron is toward a beach, whose shelf of sand runs seven metres out, and the angles from the
 * beach's middle (radians) past which it is no wider, and within which it is as wide as it gets.
 */
export const SHELF = 5.6;
export const SHELF_SPREAD = [0.36, 0.06] as const;

const smooth = (from: number, to: number, value: number) => {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

/** How far outside the rounded square of `island`'s waterline (x, z) lies, in metres; negative inside it. */
export function outside(island: OceanIsland, x: number, z: number): number {
  const corner = Math.min(island.corner, island.half);
  const straight = island.half - corner;
  const qx = Math.abs(x - island.x) - straight;
  const qz = Math.abs(z - island.z) - straight;
  return gearHypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0) - corner;
}

/** The ground's height `out` metres outside a waterline's square: the lawn's well inside it, the bed's well outside, smooth between. */
export function bankHeight(out: number): number {
  return BED - BED * smooth(-BED_OUTSIDE, LAWN_INSIDE, -out);
}

/** The bank's two ends, as `out` runs: where the lawn stops and where the bed begins. */
export const BANK = { lawn: -LAWN_INSIDE, bed: BED_OUTSIDE } as const;

/** How far outside the square the bank has come down to the water: the true waterline, a few centimetres out. */
export const WATERLINE = (() => {
  let low = -LAWN_INSIDE;
  let high = BED_OUTSIDE;
  for (let step = 0; step < 50; step++) {
    const middle = (low + high) / 2;
    if (bankHeight(middle) > WATER_LEVEL) low = middle;
    else high = middle;
  }
  return (low + high) / 2;
})();

/** What the lake knows at a point: how far out from the nearest waterline it lies (negative ashore), and how deep it is there. */
export type Shore = { distance: number; depth: number };

/** The nearest shore to (x, z) among `islands`, and the water's depth there; far from every island, the open lake's own. */
export function shoreAt(islands: readonly OceanIsland[], x: number, z: number): Shore {
  let out = Infinity;
  for (const island of islands) out = Math.min(out, outside(island, x, z));
  if (out === Infinity) return { distance: Infinity, depth: WATER_LEVEL - BED };
  return { distance: out - WATERLINE, depth: WATER_LEVEL - bankHeight(out) };
}

/** How wide `island`'s apron is toward (x, z). */
export function apron(island: OceanIsland, x: number, z: number): number {
  if (island.beach === undefined) return APRON;
  const from = gearHypot(x - island.x, z - island.z) || 1;
  const toward = ((x - island.x) * gearCos(island.beach) + (z - island.z) * gearSin(island.beach)) / from;
  return APRON + SHELF * smooth(gearCos(SHELF_SPREAD[0]), gearCos(SHELF_SPREAD[1]), toward);
}

/** How far past the nearest apron among `islands` (x, z) lies, in metres; negative within one. */
export function beyondAprons(islands: readonly OceanIsland[], x: number, z: number): number {
  let nearest = Infinity;
  for (const island of islands) nearest = Math.min(nearest, outside(island, x, z) - apron(island, x, z));
  return nearest;
}

/** The bed's height `beyond` metres past the nearest apron: the shoal within it, the floor a little way out, the open sea's bed far out. */
export function bedHeight(beyond: number): number {
  return SHOAL - (SHOAL - FLOOR) * smooth(0, SHELVING, beyond) - (FLOOR - DEEP) * smooth(FALL[0], FALL[1], beyond);
}

/** How far below its rest the water may fall `beyond` metres past the nearest apron: to {@link KEEL} over the bed. */
export function troughRoom(beyond: number): number {
  return Math.max(0.05, WATER_LEVEL - bedHeight(beyond) - KEEL);
}

/**
 * A trough `height` below the water's rest (negative), held over `room`: shallow ones as they are, deep ones pressed
 * ever closer to it without reaching it, as {@link limitCrest} holds a crest. Crests are left as they are.
 */
export function limitTrough(height: number, room: number): number {
  return height >= 0 ? height : -room * (1 - gearExp(height / room));
}

/** How high the water may rise above its rest right at the shore: a hand's breadth up the bank, never near the lawn. */
export const SHORE_CREST = 0.1;
/** And out in the open lake, where nothing stands to be wetted. */
export const OPEN_CREST = 0.22;
/** How far out from the shore the swell is free of it. */
export const SHORE_CALM = 6;

/** How high above its rest the water may rise `distance` metres out from the nearest shore. */
export function crestLimit(distance: number): number {
  return SHORE_CREST + (OPEN_CREST - SHORE_CREST) * smooth(0, SHORE_CALM, distance);
}

/**
 * A crest `height` above the water's rest, held under `limit`: low ones as they are, high ones pressed ever closer to the
 * limit without reaching it, so a crest rounds over instead of being cut flat. Troughs are left as they are.
 */
export function limitCrest(height: number, limit: number): number {
  return height <= 0 ? height : limit * (1 - gearExp(-height / limit));
}

/** How far out from its waterline the light about an island under the pointer reaches, in metres. */
export const LIT_REACH = 3.4;

/**
 * How much of that light falls `distance` metres out from the island's waterline: none ashore (nor in its ponds), all
 * of it half a metre out, fading to none at {@link LIT_REACH}. It is drawn on the water itself (see surface): a ring
 * laid over the lake was hidden wherever a wave stood higher than it, and showed as patches that crept with the swell.
 */
export function litBand(distance: number): number {
  return smooth(-0.4, 0.5, distance) * (1 - smooth(0.5, LIT_REACH, distance));
}

/** How much of the swell is left `distance` metres from the shore: a little at the waterline, all of it out in the lake, none in a pond. */
export function swellShare(distance: number): number {
  return smooth(-0.6, 0, distance) * (0.3 + 0.7 * smooth(0, SHORE_CALM, distance));
}
