// @vitest-environment node
import { readFileSync } from 'node:fs';
import { beforeAll, expect, it } from 'vitest';
import { initFromBytes } from 'thousand/hand';
import { Box3, Vector3 } from 'thousand/scene';
import { structuralCells } from '../../grain/rewind/buildingGeometry';
import { buildings } from '../../grain/rewind/buildingLayout';
import { profileOf } from '../profile';
import { compatOf } from '../compat';
import { personOf } from '../__tests__/people';
import { buildMogaesupIslandScene, clearMogaesupSceneCaches } from './mogaesupWorldScene';
import { Builder, setHeadlessBuildMode, structureSpans } from './build';
import { lantern } from './arch';
import { buildHouse } from './homes';
import { StructureFracture, breakImpulse } from './structureFracture';

beforeAll(()=>initFromBytes(readFileSync(new URL('thousand_hand_bg.wasm', import.meta.resolve('thousand/hand')))));

it.each(['wood','metal','fire','water','earth'] as const)('keeps the %s house static',style=>{
  setHeadlessBuildMode(true);
  try {
    const build=buildHouse({style,accent:null,symbol:'gem'});
    expect(build.meshes.length).toBeGreaterThan(0);
    // The metal house includes a freestanding lantern next to the front step.
    // Its marked triangles remain selectable even when they share a material
    // with the house. Every other triangle must remain static.
    let lamps=0;
    for(const mesh of build.meshes) {
      const cells=structuralCells(mesh,[0,0,0],new Map());
      const allowed=structureSpans.get(mesh)?.filter(s=>s.body.kind==='lantern')??[];
      const count=allowed.reduce((sum,s)=>sum+s.end-s.from,0);
      expect(cells?.size??0).toBe(count);
      for(const [t,cell] of cells??[]) {
        expect(cell.owner.kind).toBe('lantern');
        expect(allowed.some(s=>s.from<=t && t<s.end)).toBe(true);
      }
      lamps+=count;
    }
    if(style==='metal')expect(lamps).toBeGreaterThan(0);
  }finally{setHeadlessBuildMode(false);}
});

it('releases and settles the original lantern',()=>{
  setHeadlessBuildMode(true);
  const sim=new StructureFracture();
  try {
    const kind='lantern', style='lamp';
    const b=new Builder(71);
    lantern(b,[1,0,-1],{kind:'stone'});
    const build=b.finish();
    const byCell=new Map<string,Box3>(),point=new Vector3(), bounds=new Box3();
    for (const mesh of build.meshes) {
      const cells=structuralCells(mesh,[0,0,0],new Map())!;
      const pos=mesh.geometry.getAttribute('position');
      for(const [t,part] of cells) {
        if(part.owner.kind!==kind)continue;
        let box=byCell.get(part.key);
        if(!box)byCell.set(part.key,box=new Box3());
        for(let j=0;j<3;j++) {
          const i=mesh.geometry.index?.getX(3*t+j)??3*t+j;
          box.expandByPoint(point.fromBufferAttribute(pos,i));
        }
      }
    }
    const xyz=(v:Vector3):[number,number,number]=>[v.x,v.y,v.z].map(x=>Math.round(1024*x)/1024) as [number,number,number];
    const pieces=Array.from(byCell.values(),box=>{
      bounds.union(box);
      return {center:xyz(box.getCenter()),half:xyz(box.getSize().multiplyScalar(0.5))};
    });
    const {min,max}=bounds;
    sim.register({id:style,kind,bounds:[...xyz(min),...xyz(max)],pieces});
    const j=breakImpulse[kind];
    sim.hit(style,[(min.x+max.x)/2,min.y+(max.y-min.y)*0.625,min.z+(max.z-min.z)*0.6875],
      [Math.trunc(j*32/25),Math.trunc(j*11/25),Math.trunc(j*16/25)]);
    const p=sim.pieces(style);
    expect(p.length).toBeGreaterThan(2);
    sim.stepTicks(120,style);
    expect(p.filter(q=>q.center.every((v,i)=>Math.abs(v-q.rest[i]!)<0.003)).length).toBe(0);
    expect(p.reduce((a,q)=>a+q.center[1],0)/p.length).toBeLessThan(1);
    sim.stepTicks(480,style);
    expect(p.every(q=>q.center[1]>=min.y-0.05 && q.center[1]<3)).toBe(true);
    expect(p.every(q=>q.sleeping)).toBe(true);
  }finally{sim.dispose();setHeadlessBuildMode(false);}
});

it('releases the original bridge rails and deck',{timeout:90_000},()=>{
  const from={id:'sol',x:0,z:0,profile:profileOf(personOf('sol').birth)};
  const to={id:'garam',x:54,z:0,profile:profileOf(personOf('garam').birth)};
  const sim=new StructureFracture();
  try {
    const {scene}=buildMogaesupIslandScene({homes:[from,to],flag:null,
      bridges:[{from,to,compat:compatOf(from.profile,to.profile),colors:['#553311','#224466']}]});
    const groups=buildings.get(scene)!;
    const crossing=groups.find(g=>g.kind==='bridge' && g.id.startsWith('bridge:sol-garam:'))!;
    expect(crossing.pieces.length).toBeGreaterThan(8);
    const {id,kind,pieces,bounds}=crossing;
    const [x,y,z,X,Y,Z]=bounds;
    const metres=([a,b,c]:[number,number,number]):[number,number,number]=>[a/65536,b/65536,c/65536];
    sim.register({id,kind,bounds:[x/1024,y/1024,z/1024,X/1024,Y/1024,Z/1024],
      pieces:pieces.map(p=>({center:metres(p.center),half:metres(p.half)}))});
    const j=breakImpulse[kind];
    sim.hit(id,[(x+X)/2048,(y+(Y-y)*0.625)/1024,(z+(Z-z)*0.6875)/1024],
      [Math.trunc(j*32/25),Math.trunc(j*11/25),Math.trunc(j*16/25)]);
    sim.stepTicks(120,id);
    const parts=sim.pieces(id);
    expect(parts.every(p=>p.center.some((v,k)=>Math.abs(v-p.rest[k]!)>0.002))).toBe(true);
    expect(parts.filter(p=>p.center[1]<0).length).toBeGreaterThan(parts.length/2);
    sim.stepTicks(480,id);
    expect(parts.filter(p=>!p.sleeping)).toHaveLength(0);
  }finally{sim.dispose();clearMogaesupSceneCaches();}
});
