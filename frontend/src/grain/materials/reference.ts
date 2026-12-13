// Independent integer reference for comparing GPU readback. All quantities
// within these stencils are bounded by signed i32. Horizontal spacing is Q12.
import { Mat, Protection, material, type MaterialGrain } from './table.ts';
import { response } from './wind.ts';

type Row = Readonly<MaterialGrain>;
type State = readonly [value:number, velocity:number];
export const CELL = 4096;
const clip = (x:number) => Math.max(-CELL, Math.min(CELL,x));

// Positive divisors. Half ties round away from zero as in the GPU kernel.
export function rnd(n:number, d:number) {
  const value = Math.abs(n) + (d >> 1);
  const q = d===65536 ? value>>>16 : d===8 ? value>>>3 : Number(BigInt(value) / BigInt(d));
  return n < 0 && q ? -q : q;
}

/** Persistent wetting. A history restore may independently clear the wet ID. */
export function wet(id:number, contact:boolean) {
  return id === Mat.Sand && contact ? Mat.WetSand : id;
}

/** The largest non-sliding integer rise satisfies
 * rise * 65535 <= CELL * friction_static. The folded high-word quotient
 * below is exact through the largest legal product, 4096 * 65535. */
export function repose(m:Row) {
  const n = m.friction_static << 12;
  return ((n + (n >>> 16) + 1) >>> 16) + m.cohesion;
}

/** A signed transfer from a to b, evaluated from the same old time slice.
 * The symmetric cap keeps four outgoing transfers within a cell's stock even
 * if runtime tuning sets both friction and cohesion to zero. */
export function sandFlux(a:number,b:number,m:Row,other:Row=m,delta=0) {
  const difference = a-b+delta;
  const slope = Math.max(repose(m),repose(other));
  const excess = Math.max(0,Math.abs(difference) - slope);
  const donor = difference>0 ? a : b;
  const transfer = Math.min((excess+7)>>>3, Math.max(0,donor)>>>2);
  return difference < 0 && transfer ? -transfer : transfer;
}

/** Reflecting edges. Each unordered edge occurs once. Both banks use the
 * identical flux, with opposite signs. No updated cell is sampled this tick. */
export function sandStep(height:Int32Array, width:number, ids:Uint8Array, load?:Int32Array) {
  if (!Number.isInteger(width) || width < 1 || height.length % width || height.length !== ids.length || (load && load.length!==height.length)) {
    throw RangeError('Invalid sand grid');
  }
  const next = height.slice();
  function edge(i:number,j:number) {
    const delta = load ? (load[i]!-load[j]!)*12 : 0;
    const flux = sandFlux(height[i]!,height[j]!,material(ids[i]!),material(ids[j]!),delta);
    next[i] = next[i]! - flux;
    next[j] = next[j]! + flux;
  }
  for(let i=0;i<height.length;i++) {
    if((i+1)%width)edge(i,i+1);
    if(i+width<height.length)edge(i,i+width);
  }
  return next;
}

/** One symplectic Euler tick for a Q12 spring, plus a small rest band to
 * prevent a one-unit limit cycle after the external force disappears. */
export function windStep(x:number,v:number,wind:number,m:Row,pinned=false):State {
  if (pinned || (m.flags & Protection.PINNED)) return [0,0];
  const force = rnd(clip(wind)*m.drag_coeff - x*m.bend_stiffness - v*m.shear_damping,65536);
  const velocity = clip(v+force);
  const value = clip(x+velocity);
  return !wind && Math.abs(value)+Math.abs(velocity)<=8 ? [0,0] : [value,velocity];
}

/** Sum the four old heights, substituting the center at reflecting edges. */
export function waveStep(h:number,v:number,sum4:number,m:Row,wind=0):State {
  const lap = sum4 - 4*h;
  const velocity = clip(rnd((v+rnd(lap,8)+wind)*(65535-m.viscosity),65536));
  return [clip(h+velocity),velocity];
}

/** Test oracle for direct seeks. The CPU visits each grid edge exactly once,
 * independently of the GPU workgroup decomposition and halo duplication. */
export function replayReference(tick:number,drive:Int32Array,pulses:Int32Array,depth:Uint32Array) {
  const side=128, area=side*side;
  if(depth.length!==area)throw RangeError('Shore depth length');
  const out=new Int32Array(area*16);
  const sand=new Int32Array(area),ids=new Uint8Array(area);
  const load=new Int32Array(area),previousLoad=new Int32Array(area);
  const latest=new Int32Array(4),prior=new Int32Array(4);
  for(let i=0;i<area;++i) {
    const x=i&127,z=i>>7;
    const touching=depth[i] || (x&&depth[i-1]) || (x<127&&depth[i+1]) ||
      (z&&depth[i-side]) || (z<127&&depth[i+side]);
    ids[i]=wet(Mat.Sand,tick>0&&!!touching);
    sand[i]=8192+((x*313+z*79)&1023);
    response(x,z,tick,drive,pulses,0,latest);
    response(x,z,tick,drive,pulses,1,prior);
    load[i]=latest[1]!;
    previousLoad[i]=prior[1]!;
    for(let layer=0;layer<4;layer++) {
      const k=(layer*area+i)*4;
      out[k]=latest[layer]!;
      out[k+1]=clip(latest[layer]!-prior[layer]!);
      out[k+2]=layer===0?Mat.Sea:layer===1?ids[i]!:layer===2?Mat.Grass:Mat.Body;
      if(layer<2)out[k+3]=depth[i]!;
    }
  }
  const next=tick>0?sandStep(sand,side,ids,load):sand;
  const previous=tick>0?sandStep(sand,side,ids,previousLoad):sand;
  for(let i=0;i<area;i++) {
    const k=(area+i)*4;
    out[k]=next[i]!;
    out[k+1]=next[i]!-previous[i]!;
  }
  return out;
}
