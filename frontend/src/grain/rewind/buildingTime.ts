import { Mat } from '../materials/table';
import type { CeOpticsWorldEngine, CustomWorldSceneInput } from 'thousand/eye';
import { StructureFracture, breakImpulse, type StructurePiece } from '../../saju/scene/structureFracture';
import { buildings, type BuildingGroup } from './buildingLayout';
import { timeWorld } from './island';
import { div, mulDiv, Q } from './fixed';
import { sortedEntries } from './ordering';
import { fromQ16, S, q16, type TimeEntity } from './index';

type Engine = Pick<CeOpticsWorldEngine,'setDynamicInstancePose'>;
type Link = { group: BuildingGroup; body: TimeEntity; start?:number; frame:number; scale:number };
type WorldRef = { current: CustomWorldSceneInput | null };
type Rotation = [number,number,number,number,number,number,number,number,number];

// Rotate the authored vertices around their own centre, not the island origin.
function move(engine:Engine,scene:CustomWorldSceneInput,slot:number,p:StructurePiece) {
  const [x,y,z,w]=p.rotation;
  const r=[1-2*(y*y+z*z),2*(x*y-z*w),2*(x*z+y*w),
           2*(x*y+z*w),1-2*(x*x+z*z),2*(y*z-x*w),
           2*(x*z-y*w),2*(y*z+x*w),1-2*(x*x+y*y)].map(n=>Math.round(n*16384)) as Rotation;
  const d=scene.instances[slot]!;
  const a=q16(p.rest[0])-64*d.tx,b=q16(p.rest[1])-64*d.ty,c=q16(p.rest[2])-64*d.tz;
  const at=(k:number)=>(q16(p.center[k]!)-div(r[k*3]!*a+r[k*3+1]!*b+r[k*3+2]!*c,16384)+32)>>6;
  const base=d.rotQ14;
  const orientation=r.map((_,i)=>{
    const row=i-i%3, col=i%3;
    return (r[row]!*base[col]!+r[row+1]!*base[col+3]!+r[row+2]!*base[col+6]!+8192)>>14;
  }) as Rotation;
  engine.setDynamicInstancePose(slot,[at(0),at(1),at(2)],orientation,d.scaleQ10??1024);
}

/** Native scene parts share the timeline's pose until the joint limit is
 * reached. Fracture only changes poses, with no scene rebuild or extra canvas. */
export class BuildingTime {
  private scene?: CustomWorldSceneInput;
  private readonly links = new Map<string,Link>();
  private readonly fracture = new StructureFracture();
  private order:[string,Link][]=[];
  private readonly unsubscribe = timeWorld.onBranch(id=>{
    for (const [key,link] of sortedEntries(this.links)) if ((!id || key===id) && !link.body.destroyed) delete link.start;
  });

  private bind(scene: CustomWorldSceneInput) {
    const groups = buildings.get(scene) ?? [];
    for (const [id,link] of sortedEntries(this.links)) {
      if (!groups.some(g=>g.id===id)) {
        if (timeWorld.get(id) === link.body) timeWorld.remove(id);
        this.links.delete(id);
        this.fracture.remove(id);
      }
    }
    this.scene = scene;
    for (const group of groups) {
      const [x,y,z,X,Y,Z] = group.bounds;
      const body = timeWorld.get(group.id) ?? timeWorld.add({
        id:group.id,kind:'static',external:true,
        matId:group.kind==='bridge' && !group.id.startsWith('bridge:stones:')?Mat.Wood:Mat.Granite,
        x:(x+X)*32,y:(y+Y)*32,z:(z+Z)*32,
        halfX:(X-x)*32,halfHeight:(Y-y)*32,halfZ:(Z-z)*32,
      });
      const link:Link={group,body,scale:1024,frame:-1};
      const start=this.links.get(group.id)?.start;
      if (start!==undefined) link.start=start;
      this.links.set(group.id,link);
      const metres=(v:[number,number,number]):[number,number,number]=>[fromQ16(v[0]),fromQ16(v[1]),fromQ16(v[2])];
      this.fracture.register({
        kind:group.kind,id:group.id,
        ...(group.groundY===undefined?{}:{groundY:fromQ16(group.groundY*64)}),
        bounds:[fromQ16(x*64),fromQ16(y*64),fromQ16(z*64),fromQ16(X*64),fromQ16(Y*64),fromQ16(Z*64)],
        pieces:group.pieces.map(({center,half})=>({center:metres(center),half:metres(half)})),
      });
    }
    this.order=Array.from(sortedEntries(this.links));
  }

  sync(engine: Engine, ref: WorldRef) {
    const scene=ref.current;
    if (!scene) return;
    if (this.scene!==scene) this.bind(scene);
    for (const [id,link] of this.order) {
      const {body,group}=link;
      const [x,y,z,X,Y,Z]=group.bounds;
      if (body.destroyed) {
        const tick=timeWorld.localTick(id);
        link.start??=tick;
        const frame=Math.max(0,tick-link.start);
        if (frame===link.frame) continue;
        if (frame<link.frame) this.fracture.reset(id);
        if (!this.fracture.broken(id)) {
          const j=breakImpulse[group.kind];
          const force=body.state[S.RECOIL_H]!;
          const strength=Math.max(j+8,Math.min(j*2,force>>3));
          const impulse=(k:number)=>mulDiv(body.state[S.RECOIL_VX+k]!,strength,Q);
          this.fracture.hit(id,[fromQ16((x+X)*32),fromQ16(y*64+(Y-y)*40),fromQ16(z*64+(Z-z)*44)],
            force ? [impulse(0),impulse(1),impulse(2)] : [div(j*32,25),div(j*11,25),div(j*16,25)]);
          link.frame=0;
        }
        const parts=this.fracture.pieces(id);
        if (link.frame>0 && parts.every(p=>p.sleeping)) continue;
        this.fracture.stepTicks(frame-link.frame,id);
        for (let i=0;i<parts.length;i++) move(engine,scene,group.pieces[i]!.slot,parts[i]!);
        link.frame=frame;
        continue;
      }
      // Manual morph remains reversible. Damage never contracts the intact shell.
      const scale=body.state[S.DAMAGE]?1024:Math.max(32,1024-(body.state[S.DEFORM]!>>6));
      if (scale===link.scale && link.frame<0) continue;
      if (link.frame>=0) this.fracture.reset(id);
      const at=(pivot:number,origin:number)=>origin+(((pivot-origin)*(1024-scale)+512)>>10);
      for (const {slot} of group.pieces) {
        const d=scene.instances[slot]!;
        engine.setDynamicInstancePose(slot,[at((x+X)>>1,d.tx),at(y,d.ty),at((z+Z)>>1,d.tz)],[...d.rotQ14],((d.scaleQ10??1024)*scale+512)>>10);
      }
      link.scale=scale;
      link.frame=-1;
    }
  }

  inspect() {
    return Array.from(sortedEntries(this.links),([id,link])=>{
      const parts=this.fracture.pieces(id);
      return {id,kind:link.group.kind,owner:link.group.owner,bounds:link.group.bounds,
        pieces:parts.length, frame:link.frame,broken:this.fracture.broken(id),
        moved:parts.filter(p=>p.center.some((v,i)=>q16(v)!==q16(p.rest[i]!))).length,
        sleeping:parts.filter(p=>p.sleeping).length};
    });
  }

  dispose() {
    this.unsubscribe();
    this.fracture.dispose();
    this.scene=undefined;
    for (const [id,link] of sortedEntries(this.links)) if (timeWorld.get(id)===link.body) timeWorld.remove(id);
    this.links.clear();
    this.order=[];
  }
}
