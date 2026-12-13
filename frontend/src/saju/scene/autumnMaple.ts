import { buildMortonBlasFromVertexColored, packLinearRgbToSrgb8, type PackedMortonBlas } from 'thousand/eye';
import { gearCos, gearHypot, gearSin } from 'thousand/gear';
import { rng } from './noise';

type P = [number, number, number];
type Vertex = { p: P; n: P; color: number };
const polar = (a: P, angle: number, radius: number, lift: number): P =>
  [a[0] + gearCos(angle) * radius, a[1] + lift, a[2] + gearSin(angle) * radius];
const unit = (x: number, y: number, z: number): P => {
  const l = gearHypot(x, y, z);
  return [x / l, y / l, z / l];
};
const mix = (a: P, b: P, t: number): P =>
  [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

// Five lobes and the intervening sinuses. The folded fan joins at the
// petiole, so shadows and the outline are geometric even at grazing angles.
const outline = [
  [0, -.26], [.65, -.15], [.37, .09], [.93, .56], [.30, .4],
  [0, 1.12], [-.3, .4], [-.93, .56], [-.37, .09], [-.65, -.15],
] as const;
export const MAPLE_LEAVES = 11 * 5 * 4 * 20;
let cache: PackedMortonBlas | undefined;

export function autumnMaple(wood: number, foliage: number): PackedMortonBlas {
  if (cache) return cache;
  const random = rng(0xa9ce12);
  const capacity = MAPLE_LEAVES * outline.length + 4800;
  const positions = new Float32Array(capacity * 9);
  const normals = new Float32Array(capacity * 9);
  const colors = new Uint32Array(capacity * 3);
  const mats = new Uint8Array(capacity);
  let triangles = 0;
  function triangle(a: Vertex, b: Vertex, c: Vertex, mat: number) {
    let v = triangles * 3;
    for (const pt of [a, b, c]) {
      positions.set(pt.p, v * 3);
      normals.set(pt.n, v * 3);
      colors[v++] = pt.color;
    }
    mats[triangles++] = mat;
  }
  // Tapered bark rings oriented perpendicular to each bough. The ends
  // overlap at the forks so even the thin sun-facing twigs cast shadows.
  function limb(a: P, b: P, r: number, s: number, sides: number) {
    const [x, y, z] = unit(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const u = Math.abs(y) > .9 ? unit(y, -x, 0) : unit(-z, 0, x);
    const v: P = [y * u[2] - z * u[1], z * u[0] - x * u[2], x * u[1] - y * u[0]];
    const rings: [Vertex, Vertex][] = [];
    for (let i = 0; i < sides; i++) {
      const angle = i * 2 * Math.PI / sides;
      const ca = gearCos(angle), sa = gearSin(angle);
      const n: P = [ca*u[0]+sa*v[0], ca*u[1]+sa*v[1], ca*u[2]+sa*v[2]];
      const value = .61 + random() * .48;
      const color = packLinearRgbToSrgb8(.14 * value, .065 * value, .038 * value, 214);
      const ring = (p: P, t: number): Vertex =>
        ({ p: [p[0] + n[0] * t, p[1] + n[1] * t, p[2] + n[2] * t], n, color });
      rings.push([ring(a, r), ring(b, s)]);
    }
    for (let i = 0; i < sides; i++) {
      const [p, q] = rings[i]!, [l, m] = rings[(i + 1) % sides]!;
      triangle(p, l, q, wood); triangle(l, m, q, wood);
    }
  }
  function leaf(at: P, angle: number, amber: number) {
    const dx = gearCos(angle), dz = gearSin(angle);
    const slope = random() * 1.08 - .68, roll = random() * .7 - .35;
    const size = .15 + random() * .065;
    const red = (.54 + random() * .27) * Math.min(1, .50 + at[1] * .11);
    const green = red * (.067 + amber * amber * .295);
    const tint = (k: number) => packLinearRgbToSrgb8(red * k, green * k, red * .024 * k, 214);
    const base = (x: number, z: number, fold: number, color: number): Vertex => {
      const sx = slope - .45 * z, sz = roll - .56 * x;
      return {
        p: [at[0] + size * (dx*z - dz*x), at[1] + size * (slope*z + roll*x + fold),
          at[2] + size * (dz*z + dx*x)],
        n: unit(-sx*dx + sz*dz, 1.86, -sx*dz - sz*dx), color,
      };
    };
    const heart = base(0, 0, 0, tint(1.12));
    const edge = outline.map(([x, z], i) =>
      base(x, z, -.24 * (x*x + z*z), tint(i % 2 ? 1.04 : .92)));
    for (let i = 0; i < edge.length; i++) triangle(heart, edge[i]!, edge[(i + 1) % edge.length]!, foliage);
  }
  const trunk: P[] = [[0,-.12,0],[-.065,.37,.03],[.065,1.2,.04],[-.13,2.08,-.06],
    [.04,2.91,-.1],[-.16,3.78,.08]];
  const radius = [.305, .207, .167, .131, .092, .048];
  for (let i = 1; i < trunk.length; i++) limb(trunk[i-1]!, trunk[i]!, radius[i-1]!, radius[i]!, 11);
  for (let i = 0; i < 7; i++) limb(trunk[1]!, polar(trunk[0]!, i * .898, .55 + random()*.32, .07), .107, .042, 6);
  for (let j = 0; j < 11; j++) {
    const row = j * .37;
    const seg = Math.floor(row) + 1;
    const start = mix(trunk[seg]!, trunk[seg + 1]!, row % 1);
    const bearing = j * 2.399963 + random() * .34;
    const spread = 1.48 - .094 * j + random() * .31;
    const bend = polar(start, bearing - .18, spread * .43, .68 + random() * .27);
    const end = polar(bend, bearing + .19, spread * .57, .38 + random() * .32);
    limb(start, bend, .116 - .006 * j, .056, 7);
    limb(bend, end, .064, .029, 6);
    for (let k = 0; k < 5; k++) {
      const fork = mix(bend, end, .16 + k * .21);
      const az = bearing + (k % 2 ? 1 : -1) * (1.56 - .30 * k);
      const branch = polar(fork, az, .60 + random() * .39, random() * .75 - .32);
      limb(fork, branch, .042, .013, 5);
      const amber = random();
      for (let n = 0; n < 4; n++) {
        const root = mix(fork, branch, .28 + n * .24);
        const theta = az + (n % 2 ? 1 : -1) * (1.27 - .21 * n);
        const bud = polar(root, theta, .36 + random()*.29, random() * .69 - .32);
        limb(root, bud, .014, .005, 3);
        for (let k = 0; k < 20; k++) {
          leaf(mix(root, bud, .08 + k * .048), theta + k * 2.399963, .66 * amber + .34 * random());
        }
      }
    }
  }
  cache = buildMortonBlasFromVertexColored(positions, normals, colors, mats, triangles, true);
  return cache;
}
