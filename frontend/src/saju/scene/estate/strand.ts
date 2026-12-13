import { gearCos, gearHypot, gearSin } from 'thousand/gear';
import { buildMortonBlasFromVertexColored, packLinearRgbToSrgb8, type PackedMortonBlas } from 'thousand/eye';
import { noise2, rng } from '../noise';
import type { EstateSite } from './site';

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Match the two Q10 triangles in each 25 cm cell, including their diagonal.
 * Sampling the continuous height function instead can float grains over the lip. */
export function buildStrand(site: EstateSite) {
  const b = site.beach;
  const left = Math.floor(b.x - 16), back = Math.floor(b.z - 16);
  const stride = 133;
  const heights = new Float32Array(stride * stride).fill(NaN);
  const cover = new Float32Array(heights.length), shore = new Float32Array(heights.length);
  function corner(i: number, j: number) {
    const k = j * stride + i;
    if (Number.isNaN(heights[k])) {
      const x = left + i * .25, z = back + j * .25;
      heights[k] = Math.round(site.height(x, z) * 1024) / 1024;
      cover[k] = site.sand(x, z);
      shore[k] = site.shore(x, z);
    }
    return k;
  }
  function sample(x: number, z: number) {
    const px = (x-left)*4, pz = (z-back)*4;
    const i = Math.floor(px), j = Math.floor(pz);
    const fx = px-i, fz = pz-j;
    const invert = fx + fz > 1;
    const a = invert ? corner(i+1, j+1) : corner(i, j);
    const c = corner(i+1, j), d = corner(i, j+1);
    const wc = invert ? 1-fz : fx, wd = invert ? 1-fx : fz;
    const value = (field: Float32Array) => field[a]!*(1-wc-wd) + field[c]!*wc + field[d]!*wd;
    return [value(heights), value(cover), value(shore)] as const;
  }

  const random = rng(site.estate.seed ^ 0x97f2);
  const stones = [];
  for (const [u, v, scale] of [
    [-6.61,.12,.94], [-5.68,.49,.48], [-7.55,.65,.53], [-6.05,-.26,.34], [-7.07,1.04,.24],
    [5.62,1.94,.82], [6.34,2.23,.57], [5.01,1.56,.48], [6.82,2.76,.31], [5.15,2.59,.23],
  ] as const) {
    const [x, z] = site.beachPoint(u, v);
    const [y, sandy] = sample(x, z);
    if (sandy < .44 || y < -.44 || site.path(x,z).share > .2) continue;
    stones.push({ x, y: y - scale * .095, z, u, v, scale, yaw: random() * 6.28 });
  }

  // Shared by the material and individual grains. u spans -10..10 m along
  // the shore and v spans -2..10 m inland. Include the submerged swash zone.
  const grid = new Float32Array(4 + 257 * 257 * 4);
  grid.set([b.x, b.z, b.sin, b.cos]);
  for (let j = 0; j <= 256; j++) for (let i = 0; i <= 256; i++) {
    const u = i * (20/256) - 10, v = j * (12/256) - 2;
    const [x, z] = site.beachPoint(u, v);
    const [h, sandy, distance] = sample(x,z);
    // Local ambient occlusion near the stones, canvas pole and board rail.
    let shade = 1 - .26 * smooth(.45,0,(u+3.1)**2 + (v-4.4)**2);
    shade *= 1 - .31 * smooth(.32,0,Math.max(Math.abs(u)-1.45,0)**2 + (v-3.65)**2);
    for (const stone of stones) {
      const d2 = ((u-stone.u)**2 + (v-stone.v)**2) / (stone.scale * stone.scale);
      shade *= 1 - .53 * smooth(1.47,.14,d2);
    }
    const k = 4 + (j*257 + i)*4;
    grid[k] = h;
    grid[k+1] = sandy * smooth(-.50,-.32,h);
    grid[k+2] = shade;
    grid[k+3] = distance;
  }
  return { grid, stones };
}

const stoneForms: PackedMortonBlas[] = [];
export function beachStone(variant: number, material: number): PackedMortonBlas {
  const cached = stoneForms[variant];
  if (cached) return cached;
  const cols = 24, rows = 14;
  const count = (rows-1) * cols * 2;
  const positions = new Float32Array(count*9), normals = new Float32Array(count*9);
  const colors = new Uint32Array(count*3);
  const mats = new Uint8Array(count).fill(material);
  const tall = [.71, .43, .59][variant]!, depth = [.72, .83, .64][variant]!;
  function point(i: number, j: number) {
    const lon = i * 2 * Math.PI / cols, lat = (j / rows - .5) * Math.PI;
    const x = gearCos(lat) * gearCos(lon), z = gearCos(lat) * gearSin(lon), y = gearSin(lat);
    const wear = noise2(x*2.1+y*.8,z*1.8-y*.6,variant+54);
    const r = .88 + .17*wear + .085*x*y;
    const l = gearHypot(x, y/tall, z/depth);
    const grey = (.134 + .075*wear + variant*.026) * (.66 + .34 * smooth(.02,.68,y));
    return {
      p: [r*x+.12*y, tall*(r*y+.08*x), depth*r*z],
      n: [x/l, y/tall/l, z/depth/l],
      color: packLinearRgbToSrgb8(grey*1.1, grey, grey*.89, 190),
    };
  }
  let cursor = 0;
  function face(...points: ReturnType<typeof point>[]) {
    for (const pt of points) {
      positions.set(pt.p, cursor*3);
      normals.set(pt.n, cursor*3);
      colors[cursor++] = pt.color;
    }
  }
  for (let j=0; j<rows; j++) for (let i=0; i<cols; i++) {
    const a=point(i,j), b=point(i+1,j), c=point(i,j+1), d=point(i+1,j+1);
    if (j>0) face(a,c,b);
    if (j<rows-1) face(c,d,b);
  }
  return stoneForms[variant] = buildMortonBlasFromVertexColored(positions,normals,colors,mats,count,true);
}
