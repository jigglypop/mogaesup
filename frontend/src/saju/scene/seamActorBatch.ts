import type { ActorDraw } from './seamActorGeometry';

export const batchLayout: GPUVertexBufferLayout = {
  arrayStride:52, attributes:[
    {shaderLocation:0,offset:0,format:'float32x3'},
    {shaderLocation:1,offset:12,format:'float32x3'},
    {shaderLocation:2,offset:24,format:'float32x2'},
    {shaderLocation:3,offset:32,format:'float32x4'},
    {shaderLocation:4,offset:48,format:'uint32'},
  ],
};

// Same model and normal matrices, wind parameters and selection tokens as
// the unbatched instance input. Vertex positions stay in authored local space.
export const batchShader = /* wgsl */ `
struct Placement {
  m0:vec4f,m1:vec4f,m2:vec4f,m3:vec4f,
  n0:vec4f,n1:vec4f,n2:vec4f,tint:vec4f,crown:vec4f,
};
@group(2) @binding(0) var<storage,read> placements:array<Placement>;
struct Batched {
  @location(0) p:vec3f, @location(1) n:vec3f, @location(2) uv:vec2f,
  @location(3) color:vec4f, @location(4) row:u32,
};
fn batchVertex(v:Batched)->Vertex {
  let m=placements[v.row];
  return Vertex(v.p,v.n,v.uv,v.color,m.m0,m.m1,m.m2,m.m3,m.n0,m.n1,m.n2,m.tint,m.crown);
}
@vertex fn batchModel(v:Batched)->Varying { return project(batchVertex(v),frame.clip); }
// Use exactly the same wind displacement in the depth and color projections.
@vertex fn batchCaster(v:Batched)->@builtin(position) vec4f {
  return project(batchVertex(v),frame.light).clip;
}
`;

type Member = {
  shape:Float32Array;
  draw:ActorDraw;
  mirror:boolean;
  order:number;
  row:number;
  revision:number;
  color?:ActorDraw;
};

function compatible(draw:ActorDraw) {
  const m=draw.material;
  return draw.batchSource && draw.placement?.rows && draw.topology==='triangle-list' && !draw.integer &&
    !m.transparent && !m.alphaTest && m.depthTest && m.depthWrite && m.colorWrite && !m.polygonOffset;
}

/** A single indexed stream for opaque shadows, with independent ranges for
 * each matching paint in the color pass. Never changes the source scene graph.
 * Camera motion does not invalidate geometry or force a buffer upload. */
export class ActorBatch {
  private readonly members:Member[]=[];
  private readonly selected:ActorDraw[]=[];
  private readonly out:ActorDraw[]=[];
  private readonly paint:ActorDraw[]=[];
  private poses:Float32Array<ArrayBuffer>=new Float32Array(0);
  private vertex?:GPUBuffer;
  private index?:GPUBuffer;
  private storage?:GPUBuffer;
  private shadow?:ActorDraw;

  constructor(private readonly device:GPUDevice, private readonly layout:GPUBindGroupLayout) {}

  prepare(draws:readonly ActorDraw[]) {
    const {selected,out,members,paint}=this;
    out.length=selected.length=0;
    let total=0;
    for(const d of draws) {
      // Keep very large scatter fields instanced, with a bounded batch size.
      const cost=(d.batchSource?.vertices.length??0)*d.instanceCount;
      if(compatible(d) && total+cost<=12*320000) {
        total+=cost;
        selected.push(d);
      } else out.push(d);
    }
    if(selected.length<2) {
      if(members.length)this.dispose();
      return draws;
    }
    let dirty=members.length!==selected.length;
    for(let i=0;!dirty && i<selected.length;i++) {
      const m=members[i]!,d=selected[i]!,a=m.draw;
      dirty=a.object!==d.object || m.shape!==d.batchSource!.vertices || a.material!==d.material ||
        a.first!==d.first || a.count!==d.count || a.instanceCount!==d.instanceCount ||
        a.shadowOnly!==d.shadowOnly || a.castShadow!==d.castShadow || m.order!==d.object.renderOrder ||
        m.mirror!==(d.object.matrixWorld.determinant()<0) ||
        a.sampler!==d.sampler || a.normalSampler!==d.normalSampler ||
        a.alphaSampler!==d.alphaSampler || a.emissiveSampler!==d.emissiveSampler ||
        a.map!==d.map || a.normalMap!==d.normalMap || a.alphaMap!==d.alphaMap || a.emissiveMap!==d.emissiveMap;
    }
    if(dirty)this.rebuild();
    for(const d of paint)d.outside=true;
    let first=this.poses.length,last=0;
    for(let i=0;i<members.length;i++) {
      const m=members[i]!, d=selected[i]!,p=d.placement!;
      if(m.color && !d.outside)m.color.outside=false;
      if(m.revision!==p.revision) {
        const offset=m.row*36;
        this.poses.set(p.rows!,offset);
        first=Math.min(first,offset);
        last=Math.max(last,offset+p.rows!.length);
        m.revision=p.revision!;
      }
    }
    if(last>first)this.device.queue.writeBuffer(this.storage!,first*4,this.poses,first,last-first);
    if(this.shadow)out.push(this.shadow);
    for(const d of paint)if(!d.outside)out.push(d);
    return out;
  }

