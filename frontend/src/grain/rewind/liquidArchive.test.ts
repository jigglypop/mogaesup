import { describe, expect, it } from 'vitest';
import { HOUR, HOT_TICKS, LocalTimeWorld, Q, S, type TimeEntity } from './index';
import { HourRing } from './archive';
import { LIQUID_WORDS, liquidBalance, liquidCount } from './liquid';
import { Mat, material, setMaterial } from '../materials/table';

const pond = {id:'pond',kind:'fluid',x:0,y:0,z:0,cols:17,rows:17,liquid:true,gravity:-642253} as const;

function verify(f:TimeEntity,expected:Int32Array,tick:number){
  const diff=f.state.findIndex((v,i)=>v!==expected[i]);
  if(diff!==-1)throw Error('Liquid state mismatch at tick '+tick+', word '+diff+': '+f.state[diff]+' vs '+expected[diff]);
  if(liquidBalance(f)!==0)throw Error('Volume drift at '+tick);
  let crest=0;
  for(let i=S.CELLS;i<f.liquidOffset;i+=2)crest=Math.max(crest,Math.abs(f.state[i]!));
  if(crest!==f.state[S.DEFORM])throw Error('Out of date crest at '+tick);
}

describe('coupled liquid archive',()=>{
  it('reserves the packed tail only for opted-in basins and protects it from cell edits',()=>{
    const w=new LocalTimeWorld();
    expect(()=>w.add({...pond,kind:'dynamic'})).toThrow(RangeError);
    const ordinary=w.add({...pond,id:'ordinary',x:20*Q,liquid:false});
    const f=w.add(pond);
    expect(f.liquidOffset).toBe(S.CELLS+2*17*17);
    expect(ordinary.state.length).toBe(f.liquidOffset);
    expect(f.state.length).toBe(f.liquidOffset+LIQUID_WORDS);
    expect(liquidCount(f)).toBe(0);
    w.splash(f.id,0,0,16376);
    w.step();
    expect(liquidCount(f)).toBeGreaterThan(0);
    const mobile=f.state.slice(f.liquidOffset);
    expect(()=>w.drive(f.id,{cells:f.state.slice(S.CELLS)})).toThrow(RangeError);
    w.drive(f.id,{cells:f.state.slice(S.CELLS,f.liquidOffset)});
    w.step();
    expect(f.state.slice(f.liquidOffset)).toEqual(mobile);
    expect(liquidBalance(f)).toBe(0);
  });

  it.each([HOT_TICKS,HOUR])('restores all words across impacts, pressure and return with capacity %i',capacity=>{
    const w=new LocalTimeWorld(capacity),f=w.add(pond);
    const original=material(Mat.Sea), saved=[f.state.slice()];
    const end=capacity===HOUR?893:240;
    try{
      for(let t=1;t<=end;t++){
        if(t===3)w.splash(f.id,0,0,1024);
        if(t===55||t===60)w.splash(f.id,0,0,16376);
        if(t===149){
          // Two material changes in a single step. The launch reads the
          // first one, but the pressure solve reads the second.
          setMaterial(Mat.Sea,{cohesion:1100,viscosity:1550});
          w.splash(f.id,-2*Q,-2*Q,-16900);
          setMaterial(Mat.Sea,{cohesion:500,viscosity:154});
        }
        if(t===166)setMaterial(Mat.Sea,original);
        w.step();
        saved.push(f.state.slice());
        verify(f,saved[t]!,t);
        if(t===3)expect(liquidCount(f)).toBe(0);
        if(t===55||t===60||t===149)expect(liquidCount(f)).toBeGreaterThan(0);
      }
      expect(liquidCount(f)).toBe(0);
      w.hold(f.id);
      for(let t=0;t<=end;t++){
        w.seek(end-t);
        verify(f,saved[t]!,t);
        if(f.ring instanceof HourRing && end-t<=HOT_TICKS && f.ring.lastReplay)throw Error('Hot miss at '+t);
      }
      w.release();
      w.holdGlobal();
      for(const t of [149,60,64,59,216,55,0,158,210,61,68]){
        w.seek(end-t);
        verify(f,saved[t]!,t);
      }
      w.seek(end-61);
      w.release();
      for(let t=62;t<=140;t++){w.step();verify(f,saved[t]!,t);}
    }finally{setMaterial(Mat.Sea,original);}
  });

  it('freezes active packets as a boundary, then resumes both sides of the local branch exactly',()=>{
    const w=new LocalTimeWorld(HOUR),f=w.add(pond);
    const other=w.add({id:'pet',kind:'kinematic',x:0,y:0,z:25*Q,solid:false});
    const step=()=>{w.drive(other.id,{x:w.tick+1});w.step();};
    const saved=[f.state.slice()];
    for(let t=1;t<=850;t++){
      if(t===56)w.splash(f.id,0,0,16376);
      step();
      saved.push(f.state.slice());
    }
    w.hold(f.id);
    w.seek(850-62);
    expect(liquidCount(f)).toBeGreaterThan(0);
    step();
    const afterTransition=(f.ring as HourRing).memory().events;
    for(let t=852;t<=942;t++){
      step();
      verify(f,saved[62]!,t);
      expect(w.localTick(f.id)).toBe(62);
      expect(other.state[S.X]).toBe(t);
    }
    // No per-word correction events for any of the stationary ticks.
    expect((f.ring as HourRing).memory().events).toBe(afterTransition);
    w.release();
    for(let t=63;t<=750;t++){
      step();
      verify(f,saved[t]!,t);
    }
    const end=w.tick;
    w.holdGlobal();
    for(const t of [942,943,849,851,899,950,960,62,64,850,940,901]){
      w.seek(end-t);
      const local=t<=850?t:t<=942?62:62+t-942;
      verify(f,saved[local]!,t);
      expect(w.localTick(f.id)).toBe(local);
      expect(other.state[S.X]).toBe(t);
    }
    // Branch the whole world from the middle of the held interval.
    w.release();
    for(let t=63;t<=150;t++){step();verify(f,saved[t]!,t);}
  });
});

