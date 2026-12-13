import { ColliderDesc, RigidBodyDesc, World, type RigidBody } from 'thousand/hand';
import { FixedStepClock } from 'thousand/switch';
import { HZ, Q, clamp, mulDiv, normFromSquare, square, word } from '../../grain/rewind/fixed';

export type StructureKind = 'house' | 'lantern' | 'bridge';
type XYZ = readonly [number, number, number];
type Vec3 = [number, number, number];
export interface StructureDefinition {
  id: string;
  kind: StructureKind;
  bounds: readonly [number, number, number, number, number, number];
  pieces: readonly {center: XYZ; half: XYZ}[];
  groundY?: number;
}
export interface StructurePiece {
  id: string;
  rest: Vec3;
  center: Vec3;
  half: Vec3;
  rotation: [number, number, number, number];
  mass: number;
  sleeping: boolean;
}
interface Collapse {
  kind: StructureKind;
  floor: number;
  pieces: StructurePiece[];
  clock: FixedStepClock;
  world?: World;
  bodies: RigidBody[];
  quiet: number[];
  vertical: number[];
  asleep: boolean;
}

// Joint capacities in N·s. The intact mesh is a fixed assembly. The event that
// exceeds its joint limit releases its original clusters as free 6-DOF bodies.
export const breakImpulse = Object.freeze({house: 2400, bridge: 1600, lantern: 180});
const fixed = (v:number) => word(Math.round(v * Q));
const squared = (v:XYZ) => square(v[0]) + square(v[1]) + square(v[2]);
const copy = (v:XYZ):Vec3 => [v[0], v[1], v[2]];
function makePiece(kind:StructureKind, id:string, center:XYZ, half:XYZ):StructurePiece {
  center.forEach(fixed);
  half.forEach(v => { if (fixed(v) < 0) throw new RangeError('Negative cluster extent'); });
  // Account for hollow structures. Granite and timber densities match island
  // materials. A flat triangle cluster still represents a nonzero-thickness slab.
  const [a,b,c] = half.map(h => Math.max(0.0125,h)).sort((x,y) => x-y) as Vec3;
  const volume = 8 * Math.min(a, kind==='house' ? 0.045 : 0.11) * b * c;
  return { id, rest:copy(center), center:copy(center), half:copy(half),
    rotation:[0,0,0,1], mass:Math.max(0.1, volume * (kind==='house' ? 650 : 2700)), sleeping:true };
}

/** Share the strike with neighbouring clusters according to mass and inverse
 * squared distance. The impulse acts at the closest point on each cluster.
 * Prior to release axes are world-aligned, so inverse inertia is diagonal. */
