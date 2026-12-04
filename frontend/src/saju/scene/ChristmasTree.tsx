import { useEffect, useMemo, useRef, useState } from 'react';

import { useThree, type ThreeEvent } from '@react-three/fiber';
import { AdditiveBlending, CylinderGeometry, MeshBasicMaterial, SphereGeometry, type Group, type Mesh } from 'three';

import { BOUGH_SLOTS, COLOR_PAINT, CROWN, nearestFreeSlot, slotPlace, tierOf, TIERS, TREE, type ChristmasTree as Tree, type GiftColor, type GiftDraft, type GiftWrap, type TreeGift } from '../christmas';
import { Builder, type Build, type V3 } from './build';
import { Built } from './Built';
import { CHRISTMAS_TREE } from './estate/layout';
import { useAnimation } from './parts';
import { MOVING } from './Static';

// 크리스마스 트리 on the 섬: a fir in tiers with snow on its boughs, a garland of lights, baubles and a star, and the
// gifts members hung on it, each in its wrapping at its own place (see christmas' slotPlace). A press on the tree
// finds the gift there, or the free place nearest, for the page to act on.

/** Where the tree stands on the island, about its middle. */
export const TREE_AT: V3 = [CHRISTMAS_TREE[0], 0, CHRISTMAS_TREE[1]];
const QUARTER = Math.PI / 2;
const TAU = Math.PI * 2;
const NEEDLES = ['#1f5a3a', '#256845', '#1a4f33', '#2d7550'] as const;
const SNOW = ['#f4f7fb', '#e6edf6', '#ffffff'] as const;
const BULBS = ['#ffd36b', '#ff6b5e', '#7fd3ff', '#9dff9a'] as const;
const BAUBLES = ['#c8302f', '#e2b24a', '#d9dde6', '#3a6fc4'] as const;
/** How large a gift on a bough is, and one lying on the snow, in metres. */
const HUNG = 0.3;
const LAID = 0.42;
/** How far out the snow lies about the tree's foot. */
const SNOW_REACH = 3.2;

/** The tree itself: trunk, tiers of boughs under snow, a garland of lights winding down, baubles, the star, snow at its foot and falling about it. */
export function treeBuild(): Build {
  const b = new Builder(1225);
  // Snow lying about its foot, where the gifts that find no bough are laid.
  b.dome([SNOW_REACH, 0.1, SNOW_REACH], [0, 0, 0], '#f1f5fa', { rough: 1, detail: 32 });
  b.cyl(0.19, TREE.skirt + 0.5, [0, (TREE.skirt + 0.5) / 2, 0], '#5a4030', { top: 0.13, sides: 10, surface: 'bark', rough: 0.95 });
  for (let tier = 0; tier < TIERS; tier++) {
    // Each tier a cone from under the one above it down to its own hem, where its boughs reach furthest.
    const { hem, top, radius } = tierOf(tier);
    b.cone(radius, top - hem, [0, (top + hem) / 2, 0], NEEDLES[tier % NEEDLES.length]!, { sides: 22, rough: 0.95 });
    // Needles over the tier, thickest along its hem, snowed on toward its upper side.
    const tufts = Math.round(40 + radius * 110);
    for (let index = 0; index < tufts; index++) {
      const up = b.random() ** 1.7;
      const y = hem + (top - hem) * up * 0.9;
      const reach = radius * (1 - up) * b.between(0.9, 1.02) + 0.02;
      const angle = b.between(0, TAU);
      const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
      const snowed = b.random() < 0.16 + up * 0.3;
      b.sprig('needle', [cos * reach, y + 0.04, sin * reach], b.between(0.26, 0.4), b.pick(snowed ? SNOW : NEEDLES), [cos, snowed ? 0.9 : -0.2, sin], b.between(0, TAU), [cos, 0.55, sin], snowed ? 1 : b.between(0.8, 1.05));
    }
    // A garland draped in swags along the hem, a lit bulb every hand's breadth.
    const bulbs = Math.max(6, Math.round((radius * TAU) / 0.3));
    const cord: V3[] = [];
    for (let index = 0; index <= bulbs * 2; index++) {
      const angle = (index / (bulbs * 2)) * TAU;
      const reach = radius + 0.05;
      const y = hem + 0.16 - Math.abs(Math.sin(angle * Math.max(3, Math.round(radius * 3.2)))) * 0.1;
      cord.push([Math.cos(angle) * reach, y, Math.sin(angle) * reach]);
      if (index % 2 === 1) {
        const color = BULBS[((index - 1) / 2 + tier) % BULBS.length]!;
        b.ball(0.06, [Math.cos(angle) * (reach + 0.03), y - 0.05, Math.sin(angle) * (reach + 0.03)], color, { glow: color, power: 3.2, detail: 8, shadowless: true });
      }
    }
    b.limb(cord, [0.008], '#2a2a22', { sides: 4, shadowless: true });
    // Baubles on the tier's side, between its hem and the tier above.
    for (let index = 0; index < 3 + tier * 2; index++) {
      const y = hem + b.between(0.34, Math.max(0.36, (top - hem) * 0.62));
      const angle = b.between(0, TAU);
      const reach = (radius * (top - y)) / (top - hem) + 0.16;
      b.ball(b.between(0.08, 0.11), [Math.cos(angle) * reach, y, Math.sin(angle) * reach], b.pick(BAUBLES), { metal: 0.75, rough: 0.22, detail: 12 });
    }
  }
  // The star: points every way, so it reads as one from wherever the camera stands, and lights the top boughs.
  const star = TREE.height + 0.12;
  b.ball(0.15, [0, star, 0], '#ffd76a', { glow: '#ffc94a', power: 4, detail: 12, shadowless: true });
  for (const [x, y, z] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]] as const) {
    const long = y === 1 ? 0.6 : y === -1 ? 0.3 : 0.42;
    b.cone(0.1, long, [x * (long / 2 + 0.06), star + y * (long / 2 + 0.06), z * (long / 2 + 0.06)], '#ffd76a', { glow: '#ffc94a', power: 3.2, sides: 4, shadowless: true }, [z * QUARTER, 0, -x * QUARTER + (y === -1 ? Math.PI : 0)]);
  }
  b.lamp([0, star, 0], '#ffd9a0', 2.4, 7);
  b.life({ kind: 'petals', at: [0, TREE.height + 1.2, 0], reach: 3.4, color: '#ffffff' });
  return b.finish();
}

