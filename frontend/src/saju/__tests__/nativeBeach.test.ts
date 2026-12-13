import { expect, it } from 'vitest';
import { profileOf } from '../profile';
import { estateHomeOf } from '../scene/estateHome';
import { EstateSite } from '../scene/estate/site';
import { beachStone, buildStrand } from '../scene/estate/strand';
import { worldHabitat } from '../scene/worldHabitat';
import { personOf } from './people';

it('uses one continuous dry sand mask for the shore, surf camp, grass and grain grid', () => {
  const profile = profileOf(personOf('sol').birth);
  const estate = estateHomeOf(profile.reading, [], profile.house);
  const site = new EstateSite(estate);
  const { grid, stones } = buildStrand(site);
  expect(grid.length).toBe(4 + 257 * 257 * 4);
  expect(grid.every(Number.isFinite)).toBe(true);
  for (const [u,v] of [[-3.1,4.4],[0,3.65],[-2.55,3],[.5,6]] as const) {
    expect(site.sand(...site.beachPoint(u,v))).toBeGreaterThan(.9);
  }
  let dry = 0, submerged = 0;
  for (let i=4; i<grid.length; i+=4) {
    const area = grid[i+1]! * 240 / 65536;
    if (grid[i]! > -.3) dry += area;
    else submerged += area;
  }
  expect(dry).toBeGreaterThan(75);
  expect(submerged).toBeGreaterThan(.3);
  const plants = worldHabitat(estate, 'default', [], [], []);
  expect(plants.every(p => p.form !== 'grass' || site.sand(p.x,p.z) <= .03)).toBe(true);
  expect(stones.length).toBeGreaterThan(2);
  for (const p of stones) {
    expect(Math.abs(p.y + p.scale * .095 - site.height(p.x,p.z))).toBeLessThan(.09);
  }
  for (const variant of [0,1,2]) {
    const rock = beachStone(variant,29);
    expect(rock.localAabb.minY).toBeLessThan(0);
    expect(rock.localAabb.maxY).toBeGreaterThan(0);
  }
});
