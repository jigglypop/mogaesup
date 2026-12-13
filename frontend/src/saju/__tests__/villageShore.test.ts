import { describe, expect, it } from 'vitest';

import { profileOf } from '../profile';
import { EstateSite } from '../scene/estate/site';
import { estateHomeOf } from '../scene/estateHome';
import { FLAG_ISLAND } from '../scene/flagIsland';
import { WATER_LEVEL } from '../scene/mood';
import { bedHeight, beyondAprons, shoreAt } from '../scene/ocean/shore';
import { villageShoreField, villageShores } from '../scene/ocean/villageShore';
import { ISLANDS } from '../scene/terrain';
import { personOf } from './people';

describe('Thousand-Eye village shore', () => {
  const shapes = villageShores(
    [{ x: 0, z: 0 }, { x: 42, z: 0 }, { x: 0, z: -55, place: 'harbor' }],
    { x: -46, z: -42 },
  );

  it('uses the village shore and seabed at the home beach, between islands and in deep water', () => {
    const field = villageShoreField(shapes);
    expect(field.samples.length).toBe(512 * 512);
    expect(shapes.map(s => s.half)).toEqual([30, 5.5, 17, FLAG_ISLAND.half]);
    expect(shapes[0]!.corner).toBe(ISLANDS.home.corner);
    for (const [x, z] of [[-14, 34], [30, 1.5], [34, 0], [44, 7.5], [-45.5, -39], [6, -71], [109, 95]] as const) {
      const word = field.samples[(2 * z + 256) * 512 + 2 * x + 256]!;
      const distance = Math.max(-32768, Math.min(32767, Math.round(1024 * shoreAt(shapes, x, z).distance)));
      expect(word >> 16).toBe(distance);
      expect(word & 65535).toBe(Math.round(1024 * (WATER_LEVEL - bedHeight(beyondAprons(shapes, x, z)))));
    }
  });

  it('places surf at the actual bank on translated estates, including headlands and the sand shelf', () => {
    const islands = villageShores([{ x: 2.5, z: -6 }]);
    const make = (id: string) => {
      const profile = profileOf(personOf(id).birth);
      return estateHomeOf(profile.reading, [], profile.house);
    };
    const estate = make('sol');
    const field = villageShoreField(islands, estate.coast);
    const site = new EstateSite(estate);
    const errors: number[] = [];
    for (let iz = 172; iz <= 316; iz++) {
      for (let ix = 189; ix <= 333; ix++) {
        const x = (ix - 256) / 2 - 2.5, z = (iz - 256) / 2 + 6;
        if (Math.abs(site.shore(x, z)) > 0.7 || site.streamAt(x, z) > -0.3) continue;
        const depth = WATER_LEVEL - site.height(x, z);
        const distance = (field.samples[iz * 512 + ix]! >> 16) / 1024;
        if (Math.abs(depth) < 0.025) errors.push(Math.abs(distance));
        if (Math.abs(depth) > 0.07) expect(Math.sign(distance)).toBe(Math.sign(depth));
      }
    }
    console.log('Resting waterline samples', errors.length, 'max distance (m)', Math.max(...errors));
    expect(errors.length).toBeGreaterThan(20);
    expect(Math.max(...errors)).toBeLessThan(0.2);
    expect(villageShoreField(islands, estate.coast)).toBe(field);
    expect(villageShoreField(islands, make('bori').coast)).not.toBe(field);
  });

  it('reuses geometry across decor changes and updates the field when an island moves', () => {
    const first = villageShoreField(shapes);
    expect(villageShoreField(shapes.map(s => ({ ...s })))).toBe(first);
    const second = villageShoreField(shapes.slice(0, 1));
    expect(second).not.toBe(first);
    expect(second.samples[256 * 512 + 340]).not.toEqual(first.samples[256 * 512 + 340]);
  });
});
