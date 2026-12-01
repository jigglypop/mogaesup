import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

import { ApiRequestError, problemText } from '../../api/client';
import { sajuApi } from '../../api/endpoints';
import type { Made, SajuReading } from '../../api/types';
import { useFocusTrap } from '../../ui/focus';
import { Icon } from '../../ui/icons';
import { keyOf, type Birth } from '../engine';
import { readingChartOf } from '../readingChart';

/** How long the server gives a reading or a picture to be made: one pending for longer reads as failed there. */
export const MADE_WAIT_MS = 10 * 60_000;
/** The first look again at something being made, how much longer each wait after it is, and the longest. */
const POLL_FIRST_MS = 3_000;
const POLL_GROWTH = 1.5;
const POLL_LAST_MS = 20_000;

/** What the page knows of something the server makes for a home: `made` is null until the server has said. */
export type MadeState<T> = {
  made: Made<T> | null;
  /** What went wrong with the last request, to say to the viewer. */
  problem: string;
  /** A request to make it is on its way. */
  asking: boolean;
  /** The server makes none now (it has no key, or the month's paid calls are spent): the card is not shown. */
  off?: boolean;
};

type Tagged<T> = MadeState<T> & { key: string | null };
const blank = <T,>(key: string | null): Tagged<T> => ({ key, made: null, problem: '', asking: false, off: false });

/** The server's answer when it makes none now (server/src/saju_made.rs `unavailable`). */
const isOff = (error: unknown) =>
  error instanceof ApiRequestError && error.status === 503 && (error.code === 'reading_unavailable' || error.code === 'picture_unavailable');

/**
 * What the server has made for `key` (a home's birth; null when there is nothing to read), read once and, while `poll`
 * holds and it is being made, again every few seconds, each wait longer than the one before, until it is made or the
 * server's own ten minutes have gone by. `ask` sends a request to make it and shows the state that answer gives; an
 * answer from before the latest request, or for another key, is not shown.
 */
