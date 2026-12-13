// Same 128 x 128 x 64 Eulerian field, temperature in Kelvin and soot
// concentration as the aquarium volume solver. The volume is converted
// once per frame, shared by every visible burner.
struct Cell { p:vec4f, v:vec4f }
@group(0) @binding(0) var<storage,read> gas:array<Cell>;
@group(0) @binding(1) var thermal:texture_storage_3d<rgba16float,write>;
@compute @workgroup_size(8,8,4)
fn emissivity(@builtin(global_invocation_id) q:vec3u) {
  let site=gas[q.x+128u*q.y+16384u*q.z];
  let soot=site.p.w;
  if(soot<.0002){textureStore(thermal,vec3i(q),vec4f(0));return;}
  let wave=vec3f(650,548,459);
  let r=650./wave;
  let temp=max(296.,site.v.w);
  let planck=r*r*r*r*r*(exp(14387769./(650.*1900.))-1.)/
    (exp(min(vec3f(78.),14387769./(temp*wave)))-1.);
  let edge=min(min(f32(127u-q.y),f32(min(q.x,127u-q.x))),f32(min(q.z,63u-q.z)));
  let opacity=1.64*soot*smoothstep(-.5,5.5,edge);
  textureStore(thermal,vec3i(q),vec4f(planck*vec3f(37.,31.,16.),opacity));
}

struct Lens { clip:mat4x4f }
struct View { eye:vec4f, right:vec4f, up:vec4f }
@group(0) @binding(2) var<uniform> frame:Lens;
@group(0) @binding(3) var<uniform> camera:View;
@group(0) @binding(4) var<storage,read> burners:array<vec4f>;
@group(0) @binding(5) var plume:texture_3d<f32>;
@group(0) @binding(6) var filterGas:sampler;
@group(0) @binding(7) var depth:texture_depth_multisampled_2d;

