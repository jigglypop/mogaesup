import { useEffect, useMemo, useRef, useState } from 'react';

import { useThree } from '../../grain/host';
import { AdditiveBlending, CylinderGeometry, MeshBasicMaterial, SphereGeometry, type Group, type Mesh } from '../../grain/scene';

import { CROWN, GIFT_SIZE, nearestFreeSlot, slotPlace, TREE, TREE_REACH, type ChristmasTree as Tree, type GiftDraft, type TreeGift } from '../christmas';
import { Builder, type V3 } from './build';
import { Built } from './Built';
import { giftsBuild, hangGift, standingGift, TREE_TALL, treeBuild } from './christmasBuild';
import { useAnimation } from './parts';
import { WalkerGroundingContext } from './walkerGround';
import { useContext } from 'react';
import { MOVING } from './Static';

export { giftsBuild, TREE_TALL, treeBuild };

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
  // The native pass already shaded these exact boughs and gifts. Keep the hit
  // geometry and moving gift preview here, without rendering a second tree.
  const inWorld = useContext(WalkerGroundingContext);
  const fir = useMemo(treeBuild, []);
  const gifts = useMemo(() => giftsBuild(tree.gifts), [tree.gifts]);
  const taken = useMemo(() => new Set(tree.gifts.map((gift) => gift.slot)), [tree.gifts]);
  const wrapped = useMemo(() => {
    if (!draft || draft.slot === null || taken.has(draft.slot)) return null;
    const b = new Builder(1226);
    hangGift(b, { slot: draft.slot, wrap: draft.wrap, color: draft.color });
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
      const { at, tall } = standingGift(gift.slot, gift.wrap);
      const away = Math.hypot(at[0] - point[0], at[1] + tall / 2 - point[1], at[2] - point[2]);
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
    const { at, tall } = standingGift(gift.slot, gift.wrap);
    return [at[0], at[1] + tall / 2, at[2]];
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
      <group visible={!inWorld}>
        <Built build={fir} origin={foot} />
        <Built build={gifts} origin={foot} />
      </group>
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
