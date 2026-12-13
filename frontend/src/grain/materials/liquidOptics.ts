// The camera and tracer are Q10 positions / Q14 basis vectors. The mesh
// supplies Q16 positions and path thickness, Q12 normals and crest coverage.
export const liquidViewWGSL=/* wgsl */ `
struct Reservoir {
  eyeToken:vec4i, sunRadius:vec4i, rightWidth:vec4i,
  upHeight:vec4i, forwardTan:vec4i, originMaterial:vec4i,
};
@group(0) @binding(11) var<uniform> water:Reservoir;

// Clear only the ray tracer's lake plane below the continuous surface.
// A narrow overlap with the bank prevents a gap around the edge of the mesh.
fn insideReservoir(mat:u32,p:vec3i)->bool {
  if(mat!=24u || water.eyeToken.w==0){return false;}
  let d=p.xz-(water.originMaterial.xz>>vec2u(6u));
  let r=water.sunRadius.w;
  if(any(abs(d)>vec2i(r))){return false;}
  return dot(d,d)<r*r;
}
`;

export const liquidOpticsWGSL=/* wgsl */ `
struct OpaqueHit { xyzDepth:vec4i, surface:vec4u };
@group(0) @binding(1) var<storage,read> opaque:array<OpaqueHit>;
@group(0) @binding(2) var<storage,read> sceneRgb:array<u32>;

fn saturateQ(v:i32)->i32{return clamp(v,0,4096);}
fn squareQ(v:i32)->i32{return gain(v,v);}
fn extent()->vec2i{return vec2i(water.rightWidth.w,water.upHeight.w);}
fn pixelIndex(p:vec2i)->i32{return p.y*water.rightWidth.w+p.x;}
fn materialAt(p:vec2i)->u32{return (opaque[pixelIndex(p)].surface.y>>16u)&32767u;}

// Integer inverse transfer for the SDK's RGB10 display buffer.
fn radiance(p:vec2i)->vec3i {
  let rgb=sceneRgb[pixelIndex(p)];
  let v=vec3i(vec3u(rgb,rgb>>10u,rgb>>20u)&vec3u(1023u))*4;
  let t=(v*v+vec3i(2048))>>vec3u(12u);
  return (t*(vec3i(2794)+((v*1250)>>vec3u(12u)))+v*51+vec3i(2048))>>vec3u(12u);
}
fn inFrame(q:vec2i)->bool {
  return all(q>=vec2i(0)) && all(q<(extent()-vec2i(1))*16);
}
fn forwardDistance(v:vec3i)->i32 {
  return dot(v>>vec3u(2u),water.forwardTan.xyz)>>12u;
}

// Project a ray starting at an already-projected pixel. The perspective
// correction uses both the new depth and the pixel's offset from the centre.
struct ScreenRay { origin:vec2i, velocity:vec2i, depth:i32, dz:i32 };
fn rayFrom(p:vec2i,z:i32,dir:vec3i)->ScreenRay {
  let f=dot(dir,water.forwardTan.xyz)>>14u;
  let r=dot(dir,water.rightWidth.xyz)>>14u;
  let u=dot(dir,water.upHeight.xyz)>>14u;
  let focal=water.upHeight.w*8192/water.forwardTan.w;
  let dp=vec2i(r,-u)*focal-(((p*2+vec2i(1)-extent())*f)>>vec2u(1u));
  return ScreenRay(p*16,dp>>vec2u(10u),z,f);
}
fn atDistance(ray:ScreenRay,d:i32)->vec2i {
  let z=max(1,ray.depth+gain(d,ray.dz));
  let k=min(8192,(d<<12u)/z);
  return ray.origin+((ray.velocity*k+vec2i(512))>>vec2u(10u));
}

// Snell's law. The radicand has 24 fractional bits; determine the 13-bit
// cosine by setting one bit at a time. No angular approximations or tables.
fn transmittedCos(nv:i32,eta:i32)->i32 {
  let targetQ24=16777216-squareQ(eta)*(4096-squareQ(nv));
  if(targetQ24<0){return -1;}
  var c=0;
  for(var b=4096;b!=0;b=b>>1u){
    let next=c|b;
    if(next*next<=targetQ24){c=next;}
  }
  return c;
}

// Beer-Lambert, calibrated to the aquarium's RGB extinction per metre in Q16.
// Evaluate exp(-x/8) by a seventh-degree nested series in Q15 and square
// three times. The path cap and byte absorption bound x/8 below 7/16.
fn transmission(m:MaterialGrain,travel:i32)->vec3i {
  let sigma=(absorbQ(m)*vec3i(47841,15401,9175)+vec3i(93,42,20))/vec3i(187,84,40);
  let optical=(sigma*travel+vec3i(512))>>vec3u(10u);
  let q=(optical+vec3i(8))>>vec3u(4u);
  var t=vec3i(32768);
  for(var k=7;k>0;k--){
    t=vec3i(32768)-(((q*t+vec3i(16384))>>vec3u(15u))/vec3i(k));
  }
  for(var j=0;j<3;j++){t=(t*t+vec3i(16384))>>vec3u(15u);}
  return (t+vec3i(4))>>vec3u(3u);
}
fn refraction(ray:ScreenRay,travel:i32,world:vec3i,bed:vec3i)->vec3i {
  let q=atDistance(ray,travel);
  if(inFrame(q)){
    let px=(q+vec2i(8))>>vec2u(4u);
    let hit=opaque[pixelIndex(px)];
    let mat=materialAt(px);
    // The traced water plane obscures the lake floor. Never relight that
    // pre-shaded plane, a sky sample or an above-water silhouette.
    if(mat!=24u && mat!=255u && hit.xyzDepth.y<world.y-4){
      let dz=forwardDistance(hit.xyzDepth.xyz-world);
      if(dz>=-16 && abs(dz-gain(ray.dz,travel))<travel+64){return radiance(px);}
    }
  }
  return bed;
}

const traceSpan=array<i32,8>(126,290,550,960,1710,2950,5080,8750);
fn reflection(ray:ScreenRay,r:vec3i,world:vec3i)->vec3i {
  let zenith=saturateQ(r.y);
  let sky=mixLight(vec3i(3350,3800,4080),vec3i(620,1940,3490),zenith);
  let ambient=mixLight(vec3i(52,593,797),sky,saturateQ((r.y+460)*5));
  var prev=0;
  for(var i=0;i<8;i++){
    let distance=traceSpan[i];
    let q=atDistance(ray,distance);
    if(!inFrame(q)){break;}
    let px=(q+vec2i(8))>>vec2u(4u);
    let mat=materialAt(px);
    if(mat!=24u && mat!=255u){
      let hit=opaque[pixelIndex(px)].xyzDepth.xyz;
      let err=gain(ray.dz,distance)-forwardDistance(hit-world);
      let span=distance-prev;
      let feather=span+100;
      // Reject self-intersections, objects behind the ray and late hits
      // from foreground silhouettes. Feather the finite screen-space trace.
      if(abs(err)<feather && dot(hit-world,r)>0){
        let confidence=(feather-abs(err))*4096/feather;
        return mixLight(ambient,radiance(px),confidence);
      }
    }
    prev=distance;
  }
  return ambient;
}

fn visibility(shadowAt:vec3i)->i32 {
  let q=shadowAt.xy-vec2i(8);
  let uv=q>>vec2u(4u);
  let size=lightExtent();
  if(any(uv<vec2i(0)) || any(uv+vec2i(1)>=size)){return 4096;}
  let f=(q&vec2i(15))<<vec2u(8u);
  let z=shadowAt.z-252;
  let a=select(0,4096,z<=sunDepth(uv));
  let b=select(0,4096,z<=sunDepth(uv+vec2i(1,0)));
  let c=select(0,4096,z<=sunDepth(uv+vec2i(0,1)));
  let d=select(0,4096,z<=sunDepth(uv+vec2i(1,1)));
  let top=a+gain(b-a,f.x);
  return top+gain(c+gain(d-c,f.x)-top,f.y);
}

fn waterLight(point:vec3i,normal:vec3i,foam:i32,thickness:i32,pixel:vec2i,shadowAt:vec3i)->vec4i {
  let world=point>>vec3u(6u);
  let toEye=water.eyeToken.xyz-world;
  let v=normQ(toEye);
  let depth=max(1,forwardDistance(-toEye));
  let facing=select(normal,-normal,dot(normal,v)<0);
  let n=normQ(facing);
  let nv=saturateQ(dot(n,v)>>12u);
  let m=grain[water.originMaterial.w];
  let rough=i32((m.response.z>>16u)&255u);
  let scatter=i32(m.response.w>>24u);
  let underwater=water.eyeToken.y<(water.originMaterial.y>>6u);
  let ior=clamp(i32(m.response.z&65535u),4096,8192);
  let eta=select(16777216/ior,ior,underwater);
  let cosT=transmittedCos(nv,eta);
  let dirT=scaleLight(n,gain(nv,eta)-max(0,cosT))-scaleLight(v,eta);
  let dirR=scaleLight(n,2*nv)-v;
  let lit=visibility(shadowAt);
  // Thickness follows the solver column. Its optical depth tends to zero
  // at the bank. Detached liquid retains the packet's own diameter.
  let delta=world.xz-(water.originMaterial.xz>>vec2u(6u));
  let r2=water.sunRadius.w*water.sunRadius.w;
  let taper=saturateQ((max(0,r2-dot(delta,delta))*128)/max(1,r2>>5u));
  let rise=world.y-(water.originMaterial.y>>6u);
  let detached=rise>136 && (thickness>>6u)<200;
  // Thousand Eye records the two rays independently before rasterization.
  // Both radiances are linear Q12 and column depth is in Q10 metres.
  let paths=waterPathAt(pixelIndex(pixel));
  let bedDepth=i32(paths.w&65535u);
  let traced=(paths.w>>24u)==53u && bedDepth<59392 && materialAt(pixel)==24u && !detached;
  let bottom=vec3i(vec3u(paths.x&65535u,paths.x>>16u,paths.y&65535u));
  let bounce=vec3i(vec3u(paths.y>>16u,paths.z&65535u,paths.z>>16u));
  var mirror=bounce;
  if(!traced || all(mirror==vec3i(0))){mirror=reflection(rayFrom(pixel,depth,dirR),dirR,world);}
  let estimated=gain(thickness>>6u,select(4096-squareQ(4096-taper),4096,detached));
  let column=clamp(select(estimated,bedDepth+rise,traced),0,1536);
  let path=clamp((column<<12u)/max(850,select(-dirT.y,cosT,detached || underwater)),0,3584);
  let foot=world.xz+((dirT.xz*path+vec2i(2048))>>vec2u(12u));
  let weight=gain(gain(saturateQ((column-32)*14),lit),1720);
  let irradiance=mixLight(vec3i(4096),photonAt(foot),weight);
  let sun=water.sunRadius.xyz>>vec3u(2u);
  var substrate=bottom;
  if(!traced){
    substrate=refraction(rayFrom(pixel,depth,dirT),path,world,vec3i(2089,1761,1167));
  }
  let incoming=transmission(m,min(3584,(column<<12u)/max(1024,sun.y)));
  let illumination=mixLight(vec3i(492),incoming,lit);
  let direct=(substrate*illumination+vec3i(2048))>>vec3u(12u);
  let below=(direct*irradiance+vec3i(2048))>>vec3u(12u);
  let nl=saturateQ(dot(n,sun)>>12u);
  let rs=saturateQ(dot(dirR,sun)>>12u);
  let broad=squareQ(squareQ(squareQ(rs)));
  let spot=squareQ(squareQ(squareQ(broad)));
  let spark=squareQ(squareQ(spot));
  let highlight=gain(lit,gain(spot,980)+gain(spark,8150-(rough<<4u)));
  let rim=4096-select(nv,max(0,cosT),underwater);
  let rim5=gain(squareQ(squareQ(rim)),rim);
  let f0=reflectance(m);
  let fresnel=select(f0+gain(4096-f0,rim5),4096,cosT<0);
  let diffuse=gain(nl,lit);
  let waterTint=scaleLight(vec3i(45,807,696),2800+(scatter<<3u)+(diffuse>>1u));
  let trans=transmission(m,path);
  let through=waterTint+(((below-waterTint)*trans)>>vec3u(12u));
  let reflected=mixLight(through,mirror,fresnel);
  let crest=saturateQ(foam+gain(foam,rim));
  let white=scaleLight(vec3i(4096,3940,3520),2300+gain(1880,lit));
  let body=mixLight(reflected,white,crest);
  let glint=scaleLight(vec3i(4096,3980,3530),highlight);
  let color=clamp(body+glint,vec3i(0),vec3i(8192));
  // Fade into the native shallow-water pass at both the measured bed and
  // the solver boundary, leaving its wet-bank meniscus visible. The
  // cubic has zero slope at both ends. Airborne drops keep full coverage.
  let edge=saturateQ(min(column*32,taper*4));
  let cover=select(gain(squareQ(edge),12288-2*edge),4096,detached);
  let alpha=gain(cover,saturateQ(1940+min(1080,path)+fresnel+crest+highlight));
  return vec4i(scaleLight(color,alpha),alpha);
}
`;
