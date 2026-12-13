import {
  Bone, Box3, BufferAttribute, BufferGeometry, DoubleSide, FrontSide, Group, Matrix4, Mesh,
  MeshStandardMaterial, Skeleton, Sphere, type Material, SkinnedMesh, SRGBColorSpace, Texture, Vector3, type Object3D,
} from 'thousand/scene';
import { gearHypot } from 'thousand/gear';
import { displayQ20 } from './displayAssets';
import { isUploadedModel, importUploadedModel, type ImportMetadata } from './import/source';
import { GrainAsset, type GrainPrimitive, loadGrain, parseGrain } from './assets/binary';
import { AnimationClip, grainBindings, type GrainBinding, type GrainPose } from './animation';

export type GLTF = {
  scene: Group; scenes: Group[]; animations: AnimationClip[];
  parser: { associations: Map<Object3D | Material, { materials?: number; meshes?: number; primitives?: number; nodes?: number }> };
};

const empty=new Uint32Array(0);
const point:[number,number,number]=[0,0,0];
// Packed anchors normally feed the GPU and socket controllers through their
// quaternions only. Euler inversion is pure presentation work. Delay it until
// the first consumer requests rotation, then restore the adapter's ordinary
// eager linking permanently so even a retained Euler reference stays live.
const deferred=new WeakSet<Object3D>();
function deferEuler(node:Object3D) {
  if(deferred.has(node))return;
  const field=Object.getOwnPropertyDescriptor(node,'rotation');
  if(!field?.configurable||!field.value)return;
  deferred.add(node);
  const q=node.quaternion;
  const sync=q._onChangeCallback;
  let dirty=false;
  const changed=()=>{dirty=true;};
  q._onChangeCallback=changed;
  Object.defineProperty(node,'rotation',{
    configurable:true,enumerable:field.enumerable,
    get(){
      Object.defineProperty(node,'rotation',field);
      if(q._onChangeCallback===changed)q._onChangeCallback=sync;
      if(dirty)sync.call(q);
      return field.value;
    },
  });
}

// Same normalization, reflection sign and evaluation order as the adapter's
// Matrix4.decompose. Use one synchronous temporary instead of cloning a
// full Matrix4 and backing array for every joint on every sample.
const normalizedRotation=new Matrix4();
function decomposeAnchor(node:Object3D) {
  const m=node.matrix,e=m.elements;
  let x=gearHypot(e[0]!,e[1]!,e[2]!);
  const y=gearHypot(e[4]!,e[5]!,e[6]!),z=gearHypot(e[8]!,e[9]!,e[10]!);
  if(m.determinant()<0)x=-x;
  node.position.set(e[12]!,e[13]!,e[14]!);
  const r=normalizedRotation.copy(m).elements;
  const ix=x===0?0:1/x,iy=y===0?0:1/y,iz=z===0?0:1/z;
  for(let j=0;j<3;j++){
    r[j]=e[j]!*ix;r[j+4]=e[j+4]!*iy;r[j+8]=e[j+8]!*iz;
  }
  node.quaternion.setFromRotationMatrix(normalizedRotation);
  node.scale.set(x,y,z);
}
function setWorld(target:Matrix4,state:Readonly<Int32Array>,node:number) {
  const k=node*12, e=target.elements;
  for(let i=0;i<3;i++) {
    e[i]=displayQ20(state[k+3*i]!);
    e[4+i]=displayQ20(state[k+3*i+1]!);
    e[8+i]=displayQ20(state[k+3*i+2]!);
    e[12+i]=displayQ20(state[k+9+i]!);
  }
  e[3]=e[7]=e[11]=0;e[15]=1;
  return target;
}

// Each immutable packed asset owns its own frame numbers. The authored
// guardian idle/walk loops span 240 and 250 ticks, often with several actors
// at different offsets. Cache only actually sampled host poses. No live bone,
// controller adjustment or borrowed Q20 palette is retained in a cache row.
const channels=10;
class HostFrames {
  readonly slots=new Map<number,number>();
  readonly keys:Int32Array;
  readonly blocks:Float64Array[]=[];
  readonly width:number;
  readonly parents:Matrix4[]=[];
  readonly parentKey:Int32Array;
  next=0;
  constructor(nodeCount:number){
    this.width=nodeCount*channels;
    // At most 512 poses, 1 MiB of channel data per asset (one row for
    // oversized external rigs). Allocate in small blocks on demand.
    this.keys=new Int32Array(Math.max(1,Math.min(512,Math.floor(131072/this.width)))).fill(-1);
    this.parentKey=new Int32Array(nodeCount).fill(-1);
  }
}
const hostFrames=new WeakMap<GrainAsset,HostFrames>();

