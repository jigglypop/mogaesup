import { gearHypot } from 'thousand/gear';
import { BufferAttribute } from 'thousand/scene';
import type { Build, V3 } from './build';
import { noise3 } from './noise';

type Lobe = { at: V3; radius: V3; tint: V3; start: number; stride: number; rows: number };

// The original plant builder batches the inner volumes of tree crowns and bushes by finish.
// Accept only complete latitude grids from those batches; leave other geometry untouched.
export function fillCrownInteriors(build: Build): void {
  if (!build.sprigs.some(s => s.kind === 'leaf' || s.kind === 'puff')) return;
  for (const { look, geometry } of build.meshes) {
    if (!look || !('finish' in look) || look.finish.surface !== 'plain' ||
        look.finish.rough !== 0.95 || look.finish.glow || !geometry.index) continue;
    const pos = geometry.getAttribute('position');
    const rgb = geometry.getAttribute('color');
    if (!pos || !rgb) continue;
    const lobes: Lobe[] = [];
    let start = 0;
    while (start < pos.count) {
      const y = pos.getY(start);
      let stride = 1;
      while (stride <= 15 && start + stride < pos.count && pos.getY(start + stride) === y) stride++;
      if (stride !== 9 && stride !== 13 && stride !== 15) break;
      const rows = stride === 9 ? 7 : stride === 13 ? 9 : 11;
      const end = start + rows * stride;
      if (end > pos.count) break;
      const x = pos.getX(start), z = pos.getZ(start);
      const ry = (y - pos.getY(end - 1)) * 0.5;
      const mid = start + (rows >> 1) * stride;
      const radius = gearHypot(pos.getX(mid) - x, pos.getZ(mid) - z);
      if (ry <= 0 || radius <= 0 || gearHypot(pos.getX(end - 1) - x, pos.getZ(end - 1) - z) > 1e-4) break;
      lobes.push({
        at: [x, y - ry, z], radius: [radius, ry, radius],
        tint: [rgb.getX(start), rgb.getY(start), rgb.getZ(start)],
        start, stride, rows,
      });
      start = end;
    }
    if (start !== pos.count || lobes.length === 0) continue;
    const indices = geometry.index.array;
    const triangles = lobes.reduce((n, lobe) => n + 2 * (lobe.stride - 1) * (lobe.rows - 2), 0);
    if (triangles * 3 !== indices.length) continue;

    // Preserve each lobe's closed shell. Disconnected, radial leaf cards expose
    // the unlit inside of a crown through subpixel gaps as the view changes.
    // The outer sprigs supply the small leaves. Keep colour variation here
    // on the scale of a branch and sample identical points at poles and seams.
    const normals = geometry.getAttribute('normal');
    for (const { at, radius, tint, start, stride, rows } of lobes) {
      const seed = Math.round(at[0] * 9381) ^ Math.round(at[2] * 12835) ^ Math.round(at[1] * 51423);
      for (let row = 0; row < rows; row++) {
        const first = start + row * stride;
        const pole = row === 0 || row === rows - 1;
        for (let col = 0; col < stride; col++) {
          const i = first + col;
          if (col > 0 && (pole || col === stride - 1)) {
            for (const a of [pos, normals, rgb]) a.setXYZ(i, a.getX(first), a.getY(first), a.getZ(first));
            continue;
          }
          const x = pole ? 0 : (pos.getX(i) - at[0]) / radius[0];
          const y = (pos.getY(i) - at[1]) / radius[1];
          const z = pole ? 0 : (pos.getZ(i) - at[2]) / radius[2];
          const clump = noise3(x * 1.9, y * 1.9, z * 1.9, seed) - 0.5;
          const extent = 1.06 + clump * 0.28;
          pos.setXYZ(i, at[0] + x * radius[0] * extent, at[1] + y * radius[1] * extent, at[2] + z * radius[2] * extent);
          const ny = y * radius[0] / radius[1];
          const len = gearHypot(x, ny, z) || 1;
          normals.setXYZ(i, x / len, ny / len, z / len);
          // Outer rosettes already carry the sunlit palette. Keep shadow depth at their base.
          const light = (stride === 9 ? .91 : 1.08) + .21 * y + .23 * clump;
          rgb.setXYZ(i, Math.min(1, tint[0] * light), Math.min(1, tint[1] * light), Math.min(1, tint[2] * light));
        }
      }
    }

    // Expand the original winding once, after all shared vertices agree.
    for (const name of ['position', 'normal', 'color'] as const) {
      const src = geometry.getAttribute(name);
      const dst = new BufferAttribute(new Float32Array(indices.length * 3), 3);
      for (let i = 0; i < indices.length; i++) {
        const v = indices[i]!;
        dst.setXYZ(i, src.getX(v), src.getY(v), src.getZ(v));
      }
      geometry.setAttribute(name, dst);
    }
    geometry.setIndex(null);
    geometry.deleteAttribute('uv');
  }
}