struct Vertex {
  @builtin(position) clip:vec4f,
  @location(0) world:vec3f,
  @location(1) @interpolate(flat) base:vec4f,
  @location(2) uv:vec2f,
  @location(3) @interpolate(flat) ember:vec2f,
};
fn rand(seed:u32)->f32 {
  var x=seed*747796405u+2891336453u;
  x=((x>>((x>>28u)+4u))^x)*277803737u;
  return f32((x>>22u)^x)*2.32830644e-10;
}
@vertex fn project(@builtin(vertex_index) v:u32,@builtin(instance_index) id:u32)->Vertex {
  let b=burners[id/17u];
  let j=id%17u;
  let uv=array<vec2f,6>(vec2f(-1,-1),vec2f(1,-1),vec2f(1,1),vec2f(-1,-1),vec2f(1,1),vec2f(-1,1))[v];
  let axis=camera.right.xyz*uv.x+camera.up.xyz*uv.y;
  var p=b.xyz+b.w*(vec3f(0,1.04,0)+axis*1.91);
  var spark=vec2f(0);
  if(j!=0u){
    // An entrained carbon particle is released at a real source voxel.
    // A closed time coordinate keeps individual lifetimes stable on rewind.
    let seed=j+bitcast<u32>(b.x)*37u+bitcast<u32>(b.z)*71u;
    let clock=camera.eye.w*(.69+.49*rand(seed))+rand(seed+437u);
    let phase=fract(clock);
    let key=seed+u32(floor(clock))*113u;
    let theta=6.283185*rand(key+7u);
    let radial=vec2f(cos(theta),sin(theta));
    let cell=vec2i(64,32)+vec2i(radial*(3.+rand(key+3u)*7.));
    let state=gas[u32(cell.x+128*9+16384*cell.y)];
    let velocity=state.v.xyz;
    let dy=phase*(1.43+.87*rand(key+21u)+.19*velocity.y-.41*phase);
    let drift=radial*(.27+.3*phase)+phase*(velocity.xz*.31+.13*sin(vec2f(1.7,2.8)*dy+theta));
    let width=max(.010+.013*rand(key+4u),min(.045,.57*camera.right.w*distance(b.xyz,camera.eye.xyz)/b.w));
    p=b.xyz+b.w*(vec3f(drift.x,dy,drift.y)+width*(axis+camera.up.xyz*uv.y*1.64));
    spark=vec2f(1.,smoothstep(750.,1580.,state.v.w)*smoothstep(.08,.23,phase)*(1.-smoothstep(.42,.93,phase)));
  }
  return Vertex(frame.clip*vec4f(p,1),p,b,uv,spark);
}
@fragment fn illuminate(v:Vertex)->@location(0) vec4f {
  let pixel=vec2i(v.clip.xy);
  let d=min(min(textureLoad(depth,pixel,0),textureLoad(depth,pixel,1)),
            min(textureLoad(depth,pixel,2),textureLoad(depth,pixel,3)));
  if(v.ember.x>0.){
    if(v.clip.z>d){discard;}
    let intensity=min(1.,1.42*v.ember.y*exp(-3.8*dot(v.uv,v.uv)));
    return vec4f(mix(vec3f(1.,.18,.012),vec3f(1.,.78,.21),intensity)*intensity,intensity);
  }
  // Intersect in burner space, clipping the volume to the first native
  // or actor depth sample before integrating front to back.
  let eye=camera.eye.xyz;
  let o=(eye-v.base.xyz)/v.base.w;
  let ray=normalize(v.world-eye);
  let inv=select(vec3f(-1),vec3f(1),ray>=vec3f(0))/max(abs(ray),vec3f(.000001));
  let a=(vec3f(-1.,0.,-1.)-o)*inv;
  let b=(vec3f(1.,2.08,1.)-o)*inv;
  let lo=min(a,b);
  let hi=max(a,b);
  let near=max(0.,max(lo.x,max(lo.y,lo.z)));
  let axial=.05/(1.-d*(1.-.05/2400.));
  let limit=axial/max(.0001,(frame.clip*vec4f(ray,0)).w*v.base.w);
  let far=min(limit,min(hi.x,min(hi.y,hi.z)));
  if(far<=near){discard;}
  let steps=clamp(i32(ceil((far-near)*29.)),4,66);
  let stride=(far-near)/f32(steps);
  let ds=stride*5.6;
  let time=camera.eye.w+dot(v.base.xz,vec2f(.7,.39));
  let sway=sin(vec3f(9.7,13.4,16.9)*time+vec3f(.31,1.7,4.2));
  let twist=cos(vec3f(11.3,8.1,14.1)*time+vec3f(3.5,.96,.87));
  var through=1.;
  var sum=vec3f(0);
  for(var k=0;k<steps;k++){
    let pos=o+ray*(near+(f32(k)+.5)*stride);
    // Air enters through separate gaps between the coals. Follow the
    // nearest ascending jet into the common 3D radiance field. Neighbouring
    // jets bend inward and merge as they entrain the surrounding air.
    let y=pos.y;
    let bend=sin(vec2f(8.3,10.8)*y-vec2f(13.,10.)*time);
    let q=pos.xz-(.03+.059*y)*bend;
    let separation=1.-smoothstep(.2,1.64,y)*.57;
    let ports=vec3f(.41,.4,.43)*separation+.051*twist;
    let left=q-vec2f(-.89,.45)*ports.x-.079*y*sway.xy;
    let right=q-vec2f(.84,.54)*ports.y-.076*y*twist.yz;
    let back=q-vec2f(.04,-1.)*ports.z-.066*y*sway.zx;
    var dx=vec2f(q.x,q.y)*(4.7+1.35*y);
    var h=y*(4.38+.64*twist.y);
    let a1=vec2f(-left.y,left.x)*(6.9+1.71*y);
    let a2=vec2f(right.y,-right.x)*(6.2+2.21*y);
    let a3=-back*(7.3+1.82*y);
    if(dot(a1,a1)<dot(dx,dx)){dx=a1;h=y*(6.24+1.47*sway.z);}
    if(dot(a2,a2)<dot(dx,dx)){dx=a2;h=y*(7.1+1.32*twist.x);}
    if(dot(a3,a3)<dot(dx,dx)){dx=a3;h=y*(5.79+1.55*sway.y);}
    let uvw=vec3f((dx.x+8.)/16.,(h+.68)/16.,(dx.y+4.)/8.);
    let tap=textureSampleLevel(plume,filterGas,uvw,0.);
    let emitting=smoothstep(.009,.82,tap.r);
    let opacity=(1.-exp(-ds*tap.a*(1.+1.95*emitting)))*(1.-smoothstep(1.52,2.06,y));
    // Cool soot scatters only a fraction of daylight; hot soot radiates.
    sum+=through*opacity*(tap.rgb+vec3f(.036,.032,.029)*(1.-emitting));
    through*=1.-opacity*mix(.109,1.,emitting);
    if(through<.009){break;}
  }
  let alpha=1.-through;
  if(alpha<.001){discard;}
  let tone=1.-exp(-sum/max(.001,alpha));
  return vec4f(tone*alpha,alpha);
}
