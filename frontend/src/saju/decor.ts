import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { ApiRequestError } from '../api/client';
import { sajuApi } from '../api/endpoints';
import type { DecorFlag, DecorItem, FlagDesign, HouseChoice, SajuDecor, Terrain, TerrainBlock, TerrainCell } from '../api/types';
import { paintAll, stackAll } from './tiles';
import type { Birth } from './engine';
import { ziweiOf } from './ziwei';

// What a 섬's owner has placed on it: their own flag (the main star of their 자미두수 명궁, in the colour of their 오행국),
// the flags other members gave it, small things for the garden, and their own character from the studio. Read for
// whoever looks at the 섬; placed by its owner.

/** The shelves the things are kept on. */
export const PROP_GROUPS = [
  { id: 'things', label: '기본 소품' },
  { id: 'plants', label: '나무·풀' },
  { id: 'stones', label: '돌·길' },
  { id: 'fences', label: '울타리·담' },
] as const;

/** The things a 섬 can be decorated with, by the name the server knows each by, and the shelf each is on. */
export const PROPS = [
  { ref: 'lantern', label: '석등', group: 'things' },
  { ref: 'bench', label: '벤치', group: 'things' },
  { ref: 'jar', label: '장독', group: 'things' },
  { ref: 'pot', label: '화분', group: 'things' },
  { ref: 'barrel', label: '나무통', group: 'things' },
  { ref: 'woodpile', label: '장작더미', group: 'things' },
  { ref: 'table', label: '탁자', group: 'things' },
  { ref: 'parasol', label: '파라솔', group: 'things' },
  { ref: 'well', label: '우물', group: 'things' },
  { ref: 'lamp-post', label: '가로등', group: 'things' },
  { ref: 'path-light', label: '정원등', group: 'things' },
  { ref: 'campfire', label: '모닥불', group: 'things' },
  { ref: 'jar-stand', label: '장독대', group: 'things' },
  { ref: 'pepper-rack', label: '고추 말리는 대', group: 'things' },
  { ref: 'clothesline', label: '빨랫줄', group: 'things' },
  { ref: 'jige', label: '지게', group: 'things' },
  { ref: 'sawhorse', label: '톱질대', group: 'things' },
  { ref: 'boat', label: '나룻배', group: 'things' },
  { ref: 'deck', label: '나무 데크', group: 'things' },
  { ref: 'bush', label: '덤불', group: 'plants' },
  { ref: 'rock', label: '바위', group: 'stones' },
  { ref: 'tree', label: '나무', group: 'plants' },
  { ref: 'pine', label: '소나무', group: 'plants' },
  { ref: 'blossom', label: '벚나무', group: 'plants' },
  { ref: 'maple', label: '단풍나무', group: 'plants' },
  { ref: 'bamboo', label: '대나무', group: 'plants' },
  { ref: 'willow', label: '버드나무', group: 'plants' },
  { ref: 'birch', label: '자작나무', group: 'plants' },
  { ref: 'fir', label: '전나무', group: 'plants' },
  { ref: 'hedge', label: '생울타리', group: 'plants' },
  { ref: 'flowerbed', label: '꽃밭', group: 'plants' },
  { ref: 'reeds', label: '갈대', group: 'plants' },
  { ref: 'stones', label: '조약돌', group: 'stones' },
  { ref: 'boulder', label: '큰 바위', group: 'stones' },
  { ref: 'stepping', label: '징검돌', group: 'stones' },
  { ref: 'path-stone', label: '돌길', group: 'stones' },
  { ref: 'path-wood', label: '나무 데크길', group: 'stones' },
  { ref: 'stone-steps', label: '돌계단', group: 'stones' },
  { ref: 'fence-wood', label: '나무 울타리', group: 'fences' },
  { ref: 'fence-bamboo', label: '대나무 울타리', group: 'fences' },
  { ref: 'fence-rail', label: '가로대 울타리', group: 'fences' },
  { ref: 'stone-wall', label: '돌담', group: 'fences' },
] as const satisfies readonly { ref: string; label: string; group: (typeof PROP_GROUPS)[number]['id'] }[];
export type PropRef = (typeof PROPS)[number]['ref'];

/** As many things as a 섬 holds (the server's limit): fences and paths are laid a piece at a time. */
export const MOST_ITEMS = 64;

/** The fourteen main stars of 자미두수, as the server takes them; a 명궁 with none of them flies 공궁. */
const STARS = ['자미', '천기', '태양', '무곡', '천동', '염정', '천부', '태음', '탐랑', '거문', '천상', '천량', '칠살', '파군'];

