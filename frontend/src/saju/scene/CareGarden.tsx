import { useMemo } from 'react';

import { growthStep, type HomeCare, type PlantSpecies } from '../care';
import { Builder, type V3 } from './build';
import { Built } from './Built';
import { IslandFigure } from './Decor';
import { CARE_YARD } from './estate/layout';

// The owner’s pet has its own place by a food bowl across the front lawn from the chart’s guardian.
const PET_SPOT: V3 = [CARE_YARD[0] + 0.4, 0, CARE_YARD[1]];
const PLANT_SPOT: V3 = [CARE_YARD[0] - 0.55, 0, CARE_YARD[1]];
const BOWL_SPOT: V3 = [CARE_YARD[0] + 0.78, 0, CARE_YARD[1] + 0.3];

function plantModel(species: PlantSpecies, step: number) {
  const b = new Builder(1403);
  b.cyl(0.2, 0.3, [0, 0.15, 0], '#b86a48', { top: 0.26 });
  b.cyl(0.28, 0.055, [0, 0.31, 0], '#d8845f');
  b.cyl(0.244, 0.018, [0, 0.341, 0], '#614134');
  if (step === 0) {
    b.ball(0.035, [0, 0.36, 0], '#9b7253', { scale: [1, 0.5, 1.4] });
    return b.finish();
  }
  const height = 0.16 + (step - 1) * 0.19;
  b.cyl(0.024, height, [0, 0.35 + height / 2, 0], '#5d873f', { top: 0.013, sides: 8 });
  for (let i = 0; i < step * 2; i++) {
    const angle = i * 2.4, leaf = step === 1 ? 0.062 : 0.1;
    const y = 0.39 + height * (0.1 + 0.68 * i / (step * 2));
    b.ball(leaf, [Math.cos(angle) * leaf, y, Math.sin(angle) * leaf], '#5f9247',
      { scale: [1.5, 0.32, 0.66], detail: 8 }, [0, -angle, 0.24]);
  }
  const crown = 0.35 + height;
  if (step === 3) b.ball(0.065, [0, crown, 0], '#afac52', { scale: [0.85, 1.3, 0.85] });
  if (step === 4 && species === 'sunflower') {
    for (let i = 0; i < 12; i++) {
      const angle = i * Math.PI / 6;
      b.ball(0.071, [Math.cos(angle) * 0.116, crown + Math.sin(angle) * 0.116, 0.015],
        '#f7c347', { scale: [1.2, 0.58, 0.4], detail: 8 }, [0, 0, angle]);
    }
    b.ball(0.095, [0, crown, 0.04], '#694128', { scale: [1, 1, 0.57] });
  } else if (step === 4) {
    for (const [x, y, z] of [[-0.09, -0.15, 0.06], [0.09, -0.07, 0.065], [0.04, -0.29, -0.05]] as const) {
      b.ball(0.088, [x, crown + y, z], '#cb4c35');
    }
  }
  return b.finish();
}

function Plant({ species, step }: { species: PlantSpecies; step: number }) {
  const build = useMemo(() => plantModel(species, step), [species, step]);
  return <group position={PLANT_SPOT}><Built build={build} origin={PLANT_SPOT} /></group>;
}

function FoodBowl({ fed }: { fed: boolean }) {
  const build = useMemo(() => {
    const b = new Builder(3601);
    b.cyl(0.16, 0.115, [0, 0.059, 0], '#6dada9', { top: 0.13 });
    b.cyl(0.103, 0.012, [0, 0.117, 0], '#415f5c');
    if (fed) for (let i = 0; i < 10; i++) {
      const angle = i * 2.4, radius = Math.sqrt(i) * 0.024;
      b.ball(0.026, [Math.cos(angle) * radius, 0.134, Math.sin(angle) * radius], '#b17a46', { detail: 8 });
    }
    return b.finish();
  }, [fed]);
  return <group position={BOWL_SPOT}><Built build={build} origin={BOWL_SPOT} /></group>;
}

/** A small seated dog while a removed or unavailable imported breed has no model. */
function DogFallback() {
  const build = useMemo(() => {
    const b = new Builder(412);
    b.ball(0.22, [0, 0.22, 0], '#b99571', { scale: [0.8, 1, 1.25] });
    b.ball(0.17, [0, 0.43, 0.14], '#ccab86');
    for (const side of [-1, 1]) {
      b.ball(0.09, [side * 0.135, 0.41, 0.11], '#8d6a4f', { scale: [0.65, 1.4, 0.8] });
      b.ball(0.02, [side * 0.06, 0.47, 0.285], '#322922');
      b.ball(0.07, [side * 0.1, 0.067, 0.17], '#c8a17d', { scale: [0.8, 0.8, 1.23] });
    }
    b.ball(0.038, [0, 0.415, 0.307], '#49372b');
    return b.finish();
  }, []);
  return <Built build={build} origin={[0, 0, 0]} />;
}

export function CareGarden({ care }: { care: HomeCare }) {
  return <>
    {care.pet && <>
      <group position={PET_SPOT} rotation={[0, 0.35, 0]}>
        <IslandFigure key={care.pet.modelUrl} url={care.pet.modelUrl} height={0.64} pose="idle" fallback={<DogFallback />} />
      </group>
      <FoodBowl fed={care.pet.fedToday} />
    </>}
    {care.plant && <Plant species={care.plant.species} step={growthStep(care.plant.wateredDays)} />}
  </>;
}
