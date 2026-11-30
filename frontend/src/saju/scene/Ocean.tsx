import { useContext, useEffect, useMemo, useRef } from 'react';

import { useFrame, useThree } from '@react-three/fiber';
import { Color, Matrix4, Vector3, type Mesh, type OrthographicCamera, type Texture } from 'three';
import type { WebGPURenderer } from 'three/webgpu';

import { GRASS_LAYER } from './Built';
import type { Quality } from './look';
import type { Mood } from './mood';
import { Bed } from './ocean/bed';
import { causticsTexture, detailTexture, foamTexture } from './ocean/detailNormals';
import { FFTWaves } from './ocean/FFTWaves';
import { Mirror } from './ocean/mirror';
import { placeRing, ringGeometry, type RingPlace } from './ocean/ring';
import type { OceanIsland } from './ocean/shore';
import { Surface, type SurfaceLight } from './ocean/surface';
import { heightScale, spectrumOf, VILLAGE_SEA, WaveField } from './ocean/waves';
import { useStill } from './parts';
import { WorksContext } from './works';

export type { OceanIsland } from './ocean/shore';

// The lake the islands stand in, as a clear summer sea: a swell and wind waves running under a breeze, breaking white
// along every island's shore and drawing back; under them the bed, pale sand in a shoal about the islands falling away
// to the open sea's blue, seen through as much water as stands over it; the sky and the islands mirrored in it where it
// is seen aslant. It reaches past every edge of the picture, however the camera turns, tilts or zooms.

/** Rings in the surface's disc: fine enough for smooth swells while keeping vertex work light. */
const RINGS: Record<Quality, number> = { high: 84, low: 56 };
/**
 * The mirror's size against the canvas, how many frames apart it is drawn while the camera holds still (what stands
 * still is mirrored the same from one frame to the next), and how many taps it is read with.
 */
const MIRROR: Record<Quality, { scale: number; every: number; taps: 1 | 4 }> = { high: { scale: 0.38, every: 4, taps: 1 }, low: { scale: 0.3, every: 5, taps: 1 } };
/** Minimum seconds between FFT wave compute dispatches (caps compute to ~30Hz even during 60fps camera moves). */
const FFT_INTERVAL = 1 / 30;
/** After the camera has moved (the look's own frame callback) and before the frame is drawn (the darkroom's, at 1). */
const PRIORITY = 0.5;
/** The moment a still lake shows: breakers rolling in along most shores. */
const STILL_AT = 4.2;
/** How many frames apart a still scene's mirror is drawn while the camera holds still. */
const STILL_EVERY = 30;
/**
 * How much flat water mirrors, seen from the camera's slant, at which the islands' reflection begins to show against the
 * sky's, and at which it is drawn in full. From the village's own slant (33°) water mirrors a twenty-fifth of what it
 * faces: the islands' reflection cannot be told from the sky's there, and the mirror (the whole scene drawn a second
 * time) is not drawn at all. Tilted down toward the lowest slant (20°) it mirrors a seventh, and the mirror comes in.
 */
const MIRROR_FROM = 0.05;
const MIRROR_FULL = 0.09;
/** How far a reflection moves, in metres of the picture, for each unit of the water's slope; and how far up it is drawn out. */
const BEND_METRES = 1.4;
const SMEAR_METRES = 0.3;
/**
 * The light on the water about the island under the pointer: the colour the water turns towards under the summer sun
 * (the pale of its own shallows, under what the glow spreads) and after dark (a lamp's warmth, as dim as the night
 * sea), how far it turns, and how many seconds that takes (it goes twice as fast).
 */
const LIT = { day: [0.78, 0.93, 0.9], night: [0.17, 0.129, 0.074], share: 0.5 } as const;
const LIT_SECONDS = 0.3;

/** How much daylight there is in `mood`: 1 under the summer sun, 0 after dark. */
const dayOf = (mood: Mood) => Math.min(1, Math.max(0, (mood.sunPower - 0.85) / (2.45 - 0.85)));

/** The light of `mood` as the water sees it. */
function lightOf(mood: Mood): SurfaceLight {
  const sun = new Color(mood.sun).multiplyScalar(mood.sunPower);
  // The sky the water's body and its foam are lit by: overhead and all round the horizon, as the scene is lit.
  const sky = new Color(
    (mood.zenith[0] * 2 + mood.toward[0] + mood.away[0]) / 4,
    (mood.zenith[1] * 2 + mood.toward[1] + mood.away[1]) / 4,
    (mood.zenith[2] * 2 + mood.toward[2] + mood.away[2]) / 4,
  ).multiplyScalar(mood.skyPower);
  // A clear summer sea's own colours: what the water gives back out of its depth of the light it takes in (a clean
  // blue), what a crest's thin top lets through (a lighter aqua), and what a metre of it takes from the light that goes
  // down to the bed and comes back: nearly all the red, some of the green, little of the blue. The hour changes the
  // light, not the water.
  const deep = new Color().setRGB(WATER.deep[0], WATER.deep[1], WATER.deep[2]);
  const scatter = new Color().setRGB(WATER.scatter[0], WATER.scatter[1], WATER.scatter[2]);
  const absorb = new Color().setRGB(WATER.absorb[0], WATER.absorb[1], WATER.absorb[2]);
  // How much daylight there is: the foam's white and the play of light on the bed fade with it.
  const day = dayOf(mood);
  const foam = new Color(0.62, 0.68, 0.76).lerp(new Color(0.95, 0.97, 0.98), day);
  return { toSun: mood.toSun.clone().normalize(), sun, sky, deep, scatter, absorb, foam, caustics: 0.35 + 0.65 * day };
}

