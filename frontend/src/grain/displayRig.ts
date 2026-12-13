// Host object association, display geometry and scene traversal. Procedural
// transforms cross between integer arrays and host scene channels here.
import { Box3, Mesh, Skeleton, SkinnedMesh, Sphere, Vector3, type Object3D } from 'thousand/scene';
import type { GrainBinding } from './animation';
import { captureQ20,displayQ20 } from './displayAssets';

export function captureRig(node:Object3D) {
  const p=node.position, r=node.quaternion, s=node.scale;
  return Int32Array.from([p.x,p.y,p.z,r.x,r.y,r.z,r.w,s.x,s.y,s.z],captureQ20);
}
export function presentRig(node:Object3D, state:Int32Array, mask:number) {
  if (mask&1)node.position.set(displayQ20(state[0]!),displayQ20(state[1]!),displayQ20(state[2]!));
  if (mask&2)node.quaternion.set(displayQ20(state[3]!),displayQ20(state[4]!),displayQ20(state[5]!),displayQ20(state[6]!));
  if (mask&4)node.scale.set(displayQ20(state[7]!),displayQ20(state[8]!),displayQ20(state[9]!));
}

export const grainBindings = new WeakMap<Object3D, GrainBinding>();

declare module 'thousand/scene' {
  interface Skeleton { dispose(): void }
  interface SkinnedMesh {
    boundingBox: Box3 | null; boundingSphere: Sphere | null;
    computeBoundingBox(): void; computeBoundingSphere(): void;
  }
}
Skeleton.prototype.dispose = function() { this.externalBoneBufferMode = false; };
SkinnedMesh.prototype.getVertexPosition = function(i,out) {
  const s = this.skeleton, joint = this.geometry.attributes.skinIndex, weight = this.geometry.attributes.skinWeight;
  const v = Mesh.prototype.getVertexPosition.call(this,i,out);
  if (!s || !joint || !weight) return v;
  const rest = v.clone().applyMatrix4(this.bindMatrix);
  out.set(0,0,0);
  for (let slot=0;slot<4;slot++) {
    const w = weight.getComponent(i,slot), j = joint.getComponent(i,slot);
    if (w && s.bones[j]) out.addScaledVector(rest.clone().applyMatrix4(s.boneInverses[j]!).applyMatrix4(s.bones[j]!.matrixWorld),w);
  }
  return out.applyMatrix4(this.matrixWorld.clone().invert());
};
SkinnedMesh.prototype.computeBoundingBox = function() {
  this.boundingBox = new Box3();
  const v = new Vector3();
  for (let i=0;i<this.geometry.getAttribute('position').count;i++) this.boundingBox.expandByPoint(this.getVertexPosition(i, v));
};
SkinnedMesh.prototype.computeBoundingSphere = function() {
  this.computeBoundingBox();
  this.boundingSphere = this.boundingBox!.getBoundingSphere(new Sphere());
};
const expand = Box3.prototype.expandByObject;
Box3.prototype.expandByObject = function (obj, precise) {
  if (!precise) return expand.call(this, obj, precise);
  obj.updateWorldMatrix(true,true);
  const point = new Vector3();
  obj.traverse(node=>{
    const mesh = node as Mesh;
    if (!mesh.geometry) return;
    const binding = grainBindings.get(mesh);
    const atIdle = !binding?.pose || (binding.pose.clip.toLowerCase()==='idle' && binding.pose.tick===0 && !binding.pose.blend);
    if (binding && mesh.geometry.boundingBox && atIdle) {
      this.union(mesh.geometry.boundingBox.clone().applyMatrix4(node.matrixWorld)); return;
    }
    const p = mesh.geometry.attributes.position;
    if (p) for (let i=0;i<p.count;i++) this.expandByPoint(mesh.getVertexPosition(i,point).applyMatrix4(node.matrixWorld));
  });
  return this;
};
export function clone<T extends Object3D>(root: T): T {
  const cloned = root.clone();
  const map = new Map<Object3D,Object3D>();
  const traversal: [Object3D,Object3D][] = [];
  const pair = (from: Object3D, to: Object3D) => {
    map.set(from,to);
    traversal.push([from,to]);
    from.children.forEach((c,i)=>pair(c,to.children[i]!));
  };
  pair(root,cloned);
  for (const [node,other] of traversal) {
    const skinned = node as SkinnedMesh;
    const s = skinned.skeleton;
    if (skinned.isSkinnedMesh && s) {
      const target = other as SkinnedMesh;
      target.bind(new Skeleton(s.bones.map(bone=> (map.get(bone) as typeof bone) ?? bone),s.boneInverses.map(m=>m.clone())),skinned.bindMatrix);
      target.boundingBox = skinned.boundingBox?.clone() ?? null;
      target.boundingSphere = skinned.boundingSphere?.clone() ?? null;
    }
    grainBindings.get(node)?.copyTo(other,map);
  }
  return cloned;
}