/** The flag `birth` flies: the first main star of its 명궁 (공궁 for none) and the element of its 오행국. */
export function flagDesignOf(birth: Birth): FlagDesign | null {
  const chart = ziweiOf(birth);
  if (!chart) return null;
  const star = chart.palaces[chart.soul]?.stars.major.map((one) => one.name).find((name) => STARS.includes(name)) ?? '공궁';
  return { star, element: chart.bureau.element ?? 'earth' };
}

/** A new item's id, unique within a 섬's few dozen. */
export const itemId = () => Array.from(crypto.getRandomValues(new Uint32Array(3)), (part) => part.toString(36)).join('-');

export type Decor = {
  /** What the 섬 shows, once read (null until then, or when it could not be read). */
  decor: SajuDecor | null;
  /** The owner places what the 섬 shows; a refusal is said in `problem` and the 섬 keeps what it had. */
  place: (items: DecorItem[]) => void;
  setTerrain: (terrain: Terrain) => void;
  /** Lays a terrain on the island's own ground over whole cells. `default` gives them back to the island's terrain. */
  paint: (cells: readonly { x: number; z: number }[], terrain: Terrain) => void;
  /** Stacks `by` more blocks on each of whole cells (fewer for a negative `by`): the ground there stands that much higher. */
  stack: (cells: readonly { x: number; z: number }[], by: number) => void;
  /** Builds the owner's house as they chose it; null builds the one their chart gives again. */
  setHouse: (house: HouseChoice | null) => void;
  reload: () => void;
  /** The owner takes down a flag given to the 섬. */
  drop: (flag: DecorFlag) => void;
  /** A visitor gives the 섬 their flag; resolves to what to say (null when it went up). */
  give: (design: FlagDesign) => Promise<string | null>;
  changePhoto: (image: string | null) => Promise<string>;
  problem: string;
};

const problemText = (error: unknown) => (error instanceof ApiRequestError ? error.message : '저장하지 못했어요');
/**
 * Cells are painted and stacked a press at a time: what the presses add up to is saved once they pause this long, and
 * while they do not pause, this often. The island shows each press at once.
 */
const LAY_PAUSE_MS = 700;
const LAY_MOST_MS = 4000;
// A return visit waits for any edits sent just before leaving this home.
const pending = new Map<string, Promise<string>>();

