import { act, createRef, useCallback, type ReactNode, type RefObject } from 'react';

import type { WorldCameraFrame } from 'thousand/eye';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { mount } from '../../__tests__/mount';
import type { TerrainBlock } from '../../api/types';
import type { Build } from '../scene/build';
import { frameOf } from '../scene/frames';
import * as worldScene from '../scene/mogaesupWorldScene';
import { profileOf } from '../profile';
import { personOf } from './people';
import { Stage, type StageHandle } from '../scene/Stage';
import type { WalkerControl } from '../scene/Walkers';
import { newWorks, useBuild, WorksContext, type Works } from '../scene/works';
import { PLOT_REACH } from '../village';

type ActorProps = { cameraFrame: RefObject<WorldCameraFrame | null>; blocks?: readonly TerrainBlock[]; children: ReactNode };
const native = vi.hoisted(() => ({
  actors: vi.fn<(props: ActorProps) => void>(),
  engine: vi.fn<(canvas: HTMLCanvasElement, onFrame: (frame: WorldCameraFrame) => void) => void>(),
  firstFrame: vi.fn<(onFirstFrame: () => void) => void>(),
  upload: vi.fn(),
  pose: vi.fn(),
  snapshot: vi.fn<() => WorldCameraFrame>(),
  disposed: vi.fn(),
}));

vi.mock('../scene/ActorLayer', () => ({
  ActorLayer(props: ActorProps) {
    native.actors(props);
    return <div className="mg-saju-actors">{props.children}</div>;
  },
}));
vi.mock('../scene/WorldResidents', () => ({ WorldResidents: () => null }));
vi.mock('thousand/eye', async (load) => ({
  ...(await load<typeof import('thousand/eye')>()),
  CeOpticsWorldEngine: class {
    constructor(canvas: HTMLCanvasElement, _hud: unknown, _state: unknown, options: { onFrame: (frame: WorldCameraFrame) => void; onFirstFrame: () => void }) {
      native.engine(canvas, options.onFrame);
      native.firstFrame(options.onFirstFrame);
    }
    setExternalCamera() {}
    setCustomScene = native.upload;
    setDynamicInstancePose = native.pose;
    getCameraSnapshot() { return native.snapshot(); }
    dispose() { native.disposed(); }
  },
}));

const nextPaint = () => act(async () => { vi.advanceTimersToNextFrame(); });

it('WebGPU 섬을 만들기 전에 진행 표시를 그리고, 이동한 섬의 첫 프레임이 제출될 때만 닫는다', async () => {
  const descriptor = Object.getOwnPropertyDescriptor(navigator, 'gpu');
  Object.defineProperty(navigator, 'gpu', { value: {}, configurable: true });
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] });
  native.engine.mockClear();
  native.upload.mockClear();
  const drawn = vi.fn();
  const island = (id: string) => {
    const homes = [{ id, x: 0, z: 0, profile: null }];
    return <Stage homes={homes} bridges={[]} frame={frameOf(homes)} focus={id} onDrawn={drawn} />;
  };
  let page: Awaited<ReturnType<typeof mount>> | undefined;
  try {
    page = await mount(island('sol'));
    const { container } = page;
    const meter = () => container.querySelector('[role="progressbar"]');
    expect(meter()?.querySelector('.mg-progress.is-indeterminate i')).toBeTruthy();
    expect(meter()?.hasAttribute('aria-valuenow')).toBe(false);
    expect(meter()?.textContent).toContain('섬을 준비하는 중');
    await nextPaint();
    expect(native.engine).not.toHaveBeenCalled();
    await nextPaint();
    expect(native.engine).toHaveBeenCalledTimes(1);
    expect(meter()?.textContent).toContain('첫 화면을 그리는 중');
    const frame: WorldCameraFrame = {
      posQ10: [0, 10240, 20480], r: [16384, 0, 0], u: [0, 16384, 0], f: [0, 0, -16384],
      width: 1280, height: 720, frameIndex: 1,
    };
    const onFrame = native.engine.mock.lastCall![1];
    native.snapshot.mockReturnValue(frame);
    await act(async () => {
      onFrame(frame);
      native.firstFrame.mock.lastCall![0]();
    });
    expect(meter()).not.toBeNull();
    expect(drawn).not.toHaveBeenCalled();
    native.snapshot.mockReturnValue({ ...frame, frameIndex: 2 });
    await act(async () => onFrame(frame));
    expect(meter()).toBeNull();
    expect(drawn).toHaveBeenCalledExactlyOnceWith('sol');

    await page.rerender(island('noeul'));
    await nextPaint();
    await act(async () => onFrame(frame));
    expect(meter()?.textContent).toContain('섬을 준비하는 중');
    expect(native.upload).not.toHaveBeenCalled();
    await nextPaint();
    expect(native.upload).toHaveBeenCalledTimes(1);
    expect(meter()?.textContent).toContain('첫 화면을 그리는 중');
    await act(async () => onFrame(frame));
    expect(meter()).toBeNull();
    expect(drawn.mock.calls).toEqual([['sol'], ['noeul']]);
    expect(native.engine).toHaveBeenCalledTimes(1);
  } finally {
    await page?.unmount();
    vi.useRealTimers();
    if (descriptor) Object.defineProperty(navigator, 'gpu', descriptor);
    else Reflect.deleteProperty(navigator, 'gpu');
  }
});

