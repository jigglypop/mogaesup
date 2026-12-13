import { S, type TimeEntity } from './entity';
import { clamp, div, mulDiv, shr } from './fixed';

// Moving finite volumes at the free boundary of a shallow Eulerian reservoir.
// Each packet moves exactly PACKET_VOLUME cell-height quanta from one phase
// to the other. Position relative to the basin and velocity per tick are Q12.
// Three signed pairs per packet, entirely inside the same entity's time page.
export const LIQUID_CAP=72;
export const LIQUID_WORDS=LIQUID_CAP*3;
export const PACKET_VOLUME=1056;
const N=LIQUID_CAP;
const X=new Int32Array(N),Y=new Int32Array(N),Z=new Int32Array(N);
const U=new Int32Array(N),V=new Int32Array(N),W=new Int32Array(N);
const ax=new Int32Array(N),ay=new Int32Array(N),az=new Int32Array(N);
const rho=new Int32Array(N),pressure=new Int32Array(N);
const pairA=new Uint8Array(N*N>>1), pairB=new Uint8Array(N*N>>1);
const weight=new Uint16Array(N*N>>1);
const pair=(a:number,b:number)=>(a&65535)|(b<<16);
const signed=(n:number)=>(n<<16)>>16;
const lane=(cell:number)=>S.CELLS+(cell<<1);

export function liquidCount(f:TimeEntity) {
  let n=0;
  for(let i=f.liquidOffset;i<f.state.length;i+=3)if(f.state[i]||f.state[i+1]||f.state[i+2])n++;
  return n;
}
export function liquidBalance(f:TimeEntity){
  let volume=liquidCount(f)*PACKET_VOLUME;
  for(let i=S.CELLS;i<f.liquidOffset;i+=2)volume+=f.state[i]!;
  return volume;
}
function unpack(f:TimeEntity){
  let n=0;
  for(let i=f.liquidOffset;i<f.state.length;i+=3){
    const a=f.state[i]!,b=f.state[i+1]!,c=f.state[i+2]!;
    if(!(a|b|c))continue;
    X[n]=signed(a);Y[n]=a>>16;Z[n]=signed(b);U[n]=b>>16;V[n]=signed(c);W[n]=c>>16;
    n++;
  }
  return n;
}
function write(f:TimeEntity,j:number,x:number,y:number,z:number,u:number,v:number,w:number){
  const i=f.liquidOffset+3*j;
  f.ring.set(i,pair(x,y));f.ring.set(i+1,pair(z,u));f.ring.set(i+2,pair(v,w));
}

// The donor footprint spans 5 x 5 cells. Deposit to the centre and four
// adjacent cells with a conservative tent, including at reflecting banks.
function transfer(f:TimeEntity,cell:number,q:number,kick:number){
  const side=f.cols,col=cell%side;
  const share=q>>3;
  const give=(i:number,v:number,t:number)=>{
    const a=lane(i);
    f.ring.set(a,f.state[a]!+v);
    if(t)f.ring.set(a+1,f.state[a+1]!+t);
  };
  give(cell,q-4*share,-4*kick);
  give(col?cell-1:cell,share,kick);
  give(col===side-1?cell:cell+1,share,kick);
  give(cell<side?cell:cell-side,share,kick);
  give(cell>=side*(f.rows-1)?cell:cell+side,share,kick);
}

// A converging pressure release promotes a column of the actual reservoir.
// The vertical profile is the pressure head at depth, with a slower basal
// shear layer. No age, phase, expiry, target path or separation time is used.
export function applyLiquidImpact(f:TimeEntity,cell:number,amount:number){
  if(!f.liquid||cell<0||cell>=f.cols*f.rows||!amount)return;
  const m=f.grain;
  const threshold=3400+(m.cohesion<<1)+(m.viscosity>>2);
  const strength=Math.min(32768,Math.abs(amount));
  const size=Math.max(1,f.cellSize>>4);
  const col=cell%f.cols,row=div(cell,f.cols);
  const cx=((2*col+1-f.cols)*size)>>1,cz=((2*row+1-f.rows)*size)>>1;
  const head=clamp(f.state[lane(cell)]!>>4,-500,650);
  let n=unpack(f);
  const release=clamp((strength-threshold)>>5,0,510);
  // Simultaneous contacts re-energize the same mobile volume in their
  // support even if no additional boundary packets are available.
  for(let i=0;i<n;i++){
    const dx=X[i]!-cx,dz=Z[i]!-cz,dy=Y[i]!-head;
    const d2=dx*dx+dy*dy+dz*dz;
    const lift=(release*Math.max(0,4096-(d2>>10)))>>13;
    if(lift)write(f,i,X[i]!,Y[i]!,Z[i]!,clamp(U[i]!+((dx*lift)>>12),-480,480),
      Math.min(530,V[i]!+lift),clamp(W[i]!+((dz*lift)>>12),-480,480));
  }
  if(release<40||n===N)return;
  const count=Math.min(N-n,9*clamp(1+(release>>5),1,8));
  const direction=amount<0?-1:1;
  for(let j=0;j<count;j++){
    const layer=div(j,9),i=j%9;
    const x=(i%3)-1,z=div(i,3)-1;
    const r=x*x+z*z;
    const dx=x*383+((layer&1)?31:-31);
    const dz=z*383+((layer&1)?-24:24);
    const y=head+154-layer*375;
    const shear=clamp(1024-22*layer-clamp((layer-3)*195,0,465)-13*r,185,1024);
    const vy=(release*shear)>>10;
    const lateral=div(release*12,512);
    const gx=clamp(col+x*(1+(layer&1)),0,f.cols-1);
    const gz=clamp(row+z*(1+((layer>>1)&1)),0,f.rows-1);
    transfer(f,gz*f.cols+gx,-PACKET_VOLUME,0);
    write(f,n++,cx+dx,y,cz+dz,x*lateral+direction*(vy>>4),vy,z*lateral-(vy>>5));
  }
}