// A packed draw uses GPU-decoded topology. CPU triangle data is materialized
// only for a query that actually reads the index values.
class PackedIndex extends BufferAttribute {
  constructor(private primitive:GrainPrimitive) {
    super(empty,1);
    Object.defineProperty(this,'array',{get:()=>primitive.indices,configurable:true});
  }
  override get count(){return this.primitive.indexCount;}
  override clone(){return new PackedIndex(this.primitive) as this;}
}

class PackedAttribute extends BufferAttribute {
  constructor(private asset: GrainAsset, private part: number, private kind: 'position'|'skinIndex'|'skinWeight') {
    super(empty,kind==='position'?3:4);
  }
  override get count(){return this.asset.primitives[this.part]!.vertexCount;}
  override getComponent(i:number,j:number) {
    if(this.kind==='position')return this.asset.vertex(this.part,i,-1,0,true,point)[j]!;
    return this.kind==='skinIndex'?this.asset.joint(this.part,i,j):this.asset.weight(this.part,i,j);
  }
  override getX(i:number){return this.getComponent(i,0);}
  override getY(i:number){return this.getComponent(i,1);}
  override getZ(i:number){return this.getComponent(i,2);}
}

export class GrainMeshBinding implements GrainBinding {
  pose?: GrainPose;
  readonly resting: Matrix4[];
  private readonly frames?:HostFrames;
  constructor(readonly asset: GrainAsset, readonly part: number, readonly mesh: Mesh, readonly anchors: Object3D[]) {
    this.resting=anchors.map(a=>a.matrix.clone());
    if(anchors.length){
      this.frames=hostFrames.get(asset)??new HostFrames(asset.nodes.length);
      hostFrames.set(asset,this.frames);
    }
    grainBindings.set(mesh,this);
    mesh.getVertexPosition=(i,v)=> {
      const p=this.pose;
      const xyz=this.asset.vertex(this.part,i,p?.clip ?? -1,p?.tick,p?.loop,point);
      return v.set(xyz[0],xyz[1],xyz[2]);
    };
    if ((mesh as SkinnedMesh).isSkinnedMesh) {
      const skin=mesh as SkinnedMesh;
      skin.computeBoundingBox=()=>{skin.boundingBox=mesh.geometry.boundingBox?.clone()??null;};
      skin.computeBoundingSphere=()=>{skin.boundingSphere=mesh.geometry.boundingSphere?.clone()??null;};
    }
  }
  sample(pose?: GrainPose) {
    this.pose=pose;
    // The rasterizer reads the integer palette itself. Only attachment nodes
    // need a host transform for the existing pet controllers.
    const frames=this.frames;
    if(!frames)return;
    const key=this.asset.frame(pose?.clip??-1,pose?.tick??0,pose?.loop);
    const found=frames.slots.get(key);
    const slot=found??frames.next;
    const index=slot>>>4;
    const data=frames.blocks[index]??=new Float64Array(frames.width*Math.min(16,frames.keys.length-16*index));
    const base=(slot&15)*frames.width;
    const world=found===undefined?this.asset.worldQ20(key):undefined;
    if(world){
      frames.slots.delete(frames.keys[slot]!);
      frames.keys[slot]=-1;
    }
    for (let i=0;i<this.anchors.length;i++) {
      const node=this.anchors[i]!;
      const {position,quaternion,scale}=node;
      const k=base+i*channels;
      if(world){
        const parent=this.asset.nodes[i]!.parent;
        const m=setWorld(node.matrix,world,i);
        if(parent>=0){
          const inv=frames.parents[parent]??=new Matrix4();
          if(frames.parentKey[parent]!==key){
            setWorld(inv,world,parent).invert();
            frames.parentKey[parent]=key;
          }
          m.premultiply(inv);
        }
        decomposeAnchor(node);
        data[k]=position.x;data[k+1]=position.y;data[k+2]=position.z;
        data[k+3]=quaternion.x;data[k+4]=quaternion.y;data[k+5]=quaternion.z;data[k+6]=quaternion.w;
        data[k+7]=scale.x;data[k+8]=scale.y;data[k+9]=scale.z;
      }else{
        position.set(data[k]!,data[k+1]!,data[k+2]!);
        quaternion.set(data[k+3]!,data[k+4]!,data[k+5]!,data[k+6]!);
        scale.set(data[k+7]!,data[k+8]!,data[k+9]!);
      }
      node.updateMatrix();
      this.resting[i]!.copy(node.matrix);
    }
    if(world){
      frames.keys[slot]=key;
      frames.slots.set(key,slot);
      frames.next=(slot+1)%frames.keys.length;
    }
  }
  overrides() {
    let i=0;
    while(i<this.anchors.length&&this.anchors[i]!.matrix.equals(this.resting[i]!))i++;
    if(i===this.anchors.length)return;
    const result=new Map<number,readonly number[]>();
    const inverse=this.mesh.matrixWorld.clone().invert();
    for(const [i,n] of this.anchors.entries())if(this.asset.nodes[i]!.joint)result.set(i,new Matrix4().multiplyMatrices(inverse,n.matrixWorld).elements);
    return result;
  }
  copyTo(other:Object3D,map:Map<Object3D,Object3D>){
    const clone=new GrainMeshBinding(this.asset,this.part,other as Mesh,this.anchors.map(n=>map.get(n)!));
    for(const anchor of clone.anchors)deferEuler(anchor);
    clone.pose=this.pose;
  }
}

