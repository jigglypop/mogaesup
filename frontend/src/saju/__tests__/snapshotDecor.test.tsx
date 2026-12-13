import { afterEach, expect, it, vi } from 'vitest';

import { mount } from '../../__tests__/mount';
import { profileOf } from '../profile';
import { PICTURE_SIZE } from '../snapshot';
import type { IslandDecor } from '../scene/Decor';
import { personOf } from './people';

const mockState = vi.hoisted(() => ({
  onFrame: null as ((cam: { frameIndex: number }) => void) | null,
  disposed: 0,
  lastCustomSceneLabel: '',
}));

vi.mock('thousand/eye', async (load) => ({
  ...(await load<typeof import('thousand/eye')>()),
  CeOpticsWorldEngine: class MockWorldEngine {
    constructor(
      _canvas: HTMLCanvasElement,
      _onHud: unknown,
      _onState: unknown,
      opts?: { initialCustomScene?: { label?: string }; onFrame?: (cam: { frameIndex: number }) => void },
    ) {
      mockState.onFrame = opts?.onFrame ?? null;
      mockState.lastCustomSceneLabel = opts?.initialCustomScene?.label ?? '';
    }
    dispose() {
      mockState.disposed += 1;
    }
  },
}));

const { Snapshot } = await import('../scene/Snapshot');
afterEach(() => {
  vi.restoreAllMocks();
  mockState.onFrame = null;
  mockState.disposed = 0;
});

it('네이티브 0-Float Snapshot은 촬영 당시 섬 씬을 유지하고 4프레임 안정화 후 1회 스냅샷을 반환한다', async () => {
  const descriptor = Object.getOwnPropertyDescriptor(navigator, 'gpu');
  Object.defineProperty(navigator, 'gpu', { value: {}, configurable: true });
  try {
    const profile = profileOf(personOf('sol').birth);
    const decor: IslandDecor = {
      items: [{ id: 'bench', kind: 'prop', ref: 'bench', x: 4, z: 1, turn: 1, color: '#ba254c', scale: 1.5 }],
      flags: [],
      own: null,
      character: null,
    };
    const shot = vi.fn();
    const drawImage = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      () => ({ drawImage }) as unknown as CanvasRenderingContext2D,
    );
    const page = await mount(<Snapshot profile={profile} decor={decor} onShot={shot} />);
    await page.rerender(<Snapshot profile={profile} decor={{ ...decor, items: [] }} onShot={shot} />);
    expect(mockState.lastCustomSceneLabel).toBe('mogaesup:snapshot');

    mockState.onFrame?.({ frameIndex: 1 });
    mockState.onFrame?.({ frameIndex: 3 });
    expect(shot).not.toHaveBeenCalled();

    const source = page.container.querySelector('canvas')!;
    source.width = source.height = 2 * PICTURE_SIZE;
    mockState.onFrame?.({ frameIndex: 4 });
    mockState.onFrame?.({ frameIndex: 5 });
    expect(drawImage).not.toHaveBeenCalled();
    expect(shot).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(drawImage).toHaveBeenCalledExactlyOnceWith(source, 0, 0, PICTURE_SIZE, PICTURE_SIZE);
    expect(shot).toHaveBeenCalledExactlyOnceWith(expect.any(HTMLCanvasElement));
    const picture = shot.mock.calls[0]![0] as HTMLCanvasElement;
    expect(picture).not.toBe(source);
    expect([picture.width,picture.height]).toEqual([PICTURE_SIZE,PICTURE_SIZE]);
    expect(mockState.disposed).toBe(1);

    await page.unmount();
    expect(mockState.disposed).toBe(1);
  } finally {
    if (descriptor) Object.defineProperty(navigator, 'gpu', descriptor);
    else Reflect.deleteProperty(navigator, 'gpu');
  }
});

it('제출 직후 복사하기 전에 Snapshot이 해제되면 이미지를 전달하지 않는다', async () => {
  const descriptor = Object.getOwnPropertyDescriptor(navigator, 'gpu');
  Object.defineProperty(navigator, 'gpu', { value: {}, configurable: true });
  try {
    const profile = profileOf(personOf('sol').birth);
    const decor: IslandDecor = { items: [], flags: [], own: null, character: null };
    const shot = vi.fn();
    const page = await mount(<Snapshot profile={profile} decor={decor} onShot={shot} />);
    const pending: VoidFunction[] = [];
    const microtask = vi.spyOn(globalThis,'queueMicrotask').mockImplementationOnce(fn => { pending.push(fn); });
    mockState.onFrame?.({ frameIndex: 4 });
    microtask.mockRestore();
    expect(pending).toHaveLength(1);
    await page.unmount();
    pending[0]!();
    expect(shot).not.toHaveBeenCalled();
    expect(mockState.disposed).toBe(1);
  } finally {
    if (descriptor) Object.defineProperty(navigator, 'gpu', descriptor);
    else Reflect.deleteProperty(navigator, 'gpu');
  }
});