// Symmetric SPH pair kernel, support H=1024 Q12. Density is a compact
// poly6 sum in Q12, its gradient is proportional to w² times separation.
// h² is a power of two, so neither a root nor an approximate reciprocal
// is needed. Every pair adds opposite force and viscous exchange exactly.
function forces(f:TimeEntity,n:number) {
  const m=f.grain;
  let pairs=0;
  for(let i=0;i<n;i++){
    rho[i]=4096;ax[i]=0;ay[i]=0;az[i]=0;
    for(let j=0;j<i;j++){
      const dx=X[i]!-X[j]!,dy=Y[i]!-Y[j]!,dz=Z[i]!-Z[j]!;
      if(Math.abs(dy)>=1024)continue;
      const d2=dx*dx+dy*dy+dz*dz;
      if(d2>=1048576)continue;
      const w=4096-(d2>>8);
      const mass=(((w*w)>>12)*w)>>12;
      rho[i]=rho[i]!+mass;rho[j]=rho[j]!+mass;
      pairA[pairs]=i;pairB[pairs]=j;weight[pairs++]=w;
    }
  }
  const stiffness=clamp(90+(m.stiffness>>5),100,580);
  const viscosity=clamp(60+(m.viscosity>>2),0,370);
  const tension=clamp(m.cohesion>>1,0,510);
  for(let i=0;i<n;i++)pressure[i]=clamp((Math.max(0,rho[i]!-25200)*stiffness)>>15,0,192);
  for(let p=0;p<pairs;p++){
    const i=pairA[p]!,j=pairB[p]!,w=weight[p]!;
    const w2=(w*w)>>12;
    // The short-range pressure core prevents particle collapse. The longer
    // attractive lobe integrates to surface stress on incomplete supports.
    const core=Math.max(0,w-3510);
    const press=((pressure[i]!+pressure[j]!)*w2>>12)+(core>>1);
    const cohesion=(tension*((w*(4096-w))>>12))>>12;
    const k=press-cohesion;
    const mu=(viscosity*w2)>>12;
    const x=shr(k*(X[i]!-X[j]!)-mu*(U[i]!-U[j]!),12);
    const y=shr(k*(Y[i]!-Y[j]!)-mu*(V[i]!-V[j]!),12);
    const z=shr(k*(Z[i]!-Z[j]!)-mu*(W[i]!-W[j]!),12);
    ax[i]=ax[i]!+x;ay[i]=ay[i]!+y;az[i]=az[i]!+z;
    ax[j]=ax[j]!-x;ay[j]=ay[j]!-y;az[j]=az[j]!-z;
  }
}

export function stepLiquid(f:TimeEntity){
  const n=unpack(f);
  if(!n)return;
  forces(f,n);
  const size=Math.max(1,f.cellSize>>4);
  const radius=Math.min(28000,Math.max(180,(Math.min(f.cols,f.rows)*size>>1)-420));
  let active=0;
  const gravity=clamp(div(Math.abs(f.gravity),57600),1,60);
  for(let i=0;i<n;i++){
    let u=clamp(U[i]!+ax[i]!,-410,410),w=clamp(W[i]!+az[i]!,-410,410);
    let v=clamp(V[i]!+ay[i]!-gravity,-660,560);
    let x=X[i]!+u,z=Z[i]!+w,y=Y[i]!+v;
    if(y>=30000){y=30000;v=-Math.abs(v);}
    if(x*x+z*z>radius*radius){
      const d=x*x+z*z;
      const radial=Math.max(0,x*u+z*w);
      u-=mulDiv(3*x,radial,2*d);w-=mulDiv(3*z,radial,2*d);
      x=clamp(X[i]!+u,-radius,radius);z=clamp(Z[i]!+w,-radius,radius);
      if(x*x+z*z>radius*radius){
        const correction=div((x*x+z*z-radius*radius)*4096,x*x+z*z);
        x-=x*correction>>12;z-=z*correction>>12;
      }
    }
    const gx=clamp(div(x*2+f.cols*size,2*size),0,f.cols-1);
    const gz=clamp(div(z*2+f.rows*size,2*size),0,f.rows-1);
    const cell=gz*f.cols+gx;
    const surface=clamp(f.state[lane(cell)]!>>4,-1200,1200);
    if(v<=0&&y<=surface+64){
      // Reflux moves each volume back exactly once. The incoming normal
      // momentum creates a conservative depression and an outgoing wave.
      transfer(f,cell,PACKET_VOLUME,Math.min(202,(-v)>>1));
    }else{
      write(f,active++,x,y,z,u,v,w);
    }
  }
  for(let i=active;i<n;i++)write(f,i,0,0,0,0,0,0);
  return active!==n;
}