it('WebGPU에서 캐릭터 레이어를 켜고 꺼도 마을 캔버스와 엔진을 유지하고 같은 카메라를 사용한다', async () => {
  const descriptor = Object.getOwnPropertyDescriptor(navigator, 'gpu');
  Object.defineProperty(navigator, 'gpu', { value: {}, configurable: true });
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] });
  native.engine.mockClear();
  native.actors.mockClear();
  native.disposed.mockClear();
  let page: Awaited<ReturnType<typeof mount>> | undefined;
  try {
    const homes = [{ id: 'sol', x: 0, z: 0, profile: null }];
    const blocks = [{ x: 1, z: 2, h: 1 }];
    const props = { homes, bridges: [], blocks, frame: frameOf(homes), focus: 'sol' };
    const decor = <span data-walker="self">솔</span>;
    page = await mount(<Stage {...props} decor={decor} />);
    await nextPaint();
    await nextPaint();
    const { container } = page;
    const canvas = () => container.querySelector('.mg-saju-canvas[data-engine="thousand-eye-world"] canvas[data-engine="thousand-eye-world"]');
    const world = canvas();
    expect(world).not.toBeNull();
    expect(container.querySelector('.mg-saju-actors [data-walker="self"]')?.textContent).toBe('솔');
    expect(native.engine).toHaveBeenCalledExactlyOnceWith(world, expect.any(Function));
    const actors = native.actors.mock.lastCall![0];
    expect(actors.children).toBe(decor);
    expect(actors.blocks).toBe(blocks);
    const frame: WorldCameraFrame = {
      posQ10: [0, 10240, 20480], r: [16384, 0, 0], u: [0, 16384, 0], f: [0, 0, -16384],
      width: 1280, height: 720, frameIndex: 1,
    };
    const submitted: WorldCameraFrame = { ...frame, posQ10: [1024, 10240, 20480], frameIndex: 2 };
    native.snapshot.mockReturnValue(submitted);
    await act(async () => native.engine.mock.lastCall![1](frame));
    expect(actors.cameraFrame.current).toBe(submitted);
    await page.rerender(<Stage {...props} />);
    expect(container.querySelector('[data-walker="self"]')).toBeNull();
    expect(canvas()).toBe(world);
    await page.rerender(<Stage {...props} decor={decor} />);
    expect(container.querySelector('.mg-saju-actors [data-walker="self"]')).not.toBeNull();
    expect(canvas()).toBe(world);
    expect(native.engine).toHaveBeenCalledTimes(1);
    expect(native.disposed).not.toHaveBeenCalled();
  } finally {
    if (descriptor) Object.defineProperty(navigator, 'gpu', descriptor);
    else Reflect.deleteProperty(navigator, 'gpu');
    await page?.unmount();
    vi.useRealTimers();
  }
  expect(native.disposed).toHaveBeenCalledTimes(1);
});

