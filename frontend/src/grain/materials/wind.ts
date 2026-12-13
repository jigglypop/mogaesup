import { Mat, material, Protection } from './table.ts';

const div=(a:number,b:number)=>Number(BigInt(a)/BigInt(b));
const clip=(v:number)=>Math.max(-4096,Math.min(4096,v));
const triangle=(v:number)=>128-Math.abs((v&511)-256);
// Two slow, crossing fronts. Smooth each half-cycle with a cubic whose
// value and first derivative meet at the turning point. Identical in WGSL.
function breeze(t:number) {
  const x=triangle(t);
  return (x*(49152-x*x)+16384)>>15;
}
const round7=(v:number)=>v<0?-((-v+64)>>7):(v+64)>>7;

// With no footprint or pulse the bend depends on a 257-value triangle.
// Memoize the exact quotient by phase. A material edit swaps the frozen row.
const bends=new Int16Array(257);
let cachedGrass:ReturnType<typeof material>|undefined;
let cachedDrive=0;
function baseBend(phase:number,amplitude:number) {
  const grass=material(Mat.Grass);
  if(cachedGrass!==grass||amplitude!==cachedDrive){
    cachedGrass=grass;cachedDrive=amplitude;
    const denom=Math.max(1,grass.bend_stiffness+grass.shear_damping);
    for(let i=-128;i<=128;i++)bends[128+i]=(grass.flags&Protection.PINNED)?0:
      clip(div(clip(round7(i*amplitude))*grass.drag_coeff,denom));
  }
  return bends[phase+128]!;
}

// Cell coordinates are in half metres. Forces are measured at cell centres.
// Distance cutoffs use squared lengths in Q8. Rounding the front phase to
// octagonal shells does not affect either the cutoff or inverse-square law.
export function response(x:number,z:number,tick:number,drive:Int32Array,pulses:Int32Array,
                         lag:number,out?:Int32Array,at=0) {
  const t=tick-lag;
  if(t<=0) {
    if(out)out.fill(0,at,at+4);
    return 0;
  }
  let load=0;
  for(let i=1;i<=drive[3]!;i++) {
    const k=i<<2;
    const dx=x-drive[k]!,dz=z-drive[k+1]!;
    if(dx<=-3 || dx>=3 || dz<=-3 || dz>=3)continue;
    load+=Math.max(0,9-dx*dx-dz*dz)*drive[k+2]!;
  }
  const phase=(3*breeze(11*x+17*z+(t<<1))+breeze(23*x-13*z+t)+2)>>2;
  if(!out&&!load&&!(pulses[5]!|pulses[11]!|pulses[17]!|pulses[23]!|pulses[29]!|pulses[35]!|pulses[41]!|pulses[47]!))
    return baseBend(phase,drive[1]!);
  let gust=load+round7(phase*drive[1]!);
  let ripple=round7(triangle(17*x+5*z+t*3)*drive[2]!)*32;
  let bed=load,body=load;
  for(let k=0;k<48;k+=6) {
    const kind=pulses[k+5]!,age=pulses[k+2]!-lag;
    if(!kind || age<0 || age>=180)continue;
    const r=Math.min(16384,pulses[k+4]!>>8);
    const dx=((x-64)*32768+16384-pulses[k]!)>>8;
    const dz=((z-64)*32768+16384-pulses[k+1]!)>>8;
    const ax=Math.abs(dx),az=Math.abs(dz);
    if(ax>r || az>r)continue;
    const d2=dx*dx+dz*dz;
    if(d2>r*r)continue;
    const q=div(pulses[k+3]!*262144,262144+d2);
    const magnitude=div(q*(180-age),180);
    if(kind===1||kind===2)gust+=kind===1&&dx<0?-magnitude:magnitude;
    if(kind===1||kind===3)bed+=magnitude;
    if(kind===1)body+=magnitude;
    if(kind===1||kind===4) {
      const phase=Math.max(ax,az)+((3*Math.min(ax,az))>>3);
      ripple+=round7(magnitude*triangle(23*age+256-phase));
    }
  }
  const grass=material(Mat.Grass);
  const bend=(grass.flags&Protection.PINNED)?0:clip(div(clip(gust)*grass.drag_coeff,
    Math.max(1,grass.bend_stiffness+grass.shear_damping)));
  if(out) {
    const sea=material(Mat.Sea),solid=material(Mat.Body);
    out[at]=clip(div(clip(ripple)*4096,4096+sea.viscosity+sea.cohesion));
    out[at+1]=Math.min(bed,65535);
    out[at+2]=bend;
    out[at+3]=(solid.flags&Protection.PINNED)?0:div(clip(body)*65535,65535+solid.stiffness);
  }
  return bend;
}

/** Stateless W(t) used by CPU-side TLAS placement, before GPU submission. */
export function windField(xQ10:number,zQ10:number,tick:number,drive:Int32Array,pulses:Int32Array,cells?:Int16Array) {
  const x=Math.max(0,Math.min(127,(xQ10>>9)+64));
  const z=Math.max(0,Math.min(127,(zQ10>>9)+64));
  if(!cells)return response(x,z,tick,drive,pulses,0);
  const k=(z<<7)+x;
  if(cells[k]!==-32768)return cells[k]!;
  return cells[k]=response(x,z,tick,drive,pulses,0);
}
