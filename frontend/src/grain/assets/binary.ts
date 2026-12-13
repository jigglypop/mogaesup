// GRN2. Little-endian absolute byte offsets. Every vertex is exactly two u32s.
// No vertex normal, tangent, noninteger component or animation frame is persisted.
import { compose, Curve, decodeTriangles, dotQ, product, Q as Q20 } from './motion.ts';
import { quotient } from './seam.ts';
import { displayWorld as toWorld, captureQ20, displayQ20, displayQ44, displayQ56,
  displayWeight, displayUNorm16 as normalized, displaySeconds } from '../displayAssets.ts';
export { Q20 };
export const PRIM_WORDS = 24;
const MAGIC = 0x324e5247;
type Triple = [number, number, number];
type Quad = [number, number, number, number];
type Morph = { data: Int32Array; weight: number };
type Track = { node: number; target: number; curve: Curve };
export type GrainNode = {
  name: string; parent: number; joint: boolean; slot: number; rest: readonly number[]; inverseBind: readonly number[];
};
export type GrainPrimitive = {
  readonly indices: Uint32Array; vertexCount: number; node: number; material: number; matId: number; skinned: boolean;
  joints: readonly number[]; first: number; offset: number; base: number; stride: 2;
  origin: Triple; span: Triple; uv: number; blend: number; morphs: Morph[]; indexCount: number;
};
export type GrainMaterial = {
  baseColor: Quad; emissive: Triple; emissiveStrength: number; roughness: number; metalness: number;
  normalScale: number; alphaTest: number; map: number; normalMap: number; emissiveMap: number;
  metalRoughMap: number; occlusionMap: number; transparent: boolean; doubleSided: boolean;
};
export type GrainClip = { name: string; ticks: number; first: number; duration: number; start:number; count:number };
type ImageData = { offset: number; size: number; type: string; blob?:Blob };
type Storage={bytes:Uint8Array<ArrayBuffer>;base:number};

// Define the getter outside the constructor. It captures only the mutable
// packed range, never the original source buffer or the parser's closures.
function indexed(p:Omit<GrainPrimitive,'indices'>,store:Storage,off:number,len:number):GrainPrimitive {
  let cache:Uint32Array|undefined;
  return Object.defineProperty(p,'indices',{enumerable:true,get(){
    return cache??=decodeTriangles(new Uint8Array(store.bytes.buffer,off-store.base,len),p.indexCount,p.vertexCount);
  }}) as GrainPrimitive;
}

function check(condition: unknown, field: string): asserts condition {
  if (!condition) throw new Error('Invalid GRN2 ' + field);
}
const lo = (word: number) => word << 16 >> 16;
const hi = (word: number) => word >> 16;
type Binding = { curve: Curve; length: number };
type Decoded={promise:Promise<ImageBitmap>; bitmap?:ImageBitmap};
const decoder = new TextDecoder('utf-8', { fatal: true });
const addressFields=[0,2,18,19,20];
let visits=new Uint8Array(128);
const external = new WeakMap<ArrayBuffer, Map<number,Binding>>();
export const needsDictionary = (buffer: ArrayBuffer) => buffer.byteLength >= 92 && !!new Int32Array(buffer, 88, 1)[0];
export function expand(span: number, value: number, max: number) {
  // Fold the span into quotient and remainder without constructing BigInts
  // for each foot/picking vertex. For M=2^k-1, hi*2^k+lo=hi*M+hi+lo.
  if((max===2047||max===1023)&&span===(span>>>0)&&value===(value&max)) {
    const k=max===2047?11:10;
    let remainder=span,q=0;
    while(remainder>max) {
      const hi=remainder>>>k;
      q+=hi;
      remainder=(remainder&max)+hi;
    }
    // remainder <= M, so the rounded product fits below 2^(2k).
    const product=remainder*value+(max>>>1);
    const hi=product>>>k;
    return q*value+hi+Number((product&max)+hi>=max);
  }
  const n = span * value + (max >> 1);
  return quotient(n,max);
}