function release(c:Collapse, at:XYZ, impulse:Vec3) {
  const reach = c.kind==='house' ? 0.75 : c.kind==='bridge' ? 0.46 : 0.18;
  const weighted = c.pieces.map(piece => {
    const arm = piece.rest.map((v,k) => clamp(at[k]!-v, -piece.half[k]!, piece.half[k]!)) as Vec3;
    const delta = piece.rest.map((v,k) => fixed(v+arm[k]!-at[k]!)) as Vec3;
    const distance = Number(squared(delta)) / (Q*Q);
    const dx=piece.rest[0]-at[0],dz=piece.rest[2]-at[2];
    const len=normFromSquare(square(fixed(dx))+square(fixed(dz))+square(fixed(reach)))/Q;
    return {piece,arm,weight:piece.mass/(reach*reach + distance),nx:dx/len,nz:dz/len};
  });
  const total = weighted.reduce((sum,w)=>sum+w.weight,0);
  // A buckling frame releases lateral impulses about the impact line. Remove
  // the mass-weighted mean to keep the net horizontal momentum of the hit.
  const mass = weighted.reduce((sum,w)=>sum+w.piece.mass,0);
  const meanX = weighted.reduce((s,w)=>s+w.nx*w.piece.mass,0)/mass;
  const meanZ = weighted.reduce((s,w)=>s+w.nz*w.piece.mass,0)/mass;
  const spread = Math.min(2.2,normFromSquare(squared(impulse))/(Q*breakImpulse[c.kind]));
  const world = new World({x:0,y:-14.2,z:0});
  try {
    world.setRecordHistory(false);
    world.reserveRuntime(c.pieces.length+1,0);
    const anchor = c.pieces[0]!.rest;
    const floor = world.createRigidBody(RigidBodyDesc.fixed().setTranslation(anchor[0],c.floor-0.5,anchor[2]));
    world.createCollider(ColliderDesc.cuboid(96,0.5,96).setFriction(0.87).setRestitution(0.02),floor);
    const bodies = weighted.map(({piece,arm:[rx,ry,rz],weight,nx,nz}) => {
      const share = Math.round(weight/total*Q);
      // The native solver stores linear velocity per tick in Q16, orientation
      // in Q20. Bound the speed of very small fragments before integration.
      const v = impulse.map(j=>mulDiv(j,share,Math.round(piece.mass*Q))) as Vec3;
      v[0]+=fixed((nx-meanX)*spread);
      v[2]+=fixed((nz-meanZ)*spread);
      const speed = normFromSquare(squared(v));
      const [vx,vy,vz] = v.map(n=>speed>10*Q ? mulDiv(n,10*Q,speed)/Q : n/Q) as Vec3;
      const [hx,hy,hz] = piece.half.map(h=>Math.max(0.0125,h)) as Vec3;
      const spin = (cross:number, h:number, k:number) => clamp(3*cross/(h*h+k*k),-12,12);
      const body = world.createRigidBody(RigidBodyDesc.dynamic().setTranslation(...piece.rest)
        .setLinvel(vx,vy,vz).setAngvel({
          x:spin(ry*vz-rz*vy,hy,hz), y:spin(rz*vx-rx*vz,hz,hx), z:spin(rx*vy-ry*vx,hx,hy),
        }));
      // The authored clusters are open shells. Broad bounds for the roof
      // and railing include the entire empty house/bridge. Keep their contact
      // core within the structural cell to avoid interlocking hollow shells.
      const span=c.kind==='house' ? 0.4 : c.kind==='bridge' ? 0.27 : Infinity;
      const lift=c.kind==='house' ? 0.245 : c.kind==='bridge' ? 0.135 : Infinity;
      world.createCollider(ColliderDesc.cuboid(Math.min(hx,span),Math.min(hy,lift),Math.min(hz,span)).setMass(piece.mass)
        .setFriction(c.kind==='house'?0.58:0.69).setRestitution(c.kind==='house'?0.16:0.08),body);
      return body;
    });
    c.world=world;
    c.bodies=bodies;
    c.quiet=bodies.map(()=>0);
    c.vertical=bodies.map(b=>b.linvel().y);
    c.clock.reset();
    c.asleep=false;
    for(const piece of c.pieces) piece.sleeping=false;
  } catch(error) {
    world.free();
    throw error;
  }
}

function reset(c:Collapse) {
  c.world?.free();
  c.world=undefined;
  c.bodies=[];
  c.quiet=[];
  c.vertical=[];
  c.clock.reset();
  c.asleep=true;
  for(const piece of c.pieces) {
    piece.center=copy(piece.rest);
    piece.rotation=[0,0,0,1];
    piece.sleeping=true;
  }
}

