import { useEffect, useMemo, useRef, useState } from 'react';

import { useThree } from '@react-three/fiber';
import { AdditiveBlending, CylinderGeometry, MeshBasicMaterial, SphereGeometry, type Group, type Mesh } from 'three';

import { COLOR_PAINT, CROWN, GIFT_SIZE, nearestFreeSlot, slotPlace, tierOf, TIERS, TREE, TREE_REACH, type ChristmasTree as Tree, type GiftColor, type GiftDraft, type GiftWrap, type TreeGift } from '../christmas';
import { Builder, type Build, type Finish, type V3 } from './build';
import { Built } from './Built';
import { CHRISTMAS_REACH } from './estate/layout';
import { useAnimation } from './parts';
import { MOVING } from './Static';

// 크리스마스 트리 on the 섬: a tall fir in tiers before the yard, with snow on its boughs, a garland of lights, a few
// baubles and a star, and the gifts hung on it, each in its wrapping at its own place (see christmas' slotPlace). The
// tree is plain (warm lights, gold and silver) so that the gifts are what is coloured on it. A press on the tree is
// told to the page with the gift there, or the free place nearest (see Stage's `onPress`).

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
 * The tree itself: trunk, tiers of boughs under snow, a garland of warm lights along each hem, baubles, the star, snow
 * at its foot and falling about it. Each tier is one folded skirt with tufts of needles over it: a few hundred copies
 * of one shape, not a thousand, on a tree this size.
 */
