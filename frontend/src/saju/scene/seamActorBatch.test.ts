// @vitest-environment node
import { expect,it } from 'vitest';
import { BoxGeometry, Float32BufferAttribute, Group, Mesh, MeshBasicMaterial, OrthographicCamera, Scene } from '../../grain/scene';
import { VisualTime } from '../../grain/rewind/visual';
import { ActorBatch, batchShader } from './seamActorBatch';
import { SeamActorGeometry, type ActorDraw } from './seamActorGeometry';

it('combines uncut shadows and matching opaque paints while keeping exact entity rows',()=>{
  // Capture the typed uploads on CPU. No adapter, canvas or WebGPU execution.
  const data=new Map<string,Float32Array>();
  let updates=0;
  let crown:Float32Array|undefined;
  const device={
    createSampler:()=>({}),
    createBindGroup:()=>({}),
    createTexture:()=>({createView:()=>({}),destroy:()=>{}}),
    createBuffer:({label,size}:{label:string;size:number})=>({label,size,destroy:()=>{}}),
    queue:{writeTexture:()=>{},writeBuffer:(b:GPUBuffer,offset:number,src:Float32Array,start=0,n=src.length)=>{
      if(b.label==='island actor placements' && src[19]===-1)crown=src.slice(0,n);
      if(!b.label.startsWith('actor batch'))return;
      if(!offset || !data.has(b.label))data.set(b.label,new Float32Array(b.size/4));
      data.get(b.label)!.set(src.subarray(start,start+n),offset/4);
      updates++;
    }},
  } as unknown as GPUDevice;
  const camera=new OrthographicCamera(-4,4,4,-4,0.1,100);
  const scene=new Scene(),visual=new VisualTime(),geometry=new SeamActorGeometry(device,camera);
  const batches=new ActorBatch(device,{} as GPUBindGroupLayout);
  const paint=new MeshBasicMaterial(), other=new MeshBasicMaterial();
  const roots:Group[]=[];
  for(let j=0;j<8;j++) {
    const root=new Group();
    root.userData={decorId:String(j)};
    root.position.set(j-4,0,-8);
    root.add(new Mesh(new BoxGeometry(0.5,0.5,0.5),j<6?paint:other));
    scene.add(root);
    roots.push(root);
  }
  let firstRow:ActorDraw|undefined;
  const prepare=()=>{
    scene.updateMatrixWorld(true);
    visual.update(scene);
    const rows=geometry.collect(scene,camera,{} as GPUCommandEncoder,visual);
    firstRow??=rows[0];
    expect(rows[0]).toBe(firstRow);
    return batches.prepare(rows);
  };
  try {
    const draws=prepare();
    expect(draws.map(d=>[d.count,d.castShadow,d.shadowOnly])).toEqual([[288,true,true],[216,false,false],[72,false,false]]);
    const poses=data.get('actor batch placements')!;
    for(let i=0;i<8;i++) expect(visual.resolve(Math.floor(poses[i*36+23]!/64))).toBe('decor:'+i);
    const slots=new Uint32Array(data.get('actor batch vertices')!.buffer);
    for(let i=0;i<8;i++)expect(slots[13*24*i+12]).toBe(i);
    const first=updates;
    prepare();
    expect(updates).toBe(first);
    roots[3]!.position.y=0.6;
    prepare();
    expect(updates).toBe(first+1);
    expect(poses[3*36+13]).toBeCloseTo(0.6);
    camera.position.x=50;
    const hidden=prepare();
    expect(hidden.every(d=>d.shadowOnly)).toBe(true);
    expect(updates).toBe(first+1);
    camera.position.x=0;
    // Mutate one flag without changing membership. A pooled reference would hide the change.
    const second=roots[1]!.children[0]!;
    second.userData['noShadow']=true;
    expect(prepare().find(d=>d.shadowOnly)?.count).toBe(7*36);
    second.userData['noShadow']=false;
    expect(prepare().find(d=>d.shadowOnly)?.count).toBe(8*36);
    roots[0]!.visible=false;
    expect(prepare().filter(d=>!d.shadowOnly).reduce((sum,d)=>sum+d.count,0)).toBe(7*36);
    // Match Built sprigs. Both receive wind but only crowns cast.
    const sprig=new BoxGeometry(0.5,0.5,0.5);
    sprig.setAttribute('manner',new Float32BufferAttribute([0.25,0.75],2));
    sprig.setAttribute('aOut',new Float32BufferAttribute([0,1,0],3));
    for(let i=0;i<4;i++)sprig.setAttribute('aM'+i,new Float32BufferAttribute([0,1,2,3].map(j=>Number(i===j)),4));
    const leaf=new Mesh(sprig,paint),grass=new Mesh(sprig,paint);
    leaf.castShadow=true;
    grass.castShadow=false;
    scene.add(leaf,grass);
    const sprigs=prepare();
    expect(sprigs.find(d=>d.object===leaf)?.castShadow).toBe(true);
    expect(sprigs.find(d=>d.object===grass)?.castShadow).toBe(false);
    expect(crown?.[27]).toBe(0.25);
    expect(crown?.[35]).toBe(0.75);
    expect(batchShader).toContain('project(batchVertex(v),frame.light).clip');
    expect(batchShader).toContain('project(batchVertex(v),frame.clip)');
  } finally {
    batches.dispose();
    geometry.dispose();
    visual.dispose();
  }
});
