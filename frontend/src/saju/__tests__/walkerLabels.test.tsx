import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { mount } from '../../__tests__/mount';
import { SELF } from '../live';
import { Labels } from '../scene/Walkers';

describe('걷는 사람들의 이름표', () => {
  // jsdom has no CSS.escape, which the labels find one another by; the ids here need no escaping.
  beforeAll(() => {
    vi.stubGlobal('CSS', { escape: (value: string) => value });
  });
  afterAll(() => {
    vi.unstubAllGlobals();
  });

  it('한 층을 펫의 말풍선과 함께 쓰고, 떠날 때는 제 이름표만 거둔다', async () => {
    const host = document.createElement('div');
    // What a pet says is laid in the same layer by the yard (CareGarden).
    const bubble = document.createElement('div');
    bubble.className = 'mg-pet-bubble';
    host.append(bubble);
    const layer = { current: host };
    const names = (id: string) => (id === SELF ? '솔' : '하늘');
    const view = await mount(<Labels layer={layer} ids={[SELF, 'u-2']} names={names} faces={() => null} design="glass" onChange={() => undefined} />);
    expect([...host.querySelectorAll('[data-walker]')].map((element) => element.textContent)).toEqual(['솔', '하늘']);
    // One of them leaves: their label goes, the bubble stays.
    await view.rerender(<Labels layer={layer} ids={[SELF]} names={names} faces={() => null} design="glass" onChange={() => undefined} />);
    expect(host.querySelectorAll('[data-walker]')).toHaveLength(1);
    expect(host.contains(bubble)).toBe(true);
    // The viewer's own walker leaves the picture (placing something, a tile brush held): no labels, the bubble still there.
    await view.unmount();
    expect(host.querySelectorAll('[data-walker]')).toHaveLength(0);
    expect(host.contains(bubble)).toBe(true);
  });
});
