import { BackSide, DoubleSide, Matrix4, Mesh, Ray, Raycaster, Vector2, Vector3, type Object3D, type RaycasterIntersection, type Sphere } from 'thousand/scene';
export interface Intersection extends RaycasterIntersection { faceIndex?: number; uv?: Vector2; }
declare module 'thousand/scene' {
  interface Ray { copy(r: Ray): this; applyMatrix4(m: Matrix4): this; intersectsSphere(sphere: Sphere): boolean; }
  interface Mesh { getVertexPosition(index: number, target: Vector3): Vector3; raycast(ray: Raycaster, target: Intersection[]): void; }
}

Ray.prototype.copy = function(ray) { this.origin.copy(ray.origin); this.direction.copy(ray.direction); return this; };
Ray.prototype.applyMatrix4 = function(m) { this.origin.applyMatrix4(m); this.direction.transformDirection(m); return this; };
Ray.prototype.intersectsSphere = function(s) {
  const offset = s.center.clone().sub(this.origin), t = Math.max(0, offset.dot(this.direction));
  return offset.lengthSq() - t*t <= s.radius * s.radius;
};
Mesh.prototype.getVertexPosition = function(i,v) { return v.fromBufferAttribute(this.geometry.getAttribute('position'),i); };
Mesh.prototype.raycast = function(caster, hits) {
  const g = this.geometry;
  if (!g?.attributes.position) return;
  const ray = new Ray().copy(caster.ray).applyMatrix4(new Matrix4().copy(this.matrixWorld).invert());
  if (!g.boundingBox) g.computeBoundingBox();
  if (g.boundingBox && !ray.intersectsBox(g.boundingBox)) return;
  const n = g.index?.count ?? g.attributes.position.count;
  const mat = this.material;
  const uv = g.attributes.uv;
  const ranges = Array.isArray(mat) ? g.groups : [{start:0,count:n,materialIndex:0}];
  const a = new Vector3(), ab = new Vector3(), ac = new Vector3(), cross = new Vector3(), ao = new Vector3(), q = new Vector3();
  for (const {start,count,materialIndex} of ranges) {
    const m = Array.isArray(mat) ? mat[materialIndex] : mat;
    if (!m) continue;
    const end = Math.min(n,start+count,g.drawRange.start+g.drawRange.count);
    for (let i = Math.max(start,g.drawRange.start); i+2<end; i+=3) {
      const ai = g.index?.getX(i) ?? i, bi = g.index?.getX(i+1) ?? i+1, ci = g.index?.getX(i+2) ?? i+2;
      this.getVertexPosition(ai,a);
      this.getVertexPosition(bi,ab).sub(a);
      this.getVertexPosition(ci,ac).sub(a);
      cross.crossVectors(ray.direction, ac);
      const det = ab.dot(cross);
      if (Math.abs(det) < 1e-10 || (m.side !== DoubleSide && (det < 0) !== (m.side === BackSide))) continue;
      ao.subVectors(ray.origin,a);
      const u = ao.dot(cross) / det;
      if (u < 0 || u > 1) continue;
      q.crossVectors(ao,ab);
      const v = ray.direction.dot(q) / det;
      if (v < 0 || u+v > 1) continue;
      const t = ac.dot(q) / det;
      if (t < 0) continue;
      const point = ray.origin.clone().addScaledVector(ray.direction,t).applyMatrix4(this.matrixWorld);
      const distance = point.distanceTo(caster.ray.origin);
      if (distance < caster.near || distance > caster.far) continue;
      const coord = (k:number) => uv!.getComponent(ai,k)*(1-u-v) + uv!.getComponent(bi,k)*u + uv!.getComponent(ci,k)*v;
      hits.push({point,distance,object:this,faceIndex:Math.floor(i/3),face:{materialIndex,normal:ab.clone().cross(ac).normalize()},
        uv:uv ? new Vector2(coord(0),coord(1)) : undefined});
    }
  }
};

export class SceneRaycaster extends Raycaster {
  override intersectObjects(objects: readonly Object3D[], recursive = true): Intersection[] {
    const found: Intersection[] = [];
    const visit = (obj: Object3D) => {
      if (!obj.visible && !(obj as Mesh).isMesh) return;
      if (obj.layers.test(this.layers)) (obj as Mesh).raycast?.(this, found);
      if (recursive) for (const c of obj.children) visit(c);
    };
    for (const obj of objects) visit(obj);
    return found.sort((a,b)=>a.distance-b.distance);
  }
  override intersectObject(o: Object3D, recursive = true) { return this.intersectObjects([o],recursive); }
}
