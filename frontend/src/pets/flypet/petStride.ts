// What the models the app ships cover on the ground: `frontend/scripts/pets-normalize.mjs` measures, for each model,
// the speed at which its walk and its run, played at 1x, keep the planted paws still (`breeds.json`, `stride_mps`).
// The motion layer plays a clip at the pace the pet is going from these, so its paws do not slide.
import breedList from '../breeds.json';

import type { PetStrides } from './petRig';

type Measured = { model: string; height_m: number; stride_mps?: { walk: number; run: number } };

const MEASURED = new Map<string, PetStrides & { height: number }>(
  (breedList as Measured[]).flatMap((breed) =>
    breed.stride_mps ? [[breed.model, { walk: breed.stride_mps.walk, run: breed.stride_mps.run, height: breed.height_m }] as const] : [],
  ),
);

/** The strides of a model the app ships, at the height it was measured standing; null for any other file. */
export function stridesOf(modelUrl: string | null | undefined): (PetStrides & { height: number }) | null {
  return (modelUrl ? MEASURED.get(modelUrl) : null) ?? null;
}