it('준비 중 마지막 장식 위치를 반영하고 이후 이동·삭제에도 월드를 다시 만들거나 올리지 않는다', { timeout: 30_000 }, async () => {
  const descriptor = Object.getOwnPropertyDescriptor(navigator, 'gpu');
  Object.defineProperty(navigator, 'gpu', { value: {}, configurable: true });
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] });
  const build = vi.spyOn(worldScene, 'buildMogaesupIslandScene');
  native.engine.mockClear();
  native.upload.mockClear();
  native.pose.mockClear();
  let page: Awaited<ReturnType<typeof mount>> | undefined;
  try {
    const homes = [{ id: 'sol', x: 0, z: 0, profile: profileOf(personOf('sol').birth) }];
    const props = { homes, bridges: [], frame: frameOf(homes), focus: 'sol' };
    const stage = (point?: { x: number; z: number }, turn = 0) => (
      <Stage {...props} decor={<span data-prop={point?.x} />}
        decorItems={point ? [{ id: 'lamp', kind: 'prop', ref: 'lamp', x: point.x, z: point.z, turn }] : []} />
    );
    page = await mount(stage());
    await nextPaint();
    await nextPaint();
    const grass = build.mock.results[0]!.value.grass as worldScene.BuiltMogaesupScene['grass'];
    const a = grass[0]!;
    const b = grass.find(t => Math.abs(t.plant.x - a.plant.x) > 4)!;
    await page.rerender(stage(a.plant));
    await page.rerender(stage(b.plant));
    expect(native.pose).not.toHaveBeenCalled();
    await act(async () => native.firstFrame.mock.lastCall![0]());
    expect(native.pose).toHaveBeenCalledWith(b.index, [b.pose.tx, expect.any(Number), b.pose.tz], b.pose.rotQ14, b.pose.scaleQ10);
    expect(a.hidden).toBe(false);
    expect(b.hidden).toBe(true);
    native.pose.mockClear();
    await page.rerender(stage(b.plant, 1));
    expect(native.pose).not.toHaveBeenCalled();
    await page.rerender(stage(a.plant));
    expect(page.container.querySelector('[data-prop]')?.getAttribute('data-prop')).toBe(String(a.plant.x));
    expect(native.pose).toHaveBeenCalledWith(b.index, [b.pose.tx, b.pose.ty, b.pose.tz], b.pose.rotQ14, b.pose.scaleQ10);
    expect(a.hidden).toBe(true);
    await page.rerender(stage());
    expect(grass.some(t => t.hidden)).toBe(false);
    await nextPaint();
    await nextPaint();
    expect(build).toHaveBeenCalledTimes(1);
    expect(native.engine).toHaveBeenCalledTimes(1);
    expect(native.upload).not.toHaveBeenCalled();
  } finally {
    await page?.unmount();
    build.mockRestore();
    vi.useRealTimers();
    if (descriptor) Object.defineProperty(navigator, 'gpu', descriptor);
    else Reflect.deleteProperty(navigator, 'gpu');
  }
});

