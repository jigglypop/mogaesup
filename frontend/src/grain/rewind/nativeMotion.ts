import { Mat, material } from '../materials/table';
import { HZ, Q, absInt, clamp, div, larger, length2, mulDiv, sat, square } from './fixed';

export type Vector = { x:number; y:number; z:number };
export const SEGMENTS = 24;
const ZERO = { x:0, y:0, z:0 };
const STOP = 1966;
const STOP2 = square(STOP);
const turf = material(Mat.Grass), wood = material(Mat.Wood);
const lengthSq = (x:number,z:number) => square(x) + square(z);
const qmul = (x:number,y:number) => mulDiv(x,y,Q);

export function advanceAxis(x:number,target:number,remaining:number) {
  return x + div(target - x,remaining);
}

export function nearBowl(dx:number,dz:number) { return lengthSq(dx,dz) < 4295n; }

// Q30 unit X projection for one quarter of the 48-step collision compass.
const projection = Int32Array.of(1073741824,1064555814,1037154959,992008094,929887697,851856663,
  759250125,653652607,536870912,410903207,277904834,140151432,0);
function axis(i:number) {
  const k = (i % 48 + 48) % 48;
  return k < 12 ? projection[k]! : k <= 24 ? -projection[24-k]! :
    k < 36 ? -projection[k-24]! : projection[48-k]!;
}
export function compass(k:number) { return { x:axis(k)>>14, z:axis(k-12)>>14 }; }

/** Adjacent radial samples are found by cross-product signs. No runtime
 * angle conversion or evaluation of the authored shore callback is needed. */
function radius(x:number,z:number,samples:Int32Array) {
  let cross = axis(0) * z;
  for (let i=0;i<SEGMENTS;i++) {
    const k = 2*(i+1);
    const next = axis(k) * z - axis(k-12) * x;
    if (cross >= 0 && next <= 0 && cross > next) {
      const a = samples[i]!, b = samples[(i+1)%SEGMENTS]!;
      return a + mulDiv(b-a,cross,cross-next);
    }
    cross = next;
  }
  return samples[0]!;
}

export function dampTurf(v:Vector,y:number,rest:number,groundFactor:number,ball:boolean) {
  const {x,z} = v;
  const horizontal = lengthSq(x,z);
  const ay = absInt(v.y);
  if (horizontal < 42950n && ay < 66) return undefined;
  const ground = y <= rest + 2621;
  const a=material(Mat.Wood), b=material(Mat.Grass);
  const friction = mulDiv(a.friction_dyn * b.friction_dyn,Q,wood.friction_dyn*turf.friction_dyn);
  const capture = mulDiv(a.friction_static * b.friction_static,Q,wood.friction_static*turf.friction_static);
  const f = ground ? larger(0,Q - qmul(Q-groundFactor,friction)) : 65274;
  let nx = qmul(x,f), nz = qmul(z,f);
  if (ball && ground && ay < (Q>>1) && horizontal > 0n) {
    const speed = length2(x,z);
    const after = larger(0,qmul(speed,f) - mulDiv(27525,friction,HZ*Q));
    nx = mulDiv(x,after,speed);
    nz = mulDiv(z,after,speed);
  }
  if (ground && lengthSq(nx,nz) * BigInt(Q) < STOP2 * BigInt(capture) && ay < 2621) {
    return { linear:ZERO, stop:true };
  }
  return { linear:{x:nx,y:v.y,z:nz}, stop:false };
}

export function contain(p:Vector,v:Vector,rest:number,old:{x:number;z:number}|null,
    samples:Int32Array,margin:number) {
  let {x,y,z} = p;
  let linear:Vector|undefined;
  let stop=false;
  if (y < rest-9830) y=rest+3277;
  else if (old && y <= rest+1966 && absInt(v.y) < (Q>>1)) {
    y=rest;
    if (lengthSq(v.x,v.z) >= STOP2) {
      if (v.y) linear={x:v.x,y:0,z:v.z};
    } else {
      if (lengthSq(x-old.x,z-old.z)*BigInt(HZ*HZ)<STOP2) {
        x=old.x;
        z=old.z;
      }
      stop = x!==p.x || y!==p.y || z!==p.z || !!(v.x || v.y || v.z);
      if (stop) linear=ZERO;
    }
  }
  const d2 = lengthSq(x,z);
  if (d2 > square(209715)) {
    const limit = larger(209715,radius(x,z,samples) - larger(121242,margin));
    if (d2 > square(limit+(Q>>2))) {
      const d = length2(x,z), ux = mulDiv(x,Q,d), uz = mulDiv(z,Q,d);
      x = qmul(ux,limit);
      z = qmul(uz,limit);
      const src = linear ?? v;
      const speed = qmul(src.x,ux)+qmul(src.z,uz);
      if (speed>0) {
        const bounce=qmul(101581,speed);
        linear={x:sat(src.x-qmul(ux,bounce)),y:larger(src.y,22938),z:sat(src.z-qmul(uz,bounce))};
      }
    }
  }
  return {x,y,z,linear,stop,moved:x!==p.x || y!==p.y || z!==p.z};
}

export function kickGain() { return clamp(mulDiv(wood.density,Q,larger(1,material(Mat.Wood).density)),0,3*Q); }

export function launch(dx:number,dz:number,vy:number,speed:number,lift:number,isBall=true) {
  const len = lengthSq(dx,dz) > 42n ? length2(dx,dz) : 0;
  const nx = len ? mulDiv(dx,Q,len) : isBall ? 51118 : 49152;
  const nz = len ? mulDiv(dz,Q,len) : isBall ? 40632 : 43254;
  return { linear:{ x:qmul(nx,speed), y:larger(vy,lift), z:qmul(nz,speed) }, nx,nz };
}
export function launchItem(kind:string,dx:number,dz:number,vy:number,strength:number) {
  const [speed,lift,spin,side] = kind==='ball' ? [222822,163840,0,0] :
    kind==='apple' ? [186778,127795,0,0] : kind==='toy' ? [163840,144179,425984,314573] : [147456,108134,340787,91750];
  const {linear,nx,nz}=launch(dx,dz,vy,qmul(speed!,strength),qmul(lift!,strength),false);
  const w = qmul(spin!,strength);
  return { linear, angular:{x:qmul(nz,w), y:qmul(side!,strength), z:-qmul(nx,w)} };
}
