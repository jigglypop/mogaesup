// @vitest-environment node
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { initFromBytes } from 'thousand/hand';
import { StructureFracture, breakImpulse, type StructureKind } from './structureFracture';

beforeAll(()=>initFromBytes(readFileSync(new URL('thousand_hand_bg.wasm', import.meta.resolve('thousand/hand')))));

function make(kind:StructureKind,id=kind as string, physics=new StructureFracture()) {
  physics.register({id,kind,bounds:[2,0,2,4,2,5],pieces:[
    {center:[2.3,0.31,2.3],half:[0.29,0.31,0.28]},
    {center:[2.3,0.76,2.3],half:[0.35,0.14,0.33]},
    {center:[2.3,1.08,2.3],half:[0.16,0.18,0.17]},
    {center:[2.3,1.39,2.3],half:[0.31,0.13,0.32]},
  ]});
  return physics;
}

describe('native structure fracture',()=>{
  it.each(['lantern','house','bridge'] as const)('breaks %s at joint capacity and replays all rigid poses exactly',kind=>{
    const p=make(kind), j=breakImpulse[kind];
    const hit=(strength:number)=>p.hit(kind,[2.59,1.41,2.16],[strength,0,0]);
    try {
      expect(hit(j-0.1)).toBe(false);
      expect(p.broken(kind)).toBe(false);
      expect(hit(j)).toBe(true);
      expect(hit(j)).toBe(false);
      for(let i=0;i<45;i++)p.step(1/60);
      const a=structuredClone(p.pieces(kind));
      expect(a.length).toBe(4);
      expect(a.some(piece=>piece.rotation[3]!==1)).toBe(true);
      expect(a.some(piece=>piece.center[0]>piece.rest[0]+0.04)).toBe(true);
      expect(a.every(piece=>piece.center.every(Number.isFinite))).toBe(true);
      if (kind==='bridge')expect(a[0]!.center[1]).toBeLessThan(0);
      p.reset(kind);
      expect(p.broken(kind)).toBe(false);
      expect(p.pieces(kind).every(piece=>piece.sleeping && piece.rest.every((v,i)=>v===piece.center[i]))).toBe(true);
      expect(hit(j)).toBe(true);
      p.step(0.75);
      expect(p.pieces(kind)).toEqual(a);
      p.step(6);
      const floor=kind==='bridge'?-0.85:0;
      expect(p.pieces(kind).every(piece=>piece.center[1]>=floor-0.005)).toBe(true);
      expect(p.pieces(kind).every(piece=>piece.sleeping)).toBe(true);
    }finally{p.dispose();}
  });

  it('keeps duplicate objects on separate clocks and tears down only the removed one',()=>{
    const p=make('lantern','a');
    try {
      make('lantern','b',p);
      p.hit('a',[2,1,2],[100,130,250]);
      p.hit('b',[2,1,2],[100,130,250]);
      p.step(1/20,'a');
      expect(p.pieces('a')[0]!.center).not.toEqual(p.pieces('b')[0]!.center);
      p.remove('a');
      expect(p.pieces('a')).toHaveLength(0);
      expect(p.broken('b')).toBe(true);
      p.reset();
      expect(p.broken('b')).toBe(false);
    }finally{p.dispose();}
  });
});
