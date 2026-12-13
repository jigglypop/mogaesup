import { seamAt, quotient as divide } from './seam.ts';

export const Q = 1 << 20;
export const dotQ = (a: number, b: number) => {
  const ah = a >> 10, al = a & 1023, bh = b >> 10, bl = b & 1023;
  return (Math.imul(ah, bh) + ((ah * bl + al * bh + ((al * bl) >> 10) + 512) >> 10)) | 0;
};
function normalized(n: number, d: number) {
  if(!n||d===Q)return n;
  // Around a unit rotor (d near Q), split |n|*Q = |n|*d + |n|*(Q-d).
  // Accept a shifted quotient only when its remainder proves it exact.
  const magnitude=Math.abs(n);
  const residual=magnitude*(Q-d)+(d>>>1);
  if((residual|0)===residual){
    let adjust=residual>>20;
    if(adjust*d>residual)adjust--;
    else if((adjust+1)*d<=residual)adjust++;
    if(adjust*d<=residual&&(adjust+1)*d>residual){
      const value=magnitude+adjust;
      return value===0?0:n<0?-value:value;
    }
  }
  const x = n * Q;
  return divide(x + (x < 0 ? -1 : 1) * (d >>> 1), d);
}
// The rotor is a unit quaternion in signed Q20, integrated by lifting adjacent
// input keys to the same hemisphere. Newton steps stop at the integer root.
function root(n: number) {
  if (n <= 0) return 0;
  // Verify a nearby integer root directly. Both squares are exact in this
  // range. Other magnitudes still use the general integer Newton steps.
  const delta=n-Q*Q;
  if((delta|0)===delta){
    const guess=Q+(delta>>21);
    const candidate=guess*guess>n?guess-1:guess;
    if(candidate*candidate<=n&&(candidate+1)*(candidate+1)>n)return candidate;
  }
  let a = Q * 2;
  for (;;) {
    const sum=a+divide(n,a);
    const b = sum<=0xffffffff?sum>>>1:divide(sum,2);
    if (b >= a) return a;
    a = b;
  }
}
export function normalizeRotor(v:Int32Array,i:number) {
  const a=v[i]!, b=v[i+1]!, c=v[i+2]!, d=v[i+3]!;
  const n=root(a*a+b*b+c*c+d*d);
  if(!n)throw Error('Missing rotation');
  for(let j=0;j<4;j++)v[i+j]=normalized(v[i+j]!,n);
}
export function compose(trs: Int32Array, t: number, out: Int32Array, o: number) {
  const a = trs[t+3]!, b = trs[t+4]!, c = trs[t+5]!, d = trs[t+6]!;
  const n = root(a*a+b*b+c*c+d*d);
  if (!n) throw Error('Missing GRN2 rotation');
  const x = normalized(a,n), y = normalized(b,n), z = normalized(c,n), w = normalized(d,n);
  const xx = 2*dotQ(x,x), xy = 2*dotQ(x,y), xz = 2*dotQ(x,z), yy = 2*dotQ(y,y);
  const yz = 2*dotQ(y,z), zz = 2*dotQ(z,z), wx = 2*dotQ(w,x), wy = 2*dotQ(w,y), wz = 2*dotQ(w,z);
  const sx = trs[t+7]!, sy = trs[t+8]!, sz = trs[t+9]!;
  out[o] = dotQ(Q-yy-zz,sx); out[o+1] = dotQ(xy-wz,sy); out[o+2] = dotQ(xz+wy,sz);
  out[o+3] = dotQ(xy+wz,sx); out[o+4] = dotQ(Q-xx-zz,sy); out[o+5] = dotQ(yz-wx,sz);
  out[o+6] = dotQ(xz-wy,sx); out[o+7] = dotQ(yz+wx,sy); out[o+8] = dotQ(Q-xx-yy,sz);
  out[o+9] = trs[t]!; out[o+10] = trs[t+1]!; out[o+11] = trs[t+2]!;
}

// Fixed affine 3x3 + translation matrices. Inputs and output may share a
// buffer provided their 12-word regions do not overlap.
export function product(a: Int32Array, x: number, b: Int32Array, y: number, dst: Int32Array, o: number) {
  for (let r = 0; r < 3; ++r) {
    const m = x + r * 3;
    const u = a[m]!, v = a[m+1]!, w = a[m+2]!;
    for (let k = 0; k < 3; ++k) dst[o+r*3+k] = dotQ(u,b[y+k]!) + dotQ(v,b[y+k+3]!) + dotQ(w,b[y+k+6]!);
    dst[o+9+r] = dotQ(u,b[y+9]!) + dotQ(v,b[y+10]!) + dotQ(w,b[y+11]!) + a[x+9+r]!;
  }
}