export function useMade<T>({ key, read, poll, gaveUp }: {
  key: string | null;
  read: () => Promise<Made<T>>;
  poll: boolean;
  /** What is said when it is still being made after the ten minutes. */
  gaveUp: string;
}) {
  const [state, setState] = useState<Tagged<T>>(() => blank(key));
  const shown = state.key === key ? state : blank<T>(key);
  const reader = useRef(read);
  reader.current = read;
  const current = useRef(key);
  current.current = key;
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  // Requests to make it, counted: a read that began before the latest of them may hold the state from before it.
  const writes = useRef(0);
  const asking = useRef<string | null>(null);
  /** Shows what was found for `of`, unless the page has moved on to another key or gone. */
  const update = useCallback((of: string, changes: Partial<MadeState<T>>) => {
    if (!alive.current || current.current !== of) return;
    setState((before) => ({ ...(before.key === of ? before : blank<T>(of)), ...changes }));
  }, []);

  /**
   * Reads the state for `of` and shows it, unless a request to make it was sent while the read was on its way. A look
   * while it is being made (`then`, called after it) keeps quiet about a read that failed: the next look reads again.
   */
  const load = useCallback(
    (of: string, then?: () => void) => {
      const began = writes.current;
      Promise.resolve()
        .then(() => reader.current())
        .then(
          (made) => {
            // A server that can make none now says so with nothing made: the card stays away, as after a refusal.
            if (began === writes.current) update(of, made.status === 'none' && made.off ? { made, problem: '', off: true } : { made, problem: '' });
            then?.();
          },
          (error: unknown) => {
            if (!then && began === writes.current) update(of, { problem: problemText(error) });
            then?.();
          },
        );
    },
    [update],
  );
  useEffect(() => {
    if (key) load(key);
  }, [key, load]);

  const pending = shown.made?.status === 'pending';
  useEffect(() => {
    if (!key || !poll || !pending) return undefined;
    const of = key;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let wait = POLL_FIRST_MS;
    const started = Date.now();
    const next = () => {
      if (!live) return;
      timer = setTimeout(look, wait);
      wait = Math.min(POLL_LAST_MS, wait * POLL_GROWTH);
    };
    const look = () => {
      if (!live) return;
      if (Date.now() - started > MADE_WAIT_MS) {
        update(of, { made: { status: 'failed', code: 'interrupted', message: gaveUp } });
        return;
      }
      // A hidden page, or one sending a request of its own, looks at the next turn.
      if (document.hidden || asking.current === of) next();
      else load(of, next);
    };
    next();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [key, poll, pending, load, update, gaveUp]);

  const ask = useCallback(
    (send: () => Promise<Made<T>>) => {
      if (!key || asking.current === key) return;
      asking.current = key;
      writes.current += 1;
      update(key, { asking: true, problem: '' });
      Promise.resolve()
        .then(send)
        .then(
          (made) => update(key, { made, asking: false }),
          (error: unknown) => update(key, isOff(error) ? { off: true, asking: false } : { problem: problemText(error), asking: false }),
        )
        .finally(() => {
          if (asking.current === key) asking.current = null;
        });
    },
    [key, update],
  );
  /** Says what went wrong before any request could be sent. */
  const fail = useCallback(
    (problem: string) => {
      if (key) update(key, { problem });
    },
    [key, update],
  );
  const reload = useCallback(() => {
    if (!key) return;
    update(key, { problem: '' });
    load(key);
  }, [key, load, update]);
  return { made: shown.made, problem: shown.problem, asking: shown.asking, off: shown.off, ask, fail, reload };
}

export type ReadingState = MadeState<{ reading: SajuReading }> & {
  /** Live JSON stream buffer while the reading is being written. */
  streamText?: string;
};

type PartialPart = { summary: string; sections: { title: string; body: string }[] };

/**
 * Extracts partial `saju` and `ziwei` summary/sections from an incomplete JSON string as it streams in,
 * decoding JSON escape sequences so Korean text renders smoothly character-by-character.
 */
export function parsePartialReading(raw: string): { saju?: PartialPart; ziwei?: PartialPart } {
  const result: { saju?: PartialPart; ziwei?: PartialPart } = {};
  let i = 0;
  const n = raw.length;
  const skipWs = () => {
    while (i < n && (raw[i] === ' ' || raw[i] === '\n' || raw[i] === '\r' || raw[i] === '\t')) i++;
  };
  const readString = (): { value: string; complete: boolean } => {
    if (raw[i] !== '"') return { value: '', complete: false };
    i++;
    let out = '';
    while (i < n) {
      const ch = raw[i]!;
      if (ch === '"') {
        i++;
        return { value: out, complete: true };
      }
      if (ch === '\\') {
        i++;
        if (i >= n) return { value: out, complete: false };
        const esc = raw[i]!;
        if (esc === 'n') { out += '\n'; i++; }
        else if (esc === 'r') { out += '\r'; i++; }
        else if (esc === 't') { out += '\t'; i++; }
        else if (esc === '"' || esc === '\\' || esc === '/') { out += esc; i++; }
        else if (esc === 'u') {
          if (i + 5 > n) return { value: out, complete: false };
          const code = Number.parseInt(raw.slice(i + 1, i + 5), 16);
          if (!Number.isNaN(code)) out += String.fromCharCode(code);
          i += 5;
        } else {
          out += esc;
          i++;
        }
      } else {
        out += ch;
        i++;
      }
    }
    return { value: out, complete: false };
  };
  const parsePart = (): PartialPart => {
    const part: PartialPart = { summary: '', sections: [] };
    skipWs();
    if (raw[i] !== '{') return part;
    i++;
    while (i < n) {
      skipWs();
      if (raw[i] === '}') { i++; break; }
      if (raw[i] === ',') { i++; continue; }
      const key = readString();
      if (!key.complete) break;
      skipWs();
      if (raw[i] !== ':') break;
      i++;
      skipWs();
      if (key.value === 'summary') {
        const val = readString();
        part.summary = val.value.replace(/\*\*/g, '');
        if (!val.complete) break;
      } else if (key.value === 'sections') {
        if (raw[i] !== '[') break;
        i++;
        while (i < n) {
          skipWs();
          if (raw[i] === ']') { i++; break; }
          if (raw[i] === ',') { i++; continue; }
          if (raw[i] !== '{') break;
          i++;
          const sec = { title: '', body: '' };
          part.sections.push(sec);
          let doneSec = false;
          while (i < n) {
            skipWs();
            if (raw[i] === '}') { i++; doneSec = true; break; }
            if (raw[i] === ',') { i++; continue; }
            const sk = readString();
            if (!sk.complete) break;
            skipWs();
            if (raw[i] !== ':') break;
            i++;
            skipWs();
            const sv = readString();
            if (sk.value === 'title') sec.title = sv.value.replace(/\*\*/g, '');
            else if (sk.value === 'body') sec.body = sv.value.replace(/\*\*/g, '');
            if (!sv.complete) break;
          }
          if (!doneSec) break;
        }
      } else {
        // Skip unknown primitive/value
        if (raw[i] === '"') {
          if (!readString().complete) break;
        } else {
          while (i < n && raw[i] !== ',' && raw[i] !== '}') i++;
        }
      }
    }
    return part;
  };
  skipWs();
  if (raw[i] !== '{') return result;
  i++;
  while (i < n) {
    skipWs();
    if (raw[i] === '}') break;
    if (raw[i] === ',') { i++; continue; }
    const key = readString();
    if (!key.complete) break;
    skipWs();
    if (raw[i] !== ':') break;
    i++;
    skipWs();
    if (key.value === 'saju' || key.value === 'ziwei') {
      if (raw[i] === '{') {
        result[key.value] = parsePart();
      } else {
        while (i < n && raw[i] !== ',' && raw[i] !== '}') i++;
      }
    } else if (raw[i] === '"') {
      if (!readString().complete) break;
    } else {
      while (i < n && raw[i] !== ',' && raw[i] !== '}') i++;
    }
  }
  return result;
}

/**
 * A home's reading, written from its chart (`birth`, null while the home is not built). Existing readings are loaded
 * when its tabs are first `shown`, and new readings are requested only when the owner clicks (`ask`), streaming live
 * via SSE.
 */
export function useReading({ username, ownerId, birth, shown }: { username: string; ownerId: string | null; birth: Birth | null; shown: boolean }) {
  const [opened, setOpened] = useState(shown);
  useEffect(() => {
    if (shown) setOpened(true);
  }, [shown]);
  const key = birth && (opened || shown) ? `${username}:${keyOf(birth)}` : null;
  const made = useMade<{ reading: SajuReading }>({ key, read: () => sajuApi.reading(username), poll: !!ownerId && shown, gaveUp: '풀이를 끝내지 못했어요' });
  const { ask: send } = made;
  const [stream, setStream] = useState<{ key: string | null; text: string }>({ key: null, text: '' });
  const ask = useCallback(
    (again: boolean) => {
      if (!ownerId || !birth || !key) return;
      const payload = { expectedOwnerId: ownerId, chart: readingChartOf(birth), ...(again ? { again: true } : {}) };
      setStream({ key, text: '' });
      send(async () => {
        try {
          if (typeof sajuApi.readStream === 'function') {
            return await sajuApi.readStream(payload, (delta) => {
              setStream((prev) => ({ key, text: (prev.key === key ? prev.text : '') + delta }));
            });
          }
          return await sajuApi.read(payload);
        } finally {
          setStream((prev) => (prev.key === key ? { key: null, text: '' } : prev));
        }
      });
    },
    [ownerId, birth, key, send],
  );
  const streamText = stream.key === key ? stream.text : '';
  return { ...made, ask, streamText };
}

/** A reading's text as it was written: a paragraph to a line. */
function Paragraphs({ text }: { text: string }) {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line, index) => <p key={index}>{line}</p>);
}

