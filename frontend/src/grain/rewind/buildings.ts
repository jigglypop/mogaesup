import type { CustomWorldSceneInput } from 'thousand/eye';
import { buildings } from './buildingLayout';

// Only marked interactive geometry receives a nonzero selection ID.
export const buildingWGSL = `
@group(0) @binding(12) var<storage, read> buildingData: array<u32>;
fn buildingId(inst: u32) -> u32 {
  if (inst >= arrayLength(&buildingData)) { return 0u; }
  return buildingData[inst];
}
`;

export function buildingWords(scene: CustomWorldSceneInput, idFor: (id: string) => number) {
  const groups = buildings.get(scene) ?? [];
  let max = 0;
  for (const g of groups) for (const piece of g.pieces) max=Math.max(max,scene.instances[piece.slot]!.instanceId);
  const data=new Uint32Array(max+1);
  for (const g of groups) {
    const id=idFor(g.id);
    for (const piece of g.pieces) data[scene.instances[piece.slot]!.instanceId]=id;
  }
  return data;
}
