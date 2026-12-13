import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { init, gpu, world } = vi.hoisted(() => ({
  init: vi.fn<() => Promise<void>>(),
  // A test that needs a working renderer gives it a backend; without one, starting it fails.
  gpu: { backend: undefined as { isWebGPUBackend: boolean } | undefined, made: [] as { toneMapping: number }[] },
  world: vi.fn((_props: { model: { children: unknown[] } }) => null),
}));
vi.mock('../../grain/surface', () => ({
  WebGPURenderer: class {
    init = init;
    backend = gpu.backend;
    toneMapping = 0;
    constructor() { gpu.made.push(this); }
    render() {}
    setClearColor() {}
    setPixelRatio() {}
    setSize() {}
    dispose() {}
  },
}));
// The engine's world does not run here: the stand-in records what the viewer hands it.
vi.mock('../../grain/view', async (original) => ({ ...await original<typeof import('../../grain/view')>(), ViewWorld: world }));

import { _roots } from '../../grain/host';
import * as THREE from '../../grain/scene';

import { ModelViewer } from '../viewer';

const watcher = class {
  observe() {}
  disconnect() {}
};
const badge = (container: HTMLElement) => container.querySelector('.renderer-badge')?.textContent;
/** `load` calls this once the model is parsed; there is no model to parse here. */
const initialize = (viewer: ModelViewer) => (viewer as unknown as { initialize(): Promise<void> }).initialize();

