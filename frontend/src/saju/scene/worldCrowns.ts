import { gearCos, gearHypot, gearSin, gearSqrt } from 'thousand/gear';
import { BufferAttribute } from 'thousand/three';
import type { Build, V3 } from './build';
import { rng } from './noise';

type Lobe = { at: V3; radius: V3; tint: V3; leaves: number };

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
      if (stride !== 13 && stride !== 15) break;
      const rows = stride === 13 ? 9 : 11;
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
        leaves: (stride - 1) * (rows - 2),
      });
      start = end;
    }
    if (start !== pos.count || lobes.length === 0) continue;
    const count = lobes.reduce((n, lobe) => n + lobe.leaves, 0);
    if (count * 6 !== geometry.index.count) continue;
    const positions = new Float32Array(count * 18);
    const normals = new Float32Array(count * 18);
    const colors = new Float32Array(count * 18);
    let i = 0;
    for (const { at, radius, tint, leaves } of lobes) {
      const random = rng(Math.round(at[0] * 9381) ^ Math.round(at[2] * 12835) ^ Math.round(at[1] * 51423));
      const phase = random() * Math.PI * 2;
      for (let j = 0; j < leaves; j++) {
        const h = (j + random()) * 2 / leaves - 1;
        const az = phase + j * 2.399963 + (random() - 0.5) * 0.27;
        const dx = gearCos(az), dz = gearSin(az);
        const spread = gearSqrt(1 - h * h);
        const extent = 0.82 + 0.23 * random() + 0.11 * gearSin(4 * az + h * 3 + phase);
        const pivot = 0.55 + random() * 0.18;
        const pitch = random() * 0.37 - 0.16;
        const width = 0.19 + 0.13 * random();
        const tip = 0.68 + random() * 0.38;
        const brightness = (1.25 + random() * 0.96) * (1 + h * 0.19);
        const point = (r: number, w: number, dy: number, light: number, side: number) => {
          const reach = r * spread * extent;
          const nx = dx * (0.6 - pitch) - dz * side;
          const ny = 0.58 + h * 0.83;
          const nz = dz * (0.6 - pitch) + dx * side;
          const len = gearHypot(nx, ny, nz);
          positions[i] = at[0] + (reach * dx - w * dz) * radius[0];
          positions[i + 1] = at[1] + (h * r * extent + dy) * radius[1];
          positions[i + 2] = at[2] + (reach * dz + w * dx) * radius[2];
          normals[i] = nx / len;
          normals[i + 1] = ny / len;
          normals[i + 2] = nz / len;
          colors[i] = Math.min(1, tint[0] * brightness * light);
          colors[i + 1] = Math.min(1, tint[1] * brightness * light);
          colors[i + 2] = Math.min(1, tint[2] * brightness * light);
          i += 3;
        };
        for (const side of [-1, 1]) {
          const fold = side * 0.23;
          point(side === 1 ? 0.1 : 1.06, 0, side === 1 ? 0 : pitch, side === 1 ? 0.32 : 1.12, fold);
          point(pivot, width * side, pitch * 0.5 + 0.08, tip, fold);
          point(side === 1 ? 1.06 : 0.1, 0, side === 1 ? pitch : 0, side === 1 ? 1.12 : 0.32, fold);
        }
      }
    }
    geometry.setIndex(null);
    geometry.deleteAttribute('uv');
    geometry.setAttribute('position', new BufferAttribute(positions, 3));
    geometry.setAttribute('normal', new BufferAttribute(normals, 3));
    geometry.setAttribute('color', new BufferAttribute(colors, 3));
  }
}
