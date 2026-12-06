import './tarot.css';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Navigate } from 'react-router-dom';

import { problemText } from '../api/client';
import { useAuth } from '../auth/AuthProvider';
import { can } from '../auth/can';
import { AdminTabs } from '../pages/AdminTabs';
import { Loading } from '../pages/Loading';
import { PageShell } from '../shell/Shell';
import { Icon } from '../ui/icons';
import { tarotApi, type TarotCard } from './api';
import { dogPortrait } from './dogPortrait';
import { CardFace } from './TarotCard';

/** How often the deck is read again while a card is being drawn. */
const POLL_MS = 3000;
/** The card every other is matched to (the server's ANCHOR). */
const ANCHOR = 'major-00';
const stateOf = (card: TarotCard) => (card.art === 'pending' ? '그리는 중' : card.art === 'failed' ? `실패 (${card.failure ?? ''})` : card.imageUrl ? '' : '그림 없음');

/**
 * `/admin/tarot`, for an administrator: every card of the deck with its picture, and the button that has one drawn. A
 * card's picture is drawn by a paid image model from the portrait of its guardian dog, which this page renders from the
 * dog's model. The first card (바보) sets the deck's look and every other is drawn to match it, so the others wait for
 * it; `없는 카드 모두 만들기` has the cards without a picture drawn one after another, the first one first.
 */
export default function TarotArtPage() {
  const { status, user } = useAuth();
  const [deck, setDeck] = useState<TarotCard[] | null>(null);
  const [problem, setProblem] = useState('');
  /** The card whose portrait is being rendered and sent. */
  const [sending, setSending] = useState<string | null>(null);
  /** The cards still to be drawn one after another; null when no run is under way. */
  const [queue, setQueue] = useState<string[] | null>(null);
  const [portrait, setPortrait] = useState<{ dog: string; url: string } | null>(null);
  const alive = useRef(true);
  useEffect(() => () => void (alive.current = false), []);
  const allowed = can(user, 'admin');

  const reload = useCallback(() => {
    tarotApi.deck().then(
      (cards) => alive.current && setDeck(cards),
      (error: unknown) => alive.current && setProblem(problemText(error)),
    );
  }, []);
  useEffect(() => {
    if (allowed) reload();
  }, [allowed, reload]);
  const drawing = deck?.some((card) => card.art === 'pending') ?? false;
  useEffect(() => {
    if (!drawing) return undefined;
    const timer = setInterval(reload, POLL_MS);
    return () => clearInterval(timer);
  }, [drawing, reload]);

  const draw = useCallback(
    async (card: TarotCard) => {
      setSending(card.id);
      setProblem('');
      try {
        const url = await dogPortrait(card.dog);
        if (alive.current) setPortrait({ dog: card.dog, url });
        await tarotApi.draw(card.id, url);
        return true;
      } catch (error) {
        if (alive.current) setProblem(`${card.name}: ${problemText(error)}`);
        return false;
      } finally {
        if (alive.current) setSending(null);
        reload();
      }
    },
    [reload],
  );
  // A run: the next card is sent once none is being sent or drawn; a card that could not be sent ends it.
  useEffect(() => {
    if (!queue || !deck || sending || drawing) return;
    const [next, ...rest] = queue;
    const card = next ? deck.find((one) => one.id === next) : null;
    if (!card) {
      setQueue(null);
      return;
    }
    setQueue(rest);
    void draw(card).then((sent) => {
      if (!sent && alive.current) setQueue(null);
    });
  }, [queue, deck, sending, drawing, draw]);

  if (status === 'loading') return <Loading />;
  if (!allowed) return <Navigate to="/" replace />;
  const missing = deck?.filter((card) => !card.imageUrl && card.art !== 'pending') ?? [];
  const busy = sending !== null || drawing;
  const styled = deck?.some((card) => card.id === ANCHOR && card.imageUrl) ?? false;
  const drawAll = () => {
    if (!window.confirm(`그림 없는 카드 ${missing.length}장을 유료 이미지 생성으로 만들어요. 계속할까요?`)) return;
    setQueue(missing.map((card) => card.id));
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
            타로 카드 {deck ? deck.length - missing.length : 0}/{deck?.length ?? 78}
            {queue && ` · 남은 ${queue.length + (busy ? 1 : 0)}장`}
          </p>
          {queue ? (
            <button type="button" className="mg-btn is-small" onClick={() => setQueue(null)}>
              멈추기
            </button>
          ) : (
            <button type="button" className="mg-btn is-small is-primary" disabled={busy || missing.length === 0} onClick={drawAll}>
              없는 카드 모두 만들기 <span className="mg-badge is-paid">유료</span>
            </button>
          )}
          <button type="button" className="mg-btn is-small" onClick={reload}>
            <Icon name="rotate" /> 새로고침
          </button>
        </div>
        {problem && (
          <p className="mg-error" role="alert">
            {problem}
          </p>
        )}
        {portrait && <img className="mg-tarot-portrait" src={portrait.url} alt={`${portrait.dog}번 수호 강아지`} width={160} height={160} />}
        <ul className="mg-tarot-art-list">
          {deck?.map((card) => (
            <li key={card.id}>
              <CardFace card={card} />
              <small data-state={card.art ?? undefined}>
                {card.id === ANCHOR && '기준 카드 · '}
                {card.dog}번 강아지{stateOf(card) && ` · ${stateOf(card)}`}
              </small>
              <button type="button" className="mg-btn is-small" disabled={busy || queue !== null || (card.id !== ANCHOR && !styled)} onClick={() => void draw(card)}>
                {sending === card.id ? '보내는 중…' : card.imageUrl ? '다시 만들기' : '그림 만들기'} <span className="mg-badge is-paid">유료</span>
              </button>
            </li>
          ))}
        </ul>
      </section>
    </PageShell>
  );
}
