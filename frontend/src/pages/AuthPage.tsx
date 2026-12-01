import { useEffect, useRef, useState, type FormEvent } from 'react';

import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';

import { problemText } from '../api/client';
import { authApi } from '../api/endpoints';
import { useAuth } from '../auth/AuthProvider';
import { hasUnsavedWork } from '../auth/sessionWork';
import { returnPath } from '../auth/signIn';
import { useTabs } from '../ui/tabs';
import { Loading } from './Loading';
import { BrandMark } from '../ui/BrandMark';
import { Icon } from '../ui/icons';

type Mode = 'login' | 'signup';
const MODES: readonly Mode[] = ['login', 'signup'];
const OTHER_ACCOUNT_QUESTION = '저장하지 못한 변경이 있어요. 다른 계정으로 로그인하면 사라져요. 계속할까요?';

function GoogleMark() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
      <path
        fill="#4285F4"
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z"
      />
      <path
        fill="#34A853"
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
      />
      <path
        fill="#FBBC05"
        d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84z"
      />
      <path
        fill="#EA4335"
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
      />
    </svg>
  );
}

function KakaoMark() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
      <path
        fill="currentColor"
        d="M12 3C6.48 3 2 6.58 2 11c0 2.84 1.87 5.33 4.68 6.74-.2.74-.74 2.68-.85 3.1-.13.52.19.51.4.37.17-.11 2.66-1.8 3.74-2.53.66.1 1.34.15 2.03.15 5.52 0 10-3.58 10-8s-4.48-8-10-8z"
      />
    </svg>
  );
}

/**
 * `/`: sign in or sign up. Afterwards, and for a visitor already signed in, it goes back to `?next=` (a path on this
 * site the sign-in link came from) or else to their own island.
 */
