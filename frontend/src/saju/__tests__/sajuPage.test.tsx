import { act, Children, isValidElement, useImperativeHandle, type ComponentProps, type ReactNode, type Ref } from 'react';

import { MemoryRouter, Route, Routes, useLocation, useParams } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiRequestError } from '../../api/client';
import { careApi, plantStage, type HomeCare } from '../care';
import { christmasApi } from '../christmas';
import { SELF } from '../live';
import { CareGarden } from '../scene/CareGarden';
import { DecorLayer } from '../scene/Decor';
import { Walkers } from '../scene/Walkers';
import type { DecorItem, HomeView, Ilchon, IlchonStatus, SajuVillage, User } from '../../api/types';
import { mount, type } from '../../__tests__/mount';
import type { StageFlag } from '../scene/Flag';
import { frameOf, type Frame, type Inset } from '../scene/frames';
import type { ActorModels, MogaesupPetInfo } from '../scene/mogaesupWorldScene';
import type { StageBridge, StageHandle, StageHome } from '../scene/Stage';
import { FLAG_SPOT, PLOT_REACH } from '../village';
import { personOf } from './people';

type StageProps = {
  ref?: Ref<StageHandle>;
  homes: StageHome[];
  bridges: StageBridge[];
  frame: Frame;
  inset?: Inset;
  flag?: StageFlag | null;
  focus: string | null;
  onVisit: (id: string) => void;
  pins?: ReactNode;
  decor?: ReactNode;
  activePet?: MogaesupPetInfo | null;
  actorModels?: ActorModels;
  guardianAway?: boolean;
  onWalk?: (spot: { x: number; z: number }, twice: boolean) => void;
  follow?: () => readonly [number, number, number] | null;
};
const { stage, api } = vi.hoisted(() => ({
  stage: { props: null as StageProps | null, zooms: [] as number[] },
  api: {
    realtimeTicket: vi.fn(),
    breeds: vi.fn(),
    adopt: vi.fn(),
    updatePet: vi.fn(),
    releasePet: vi.fn(),
    mine: vi.fn(),
    get: vi.fn(),
    visit: vi.fn(),
    village: vi.fn(),
    save: vi.fn(),
    remove: vi.fn(),
    reading: vi.fn(),
    read: vi.fn(),
    picture: vi.fn(),
    draw: vi.fn(),
    decor: vi.fn(),
    placeDecor: vi.fn(),
    giveFlag: vi.fn(),
    giveGift: vi.fn(),
    dropFlag: vi.fn(),
    ilchons: vi.fn(),
    requests: vi.fn(),
    status: vi.fn(),
  },
}));

// The canvas needs WebGL; the page around it is what is looked at here.
vi.mock('../scene/Stage', () => ({
  Stage: (props: StageProps) => {
    stage.props = props;
    useImperativeHandle(props.ref, () => ({ zoomBy: (factor: number) => void stage.zooms.push(factor), focusItem: () => undefined, followSubject: () => undefined, resetView: () => undefined }), []);
    return <div className="stage">{props.pins}</div>;
  },
}));
vi.mock('../scene/Snapshot', () => ({ Snapshot: () => null }));
vi.mock('../../shell/Shell', () => ({
  PageShell: ({ title, children }: { title: ReactNode; children: ReactNode }) => <div data-shell={String(title)}>{children}</div>,
  Brand: () => <b className="brand">모개숲</b>,
  TopActions: ({ children }: { children?: ReactNode }) => <div className="top-actions">{children}</div>,
  initialOf: (name: string) => name.slice(0, 1),
  toneOf: () => '0',
  REQUESTS_CHANGED: 'mogaesup:requests',
}));
vi.mock('../../minihome/Guestbook', () => ({ Guestbook: ({ username }: { username: string }) => <p className="guestbook">{username}</p> }));
vi.mock('../../api/endpoints', () => ({
  authApi: { realtimeTicket: api.realtimeTicket },
  petApi: { breeds: api.breeds, adopt: api.adopt, update: api.updatePet, release: api.releasePet },
  homeApi: { mine: api.mine, get: api.get, visit: api.visit },
  sajuApi: { village: api.village, save: api.save, remove: api.remove, reading: api.reading, read: api.read, picture: api.picture, draw: api.draw, decor: api.decor, placeDecor: api.placeDecor, giveFlag: api.giveFlag, giveGift: api.giveGift, dropFlag: api.dropFlag },
  socialApi: { ilchons: api.ilchons, requests: api.requests, status: api.status, guestbook: () => Promise.resolve({ entries: [], total: 0, nextBefore: null }) },
}));
let auth: { status: 'anonymous' | 'signedIn'; user: User | null } = { status: 'anonymous', user: null };
vi.mock('../../auth/AuthProvider', () => ({ useAuth: () => auth, useOptionalAuth: () => null }));

const { default: SajuPage } = await import('../SajuPage');

const sol: User = { id: 'u-sol', username: 'sol', displayName: '모개', role: 'user' };
const noeul: User = { id: 'u-noeul', username: 'noeul', displayName: '노을이', role: 'user' };
const home = (id: string) => ({ name: personOf(id).name, birth: personOf(id).birth });
const around = (id: string, neighbour: boolean) => ({ user: { id: `u-${id}`, username: id, displayName: personOf(id).name, emoji: '😊' }, saju: home(id), neighbour });
const view = (isOwner: boolean): HomeView => ({
  isOwner,
  visits: { today: 3, total: 12 },
  profile: { ownerId: 'u-sol', username: 'sol', ownerName: '모개', title: '', statusMessage: '', mood: 0, minime: 'man', emoji: '😊', visibility: 'public', updatedAt: '2026-11-01T00:00:00Z' },
});
const standing = (relation: IlchonStatus['relation']): IlchonStatus => ({
  relation,
  ilchon: relation === 'ilchon' ? { user: { id: 'u-sol', username: 'sol', displayName: '모개', emoji: '😊' }, name: '옆집', theirName: '앞집', since: '2026-11-01T00:00:00Z' } : null,
  request: null,
});
const ilchons = (count: number): Ilchon[] =>
  Array.from({ length: count }, (_, index) => ({ user: { id: `u-n${index}`, username: `n${index}`, displayName: `이웃${index}`, emoji: '😊' }, name: '이웃', theirName: '이웃', since: '2026-11-01T00:00:00Z' }));

function Page() {
  const { slug = '', '*': rest = '' } = useParams();
  return <SajuPage key={slug} username={slug.slice(1)} rest={rest} />;
}
function Where() {
  const { pathname, search } = useLocation();
  return <output>{pathname + search}</output>;
}
const settle = () => act(async () => { for (let round = 0; round < 5; round++) await new Promise((done) => setTimeout(done, 0)); });
/** The frame of the 섬's own home alone, close up: what its home shows. */
const alone = () => frameOf([stage.props!.homes[0]!]);

function layerProps<T extends typeof CareGarden | typeof Walkers | typeof DecorLayer>(component: T) {
  const decor = stage.props?.decor;
  if (!isValidElement<{ children: ReactNode }>(decor)) return undefined;
  for (const node of Children.toArray(decor.props.children)) {
    if (isValidElement<ComponentProps<T>>(node) && node.type === component) return node.props;
  }
  return undefined;
}