// Dissipate rolling and sliding energy at contacts. Detect the normal impulse
// from the actual change of momentum, including when resting on other debris.
// Tick the sleep counter in simulation time, never in presentation frames.
function advance(c:Collapse) {
  c.world!.step();
  let sleeping=true;
  for(let i=0;i<c.bodies.length;i++) {
    const body=c.bodies[i]!, p=c.pieces[i]!;
    const {pos,rot,linvel:v,angvel:w}=body._motion();
    const contact = v.y-c.vertical[i]!+14.2/HZ > 0.01;
    const submerged = c.kind==='bridge' && pos.y < -0.3;
    const dv = contact ? 0.095 : submerged ? 0.04 : 0;
    const da = contact ? 0.86 : submerged ? 0.94 : 0.991;
    const dx=pos.x-p.center[0], dy=pos.y-p.center[1], dz=pos.z-p.center[2];
    // Discrete contacts can alternate by one or two ticks of gravity. A slow
    // fall cannot satisfy this bound for the 24 consecutive ticks needed.
    const slow=dx*dx+dz*dz < 0.000016 && Math.abs(dy) < 4*14.2/(HZ*HZ) && w.x*w.x+w.y*w.y+w.z*w.z < 0.09;
    c.quiet[i]=slow ? c.quiet[i]!+1 : 0;
    p.sleeping=body.isSleeping() || c.quiet[i]! >= 24;
    if(!body.isSleeping()) {
      // Finite Coulomb stopping distance and rolling resistance. Apply the
      // same order of operations whether step() advances one or many ticks.
      const speed = normFromSquare(square(fixed(v.x))+square(fixed(v.z)))/Q;
      const s = speed>dv && !p.sleeping ? (speed-dv)/speed : 0;
      const angle = p.sleeping ? 0 : da;
      if(dv || p.sleeping) body.setLinvel({x:v.x*s,y:p.sleeping?0:v.y,z:v.z*s},false);
      body.setAngvel({x:w.x*angle,y:w.y*angle,z:w.z*angle},false);
    }
    c.vertical[i]=p.sleeping?0:v.y;
    p.center[0]=pos.x; p.center[1]=pos.y; p.center[2]=pos.z;
    p.rotation[0]=rot.x; p.rotation[1]=rot.y; p.rotation[2]=rot.z; p.rotation[3]=rot.w;
    sleeping &&=p.sleeping;
  }
  c.asleep=sleeping;
}

/** Uses the same initialized Thousand-Hand module as the island. Separate
 * native worlds keep replay of one fracture independent of other objects. */
export class StructureFracture {
  private readonly entries = new Map<string,Collapse>();

  register({id,kind,bounds,pieces,groundY}:StructureDefinition) {
    if(!id || !pieces.length) throw new RangeError('Expected registered clusters');
    bounds.forEach(fixed);
    const floor = groundY ?? (kind==='bridge' ? -0.85 : bounds[1]);
    fixed(floor);
    const chunks = pieces.map(({center,half},i)=>makePiece(kind,id+':'+i,center,half));
    this.remove(id);
    this.entries.set(id,{kind,floor,pieces:chunks,bodies:[],quiet:[],vertical:[],clock:new FixedStepClock(HZ, HZ*10),asleep:true});
  }

  hit(id:string, at:XYZ, impulse:XYZ) {
    const c=this.entries.get(id);
    if(!c || c.world) return false;
    at.forEach(fixed);
    const j=impulse.map(fixed) as Vec3;
    if (squared(j)<square(breakImpulse[c.kind]*Q)) return false;
    release(c,at,j);
    return true;
  }

  step(seconds:number, id?:string) {
    for(const [key,c] of this.entries) {
      if(!c.world || c.asleep || (id!==undefined && key!==id)) continue;
      this.stepTicks(c.clock.advance(seconds),key);
    }
  }

  stepTicks(n:number,id:string) {
    if(!Number.isSafeInteger(n) || n<0) throw new RangeError('Expected non-negative tick count');
    const c=this.entries.get(id);
    if(!c?.world) return;
    for(let i=0;i<n && !c.asleep;i++) advance(c);
  }

  pieces(id:string):readonly StructurePiece[] {return this.entries.get(id)?.pieces ?? [];}
  broken(id:string) {return !!this.entries.get(id)?.world;}
  reset(id?:string) {
    for (const [key,c] of this.entries) if(id===undefined || key===id) reset(c);
  }
  remove(id:string) {
    this.entries.get(id)?.world?.free();
    this.entries.delete(id);
  }
  dispose() {
    for(const c of this.entries.values()) c.world?.free();
    this.entries.clear();
  }
}