/** Something being made, as its card says it: what is being done, and a quiet mark that it goes on. */
export function Making({ label }: { label: string }) {
  return (
    <div className="mg-saju-making" role="status">
      <span>{label}</span>
      <span className="mg-progress is-indeterminate" aria-hidden="true">
        <i />
      </span>
    </div>
  );
}

const TITLES = { saju: '사주 풀이', ziwei: '자미두수 풀이' } as const;
const ASK_LABELS = { saju: '사주 풀이 받기', ziwei: '자미두수 풀이 받기' } as const;

function ReadingModal({ title, busy, onClose, actions, children }: {
  title: string;
  busy?: boolean;
  onClose: () => void;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDivElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  useFocusTrap(dialog, close);
  return createPortal(
    <div
      className="mg-modal-backdrop mg-saju-reading-backdrop"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Escape') {
          event.preventDefault();
          onClose();
        }
      }}
    >
      <div
        ref={dialog}
        className="mg-saju-reading-modal mg-glass"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        aria-busy={busy || undefined}
        tabIndex={-1}
      >
        <div className="mg-saju-reading-modal-head">
          <h2 className="mg-heading">{title}</h2>
          <div className="mg-saju-reading-actions">
            {actions}
            <button ref={close} className="mg-icon-btn is-quiet" aria-label="닫기" onClick={onClose}>
              <Icon name="close" />
            </button>
          </div>
        </div>
        <div className="mg-saju-reading-modal-body">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

/**
 * Compact reading bar at the head of 사주보기 / 자미두수 so the chart and 명반 stay unobstructed. Clicking opens a
 * readable modal where the detailed reading streams live or shows the saved reading.
 */
