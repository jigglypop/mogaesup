import { gearCos, gearHypot, gearSin, gearSqrt } from 'thousand/gear';
import { buildMortonBlasFromVertexColored, UNIT_Q14, WMAT_GRASS, type OpticsTriCPU } from 'thousand/eye';
import { rng } from './noise';

type P = [number, number, number];
type Vertex = { p: P; n: P; uv: [number, number] };
const TAU = Math.PI * 2;

function unit(x: number, y: number, z: number): P {
  const k = UNIT_Q14 / gearHypot(x, y, z);
  return [Math.round(x * k), Math.round(y * k), Math.round(z * k)];
}

// Six separate blades grow from each of eight little fans. Two bends
// along each ribbon let the tip curl outwards over the sunlit shoulder.
export const MEADOW_BLADES = 48;
export function meadowTuft(variant = 0): OpticsTriCPU[] {
  const random = rng(0x6b843 + variant * 7919);
  const tris: OpticsTriCPU[] = [];
  function emit(a: Vertex, b: Vertex, c: Vertex) {
    const ax = b.p[0] - a.p[0], ay = b.p[1] - a.p[1], az = b.p[2] - a.p[2];
    const bx = c.p[0] - a.p[0], by = c.p[1] - a.p[1], bz = c.p[2] - a.p[2];
    tris.push({
      v0: a.p, v1: b.p, v2: c.p, matId: WMAT_GRASS, smooth: true,
      normalQ14: unit(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx),
      vn0Q14: a.n, vn1Q14: b.n, vn2Q14: c.n,
      uv0Q12: a.uv, uv1Q12: b.uv, uv2Q12: c.uv,
    });
  }
  const fans = Array.from({ length: 8 }, (_, i) => {
    const az = i * 2.399963 + (random() - .5) * .65;
    const r = 375 * gearSqrt((i + random()) / 8);
    return { x: r * gearCos(az), z: r * gearSin(az), az: random() * TAU };
  });
  for (let i = 0; i < MEADOW_BLADES; i++) {
    const short = i >= 6;
    const fan = fans[i % fans.length]!;
    const dir = fan.az + Math.floor(i / fans.length) * TAU / 6 + (random() - .5) * .62;
    const dx = gearCos(dir), dz = gearSin(dir);
    const spread = 27 + random() * 58;
    const x = fan.x + dx * spread, z = fan.z + dz * spread;
    const r = gearHypot(x,z);
    const height = (short ? 354 + random() * 407 - r * .09 : 818 + random() * 263 - r * .17) / 3;
    const reach = short ? 85 + random() * 97 : 138 + random() * 96;
    const width = (short ? 12 + random() * 12 : 14 + random() * 13) * 2.5;
    const twist = (random() - .5) * 1.26;
    const exposure = Math.round((short ? 2600 : 3310) + random() * 780);
    const rootDepth = 39 + .09 * r;
    // Q10 root penetrates the ground; Q12 v drives ambient occlusion,
    // transmittance and chlorophyll tint in the native grass material.
    function at(t: number, side: number): Vertex {
      const bend = t * t;
      const a = dir + twist * t;
      const tx = -gearSin(a), tz = gearCos(a);
      const w = side * width * (1 - .35*t - bend*.53);
      const f = reach * (.09 * t + .91 * bend);
      const slope = reach * (.16 + 1.68 * t) / height;
      const nx = -dx + tx * side * .34, ny = .51 + slope, nz = -dz + tz * side * .34;
      const y = height * (t + 1.54 * t * (1-t)) - rootDepth * (1-t) * (1-t);
      return {
        p: [Math.round(x + dx * f + tx * w), Math.round(y),
          Math.round(z + dz * f + tz * w)],
        // Normalize once after mixing a quarter of the blade normal with 75% up.
        n: unit(nx, ny + 3 * gearHypot(nx,ny,nz), nz),
        uv: [2048 + side * 2048, Math.round(t * exposure)],
      };
    }
    const l = at(0, -1), r0 = at(0, 1), tip = at(1, 0);
    const a = at(.35, -1), b = at(.35, 1);
    const c = at(.80, -1), d = at(.80, 1);
    emit(l, r0, a); emit(r0, b, a); emit(a, b, c); emit(b, d, c); emit(c, d, tip);
  }
  return tris;
}

