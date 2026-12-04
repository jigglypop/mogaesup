import './christmas.css';

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';

import { Link } from 'react-router-dom';

import { ApiRequestError, problemText } from '../../api/client';
import { Icon } from '../../ui/icons';
import { christmasApi, COLOR_NAMES, COLOR_PAINT, COLORS, firstFreeSlot, MESSAGE_MAX, treeDay, WRAP_NAMES, WRAPS, type ChristmasTree, type GiftColor, type GiftDraft, type GiftWrap, type TreeGift, type useChristmasTree } from '../christmas';

// The tree's side of the page: what the one looking can do with it (wrap a gift and hang it, take their own down, or,
// as its owner at Christmas, open what was hung), kept in one place for the card in the panel and the tree on the 섬.

/** How long the light of a gift being opened plays on the tree (see ChristmasTree's burst). */
const OPENING_MS = 1500;

type DeskOptions = {
  username: string;
  /** The one looking, when signed in; and the owner's id when they are the owner. */
  viewerId: string | null;
  ownerId: string | null;
  christmas: ReturnType<typeof useChristmasTree>;
  /** Turns the camera to the tree. */
  onAim?: (() => void) | undefined;
};

/**
 * What the one looking is doing at the tree: the gift they are wrapping and where it would hang, the gift whose words
 * are being read, and the work under way. The card shows it and the tree on the 섬 follows it.
 */
export function useTreeDesk({ username, viewerId, ownerId, christmas, onAim }: DeskOptions) {
  const tree = christmas.value;
  const own = !!ownerId;
  const canHang = !!tree && !!viewerId && !own && tree.left > 0;
  const [wrap, setWrap] = useState<GiftWrap>('box');
  const [color, setColor] = useState<GiftColor>('red');
  const [chosen, setChosen] = useState<number | null>(null);
  const [message, setMessage] = useState('');
  const [writing, setWriting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [opening, setOpening] = useState<string | null>(null);
  const [reading, setReading] = useState<string | null>(null);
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
    setMessage('');
    setChosen(null);
    setProblem('');
    setOpening(null);
    setReading(null);
  }
  const taken = useMemo(() => new Set(tree?.gifts.map((gift) => gift.slot)), [tree]);
  const slot = tree ? (chosen !== null && !taken.has(chosen) && chosen < tree.slots ? chosen : firstFreeSlot(taken, tree.slots)) : null;
  const draft = useMemo<GiftDraft | null>(() => (writing && canHang ? { wrap, color, slot } : null), [writing, canHang, wrap, color, slot]);

  /** Runs one change of the tree at a time and shows what came of it. */
  const change = useCallback(
    async (work: () => Promise<ChristmasTree | null>): Promise<boolean> => {
      if (lock.current) return false;
      lock.current = true;
      setBusy(true);
      setProblem('');
      try {
        christmas.replace(await work());
        return true;
      } catch (error) {
        if (alive.current) setProblem(problemText(error));
        // The tree has changed under the page (a place taken, the hours over): what is there now is read again.
        if (error instanceof ApiRequestError && error.status === 409) christmas.reload();
        return false;
      } finally {
        lock.current = false;
        if (alive.current) setBusy(false);
      }
    },
    [christmas],
  );

  const hang = useCallback(async () => {
    const words = message.trim();
    if (!viewerId || slot === null || !words) return;
    if (await change(() => christmasApi.hang(username, viewerId, { slot, wrap, color, message: words }))) {
      if (!alive.current) return;
      setWriting(false);
      setMessage('');
      setChosen(null);
    } else if (alive.current) {
      setChosen(null);
    }
  }, [change, username, viewerId, slot, wrap, color, message]);

  const takeDown = useCallback((id: string) => void change(() => christmasApi.takeDown(username, id)), [change, username]);

  const open = useCallback(
    async (id?: string) => {
      if (!ownerId) return;
      if (id) setOpening(id);
      const done = await change(() => christmasApi.open(ownerId, id));
      if (!alive.current) return;
      if (done && id) setReading(id);
      if (id) setTimeout(() => alive.current && setOpening((was) => (was === id ? null : was)), OPENING_MS);
    },
    [change, ownerId],
  );

  /** A press on a gift on the tree: the owner opens it at Christmas, or reads it again; a giver reads their own. */
  const pressGift = useCallback(
    (gift: TreeGift) => {
      if (own && tree?.phase === 'open' && !gift.opened) void open(gift.id);
      else if (gift.message !== null) setReading(gift.id);
    },
    [own, tree, open],
  );
  const write = useCallback(
    (on: boolean) => {
      setWriting(on);
      if (on) onAim?.();
    },
    [onAim],
  );
  const letter = (reading && tree?.gifts.find((gift) => gift.id === reading && gift.message !== null)) || null;
  return {
    tree,
    own,
    signedIn: !!viewerId,
    canHang,
    wrap,
    setWrap,
    color,
    setColor,
    slot,
    /** Chooses where the gift being wrapped hangs: told by a press on the tree. */
    pickSlot: draft ? setChosen : undefined,
    message,
    setMessage,
    writing,
    write,
    draft,
    busy,
    problem: problem || christmas.problem,
    retry: christmas.reload,
    hang,
    takeDown,
    open,
    opening,
    pressGift: tree && (own || tree.gifts.some((gift) => gift.mine)) ? pressGift : undefined,
    letter,
    closeLetter: useCallback(() => setReading(null), []),
    aim: onAim,
  };
}

