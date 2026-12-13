// Dedicated worker only. No filesystem, CLI adapter, remote resources or texture
// decoding. Uploaded base-color images stay encoded, including expression maps.
import { WebIO, type Document } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer/decoder';
import { compile, encode } from '../../../scripts/gltf2grain-core.mjs';
import type { ImportMetadata, ImportResult } from './source';

async function hash(data: Uint8Array<ArrayBuffer>) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

// Only the wardrobe fields consumed by the existing viewer cross the worker
// boundary. Never assign arbitrary glTF extras to scene objects.
function metadata(doc: Document): ImportMetadata {
  const root = doc.getRoot();
  const scene = root.getDefaultScene() ?? root.listScenes()[0];
  if (!scene) throw new Error('모델의 장면을 찾을 수 없습니다.');
  const meshes = new Map(root.listMeshes().map((mesh, index) => [mesh, index]));
  const parts: ImportMetadata['parts'] = [];
  scene.traverse(node => {
    const mesh = node.getMesh();
    if (!mesh) return;
    let raw = node.getExtras().standard_slot ?? mesh.getExtras().standard_slot;
    for (let parent = node.getParentNode(); raw === undefined && parent; parent = parent.getParentNode())
      raw = parent.getExtras().standard_slot;
    const slot = typeof raw === 'string' ? raw : undefined;
    mesh.listPrimitives().forEach((_, primitive) => parts.push({ mesh: meshes.get(mesh)!, primitive, slot }));
  });
  const materials = root.listMaterials().map(m => {
    const { hidden_by_slots: slots, factory_expression_uv: expression } = m.getExtras();
    const hidden = typeof slots === 'string' ? slots : Array.isArray(slots)
      ? slots.filter((s): s is string => typeof s === 'string') : undefined;
    return { name: m.getName(), hidden, expression: typeof expression === 'string' ? expression : undefined };
  });
  return { parts, materials };
}

export async function convertUploadedGlb(data: ArrayBuffer): Promise<ImportResult> {
  const io = new WebIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
  // binaryToJSON rejects external buffers and images. Only read the supplied
  // in-memory JSONDocument, never a URL or a path relative to an upload.
  const source = await io.binaryToJSON(new Uint8Array(data));
  if (source.json.extensionsUsed?.includes('KHR_draco_mesh_compression'))
    throw new Error('Draco 압축 모델은 지원하지 않습니다.');
  await MeshoptDecoder.ready;
  const doc = await io.readJSON(source);
  const packed = await compile(doc, undefined, { hash });
  return { grain: encode(packed).buffer, meta: metadata(doc) };
}
