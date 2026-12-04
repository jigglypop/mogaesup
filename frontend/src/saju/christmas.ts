import { useCallback, useEffect, useRef, useState } from 'react';

import { api, problemText } from '../api/client';

// 크리스마스 트리: through December a tree stands on every 섬, and members hang gifts on it for its owner: a wrapping, a
// place on the tree and a few words. Nobody is told who hung one, and the words stay sealed until Christmas, when the
// owner opens the gifts (the server keeps the hours, Seoul's: server/src/saju_christmas.rs).

export const WRAPS = ['box', 'sock', 'bell', 'star', 'cane', 'ball'] as const;
export type GiftWrap = (typeof WRAPS)[number];
export const WRAP_NAMES: Record<GiftWrap, string> = { box: '상자', sock: '양말', bell: '종', star: '별', cane: '지팡이', ball: '방울' };
export const COLORS = ['red', 'green', 'gold', 'blue', 'white', 'pink'] as const;
export type GiftColor = (typeof COLORS)[number];
export const COLOR_NAMES: Record<GiftColor, string> = { red: '빨강', green: '초록', gold: '금색', blue: '파랑', white: '하양', pink: '분홍' };
/** A wrapping's paper and its ribbon. */
export const COLOR_PAINT: Record<GiftColor, { paper: string; ribbon: string }> = {
  red: { paper: '#c8302f', ribbon: '#f6d77a' },
  green: { paper: '#2f7d4f', ribbon: '#f3ead8' },
  gold: { paper: '#e2b24a', ribbon: '#b8312f' },
  blue: { paper: '#3a6fc4', ribbon: '#f3ead8' },
  white: { paper: '#f3efe6', ribbon: '#c8302f' },
  pink: { paper: '#f29bb5', ribbon: '#fff6ea' },
};
/** A gift's words: this many characters at most, on a few lines. */
export const MESSAGE_MAX = 200;

export type TreeGift = {
  id: string;
  /** Its place on the tree (see {@link slotPlace}). */
  slot: number;
  wrap: GiftWrap;
  color: GiftColor;
  /** Hung by the one looking. */
  mine: boolean;
  opened: boolean;
  /** Its words, for the one who hung it, and for the owner once it is opened. */
  message: string | null;
};
export type ChristmasTree = {
  /** The year of this Christmas. */
  season: number;
  /** `hanging` until Christmas, `open` from its first moment in Seoul. */
  phase: 'hanging' | 'open';
  opensAt: string;
  hangUntil: string;
  endsAt: string;
  /** Places on and under the tree, and how many gifts one giver hangs. */
  slots: number;
  each: number;
  /** How many more the one looking may hang. */
  left: number;
  gifts: TreeGift[];
};
/** Out of season, or on an island without a home, there is no tree. */
type Answer = ChristmasTree | { season: null };
const treeOf = (answer: Answer): ChristmasTree | null => (answer.season === null ? null : answer);

const path = (username: string) => `/homes/${encodeURIComponent(username)}/saju/christmas`;
export const christmasApi = {
  read: (username: string, signal?: AbortSignal) => api<Answer>(path(username), { ...(signal ? { signal } : {}) }).then(treeOf),
  hang: (username: string, expectedGiverId: string, gift: { slot: number; wrap: GiftWrap; color: GiftColor; message: string }) =>
    api<Answer>(`${path(username)}/gifts`, { method: 'POST', body: { expectedGiverId, ...gift } }).then(treeOf),
  takeDown: (username: string, id: string) => api<Answer>(`${path(username)}/gifts/${encodeURIComponent(id)}`, { method: 'DELETE' }).then(treeOf),
  /** Opens one gift on the owner's own tree, or every one of them without `giftId`. */
  open: (expectedOwnerId: string, giftId?: string) =>
    api<Answer>('/homes/me/saju/christmas/open', { method: 'POST', body: { expectedOwnerId, ...(giftId ? { giftId } : {}) } }).then(treeOf),
};

// The tree's own measure, in the island's metres about its foot: the scene draws it so and the card finds places by it.

