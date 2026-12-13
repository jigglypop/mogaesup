// Integer optical transport. Inputs and outputs are linear Q12. The transfer table
// contains display code values at 1/128 intervals, interpolated in 5 low bits.
export const transferWGSL=/* wgsl */ `
const displayCodes=array<i32,129>(0,347,539,679,794,894,982,1062,1136,1204,1268,1329,1386,1441,1493,1543,1592,1638,1683,1726,1769,1810,1849,1888,1926,1963,1999,2034,2069,2102,2136,2168,2200,2231,2262,2292,2322,2351,2380,2408,2436,2464,2491,2518,2544,2570,2596,2621,2646,2671,2696,2720,2744,2767,2791,2814,2837,2859,2882,2904,2926,2948,2969,2991,3012,3033,3054,3074,3095,3115,3135,3155,3175,3194,3214,3233,3252,3271,3290,3309,3327,3346,3364,3382,3400,3418,3436,3454,3471,3489,3506,3523,3540,3557,3574,3591,3608,3624,3641,3657,3674,3690,3706,3722,3738,3754,3769,3785,3801,3816,3832,3847,3862,3877,3892,3907,3922,3937,3952,3967,3981,3996,4010,4025,4039,4054,4068,4082,4096);
fn transfer(v:i32)->i32 {
  let x=clamp(v,0,4095);
  if(x<14){return (x*1292+50)/100;}
  if(x<32){return 170+((x-13)*176+9)/19;}
  let q=x>>5u;
  let r=x&31;
  return (displayCodes[q]*(32-r)+displayCodes[q+1]*r+16)>>5u;
}
fn displayColor(rgb:vec3i,alpha:i32)->vec4i {
  let c=(min(rgb,vec3i(65535))*4096)/max(1,alpha);
  return vec4i(vec3i(transfer(c.r),transfer(c.g),transfer(c.b))*alpha/4096,alpha);
}
`;
export const opticsWGSL=/* wgsl */ `
fn gain(a:i32,b:i32)->i32{return (a*b+2048)>>12u;}
fn scaleLight(c:vec3i,k:i32)->vec3i{return (c*k+vec3i(2048))>>vec3u(12u);}
fn mixLight(a:vec3i,b:vec3i,k:i32)->vec3i{return a+scaleLight(b-a,k);}
fn absorbQ(m:MaterialGrain)->vec3i{
  let s=m.response.w;
  return vec3i(i32((s>>16u)&255u),i32((s>>8u)&255u),i32(s&255u));
}
fn reflectance(m:MaterialGrain)->i32 {
  let eta=i32(m.response.z&65535u);
  let r=((eta-4096)*4096)/(eta+4096);
  return gain(r,r);
}
fn normQ(a:vec3i)->vec3i{
  let m=max(1,max(abs(a.x),max(abs(a.y),abs(a.z))));
  let v=(a*2048)/m;
  let len2=dot(v,v)>>10u;
  var k=2048;
  for(var j=0;j<4;j++){
    k=gain(k,12288-gain(gain(k,k),len2))>>1u;
  }
  return scaleLight(v,k*2);
}
// Screen derivatives supplied by the rasterizer are bounded to 14 signed bits.
// The largest pre-shift cross product is below 2^29.
fn crossQ(a:vec3i,b:vec3i)->vec3i {
  return (a.yzx*b.zxy-a.zxy*b.yzx)>>vec3u(12u);
}
fn mappedNormal(n:vec3i, dx:vec3i, dy:vec3i, du:vec2i, dv:vec2i,
                rgb:vec3i, amount:vec2i)->vec3i {
  let a = crossQ(n,dy);
  let b = crossQ(dx,n);
  let t = (a*du.x + b*dv.x)>>vec3u(12u);
  let v = (a*du.y + b*dv.y)>>vec3u(12u);
  let peak = max(abs(t),abs(v));
  let divisor = max(1,max(peak.x,max(peak.y,peak.z)));
  let xy = (rgb.xy*amount)>>vec2u(12u);
  let tangent = ((t*4096)/divisor)*xy.x + ((v*4096)/divisor)*xy.y;
  return normQ((n*rgb.z + tangent)>>vec3u(12u));
}
fn crownWind(pos:vec2i, tick:i32, height:i32, flex:i32)->vec2i {
  let phase = dot(pos,vec2i(218,147))/1024;
  let reach = gain(max(0,height),flex);
  let wave = vec2i(tick*5,tick*4+256) + vec2i(phase);
  return (vec2i(256) - abs((wave & vec2i(1023)) - vec2i(512)))*reach/256;
}
fn illuminate(pigment:vec3i,nrm:vec3i,eye:vec3i,shadow:i32,roughIn:i32,metalIn:i32,id:u32)->vec3i{
  let m=grain[id];
  let sky=vec3i(3436,3740,4096);
  let soil=vec3i(1963,1799,1622);
  let sun=vec3i(-570,2464,-3221);
  let n=normQ(nrm);
  let ambient=scaleLight(mixLight(soil,sky,(n.y+4096)>>1u),6144);
  let signedLight=dot(n,sun)>>12u;
  let ndl=max(0,signedLight);
  let light=scaleLight(vec3i(8602,7638,6153),gain(ndl,shadow));
  let scatter=i32(m.response.w>>24u);
  let back=gain(max(0,-signedLight),scatter<<2u);
  let view=normQ(eye);
  let halfDir=normQ(view+sun);
  let nh=clamp(dot(n,halfDir)>>12u,0,4096);
  let nv=clamp(dot(n,view)>>12u,1,4096);
  let vh=clamp(dot(view,halfDir)>>12u,0,4096);
  let rough=clamp((roughIn*3+i32((m.response.z>>16u)&255u)*16)>>2u,215,4096);
  let metal=clamp(metalIn+i32(m.response.z>>24u)*16,0,4096);
  let alpha=gain(rough,rough);
  let alpha2=max(1,gain(alpha,alpha));
  let d=max(4,4096-gain(gain(nh,nh),4096-alpha2));
  let dist=min(32768,(alpha2*4096)/max(1,gain(d,d)));
  let rem=4096-vh;
  let r2=gain(rem,rem);
  let f0=mixLight(vec3i(reflectance(m)),pigment,metal);
  let fres=mixLight(f0,vec3i(4096),gain(gain(r2,r2),rem));
  let k=gain(rough+4096,rough+4096)>>3u;
  let div=max(128,gain(nlSafe(ndl,k),nlSafe(nv,k)));
  let spec=scaleLight(fres,min(32768,(dist*1024)/div));
  let diffuse=scaleLight(pigment,4096-metal);
  let lit=((ambient+light+vec3i(back))*diffuse+light*spec)>>vec3u(12u);
  return scaleLight(lit,1304);
}
fn nlSafe(n:i32,k:i32)->i32{return n+gain(k,4096-n);}
fn softMote(kind:i32,xy:vec2i)->i32{
  if(kind==5){return select(0,4096,abs(xy.x)*13+abs(xy.y)*10<36864);}
  if(kind==7){
    let width=clamp(2850-xy.y*3/5,184,3220);
    return gain(clamp((width-abs(xy.x))*8192/width,0,4096),clamp((4096-abs(xy.y))*2,0,4096));
  }
  let t=max(0,4096-(dot(xy,xy)>>12u));
  return gain(gain(t,t),t);
}
`;
export const environmentWGSL=/* wgsl */ `
// The shore inventory carries depth in Q10 from the same shoreline used by the ray tracer.
fn layerOptics(mat:u32,p:vec3i,shade:i32)->vec4i{
  var color=vec3i(0);
  var alpha=0;
  if(mat==24u){
    let sea=sampleField(p.xz,0);
    let m=grain[1];
    let depth=clamp(sea.w,0,12288);
    let extinction=absorbQ(m);
    let trans=vec3i(1048576)/(vec3i(256)+((extinction*depth)>>vec3u(10u)));
    let surf=clamp(2048+sea.x*3+sea.y*8,0,4096);
    let amount=i32(m.response.w>>24u);
    let haze=vec3i(85,1220,1450)*trans/4096;
    let rough=i32((m.response.z>>16u)&255u);
    let glint=gain(reflectance(m),surf)*(255-rough)/128;
    let damp=i32(m.response.x&65535u);
    color=haze+vec3i(45,286,460)+vec3i(glint+amount);
    alpha=clamp(120+amount+abs(sea.y)*3+(damp>>4u),0,2500);
  }else if(mat==30u) {
    let grass=sampleField(p.xz,2);
    let m=grain[4];
    let through=i32(m.response.w>>24u);
    color=(vec3i(255)-absorbQ(m))*6;
    alpha=clamp(through/2+(abs(grass.x)>>4u),0,448);
  }else if(mat==26u && p.y < -12 && p.y > -345) {
    let bed=sampleField(p.xz,1);
    let m=grain[bed.z];
    let wet=bed.z==3;
    let hold=i32(m.mechanical.w>>16u);
    let crest=clamp((bed.x-8192)>>1u,-250,650);
    color=select(vec3i(2621,1820,1150),vec3i(924,626,433),wet)+vec3i(crest);
    alpha=clamp(55+(hold>>4u)+(abs(bed.y)>>1u),0,900);
  }
  return vec4i(scaleLight(color,alpha),shade+gain(4096-shade,alpha));
}
fn pondLight(p:vec3i,shade:vec4i)->vec4i{
  let dist=(p.xz*64-vec2i(waves[1],waves[2]))>>vec2u(3u);
  let radius=waves[3]>>3u;
  if(waves[0]==0 || abs(p.y)>666 || any(abs(dist)>vec2i(radius)) || dot(dist,dist)>=radius*radius) {
    return vec4i(-1);
  }
  let coord=clamp((dist+vec2i(radius))*17/(2*radius),vec2i(0),vec2i(16));
  let i=4+coord.y*17+coord.x;
  let h=waves[i];
  let slope=waves[i+select(0,1,coord.x<16)]-waves[i-select(0,1,coord.x>0)];
  let strength=clamp((abs(h)*3+abs(slope)*2)>>4u,0,3482);
  let crest=select(vec3i(49,778,1188),vec3i(2417,3932,3768),h+slope>0);
  return vec4i(mixLight(shade.xyz,crest,strength),shade.w+gain(4096-shade.w,strength));
}
`;
