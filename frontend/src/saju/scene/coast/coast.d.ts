// Built with CCE-Physics/viewer/scripts/island/package.mjs.
import type { WorldSurface } from 'thousand/eye';
type MeshBank = Record<string,unknown>;
export function loadCoast():Promise<MeshBank>;
export function createCoast(d:GPUDevice,models:MeshBank,sun:number[],format:GPUTextureFormat):{
 light:GPUTexture;
 fire:GPUBuffer;
 prepareLight(enc:GPUCommandEncoder,tick:number):void;
 render(enc:GPUCommandEncoder,incoming:{
   color:GPUTexture;depth:GPUTextureView;geometry:GPUBuffer;raw:GPUBuffer;paths:GPUBuffer;
   camera:WorldSurface['camera'];shore:Uint32Array;tags:Uint32Array;tan:number;level:number;
   walker?:{state:string;x:number;z:number};beach?:{grid?:Float32Array;x:number;z:number;bearing:number};entities:ReadonlyMap<string,{kind:string;centre:{x:number;y:number;z:number};halfHeight:number}>
 },tick:number):undefined|(()=>void);
 dispose():void;
};
