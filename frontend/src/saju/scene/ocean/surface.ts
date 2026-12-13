import { Color, DepthTexture, FramebufferTexture, LinearFilter, Matrix4, NearestFilter, Vector2, Vector3, Vector4, type Texture } from '../../../grain/scene';
import {
  abs,
  cameraFar,
  cameraNear,
  clamp,
  cos,
  dot,
  exp,
  float,
  Fn,
  fract,
  fwidth,
  If,
  length,
  log2,
  Loop,
  max,
  min,
  mix,
  nodeObject,
  normalize,
  orthographicDepthToViewZ,
  pmremTexture,
  positionGeometry,
  positionView,
  positionWorld,
  pow,
  reflect,
  saturate,
  screenUV,
  select,
  sin,
  smoothstep,
  sqrt,
  texture,
  uniform,
  uniformArray,
  varyingProperty,
  vec2,
  vec3,
  vec4,
  viewportTexture,
} from '../../../grain/shading';
import { MeshBasicNodeMaterial, ViewportDepthTextureNode, type Node, type UniformArrayNode } from '../../../grain/surface';

import { WATER_LEVEL } from '../mood';
import { bedHeight, shores } from './bed';
import { CASCADES, DISPLACED, type FFTWaves } from './FFTWaves';
import { SKIRT } from './ring';
import { SeaFields } from './seaFields';
import { APRON, KEEL, LIT_REACH, MAX_ISLANDS, OPEN_CREST, SHELF, SHORE_CALM, SHORE_CREST, WATERLINE, type OceanIsland } from './shore';
import { WAVE_COUNT, type WaveField } from './waves';

// The lake's surface as the graphics card draws it. Its corners are laid on the water about the picture's middle and
// moved by the swell and the longest wind waves; every pixel is then shaded from the slopes of all of them: what lies
// under the water (the bed, the banks, a hull) seen through as much of it as stands over it there, bent by the waves
// and lit by the light they gather; the sky and the islands mirrored in it where it is seen aslant; the sun's glitter,
// whitecaps where the crests fold, and the waves breaking white along every shore.

type Float = Node<'float'>;
type Vec4 = Node<'vec4'>;

/** Mean square slope of the ripple texture as it is laid on, for the pixels too coarse to show it. */
const DETAIL_SLOPE_VARIANCE = 0.025;
/** How far out from the waterline a breaker's front is first seen rolling in, and how far out it starts to break, in metres. */
const BREAK_REACH = 3.4;
const BREAKING = 1.7;
/** Seconds between two breakers of each of the two trains that arrive at every shore. */
const BREAKER_PERIODS = [6.3, 8.9] as const;
/** How high the water surges up a bank as a breaker arrives. */
const SURGE = 0.07;
/**
 * How much of each cascade's slope the surface is shaded with. The middle one holds the ripples a few pixels long at
 * the village's zooms: drawn a little stronger, they catch the sky, as imjin's sea does, and keep the water lively by
 * night, when the sky they give back is dim.
 */
const CASCADE_SHARE = [1, 1.1, 1] as const;
/** How much of the swell's own folding is taken off before whitecaps are drawn where the surface folds. */
const SWELL_FOLD = 0.65;
/**
 * The low sun's glitter on the lake: how much of it is drawn, and how bright it may be at most (1 is a sunlit white
 * wall). At its full strength every ripple facing the sun was a point many times brighter than white, which the lens
 * spread into discs and the glow into halos: the far water fizzed with them as the waves ran.
 */
const GLITTER = { share: 0.3, most: 1.15 } as const;
/**
 * Whitecaps out on the open lake: how much of the crests' folding whitens, and how much of the water a cap's lace
 * covers. In full they flecked the whole lake white, and the lens spread every fleck into a bright disc.
 */
const WHITECAPS = { share: 0.35, lace: 0.55 } as const;

/**
 * How the waves bend the look of what lies under them: how many metres it moves for each unit of the water's slope and
 * each metre of depth (to `deepest`), and how much of that follows the ripples rather than the long waves alone.
 */
const REFRACT = { share: 0.34, deepest: 2.4, fine: 0.45 } as const;
/** How much brighter than evenly lit the light the waves gather may make what lies under them, at the most. */
const CAUSTICS_MOST = 1;
/** How much of what Fresnel gives the water mirrors, and at most: clear water seen from above shows what is under it. */
const REFLECT = { share: 1, most: 0.62 } as const;
/** How much of the ripple tile's lean the sea mirrors with, where the tile shades it in place of the cascades. */
const TILED_LEAN = 0.5;

const smoothRange = (from: number, to: number, value: Float) => smoothstep(from, to, value);

/** What changes with the hour: the light the water sees. The water's own colours are the same at every hour. */
export type SurfaceLight = {
  toSun: Vector3;
  sun: Color;
  sky: Color;
  /** What the water gives back, out of its depth, of the light it takes in. */
  deep: Color;
  scatter: Color;
  /** How much of red, green and blue a metre of depth takes from what lies under it (down and back up together). */
  absorb: Color;
  foam: Color;
  /** How strongly the sun's light, gathered by the waves, plays over what lies under the shallows. */
  caustics: number;
};

export type SurfaceParts = {
  waves: WaveField;
  /** The wind waves' cascades, or null where they cannot be computed: the ripple tile shades the surface instead. */
  fft: FFTWaves | null;
  detail: Texture | null;
  foam: Texture;
  mirror: Texture;
  sky: Texture;
  /** Taps the mirror is read with: four draw a reflection out toward the viewer, one leaves it sharp and cheap. */
  mirrorTaps: 1 | 4;
  /** The light the waves gather on what lies under them, as a tile (see seaTiles' causticsData). */
  caustics: Texture;
};

