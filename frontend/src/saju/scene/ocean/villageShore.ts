import { gearAtan2 } from 'thousand/gear';
import type { ShoreField } from 'thousand/eye';
import type { Coast } from '../estate/coast';
import { FLAG_ISLAND } from '../flagIsland';
import { HARBOR_ISLAND } from '../harbor';
import { WATER_LEVEL } from '../waterLevel';
import { ISLANDS } from '../terrain';
import { apron, BANK, bedHeight, DEEP, FALL, outside, WATERLINE, type OceanIsland } from './shore';

export const WATER = { deep: [0.0029, 0.031, 0.068], scatter: [0.007, 0.063, 0.086], absorb: [1.24223, 0.53519, 0.38789] } as const;

const HOME_BEACH_RAD = (5 * Math.PI) / 8;

type Spot = { x: number; z: number; place?: string };
export function villageShores(homes: readonly Spot[], flag?: Spot | null): OceanIsland[] {
  const islands: OceanIsland[] = homes.map(({ x, z, place }, i) => ({
    x, z, ...(place === 'harbor' ? HARBOR_ISLAND : i ? ISLANDS.neighbour : { ...ISLANDS.home, beach: HOME_BEACH_RAD }),
  }));
  if (flag) islands.push({ x: flag.x, z: flag.z, ...FLAG_ISLAND });
  return islands;
}

// EstateSite uses the same smooth bank profile at every bearing but stretches
// its domain over the sand. Invert it once to locate the waterline on each bank.
const submersion = (WATERLINE - BANK.lawn) / (BANK.bed - BANK.lawn);
let previous: { key: string; field: ShoreField } | undefined;
export function villageShoreField(islands: readonly OceanIsland[], owner?: Coast): ShoreField {
  const key = JSON.stringify([islands, owner?.seed, owner?.hull]);
  if (key === previous?.key) return previous.field;
  const samples = new Uint32Array(512 * 512);
  samples.fill((32767 << 16) | Math.round((WATER_LEVEL - DEEP) * 1024));
  for (const base of islands) {
    const coast = base === islands[0] ? owner : undefined;
    const island = coast ? { ...base, ...coast.hull, beach: coast.feature('beach').bearing } : base;
    const radius = island.half + FALL[1] + 9;
    const startX = Math.max(0, Math.floor((island.x - radius) * 2 + 256));
    const endX = Math.min(511, Math.ceil((island.x + radius) * 2 + 256));
    const startZ = Math.max(0, Math.floor((island.z - radius) * 2 + 256));
    const endZ = Math.min(511, Math.ceil((island.z + radius) * 2 + 256));
    for (let iz = startZ; iz <= endZ; iz++) {
      const z = (iz - 256) / 2;
      for (let ix = startX; ix <= endX; ix++) {
        const x = (ix - 256) / 2;
        let out = outside(island, x, z);
        let waterline = WATERLINE;
        if (coast) {
          const dx = x - island.x, dz = z - island.z;
          // The water and the mesh must use the same seeded bays. Far offshore,
          // fade to the hull so a small ripple at the bank never creates a long
          // radial streak across the open seabed.
          const weight = Math.min(1, Math.max(0, (12 - Math.abs(out)) / 6));
          if (weight > 0) {
            const bank = coast.bank(gearAtan2(dz, dx));
            out += (-coast.inside(dx, dz) - out) * weight;
            waterline += (submersion * (bank.lawn + bank.bed) - bank.lawn - WATERLINE) * weight;
          }
        }
        const distance = Math.max(-32768, Math.round((out - waterline) * 1024));
        const depth = Math.round((WATER_LEVEL - bedHeight(out - apron(island, x, z))) * 1024);
        const i = iz * 512 + ix;
        const old = samples[i]!;
        samples[i] = (Math.min(distance, old >> 16) << 16) | Math.min(depth, old & 65535);
      }
    }
  }
  const field = { samples, ...WATER };
  previous = { key, field };
  return field;
}