/** How tall each wrapping stands, of its size. */
const TALL: Record<GiftWrap, number> = { box: 0.8, sock: 1.0, bell: 0.82, star: 1.0, cane: 1.02, ball: 0.94 };

/** One gift of `size` in its wrapping, standing on the builder's ground at its middle. */
function wrapping(b: Builder, wrap: GiftWrap, color: GiftColor, size: number): void {
  const { paper, ribbon } = COLOR_PAINT[color];
  const s = size;
  if (wrap === 'box') {
    b.box([s, s * 0.74, s], [0, s * 0.37, 0], paper, { rough: 0.55 });
    b.box([s * 1.03, s * 0.76, s * 0.17], [0, s * 0.375, 0], ribbon, { rough: 0.5 });
    b.box([s * 0.17, s * 0.76, s * 1.03], [0, s * 0.375, 0], ribbon, { rough: 0.5 });
    for (const side of [-1, 1]) b.ball(s * 0.13, [side * s * 0.12, s * 0.8, 0], ribbon, { scale: [1.2, 0.8, 0.7], rough: 0.5, detail: 8 });
  } else if (wrap === 'sock') {
    b.cyl(s * 0.2, s * 0.62, [0, s * 0.55, 0], paper, { sides: 12, rough: 0.9 });
    b.ball(s * 0.22, [s * 0.14, s * 0.2, 0], paper, { scale: [1.5, 0.9, 0.95], rough: 0.9, detail: 10 });
    b.cyl(s * 0.24, s * 0.2, [0, s * 0.9, 0], ribbon, { sides: 12, rough: 1 });
  } else if (wrap === 'bell') {
    b.dome([s * 0.36, s * 0.56, s * 0.36], [0, s * 0.2, 0], paper, { metal: 0.7, rough: 0.3, detail: 16 });
    b.ring(s * 0.37, s * 0.05, [0, s * 0.21, 0], ribbon, { metal: 0.7, rough: 0.3 }, [QUARTER, 0, 0]);
    b.ball(s * 0.1, [0, s * 0.1, 0], ribbon, { metal: 0.7, rough: 0.3, detail: 8 });
    b.ball(s * 0.07, [0, s * 0.78, 0], ribbon, { metal: 0.7, rough: 0.3, detail: 8 });
  } else if (wrap === 'star') {
    b.ball(s * 0.2, [0, s * 0.5, 0], paper, { scale: [1, 1, 0.6], metal: 0.4, rough: 0.35, detail: 10 });
    for (let point = 0; point < 5; point++) {
      const angle = QUARTER + (point / 5) * TAU;
      b.cone(s * 0.15, s * 0.36, [Math.cos(angle) * s * 0.32, s * 0.5 + Math.sin(angle) * s * 0.32, 0], paper, { sides: 6, metal: 0.4, rough: 0.35 }, [0, 0, angle - QUARTER]);
    }
  } else if (wrap === 'cane') {
    const r = s * 0.075;
    b.limb([[0, 0, 0], [0, s * 0.7, 0], [s * 0.05, s * 0.88, 0], [s * 0.18, s * 0.97, 0], [s * 0.32, s * 0.9, 0], [s * 0.36, s * 0.74, 0]], [r], '#fbf6ee', { sides: 8, rough: 0.4 });
    for (let stripe = 0; stripe < 5; stripe++) b.ring(r * 1.04, r * 0.3, [0, s * (0.08 + stripe * 0.14), 0], paper, { rough: 0.4 }, [QUARTER, 0, 0.5]);
  } else {
    b.ball(s * 0.4, [0, s * 0.4, 0], paper, { metal: 0.6, rough: 0.22, detail: 16 });
    b.ring(s * 0.4, s * 0.03, [0, s * 0.4, 0], ribbon, { metal: 0.6, rough: 0.3 }, [QUARTER, 0, 0]);
    b.cyl(s * 0.1, s * 0.12, [0, s * 0.84, 0], ribbon, { sides: 10, metal: 0.8, rough: 0.3 });
  }
}

