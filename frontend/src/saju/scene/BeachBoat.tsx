import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '../../grain/host';
import type { Group } from '../../grain/scene';

import { Built } from './Built';
import { drawBoatHull } from './boatHull';
import { Builder } from './build';
import { cruisePose, SEAT_HEIGHT, useBeachTrip, type BoatRide } from './surfBeach';
import type { IslandShape } from './terrain';
import { MOVING } from './Static';

export { useBeachTrip, type BoatRide };

/** The launch's bow points along +z, like the walkers. */
export function BoatHull() {
  const hull = useMemo(() => {
    const b = new Builder(27);
    drawBoatHull(b);
    return b.finish();
  }, []);
  return <Built build={hull} origin={[0, 0, 0]} />;
}

export function BeachBoat({ shape, bearing, ride }: { shape: IslandShape; bearing: number; ride: BoatRide | null }) {
  const hull = useRef<Group>(null);
  const berth = useMemo(() => cruisePose(shape, bearing, 0), [shape, bearing]);
  useFrame(() => {
    if (!ride || !hull.current) return;
    const { x, y, z, facing } = ride.pose();
    hull.current.position.set(x, y, z);
    hull.current.rotation.y = facing;
  });
  // R3F keeps unchanged props, so a returning craft must explicitly take its berth again.
  useEffect(() => {
    if (!ride && hull.current) {
      hull.current.position.set(berth.x, berth.y, berth.z);
      hull.current.rotation.y = berth.facing;
    }
  }, [ride, berth]);
  return (
    <group ref={hull} userData={MOVING} position={[berth.x, berth.y, berth.z]} rotation-y={berth.facing}>
      <BoatHull />
    </group>
  );
}

export function PassengerHull() {
  return <group position-y={-SEAT_HEIGHT} userData={MOVING}><BoatHull /></group>;
}
