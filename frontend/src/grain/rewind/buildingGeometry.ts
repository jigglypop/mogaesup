import { div } from './fixed';
import { primitiveEnds, structureSpans, type BuiltMesh, type Masonry } from '../../saju/scene/build';

export type PartOwner = {kind: Masonry['kind']; key: string};

/** Only the builder's explicitly marked lanterns and bridges have moving
 * pieces. Housing and paving stay in their original static landscape chunks. */
export function structuralCells(mesh: BuiltMesh, at: readonly number[],
    bodies: Map<Masonry, PartOwner>) {
  const spans = structureSpans.get(mesh);
  if (!spans) return;
  const marks = primitiveEnds.get(mesh);
  const index = mesh.geometry.index?.array;
  const xyz = mesh.geometry.getAttribute('position').array;
  const size = div(index?.length ?? div(xyz.length,3),3);
  const result = new Map<number,{owner:PartOwner; key:string}>();
  let first = 0, j = 0, k = 0;
  while (first < size) {
    while (spans?.[k] && spans[k]!.end <= first) k++;
    const mark = spans?.[k];
    const body = mark && mark.from <= first ? mark.body : undefined;
    while (marks?.[j] !== undefined && marks[j]! <= first) j++;
    let last = marks?.[j] ?? size;
    if (mark) last = Math.min(last, body ? mark.end : mark.from);
    if (!body) { first = last; continue; }
    const owner = bodies.get(body) ?? { kind: body.kind, key: body.kind + '-' + bodies.size };
    bodies.set(body,owner);
    let loX=2147483647,loY=2147483647,loZ=2147483647,hiX=-2147483647,hiY=-2147483647,hiZ=-2147483647;
    for (let i=first*3;i<last*3;i++) {
      const p=(index?.[i] ?? i)*3;
      const x=Math.round(1024*xyz[p]!),y=Math.round(1024*xyz[p+1]!),z=Math.round(1024*xyz[p+2]!);
      loX=Math.min(loX,x);loY=Math.min(loY,y);loZ=Math.min(loZ,z);
      hiX=Math.max(hiX,x);hiY=Math.max(hiY,y);hiZ=Math.max(hiZ,z);
    }
    const x=Math.round(at[0]!*1024)+((loX+hiX)>>1), y=Math.round(at[1]!*1024)+((loY+hiY)>>1);
    const z=Math.round(at[2]!*1024)+((loZ+hiZ)>>1);
    const pitch=758;
    const lift=owner.kind==='bridge'?379:168;
    const bin=(v:number,step:number)=>div(v<0?v-step+1:v,step);
    const cell=owner.kind==='lantern' ? String(bin(y,lift)) :
      [bin(x,pitch),bin(y,lift),bin(z,pitch)].join(',');
    const group={owner, key:owner.key+'@'+cell};
    for (let i=first;i<last;i++) result.set(i,group);
    first=last;
  }
  return result;
}
