import { Vector2, Vector3, type Color, type Texture } from '../../../grain/scene';
import { abs, color, dot, float, Fn, fwidth, length, Loop, max, min, mix, positionGeometry, sin, smoothstep, texture, uniform, varyingProperty, vec2, vec3 } from '../../../grain/shading';
import { MeshBasicNodeMaterial, MeshStandardNodeMaterial, type Node, type UniformArrayNode } from '../../../grain/surface';

import { DEEP, FALL, FLOOR, MAX_ISLANDS, SHELF_SPREAD, SHELVING, SHOAL } from './shore';

// The lake's bed, seen through the water: pale sand in a shoal about the islands, falling to a floor between them and
// to the open sea's bed beyond, its ripple marks running across the swell's way, weed and stones lying in patches. It
// is drawn as ground is (lit by the sun and the sky, shaded by what stands over it) before the water, which then reads
// it through its own depth (see surface). It is laid about the picture's middle like the surface, a little further on,
// as what lies deeper is seen further off.

type Float = Node<'float'>;
type Vec2 = Node<'vec2'>;
/** Four numbers held for each island, as the shaders read them. */
type PerIsland = UniformArrayNode<'vec4'>;

/** Sand where the light falls on a ripple mark and in its hollow, the weed that grows in beds, and a stone's grey. */
const PAINT = { light: '#e9dab4', hollow: '#cfbb90', weed: '#45705a', stone: '#8d8a7c' } as const;
/** Metres from one ripple mark to the next. */
const MARKS = 0.62;

/** The bed's height `beyond` metres past the nearest island's apron (see shore.bedHeight). */
export const bedHeight = (beyond: Float): Float =>
  float(SHOAL)
    .sub(smoothstep(0, SHELVING, beyond).mul(SHOAL - FLOOR))
    .sub(smoothstep(FALL[0], FALL[1], beyond).mul(FLOOR - DEEP));

/**
 * How far `p0` lies outside the nearest island's waterline square (`out`, see shore.outside) and how far past the
 * nearest apron (`beyond`, see shore.beyondAprons). `shapes` holds each island's middle, the straight half of its side
 * and its corners' radius; `aprons` how wide its apron is all round, how much wider toward its beach, and the way its
 * beach lies from its middle.
 */
export function shores(p0: Vec2, shapes: PerIsland, aprons: PerIsland): { out: Float; beyond: Float } {
  const out = float(1e4).toVar();
  const beyond = float(1e4).toVar();
  Loop(MAX_ISLANDS, ({ i }) => {
    const shape = shapes.element(i);
    const apron = aprons.element(i);
    const from = p0.sub(shape.xy);
    const q = abs(from).sub(shape.z);
    const outside = length(max(q, vec2(0))).add(min(max(q.x, q.y), 0)).sub(shape.w);
    const toward = dot(from.div(max(length(from), 0.001)), apron.zw);
    out.assign(min(out, outside));
    beyond.assign(min(beyond, outside.sub(apron.x).sub(apron.y.mul(smoothstep(Math.cos(SHELF_SPREAD[0]), Math.cos(SHELF_SPREAD[1]), toward)))));
  });
  return { out, beyond };
}

export class Bed {
  readonly material: MeshStandardNodeMaterial | MeshBasicNodeMaterial;
  /** The light the bed lies in where it is not lit as ground is (see `lit`): the sun's from overhead and the sky's. */
  readonly light = uniform(new Vector3(1, 1, 1));
  /** Where the disc's middle lies, and where the ends of its two radii fall from there (see ring). */
  readonly centre = uniform(new Vector2());
  readonly across = uniform(new Vector2(1, 0));
  readonly along = uniform(new Vector2(0, 1));

  /**
   * `shapes` and `aprons` are the islands as the surface reads them; `tile` the lake's foam tile, whose two patterns
   * (veins in red, a broad field in green) the sand is painted from; `swell` the way the swell runs, in radians. `lit`
   * draws it as ground is, in the sun's light and the shade of what stands over it; without it (a phone) it lies in one
   * even light, set with {@link setLight}.
   */
  constructor(shapes: PerIsland, aprons: PerIsland, tile: Texture, swell: number, lit: boolean) {
    const vPlace = varyingProperty('vec3', 'vBedPlace');
    const field = (xz: Vec2, span: number, angle: number) => {
      const [c, s] = [Math.cos(angle), Math.sin(angle)];
      return texture(tile, vec2(xz.x.mul(c).sub(xz.y.mul(s)), xz.x.mul(s).add(xz.y.mul(c))).div(span));
    };

    const laid = Fn(() => {
      const local = positionGeometry.xz;
      const p0 = this.centre.add(this.across.mul(local.x)).add(this.along.mul(local.y)).toVar();
      const { beyond } = shores(p0, shapes, aprons);
      // Past the shoal the sand lies in low banks and hollows.
      const lie = field(p0, 41, 0.7).level(float(0)).g.sub(0.5).mul(smoothstep(1, 8, beyond)).mul(0.6);
      vPlace.assign(vec3(p0, beyond));
      return vec3(p0.x, bedHeight(beyond).add(lie), p0.y);
    });

    const painted = Fn(() => {
      const p = vPlace.xy;
      const span = max(fwidth(p.x), fwidth(p.y));
      // Ripple marks run across the swell's way, bent by the bed's own unevenness; too fine for the pixel, they are left out.
      const run = p.x.mul(Math.cos(swell)).add(p.y.mul(Math.sin(swell)));
      const bend = field(p, 9.7, 1.1).g.mul(7).add(field(p, 3.1, -0.4).r.mul(1.6));
      const marks = sin(run.mul((Math.PI * 2) / MARKS).add(bend)).mul(0.5).add(0.5);
      const shown = float(1).sub(smoothstep(MARKS * 0.22, MARKS * 0.6, span));
      const grain = field(p, 2.3, 0.3).r;
      const sand = mix(color(PAINT.hollow), color(PAINT.light), mix(float(0.55), marks, shown).mul(0.7).add(grain.mul(0.3)));
      // Weed in beds tens of metres across, broken at their edges; stones scattered in the shoal.
      const beds = field(p, 47, 2.1).g.mul(0.72).add(field(p, 6.3, 0.9).r.mul(0.28));
      const weed = smoothstep(0.6, 0.72, beds);
      const stones = smoothstep(0.86, 0.93, field(p, 1.7, 1.9).r).mul(smoothstep(0.35, 0.6, field(p, 13, 0.2).g));
      return mix(mix(sand, color(PAINT.weed), weed.mul(0.82)), color(PAINT.stone), stones.mul(0.8));
    });

    if (lit) {
      const material = new MeshStandardNodeMaterial();
      material.roughness = 1;
      material.metalness = 0;
      material.positionNode = laid();
      material.colorNode = painted();
      this.material = material;
    } else {
      const material = new MeshBasicNodeMaterial();
      material.positionNode = laid();
      material.colorNode = painted().mul(this.light);
      this.material = material;
    }
    // The water hazes what it shows with the air's haze itself.
    this.material.fog = false;
  }

  /** The light the bed lies in: `sun` as the lamp's colour and strength, `high` how high it stands (the sine of its height), `sky` the sky's light. */
  setLight(sun: Color, high: number, sky: Color) {
    this.light.value.set((sun.r * high) / Math.PI + sky.r, (sun.g * high) / Math.PI + sky.g, (sun.b * high) / Math.PI + sky.b);
  }

  dispose() {
    this.material.dispose();
  }
}
