import { afterEach, describe, expect, it, vi } from 'vitest';

import { createWorldRenderer } from '../worldRenderer';

const engine = vi.hoisted(() => ({ renderers: [] as { onDeviceLost: (info: unknown) => void; disposed: number }[] }));
vi.mock('../../grain/surface', () => ({
  WebGPURenderer: class {
    onDeviceLost = (_info: unknown) => {};
    disposed = 0;
    constructor() {
      engine.renderers.push(this);
    }
    async init() {}
    dispose() {
      this.disposed++;
    }
  },
}));

describe('WebGPU로 그리는 섬의 렌더러', () => {
  afterEach(() => {
    engine.renderers.length = 0;
    vi.restoreAllMocks();
  });

  it('컨텍스트를 잃으면 엔진의 렌더러처럼 알려 캔버스가 다시 붙는다', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const lost = vi.fn();
    window.addEventListener('gaesup:renderer-lost', lost);
    const renderer = (await createWorldRenderer({ canvas: document.createElement('canvas') })) as unknown as {
      forceContextLoss: () => void;
    };
    const made = engine.renderers[0]!;
    made.onDeviceLost({ api: 'WebGPU', message: 'context lost' });
    expect(lost).toHaveBeenCalledTimes(1);
    expect((lost.mock.calls[0]![0] as CustomEvent).detail).toMatchObject({ api: 'WebGPU' });

    // Letting the canvas go loses the context on purpose: once, and without another announcement.
    renderer.forceContextLoss();
    renderer.forceContextLoss();
    made.onDeviceLost({ api: 'WebGPU', message: 'disposed' });
    expect(made.disposed).toBe(1);
    expect(lost).toHaveBeenCalledTimes(1);
    window.removeEventListener('gaesup:renderer-lost', lost);
  });
});