  private rebuild() {
    this.dispose();
    const {device,selected,members}=this;
    let vertexCount=0,indexCount=0,rows=0;
    const bins:Member[][]=[];
    for(const draw of selected) {
      const shape=draw.batchSource!.vertices;
      const mirror=draw.object.matrixWorld.determinant()<0;
      const order=draw.object.renderOrder;
      // Input rows are reused on each frame. Snapshot the shape, ranges,
      // material bindings and shadow flags only when rebuilding the batch.
      const m:Member={shape,draw:{...draw},mirror,order,row:rows,revision:-1};
      members.push(m);
      vertexCount+=shape.length/12*draw.instanceCount;
      rows+=draw.instanceCount;
      indexCount+=draw.count*draw.instanceCount;
      if(!draw.shadowOnly) {
        const bin=bins.find(group=>{
          const a=group[0]!;
          return a.draw.material===draw.material && a.mirror===mirror && a.order===order;
        });
        if(bin)bin.push(m);else bins.push([m]);
      }
    }
    const vertices=new Float32Array(vertexCount*13), rowId=new Uint32Array(vertices.buffer);
    const indices=new Uint32Array(indexCount*2);
    this.poses=new Float32Array(rows*36);
    const starts=new Map<Member,number>();
    let v=0;
    for(const m of members) {
      starts.set(m,v);
      for(let r=0;r<m.draw.instanceCount;r++)for(let k=0;k<m.shape.length;k+=12) {
        const off=v++*13;
        for(let j=0;j<12;j++)vertices[off+j]=m.shape[k+j]!;
        rowId[off+12]=m.row+r;
      }
    }
    const vertex=this.vertex=device.createBuffer({label:'actor batch vertices',usage:0x28,size:vertices.byteLength});
    const index=this.index=device.createBuffer({label:'actor batch indices',usage:0x18,size:indices.byteLength});
    const storage=this.storage=device.createBuffer({label:'actor batch placements',usage:0x88,size:this.poses.byteLength});
    const palette=device.createBindGroup({layout:this.layout,entries:[{binding:0,resource:{buffer:storage}}]});
    let at=0;
    const emit=(m:Member)=>{
      const {draw:d}=m;
      const src=d.batchSource!.indices;
      let base=starts.get(m)!;
      for(let r=0;r<d.instanceCount;r++) {
        for(let i=d.first;i<d.first+d.count;i++)indices[at++]=src[i]!+base;
        base+=m.shape.length/12;
      }
    };
    for(const m of members)if(m.draw.castShadow)emit(m);
    if(at)this.shadow={...selected[0]!,vertex,index,first:0,count:at,instanceCount:1,
      castShadow:true,shadowOnly:true,palette};
    for(const group of bins) {
      const first=at;
      for(const m of group)emit(m);
      const color={...group[0]!.draw,vertex,index,first,count:at-first,instanceCount:1,castShadow:false,palette};
      for(const m of group)m.color=color;
      this.paint.push(color);
    }
    device.queue.writeBuffer(vertex,0,vertices);
    device.queue.writeBuffer(index,0,indices,0,at);
  }

  dispose() {
    this.vertex?.destroy();
    this.index?.destroy();
    this.storage?.destroy();
    this.vertex=this.index=this.storage=undefined;
    this.shadow=undefined;
    this.members.length=this.paint.length=0;
    this.poses=new Float32Array(0);
  }
}