it('replays birth-relative keys and sparse hot lanes through signed wrap and late activation',()=>{
  const w=new LocalTimeWorld(HOUR);
  const item=w.add({id:'prop',kind:'static',x:2147483647,y:0,z:-2147483648,solid:false});
  for(let i=1;i<=1330;i++){
    if(i===120||i===1241)w.drive(item.id,{x:-2147483648,z:2147483647});
    if(i===205||i===1260)w.drive(item.id,{x:2147483647,z:-2147483648});
    w.step();
  }
  w.hold(item.id);
  for(let t=0;t<=1330;t++){
    w.seek(1330-t);
    const swapped=(t>=120&&t<205)||(t>=1241&&t<1260);
    if(item.state[S.X]!== (swapped?-2147483648:2147483647) ||
       item.state[S.Z]!== (swapped?2147483647:-2147483648))throw Error('Static mismatch '+t);
  }
  expect((item.ring as HourRing).memory().hotBytes).toBe(3*(HOT_TICKS+1)*4);
});

it.each([false,true])('replays late water contacts in their actual order across a page wrap (linked=%s)',linked=>{
  const w=new LocalTimeWorld(811),f=w.add(pond);
  const bank=linked?w.add({...pond,id:'bank',x:17*(Q>>2),liquid:false}):undefined;
  const sea=material(Mat.Sea);
  const saved=[f.state.slice()], banks=[bank?.state.slice()];
  try{
    w.onContacts(()=>{
      const t=w.tick+1;
      if(t===7||t===60||t===108)w.splash(f.id,2*Q,0,16376);
      if(t===58){
        setMaterial(Mat.Sea,{cohesion:1900,viscosity:1470});
        w.splash(f.id,Q,0,-31200);
        setMaterial(Mat.Sea,sea);
        w.splash(f.id,Q,0,16000);
      }
    });
    for(let t=1;t<=813;t++){
      if(t===58||t===92)w.splash(f.id,Q,0,700);
      w.step();
      saved.push(f.state.slice());
      banks.push(bank?.state.slice());
      if(liquidBalance(f)+(bank?liquidBalance(bank):0)!==0)throw Error('Seam drift at '+t);
    }
    if(bank)expect(banks.some(state=>state?.[S.DEFORM])).toBe(true);
    w.holdGlobal();
    for(const t of [7,8,58,59,60,61,90,92,107,108,109,2,5,59,64,131,212,213,812]){
      w.seek(813-t);
      expect(f.state).toEqual(saved[t]);
      if(bank)expect(bank.state).toEqual(banks[t]);
    }
    w.seek(813-108);
    w.release();
    for(let t=109;t<=150;t++){w.step();expect(f.state).toEqual(saved[t]);}
  }finally{setMaterial(Mat.Sea,sea);}
});
