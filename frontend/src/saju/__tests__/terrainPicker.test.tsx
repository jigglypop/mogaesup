import { act } from 'react';

import { describe, expect, it, vi } from 'vitest';

import { mount } from '../../__tests__/mount';
import { TerrainPicker } from '../ui/TerrainPicker';

describe('칸 타일 고르기', () => {
  it('타일을 누르면 붓이 되고, 섬 전체는 그 붓으로 깔라고 한다', async () => {
    const onBrush = vi.fn();
    const onFill = vi.fn();
    const { container, unmount } = await mount(
      <TerrainPicker value="default" brush="snow" onBrush={onBrush} onFill={onFill} />,
    );
    const buttons = [...container.querySelectorAll('button')];
    expect(buttons.find((button) => button.textContent?.includes('눈밭'))?.getAttribute('aria-pressed')).toBe('true');
    await act(async () => { buttons.find((button) => button.textContent?.includes('이끼'))?.click(); });
    expect(onBrush).toHaveBeenCalledWith('moss');
    await act(async () => { buttons.find((button) => button.textContent === '섬 전체')?.click(); });
    expect(onFill).toHaveBeenCalledWith('snow');
    await unmount();
  });

  it('쌓기와 깎기도 붓이고, 블록이 있을 때만 모두 내릴 수 있다', async () => {
    const onBrush = vi.fn();
    const onFill = vi.fn();
    const onLevel = vi.fn();
    const { container, unmount, rerender } = await mount(
      <TerrainPicker value="moss" brush="raise" onBrush={onBrush} onFill={onFill} blocks={0} onLevel={onLevel} />,
    );
    const named = (name: string) => [...container.querySelectorAll('button')].find((button) => button.textContent?.trim() === name)!;
    expect(named('쌓기').getAttribute('aria-pressed')).toBe('true');
    expect(named('깎기').getAttribute('aria-pressed')).toBe('false');
    await act(async () => { named('깎기').click(); });
    expect(onBrush).toHaveBeenCalledWith('lower');
    await act(async () => { named('쌓기').click(); });
    expect(onBrush).toHaveBeenLastCalledWith(null);
    // A block tool is no terrain: the whole island is filled with what it already wears.
    await act(async () => { named('섬 전체').click(); });
    expect(onFill).toHaveBeenCalledWith('moss');
    expect(named('모두 내리기').disabled).toBe(true);
    await rerender(<TerrainPicker value="moss" brush={null} onBrush={onBrush} onFill={onFill} blocks={3} onLevel={onLevel} />);
    // Asked twice: the first press only asks, and it can be taken back.
    await act(async () => { named('모두 내리기').click(); });
    expect(onLevel).not.toHaveBeenCalled();
    expect(container.querySelector('[role=alertdialog]')?.textContent).toContain('3칸');
    await act(async () => { named('취소').click(); });
    expect(container.querySelector('[role=alertdialog]')).toBeNull();
    await act(async () => { named('모두 내리기').click(); });
    await act(async () => { named('내리기').click(); });
    expect(onLevel).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[role=alertdialog]')).toBeNull();
    await unmount();
  });
});