class PackedMesh extends Mesh {
  override copy(src:Mesh,recursive=true) {
    super.copy(src,recursive);
    grainBindings.get(src)?.copyTo(this,new Map());
    return this;
  }
}

// A rig's authored attachment points survive re-quantization of the visible hull.
const placements=new WeakMap<Object3D,readonly [number,number]>();
export function attachmentFit(scene:Object3D) {return placements.get(scene);}

// Texture clones share their immutable source. Retain compressed data for
// rehydration after GPU eviction, never an already uploaded decoded bitmap.
type ImageOwner={asset:GrainAsset;index:number;bitmap?:ImageBitmap;pending?:Promise<void>};
const owners=new WeakMap<object,ImageOwner>();
const texturesByAsset=new WeakMap<GrainAsset,WeakRef<Texture>[]>();

export function restoreGrainImage(texture:Texture):Promise<void>|undefined {
  const owner=owners.get(texture.source);
  if(!owner)return;
  if(owner.pending)return owner.pending;
  if(owner.bitmap?.width && owner.bitmap.height)return;
  return owner.pending=owner.asset.image(owner.index).then(bitmap=>{
    if(bitmap){owner.bitmap=bitmap;texture.image=bitmap;}
  }).finally(()=>{owner.pending=undefined;});
}

export function releaseGrainImage(texture:Texture,uploaded:unknown) {
  const owner=owners.get(texture.source);
  if(!owner?.bitmap||owner.bitmap!==uploaded)return;
  const image=owner.bitmap;
  owner.bitmap=undefined;
  if(texture.image===image) {
    const {width,height}=image;
    texture.image=null;
    texture.width=width;
    texture.height=height;
  }
  owner.asset.releaseImage(owner.index,image);
}

