// @vitest-environment node
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import MagicString from 'magic-string';
import * as gear from 'thousand/gear';
import { expect, it, vi } from 'vitest';
import { islandRefit } from '../islandRefit';
import { partitionIsland } from '../islandSeams';

const source = readFileSync(new URL('../../../node_modules/thousand/dist/shared-gltfLoader.js',import.meta.url),'utf8');
const box = { minX:-731,minY:-37,minZ:-19,maxX:80,maxY:701,maxZ:623 };
const identity = [16384,0,0,0,16384,0,0,0,16384];
const turn = [0,0,-16384,0,16384,0,16384,0,0];
type Tree = {
  grassRange:[number,number];
  nodeWords:Int32Array; instWords:Int32Array; refitCounter:number;
  setInstanceTrs(id:number,x:number,y:number,z:number,r:number[],scale:number):void;
  setInstanceLocalAabbOverride(id:number,bounds?:typeof box):void;
  setInstancePose(id:number,x:number,y:number,z:number,...r:number[]):void;
  setInstancePositionM(id:number,x:number,y:number,z:number):void;
  computeWorldAabb(id:number):void; rebuildInPlace():void; refitInPlace():void; refitIsland():void;
};

// Run both actual SDK implementations. Bind its sole ES import without loading WebGPU.
function make(fast:boolean, physics=false, count=1025) {
  const edit = new MagicString(source);
  // Hold leaf order fixed. The SDK full refit and the dirty refit must
  // produce the same bytes for the same island partition (including hulls).
  partitionIsland(source,edit);
  if (fast) islandRefit(source,edit);
  const script = edit.toString().replace(/^import .*from "\.\/gear.js";/,
    'const { gearCos:e,gearExp:t,gearHypot:n,gearSin:r,gearSqrt:i }=gear;')
    .replace(/export \{.*ie as S.*\};/, 'ie;');
  const Tlas = runInNewContext(script,{gear}) as new (b:unknown,w:unknown,o:unknown)=>Tree;
  const instances = Array.from({length:count},(_,i)=>({
    instanceId:i+99, blasId:0, flags:physics ? 2 : i%7===0 ? 64 : 0,
    matId:i%5, tx:i*17-500, ty:500-i*5, tz:i%13*617, rotQ14:identity,
    floatingHull:i===4?{halfLengthQ10:500,halfBeamQ10:100}:undefined,
  }));
  return new Tlas([{nodeCount:1,nodeOffset:0,triOffset:0,localAabb:box}],instances,
    physics ? {} : {separateTerrainMatId:0,separateGrassMatId:1,spatialSplit:true});
}

function compare(slow:Tree,fast:Tree) {
  slow.refitInPlace();
  fast.refitIsland();
  expect(fast.refitCounter).toBe(slow.refitCounter);
  expect(Buffer.compare(Buffer.from(fast.nodeWords.buffer),Buffer.from(slow.nodeWords.buffer))).toBe(0);
  expect(Buffer.compare(Buffer.from(fast.instWords.buffer),Buffer.from(slow.instWords.buffer))).toBe(0);
}

it('matches every SDK TLAS word after repeated writes, shared ancestry, rotation, scale, hull motion and rebuild',()=>{
  const slow=make(false), fast=make(true);
  const aabbs=vi.spyOn(fast,'computeWorldAabb');
  const full=vi.spyOn(fast,'refitInPlace');
  for(let step=0;step<96;step++) {
    const id=(step*491)%1022 + 3;
    const ids=[id,0,1,4,1024,id];
    for (const tree of [slow,fast]) {
      if(step===47) tree.rebuildInPlace();
      ids.forEach((slot,k)=>tree.setInstanceTrs(slot,step*17+k,step%2?-90000:90000,-slot,step%3?turn:identity,512+step*19));
    }
    aabbs.mockClear();
    compare(slow,fast);
    expect(aabbs).toHaveBeenCalledTimes(new Set(ids).size);
  }
  expect(full).not.toHaveBeenCalled();
});

it('keeps SDK physics Morton rebuild cadence, pose/position changes, overrides and unknown writers exact',()=>{
  const slow=make(false,true,67), fast=make(true,true,67);
  const full=vi.spyOn(fast,'refitInPlace');
  for(let i=0;i<18;i++) {
    for(const tree of [slow,fast]) {
      tree.setInstancePose(2,i*512,-124,40,...turn);
      tree.setInstancePositionM(63,14.5-i,-1.25,i+3.25);
      if(i===2) tree.setInstanceLocalAabbOverride(3,{...box,minX:-8192});
      if(i===3) tree.setInstanceLocalAabbOverride(3);
    }
    compare(slow,fast);
  }
  // Frames 0, 8 and 16 rebuild Morton order. A mutable override also requires a full pass.
  expect(full).toHaveBeenCalledTimes(4);
  slow.instWords[4]=fast.instWords[4]=99999;
  compare(slow,fast);
  expect(full).toHaveBeenCalledTimes(5);
});

it('rejects a changed SDK layout during transformation',()=>{
  expect(()=>islandRefit(source.replace('setInstanceTrs(','moved('),new MagicString(source))).toThrow('Review Thousand TLAS');
});

it('partitions a native floating hull with the live objects without adding an instance flag',()=>{
  const tree=make(true);
  const [begin,end]=tree.grassRange;
  const ids=new Set<number>();
  for(let node=begin;node<end;node++) ids.add(tree.nodeWords[node*8+7]!);
  expect(ids.has(4)).toBe(true);
  expect(ids.has(3)).toBe(false);
  expect(tree.instWords[4*24+22]).toBe(3);
});
