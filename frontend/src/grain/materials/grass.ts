import type { CeOpticsWorldEngine, TlasInstanceDesc } from 'thousand/eye';

type Tuft = { readonly index: number; readonly pose: TlasInstanceDesc; readonly hidden: boolean };
type Motion = Pick<CeOpticsWorldEngine, 'setDynamicInstancePose'>;
type Basis = [number, number, number, number, number, number, number, number, number];
type Sample = (xQ10: number, zQ10: number) => number;

const unit = 16384;
const mul = (a: number, b: number) => (Math.imul(a, b) + 8192) >> 14;

// A bounded lateral deflection in the world X direction. The vertical
// correction keeps both basis lengths within one Q14 step at full bend.
// Left composition retains each tuft's authored heading and local origin.
export function grassBasis(r: TlasInstanceDesc['rotQ14'], bend: number, out:Basis=[0,0,0,0,0,0,0,0,0]): Basis {
  if(!bend){
    for(let k=0;k<9;k++)out[k]=r[k]!;
    return out;
  }
  const x = bend << 1;
  const a = mul(x, x);
  const b = mul(a, a);
  const c = mul(a, b);
  const d = mul(b, b);
  const y = unit - ((64 * a + 16 * b + 8 * c + 5 * d + 64) >> 7);
  for(let k=0;k<3;k++){
    out[k]=mul(y,r[k]!)+mul(x,r[k+3]!);
    out[k+3]=mul(y,r[k+3]!)-mul(x,r[k]!);
    out[k+6]=r[k+6]!;
  }
  return out;
}

// Each field sample already contains the material-dependent displacement.
// Projection consumes it directly. It never integrates a second wind clock.
export class GrassMotion {
  private scene: object | null = null;
  private source?: readonly Tuft[];
  private slots: Tuft[] = [];
  private applied = new Int16Array();
  // setDynamicInstancePose copies the three coordinates and nine rotation
  // entries into the TLAS synchronously, before the next slot is sampled.
  private readonly origin:[number,number,number]=[0,0,0];
  private readonly basis:Basis=[0,0,0,0,0,0,0,0,0];
  private last = -1;

  sync(engine: Motion, scene: object | null, grass: readonly Tuft[], tick: number, sample: Sample, exact=false, detached?:ReadonlySet<number>) {
    if (scene !== this.scene || grass !== this.source) {
      this.scene = scene;
      this.source = grass;
      this.slots = grass.slice().sort((a,b) => a.index - b.index);
      this.applied = new Int16Array(grass.length);
      this.last = tick;
      if(!exact)return;
    }
    if (!scene || (!exact&&(!tick || (tick & 3) || this.last === tick))) return;
    this.last = tick;
    for (let i = 0; i < this.slots.length; i++) {
      const tuft = this.slots[i]!;
      if (tuft.hidden) {
        this.applied[i] = 0;
        continue;
      }
      const { tx, ty, tz, rotQ14 } = tuft.pose;
      const removed=detached?.has(tuft.index);
      const raw = tick===0||removed?0:sample(tx, tz);
      const magnitude = raw < 0 ? -raw : raw;
      const level = magnitude >= 4096 ? 4096 : (magnitude + 16) & -32;
      const bend = raw < 0 ? -level : level;
      const state=removed?-32768:bend;
      if (this.applied[i] === state) continue;
      // The existing TLAS stores scale and its reciprocal. Supplying only
      // translation and orientation preserves both stored integers exactly.
      this.origin[0]=tx;this.origin[1]=removed?-2048:ty;this.origin[2]=tz;
      engine.setDynamicInstancePose(tuft.index,this.origin,grassBasis(rotQ14,bend,this.basis));
      this.applied[i] = state;
    }
  }
}