describe('섬 화면', () => {
  /** What the server holds: each member's village by username. */
  let villages: Record<string, SajuVillage>;

  beforeEach(() => {
    // Out of season: no tree stands on the 섬 (the tree has tests of its own).
    vi.spyOn(christmasApi, 'read').mockResolvedValue(null);
    vi.spyOn(careApi, 'read').mockResolvedValue({ nextDayAt: new Date(Date.now() + 3600_000).toISOString(), pet: null, plant: null, lastHarvest: null });
    api.realtimeTicket.mockResolvedValue({ user: { id: 'offline' } });
    api.breeds.mockResolvedValue({ breeds: [] });
    localStorage.clear();
    stage.props = null;
    stage.zooms = [];
    api.decor.mockResolvedValue({ items: [], flags: [], character: null });
    auth = { status: 'signedIn', user: sol };
    villages = { sol: { saju: home('sol'), village: [around('noeul', true), around('bori', false)] }, noeul: { saju: home('noeul'), village: [around('sol', true)] } };
    api.mine.mockImplementation(async () => view(true));
    api.get.mockImplementation(async () => view(false));
    api.visit.mockResolvedValue(null);
    api.village.mockImplementation(async (username: string) => villages[username] ?? { saju: null, village: [] });
    api.ilchons.mockResolvedValue({ ilchons: [] });
    api.requests.mockResolvedValue({ received: [], sent: [] });
    api.status.mockResolvedValue(standing('none'));
    // Nothing written or drawn yet; asked for, it is on its way (readingCards.test.tsx follows it further).
    api.reading.mockResolvedValue({ status: 'none' });
    api.picture.mockResolvedValue({ status: 'none' });
    api.read.mockResolvedValue({ status: 'pending', since: '2026-11-15T00:00:00Z' });
    api.draw.mockResolvedValue({ status: 'pending', since: '2026-11-15T00:00:00Z' });
    vi.spyOn(Math, 'random').mockReturnValue(0);
  });
  afterEach(() => {
    localStorage.clear();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.resetAllMocks();
  });

  const open = async (path: string) => {
    const mounted = await mount(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/:slug/*" element={<Page />} />
        </Routes>
        <Where />
      </MemoryRouter>,
    );
    await settle();
    // ZiweiPanel is lazy. Timer turns alone don't guarantee its module has resolved.
    if (path.includes('view=ziwei')) await act(async () => { await vi.dynamicImportSettled(); });
    return mounted;
  };
  const where = (container: HTMLElement) => container.querySelector('output')!.textContent;
  const link = (container: HTMLElement, label: string) => [...container.querySelectorAll('a')].find((anchor) => anchor.textContent?.trim() === label);
  const button = (container: HTMLElement, label: string) => [...container.querySelectorAll('button')].find((item) => item.textContent?.trim() === label);
  const field = (container: HTMLElement, name: string) => container.querySelector<HTMLInputElement>(`input[name=${name}]`)!;
  const menu = (container: HTMLElement) =>
    [...container.querySelectorAll('.mg-saju-menu a')].map((anchor) => `${anchor.textContent}${anchor.getAttribute('aria-current') ? '*' : ''} ${anchor.getAttribute('href')}`);
  const pins = (container: HTMLElement) =>
    [...container.querySelectorAll<HTMLAnchorElement>('.mg-saju-pin')].map((pin) => `${pin.dataset['pin']} ${pin.getAttribute('href')} ${pin.textContent}`);

  it.each(['user', 'admin'] as const)('%s가 내 섬을 열면 내 수호견이 걷고, 두 번 누르면 뛰고, 카메라가 따라간다', async (role) => {
    auth = { status: 'signedIn', user: { ...sol, role } };
    const page = await open('/@sol');
    try {
      const walkers = layerProps(Walkers);
      expect(walkers?.own).toBeTruthy();
      expect(walkers?.name).toBe(sol.displayName);
      expect(stage.props?.guardianAway).toBe(true);
      expect(layerProps(CareGarden)?.targetRef).toBe(walkers!.control);
      stage.props!.onWalk!({ x: 2, z: -1 }, false);
      expect(walkers!.control.current).toMatchObject({ goal: [2, 0, -1], run: false });
      stage.props!.onWalk!({ x: -3, z: 4 }, true);
      expect(walkers!.control.current).toMatchObject({ goal: [-3, 0, 4], run: true });
      walkers!.control.current.at = [-1, 0, 2];
      expect(stage.props!.follow!()).toEqual([-1, 0, 2]);
    } finally {
      await page.unmount();
    }
  });

  it('트리는 한 번만 그리고 원래 보트는 승하선 내내 유지한다', async () => {
    const descriptor = Object.getOwnPropertyDescriptor(navigator, 'gpu');
    Object.defineProperty(navigator, 'gpu', { value: {}, configurable: true });
    const now = Date.now();
    vi.mocked(christmasApi.read).mockResolvedValue({
      season: 2026, phase: 'open', slots: 1, left: 0, gifts: [],
      opensAt: new Date(now - 1000).toISOString(), hangUntil: new Date(now - 1000).toISOString(),
      endsAt: new Date(now + 86400_000).toISOString(),
    });
    let page: Awaited<ReturnType<typeof mount>> | undefined;
    try {
      page = await open('/@sol');
      expect(stage.props?.actorModels).toEqual({ tree: false, care: false, boat: true });
      const stageElement = page.container.querySelector<HTMLElement>('.stage')!;
      await act(async () => {
        stageElement.classList.add('mg-saju-canvas');
        stageElement.dataset['drawn'] = 'sol';
      });
      await settle();
      await act(async () => button(page!.container, '배 타기')!.click());
      expect(stage.props?.actorModels).toEqual({ tree: false, care: false, boat: true });
      await act(async () => button(page!.container, '해변으로 돌아오기')!.click());
      expect(stage.props?.actorModels?.boat).toBe(true);
      await page.unmount();
      auth = { status: 'anonymous', user: null };
      page = await open('/@sol');
      expect(stage.props?.actorModels?.boat).toBe(true);
      expect(stage.props?.decor).toBeDefined();
    } finally {
      await page?.unmount();
      if (descriptor) Object.defineProperty(navigator, 'gpu', descriptor);
      else Reflect.deleteProperty(navigator, 'gpu');
    }
  });

  it('사진과 캐릭터가 없는 공개 섬의 일반 장식도 손님에게 한 번씩 표시한다', async () => {
    const descriptor = Object.getOwnPropertyDescriptor(navigator, 'gpu');
    Object.defineProperty(navigator, 'gpu', { value: {}, configurable: true });
    auth = { status: 'anonymous', user: null };
    const items: DecorItem[] = [
      { id: 'bench-a', kind: 'prop', ref: 'bench', x: 1, z: 5, turn: 0 },
      { id: 'bench-b', kind: 'prop', ref: 'bench', x: 4, z: 5, turn: 1 },
    ];
    api.decor.mockResolvedValue({ items, flags: [], character: null });
    let page: Awaited<ReturnType<typeof mount>> | undefined;
    try {
      page = await open('/@sol');
      expect(layerProps(DecorLayer)?.items).toEqual(items);
      expect(layerProps(Walkers)?.own).toBeTruthy();
      expect(stage.props?.guardianAway).toBe(true);
      expect(stage.props?.actorModels).toEqual({ tree: false, care: false, boat: true });
    } finally {
      await page?.unmount();
      if (descriptor) Object.defineProperty(navigator, 'gpu', descriptor);
      else Reflect.deleteProperty(navigator, 'gpu');
    }
  });

  it('로그인한 방문자는 자신의 수호견을, 비로그인 손님은 섬의 수호견 한 마리를 로컬로 조작한다', async () => {
    auth = { status: 'signedIn', user: noeul };
    const visitor = await open('/@sol');
    try {
      expect(layerProps(Walkers)?.name).toBe(noeul.displayName);
      expect(layerProps(Walkers)?.own).toBeTruthy();
      expect(stage.props?.onWalk).toBeTypeOf('function');
    } finally {
      await visitor.unmount();
    }
    auth = { status: 'anonymous', user: null };
    const guest = await open('/@sol');
    try {
      const dog = layerProps(Walkers);
      expect(dog?.own).toBeTruthy();
      expect(stage.props?.guardianAway).toBe(true);
      expect(dog?.room.connected).toBe(false);
      stage.props!.onWalk!({x: 1, z: 34}, false);
      expect(dog!.control.current.goal).toEqual([1,0,34]);
      dog!.control.current.at = [1,0,34];
      expect(stage.props?.follow?.()).toEqual([1,0,34]);
    } finally {
      await guest.unmount();
    }
  });

  it('입양과 돌봄 결과가 마당과 패널에 같이 표시되고 손님은 바꿀 수 없다', async () => {
    const nextDayAt = new Date(Date.now() + 3600_000).toISOString();
    let saved: HomeCare = { nextDayAt, pet: null, plant: null, lastHarvest: null };
    const breed = { id: 'shiba-inu', label: '시바견', emoji: '🐶', modelUrl: '/gltf/pets/shiba-inu.glb', thumbnailUrl: null };
    vi.mocked(careApi.read).mockImplementation(async () => saved);
    api.breeds.mockResolvedValue({ breeds: [breed] });
    api.adopt.mockImplementation(async ({ name }: { name: string }) => {
      saved = { ...saved, pet: { ...breed, id: 'pet-a', name, breed: breed.label, fedToday: false, pattedToday: false, careDays: 0 } };
      return { pet: saved.pet };
    });
    const change = vi.spyOn(careApi, 'change').mockImplementation(async (_, action) => {
      if (action.action === 'feed' || action.action === 'pat') {
        saved = { ...saved, pet: { ...saved.pet!, fedToday: true, pattedToday: action.action === 'pat', careDays: 1 } };
      } else if (action.action === 'plant') {
        saved = { ...saved, plant: { id: 'crop-a', species: action.species, wateredDays: 0, wateredToday: false } };
      } else if (action.action === 'water') {
        saved = { ...saved, plant: { ...saved.plant!, wateredDays: 1, wateredToday: true } };
      }
      return saved;
    });
    const own = await open('/@sol');
    // 식물은 홈 탭에서 심고 물을 준다.
    for (const label of ['씨앗 심기', '물 주기']) {
      await act(async () => button(own.container, label)!.click());
      await settle();
    }
    expect(change).toHaveBeenCalledWith(sol.id, { action: 'water', plantId: 'crop-a' });
    expect(button(own.container, '물 주기')?.disabled).toBe(true);
    expect(own.container.textContent).toContain('새싹');

    // 펫은 좌측 독립 '펫' 탭과 좌측 슬라이드 패널에서 입양하고 돌본다.
    const leftPetTab = own.container.querySelector<HTMLButtonElement>('[data-pet-tab]')!;
    expect(leftPetTab).not.toBeNull();
    await act(async () => leftPetTab.click());
    await settle();
    const petPanel = own.container.querySelector<HTMLElement>('.mg-saju-pet-panel')!;
    expect(petPanel.hidden).toBe(false);
    await type(petPanel.querySelector<HTMLInputElement>('[aria-label="이름"]')!, '소금');
    for (const label of ['입양하기', '먹이 주기', '쓰다듬기']) {
      await act(async () => button(petPanel, label)!.click());
      await settle();
    }
    expect(api.adopt).toHaveBeenCalledWith({ expectedOwnerId: sol.id, name: '소금', breedId: 'shiba-inu', home: { x: 0, z: 0 } });
    expect(change).toHaveBeenCalledWith(sol.id, { action: 'feed', petId: 'pet-a' });
    expect(change).toHaveBeenCalledWith(sol.id, { action: 'pat', petId: 'pet-a' });
    expect(button(petPanel, '먹이 주기')?.disabled).toBe(true);
    expect(layerProps(CareGarden)?.care).toEqual(saved);
    expect(stage.props?.actorModels?.care).toBe(true);
    expect(stage.props?.activePet?.modelUrl).toBe(breed.modelUrl);
    await act(async () => own.container.querySelector<HTMLButtonElement>('.mg-saju-pet-panel-close')!.click());
    expect(petPanel.hidden).toBe(true);
    expect(layerProps(CareGarden)?.care.pet?.modelUrl).toBe(breed.modelUrl);
    expect(stage.props?.activePet?.modelUrl).toBe(breed.modelUrl);
    await own.unmount();
    auth = { status: 'signedIn', user: noeul };
    const guest = await open('/@sol?view=pet');
    const guestPetPanel = guest.container.querySelector<HTMLElement>('.mg-saju-pet-panel')!;
    expect(guestPetPanel.hidden).toBe(false);
    expect(guestPetPanel.textContent).toContain('소금');
    expect(button(guest.container, '물 주기')).toBeUndefined();
    expect(button(guestPetPanel, '먹이 주기')).toBeUndefined();
    expect(guestPetPanel.querySelector('[data-pet-manage]')).toBeNull();
    expect(guestPetPanel.querySelector('[data-pet-rename]')).toBeNull();
    expect(guestPetPanel.querySelector('[data-genetics-toggle]')).toBeNull();
    expect(guestPetPanel.querySelector('[data-flypet-clicker="reward"]')).toBeNull();
    expect(guestPetPanel.querySelector('[data-pet-mount-toggle]')).toBeNull();
    expect(saved.plant?.wateredDays).toBe(1);
    expect(layerProps(CareGarden)?.care.plant?.wateredDays).toBe(1);
    await guest.unmount();
  });

  it('좌측 펫 패널에서 강아지 전용 입양·부르기 모션·이름 변경·다른 강아지 탑재·동료 초대를 수행하며 고양이/새·배고픔/배변 조절·뇌 X-Ray·떠나보내기는 노출하지 않는다', async () => {
    const nextDayAt = new Date(Date.now() + 3600_000).toISOString();
    let saved: HomeCare = { nextDayAt, pet: null, plant: null, lastHarvest: null };
    const breeds = [
      { id: 'shiba-inu', species: 'dog' as const, label: '시바견', emoji: '🐶', modelUrl: '/gltf/pets/shiba-inu.glb', thumbnailUrl: null },
      { id: 'bichon-frise', species: 'dog' as const, label: '비숑 프리제', emoji: '🐶', modelUrl: '/gltf/pets/bichon-frise.glb', thumbnailUrl: null },
      { id: 'cheese-tabby', species: 'cat' as const, label: '치즈태비', emoji: '🐱', modelUrl: '/gltf/pets/cheese-tabby.glb', thumbnailUrl: null },
      { id: 'sparrow', species: 'bird' as const, label: '참새', emoji: '🐦', modelUrl: '/gltf/pets/sparrow.glb', thumbnailUrl: null },
    ];
    vi.mocked(careApi.read).mockImplementation(async () => saved);
    api.breeds.mockResolvedValue({ breeds });
    api.adopt.mockImplementation(async ({ breedId, name }: { breedId: string; name: string }) => {
      const picked = breeds.find((b) => b.id === breedId) ?? breeds[0]!;
      saved = {
        ...saved,
        pet: {
          id: 'pet-dog-1',
          name,
          breed: picked.label,
          species: picked.species,
          modelUrl: picked.modelUrl,
          thumbnailUrl: null,
          emoji: picked.emoji,
          fedToday: false,
          pattedToday: false,
          careDays: 0,
        },
      };
      return { pet: saved.pet };
    });
    api.updatePet.mockImplementation(async ({ name }: { name: string }) => {
      saved = { ...saved, pet: { ...saved.pet!, name } };
      return { pet: saved.pet };
    });
    const own = await open('/@sol?view=pet');
    // 펫 탭은 우측 메뉴에서 빠져 좌측 독립 패널(.mg-saju-pet-panel)로 분리됐다.
    expect(menu(own.container)).toEqual(['홈* /@sol', '사주보기 /@sol?view=chart', '자미두수 /@sol?view=ziwei', '마을 /@sol/village']);
    const petPanel = own.container.querySelector<HTMLElement>('.mg-saju-pet-panel')!;
    expect(petPanel).not.toBeNull();
    expect(petPanel.hidden).toBe(false);
    expect(own.container.querySelector('.mg-saju-world')?.classList.contains('has-pet-panel')).toBe(true);
    // Trimmed bottom dock: no redundant pet shortcut and no call button until a pet is adopted.
    expect(own.container.querySelector('[data-dock-pet]')).toBeNull();
    expect(own.container.querySelector('[data-dock-call]')).toBeNull();

    // Dogs only: cats & birds are filtered out of adoption choices
    expect(button(petPanel, '고양이')).toBeUndefined();
    expect(button(petPanel, '새')).toBeUndefined();
    expect(petPanel.textContent).not.toContain('치즈태비');
    expect(petPanel.textContent).not.toContain('참새');

    // Adopt 비숑 프리제
    const bichonBtn = Array.from(petPanel.querySelectorAll<HTMLButtonElement>('[role="radio"]')).find((el) =>
      el.textContent?.includes('비숑 프리제'),
    )!;
    await act(async () => bichonBtn.click());
    await type(petPanel.querySelector<HTMLInputElement>('[aria-label="이름"]')!, '구름');
    await act(async () => button(petPanel, '입양하기')!.click());
    await settle();
    expect(api.adopt).toHaveBeenCalledWith({ expectedOwnerId: sol.id, name: '구름', breedId: 'bichon-frise', home: { x: 0, z: 0 } });
    // Compact quick-call button appears on the dock once adopted.
    expect(own.container.querySelector('[data-dock-call]')?.textContent).toContain('부르기');

    // The call turns the owner's character toward the pet and shows the wave, ripple and balloon.
    await act(async () => petPanel.querySelector<HTMLButtonElement>('[data-flypet-action="1"]')!.click());
    await settle();
    expect(stage.props?.activePet?.name).toBe('구름');
    const walkers = layerProps(Walkers)!;
    expect(walkers.control.current.asked?.action).toBe('wave');
    expect(walkers.control.current.callPulseAt).toBeGreaterThan(0);
    expect(walkers.control.current.face).toHaveLength(2);
    expect(walkers.room.said.get(SELF)?.text).toBe('구름, 이리 와!');

    // Open 관리 drawer: rename pet inline and confirm "떠나보내기" is completely absent!
    await act(async () => petPanel.querySelector<HTMLButtonElement>('[data-pet-manage]')!.click());
    expect(petPanel.querySelector('[data-pet-release]')).toBeNull();
    expect(petPanel.textContent).not.toContain('떠나보내기');
    await act(async () => petPanel.querySelector<HTMLButtonElement>('[data-pet-rename]')!.click());
    await type(petPanel.querySelector<HTMLInputElement>('[aria-label="새 이름"]')!, '망고');
    await act(async () => button(petPanel, '저장')!.click());
    await settle();
    expect(api.updatePet).toHaveBeenCalledWith({ name: '망고', expectedOwnerId: sol.id, petId: 'pet-dog-1' });
    expect(petPanel.textContent).toContain('망고');

    // Streamlined 2-tab island pet panel: 교감·대화 & 유전자·관리 only (no manual hunger/bladder sliders, no X-Ray!)
    expect(petPanel.querySelector('[data-pet-subtab="interact"]')).not.toBeNull();
    expect(petPanel.querySelector('[data-pet-subtab="genetics"]')).not.toBeNull();
    expect(petPanel.querySelector('[data-pet-subtab="care"]')).toBeNull();
    expect(petPanel.querySelector('[data-pet-subtab="xray"]')).toBeNull();
    expect(petPanel.querySelector('[aria-label="배고픔 수치"]')).toBeNull();
    expect(petPanel.querySelector('[aria-label="배변 수치"]')).toBeNull();
    expect(petPanel.querySelector('[data-lang-mode="pure"]')?.getAttribute('aria-pressed')).toBe('true');
    expect(petPanel.querySelector('[data-flypet-extra="absent"]')).not.toBeNull();
    expect(petPanel.querySelector('[data-stage5-toggle]')).not.toBeNull();

    // Open 유전자·관리 sub-tab and invite an island peer dog
    await act(async () => petPanel.querySelector<HTMLButtonElement>('[data-genetics-toggle]')!.click());
    expect(petPanel.querySelector('[data-flypet-save]')).not.toBeNull();
    await act(async () => petPanel.querySelector<HTMLButtonElement>('[data-island-peer-toggle]')!.click());
    await settle();
    expect(petPanel.querySelector('[data-island-peer-toggle]')?.getAttribute('aria-pressed')).toBe('true');
    expect(layerProps(CareGarden)?.peerPets).toHaveLength(1);
    expect(layerProps(CareGarden)?.peerPets?.[0]?.species).toBe('dog');

    // Mount an additional dog (웰시 코기) via "+ 다른 펫" drawer -> 2 live dogs in roster!
    await act(async () => petPanel.querySelector<HTMLButtonElement>('[data-pet-mount-toggle]')!.click());
    expect(petPanel.querySelector('[data-mount-species="cat"]')).toBeNull();
    expect(petPanel.querySelector('[data-mount-species="bird"]')).toBeNull();
    await act(async () => petPanel.querySelector<HTMLButtonElement>('[data-catalog-slug="welsh-corgi"]')!.click());
    await type(petPanel.querySelector<HTMLInputElement>('[aria-label="추가할 펫 이름"]')!, '코기');
    await act(async () => petPanel.querySelector<HTMLButtonElement>('[data-mount-add-btn]')!.click());
    await settle();
    expect(petPanel.querySelector('[data-pet-roster]')?.textContent).toContain('망고');
    expect(petPanel.querySelector('[data-pet-roster]')?.textContent).toContain('코기');
    expect(layerProps(CareGarden)?.mountedPets?.map((pet) => pet.name)).toEqual(['망고', '코기']);
    await own.unmount();
  });

  it('물 준 날에 따라 싹, 본잎, 봉오리, 꽃이나 열매로 자란다', () => {
    const stages = (species: 'sunflower' | 'tomato') => [0, 1, 2, 4, 7].map(wateredDays =>
      plantStage({ species, wateredDays }));
    expect(stages('sunflower')).toEqual(['씨앗', '새싹', '본잎', '꽃봉오리', '활짝 핀 해바라기']);
    expect(stages('tomato')[4]).toBe('익은 열매');
  });

  it('다 자란 식물을 수확하면 수확 기록과 씨앗 선택이 남아 새 작물을 심는다', async () => {
    let saved: HomeCare = { nextDayAt: new Date(Date.now() + 3600_000).toISOString(), pet: null, lastHarvest: null,
      plant: { id: 'crop-ripe', species: 'sunflower', wateredDays: 7, wateredToday: true } };
    vi.mocked(careApi.read).mockImplementation(async () => saved);
    api.breeds.mockResolvedValue({ breeds: [] });
    const change = vi.spyOn(careApi, 'change').mockImplementation(async (_, action) => {
      if (action.action === 'harvest') saved = { ...saved, plant: null, lastHarvest: { species: 'sunflower', date: '2026-11-28', today: true } };
      if (action.action === 'plant') saved = { ...saved, plant: { id: 'crop-next', species: action.species, wateredDays: 0, wateredToday: false } };
      return saved;
    });
    const own = await open('/@sol');
    expect(button(own.container, '물 주기')).toBeUndefined();
    await act(async () => button(own.container, '수확하기')!.click());
    expect(change).toHaveBeenCalledWith(sol.id, { action: 'harvest', plantId: 'crop-ripe' });
    expect(own.container.textContent).toContain('오늘 수확 · 해바라기 씨');
    const seeds = own.container.querySelector<HTMLSelectElement>('[aria-label="씨앗 종류"]')!;
    await act(async () => { seeds.value = 'tomato'; seeds.dispatchEvent(new Event('change', { bubbles: true })); });
    await act(async () => button(own.container, '씨앗 심기')!.click());
    expect(change).toHaveBeenCalledWith(sol.id, { action: 'plant', species: 'tomato' });
    expect(own.container.textContent).toContain('방울토마토');
    expect(button(own.container, '물 주기')?.disabled).toBe(false);
    expect(own.container.textContent).toContain('오늘 수확 · 해바라기 씨');
    await own.unmount();
  });

  it('장식을 옮길 때 방과 수호견 위치를 유지하고 이동·점프·카메라 추적만 멈춘다', async () => {
    const closed = vi.fn();
    vi.stubGlobal('WebSocket', class extends EventTarget {
      static OPEN = 1;
      readyState = 1;
      send = vi.fn();
      close = closed;
    });
    api.realtimeTicket.mockResolvedValue({ user: sol, ticket: 'owner-room' });
    const bench: DecorItem = { id: 'bench', kind: 'prop', ref: 'bench', x: 2, z: 4, turn: 0 };
    api.decor.mockResolvedValue({ items: [bench], flags: [], character: null });
    api.placeDecor.mockImplementation(async ({ items }: { items: DecorItem[] }) => ({ items, flags: [], character: null }));
    const page = await open('/@sol');
    try {
      const stageNow = () => stage.props as StageProps & { onSelectItem: (id: string) => void; onPlace: (spot: { x: number; z: number }) => void };
      const before = layerProps(Walkers)!;
      const position = [3, 0, -5] as const;
      before.control.current.at = position;
      stageNow().onWalk!({ x: 8, z: 2 }, true);
      expect(before.control.current.goal).toEqual([8, 0, 2]);
      const jump = () => document.body.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', bubbles: true, cancelable: true }));
      await act(async () => stageNow().onSelectItem(bench.id));
      await act(async () => button(page.container, '옮기기')!.click());
      const during = layerProps(Walkers)!;
      expect(during.own).toBe(before.own);
      expect(during.control).toBe(before.control);
      expect(during.control.current).toMatchObject({ at: position, goal: null, run: false });
      expect(stageNow().guardianAway).toBe(true);
      expect(stageNow().follow).toBeUndefined();
      expect(stageNow().onWalk).toBeUndefined();
      expect(jump()).toBe(true);
      expect(during.control.current.asked).toBeNull();
      await act(async () => stageNow().onPlace({ x: 7, z: 1 }));
      expect(layerProps(Walkers)?.control).toBe(before.control);
      expect(stageNow().follow!()).toBe(position);
      expect(stageNow().onWalk).toBeTypeOf('function');
      expect(jump()).toBe(false);
      expect(before.control.current.asked?.action).toBe('jump');
      expect(api.realtimeTicket).toHaveBeenCalledTimes(1);
      expect(closed).not.toHaveBeenCalled();
    } finally {
      await page.unmount();
    }
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it('벤치 두 개 중 섬에서 고른 한 개만 염색하고 크기와 자리를 바꾼 뒤 삭제한다', async () => {
    const first: DecorItem = { id: 'bench-one', kind: 'prop', ref: 'bench', x: -2, z: 4, turn: 0 };
    const second = { ...first, id: 'bench-two', x: 2 };
    let items = [first, second];
    api.decor.mockImplementation(async () => ({ items, flags: [], character: null }));
    api.placeDecor.mockImplementation(async (body: { items: DecorItem[] }) => {
      items = body.items;
      return { items, flags: [], character: null };
    });
    const { container, unmount } = await open('/@sol');
    const editorStage = () => stage.props as StageProps & { onSelectItem: (id: string) => void; onPlace: (spot: { x: number; z: number }) => void };
    const tabs = [...container.querySelectorAll<HTMLButtonElement>('.mg-decor-tabs [role=tab]')];
    await act(async () => tabs[0]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })));
    expect(tabs[1]!.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(tabs[1]);
    await act(async () => editorStage().onSelectItem('bench-two'));
    expect(tabs[0]!.getAttribute('aria-selected')).toBe('true');
    expect(container.querySelector('.mg-decor-inspector h3')?.textContent).toBe('벤치 2번');
    await act(async () => button(container, '와인')!.click());
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="크기 키우기"]')!.click());
    await act(async () => button(container, '옮기기')!.click());
    await act(async () => editorStage().onPlace({ x: 8, z: -1 }));
    expect(items).toEqual([first, { ...second, x: 8, z: -1, color: '#72253e', scale: 1.25 }]);
    await act(async () => button(container, '벤치 1번')!.click());
    expect(container.querySelector('.mg-decor-inspector h3')?.textContent).toBe('벤치 1번');
    await act(async () => button(container, '벤치 2번')!.click());
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="벤치 2번 삭제"]')!.click());
    expect(items).toEqual([first]);
    await unmount();
  });

  it('색 저장이 느려도 다음 크기 변경을 순서대로 저장하고 거절된 크기만 되돌린다', async () => {
    const bench: DecorItem = { id: 'bench', kind: 'prop', ref: 'bench', x: 1, z: 2, turn: 0 };
    const layout = { items: [bench], flags: [], character: null };
    api.decor.mockResolvedValue(layout);
    let finish!: () => void;
    api.placeDecor.mockImplementationOnce(({ items }: { items: DecorItem[] }) => new Promise((done) => {
      finish = () => done({ ...layout, items });
    }));
    api.placeDecor.mockRejectedValueOnce(new Error('failed'));
    const { container, unmount } = await open('/@sol');
    await act(async () => container.querySelector<HTMLButtonElement>('.mg-decor-items button')!.click());
    await act(async () => button(container, '크림슨')!.click());
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="크기 키우기"]')!.click());
    expect(api.placeDecor).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[aria-label="현재 크기"]')?.textContent).toBe('125%');
    await act(async () => finish());
    expect(api.placeDecor).toHaveBeenLastCalledWith({ expectedOwnerId: 'u-sol', items: [{ ...bench, color: '#ba254c', scale: 1.25 }] });
    expect(container.querySelector('[aria-label="현재 크기"]')?.textContent).toBe('100%');
    expect(button(container, '크림슨')!.getAttribute('aria-pressed')).toBe('true');
    expect(container.querySelector('.mg-saju-decor [role="alert"]')?.textContent).toBe('저장하지 못했어요');
    await unmount();
  });

  it('집을 짓기 전의 주인에게는 마을 지도와 집 짓는 카드가 있다', async () => {
    villages['sol'] = { saju: null, village: [around('noeul', false), around('bori', false)] };
    const { container, unmount } = await open('/@sol');
    // 캔버스가 창을 채우고, 앱의 머리띠가 그 위에 뜬다. 레일은 없다: 상표가 처음으로 간다.
    expect(container.querySelector('.mg-saju-world > .mg-saju-stage .stage')).not.toBeNull();
    expect(container.querySelector('.mg-saju-world > .mg-topbar .brand')).not.toBeNull();
    // 키보드와 화면 낭독기에게도 머리띠가 먼저고, 그림 위의 이름표는 그 뒤다.
    expect(container.querySelector('.mg-saju-world')?.firstElementChild?.classList.contains('mg-topbar')).toBe(true);
    expect(container.querySelector('.mg-rail, nav[aria-label="모개숲"]')).toBeNull();
    expect(container.querySelector('h1')?.textContent).toBe('모개의 섬');
    expect(container.querySelector('.mg-saju-visits')?.textContent).toBe('오늘 3 · 전체 12');
    expect(container.querySelector('.mg-saju-form h2')?.textContent).toBe('내 집 짓기');
    // 로그인한 이름을 미리 적어 둔다.
    expect(field(container, 'name').value).toBe('모개');
    // 가운데는 빈 터다. 화(火)의 집은 남쪽에 서고, 제 방위가 없는 토(土)의 집은 남은 첫 자리에 든다.
    expect(stage.props?.homes.map((item) => [item.id, item.x, item.z, !!item.profile])).toEqual([
      ['sol', 0, 0, false],
      ['bori', PLOT_REACH, 0, true],
      ['noeul', 0, PLOT_REACH, true],
    ]);
    expect(stage.props?.focus).toBeNull();
    expect(stage.props?.bridges).toEqual([]);
    expect(pins(container)).toEqual(['sol /@sol 빈 터내 집 짓기', 'bori /@bori 보리', 'noeul /@noeul 노을']);
    // 지은 집이 없으니 사주보기도 없다.
    expect(menu(container)).toEqual(['홈* /@sol', '마을 /@sol/village']);
    // 짓기 전에도 제 방명록을 읽고, 누가 놀러 올지 정할 수 있다. 빈 터라는 말은 손님에게만 한다.
    expect(container.querySelector('.guestbook')?.textContent).toBe('sol');
    expect(container.querySelector('[aria-label="공개 범위"]')).not.toBeNull();
    expect(container.querySelector('.mg-saju-badge')).toBeNull();
    await unmount();
  });

  it('카드를 채워 내면 서버에 집을 짓고 그 집을 보여 준다', async () => {
    villages['sol'] = { saju: null, village: [] };
    api.save.mockImplementation(async ({ name, birth }: { name: string; birth: SajuVillage['village'][number]['saju']['birth'] }) => ({ saju: { name, birth } }));
    const { container, unmount } = await open('/@sol');
    await type(field(container, 'year'), '1989');
    await type(field(container, 'month'), '2');
    await type(field(container, 'day'), '23');
    await type(field(container, 'time'), '22:10');
    await act(async () => button(container, '여성')!.click());
    await act(async () => container.querySelector('form')!.requestSubmit());
    await settle();
    expect(api.save).toHaveBeenCalledExactlyOnceWith({ expectedOwnerId: 'u-sol', name: '모개', birth: personOf('sol').birth });
    expect(container.querySelector('.mg-saju-form')).toBeNull();
    expect(container.querySelector('.mg-saju-badge')?.textContent).toBe('곧게 뻗는 큰 나무 같은 갑목(甲木) 일간');
    expect(stage.props?.focus).toBe('sol');
    expect(menu(container)).toEqual(['홈* /@sol', '사주보기 /@sol?view=chart', '자미두수 /@sol?view=ziwei', '마을 /@sol/village']);
    expect(container.querySelector('[data-pet-tab]')).not.toBeNull();
    await unmount();
  });

  it('이 브라우저에 남아 있던 집으로 카드를 채우고, 서버에 지으면 그 기록을 지운다', async () => {
    villages['sol'] = { saju: null, village: [] };
    localStorage.setItem('saju:village', JSON.stringify({ me: { name: '가온', birth: personOf('garam').birth }, entries: [], bridges: [] }));
    api.save.mockImplementation(async ({ name, birth }: { name: string; birth: unknown }) => ({ saju: { name, birth } }));
    const { container, unmount } = await open('/@sol');
    expect(field(container, 'name').value).toBe('가온');
    expect(field(container, 'year').value).toBe('1992');
    await act(async () => container.querySelector('form')!.requestSubmit());
    await settle();
    expect(api.save).toHaveBeenCalledExactlyOnceWith({ expectedOwnerId: 'u-sol', name: '가온', birth: personOf('garam').birth });
    expect(localStorage.getItem('saju:village')).toBeNull();
    await unmount();
  });

  it('내 집은 집만 가까이 보여 주고, 사주 다시 입력과 이미지 저장이 있다', async () => {
    const { container, unmount } = await open('/@sol');
    expect(container.querySelector('h1')?.textContent).toBe('솔의 섬');
    expect(stage.props?.focus).toBe('sol');
    expect(stage.props?.frame).toEqual(alone());
    expect(stage.props?.frame.target).toEqual([0, 1.5, 0]);
    expect(pins(container)).toEqual([]);
    expect(link(container, '사주 다시 입력')?.getAttribute('href')).toBe('/@sol/edit');
    expect(button(container, '내 집 이미지 저장하기')).toBeDefined();
    // 이미지 저장은 하단 독이 아니라 홈 패널 안에 놓여 하단이 깔끔하다.
    expect(button(container.querySelector('.mg-saju-dock')!, '내 집 이미지 저장하기')).toBeUndefined();
    expect(button(container.querySelector('.mg-saju-panel')!, '내 집 이미지 저장하기')).toBeDefined();
    expect(container.querySelector('.guestbook')?.textContent).toBe('sol');
    // 다리는 이웃의 집으로만 놓인다.
    expect(stage.props?.bridges.map((bridge) => [bridge.from.id, bridge.to.id, bridge.compat.tone])).toEqual([['sol', 'noeul', 'flow']]);
    // 내 집으로 가는 단추는 남의 집에만 있고, 파도타기는 둘레의 집으로 간다.
    expect(link(container, '내 집')).toBeUndefined();
    expect(link(container, '파도타기')?.getAttribute('href')).toBe('/@noeul');
    await unmount();
  });

  it('사주보기와 마을은 같은 틀 안에서 열린다', async () => {
    const chart = await open('/@sol?view=chart');
    expect(menu(chart.container)).toEqual(['홈 /@sol', '사주보기* /@sol?view=chart', '자미두수 /@sol?view=ziwei', '마을 /@sol/village']);
    expect(chart.container.querySelector('.mg-saju-pillars')).not.toBeNull();
    expect(chart.container.querySelector('.guestbook')).toBeNull();
    await chart.unmount();

    const village = await open('/@sol/village');
    expect(menu(village.container)).toEqual(['홈 /@sol', '사주보기 /@sol?view=chart', '자미두수 /@sol?view=ziwei', '마을* /@sol/village']);
    expect(stage.props?.focus).toBeNull();
    expect(stage.props!.frame.halfWidth).toBeGreaterThan(alone().halfWidth);
    expect(pins(village.container)).toEqual(['sol /@sol 솔내 집', 'bori /@bori 보리', 'noeul /@noeul 노을']);
    expect([...village.container.querySelectorAll('a.mg-saju-villager b')].map((name) => name.textContent)).toEqual(['솔내 집', '노을이웃', '보리']);
    expect(village.container.querySelector('.mg-neighbors')).not.toBeNull();
    await village.unmount();
  });

  it('사주를 다시 입력하면 서버의 집을 다시 짓고 집으로 돌아간다', async () => {
    api.save.mockImplementation(async ({ name, birth }: { name: string; birth: unknown }) => ({ saju: { name, birth } }));
    const { container, unmount } = await open('/@sol/edit');
    expect(container.querySelector('.mg-saju-form h2')?.textContent).toBe('사주 다시 입력');
    expect(field(container, 'year').value).toBe('1989');
    // 다시 입력하는 쪽에는 카드만 있다.
    expect(container.querySelector('.guestbook')).toBeNull();
    await type(field(container, 'name'), '솔이');
    await act(async () => field(container, 'noTime').click());
    await act(async () => container.querySelector('form')!.requestSubmit());
    await settle();
    expect(api.save).toHaveBeenCalledExactlyOnceWith({ expectedOwnerId: 'u-sol', name: '솔이', birth: { ...personOf('sol').birth, time: null } });
    expect(where(container)).toBe('/@sol');
    expect(container.querySelector('h1')?.textContent).toBe('솔이의 섬');
    await unmount();
  });

  it('집을 허물면 빈 터와 집 짓는 카드로 돌아간다', async () => {
    api.remove.mockResolvedValue(undefined);
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const { container, unmount } = await open('/@sol/edit');
    await act(async () => button(container, '집 허물기')!.click());
    await settle();
    expect(api.remove).toHaveBeenCalledExactlyOnceWith({ expectedOwnerId: 'u-sol' });
    expect(where(container)).toBe('/@sol');
    const form = container.querySelector('.mg-saju-form')!;
    expect(form.querySelector('h2')?.textContent).toBe('내 집 짓기');
    // 새 카드다: 보내던 것이 남아 잠겨 있지 않다.
    expect(form.querySelector<HTMLButtonElement>('button[type=submit]')?.disabled).toBe(false);
    await unmount();
  });

  it('이웃인 손님은 궁합을 보고, 제 집과 그 집을 다리와 함께 본다', async () => {
    auth = { status: 'signedIn', user: noeul };
    api.status.mockResolvedValue(standing('ilchon'));
    const { container, unmount } = await open('/@sol');
    expect(api.get).toHaveBeenCalledExactlyOnceWith('sol');
    expect(link(container, '내 집')?.getAttribute('href')).toBe('/@noeul');
    // 파도타기는 내 집이 아닌 집으로 간다.
    expect(link(container, '파도타기')?.getAttribute('href')).toBe('/@bori');
    expect(link(container, '사주 다시 입력')).toBeUndefined();
    expect(container.querySelector('.mg-saju-bridge-line')?.textContent).toBe('목생화(木生火) 시너지! 서로 영감을 주는 사이');
    expect(stage.props?.frame).toEqual(alone());
    await act(async () => button(container, '다리 보기')!.click());
    expect(stage.props!.frame.halfWidth).toBeGreaterThan(alone().halfWidth);
    expect(container.querySelector('.mg-saju-stage')?.getAttribute('data-view')).toBe('bridge');
    expect(container.querySelector('.mg-saju-say')?.textContent).toBe('목생화(木生火) 시너지! 서로 영감을 주는 사이');
    await act(async () => button(container, '집 보기')!.click());
    expect(stage.props?.frame).toEqual(alone());
    await unmount();
  });

  it('이웃이 아닌 손님에게는 이웃 신청이 있고 다리 보기는 없다', async () => {
    auth = { status: 'signedIn', user: { id: 'u-bori', username: 'bori', displayName: '보리', role: 'user' } };
    villages['bori'] = { saju: home('bori'), village: [] };
    const { container, unmount } = await open('/@sol');
    expect(button(container, '이웃 신청')).toBeDefined();
    expect(button(container, '다리 보기')).toBeUndefined();
    expect(container.querySelector('.mg-saju-bridge-line')).toBeNull();
    await unmount();
  });

  it('두 집의 사주에서 나온 아이템을 미리 보고 집주인에게 보낸다', async () => {
    auth = { status: 'signedIn', user: noeul };
    const { container, unmount } = await open('/@sol');
    const card = container.querySelector<HTMLElement>('[aria-label="궁합 선물"]')!;
    expect(card.querySelector('strong')?.textContent).toBe('상생의 샘');
    expect(card.textContent).toContain('목생화');
    expect(api.giveGift).not.toHaveBeenCalled();
    await act(async () => button(card, '솔님에게 선물하기')!.click());
    expect(api.giveGift).toHaveBeenCalledExactlyOnceWith('sol', {
      expectedGiverId: noeul.id, giverBirth: home('noeul').birth, recipientBirth: home('sol').birth,
      giverPillars: ['丁卯', '丙午', '丁酉', '甲辰'], recipientPillars: ['己巳', '丙寅', '甲寅', '乙亥'],
      design: { tone: 'flow', from: 'fire', to: 'wood' },
    });
    expect(card.querySelector('[role="status"]')?.textContent).toContain('보냈어요');
    await unmount();
  });

  it('로그인하지 않은 손님은 집과 방명록을 보고, 다리 칸에서 로그인으로 간다', async () => {
    auth = { status: 'anonymous', user: null };
    const { container, unmount } = await open('/@sol');
    expect(container.querySelector('.mg-saju-badge')).not.toBeNull();
    expect(container.querySelector('.guestbook')?.textContent).toBe('sol');
    expect(link(container, '내 집')).toBeUndefined();
    expect(container.querySelector('.mg-saju-bridge a')?.textContent?.trim()).toBe('로그인');
    expect(api.status).not.toHaveBeenCalled();
    await unmount();
  });

  it('아직 짓지 않은 남의 집은 빈 터로 보이고, 마을 지도가 대신 선다', async () => {
    auth = { status: 'signedIn', user: noeul };
    villages['sol'] = { saju: null, village: [around('noeul', true)] };
    const { container, unmount } = await open('/@sol');
    expect(container.querySelector('h1')?.textContent).toBe('모개의 섬');
    expect(container.querySelector('.mg-saju-form')).toBeNull();
    expect(container.querySelector('.mg-saju-badge')?.textContent).toBe('빈 터');
    expect(pins(container)).toEqual(['sol /@sol 빈 터', 'noeul /@noeul 노을내 집']);
    expect(menu(container)).toEqual(['홈* /@sol', '마을 /@sol/village']);
    await unmount();
  });

  it('이야기 패널은 접었다 펴고, 접어도 적던 것이 남으며, 다음에도 접힌 채로 연다', async () => {
    villages['sol'] = { saju: null, village: [] };
    const { container, unmount } = await open('/@sol');
    const panel = () => container.querySelector<HTMLElement>('.mg-saju-panel')!;
    expect(panel().hidden).toBe(false);
    expect(container.querySelector('.mg-saju-world')?.classList.contains('has-panel')).toBe(true);
    await type(field(container, 'year'), '1989');
    const close = () => container.querySelector<HTMLButtonElement>('.mg-saju-panel-close')!;
    const opener = () => container.querySelector<HTMLButtonElement>('.mg-saju-panel-open')!;
    expect([close().getAttribute('aria-expanded'), close().getAttribute('aria-controls')]).toEqual(['true', panel().id]);
    await act(async () => close().click());
    expect(panel().hidden).toBe(true);
    expect(container.querySelector('.mg-saju-world')?.classList.contains('has-panel')).toBe(false);
    // 누른 단추는 사라지고, 초점은 되돌리는 단추로 간다.
    expect(document.activeElement).toBe(opener());
    expect([opener().getAttribute('aria-expanded'), opener().getAttribute('aria-controls')]).toEqual(['false', panel().id]);
    await act(async () => opener().click());
    expect(panel().hidden).toBe(false);
    expect(document.activeElement).toBe(close());
    expect(field(container, 'year').value).toBe('1989');
    await act(async () => container.querySelector<HTMLButtonElement>('.mg-saju-panel-close')!.click());
    await unmount();
    const again = await open('/@sol');
    expect(again.container.querySelector<HTMLElement>('.mg-saju-panel')?.hidden).toBe(true);
    await again.unmount();
  });

  it('확대와 축소 단추는 캔버스에 그만큼 다가가고 물러나라고 한다', async () => {
    const { container, unmount } = await open('/@sol');
    const zoom = container.querySelector('[aria-label="화면"]')!;
    expect([...zoom.querySelectorAll('button')].map((item) => item.getAttribute('aria-label'))).toEqual(['축소', '확대', '처음 위치로']);
    await act(async () => zoom.querySelector<HTMLButtonElement>('[aria-label="확대"]')!.click());
    await act(async () => zoom.querySelector<HTMLButtonElement>('[aria-label="축소"]')!.click());
    expect(stage.zooms.map((factor) => factor > 1)).toEqual([true, false]);
    expect(stage.zooms[0]! * stage.zooms[1]!).toBeCloseTo(1, 9);
    await unmount();
  });

  it('둘레의 집을 누르면 그 섬으로 간다', async () => {
    const { container, unmount } = await open('/@sol/village');
    await act(async () => stage.props!.onVisit('noeul'));
    await settle();
    expect(where(container)).toBe('/@noeul');
    await unmount();
  });

  it('주인이 아니면 다시 입력하는 주소에서 집으로 돌아간다', async () => {
    auth = { status: 'signedIn', user: noeul };
    const { container, unmount } = await open('/@sol/edit');
    expect(where(container)).toBe('/@sol');
    expect(container.querySelector('.mg-saju-form')).toBeNull();
    await unmount();
  });

  it('머리띠와 패널, 독이 가린 만큼을 캔버스에 알리고, 다른 주소에서 돌아온 화면도 그렇게 한다', async () => {
    const boxes: Record<string, [number, number, number, number]> = {
      'mg-saju-world': [0, 0, 1000, 800],
      'mg-topbar': [20, 20, 980, 74],
      'mg-saju-dock': [118, 732, 568, 780],
      'mg-saju-panel': [588, 92, 980, 780],
    };
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const [left, top, right, bottom] = Object.entries(boxes).find(([name]) => this.classList.contains(name))?.[1] ?? [0, 0, 0, 0];
      return { left, top, right, bottom, x: left, y: top, width: right - left, height: bottom - top, toJSON: () => ({}) };
    });
    const covered = { top: 74, right: 412, bottom: 68, left: 0 };
    auth = { status: 'signedIn', user: noeul };
    const direct = await open('/@sol');
    expect(stage.props?.inset).toEqual(covered);
    // 가린 만큼은 캔버스의 기다림 표시가 설 자리에도 쓰인다.
    expect(direct.container.querySelector<HTMLElement>('.mg-saju-stage')?.style.getPropertyValue('--mg-cover-right')).toBe('412px');
    await direct.unmount();
    const redirected = await open('/@sol/edit');
    expect(where(redirected.container)).toBe('/@sol');
    expect(stage.props?.inset).toEqual(covered);
    // 접으면 패널이 가리던 쪽이 열린다.
    await act(async () => redirected.container.querySelector<HTMLButtonElement>('.mg-saju-panel-close')!.click());
    expect(stage.props?.inset).toEqual({ ...covered, right: 0 });
    await redirected.unmount();
  });

  it('탭을 바꾸면 패널은 처음부터 보여 준다', async () => {
    const { container, unmount } = await open('/@sol');
    const side = container.querySelector<HTMLElement>('.mg-saju-side')!;
    for (const tab of ['사주보기', '자미두수', '홈', '마을']) {
      side.scrollTop = 120;
      await act(async () => link(container, tab)!.click());
      await settle();
      expect([tab, side.scrollTop]).toEqual([tab, 0]);
    }
    expect(where(container)).toBe('/@sol/village');
    // 글자판 없이도 읽어 내려갈 수 있게 초점을 받는다.
    expect(side.tabIndex).toBe(0);
    await unmount();
  });

  it('자미두수는 같은 틀 안에서 명반을 열고, 그 탭에서만 패널을 넓힌다', async () => {
    const { container, unmount } = await open('/@sol?view=ziwei');
    expect(menu(container)).toEqual(['홈 /@sol', '사주보기 /@sol?view=chart', '자미두수* /@sol?view=ziwei', '마을 /@sol/village']);
    expect(container.querySelector('.mg-saju-side [aria-label="자미두수 명반"]')).not.toBeNull();
    const world = container.querySelector('.mg-saju-world')!;
    const widen = () => container.querySelector<HTMLButtonElement>('.mg-saju-panel-roomy');
    expect([widen()?.getAttribute('aria-label'), widen()?.getAttribute('aria-pressed'), world.classList.contains('is-roomy')]).toEqual(['패널 넓히기', 'false', false]);
    await act(async () => widen()!.click());
    // 이름은 그대로이고 눌린 상태가 넓다는 것을 말한다.
    expect([widen()?.getAttribute('aria-label'), widen()?.getAttribute('aria-pressed'), world.classList.contains('is-roomy')]).toEqual(['패널 넓히기', 'true', true]);
    // 다른 탭에는 넓히는 단추가 없고, 넓혀 둔 패널도 그 탭에서만 넓다.
    await act(async () => link(container, '사주보기')!.click());
    await settle();
    expect(widen()).toBeNull();
    expect(world.classList.contains('is-roomy')).toBe(false);
    await unmount();
    const again = await open('/@sol?view=ziwei');
    expect(again.container.querySelector('.mg-saju-world')?.classList.contains('is-roomy')).toBe(true);
    await again.unmount();
  });

  it('시를 모르는 집에는 명반이 없어 패널을 넓히지 않고, 주인에게만 다시 입력하는 길이 있다', async () => {
    localStorage.setItem('minihome:saju:ziwei-wide', 'true');
    villages['sol'] = { saju: { name: '솔', birth: { ...personOf('sol').birth, time: null } }, village: [] };
    const own = await open('/@sol?view=ziwei');
    expect(own.container.querySelector('.mg-saju-side [aria-label="자미두수 명반"]')).not.toBeNull();
    expect(own.container.querySelector('.mg-saju-panel-roomy')).toBeNull();
    expect(own.container.querySelector('.mg-saju-world')?.classList.contains('is-roomy')).toBe(false);
    expect(link(own.container, '사주 다시 입력')?.getAttribute('href')).toBe('/@sol/edit');
    // 넓혀 둔 것은 명반이 있는 집을 위해 그대로 남는다.
    expect(localStorage.getItem('minihome:saju:ziwei-wide')).toBe('true');
    await own.unmount();
    auth = { status: 'signedIn', user: noeul };
    const visit = await open('/@sol?view=ziwei');
    expect(link(visit.container, '사주 다시 입력')).toBeUndefined();
    await visit.unmount();
  });

  it('이웃이 열 명이면 깃발 섬이 집의 오행으로 서고, 마을 틀만 그 섬을 담는다', async () => {
    api.ilchons.mockResolvedValue({ ilchons: ilchons(10) });
    const village = await open('/@sol/village');
    expect(stage.props?.flag).toEqual({ ...FLAG_SPOT, element: 'wood' });
    expect(stage.props?.frame).toEqual(frameOf([...stage.props!.homes, FLAG_SPOT]));
    expect(village.container.querySelector('.mg-saju-flag h2')?.textContent).toBe('깃발 섬 이웃 10명');
    await village.unmount();
    const own = await open('/@sol');
    expect(stage.props?.flag).toEqual({ ...FLAG_SPOT, element: 'wood' });
    expect(stage.props?.frame).toEqual(alone());
    await own.unmount();
    // 다리 보기는 두 집만 담는다.
    auth = { status: 'signedIn', user: noeul };
    api.status.mockResolvedValue(standing('ilchon'));
    const visit = await open('/@sol');
    await act(async () => button(visit.container, '다리 보기')!.click());
    const homes = stage.props!.homes;
    expect(stage.props?.frame).toEqual(frameOf([homes.find((item) => item.id === 'noeul')!, homes[0]!]));
    await visit.unmount();
  });

  it('이웃이 아홉 명이면 깃발은 없고, 카드가 몇 명인지 말한다', async () => {
    api.ilchons.mockResolvedValue({ ilchons: ilchons(9) });
    const { container, unmount } = await open('/@sol/village');
    expect(stage.props?.flag).toBeNull();
    expect(stage.props?.frame).toEqual(frameOf(stage.props!.homes));
    expect(container.querySelector('.mg-saju-flag h2')?.textContent).toBe('깃발 섬 이웃 9/10');
    expect(container.querySelector('.mg-neighbors .mg-list-count')?.textContent).toBe('이웃 9');
    await unmount();
  });

  it('이웃 목록을 아직 읽지 못했으면 몇 명인지 말하지 않고, 읽으면 깃발을 올린다', async () => {
    let answer: (value: { ilchons: Ilchon[] }) => void = () => undefined;
    api.ilchons.mockReturnValue(new Promise((done) => { answer = done; }));
    const { container, unmount } = await open('/@sol/village');
    expect(stage.props?.flag).toBeNull();
    expect(container.querySelector('.mg-saju-flag')).toBeNull();
    expect(container.querySelector('.mg-neighbors')?.textContent).toBe('');
    await act(async () => answer({ ilchons: ilchons(11) }));
    await settle();
    expect(stage.props?.flag).toEqual({ ...FLAG_SPOT, element: 'wood' });
    expect(container.querySelector('.mg-saju-flag h2')?.textContent).toBe('깃발 섬 이웃 11명');
    expect(container.querySelector('.mg-neighbors .mg-list-count')?.textContent).toBe('이웃 11');
    await unmount();
  });

  it('이웃을 읽다 실패하면 없다고 하지 않고 실패했다고만 한다', async () => {
    api.ilchons.mockResolvedValue({ ilchons: ilchons(11) });
    // 함께 읽는 받은 신청이 실패하면 목록도 읽지 못한 것으로 남는다.
    api.requests.mockRejectedValue(new Error('unavailable'));
    const { container, unmount } = await open('/@sol/village');
    expect(stage.props?.flag).toBeNull();
    expect(container.querySelector('.mg-saju-flag')).toBeNull();
    expect(container.querySelector('.mg-neighbors .mg-list-count')).toBeNull();
    expect(container.querySelector('.mg-neighbors .mg-empty')).toBeNull();
    expect(container.querySelector('.mg-neighbors [role=alert]')?.textContent).toBe('잠시 후 다시 시도해 주세요');
    await unmount();
  });

  it('건드리지 않은 패널은 창을 따르고, 휴대폰에서 접은 것이 넓은 창의 패널을 접지 않는다', async () => {
    const phone = { matches: true };
    vi.stubGlobal('matchMedia', () => phone);
    const hidden = (container: HTMLElement) => container.querySelector<HTMLElement>('.mg-saju-panel')!.hidden;
    // 휴대폰에서는 접힌 채로 열리고, 그 기본값은 남기지 않는다.
    const first = await open('/@sol');
    expect(hidden(first.container)).toBe(true);
    expect(Object.keys(localStorage).filter((key) => key.startsWith('minihome:saju:'))).toEqual([]);
    await act(async () => first.container.querySelector<HTMLButtonElement>('.mg-saju-panel-open')!.click());
    await act(async () => first.container.querySelector<HTMLButtonElement>('.mg-saju-panel-close')!.click());
    expect(hidden(first.container)).toBe(true);
    await first.unmount();
    phone.matches = false;
    const wide = await open('/@sol');
    expect(hidden(wide.container)).toBe(false);
    await wide.unmount();
    // 휴대폰에서 펴 둔 것은 휴대폰에서 남는다.
    phone.matches = true;
    const opened = await open('/@sol');
    await act(async () => opened.container.querySelector<HTMLButtonElement>('.mg-saju-panel-open')!.click());
    await opened.unmount();
    const again = await open('/@sol');
    expect(hidden(again.container)).toBe(false);
    await again.unmount();
  });

  it('창의 제목이 누구의 섬인지 말하고, 이야기 패널이 화면의 본문이다', async () => {
    document.title = '모개숲';
    const { container, unmount } = await open('/@sol');
    expect(document.title).toBe('솔의 섬 · 모개숲');
    expect(container.querySelector('main.mg-saju-panel')?.getAttribute('aria-label')).toBe('솔의 섬');
    await unmount();
    expect(document.title).toBe('모개숲');
  });

  it('답이 오지 않으면 까닭을 제목이 한 번만 말한다', async () => {
    api.mine.mockRejectedValue(new TypeError('Failed to fetch'));
    const silent = await open('/@sol');
    expect(silent.container.querySelector('h1')?.textContent).toBe('섬을 불러오지 못했어요');
    expect(silent.container.querySelector('.mg-muted')).toBeNull();
    await silent.unmount();
    // 서버가 까닭을 말하면 그 말을 덧붙인다.
    api.mine.mockRejectedValue(new ApiRequestError(500, 'internal', '요청이 실패했어요 (500)'));
    const failed = await open('/@sol');
    expect(failed.container.querySelector('.mg-muted')?.textContent).toBe('요청이 실패했어요 (500)');
    await failed.unmount();
  });

  it('없는 집과 닫힌 집은 까닭을 말하고, 로그인했으면 내 집으로, 아니면 로그인으로 보낸다', async () => {
    const links = (container: HTMLElement) => [...container.querySelectorAll('a')].map((anchor) => `${anchor.textContent?.trim()} ${anchor.getAttribute('href')}`);
    auth = { status: 'signedIn', user: noeul };
    api.get.mockRejectedValue(new ApiRequestError(404, 'home_not_found', '없는 섬입니다.'));
    const missing = await open('/@sol');
    expect(missing.container.querySelector('h1')?.textContent).toBe('없는 섬이에요');
    // 까닭은 제목이 말한다: 서버의 문장을 덧붙이지 않는다.
    expect(missing.container.querySelector('.mg-muted')).toBeNull();
    // 둘러보기는 없다.
    expect(links(missing.container)).toEqual(['내 집 /@noeul']);
    await missing.unmount();
    auth = { status: 'anonymous', user: null };
    api.get.mockRejectedValue(new ApiRequestError(403, 'home_private', '주인이 공개하지 않은 섬입니다.'));
    const closed = await open('/@sol');
    expect(closed.container.querySelector('h1')?.textContent).toBe('주인이 닫아 둔 섬이에요');
    expect(links(closed.container)).toEqual([`로그인 /?next=${encodeURIComponent('/@sol')}`]);
    await closed.unmount();
    // 읽지 못한 것이 제 집이면 갈 곳으로 그 집을 내놓지 않는다.
    auth = { status: 'signedIn', user: sol };
    api.mine.mockRejectedValue(new TypeError('Failed to fetch'));
    const own = await open('/@sol');
    expect(own.container.querySelector('h1')?.textContent).toBe('섬을 불러오지 못했어요');
    expect(links(own.container)).toEqual([]);
    await own.unmount();
  });
});
