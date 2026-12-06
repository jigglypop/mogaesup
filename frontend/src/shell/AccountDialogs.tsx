import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

import { problemText } from '../api/client';
import { authApi } from '../api/endpoints';
import type { User } from '../api/types';
import { useAuth } from '../auth/AuthProvider';
import { useFocusTrap } from '../ui/focus';

/** A modal dialog over the page, closed by Escape; the keyboard stays inside it and goes back where it was after. */
export function Modal({ titleId, busy = false, onClose, children }: { titleId: string; busy?: boolean; onClose: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDivElement>(null);
  useFocusTrap(dialog);
  return createPortal(
    <div
      className="mg-modal-backdrop"
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Escape') {
          event.preventDefault();
          onClose();
        }
      }}
    >
      <div ref={dialog} className="mg-modal mg-glass" role="dialog" aria-modal="true" aria-labelledby={titleId} aria-busy={busy} tabIndex={-1}>
        {children}
      </div>
    </div>,
    document.body,
  );
}

/**
 * Leaving 모개숲: the account's password, or for an account without one its own 아이디 typed out, and the account is
 * removed with its 섬. Once it is, `onLeft` takes the page to the way in.
 */
export function LeaveDialog({ user, onClose, onLeft }: { user: User; onClose: () => void; onLeft: () => void }) {
  const { leave } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const sending = useRef(false);
  const typed = user.hasPassword === false;

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (sending.current) return;
    const value = String(new FormData(event.currentTarget).get('proof') ?? '');
    if (typed ? value.trim() !== user.username : !value) {
      setError(typed ? '아이디를 정확히 입력해 주세요.' : '비밀번호를 입력해 주세요.');
      return;
    }
    sending.current = true;
    setBusy(true);
    setError('');
    try {
      await leave(typed ? { username: value.trim() } : { currentPassword: value });
      onLeft();
    } catch (problem) {
      setError(problemText(problem));
      sending.current = false;
      setBusy(false);
    }
  };

  return (
    <Modal titleId="mg-leave-title" busy={busy} onClose={onClose}>
      <h2 id="mg-leave-title" className="mg-heading">
        회원 탈퇴
      </h2>
      <p>섬과 사주 집, 방명록, 주고받은 선물이 모두 지워지고 되돌릴 수 없어요.</p>
      <form className="mg-modal-form" onSubmit={(event) => void submit(event)} noValidate>
        <label className="mg-label">
          {typed ? `아이디 입력 (${user.username})` : '비밀번호'}
          <input
            className="mg-field"
            name="proof"
            type={typed ? 'text' : 'password'}
            required
            readOnly={busy}
            autoComplete={typed ? 'off' : 'current-password'}
            autoCapitalize="none"
            spellCheck={false}
          />
        </label>
        {error && (
          <p className="mg-error" role="alert">
            {error}
          </p>
        )}
        <div className="mg-row-end">
          <button className="mg-btn" type="button" onClick={onClose}>
            취소
          </button>
          <button className="mg-btn is-danger" type="submit" aria-disabled={busy || undefined}>
            {busy ? '탈퇴하는 중…' : '탈퇴'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** How linking Google to the signed-in account came out, as the server's landing says it (`?google=`, `?account=`). */
export type GoogleLinkOutcome = { outcome: 'linked' | 'link_taken' | 'link_in_use' | 'link_cancelled' | 'link_failed'; account: string | null };

const LINK_OUTCOMES: readonly string[] = ['linked', 'link_taken', 'link_in_use', 'link_cancelled', 'link_failed'];
/** The landing's words as an outcome, if they are one. */
export const googleLinkOutcome = (google: string | null, account: string | null): GoogleLinkOutcome | null =>
  google && LINK_OUTCOMES.includes(google) ? { outcome: google as GoogleLinkOutcome['outcome'], account } : null;

const LINK_TEXT: Record<Exclude<GoogleLinkOutcome['outcome'], 'link_taken'>, string> = {
  linked: 'Google 계정을 연결했어요. 이제 Google로 로그인해도 이 계정으로 들어와요.',
  link_in_use: '이 Google 계정은 다른 계정에 연결되어 있어서 옮길 수 없어요.',
  link_cancelled: 'Google 연결을 취소했어요.',
  link_failed: 'Google 연결을 다시 시도해 주세요.',
};

/**
 * What came of linking Google. Where that Google account had already made an account of its own, it asks whether that
 * one may go, and goes to Google once more to prove it is theirs before it does.
 */
export function GoogleLinkDialog({ result, next, onClose }: { result: GoogleLinkOutcome; next: string; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const replace = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const { url } = await authApi.googleLink(next, true);
      window.location.assign(url);
    } catch (problem) {
      setError(problemText(problem));
      setBusy(false);
    }
  };
  const taken = result.outcome === 'link_taken';
  return (
    <Modal titleId="mg-google-link-title" busy={busy} onClose={onClose}>
      <h2 id="mg-google-link-title" className="mg-heading">
        Google 연결
      </h2>
      {result.outcome === 'link_taken' ? (
        <p role="status">
          이 Google 계정으로 만든 계정{result.account ? ` @${result.account}` : ''}이 따로 있어요. 그 계정과 섬을 지우고 지금 계정에 연결할까요? 지운 것은 되돌릴 수 없어요.
        </p>
      ) : (
        <p role="status">{LINK_TEXT[result.outcome]}</p>
      )}
      {error && (
        <p className="mg-error" role="alert">
          {error}
        </p>
      )}
      <div className="mg-row-end">
        {taken ? (
          <>
            <button className="mg-btn" type="button" onClick={onClose} autoFocus>
              취소
            </button>
            <button className="mg-btn is-danger" type="button" aria-disabled={busy || undefined} onClick={() => void replace()}>
              {busy ? '여는 중…' : '지우고 연결'}
            </button>
          </>
        ) : (
          <button className="mg-btn is-primary" type="button" onClick={onClose} autoFocus>
            닫기
          </button>
        )}
      </div>
    </Modal>
  );
}