class Cursor {
  constructor(private readonly data: Uint8Array, private i=0, private readonly end=data.length) {}
  get more() { return this.i < this.end; }
  read() {
    let v = 0, unit = 1;
    for (let k=0;k<6 && this.more;++k) {
      const b = this.data[this.i++];
      if (b === undefined) break;
      v += unit * (b & 127);
      if (b < 128) return v;
      unit *= 128;
    }
    throw Error('Bad GRN2 varint');
  }
  signed() {
    const v = this.read();
    if (v <= 0xffffffff) return (v >>> 1) ^ -(v & 1);
    return v & 1 ? -divide(v+1,2) : divide(v,2);
  }
}

// Decoding is synchronous. A single growable workspace serves all models and
// is never exposed to callers. Unplayed clips keep only their packed ranges.
let scratch=new Int32Array(4096);
function reserve(words:number) {
  if(words<=scratch.length)return;
  const larger=new Int32Array(Math.max(words,scratch.length*2));
  larger.set(scratch);
  scratch=larger;
}

export class Curve {
  readonly width:number;
  private readonly flags:number;
  private readonly stride:number;
  private table?:Int32Array;
  private rows=0;
  constructor(private bytes:Uint8Array,private at=0,private readonly size=bytes.length-at) {
    const w=this.width=bytes[at]!;
    this.flags=bytes[at+1]!;
    if(!w || size<3+w || at<0 || at+size>bytes.length || this.flags>2)throw Error('Invalid GRN2 curve');
    this.stride=1+(this.flags===2?5:3)*w;
  }

  rebase(from:Uint8Array,to:Uint8Array,begin:number) {
    if(this.bytes!==from)return;
    this.bytes=to;
    this.at-=begin;
  }

  private unpack() {
    const c=new Cursor(this.bytes,this.at+2,this.at+this.size);
    const w=this.width, stride=this.stride;
    reserve(stride);
    scratch[0]=c.read();
    for(let j=0;j<w;j++)scratch[1+j]=c.signed();
    let i=0;
    // Each row stores [time, start, quotient, residual, optional tangents].
    while(c.more) {
      const h=c.read();
      if(!h || h >= 1<<25)throw Error('Bad seam extent');
      const mask=w<=30?c.read():-1;
      const next=i+stride;
      reserve(next+stride);
      scratch[next]=scratch[i]!+h;
      for(let j=0;j<w;++j) {
        const nz=w>30 || !!(mask & (1<<j));
        const q=nz?c.signed():0, r=nz?c.read():0;
        if(r>=h)throw Error('Invalid seam phase');
        const v=i+1+j;
        scratch[v+w]=q;
        scratch[v+w*2]=r;
        scratch[v+stride]=scratch[v]!+h*q+r;
      }
      if(this.flags===2)for(let j=0;j<w*2;++j)scratch[i+1+w*3+j]=c.signed();
      i=next;
    }
    // The final key has no outgoing derivative.
    this.rows=1+divide(i,stride);
    return scratch.slice(0,i+1+w);
  }

  write(time:number,out:Int32Array,address:number) {
    const v=this.table??=this.unpack(), stride=this.stride;
    const rows=this.rows;
    let i=0,end=rows;
    while(i+1<end) {
      const mid=(i+end)>>>1;
      if(v[mid*stride]!<=time)i=mid;
      else end=mid;
    }
    const row=i*stride, t0=v[row]!, k=time-t0;
    const h=i+1<rows?v[row+stride]!-t0:0;
    const w=this.width,cubic=this.flags===2;
    const t=cubic&&h&&k>0?divide(k*Q,h):0;
    const t2=dotQ(t,t),t3=dotQ(t,t2);
    for(let j=0;j<w;++j) {
      const offset=row+1+j;
      let p=v[offset]!;
      if(h&&k>0&&this.flags!==1) {
        if(cubic) {
          const d=v[offset+stride]!-p, tangent=row+1+w*3+2*j;
          p+=dotQ(3*t2-2*t3,d)+dotQ(t3-2*t2+t,v[tangent]!)+dotQ(t3-t2,v[tangent+1]!);
        } else p+=seamAt(v[offset+w]!,v[offset+2*w]!,h,k);
      }
      out[address+j]=p;
    }
  }
}
export function decodeTriangles(src: Uint8Array, count: number, limit: number) {
  const c = new Cursor(src);
  const result = new Uint32Array(count);
  let old = 0;
  for (let i = 0; i < count; ++i) {
    if (i % 96 === 0) old = 0;
    old += c.signed();
    if (old < 0 || old >= limit) throw Error('Invalid GRN2 triangle index');
    result[i] = old;
  }
  return result;
}