/** The water itself (see lightOf), as light's own red, green and blue. */
const WATER = { deep: [0.0042, 0.04, 0.09], scatter: [0.014, 0.085, 0.1], absorb: [2.5, 0.5, 0.27] } as const;
/**
 * The bed's disc against the surface's: as much wider, and laid about the point seen at the picture's middle this many
 * metres under the water (what lies deeper is seen further off).
 */
const BED_WIDER = 1.3;
const BED_UNDER = 3.6;

type Made = { surface: Surface; bed: Bed; mirror: Mirror; fft: FFTWaves | null; rings: number };

const place: RingPlace = { centre: new Vector3(), across: new Vector3(), along: new Vector3() };
const ahead = new Vector3();
const right = new Vector3();
const upward = new Vector3();

/**
 * The lake, about the place the camera looks at. `sky` is the sky as one picture (see mood); `islands` are the shapes
 * the water meets; `quality` low leaves out what a phone pays most for (the wave cascades, the mirror's breadth).
 * Mounted inside the village's canvas, whose frame is drawn by a callback of its own after this one's.
 */
export function Ocean({ mood, sky, islands, quality }: { mood: Mood; sky: Texture; islands: readonly OceanIsland[]; quality: Quality }) {
  const gl = useThree((state) => state.gl) as unknown as WebGPURenderer;
  const size = useThree((state) => state.size);
  const dpr = useThree((state) => state.viewport.dpr);
  const still = useStill();
  const works = useContext(WorksContext);
  /** The island whose water is lit now, and how far its light has come up (0 to 1). */
  const lit = useRef<{ island: OceanIsland | null; share: number }>({ island: null, share: 0 });
  const lake = useRef<Mesh>(null);
  const seen = useRef({ frames: 0, fftAt: -Infinity, view: new Matrix4(), projection: new Matrix4() });
  const geometry = useMemo(() => ringGeometry(RINGS[quality]), [quality]);
  // Built once for a quality; the sky is swapped into the surface as the hour changes (below).
  const made = useMemo<Made>(() => {
    const waves = new WaveField(VILLAGE_SEA);
    // The cascades are computed where the graphics card can: not under WebGL, and not on a phone.
    const computes = quality === 'high' && (gl.backend as { isWebGPUBackend?: boolean } | undefined)?.isWebGPUBackend === true;
    const fft = computes ? new FFTWaves(spectrumOf(VILLAGE_SEA), heightScale(VILLAGE_SEA), 64) : null;
    if (fft) fft.choppiness.value = VILLAGE_SEA.choppiness;
    const mirror = new Mirror();
    const surface = new Surface({
      waves,
      fft,
      detail: fft ? null : detailTexture(VILLAGE_SEA.windAngle),
      foam: foamTexture(),
      mirror: mirror.texture,
      sky,
      mirrorTaps: MIRROR[quality].taps,
      caustics: causticsTexture(),
    });
    // The bed is lit as ground is, and shaded by what stands over it, where the look is drawn in full.
    const bed = new Bed(surface.shapeNodes, surface.apronNodes, foamTexture(), VILLAGE_SEA.swell.angle, quality === 'high');
    return { surface, bed, mirror, fft, rings: RINGS[quality] };
  }, [gl, quality]);
  useEffect(
    () => () => {
      made.surface.dispose();
      made.bed.dispose();
      made.mirror.dispose();
      made.fft?.dispose();
    },
    [made],
  );
  useEffect(() => () => geometry.dispose(), [geometry]);
  // The cascades are computed once as soon as they are made, while the canvas is still being made ready: their passes
  // are put together then, not in the first frame shown.
  useEffect(() => made.fft?.update(gl, STILL_AT), [made, gl]);
  useEffect(() => {
    const light = lightOf(mood);
    made.surface.setLight(light);
    const day = dayOf(mood);
    made.surface.litTone.value.set(LIT.night[0] + (LIT.day[0] - LIT.night[0]) * day, LIT.night[1] + (LIT.day[1] - LIT.night[1]) * day, LIT.night[2] + (LIT.day[2] - LIT.night[2]) * day);
    made.bed.setLight(light.sun, light.toSun.y, light.sky);
    made.surface.setSky(sky);
  }, [made, mood, sky]);
  useEffect(() => made.surface.setIslands(islands), [made, islands]);
  useEffect(() => {
    const scale = MIRROR[quality].scale;
    made.mirror.setSize(size.width * dpr * scale, size.height * dpr * scale);
  }, [made, quality, size, dpr]);

  useFrame(({ scene, camera, clock }, delta) => {
    const mesh = lake.current;
    if (!mesh) return;
    const view = camera as OrthographicCamera;
    const { surface, bed, mirror, fft, rings } = made;
    // The water about the island under the pointer: its light comes up, and goes before another island's does.
    const wanted = works?.lit ?? null;
    const shown = lit.current;
    const step = Math.min(0.1, Math.max(0, delta)) / LIT_SECONDS;
    if (wanted !== shown.island) {
      shown.share = Math.max(0, shown.share - step * 2);
      if (shown.share === 0) {
        shown.island = wanted;
        surface.setLit(wanted);
      }
    } else if (wanted) shown.share = Math.min(1, shown.share + step);
    surface.litGlow.value = shown.share * shown.share * (3 - 2 * shown.share) * LIT.share;
    if (!placeRing(view, size.width, size.height, place)) return;
    surface.centre.value.set(place.centre.x, place.centre.z);
    surface.across.value.set(place.across.x, place.across.z);
    surface.along.value.set(place.along.x, place.along.z);
    surface.spacing.value = Math.max(place.across.length(), place.along.length()) / rings;
    view.getWorldDirection(ahead);
    surface.toCamera.value.copy(ahead).negate();
    // The picture's right and up as they lie on the water; the mirror's picture runs right to left (see Mirror).
    right.set(1, 0, 0).applyQuaternion(view.quaternion).setY(0).normalize();
    upward.set(ahead.x, 0, ahead.z).normalize();
    surface.screenRight.value.set(-right.x, -right.z);
    surface.screenUp.value.set(upward.x, upward.z);
    // A wave bends what it mirrors by the same stretch of water whatever the zoom.
    surface.bend.value.set((BEND_METRES * view.zoom) / size.width, (BEND_METRES * view.zoom) / size.height);
    surface.smear.value = (SMEAR_METRES * view.zoom) / size.height;
    // The picture's own right and up on the water, and how much of the canvas a metre takes: what is seen through the
    // water is bent by them.
    surface.perMetre.value.set(view.zoom / size.width, view.zoom / size.height);
    surface.pictureRight.value.set(right.x, right.z);
    surface.pictureUp.value.set(upward.x, upward.z);
    // The bed's disc, about the point seen at the picture's middle on it.
    const further = BED_UNDER / Math.max(0.2, Math.tan(Math.asin(Math.min(1, Math.max(0.05, -ahead.y)))));
    bed.centre.value.set(place.centre.x + upward.x * further, place.centre.z + upward.z * further);
    bed.across.value.set(place.across.x * BED_WIDER, place.across.z * BED_WIDER);
    bed.along.value.set(place.along.x * BED_WIDER, place.along.z * BED_WIDER);

    const time = still ? STILL_AT : clock.elapsedTime;
    surface.time.value = time;
    // A held-still lake keeps the cascades painted at STILL_AT (see the effect above); recomputing them every frame does nothing visible.
    const last = seen.current;
    if (!still && fft && Math.abs(time - last.fftAt) >= FFT_INTERVAL) {
      last.fftAt = time;
      fft.update(gl, time);
    }

    // Schlick's Fresnel for flat water seen from the camera's slant: whether the islands' reflection shows at all.
    const flat = 0.02 + 0.98 * (1 + ahead.y) ** 5;
    const share = Math.min(1, Math.max(0, (flat - MIRROR_FROM) / (MIRROR_FULL - MIRROR_FROM)));
    surface.mirrorShare.value = share * share * (3 - 2 * share);
    // The mirror is drawn afresh every other frame the camera moves, and otherwise only now and then: in a still scene, where
    // nothing it mirrors moves, seldom (an island may yet be raised).
    last.frames += 1;
    const moved = !last.view.equals(view.matrixWorld) || !last.projection.equals(view.projectionMatrix);
    last.view.copy(view.matrixWorld);
    last.projection.copy(view.projectionMatrix);
    if (share <= 0) {
      // Drawn afresh as soon as it is wanted again.
      last.frames = 0;
      return;
    }
    const mirrorEvery = still ? STILL_EVERY : moved ? 2 : MIRROR[quality].every;
    if (last.frames > 2 && last.frames % mirrorEvery !== 0) return;
    mirror.draw(gl, scene, view, mesh);
    surface.mirrorMatrix.value.copy(mirror.matrix);
  }, PRIORITY);

  return (
    <>
      {/* The bed: on the layer the camera sees and the lake's mirror does not look for, and drawn after the islands, so only what they leave open of it is shaded. A press goes through it as through the water (Stage's standingAt). */}
      <mesh name="lake" geometry={geometry} material={made.bed.material} frustumCulled={false} renderOrder={1} receiveShadow onUpdate={(mesh) => mesh.layers.set(GRASS_LAYER)} />
      <mesh ref={lake} name="lake" geometry={geometry} material={made.surface.material} frustumCulled={false} renderOrder={-1} />
    </>
  );
}
