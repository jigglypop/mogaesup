import { createContext, useContext } from 'react';

import type { GroundHeight } from '../tiles';

// How high the ground of the page's own island stands, for what stands or walks on it: the blocks its owner stacked
// raise a cell, and a thing placed there, a walker and a pet stand on top of them. The canvas says it (see Stage) to
// everything drawn on the island; an island nobody built on is flat.

const FLAT: GroundHeight = () => 0;

export const GroundContext = createContext<GroundHeight>(FLAT);

/** The height of the island's ground at a point, in metres over its lawn. */
export const useGround = (): GroundHeight => useContext(GroundContext);

/** How quickly something walking comes up to (or down from) the ground under it: a step taken, not a lift ridden. */
const CLIMB = 14;

/** `from` eased toward `to` over `delta` seconds, as a walker climbs a block. */
export function climbed(from: number, to: number, delta: number): number {
  const next = from + (to - from) * (1 - Math.exp(-delta * CLIMB));
  return Math.abs(to - next) < 0.002 ? to : next;
}
