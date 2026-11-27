import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import type { Group } from 'three';

import { Built } from './Built';
import { Builder, type V3 } from './build';
import { beachLanding, cruisePose, SEAT_HEIGHT, TRIP_MS } from './surfBeach';
import type { IslandShape } from './terrain';
import { MOVING } from './Static';

export type BoatRide = {
  pose: () => ReturnType<typeof cruisePose>;
  landing: [number, number, number];
};

export function useBeachTrip(id: string | null, shape: IslandShape, bearing: number) {
  const [trip, setTrip] = useState<{ id: string; start: number } | null>(null);
  const started = trip && trip.id === id ? trip.start : null;
  useEffect(() => {
    if (!trip) return;
    if (id !== trip.id) {
      setTrip(null);
      return;
    }
    const timer = setTimeout(() => setTrip(null), Math.max(0, trip.start + TRIP_MS - performance.now()));
    return () => clearTimeout(timer);
  }, [id, trip]);
  const landing = useMemo(() => beachLanding(shape, bearing), [shape, bearing]);
  const ride = useMemo<BoatRide | null>(() => started === null ? null : ({
    pose: () => cruisePose(shape, bearing, performance.now() - started),
    landing,
  }), [started, shape, bearing, landing]);
  const position = useCallback((): [number, number, number] | null => {
    if (!ride) return null;
    const { x, y, z } = ride.pose();
    return [x, y, z];
  }, [ride]);
  const board = () => { if (id) setTrip({ id, start: performance.now() }); };
  return { ride, landing, position, board, returnToBeach: () => setTrip(null) };
}

/** The launch's bow points along +z, like the walkers. */
export function BoatHull() {
  const hull = useMemo(() => {
    const b = new Builder(27);
    const stations = [[-1.48, 0.48, 0.32], [-1.0, 0.66, 0.32], [0, 0.72, 0.34], [0.85, 0.56, 0.37], [1.58, 0.065, 0.52]] as const;
    const shell = stations.map(([z, w, y]): V3[] => [[-w, y, z], [-w * 0.82, 0.015, z], [0, -0.27, z], [w * 0.82, 0.015, z], [w, y, z]]);
    const finish = { rough: 0.65, twoSided: true };
    b.sheet(shell, '#197c91', finish);
    b.sheet([shell[0]!, shell[0]!.map(([x, , z]) => [x, 0.32, z] as V3)], '#197c91', finish);
    const floor = stations.map(([z, w]): V3[] => [[-w * 0.85, 0.2, z], [w * 0.85, 0.2, z]]);
    b.sheet(floor, '#b98757', { surface: 'wood', rough: 0.85, twoSided: true });
    for (const side of [-1, 1]) {
      const rim = stations.map(([z, w, y]): V3 => [side * w, y, z]);
      b.limb(rim, rim.map(() => 0.045), '#fff4d9', { sides: 6 });
    }
    b.box([1.2, 0.07, 0.39], [0, SEAT_HEIGHT - 0.035, -0.03], '#dfab71', { surface: 'wood' });
    b.box([1.08, 0.07, 0.3], [0, 0.3, -0.88], '#dfab71', { surface: 'wood' });
    b.cyl(0.038, 3.1, [0, 1.65, 1.08], '#dfab71', { sides: 8, surface: 'wood' });
    const sailRow = (fraction: number): V3[] => {
      const y = 1.28 + 1.85 * fraction;
      const foot = 1 - fraction;
      return [[0, y, 1.07], [0.27 * foot, y, 1.07 - 0.65 * foot], [0.34 * foot, y, 1.05 - 1.47 * foot]];
    };
    const bands = [0, 0.28, 0.46, 0.64, 0.985];
    ['#ffeed3', '#ed754c', '#27a7a5', '#fff3d9'].forEach((color, i) => {
      b.sheet([sailRow(bands[i]!), sailRow(bands[i + 1]!)], color, { rough: 0.95, twoSided: true });
    });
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
