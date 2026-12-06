import './tarot.css';

import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react';
import { Navigate } from 'react-router-dom';

import { problemText } from '../api/client';
import { useAuth } from '../auth/AuthProvider';
import { can } from '../auth/can';
import { AdminTabs } from '../pages/AdminTabs';
import { Loading } from '../pages/Loading';
import { Modal } from '../shell/AccountDialogs';
import { PageShell } from '../shell/Shell';
import { Icon } from '../ui/icons';
import { tarotApi, type TarotCard, type TarotDeck } from './api';
import { CardFace } from './TarotCard';

/** How often the deck is read again while a card is being drawn. */
const POLL_MS = 3000;
/** The card every other is matched to (the server's ANCHOR). */
const ANCHOR = 'major-00';
/** The side of the character's picture as the server takes it (saju_made's PICTURE_EDGE). */
const CHARACTER_EDGE = 1024;
const stateOf = (card: TarotCard) => (card.art === 'pending' ? '그리는 중' : card.art === 'failed' ? `실패 (${card.failure ?? ''})` : card.imageUrl ? '' : '그림 없음');

/** A picture file fitted whole into a square of {@link CHARACTER_EDGE} on white, as a `data:` URL. */
async function squared(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  canvas.width = CHARACTER_EDGE;
  canvas.height = CHARACTER_EDGE;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('그림을 읽을 수 없어요.');
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, CHARACTER_EDGE, CHARACTER_EDGE);
  const scale = Math.min(CHARACTER_EDGE / bitmap.width, CHARACTER_EDGE / bitmap.height);
  const [width, height] = [bitmap.width * scale, bitmap.height * scale];
  context.drawImage(bitmap, (CHARACTER_EDGE - width) / 2, (CHARACTER_EDGE - height) / 2, width, height);
  bitmap.close();
  const webp = canvas.toDataURL('image/webp', 0.92);
  return webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/jpeg', 0.92);
}

/** Which cards a run draws. */
type Which = 'chosen' | 'missing' | 'all';

/**
 * The dialog cards are made from: the deck's character, put up by dropping a picture on it (or choosing a file), which
 * cards to draw, and the button that starts them. Nothing is drawn before it is pressed.
 */
