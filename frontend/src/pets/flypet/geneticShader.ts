/**
 * Meshy AI GLB Genetic Phenotype Shader (`onBeforeCompile`) & Vertex FFD (`flypet-wasm v4.2`).
 *
 * Preserves 100% of original PBR textures (`map`, `normalMap`, `roughnessMap`, `aoMap`) while
 * injecting live uniforms directly from `get_phenotype_json()`:
 * - `uCoatHueShift`: RGB <-> HSL coat hue rotation from `coat_hue` (L14), protecting dark eyes/nose.
 * - `uEpistasisMode`: `0` normal, `1` `pastel_dilute` (soft pastel desaturation), `2` `albino_mask`
 *   (desaturated snowy ivory + Fresnel rim light).
 * - `uPatternAmp`: local-coordinate (Y height, Z front/back) masks for bright belly fur, paw socks,
 *   dorsal spine gradient, and cheek blush.
 * - Static solid-mesh Vertex FFD (`uFfdEnabled = 1`): smoothstep deformations for `chubbiness`
 *   (torso X/Z), `stride_scale` (lower-limb Y stretch anchored at feet), and `ear_scale` (upper
 *   left/right head/ear outward flare). Rigged GLBs with a skeleton keep `uFfdEnabled = 0` and bind
 *   non-uniform bone scales onto Spine/Head/Ear/Limb/Tail bones instead.
 */
import {
  Box3,
  Color,
  Mesh,
  MeshStandardMaterial,
  Vector3,
  type Material,
  type Object3D,
  type SkinnedMesh,
} from '../../grain/scene';

import type { PetPhenotype } from './flypetClient';

export interface GeneticShaderUniforms {
  uGenActive: { value: number };
  uCoatHueShift: { value: number };
  uEpistasisMode: { value: number };
  uPatternAmp: { value: number };
  uBlushColor: { value: Color };
  uFfdEnabled: { value: number };
  uChubbiness: { value: number };
  uStrideScale: { value: number };
  uEarScale: { value: number };
  uBoundsMin: { value: Vector3 };
  uBoundsSize: { value: Vector3 };
  uBoundsCenter: { value: Vector3 };
}

export interface GeneticShaderOptions {
  /** Baseline coat hue (degrees) of the source GLB texture so neutral breeds remain unmodified. */
  baselineHueDeg?: number;
  /** True when the GLB has no skeleton and should use vertex-shader Smoothstep FFD. */
  useVertexFfd?: boolean;
}

const DEFAULT_BASELINE_HUE_DEG = 40;
const SHADER_CACHE_KEY = 'flypet-genetic-pbr-v42';

const VERTEX_DECL = /* glsl */ `
uniform float uFfdEnabled;
uniform float uChubbiness;
uniform float uStrideScale;
uniform float uEarScale;
uniform vec3 uBoundsMin;
uniform vec3 uBoundsSize;
uniform vec3 uBoundsCenter;
varying vec3 vGenLocalNorm;
`;

const VERTEX_FFD_BODY = /* glsl */ `
#include <begin_vertex>
vec3 genSafeSize = max(uBoundsSize, vec3(0.0001));
vec3 genNorm = clamp((transformed - uBoundsMin) / genSafeSize, 0.0, 1.0);
vGenLocalNorm = genNorm;
if (uFfdEnabled > 0.5) {
  float genCx = (genNorm.x - 0.5) * 2.0;
  // 1. chubbiness: center torso X/Z smoothstep swell/contraction
  float genTorsoMask = smoothstep(0.18, 0.42, genNorm.y) * (1.0 - smoothstep(0.68, 0.88, genNorm.y));
  float genChubDelta = (uChubbiness - 0.5) * 0.46 * genTorsoMask;
  transformed.x += (transformed.x - uBoundsCenter.x) * genChubDelta;
  transformed.z += (transformed.z - uBoundsCenter.z) * (genChubDelta * 0.72);
  // 2. stride_scale: lower limb region Y stretch keeping paws anchored at y = uBoundsMin.y
  float genLegStretch = (uStrideScale - 1.0) * 0.48;
  float genLegZone = smoothstep(0.0, 0.38, genNorm.y);
  transformed.y += genLegStretch * genLegZone * genSafeSize.y * 0.40;
  // 3. ear_scale: upper left/right head & ear outward expansion
  float genEarMask = smoothstep(0.68, 0.92, genNorm.y) * smoothstep(0.20, 0.62, abs(genCx));
  float genEarDelta = (uEarScale - 0.5) * 0.40 * genEarMask;
  transformed.x += sign(genCx) * genEarDelta * genSafeSize.x * 0.36;
  transformed.y += max(genEarDelta, -0.10) * genSafeSize.y * 0.24;
}
`;

