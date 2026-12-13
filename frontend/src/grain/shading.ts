// Native material expression graph. Values and texture leaves are kept by
// reference so the GPU binder can share resources across all instances.
import { RenderTarget } from './targets';
import type { Camera, Scene } from 'thousand/scene';
export type NodeBuilder = { renderer: { shadowMap?: unknown }; scene: Scene; camera: Camera };
export class Node<T = string> {
  readonly isNode = true;
  declare readonly result?: T;
  name = '';
  scene?: Scene;
  camera?: Camera;
  value: any;
  constructor(public op: string, public args: unknown[] = []) {}
  traverse(visit:(n:Node)=>void) {
    const seen = new Set<Node>();
    const walk = (n:Node) => {
      if(seen.has(n))return;
      seen.add(n);visit(n);
      for(const v of n.args)if(v instanceof Node)walk(v);
    };
    walk(this as Node);
  }
  toVar(name?:string){ const n=new Node<any>('var',[this]); n.name=name??'';return n; }
  assign(v:unknown){ this.args.push(new Node('assign',[v]));return this; }
  addAssign(v:unknown){ this.args.push(new Node('addAssign',[v]));return this; }
  discard(){return new Node('discard',[this]);}
  toWriteOnly(){return new Node('storageWrite',[this]);}
  compute(count:number,workgroup:number[]){return new ComputeNode('compute',[this,count,workgroup]);}
  dispose(){this.args=[];this.value=undefined;}
  add(...args:unknown[]):Node<any>{return new Node('add',[this,...args]);}
  mul(...args:unknown[]):Node<any>{return new Node('mul',[this,...args]);}
  sub(...args:unknown[]):Node<any>{return new Node('sub',[this,...args]);}
  div(...args:unknown[]):Node<any>{return new Node('div',[this,...args]);}
  negate(...args:unknown[]):Node<any>{return new Node('negate',[this,...args]);}
  abs(...args:unknown[]):Node<any>{return new Node('abs',[this,...args]);}
  mod(...args:unknown[]):Node<any>{return new Node('mod',[this,...args]);}
  min(...args:unknown[]):Node<any>{return new Node('min',[this,...args]);}
  max(...args:unknown[]):Node<any>{return new Node('max',[this,...args]);}
  bias(...args:unknown[]):Node<any>{return new Node('bias',[this,...args]);}
  lessThan(...args:unknown[]):Node<any>{return new Node('lessThan',[this,...args]);}
  greaterThan(...args:unknown[]):Node<any>{return new Node('greaterThan',[this,...args]);}
  equal(...args:unknown[]):Node<any>{return new Node('equal',[this,...args]);}
  dot(...args:unknown[]):Node<any>{return new Node('dot',[this,...args]);}
  clamp(...args:unknown[]):Node<any>{return new Node('clamp',[this,...args]);}
  select(...args:unknown[]):Node<any>{return new Node('select',[this,...args]);}
  pow(...args:unknown[]):Node<any>{return new Node('pow',[this,...args]);}
  sqrt(...args:unknown[]):Node<any>{return new Node('sqrt',[this,...args]);}
  level(...args:unknown[]):Node<any>{return new Node('level',[this,...args]);}
  and(...args:unknown[]):Node<any>{return new Node('and',[this,...args]);}
  oneMinus(...args:unknown[]):Node<any>{return new Node('oneMinus',[this,...args]);}
  sample(...args:unknown[]):Node<any>{return new Node('sample',[this,...args]);}
  element(...args:unknown[]):Node<any>{return new Node('element',[this,...args]);}
  toVarying(...args:unknown[]):Node<any>{return new Node('toVarying',[this,...args]);}
  getTextureNode(...args:unknown[]):Node<any>{return new Node('getTextureNode',[this,...args]);}
  get x():Node<any>{return new Node('x',[this]);}
  get y():Node<any>{return new Node('y',[this]);}
  get z():Node<any>{return new Node('z',[this]);}
  get w():Node<any>{return new Node('w',[this]);}
  get a():Node<any>{return new Node('a',[this]);}
  get r():Node<any>{return new Node('r',[this]);}
  get g():Node<any>{return new Node('g',[this]);}
  get b():Node<any>{return new Node('b',[this]);}
  get xy():Node<any>{return new Node('xy',[this]);}
  get xyz():Node<any>{return new Node('xyz',[this]);}
  get zw():Node<any>{return new Node('zw',[this]);}
  get rgb():Node<any>{return new Node('rgb',[this]);}
  get xz():Node<any>{return new Node('xz',[this]);}
}
export class ComputeNode extends Node {encode?: (device:GPUDevice,enc:GPUCommandEncoder)=>void}
export type UniformArrayNode<T=string> = Node<T>;
export type StorageBufferNode<T=string> = Node<T>;
export function uniform<T>(v:T,...args:unknown[]){ const n=new Node<any>('uniform',args);n.value=v;return n as Node<any>&{value:T}; }
export function uniformArray<T=string>(a:unknown,...args:unknown[]):UniformArrayNode<T>{return uniform(a,...args);}
export function instancedArray(...args:unknown[]){return new Node<any>('storage',args);}
export function pass(scene:Scene,camera:Camera,...rest:unknown[]){
  return Object.assign(new Node('pass',rest),{scene,camera,renderTarget:new RenderTarget(1,1),getMRT:()=>null});
}
export function Fn(fn:()=>unknown){return ()=>{const n=fn();return n instanceof Node?n:new Node<any>('block',[n]);};}
export function If(predicate:unknown,body:()=>void){return new Node('if',[predicate,body()]);}
export function Loop(count:number,body:(v:{i:Node<any>})=>void){for(let i=0;i<count;i++)body({i:uniform(i)});}
function expression(op:string){
  return (...args:unknown[])=>{
    const n=new Node<any>(op,args);
    if(op==='texture'||op==='color')n.value=args[0];
    return n;
  };
}
export const mix=expression('mix');
export const texture=expression('texture');
export const vec3=expression('vec3');
export const vec4=expression('vec4');
export const float=expression('float');
export const max=expression('max');
export const abs=expression('abs');
export const attribute=expression('attribute');
export const cos=expression('cos');
export const dot=expression('dot');
export const exp=expression('exp');
export const fract=expression('fract');
export const sin=expression('sin');
export const smoothstep=expression('smoothstep');
export const step=expression('step');
export const vec2=expression('vec2');
export const uv=expression('uv');
export const color=expression('color');
export const distance=expression('distance');
export const orthographicDepthToViewZ=expression('orthographicDepthToViewZ');
export const pow=expression('pow');
export const renderOutput=expression('renderOutput');
export const toneMapping=expression('toneMapping');
export const mat4=expression('mat4');
export const normalize=expression('normalize');
export const transformNormal=expression('transformNormal');
export const transformNormalToView=expression('transformNormalToView');
export const fwidth=expression('fwidth');
export const length=expression('length');
export const min=expression('min');
export const varyingProperty=expression('varyingProperty');
export const select=expression('select');
export const sqrt=expression('sqrt');
export const textureStore=expression('textureStore');
export const uvec2=expression('uvec2');
export const clamp=expression('clamp');
export const log2=expression('log2');
export const nodeObject=expression('nodeObject');
export const pmremTexture=expression('pmremTexture');
export const reflect=expression('reflect');
export const saturate=expression('saturate');
export const viewportTexture=expression('viewportTexture');
export const bloom=(...args:unknown[])=> Object.assign(expression('bloom')(...args),{smoothWidth:uniform(1)});
export const fxaa=expression('fxaa');
export const ao=(...args:unknown[])=> Object.assign(expression('ao')(...args),{resolutionScale:1,radius:uniform(1),thickness:uniform(1)});
export const cameraProjectionMatrix=new Node<any>('cameraProjectionMatrix');
export const modelViewMatrix=new Node<any>('modelViewMatrix');
export const positionGeometry=new Node<any>('positionGeometry');
export const screenUV=new Node<any>('screenUV');
export const normalLocal=new Node<any>('normalLocal');
export const normalViewGeometry=new Node<any>('normalViewGeometry');
export const positionLocal=new Node<any>('positionLocal');
export const instanceIndex=new Node<any>('instanceIndex');
export const cameraFar=new Node<any>('cameraFar');
export const cameraNear=new Node<any>('cameraNear');
export const positionView=new Node<any>('positionView');
export const positionWorld=new Node<any>('positionWorld');
