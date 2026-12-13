// @vitest-environment node
import { expect, it } from 'vitest';
import { Builder, mergeBuilds, setHeadlessBuildMode } from '../scene/build';
import { steppingStones } from '../scene/plants';

it('tags only the existing stepping stones and preserves their transforms across merged batches', () => {
  setHeadlessBuildMode(true);
  try {
    const make = (id?: string) => {
      const b = new Builder(142);
      b.sprig('pebble', [-1,0,0], .3, '#45498e');
      const path = () => steppingStones(b, [[0,0],[0,2]], .56, ['#a4b679']);
      if (id) b.steppingPath(id, path);
      else path();
      b.sprig('pebble', [0,0,3], .3, '#45498e');
      return b.finish();
    };
    const original = make().sprigs[0]!;
    const first = make('main'), second = make('side');
    expect(first.sprigs[0]!.matrices).toEqual(original.matrices);
    expect(first.sprigs[0]!.colors).toEqual(original.colors);
    const merged = mergeBuilds([{build:first,at:[0,0,0]}, {build:second,at:[1,0,0]}]);
    const batch = merged.sprigs[0]!;
    expect(batch.count).toBe(original.count * 2);
    for (let i = 0; i < batch.count; i++) {
      const position = i % original.count;
      const expected = !position || position === original.count-1 ? undefined : i < original.count ? 'main' : 'side';
      expect(batch.stonePaths?.get(i)).toBe(expected);
    }
  } finally { setHeadlessBuildMode(false); }
});