it('방향키와 WASD는 이동을 즉시 시작하고, 입력창·편집·포커스 해제 시 멈춘다', async () => {
  const control: { current: WalkerControl } = {current:{goal:[3,0,4],run:false,asked:null}};
  const homes = [{id:'sol',x:0,z:0,profile:null}];
  const props = {homes,bridges:[],frame:frameOf(homes),focus:'sol',walkerControl:control,onWalk:vi.fn()};
  const page = await mount(<Stage {...props} />);
  const key = (code:string,type='keydown',target:EventTarget=window) => {
    const event = new KeyboardEvent(type,{code,bubbles:true,cancelable:true});
    target.dispatchEvent(event);
    return event.defaultPrevented;
  };
  const chat = document.createElement('input');
  document.body.append(chat);
  try {
    expect(key('KeyW')).toBe(true);
    expect(control.current.goal).toBeNull();
    expect(control.current.drive).toEqual({along:1,across:0,run:false});
    key('ArrowUp');key('KeyW','keyup');key('KeyD');key('ShiftLeft');
    expect(control.current.drive).toEqual({along:1,across:1,run:true});
    chat.focus();
    expect(control.current.drive).toBeNull();
    expect(key('ArrowLeft','keydown',chat)).toBe(false);
    expect(control.current.drive).toBeNull();
    chat.blur();key('KeyA');
    expect(control.current.drive?.across).toBe(-1);
    window.dispatchEvent(new Event('blur'));
    expect(control.current.drive).toBeNull();
    key('KeyS');
    expect(control.current.drive?.along).toBe(-1);
    await page.rerender(<Stage {...props} onPlace={vi.fn()} />);
    expect(control.current.drive).toBeNull();
    key('ArrowRight');
    expect(control.current.drive).toBeNull();
  } finally {
    chat.remove();
    await page.unmount();
  }
});

describe('네이티브 0-Float Thousand-Eye Stage', () => {
  let page: Awaited<ReturnType<typeof mount>>;
  let box: HTMLElement;
  const point = (type: string, init: PointerEventInit) =>
    act(async () => void box.querySelector('canvas')!.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, ...init })));
  const wheel = (deltaY: number, init: WheelEventInit = {}) => {
    const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY, ...init });
    box.querySelector('canvas')!.dispatchEvent(event);
    return event;
  };
  const gesture = (type: string, scale: number) => {
    const event = Object.assign(new Event(type, { bubbles: true, cancelable: true }), { scale });
    box.querySelector('canvas')!.dispatchEvent(event);
    return event;
  };

  beforeEach(async () => {
    HTMLElement.prototype.setPointerCapture = () => undefined;
    page = await mount(
      <Stage
        homes={[{ id: 'sol', x: 0, z: 0, profile: null }]}
        bridges={[]}
        frame={frameOf([{ x: 0, z: 0 }])}
        focus={null}
      />,
    );
    box = page.container.querySelector<HTMLElement>('.mg-saju-canvas')!;
    box.getBoundingClientRect = () => ({ left: 0, top: 0, right: 1440, bottom: 900, width: 1440, height: 900, x: 0, y: 0, toJSON: () => ({}) });
  });
  afterEach(() => page.unmount());

  it('네이티브 thousand-eye-world 캔버스를 마운트하고 포인터 끌기 상태를 추적한다', async () => {
    const canvas = box.querySelector('canvas');
    expect(canvas).not.toBeNull();
    expect(canvas?.getAttribute('data-engine')).toBe('thousand-eye-world');
    await point('pointerdown', { pointerId: 1, pointerType: 'mouse', button: 0, buttons: 1, clientX: 300, clientY: 300 });
    await point('pointermove', { pointerId: 1, pointerType: 'mouse', buttons: 1, clientX: 340, clientY: 340 });
    expect(box.dataset['turning']).toBe('');
    await point('pointerup', { pointerId: 1, pointerType: 'mouse', clientX: 340, clientY: 340 });
    expect(box.dataset['turning']).toBeUndefined();
  });

  it('6픽셀이 안 되게 움직인 누름은 끌기가 아니다', async () => {
    await point('pointerdown', { pointerId: 1, pointerType: 'mouse', button: 0, buttons: 1, clientX: 300, clientY: 300 });
    await point('pointermove', { pointerId: 1, pointerType: 'mouse', buttons: 1, clientX: 304, clientY: 303 });
    expect(box.dataset['turning']).toBeUndefined();
    await point('pointermove', { pointerId: 1, pointerType: 'mouse', buttons: 1, clientX: 305, clientY: 305 });
    expect(box.dataset['turning']).toBe('');
  });

  it('둘째 손가락이 닿으면 끌기가 끝난다', async () => {
    await point('pointerdown', { pointerId: 1, pointerType: 'touch', buttons: 1, clientX: 300, clientY: 400 });
    await point('pointermove', { pointerId: 1, pointerType: 'touch', buttons: 1, clientX: 320, clientY: 400 });
    expect(box.dataset['turning']).toBe('');
    await point('pointerdown', { pointerId: 2, pointerType: 'touch', buttons: 1, clientX: 420, clientY: 400 });
    expect(box.dataset['turning']).toBeUndefined();
    await point('pointerup', { pointerId: 2, pointerType: 'touch', clientX: 420, clientY: 400 });
    await point('pointerup', { pointerId: 1, pointerType: 'touch', clientX: 320, clientY: 400 });
  });

  it('휠 및 핀치 제스처는 기본 브라우저 스크롤을 차단한다', () => {
    expect(wheel(-100).defaultPrevented).toBe(true);
    expect(gesture('gesturestart', 1).defaultPrevented).toBe(true);
    expect(gesture('gesturechange', 1.2).defaultPrevented).toBe(true);
  });

  it('StageHandle 명령(zoomBy, focusItem, followSubject, resetView)을 예외 없이 처리한다', async () => {
    const ref = createRef<StageHandle>();
    const R = PLOT_REACH;
    const homes = [{ id: 'sol', x: 0, z: 0, profile: null }, { id: 'east', x: R, z: 0, profile: null }];
    await page.unmount();
    page = await mount(<Stage ref={ref} homes={homes} bridges={[]} frame={frameOf(homes)} focus="sol" />);
    expect(ref.current).not.toBeNull();
    expect(() => {
      ref.current?.zoomBy(1.3);
      ref.current?.focusItem({ x: 2, z: 2 }, 1.2);
      ref.current?.followSubject();
      ref.current?.resetView();
    }).not.toThrow();
  });
});

