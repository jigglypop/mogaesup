import { useEffect, useMemo, useRef, type RefObject } from 'react';

import { useFrame } from '../../grain/host';
import { CanvasTexture, MeshBasicMaterial, PlaneGeometry, RepeatWrapping, SRGBColorSpace, type Mesh } from '../../grain/scene';

import type { CellRect, GroundHeight } from '../tiles';

/** One cell's square: its edge drawn round and hatched on the slant, transparent between the lines. */
function hatchTexture(): CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const paper = canvas.getContext('2d');
  if (paper) {
    paper.clearRect(0, 0, size, size);
    paper.lineCap = 'square';
    paper.strokeStyle = 'rgba(255, 255, 255, 0.72)';
    paper.lineWidth = 2;
    for (let along = -size; along < size; along += 11) {
      paper.beginPath();
      paper.moveTo(along, size);
      paper.lineTo(along + size, 0);
      paper.stroke();
    }
    paper.strokeStyle = 'rgba(255, 255, 255, 0.98)';
    paper.lineWidth = 4;
    paper.strokeRect(2, 2, size - 4, size - 4);
  }
  const texture = new CanvasTexture(canvas);
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

const PLANE = new PlaneGeometry(1, 1);
/** Over the ground and what is painted on it, under anything standing. */
const OVER = 0.05;
const NOTHING = () => undefined;

/** The highest ground among the cells of `cells`: the hatching lies over the tallest stack it covers. */
function highest(cells: CellRect, heights: GroundHeight): number {
  let most = 0;
  for (let z = cells.z0; z <= cells.z1; z++) for (let x = cells.x0; x <= cells.x1; x++) most = Math.max(most, heights(x + 0.5, z + 0.5));
  return most;
}

/**
 * Where the owner is laying a terrain or stacking blocks: the cells of `rect` (on the island at the village's
 * middle), each a hatched square over the ground as `heights` has it there, read every frame; nothing while it is null.
 */
export function CellCursor({ rect, heights }: { rect: RefObject<CellRect | null>; heights?: RefObject<GroundHeight> }) {
  const mesh = useRef<Mesh>(null);
  /** The cells last measured and how high the ground stood over them: measured again when either changes. */
  const measured = useRef<{ of: GroundHeight | null; x0: number; z0: number; x1: number; z1: number; top: number }>({ of: null, x0: 0, z0: 0, x1: -1, z1: -1, top: 0 });
  const texture = useMemo(hatchTexture, []);
  const material = useMemo(
    () => new MeshBasicMaterial({ map: texture, color: '#fff3c8', transparent: true, depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
    [texture],
  );
  useEffect(
    () => () => {
      material.dispose();
      texture.dispose();
    },
    [material, texture],
  );
  useFrame(() => {
    const shown = mesh.current;
    if (!shown) return;
    const cells = rect.current;
    shown.visible = !!cells;
    if (!cells) return;
    const wide = cells.x1 - cells.x0 + 1;
    const deep = cells.z1 - cells.z0 + 1;
    const ground = heights?.current ?? null;
    const last = measured.current;
    if (last.of !== ground || last.x0 !== cells.x0 || last.z0 !== cells.z0 || last.x1 !== cells.x1 || last.z1 !== cells.z1) {
      measured.current = { of: ground, ...cells, top: ground ? highest(cells, ground) : 0 };
    }
    shown.position.set(cells.x0 + wide / 2, measured.current.top + OVER, cells.z0 + deep / 2);
    shown.scale.set(wide, deep, 1);
    texture.repeat.set(wide, deep);
  });
  return <mesh ref={mesh} geometry={PLANE} material={material} rotation={[-Math.PI / 2, 0, 0]} renderOrder={5} visible={false} raycast={NOTHING} />;
}
