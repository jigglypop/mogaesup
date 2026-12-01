import { act } from 'react';

import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Credentials, Registration, User } from '../../api/types';
import { mount, type } from '../../__tests__/mount';
import { AuthProvider, SESSION_MARK } from '../../auth/AuthProvider';
import { expireSession, setSessionOwner, trackUnsaved } from '../../auth/sessionWork';
import { AuthPage } from '../AuthPage';

const { me, login, register, logout, googleAvailable, googleStart, kakaoAvailable, kakaoStart } = vi.hoisted(() => ({
  me: vi.fn<() => Promise<{ user: User | null }>>(),
  login: vi.fn<(body: Credentials) => Promise<{ user: User }>>(),
  register: vi.fn<(body: Registration) => Promise<{ user: User }>>(),
  logout: vi.fn<() => Promise<void>>(),
  googleAvailable: vi.fn(async () => ({ available: false })),
  googleStart: vi.fn<(next: string | null) => Promise<{ url: string }>>(),
  kakaoAvailable: vi.fn(async () => ({ available: false })),
  kakaoStart: vi.fn<(next: string | null) => Promise<{ url: string }>>(),
}));
vi.mock('../../api/endpoints', () => ({
  authApi: { me, login, register, logout, googleAvailable, googleStart, kakaoAvailable, kakaoStart },
}));

const mogae: User = { id: 'u1', username: 'mogae', displayName: '모개', role: 'user' };

function Where() {
  const { pathname, search } = useLocation();
  return <p className="where">{`${pathname}${search}`}</p>;
}

const open = (entry: string) =>
  mount(
    <AuthProvider>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/" element={<AuthPage />} />
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>
    </AuthProvider>,
  );
const where = (container: HTMLElement) => container.querySelector('.where')?.textContent;