const FRAGMENT_DECL = /* glsl */ `
uniform float uGenActive;
uniform float uCoatHueShift;
uniform float uEpistasisMode;
uniform float uPatternAmp;
uniform vec3 uBlushColor;
varying vec3 vGenLocalNorm;

vec3 genRgb2Hsl(vec3 c) {
  float cMax = max(c.r, max(c.g, c.b));
  float cMin = min(c.r, min(c.g, c.b));
  float delta = cMax - cMin;
  float l = 0.5 * (cMax + cMin);
  float s = 0.0;
  float h = 0.0;
  if (delta > 1e-5) {
    s = delta / (1.0 - abs(2.0 * l - 1.0) + 1e-5);
    if (cMax == c.r) {
      h = mod((c.g - c.b) / delta, 6.0);
    } else if (cMax == c.g) {
      h = (c.b - c.r) / delta + 2.0;
    } else {
      h = (c.r - c.g) / delta + 4.0;
    }
    h = fract(h / 6.0);
  }
  return vec3(h, clamp(s, 0.0, 1.0), clamp(l, 0.0, 1.0));
}

float genHue2Rgb(float p, float q, float t) {
  float tt = fract(t);
  if (tt < 1.0 / 6.0) return p + (q - p) * 6.0 * tt;
  if (tt < 0.5) return q;
  if (tt < 2.0 / 3.0) return p + (q - p) * (2.0 / 3.0 - tt) * 6.0;
  return p;
}

vec3 genHsl2Rgb(vec3 hsl) {
  float h = hsl.x;
  float s = hsl.y;
  float l = hsl.z;
  if (s <= 1e-5) return vec3(l);
  float q = l < 0.5 ? l * (1.0 + s) : l + s - l * s;
  float p = 2.0 * l - q;
  return vec3(
    genHue2Rgb(p, q, h + 1.0 / 3.0),
    genHue2Rgb(p, q, h),
    genHue2Rgb(p, q, h - 1.0 / 3.0)
  );
}
`;

const FRAGMENT_COAT_BODY = /* glsl */ `
#include <map_fragment>
if (uGenActive > 0.01) {
  float genLum = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
  // Preserve jet-black pupils, eyelashes, and dark nose leather while rotating coat fur
  float genFurMask = smoothstep(0.07, 0.22, genLum);
  vec3 genHsl = genRgb2Hsl(diffuseColor.rgb);
  genHsl.x = fract(genHsl.x + uCoatHueShift);
  if (uEpistasisMode > 1.5) {
    // albino_mask: strong desaturation + snowy luminance boost (Fresnel rim added post-lighting)
    genHsl.y *= 0.16;
    genHsl.z = mix(genHsl.z, 0.94, 0.58);
  } else if (uEpistasisMode > 0.5) {
    // pastel_dilute: soft pastel saturation dilution
    genHsl.y *= 0.55;
    genHsl.z = mix(genHsl.z, 0.85, 0.26);
  }
  vec3 genRgb = genHsl2Rgb(genHsl);

  float genPat = clamp(uPatternAmp, 0.0, 1.0);
  float genCx = (vGenLocalNorm.x - 0.5) * 2.0;
  float genCz = (vGenLocalNorm.z - 0.5) * 2.0;
  // Bright belly fur (mid-lower underside)
  float genBellyMask = smoothstep(0.18, 0.34, vGenLocalNorm.y)
    * (1.0 - smoothstep(0.46, 0.62, vGenLocalNorm.y))
    * (1.0 - smoothstep(0.28, 0.68, abs(genCx)))
    * smoothstep(-0.35, 0.55, genCz);
  // Paw socks (lower paws)
  float genSockMask = 1.0 - smoothstep(0.06, 0.20, vGenLocalNorm.y);
  // Dorsal spine gradient (upper back ridge)
  float genSpineMask = smoothstep(0.56, 0.78, vGenLocalNorm.y)
    * (1.0 - smoothstep(0.16, 0.44, abs(genCx)))
    * (1.0 - smoothstep(-0.05, 0.32, genCz));
  // Cheek blush (upper front cheeks)
  float genBlushMask = smoothstep(0.54, 0.72, vGenLocalNorm.y)
    * (1.0 - smoothstep(0.76, 0.90, vGenLocalNorm.y))
    * smoothstep(0.16, 0.32, abs(genCx))
    * (1.0 - smoothstep(0.42, 0.64, abs(genCx)))
    * smoothstep(0.18, 0.50, genCz);

  vec3 genCream = vec3(0.97, 0.94, 0.89);
  genRgb = mix(genRgb, genCream, (genBellyMask * 0.28 + genSockMask * 0.34) * genPat);
  genRgb = mix(genRgb, genRgb * 0.78, genSpineMask * 0.30 * genPat);
  genRgb = mix(genRgb, uBlushColor, genBlushMask * 0.42 * genPat);

  diffuseColor.rgb = mix(diffuseColor.rgb, genRgb, uGenActive * genFurMask);
}
`;

