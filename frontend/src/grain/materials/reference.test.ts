import { describe, expect, it } from 'vitest';
import { Mat, Protection, material } from './table';
import { CELL, repose, rnd, sandFlux, sandStep, waveStep, wet, windStep } from './reference';

describe('MaterialGrain integer reference', () => {
  it('preserves exact mass while a dry point pile settles at the exact integer friction threshold', () => {
    const width=33, center=width*width>>1;
    const ids=new Uint8Array(width*width).fill(Mat.Sand);
    let current=new Int32Array(ids.length);
    current[center]=1<<21;
    let ticks=0;
    for(; ticks<640; ++ticks) {
      const next=sandStep(current,width,ids);
      expect(next.reduce((a,b)=>a+b,0)).toBe(1<<21);
      expect(next.every(h=>h>=0)).toBe(true);
      if(next.every((v,i)=>v===current[i]))break;
      current=next;
    }
    expect(ticks).toBeLessThan(640);
    expect(repose(material(Mat.Sand))).toBe(2375);
    for(let f=0;f<65536;f++) {
      const n=repose({...material(Mat.Sand),friction_static:f});
      if(n*65535>CELL*f || (n+1)*65535<=CELL*f)throw Error('Wrong threshold '+f);
    }
    for(const stride of [1,-1,width,-width]) {
      const rise=current[center]!-current[center+5*stride]!;
      const threshold=5*CELL*material(Mat.Sand).friction_static;
      expect(rise*65535).toBeLessThanOrEqual(threshold);
      expect((rise+10)*65535).toBeGreaterThan(threshold);
    }
  });

  it('persists a wet transition, raises the shear threshold, and commutes under reversed edge traversal', () => {
    expect(wet(Mat.Sand,true)).toBe(Mat.WetSand);
    expect(wet(Mat.WetSand,false)).toBe(Mat.WetSand);
    expect(wet(Mat.Wood,true)).toBe(Mat.Wood);
    const a=material(Mat.Sand), b=material(Mat.WetSand);
    expect(sandFlux(5000,0,a)).toBeGreaterThan(0);
    expect(sandFlux(5000,0,a,b)).toBe(0);
    const empty={...a,cohesion:0,friction_static:0};
    for(let i=0;i<100;i++)expect(sandFlux(i,0,empty)*4).toBeLessThanOrEqual(i);
    const size=17, h=Int32Array.from({length:size*size},(_,i)=>(i*9876543) & 32767);
    const ids=Uint8Array.from(h,(_,i)=>wet(Mat.Sand,i%3===0));
    const reverse=h.slice();
    function transfer(i:number,j:number) {
      const n=sandFlux(h[i]!,h[j]!,material(ids[i]!),material(ids[j]!));
      reverse[i]=reverse[i]!-n;
      reverse[j]=reverse[j]!+n;
    }
    for(let i=h.length-1;i>=0;--i) {
      if(i>=size)transfer(i,i-size);
      if(i%size)transfer(i,i-1);
    }
    expect(sandStep(h,size,ids)).toEqual(reverse);
  });

  it('pins the root and returns the tip to rest when the gust ends', () => {
    const m=material(Mat.Grass);
    expect(windStep(1024,320,1024,m,true)).toEqual([0,0]);
    expect(windStep(1024,320,1024,{...m,flags:m.flags|Protection.PINNED})).toEqual([0,0]);
    let x=0, v=0;
    for(let t=0;t<10;t++)[x,v]=windStep(x,v,1000,m);
    expect(x).toBeGreaterThan(0);
    let crossed=false;
    for(let t=0;t<160;t++) {
      [x,v]=windStep(x,v,0,m);
      if(x<0)crossed=true;
    }
    expect(crossed).toBe(true);
    expect([x,v]).toEqual([0,0]);
  });

  it('uses signed ties, bounded waves and the live viscosity coefficient', () => {
    expect([rnd(-5,2),rnd(5,2)]).toEqual([-3,3]);
    const sea=material(Mat.Sea);
    expect(waveStep(1000,0,4000,sea)).toEqual([1000,0]);
    const power=(viscosity:number)=>{
      let x=0,v=1024;
      for(let tick=0;tick<24;tick++)[x,v]=waveStep(x,v,0,{...sea,viscosity});
      return x*x+v*v;
    };
    expect(power(15000)).toBeLessThan(power(12)/100);
    expect(waveStep(4096,4096,16384,sea)).toEqual([4096,4095]);
  });
});