export function AuthPage() {
  const { status, user, lapsed, login, register, announceSignIn } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = returnPath(params.get('next'));
  const [mode, setMode] = useState<Mode>('login');
  const [error, setError] = useState(() => {
    if (params.get('google') === 'failed') return 'Google 로그인을 다시 시도해 주세요.';
    if (params.get('kakao') === 'failed') return '카카오 로그인을 다시 시도해 주세요.';
    return '';
  });
  const [busy, setBusy] = useState(false);
  const redirecting = useRef(false);
  const [hasGoogle, setHasGoogle] = useState<boolean | null>(null);
  const [hasKakao, setHasKakao] = useState<boolean | null>(null);
  useEffect(() => {
    // Returning via browser Back from an external OAuth page restores bfcache state with busy=true.
    const release = () => {
      if (redirecting.current) {
        redirecting.current = false;
        setBusy(false);
      }
    };
    window.addEventListener('pageshow', release);
    window.addEventListener('focus', release);
    return () => {
      window.removeEventListener('pageshow', release);
      window.removeEventListener('focus', release);
    };
  }, []);
  useEffect(() => {
    if (user && (params.get('google') === 'signed_in' || params.get('kakao') === 'signed_in')) announceSignIn();
  }, [user, params, announceSignIn]);
  useEffect(() => {
    if (status === 'loading' || user) return;
    let live = true;
    authApi.googleAvailable().then(
      ({ available }) => { if (live) setHasGoogle(available); },
      () => { if (live) setHasGoogle(false); },
    );
    authApi.kakaoAvailable().then(
      ({ available }) => { if (live) setHasKakao(available); },
      () => { if (live) setHasKakao(false); },
    );
    return () => { live = false; };
  }, [status, user]);
  // The form is the panel of whichever tab is chosen. A sign-in error means nothing on the sign-up form, and the
  // other way round.
  const tabs = useTabs(
    MODES,
    mode,
    (chosen) => {
      setMode(chosen);
      setError('');
      if (redirecting.current) {
        redirecting.current = false;
        setBusy(false);
      }
    },
    { sharedPanel: true },
  );

  if (status === 'loading') return <Loading />;
  if (user) return <Navigate to={next ?? `/@${user.username}`} replace />;

  const socialSignIn = async (
    available: boolean | null,
    unavailableMessage: string,
    start: (next: string | null) => Promise<{ url: string }>,
  ) => {
    if (available === false) {
      setError(unavailableMessage);
      return;
    }
    if (lapsed && hasUnsavedWork() && !window.confirm(OTHER_ACCOUNT_QUESTION)) return;
    setBusy(true);
    setError('');
    try {
      const { url } = await start(next);
      redirecting.current = true;
      window.location.assign(url);
    } catch (problem) {
      redirecting.current = false;
      setError(problemText(problem));
      setBusy(false);
    }
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const field = (key: string) => String(form.get(key) ?? '');
    const password = field('password');
    if (mode === 'signup' && password !== field('confirmPassword')) {
      setError('비밀번호가 서로 달라요.');
      return;
    }
    // What the member whose session lapsed left unsaved waits for them; anyone else signing in drops it, so that asks.
    const username = field('username').trim().toLowerCase();
    const other = lapsed !== null && (mode === 'signup' || lapsed.username.toLowerCase() !== username);
    if (other && hasUnsavedWork() && !window.confirm(OTHER_ACCOUNT_QUESTION)) return;
    setBusy(true);
    setError('');
    try {
      const signedIn =
        mode === 'login'
          ? await login({ username, password })
          : await register({
              username,
              displayName: field('displayName').trim(),
              password,
            });
      navigate(next ?? `/@${signedIn.username}`, { replace: true });
    } catch (problem) {
      setError(problemText(problem));
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="mg-auth">
      <div className="mg-auth-shell">
        <section className="mg-auth-intro mg-glass" aria-labelledby="mg-auth-title">
          <div className="mg-auth-brand-row">
            <span className="mg-brand-mark" aria-hidden="true">
              <BrandMark />
            </span>
            <div>
              <h1 id="mg-auth-title" className="mg-auth-brand">
                모개숲
              </h1>
              <p className="mg-auth-tagline">사주로 짓는 바다 위 나만의 섬</p>
            </div>
          </div>
          <p className="mg-auth-desc">
            생년월일시로 사주와 자미두수를 풀이하고, 오행에 맞는 집과 수호 강아지가 있는 나만의 섬을 꾸미는 사주 마을입니다.
          </p>
          <ul className="mg-auth-points">
            <li>
              <span className="mg-auth-point-icon is-wood" aria-hidden="true">
                <Icon name="home" />
              </span>
              <div>
                <b>오행의 집과 수호 강아지</b>
                <small>사주 오행으로 지어지는 집과 일주 수호 강아지가 섬에 자리 잡아요.</small>
              </div>
            </li>
            <li>
              <span className="mg-auth-point-icon is-water" aria-hidden="true">
                <Icon name="sparkle" />
              </span>
              <div>
                <b>사주·자미두수 풀이</b>
                <small>네 기둥과 12궁 명반으로 나만의 이야기를 살펴봐요.</small>
              </div>
            </li>
            <li>
              <span className="mg-auth-point-icon is-earth" aria-hidden="true">
                <Icon name="users" />
              </span>
              <div>
                <b>이웃 마을과 방명록</b>
                <small>궁합 다리로 이웃 섬을 오가며 방명록을 남겨요.</small>
              </div>
            </li>
          </ul>
        </section>

        <section className="mg-auth-card mg-glass">
          <div className="mg-tabs" {...tabs.list}>
            {MODES.map((item) => (
              <button key={item} type="button" {...tabs.tab(item)}>
                {item === 'login' ? '로그인' : '가입하기'}
              </button>
            ))}
          </div>
          <form className="mg-auth-form" onSubmit={submit} {...tabs.panel(mode, { focusable: false })}>
            <label className="mg-label">
              아이디
              <input
                className="mg-field"
                name="username"
                required
                minLength={3}
                maxLength={20}
                pattern="[A-Za-z0-9_\-]+"
                title="영문, 숫자, 밑줄(_), 하이픈(-)"
                autoComplete="username"
                // Phone keyboards would capitalise and correct an id.
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
              />
            </label>
            {mode === 'signup' && (
              <label className="mg-label">
                이름
                <input className="mg-field" name="displayName" required maxLength={20} autoComplete="nickname" />
              </label>
            )}
            <label className="mg-label">
              비밀번호
              <input
                className="mg-field"
                name="password"
                type="password"
                required
                minLength={mode === 'signup' ? 10 : 1}
                maxLength={128}
                placeholder={mode === 'signup' ? '10자 이상' : undefined}
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              />
            </label>
            {mode === 'signup' && (
              <label className="mg-label">
                비밀번호 확인
                <input
                  className="mg-field"
                  name="confirmPassword"
                  type="password"
                  required
                  minLength={10}
                  maxLength={128}
                  placeholder="비밀번호를 한 번 더 입력해 주세요"
                  autoComplete="new-password"
                />
              </label>
            )}
            {error && (
              <p className="mg-error" role="alert">
                {error}
              </p>
            )}
            <button className="mg-btn is-primary is-wide" type="submit" disabled={busy}>
              {mode === 'login' ? '로그인' : '가입하고 내 섬 만들기'}
            </button>
          </form>
          <div className="mg-auth-divider" aria-hidden="true">
            <span>또는</span>
          </div>
          <div className="mg-auth-social">
            <button
              className="mg-btn is-wide mg-google-btn"
              type="button"
              disabled={busy}
              onClick={() => void socialSignIn(hasGoogle, 'Google 로그인 설정이 아직 완료되지 않았어요.', authApi.googleStart)}
            >
              <GoogleMark />
              {mode === 'login' ? 'Google로 로그인' : 'Google로 가입하기'}
            </button>
            <button
              className="mg-btn is-wide mg-kakao-btn"
              type="button"
              disabled={busy}
              onClick={() => void socialSignIn(hasKakao, '카카오 로그인 설정이 아직 완료되지 않았어요.', authApi.kakaoStart)}
            >
              <KakaoMark />
              {mode === 'login' ? '카카오로 로그인' : '카카오로 가입하기'}
            </button>
          </div>
        </section>
      </div>
    </main>
  );
}