const FRAGMENT_RIM_BODY = /* glsl */ `
if (uGenActive > 0.01 && uEpistasisMode > 1.5) {
  vec3 genV = normalize(vViewPosition);
  vec3 genN = normalize(normal);
  float genRim = pow(1.0 - clamp(abs(dot(genN, genV)), 0.0, 1.0), 2.4);
  gl_FragColor.rgb += vec3(0.98, 0.95, 1.0) * genRim * 0.34 * uGenActive;
}
#include <dithering_fragment>
`;

/** Convert `epistasis_mode` string into numeric shader uniform (`0=normal`, `1=pastel_dilute`, `2=albino_mask`). */
export function epistasisModeToUniform(mode: string | undefined): number {
  if (mode === 'albino_mask') return 2;
  if (mode === 'pastel_dilute') return 1;
  return 0;
}

/** Shortest normalized hue rotation in `[-0.5, +0.5]` from `baselineHueDeg` to `coatHueDeg`. */
export function computeCoatHueShift(coatHueDeg: number, baselineHueDeg = DEFAULT_BASELINE_HUE_DEG): number {
  const raw = (((coatHueDeg - baselineHueDeg) % 360) + 540) % 360 - 180;
  return raw / 360;
}

/** Detect whether an Object3D hierarchy contains a genuine rigged skeleton (`SkinnedMesh` with bones). */
export function hasGlbSkeleton(root: Object3D): boolean {
  let found = false;
  root.traverse((node) => {
    if (found) return;
    const skinned = node as SkinnedMesh;
    if (skinned.isSkinnedMesh && skinned.skeleton && skinned.skeleton.bones.length > 0) {
      found = true;
    }
  });
  return found;
}

/** Compute local-space bounding metrics for one mesh geometry (used by both FFD and coat markings). */
function computeGeometryBounds(mesh: Mesh): { min: Vector3; size: Vector3; center: Vector3 } {
  const geom = mesh.geometry;
  if (!geom.boundingBox) {
    geom.computeBoundingBox();
  }
  const bb = geom.boundingBox ?? new Box3(new Vector3(-0.25, 0, -0.25), new Vector3(0.25, 0.5, 0.25));
  const min = bb.min.clone();
  const size = bb.getSize(new Vector3());
  if (size.x < 1e-4) size.x = 0.5;
  if (size.y < 1e-4) size.y = 0.5;
  if (size.z < 1e-4) size.z = 0.5;
  const center = bb.getCenter(new Vector3());
  return { min, size, center };
}

/**
 * Patch a single `MeshStandardMaterial` / `MeshPhysicalMaterial` via `onBeforeCompile` so live
 * phenotype uniforms modulate coat hue, epistasis, markings, and (for static meshes) vertex FFD
 * without altering original PBR texture bindings.
 */
