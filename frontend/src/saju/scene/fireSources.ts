import type { Life, V3 } from './build';
import type { VisualTime } from '../../grain/rewind/visual';

/** World metres. Scale is the length authored with the builder's burner. */
export type FireSource = { x: number; y: number; z: number; scale: number };

export function collectFire(out: FireSource[], lives: readonly Life[], offset: V3) {
  for (const life of lives) {
    if (life.kind !== 'fire') continue;
    const [x, y, z] = life.at;
    out.push({x:x+offset[0], y:y+offset[1], z:z+offset[2], scale:life.scale ?? 1});
  }
}

export function placeFire(out: FireSource[], local: readonly FireSource[], x: number, z: number) {
  for (const f of local) out.push({...f, x:f.x+x, z:f.z+z});
}

// The visual traversal already ran for the body and its children. Apply the
// same motion correction as the actor mesh on drag, damage and rewind.
export function movingFire(out: FireSource[], visual: Pick<VisualTime,'burners'|'link'>) {
  for (const marker of visual.burners) {
    let parent: typeof marker | null = marker;
    while (parent?.visible) parent = parent.parent;
    if (parent) continue;
    const m = marker.matrixWorld.elements;
    const scale = Number(marker.userData['flameScale']) * Math.hypot(m[0]!, m[1]!, m[2]!);
    const x = m[12]!, y = m[13]!, z = m[14]!;
    const a = visual.link(marker)?.adjustment?.elements;
    if (!a) out.push({x,y,z,scale});
    else out.push({
      x:a[0]!*x+a[4]!*y+a[8]!*z+a[12]!,
      y:a[1]!*x+a[5]!*y+a[9]!*z+a[13]!,
      z:a[2]!*x+a[6]!*y+a[10]!*z+a[14]!,
      scale:scale*Math.hypot(a[0]!,a[1]!,a[2]!),
    });
  }
}

/** Conservative sphere frustum test. A cold island dispatches no fire work. */
export function fireVisible(f: FireSource, clip: Float32Array) {
  if (!(f.scale > 0)) return false;
  const y=f.y+1.07*f.scale;
  const w=clip[3]!*f.x+clip[7]!*y+clip[11]!*f.z+clip[15]!;
  if (w < -2*f.scale) return false;
  for (let j=0;j<2;++j) {
    const a=clip[j]!, b=clip[j+4]!, c=clip[j+8]!;
    const q=a*f.x+b*y+c*f.z+clip[j+12]!;
    if (Math.abs(q) > w+2*f.scale*(1+Math.hypot(a,b,c))) return false;
  }
  return true;
}
