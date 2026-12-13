import type { StageBridge, StageHome, StageIsland } from './Stage';
import { EstateSite } from './estate/site';
import { estateHomeOf, landingsOf } from './estateHome';
import { APRON, BED, SHELF, bankHeight, outside } from './ocean/shore';
import type { WalkArea } from './seaWalker';
import { withWadingCove } from './worldHabitat';

// Match the same seeded coastline, shallow beach, pond and stream that were
// used to build this home. Neighbours use the shared rounded bank profile.
export function walkerTerrain(
  home: StageHome, islands: readonly StageIsland[], bridges: readonly StageBridge[],
  tree: readonly [number, number] | null, care: boolean,
): WalkArea {
  const profile = home.profile;
  let site: EstateSite | undefined;
  if (profile?.reading && profile.house && home.place !== 'harbor') {
    const layout = estateHomeOf(profile.reading,landingsOf(bridges.map(b=>b.to)),profile.house,tree ? [tree[0],tree[1]] : null);
    site = new EstateSite(care ? withWadingCove(layout) : layout);
  }
  // Include the full submerged shelf even when this village has no neighbours.
  const margin = APRON + SHELF;
  return {
    minX: Math.min(...islands.map(i=>i.x-i.half))-margin,
    maxX: Math.max(...islands.map(i=>i.x+i.half))+margin,
    minZ: Math.min(...islands.map(i=>i.z-i.half))-margin,
    maxZ: Math.max(...islands.map(i=>i.z+i.half))+margin,
    height(x,z) {
      let floor = site ? site.height(x-home.x,z-home.z) : BED;
      if (floor >= 0) return floor;
      for (let i = site ? 1 : 0; i < islands.length; i++) {
        const island = islands[i]!;
        if (Math.abs(x-island.x)>island.reach || Math.abs(z-island.z)>island.reach) continue;
        floor = Math.max(floor,bankHeight(outside(island,x,z)));
      }
      return floor;
    },
  };
}
