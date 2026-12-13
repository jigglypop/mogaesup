// @vitest-environment node
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { needsDictionary, parseGrain } from '../assets/binary';
import { convertUploadedGlb } from './convert';
import { importUploadedModel, isUploadedModel, type ImportReply } from './source';
import { GrainModelLoader } from '../model';
import type { SkinnedMesh } from 'thousand/scene';

const guardian = () => Uint8Array.from(readFileSync('public/gltf/guardians/02.glb')).buffer;

// Edit only the JSON chunk. Retain the real binary meshopt streams and images.
type Fixture = {
  nodes: Array<{ mesh?: number; extras?: Record<string, unknown> }>;
  materials: Array<{ extras?: Record<string, unknown> }>;
  meshes: Array<{ primitives: unknown[] }>;
  images: Array<{ uri: string }>;
};
function changed(edit: (json: Fixture) => void) {
  const source = new Uint8Array(guardian());
  const oldSize = new DataView(source.buffer).getUint32(12, true);
  const doc = JSON.parse(new TextDecoder().decode(source.subarray(20, 20 + oldSize)));
  edit(doc);
  const bytes = new TextEncoder().encode(JSON.stringify(doc));
  const size = (bytes.length + 3) & ~3;
  const out = new Uint8Array(source.byteLength - oldSize + size);
  out.set(source.subarray(0, 20));
  out.fill(32, 20, 20 + size);
  out.set(bytes, 20);
  out.set(source.subarray(20 + oldSize), 20 + size);
  const header = new DataView(out.buffer);
  header.setUint32(8, out.length, true);
  header.setUint32(12, size, true);
  return out.buffer;
}

afterEach(() => vi.unstubAllGlobals());

describe('isolated user GLB imports', () => {
  it('keeps built-in assets on the offline path, including a failed lookup', async () => {
    for (const path of ['/gltf/man.glb', 'gltf/guardians/02.glb?rev=3#here',
      '/character/references/oatmeal-utility-blouson-web.glb', '/api/artifacts/abc.grain', '/uploaded.gltf'])
      expect(isUploadedModel(path)).toBe(false);
    for (const path of ['/models/look.glb?rev=2', '/api/jobs/job/slot.runtime.glb', '/api/avatar/artifacts/model',
      'blob:https://example.com/asset', 'https://example.com/model.glb'])
      expect(isUploadedModel(path)).toBe(true);
    const request = vi.fn(async () => new Response('gone', { status: 404 }));
    vi.stubGlobal('fetch', request);
    await expect(new GrainModelLoader().loadAsync('/gltf/missing.glb')).rejects.toThrow('404');
    expect(request.mock.calls).toEqual([['/gltf/missing.grain']]);
  });

  it('converts an embedded skinned Meshopt upload to self-contained GRN2 with wearable metadata', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const glb = changed(doc => {
      const node = doc.nodes.find(n => n.mesh === 0)!;
      node.extras = { standard_slot: 'hat', copied: false };
      doc.materials[0]!.extras = { hidden_by_slots: ['hat'], factory_expression_uv: 'expression-base-color-uv-v1' };
      doc.meshes[0]!.primitives.push(doc.meshes[0]!.primitives[0]);
    });
    const { grain, meta } = await convertUploadedGlb(glb);
    expect(needsDictionary(grain)).toBe(false);
    const asset = parseGrain(grain);
    expect(asset.clips).toHaveLength(7);
    expect(asset.primitives[0]!.skinned).toBe(true);
    expect(asset.primitives[0]!.indices.length).toBeGreaterThan(0);
    expect(asset.images).toHaveLength(1);
    expect(meta.parts).toEqual([{ mesh: 0, primitive: 0, slot: 'hat' }, { mesh: 0, primitive: 1, slot: 'hat' }]);
    expect(meta.materials[0]).toMatchObject({ hidden: ['hat'], expression: 'expression-base-color-uv-v1' });
    vi.stubGlobal('createImageBitmap', async () => ({ width: 16, height: 16, close() {} }));
    vi.stubGlobal('Worker', class {
      onmessage?: (event: { data: ImportReply }) => void;
      postMessage() { this.onmessage?.({ data: { grain, meta } }); }
      terminate() {}
    });
    const model = await new GrainModelLoader().parseAsync(glb, '/models/wearable.glb');
    const meshes = model.scene.children.filter(item => (item as SkinnedMesh).isSkinnedMesh) as SkinnedMesh[];
    expect(meshes).toHaveLength(2);
    expect(meshes[0]!.skeleton!.bones[0]).toBe(meshes[1]!.skeleton!.bones[0]);
    expect(meshes[0]!.userData.standard_slot).toBe('hat');
    expect(model.parser.associations.get(meshes[1]!)).toMatchObject({ meshes: 0, primitives: 1 });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('rejects external resources and malformed input without secondary requests', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const glb = changed(doc => { doc.images[0] = { uri: 'https://example.com/image.png' }; });
    await expect(convertUploadedGlb(glb)).rejects.toThrow(/external images/);
    await expect(importUploadedModel(new ArrayBuffer(8))).rejects.toThrow('GLB 2.0');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('transfers ownership and terminates the worker on abort and conversion errors', async () => {
    const terminate = vi.fn();
    let reply: ((event: { data: ImportReply }) => void) | undefined;
    vi.stubGlobal('Worker', class {
      terminate = terminate;
      set onmessage(value: typeof reply) { reply = value; }
      postMessage(bytes: ArrayBuffer, transfer: ArrayBuffer[]) { structuredClone(bytes, { transfer }); }
    });
    const control = new AbortController();
    const bytes = guardian();
    const pending = importUploadedModel(bytes, control.signal);
    expect(bytes.byteLength).toBe(0);
    control.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    const failed = importUploadedModel(guardian());
    reply!({ data: { error: 'unsupported' } });
    await expect(failed).rejects.toThrow('unsupported');
    expect(terminate).toHaveBeenCalledTimes(2);
  });
});
