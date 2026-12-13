// Run with node --experimental-transform-types frontend/scripts/gltf2grain-proof.mjs
// Connect the actual emitted bytes to Lean's Nat/Int definitions. The checked
// theorems cover every value in their domains. JS correspondence is checked
// exhaustively per lane, on deterministic mixed words and on every local model.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile, readdir } from 'node:fs/promises';
import { join, dirname, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import { packXYZ,packOptics,packRGB565,quantGrid,gltf2grain } from './gltf2grain.mjs';
import { expand,parseGrain,needsDictionary } from '../src/grain/assets/binary.ts';
import { seamAt,seamStep,seamDelta } from '../src/grain/assets/seam.ts';
import { material,packMaterial,unpackMaterial } from '../src/grain/materials/table.ts';
import { repose,sandFlux } from '../src/grain/materials/reference.ts';

const root=resolve(import.meta.dirname,'../..');
const formal=join(root,'formal/Grain');
const source=await readFile(join(formal,'GrainPacking.lean'),'utf8');
const guards=['open GrainPacking'];
const anchorMap=JSON.parse(await readFile(new URL('./guardian-anchors.json',import.meta.url),'utf8'));
const matched=new Set(),materials={};
const summary={lanes:0,words:0,grid:0,inverses:0,models:0,vertices:0,indices:0,clips:0,tracks:0};
const read=async file=>{
  const b=await readFile(file);
  return b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength);
};
let state=0xc0ffee;
function next(){
  state^=state<<13; state^=state>>>17; state^=state<<5;
  return state>>>0;
}

function word(v,lean=false) {
  const x=v%2048,y=Math.floor(v/2048)%2048,z=Math.floor(v/4194304);
  const c=v%65536,m=Math.floor(v/65536)%64,b=Math.floor(v/4194304)%64,f=Math.floor(v/268435456);
  const a=packXYZ(x,y,z),o=packOptics(c,m,b,f);
  assert.equal(a,v);
  assert.equal(o,v);
  assert.equal(packRGB565(Math.floor(c/2048),Math.floor(c/32)%64,c%32),c);
  if(lean){
    guards.push('#guard xyz '+[x,y,z].join(' ')+' == '+a);
    guards.push('#guard optics '+[c,m,b,f].join(' ')+' == '+o);
  }
  summary.words++;
}
for(const [size,multiplier] of [[2048,1],[2048,2048],[1024,4194304],[65536,1],[64,65536],[64,4194304],[16,268435456]]){
  for(let v=0;v<size;v++){
    word(v*multiplier);
    word(4294967295-v*multiplier);
    summary.lanes++;
  }
}
word(0,true);word(0xffffffff,true);
for(let j=0;j<50000;j++){
  word(next(),j<12);
  const d=1+next()%2147483647;
  const x=next()%(d+1), m=(j%2?1023:2047);
  const n=quantGrid(x,m,d);
  const split=Math.floor(d/m)*n+Math.floor(((d%m)*n+Math.floor(m/2))/m);
  assert.equal(n,Number((BigInt(x)*BigInt(m)+BigInt(d)/2n)/BigInt(d)));
  assert.equal(split,expand(d,n,m));
  assert(Math.abs(2*(d*n-x*m))<=d);
  if(j<12)guards.push('#guard quant '+[x,m,d].join(' ')+' == '+n);
  summary.grid++;
}
for(let j=0;j<10000;j++) {
  const d=next()|0,h=1+next()%7200;
  const {q,r}=seamDelta(d,h);
  assert(r>=0&&r<h);
  assert.equal(seamAt(q,r,h,h),d);
  const k=next()%h;
  const phase=(Math.floor(h/2)+k*r)%h;
  const p=seamAt(q,r,h,k);
  const a=seamStep(q,r,h,phase);
  const b=seamStep(q,r,h,a.phase,true);
  assert.equal(p+a.delta,seamAt(q,r,h,k+1));
  assert.equal(p+a.delta+b.delta,p);
  assert.equal(b.phase,phase);
  if(j<12){
    const args=(x,y)=>[x,y,q,r,h].map(v=>'('+v+')').join(' ');
    guards.push('#guard forward '+args(p,phase)+' == ('+(p+a.delta)+','+a.phase+')');
    guards.push('#guard backward '+args(p+a.delta,a.phase)+' == ('+p+','+phase+')');
  }
  summary.inverses++;
}

