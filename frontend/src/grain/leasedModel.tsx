import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { disposeObjectResources } from '../character/assets/gpu-resources';
import { GrainModelLoader, type GLTF } from './model';
import { AnimationMixer, Mesh, MeshStandardMaterial, clone } from './scene';
import { useFrame } from './host';
import { normalizeImportedMaterials } from './view';

type Lease = { gltf: GLTF; release(): void };
type Entry = { users: number; model: Promise<GLTF> };
const loaded = new Map<string, Entry>();
const listeners = new Set<() => void>();
const loader = new GrainModelLoader();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
let progress = { loaded: 0, total: 0, item: '' };
const snapshot = () => progress;
function publish(item: string, start: boolean) {
  progress = { item, total: progress.total + Number(start), loaded: progress.loaded + Number(!start) };
  for (const listener of listeners) listener();
}

export function useWorldLoadProgress() {
  const values = useSyncExternalStore(subscribe, snapshot);
  const [ready, setReady] = useState(false);
  const waiting = values.loaded < values.total;
  useEffect(() => {
    if (ready || waiting) return;
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => setReady(true));
    });
    return () => cancelAnimationFrame(frame);
  }, [ready, waiting, values.total]);
  return { ...values, stage: ready ? 'ready' as const : waiting ? 'assets' as const : 'shaders' as const,
    progress: ready ? 1 : waiting ? .8 * values.loaded / values.total : .9 };
}

export const gltfAssetCache = {
  async acquire(source: string): Promise<Lease> {
    const url = source.startsWith('gltf/') ? '/' + source : source;
    let entry = loaded.get(url);
    if (!entry) {
      publish(url, true);
      entry = { users: 0, model: loader.loadAsync(url).finally(() => publish(url, false)) };
      loaded.set(url, entry);
    }
    const slot = entry;
    slot.users++;
    let gltf: GLTF;
    try { gltf = await slot.model; }
    catch (error) {
      if (loaded.get(url) === slot) loaded.delete(url);
      throw error;
    }
    let held = true;
    return { gltf, release() {
      if (!held) return;
      held = false;
      if (--slot.users === 0) {
        loaded.delete(url);
        disposeObjectResources(gltf.scenes);
      }
    } };
  },
};

export function useLeasedModel(url?: string) {
  const [model, setModel] = useState<GLTF>();
  useEffect(() => {
    let active = true, held: Lease | undefined;
    setModel(undefined);
    if (url) void gltfAssetCache.acquire(url).then(lease => {
      if (!active) { lease.release(); return; }
      held = lease;
      const scene = clone(lease.gltf.scene);
      setModel({ ...lease.gltf, scene, scenes: [scene] });
    }, error => { if (active) console.warn('Could not load island model', url, error); });
    return () => { active = false; held?.release(); };
  }, [url]);
  return model;
}

export function ModelInstance({ asset, clip, tint, figure }: {
  asset: GLTF; clip?: string; tint?: string; figure?: boolean;
}) {
  const mixer = useMemo(() => new AnimationMixer(asset.scene), [asset]);
  useEffect(() => {
    if (!figure && !tint) return;
    const restore: (() => void)[] = [];
    asset.scene.traverse(node => {
      if (!(node instanceof Mesh)) return;
      const original = node.material;
      const unique = (Array.isArray(original) ? original : [original]).map(material => {
        const copy = material.clone();
        if (tint && copy instanceof MeshStandardMaterial) copy.color.set(tint);
        return copy;
      });
      node.material = Array.isArray(original) ? unique : unique[0]!;
      restore.push(() => { node.material = original; for (const material of unique) material.dispose(); });
    });
    const reset = figure ? normalizeImportedMaterials(asset.scene, 'figure') : undefined;
    return () => { reset?.(); for (const work of restore) work(); };
  }, [asset, tint, figure]);
  useEffect(() => {
    const named = asset.animations.find(a => a.name.toLowerCase() === (clip ?? 'idle').toLowerCase());
    const playing = named ?? asset.animations.find(a => /idle|stand/i.test(a.name)) ?? asset.animations[0];
    if (playing) mixer.clipAction(playing).reset().play();
    return () => { mixer.stopAllAction(); mixer.uncacheRoot(asset.scene); };
  }, [asset, clip, mixer]);
  useFrame((_, dt) => mixer.update(Math.min(dt, .1)));
  return <primitive object={asset.scene} dispose={null} />;
}
