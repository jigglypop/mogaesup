import { useState } from 'react';

import type { Terrain } from '../../api/types';
import { Icon } from '../../ui/icons';
import './terrainPicker.css';

const TILES = [
  ['default', '사주 잔디'], ['snow', '눈밭'], ['desert', '모래사막'], ['moss', '이끼 정원'], ['gravel', '자갈길'], ['soil', '흙길'],
] as const;

/** What a press on the island does while the picker's brush is held: lays a terrain on cells, or stacks a block on each (`raise`) or takes one away (`lower`). */
export type Brush = Terrain | 'raise' | 'lower';

const STACKS = [
  ['raise', '쌓기', 'plus'],
  ['lower', '깎기', 'minus'],
] as const;

export function TerrainPicker({
  value,
  brush,
  onBrush,
  onFill,
  blocks = 0,
  onLevel,
}: {
  value: Terrain;
  brush: Brush | null;
  onBrush: (brush: Brush | null) => void;
  onFill: (tile: Terrain) => void;
  /** How many cells have blocks stacked on them. */
  blocks?: number;
  /** Takes every block away. */
  onLevel?: () => void;
}) {
  const terrain = brush === 'raise' || brush === 'lower' ? null : brush;
  // Taking every block away is asked twice: one press would undo a whole island's building.
  const [levelling, setLevelling] = useState(false);
  return (
    <div className="mg-terrain-tiles" role="group" aria-label="섬 바닥 타일">
      {TILES.map(([id, label]) => (
        <button key={id} type="button" aria-pressed={brush === id} onClick={() => onBrush(brush === id ? null : id)}>
          <img src={`/saju/terrain/${id}.webp`} alt="" width="192" height="112" draggable={false} />
          <span>{label}</span>
        </button>
      ))}
      <button className="mg-btn is-small mg-terrain-fill" type="button" onClick={() => onFill(terrain ?? value)}>
        섬 전체
      </button>
      <div className="mg-terrain-stack" role="group" aria-label="블록">
        {STACKS.map(([id, label, icon]) => (
          <button key={id} className="mg-btn is-small" type="button" aria-pressed={brush === id} onClick={() => onBrush(brush === id ? null : id)}>
            <Icon name={icon} /> {label}
          </button>
        ))}
        {onLevel && !levelling && (
          <button className="mg-btn is-small" type="button" disabled={blocks === 0} onClick={() => setLevelling(true)}>
            모두 내리기
          </button>
        )}
      </div>
      {onLevel && levelling && (
        <div className="mg-terrain-stack mg-terrain-level" role="alertdialog" aria-label="블록 모두 내리기">
          <span>쌓은 블록 {blocks}칸을 모두 내릴까요?</span>
          <button className="mg-btn is-small" type="button" onClick={() => setLevelling(false)}>
            취소
          </button>
          <button
            className="mg-btn is-small is-danger"
            type="button"
            onClick={() => {
              setLevelling(false);
              onLevel();
            }}
          >
            내리기
          </button>
        </div>
      )}
    </div>
  );
}
