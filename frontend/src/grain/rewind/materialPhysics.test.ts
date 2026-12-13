import { afterEach, describe, expect, it } from 'vitest';
import { Mat, Protection, material, resetMaterial, setMaterial } from '../materials/table';
import { F, LocalTimeWorld, Q, S } from './index';
import { massQ16 } from './materialPhysics';

afterEach(() => {
  for (const index of [Mat.Sea,Mat.Wood,Mat.Body,Mat.Accessory,Mat.Glass]) resetMaterial(index);
});
const at = {x:0,y:Q,z:0};
function advance(w:LocalTimeWorld,count:number) { for(let k=0;k<count;k++) w.step(); }

describe('material-driven integer forces and accessory boundaries', () => {
  it('floats wood and body while submerged granite sinks, including after live density tuning', () => {
    const w = new LocalTimeWorld();
    w.add({id:'water',kind:'fluid',cols:8,rows:8,cellSize:Q,...at,y:2*Q});
    const add = (id:string,matId:Mat,x:number) => w.add({id,matId,kind:'dynamic',...at,x});
    const wood = add('log',Mat.Wood,-Q), person = add('person',Mat.Body,0), rock = add('rock',Mat.Granite,Q);
    w.step();
    expect(wood.state[S.VY]).toBeGreaterThan(person.state[S.VY]!);
    expect(person.state[S.VY]).toBeGreaterThan(0);
    expect(rock.state[S.VY]).toBeLessThan(0);
    const before = wood.state.slice();
    setMaterial(Mat.Wood,{density:3200});
    w.step();
    expect(wood.state[S.VY]).toBeLessThan(before[S.VY]!);
    w.hold(wood.id);
    w.rewind(1);
    expect(wood.state).toEqual(before);
  });

  it('conserves cell sums and changes damping when viscosity is updated live', () => {
    const run = (viscosity:number) => {
      const w = new LocalTimeWorld();
      const e = w.add({id:'sea',kind:'fluid',...at,cols:11,rows:11,cellSize:Q});
      w.splash(e.id,0,0,Q>>2);
      setMaterial(Mat.Sea,{viscosity});
      advance(w,18);
      let h=0,v=0,energy=0;
      for (let i=S.CELLS;i<e.liquidOffset;i+=2) {
        h+=e.state[i]!; v+=e.state[i+1]!;
        energy+=e.state[i]! ** 2 + e.state[i+1]! ** 2;
      }
      expect([h,v]).toEqual([0,0]);
      const frame=e.state.slice();
      w.hold(e.id);
      w.rewind(18);
      expect(e.state.slice(S.CELLS).some(Boolean)).toBe(false);
      w.play(18);
      expect(e.state).toEqual(frame);
      return energy;
    };
    expect(run(15000)).toBeLessThan(run(12));
  });

  it('uses mass and friction, absorbs a nonelastic impact and preserves locked ground', () => {
    const w = new LocalTimeWorld();
    const obj = w.add({id:'box',matId:Mat.Wood,kind:'dynamic',...at,halfX:Q>>1,halfZ:Q>>1,halfHeight:Q>>1});
    expect(massQ16(obj)).toBe(650*Q);
    expect(w.force(obj.id,650*30*Q,0,0)).toBe(true);
    expect(obj.state[S.VX]).toBe(Q>>1);
    const grain = material(Mat.Wood);
    setMaterial(Mat.Wood,{friction_static:0,friction_dyn:0,restitution:0});
    w.drive(obj.id,{y:Q>>1,vx:Q,vy:-Q});
    w.step(); w.step();
    expect(obj.state[S.VY]).toBe(0);
    expect(obj.state[S.VX]).toBe(Q);
    setMaterial(Mat.Wood,{friction_static:grain.friction_static,friction_dyn:grain.friction_dyn});
    w.step();
    expect(obj.state[S.VX]).toBeLessThan(Q);
    setMaterial(Mat.Wood,{flags:Protection.PINNED});
    const snapshot = obj.state.slice();
    expect(w.force(obj.id,Q,0,0)).toBe(false);
    advance(w,60);
    expect(obj.state).toEqual(snapshot);
  });

  it('keeps a guardian protected, detaches its own charm at the threshold and restores either cursor exactly', () => {
    const w = new LocalTimeWorld();
    const dog = w.add({id:'guardian:sol',kind:'kinematic',external:true,...at,matId:Mat.Body});
    const charm = (root:string) => w.add({id:'accessory:'+root,attachedTo:root,kind:'dynamic',external:true,
      ...at,y:Q*2,matId:Mat.Accessory,solid:false,radius:Q>>3});
    const a = charm(dog.id), b=charm('guardian:neighbor');
    const home = a.state.slice();
    w.strike(dog.id,1499);
    w.step();
    expect(a.detached).toBe(false);
    expect(dog.state[S.RECOIL_X]).toBeGreaterThan(0);
    expect(dog.state[S.DEFORM]).toBeGreaterThan(0);
    expect(dog.destroyed).toBe(false);
    w.strike(dog.id,1500);
    w.step();
    const kicked = a.state.slice();
    const compressed = dog.state.slice();
    expect(a.detached).toBe(true);
    expect(a.solid).toBe(true);
    expect(a.destroyed).toBe(false);
    expect(b.detached).toBe(false);
    expect(a.state[S.VX]).toBeGreaterThan(0);
    expect(w.drive(a.id,at)).toBe(false);
    advance(w,60);
    expect(a.state[S.X]).toBeGreaterThan(kicked[S.X]!);
    expect(dog.state[S.DEFORM]).toBe(0);
    expect(dog.state[S.RECOIL_X]).toBe(0);
    expect(dog.state[S.FLAGS]).toBe(0);
    w.hold(dog.id);
    w.rewind(60);
    expect(dog.state).toEqual(compressed);
    expect(a.detached).toBe(true);
    w.play(60); w.release();
    w.hold(a.id);
    w.rewind(60);
    expect(a.state).toEqual(kicked);
    w.rewind(1);
    expect(a.detached).toBe(false);
    expect(a.state).toEqual(home);
    w.release();
    expect(w.drive(a.id,{x:17})).toBe(true);
    w.step();
    expect(a.state[S.X]).toBe(17);
    w.damage(dog.id,Q);
    w.drive(dog.id,{damage:Q,flags:F.DESTROYED,deform:Q});
    advance(w,120);
    expect(dog.state[S.DAMAGE]).toBe(0);
    expect(dog.destroyed).toBe(false);
    expect(dog.state[S.DEFORM]).toBe(0);
  });

  it('branches mid-compression without permanent strain and keeps ordinary fracture thresholds live', () => {
    const w = new LocalTimeWorld();
    const b = w.add({id:'body',matId:Mat.Body,kind:'dynamic',...at,gravity:0});
    const glass = w.add({id:'glass',matId:Mat.Glass,kind:'static',...at,x:-10*Q});
    w.strike(b.id,65535);
    advance(w,4);
    const past = b.state.slice();
    expect(b.state[S.VX]).toBeGreaterThan(0);
    advance(w,16);
    const after = b.state.slice();
    w.hold(b.id); w.rewind(16);
    expect(b.state).toEqual(past);
    w.release(); advance(w,16);
    expect(b.state).toEqual(after);
    expect(b.state[S.DEFORM]).toBe(0);
    w.strike(glass.id,5999);
    expect(glass.destroyed).toBe(false);
    setMaterial(Mat.Glass,{fracture_limit:5500});
    w.strike(glass.id,5999); w.step();
    expect(glass.destroyed).toBe(true);
    w.hold(glass.id); w.rewind();
    expect(glass.destroyed).toBe(false);
  });
});