export class GrainAsset {
  readonly nodes: GrainNode[] = [];
  readonly clips: GrainClip[] = [];
  readonly primitives: GrainPrimitive[] = [];
  readonly materials: GrainMaterial[] = [];
  readonly anchors?: readonly [number, number];
  readonly bounds: { min: Triple; max: Triple };
  readonly slots: number;
  readonly indexCount: number;
  readonly images: ImageData[] = [];
  readonly fps: number;
  private words: Int32Array<ArrayBuffer>;
  private readonly store:Storage;
  private compactStart=0;
  private packedHeader?:Int32Array;
  /** Before upload the file is available verbatim. Afterwards this is only
   * the retained packed body for picking, motion and device recreation. */
  get buffer(){return this.store.bytes.buffer;}
  get geometryEnd(){return this.packedHeader?this.buffer.byteLength:this.images[0]?.offset??this.buffer.byteLength;}
  private readonly tracks: Track[] = [];
  private readonly order: number[] = [];
  private readonly initial: Int32Array;
  private readonly pose: Int32Array;
  private readonly previousPose: Int32Array;
  private readonly overrideMatrix=new Int32Array(12);
  private readonly local: Int32Array;
  private readonly world: Int32Array;
  private readonly inverse: Int32Array;
  private readonly palette: Int32Array<ArrayBuffer>;
  private readonly slotNodes: Int32Array;
  private readonly clipNames = new Map<string, GrainClip>();
  private readonly decoded = new Map<number,Decoded>();
  private readonly morphValues = new Map<number, Int32Array>();
  private currentKey = -1;