describe('로그인 화면에서 돌아가는 곳', () => {
  afterEach(() => {
    me.mockReset();
    login.mockReset();
    setSessionOwner(null);
  });

  it('로그인하면 로그인 링크가 실어 온 next로 돌아간다', async () => {
    me.mockResolvedValueOnce({ user: null });
    login.mockResolvedValueOnce({ user: mogae });
    const { container, unmount } = await open(`/?next=${encodeURIComponent('/@mogae/edit')}`);
    await type(container.querySelector<HTMLInputElement>('input[name=username]')!, 'mogae');
    await type(container.querySelector<HTMLInputElement>('input[name=password]')!, 'password');
    await act(async () => {
      container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(login).toHaveBeenCalledWith({ username: 'mogae', password: 'password' });
    expect(where(container)).toBe('/@mogae/edit');
    await unmount();
  });

  it('이미 로그인한 방문자는 next로 바로 간다', async () => {
    me.mockResolvedValueOnce({ user: mogae });
    const { container, unmount } = await open(`/?next=${encodeURIComponent('/character?look=1')}`);
    expect(where(container)).toBe('/character?look=1');
    await unmount();
  });

  it('Google에서 로그인해 돌아오면 같은 브라우저의 다른 탭에도 새 세션을 알린다', async () => {
    me.mockResolvedValueOnce({ user: mogae });
    const before = localStorage.getItem(SESSION_MARK);
    const { container, unmount } = await open('/?google=signed_in');
    expect(where(container)).toBe('/@mogae');
    expect(localStorage.getItem(SESSION_MARK)).not.toBe(before);
    await unmount();
  });

  it('Google 로그인이 설정되면 돌아갈 곳을 넘기고 실패 뒤에는 다시 시도할 수 있다', async () => {
    me.mockResolvedValueOnce({ user: null });
    googleAvailable.mockResolvedValueOnce({ available: true });
    googleStart.mockRejectedValueOnce(new Error('로그인 실패'));
    const { container, unmount } = await open('/?next=%2F%40mogae');
    const google = [...container.querySelectorAll('button')].find((button) => button.textContent?.trim() === 'Google로 로그인');
    expect(google).toBeDefined();
    await act(async () => google!.click());
    expect(googleStart).toHaveBeenCalledWith('/@mogae');
    expect(google!.disabled).toBe(false);
    expect(container.querySelector('[role="alert"]')).not.toBeNull();
    const signupTab = [...container.querySelectorAll('button')].find((button) => button.textContent?.trim() === '가입하기');
    await act(async () => signupTab!.click());
    const googleSignup = [...container.querySelectorAll('button')].find((button) => button.textContent?.trim() === 'Google로 가입하기');
    expect(googleSignup).toBeDefined();
    await unmount();
  });

  it('카카오 로그인이 설정되면 돌아갈 곳을 넘기고 완료 후 새 세션을 알린다', async () => {
    me.mockResolvedValueOnce({ user: null });
    kakaoAvailable.mockResolvedValueOnce({ available: true });
    kakaoStart.mockRejectedValueOnce(new Error('카카오 실패'));
    const { container, unmount } = await open('/?next=%2F%40mogae');
    const kakao = [...container.querySelectorAll('button')].find((button) => button.textContent?.trim() === '카카오로 로그인');
    expect(kakao).toBeDefined();
    await act(async () => kakao!.click());
    expect(kakaoStart).toHaveBeenCalledWith('/@mogae');
    expect(kakao!.disabled).toBe(false);
    expect(container.querySelector('[role="alert"]')).not.toBeNull();
    const signupTab = [...container.querySelectorAll('button')].find((button) => button.textContent?.trim() === '가입하기');
    await act(async () => signupTab!.click());
    const kakaoSignup = [...container.querySelectorAll('button')].find((button) => button.textContent?.trim() === '카카오로 가입하기');
    expect(kakaoSignup).toBeDefined();
    await unmount();

    me.mockResolvedValueOnce({ user: mogae });
    const before = localStorage.getItem(SESSION_MARK);
    const signed = await open('/?kakao=signed_in');
    expect(where(signed.container)).toBe('/@mogae');
    expect(localStorage.getItem(SESSION_MARK)).not.toBe(before);
    await signed.unmount();
  });

  it('next가 없거나 다른 사이트를 가리키면 내 섬으로 간다', async () => {
    // Including paths that only become another site once normalized: before, these threw inside <Navigate>.
    const away = ['https://evil.example/', '//evil.example', '/.//evil.example', '/%2e//evil.example', '/x/..//evil.example/a'];
    for (const entry of ['/', ...away.map((next) => `/?next=${encodeURIComponent(next)}`)]) {
      me.mockResolvedValueOnce({ user: mogae });
      const { container, unmount } = await open(entry);
      expect(where(container)).toBe('/@mogae');
      await unmount();
    }
  });
});

describe('세션이 풀린 계정의 저장하지 못한 편집', () => {
  let go!: (to: string) => void;
  function Go() {
    go = useNavigate();
    return null;
  }
  /** Signed in on the island, then the session lapses and the member goes to sign in again in the same page. */
  const lapsedAtSignIn = async () => {
    me.mockResolvedValueOnce({ user: mogae });
    const view = await mount(
      <AuthProvider>
        <MemoryRouter initialEntries={['/@mogae']}>
          <Go />
          <Routes>
            <Route path="/" element={<AuthPage />} />
            <Route path="*" element={<Where />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>,
    );
    await act(async () => { expireSession(); });
    await act(async () => go('/'));
    return view;
  };
  const submit = async (container: HTMLElement, username: string) => {
    await type(container.querySelector<HTMLInputElement>('input[name=username]')!, username);
    await type(container.querySelector<HTMLInputElement>('input[name=password]')!, 'password');
    await act(async () => {
      container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
  };

  afterEach(() => {
    me.mockReset();
    login.mockReset();
    register.mockReset();
    setSessionOwner(null);
    vi.restoreAllMocks();
  });

  it('다른 계정으로 로그인하면 사라지므로 먼저 묻고, 그만두면 로그인하지 않는다', async () => {
    const { container, unmount } = await lapsedAtSignIn();
    const untrack = trackUnsaved(() => true);
    const ask = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    await submit(container, 'other');
    expect(ask).toHaveBeenCalledTimes(1);
    expect(login).not.toHaveBeenCalled();

    login.mockResolvedValueOnce({ user: { ...mogae, id: 'u2', username: 'other' } });
    await submit(container, 'other');
    expect(ask).toHaveBeenCalledTimes(2);
    expect(login).toHaveBeenCalledWith({ username: 'other', password: 'password' });
    expect(where(container)).toBe('/@other');
    untrack();
    await unmount();
  });

  it('같은 계정으로 다시 로그인하거나 남은 편집이 없으면 묻지 않는다', async () => {
    const ask = vi.spyOn(window, 'confirm');
    const first = await lapsedAtSignIn();
    const untrack = trackUnsaved(() => true);
    login.mockResolvedValueOnce({ user: mogae });
    await submit(first.container, 'Mogae');
    expect(login).toHaveBeenCalledWith({ username: 'mogae', password: 'password' });
    untrack();
    await first.unmount();

    const second = await lapsedAtSignIn();
    login.mockResolvedValueOnce({ user: { ...mogae, id: 'u2', username: 'other' } });
    await submit(second.container, 'other');
    expect(login).toHaveBeenCalledTimes(2);
    expect(ask).not.toHaveBeenCalled();
    await second.unmount();
  });
});

describe('로그인 화면', () => {
  afterEach(() => {
    me.mockReset();
    register.mockReset();
  });

  it('로그인과 가입 말고 다른 곳으로 가는 길은 없다', async () => {
    me.mockResolvedValueOnce({ user: null });
    const { container, unmount } = await open('/');
    expect(container.querySelector('form')).not.toBeNull();
    expect(container.querySelector('input[name=confirmPassword]')).toBeNull();
    expect(container.querySelectorAll('a')).toHaveLength(0);
    expect([...container.querySelectorAll('button')].map((button) => button.textContent?.trim())).toEqual([
      '로그인',
      '가입하기',
      '로그인',
      'Google로 로그인',
      '카카오로 로그인',
    ]);
    await unmount();
  });

  it('가입할 때는 비밀번호를 두 번 입력해 같아야 가입된다', async () => {
    me.mockResolvedValueOnce({ user: null });
    register.mockResolvedValueOnce({ user: mogae });
    const { container, unmount } = await open('/');
    const signupTab = [...container.querySelectorAll('button')].find((button) => button.textContent?.trim() === '가입하기');
    await act(async () => signupTab!.click());

    await type(container.querySelector<HTMLInputElement>('input[name=username]')!, 'mogae');
    await type(container.querySelector<HTMLInputElement>('input[name=displayName]')!, '모개');
    await type(container.querySelector<HTMLInputElement>('input[name=password]')!, 'password1234');
    await type(container.querySelector<HTMLInputElement>('input[name=confirmPassword]')!, 'different1234');
    await act(async () => {
      container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(register).not.toHaveBeenCalled();
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('비밀번호가 서로 달라요.');

    await type(container.querySelector<HTMLInputElement>('input[name=confirmPassword]')!, 'password1234');
    await act(async () => {
      container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(register).toHaveBeenCalledWith({ username: 'mogae', displayName: '모개', password: 'password1234' });
    expect(where(container)).toBe('/@mogae');
    await unmount();
  });
});