export class Surface {
  readonly material: MeshBasicNodeMaterial;
  readonly time = uniform(0);
  /** Where the disc's middle lies on the water, and where the ends of its two radii fall from there. */
  readonly centre = uniform(new Vector2());
  readonly across = uniform(new Vector2(1, 0));
  readonly along = uniform(new Vector2(0, 1));
  /** Metres between the disc's corners where it lies now, the wider way. */
  readonly spacing = uniform(1);
  /** Toward the camera: the same for every pixel, as the camera draws without perspective. */
  readonly toCamera = uniform(new Vector3(0, 1, 0));
  /** The picture's right and up as they lie on the water, for bending the mirror the way the waves lean. */
  readonly screenRight = uniform(new Vector2(1, 0));
  readonly screenUp = uniform(new Vector2(0, -1));
  /** How far the mirror's picture moves for each unit of the water's slope, across and up. */
  readonly bend = uniform(new Vector2());
  /** How far up the mirror's picture a reflection is drawn out. */
  readonly smear = uniform(0.01);
  readonly mirrorMatrix = uniform(new Matrix4());
  /** How much of the mirror's picture is shown over the sky's reflection: none from the village's own slant. */
  readonly mirrorShare = uniform(0);
  readonly toSun = uniform(new Vector3(0, 1, 0));
  /** The light's colours as linear red, green and blue. */
  readonly sunLight = uniform(new Vector3());
  readonly skyLight = uniform(new Vector3());
  readonly deep = uniform(new Vector3());
  readonly scatterPaint = uniform(new Vector3());
  readonly absorb = uniform(new Vector3(2.6, 0.5, 0.28));
  readonly causticsPower = uniform(1);
  /** How much of the canvas a metre takes, across and up. */
  readonly perMetre = uniform(new Vector2(0.01, 0.01));
  /** The picture's right and the way up it, as they lie on the water (not mirrored). */
  readonly pictureRight = uniform(new Vector2(1, 0));
  readonly pictureUp = uniform(new Vector2(0, -1));
  readonly foamPaint = uniform(new Vector3());
  readonly whitecaps = uniform(0.5);
  readonly detailStrength = uniform(1);
  /** cos and sin of twice the wind's angle: the mirror across the wind that makes the second copy of a wave tile. */
  readonly mirrorWind = uniform(new Vector2(1, 0));
  /** The island whose water is lit (the one under the pointer), as `shapes` holds one; far out of the way for none. */
  readonly lit = uniform(new Vector4(1e5, 1e5, 0, 0.1));
  /** How much of that light shows, from none at 0, and the colour the water there turns towards (see Ocean's LIT). */
  readonly litGlow = uniform(0);
  readonly litTone = uniform(new Vector3(0.12, 0.091, 0.052));
  private readonly waveA: Vector4[];
  private readonly waveB: Vector4[];
  /** Per island: its middle, the straight half of its waterline's side and its corners' radius. */
  private readonly shapes: Vector4[];
  /** Per island: its apron (see shore.apron): how wide all round, how much wider toward its beach, and the way its beach lies. */
  private readonly aprons: Vector4[];
  /** The same, as the shaders read them: the bed is laid from them too (see bed). */
  readonly shapeNodes: UniformArrayNode<'vec4'>;
  readonly apronNodes: UniformArrayNode<'vec4'>;
  private readonly backdropTexture = new FramebufferTexture(1, 1);
  private readonly depthTexture = new DepthTexture(1, 1);
  private copies: { value: Texture }[] = [];
  /** Every reading of the sky the surface was built with: a new hour's sky is swapped into each. */
  private readonly skyNodes: ReturnType<typeof pmremTexture>[] = [];
  private sky: Texture;

