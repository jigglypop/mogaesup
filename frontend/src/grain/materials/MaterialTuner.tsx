import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import {
  limits, Mat, material, materialName, Protection, resetMaterial, setMaterial, subscribeMaterials,
  type MaterialGrain,
} from './table';
import './MaterialTuner.css';

const presets = [Mat.Sea, Mat.Sand, Mat.WetSand, Mat.Grass, Mat.Granite, Mat.Wood, Mat.Glass, Mat.Body, Mat.Accessory, Mat.Air,
  ...Array.from({length:54},(_,i)=>i+10)];
const phaseNames = ['강체', '유체', '입자', '식생·연체'];
const protections = [
  [Protection.NO_FRACTURE, '파손 방지'], [Protection.ELASTIC_CLAMP, '영구 변형 방지'],
  [Protection.DETACHABLE, '분리 허용'], [Protection.PINNED, '위치 고정'],
] as const;
const labels = {
  density: '밀도', viscosity: '점성', cohesion: '응집력', bend_stiffness: '굽힘 복원력',
  stiffness: '강성', restitution: '반발력', friction_static: '정지 마찰', friction_dyn: '운동 마찰',
  fracture_limit: '파단 한계', shear_damping: '전단 감쇠', drag_coeff: '항력',
  ior_q12: '굴절률', roughness: '거칠기', metallic: '금속성', scatter: '빛 산란',
};
type SliderKey = keyof typeof labels;
const main: SliderKey[] = ['viscosity', 'cohesion', 'bend_stiffness', 'density'];
const physics: SliderKey[] = ['stiffness', 'restitution', 'friction_static', 'friction_dyn', 'fracture_limit', 'shear_damping', 'drag_coeff'];
const optics: SliderKey[] = ['ior_q12', 'roughness', 'metallic', 'scatter'];

function Parameter({ id, field, value }: { id: Mat; field: SliderKey; value: number }) {
  const [editing, setEditing] = useState<string>();
  const maximum = limits[field];
  const disabled = id === Mat.Body && field === 'fracture_limit';
  const label = labels[field];
  const change = (n: number) => {
    if (!Number.isFinite(n)) return;
    setMaterial(id, { [field]: Math.max(0, Math.min(maximum, Math.round(n))) });
  };
  return <div className="mg-material-control">
    <span>{label}</span>
    <input type="range" data-field={field} aria-label={label} min={0} max={maximum} step={1}
      disabled={disabled} value={value} onChange={e => { setEditing(undefined); change(e.currentTarget.valueAsNumber); }} />
    <input type="number" inputMode="numeric" aria-label={label + ' 값'} min={0} max={maximum} step={1}
      disabled={disabled} value={editing ?? value} onBlur={() => setEditing(undefined)}
      onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}
      onChange={e => {
        const { value, valueAsNumber } = e.currentTarget;
        setEditing(value === '' ? '' : undefined);
        if (value !== '') change(valueAsNumber);
      }} />
  </div>;
}

function Settings({ id }: { id: Mat }) {
  const m = useSyncExternalStore(subscribeMaterials, () => material(id), () => material(id));
  const slider = (field: SliderKey) => <Parameter key={field} id={id} field={field} value={m[field]} />;
  const color = '#' + m.absorption_rgb.toString(16).padStart(6, '0');
  const apply = (patch: Partial<MaterialGrain>) => setMaterial(id, patch);
  return <>
    {main.map(slider)}
    {id === Mat.Sea && <button type="button" className="mg-material-example" onClick={() => apply({ viscosity: 15000 })}>꿀처럼 끈적하게</button>}
    {id === Mat.Sand && <button type="button" className="mg-material-example" onClick={() => apply({ cohesion: 5000 })}>찰흙처럼 뭉치게</button>}
    {id === Mat.Grass && <button type="button" className="mg-material-example" onClick={() => apply({ bend_stiffness: 1800 })}>갈대처럼 휘게</button>}
    <details>
      <summary>빛과 색</summary>
      {optics.map(slider)}
      <div className="mg-material-summary">
        <span>굴절률 {(m.ior_q12 / 4096).toFixed(3)}</span>
        <label>빛 흡수색 <input type="color" aria-label="빛 흡수색" value={color}
          onChange={e => apply({ absorption_rgb: parseInt(e.currentTarget.value.slice(1), 16) })} /></label>
      </div>
    </details>
    <details>
      <summary>마찰과 변형</summary>
      {physics.map(slider)}
      <div className="mg-material-summary">
        <label>물질 상태
          <select aria-label="물질 상태" value={m.phase} onChange={e => apply({ phase: Number(e.currentTarget.value) })}>
            {phaseNames.map((label, value) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <span>밀도 단위 kg/m³</span>
      </div>
      <div className="mg-material-flags">
        {protections.map(([flag, label]) => <label key={flag}>
          <input type="checkbox" checked={!!(m.flags & flag)} disabled={id === Mat.Body}
            onChange={e => apply({ flags: e.currentTarget.checked ? m.flags | flag : m.flags & ~flag })} />{label}
        </label>)}
      </div>
      {id === Mat.Body && <p>몸은 파손과 영구 변형을 막도록 고정돼요.</p>}
    </details>
  </>;
}

export function MaterialTuner() {
  const [id, choose] = useState<Mat>(Mat.Sea);
  const [open, toggle] = useState(false);
  const owner = useRef<HTMLDivElement>(null);
  const panel = useId();
  useEffect(() => {
    const element = owner.current;
    // Stop native scrolling and trackpad pinches before the stage camera sees them.
    const isolate = (e: Event) => e.stopPropagation();
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') toggle(false); };
    element?.addEventListener('wheel', isolate, { passive: true });
    element?.addEventListener('gesturechange', isolate);
    if (open) window.addEventListener('keydown', escape);
    return () => {
      element?.removeEventListener('wheel', isolate);
      element?.removeEventListener('gesturechange', isolate);
      window.removeEventListener('keydown', escape);
    };
  }, [open]);
  return <div className="mg-material mg-glass" data-open={open || undefined} ref={owner}
    onPointerDown={e => e.stopPropagation()} onPointerMove={e => e.stopPropagation()}
    onPointerUp={e => e.stopPropagation()} onPointerCancel={e => e.stopPropagation()} onKeyUp={e => e.stopPropagation()}
    onClick={e => e.stopPropagation()}
    onKeyDown={e => { if (e.key !== 'Escape') e.stopPropagation(); }}>
    <button type="button" className="mg-material-toggle" data-testid="material-toggle" aria-expanded={open}
      aria-controls={panel} onClick={() => toggle(!open)}>
      <svg viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" aria-hidden="true">
        <path d="M2 5h4m4 0h8M2 10h9m4 0h3M2 15h2m4 0h10" />
        <circle cx="8" cy="5" r="2" /><circle cx="13" cy="10" r="2" /><circle cx="6" cy="15" r="2" />
      </svg>
      재질 조절{open && <span aria-hidden="true">×</span>}
    </button>
    {open && <section id={panel} className="mg-material-body" aria-label="재질 조절">
      <div className="mg-material-presets">
        <select aria-label="재질 선택" value={id} onChange={e => choose(Number(e.currentTarget.value))}>
          {presets.map(value => <option key={value} value={value}>{materialName(value)}</option>)}
        </select>
        <button type="button" onClick={() => resetMaterial(id)}>기본값 복원</button>
      </div>
      <Settings id={id} key={id} />
    </section>}
  </div>;
}
