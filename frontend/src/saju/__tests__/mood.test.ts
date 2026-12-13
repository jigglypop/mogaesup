import { describe, expect, it } from 'vitest';

import { NIGHT, SUMMER, skyTexture, WATER_LEVEL } from '../scene/mood';

describe('마을의 시각', () => {
  it('하늘에는 분홍이 없다: 머리 위도 수평선도 파랑이 빨강보다 짙다', () => {
    // What the sea mirrors on the faces of its waves is the sky's horizon: a pink one streaks the whole sea pink.
    for (const mood of [SUMMER, NIGHT]) {
      for (const part of ['zenith', 'toward', 'away'] as const) expect(mood[part][2]).toBeGreaterThan(mood[part][0]);
    }
  });

  it('한여름 낮의 해는 높이 떠 있고 희다, 여름밤의 달빛은 그보다 훨씬 약하다', () => {
    expect(SUMMER.toSun.length()).toBeCloseTo(1, 9);
    expect(SUMMER.toSun.y).toBeGreaterThan(Math.sin((45 * Math.PI) / 180));
    expect(NIGHT.sunPower).toBeLessThan(SUMMER.sunPower / 2);
    // A sunlit white wall stays under the glow's threshold (look's GLOW): the day does not burn.
    expect(SUMMER.sunPower / Math.PI).toBeLessThan(1.05);
  });

  it('등불은 낮에 약하고 밤에 밝다', () => {
    expect(SUMMER.lamps).toBeGreaterThan(0);
    expect(SUMMER.lamps).toBeLessThan(1);
    expect(NIGHT.lamps).toBeGreaterThan(1);
  });

  it('하늘은 한 장의 그림으로, 물은 잔디 아래에 있다', () => {
    const sky = skyTexture(SUMMER);
    expect(sky.image!.width).toBe(256);
    expect(sky.image!.height).toBe(128);
    expect(WATER_LEVEL).toBeLessThan(0);
  });
});