  constructor(buffer: ArrayBuffer, dictionary?: ArrayBuffer,private readonly ownsSource=false) {
    this.store={bytes:new Uint8Array(buffer),base:0};
    check(buffer.byteLength >= 128 && !(buffer.byteLength & 3), 'size');
    const w = this.words = new Int32Array(buffer);
    check(w[0] === MAGIC && w[1] === 2 && w[2] === buffer.byteLength && w[3] === 60 && w[23] === 7200 && w[26] === 96, 'header');
    this.fps = w[3];
    check(w[27] === 0 || w[27] === 1, 'anchor flag');
    if (w[27]) {
      const pair = new DataView(buffer, 112, 16);
      this.anchors = [displayQ56(pair.getBigInt64(0, true)), displayQ56(pair.getBigInt64(8, true))];
    }
    if (needsDictionary(buffer)) {
      check(dictionary && dictionary.byteLength === w[24] && dictionary.byteLength >= 16, 'missing _motion.gseam');
      const h = new Int32Array(dictionary, 0, 4);
      check(h[0] === 0x324d5347 && h[1] === w[22] && h[2] === w[24], 'motion dictionary tag');
      if (!external.has(dictionary)) external.set(dictionary, new Map());
    }
    const range = (offset: number, size: number, align = 4) => {
      check(offset >= 128 && !(offset % align) && size >= 0 && offset + size <= buffer.byteLength, 'range');
      return offset >>> 2;
    };
    const records = (head: number, stride: number, visit: (i: number) => void) => {
      const count = w[head]!, first = range(w[head+1]!, count * stride * 4);
      for (let i = 0; i < count; ++i) visit(first + stride * i);
    };

    const label = (i: number) => {
      const offset = w[i]!, size = w[i+1]!;
      range(offset, size, 1);
      check(offset >= w[18]! && offset + size <= w[18]! + w[19]!, 'name');
      return decoder.decode(new Uint8Array(buffer, offset, size));
    };
    this.slots = w[14]!;
    const nodeCount = w[6]!;
    check(this.slots > 0 && w[16]! >= 1 && w[4]! >= 1 && nodeCount >= 1 && w[8]! <= 64 && w[25] === 64, 'counts');
    range(w[15]!, this.slots * 4);
    range(w[7]!, nodeCount * 112);
    this.slotNodes = new Int32Array(buffer,w[15]!,this.slots).slice();
    this.initial = new Int32Array(nodeCount*10);
    this.pose = new Int32Array(nodeCount*10);
    this.previousPose = new Int32Array(nodeCount*10);
    this.local = new Int32Array(nodeCount*12);
    this.world = new Int32Array(nodeCount*12);
    this.inverse = new Int32Array(nodeCount*12);
    this.palette = new Int32Array(this.slots*12);
    range(w[17]!, 48);
    const bounds = new DataView(buffer, w[17]!, 48);
    const axis = (i: number) => displayQ44(bounds.getBigInt64(8 * i, true));
    this.bounds = { min: [axis(0),axis(1),axis(2)], max: [axis(3),axis(4),axis(5)] };
    records(6, 28, i => {
      const parent = w[i+2]!, slot = w[i+3]! & 0x7fffffff;
      check(parent >= -1 && parent < nodeCount && slot < this.slots, 'node');
      const n = this.nodes.length;
      this.initial.set(w.subarray(i+4,i+14), n*10);
      this.inverse.set(w.subarray(i+16,i+28), n*12);
      this.nodes.push({name:label(i), parent, slot, joint:w[i+3]! < 0, rest:[], inverseBind:toWorld(w,i+16)});
    });
    if(nodeCount>visits.length)visits=new Uint8Array(nodeCount);
    const seen=visits.fill(0,0,nodeCount);
    const visit = (i: number) => {
      if (seen[i] === 2) return;
      check(!seen[i], 'hierarchy cycle');
      seen[i]=1;
      const parent=this.nodes[i]!.parent;
      if (parent>=0) visit(parent);
      seen[i]=2;
      this.order.push(i);
    };
    for (let i=0; i<nodeCount; ++i) visit(i);
    let totalIndices = 0;
    records(4, PRIM_WORDS, i => {
      const off = w[i]!, count = w[i+1]!, vertexCount = w[i+3]!, node = w[i+5]!;
      const flags = w[i+6]!, base = w[i+8]!, n = w[i+9]!, skinned = Boolean(flags & 1);
      const material = w[i+4]!, matId = w[i+7]!, len = w[i+11]!;
      check(count > 0 && count % 3 === 0 && count <= len && vertexCount > 0 && node >= 0 && node < nodeCount, 'primitive');
      check(material >= 0 && material < w[8]! && base >= 0 && base + Math.max(1,n) <= this.slots, 'reference');
      check(n >= 0 && n <= 64 && skinned === (n > 0), 'packing');
      const address = range(w[i+10]!,n*4);
      const joints = Array.from(w.subarray(address,address+n));
      check(joints.every(j => j >= 0 && j < nodeCount), 'joint');
      range(off,len);
      range(w[i+20]!, quotient(count+95,96) * 4);
      const offset = range(w[i+2]!,vertexCount*8), uv = w[i+18]!, blend = w[i+19]!;
      check(matId === ((w[offset+1]! >>> 16) & 63), 'material preset');
      if (uv) range(uv,vertexCount*3+4);
      if (blend) range(blend,vertexCount*4);
      const first=totalIndices;
      totalIndices+=count;
      const morphs: Morph[] = [];
      if (w[i+22]) {
        const firstShape=range(w[i+21]!,w[i+22]!*12);
        for(let j=0;j<w[i+22]!;j++) {
          const row=firstShape+3*j;
          range(w[row]!, w[row+1]!*16);
          morphs.push({data:new Int32Array(buffer,w[row]!,w[row+1]!*4).slice(),weight:w[row+2]!});
        }
        this.morphValues.set(node,Int32Array.from(morphs.map(m=>m.weight)));
      }
      this.primitives.push(indexed({vertexCount,material,matId,node,skinned,joints,first,offset,base,stride:2,uv,blend:blend>>>2,morphs,indexCount:count,
        origin:[w[i+12]!,w[i+13]!,w[i+14]!],span:[w[i+15]!,w[i+16]!,w[i+17]!]},this.store,off,len));
    });
    this.indexCount=totalIndices;
    records(8, 10, i => {
      const v = (j:number) => normalized((w[i+(j>>1)]! >>> ((j&1)*16)) & 65535);
      const flags = hi(w[i+3]!);
      this.materials.push({baseColor:[v(0),v(1),v(2),v(3)],emissive:[v(4),v(5),v(6)],
        emissiveStrength:displayQ20(w[i+4]!),roughness:v(10),metalness:v(11),normalScale:1,alphaTest:v(12),
        map:lo(w[i+7]!),normalMap:-1,emissiveMap:hi(w[i+7]!),transparent:!!(flags&2),doubleSided:!!(flags&1),
        metalRoughMap:lo(w[i+8]!),occlusionMap:hi(w[i+8]!)});
    });
    records(10, 4, i => {
      const type = ['image/png','image/jpeg','image/webp'][w[i+2]!];
      check(type, 'image format');
      range(w[i]!,w[i+1]!,1);
      this.images.push({offset:w[i]!,size:w[i+1]!,type});
    });
    const curves=new Map<number,Binding>();
    const localBytes=this.store.bytes;
    this.compactStart=this.primitives[0]!.offset*4;
    const sharedBytes=dictionary?new Uint8Array(dictionary):undefined;
    const begin=range(w[20]!,w[21]!*12);
    for(let k=0;k<w[21]!;k++) {
      const i=begin+3*k;
      const node=w[i]!&0xffffff, target=w[i]!>>>24, source=w[i+1]!, size=w[i+2]!, at=source&0x7fffffff;
      const data=source<0?dictionary:buffer;
      if(source>=0)this.compactStart=Math.min(this.compactStart,source);
      check(node<nodeCount && data && at>=16 && size>0 && at+size<=data.byteLength,'curve address');
      const table=source<0?external.get(data)!:curves;
      let record=table.get(at);
      if(!record) {
        record={curve:new Curve(source<0?sharedBytes!:localBytes,at,size),length:size};
        table.set(at,record);
      }
      check(record.length===size && (target===10 ? record.curve.width===this.morphValues.get(node)?.length
        : target+record.curve.width<=10),'curve width');
      this.tracks.push({node,target,curve:record.curve});
    }
    records(12,6,i=>{
      const first=w[i+2]!,ticks=w[i+3]!,start=w[i+4]!,count=w[i+5]!;
      check(first>=1 && ticks>=1 && first+ticks<w[16]! && start>=0 && count>=0 && start+count<=this.tracks.length,'clip');
      const clip={name:label(i),ticks,duration:displaySeconds(ticks,this.fps),first,start,count};
      this.clipNames.set(clip.name,clip);
      this.clips.push(clip);
    });
    this.integrate(0);
    for(const [n,node] of this.nodes.entries())node.rest=toWorld(this.world,n*12);
  }

