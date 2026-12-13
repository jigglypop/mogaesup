import { mulDiv } from './fixed';
import { Mat } from '../materials/table';
import { Box3, Vector3, Matrix4, type Object3D, type Scene } from 'thousand/scene';
import { grainBindings, type GrainPose } from '../animation';
import { timeWorld } from './island';
import { Q, S, q16, fromQ16, type TimeEntity } from './index';
import { WATER_ZONE } from '../../saju/scene/petIslandEnv';
import { WATER_LEVEL } from '../../saju/scene/waterLevel';
import { DecorFracture, isBreakableDecor } from '../../saju/scene/decorFracture';

export const SIDE = 17;
const water = WATER_ZONE;
export const coveId = 'fluid:' + water.id;
export const pointers = { request: null as null | { x:number; y:number; cssWidth:number; cssHeight:number; serial:number }, serial:0 };
export function pickAt(x:number,y:number,cssWidth=1,cssHeight=1) {
  pointers.request = {x,y,cssWidth,cssHeight,serial:++pointers.serial};
}

// The id buffer stores a small integer, never a hash. Duplicate models remain separate.
type Link = { body:TimeEntity; token:number; anchor:Object3D; clips:string[]; mount?:Vector3; parent?:Link; adjustment?:Matrix4; masonry?:DecorFracture };
export class VisualTime {
  private readonly links = new WeakMap<Object3D,Link|null>();
  private readonly roots = new Map<string,Link>();
  private readonly owned = new Map<string,TimeEntity>();
  private readonly tokens = new Map<string,number>();
  private readonly ids:string[] = [''];
  private readonly seen = new Set<string>();
  readonly waves = new Int32Array(4+SIDE*SIDE);
  readonly burners: Object3D[] = [];
  token(id:string|null) {
    if (!id) return 0;
    let n=this.tokens.get(id);
    if (!n) { n=this.ids.length; this.ids.push(id); this.tokens.set(id,n); }
    return n;
  }
  resolve(n:number) {return this.ids[n] || null;}
  private root(node:Object3D, id:string, parent?:Link) {
    this.seen.add(id);
    const m=node.matrixWorld.elements;
    let entry=this.roots.get(id);
    const ref=node.userData['decorRef'];
    let masonry=entry?.masonry;
    if (masonry && !masonry.matches(node,ref)) {
      masonry.dispose();
      masonry=undefined;
    }
    if (isBreakableDecor(ref) && !masonry) {
      // Built is mounted asynchronously. Do not let an earlier picker sphere
      // or edit ring determine the material, dimensions or fracture topology.
      masonry=DecorFracture.mount(node,id,ref);
      if (!masonry) return null;
    }
    let mount=entry?.anchor===node ? entry.mount : undefined;
    if(parent && !mount) {
      const bounds=new Box3().setFromObject(node);
      const pos=bounds.isEmpty()?new Vector3(0,fromQ16(45875),0):bounds.getCenter(new Vector3()).applyMatrix4(node.matrixWorld.clone().invert());
      mount=pos;
    }
    const at=masonry?.center ?? mount?.clone().applyMatrix4(node.matrixWorld);
    const x=q16(at?.x??m[12]!), y=q16(at?.y??m[13]!), z=q16(at?.z??m[14]!);
    let body=timeWorld.get(id);
    const half=masonry?.half;
    const selected=timeWorld.selected===id;
    if(body && this.owned.has(id) && entry?.masonry!==masonry && !body.destroyed &&
        (!half || body.halfX!==q16(half.x) || body.halfHeight!==q16(half.y) || body.halfZ!==q16(half.z))) {
      // A turn or resize in the editor changes the world-space collision box.
      timeWorld.remove(id);
      body=undefined;
    }
    if (!body) {
      if (id===coveId) {
        // The garden group is anchored at lawn height. Match the tracer's
        // rounded Q10 water level and include the mobile volume in history.
        const surface=((q16(WATER_LEVEL)+32)>>6)<<6;
        body=timeWorld.add({id,kind:'fluid',matId:Mat.Sea,x,y:surface,z,cols:SIDE,rows:SIDE,
          liquid:true,gravity:-642253,cellSize:mulDiv(q16(water.radius),2,SIDE)});
      } else if(half) {
        body=timeWorld.add({id,kind:'static',matId:Mat.Granite,x,y,z,solid:true,external:true,
          halfX:Math.max(1,q16(half.x)),halfHeight:Math.max(1,q16(half.y)),halfZ:Math.max(1,q16(half.z))});
        if(selected)timeWorld.select(id);
      } else if(parent) {
        body=timeWorld.add({id,kind:'dynamic',matId:Mat.Accessory,attachedTo:parent.body.id,external:true,solid:false,
          x,y,z,radius:7864,halfHeight:7864,floor:0});
      } else {
        const character=id.startsWith('guardian:') || id.startsWith('visitor:');
        if (!character && !id.startsWith('decor:')) return null; // Hand owns the other lifetimes
        body=timeWorld.add({id,kind:character?'kinematic':'static',matId:character?Mat.Body:Mat.Wood,x,y,z,solid:true,radius:character?24576:16384,halfHeight:character?45056:16384,external:true});
      }
      this.owned.set(id,body);
    }
    if (!entry || entry.body!==body || entry.anchor!==node || entry.masonry!==masonry) {
      entry={body,anchor:node,token:this.token(id),clips:[],mount,parent,masonry};
      this.roots.set(id,entry);
    }
    const s=body.state;
    const held=timeWorld.globalHeld || timeWorld.held===id;
    masonry?.update(body.destroyed,timeWorld.localTick(id),held);
    if (this.owned.has(id) && !body.detached && body.kind!=='fluid' && !held && (s[S.X]!==x || s[S.Y]!==y || s[S.Z]!==z)) {
      timeWorld.drive(id,{x,y,z});
    }
    const dent=s[S.DEFORM]!, loss=s[S.DAMAGE]!;
    const move=body.detached || (held && body.kind!=='fluid');
    const rx=s[S.RECOIL_X]!,ry=s[S.RECOIL_Y]!,rz=s[S.RECOIL_Z]!;
    if (dent || loss || move || rx || ry || rz) {
      const sx=Q+mulDiv(dent,48,100), sy=Math.max(983,Q-mulDiv(dent,80,100)-mulDiv(loss,94,100));
      const tx=(move?s[S.X]!:x)+rx-mulDiv(sx,x,Q);
      const ty=(move && body.kind==='dynamic'?s[S.Y]!:y)+ry-mulDiv(sy,y,Q);
      const tz=(move?s[S.Z]!:z)+rz-mulDiv(sx,z,Q);
      entry.adjustment=new Matrix4().makeScale(fromQ16(sx),fromQ16(sy),fromQ16(sx))
        .setPosition(fromQ16(tx),fromQ16(ty),fromQ16(tz));
    } else entry.adjustment=parent?.adjustment;
    return entry;
  }
  private previousHold:string|null=null;
  private previousGlobal=false;
  update(scene:Scene) {
    this.seen.clear();
    this.burners.length=0;
    scene.traverse(node=>{
      const data=node.userData;
      const id=data['seamId'] ?? (data['decorId'] ? 'decor:'+data['decorId'] : undefined);
      const parent=node.parent?this.links.get(node.parent):null;
      const link=parent && data['attachment'] ? this.root(node,'accessory:'+parent.body.id+':'+data['attachment'],parent)
        : typeof id==='string'?this.root(node,id):parent??null;
      this.links.set(node,link);
      if(data['flameScale'] && !link?.body.destroyed) this.burners.push(node);
      if (!link || timeWorld.globalHeld || timeWorld.held===link.body.id || link.body.destroyed) return;
      const binding=grainBindings.get(node);
      if (!binding) return;
      if(this.previousGlobal||this.previousHold===link.body.id) {
        const state=link.body.state;
        const clip=link.clips[state[S.ANIM]!-1];
        if(clip) binding.seek?.(clip,state[S.PHASE]!);
      }
      const pose=binding.pose;
      if (!pose) return;
      let key=link.clips.indexOf(pose.clip);
      if(key<0) key=link.clips.push(pose.clip)-1;
      const s=link.body.state;
      if(s[S.PHASE]!==pose.tick || s[S.ANIM]!==key+1)
        timeWorld.drive(link.body.id,{phase:pose.tick,anim:key+1});
    });
    this.previousHold=timeWorld.held;
    this.previousGlobal=timeWorld.globalHeld;
    for (const id of Array.from(this.roots.keys()).sort()) if (!this.seen.has(id)) this.drop(id);
    const pond=timeWorld.get(coveId);
    this.waves[0]=pond?this.token(coveId):0;
    if (pond) {
      this.waves[1]=pond.state[S.X]!; this.waves[2]=pond.state[S.Z]!; this.waves[3]=q16(water.radius);
      for(let i=0;i<SIDE*SIDE;i++) this.waves[4+i]=pond.state[S.CELLS+i*2]!;
    }
  }
  link(node:Object3D) {return this.links.get(node);}
  pose(node:Object3D, live?:GrainPose):GrainPose|undefined {
    const link=this.link(node);
    if(!link || (!timeWorld.globalHeld && timeWorld.held!==link.body.id)) return live;
    const s=link.body.state, clip=link.clips[s[S.ANIM]!-1];
    return clip?{clip,tick:s[S.PHASE]!,loop:live?.loop??true}:undefined;
  }
  private drop(id:string) {
    this.roots.get(id)?.masonry?.dispose();
    if(this.owned.has(id) && timeWorld.get(id)===this.owned.get(id)) timeWorld.remove(id);
    this.owned.delete(id); this.roots.delete(id);
  }
  dispose() { for(const id of Array.from(this.roots.keys()).sort()) this.drop(id); }
}
