import { S, type TimeEntity } from './entity';
import { clamp, div, normFromSquare, square } from './fixed';
import { PACKET_VOLUME } from './liquid';

const lowWord=(n:number)=>(n<<16)>>16;
const blend=(a:number,b:number,w:number)=>a+div((b-a)*w,4096);

// Radius of a sphere containing the same volume as one packet. The cell
// cross-section and packet height are Q16. Use 22/7 for the circle constant.
function packetRadius(size:number){
  const volume=21n*BigInt(PACKET_VOLUME)*square(size);
  let lo=0,hi=1;
  while(88n*BigInt(hi)*square(hi)<volume)hi*=2;
  while(hi-lo>1){
    const r=div(lo+hi,2);
    if(88n*BigInt(r)*square(r)<volume)lo=r;else hi=r;
  }
  return hi;
}

/** Indexed surface nets over the union of the reservoir and moving packet
 * density. The vertex ABI is world XYZ Q16, normal XYZ and foam Q12, then
 * optical thickness Q16. No render-frame clock participates in reconstruction. */
export class LiquidMesh {
  vertices=new Int32Array(4096*8);
  indices=new Uint32Array(4096*6);
  vertexCount=0;
  indexCount=0;
  revision=0;
  private previous=new Int32Array(0);
  private body?:TimeEntity;
  private field=new Int32Array(0);
  private ids=new Int32Array(0);
  private heights=new Int32Array(0);
  private crests=new Int32Array(0);

  private quad(a:number,b:number,c:number,d:number){
    if(this.indexCount+6>this.indices.length){
      const next=new Uint32Array(this.indices.length*2);
      next.set(this.indices);this.indices=next;
    }
    const t=this.indices,k=this.indexCount;
    t[k]=a;t[k+1]=b;t[k+2]=c;t[k+3]=c;t[k+4]=b;t[k+5]=d;
    this.indexCount+=6;
  }