  // Rebase only the primitive records into a shared staging area. The packed
  // geometry block follows these records in the GPU buffer, unchanged.
  geometryHeader(target:Int32Array) {
    const start=this.primitives[0]!.offset*4;
    if(this.packedHeader) {
      target.set(this.packedHeader);
      return start;
    }
    const end=this.geometryEnd;
    const count=this.primitives.length*PRIM_WORDS;
    const base=this.words[5]!>>>2;
    check(start<end && !(end&3) && target.length>=count,'geometry block');
    for(let i=0;i<count;i++)target[i]=this.words[base+i]!;
    for(let i=0;i<count;i+=PRIM_WORDS)for(const j of addressFields) {
      const pointer=target[i+j]!;
      if(!pointer)continue;
      check(pointer>=start && pointer<end,'geometry pointer');
      target[i+j]=pointer-start+count*4;
    }
    return start;
  }

  private imageBlob(image:ImageData) {
    return image.blob??=new Blob([new Uint8Array(this.buffer,image.offset,image.size)],{type:image.type});
  }

  // writeBuffer has copied its input. Keep only the packed geometry needed by
  // synchronous picking and re-upload, plus the encoded motion channels. An
  // externally supplied ArrayBuffer is borrowed and must never be detached.
  releaseSource(header:Int32Array) {
    if(this.packedHeader)return;
    const begin=this.compactStart,end=this.geometryEnd;
    check(!(begin&3) && begin<=end,'body alignment');
    for(const image of this.images)this.imageBlob(image);
    const from=this.store.bytes;
    const raw=this.buffer as ArrayBuffer & {transferToFixedLength?(length:number):ArrayBuffer};
    let body:ArrayBuffer;
    if(this.ownsSource&&typeof raw.transferToFixedLength==='function') {
      from.copyWithin(0,begin,end);
      body=raw.transferToFixedLength(end-begin);
    } else body=raw.slice(begin,end);
    const bytes=new Uint8Array(body);
    this.words=new Int32Array(body);
    this.store.bytes=bytes;
    this.store.base=begin;
    for(const t of this.tracks)t.curve.rebase(from,bytes,begin);
    for(const p of this.primitives) {
      p.offset-=begin>>>2;
      if(p.uv)p.uv-=begin;
      if(p.blend)p.blend-=begin>>>2;
    }
    this.packedHeader=header.slice(0,this.primitives.length*PRIM_WORDS);
  }