/** The decoration of `username`'s 섬, read again when the 섬 changes; `ownerId` is the viewer's own id on their own 섬. */
export function useDecor(username: string, ownerId: string | null): Decor {
  const session = useMemo(() => ({ saved: null as SajuDecor | null, version: 0, live: true }), [username, ownerId]);
  const [read, setRead] = useState<{ of: typeof session; decor: SajuDecor } | null>(null);
  const [problem, setProblem] = useState('');
  useEffect(() => {
    let live = true;
    session.live = true;
    setProblem('');
    const writes = pending.get(username);
    const read = writes ? writes.then(() => sajuApi.decor(username)) : sajuApi.decor(username);
    read.then(
      (decor) => {
        if (!live) return;
        session.saved = decor;
        setRead({ of: session, decor });
      },
      () => { if (live) setProblem('꾸미기 아이템을 불러오지 못했어요.'); },
    );
    return () => {
      live = false;
      session.live = false;
    };
  }, [username, session]);
  const decor = read?.of === session ? read.decor : null;
  /** The decor as the island shows it now, for a save that goes up later than it was asked for. */
  const shown = useRef(decor);
  shown.current = decor;
  // Each PUT replaces the full layout. Keep writes in input order, and roll back to the last *accepted* layout.
  const write = useCallback((preview: SajuDecor, save: (before: SajuDecor) => Promise<SajuDecor>) => {
    const version = ++session.version;
    setProblem('');
    setRead({ of: session, decor: preview });
    const saving = (pending.get(username) ?? Promise.resolve()).then(async () => {
      let problem = '';
      try {
        session.saved = await save(session.saved!);
      } catch (error) {
        problem = problemText(error);
      }
      if (session.live && version === session.version && session.saved) {
        setRead({ of: session, decor: session.saved });
        setProblem(problem);
      }
      return problem;
    });
    pending.set(username, saving);
    void saving.finally(() => { if (pending.get(username) === saving) pending.delete(username); });
    return saving;
  }, [session, username]);
  const place = useCallback(
    (items: DecorItem[]) => {
      if (!ownerId || !decor) return;
      write({ ...decor, items }, () => sajuApi.placeDecor({ expectedOwnerId: ownerId, items }));
    },
    [ownerId, decor, write],
  );
  const drop = useCallback(
    (flag: DecorFlag) => {
      if (!ownerId || !decor) return;
      const withoutFlag = (before: SajuDecor) => ({
        ...before,
        flags: before.flags.filter((one) => one.id !== flag.id),
        items: before.items.filter((item) => !(item.kind === 'flag' && item.ref === flag.id)),
      });
      write(withoutFlag(decor), async (before) => {
        await sajuApi.dropFlag(flag.id);
        return withoutFlag(before);
      });
    },
    [ownerId, decor, write],
  );
  const setTerrain = useCallback((terrain: Terrain) => {
    if (!ownerId || !decor || terrain === (decor.terrain ?? 'default')) return;
    write({ ...decor, terrain }, () => sajuApi.setTerrain({ expectedOwnerId: ownerId, terrain }));
  }, [ownerId, decor, write]);
  // What was painted and stacked since the last save, and when it goes up (see LAY_PAUSE_MS).
  const laid = useMemo(() => ({ change: {} as { tiles?: TerrainCell[]; blocks?: TerrainBlock[] }, timer: null as ReturnType<typeof setTimeout> | null, since: 0 }), [session]);
  const sendLaid = useCallback(() => {
    if (laid.timer) clearTimeout(laid.timer);
    laid.timer = null;
    const change = laid.change;
    laid.change = {};
    if (!ownerId || (!change.tiles && !change.blocks)) return;
    const before = shown.current ?? session.saved;
    if (!before) return;
    void write({ ...before, ...change }, () => sajuApi.setTerrain({ expectedOwnerId: ownerId, ...change }));
  }, [laid, ownerId, session, write]);
  const lay = useCallback((preview: SajuDecor, change: { tiles?: TerrainCell[]; blocks?: TerrainBlock[] }) => {
    // Shown at once; a save sent earlier does not put the island back as it was when it comes home.
    session.version += 1;
    setProblem('');
    setRead({ of: session, decor: preview });
    const now = Date.now();
    if (!laid.timer) laid.since = now;
    else clearTimeout(laid.timer);
    Object.assign(laid.change, change);
    laid.timer = setTimeout(sendLaid, Math.max(0, Math.min(LAY_PAUSE_MS, laid.since + LAY_MOST_MS - now)));
  }, [laid, sendLaid, session]);
  // Leaving the island (or the page) sends what was still waiting.
  useEffect(() => () => {
    if (laid.timer) sendLaid();
  }, [laid, sendLaid]);
  /** Lays `terrain` on the island's own ground over every cell of `cells` (`default` gives them back to the island's). */
  const paint = useCallback((cells: readonly { x: number; z: number }[], terrain: Terrain) => {
    if (!ownerId || !decor || cells.length === 0) return;
    const tiles: TerrainCell[] = paintAll(decor.tiles ?? [], cells, terrain);
    lay({ ...decor, tiles }, { tiles });
  }, [ownerId, decor, lay]);
  const stack = useCallback((cells: readonly { x: number; z: number }[], by: number) => {
    if (!ownerId || !decor || cells.length === 0 || by === 0) return;
    const blocks: TerrainBlock[] = stackAll(decor.blocks ?? [], cells, by);
    lay({ ...decor, blocks }, { blocks });
  }, [ownerId, decor, lay]);
  const setHouse = useCallback((house: HouseChoice | null) => {
    if (!ownerId || !decor) return;
    write({ ...decor, house }, () => sajuApi.setHouse({ expectedOwnerId: ownerId, house }));
  }, [ownerId, decor, write]);
  const reload = useCallback(() => {
    sajuApi.decor(username).then(
      (next) => {
        session.saved = next;
        if (session.live) setRead({ of: session, decor: next });
      },
      () => undefined,
    );
  }, [session, username]);
  const give = useCallback(async (design: FlagDesign) => {
    try {
      await sajuApi.giveFlag(username, design);
      return null;
    } catch (error) {
      return problemText(error);
    }
  }, [username]);
  const changePhoto = useCallback(async (image: string | null) => {
    if (!ownerId || !decor) return '집을 다시 불러와 주세요.';
    return write(decor, async (before) => {
      if (image === null) {
        await sajuApi.removePhotoBoard(ownerId);
        return { ...before, photoBoard: null };
      }
      return { ...before, photoBoard: await sajuApi.uploadPhotoBoard(ownerId, image) };
    });
  }, [ownerId, decor, write]);
  return { decor, place, setTerrain, paint, stack, setHouse, drop, give, changePhoto, reload, problem };
}