  constructor(parts: SurfaceParts) {
    const { waves, fft, detail, foam, mirror } = parts;
    this.sky = parts.sky;
    this.waveA = Array.from({ length: WAVE_COUNT }, () => new Vector4());
    this.waveB = Array.from({ length: WAVE_COUNT }, () => new Vector4());
    this.shapes = Array.from({ length: MAX_ISLANDS }, () => new Vector4(1e5, 1e5, 0, 0.1));
    this.aprons = Array.from({ length: MAX_ISLANDS }, () => new Vector4(APRON, 0, 1, 0));
    this.syncWaves(waves);
    const waveA = uniformArray<'vec4'>(this.waveA, 'vec4');
    const waveB = uniformArray<'vec4'>(this.waveB, 'vec4');
    const shapes = uniformArray<'vec4'>(this.shapes, 'vec4');
    const aprons = uniformArray<'vec4'>(this.aprons, 'vec4');
    this.shapeNodes = shapes;
    this.apronNodes = aprons;
    const caustics = parts.caustics;
    // What was drawn before the water, and how deep it lies, copied once a frame as the water is first drawn (see
    // three's ViewportTextureNode): one copy of each, read at as many places as the shading needs. They are this
    // surface's own, not three's shared ones, which a second canvas of another size (a picture being taken) would
    // have made again every frame.
    this.backdropTexture.minFilter = this.backdropTexture.magFilter = LinearFilter;
    this.depthTexture.minFilter = this.depthTexture.magFilter = NearestFilter;
    const backdrop = viewportTexture(screenUV, null, this.backdropTexture);
    const depthCopy = nodeObject(new ViewportDepthTextureNode(screenUV, null, this.depthTexture));
    this.copies = [backdrop, depthCopy];
    const fields = new SeaFields(foam, this.time, waves.state.windAngle);
    const t = this.time;

    /** How strongly each cascade is drawn here: wave groups swell and ebb the longest, gusts roughen the shorter ones. */
    const cascadeWeight = (c: number, gust: Float, groups: Float): Float =>
      c === 0 ? mix(float(0.72), float(1.22), groups) : mix(float(0.5), float(1.4), gust).mul(CASCADE_SHARE[c] ?? 1);
    /** How much of the swell is left `fromWater` metres out from the nearest waterline (see shore.swellShare). */
    const swellShare = (fromWater: Float): Float => smoothRange(-0.6, 0, fromWater).mul(smoothRange(0, SHORE_CALM, fromWater).mul(0.7).add(0.3));

    /**
     * The breakers of one train at `fromWater` metres from the shore: how white the water is there, and how far the
     * water has surged up the bank. Each breaker rolls in from {@link BREAK_REACH}, whitens as it breaks and leaves
     * churned water behind it, runs up the bank and draws back; along a shore they arrive at different moments, as waves
     * coming in at a slant do, and break harder in some stretches than in others.
     */
    const breakerTrain = (fromWater: Float, period: number, offset: number, late: Float, strength: Float) => {
      const phase = fract(t.div(period).add(offset).add(late));
      const approach = saturate(phase.div(0.62));
      // Slowing as the water shoals, the front comes in fast and arrives gently.
      const front = float(1).sub(approach).pow(1.6).mul(BREAK_REACH);
      const behind = fromWater.sub(front);
      const breaking = smoothRange(BREAKING, 0.4, front).mul(strength);
      // The crest once it breaks: a narrow line, sharp at its front and feathering behind, and the churned water it leaves.
      const crest = smoothstep(-0.07, 0, behind).mul(float(1).sub(smoothstep(0, 0.2, behind)));
      const churn = smoothstep(-0.02, 0.08, behind).mul(exp(behind.negate().div(0.5)));
      const arriving = float(1).sub(smoothstep(0.6, 0.68, phase));
      const line = crest.mul(breaking).mul(arriving);
      // Then the wash: a sheet of foam over the shallows that draws back out, thinning, until the next one comes in.
      const after = saturate(phase.sub(0.6).div(0.4));
      const reach = after.mul(0.6).add(0.1);
      const wash = float(1).sub(smoothstep(reach.sub(0.3), reach, fromWater)).mul(float(1).sub(after).pow(2)).mul(smoothstep(0.58, 0.64, phase)).mul(strength).mul(0.8);
      const surge = smoothstep(0.42, 0.62, phase).mul(float(1).sub(smoothstep(0.62, 0.95, phase))).mul(strength);
      return { line, churn: churn.mul(breaking).mul(0.8).mul(arriving), wash, surge };
    };
    /**
     * Both trains: their breaking lines, the churned water and wash they leave, and the surge as a height. Small away from
     * the shore, nothing in a pond. `late` is how far behind the breakers here run, `strength` how hard they break (see
     * the corners' fields below).
     */
    const breakers = (fromWater: Float, late: Float, strength: Float) => {
      const first = breakerTrain(fromWater, BREAKER_PERIODS[0], 0, late, strength);
      const second = breakerTrain(fromWater, BREAKER_PERIODS[1], 0.37, late.mul(1.3), float(1.45).sub(strength));
      // Up to half a metre ashore: the waterline wanders either way of the square it is reckoned from, and where the
      // bank stands above the foam it hides it.
      const ashore = smoothRange(-1.1, -0.6, fromWater);
      const shore = float(1).sub(smoothRange(0.3, 1.6, fromWater));
      return {
        line: max(first.line, second.line.mul(0.85)).mul(ashore),
        churn: max(first.churn, second.churn.mul(0.85)).mul(ashore),
        wash: max(first.wash, second.wash.mul(0.85)).mul(ashore),
        surge: max(first.surge, second.surge.mul(0.75)).mul(shore).mul(ashore).mul(SURGE),
      };
    };

    // Carried from each corner of the disc to the pixels between them: where the corner lies on the water and how far
    // outside the nearest island's waterline square; the broad fields there (gusts, wave groups, the water's tint, how
    // late the breakers come); the patches that pick between the copies of the two longer tiles and how hard the
    // breakers break; and the swell's slopes, stretches and the slope too short for the corners.
    const vPlace = varyingProperty('vec4', 'vOceanPlace');
    const vFields = varyingProperty('vec4', 'vOceanFields');
    const vPicks = varyingProperty('vec4', 'vOceanPicks');
    const vSlope = varyingProperty('vec4', 'vOceanSlope');
    const vShear = varyingProperty('vec2', 'vOceanShear');

    const displaced = Fn(() => {
      const local = positionGeometry.xz;
      const r = length(local);
      const p0 = this.centre.add(this.across.mul(local.x)).add(this.along.mul(local.y)).toVar();
      // The skirt past the disc lies still: it is only ever seen far off the canvas's edge.
      const held = float(1).sub(smoothstep(1, SKIRT[0], r));
      // How far outside the nearest island's waterline square, and so from its waterline.
      // And how far past the nearest island's apron: where the bed begins to fall away (see shore.bedHeight).
      const { out, beyond } = shores(p0, shapes, aprons);
      const nearest = out.sub(WATERLINE);
      const share = swellShare(nearest).mul(held);
      const groups = fields.groups(p0, float(0));
      const gust = fields.gust(p0, float(0));
      const setA = mix(float(0.45), float(1.45), groups);
      const setB = mix(float(0.5), float(1.4), gust);
      const setC = mix(float(1.4), float(0.5), groups);
      const dx = float(0).toVar();
      const dy = float(0).toVar();
      const dz = float(0).toVar();
      const gx = float(0).toVar();
      const gz = float(0).toVar();
      const sxx = float(0).toVar();
      const szz = float(0).toVar();
      const sxz = float(0).toVar();
      const lost = float(0).toVar();
      Loop(WAVE_COUNT, ({ i }) => {
        const a = waveA.element(i);
        const b = waveB.element(i);
        // A wave only a few corners long would alias between them: it is left to the shading's roughness.
        const keep = smoothstep(this.spacing.mul(4), this.spacing.mul(7), b.w);
        const third = i.mod(3);
        // In the shading each third of the swell rises and falls in sets of its own, so the long crests break into the
        // irregular sets of a real sea instead of running as corrugations across the lake.
        const sets = select(third.equal(0), setA, select(third.equal(1), setB, setC));
        const theta = a.z.mul(dot(a.xy, p0)).sub(a.w.mul(t)).add(b.z);
        const s = sin(theta);
        const c = cos(theta);
        dx.addAssign(b.y.mul(a.x).mul(c).mul(keep));
        dz.addAssign(b.y.mul(a.y).mul(c).mul(keep));
        dy.addAssign(b.x.mul(s).mul(keep));
        const qk = b.y.mul(a.z).mul(keep).mul(s).mul(sets);
        const ka = a.z.mul(b.x).mul(keep).mul(c).mul(sets);
        sxx.addAssign(qk.mul(a.x).mul(a.x));
        szz.addAssign(qk.mul(a.y).mul(a.y));
        sxz.addAssign(qk.mul(a.x).mul(a.y));
        gx.addAssign(ka.mul(a.x));
        gz.addAssign(ka.mul(a.y));
        const slopeAmp = a.z.mul(b.x);
        lost.addAssign(slopeAmp.mul(slopeAmp).mul(0.5).mul(float(1).sub(keep)));
      });
      if (fft) {
        for (let c = 0; c < DISPLACED; c += 1) {
          const size = CASCADES[c]!.size;
          const texel = size / fft.n;
          const lod = max(log2(this.spacing.mul(2.2).div(texel)), 0);
          const d = texture(fft.displacement[c]!, p0.div(size)).level(lod);
          const w = cascadeWeight(c, gust, groups);
          dx.addAssign(d.x.mul(w));
          dy.addAssign(d.y.mul(w));
          dz.addAssign(d.z.mul(w));
        }
      }
      // The fields change over tens of metres: read once a corner, they are carried smoothly to every pixel between.
      const late = fields.patch(p0, 0.4, 23).mul(0.9).add(gust.mul(0.25));
      const strength = fields.patch(p0, 1.9, 9).mul(0.55).add(0.45);
      // The breakers' lines bend a little along the shore, as the bed under them is uneven.
      const wobble = fields.patch(p0, -1.4, 7).sub(0.5).mul(0.8);
      const surge = breakers(nearest.add(wobble), late, strength).surge.mul(held);
      // The crest is held under what the shore allows (see shore.crestLimit and limitCrest).
      const limit = smoothRange(0, SHORE_CALM, nearest).mul(OPEN_CREST - SHORE_CREST).add(SHORE_CREST);
      const rise = dy.mul(share).add(surge).toVar();
      // A trough is held over the bed as a crest is held under the lawns (see shore.troughRoom and limitTrough): the
      // water never runs dry over the shoal.
      const room = max(float(WATER_LEVEL).sub(bedHeight(beyond)).sub(KEEL), 0.05);
      const height = select(rise.greaterThan(0), limit.mul(float(1).sub(exp(rise.negate().div(limit)))), room.negate().mul(float(1).sub(exp(rise.div(room)))));
      vPlace.assign(vec4(p0, out, wobble));
      vFields.assign(vec4(gust, groups, fields.tint(p0), late));
      vPicks.assign(vec4(fields.patch(p0, 0.83, CASCADES[0]!.size * 4.1), fields.patch(p0, -0.47, CASCADES[1]!.size * 5.3), strength, fields.clouds(p0)));
      vSlope.assign(vec4(gx, gz, sxx, szz).mul(share));
      vShear.assign(vec2(sxz.mul(share), lost.mul(share).mul(share)));
      return vec3(p0.x.add(dx.mul(share)), height.add(WATER_LEVEL), p0.y.add(dz.mul(share)));
    });

    const shaded = Fn(() => {
      const p0 = vPlace.xy;
      const fw = fwidth(p0);
      const footprint = max(max(fw.x, fw.y), 0.0001);
      const out = vPlace.z;
      const fromWater = out.sub(WATERLINE);
      const share = swellShare(fromWater);
      const gust = vFields.x;
      const groups = vFields.y;
      const dyx = vSlope.x.toVar();
      const dyz = vSlope.y.toVar();
      const dxx = vSlope.z.negate().toVar();
      const dzz = vSlope.w.negate().toVar();
      const dxz = vShear.x.negate().toVar();
      // Mean square slope of the waves too small for this pixel. Filtering averages their slopes away; what is lost
      // widens the highlight instead, so the water seen from afar is glossy and its glitter broad rather than aliased.
      const lost = vShear.y.toVar();
      const ripple = float(0.5).toVar();
      // The finest cascade's compression, kept apart: ripples a hand long wrinkle the foam but do not break into it.
      const fineXX = float(0).toVar();
      const fineZZ = float(0).toVar();
      // The slope of the swell and the longest wind waves alone: what bends the mirrored islands. The ripples on them
      // only roughen the sky's reflection and scatter the sun.
      const broad = vec2(vSlope.x, vSlope.y).toVar();
      if (fft) {
        const spread = sqrt(max(fw.x.mul(fw.y), 1e-8)).mul(2);
        const variance = [fft.slopeVariance.x, fft.slopeVariance.y, fft.slopeVariance.z];
        for (let c = 0; c < CASCADES.length; c += 1) {
          const cascade = CASCADES[c]!;
          const size = cascade.size;
          let der: Vec4 = texture(fft.derivatives[c]!, p0.div(size));
          if (c < 2) {
            // Seen across a few tiles, a cascade's tile repeats as a grid. A second copy, mirrored across the wind (so
            // its waves still run downwind) and shifted, takes over in patches several tiles across, so no two
            // neighbouring tiles match.
            const m = this.mirrorWind;
            const q = vec2(m.x.mul(p0.x).add(m.y.mul(p0.y)), m.y.mul(p0.x).sub(m.x.mul(p0.y))).add(c === 0 ? vec2(16.8, 7.2) : vec2(2.9, 5.1));
            const alt = texture(fft.derivatives[c]!, q.div(size));
            // The slope turns with the mirror; the compression's cross term is not stored, so its diagonal is mixed only.
            const c2 = m.x.mul(m.x);
            const s2 = m.y.mul(m.y);
            const altD = vec4(m.x.mul(alt.x).add(m.y.mul(alt.y)), m.y.mul(alt.x).sub(m.x.mul(alt.y)), c2.mul(alt.z).add(s2.mul(alt.w)), s2.mul(alt.z).add(c2.mul(alt.w)));
            const pick = c === 0 ? vPicks.x : vPicks.y;
            const norm = float(1).div(sqrt(pick.mul(pick).add(float(1).sub(pick).mul(float(1).sub(pick)))));
            der = mix(der, altD, pick).mul(norm);
          }
          const w = c === 2 ? cascadeWeight(c, gust, groups).mul(this.detailStrength) : cascadeWeight(c, gust, groups);
          dyx.addAssign(der.x.mul(w));
          dyz.addAssign(der.y.mul(w));
          dxx.addAssign(der.z.mul(w));
          dzz.addAssign(der.w.mul(w));
          if (c === 2) {
            fineXX.assign(der.z.mul(w));
            fineZZ.assign(der.w.mul(w));
          }
          if (c === 0) {
            dxz.addAssign(texture(fft.displacement[0]!, p0.div(size)).w.mul(w));
            broad.assign(vec2(dyx, dyz));
          }
          // The cascade's waves span a range of lengths; the ones shorter than the pixel are lost.
          const longest = (2 * Math.PI) / cascade.kLow;
          const shareLost = saturate(log2(spread.div(cascade.minWave)).div(Math.log2(longest / cascade.minWave)));
          lost.addAssign(variance[c]!.mul(w).mul(w).mul(shareLost));
        }
      } else if (detail) {
        // Two scales of ripple at unrelated angles, a third laid over the first where the wave groups run, so the
        // tile never lines up into a pattern; gusts roughen it. The tiles are laid metres wide, so seen from the
        // village's height their repeats do not line up into a lattice, and they drift fast and crosswise, so the
        // ripples they make between them keep changing as a sea's do.
        const uv1 = p0.mul(1 / 6.8).add(vec2(t.mul(0.18), t.mul(0.1)));
        const uv1b = vec2(p0.x.mul(0.28).sub(p0.y.mul(0.96)), p0.x.mul(0.96).add(p0.y.mul(0.28))).mul(1 / 10.3).add(vec2(t.mul(0.07), t.mul(-0.15)));
        const uv2 = vec2(p0.x.mul(0.8).sub(p0.y.mul(0.6)), p0.x.mul(0.6).add(p0.y.mul(0.8))).mul(1 / 1.9).add(vec2(t.mul(-0.4), t.mul(0.3)));
        const blend = smoothstep(0.25, 0.75, groups);
        const keep = float(1).div(sqrt(blend.mul(blend).add(float(1).sub(blend).mul(float(1).sub(blend)))));
        const r1 = mix(texture(detail, uv1), texture(detail, uv1b), blend);
        const d1 = r1.xy.mul(2).sub(1).mul(keep);
        const d2 = texture(detail, uv2).xy.mul(2).sub(1);
        // The finer ripples fade where the pixel spans them, their slopes left to the highlight's breadth.
        const near = float(1).sub(smoothstep(0.08, 0.6, footprint));
        ripple.assign(r1.z);
        const strength = this.detailStrength.mul(mix(float(0.55), float(1.35), gust));
        const slope = d1.mul(0.28).add(d2.mul(0.17).mul(near)).mul(strength);
        dyx.addAssign(slope.x);
        dyz.addAssign(slope.y);
        broad.addAssign(d1.mul(0.28).mul(strength));
        lost.addAssign(float(1).sub(near).mul(strength).mul(strength).mul(DETAIL_SLOPE_VARIANCE));
      }
      // Over the banks the water calms; in a pond it lies all but still.
      const calm = share.mul(0.75).add(0.25);
      dyx.assign(dyx.mul(calm));
      dyz.assign(dyz.mul(calm));
      dxx.assign(dxx.mul(calm));
      dzz.assign(dzz.mul(calm));
      dxz.assign(dxz.mul(calm));
      const ix = float(1).add(dxx);
      const iz = float(1).add(dzz);
      const jacobian = ix.mul(iz).sub(dxz.mul(dxz));
      const V = this.toCamera;
      const raw = normalize(vec3(dyz.mul(dxz).sub(iz.mul(dyx)), max(jacobian, 0.05), dxz.mul(dyx).sub(dyz.mul(ix))));
      // The back of a steep wave, which the camera's slant cannot see, is turned just far enough to face it.
      const facing = dot(raw, V);
      const N = select(facing.lessThan(0.03), normalize(raw.add(V.mul(float(0.03).sub(facing)))), raw).toVar();
      // Where the wind waves fold over: whitecaps crown their crests. The swell only lifts them toward folding: a swell's
      // whole crest gone white would be a sheet of foam metres wide, not a whitecap.
      const breakX = ix.sub(fineXX.mul(calm)).add(vSlope.z.mul(SWELL_FOLD).mul(calm));
      const breakZ = iz.sub(fineZZ.mul(calm)).add(vSlope.w.mul(SWELL_FOLD).mul(calm));
      const breaking = breakX.mul(breakZ).sub(dxz.mul(dxz));

      const NoV = saturate(dot(N, V));
      // What lies under the water here, drawn before it (the bed, a bank, a pile, a hull): how far behind the surface it
      // lies along the camera's way, which draws without perspective, so depth is a straight share of near to far.
      const behind = (depthThere: Node<'vec4'>): Float => positionView.z.sub(orthographicDepthToViewZ(depthThere.r, cameraNear, cameraFar));
      const straight = max(behind(depthCopy), 0);
      // The waves bend the look of it, the further the deeper it lies: toward the way each wave leans. A look bent onto
      // something standing in front of the water (a bank, a boat) is left straight.
      const slope = vec2(dyx, dyz).mul(REFRACT.fine).add(broad.mul(calm).mul(1 - REFRACT.fine));
      const shift = slope.mul(min(straight.mul(V.y), REFRACT.deepest)).mul(-REFRACT.share);
      const bentUV = screenUV.add(vec2(dot(shift, this.pictureRight), dot(shift, this.pictureUp).mul(V.y).negate()).mul(this.perMetre));
      const bent = behind(depthCopy.sample(bentUV));
      const lies = bent.greaterThan(0);
      const underUV = select(lies, bentUV, screenUV);
      const through = select(lies, bent, straight);
      // The water over it, straight down.
      const column = through.mul(V.y);
      const under = backdrop.sample(underUV).rgb;
      // Water gives light back as glass does (Schlick's Fresnel): a few hundredths of the sky where it faces the eye, all of
      // it seen edge on. From the village's slant the sea mostly shows its own deep colour, and every wave face turned
      // away from the eye catches the sky: that is what makes the waves read, as they do at sea.
      // Where the ripple tile shades the surface, its steep faces lie in clumps a metre or two across: the sea mirrors
      // with half their lean, or the clumps stand on it as pale blots of sky.
      const mirroring = fft ? N : normalize(vec3(N.x.mul(TILED_LEAN), N.y, N.z.mul(TILED_LEAN)));
      const reflectance = float(0.02).add(float(0.98).mul(pow(float(1).sub(saturate(dot(mirroring, V))), 5)));
      const R = reflect(V.negate(), mirroring);
      const Rc = normalize(vec3(R.x, max(R.y, 0.03), R.z));
      // The sky is read as blurred as the waves too small for the pixel make it (their slopes, lost to filtering, spread
      // the reflection over more of the sky), and a little more for the swell's own slopes lost between the corners.
      const swellLost = vShear.y;
      const envBase = float(0.05).add(swellLost.mul(0.6)).min(0.45);
      const roughEnv = pow(pow(envBase, 4).add(lost.mul(0.35)), 0.25).min(0.55);
      const skyNode = pmremTexture(this.sky, Rc, roughEnv);
      this.skyNodes.push(skyNode);
      // A passing cloud's shade dims the sky the water gives back; toward a low sun its glare is held back, as every
      // pixel of a picture without perspective faces it at once.
      const given = skyNode.rgb;
      const glare = max(dot(given, vec3(0.2126, 0.7152, 0.0722)).sub(1.1), 0);
      const sky = given.mul(mix(float(0.78), float(1), vPicks.w)).div(glare.mul(0.5).add(1));

      // What stands over the water, mirrored, bent by the waves' lean and drawn out toward the viewer.
      const mirrored = this.mirrorMatrix.mul(vec4(positionWorld, 1));
      const lean = vec2(dot(broad, this.screenRight), dot(broad, this.screenUp)).mul(calm).negate();
      const at = mirrored.xy.div(mirrored.w).add(lean.mul(this.bend));
      // Up the mirror's picture is down its rows.
      const up = vec2(0, this.smear.negate());
      // Read only while the mirror shows at all: from the village's own slant it does not (see Ocean), and its taps
      // would be read for every pixel of the lake for nothing.
      const showing = this.mirrorShare;
      const image = Fn(() => {
        const seen = vec4(0).toVar();
        If(showing.greaterThan(0), () => {
          seen.assign(
            parts.mirrorTaps === 4
              ? texture(mirror, at)
                  .bias(float(0.6))
                  .mul(0.4)
                  .add(texture(mirror, at.add(up)).bias(float(1.4)).mul(0.25))
                  .add(texture(mirror, at.sub(up)).bias(float(1.4)).mul(0.15))
                  .add(texture(mirror, at.add(up.mul(2.4))).bias(float(2.2)).mul(0.2))
              : texture(mirror, at).bias(float(0.8)),
          );
        });
        return seen;
      })();
      const reflection = mix(sky, image.rgb, saturate(image.a).mul(0.92).mul(showing));

      const L = this.toSun;
      const sunLight = this.sunLight;
      const skyLight = this.skyLight;
      const H = normalize(L.add(V));
      const NoH = saturate(dot(N, H));
      const NoL = saturate(dot(N, L));
      const VoH = saturate(dot(V, H));
      const roughSpec = float(0.09).add(lost.mul(0.8)).min(0.5);
      const a2 = roughSpec.mul(roughSpec).mul(roughSpec).mul(roughSpec).add(lost).min(0.5);
      const dDen = NoH.mul(NoH).mul(a2.sub(1)).add(1);
      const D = a2.div(dDen.mul(dDen).mul(Math.PI));
      const Fs = float(0.02).add(float(0.98).mul(pow(float(1).sub(VoH), 5)));
      const glitter = sunLight.mul(D.mul(Fs).mul(NoL).div(max(NoV, 0.12).mul(4))).mul(GLITTER.share).min(vec3(GLITTER.most));

      // The water's own colour: the sky's and the sun's light taken in and given back up out of the deep, teal and dark,
      // brighter on the faces of the swell turned to the sun and darker on those turned from it; light through the thin
      // water of a raised crest, the more the higher it stands over the troughs about it; lighter and greener over the
      // banks. The swell's light and shade are what make the sea seen from above heave and roll.
      const crest = smoothstep(-0.3, 0.2, positionWorld.y.sub(WATER_LEVEL));
      const backLit = pow(saturate(dot(L.negate(), V).mul(0.65).add(0.35)), 4);
      const thin = pow(saturate(float(0.5).sub(dot(L, N).mul(0.5))), 2);
      const scatterPaint = this.scatterPaint;
      const scatter = scatterPaint
        .mul(sunLight)
        .mul(crest.mul(backLit).mul(thin).mul(2.6).add(pow(NoV, 2).mul(0.25)))
        .mul(0.18)
        .add(scatterPaint.mul(skyLight).mul(crest.mul(0.8)));
      const tint = mix(vec3(1.06, 0.95, 0.97), vec3(0.94, 1.05, 1.02), vFields.z);
      const deepLit = this.deep.mul(tint).mul(skyLight.mul(4.2).add(sunLight.mul(NoL.mul(1.2).add(0.06))));
      // The sun's light gathered by the waves into moving lines over what lies under the shallows: two layers of the
      // tile drifting across each other, sharp just under the surface and spread out with depth.
      const bedAt = positionWorld.xz.sub(V.xz.mul(through));
      const spread = column.mul(0.9);
      const lineA = texture(caustics, bedAt.mul(1 / 2.9).add(vec2(t.mul(0.034), t.mul(0.019)))).bias(spread).r;
      const lineB = texture(caustics, vec2(bedAt.x.mul(0.956).sub(bedAt.y.mul(0.292)), bedAt.x.mul(0.292).add(bedAt.y.mul(0.956))).mul(1 / 2.5).sub(vec2(t.mul(0.027), t.mul(-0.031)))).bias(spread).r;
      // Where the two layers' lines cross the light is gathered twice over; between them the bed is a little dimmer.
      const gathered = min(lineA, lineB).mul(2.6).add(lineA.add(lineB).mul(0.3)).sub(0.4);
      // At most as much light again as falls there evenly: a line of it on pale sand stays under the glow's threshold.
      const play = gathered.mul(this.causticsPower).mul(exp(column.mul(-0.55))).mul(smoothstep(0.02, 0.25, column)).min(CAUSTICS_MOST);
      // Water takes red first, then green, and gives back its own blue out of the depth: what lies under a hand of water
      // keeps its colours, a metre down it is turquoise, and where the bed falls away the sea is blue.
      const kept = exp(this.absorb.negate().mul(column));
      const body = under.mul(play.add(1)).mul(kept).add(deepLit.mul(vec3(1).sub(kept))).add(scatter.mul(smoothstep(0, 0.6, column)));
      // Right at the waterline the water is a film: it mirrors nothing yet.
      const film = smoothstep(0, 0.07, column);

      const color = mix(body, reflection, reflectance.mul(film).mul(REFLECT.share).min(REFLECT.most)).add(glitter.mul(film)).toVar();

      // The water about the island under the pointer, lit from its waterline out (see shore.litBand): on the waves
      // themselves, so no wave hides it. The water turns towards the light's colour and no further, so a sea that is
      // bright already is never lifted over what the glow spreads (see look's GLOW).
      const toLit = abs(p0.sub(this.lit.xy)).sub(this.lit.z);
      const fromLit = length(max(toLit, vec2(0))).add(min(max(toLit.x, toLit.y), 0)).sub(this.lit.w).sub(WATERLINE);
      const band = smoothRange(-0.4, 0.5, fromLit).mul(float(1).sub(smoothRange(0.5, LIT_REACH, fromLit)));
      color.assign(mix(color, max(color, this.litTone), band.mul(this.litGlow)));

      // Foam: whitecaps where the crests fold, gathered where the gusts blow; and the breakers along the shores.
      const foamUV = p0.mul(1 / 2.4).add(N.xz.mul(0.18)).add(vec2(t.mul(0.03), t.mul(-0.022)));
      const foamUV2 = p0.mul(1 / 0.75).add(N.xz.mul(0.08)).sub(vec2(t.mul(0.07), t.mul(0.026)));
      const fine = texture(foam, foamUV2).r;
      const pattern = texture(foam, foamUV).r.mul(0.62).add(fine.mul(0.38));
      const bubbles = texture(foam, p0.mul(1 / 0.19).add(N.xz.mul(0.02)).add(vec2(t.mul(0.09), t.mul(-0.06)))).r;
      // A whitecap's foam is drawn out downwind into streaks as it fades.
      const [windX, windZ] = [Math.cos(waves.state.windAngle), Math.sin(waves.state.windAngle)];
      const downwind = p0.x.mul(windX).add(p0.y.mul(windZ));
      const crosswind = p0.y.mul(windX).sub(p0.x.mul(windZ));
      const streaks = texture(foam, vec2(downwind.div(5.5).sub(t.mul(0.05)), crosswind.div(1.3))).r;
      const folded = saturate(float(0.86).sub(breaking).mul(2.4));
      // Without the cascades the swell alone never folds that far: the ripple tile's highest crests riding high on the
      // swell whiten instead, now and then.
      const caps = fft ? folded : max(folded, smoothstep(0.88, 0.99, ripple).mul(smoothstep(0.6, 0.95, crest)).mul(0.16));
      // Crests whiten out where the sea is deep; over the shoal the water is too calm and too clear for them.
      const whitecap = caps.mul(WHITECAPS.share).mul(this.whitecaps).mul(mix(float(0.4), float(1.6), gust)).mul(share).mul(smoothstep(1.4, 3.4, column));
      const surf = breakers(fromWater.add(vPlace.w), vFields.w, vPicks.z);
      // Foam is lace, not paint: a soft edge into the lattice of the pattern, and bubbles that let the water show through.
      // A whitecap's lace is broad; the churn a breaker leaves is finer and more broken, and its breaking line nearly whole.
      const capsLace = saturate(whitecap.mul(0.95).mul(mix(pattern, streaks, 0.55).add(0.25)).sub(float(1).sub(pattern)).mul(1.25)).mul(WHITECAPS.lace);
      const surfPattern = fine.mul(0.55).add(bubbles.mul(0.45));
      const churnLace = saturate(surf.churn.sub(float(1.15).sub(surfPattern)).mul(2.4));
      // The wash is thinner still: a scatter of lace over the shallows, holes and all.
      const washLace = saturate(surf.wash.sub(float(1.3).sub(surfPattern)).mul(2.2));
      const lineLace = saturate(surf.line.mul(1.4).sub(float(1).sub(surfPattern).mul(0.9)).mul(1.5));
      const lace = max(max(capsLace, churnLace), max(lineLace, washLace)).mul(mix(float(0.62), float(1), bubbles));
      // Foam is white water that scatters every light it gets: brighter than the sea it stands on.
      const foamLight = skyLight.mul(1.4).add(sunLight.mul(NoL.mul(0.6).add(0.25)).mul(1.5 / Math.PI));
      color.assign(mix(color, this.foamPaint.mul(foamLight), lace.mul(0.94)));

      // What lies under the water is in its colour already: it covers what it is drawn over.
      return vec4(clamp(color, vec3(0), vec3(40)), 1);
    });

    const material = new MeshBasicNodeMaterial();
    material.transparent = true;
    material.depthWrite = true;
    material.fog = true;
    material.positionNode = displaced();
    material.colorNode = shaded();
    this.material = material;
  }

