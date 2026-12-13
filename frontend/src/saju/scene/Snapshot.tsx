import { useEffect, useRef } from 'react';

import { CeOpticsWorldEngine } from 'thousand/eye';
import type { Profile } from '../profile';
import { PICTURE_SIZE } from '../snapshot';
import type { IslandDecor } from './Decor';
import { buildMogaesupIslandScene, clearMogaesupSceneCaches } from './mogaesupWorldScene';

/** Frames drawn before copying the island snapshot so TAA & auto-exposure settle cleanly. */
const SETTLE_FRAMES = 4;
let activeSnapshots = 0;

/**
 * Draws the island off-screen using the native 0-Float `CeOpticsWorldEngine` (zero Three.js / R3F)
 * and hands back a square `PICTURE_SIZE × PICTURE_SIZE` snapshot once settled.
 */
export function Snapshot({
  profile,
  decor,
  onShot,
}: {
  profile: Profile;
  decor: IslandDecor;
  onShot: (canvas: HTMLCanvasElement) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const onShotRef = useRef(onShot);
  onShotRef.current = onShot;
  const frozenRef = useRef({ profile, decor });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof navigator === 'undefined' || !('gpu' in navigator)) return undefined;
    let alive = true;
    let captured = false;

    // The engine takes its backing dimensions from client size times DPR.
    // A square print target does not need a full 3x display-sized render.
    const side = Math.max(320, Math.round(PICTURE_SIZE / Math.max(1, window.devicePixelRatio || 1)));
    canvas.style.width = canvas.style.height = side + 'px';
    const { profile: snapProfile, decor: snapDecor } = frozenRef.current;
    const built = buildMogaesupIslandScene({
      homes: [{ id: 'snapshot', x: 0, z: 0, profile: snapProfile }],
      bridges: [],
      flag: null,
      terrain: snapDecor.terrain,
      tiles: snapDecor.tiles,
      blocks: snapDecor.blocks,
      decorItems: snapDecor.items,
      decorFlags: snapDecor.flags,
    });

    // A report may keep this React subtree mounted while encoding the image.
    // Release the GPU as soon as its pixels belong to the independent canvas.
    let engine: CeOpticsWorldEngine | undefined;
    const release = () => {
      if (!alive) return;
      alive = false;
      try {
        engine?.dispose();
      } finally {
        engine = undefined;
        activeSnapshots--;
        // Stage owns its shared compilation cache and its 300 ms eviction timer.
        if (!activeSnapshots && !canvas.ownerDocument.querySelector('canvas[data-engine="thousand-eye-world"]')) {
          clearMogaesupSceneCaches();
        }
      }
    };
    engine = new CeOpticsWorldEngine(canvas, (hud) => {
      if (hud.error) queueMicrotask(release);
    }, undefined, {
      onDeviceLost: () => queueMicrotask(release),
      islandMode: true,
      externalInput: true,
      sunElevDeg: built.scene.sunElevDeg ?? 48,
      sunAzimDeg: built.scene.sunAzimDeg ?? 142,
      manualExpQ12: built.scene.manualExpQ12 ?? 3450,
      initialCustomScene: built.scene,
      onFrame: (cam) => {
        if (!alive || captured || cam.frameIndex < SETTLE_FRAMES) return;
        captured = true;
        // onFrame runs before encoding. The engine submits synchronously in
        // this RAF, so copy in its microtask checkpoint before presentation.
        queueMicrotask(() => {
          if (!alive) return;
          try {
            const picture = canvas.ownerDocument.createElement('canvas');
            picture.width = picture.height = PICTURE_SIZE;
            const ctx = picture.getContext('2d');
            if (!ctx) return;
            ctx.drawImage(canvas, 0, 0, PICTURE_SIZE, PICTURE_SIZE);
            onShotRef.current(picture);
          } finally {
            release();
          }
        });
      },
    });

    activeSnapshots++;
    return release;
  }, []);

  return (
    <div className="mg-saju-snapshot" style={{ width: PICTURE_SIZE, height: PICTURE_SIZE }} aria-hidden="true">
      <canvas
        ref={canvasRef}
        width={PICTURE_SIZE}
        height={PICTURE_SIZE}
        style={{ width: PICTURE_SIZE, height: PICTURE_SIZE, display: 'block' }}
      />
    </div>
  );
}
