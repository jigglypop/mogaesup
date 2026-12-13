// The site never requests a GLB for its packaged models. Uploads and catalog
// artifacts have a separate contract: fetch *their original bytes* exactly once.
export function isUploadedModel(source: string) {
  const base = new URL(import.meta.env.BASE_URL, globalThis.location?.origin || 'http://localhost');
  const url = new URL(source, base);
  if (url.protocol === 'blob:') return true;
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return false;
  const path = url.pathname;
  if (url.origin === base.origin && (path.startsWith(base.pathname + 'gltf/') ||
    path.startsWith(base.pathname + 'character/references/'))) return false;
  if (/\.(?:grain|gltf)$/i.test(path)) return false;
  return /\.glb$/i.test(path) || path.startsWith('/api/') || path.startsWith('/models/');
}

export type ImportMetadata = {
  parts: Array<{ mesh: number; primitive: number; slot?: string }>;
  materials: Array<{ name: string; hidden?: string | string[]; expression?: string }>;
};
export type ImportResult = { grain: ArrayBuffer; meta: ImportMetadata };
export type ImportReply = ImportResult | { error: string };

export function validateGlb(data: ArrayBuffer) {
  const header = new DataView(data);
  if (header.byteLength < 20 || header.getUint32(0, true) !== 0x46546c67 ||
      header.getUint32(4, true) !== 2 || header.getUint32(8, true) !== data.byteLength)
    throw new Error('올린 파일이 올바른 GLB 2.0 모델이 아닙니다.');
}

// Ownership transfers only after the caller has verified the source digest.
// One worker per active conversion isolates decoder state and allows cancellation
// while the mesh decoder or packer is executing synchronously.
export async function importUploadedModel(data: ArrayBuffer, signal?: AbortSignal): Promise<ImportResult> {
  signal?.throwIfAborted();
  validateGlb(data);
  const worker = new Worker(new URL('./upload.worker.ts', import.meta.url), { type: 'module', name: 'grain-import' });
  let cancel: (() => void) | undefined;
  try {
    return await new Promise<ImportResult>((resolve, reject) => {
      cancel = () => reject(signal?.reason);
      signal?.addEventListener('abort', cancel, { once: true });
      worker.onmessage = ({ data }: MessageEvent<ImportReply>) => {
        if ('error' in data) reject(new Error(data.error));
        else resolve(data);
      };
      worker.onerror = worker.onmessageerror = () => reject(new Error('모델 변환을 완료하지 못했습니다.'));
      worker.postMessage(data, [data]);
    });
  } finally {
    if (cancel) signal?.removeEventListener('abort', cancel);
    worker.terminate();
  }
}
