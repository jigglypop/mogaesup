import './tarot.css';

import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';

import { problemText } from '../api/client';
import { useAuth } from '../auth/AuthProvider';
import { useSignInPath } from '../auth/signIn';
import { PageShell } from '../shell/Shell';
import { Icon } from '../ui/icons';
import { POSITIONS, shuffled, tarotApi, type Drawn, type Spread, type TarotCard, type TarotReading } from './api';
import { CardBack, CardFace } from './TarotCard';

const QUESTION_MAX = 200;
/** How often a reading being written is asked after. */
const POLL_MS = 1500;
const SPREADS: { value: Spread; label: string }[] = [
  { value: 'one', label: '한 장' },
  { value: 'three', label: '세 장' },
];
const FAILURES: Record<string, string> = {
  timeout: '해설이 제때 오지 않았어요.',
  refused: '이 질문은 해설할 수 없어요.',
  provider_busy: '지금은 해설이 밀려 있어요.',
};

/**
 * `/tarot`: a question, a spread, and the deck shuffled face down to draw from. The cards drawn are turned over in
 * their places, and a member is given a reading of them (see the server's tarot.rs).
 */
export default function TarotPage() {
  const { user } = useAuth();
  const signIn = useSignInPath();
  const [deck, setDeck] = useState<TarotCard[] | null>(null);
  const [problem, setProblem] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setProblem('');
    tarotApi.deck(controller.signal).then((answer) => setDeck(answer.cards), (error: unknown) => {
      if (!controller.signal.aborted) setProblem(problemText(error));
    });
    return () => controller.abort();
  }, [attempt]);
  const byId = useMemo(() => new Map(deck?.map((card) => [card.id, card])), [deck]);

  const [question, setQuestion] = useState('');
  const [spread, setSpread] = useState<Spread>('three');
  /** The deck face down, once shuffled, and the places in it the cards were drawn from, in the order drawn. */
  const [pile, setPile] = useState<Drawn[] | null>(null);
  const [picked, setPicked] = useState<number[]>([]);
  const [reading, setReading] = useState<TarotReading | null>(null);
  const [asking, setAsking] = useState(false);
  const [readProblem, setReadProblem] = useState('');
  const places = POSITIONS[spread];
  const drawn = pile && picked.length === places.length ? picked.map((index) => pile[index]!) : null;

  const shuffle = (event?: FormEvent) => {
    event?.preventDefault();
    if (!deck) return;
    setPile(shuffled(deck));
    setPicked([]);
    setReading(null);
    setReadProblem('');
  };
  const again = () => {
    setPile(null);
    setPicked([]);
    setReading(null);
    setReadProblem('');
  };
  const pick = (index: number) => {
    if (picked.includes(index) || picked.length >= places.length) return;
    setPicked([...picked, index]);
  };

  const userId = user?.id ?? null;
  const ask = async () => {
    if (!userId || !drawn || asking) return;
    setAsking(true);
    setReadProblem('');
    try {
      setReading(await tarotApi.read(userId, question.trim(), spread, drawn));
    } catch (error) {
      setReadProblem(problemText(error));
    } finally {
      setAsking(false);
    }
  };
  // The cards are turned: a member's reading is asked for once, without another press.
  const asked = useRef<Drawn[] | null>(null);
  useEffect(() => {
    if (!drawn || !userId || asked.current === pile) return;
    asked.current = pile;
    void ask();
    // Asked once for each shuffle, when its last card is drawn.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drawn !== null, userId, pile]);
  // A reading being written is asked after until it is written or has failed.
  const pendingId = reading?.status === 'pending' ? reading.id : null;
  useEffect(() => {
    if (!pendingId) return undefined;
    const controller = new AbortController();
    const timer = setInterval(() => {
      tarotApi.reading(pendingId, controller.signal).then(
        (next) => setReading((was) => (was?.id === next.id ? next : was)),
        () => {},
      );
    }, POLL_MS);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [pendingId]);

  const failure = reading?.status === 'failed' ? (FAILURES[reading.failure ?? ''] ?? '해설을 쓰지 못했어요.') : readProblem;
  return (
    <PageShell title="타로">
      <section className="mg-glass mg-panel mg-tarot">
        <div className="mg-panel-head">
          <h1 className="mg-title">타로</h1>
          {pile && (
            <button type="button" className="mg-btn is-small" onClick={again}>
              <Icon name="rotate" /> 다시 뽑기
            </button>
          )}
        </div>
        {problem && (
          <p className="mg-error" role="alert">
            {problem}{' '}
            <button type="button" className="mg-btn is-small" onClick={() => setAttempt((count) => count + 1)}>
              다시 불러오기
            </button>
          </p>
        )}

        {!pile && (
          <form className="mg-tarot-ask" onSubmit={shuffle}>
            <label className="mg-label">
              질문
              <input className="mg-field" value={question} maxLength={QUESTION_MAX} onChange={(event) => setQuestion(event.target.value)} />
            </label>
            <div className="mg-tabs is-fit" role="radiogroup" aria-label="뽑을 장수">
              {SPREADS.map((option) => (
                <button key={option.value} type="button" role="radio" aria-checked={spread === option.value} aria-selected={spread === option.value} onClick={() => setSpread(option.value)}>
                  {option.label}
                </button>
              ))}
            </div>
            <button className="mg-btn is-primary" type="submit" disabled={!deck}>
              카드 섞기
            </button>
          </form>
        )}

        {pile && !drawn && (
          <>
            <p className="mg-tarot-count" role="status">
              {places[picked.length]} <b>{picked.length}</b>/{places.length}
            </p>
            <div className="mg-tarot-pile" role="group" aria-label="카드 더미">
              {pile.map((card, index) => (
                <button key={card.id} type="button" className="mg-tarot-slot" aria-label={`${index + 1}번째 카드`} aria-pressed={picked.includes(index)} disabled={picked.includes(index)} onClick={() => pick(index)}>
                  <CardBack />
                </button>
              ))}
            </div>
          </>
        )}

        {drawn && (
          <>
            {question.trim() && <p className="mg-tarot-question">{question.trim()}</p>}
            <ol className="mg-tarot-spread" data-count={drawn.length}>
              {drawn.map((one, index) => {
                const card = byId.get(one.id);
                if (!card) return null;
                return (
                  <li key={one.id}>
                    <small className="mg-tarot-place">{places[index]}</small>
                    <CardFace card={card} reversed={one.reversed} />
                    <span className="mg-tarot-way">
                      <span className="mg-badge">{one.reversed ? '역방향' : '정방향'}</span> {one.reversed ? card.reversed : card.upright}
                    </span>
                    {reading?.reading?.cards[index] && <p className="mg-tarot-body">{reading.reading.cards[index]}</p>}
                  </li>
                );
              })}
            </ol>
            {!user && (
              <Link className="mg-btn is-primary mg-tarot-signin" to={signIn}>
                로그인하고 해설 받기
              </Link>
            )}
            {(asking || reading?.status === 'pending') && (
              <div className="mg-tarot-writing" role="status">
                <span>해설을 쓰는 중…</span>
                <span className="mg-progress is-indeterminate" aria-hidden="true">
                  <i />
                </span>
              </div>
            )}
            {failure && (
              <p className="mg-error" role="alert">
                {failure}{' '}
                <button type="button" className="mg-btn is-small" disabled={asking} onClick={() => void ask()}>
                  다시 받기
                </button>
              </p>
            )}
            {reading?.reading && (
              <div className="mg-tarot-reading">
                <p className="mg-tarot-summary">{reading.reading.summary}</p>
                <p>{reading.reading.advice}</p>
              </div>
            )}
          </>
        )}
      </section>
    </PageShell>
  );
}
