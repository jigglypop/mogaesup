import { type LocalTimeWorld, Q, S, cellAt } from '../rewind';
import { clamp, div } from '../rewind/fixed';
import { sortedValues } from '../rewind/ordering';
import { timeWorld } from '../rewind/island';
import { effects, entrySpeed, ParticleField, Pulse, radialImpulse } from './effects';
import { Mat } from './table';

const COVE='fluid:shallow-cove';
const SAND='island-ball';
type Point={x:number;y:number;z:number};
type Footprint={x:number;y:number;z:number;water:boolean;last:number};

export function terrainAt(shore:Uint32Array|undefined,x:number,z:number) {
  const col=256+(x>>15),row=256+(z>>15);
  if(!shore||col<0||row<0||col>=512||row>=512)return Mat.Grass;
  const edge=shore[(row<<9)+col]!>>16;
  return edge>0?Mat.Sea:edge>=-1800?Mat.Sand:Mat.Grass;
}
export class IslandEnvironment {
  private readonly previous=new Map<string,Footprint>();
  private last=-1;
  private readonly local=(id:string)=>this.world.localTick(id);
  private readonly unsubscribe:()=>void;
  private sand:Point={x:Q,y:0,z:7*Q};
  private shore?:Uint32Array;
  private stop?:()=>void;
  private offset=0;
  private readonly contactTime=(id:string)=>this.local(id)+(id===this.world.held?0:this.offset);
  private connect(){
    if(this.stop)return;
    this.last=this.world.tick;
    this.stop=this.world.onContacts(()=>{
      this.offset=1;
      try{this.contacts(this.world.tick+1);}finally{this.offset=0;}
    });
  }
  private at=-1;
  private dirty=true;
  constructor(readonly world:LocalTimeWorld,readonly field:ParticleField) {
    this.unsubscribe=world.onBranch((id,t)=>{
      field.branch(id,t,this.local,world.tick);
      if(id===null){this.last=t;this.previous.clear();}
      else this.previous.delete(id);
      this.dirty=true;
    });
  }
  private emit(id:string,kind:Pulse,x:number,y:number,z:number,power:number) {
    this.field.event({id,tick:id?this.contactTime(id):this.world.tick+this.offset},kind,x,y,z,power);
    this.dirty=true;
  }
  private impact=(kind:Pulse,x:number,y:number,z:number,id:string)=>{
    if(id&&this.world.held===id)return;
    this.spray(id,x,y,z,entrySpeed,kind===Pulse.DropWater);
  };
  private spray(id:string,x:number,y:number,z:number,speed:number,water:boolean){
    const force=clamp(speed*2,384,32768);
    if(water)this.world.splash(COVE,x,z,force);
    this.emit(id,water?Pulse.Water:Pulse.Sand,x,y,z,force);
  }
  private findSand(shore:Uint32Array) {
    // Closest dry bank to the camera-facing end of the garden.
    let best=2147483647;
    for(let z=1;z<=45;z++)for(let x=-42;x<=42;x++){
      const distance=(x-4)*(x-4)+(z-23)*(z-23);
      if(distance>=best)continue;
      const v=shore[((z+256)<<9)+x+256]!>>16;
      if(v>=-1700&&v<=-620){best=distance;this.sand={x:(x<<15)+16384,y:0,z:(z<<15)+16384};}
    }
  }
  trigger(kind:Pulse) {
    const w=this.world;
    if(w.globalHeld||w.held)return;
    this.connect();
    const pond=w.get(COVE);
    const active=w.get(w.selected);
    const p=active?.centre??w.get(SAND)?.centre??{x:0,y:0,z:4*Q};
    if(kind===Pulse.Snow){
      this.emit('',kind,0,0,0,Number(!this.field.snow));
    }else if(kind===Pulse.DropWater&&pond){
      const o=pond.centre;
      this.emit(COVE,kind,o.x,o.y,o.z,entrySpeed);
    }else if(kind===Pulse.DropSand) {
      const o=this.sand;
      this.emit('',kind,o.x,o.y,o.z,entrySpeed);
    }else if(kind===Pulse.Blast||kind===Pulse.Gust){
      const blast=kind===Pulse.Blast;
      const power=blast?42000:56000;
      const {x,y,z}=p;
      this.emit(active?.id??'',kind,x,y+Q,z,power);
      if(blast){
        for(const e of sortedValues(w.entities)){
          if(e.destroyed||e.attachedTo)continue;
          const o=e.centre,dx=o.x-x,dz=o.z-z;
          const impulse=radialImpulse(dx,dz,12*Q,power);
          if(!impulse)continue;
          if(e.kind==='fluid'){
            const col=clamp(x,o.x-((e.cols-1)*e.cellSize>>1),o.x+((e.cols-1)*e.cellSize>>1));
            const row=clamp(z,o.z-((e.rows-1)*e.cellSize>>1),o.z+((e.rows-1)*e.cellSize>>1));
            this.spray(e.id,col,o.y,row,impulse>>1,true);
          }else if(e.kind!=='static'){
            // Transfer the impulse to the real Hand body, respecting the material lock.
            w.strike(e.id,Math.min(12000,impulse),dx||Q,Q+Math.abs(o.y-y),dz||Q);
          }else if(e===active && (e.id.startsWith('bridge:') || e.id.startsWith('lantern:'))){
            // Background props stay put unless the player targets one directly.
            w.strike(e.id,impulse,dx||Q,Q+Math.abs(o.y-y),dz||Q);
          }else if(e.id.startsWith('decor:')&&impulse>2200){
            w.morph(e.id,Math.min(7000,impulse),1);
            w.morph(e.id,0,36);
          }
        }
        this.spray('',x,0,z,7800,false);
      }
    }
    this.present();
  }
  present(){
    const t=this.world.tick;
    if(!this.dirty&&this.at===t&&!this.world.held)return;
    this.field.sample(t,this.local);this.at=t;this.dirty=false;
  }
  frame(shore?:Uint32Array) {
    const w=this.world,t=w.tick;
    if(shore&&shore!==this.shore){this.shore=shore;this.findSand(shore);}
    if(!this.stop&&!w.globalHeld){this.connect();this.contacts(t);}
    this.present();
  }
  private contacts(t:number){
    const w=this.world,shore=this.shore;
    if(this.last>=0&&t>this.last)this.field.arrivals(t,this.last,this.contactTime,this.impact);
    this.last=t;
    const pond=w.get(COVE);
    for(const e of sortedValues(w.entities)){
      if(e.kind==='static'||e.kind==='fluid'||e.attachedTo||e.destroyed||w.held===e.id)continue;
      const s=e.state,x=s[S.X]!,z=s[S.Z]!,y=s[S.Y]!-e.halfHeight;
      const floor=pond?.state[S.Y]??0;
      const water=!!pond && y<=floor+1100 && cellAt(pond,x,z)>=0;
      const a=this.previous.get(e.id);
      if(a){
        const speed=Math.max(Math.abs(x-a.x),Math.abs(z-a.z),Math.abs(y-a.y),div(Math.abs(s[S.VY]!),60));
        if(water&&!a.water&&speed>80&&w.held!==COVE){
          this.spray(e.id,x,floor,z,speed,true);a.last=t;
        }else if(!water&&y<9000&&speed>180&&t-a.last>=6&&
            (e.matId===Mat.Sand||terrainAt(shore,x,z)===Mat.Sand)){
          this.spray(e.id,x,Math.max(y,0),z,speed,false);a.last=t;
        }
        a.x=x;a.y=y;a.z=z;a.water=water;
      }else this.previous.set(e.id,{x,y,z,water,last:t-6});
    }
  }
  dispose(){
    this.stop?.();this.stop=undefined;
    this.last=-1;this.at=-1;this.shore=undefined;this.dirty=true;
    this.previous.clear();this.field.clear();
  }
  remove(){this.dispose();this.unsubscribe();}
}
export const environment=new IslandEnvironment(timeWorld,effects);
