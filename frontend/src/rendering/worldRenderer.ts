import { WebGPURenderer } from '../grain/surface';

export const RENDERER_LOST_EVENT = 'gaesup:renderer-lost';

export function announceRendererLost(info: unknown): void {
  console.warn('WebGPU device lost', info);
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(RENDERER_LOST_EVENT, { detail: info }));
}

type RendererProps = NonNullable<ConstructorParameters<typeof WebGPURenderer>[0]>;

export async function createWorldRenderer(props: RendererProps = {}) {
  const renderer = new WebGPURenderer({ ...props, antialias: props.antialias ?? true });
  try {
    await renderer.init();
  } catch (error) {
    renderer.dispose();
    throw error;
  }
  renderer.onDeviceLost = announceRendererLost;
  // Disposing the canvas can lose the device on purpose.
  let disposed = false;
  const dispose = renderer.dispose.bind(renderer);
  const once = () => {
    if (disposed) return;
    disposed = true;
    renderer.onDeviceLost = () => {};
    dispose();
  };
  Object.defineProperties(renderer, {
    dispose: { configurable: true, writable: true, value: once },
    forceContextLoss: { configurable: true, writable: true, value: once },
  });
  return renderer;
}
