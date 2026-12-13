import { Mat, material } from './table';
import { S, type TimeEntity } from '../rewind';

// Q16 metres -> a half metre per cell. A stable id order also fixes the
// subset if the visible island has more bodies than available pressure lanes.
export function pressure(drive:Int32Array,tick:number,entities:Map<string,TimeEntity>) {
  drive[0]=tick;
  // A travelling breeze from the first live tick. The slower envelope
  // modulates the spatial wind field identically on CPU, GPU and replay.
  drive[1]=240+((156*(256-Math.abs((tick&511)-256)))>>8);
  drive[2]=4;
  let count=0;
  for(const id of Array.from(entities.keys()).sort()){
    const e=entities.get(id)!;
    if(e.destroyed || e.kind==='fluid'|| e.kind==='static'|| id.startsWith('guardian:')||(id.startsWith('accessory:') && !e.detached))continue;
    const s=e.state;
    const i=(++count)<<2;
    drive[i]=(s[S.X]!>>15)+64;
    drive[i+1]=(s[S.Z]!>>15)+64;
    drive[i+2]=Math.min(180,32+((Math.abs(s[S.VX]!)+Math.abs(s[S.VZ]!))>>10));
    drive[i+3]=e.matId;
    if(count===19)break;
  }
  drive[3]=count;
}

// Evaluate the absolute phase, independently of presentation order.
export function waterClock(tick:number) {
  const amount=BigInt(tick)*1000n*1036n;
  const denominator=60n*(1024n+BigInt(material(Mat.Sea).viscosity));
  return Number(amount/denominator)>>>0;
}
