import {
  BufferAttribute, BufferGeometry, CanvasTexture, DataTexture, MeshStandardMaterial, type Texture,
} from '../../grain/scene';
import {
  CanvasTexture as EyeCanvasTexture, DataTexture as EyeDataTexture, type Texture as EyeTexture,
} from 'thousand/scene';

import { materialFor, primitiveEnds, shareLampGain, type BuiltMesh } from './build';

// Three owns the renderer objects. The builder and paint worker own their CPU arrays.
const textures = new WeakMap<EyeTexture, Texture>();
const materials = new WeakMap<BuiltMesh['material'], MeshStandardMaterial>();

/** Share both the placeholder and the finished paint with all mounted copies. */
export function adapterTexture(source: EyeTexture): Texture {
  const existing = textures.get(source);
  if (existing) return existing;
  let target: Texture;
  if (source instanceof EyeDataTexture) {
    const data = new DataTexture();
    const update = () => {
      const image = source.image;
      if (!image) return;
      data.image = { data: image.data, width: image.width, height: image.height };
      data.needsUpdate = true;
    };
    update();
    source.addEventListener('painted', update);
    data.addEventListener('dispose', () => source.removeEventListener('painted', update));
    target = data;
  } else if (source instanceof EyeCanvasTexture && source.image) {
    target = new CanvasTexture(source.image);
  } else {
    throw new TypeError('Expected a painted surface or pane texture');
  }
  // The adapters use Three's numeric enum values. No colour conversion is applied to normal maps.
  target.wrapS = source.wrapS as Texture['wrapS'];
  target.wrapT = source.wrapT as Texture['wrapT'];
  target.minFilter = source.minFilter as Texture['minFilter'];
  target.magFilter = source.magFilter as Texture['magFilter'];
  target.format = source.format as Texture['format'];
  target.type = source.type as Texture['type'];
  target.colorSpace = source.colorSpace;
  target.flipY = source.flipY;
  target.unpackAlignment = source.unpackAlignment;
  target.generateMipmaps = source.generateMipmaps;
  target.anisotropy = source.anisotropy;
  target.repeat.set(source.repeat.x, source.repeat.y);
  target.offset.set(source.offset.x, source.offset.y);
  target.center.set(source.center.x, source.center.y);
  target.rotation = source.rotation;
  target.addEventListener('dispose', () => textures.delete(source));
  textures.set(source, target);
  return target;
}

function threeMaterial(mesh: BuiltMesh): MeshStandardMaterial {
  // A mesh compiled without painted surfaces can also be mounted later in R3F.
  const { look, material } = mesh;
  const needsPaint = look && ('pane' in look ? !material.emissiveMap : look.finish.surface !== 'plain' && !material.map);
  const source = look && needsPaint ? materialFor(look) : material;
  const existing = materials.get(source);
  if (existing) return existing;
  const result = new MeshStandardMaterial({
    vertexColors: true,
    roughness: source.roughness,
    metalness: source.metalness,
    side: source.side as MeshStandardMaterial['side'],
    opacity: source.opacity,
    transparent: source.transparent,
    depthWrite: source.depthWrite,
    depthTest: source.depthTest,
    alphaTest: source.alphaTest,
    emissiveIntensity: source.emissiveIntensity,
    map: source.map && adapterTexture(source.map),
    normalMap: source.normalMap && adapterTexture(source.normalMap),
    emissiveMap: source.emissiveMap && adapterTexture(source.emissiveMap),
  });
  result.vertexColors = true;
  // Both material APIs already store linear values.
  result.color.setRGB(source.color.r, source.color.g, source.color.b);
  result.emissive.setRGB(source.emissive.r, source.emissive.g, source.emissive.b);
  result.normalScale.set(source.normalScale.x, source.normalScale.y);
  shareLampGain(source, result);
  materials.set(source, result);
  return result;
}

/** A fresh geometry per mount, including the original winding, UVs and index width. */
export function threeBuiltMesh(mesh: BuiltMesh) {
  const geometry = new BufferGeometry();
  const ends = primitiveEnds.get(mesh);
  if (ends) geometry.userData['pieceEnds'] = ends;
  for (const [name, attr] of Object.entries(mesh.geometry.attributes)) {
    geometry.setAttribute(name, new BufferAttribute(attr.array, attr.itemSize, attr.normalized));
  }
  const index = mesh.geometry.index;
  if (index) geometry.setIndex(new BufferAttribute(index.array, index.itemSize, index.normalized));
  for (const group of mesh.geometry.groups) geometry.addGroup(group.start, group.count, group.materialIndex);
  return { geometry, material: threeMaterial(mesh), cast: mesh.cast };
}
