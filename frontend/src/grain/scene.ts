import * as T from 'thousand/scene';
export * from 'thousand/scene';
export * from './animation';
export * from './geometry';
export * from './shapes';
export * from './targets';
export * from './picking';

export const NoBlending = 0, AdditiveBlending = 2, DynamicDrawUsage = 35048;
export const NeutralToneMapping = 7, PCFShadowMap = 1;
export const MOUSE = { ROTATE: 0, DOLLY: 1, PAN: 2 };
export type CoordinateSystem = number;
export type WebGLProgramParametersWithUniforms = {
  uniforms: Record<string, { value: unknown }>; vertexShader: string; fragmentShader: string;
};

declare module 'thousand/scene' {
  interface MaterialParameters {
    vertexColors?: boolean; fog?: boolean; blending?: number; toneMapped?: boolean;
    colorWrite?: boolean; forceSinglePass?: boolean;
    polygonOffset?: boolean; polygonOffsetUnits?: number; polygonOffsetFactor?: number;
    alphaMap?: T.Texture | null;
  }
  interface Material {
    colorWrite: boolean; forceSinglePass: boolean; polygonOffset: boolean;
    polygonOffsetUnits: number; polygonOffsetFactor: number; alphaMap?: T.Texture | null;
    clone(): this; copy(source: T.Material): this;
    customProgramCacheKey(): string;
    onBeforeCompile(shader: WebGLProgramParametersWithUniforms, renderer: T.WebGLRenderer): void;
  }
  interface MeshPhysicalMaterial {
    specularColor: T.Color; specularIntensity: number; specularColorMap: T.Texture | null; specularIntensityMap: T.Texture | null;
  }
  interface Vector3 {
    setX(v: number): this; setY(v: number): this; setZ(v: number): this;
    setComponent(i: number,v: number): this; angleTo(v: T.Vector3): number;
  }
  interface Matrix4 {
    extractRotation(m: T.Matrix4): this;
    scale(v: T.Vector3): this;
  }
  interface Quaternion {
    angleTo(q: T.Quaternion): number;
    slerp(q: T.Quaternion, t: number): this;
  }
  interface Object3D { raycast?(ray: T.Raycaster, hits: T.RaycasterIntersection[]): void; onBeforeRender?: (...args: unknown[]) => void }
  interface Scene { overrideMaterial: T.Material | null }
}

Object.assign(T.Material.prototype, {
  colorWrite: true, forceSinglePass: false, polygonOffset: false, polygonOffsetFactor: 0, polygonOffsetUnits: 0,
  clone(this: T.Material) { return new (this.constructor as new () => T.Material)().copy(this); },
  copy(this: T.Material, src: T.Material) {
    for (const [name, value] of Object.entries(src)) {
      if (['id','uuid','listeners'].includes(name)) continue;
      Reflect.set(this, name, value instanceof T.Color || value instanceof T.Vector2 ? value.clone()
        : name === 'userData' ? { ...value } : value);
    }
    return this;
  },
  customProgramCacheKey(this: T.Material) { return this.onBeforeCompile?.toString() ?? this.type; },
});

T.Vector3.prototype.setComponent = function (i, n) {
  if (i < 0 || i > 2) throw RangeError('Vector axis');
  this[i === 0 ? 'x' : i === 1 ? 'y' : 'z'] = n;
  return this;
};
T.Vector3.prototype.setX = function (v) { this.x = v; return this; };
T.Vector3.prototype.setY = function (v) { this.y = v; return this; };
T.Vector3.prototype.setZ = function (v) { this.z = v; return this; };
T.Vector3.prototype.angleTo = function (v) {
  const d = this.length() * v.length();
  return d ? Math.acos(Math.max(-1, Math.min(1, this.dot(v) / d))) : Math.PI / 2;
};
T.Quaternion.prototype.angleTo = function (q) { return 2 * Math.acos(Math.min(1, Math.abs(this.dot(q)))); };
T.Quaternion.prototype.slerp = function(q, t) {
  const dot = this.dot(q);
  const angle = Math.acos(Math.min(1, Math.abs(dot)));
  const a = angle < 1e-5 ? 1-t : Math.sin((1-t)*angle) / Math.sin(angle);
  const b = (dot < 0 ? -1 : 1) * (angle < 1e-5 ? t : Math.sin(t*angle) / Math.sin(angle));
  return this.set(a*this.x+b*q.x,a*this.y+b*q.y,a*this.z+b*q.z,a*this.w+b*q.w).normalize();
};
T.Matrix4.prototype.scale = function (v) {
  for (let i=0; i<12; i++) this.elements[i] = this.elements[i]! * (i < 4 ? v.x : i < 8 ? v.y : v.z);
  return this;
};
T.Matrix4.prototype.extractRotation = function (m) {
  const s = new T.Vector3().setFromMatrixScale(m);
  return this.copy(m).setPosition(0, 0, 0).scale(new T.Vector3(1/s.x, 1/s.y, 1/s.z));
};