/** How tall the tree stands, how wide its boughs reach at their lowest, and how high above the ground those hang. */
export const TREE = { height: 5.2, radius: 1.75, skirt: 0.85 } as const;
/** The boughs grow in tiers, each wider than the one above; gifts hang from the tips of each tier's hem. */
export const TIERS = 5;
/** Where the boughs end under the star. */
export const CROWN = TREE.height * 0.95;

/** A tier of boughs (0 the topmost): how high its hem hangs, where it tapers out under the tier above, and how far its hem reaches. */
export function tierOf(tier: number): { hem: number; top: number; radius: number } {
  const span = CROWN - TREE.skirt;
  return {
    hem: TREE.skirt + span * (1 - (tier + 1) / TIERS),
    top: Math.min(CROWN, TREE.skirt + span * (1 - (tier - 0.75) / TIERS)),
    radius: ((TREE.radius * (tier + 1)) / TIERS) * 1.04 + 0.06,
  };
}

/** Gifts round each tier's hem, from the top: as many as its girth holds a hand apart. */
const HEM_GIFTS = [6, 12, 17, 22, 27] as const;
/** Places on the boughs; the rest of a tree's places lie on the snow about its foot. */
export const BOUGH_SLOTS = 84;
/** How far out from a hem's tips a gift hangs, clear of the needles. */
const HANG_OUT = 0.2;
/** Rings of places on the snow, outside the lowest boughs: how far from the trunk, and how many on each. */
const UNDER_RINGS = [
  { radius: 2.3, count: 16 },
  { radius: 2.8, count: 20 },
] as const;

export type SlotPlace = {
  /** Where the gift hangs from (on a bough), or lies (on the snow), about the tree's foot. */
  at: [number, number, number];
  /** The way out from the trunk there, on the ground. */
  out: [number, number];
  /** On the snow under the tree, not on a bough. */
  under: boolean;
};

/**
 * Where a place on the tree is: the first {@link BOUGH_SLOTS} go round the hems of the tiers from the top down, each
 * hem's gifts evenly about it and a little up and down by turns, and the rest lie in rings on the snow.
 */
export function slotPlace(slot: number): SlotPlace {
  let index = slot;
  if (slot < BOUGH_SLOTS) {
    for (const [tier, count] of HEM_GIFTS.entries()) {
      if (index >= count) {
        index -= count;
        continue;
      }
      const { hem, radius } = tierOf(tier);
      const angle = (index / count) * Math.PI * 2 + tier * 0.7;
      const reach = radius + HANG_OUT;
      return { at: [Math.cos(angle) * reach, hem + (index % 2 ? -0.06 : 0.04), Math.sin(angle) * reach], out: [Math.cos(angle), Math.sin(angle)], under: false };
    }
  }
  index = slot - BOUGH_SLOTS;
  for (const [ring, { radius, count }] of UNDER_RINGS.entries()) {
    if (index < count || ring === UNDER_RINGS.length - 1) {
      const angle = ((index % count) / count) * Math.PI * 2 + ring * 0.37;
      return { at: [Math.cos(angle) * radius, 0, Math.sin(angle) * radius], out: [Math.cos(angle), Math.sin(angle)], under: true };
    }
    index -= count;
  }
  return { at: [0, 0, 0], out: [1, 0], under: true };
}

/**
 * The free place nearest `point` (about the tree's foot) among `slots` places, or null when every one is taken. A
 * press on the boughs finds a place there before one on the ground, and the other way about.
 */
export function nearestFreeSlot(point: readonly [number, number, number], taken: ReadonlySet<number>, slots: number): number | null {
  const high = point[1] > TREE.skirt * 0.6;
  let best: number | null = null;
  let least = Infinity;
  for (let slot = 0; slot < slots; slot++) {
    if (taken.has(slot)) continue;
    const { at, under } = slotPlace(slot);
    const away = Math.hypot(at[0] - point[0], at[1] - point[1], at[2] - point[2]) + (under === high ? 6 : 0);
    if (away < least) {
      least = away;
      best = slot;
    }
  }
  return best;
}

