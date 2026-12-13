import { Box3, Matrix4, Mesh, Quaternion, Vector3, type Object3D } from 'thousand/scene';
import { StructureFracture, breakImpulse, type StructureDefinition } from './structureFracture';

type StoneDecor = 'lantern' | 'stepping' | 'stone-steps' | 'stone-wall' | 'path-stone';
export function isBreakableDecor(ref: unknown):ref is StoneDecor {
  return ref==='lantern' || ref==='stepping' || ref==='stone-steps' || ref==='stone-wall' || ref==='path-stone';
}
export type DecorFragment = { mesh:Mesh; first:number; count:number; instance:number };
type Source = { source:Mesh; first:number; count:number; instance:number; bounds:Box3 };
type XYZ = [number,number,number];
const xyz = ({x,y,z}:Vector3):XYZ=>[x,y,z];

// Each fragment is an entire authored primitive, or one of the rock instances.
// Use transformed vertices for the bounds, including the individual stone's
// own rotation. Never include selection rings, hidden pickers or lamp halos.
function inventory(root:Object3D) {
  const parts:Source[]=[];
  const point=new Vector3();
  root.traverse(node=>{
    const source=node as Mesh;
    if (!source.isMesh) return;
    const g=source.geometry;
    const position=g.getAttribute('position');
    if(!position) return;
    const count=g.index?.count ?? position.count;
    const add = (world:Matrix4,first:number,end:number,instance=0) => {
      const bounds=new Box3();
      for(let i=first;i<end;i++) {
        const v=g.index?.getX(i) ?? i;
        bounds.expandByPoint(point.fromBufferAttribute(position,v).applyMatrix4(world));
      }
      if(!bounds.isEmpty())parts.push({source,first,count:end-first,instance,bounds});
    };
    const ends=g.userData['pieceEnds'] as readonly number[]|undefined;
    if(ends) {
      let first=0;
      for(const end of ends) {
        add(source.matrixWorld,first,end*3);
        first=end*3;
      }
    } else if(g.hasAttribute('aM0') && !g.hasAttribute('manner')) {
      const columns=[0,1,2,3].map(i=>g.getAttribute('aM'+i));
      const matrix=new Matrix4();
      for(let i=0;i<columns[0]!.count;i++) {
        for(let j=0;j<16;j++) matrix.elements[j]=columns[j>>2]!.getComponent(i,j&3);
        add(matrix.premultiply(source.matrixWorld),0,count,i);
      }
    }
  });
  return parts;
}

/** One instance per placed object. It does not own the original geometry,
 * textures, materials or React graph. The GPU buffers are shared with the
 * intact model, with a separate instance transform for each rigid piece. */
export class DecorFracture {
  private readonly physics=new StructureFracture();
  private readonly frame:Matrix4;
  private readonly sources:Source[];
  private readonly draws=new Map<Object3D,DecorFragment[]>();
  private readonly meshes:Mesh[]=[];
  private readonly definition:StructureDefinition;
  private start?:number;
  private last=0;
  readonly center:Vector3;
  readonly half:Vector3;
  private readonly rotation=new Quaternion();
  private readonly offset=new Matrix4();

  static mount(root:Object3D, id:string, ref:StoneDecor) {
    const sources=inventory(root);
    return sources.length ? new DecorFracture(root,id,ref,sources) : undefined;
  }

  private constructor(readonly root:Object3D, readonly id:string, readonly ref:StoneDecor, sources:Source[]) {
    this.frame=root.matrixWorld.clone();
    this.sources=sources;
    const bounds=new Box3();
    const pieces=sources.map(({bounds:box})=>{
      bounds.union(box);
      return {center:xyz(box.getCenter(new Vector3())),half:xyz(box.getSize(new Vector3()).multiplyScalar(0.5))};
    });
    this.center=bounds.getCenter(new Vector3());
    this.half=bounds.getSize(new Vector3()).multiplyScalar(0.5);
    this.definition={id,kind:ref==='lantern'?'lantern':'bridge',groundY:Math.min(bounds.min.y,this.frame.elements[13]!),
      bounds:[...xyz(bounds.min),...xyz(bounds.max)],pieces};
  }

  matches(root:Object3D,ref:unknown) {
    return this.root===root && this.ref===ref && this.frame.equals(root.matrixWorld)
      && this.sources.every(s=>s.source.parent!==null);
  }

  private release() {
    if(!this.meshes.length) {
      this.physics.register(this.definition);
      for(const {source,first,count,instance} of this.sources) {
        const mesh=new Mesh(source.geometry,source.material);
        mesh.castShadow=source.castShadow;
        mesh.receiveShadow=source.receiveShadow;
        mesh.layers.mask=source.layers.mask;
        mesh.matrixAutoUpdate=false;
        this.meshes.push(mesh);
        let list=this.draws.get(source);
        if(!list) this.draws.set(source,list=[]);
        list.push({mesh,first,count,instance});
      }
    }
    // Timeline damage has no cursor direction. Use the placed item's front
    // and strike its upper edge, so rotations of a duplicate rotate the hit.
    const m=this.frame.elements;
    const direction=new Vector3(m[8]!,0,m[10]!).normalize();
    const at=this.center.clone().addScaledVector(direction,-this.half.z*0.6);
    at.y+=this.half.y*0.6;
    const force=breakImpulse[this.definition.kind];
    this.physics.hit(this.id,xyz(at),[direction.x*force,0.48*force,direction.z*force]);
  }

  update(destroyed:boolean,tick:number,held:boolean) {
    if(!destroyed) {
      if(this.physics.broken(this.id)) this.physics.reset(this.id);
      if(!held) this.start=undefined;
      return;
    }
    this.start??=tick;
    if(tick<this.last && this.physics.broken(this.id)) this.physics.reset(this.id);
    if(!this.physics.broken(this.id)) {
      this.release();
      this.last=this.start;
    }
    const pieces=this.physics.pieces(this.id);
    if(tick>this.last)this.physics.stepTicks(tick-this.last,this.id);
    this.last=tick;
    for(let i=0;i<pieces.length;i++) {
      const p=pieces[i]!, object=this.meshes[i]!;
      const [x,y,z]=p.rest;
      this.offset.makeTranslation(-x,-y,-z);
      object.matrixWorld.makeRotationFromQuaternion(this.rotation.set(...p.rotation)).setPosition(...p.center)
        .multiply(this.offset).multiply(this.sources[i]!.source.matrixWorld);
    }
  }

  fragments(node:Object3D) {return this.draws.get(node);}
  pieces() {return this.physics.pieces(this.id);}
  dispose() {this.physics.dispose();this.draws.clear();this.meshes.length=0;}
}
