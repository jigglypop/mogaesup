import type MagicString from 'magic-string';

// Reserved flags above the SDK material/LOD bits. This split keeps the
// original instance IDs, picks, BVH bounds, and per-triangle material IDs.
export function partitionIsland(source: string, edit: MagicString) {
  const key = 'n !== void 0 && this.instMatIds[i] === n ? s.push(i)';
  const i = source.indexOf(key);
  if (i < 0 || source.indexOf(key, i + 1) !== -1) throw Error('Review Thousand TLAS split');
  edit.overwrite(i,i+key.length,
    'n !== void 0 && (this.instMatIds[i] === n || (e & (2 | 65536)) !== 0) ? s.push(i)');
}

// The first W*H auxiliary entries belong to the visible frame. The optional
// suffix stores a sun sample and a raw intersection with the stationary TLAS.
// It is deliberately outside the shader inputs consumed by shore and HDR.
export function islandSeams(source: string, edit: MagicString, refine: (from:string,to:string)=>void) {

  // When the RAF callback already ran but both command buffers were in
  // flight, consume that callback as soon as its slot is available. Waiting
  // for a second RAF here would turn one late GPU fence into a 33 ms stall.
  // Keep the RAF clock, the two-frame cap and background throttling intact.
  refine('this.resumeOnCompletion = !0;',
    'this.islandPendingTime = e; this.resumeOnCompletion = !0;');
  refine('this.resumeOnCompletion = !1, this.rafId = requestAnimationFrame(this.frame)',
    'this.resumeOnCompletion = !1, this.islandMode && !document.hidden ? this.frame(this.islandPendingTime) : (this.rafId = requestAnimationFrame(this.frame))');
  refine('c.refitInPlace(), this.traceView = null',
    '(this.mogaesupMode ? c.refitIsland() : c.refitInPlace()), this.traceView = null');
  const shader = (s:string) => s.replace(/\s+/g, ' ').trim();
  const buffer = /this\.worldAuxBuf = n\.createBuffer\(\{\s*size: z \* 16,/;
  const hit = buffer.exec(source);
  if(!hit)throw Error('Review Thousand auxiliary storage');
  refine(hit[0],hit[0].replace('z * 16','z*64 <= n.limits.maxStorageBufferBindingSize ? z*64 : z*16'));
  // A changed rigid transform outside the moving partition invalidates both
  // cached intersections and static lighting. New GPU buffers are zeroed.
  refine('i.setInstanceTrs(e, t[0], t[1], t[2], n, r),',
    '!(i.instFlags[e]&(2|65536))&&(this.islandDirty=true), i.setInstanceTrs(e, t[0], t[1], t[2], n, r),');
  const uni='N[43] = +!!this.mogaesupMode | (this.hasShore ? 2 : 0),';
  refine(uni,uni+`
    N[43] |= this.islandDirty || this.islandTlas !== c || this.islandSunX!==h ||
      this.islandSunY!==g || this.islandSunZ!==_ || this.islandTan!==A ? 4 : 0,
    this.islandDirty=false,this.islandTlas=c,this.islandSunX=h,this.islandSunY=g,this.islandSunZ=_,this.islandTan=A,`);
  refine('let rem_t = max_t_in - t_enter;',
    'if ((flags & 131072u) != 0u) { tidx += 1u; continue; } let rem_t = max_t_in - t_enter;');

  // A single traversal of the static prefix is valid because skip_next
  // always advances. The wind, boat and pet subtree is traced every frame.
  const start = source.indexOf('fn main(@builtin(global_invocation_id)',source.indexOf('fn world_jitter_q10'));
  const old = 'hit = trace_world_tlas(ro, rd, trace_max_t, true, 65535u, grass_clip);';
  const where=source.indexOf(old,start);
  if(start<0 || where<0)throw Error('Review Thousand camera ray');
  edit.overwrite(where,where+old.length,shader(`
    let pixels = WU.width * WU.height;
    if (is_mogaesup && arrayLength(&WORLD_AUX) >= pixels*4u && (WU.opt_flags&16u)==0u) {
      let addr = pixels*2u + pix*2u;
      let cached = WORLD_AUX[addr];
      let inv = slab_ray(rd);
      var raw = RawSubtreeHit(false,262144,-1,0u,0,0,1,0u);
      let phase = (gid.x>>4u) + (gid.y>>4u)*3u;
      if (cam_still && (WU.opt_pad&4u)==0u && cached.x>0 && ((phase+WU.frame_index)&7u)!=0u) {
        let bary = WORLD_AUX[addr+1u];
        raw = RawSubtreeHit(cached.y>=0,cached.x,cached.y,bitcast<u32>(cached.z),bary.x,bary.y,bary.z,bitcast<u32>(bary.w));
      } else {
        raw = trace_tlas_subtree(ro,rd,inv,262144,65535u,true,0u,max(WU.terrain_end,WU.solid_end));
        WORLD_AUX[addr] = vec4<i32>(raw.t_q10,raw.inst_idx,bitcast<i32>(raw.tri_idx),0);
        WORLD_AUX[addr+1u] = vec4<i32>(raw.u_s,raw.v_s,raw.adet,bitcast<i32>(raw.steps));
      }
      let cap = min(raw.t_q10,trace_max_t);
      if (WU.grass_end>WU.grass_start && cap>12) {
        let live = trace_tlas_subtree(ro,rd,inv,cap,65535u,true,WU.grass_start,WU.grass_end);
        if (live.hit) { raw=live; }
      }
      if (raw.hit && raw.t_q10 <= trace_max_t) { hit = unpack_world_hit(ro,rd,raw); }
    } else { ${old} }
  `));
  refine('if (material < WMAT_MOGAESUP_TERRAIN || material >= WMAT_MOGAESUP_GLOW)',
    'if ((material < WMAT_MOGAESUP_TERRAIN && material != WMAT_GRASS) || material >= WMAT_MOGAESUP_GLOW)');
  refine('if (want_sh && coastal && cached_sun)', 'if (want_sh && (coastal || (is_mogaesup && hit.mat_id==WMAT_GRASS)) && cached_sun)');
  refine('if (is_mg_foliage) {','if (is_mg_foliage || hit.mat_id==WMAT_GRASS) {');
  refine('WORLD_AUX[pix].w = sun_blocker_q10(ro, sun, 36000);',shader(`
    let index = WU.width*WU.height + pix;
    let useCache = arrayLength(&WORLD_AUX) > index;
    let phase = (gid.x>>4u) + 3u*(gid.y>>4u);
    let live = (g.inst_lod & 0x100000u) != 0u;
    let periodMask = select(15u,7u,live);
    if (useCache && (WU.opt_pad & 4u)==0u && ((WU.frame_index+phase)&periodMask)!=0u) {
      let prev = WORLD_AUX[index];
      let tolerance = select(max(6,i32(pixel_footprint_q12(g.depth_q10))>>2),32,material==WMAT_GRASS);
      if (prev.w>0 && all(abs(prev.xyz-ro)<=vec3<i32>(tolerance))) {
        WORLD_AUX[pix].w = prev.w-1;
        return;
      }
    }
    let blocked = sun_blocker_q10(ro,sun,36000);
    if(useCache){ WORLD_AUX[index]=vec4<i32>(ro,blocked+1); }
    WORLD_AUX[pix].w=blocked;
  `));
  // Water and opaque receivers never occupy the same pixel at once. A
  // negative key in the light cache means last frame's reflected radiance.
  // Invalidate even on sub-metre camera movement and when the surface moves.
  const reflect = 'let secondary = trace_world_tlas(wpos, dr, 65535, false, 65535u, 22000);';
  const branch = source.indexOf('if (dr.y > 0) {',source.indexOf('fn main_reflection('));
  if(branch<0 || branch>source.indexOf(reflect)) throw Error('Review reflection pass');
  edit.appendLeft(branch,shader(`
    let slot=WU.width*WU.height+pix;
    let canSave=arrayLength(&WORLD_AUX)>slot;
    let depthKey= -g.depth_q10-1;
    let steady=all(vec3<i32>(WU.cam_px,WU.cam_py,WU.cam_pz)==vec3<i32>(WU.prev_cam_px,WU.prev_cam_py,WU.prev_cam_pz))
        && all(vec3<i32>(WU.cam_fx,WU.cam_fy,WU.cam_fz)==vec3<i32>(WU.prev_cam_fx,WU.prev_cam_fy,WU.prev_cam_fz))
        && all(vec3<i32>(WU.cam_rx,WU.cam_ry,WU.cam_rz)==vec3<i32>(WU.prev_cam_rx,WU.prev_cam_ry,WU.prev_cam_rz));
    if(canSave && steady && (WU.opt_pad&4u)==0u && ((WU.frame_index+(gid.x>>4u)+(gid.y>>4u))&1u)!=0u) {
      let oldLight=WORLD_AUX[slot];
      if(oldLight.w<0 && abs(oldLight.w-depthKey)<24){
        WORLD_AUX[pix]=vec4<i32>(WORLD_AUX[pix].x,oldLight.xyz);
        WORLD_AUX[slot].w=0;
        return;
      }
    }
  `));
  for(const rgb of ['rgb','reflection']){
    const line='WORLD_AUX[pix] = vec4<i32>(WORLD_AUX[pix].x, vec3<i32>('+rgb+'));';
    refine(line, line+' if(canSave){ WORLD_AUX[slot]=vec4<i32>(vec3<i32>('+rgb+'),depthKey); }');
  }
  // Far from the beach a refracted ray cannot reach the island above the
  // opaque bed. Read the depth field once and keep the reflection and flux.
  refine('let bottom_visible = mapped && !bounce && dt.y < -1024;',
    shader(`if (mapped && !bounce && shore.y>4096 && shore.x>2253 && dt.y < -1024) {
      water_column=u32(shore.x); kind=0u;
      substrate=vec3<u32>(1500u,1190u,827u);
      break;
    }
    let bottom_visible = mapped && !bounce && dt.y < -1024;`));
}
