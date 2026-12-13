import { convertUploadedGlb } from './convert';
import type { ImportReply } from './source';

const port = self as unknown as {
  onmessage: (event: MessageEvent<ArrayBuffer>) => void;
  postMessage: (reply: ImportReply, transfer?: Transferable[]) => void;
};
port.onmessage = async ({ data }) => {
  try {
    const result = await convertUploadedGlb(data);
    port.postMessage(result, [result.grain]);
  } catch (error) {
    const reason = error instanceof Error ? error.message : '지원하지 않는 형식';
    port.postMessage({ error: '올린 GLB 모델을 변환하지 못했습니다. ' + reason });
  }
};
