import { expect, it, vi } from 'vitest';
import type { Scene } from '../../grain/scene';
import type { CustomWorldSceneInput, WorldCameraFrame } from 'thousand/eye';
import { IslandSeams } from './islandSeams';

const state = vi.hoisted(() => ({ builds:0, bodies: [] as {motion:string; position:number[]; halfExtents:number[]}[] }));
vi.mock('./sajuPhysics', () => ({readIslandBodies: () => state.bodies}));
vi.mock('thousand/eye', () => ({POS_SCALE:1024}));
vi.mock('thousand/grain', () => ({
  seamSize:[64,40,48],
  GrainEye:class { ids={}; dispose(){} },
  SeamWorld:class {
    particles={};
    constructor(){state.builds++;}
    frame(enc:unknown, _:unknown, views:unknown[], present:(e:unknown)=>void) {
      expect(views).toHaveLength(1);
      present(enc);
    }
    dispose(){}
  },
}));

it('retains exact contacts, order and active columns through growth, motion and removal',()=>{
  const gpu = new Map<string, number[]>();
  const device = {
    createBuffer:({label}:{label:string})=>({label,destroy(){}}),
    queue:{writeBuffer:({label}:{label:string},_:number,src:Int32Array,from=0,n=src.length)=>{
      gpu.set(label, Array.from(src.slice(from,from+n)));
    }},
  } as unknown as GPUDevice;
  const source = {instances:[{tx:0,ty:0,tz:0}]} as unknown as CustomWorldSceneInput;
  const camera = {posQ10:[0,0,0], f:[1,0,0]} as unknown as WorldCameraFrame;
  const scene = {traverseVisible(){}} as unknown as Scene;
  const seams = new IslandSeams(device);
  const present = vi.fn();
  const draw = ()=>seams.frame({} as GPUCommandEncoder,source,scene,camera,present);
  const body = (x:number)=>({motion:'dynamic', position:[x,2,0],halfExtents:[.5,1,.25]});
  state.bodies = [body(4),body(0),body(.2),body(300)];
  draw();
  expect(gpu.get('island seam member ranges')).toEqual([0,2,2,3]);
  expect(gpu.get('island exact contacts')).toEqual([0,1024,0,742,205,1024,0,742,4096,1024,0,742]);
  state.bodies[2]!.position[0]=.25;
  draw();
  expect(gpu.get('island exact contacts')![4]).toBe(256);
  expect(state.builds).toBe(1);
  state.bodies = Array.from({length:268},()=>body(0));
  draw();
  expect(gpu.get('island seam member ranges')).toEqual([0,268]);
  expect(gpu.get('island exact contacts')).toHaveLength(268*4);
  state.bodies = [];
  draw();
  expect(gpu.get('island seam member ranges')).toEqual([0,0]);
  expect(present).toHaveBeenCalledTimes(4);
  seams.dispose();
});