export type TreeDesk = ReturnType<typeof useTreeDesk>;

const giftName = (gift: Pick<TreeGift, 'wrap' | 'color'>) => `${COLOR_NAMES[gift.color]} ${WRAP_NAMES[gift.wrap]}`;

/** A small picture of a wrapping in its colours, beside its name. */
function Swatch({ color }: { color: GiftColor }) {
  return <i className="mg-xmas-swatch" style={{ background: COLOR_PAINT[color].paper, borderColor: COLOR_PAINT[color].ribbon }} aria-hidden="true" />;
}

/** The tree's card in the 섬's panel. */
export function ChristmasCard({ desk, id, now = Date.now() }: { desk: TreeDesk; id?: string; now?: number }) {
  const { tree } = desk;
  const form = useId();
  if (!tree) return null;
  const day = treeDay(tree, now);
  const hangable = now < Date.parse(tree.hangUntil);
  const mine = tree.gifts.filter((gift) => gift.mine);
  const sealed = tree.gifts.filter((gift) => !gift.opened);
  const words = desk.message.trim();
  return (
    <section className="mg-saju-card mg-xmas" id={id} aria-label="크리스마스 트리">
      <h2 className="mg-heading">
        크리스마스 트리 <small>{day || tree.season}</small>
      </h2>
      <p className="mg-xmas-count">
        선물 <b>{tree.gifts.length}</b>
        {desk.own && tree.phase === 'hanging' && <span> · 12월 25일에 열려요</span>}
      </p>
      {desk.problem && (
        <p className="mg-error" role="alert">
          {desk.problem}{' '}
          <button type="button" className="mg-btn is-small" disabled={desk.busy} onClick={desk.retry}>
            다시 확인
          </button>
        </p>
      )}

      {!desk.signedIn && hangable && (
        <Link className="mg-btn is-small" to="/">
          로그인하고 선물 달기
        </Link>
      )}
      {desk.canHang && !desk.writing && (
        <button type="button" className="mg-btn is-small" aria-expanded="false" aria-controls={form} onClick={() => desk.write(true)}>
          <Icon name="plus" /> 선물 달기 <small>{tree.left}개 남음</small>
        </button>
      )}
      {desk.canHang && desk.writing && (
        <form
          id={form}
          className="mg-xmas-form"
          onSubmit={(event) => {
            event.preventDefault();
            void desk.hang();
          }}
        >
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
            className="mg-field"
            aria-label="선물에 적을 말"
            placeholder="선물에 적을 말"
            rows={3}
            maxLength={MESSAGE_MAX}
            disabled={desk.busy}
            value={desk.message}
            onChange={(event) => desk.setMessage(event.target.value)}
          />
          <div className="mg-xmas-row">
            <small>
              {desk.slot === null ? '자리 없음' : `자리 ${desk.slot + 1}`} · {desk.message.length}/{MESSAGE_MAX}
            </small>
            {desk.aim && (
              <button type="button" className="mg-btn is-small" onClick={desk.aim}>
                트리 보기
              </button>
            )}
          </div>
          <div className="mg-xmas-row">
            <button className="mg-btn is-small" disabled={desk.busy || !words || desk.slot === null}>
              달기
            </button>
            <button type="button" className="mg-btn is-small" disabled={desk.busy} onClick={() => desk.write(false)}>
              취소
            </button>
          </div>
        </form>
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
