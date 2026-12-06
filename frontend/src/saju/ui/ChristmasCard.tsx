import './christmas.css';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { ApiRequestError, problemText } from '../../api/client';
import { Icon } from '../../ui/icons';
import { christmasApi, COLOR_NAMES, COLOR_PAINT, COLORS, firstFreeSlot, MESSAGE_MAX, treeDay, WRAP_NAMES, WRAPS, type ChristmasTree, type GiftColor, type GiftDraft, type GiftWrap, type TreeGift, type useChristmasTree } from '../christmas';

// The tree's side of the page: what the one looking can do with it (wrap a gift and hang it, signed in or not, take
// their own down, or, as its owner at Christmas, open what was hung), kept in one place for the card in the panel, the
// composer over the picture and the tree on the 섬.

/** How long the light of a gift just hung or being opened plays on the tree (see ChristmasTree's burst). */
const LIT_MS = 1600;

type DeskOptions = {
  username: string;
  /** The one looking, when signed in; and the owner's id when they are the owner. */
  viewerId: string | null;
  ownerId: string | null;
  christmas: ReturnType<typeof useChristmasTree>;
  /** A gift begins to be wrapped: the page turns the camera to the tree and makes room for the composer. */
  onCompose?: (() => void) | undefined;
  /** The owner begins to move the tree: the page makes room to press a spot on the 섬. */
  onMove?: (() => void) | undefined;
  /** Whether the tree can stand at a spot on the 섬 (the island's own layout says: see estateHome's treeStands). */
  fits?: ((at: readonly [number, number]) => boolean) | undefined;
};

/**
 * What the one looking is doing at the tree: the gift they are wrapping and where it would hang, the gift whose words
 * are being read, and the work under way. The card and the composer show it and the tree on the 섬 follows it.
 */