// Verify all source triangles, packed references and quantization including
// the models not present on the current island.
await MeshoptDecoder.ready;
const io=new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({'meshopt.decoder':MeshoptDecoder});
const Q=1<<20;
const dictionaries=new Map();
for(const base of ['frontend/public','.data/gaesup-assets/gltf']){
  const folder=join(root,base);
  for(const name of (await readdir(folder,{recursive:true})).filter(f=>f.endsWith('.glb')).sort()){
    const src=join(folder,name),dst=src.slice(0,-4)+'.grain';
    const gltf=await io.read(src);
    const buffer=await read(dst);
    const dict=join(dirname(dst),'_motion.gseam');
    if(needsDictionary(buffer)&&!dictionaries.has(dict))dictionaries.set(dict,await read(dict));
    const asset=parseGrain(buffer,dictionaries.get(dict));
    const hash=createHash('sha256').update(await readFile(src)).digest('hex');
    const anchors=anchorMap[hash];
    if(anchors)matched.add(hash);
    assert.deepEqual(asset.anchors,anchors?.map(s=>Number(BigInt(s))/2**56));
    if(anchors)assert.deepEqual(Array.from(new BigInt64Array(buffer,112,2),String),anchors);
    const w=new Uint32Array(buffer);
    assert.equal(w[25],64);
    const scene=gltf.getRoot().getDefaultScene()??gltf.getRoot().listScenes()[0];
    const parts=[];
    scene.traverse(n=>parts.push(...(n.getMesh()?.listPrimitives()??[])));
    assert.equal(asset.primitives.length,parts.length);
    assert.equal(asset.clips.length,gltf.getRoot().listAnimations().length);
    summary.tracks+=w[21];
    summary.clips+=asset.clips.length;
    for(const clip of asset.clips){
      const middle=clip.ticks>>1;
      const key=asset.frame(clip.name,middle,false);
      const original=asset.integrate(key).slice();
      asset.integrate(asset.frame(clip.name,clip.ticks,false));
      asset.integrate(0);
      assert.deepEqual(asset.integrate(key),original);
    }
    for(const [k,p]of asset.primitives.entries()){
      const prim=parts[k],v=prim.getAttribute('POSITION');
      const ix=prim.getIndices();
      assert.equal(v.getCount(),p.vertexCount);
      assert.equal(p.stride,2);
      if(anchors||/pets[\\/]/.test(src))assert.equal(p.matId,8);
      if(/hat-00|bag-00/.test(src))assert.equal(p.matId,9);
      materials[p.matId]=(materials[p.matId]??0)+p.vertexCount;
      assert.equal(ix?.getCount()??p.vertexCount,p.indexCount);
      for(let j=0;j<p.indexCount;j++)assert.equal(p.indices[j],ix?.getScalar(j)??j);
      const point=[];
      for(let j=0;j<p.vertexCount;j++){
        const pos=w[p.offset+2*j],color=w[p.offset+2*j+1];
        word(pos,k===0&&j===0&&summary.models<6);
        word(color,k===0&&j===0&&summary.models<6);
        assert.equal((color>>>16)&63,p.matId);
        v.getElement(j,point);
        const axis=point.map((c,i)=>quantGrid(Math.round(c*Q)-p.origin[i],i===2?1023:2047,p.span[i]));
        assert.equal(packXYZ(...axis),pos);
        if(p.skinned){
          assert.equal(asset.joint(k,j,0),(color>>>22)&63);
          let sum=0;
          for(let lane=0;lane<4;lane++) {
            assert(asset.joint(k,j,lane)<p.joints.length);
            sum+=asset.weight(k,j,lane);
          }
          assert.equal(sum,1);
        }
      }
      summary.vertices+=p.vertexCount;
      summary.indices+=p.indexCount;
    }
    summary.models++;
  }
}