export function treeBuild(): Build {
  const b = new Builder(1225);
  // Snow lying about its foot, out to where the island keeps its ground clear for it.
  b.dome([CHRISTMAS_REACH, 0.13, CHRISTMAS_REACH], [0, 0, 0], '#f1f5fa', { rough: 1, detail: 32 });
  const trunk = TREE.skirt + 0.55;
  b.cyl(0.21, trunk, [0, trunk / 2, 0], '#5a4030', { top: 0.13, sides: 10, surface: 'bark', rough: 0.95 });
  for (let tier = 0; tier < TIERS; tier++) {
    const { hem, top, radius } = tierOf(tier);
    const tall = top - hem;
    const green = NEEDLES[tier % NEEDLES.length]!;
    // The tier's boughs as one skirt from under the tier above down to its hem, folded: tips that reach out and droop,
    // valleys drawn in between them. Its rows go round anticlockwise seen from above, so it faces out.
    const folds = Math.max(5, Math.round(radius * 3));
    const columns = folds * 4;
    const row = (reach: (fold: number) => number, y: (fold: number) => number): V3[] =>
      Array.from({ length: columns }, (_, column) => {
        const angle = (column / columns) * TAU + tier * 0.4;
        // 0 at a tip, 1 in a valley.
        const fold = 1 - Math.abs(((column % 4) - 2) / 2);
        return [Math.cos(angle) * reach(fold), y(fold), -Math.sin(angle) * reach(fold)];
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
    // What is seen from under the skirt: shade, not the far side of the tree.
    b.cyl(radius * 0.78, 0.05, [0, hem + 0.2, 0], '#12301f', { sides: Math.max(10, folds * 2), rough: 1, shadowless: true });
    // Tufts of needles over the tier, thickest along its hem, snowed on toward its upper side.
    const tufts = Math.round(16 + radius * 19);
    for (let index = 0; index < tufts; index++) {
      const up = b.random() ** 1.7;
      const y = hem + tall * up * 0.9;
      const reach = radius * (1 - up) * b.between(0.88, 1) + 0.04;
      const angle = b.between(0, TAU);
      const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
      const snowed = b.random() < 0.2 + up * 0.3;
      b.sprig('needle', [cos * reach, y + 0.08, sin * reach], b.between(0.7, 1), b.pick(snowed ? SNOW : NEEDLES), [cos, snowed ? 0.9 : -0.2, sin], b.between(0, TAU), [cos, 0.55, sin], snowed ? 1 : b.between(0.8, 1.05));
    }
    // A garland draped in swags along the hem, a warm bulb every stride.
    const bulbs = Math.max(6, Math.round(radius * TAU));
    const swags = Math.max(3, Math.round(radius * 1.6));
    const cord: V3[] = [];
    for (let index = 0; index <= bulbs * 2; index++) {
      const angle = (index / (bulbs * 2)) * TAU;
      const reach = radius * 0.98 + 0.06;
      const y = hem + 0.46 - Math.abs(Math.sin(angle * swags)) * 0.26;
      cord.push([Math.cos(angle) * reach, y, Math.sin(angle) * reach]);
      if (index % 2 === 1) b.ball(0.07, [Math.cos(angle) * (reach + 0.04), y - 0.06, Math.sin(angle) * (reach + 0.04)], '#ffe9b8', { glow: '#ffdf9a', power: 3, detail: 6, shadowless: true });
    }
    b.limb(cord, [0.011], '#2a2a22', { sides: 4, shadowless: true });
    // A few baubles on the tier's side, gold and silver.
    for (let index = 0; index < 3 + tier; index++) {
      const y = hem + b.between(0.32, Math.max(0.4, tall * 0.6));
      const angle = b.between(0, TAU);
      const reach = ((radius * (top - y)) / tall) * 0.9 + 0.1;
      b.ball(b.between(0.075, 0.105), [Math.cos(angle) * reach, y, Math.sin(angle) * reach], b.pick(BAUBLES), { metal: 0.75, rough: 0.22, detail: 10 });
    }
  }
  // The star: points every way, so it reads as one from wherever the camera stands, and lights the top boughs.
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

/** How tall each wrapping stands, of its size. */
const TALL: Record<GiftWrap, number> = { box: 0.8, sock: 1.0, bell: 0.82, star: 1.0, cane: 1.02, ball: 0.94 };
/** Ribbons, cuffs and bands: plain. */
const TRIM: Finish = { rough: 0.6 };
/** A wrapping's paper, lit a little from inside in its own colour: a gift shows among the boughs by day and glows after dark. */
const paperOf = (paper: string): Finish => ({ rough: 0.6, glow: paper, power: 0.4 });

/** One gift of `size` in its wrapping, standing on the builder's ground at its middle. */
function wrapping(b: Builder, wrap: GiftWrap, color: GiftColor, size: number): void {
  const { paper, ribbon } = COLOR_PAINT[color];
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
      b.cone(s * 0.15, s * 0.36, [Math.cos(angle) * s * 0.32, s * 0.5 + Math.sin(angle) * s * 0.32, 0], paper, { ...lit, sides: 6 }, [0, 0, angle - QUARTER]);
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

/** Where the foot of a gift at `slot` is about the tree's foot, hung by its thread under its place and turned to face out from the trunk. */
function standing(slot: number, wrap: GiftWrap): { at: V3; turn: number } {
  const { at, out } = slotPlace(slot);
  return { at: [at[0], at[1] - TALL[wrap] * GIFT_SIZE - THREAD * 0.8, at[2]], turn: Math.atan2(out[0], out[1]) };
}

/** A gift in its place on the tree (see {@link standing}); an opened one keeps a light over it. */
function hang(b: Builder, gift: Pick<TreeGift, 'slot' | 'wrap' | 'color'> & { opened?: boolean }): void {
  const { at, turn } = standing(gift.slot, gift.wrap);
  const tall = TALL[gift.wrap] * GIFT_SIZE;
  b.group(
    at,
    () => {
      wrapping(b, gift.wrap, gift.color, GIFT_SIZE);
      b.cyl(0.012, THREAD, [0, tall + THREAD * 0.4, 0], '#f3ead8', { ...TRIM, sides: 4, shadowless: true });
      // A glow of its own colour about it: a gift is seen from across the 섬, and the tree shows how many hang on it.
      b.life({ kind: 'halo', at: [0, tall / 2, 0], color: COLOR_PAINT[gift.color].paper, size: GIFT_SIZE * 2.3 });
      if (gift.opened) b.ball(GIFT_SIZE * 0.14, [0, tall + GIFT_SIZE * 0.3, 0], '#fff6dc', { glow: '#ffd98a', power: 5, detail: 8, shadowless: true });
    },
    turn,
  );
}

/** Every gift on the tree, as one build. */
export function giftsBuild(gifts: readonly TreeGift[]): Build {
  const b = new Builder(1224);
  for (const gift of gifts) hang(b, gift);
  return b.finish();
}

/** What the pointer is over when it is over the tree: its boughs as one cone out to where the gifts hang. */
const HIDE = { low: TREE.skirt - 1.2, high: CROWN + 0.4 };
const BOUGHS = new CylinderGeometry(0.6, ((TREE_REACH - 0.1) * (CROWN - HIDE.low)) / (CROWN - TREE.skirt), HIDE.high - HIDE.low, 28, 1, true);
const BURST = new SphereGeometry(1, 16, 12);

/** How near a press must fall to a gift to mean it. */
const NEAR = GIFT_SIZE * 1.1;
/** Seconds the light of a gift just hung or being opened takes to spread and fade. */
const BURST_SECONDS = 1.4;

type TreeProps = {
  tree: Tree;
  /** Where it stands on the island, about the island's middle: the estate's `tree`. */
  at: readonly [number, number];
  /** The gift the one looking is wrapping: shown where it would hang. */
  draft?: GiftDraft | null;
  /** Told the free place nearest a press on the tree. */
  onSlot?: ((slot: number) => void) | undefined;
  /** Told the gift a press falls on; it says whether the press was that gift's (else it looks for a place). */
  onGift?: ((gift: TreeGift) => boolean) | undefined;
  /** The gift just hung or being opened: a light spreads from it. */
  lit?: string | null;
};

/** The tree with its gifts where it stands on the 섬 at the village's middle. */
export function ChristmasTree({ tree, at, draft = null, onSlot, onGift, lit = null }: TreeProps) {
  const [x, z] = at;
  const foot = useMemo<V3>(() => [x, 0, z], [x, z]);
  const canvas = useThree((state) => state.gl.domElement);
  const fir = useMemo(treeBuild, []);
  const gifts = useMemo(() => giftsBuild(tree.gifts), [tree.gifts]);
  const taken = useMemo(() => new Set(tree.gifts.map((gift) => gift.slot)), [tree.gifts]);
  const wrapped = useMemo(() => {
    if (!draft || draft.slot === null || taken.has(draft.slot)) return null;
    const b = new Builder(1226);
    hang(b, { slot: draft.slot, wrap: draft.wrap, color: draft.color });
    return { build: b.finish(), at: slotPlace(draft.slot).at };
  }, [draft, taken]);
  const [hovered, setHovered] = useState(false);
  const live = !!onSlot || !!onGift;
  useEffect(() => {
    if (!hovered || !live) return undefined;
    canvas.style.cursor = 'pointer';
    return () => {
      canvas.style.cursor = '';
    };
  }, [hovered, live, canvas]);

  /** A press on the tree, at `hit` in the village (see Stage): the gift there, or else the free place nearest. */
  const press = (hit: { x: number; y: number; z: number }): boolean => {
    const point: V3 = [hit.x - foot[0], hit.y - foot[1], hit.z - foot[2]];
    let found: TreeGift | null = null;
    let least = Infinity;
    for (const gift of tree.gifts) {
      const { at } = standing(gift.slot, gift.wrap);
      const away = Math.hypot(at[0] - point[0], at[1] + (TALL[gift.wrap] * GIFT_SIZE) / 2 - point[1], at[2] - point[2]);
      if (away < least && away < NEAR) {
        least = away;
        found = gift;
      }
    }
    if (found && onGift?.(found)) return true;
    if (!onSlot) return false;
    const slot = nearestFreeSlot(point, taken, tree.slots);
    if (slot === null) return false;
    onSlot(slot);
    return true;
  };

  // The gift being wrapped bobs where it would hang, and the light of one just hung or being opened spreads and fades.
  const bob = useRef<Group>(null);
  const burst = useRef<Mesh>(null);
  const glow = useMemo(() => new MeshBasicMaterial({ color: '#ffe2a0', transparent: true, opacity: 0, depthWrite: false, blending: AdditiveBlending }), []);
  useEffect(() => () => glow.dispose(), [glow]);
  const shone = useRef<{ id: string | null; since: number | null }>({ id: null, since: null });
  const burstAt = useMemo<V3 | null>(() => {
    const gift = lit ? tree.gifts.find((one) => one.id === lit) : null;
    if (!gift) return null;
    const { at } = standing(gift.slot, gift.wrap);
    return [at[0], at[1] + (TALL[gift.wrap] * GIFT_SIZE) / 2, at[2]];
  }, [lit, tree.gifts]);
  useAnimation((time, still) => {
    if (bob.current) {
      const beat = still ? 0 : Math.sin(time * 4.2);
      bob.current.position.y = beat * 0.08;
      bob.current.scale.setScalar(1 + (still ? 0 : Math.sin(time * 4.2 + 1) * 0.06));
    }
    const state = shone.current;
    if (state.id !== lit) {
      state.id = lit;
      state.since = lit ? time : null;
    }
    const shell = burst.current;
    if (!shell) return;
    const age = state.since === null ? 1 : (time - state.since) / BURST_SECONDS;
    if (age >= 1 || still) {
      shell.visible = false;
      glow.opacity = 0;
      return;
    }
    shell.visible = true;
    shell.scale.setScalar(0.4 + age * 2.4);
    glow.opacity = 0.8 * (1 - age) ** 1.6;
  });

  return (
    <group position={foot} userData={{ onPress: live ? press : null }}>
      <Built build={fir} origin={foot} />
      <Built build={gifts} origin={foot} />
      {wrapped && (
        <group position={wrapped.at} userData={MOVING}>
          <group ref={bob}>
            <group position={[-wrapped.at[0], -wrapped.at[1], -wrapped.at[2]]}>
              <Built build={wrapped.build} origin={foot} />
            </group>
          </group>
        </group>
      )}
      {burstAt && <mesh ref={burst} geometry={BURST} material={glow} position={burstAt} visible={false} renderOrder={2} userData={MOVING} />}
      {/* The pointer over the tree: its boughs as one cone, not the hundreds of shapes of the tree. */}
      {live && (
        <mesh
          geometry={BOUGHS}
          position={[0, (HIDE.low + HIDE.high) / 2, 0]}
          visible={false}
          onPointerOver={(event) => {
            event.stopPropagation();
            setHovered(true);
          }}
          onPointerOut={() => setHovered(false)}
        />
      )}
    </group>
  );
}
