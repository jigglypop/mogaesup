import type { Document } from '@gltf-transform/core';

export function compile(doc: Document, filename: string | undefined, adapters: {
  hash: (bytes: Uint8Array<ArrayBuffer>) => string | Promise<string>;
}): Promise<unknown>;
export function encode(model: unknown): Uint8Array<ArrayBuffer>;
