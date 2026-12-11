import { act } from 'react';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiRequestError } from '../../api/client';
import type { SajuDecor } from '../../api/types';
import { mount } from '../../__tests__/mount';

const api = vi.hoisted(() => ({ decor: vi.fn(), setTerrain: vi.fn(), placeDecor: vi.fn() }));
vi.mock('../../api/endpoints', () => ({ sajuApi: api }));

const { useDecor } = await import('../decor');

const EMPTY: SajuDecor = { items: [], flags: [], character: null };
let held: ReturnType<typeof useDecor> | null = null;
function Probe({ username = 'sol' }: { username?: string }) {
  held = useDecor(username, 'u-sol');
  return null;
}
const decor = () => held!;
/** Lets promises already settled go on, without letting any time pass. */
const settle = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

describe('바닥을 칠하고 쌓은 것의 저장', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    api.decor.mockResolvedValue(EMPTY);
    // The server answers with what it was sent, laid over what it had.
    let kept: SajuDecor = EMPTY;
    api.setTerrain.mockImplementation(async (body: { tiles?: SajuDecor['tiles']; blocks?: SajuDecor['blocks'] }) => {
      kept = { ...kept, ...(body.tiles ? { tiles: body.tiles } : {}), ...(body.blocks ? { blocks: body.blocks } : {}) };
      return kept;
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.resetAllMocks();
    held = null;
  });

  it('누르는 대로 섬에 보이고, 손을 멈추면 그동안 한 것이 한 번에 올라간다', async () => {
    const view = await mount(<Probe />);
    await settle();
    await act(async () => decor().paint([{ x: 0, z: 0 }], 'snow'));
    await act(async () => decor().stack([{ x: 0, z: 0 }], 1));
    await act(async () => decor().stack([{ x: 0, z: 0 }, { x: 1, z: 0 }], 1));
    expect(decor().decor?.tiles).toEqual([{ x: 0, z: 0, terrain: 'snow' }]);
    expect(decor().decor?.blocks).toEqual([{ x: 0, z: 0, h: 2 }, { x: 1, z: 0, h: 1 }]);
    expect(api.setTerrain).not.toHaveBeenCalled();
    await pass(699);
    expect(api.setTerrain).not.toHaveBeenCalled();
    await pass(1);
    expect(api.setTerrain).toHaveBeenCalledTimes(1);
    expect(api.setTerrain).toHaveBeenCalledWith({
      expectedOwnerId: 'u-sol',
      tiles: [{ x: 0, z: 0, terrain: 'snow' }],
      blocks: [{ x: 0, z: 0, h: 2 }, { x: 1, z: 0, h: 1 }],
    });
    await settle();
    expect(decor().decor?.blocks).toEqual([{ x: 0, z: 0, h: 2 }, { x: 1, z: 0, h: 1 }]);
    expect(decor().problem).toBe('');
    // Only what changed since goes up the next time.
    await act(async () => decor().stack([{ x: 1, z: 0 }], -1));
    await pass(700);
    expect(api.setTerrain).toHaveBeenLastCalledWith({ expectedOwnerId: 'u-sol', blocks: [{ x: 0, z: 0, h: 2 }] });
    await view.unmount();
  });

  it('쉬지 않고 눌러도 사 초에 한 번은 올라간다', async () => {
    const view = await mount(<Probe />);
    await settle();
    for (let press = 0; press < 10; press++) {
      await act(async () => decor().stack([{ x: press, z: 0 }], 1));
      await pass(500);
    }
    // Ten presses half a second apart: none paused long enough, and one save went up at four seconds.
    expect(api.setTerrain).toHaveBeenCalledTimes(1);
    expect(api.setTerrain.mock.calls[0]![0].blocks).toHaveLength(8);
    expect(decor().decor?.blocks).toHaveLength(10);
    await pass(700);
    expect(api.setTerrain).toHaveBeenCalledTimes(2);
    expect(api.setTerrain.mock.calls[1]![0].blocks).toHaveLength(10);
    await view.unmount();
  });

  it('섬을 떠나면 기다리던 것이 바로 올라간다', async () => {
    const view = await mount(<Probe />);
    await settle();
    await act(async () => decor().stack([{ x: 3, z: 3 }], 2));
    expect(api.setTerrain).not.toHaveBeenCalled();
    await view.unmount();
    await settle();
    expect(api.setTerrain).toHaveBeenCalledWith({ expectedOwnerId: 'u-sol', blocks: [{ x: 3, z: 3, h: 2 }] });
  });

  it('저장이 거절되면 까닭을 말하고 섬은 저장된 대로 돌아간다', async () => {
    const view = await mount(<Probe />);
    await settle();
    api.setTerrain.mockRejectedValueOnce(new ApiRequestError(429, 'too_many', '잠시 후 다시 해 주세요.'));
    await act(async () => decor().stack([{ x: 3, z: 3 }], 1));
    expect(decor().decor?.blocks).toEqual([{ x: 3, z: 3, h: 1 }]);
    await pass(700);
    await settle();
    expect(decor().problem).toBe('잠시 후 다시 해 주세요.');
    expect(decor().decor?.blocks ?? []).toEqual([]);
    await view.unmount();
  });
});