// Preserve the exact material and attribute types passed to native mesh constructors.
type Surface = T.Material | T.Material[];
export interface Mesh<G extends T.BufferGeometry = T.BufferGeometry, M extends Surface = Surface> extends T.Mesh {
  geometry: G; material: M;
}
export const Mesh = T.Mesh as unknown as {
  new <G extends T.BufferGeometry = T.BufferGeometry, M extends Surface = T.Material>(g?: G,m?: M): Mesh<G,M>;
  prototype: Mesh;
};
export interface SkinnedMesh<G extends T.BufferGeometry = T.BufferGeometry, M extends Surface = Surface> extends T.SkinnedMesh {
  skeleton: T.Skeleton; geometry: G; material: M;
}
export const SkinnedMesh = T.SkinnedMesh as unknown as {
  new <G extends T.BufferGeometry, M extends Surface = T.Material>(g: G, m?: M): SkinnedMesh<G,M>;
  prototype: SkinnedMesh;
};
export class InstancedMesh<G extends T.BufferGeometry = T.BufferGeometry, M extends Surface = Surface> extends T.InstancedMesh {
  declare geometry: G;
  declare material: M;
  declare instanceColor: (Float32Array & { needsUpdate: boolean }) | null;
  declare instanceMatrix: Float32Array & { needsUpdate: boolean };
  constructor(g: G, m: M, count: number) {
    super(g, m, count);
    Object.defineProperty(this.instanceMatrix, 'needsUpdate', { set: v => { this.instanceMatrixNeedsUpdate = v; } });
  }
}
export { SceneRaycaster as Raycaster } from './picking';
export { DirectionalLight } from './targets';
export type MOUSE = number;
type Offset = { enabled:boolean; fullWidth:number; fullHeight:number; offsetX:number; offsetY:number; width:number; height:number };
declare module 'thousand/scene' {
  interface OrthographicCamera {
    view?: Offset;
    setViewOffset(w:number,h:number,x:number,y:number,ww:number,hh:number):void;
    clearViewOffset():void;
  }
  interface OrbitControls {
    autoRotate: boolean; autoRotateSpeed: number;
    mouseButtons: { LEFT: number | null; MIDDLE: number | null; RIGHT: number | null };
  }
}
const project = T.OrthographicCamera.prototype.updateProjectionMatrix;
T.OrthographicCamera.prototype.updateProjectionMatrix = function(){
  const region=this.view;
  if(!region?.enabled)return project.call(this);
  const scaleX=(this.right-this.left)/this.zoom/region.fullWidth;
  const scaleY=(this.top-this.bottom)/this.zoom/region.fullHeight;
  const left=(this.left+this.right)/2+scaleX*(region.offsetX-region.fullWidth/2);
  const top=(this.top+this.bottom)/2-scaleY*(region.offsetY-region.fullHeight/2);
  this.projectionMatrix.makeOrthographic(left,left+region.width*scaleX,top,top-region.height*scaleY,this.near,this.far,this.coordinateSystem,this.reversedDepth);
  this.projectionMatrixInverse.copy(this.projectionMatrix).invert();
};
T.OrthographicCamera.prototype.setViewOffset=function(fullWidth,fullHeight,offsetX,offsetY,width,height){
  this.view={enabled:true,fullWidth,fullHeight,offsetX,offsetY,width,height};
  this.updateProjectionMatrix();
};
T.OrthographicCamera.prototype.clearViewOffset=function(){this.view=undefined;this.updateProjectionMatrix();};
