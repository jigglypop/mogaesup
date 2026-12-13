import { INST_FLAG_DYNAMIC, type CustomWorldSceneInput, type PackedMortonBlas, type TlasInstanceDesc } from 'thousand/eye';
import type { PartOwner } from './buildingGeometry';

export type BuildingGroup = {
  id:string;
  kind:PartOwner['kind'];
  /** Exact Q10 bounds before transmission to the Hand API. */
  bounds:[number,number,number,number,number,number];
  owner: boolean;
  groundY?: number;
  pieces: {slot:number; center:[number,number,number]; half:[number,number,number]}[];
};
export const structureOf = new WeakMap<PackedMortonBlas,PartOwner>();
export const buildings = new WeakMap<CustomWorldSceneInput, readonly BuildingGroup[]>();

/** Attach a native slot to each authored cluster, reusing the BLAS across
 * neighbouring homes. Bounds are Q10, half-extents and pivots are Q16. */
export function collectBuilding(groups: BuildingGroup[], id:string, owner:boolean,
    start:number, instances:TlasInstanceDesc[], meshes:readonly PackedMortonBlas[]) {
  const batch = new Map<string,BuildingGroup>();
  for (let slot=start;slot<instances.length;slot++) {
    const t=instances[slot]!, mesh=meshes[t.blasId]!;
    const part=structureOf.get(mesh);
    if (!part) continue;
    const a=mesh.localAabb;
    const x=(a.minX+t.tx),y=(a.minY+t.ty),z=(a.minZ+t.tz);
    const X=(a.maxX+t.tx),Y=(a.maxY+t.ty),Z=(a.maxZ+t.tz);
    let group=batch.get(part.key);
    if (!group) {
      group={id:part.kind+':'+id+':'+part.key,kind:part.kind,owner,pieces:[],bounds:[x,y,z,X,Y,Z]};
      batch.set(part.key,group);
      groups.push(group);
    }
    const b=group.bounds;
    group.bounds=[Math.min(b[0],x),Math.min(b[1],y),Math.min(b[2],z),
                  Math.max(b[3],X),Math.max(b[4],Y),Math.max(b[5],Z)];
    instances[slot]={...t,flags:t.flags|INST_FLAG_DYNAMIC};
    group.pieces.push({slot,center:[(x+X)*32,(y+Y)*32,(z+Z)*32],half:[(X-x)*32,(Y-y)*32,(Z-z)*32]});
  }
}
