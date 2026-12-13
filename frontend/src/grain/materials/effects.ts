import { clamp, div, Q } from '../rewind/fixed';

// One integer pool. The leading eight words form the instancing stream.
// Positions and velocities are Q16, velocities are per tick. Reconstruction
// samples closed trajectories at age t, never negative damping or reverse drag.
export const SLOTS=4096;
export const HOUR=216000;
export const MAX_AGE=256;
export const enum Pulse { Blast=1,Gust,Sand,Water,DropWater,DropSand,Snow }
export const enum Particle { Drop=1,Grain,Core,Arc,Flame,Smoke,Leaf,Blade,Ball,Snow }
export const IMPACT_TICK=46;
const gravity=178;
export const entrySpeed=IMPACT_TICK*gravity;
const metres=Q;
export function integerHash(v:number) {
  v=Math.imul(v^(v>>>16),0x7feb352d);
  v=Math.imul(v^(v>>>15),0x846ca68b);
  return (v^(v>>>16))>>>0;
}
// Periodic parabolic arcs in Q12, with one complete turn in 16 bits.
function wave(phase:number) {
  const p=phase&32767;
  const y=(p*(32768-p)+32768)>>16;
  return (phase&32768)?-y:y;
}
export function windAtTick(t:number){return (wave(t*183)+wave(t*71+8192))>>2;}
export function radialImpulse(dx:number,dz:number,radius:number,power:number) {
  const x=dx>>8,z=dz>>8,r=radius>>8, d=x*x+z*z;
  if(d>r*r)return 0;
  return div(power*262144,262144+d);
}
type Source={tick:number;id:string};
type Plant={source:CrownPose&{hidden?:boolean};index:number;x:number;y:number;z:number;leaf:boolean;sprig:boolean;scale:number};
export type PlantPose={index:number;pose:{tx:number;ty:number;tz:number;scaleQ10?:number};hidden:boolean};
export type CrownPose=Omit<PlantPose,'hidden'> & {sprig?:boolean};
const RECORD=6;
const PAGE=256;
// 24 bytes [tick, kind, x, y, z, strength]. Emitter id belongs to the stream.
// Pages are sparse in time and dropped once their last trajectory expires.
class Emitter {
  readonly pages:{words:Int32Array;length:number}[]=[];
  // A local seek can erase events that are still visible to a global seek.
  // Share sealed pages and copy only the tail that will be overwritten.
  private readonly history:{until:number;stream:Emitter}[]=[];
  constructor(readonly id:string,private readonly sticky=false){}
  fork(t:number,global:number){
    while(this.history.length&&this.history[0]!.until<=global-HOUR)this.history.shift();
    if(this.history.at(-1)?.until!==global){
      const stream=new Emitter(this.id);
      for(const page of this.pages)stream.pages.push(page);
      this.history.push({until:global,stream});
    }
    this.cut(t);
  }
  private cut(t:number){
    while(this.pages.length && this.pages.at(-1)!.words[0]!>t)this.pages.pop();
    const p=this.pages.at(-1);
    if(p)this.pages[this.pages.length-1]={words:p.words.slice(),length:p.length};
    this.truncate(t);
  }
  private version(t:number){
    let l=0,h=this.history.length;
    while(l<h){
      const m=(l+h)>>1;
      if(this.history[m]!.until<=t)l=m+1;
      else h=m;
    }
    return l;
  }
  at(t:number):Emitter{return this.history[this.version(t)]?.stream??this;}
  restore(t:number,global:number){
    const j=this.version(global);
    if(j<this.history.length){
      this.pages.length=0;
      for(const p of this.history[j]!.stream.pages)this.pages.push(p);
      this.history.length=j;
    }
    if(this.history.length)this.cut(t);
    else this.truncate(t);
  }
  write(t:number,kind:Pulse,x:number,y:number,z:number,strength:number){
    let p=this.pages.at(-1);
    if(!p||p.length===PAGE*RECORD){p={words:new Int32Array(PAGE*RECORD),length:0};this.pages.push(p);}
    const i=p.length,w=p.words;
    w[i]=t;w[i+1]=kind;w[i+2]=x;w[i+3]=y;w[i+4]=z;w[i+5]=strength;
    p.length+=RECORD;
    while(this.pages.length>1){
      const first=this.pages[0]!;
      if(first.words[first.length-RECORD]!>=t-HOUR-MAX_AGE)break;
      if(this.sticky&&this.pages[1]!.words[0]!>t-HOUR)break;
      this.pages.shift();
    }
  }
  truncate(t:number){
    while(this.pages.length){
      const p=this.pages.at(-1)!;
      while(p.length && p.words[p.length-RECORD]!>t)p.length-=RECORD;
      if(p.length)break;
      this.pages.pop();
    }
  }
  recent(t:number, consume:(w:Int32Array,i:number,age:number)=>void) {
    for(let j=this.pages.length-1;j>=0;--j){
      const p=this.pages[j]!, w=p.words;
      if(w[p.length-RECORD]!<t-MAX_AGE)break;
      if(w[0]!>t)continue;
      for(let i=p.length-RECORD;i>=0;i-=RECORD){
        const age=t-w[i]!;
        if(age>MAX_AGE)return;
        if(age>=0)consume(w,i,age);
      }
    }
  }
}
export class ParticleField {
  readonly drawData=new Int32Array(SLOTS*8);
  readonly motion=new Int32Array(SLOTS*3);
  readonly pulses=new Int32Array(8*6);
  readonly detached=new Set<number>();
  private readonly channels:Emitter[]=[];
  private readonly plants:Plant[]=[];
  // Binary searches need one state per toggle, no snowflake storage.
  private readonly weather=new Emitter('',true);
  private np=0;
  count=0;
  wind=0;
  tick=0;
  snow=false;
  get eventBytes(){return [...this.channels,this.weather].reduce((n,c)=>n+c.pages.reduce((v,p)=>v+p.length*4,0),0);}
  setPlants(tufts:readonly PlantPose[],trees:readonly CrownPose[]){
    this.plants.length=0;
    const add=(t:CrownPose,leaf:boolean)=>{
      const p=t.pose;
      this.plants.push({source:t,index:t.index,x:p.tx<<6,y:p.ty<<6,z:p.tz<<6,leaf,sprig:!!t.sprig,scale:p.scaleQ10??1024});
    };
    for(const t of trees)add(t,true);
    for(const t of tufts)add(t,false);
  }
  event(source:Source,kind:Pulse,x:number,y:number,z:number,strength:number){
    if(kind===Pulse.Snow){this.weather.write(source.tick,kind,0,0,0,strength);return;}
    let c=this.channels.find(s=>s.id===source.id);
    if(!c){
      c=new Emitter(source.id);this.channels.push(c);
      this.channels.sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
    }
    c.write(source.tick,kind,x,y,z,strength);
  }
  branch(id:string|null,tick:number,local:(key:string)=>number,global?:number){
    if(id===null)this.weather.truncate(tick);
    else if(global!==undefined&&!this.channels.some(c=>c.id===id)){
      this.channels.push(new Emitter(id));
      this.channels.sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
    }
    for(const c of this.channels){
      if(id===null)c.restore(c.id?local(c.id):tick,tick);
      else if(c.id===id){
        if(global!==undefined)c.fork(tick,global);
        else c.truncate(tick);
      }
    }
  }
  clear(){this.channels.length=0;this.weather.pages.length=0;this.plants.length=0;this.sample(0);}
  private put(x:number,y:number,z:number,kind:Particle,age:number,life:number,mat:number,phase:number,vx=0,vy=0,vz=0) {
    if(this.count>=SLOTS||age>=life)return;
    const j=this.count*3,k=this.count++<<3,d=this.drawData;
    d[k]=x;d[k+1]=y;d[k+2]=z;d[k+3]=kind;
    d[k+4]=age;d[k+5]=life;d[k+6]=mat;d[k+7]=phase&65535;
    this.motion[j]=vx;this.motion[j+1]=vy;this.motion[j+2]=vz;
  }
  private flora(t:number,x:number,z:number,power:number,radius:number){
    let leaves=0,blades=0;
    for(const p of this.plants){
      if(this.count>=SLOTS||(leaves>=54&&blades>=96))break;
      if(p.source.hidden||(p.leaf?leaves>=54:blades>=96))continue;
      const force=radialImpulse(p.x-x,p.z-z,radius,power);
      if(force<(p.leaf?540:360))continue;
      const seed=integerHash(p.index);
      const h=p.sprig?p.y:p.leaf?clamp(p.scale*192,2*Q,6*Q):clamp(p.scale*18,7800,39000);
      const life=100+(seed&63)+(p.leaf?63:0);
      if(t>=life)continue;
      if(!p.leaf||p.sprig){
        if(this.detached.has(p.index))continue;
        this.detached.add(p.index);if(!p.leaf)blades++;
      }
      const count=p.leaf?Math.min(54-leaves,p.sprig?3:9):1;
      for(let n=0;n<count;n++){
        const a=integerHash(seed+n),dir=(a&1)?1:-1;
        const phase=(a&65535)+t*dir*(500+(a&255));
        const radiusAt=(t*(life-t))<<1;
        const base=p.leaf?((a&65535)-32768):0;
        const dx=(wave(phase)*radiusAt)>>12, dz=(wave(phase+16384)*radiusAt)>>12;
        const py=(p.sprig?0:p.y)+div(h*(life-t),life)+div(t*(life-t)*clamp(force,2000,11000),480);
        const speed=clamp(force>>3,240,1950);
        this.put(p.x+base+dx+speed*t,py,p.z+dz+(base>>1),p.leaf?Particle.Leaf:Particle.Blade,t,life,4,phase,speed,-div(h,life),0);
        if(p.leaf)leaves++;
      }
    }
  }
  private spray(kind:Pulse,t:number,x:number,y:number,z:number,power:number,seed:number){
    const sand=kind===Pulse.Sand;
    const qty=clamp(power>>7,8,sand?112:92);
    for(let i=0;i<qty;++i){
      const h=integerHash(seed+i);
      const speed=clamp((power*(650+(h&1023)))>>13,130,3600);
      let vx=wave(h)*speed>>12,vz=wave(h+16384)*speed>>12,vy=clamp((power*(900+((h>>>10)&2047)))>>12,500,7600);
      if(sand){vy=div(vy,4);vx=div(vx,3);vz=div(vz,3);}
      let k=t,py=0,px=0,pz=0;
      for(let hit=0;hit<4;hit++){
        const span=Math.max(1,div(2*vy,gravity));
        const a=Math.min(k,span);
        px+=a*vx;pz+=a*vz;
        if(k<span){
          py=a*vy-((gravity*a*(a+1))>>1);
          vy-=gravity*a;break;
        }
        if(!sand){py=-1;break;}
        k-=span; vy=(vy*3)>>3;vx=div(vx,2);vz=div(vz,2);
        if(vy<gravity*2||hit===3){vy=0;vx=0;vz=0;break;}
      }
      if(py<0)continue;
      // A radial pile bounded by the dry cell slope. The horizontal run is
      // measured on the two axes, the same stencil used in material transport.
      const run=Math.max(0,22528-Math.max(Math.abs(px),Math.abs(pz)));
      const settled=sand&&vy===0?div(run*740,65535):0;
      this.put(x+px,y+py+settled+(sand?112:1100),z+pz,sand?2:1,t,sand?164:110,sand?2:1,h+t*293,vx,vy,vz);
    }
  }
  private flare(t:number,x:number,y:number,z:number,seed:number){
    this.put(x,y,z,3,t,38,10,seed);
    for(let i=0;i<210;i++){
      const a=integerHash(seed+i), arc=i<42, smoke=i>=148;
      const life=arc?20+(a&15):smoke?96+(a&63):32+(a&47);
      if(t>=life)continue;
      const phase=(a&65535)+t*(smoke?91:5);
      const speed=arc?5200+(a&7167):smoke?220+(a&511):970+(a&4095);
      const u=t*(life+life-t);
      const radius=div(speed*u,2*life);
      const rise=smoke?1200+(a&1023):arc?2700+((a>>15)&4095):2800+((a>>15)&4095);
      const dy=smoke?rise*t:Math.max(0,rise*t-((t*t*(arc?65:122))>>1));
      const mat=arc?11:smoke?14:t*3<life?10:t*3<2*life?12:13;
      this.put(x+((radius*wave(phase))>>12),y+dy,z+((radius*wave(phase+16384))>>12),arc?4:smoke?6:5,t,life,mat,phase,
        (speed*wave(phase))>>12,rise-(smoke?0:t*122),(speed*wave(phase+16384))>>12);
    }
  }
  arrivals(t:number,previous:number,local:(id:string)=>number,hit:(kind:Pulse,x:number,y:number,z:number,id:string)=>void) {
    // Iterate over a stable prefix. Newly emitted splash packets must not
    // recursively enter the same arrival scan.
    if(!this.channels.length)return;
    for(const c of this.channels.slice()){
      const clockTick=c.id?local(c.id):t;
      c.recent(clockTick,(w,i,age)=>{
        const kind=w[i+1]!;
        if((kind===Pulse.DropWater||kind===Pulse.DropSand)&&age>=IMPACT_TICK&&age<IMPACT_TICK+(t-previous))
          hit(kind,w[i+2]!,w[i+3]!,w[i+4]!,c.id);
      });
    }
  }
  private render=(w:Int32Array,i:number,age:number)=>{
    const kind=w[i+1]!,x=w[i+2]!,y=w[i+3]!,z=w[i+4]!,power=w[i+5]!;
    const seed=integerHash(w[i]!^x^z^kind);
    if(kind===Pulse.DropSand||kind===Pulse.DropWater){
      const span=IMPACT_TICK;
      const wet=kind===Pulse.DropWater;
      const a=Math.min(age,span);
      let height=((span*(span+1)-a*(a+1))*gravity)>>1;
      let vy=-a*gravity;
      if(age>=span){
        const k=age-span;
        if(wet){height=-Math.min(k*4200,26000);vy=-4200;}
        else{height=Math.max(0,2700*k-((k*(k+1)*gravity)>>1));vy=height?2700-gravity*k:0;}
      }
      this.put(x,y+height+10485,z,9,age,wet?60:172,9,seed+age*220,0,vy,0);
      return;
    }
    const radius=kind===1?12*metres:kind===2?20*metres:3*metres;
    if(age<=180&&this.np<8){
      const p=this.np++*6;
      this.pulses[p]=x;this.pulses[p+1]=z;this.pulses[p+2]=age;this.pulses[p+3]=power;
      this.pulses[p+4]=radius;this.pulses[p+5]=kind;
    }
    if(kind===Pulse.Gust||kind===Pulse.Blast){
      this.wind=clamp(this.wind+((power*Math.max(0,128-age))>>10),-4096,4096);
      this.flora(age,x,z,power,radius);
      if(kind===Pulse.Blast)this.flare(age,x,y,z,seed);
    }else this.spray(kind,age,x,y,z,power,seed);
  };
  sample(tick:number,local?:(id:string)=>number){
    const oldCount=this.count;
    this.tick=tick;this.count=0;this.np=0;
    this.detached.clear();this.pulses.fill(0);
    this.wind=windAtTick(tick);
    this.snow=false;
    for(let j=this.weather.pages.length-1;j>=0;j--){
      const p=this.weather.pages[j]!;
      if(p.words[0]!>tick)continue;
      for(let i=p.length-RECORD;i>=0;i-=RECORD)if(p.words[i]!<=tick){
        this.snow=!!p.words[i+5];break;
      }
      break;
    }
    for(const c of this.channels)c.at(tick).recent(c.id&&local?local(c.id):tick,this.render);
    if(oldCount>this.count){
      this.drawData.fill(0,this.count*8,oldCount*8);
      this.motion.fill(0,this.count*3,oldCount*3);
    }
  }
}
export const effects=new ParticleField();