export function useTreeDesk({ username, viewerId, ownerId, christmas, onCompose, onMove, fits }: DeskOptions) {
  const tree = christmas.value;
  const own = !!ownerId;
  const canHang = !!tree && !own && tree.left > 0;
  const [wrap, setWrap] = useState<GiftWrap>('box');
  const [color, setColor] = useState<GiftColor>('red');
  const [chosen, setChosen] = useState<number | null>(null);
  const [writing, setWriting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [lit, setLit] = useState<string | null>(null);
  const [reading, setReading] = useState<string | null>(null);
  const [moving, setMoving] = useState(false);
  const lock = useRef(false);
  const alive = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  // Another 섬, or another account: nothing of the last one's desk is kept.
  const key = `${username}\n${viewerId ?? ''}`;
  const [of, setOf] = useState(key);
  if (of !== key) {
    setOf(key);
    setWriting(false);
    setChosen(null);
    setProblem('');
    setLit(null);
    setReading(null);
    setMoving(false);
  }
  const taken = useMemo(() => new Set(tree?.gifts.map((gift) => gift.slot)), [tree]);
  const slot = tree ? (chosen !== null && !taken.has(chosen) && chosen < tree.slots ? chosen : firstFreeSlot(taken, tree.slots)) : null;
  const composing = writing && canHang;
  const draft = useMemo<GiftDraft | null>(() => (composing ? { wrap, color, slot } : null), [composing, wrap, color, slot]);

  /** Runs one change of the tree at a time and shows what came of it: the tree as it is after, or null when it failed. */
  const change = useCallback(
    async (work: () => Promise<ChristmasTree | null>): Promise<{ tree: ChristmasTree | null } | null> => {
      if (lock.current) return null;
      lock.current = true;
      setBusy(true);
      setProblem('');
      try {
        const next = await work();
        christmas.replace(next);
        return { tree: next };
      } catch (error) {
        if (alive.current) setProblem(problemText(error));
        // The tree has changed under the page (a place taken, the hours over): what is there now is read again.
        if (error instanceof ApiRequestError && error.status === 409) christmas.reload();
        return null;
      } finally {
        lock.current = false;
        if (alive.current) setBusy(false);
      }
    },
    [christmas],
  );

  /** A light plays for a moment on the gift `id`. */
  const light = useCallback((id: string) => {
    setLit(id);
    setTimeout(() => alive.current && setLit((was) => (was === id ? null : was)), LIT_MS);
  }, []);

  /** Hangs the gift being wrapped with `message` on it. The composer keeps the words itself: typing them draws nothing else again. */
  const hang = useCallback(
    async (message: string) => {
      const words = message.trim();
      if (slot === null || !words) return;
      const done = await change(() => christmasApi.hang(username, viewerId, { slot, wrap, color, message: words }));
      if (!alive.current) return;
      setChosen(null);
      if (!done) return;
      setWriting(false);
      const hung = done.tree?.gifts.find((gift) => gift.slot === slot && gift.mine);
      if (hung) light(hung.id);
    },
    [change, light, username, viewerId, slot, wrap, color],
  );

  const takeDown = useCallback((id: string) => void change(() => christmasApi.takeDown(username, id)), [change, username]);

  const open = useCallback(
    async (id?: string) => {
      if (!ownerId) return;
      if (id) light(id);
      const done = await change(() => christmasApi.open(ownerId, id));
      if (alive.current && done && id) setReading(id);
    },
    [change, light, ownerId],
  );

  /** Begins a gift (at `at`, a place on the tree, when one was pressed), or moves the one being wrapped there. */
  const compose = useCallback(
    (at?: number) => {
      if (at !== undefined) setChosen(at);
      if (writing) return;
      setWriting(true);
      setProblem('');
      onCompose?.();
    },
    [writing, onCompose],
  );
  const cancel = useCallback(() => setWriting(false), []);

  /** The owner begins to move the tree: the next press on the 섬 says where to (see `moveTo`). */
  const beginMove = useCallback(() => {
    setMoving(true);
    setProblem('');
    onMove?.();
  }, [onMove]);
  const cancelMove = useCallback(() => setMoving(false), []);
  /** Stands the tree at `at`, or back on its lawn with null. A spot it cannot stand on is said so, and the move goes on. */
  const moveTo = useCallback(
    async (at: readonly [number, number] | null) => {
      if (!ownerId) return;
      if (at && fits && !fits(at)) {
        setProblem('거기에는 트리를 세울 수 없어요. 집과 물가, 길에서 떨어진 땅을 눌러 주세요.');
        return;
      }
      const done = await change(() => christmasApi.place(ownerId, at ? [Math.round(at[0] * 100) / 100, Math.round(at[1] * 100) / 100] : null));
      if (alive.current && done) setMoving(false);
    },
    [change, ownerId, fits],
  );

  /**
   * A press on a gift on the tree: the owner opens it at Christmas, or reads it again; a giver reads their own.
   * Says whether the press was the gift's (another's sealed gift is nothing to press).
   */
  const pressGift = useCallback(
    (gift: TreeGift): boolean => {
      if (own && tree?.phase === 'open' && !gift.opened) void open(gift.id);
      else if (gift.message !== null) setReading(gift.id);
      else return false;
      return true;
    },
    [own, tree, open],
  );
  const letter = (reading && tree?.gifts.find((gift) => gift.id === reading && gift.message !== null)) || null;
  return {
    tree,
    own,
    canHang,
    wrap,
    setWrap,
    color,
    setColor,
    slot,
    /** A press on the tree where no gift of the viewer's hangs: a gift begins there, or the one being wrapped moves there. */
    pickSlot: canHang ? compose : undefined,
    /** A gift is being wrapped: the composer is open. */
    composing,
    compose,
    cancel,
    draft,
    busy,
    problem: problem || christmas.problem,
    retry: christmas.reload,
    hang,
    takeDown,
    open,
    lit,
    pressGift: tree && (own || tree.gifts.some((gift) => gift.mine)) ? pressGift : undefined,
    letter,
    closeLetter: useCallback(() => setReading(null), []),
    /** The owner is moving the tree: a press on the 섬 stands it there. */
    moving: moving && own && !!tree,
    beginMove,
    cancelMove,
    moveTo,
  };
}

export type TreeDesk = ReturnType<typeof useTreeDesk>;

const giftName = (gift: Pick<TreeGift, 'wrap' | 'color'>) => `${COLOR_NAMES[gift.color]} ${WRAP_NAMES[gift.wrap]}`;

/** A small picture of a wrapping in its colours, beside its name. */
function Swatch({ color }: { color: GiftColor }) {
  return <i className="mg-xmas-swatch" style={{ background: COLOR_PAINT[color].paper, borderColor: COLOR_PAINT[color].ribbon }} aria-hidden="true" />;
}

/** The tree's card in the 섬's panel: how many gifts hang, the viewer's own, and at Christmas the owner's to open. */
export function ChristmasCard({ desk, id, now = Date.now() }: { desk: TreeDesk; id?: string; now?: number }) {
  const { tree } = desk;
  if (!tree) return null;
  const day = treeDay(tree, now);
  const mine = tree.gifts.filter((gift) => gift.mine);
  const sealed = tree.gifts.filter((gift) => !gift.opened);
  return (
    <section className="mg-saju-card mg-xmas" id={id} aria-label="크리스마스 트리">
      <h2 className="mg-heading">
        크리스마스 트리 <small>{day || tree.season}</small>
      </h2>
      <p className="mg-xmas-count">
        선물 <b>{tree.gifts.length}</b>
        {desk.own && tree.phase === 'hanging' && <span> · 12월 25일에 열려요</span>}
      </p>
      {desk.own && (
        <div className="mg-xmas-move">
          {desk.moving ? (
            <>
              <span role="status">섬에서 트리를 세울 곳을 눌러 주세요</span>
              <button type="button" className="mg-btn is-small" onClick={desk.cancelMove}>
                취소
              </button>
            </>
          ) : (
            <>
              <button type="button" className="mg-btn is-small" disabled={desk.busy} onClick={desk.beginMove}>
                <Icon name="place" /> 트리 옮기기
              </button>
              {tree.at && (
                <button type="button" className="mg-btn is-small is-quiet" disabled={desk.busy} onClick={() => void desk.moveTo(null)}>
                  제자리로
                </button>
              )}
            </>
          )}
        </div>
      )}
      {desk.problem && !desk.composing && (
        <p className="mg-error" role="alert">
          {desk.problem}{' '}
          <button type="button" className="mg-btn is-small" disabled={desk.busy} onClick={desk.retry}>
            다시 확인
          </button>
        </p>
      )}

      {desk.canHang && (
        <button type="button" className="mg-btn is-primary" disabled={desk.composing} onClick={() => desk.compose()}>
          <Icon name="gift" /> 익명 선물 달기
        </button>
      )}

      {!desk.own && mine.length > 0 && (
        <ul className="mg-xmas-gifts" aria-label="내가 단 선물">
          {mine.map((gift) => (
            <li key={gift.id}>
              <Swatch color={gift.color} />
              <div>
                <b>{giftName(gift)}</b>
                <p>{gift.message}</p>
              </div>
              {!gift.opened && (
                <button type="button" className="mg-btn is-small" disabled={desk.busy} onClick={() => desk.takeDown(gift.id)}>
                  떼기
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {desk.own && tree.phase === 'open' && (
        <>
          {sealed.length > 1 && (
            <button type="button" className="mg-btn is-small" disabled={desk.busy} onClick={() => void desk.open()}>
              모두 열기 <small>{sealed.length}</small>
            </button>
          )}
          {tree.gifts.length > 0 && (
            <ul className="mg-xmas-gifts" aria-label="받은 선물">
              {tree.gifts.map((gift) => (
                <li key={gift.id} data-opened={gift.opened || undefined}>
                  <Swatch color={gift.color} />
                  <div>
                    <b>{giftName(gift)}</b>
                    {gift.opened && <p>{gift.message}</p>}
                  </div>
                  {gift.opened ? (
                    <button type="button" className="mg-icon-btn is-quiet" aria-label={`${giftName(gift)} 치우기`} disabled={desk.busy} onClick={() => desk.takeDown(gift.id)}>
                      <Icon name="close" />
                    </button>
                  ) : (
                    <button type="button" className="mg-btn is-small" disabled={desk.busy} onClick={() => void desk.open(gift.id)}>
                      열기
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

/**
 * The gift being wrapped, over the picture beside the tree: its wrapping, its colour and its words, and the button
 * that hangs it. It opens from the dock, the card or a press on the tree, and a press on the tree moves the gift.
 */
export function ChristmasComposer({ desk }: { desk: TreeDesk }) {
  const { composing, cancel } = desk;
  const [message, setMessage] = useState('');
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!composing) return undefined;
    field.current?.focus({ preventScroll: true });
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') cancel();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [composing, cancel]);
  // A gift hung or put away: the next one begins with nothing written.
  const [was, setWas] = useState(composing);
  if (was !== composing) {
    setWas(composing);
    if (!composing) setMessage('');
  }
  if (!composing) return null;
  const words = message.trim();
  return (
    <form
      className="mg-xmas-compose mg-glass"
      aria-label="익명 선물 달기"
      onSubmit={(event) => {
        event.preventDefault();
        void desk.hang(message);
      }}
    >
      <header>
        <h3>익명 선물</h3>
        <button type="button" className="mg-icon-btn is-quiet" aria-label="닫기" disabled={desk.busy} onClick={cancel}>
          <Icon name="close" />
        </button>
      </header>
      <div className="mg-xmas-picks" role="radiogroup" aria-label="포장">
        {WRAPS.map((wrap) => (
          <button key={wrap} type="button" role="radio" aria-checked={desk.wrap === wrap} className="mg-chip" onClick={() => desk.setWrap(wrap)}>
            {WRAP_NAMES[wrap]}
          </button>
        ))}
      </div>
      <div className="mg-xmas-picks" role="radiogroup" aria-label="색">
        {COLORS.map((color) => (
          <button key={color} type="button" role="radio" aria-checked={desk.color === color} aria-label={COLOR_NAMES[color]} className="mg-xmas-color" onClick={() => desk.setColor(color)}>
            <Swatch color={color} />
          </button>
        ))}
      </div>
      <textarea
        ref={field}
        className="mg-field"
        aria-label="선물에 적을 말"
        placeholder="선물에 적을 말"
        rows={3}
        maxLength={MESSAGE_MAX}
        disabled={desk.busy}
        value={message}
        onChange={(event) => setMessage(event.target.value)}
      />
      {desk.problem && (
        <p className="mg-error" role="alert">
          {desk.problem}
        </p>
      )}
      <div className="mg-xmas-row">
        <small>
          {message.length}/{MESSAGE_MAX}
        </small>
        <button className="mg-btn is-primary" disabled={desk.busy || !words || desk.slot === null}>
          달기
        </button>
      </div>
    </form>
  );
}

/** A gift's words over the canvas, for as long as they are being read. */
export function ChristmasLetter({ desk }: { desk: TreeDesk }) {
  const { letter, closeLetter } = desk;
  useEffect(() => {
    if (!letter) return undefined;
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeLetter();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [letter, closeLetter]);
  if (!letter) return null;
  return (
    <aside className="mg-xmas-letter mg-glass" role="status" aria-label="선물에 적힌 말">
      <h3>
        <Swatch color={letter.color} /> {giftName(letter)}
      </h3>
      <p>{letter.message}</p>
      <button type="button" className="mg-icon-btn is-quiet" aria-label="닫기" onClick={closeLetter}>
        <Icon name="close" />
      </button>
    </aside>
  );
}
