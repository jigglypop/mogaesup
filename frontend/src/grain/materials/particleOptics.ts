// Particle geometry, emission and coverage use integer units. Only the final
// clip transform, varying transport and framebuffer store belong to the raster API.
export const particleOpticsWGSL=/* wgsl */ `
struct ParticleRow { posKind:vec4i, channel:vec4i };
struct ParticleLens {
  rightTick:vec4i, upWind:vec4i, forwardCount:vec4i, eyeHeight:vec4i,
};
struct Glyph { point:vec3i, uv:vec2i, style:vec4i };
@group(0) @binding(1) var<uniform> lens:ParticleLens;
@group(0) @binding(2) var<storage,read> rows:array<ParticleRow>;

fn hashParticle(index:u32)->u32 {
  var x=index+0x9e3779b9u;
  x=(x^(x>>16u))*0x7feb352du;
  x=(x^(x>>15u))*0x846ca68bu;
  return x^(x>>16u);
}
fn unit(x:i32)->i32 {return clamp(x,0,4096);}
fn times(a:i32,b:i32)->i32 {return (a*b+2048)>>12u;}
fn paint(a:vec3i,k:i32)->vec3i {return (a*k+vec3i(2048))>>vec3u(12u);}
fn tint(a:vec3i,b:vec3i,k:i32)->vec3i {return a+paint(b-a,unit(k));}
fn sq(x:i32)->i32 {return times(x,x);}
fn radius2(p:vec2i)->i32 {return dot(p,p)>>12u;}
fn pigment(word:u32)->vec3i {
  let rgb=vec3i(i32(word>>16u),i32(word>>8u),i32(word))&vec3i(255);
  return (rgb*rgb+vec3i(8))>>vec3u(4u);
}
fn coverage(rgb:vec3i,k:i32)->vec4i {
  let a=unit(k);
  return vec4i(paint(clamp(rgb,vec3i(0),vec3i(8192)),a),a);
}
fn phaseWave(t:i32)->i32 {
  let k=abs((t&8191)-4096);
  return times(4096-k,4096+k)-2048;
}
// One turn spans 65536. Interpolation across adjacent compass entries keeps
// the outline tangent continuous to within one angular bin as a leaf turns.
const meridian=array<i32,17>(4096,4076,4017,3920,3784,3612,3406,3166,2896,2598,2276,1931,1567,1189,799,401,0);
fn compassStep(index:i32)->i32 {
  let k=index&63;
  let j=k&15;
  let amplitude=select(meridian[j],meridian[16-j],(k&16)!=0);
  return select(amplitude,-amplitude,k>=16 && k<48);
}
fn heading(angle:i32)->i32 {
  let i=angle>>10u;
  let f=angle&1023;
  let a=compassStep(i);
  return a+(((compassStep(i+1)-a)*f+512)>>10u);
}

// An independent sequence per flake. Addresses are relative to the end of
// the dense live range, so changing the number of sparks never moves snow.
fn flake(index:u32)->ParticleRow {
  let a=hashParticle(index);
  let b=hashParticle(a);
  let tick=u32(lens.rightTick.w)%786432u;
  let rate=761u+(a&1023u);
  let fall=i32((tick*rate+(b%786432u))%786432u);
  let gust=phaseWave(i32(tick*21u+(a>>12u)));
  let drift=(((fall>>5u)*clamp(lens.upWind.w,-8192,8192))>>9u);
  let x=(i32((a>>12u)&65535u)-32768)*40+drift+gust*3;
  let z=(i32((b>>12u)&65535u)-32768)*40+gust;
  let y=786432-fall;
  return ParticleRow(vec4i(x,y,z,10),vec4i(fall>>4u,49152,15,lens.upWind.w*2+gust));
}

fn glyphAt(vertex:u32,index:u32,opaque:bool)->Glyph {
  let count=u32(lens.forwardCount.w);
  var row:ParticleRow;
  if(index<count){row=rows[index];}else{row=flake(index-count);}
  let kind=row.posKind.w;
  let solid=kind==2 || kind==7 || kind==8 || kind==9;
  let age=row.channel.x;
  let life=max(1,row.channel.y);
  if(opaque!=solid || age<0 || age>=life){return Glyph(vec3i(0),vec2i(0),vec4i(0));}
  let material=clamp(row.channel.z,0,63);
  // Dense rows move when older neighbours expire. Derive variation from the
  // event's initial heading and lifetime so a row move cannot change the image.
  var tag=life;
  switch kind {
    case 1,2: {tag=row.channel.w-age*293;}
    case 4,5: {tag=row.channel.w-age*5;}
    case 6: {tag=row.channel.w-age*91;}
    case 10: {tag=i32(index-count);}
    default: {}
  }
  let seed=i32(hashParticle(u32(tag&65535))&65535u);
  let phase=unit(age*4096/life);
  let remain=4096-phase;
  let amplitude=seed&255;
  let wave=phaseWave(age*71+seed);
  var angle=row.channel.w;
  // Projection footprint in Q12 metres per physical pixel.
  let ray=(row.posKind.xyz>>vec3u(10u))-(lens.eyeHeight.xyz>>vec3u(4u));
  let depth=max(0,dot(ray,lens.forwardCount.xyz)>>10u);
  let pixel=clamp(((depth*3850)>>11u)/max(1,lens.eyeHeight.w),12,328);
  var r=vec2i(0);
  switch kind {
    case 1: {
      let w=max(pixel,times(132+(amplitude>>1u),3072+(remain>>2u)));
      r=vec2i(w,w+times(w,remain));
      angle=(heading(angle)>>1u)+wave;
    }
    case 2: {r=vec2i(max(pixel,105+(amplitude>>1u)),max(pixel,86+(amplitude>>1u)));}
    case 3: {
      let core=times(6554,4096-sq(remain));
      r=vec2i(510+core);
      angle=age*67;
    }
    case 4: {r=vec2i(900+amplitude,1550+amplitude*5+times(1100,phase));}
    case 5: {
      let ember=material==13;
      let w=select(515+amplitude+(wave>>4u),98+(amplitude>>2u),ember);
      let scale=1740+times(2356,remain);
      r=vec2i(max(pixel,times(w,scale)),times(2*w+300,scale));
      angle=select((heading(angle)>>1u)+wave,angle,ember);
    }
    case 6: {
      let radius=430+amplitude+times(2360,phase);
      r=vec2i(radius,radius+(radius>>3u));
    }
    case 7: {r=vec2i(272+(amplitude>>1u)+(wave>>4u),545+amplitude);angle+=wave;}
    case 8: {r=vec2i(169+(amplitude>>2u),429+amplitude*2);angle+=wave;}
    case 9: {r=vec2i(655); angle=0;}
    default: {
      let w=max(pixel,81+(amplitude>>1u));
      r=vec2i(w,w+((abs(lens.upWind.w)*w)>>13u));
    }
  }
  let signs=array<vec2i,6>(vec2i(-1,-1),vec2i(1,-1),vec2i(-1,1),vec2i(-1,1),vec2i(1,-1),vec2i(1,1));
  let corner=signs[vertex];
  let uv=corner*4096;
  let c=heading(angle);
  let s=heading(angle-16384);
  let xy=r*corner;
  let local=(vec2i(c*xy.x-s*xy.y,s*xy.x+c*xy.y)+vec2i(2048))>>vec2u(12u);
  let delta=(lens.rightTick.xyz*local.x+lens.upWind.xyz*local.y+vec3i(512))>>vec3u(10u);
  return Glyph(row.posKind.xyz+delta,uv,vec4i(kind,phase,material,seed));
}

fn boltKnot(seed:i32,k:i32)->i32 {
  return i32(hashParticle(u32(seed+k*19391))&4095u)-2048;
}
fn electric(p:vec2i,seed:i32)->i32 {
  let n=(p.y+4096)>>10u;
  let m=p.y&1023;
  let h=seed;
  let ridge=(boltKnot(h,n)*(1024-m)+boltKnot(h,n+1)*m)>>10u;
  let x=p.x-ridge;
  let fork=abs(x+(p.y+1100)*2);
  let line=min(abs(x),select(8192,fork+120,p.y > -1100 && p.y<800));
  let filament=unit(4700-line*9);
  let glow=times(sq(unit(4096-line*2)),1830);
  return times(unit(filament+glow),unit((4096-abs(p.y))*5));
}

fn particleShade(p:vec2i,style:vec4i)->vec4i {
  let kind=style.x;
  let phase=style.y;
  let remain=4096-phase;
  let seed=style.w;
  let entry=grain[style.z].response.w;
  let rgb=pigment(entry);
  let scatter=i32(entry>>24u)*16;
  let light=paint(rgb,3072+scatter);
  let white=vec3i(4096);
  let edge=radius2(p);
  let fade=unit(remain*5);
  let wave=phaseWave(phase*3+seed);
  switch kind {
    case 1: {
      let d=sq(times(p.x,4096+(p.y>>2u)))+sq(p.y);
      let rim=unit((d-1050)*2);
      let shine=sq(unit(4096-radius2(p-vec2i(-1220,790))*4));
      let ocean=tint(vec3i(110,1900,2620),white-rgb,scatter);
      let color=tint(ocean,white,(rim>>1u)+shine);
      return coverage(color,times(times(unit((4096-d)*3),fade),1810+(rim>>2u)+(shine>>1u)));
    }
    case 2: {
      let facet=abs(p.x)+abs(p.y);
      let inside=facet<4872+(seed&1023) && max(abs(p.x),abs(p.y))<3640;
      let gloss=select(1030,0,p.y*2<p.x);
      let albedo=tint(vec3i(3120,1730,690),white-rgb,scatter);
      return coverage(paint(albedo,2130+gloss+(seed&2047)),select(0,4096,inside));
    }
    case 3: {
      let pulse=phaseWave(p.x*3+p.y+phase*4)+phaseWave(p.y*4-p.x*2-phase*3);
      let ring=unit(4096-abs(edge-2580-(pulse>>3u))*5);
      let fire=sq(unit(4096-edge*2));
      let shell=tint(light,pigment(grain[12].response.w),ring);
      let color=tint(shell,white,fire*2)+paint(light,ring>>1u);
      let intensity=unit(sq(unit(4096-edge))+ring+fire);
      return coverage(color,times(intensity,unit(remain*3)));
    }
    case 4: {
      let current=electric(p,seed+((phase>>9u)*79));
      return coverage(tint(light,white,(current-1830)*2),times(current,fade));
    }
    case 5: {
      let ember=style.z==13;
      let x=p.x-times(wave,p.y);
      let width=select(4096+(p.y>>1u),4890,ember);
      let d=sq(times(x,width))+sq(p.y);
      let heat=unit(4096-d);
      let hot=paint(white,select(4610,802,ember));
      let color=tint(light,hot,times(sq(heat),remain));
      return coverage(color,times(unit(heat+(heat>>1u)),fade));
    }
    case 6: {
      let billow=phaseWave(p.y*3+phase*2+seed)-phaseWave(p.x*3+seed-phase);
      let smoke=sq(unit(3820-edge+(billow>>3u)));
      let heat=sq(unit(2400-phase*4));
      let envelope=times(unit(phase*6),remain);
      return coverage(tint(light,pigment(grain[13].response.w),heat),
        times(times(smoke,envelope),760+(scatter>>2u)));
    }
    case 7: {
      let stem=abs(p.x-(p.y>>3u));
      let span=4096-sq(p.y);
      let lightSide=select(2360,4210,p.x*8<p.y);
      let green=tint(vec3i(390,1480,185),white-rgb,520);
      let rust=vec3i(2630,1360,118);
      let leaf=tint(green,rust,unit((seed&4095)*2-3940));
      let veins=select(0,1650,stem<318);
      return coverage(paint(leaf,lightSide+veins),select(0,4096,stem<span));
    }
    case 8: {
      let bend=(sq(p.y)>>2u)+(wave>>2u);
      let width=times(4096-p.y,1162);
      let blade=tint(vec3i(106,830,62),white-rgb,unit(920+(p.y>>2u)));
      return coverage(blade,select(0,4096,abs(p.x-bend)<width));
    }
    case 9: {
      let shade=unit(3420+((p.y-p.x)>>2u)-(edge>>1u));
      let spec=sq(unit(4096-radius2(p-vec2i(-1310,1580))*6));
      let color=tint(vec3i(3920,768,148),white-rgb,scatter);
      return coverage(tint(paint(color,shade),white,spec),select(0,4096,edge<4096));
    }
    case 10: {
      let veil=unit(min(phase,remain)*12);
      let flakeLight=unit((4096-edge)*2);
      return coverage(light,times(times(flakeLight,veil),2600+(seed&1023)));
    }
    default: {return vec4i(0);}
  }
}
`;
