import { gearCos, gearHypot, gearSin, gearSqrt } from 'thousand/gear';
import { Color, DataTexture, DataUtils, EquirectangularReflectionMapping, HalfFloatType, LinearFilter, RepeatWrapping, RGBAFormat, Vector3 } from '../../grain/scene';

// The hour the village is seen at: where the sun stands, what colour its light and the sky's are, and how the sea
// answers them. The sun's lamp, the sky the scene is lit by, the haze and the water all read the same mood, so they agree.

export { WATER_LEVEL } from './waterLevel';

type Rgb = [number, number, number];

export type Mood = {
  /** From the scene toward the sun. */
  toSun: Vector3;
  sun: string;
  sunPower: number;
  /** The sky overhead, at the horizon under the sun, and at the horizon away from it; then what the ground gives back. */
  zenith: Rgb;
  toward: Rgb;
  away: Rgb;
  ground: Rgb;
  /** The glow about the sun. */
  glow: Rgb;
  /** How strongly the sky lights the scene. */
  skyPower: number;
  /** The air's colour in the distance. */
  haze: string;
  /** The sea where nothing is drawn. */
  deep: string;
  /** Lamps and lit windows: a little by day, more as it gets dark. */
  lamps: number;
  /** How bright the picture is developed. */
  exposure: number;
};

/** A colour as the light it stands for, `gain` times as bright. */
function light(hex: string, gain = 1): Rgb {
  const color = new Color(hex);
  return [color.r * gain, color.g * gain, color.b * gain];
}

/** 한여름 낮: the sun high over the viewer's left shoulder, warm balanced daylight that keeps highlights clean. */
export const SUMMER: Mood = {
  toSun: new Vector3(-0.4, 1.02, 0.8).normalize(),
  sun: '#fff2df',
  sunPower: 2.45,
  zenith: light('#3c86e6', 0.95),
  toward: light('#dceeff', 1.18),
  away: light('#a8d2f4', 1.02),
  ground: light('#8f9a80', 0.48),
  glow: light('#fff2d6', 0.85),
  skyPower: 0.6,
  haze: '#8bc6ea',
  deep: '#2a7fb0',
  lamps: 0.3,
  exposure: 0.86,
};

/** 여름밤: a high moon, the sky's deep blue, lamps and windows carrying the picture, the shallows still seen. */
export const NIGHT: Mood = {
  toSun: new Vector3(-0.4, 0.9, 0.82).normalize(),
  sun: '#bcd2ff',
  sunPower: 1.05,
  zenith: light('#101d4d', 0.9),
  toward: light('#44609f', 0.85),
  away: light('#2a427e', 0.75),
  ground: light('#1c2436', 0.4),
  glow: light('#a9c0ff', 0.45),
  skyPower: 0.8,
  haze: '#132248',
  deep: '#0b1c40',
  lamps: 1.7,
  exposure: 1.22,
};

const smooth = (from: number, to: number, value: number) => {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
};
const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** The sky's light from direction (x, y, z), a unit vector. */
function skyAt(mood: Mood, x: number, y: number, z: number): Rgb {
  const flat = gearHypot(x, z) || 1;
  const sunFlat = gearHypot(mood.toSun.x, mood.toSun.z) || 1;
  const facing = (x * mood.toSun.x + z * mood.toSun.z) / (flat * sunFlat);
  const horizon = mix(mood.away, mood.toward, smooth(-1, 1, facing) ** 1.5);
  let color: Rgb;
  if (y >= 0) color = mix(horizon, mood.zenith, gearSqrt(y));
  else color = mix([horizon[0] * 0.7, horizon[1] * 0.7, horizon[2] * 0.7], mood.ground, smooth(0, -0.3, y));
  const toSun = Math.max(0, x * mood.toSun.x + y * mood.toSun.y + z * mood.toSun.z);
  const halo = toSun ** 6 * 0.9 + toSun ** 48 * 2.5;
  return [color[0] + mood.glow[0] * halo, color[1] + mood.glow[1] * halo, color[2] + mood.glow[2] * halo];
}

const SKY_WIDTH = 256;
const SKY_HEIGHT = 128;

/** The whole sky as one picture (longitude across, latitude up), in light's own units: what lights the scene. */
export function skyTexture(mood: Mood): DataTexture {
  const data = new Uint16Array(SKY_WIDTH * SKY_HEIGHT * 4);
  for (let row = 0; row < SKY_HEIGHT; row++) {
    const latitude = ((row + 0.5) / SKY_HEIGHT - 0.5) * Math.PI;
    for (let column = 0; column < SKY_WIDTH; column++) {
      const longitude = ((column + 0.5) / SKY_WIDTH - 0.5) * Math.PI * 2;
      const [r, g, b] = skyAt(mood, gearCos(latitude) * gearCos(longitude), gearSin(latitude), gearCos(latitude) * gearSin(longitude));
      const at = (row * SKY_WIDTH + column) * 4;
      data[at] = DataUtils.toHalfFloat(r);
      data[at + 1] = DataUtils.toHalfFloat(g);
      data[at + 2] = DataUtils.toHalfFloat(b);
      data[at + 3] = DataUtils.toHalfFloat(1);
    }
  }
  const texture = new DataTexture(data, SKY_WIDTH, SKY_HEIGHT, RGBAFormat, HalfFloatType);
  texture.mapping = EquirectangularReflectionMapping;
  texture.minFilter = texture.magFilter = LinearFilter;
  texture.wrapS = RepeatWrapping;
  texture.needsUpdate = true;
  return texture;
}
