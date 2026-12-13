// Capture driver only. No specimen mesh is in the deployed island bundle.
// Transfer the two free surfaces, excluding the fixed laboratory support.
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';

export function impactMesh(file){
 const b=readFileSync(file);
 const proof=JSON.parse(readFileSync(new URL('../../frontend/src/saju/scene/coast/integrity.json',import.meta.url)));
 assert.equal(createHash('sha256').update(b).digest('hex'),proof.files['rock_fracture.glb']);
 const end=20+b.readUInt32LE(12);
 const doc=JSON.parse(b.subarray(20,end).toString('utf8'));
 function read(i){
   const a=doc.accessors[i],v=doc.bufferViews[a.bufferView];
   const T={5123:Uint16Array,5125:Uint32Array,5126:Float32Array}[a.componentType];
   assert(!v.byteStride&&T);
   return new T(b.buffer,b.byteOffset+end+8+v.byteOffset+(a.byteOffset??0),v.byteLength/T.BYTES_PER_ELEMENT);
 }
 const out=[],indices=[];
 for(const mesh of doc.meshes.slice(0,2)){
   for(const a of mesh.primitives){
     const {POSITION,NORMAL,_OWNER,TEXCOORD_0}=a.attributes;
     const pos=read(POSITION),normal=read(NORMAL),owner=read(_OWNER),uv=read(TEXCOORD_0);
     const base=out.length/12;
     for(let j=0;j<owner.length;j++){
       assert(Number.isInteger(owner[j])&&owner[j]>=0&&owner[j]<32);
       out.push(...pos.subarray(j*3,j*3+3),owner[j],...normal.subarray(j*3,j*3+3),a.material,uv[2*j],uv[2*j+1],0,0);
     }
     for(const idx of read(a.indices))indices.push(idx+base);
   }
 }
 const bytes=a=>Buffer.from(a.buffer).toString('base64');
 return {vertices:bytes(new Float32Array(out)),triangles:bytes(new Uint32Array(indices))};
}
