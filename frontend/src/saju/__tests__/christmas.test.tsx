import { act, useRef } from 'react';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { mount, type } from '../../__tests__/mount';
import { ApiRequestError } from '../../api/client';
import { christmasApi, COLORS, daysUntilOpen, firstFreeSlot, GIFT_SIZE, nearestFreeSlot, slotPlace, tierOf, TIERS, TREE, TREE_REACH, useChristmasTree, WRAPS, type ChristmasTree, type TreeGift } from '../christmas';
import { CHRISTMAS_REACH } from '../scene/estate/layout';
import { ChristmasCard, ChristmasComposer, ChristmasLetter, useTreeDesk } from '../ui/ChristmasCard';

const SLOTS = 120;
const OPENS = '2026-12-24T15:00:00Z';

const gift = (slot: number, more: Partial<TreeGift> = {}): TreeGift => ({ id: `gift-${slot}`, slot, wrap: 'box', color: 'red', mine: false, opened: false, message: null, ...more });
const treeOf = (more: Partial<ChristmasTree> = {}): ChristmasTree => ({
  season: 2026,
  phase: 'hanging',
  opensAt: OPENS,
  hangUntil: '2026-12-25T15:00:00Z',
  endsAt: '2026-12-31T15:00:00Z',
  slots: SLOTS,
  left: SLOTS,
  gifts: [],
  ...more,
});

describe('트리의 자리', () => {
  it('백스무 자리가 모두 다른 곳이고, 층마다 가지 끝을 돌아가며 달린다', () => {
    const places = Array.from({ length: SLOTS }, (_, slot) => slotPlace(slot));
    const tiers = Array.from({ length: TIERS }, (_, at) => tierOf(at));
    const hung = tiers.map(() => 0);
    for (const place of places) {
      // At the tips of a tier's hem: under the star, over the ground, clear of the needles.
      const reach = Math.hypot(place.at[0], place.at[2]);
      const tier = tiers.findIndex(({ hem }) => Math.abs(hem - place.at[1]) < 0.2);
      expect(tier).toBeGreaterThanOrEqual(0);
      hung[tier]!++;
      expect(reach).toBeGreaterThan(tiers[tier]!.radius + 0.2);
      expect(reach).toBeLessThan(TREE_REACH);
      expect(place.at[1]).toBeGreaterThan(TREE.skirt - 0.2);
      expect(place.at[1]).toBeLessThan(TREE.height);
      expect(Math.hypot(...place.out)).toBeCloseTo(1, 9);
    }
    // Every tier carries gifts, more the lower and wider it is.
    expect(hung[0]).toBeGreaterThan(0);
    for (let tier = 1; tier < TIERS; tier++) expect(hung[tier]!).toBeGreaterThan(hung[tier - 1]!);
    // No two gifts hang within a gift's width of each other.
    for (let a = 0; a < SLOTS; a++) {
      for (let b = a + 1; b < SLOTS; b++) {
        const [p, q] = [places[a]!.at, places[b]!.at];
        expect(Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2])).toBeGreaterThan(GIFT_SIZE);
      }
    }
    // The tree with its gifts on stands within the lawn the island keeps for it.
    expect(TREE_REACH).toBeLessThanOrEqual(CHRISTMAS_REACH);
  });

  it('누른 곳에서 가장 가까운 빈 자리를 찾는다', () => {
    const none = new Set<number>();
    for (const slot of [0, 17, 40, 83, 84, 100, 119]) expect(nearestFreeSlot(slotPlace(slot).at, none, SLOTS)).toBe(slot);
    // A place taken: the one beside it on the same hem.
    expect([39, 41]).toContain(nearestFreeSlot(slotPlace(40).at, new Set([40]), SLOTS));
    // A press on the snow finds the lowest boughs.
    expect(slotPlace(nearestFreeSlot([4.2, 0.05, 0.3], none, SLOTS)!).at[1]).toBeLessThan(TREE.skirt + 0.2);
    expect(nearestFreeSlot([0, 2, 0], new Set(Array.from({ length: SLOTS }, (_, slot) => slot)), SLOTS)).toBeNull();
    expect(firstFreeSlot(new Set([0, 1, 3]), SLOTS)).toBe(2);
    expect(firstFreeSlot(new Set(Array.from({ length: SLOTS }, (_, slot) => slot)), SLOTS)).toBeNull();
  });

  it('여는 날까지 남은 날을 센다', () => {
    const tree = { opensAt: OPENS };
    expect(daysUntilOpen(tree, Date.parse('2026-12-04T12:00:00+09:00'))).toBe(21);
    expect(daysUntilOpen(tree, Date.parse('2026-12-24T00:00:00+09:00'))).toBe(1);
    expect(daysUntilOpen(tree, Date.parse('2026-12-24T23:59:59+09:00'))).toBe(1);
    expect(daysUntilOpen(tree, Date.parse('2026-12-25T00:00:00+09:00'))).toBe(0);
    expect(daysUntilOpen(tree, Date.parse('2026-12-28T00:00:00+09:00'))).toBe(0);
  });

  it('포장과 색은 서버가 받는 여섯 가지씩이다', () => {
    expect([...WRAPS]).toEqual(['box', 'sock', 'bell', 'star', 'cane', 'ball']);
    expect([...COLORS]).toEqual(['red', 'green', 'gold', 'blue', 'white', 'pink']);
  });
});

