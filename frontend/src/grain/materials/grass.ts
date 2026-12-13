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
export function grassBasis(r: TlasInstanceDesc['rotQ14'], bend: number): Basis {
  if (!bend) return [...r];
  const x = bend << 1;
  const a = mul(x, x);
  const b = mul(a, a);
  const c = mul(a, b);
  const d = mul(b, b);
  const y = unit - ((64 * a + 16 * b + 8 * c + 5 * d + 64) >> 7);
  return [
    mul(y, r[0]) + mul(x, r[3]), mul(y, r[1]) + mul(x, r[4]), mul(y, r[2]) + mul(x, r[5]),
    mul(y, r[3]) - mul(x, r[0]), mul(y, r[4]) - mul(x, r[1]), mul(y, r[5]) - mul(x, r[2]),
    r[6], r[7], r[8],
  ];
}

// Each field sample already contains the material-dependent displacement.
// Projection consumes it directly. It never integrates a second wind clock.
export class GrassMotion {
  private scene: object | null = null;
  private source?: readonly Tuft[];
  private slots: Tuft[] = [];
  private applied = new Int16Array();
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
      if (detached?.has(tuft.index)) {
        if(this.applied[i]!==-32768)engine.setDynamicInstancePose(tuft.index,[tx,-2048,tz],[...rotQ14]);
        this.applied[i]=-32768;
        continue;
      }
      const raw = tick===0?0:sample(tx, tz);
      const magnitude = raw < 0 ? -raw : raw;
      const level = magnitude >= 4096 ? 4096 : (magnitude + 16) & -32;
      const bend = raw < 0 ? -level : level;
      if (this.applied[i] === bend) continue;
      // The existing TLAS stores scale and its reciprocal. Supplying only
      // translation and orientation preserves both stored integers exactly.
      engine.setDynamicInstancePose(tuft.index, [tx, ty, tz], grassBasis(rotQ14, bend));
      this.applied[i] = bend;
    }
  }
}