  image(index:number):Promise<ImageBitmap|null> {
    const image=this.images[index];
    if(!image)return Promise.resolve(null);
    const prior=this.decoded.get(index);
    if(prior && prior.bitmap?.width!==0 && prior.bitmap?.height!==0)return prior.promise;
    const record:Decoded={promise:createImageBitmap(this.imageBlob(image),
      {premultiplyAlpha:'none',colorSpaceConversion:'none'})};
    this.decoded.set(index,record);
    record.promise.then(bitmap=>{record.bitmap=bitmap;},()=>{
      if(this.decoded.get(index)===record)this.decoded.delete(index);
    });
    return record.promise;
  }

  // An old upload completion must never close a newer decoded image.
  releaseImage(index:number,bitmap:ImageBitmap|null) {
    if(!bitmap || this.decoded.get(index)?.bitmap!==bitmap)return;
    this.decoded.delete(index);
    if(bitmap.width!==0 && bitmap.height!==0)bitmap.close?.();
  }

  frame(clip:string|number,tick:number,loop=true) {
    const c=typeof clip==='string'?this.clipNames.get(clip):this.clips[clip];
    if(!c)return 0;
    const t=tick|0;
    return c.first+(loop?((t%c.ticks)+c.ticks)%c.ticks:Math.max(0,Math.min(c.ticks,t)));
  }

  integrate(key:number):Int32Array<ArrayBuffer> {
    if(key===this.currentKey)return this.palette;
    this.pose.set(this.initial);
    if(this.morphValues.size)for(const p of this.primitives){
      const values=this.morphValues.get(p.node);
      if(values)for(let j=0;j<p.morphs.length;j++)values[j]=p.morphs[j]!.weight;
    }
    if(key){
      const c=this.clips.find(c=>key>=c.first && key<=c.first+c.ticks);
      check(c,'phase');
      const time=(key-c.first)*120;
      for(let i=c.start;i<c.start+c.count;i++){
        const t=this.tracks[i]!;
        if(t.target===10)t.curve.write(time,this.morphValues.get(t.node)!,0);
        else t.curve.write(time,this.pose,t.node*10+t.target);
      }
    }
    // A changed parent still propagates into every world matrix. Only the
    // local rotor/scale composition can be reused when its seven words match.
    for(let i=0;i<this.order.length;i++){
      const n=this.order[i]!,off=12*n,t=10*n,parent=this.nodes[n]!.parent;
      const out=parent<0?this.world:this.local;
      let changed=this.currentKey<0;
      for(let j=3;j<10&&!changed;j++)changed=this.previousPose[t+j]!==this.pose[t+j];
      if(changed)compose(this.pose,t,out,off);
      else for(let j=0;j<3;j++)out[off+9+j]=this.pose[t+j]!;
      if(parent>=0)product(this.world,parent*12,this.local,off,this.world,off);
    }
    this.previousPose.set(this.pose);
    for(let i=0;i<this.slots;++i){
      const raw=this.slotNodes[i]!, n=raw&0x7fffffff;
      if(raw<0) product(this.world,n*12,this.inverse,n*12,this.palette,i*12);
      else for(let k=0;k<12;k++)this.palette[i*12+k]=this.world[n*12+k]!;
    }
    this.currentKey=key;
    return this.palette;
  }

  // Borrowed for the current host sample. A later integrate() replaces it.
  worldQ20(key:number):Readonly<Int32Array> {
    this.integrate(key);
    return this.world;
  }

  matrix(nodeIndex:number,clip:string|number=-1,tick=0,loop=true):number[] {
    check(this.nodes[nodeIndex],'node id');
    this.integrate(this.frame(clip,tick,loop));
    return toWorld(this.world,nodeIndex*12);
  }

  writeOverride(dst:Int32Array,nodeIndex:number,world:readonly number[]){
    const node=this.nodes[nodeIndex]!;
    const address=node.slot*12;
    const m=this.overrideMatrix;
    let j=0;
    for(const k of [0,4,8,1,5,9,2,6,10,12,13,14])m[j++]=captureQ20(world[k]!);
    if(node.joint)product(m,0,this.inverse,nodeIndex*12,dst,address);
    else dst.set(m,address);
  }

  joint(part:number,index:number,lane:number):number {
    const p=this.primitives[part]!;
    if(!lane)return this.words[p.offset+2*index+1]!>>>22&63;
    return p.blend?this.words[p.blend+index]!>>>((lane-1)*6)&63:0;
  }