/** The card, the composer and the letter over a desk, as the page mounts them; `press` is a press on the tree at a place. */
function Desk({ viewerId, ownerId, now, onCompose }: { viewerId: string | null; ownerId: string | null; now: number; onCompose?: () => void }) {
  const christmas = useChristmasTree('sol', viewerId);
  const desk = useTreeDesk({ username: 'sol', viewerId, ownerId, christmas, onCompose });
  // How many different trees the page has been handed: each is built again on the 섬.
  const trees = useRef<unknown[]>([]);
  if (trees.current.at(-1) !== christmas.value) trees.current.push(christmas.value);
  return (
    <>
      <ChristmasCard desk={desk} now={now} />
      <ChristmasComposer desk={desk} />
      <ChristmasLetter desk={desk} />
      <output data-draft={desk.draft ? `${desk.draft.wrap}:${desk.draft.color}:${desk.draft.slot}` : ''} data-lit={desk.lit ?? ''} data-pick={desk.pickSlot ? 'on' : 'off'} />
      <button data-press onClick={() => desk.pickSlot?.(40)} />
      <button data-reload data-trees={trees.current.length} onClick={christmas.reload} />
    </>
  );
}

const settle = () => act(async () => { for (let round = 0; round < 4; round++) await new Promise((done) => setTimeout(done, 0)); });
const press = (element: Element | null | undefined) => act(async () => { (element as HTMLElement).click(); });
const button = (root: Element, text: string) => [...root.querySelectorAll('button')].find((one) => one.textContent?.trim().startsWith(text));
const composer = (root: Element) => root.querySelector<HTMLFormElement>('form[aria-label="익명 선물 달기"]');