export function patchMaterialWithGeneticShader(
  material: MeshStandardMaterial,
  bounds: { min: Vector3; size: Vector3; center: Vector3 },
  useVertexFfd: boolean,
): GeneticShaderUniforms {
  const existing = material.userData.__geneticUniforms as GeneticShaderUniforms | undefined;
  if (existing) {
    existing.uFfdEnabled.value = useVertexFfd ? 1 : 0;
    return existing;
  }

  const uniforms: GeneticShaderUniforms = {
    uGenActive: { value: 0 },
    uCoatHueShift: { value: 0 },
    uEpistasisMode: { value: 0 },
    uPatternAmp: { value: 0.5 },
    uBlushColor: { value: new Color('#f6a5b8') },
    uFfdEnabled: { value: useVertexFfd ? 1 : 0 },
    uChubbiness: { value: 0.5 },
    uStrideScale: { value: 1.0 },
    uEarScale: { value: 0.5 },
    uBoundsMin: { value: bounds.min.clone() },
    uBoundsSize: { value: bounds.size.clone() },
    uBoundsCenter: { value: bounds.center.clone() },
  };

  const prevOnBeforeCompile = material.onBeforeCompile;
  material.customProgramCacheKey = () => SHADER_CACHE_KEY;
  material.onBeforeCompile = (shader, renderer) => {
    prevOnBeforeCompile?.call(material, shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    if (!shader.vertexShader.includes('uFfdEnabled')) {
      shader.vertexShader = `${VERTEX_DECL}\n${shader.vertexShader}`;
      shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', VERTEX_FFD_BODY);
    }
    if (!shader.fragmentShader.includes('uCoatHueShift')) {
      shader.fragmentShader = `${FRAGMENT_DECL}\n${shader.fragmentShader}`;
      shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', FRAGMENT_COAT_BODY);
      shader.fragmentShader = shader.fragmentShader.replace('#include <dithering_fragment>', FRAGMENT_RIM_BODY);
    }
  };
  material.userData.__geneticUniforms = uniforms;
  material.userData.__geneticPatched = true;
  material.needsUpdate = true;
  return uniforms;
}

/**
 * Install the genetic PBR shader + FFD patch across every `MeshStandardMaterial` and
 * `MeshPhysicalMaterial` on a loaded GLB hierarchy (cloning materials once so each pet instance
 * has isolated uniforms).
 */
export function installGeneticShadersOnGlb(
  root: Object3D,
  options: GeneticShaderOptions = {},
): GeneticShaderUniforms[] {
  const already = root.userData.__geneticUniformList as GeneticShaderUniforms[] | undefined;
  const useVertexFfd = options.useVertexFfd ?? !hasGlbSkeleton(root);
  if (already) {
    for (const u of already) u.uFfdEnabled.value = useVertexFfd ? 1 : 0;
    return already;
  }

  const list: GeneticShaderUniforms[] = [];
  const clonedMaterials = new Map<MeshStandardMaterial, MeshStandardMaterial>();

  root.traverse((node) => {
    const mesh = node as Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;
    const bounds = computeGeometryBounds(mesh);
    const isArray = Array.isArray(mesh.material);
    const rawList: Material[] = isArray ? (mesh.material as Material[]) : [mesh.material as Material];
    let replaced = false;
    const nextList: Material[] = rawList.map((mat) => {
      if (!(mat instanceof MeshStandardMaterial)) return mat;
      let owned = clonedMaterials.get(mat);
      if (!owned) {
        owned = mat.clone();
        clonedMaterials.set(mat, owned);
        list.push(patchMaterialWithGeneticShader(owned, bounds, useVertexFfd));
      }
      replaced = true;
      return owned;
    });
    if (replaced) {
      mesh.material = isArray ? nextList : nextList[0]!;
    }
  });

  root.userData.__geneticUniformList = list;
  root.userData.__geneticDeformMode = useVertexFfd ? 'ffd' : 'bone';
  return list;
}

/**
 * Push live `PetPhenotype` values (`get_phenotype_json()`) into every patched material uniform on
 * the GLB in O(1) without triggering shader recompilation.
 */
export function syncGeneticShaderUniforms(
  root: Object3D,
  phenotype: PetPhenotype | null | undefined,
  options: GeneticShaderOptions = {},
): void {
  const list = installGeneticShadersOnGlb(root, options);
  if (list.length === 0) return;

  const morph = phenotype?.morphology ?? null;
  const active = Boolean(phenotype && morph);
  const custom = Boolean(phenotype && (phenotype.primarch_id !== null || phenotype.generation > 1));
  const baselineHue = options.baselineHueDeg ?? DEFAULT_BASELINE_HUE_DEG;

  const genActive = !active ? 0 : custom ? 1.0 : 0.45;
  const hueShift = morph ? computeCoatHueShift(morph.coat_hue, baselineHue) : 0;
  const epiMode = epistasisModeToUniform(phenotype?.epistasis_mode);
  const patAmp = morph ? morph.pattern_amp : 0.5;
  const chub = morph ? morph.chubbiness : 0.5;
  const stride = morph ? morph.stride_scale : 1.0;
  const ear = morph ? morph.ear_scale : 0.5;
  const blushHex = morph?.blush_hex ?? '#f6a5b8';

  for (const u of list) {
    u.uGenActive.value = genActive;
    u.uCoatHueShift.value = custom ? hueShift : hueShift * 0.35;
    u.uEpistasisMode.value = epiMode;
    u.uPatternAmp.value = patAmp;
    u.uBlushColor.value.set(blushHex);
    u.uChubbiness.value = chub;
    u.uStrideScale.value = stride;
    u.uEarScale.value = ear;
  }
}