// An isolated, non-rendered in-memory glTF verifies morph reversal. No asset
// from this fixture is written to disk or mounted in the game.
assert.equal(matched.size,Object.keys(anchorMap).length);
const f=new Document();
const store=f.createBuffer();
const values=(kind,array)=>f.createAccessor().setBuffer(store).setType(kind).setArray(new Float32Array(array));
const shape=f.createPrimitiveTarget().setAttribute('POSITION',values('VEC3',[0,0,0,0,0,0,0,0,1]));
const prim=f.createPrimitive().setAttribute('POSITION',values('VEC3',[0,0,0,1,0,0,0,1,0])).addTarget(shape);
const node=f.createNode().setMesh(f.createMesh().addPrimitive(prim).setWeights([0]));
f.createScene().addChild(node);
const sampler=f.createAnimationSampler().setInput(values('SCALAR',[0,1])).setOutput(values('SCALAR',[0,1]));
f.createAnimation('change').addSampler(sampler).addChannel(f.createAnimationChannel().setSampler(sampler).setTargetNode(node).setTargetPath('weights'));
const fixture=parseGrain((await gltf2grain(await io.writeBinary(f))).buffer);
for(const tick of [0,15,30,60,45,15,0])assert.equal(fixture.vertex(0,2,'change',tick,false)[2],tick/60);

const proof=spawnSync('lean',['--stdin'],{cwd:formal,input:source+'\n'+guards.join('\n')+'\n',encoding:'utf8'});
if(proof.status!==0)throw Error([proof.error,proof.stdout,proof.stderr].join('\n'));
const materialSource=await readFile(join(formal,'MaterialPacking.lean'),'utf8');
const materialGuards=['open MaterialPacking'];
for(let id=0;id<64;id++){
  const m=material(id), words=packMaterial(m);
  assert.equal(words.byteLength,32);
  assert.deepEqual(unpackMaterial(words),m);
  if(id<10){
    const fields=[
      ['w0',m.phase,m.flags,m.density],
      ['pair',m.stiffness,m.restitution],
      ['pair',m.friction_static,m.friction_dyn],
      ['pair',m.fracture_limit,m.cohesion],
      ['pair',m.viscosity,m.shear_damping],
      ['pair',m.bend_stiffness,m.drag_coeff],
      ['w6',m.ior_q12,m.roughness,m.metallic],
      ['w7',m.absorption_rgb,m.scatter],
    ];
    fields.forEach((args,i)=>materialGuards.push('#guard '+args.join(' ')+' == '+words[i]));
    materialGuards.push('#guard repose '+m.friction_static+' '+m.cohesion+' == '+repose(m));
    for(const [a,b] of [[90000,1000],[997,50001],[100,100]]) {
      materialGuards.push('#guard flux '+a+' '+b+' '+repose(m)+' == ('+sandFlux(a,b,m)+')');
    }
  }
}
const mixedRows=50000;
for(let i=0;i<mixedRows;i++) {
  const words=Uint32Array.from({length:8},next);
  assert.deepEqual(packMaterial(unpackMaterial(words)),words);
}
const materialProof=spawnSync('lean',['--stdin'],{cwd:formal,input:materialSource+'\n'+materialGuards.join('\n')+'\n',encoding:'utf8'});
if(materialProof.status!==0)throw Error([materialProof.error,materialProof.stdout,materialProof.stderr].join('\n'));
console.log(JSON.stringify({...summary,anchors:matched.size,materials,leanWitnesses:guards.length-1,
  materialWitnesses:materialGuards.length-1,mixedRows,morphReversal:true},null,2));