describe('크리스마스 트리 카드', () => {
  const BEFORE = Date.parse('2026-12-04T12:00:00+09:00');
  const CHRISTMAS = Date.parse('2026-12-25T09:00:00+09:00');
  beforeEach(() => {
    vi.restoreAllMocks();
  });
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('철이 아니면 아무것도 보이지 않는다', async () => {
    vi.spyOn(christmasApi, 'read').mockResolvedValue(null);
    const { container } = await mount(<Desk viewerId="me" ownerId={null} now={BEFORE} />);
    await settle();
    expect(container.querySelector('.mg-xmas')).toBeNull();
    expect(composer(container)).toBeNull();
    expect(container.querySelector('output')!.dataset['pick']).toBe('off');
  });

  it('손님이 포장과 색, 글을 골라 선물을 달고, 단 선물에 빛이 돌며, 다시 뗀다', async () => {
    vi.spyOn(christmasApi, 'read').mockResolvedValue(treeOf({ gifts: [gift(0), gift(1)], left: 118 }));
    const hung = treeOf({ gifts: [gift(0), gift(1), gift(2, { id: 'mine', wrap: 'bell', color: 'gold', mine: true, message: '메리 크리스마스' })], left: 117 });
    const hang = vi.spyOn(christmasApi, 'hang').mockResolvedValue(hung);
    const takeDown = vi.spyOn(christmasApi, 'takeDown').mockResolvedValue(treeOf({ gifts: [gift(0), gift(1)], left: 118 }));
    const onCompose = vi.fn();
    const { container } = await mount(<Desk viewerId="me" ownerId={null} now={BEFORE} onCompose={onCompose} />);
    await settle();
    expect(container.querySelector('.mg-xmas .mg-heading small')?.textContent).toBe('D-21');
    expect(container.querySelector('.mg-xmas-count')?.textContent).toBe('선물 2');
    const output = container.querySelector('output')!;
    expect(output.dataset['draft']).toBe('');
    // Anyone who may hang a gift may press the tree for a place.
    expect(output.dataset['pick']).toBe('on');
    expect(composer(container)).toBeNull();

    await press(button(container, '익명 선물 달기'));
    // The composer opens, the page is told (it turns the camera), and the gift shows on the tree at the first free place.
    expect(onCompose).toHaveBeenCalledTimes(1);
    const form = composer(container)!;
    expect(output.dataset['draft']).toBe('box:red:2');
    await press(form.querySelector('[role=radio][aria-label="금색"]'));
    await press([...form.querySelectorAll('[role=radio]')].find((one) => one.textContent === '종'));
    expect(output.dataset['draft']).toBe('bell:gold:2');
    // A press on the tree moves the gift being wrapped, without beginning another.
    await press(container.querySelector('[data-press]'));
    expect(output.dataset['draft']).toBe('bell:gold:40');
    expect(onCompose).toHaveBeenCalledTimes(1);
    const submit = button(form, '달기')!;
    expect(submit.disabled).toBe(true);
    await type(form.querySelector('textarea')!, '  메리 크리스마스  ');
    expect(submit.disabled).toBe(false);
    await press(submit);
    await settle();
    expect(hang).toHaveBeenCalledWith('sol', 'me', { slot: 40, wrap: 'bell', color: 'gold', message: '메리 크리스마스' });
    expect(composer(container)).toBeNull();
    expect(output.dataset['draft']).toBe('');
    const mine = container.querySelector('[aria-label="내가 단 선물"]')!;
    expect(mine.textContent).toContain('금색 종');
    expect(mine.textContent).toContain('메리 크리스마스');
    expect(button(container, '익명 선물 달기')).toBeDefined();

    await press(button(mine, '떼기'));
    await settle();
    expect(takeDown).toHaveBeenCalledWith('sol', 'mine');
    expect(container.querySelector('[aria-label="내가 단 선물"]')).toBeNull();
  });

  it('트리를 누르면 그 자리에서 선물 달기가 열리고, 단 선물에 빛이 돈다', async () => {
    vi.spyOn(christmasApi, 'read').mockResolvedValue(treeOf());
    vi.spyOn(christmasApi, 'hang').mockResolvedValue(treeOf({ gifts: [gift(40, { id: 'new', mine: true, message: '안녕' })], left: 119 }));
    const onCompose = vi.fn();
    const { container } = await mount(<Desk viewerId={null} ownerId={null} now={BEFORE} onCompose={onCompose} />);
    await settle();
    await press(container.querySelector('[data-press]'));
    expect(onCompose).toHaveBeenCalledTimes(1);
    const form = composer(container)!;
    const output = container.querySelector('output')!;
    expect(output.dataset['draft']).toBe('box:red:40');
    await type(form.querySelector('textarea')!, '안녕');
    await press(button(form, '달기'));
    await settle();
    expect(output.dataset['lit']).toBe('new');
    // Closed with its button or Escape, nothing is hung.
    await press(button(container, '익명 선물 달기'));
    expect(composer(container)).not.toBeNull();
    await press(composer(container)!.querySelector('[aria-label="닫기"]'));
    expect(composer(container)).toBeNull();
  });

  it('그 자리가 벌써 찼다는 답에는 까닭을 보이고 트리를 다시 읽는다', async () => {
    const read = vi.spyOn(christmasApi, 'read').mockResolvedValue(treeOf());
    vi.spyOn(christmasApi, 'hang').mockRejectedValue(new ApiRequestError(409, 'slot_taken', '그 자리에는 벌써 선물이 달려 있어요.'));
    const { container } = await mount(<Desk viewerId="me" ownerId={null} now={BEFORE} />);
    await settle();
    await press(button(container, '익명 선물 달기'));
    await type(composer(container)!.querySelector('textarea')!, '안녕');
    await press(button(composer(container)!, '달기'));
    await settle();
    expect(composer(container)!.querySelector('[role=alert]')?.textContent).toContain('그 자리에는 벌써 선물이 달려 있어요.');
    expect(read).toHaveBeenCalledTimes(2);
    expect(composer(container)!.querySelector('textarea')!.value).toBe('안녕');
  });

  it('로그인하지 않은 손님도 선물을 달고, 자리가 없는 트리에는 달 수 없다', async () => {
    const read = vi.spyOn(christmasApi, 'read').mockResolvedValue(treeOf());
    const hang = vi.spyOn(christmasApi, 'hang').mockResolvedValue(treeOf({ gifts: [gift(0, { mine: true, message: '지나가다 들렀어요' })], left: 119 }));
    const guest = await mount(<Desk viewerId={null} ownerId={null} now={BEFORE} />);
    await settle();
    expect(guest.container.querySelector('a')).toBeNull();
    await press(button(guest.container, '익명 선물 달기'));
    await type(composer(guest.container)!.querySelector('textarea')!, '지나가다 들렀어요');
    await press(button(composer(guest.container)!, '달기'));
    await settle();
    expect(hang).toHaveBeenCalledWith('sol', null, { slot: 0, wrap: 'box', color: 'red', message: '지나가다 들렀어요' });
    expect(guest.container.querySelector('[aria-label="내가 단 선물"]')!.textContent).toContain('지나가다 들렀어요');
    // As many as they like: the button is still there.
    expect(button(guest.container, '익명 선물 달기')).toBeDefined();
    await guest.unmount();

    read.mockResolvedValue(treeOf({ gifts: [gift(0, { mine: true, message: '하나' })], left: 0 }));
    const full = await mount(<Desk viewerId="me" ownerId={null} now={BEFORE} />);
    await settle();
    expect(button(full.container, '익명 선물 달기')).toBeUndefined();
    expect(full.container.querySelector('output')!.dataset['pick']).toBe('off');
    expect(full.container.querySelectorAll('[aria-label="내가 단 선물"] li')).toHaveLength(1);
  });

  it('다시 읽은 트리가 그대로면 화면의 트리를 바꾸지 않는다', async () => {
    const read = vi.spyOn(christmasApi, 'read').mockImplementation(async () => treeOf({ gifts: [gift(3)], left: 119 }));
    const { container } = await mount(<Desk viewerId="me" ownerId={null} now={BEFORE} />);
    await settle();
    const reload = container.querySelector<HTMLElement>('[data-reload]')!;
    const before = reload.dataset['trees'];
    await press(reload);
    await settle();
    expect(read).toHaveBeenCalledTimes(2);
    expect(reload.dataset['trees']).toBe(before);
    // Another gift hung meanwhile: the tree is the new one.
    read.mockImplementation(async () => treeOf({ gifts: [gift(3), gift(9)], left: 118 }));
    await press(reload);
    await settle();
    expect(container.querySelector('.mg-xmas-count')?.textContent).toBe('선물 2');
    expect(Number(reload.dataset['trees'])).toBe(Number(before) + 1);
  });

  it('주인은 크리스마스 전에는 수만 보고, 크리스마스에 하나씩 또는 모두 연다', async () => {
    const sealed = treeOf({ gifts: [gift(0), gift(5, { wrap: 'sock', color: 'green' }), gift(90)], left: 0 });
    const read = vi.spyOn(christmasApi, 'read').mockResolvedValue(sealed);
    const early = await mount(<Desk viewerId="owner" ownerId="owner" now={BEFORE} />);
    await settle();
    expect(early.container.querySelector('.mg-xmas-count')?.textContent).toBe('선물 3 · 12월 25일에 열려요');
    expect(early.container.querySelector('[aria-label="받은 선물"]')).toBeNull();
    expect(button(early.container, '열기')).toBeUndefined();
    // The owner hangs nothing on their own tree.
    expect(button(early.container, '익명 선물 달기')).toBeUndefined();
    expect(early.container.querySelector('output')!.dataset['pick']).toBe('off');
    await early.unmount();

    read.mockResolvedValue({ ...sealed, phase: 'open' });
    const one = treeOf({ phase: 'open', left: 0, gifts: [gift(0, { opened: true, message: '올해도 고마웠어' }), gift(5, { wrap: 'sock', color: 'green' }), gift(90)] });
    const all = treeOf({ phase: 'open', left: 0, gifts: one.gifts.map((each) => ({ ...each, opened: true, message: each.message ?? '새해 복 많이 받아' })) });
    const open = vi.spyOn(christmasApi, 'open').mockImplementation(async (_, id) => (id ? one : all));
    const { container } = await mount(<Desk viewerId="owner" ownerId="owner" now={CHRISTMAS} />);
    await settle();
    expect(container.querySelector('.mg-xmas .mg-heading small')?.textContent).toBe('D-DAY');
    const list = container.querySelector('[aria-label="받은 선물"]')!;
    expect(list.querySelectorAll('li')).toHaveLength(3);
    expect(list.textContent).not.toContain('올해도 고마웠어');
    await press(button(list, '열기'));
    await settle();
    expect(open).toHaveBeenCalledWith('owner', 'gift-0');
    // The gift's words show in the card and over the canvas, and the light plays on the tree.
    expect(container.querySelector('[aria-label="받은 선물"]')!.textContent).toContain('올해도 고마웠어');
    expect(container.querySelector('.mg-xmas-letter p')?.textContent).toBe('올해도 고마웠어');
    expect(container.querySelector('output')!.dataset['lit']).toBe('gift-0');
    await press(container.querySelector('.mg-xmas-letter button'));
    expect(container.querySelector('.mg-xmas-letter')).toBeNull();

    await press(button(container, '모두 열기'));
    await settle();
    expect(open).toHaveBeenLastCalledWith('owner', undefined);
    expect(container.querySelector('[aria-label="받은 선물"]')!.textContent).toContain('새해 복 많이 받아');
    expect(button(container, '모두 열기')).toBeUndefined();
    expect(button(container, '열기')).toBeUndefined();
  });
});