function Island({ name, turn, built }: { name: string; turn: number; built: string[] }) {
  const make = useCallback(() => ({ name }) as unknown as Build, [name]);
  const build = useBuild(make, turn);
  if (build && !built.includes(name)) built.push(name);
  return null;
}

const pass = (ms: number) => act(async () => void vi.advanceTimersByTime(ms));

describe('섬을 짓는 차례', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('마을은 한 섬씩 차례로, 섬마다 작업 하나에 짓고 사이를 비워 두지 않으며, 캔버스는 남은 섬을 센다', async () => {
    const works: Works = newWorks();
    const built: string[] = [];
    const page = await mount(
      <WorksContext.Provider value={works}>
        <Island name="가운데" turn={0} built={built} />
        <Island name="동쪽" turn={1} built={built} />
        <Island name="깃발" turn={9} built={built} />
      </WorksContext.Provider>,
    );
    expect(works.pending).toBe(3);
    await pass(0);
    expect(built).toEqual(['가운데']);
    await pass(1);
    expect(built).toEqual(['가운데', '동쪽']);
    expect(works.pending).toBe(1);
    await pass(7);
    expect(built).toHaveLength(2);
    await pass(1);
    expect(built).toEqual(['가운데', '동쪽', '깃발']);
    expect(works.pending).toBe(0);
    await page.unmount();
  });

  it('이미 그리고 있는 캔버스에 뒤늦게 서는 섬은 차례를 기다리지 않는다', async () => {
    const works: Works = { ...newWorks(), warm: true };
    const built: string[] = [];
    const page = await mount(
      <WorksContext.Provider value={works}>
        <Island name="깃발" turn={9} built={built} />
      </WorksContext.Provider>,
    );
    expect(built).toEqual([]);
    await pass(0);
    expect(built).toEqual(['깃발']);
    expect(works.pending).toBe(0);
    await page.unmount();
  });

  it('지어지기 전에 사라진 섬은 세지 않는다', async () => {
    const works: Works = newWorks();
    const page = await mount(
      <WorksContext.Provider value={works}>
        <Island name="깃발" turn={9} built={[]} />
      </WorksContext.Provider>,
    );
    expect(works.pending).toBe(1);
    await page.unmount();
    expect(works.pending).toBe(0);
  });
});
