import { lazy, Suspense, useEffect, useRef, useState } from 'react';

import { Link, useSearchParams } from 'react-router-dom';

import { homeApi } from '../api/endpoints';
import type { HomeSummary } from '../api/types';
import { initialOf, PageShell, toneOf } from '../shell/Shell';
import { Icon } from '../ui/icons';
import { appendHomes, EXPLORE_PAGE, nextCursor, searchOf, type ExploreCursor } from './explore';

/** A 사주 home's picture reads its chart: the chart's tables load with the first one shown. */
const ExploreIsland = lazy(() => import('./ExploreIsland'));

/** How long the typing rests before the list asks the server. */
const SEARCH_REST_MS = 300;
/** The card skies are the theme's `--mg-sky-0` to `--mg-sky-4`; each island keeps one. */
const SKIES = 5;
const skyOf = (username: string) => String([...username].reduce((sum, char) => sum + char.charCodeAt(0), 0) % SKIES);
const since = (at: string) => {
  const days = Math.floor((Date.now() - Date.parse(at)) / 86_400_000);
  if (days < 1) return '오늘 바뀜';
  if (days < 7) return `${days}일 전 바뀜`;
  return new Date(at).toLocaleDateString('ko-KR', { month: 'long', day: 'numeric' });
};

function ExploreSearch({ query, people, onQuery }: { query: string; people: boolean; onQuery: (query: string) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(query);
  // The address follows the typing a beat later; taking it back mid-typing would undo keystrokes and break Korean
  // composition, so only a change from elsewhere (while the field is idle) is copied in.
  useEffect(() => {
    if (document.activeElement !== input.current) setText(query);
  }, [query]);
  return (
    <label className="mg-search mg-explore-search">
      <Icon name="search" />
      <input
        ref={input}
        type="search"
        value={text}
        maxLength={40}
        placeholder={people ? '이름 또는 @아이디' : '섬이나 사람 찾기'}
        aria-label={people ? '사람 찾기' : '섬이나 사람 찾기'}
        enterKeyHint="search"
        onChange={(event) => {
          setText(event.target.value);
          onQuery(event.target.value);
        }}
        // The keyboard's search key puts the keyboard away, uncovering the islands.
        onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
      />
    </label>
  );
}

/** `value` once it has stayed the same for `ms`. */
function useRested<T>(value: T, ms: number): T {
  const [rested, setRested] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setRested(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return rested;
}

/** `/explore`: public 섬, most recently changed first, found by `?q` on the server and a page at a time. */
export function ExplorePage() {
  const [params, setParams] = useSearchParams();
  const query = params.get('q') ?? '';
  const scope = params.get('scope');
  const people = scope === 'people' || (scope === null && query.trimStart().startsWith('@'));
  const changeScope = (next: 'all' | 'people') => setParams(query ? { scope: next, q: query } : { scope: next });
  const changeQuery = (text: string) => {
    const next = new URLSearchParams(params);
    if (text) next.set('q', text);
    else next.delete('q');
    setParams(next, { replace: true });
  };
  const search = useRested(searchOf(query), SEARCH_REST_MS);
  const [homes, setHomes] = useState<HomeSummary[] | null>(null);
  const [cursor, setCursor] = useState<ExploreCursor | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  /** Counts 다시 불러오기 presses: each asks for the first page again. */
  const [attempt, setAttempt] = useState(0);
  // Another search drops whatever is still on its way for the one before it.
  const asking = useRef<AbortController | null>(null);
  const firstReady = useRef(false);
  const paging = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    asking.current = controller;
    firstReady.current = false;
    paging.current = false;
    setHomes(null);
    setCursor(null);
    setError('');
    setLoadingMore(false);
    homeApi.list({ limit: EXPLORE_PAGE, q: search, ...(people && { scope: 'people' }) }, controller.signal).then(
      (result) => {
        if (controller.signal.aborted) return;
        firstReady.current = true;
        setHomes(result.homes);
        setCursor(nextCursor(result.homes));
        setError('');
      },
      () => {
        if (controller.signal.aborted) return;
        // What stays on screen would be the answer to an earlier search.
        setHomes(null);
        setCursor(null);
        setError('목록을 불러오지 못했어요');
      },
    );
    return () => controller.abort();
  }, [search, attempt, people]);

  const loadMore = () => {
    const controller = asking.current;
    if (!cursor || !controller || !firstReady.current || paging.current || searchOf(query) !== search) return;
    paging.current = true;
    setLoadingMore(true);
    setError('');
    homeApi.list({ limit: EXPLORE_PAGE, q: search, ...(people && { scope: 'people' }), ...cursor }, controller.signal).then(
      (result) => {
        if (controller.signal.aborted) return;
        setHomes((current) => appendHomes(current ?? [], result.homes));
        setCursor(nextCursor(result.homes));
        setLoadingMore(false);
        paging.current = false;
      },
      () => {
        if (controller.signal.aborted) return;
        setError('목록을 불러오지 못했어요');
        setLoadingMore(false);
        paging.current = false;
      },
    );
  };

  return (
    <PageShell title="둘러보기" search={false}>
      <section className="mg-glass mg-panel">
        <div className="mg-panel-head">
          <h1 className="mg-title">둘러보기</h1>
          <div className="mg-tabs is-fit" role="group" aria-label="검색 범위">
            <button type="button" aria-pressed={!people} onClick={() => changeScope('all')}>전체</button>
            <button type="button" aria-pressed={people} onClick={() => changeScope('people')}>사람</button>
          </div>
          <ExploreSearch query={query} people={people} onQuery={changeQuery} />
        </div>
        {error && (
          <div className="mg-explore-error">
            <p className="mg-error" role="alert">
              {error}
            </p>
            {/* A page after the first fails under 더 보기, which asks for it again. */}
            {!homes && (
              <button className="mg-btn is-small" onClick={() => setAttempt((count) => count + 1)}>
                <Icon name="rotate" /> 다시 불러오기
              </button>
            )}
          </div>
        )}
        {!homes && !error && <p className="mg-empty" role="status">불러오는 중…</p>}
        {homes?.length === 0 && <p className="mg-empty">{people ? '검색 결과에 사람이 없어요' : search ? '찾는 섬이 없어요' : '아직 공개된 섬이 없어요'}</p>}
        <ul className="mg-islands">
          {homes?.map((home) => (
            <li key={home.username}>
              <Link className={`mg-island-card mg-card${people ? ' is-person' : ''}`} to={`/@${home.username}`}>
                {people ? (
                  <span className="mg-avatar is-round" data-tone={toneOf(home.username)} aria-hidden="true">
                    {home.avatarUrl ? <img src={home.avatarUrl} alt="" loading="lazy" /> : initialOf(home.ownerName)}
                  </span>
                ) : home.saju ? (
                  <Suspense fallback={<span className="mg-island-sky" data-sky={skyOf(home.username)} aria-hidden="true" />}>
                    <ExploreIsland saju={home.saju} sky={skyOf(home.username)} />
                  </Suspense>
                ) : (
                  <span className="mg-island-sky is-lot" data-sky={skyOf(home.username)}><span>빈 터</span></span>
                )}
                <span className="mg-island-info">
                  <b>{people ? home.ownerName : `${home.ownerName}의 섬`}</b>
                  <small>@{home.username}</small>
                  {!people && <span className="mg-island-meta">
                    <span>{since(home.updatedAt)}</span>
                    <span>방문 {home.total.toLocaleString()}</span>
                  </span>}
                </span>
              </Link>
            </li>
          ))}
        </ul>
        {cursor && (
          <button className="mg-btn is-quiet is-wide" disabled={loadingMore || searchOf(query) !== search} onClick={loadMore}>
            더 보기
          </button>
        )}
      </section>
    </PageShell>
  );
}