  update(f:TimeEntity){
    const s=f.state;
    if(this.body===f&&this.previous.every((v,i)=>v===s[i]))return;
    if(this.previous.length!==s.length)this.previous=new Int32Array(s.length);
    this.previous.set(s);this.body=f;this.revision++;
    this.vertexCount=0;this.indexCount=0;
    if(f.destroyed||f.kind!=='fluid')return;
    const centre=f.centre;
    const size=f.cellSize,radius=div(Math.min(f.cols,f.rows)*size,2);
    const r=packetRadius(size);
    const half=clamp(div(radius+4095,4096),4,48);
    const step=Math.max(1,div(radius+half-1,half)),n=2*half+1,plane=n*n;
    if(this.heights.length<plane){
      this.heights=new Int32Array(plane);this.crests=new Int32Array(plane);
    }
    const height=this.heights,foam=this.crests;
    // Integer bilinear interpolation between actual finite-volume centres.
    const axis=(i:number,count:number)=>clamp(div((i-half)*step*4096,size)+(count-1)*2048,0,(count-1)*4096);
    let bottom=0,top=0;
    for(let z=0;z<n;z++){
      const v=axis(z,f.rows),row=Math.min(f.rows-2,v>>12),w=v-row*4096;
      for(let x=0;x<n;x++){
        const u=axis(x,f.cols),col=Math.min(f.cols-2,u>>12),t=u-col*4096;
        const i=S.CELLS+2*(row*f.cols+col),j=i+2*f.cols;
        const h=blend(blend(s[i]!,s[i+2]!,t),blend(s[j]!,s[j+2]!,t),w);
        const a=blend(blend(s[i+1]!,s[i+3]!,t),blend(s[j+1]!,s[j+3]!,t),w);
        const k=z*n+x;
        height[k]=h;foam[k]=Math.min(3584,Math.abs(a)>>2);
        bottom=Math.min(bottom,h);top=Math.max(top,h);
      }
    }
    const support=2*Math.max(step,r);
    for(let i=f.liquidOffset;i<s.length;i+=3){
      if(s[i]||s[i+1]||s[i+2])top=Math.max(top,((s[i]!>>16)<<4)+support);
    }
    const y0=bottom-step,levels=3+div(top-bottom,step);
    const words=levels*plane;
    if(this.field.length<words)this.field=new Int32Array(words+4*plane);
    if(this.ids.length<2*plane)this.ids=new Int32Array(2*plane);
    const field=this.field,ids=this.ids;
    field.fill(0,0,words);
    // The same compact poly6 basis as the particle solver. Superposition
    // merges touching supports, while disjoint volumes can leave the basin.
    const limit=support*support;
    for(let i=f.liquidOffset;i<s.length;i+=3){
      if(!(s[i]||s[i+1]||s[i+2]))continue;
      const px=(lowWord(s[i]!)<<4)+half*step,py=((s[i]!>>16)<<4)-y0;
      const pz=(lowWord(s[i+1]!)<<4)+half*step;
      const lastX=Math.min(n-1,div(px+support,step));
      const lastZ=Math.min(n-1,div(pz+support,step));
      const lastY=Math.min(levels-1,div(py+support,step));
      for(let y=Math.max(0,div(py-support,step));y<=lastY;y++){
        const dy=y*step-py;
        for(let z=Math.max(0,div(pz-support,step));z<=lastZ;z++){
          const dz=z*step-pz;
          for(let x=Math.max(0,div(px-support,step));x<=lastX;x++){
            const dx=x*step-px,d=dx*dx+dy*dy+dz*dz;
            if(d>=limit)continue;
            const weight=4096-div(4096*d,limit);
            const k=y*plane+z*n+x;
            field[k]=field[k]!+(((weight*weight>>12)*weight)>>12);
          }
        }
      }
    }
    // At one radius the kernel is (3/4)^3 = 1728 in Q12.
    for(let y=0;y<levels;y++){
      const yq=y0+y*step;
      for(let k=0;k<plane;k++){
        const i=y*plane+k,density=field[i]!;
        const base=height[k]!-yq;
        field[i]=density?Math.max(base,clamp(density-1728,-4096,4096)*step>>11):base;
      }
    }
    // Each sign-changing lattice edge has four incident cells. Visit cells
    // in Y,Z,X order and emit the quad as its last incident cell is visited.
    const corners=new Int32Array(8);
    for(let y=0;y<levels-1;y++)for(let z=0;z<n-1;z++)for(let x=0;x<n-1;x++){
      const xq=(x-half)*step,zq=(z-half)*step;
      const k=z*n+x,i=y*plane+k;
      const a=field[i]!,b=field[i+1]!,c=field[i+n]!,d=field[i+n+1]!;
      const e=field[i+plane]!,g=field[i+plane+1]!,h=field[i+plane+n]!,j=field[i+plane+n+1]!;
      if((a|b|c|d|e|g|h|j)>=0||(a&b&c&d&e&g&h&j)<0)continue;
      corners[0]=a;corners[1]=b;corners[2]=c;corners[3]=d;
      corners[4]=e;corners[5]=g;corners[6]=h;corners[7]=j;
      let sx=0,sy=0,sz=0,count=0;
      for(let p=0;p<7;p++)for(let axis=1;axis<=4;axis*=2){
        if(p&axis)continue;
        const first=corners[p]!,last=corners[p|axis]!;
        if((first<0)===(last<0))continue;
        const at=div(step*first,first-last);
        sx+=axis===1?at:p&1?step:0;
        sz+=axis===2?at:p&2?step:0;
        sy+=axis===4?at:p&4?step:0;
        count++;
      }
      const px=xq+div(sx,count),py=y0+y*step+div(sy,count),pz=zq+div(sz,count);
      const gx=a+c+e+h-b-d-g-j,gy=a+b+c+d-e-g-h-j,gz=a+b+e+g-c-d-h-j;
      const length=normFromSquare(square(gx)+square(gy)+square(gz));
      const slot=(y&1)*plane+k,prev=(1-(y&1))*plane+k;
      const id=this.vertexCount++,offset=id*8;
      ids[slot]=id;
      if(offset===this.vertices.length){
        const next=new Int32Array(offset*2);next.set(this.vertices);this.vertices=next;
      }
      const v=this.vertices;
      v[offset]=centre.x+px;v[offset+1]=centre.y+py;v[offset+2]=centre.z+pz;
      v[offset+3]=length?div(gx*4096,length):0;
      v[offset+4]=length?div(gy*4096,length):4096;
      v[offset+5]=length?div(gz*4096,length):0;
      const lifted=py-height[k]!>step;
      v[offset+6]=clamp(foam[k]!+((4096-Math.abs(v[offset+4]!))>>1),0,4096);
      v[offset+7]=lifted?2*r:Math.max(step,2*size+py);
      if(xq*xq+zq*zq>radius*radius)continue;
      if(y&&z&&(a<0)!==(b<0))this.quad(id,ids[prev]!,ids[slot-n]!,ids[prev-n]!);
      if(x&&z&&(a<0)!==(e<0))this.quad(id,ids[slot-n]!,ids[slot-1]!,ids[slot-n-1]!);
      if(x&&y&&(a<0)!==(c<0))this.quad(id,ids[slot-1]!,ids[prev]!,ids[prev-1]!);
    }
  }
}
