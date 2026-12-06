import type { SajuHome } from '../api/types';
import { houseName, profileOf, withHouse } from '../saju/profile';
import { PixelIcon } from '../saju/ui/PixelIcon';

/**
 * A 사주 home as the list of islands pictures it: its element's mark on its element's colours, and the house and the
 * guardian dog its chart gives. Loaded apart from the list, with the chart's tables. A birth this version cannot read
 * shows the plain sky.
 */
export default function ExploreIsland({ saju, sky }: { saju: SajuHome; sky: string }) {
  let profile = null;
  try {
    profile = withHouse(profileOf(saju.birth), saju.house);
  } catch {
    // Drawn as an island without a home.
  }
  if (!profile) return <span className="mg-island-sky" data-sky={sky} aria-hidden="true" />;
  return (
    <span className="mg-island-sky is-home" data-element={profile.house.style}>
      <span className="mg-island-mark" aria-hidden="true">
        <PixelIcon name={profile.house.style} size={44} />
      </span>
      <span className="mg-island-tags">
        {houseName(profile.house)} · {profile.guardian.name}
      </span>
    </span>
  );
}
