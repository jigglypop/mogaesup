import { createContext } from 'react';
import { Box3, DataTexture, LinearFilter, Matrix4, Vector3, type Group, type Mesh, type MeshBasicMaterial, type Object3D, type PlaneGeometry, type SkinnedMesh } from '../../grain/scene';

/** Only the Thousand-Eye model pass supplies this. The fallback scene keeps its existing shadows. */
export const WalkerGroundingContext = createContext(false);

/** Select foot vertices once on the cloned model, then sample their posed positions after each mixer update. */
export function walkerSole(figure: Object3D): () => number {
  const feet: { skin: SkinnedMesh; indices: number[] }[] = [];
  figure.traverse((object) => {
    const skin = object as SkinnedMesh;
    if (!skin.isSkinnedMesh) return;
    const { skinIndex, skinWeight } = skin.geometry.attributes;
    if (!skinIndex || !skinWeight) return;
    const foot = skin.skeleton.bones.map((bone) => /foot|toe/i.test(bone.name));
    const indices: number[] = [];
    for (let vertex = 0; vertex < skinIndex.count; vertex++) {
      for (let joint = 0; joint < skinIndex.itemSize; joint++) {
        if (skinWeight.getComponent(vertex, joint) > 0 && foot[skinIndex.getComponent(vertex, joint)]) {
          indices.push(vertex);
          break;
        }
      }
    }
    if (indices.length) feet.push({ skin, indices });
  });

  if (!feet.length) {
    // Unrigged guardians have a fixed base. The clone is still detached here.
    figure.updateMatrixWorld(true);
    const bottom = new Box3().setFromObject(figure, true).min.y;
    return () => Number.isFinite(bottom) ? bottom : 0;
  }

  const vertex = new Vector3();
  const inverse = new Matrix4();
  const local = new Matrix4();
  return () => {
    // Skinning uses world-space bone matrices. Cancel the holder and the previous
    // frame's body translation/scale before computing the next local correction.
    const body = figure.parent;
    if (body) {
      body.updateWorldMatrix(true, false);
      inverse.copy(body.matrixWorld).invert();
    } else inverse.identity();
    figure.updateMatrixWorld(true);
    let bottom = Infinity;
    for (let f = 0; f < feet.length; f++) {
      const { skin, indices } = feet[f]!;
      const m = local.multiplyMatrices(inverse, skin.matrixWorld).elements;
      for (let i = 0; i < indices.length; i++) {
        const point = skin.getVertexPosition(indices[i]!, vertex);
        // Only the vertical component is needed. Keep the adapter's exact
        // homogeneous divisor and operation order without writing X and Z.
        const x = point.x, y = point.y, z = point.z;
        const w = 1 / (m[3]! * x + m[7]! * y + m[11]! * z + m[15]! || 1);
        const height = (m[1]! * x + m[5]! * y + m[9]! * z + m[13]!) * w;
        if (height < bottom) bottom = height;
      }
    }
    return Number.isFinite(bottom) ? bottom : 0;
  };
}

export type WalkerShadow = Mesh<PlaneGeometry, MeshBasicMaterial>;

/** Both nodes share the ground holder. Only the body leaves it in a jump. */
export function placeWalkerBody(body: Group, shadow: WalkerShadow, sole: number, lift: number, sailing: boolean) {
  body.position.y = lift - sole * body.scale.y;
  shadow.visible = !sailing;
  // Painted lawn cells are 12 mm above the nominal ground (estate/painted.ts).
  shadow.position.y = 0.016;
  shadow.material.opacity = 0.34 / (1 + 2.5 * lift);
  shadow.scale.setScalar(1 + lift * 0.45);
}

let softShadow: DataTexture | undefined;

/** One small shared alpha falloff for all walkers, including visitors. */
export function walkerShadowMap(): DataTexture {
  if (softShadow) return softShadow;
  const size = 64;
  const pixels = new Uint8Array(size * size * 4).fill(255);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const r2 = ((x + 0.5) * 2 / size - 1) ** 2 + ((y + 0.5) * 2 / size - 1) ** 2;
      pixels[(y * size + x) * 4 + 3] = Math.round(255 * Math.max(0, 1 - r2) ** 3);
    }
  }
  softShadow = new DataTexture(pixels, size, size);
  softShadow.minFilter = softShadow.magFilter = LinearFilter;
  softShadow.needsUpdate = true;
  return softShadow;
}