export function ReadingCard({ part, state, owner, onAsk, onReload, report }: {
  part: 'saju' | 'ziwei';
  state: ReadingState;
  owner: boolean;
  /** Asks for the reading: `again` for a new one in place of the one written. */
  onAsk: (again: boolean) => void;
  /** Reads the state again, after the server could not be asked. */
  onReload: () => void;
  report: (reading: SajuReading) => ReactNode;
}) {
  const { made, problem, asking, off, streamText } = state;
  const [open, setOpen] = useState(false);
  const title = TITLES[part];
  const triggerAsk = (again: boolean) => {
    setOpen(true);
    onAsk(again);
  };

  if (asking && streamText) {
    const parsed = parsePartialReading(streamText);
    const live = parsed[part];
    const hasContent = !!live && (!!live.summary || live.sections.length > 0);
    const label = !hasContent && part === 'ziwei' && parsed.saju ? '사주 풀이를 먼저 쓰고 있어요. 곧 자미두수 풀이가 이어집니다' : '풀이를 쓰고 있어요';
    return (
      <>
        <section className="mg-saju-card mg-saju-reading" aria-label={title} aria-busy="true">
          <div className="mg-saju-reading-head">
            <h2 className="mg-heading">{title}</h2>
            <button className="mg-btn is-small is-primary" onClick={() => setOpen(true)}>
              <Icon name="eye" /> 실시간 보기
            </button>
          </div>
          <Making label={label} />
        </section>
        {open && (
          <ReadingModal title={title} busy onClose={() => setOpen(false)}>
            <Making label={label} />
            {live?.summary && (
              <div className="mg-saju-reading-summary">
                <Paragraphs text={live.summary} />
              </div>
            )}
            {live?.sections.map((section, index) => (
              <section key={index} className="mg-saju-reading-part">
                {section.title && <h3>{section.title}</h3>}
                {section.body && <Paragraphs text={section.body} />}
              </section>
            ))}
          </ReadingModal>
        )}
      </>
    );
  }
  if (made?.status === 'ready') {
    const text = made.reading[part];
    if (!text) return null;
    const actions = (
      <>
        {report(made.reading)}
        {owner && (
          <button className="mg-btn is-small" disabled={asking} onClick={() => triggerAsk(true)}>
            <Icon name="rotate" /> 다시 풀기
          </button>
        )}
      </>
    );
    return (
      <>
        <section className="mg-saju-card mg-saju-reading" aria-label={title}>
          <div className="mg-saju-reading-head">
            <h2 className="mg-heading">{title}</h2>
            <div className="mg-saju-reading-actions">
              <button className="mg-btn is-small is-primary" aria-haspopup="dialog" onClick={() => setOpen(true)}>
                <Icon name="eye" /> 풀이 보기
              </button>
              {actions}
            </div>
          </div>
          {owner && problem && (
            <p className="mg-error" role="alert">
              {problem}
            </p>
          )}
        </section>
        {open && (
          <ReadingModal title={title} onClose={() => setOpen(false)} actions={actions}>
            {owner && problem && (
              <p className="mg-error" role="alert">
                {problem}
              </p>
            )}
            <div className="mg-saju-reading-summary">
              <Paragraphs text={text.summary} />
            </div>
            {text.sections.map((section, index) => (
              <section key={index} className="mg-saju-reading-part">
                <h3>{section.title}</h3>
                <Paragraphs text={section.body} />
              </section>
            ))}
          </ReadingModal>
        )}
      </>
    );
  }
  if (!owner) return null;
  if (asking || made?.status === 'pending') {
    return (
      <>
        <section className="mg-saju-card mg-saju-reading" aria-label={title} aria-busy="true">
          <div className="mg-saju-reading-head">
            <h2 className="mg-heading">{title}</h2>
            <button className="mg-btn is-small" onClick={() => setOpen(true)}>
              <Icon name="eye" /> 진행 보기
            </button>
          </div>
          <Making label="풀이를 쓰고 있어요" />
        </section>
        {open && (
          <ReadingModal title={title} busy onClose={() => setOpen(false)}>
            <Making label="풀이를 쓰고 있어요" />
          </ReadingModal>
        )}
      </>
    );
  }
  if (off) return null;
  const failure = made?.status === 'failed' ? made.message : problem;
  if (failure) {
    return (
      <section className="mg-saju-card mg-saju-reading" aria-label={title}>
        <h2 className="mg-heading">{title}</h2>
        <p className="mg-error" role="alert">
          {failure}
        </p>
        {/* Not knowing what the server holds, the page asks it again; otherwise the reading is asked for again. */}
        <button className="mg-btn is-small mg-saju-reading-retry" onClick={() => (made ? triggerAsk(false) : onReload())}>
          <Icon name="rotate" /> 다시 시도
        </button>
      </section>
    );
  }
  if (made?.status !== 'none') return null;
  return (
    <section className="mg-saju-card mg-saju-reading" aria-label={title}>
      <div className="mg-saju-reading-head">
        <h2 className="mg-heading">{title}</h2>
        <button className="mg-btn is-small is-primary" onClick={() => triggerAsk(false)}>
          <Icon name="sparkle" /> {ASK_LABELS[part]}
        </button>
      </div>
    </section>
  );
}