/** The first free place: down the boughs from the top, then the ground. */
export function firstFreeSlot(taken: ReadonlySet<number>, slots: number): number | null {
  for (let slot = 0; slot < slots; slot++) if (!taken.has(slot)) return slot;
  return null;
}

const DAY_MS = 86_400_000;
/** Days still to go until the gifts open, counted as the days are in Seoul: 0 on Christmas and after. */
export function daysUntilOpen(tree: Pick<ChristmasTree, 'opensAt'>, now: number): number {
  return Math.max(0, Math.ceil((Date.parse(tree.opensAt) - now) / DAY_MS));
}

/** The tree's day as the page says it: `D-21` until Christmas, `D-DAY` while gifts can still be hung on it, then nothing. */
export function treeDay(tree: Pick<ChristmasTree, 'phase' | 'opensAt' | 'hangUntil'>, now: number): string {
  if (tree.phase === 'hanging') return `D-${daysUntilOpen(tree, now)}`;
  return now < Date.parse(tree.hangUntil) ? 'D-DAY' : '';
}

/** How often a tree in view is read again: other members hang gifts on it meanwhile. */
const REFRESH_MS = 90_000;

/**
 * The tree on `username`'s 섬 as `viewerId` sees it (null while it is read, out of season, or with no home there). A
 * tree that stands is read again when the page comes back into view, every little while, and at the hours it changes
 * (Christmas, the end of hanging, the end of the season).
 */
export function useChristmasTree(username: string | null, viewerId: string | null) {
  const key = JSON.stringify([username, viewerId]);
  const [snapshot, setSnapshot] = useState<{ key: string; value: ChristmasTree | null; problem: string }>();
  const [attempt, setAttempt] = useState(0);
  const revision = useRef(0);
  const active = useRef<string | null>(key);
  useEffect(() => {
    active.current = key;
    return () => {
      active.current = null;
    };
  }, [key]);
  const reload = useCallback(() => setAttempt((value) => value + 1), []);
  const replace = useCallback(
    (value: ChristmasTree | null) => {
      if (active.current !== key) return;
      revision.current++;
      setSnapshot({ key, value, problem: '' });
    },
    [key],
  );
  useEffect(() => {
    if (!username) return undefined;
    const controller = new AbortController();
    const started = ++revision.current;
    void christmasApi.read(username, controller.signal).then(
      (value) => {
        if (!controller.signal.aborted && started === revision.current) setSnapshot({ key, value, problem: '' });
      },
      (error: unknown) => {
        // A tree that could not be read again keeps what was last read of it.
        if (!controller.signal.aborted && started === revision.current) setSnapshot((was) => ({ key, value: was?.key === key ? was.value : null, problem: problemText(error) }));
      },
    );
    return () => controller.abort();
  }, [username, key, attempt]);
  const value = snapshot?.key === key ? snapshot.value : null;
  useEffect(() => {
    // Out of season there is no tree to read again: the next visit asks afresh.
    if (!username || !value) return undefined;
    const wake = () => {
      if (!document.hidden) reload();
    };
    const timers: ReturnType<typeof setTimeout>[] = [];
    const now = Date.now();
    for (const at of [value.opensAt, value.hangUntil, value.endsAt]) {
      const wait = Date.parse(at) - now;
      // A timer cannot wait longer than some twenty-four days: a tree read early in December is read again before then.
      if (wait > 0 && wait < 2 ** 31 - 1) timers.push(setTimeout(wake, wait + 300));
    }
    const every = setInterval(wake, REFRESH_MS);
    document.addEventListener('visibilitychange', wake);
    return () => {
      document.removeEventListener('visibilitychange', wake);
      clearInterval(every);
      for (const timer of timers) clearTimeout(timer);
    };
  }, [username, value, reload]);
  return { value, problem: snapshot?.key === key ? snapshot.problem : '', reload, replace };
}

/** A gift being wrapped by the one looking, before it is hung: shown on the tree where it would go. */
export type GiftDraft = { wrap: GiftWrap; color: GiftColor; slot: number | null };
