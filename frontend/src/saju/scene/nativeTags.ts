import { packLinearRgbToSrgb8, type CustomWorldSceneInput } from 'thousand/eye';

// WorldGBuf carries the native material and 16-bit instance ID, but the
// authored extra byte is only in the packed BLAS. Never guess it from RGB.
// Each bit applies only to hits of its own material family. Unknowns,
// conflicting subtypes and reserved sky/ocean IDs retain native shading.
const UNKNOWN = 256;
const INST_COLOR = 256;
const STRIDE = 20;
// These two exact packed constants are authored by classifyMeshLook. Paper
// screens and generic emissive surfaces share material 31 and stay native.
const ROOM = packLinearRgbToSrgb8(0.96, 0.82, 0.50, 0) & 0xffffff;
const LANTERN = packLinearRgbToSrgb8(1, 0.84, 0.45, 0) & 0xffffff;
export function nativeTags(source: CustomWorldSceneInput): Uint32Array {
  const result = new Uint32Array(65536).fill(UNKNOWN);
  const { blases, allTriWords } = source.blasBuffers;
  const cache = new Map<number, number>();
  for (const inst of source.instances) {
    if (inst.instanceId < 0 || inst.instanceId >= 65534) continue;
    // The instanced sprig palette may override particular triangle colours.
    // No cloth, metal or lamp subtype is inferred for those plants or rocks.
    if (inst.flags & INST_COLOR) continue;
    if (inst.matId >= 0 && inst.matId !== 27 && inst.matId !== 29 && inst.matId !== 31) continue;
    const key = inst.blasId * 64 + inst.matId + 1;
    let tag = cache.get(key);
    if (tag === undefined) {
      const mesh = blases[inst.blasId];
      if (!mesh) continue;
      let allowed = 0, rejected = 0;
      let autumnBark = false, autumnLeaves = false;
      const end = (mesh.triOffset + mesh.triCount) * STRIDE;
      for (let i = mesh.triOffset * STRIDE; i < end; i += STRIDE) {
        const material = inst.matId < 0 ? allTriWords[i + 3]! : inst.matId;
        const extra = allTriWords[i + 16]! >>> 24;
        if (material === 27) {
          if (extra >= 236) allowed |= 1;
          else rejected |= 1;
        } else if (material === 28 || material === 30) {
          // The maple builder marks both its leaf and bark triangles.
          // An ordinary timber roughness of 214 alone is not a tree ID.
          if (extra !== 214) rejected |= 16;
          else if (material === 28) autumnBark = true;
          else autumnLeaves = true;
        } else if (material === 29) {
          if (extra >= 24 && extra <= 92) allowed |= 2;
          else rejected |= 2;
        } else if (material === 31) {
          const pigment = allTriWords[i + 16]! & 0xffffff;
          if (extra >= 32 && pigment === LANTERN) { allowed |= 4; rejected |= 8; }
          else if (extra < 32 && pigment === ROOM) { allowed |= 8; rejected |= 4; }
          else rejected |= 12;
        }
      }
      if (autumnBark && autumnLeaves) allowed |= 16;
      tag = (allowed & ~rejected) || UNKNOWN;
      cache.set(key, tag);
    }
    result[inst.instanceId] = tag;
  }
  // Native grass has no surface subtypes. Reuse its unused high lanes for
  // the local ground height and blade extent in Q10. Do not infer height
  // from brightness: leaf tips in cast shadow must stay tips.
  const plants=(source as CustomWorldSceneInput & {
    nativeHabitat?:{grass?:readonly {index:number;pose:CustomWorldSceneInput['instances'][number]}[]};
  }).nativeHabitat?.grass;
  for(const {pose} of plants??[]){
    const box=blases[pose.blasId]?.localAabb;
    if(!box)continue;
    const top=Math.max(1,Math.min(2047,Math.round(box.maxY*(pose.scaleQ10??1024)/1024)));
    result[pose.instanceId]=((pose.ty+2048 & 4095)<<9) | (top<<21);
  }
  return result;
}
