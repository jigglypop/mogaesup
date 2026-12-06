import './flypet.css';

import type { FlyPetConnectomeInfo, FlyPetSnapshot } from './flypetClient';

interface BrainOverlayProps {
  snap: FlyPetSnapshot;
  info: FlyPetConnectomeInfo | null;
  inline?: boolean;
}

const N_KC = 160;
const KC_COLS = 16;

export function BrainOverlay({ snap, info, inline = false }: BrainOverlayProps) {
  const activeMap = new Map<number, number>();
  for (let i = 0; i < snap.kc_active_idx.length; i++) {
    const kcIdx = snap.kc_active_idx[i];
    if (kcIdx !== undefined) {
      activeMap.set(kcIdx, snap.kc_active_val[i] ?? 0);
    }
  }

  const ring = snap.epg_ring.length === 16 ? snap.epg_ring : snap.epg;
  const cx = 64;
  const cy = 64;
  const rRing = 44;
  const rD7 = 55;
  const arrowLen = 28 * Math.min(1, snap.bump_r + 0.15);
  const ax = cx + Math.cos(snap.epg_heading) * arrowLen;
  const ay = cy - Math.sin(snap.epg_heading) * arrowLen;

  const valencePct = Math.round(((snap.valence + 1) / 2) * 100);
  const pamPct = Math.min(100, Math.round(snap.pam * 140));
  const ppl1Pct = Math.min(100, Math.round(snap.ppl1 * 220));
  const habPct = Math.round((snap.x_hab ?? snap.x_touch) * 100);
  const sleepPct = Math.round(snap.sleep_pressure * 100);

  return (
    <aside
      className={inline ? 'flypet-brain-overlay is-inline' : 'flypet-brain-overlay'}
      aria-label="뇌 활동 X-Ray"
    >
      <div className="flypet-brain-head">
        <span className="flypet-brain-title">FlyWire v783 · {info?.n_units ?? 352}N</span>
        <span className="flypet-brain-tag">
          {info?.real_edges?.toLocaleString() ?? '8,650'} edges
        </span>
      </div>

      {/* 1. Central Complex: EPG 16-wedge Ring Attractor + Delta7 */}
      <div className="flypet-brain-row">
        <div className="flypet-ring-wrap">
          <svg viewBox="0 0 128 128" className="flypet-ring-svg" role="img" aria-label="EPG 16-링 어트랙터">
            <circle cx={cx} cy={cy} r={rRing} fill="none" stroke="var(--mg-hair-strong)" strokeWidth="1" />
            {ring.map((val, idx) => {
              const theta = (2 * Math.PI * idx) / 16;
              const wx = cx + Math.cos(theta) * rRing;
              const wy = cy - Math.sin(theta) * rRing;
              const dx = cx + Math.cos(theta) * rD7;
              const dy = cy - Math.sin(theta) * rD7;
              const norm = Math.min(1, Math.max(0, val));
              const d7Norm = Math.min(1, Math.max(0, (snap.delta7[idx] ?? 0) * 0.45));
              return (
                <g key={idx}>
                  <circle
                    cx={dx}
                    cy={dy}
                    r={2.2 + d7Norm * 2.2}
                    fill="var(--mg-accent)"
                    opacity={0.18 + d7Norm * 0.72}
                  />
                  <circle
                    cx={wx}
                    cy={wy}
                    r={3.5 + norm * 4.5}
                    fill="var(--mg-primary)"
                    opacity={0.18 + norm * 0.82}
                  />
                </g>
              );
            })}
            <line
              x1={cx}
              y1={cy}
              x2={ax}
              y2={ay}
              stroke="var(--mg-ink)"
              strokeWidth="2.2"
              strokeLinecap="round"
            />
            <circle cx={cx} cy={cy} r="2.8" fill="var(--mg-ink)" />
          </svg>
          <div className="flypet-ring-caption">
            <span>EPG Ring</span>
            <span>R={snap.bump_r.toFixed(2)}</span>
          </div>
        </div>

        {/* 2. Mushroom Body: 160-KC APL Sparse Firing Matrix (16x10) */}
        <div className="flypet-kc-wrap">
          <div className="flypet-sub-head">
            <span>KC · APL 희소 발화</span>
            <span>{snap.kc_active_idx.length}/{N_KC} ({snap.kc_sparsity_pct.toFixed(1)}%)</span>
          </div>
          <div className="flypet-kc-grid" style={{ gridTemplateColumns: `repeat(${KC_COLS}, 1fr)` }}>
            {Array.from({ length: N_KC }, (_, idx) => {
              const v = activeMap.get(idx) ?? 0;
              const active = v > 0;
              return (
                <span
                  key={idx}
                  className={active ? 'flypet-kc-cell is-on' : 'flypet-kc-cell'}
                  style={active ? { opacity: 0.45 + Math.min(0.55, v * 1.4) } : undefined}
                />
              );
            })}
          </div>
        </div>
      </div>

      {/* 3. Neuromodulators & Gates: PAM, PPL1, MBON Valence, Habituation x_hab, Sleep R5/dFB */}
      <div className="flypet-meters">
        <div className="flypet-meter">
          <div className="flypet-meter-label">
            <span>PAM 보상 도파민</span>
            <span>{snap.pam.toFixed(3)}</span>
          </div>
          <div className="flypet-bar">
            <div className="flypet-bar-fill is-good" style={{ width: `${pamPct}%` }} />
          </div>
        </div>

        <div className="flypet-meter">
          <div className="flypet-meter-label">
            <span>PPL1 회피/스트레스</span>
            <span>{snap.ppl1.toFixed(3)}</span>
          </div>
          <div className="flypet-bar">
            <div className="flypet-bar-fill is-bad" style={{ width: `${ppl1Pct}%` }} />
          </div>
        </div>

        <div className="flypet-meter">
          <div className="flypet-meter-label">
            <span>MBON 애착 가치</span>
            <span>{snap.valence >= 0 ? '+' : ''}{snap.valence.toFixed(2)}</span>
          </div>
          <div className="flypet-bar">
            <div className="flypet-bar-fill is-primary" style={{ width: `${valencePct}%` }} />
          </div>
        </div>

        <div className="flypet-meter">
          <div className="flypet-meter-label">
            <span>시냅스 습관화 x_hab</span>
            <span>{habPct}%</span>
          </div>
          <div className="flypet-bar">
            <div className="flypet-bar-fill is-warn" style={{ width: `${habPct}%` }} />
          </div>
        </div>

        <div className="flypet-meter">
          <div className="flypet-meter-label">
            <span>R5 수면 압력 {snap.is_sleeping ? '(dFB ON)' : ''}</span>
            <span>{sleepPct}%</span>
          </div>
          <div className="flypet-bar">
            <div className="flypet-bar-fill is-muted" style={{ width: `${sleepPct}%` }} />
          </div>
        </div>
      </div>

      <div className="flypet-dn-foot">
        <span>DNa02 L/R: {snap.dna02_l.toFixed(2)} / {snap.dna02_r.toFixed(2)}</span>
        <span>CPG {snap.cpg_wave >= 0 ? '+' : ''}{snap.cpg_wave.toFixed(2)}{snap.vocal_active ? ' · 발성' : ''}</span>
      </div>
    </aside>
  );
}
