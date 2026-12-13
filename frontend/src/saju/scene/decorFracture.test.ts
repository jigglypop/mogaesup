// @vitest-environment node
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { initFromBytes } from 'thousand/hand';
import { Group, InstancedBufferGeometry, InstancedInterleavedBuffer, InterleavedBufferAttribute, Mesh,
  MeshBasicMaterial, OrthographicCamera, Scene, InstancedBufferAttribute } from '../../grain/scene';
import { Mat } from '../../grain/materials/table';
import { VisualTime } from '../../grain/rewind/visual';
import { timeWorld } from '../../grain/rewind/island';
import { propBuild } from './Decor';
import { threeBuiltMesh } from './threeBuildBridge';
import { sprigGeometry } from './sprigs';
import { SeamActorGeometry, type ActorDraw } from './seamActorGeometry';

beforeAll(()=>initFromBytes(readFileSync(new URL('thousand_hand_bg.wasm', import.meta.resolve('thousand/hand')))));

function placed(ref:Parameters<typeof propBuild>[0],id:string) {
  const build=propBuild(ref);
  const root=new Group();
  root.userData={decorId:id,decorRef:ref};
  const mat=new MeshBasicMaterial();
  for(const mesh of build.meshes) root.add(new Mesh(threeBuiltMesh(mesh).geometry,mat));
  for(const p of build.sprigs) {
    const g=new InstancedBufferGeometry(), base=sprigGeometry(p.kind);
    for(const [key,attr] of Object.entries(base.attributes)) g.setAttribute(key,attr);
    if(base.index) g.setIndex(base.index);
    const columns=new InstancedInterleavedBuffer(p.matrices,16);
    for(let c=0;c<4;c++)g.setAttribute('aM'+c,new InterleavedBufferAttribute(columns,4,4*c));
    g.setAttribute('aColor',new InstancedBufferAttribute(p.colors,3));
    g.instanceCount=p.count;
    root.add(new Mesh(g,mat));
  }
  return root;
}

// CPU upload sink. Check geometry, selection data and presentation transforms
// without a canvas, a GPU adapter or a renderer driver.
function uploads() {
  const buffers=new Map<GPUBuffer,Float32Array>();
  const d={
    createSampler:()=>({}),
    createTexture:()=>({createView:()=>({}),destroy:()=>{}}),
    createBuffer:({size}:{size:number})=>({size,destroy:()=>{}}),
    queue:{writeTexture:()=>{},writeBuffer:(b:GPUBuffer,_offset:number,src:Float32Array,start:number,n:number)=>{
      buffers.set(b,src.slice(start,start+n));
    }},
  } as unknown as GPUDevice;
  return {actor:new SeamActorGeometry(d),rows:(d:ActorDraw)=>buffers.get(d.instances)!};
}

describe('placed island masonry',()=>{
  it.each(['lantern','stone-steps','stone-wall','stepping','path-stone'] as const)(
    'keeps all authored triangles, per-item picking and exact rewind for %s',ref=>{
      const a=placed(ref,'a'),b=placed(ref,'b');
      const scene=new Scene();
      a.position.set(-4,1,2); b.position.set(5,0,2);
      b.rotation.y=Math.PI/2;
      scene.add(a,b); scene.updateMatrixWorld(true);
      const visual=new VisualTime(), camera=new OrthographicCamera();
      const {actor,rows}=uploads();
      function draw() {
        visual.update(scene);
        const draws=actor.collect(scene,camera,{} as GPUCommandEncoder,visual);
        return draws.map(d=>({id:visual.resolve(Math.floor(rows(d)[23]!/64)),indices:d.count*d.instanceCount,pose:rows(d).slice()}));
      }
      try{
        const intact=draw();
        const id='decor:a',body=timeWorld.get(id)!;
        expect(body.matId).toBe(Mat.Granite);
        expect(intact.some(d=>d.id===id)).toBe(true);
        expect(intact.some(d=>d.id==='decor:b')).toBe(true);
        if(ref==='stepping')expect(timeWorld.get('decor:b')!.halfZ).toBeGreaterThan(body.halfZ*2);
        for(let i=0;i<4;i++)timeWorld.step();
        expect(timeWorld.damage(id)).toBe(true);
        draw();
        for(let i=0;i<36;i++)timeWorld.step();
        const debris=draw();
        const totals=(ds:typeof debris)=>ds.filter(d=>d.id===id).reduce((sum,d)=>sum+d.indices,0);
        expect(totals(debris)).toBe(totals(intact));
        expect(debris.filter(d=>d.id===id).length).toBeGreaterThan(intact.filter(d=>d.id===id).length);
        expect(debris.filter(d=>d.id==='decor:b')).toEqual(intact.filter(d=>d.id==='decor:b'));
        const poses=debris.filter(d=>d.id===id).map(d=>d.pose[13]);
        expect(new Set(poses).size).toBeGreaterThan(1);
        timeWorld.hold(id);
        timeWorld.seek(38);
        expect(draw()).toEqual(intact);
        timeWorld.seek(0);
        expect(draw()).toEqual(debris);
        const collapse=visual.link(a)!.masonry!;
        collapse.update(true,timeWorld.localTick(id)+480,false);
        const final=collapse.pieces();
        const active=final.filter(p=>!p.sleeping);
        expect(Math.max(...final.map(p=>Math.abs(p.center[1]-1)))).toBeLessThan(2);
        expect(active.length).toBe(0);
      }finally{
        timeWorld.release(); visual.dispose(); actor.dispose();
      }
    });
});