/** Where a gift at `slot` stands about the tree's foot, turned to face out from the trunk, and how large it is. */
function standing(slot: number, wrap: GiftWrap): { at: V3; turn: number; size: number } {
  const { at, out, under } = slotPlace(slot);
  const size = under ? LAID : HUNG;
  // A gift on a bough hangs by a thread under its place; one on the ground lies on the snow.
  return { at: [at[0], under ? 0.06 : at[1] - TALL[wrap] * size - 0.07, at[2]], turn: Math.atan2(out[0], out[1]), size };
}

/** A gift in its place on the tree (see {@link standing}); an opened one keeps a light over it. */
function hang(b: Builder, gift: Pick<TreeGift, 'slot' | 'wrap' | 'color'> & { opened?: boolean }): void {
  const { at, turn, size } = standing(gift.slot, gift.wrap);
  const tall = TALL[gift.wrap] * size;
  b.group(
    at,
    () => {
      wrapping(b, gift.wrap, gift.color, size);
      if (gift.slot < BOUGH_SLOTS) b.cyl(0.005, 0.09, [0, tall + 0.035, 0], '#f3ead8', { sides: 4, shadowless: true });
      if (gift.opened) b.ball(size * 0.14, [0, tall + size * 0.3, 0], '#fff6dc', { glow: '#ffd98a', power: 5, detail: 8, shadowless: true });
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

/** What the pointer meets: the tree out to where its gifts hang, from under the lowest of them to the star, and the snow about it. */
const HIDE = { low: TREE.skirt - 0.5, high: CROWN + 0.2 };
const LOWEST = tierOf(TIERS - 1).radius;
const BOUGHS = new CylinderGeometry(0.36, (LOWEST * (CROWN - HIDE.low)) / (CROWN - TREE.skirt) + 0.32, HIDE.high - HIDE.low, 24, 1, true);
const GROUND = new CylinderGeometry(SNOW_REACH, SNOW_REACH, 0.5, 28);
const BURST = new SphereGeometry(1, 16, 12);

/** How near a press must fall to a gift to mean it, on a bough and on the ground. */
const NEAR = { hung: 0.4, laid: 0.46 } as const;
/** Seconds the light of a gift being opened takes to spread and fade. */
const BURST_SECONDS = 1.3;

type TreeProps = {
  tree: Tree;
  /** The gift the one looking is wrapping: shown where it would hang. */
  draft?: GiftDraft | null;
  /** Told the free place nearest a press, while a place is being chosen. */
  onSlot?: ((slot: number) => void) | undefined;
  /** Told the gift a press falls on. */
  onGift?: ((gift: TreeGift) => void) | undefined;
  /** The gift being opened now: a light spreads from it. */
  opening?: string | null;
};

/** The tree with its gifts where it stands on the 섬 at the village's middle. */
export function ChristmasTree({ tree, draft = null, onSlot, onGift, opening = null }: TreeProps) {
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

  const press = (event: ThreeEvent<MouseEvent>) => {
    // A drag across the tree moves the camera; it is not a press.
    if (!live || event.delta > 6) return;
    const point: V3 = [event.point.x - TREE_AT[0], event.point.y - TREE_AT[1], event.point.z - TREE_AT[2]];
    let found: TreeGift | null = null;
    let least = Infinity;
    for (const gift of tree.gifts) {
      const { at, size } = standing(gift.slot, gift.wrap);
      const away = Math.hypot(at[0] - point[0], at[1] + (TALL[gift.wrap] * size) / 2 - point[1], at[2] - point[2]);
      if (away < least && away < (gift.slot < BOUGH_SLOTS ? NEAR.hung : NEAR.laid)) {
        least = away;
        found = gift;
      }
    }
    if (found && onGift) {
      event.stopPropagation();
      onGift(found);
      return;
    }
    if (!onSlot) return;
    const slot = nearestFreeSlot(point, taken, tree.slots);
    if (slot === null) return;
    event.stopPropagation();
    onSlot(slot);
  };

  // The gift being wrapped bobs where it would hang, and the light of one being opened spreads and fades.
  const bob = useRef<Group>(null);
  const burst = useRef<Mesh>(null);
  const glow = useMemo(() => new MeshBasicMaterial({ color: '#ffe2a0', transparent: true, opacity: 0, depthWrite: false, blending: AdditiveBlending }), []);
  useEffect(() => () => glow.dispose(), [glow]);
  const opened = useRef<{ id: string | null; since: number | null }>({ id: null, since: null });
  const burstAt = useMemo<V3 | null>(() => {
    const gift = opening ? tree.gifts.find((one) => one.id === opening) : null;
    if (!gift) return null;
    const { at, size } = standing(gift.slot, gift.wrap);
    return [at[0], at[1] + (TALL[gift.wrap] * size) / 2, at[2]];
  }, [opening, tree.gifts]);
  useAnimation((time, still) => {
    if (bob.current) {
      const beat = still ? 0 : Math.sin(time * 4.2);
      bob.current.position.y = beat * 0.035;
      bob.current.scale.setScalar(1 + (still ? 0 : Math.sin(time * 4.2 + 1) * 0.06));
    }
    const state = opened.current;
    if (state.id !== opening) {
      state.id = opening;
      state.since = opening ? time : null;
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
    shell.scale.setScalar(0.15 + age * 0.95);
    glow.opacity = 0.75 * (1 - age) ** 1.6;
  });

  return (
    <group position={TREE_AT}>
      <Built build={fir} origin={TREE_AT} />
      <Built build={gifts} origin={TREE_AT} />
      {wrapped && (
        <group position={wrapped.at} userData={MOVING}>
          <group ref={bob}>
            <group position={[-wrapped.at[0], -wrapped.at[1], -wrapped.at[2]]}>
              <Built build={wrapped.build} origin={TREE_AT} />
            </group>
          </group>
        </group>
      )}
      {burstAt && <mesh ref={burst} geometry={BURST} material={glow} position={burstAt} visible={false} renderOrder={2} userData={MOVING} />}
      {/* What the pointer meets: the boughs as one cone and the ground under them, not the thousand shapes of the tree. */}
      {live && (
        <group
          onClick={press}
          onPointerOver={(event) => {
            event.stopPropagation();
            setHovered(true);
          }}
          onPointerOut={() => setHovered(false)}
        >
          <mesh geometry={BOUGHS} position={[0, (HIDE.low + HIDE.high) / 2, 0]} visible={false} />
          <mesh geometry={GROUND} position={[0, 0.25, 0]} visible={false} />
        </group>
      )}
    </group>
  );
}