async function model(asset: GrainAsset, uploaded?: ImportMetadata): Promise<GLTF> {
  let pool=texturesByAsset.get(asset);
  if(!pool){pool=[];texturesByAsset.set(asset,pool);}
  const textures=await Promise.all(asset.images.map(async (_,i)=>{
    const shared=pool[i]?.deref();
    if(shared) {
      await owners.get(shared.source)?.pending;
      return shared;
    }
    const texture=new Texture();
    texture.flipY=false;
    texture.needsUpdate=true;
    pool[i]=new WeakRef(texture);
    owners.set(texture.source,{asset,index:i});
    // The island pass samples base colour and emissive maps. Keep auxiliary
    // authored channels available for explicit loading without decoding here.
    if(asset.materials.some(m=>i===m.map||i===m.emissiveMap||i===m.normalMap))
      await restoreGrainImage(texture);
    return texture;
  }));
  const scene=new Group();
  scene.name='Scene';
  if (asset.anchors) placements.set(scene,asset.anchors);
  const associations: GLTF['parser']['associations']=new Map();
  const materials=asset.materials.map((m,index)=>{
    const t=(i:number,color=false)=>{
      const tex=textures[i];
      if(tex&&color)tex.colorSpace=SRGBColorSpace;
      return tex??null;
    };
    const mat=new MeshStandardMaterial({
      map:t(m.map,true),normalMap:t(m.normalMap),emissiveMap:t(m.emissiveMap,true),
      roughnessMap:t(m.metalRoughMap),metalnessMap:t(m.metalRoughMap),aoMap:t(m.occlusionMap),
      emissiveIntensity:m.emissiveStrength,roughness:m.roughness,metalness:m.metalness,
      transparent:m.transparent,depthWrite:!m.transparent,opacity:m.baseColor[3],alphaTest:m.alphaTest,
      side:m.doubleSided?DoubleSide:FrontSide,
    });
    mat.normalScale.set(m.normalScale,m.normalScale);
    mat.color.setRGB(m.baseColor[0],m.baseColor[1],m.baseColor[2]);
    mat.emissive.setRGB(...m.emissive);
    const source=uploaded?.materials[index];
    if(source) {
      mat.name=source.name;
      if(source.hidden!==undefined)mat.userData.hidden_by_slots=source.hidden;
      if(source.expression!==undefined)mat.userData.factory_expression_uv=source.expression;
    }
    associations.set(mat,{materials:index});
    return mat;
  });
  // All primitives in a dynamic wardrobe must refer to the same authored bones.
  const uploadedRig=uploaded?[] as Bone[]:undefined;
  for(const [part,p] of asset.primitives.entries()) {
    const geometry=new BufferGeometry();
    geometry.setAttribute('position',new PackedAttribute(asset,part,'position'));
    geometry.setIndex(new PackedIndex(p));
    geometry.boundingBox=new Box3(new Vector3(...asset.bounds.min),new Vector3(...asset.bounds.max));
    geometry.boundingSphere=geometry.boundingBox.getBoundingSphere(new Sphere());
    const mat=materials[p.material]??new MeshStandardMaterial();
    // Every GRN2 vertex carries RGB565. The packer uses white for an absent COLOR_0.
    mat.vertexColors=true;
    const mesh=p.skinned?new SkinnedMesh(geometry,mat):new PackedMesh(geometry,mat);
    mesh.name=asset.nodes[p.node]!.name;
    const source=uploaded?.parts[part];
    if(source?.slot!==undefined)mesh.userData.standard_slot=source.slot;
    associations.set(mesh,{nodes:p.node,meshes:source?.mesh??part,primitives:source?.primitive??0});
    scene.add(mesh);
    const anchors: Bone[]=p.skinned && uploadedRig ? uploadedRig : [];
    if(mesh instanceof SkinnedMesh) {
      geometry.setAttribute('skinIndex',new PackedAttribute(asset,part,'skinIndex'));
      geometry.setAttribute('skinWeight',new PackedAttribute(asset,part,'skinWeight'));
      if(!anchors.length) {
        for(const n of asset.nodes){const bone=new Bone();deferEuler(bone);bone.name=n.name;anchors.push(bone);}
        for(const [i,n] of asset.nodes.entries()) (anchors[n.parent]??(uploaded?scene:mesh)).add(anchors[i]!);
      }
      mesh.bind(new Skeleton(p.joints.map(i=>anchors[i]!),p.joints.map(i=>new Matrix4().fromArray(asset.nodes[i]!.inverseBind))),new Matrix4());
    }
    new GrainMeshBinding(asset,part,mesh,anchors).sample();
  }
  const animations=asset.clips.map(c=>new AnimationClip(c.name,c.ticks,[],true));
  scene.animations=animations;
  return {scene,scenes:[scene],animations,parser:{associations}};
}

export class GrainModelLoader {
  async loadAsync(url:string){
    if(!isUploadedModel(url))return model(await loadGrain(url));
    const response=await fetch(url);
    if(!response.ok)throw Error('GLB HTTP '+response.status+' at '+url);
    return this.parseAsync(await response.arrayBuffer(),url);
  }
  async parseAsync(original:ArrayBuffer,sourceURL='',dictionary?:ArrayBuffer,signal?:AbortSignal){
    // A catalog URL may be stable while its server switches to self-contained
    // GRN2. Dispatch on the authenticated bytes before invoking an importer.
    const packaged=original.byteLength>=4&&new DataView(original).getUint32(0,true)===0x324e5247;
    if(packaged||!sourceURL||!isUploadedModel(sourceURL))return model(parseGrain(original,dictionary));
    const result=await importUploadedModel(original,signal);
    signal?.throwIfAborted();
    return model(new GrainAsset(result.grain,undefined,true),result.meta);
  }
  load(url:string,done:(asset:GLTF)=>void,_progress?:unknown,fail?:(error:unknown)=>void) {
    void this.loadAsync(url).then(done, fail);
  }
}