  /** Copies the waves into the uniforms the surface reads. */
  syncWaves(waves: WaveField) {
    for (let i = 0; i < WAVE_COUNT; i += 1) {
      const o = i * 4;
      this.waveA[i]!.set(waves.dirK[o]!, waves.dirK[o + 1]!, waves.dirK[o + 2]!, waves.dirK[o + 3]!);
      this.waveB[i]!.set(waves.ampQ[o]!, waves.ampQ[o + 1]!, waves.ampQ[o + 2]!, waves.ampQ[o + 3]!);
    }
    this.whitecaps.value = waves.state.whitecaps;
    this.detailStrength.value = waves.state.detail;
    this.mirrorWind.value.set(Math.cos(2 * waves.state.windAngle), Math.sin(2 * waves.state.windAngle));
  }

  /** Where the islands stand: their shapes, as many as are shaded; the rest are put far out of the way. */
  setIslands(islands: readonly OceanIsland[]) {
    for (let index = 0; index < MAX_ISLANDS; index++) {
      const island = islands[index];
      if (!island) {
        this.shapes[index]!.set(1e5, 1e5, 0, 0.1);
        this.aprons[index]!.set(APRON, 0, 1, 0);
        continue;
      }
      const corner = Math.min(island.corner, island.half);
      this.shapes[index]!.set(island.x, island.z, island.half - corner, corner);
      if (island.beach === undefined) this.aprons[index]!.set(APRON, 0, 1, 0);
      else this.aprons[index]!.set(APRON, SHELF, Math.cos(island.beach), Math.sin(island.beach));
    }
  }

  /** Which island's water is lit (see `lit`), or none. */
  setLit(island: OceanIsland | null) {
    if (!island) {
      this.lit.value.set(1e5, 1e5, 0, 0.1);
      return;
    }
    const corner = Math.min(island.corner, island.half);
    this.lit.value.set(island.x, island.z, island.half - corner, corner);
  }

  setLight(light: SurfaceLight) {
    this.toSun.value.copy(light.toSun);
    const rgb = (target: Vector3, color: Color) => target.set(color.r, color.g, color.b);
    rgb(this.sunLight.value, light.sun);
    rgb(this.skyLight.value, light.sky);
    rgb(this.deep.value, light.deep);
    rgb(this.scatterPaint.value, light.scatter);
    rgb(this.absorb.value, light.absorb);
    this.causticsPower.value = light.caustics;
    rgb(this.foamPaint.value, light.foam);
  }

  setSky(sky: Texture) {
    this.sky = sky;
    for (const node of this.skyNodes) node.value = sky;
  }

  dispose() {
    this.material.dispose();
    // The copies made for the picture the water was last drawn into, and the textures they were made from.
    for (const copy of this.copies) copy.value.dispose();
    this.backdropTexture.dispose();
    this.depthTexture.dispose();
  }
}