describe('렌더러 표시', () => {
  let container: HTMLElement;
  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', watcher);
    vi.stubGlobal('IntersectionObserver', watcher);
    container = document.body.appendChild(document.createElement('div'));
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    init.mockReset();
    gpu.backend = undefined; gpu.made.length = 0; world.mockClear();
    container.remove();
  });

  it('시작하는 동안은 초기화 중이라고 알린다', () => {
    const viewer = new ModelViewer(container, 'studio');
    expect(badge(container)).toBe('WebGPU 초기화 중');
    expect(container.dataset['renderer']).toBeUndefined();
    viewer.dispose();
  });

  it('WebGPU 초기화가 실패하면 초기화 중에 머물지 않고 실패를 보인다', async () => {
    init.mockRejectedValue(new Error('WebGPU is not supported'));
    const viewer = new ModelViewer(container, 'studio');
    await expect(initialize(viewer)).rejects.toThrow('WebGPU is not supported');
    expect(container.dataset['renderer']).toBe('error');
    expect(badge(container)).toBe('렌더러 초기화 실패');
    viewer.dispose();
  });

  it('다시 시도하는 동안은 다시 초기화 중이라고 알린다', async () => {
    init.mockRejectedValueOnce(new Error('first'));
    const viewer = new ModelViewer(container, 'studio');
    await expect(initialize(viewer)).rejects.toThrow('first');
    await Promise.resolve();

    let finish!: () => void;
    init.mockReturnValueOnce(new Promise<void>((done) => (finish = done)));
    const retry = initialize(viewer);
    expect(badge(container)).toBe('WebGPU 초기화 중');
    expect(container.dataset['renderer']).toBeUndefined();
    finish();
    // The stub has no backend or canvas for a real root, so this try fails too, and says so.
    await retry.catch(() => undefined);
    expect(container.dataset['renderer']).toBe('error');
    viewer.dispose();
  });

  it('크기나 보이는 상태가 바뀌어도 그리는 방식과 화소 비율 상한을 지키고, 톤 매핑은 Neutral로 둔다', async () => {
    const resized: (() => void)[] = [], shown: ((entries: { isIntersecting: boolean }[]) => void)[] = [];
    vi.stubGlobal('ResizeObserver', class extends watcher { constructor(callback: () => void) { super(); resized.push(callback); } });
    vi.stubGlobal('IntersectionObserver', class extends watcher {
      constructor(callback: (entries: { isIntersecting: boolean }[]) => void) { super(); shown.push(callback); }
    });
    vi.stubGlobal('devicePixelRatio', 3);
    gpu.backend = { isWebGPUBackend: true };
    const viewer = new ModelViewer(container, 'studio');
    await initialize(viewer);
    const state = () => _roots.get(container.querySelector('canvas')!)!.store.getState();
    expect(gpu.made[0]!.toneMapping).toBe(THREE.NeutralToneMapping);
    expect([state().frameloop, state().viewport.dpr]).toEqual(['demand', 1.5]);

    resized[0]!();
    expect([state().frameloop, state().viewport.dpr]).toEqual(['demand', 1.5]);
    shown[0]!([{ isIntersecting: false }]);
    expect([state().frameloop, state().viewport.dpr]).toEqual(['never', 1.5]);
    resized[0]!();
    expect([state().frameloop, state().viewport.dpr]).toEqual(['never', 1.5]);
    shown[0]!([{ isIntersecting: true }]);
    expect([state().frameloop, state().viewport.dpr]).toEqual(['demand', 1.5]);
    viewer.dispose();
  });

  it('사용자 모델은 원본 SHA-256을 확인한 후에만 같은 바이트를 변환한다', async () => {
    gpu.backend = { isWebGPUBackend: true };
    const file = readFileSync('public/gltf/decor/nature-rock-round.glb');
    const sha256 = createHash('sha256').update(file).digest('hex');
    const path = '/api/avatar-factory/jobs/job/native-parts/v1/top.runtime.glb?revision=2';
    const request = vi.fn(async (_url: string) => new Response(Uint8Array.from(file).buffer));
    const posted = vi.fn();
    vi.stubGlobal('fetch', request);
    vi.stubGlobal('Worker', class {
      onmessage?: (event: { data: { error: string } }) => void;
      postMessage(data: ArrayBuffer) {
        posted(createHash('sha256').update(new Uint8Array(data)).digest('hex'));
        this.onmessage?.({ data: { error: 'worker rejected fixture' } });
      }
      terminate() {}
    });
    const viewer = new ModelViewer(container, 'world');
    try {
      await expect(viewer.load(path, { sha256: '0'.repeat(64) })).rejects.toThrow('고정한 몸 버전');
      expect(posted).not.toHaveBeenCalled();
      await expect(viewer.load(path, { sha256 })).rejects.toThrow('worker rejected fixture');
      expect(posted.mock.calls).toEqual([[sha256]]);
      expect(request.mock.calls.map(([url]) => url)).toEqual([path, path]);
    } finally { viewer.dispose(); }
  });

  it('이동 미리보기는 매번 grain을 한 번만 내려받아 파싱한 모델을 직접 넘긴다', async () => {
    gpu.backend = { isWebGPUBackend: true };
    const bytes = readFileSync('public/gltf/guardians/02.grain');
    vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 1, height: 1, close() {} })));
    const dictionary = readFileSync('public/gltf/guardians/_motion.gseam');
    const request = vi.fn(async (url: string) =>
      new Response(new Uint8Array(url.endsWith('.gseam') ? dictionary : bytes).buffer));
    vi.stubGlobal('fetch', request);
    const blob = vi.spyOn(URL, 'createObjectURL');
    const check = async (viewer: ModelViewer) => {
      const before = world.mock.calls.length;
      const modelCount = () => request.mock.calls.filter(([url]) => url.endsWith('.grain')).length;
      const previous = modelCount();
      void viewer.load('/gltf/guardians/02.glb').catch(() => undefined);
      await vi.waitFor(() => expect(world.mock.calls.length).toBeGreaterThan(before));
      expect(modelCount()).toBe(previous + 1);
      expect(request).toHaveBeenCalledWith('/gltf/guardians/02.grain', expect.anything());
      const handed = world.mock.calls.at(-1)![0].model;
      expect(handed).toBe((viewer as unknown as { model: { gltf: { scene: unknown } } }).model.gltf.scene);
      expect(handed.children.length).toBeGreaterThan(0);
    };
    const first = new ModelViewer(container, 'world');
    await check(first);
    await check(first);
    first.dispose();
    const second = new ModelViewer(container, 'world');
    await check(second);
    second.dispose();
    expect(request.mock.calls.map(([url]) => url)).toEqual([
      '/gltf/guardians/02.grain', '/gltf/guardians/_motion.gseam',
      '/gltf/guardians/02.grain', '/gltf/guardians/02.grain',
    ]);
    expect(blob).not.toHaveBeenCalled();
  });
});