function MakeCards({ deck, chosen, onDeck, onStart, onClose }: { deck: TarotDeck; chosen: ReadonlySet<string>; onDeck: (deck: TarotDeck) => void; onStart: (ids: string[]) => void; onClose: () => void }) {
  const [which, setWhich] = useState<Which>(chosen.size > 0 ? 'chosen' : 'missing');
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const picker = useRef<HTMLInputElement>(null);
  const take = async (file: File | undefined) => {
    if (!file || busy) return;
    if (!file.type.startsWith('image/')) {
      setProblem('그림 파일을 올려 주세요.');
      return;
    }
    setBusy(true);
    setProblem('');
    try {
      onDeck(await tarotApi.character(await squared(file)));
    } catch (error) {
      setProblem(problemText(error));
    } finally {
      setBusy(false);
    }
  };
  const drop = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    setOver(false);
    void take(event.dataTransfer.files[0]);
  };
  const missing = deck.cards.filter((card) => !card.imageUrl);
  const picked = which === 'chosen' ? deck.cards.filter((card) => chosen.has(card.id)) : which === 'missing' ? missing : deck.cards;
  // The first card sets the look of the rest: it goes first, and is drawn too when there is none yet.
  const anchor = deck.cards.find((card) => card.id === ANCHOR);
  const first = anchor && (picked.includes(anchor) || !anchor.imageUrl) ? [anchor] : [];
  const run = [...first, ...picked.filter((card) => card.id !== ANCHOR)];
  const options: { value: Which; label: string; count: number }[] = [
    { value: 'chosen', label: '고른 카드', count: chosen.size },
    { value: 'missing', label: '그림 없는 카드', count: missing.length },
    { value: 'all', label: '전체 다시', count: deck.cards.length },
  ];
  return (
    <Modal titleId="mg-tarot-make-title" busy={busy} onClose={onClose}>
      <h2 id="mg-tarot-make-title" className="mg-heading">
        카드 만들기
      </h2>
      <button
        type="button"
        className="mg-tarot-drop"
        data-over={over || undefined}
        aria-label="대표 캐릭터 그림 올리기"
        aria-busy={busy}
        onClick={() => picker.current?.click()}
        onDragOver={(event) => {
          event.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={drop}
      >
        {deck.characterUrl && <img src={deck.characterUrl} alt="대표 캐릭터" width={120} height={120} />}
        <span>{busy ? '올리는 중…' : deck.characterUrl ? '다른 그림을 끌어다 놓으면 바뀌어요' : '대표 캐릭터 그림을 여기에 끌어다 놓으세요'}</span>
      </button>
      <input
        ref={picker}
        type="file"
        hidden
        accept="image/png,image/jpeg,image/webp"
        aria-label="대표 캐릭터 그림 파일"
        onChange={(event) => {
          void take(event.currentTarget.files?.[0]);
          event.currentTarget.value = '';
        }}
      />
      <div className="mg-tabs" role="radiogroup" aria-label="만들 카드">
        {options.map((option) => (
          <button key={option.value} type="button" role="radio" aria-checked={which === option.value} disabled={option.count === 0} onClick={() => setWhich(option.value)}>
            {option.label} {option.count}
          </button>
        ))}
      </div>
      <p role="status">
        유료 이미지 생성 <b>{run.length}</b>번
        {first.length > 0 && run.length > 1 && ' · 기준 카드 바보부터'}
      </p>
      {problem && (
        <p className="mg-error" role="alert">
          {problem}
        </p>
      )}
      <div className="mg-row-end">
        <button className="mg-btn" type="button" onClick={onClose}>
          취소
        </button>
        <button className="mg-btn is-primary" type="button" disabled={busy || !deck.characterUrl || run.length === 0} onClick={() => onStart(run.map((card) => card.id))}>
          만들기
        </button>
      </div>
    </Modal>
  );
}

/**
 * `/admin/tarot`, for an administrator: every card of the deck with its picture. Cards are pressed to choose them, and
 * `카드 만들기` opens the dialog that takes the deck's character and has the chosen cards, the ones without a picture, or
 * all of them drawn by a paid image model, one after another. The first card (바보) sets the deck's look and every
 * other is drawn to match it. The run goes on while this page stays open, and `멈추기` ends it after the card under way.
 */
export default function TarotArtPage() {
  const { status, user } = useAuth();
  const [deck, setDeck] = useState<TarotDeck | null>(null);
  const [problem, setProblem] = useState('');
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [making, setMaking] = useState(false);
  /** The card just sent, until the deck says it is being drawn. */
  const [sending, setSending] = useState<string | null>(null);
  /** The cards still to be drawn one after another; null when no run is under way. */
  const [queue, setQueue] = useState<string[] | null>(null);
  const alive = useRef(true);
  useEffect(() => () => void (alive.current = false), []);
  const allowed = can(user, 'admin');

  const reload = useCallback(
    () =>
      tarotApi.deck().then(
        (next) => void (alive.current && setDeck(next)),
        (error: unknown) => void (alive.current && setProblem(problemText(error))),
      ),
    [],
  );
  useEffect(() => {
    if (allowed) void reload();
  }, [allowed, reload]);
  const drawing = deck?.cards.some((card) => card.art === 'pending') ?? false;
  useEffect(() => {
    if (!drawing) return undefined;
    const timer = setInterval(() => void reload(), POLL_MS);
    return () => clearInterval(timer);
  }, [drawing, reload]);

  // A run: the next card is sent once none is being sent or drawn; a card that could not be sent ends it.
  useEffect(() => {
    if (!queue || !deck || sending || drawing) return;
    const [next, ...rest] = queue;
    const card = next ? deck.cards.find((one) => one.id === next) : null;
    if (!card) {
      setQueue(null);
      return;
    }
    setQueue(rest);
    setSending(card.id);
    tarotApi
      .draw(card.id)
      .then(
        () => true,
        (error: unknown) => {
          if (alive.current) setProblem(`${card.name}: ${problemText(error)}`);
          return false;
        },
      )
      .then(async (sent) => {
        await reload();
        if (!alive.current) return;
        setSending(null);
        if (!sent) setQueue(null);
      });
  }, [queue, deck, sending, drawing, reload]);

  if (status === 'loading') return <Loading />;
  if (!allowed) return <Navigate to="/" replace />;
  const cards = deck?.cards ?? [];
  const drawn = cards.filter((card) => card.imageUrl).length;
  const busy = sending !== null || drawing || queue !== null;
  const toggle = (id: string) => {
    const next = new Set(chosen);
    if (!next.delete(id)) next.add(id);
    setChosen(next);
  };
  return (
    <PageShell title="운영" wide>
      <section className="mg-glass mg-panel mg-admin mg-tarot">
        <div className="mg-panel-head">
          <h1 className="mg-title">운영</h1>
          <AdminTabs />
        </div>
        <div className="mg-tarot-art-head">
          <p>
            타로 카드 {drawn}/{cards.length || 78}
            {queue && ` · 남은 ${queue.length + (sending || drawing ? 1 : 0)}장`}
            {!queue && chosen.size > 0 && ` · 고른 ${chosen.size}장`}
          </p>
          {chosen.size > 0 && !busy && (
            <button type="button" className="mg-btn is-small is-quiet" onClick={() => setChosen(new Set())}>
              고르기 취소
            </button>
          )}
          {queue ? (
            <button type="button" className="mg-btn is-small" onClick={() => setQueue(null)}>
              멈추기
            </button>
          ) : (
            <button type="button" className="mg-btn is-small is-primary" aria-haspopup="dialog" disabled={busy || !deck} onClick={() => setMaking(true)}>
              카드 만들기 <span className="mg-badge is-paid">유료</span>
            </button>
          )}
          <button type="button" className="mg-btn is-small" onClick={() => void reload()}>
            <Icon name="rotate" /> 새로고침
          </button>
        </div>
        {problem && (
          <p className="mg-error" role="alert">
            {problem}
          </p>
        )}
        <ul className="mg-tarot-art-list">
          {cards.map((card) => (
            <li key={card.id}>
              <button type="button" className="mg-tarot-pick" aria-pressed={chosen.has(card.id)} aria-label={`${card.name} 고르기`} disabled={busy} onClick={() => toggle(card.id)}>
                <CardFace card={card} />
              </button>
              <small data-state={card.art ?? undefined}>{[card.id === ANCHOR ? '기준 카드' : '', sending === card.id ? '보내는 중' : stateOf(card)].filter(Boolean).join(' · ')}</small>
            </li>
          ))}
        </ul>
      </section>
      {making && deck && (
        <MakeCards
          deck={deck}
          chosen={chosen}
          onDeck={setDeck}
          onClose={() => setMaking(false)}
          onStart={(ids) => {
            setMaking(false);
            setProblem('');
            setChosen(new Set());
            setQueue(ids);
          }}
        />
      )}
    </PageShell>
  );
}