// Three leaves alternate along each slender twig, sharing its slope and
// attachment points. Pine sprays carry paired terminal needles as well.
export function leafSpray(conifer: boolean, material: number) {
  type LeafPoint = { p: P; n: P; light: number };
  const random = rng(conifer ? 0x733f : 0x138b);
  const branches = 3;
  const count = branches * (conifer ? 21 : 20);
  const pos = new Float32Array(count * 9);
  const norm = new Float32Array(pos.length);
  const shade = new Uint32Array(count * 3);
  const materials = new Uint8Array(count).fill(material);
  let index = 0;
  function point(p: P, nx: number, nz: number, light: number): LeafPoint {
    nx*=.49; nz*=.49;
    const length = gearHypot(nx, 1, nz);
    return { p, n: [nx / length, 1 / length, nz / length], light: Math.round(light) };
  }
  function emit(a: LeafPoint, b: LeafPoint, c: LeafPoint) {
    for (const v of [a, b, c]) {
      pos.set(v.p, index * 3);
      norm.set(v.n, index * 3);
      shade[index++] = v.light;
    }
  }
  for (let j = 0; j < branches; j++) {
    const angle = j * TAU / branches + (random() - .5) * .43;
    const dx = gearCos(angle), dz = gearSin(angle);
    const length = .19 + random() * .073;
    const slope = (j % 2 === 0 ? -.29 : .49) + (random() - .5) * .37;
    const w = conifer ? .013 : .017;
    const stem = (t: number, side: number) => point(
      [dx * t * length - dz * w * side, t * slope * length, dz * t * length + dx * w * side],
      -slope * dx * t, -slope * dz * t, 138 + 34 * t);
    const a = stem(0, -1), b = stem(0, 1);
    // A tapered pine twig leaves room for its two terminal needles within 64 triangles.
    const c = stem(1, conifer ? 0 : -.5);
    emit(a, b, c);
    if (!conifer) emit(c, b, stem(1, .5));
    for (const side of [-1, 1, 0]) {
      const t = side === 0 ? 1 : side < 0 ? .21 : .54;
      const root = stem(t, 0);
      const bearing = angle + side * (.82 + random() * .46);
      const x = gearCos(bearing), z = gearSin(bearing);
      const reach = (side ? .253 : .279) * (.85 + random() * .29);
      const width = reach * (conifer ? .25 : .403) * (.86 + random() * .28);
      const lift = slope * .48 + (random() - .54) * .53;
      const fold = (random() - .5) * .46;
      const tint = .89 + random() * .105;
      function blade(u: number, edge: number, light: number): LeafPoint {
        const arch = u * (1 - u);
        const sx = x * reach * u - z * width * edge;
        const sz = z * reach * u + x * width * edge;
        const sy = reach * (u * lift + arch * .69) + width * (edge * fold - Math.abs(edge) * .32);
        const tilt = lift + (.5 - u) * .89;
        const curl = edge * .47 - fold;
        return point([root.p[0] + sx, root.p[1] + sy, root.p[2] + sz],
          -x * tilt - z * curl, -z * tilt + x * curl, light * tint);
      }
      const ridge = blade(.50, 0, 244), tip = blade(1, 0, 249);
      const left = blade(.27,-.76,216), right = blade(.28,.79,217);
      const l = blade(.66 + random()*.08, -.83, 237), r = blade(.63 + random()*.09, .83, 231);
      emit(root,ridge,left);emit(left,ridge,l);emit(l,ridge,tip);
      emit(root,right,ridge);emit(right,r,ridge);emit(r,tip,ridge);
      if (conifer && !side) {
        emit(root, blade(.87, -1.19, 249), blade(.14, -.43, 208));
        emit(root, blade(.14, .43, 208), blade(.87, 1.27, 252));
      }
    }
  }
  return buildMortonBlasFromVertexColored(pos, norm, shade, materials, count, true);
}