  private influence(p:GrainPrimitive,i:number,lane:number){
    const b=p.blend?this.words[p.blend+i]!:0;
    const a=(b>>>18)&31,c=(b>>>23)&31,d=b>>>28;
    return lane===0?64-a-c-d:lane===1?a:lane===2?c:d;
  }
  weight(part:number,index:number,lane:number):number {
    return displayWeight(this.influence(this.primitives[part]!,index,lane));
  }

  morphWeights(node:number){return this.morphValues.get(node);}

  // Picking and validation share the GPU's Q20 product and 64-unit partition.
  vertexQ20(part:number,index:number,clip:string|number=-1,tick=0,loop=true,position:Triple=[0,0,0]):Triple {
    const p=this.primitives[part];
    check(p && index>=0 && index<p.vertexCount,'vertex id');
    const m=this.integrate(this.frame(clip,tick,loop));
    const v=this.words[p.offset+2*index]!;
    let x=p.origin[0]+expand(p.span[0],v&2047,2047);
    let y=p.origin[1]+expand(p.span[1],(v>>>11)&2047,2047);
    let z=p.origin[2]+expand(p.span[2],v>>>22,1023);
    if(p.morphs.length){
      const state=this.morphValues.get(p.node)!;
      for(const [n,target] of p.morphs.entries())for(let j=0;j<target.data.length;j+=4){
        if(target.data[j]!==index)continue;
        x+=dotQ(target.data[j+1]!,state[n]!);
        y+=dotQ(target.data[j+2]!,state[n]!);
        z+=dotQ(target.data[j+3]!,state[n]!);
        break;
      }
    }
    position[0]=position[1]=position[2]=0;
    for(let k=0;k<(p.skinned?4:1);k++){
      const w=this.influence(p,index,k);
      if(!w)continue;
      const j=(p.base+(p.skinned?this.joint(part,index,k):0))*12;
      for(let r=0;r<3;r++){
        const a=j+3*r;
        const u=dotQ(m[a]!,x)+dotQ(m[a+1]!,y)+dotQ(m[a+2]!,z)+m[j+9+r]!;
        position[r]=position[r]!+w*u;
      }
    }
    for(let k=0;k<3;++k){
      const n=position[k]!+32;
      position[k]=(n|0)===n?n>>6:Number(BigInt(n)>>6n);
    }
    return position;
  }

  vertex(part:number,index:number,clip:string|number=-1,tick=0,loop=true,out?:Triple):Triple {
    const p=this.vertexQ20(part,index,clip,tick,loop,out);
    for(let i=0;i<3;i++)p[i]=displayQ20(p[i]!);
    return p;
  }
}

export const parseGrain = (buffer:ArrayBuffer,dictionary?:ArrayBuffer)=>new GrainAsset(buffer,dictionary);
export const grainUrl = (url:string)=>url.replace(/\.gl(?:b|tf)(?=$|[?#])/i,'.grain');
// A pending fetch has a strong owner. Completed assets are owned by active
// scene bindings, rather than kept alive indefinitely by a URL table.
const loading=new Map<string,Promise<GrainAsset>>();
const active=new Map<string,WeakRef<GrainAsset>>();
const dictionaries=new Map<string,Promise<ArrayBuffer>>();
async function bytes(url:string){
  const r=await fetch(url);
  if(!r.ok)throw Error('GRN2 HTTP '+r.status+' at '+url);
  return r.arrayBuffer();
}
export function loadGrain(source:string):Promise<GrainAsset>{
  const url=grainUrl(source);
  const live=active.get(url)?.deref();
  if(live)return Promise.resolve(live);
  let result=loading.get(url);
  if(!result){
    result=bytes(url).then(async buffer=>{
      if(!needsDictionary(buffer))return new GrainAsset(buffer,undefined,true);
      const path=url.replace(/[^/]+$/,'_motion.gseam');
      let shared=dictionaries.get(path);
      if(!shared){
        shared=bytes(path);
        dictionaries.set(path,shared);
        shared.catch(()=>dictionaries.delete(path));
      }
      return new GrainAsset(buffer,await shared,true);
    });
    loading.set(url,result);
    result.then(asset=>{
      if(loading.get(url)!==result)return;
      loading.delete(url);
      active.set(url,new WeakRef(asset));
    },()=>{if(loading.get(url)===result)loading.delete(url);});
  }
  return result;
}
export function clearGrainCache(){loading.clear();active.clear();dictionaries.clear();}
