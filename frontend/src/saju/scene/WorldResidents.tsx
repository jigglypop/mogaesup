import { memo, useMemo } from 'react';

import type { Profile } from '../profile';
import type { V3 } from './build';
import { Wind } from './Built';
import { estateHomeOf, landingsOf } from './estateHome';
import { Guardian } from './Guardian';
import { GuestPlaques, type GuestNote } from './GuestPlaques';
import { useDog } from './HomeEstate';
import { GUARDIAN_AT } from './homes';
import { useGround } from './levels';
import type { StageBridge, StageHome } from './Stage';

const NO_NOTES: readonly GuestNote[] = [];
const GUARDIAN_SCALE = 0.8;

type ResidentProps = {
  homeId: string;
  guardian: Profile['guardian'];
  position: V3;
  facing?: number;
  playful: boolean;
};

// Mount only a resident who is actually standing at home, so an owner already
// walking the island does not load a second copy of the same character.
function Resident({ homeId, guardian, position, facing, playful }: ResidentProps) {
  const model = useDog(guardian.dog);
  if (!model) return null;
  const charms = guardian.charms.map(({ charm }) => charm).join('+');
  return (
    <group position={position} scale={GUARDIAN_SCALE} userData={{ residentControl: playful, seamId: "guardian:"+homeId }}>
      <Guardian key={`${guardian.dog}:${charms}`} guardian={guardian} model={model} position={[0, 0, 0]} facing={facing} playful={playful} />
    </group>
  );
}

type WorldResidentsProps = {
  homes: readonly StageHome[];
  bridges: readonly StageBridge[];
  focus: string | null;
  guardianAway?: boolean;
  treeAt?: readonly [number, number] | null;
  notes?: readonly GuestNote[];
  onBoard?: () => void;
};

/** The world already contains the houses and guestbook frame. Only their moving parts belong here. */
export const WorldResidents = memo(function WorldResidents({
  homes, bridges, focus, guardianAway = false, treeAt, notes = NO_NOTES, onBoard,
}: WorldResidentsProps) {
  const ground = useGround();
  const home = homes[0];
  const profile = home?.place === 'harbor' ? null : home?.profile;
  const estate = useMemo(() => {
    if (!profile?.house || !profile.reading) return null;
    const landings = landingsOf(bridges.map(({ to }) => to));
    return estateHomeOf(profile.reading, landings, profile.house, treeAt ? [treeAt[0], treeAt[1]] : null);
  }, [profile, bridges, treeAt]);
  const board = estate?.placements.find(({ kind }) => kind === 'guestbook');
  const at = estate?.guardian.at;
  return (
    <>
      {home && profile && estate && at && (
        <group key={home.id} position={[home.x, 0, home.z]}>
          {board && (
            <group userData={{ residentControl: !!onBoard }}>
              <Wind />
              <GuestPlaques at={board.at} facing={board.facing} notes={notes} onPress={onBoard} />
            </group>
          )}
          {!guardianAway && (
            <Resident homeId={home.id} guardian={profile.guardian} position={[at[0], ground(at[0], at[1]), at[1]]} facing={estate.guardian.facing} playful={home.id === focus} />
          )}
        </group>
      )}
      {homes.map((neighbour, index) => index !== 0 && neighbour.place !== 'harbor' && neighbour.profile ? (
        <group key={neighbour.id} position={[neighbour.x, 0, neighbour.z]}>
          <Resident homeId={neighbour.id} guardian={neighbour.profile.guardian} position={GUARDIAN_AT} playful={neighbour.id === focus} />
        </group>
      ) : null)}
    </>
  );
});
