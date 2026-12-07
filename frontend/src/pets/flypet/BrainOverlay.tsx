import './flypet.css';

import {
  AFFECTION_LABEL,
  clampLanguageStage,
  DRIVE_CONFLICT_LABEL,
  LANGUAGE_STAGE_LABEL,
  normalizeAffection,
  normalizeOwnerState,
  OWNER_STATE_LABEL,
  slotIndexToName,
} from './brocaTranslator';
import {
  WTA_SLOT_LABELS,
  type FlyPetConnectomeInfo,
  type FlyPetSnapshot,
  type PetPhenotype,
} from './flypetClient';

interface BrainOverlayProps {
  snap: FlyPetSnapshot;
  info: FlyPetConnectomeInfo | null;
  phenotype?: PetPhenotype | null;
  inline?: boolean;
}

const N_KC = 160;
const KC_COLS = 16;

export function BrainOverlay({ snap, info, phenotype, inline = false }: BrainOverlayProps) {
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

  const lc10aVal = snap.lc10a ?? 0;
  const lc10aPct = Math.min(100, Math.round((lc10aVal / 2.2) * 100));
  const hungerVal = snap.hunger ?? 0;
  const hungerPct = Math.min(100, Math.round(hungerVal * 100));
  const bladderVal = snap.bladder ?? 0;
  const bladderPct = Math.min(100, Math.round(bladderVal * 100));
  const wta = snap.u_wta ?? [0, 0, 0, 0];
  const wtaMax = Math.max(1.0, ...wta);
  const langStage = clampLanguageStage(snap.language_stage);
  const langStageLabel = LANGUAGE_STAGE_LABEL[langStage];
  const maturityPct = Math.min(100, Math.max(0, Math.round((snap.language_maturity ?? 0) * 100)));
  const episodes = (snap.recent_episodes ?? []).slice(-8);
  const curiosityPct = Math.min(100, Math.max(0, Math.round((snap.curiosity ?? 0) * 100)));
  const conflictLabel = snap.drive_conflict
    ? (DRIVE_CONFLICT_LABEL[snap.drive_conflict] ?? snap.drive_conflict)
    : null;
  const styleTokens = (snap.style_tokens ?? []).slice(0, 6);
  const bondPct = Math.min(100, Math.max(0, Math.round((snap.bond_depth ?? 0) * 100)));
  const affection = normalizeAffection(snap.affection_behavior);
  const affectionLabel = AFFECTION_LABEL[affection];
  const ownerState = normalizeOwnerState(snap.owner_state);
  const ownerStateLabel = OWNER_STATE_LABEL[ownerState];
  const anticipatedSlotName = slotIndexToName(snap.anticipated_slot);
  const recruitmentActive = Boolean(snap.recruitment_active);
  const semanticFacts = (snap.semantic_facts ?? []).slice(0, 12);
  const lastDream = snap.last_dream && snap.last_dream.trim().length > 0 ? snap.last_dream.trim() : null;
  const skepticismPct = Math.min(100, Math.max(0, Math.round((snap.skepticism ?? 0) * 100)));
  const expectationBroken = Boolean(snap.expectation_broken);
  const driftPct = Math.min(100, Math.max(0, Math.round((snap.personality_drift ?? 0) * 100)));
  const peerBondPct = Math.min(100, Math.max(0, Math.round((snap.peer_bond ?? 0) * 100)));
  const causalEdges = (snap.causal_edges ?? []).slice(0, 8);
  const neuro = snap.neuro_introspection ?? null;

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

      {/* 3. v2: 4-Slot FB/hDeltaB WTA Goal Competition (Owner / Toy / Food / Door) */}
      <div className="flypet-wta-block" aria-label="4-슬롯 WTA 목표 경쟁">
        <div className="flypet-sub-head">
          <span>FB · hDeltaB WTA (4-슬롯)</span>
          <span>승자: {WTA_SLOT_LABELS[snap.wta_winner] ?? 'Owner'}</span>
        </div>
        <div className="flypet-wta-grid">
          {WTA_SLOT_LABELS.map((label, idx) => {
            const u = wta[idx] ?? 0;
            const pct = Math.min(100, Math.round((u / wtaMax) * 100));
            const isWinner = snap.wta_winner === idx && u > 0.02;
            return (
              <div
                key={label}
                className={isWinner ? 'flypet-wta-slot is-winner' : 'flypet-wta-slot'}
                data-wta-slot={label}
              >
                <div className="flypet-wta-name">
                  <span>{label}</span>
                  <span>{u.toFixed(2)}</span>
                </div>
                <div className="flypet-bar">
                  <div
                    className={isWinner ? 'flypet-bar-fill is-primary' : 'flypet-bar-fill is-muted'}
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* 4. v2 Circuits: LC10a Hunting, Hunger (sNPF/SEZ), Bladder (1Hz Gaze) + Neuromodulators */}
      <div className="flypet-meters">
        <div className="flypet-meter" data-meter="lc10a">
          <div className="flypet-meter-label">
            <span>LC10a 사냥 흥분도 {snap.holding_toy ? '(물고 있음)' : ''}</span>
            <span>{lc10aVal.toFixed(2)} · x_toy {Math.round((snap.x_hab_toy ?? 1) * 100)}%</span>
          </div>
          <div className="flypet-bar">
            <div className="flypet-bar-fill is-accent" style={{ width: `${lc10aPct}%` }} />
          </div>
        </div>

        <div className="flypet-meter" data-meter="hunger">
          <div className="flypet-meter-label">
            <span>Hunger (sNPF) {snap.sez_active ? '(SEZ 저작)' : ''}</span>
            <span>{hungerPct}%</span>
          </div>
          <div className="flypet-bar">
            <div className="flypet-bar-fill is-warn" style={{ width: `${hungerPct}%` }} />
          </div>
        </div>

        <div className="flypet-meter" data-meter="bladder">
          <div className="flypet-meter-label">
            <span>
              Bladder {snap.gaze_alert_target && snap.gaze_alert_target !== 'none'
                ? `(1Hz → ${snap.gaze_alert_target === 'owner' ? '주인' : '문/패드'})`
                : ''}
            </span>
            <span>{bladderPct}%</span>
          </div>
          <div className="flypet-bar">
            <div className="flypet-bar-fill is-bad" style={{ width: `${bladderPct}%` }} />
          </div>
        </div>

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
            <span>PPL1 회피/스트레스 {snap.is_darting ? '(Dart!)' : ''}</span>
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

        <div className="flypet-meter" data-meter="bond">
          <div className="flypet-meter-label">
            <span>장기 애착 (Bond)</span>
            <span>{bondPct}%</span>
          </div>
          <div className="flypet-bar">
            <div className="flypet-bar-fill is-accent" style={{ width: `${bondPct}%` }} />
          </div>
        </div>

        <div className="flypet-meter" data-meter="skepticism">
          <div className="flypet-meter-label">
            <span>예측 의심 (Skepticism) {expectationBroken ? '(기대 어긋남!)' : ''}</span>
            <span>{skepticismPct}%</span>
          </div>
          <div className="flypet-bar">
            <div className="flypet-bar-fill is-bad" style={{ width: `${skepticismPct}%` }} />
          </div>
        </div>

        <div className="flypet-meter" data-meter="personality-drift">
          <div className="flypet-meter-label">
            <span>성격 진화 (Personality Drift)</span>
            <span>{driftPct}%</span>
          </div>
          <div className="flypet-bar">
            <div className="flypet-bar-fill is-primary" style={{ width: `${driftPct}%` }} />
          </div>
        </div>

        <div className="flypet-meter" data-meter="peer-bond">
          <div className="flypet-meter-label">
            <span>동료 유대 (Peer Bond)</span>
            <span>{peerBondPct}%</span>
          </div>
          <div className="flypet-bar">
            <div className="flypet-bar-fill is-good" style={{ width: `${peerBondPct}%` }} />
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

      {/* 5. v3.0/v4.0 Social Affection, Owner State, Causal Anticipation, Recruitment & Dream */}
      <div className="flypet-v3-row" aria-label="애착·애교, 예측 추론 및 꿈 상태">
        <span
          className={affection !== 'none' ? 'flypet-v3-pill is-affection' : 'flypet-v3-pill'}
          data-affection={affection}
        >
          애교: {affectionLabel}
        </span>
        <span className="flypet-v3-pill" data-owner-state={ownerState}>
          주인: {ownerStateLabel}
        </span>
        {anticipatedSlotName && (
          <span className="flypet-v3-pill is-anticipate" data-anticipated-slot={anticipatedSlotName}>
            예측: {anticipatedSlotName}
          </span>
        )}
        {recruitmentActive && (
          <span className="flypet-v3-pill is-recruit" data-recruitment="active">
            이끌기 활성
          </span>
        )}
        {lastDream && (
          <span className="flypet-v3-pill is-dream" data-last-dream={lastDream}>
            Dream: {lastDream}
          </span>
        )}
        {(phenotype || snap.generation) && (
          <span className="flypet-v3-pill" data-brain-generation={phenotype?.generation ?? snap.generation ?? 1}>
            Gen {phenotype?.generation ?? snap.generation ?? 1}
            {phenotype?.inbreeding_warning ? ` · 근친 F=${Math.round(phenotype.inbreeding_coeff * 100)}%` : ''}
          </span>
        )}
      </div>

      {/* 6. v2.6~v4.0 Stage 5 Language Growth (Lv.0..5), Introspection, Conflicts, Episodes & Semantic Facts */}
      <div className="flypet-lang-block" aria-label="언어 성장 단계 및 에피소드·의미 기억">
        <div className="flypet-lang-head">
          <span
            className={langStage === 5 ? 'flypet-stage-badge is-stage5' : 'flypet-stage-badge'}
            data-language-stage={langStage}
          >
            {langStageLabel}
          </span>
          <span className="flypet-vocab-meta" data-language-maturity={maturityPct}>
            성숙도 {maturityPct}% · 호기심 {curiosityPct}%
          </span>
        </div>
        <div className="flypet-bar">
          <div className="flypet-bar-fill is-good" style={{ width: `${maturityPct}%` }} />
        </div>
        {neuro && (
          <div className="flypet-introspection" data-neuro-introspection>
            <span>우세: {neuro.dominant_drive}</span>
            <span>RPE {neuro.rpe >= 0 ? '+' : ''}{neuro.rpe.toFixed(2)}</span>
            <span>피로 {Math.round(neuro.synaptic_fatigue * 100)}%</span>
            <span>{neuro.drift_summary}</span>
          </div>
        )}
        {conflictLabel && (
          <div className="flypet-conflict-pill" data-drive-conflict={snap.drive_conflict}>
            내적 갈등: {conflictLabel}
          </div>
        )}
        {causalEdges.length > 0 && (
          <div className="flypet-causal-block" data-causal-graph aria-label="장기 인과 그래프">
            <div className="flypet-sub-head">
              <span>Causal Graph (상위 인과 엣지)</span>
              <span>{causalEdges.length} edges</span>
            </div>
            <div className="flypet-episode-list">
              {causalEdges.slice(0, 6).map((edge) => (
                <span
                  key={`${edge.cause}->${edge.effect}`}
                  className={edge.valence < -0.15 ? 'flypet-causal-tag is-neg' : 'flypet-causal-tag'}
                  data-causal-edge={`${edge.cause}->${edge.effect}`}
                >
                  {edge.cause} → {edge.effect} ({edge.weight.toFixed(1)})
                </span>
              ))}
            </div>
          </div>
        )}
        {semanticFacts.length > 0 && (
          <div className="flypet-episode-list" aria-label="장기 의미 기억">
            {semanticFacts.map((fact) => (
              <span key={fact} className="flypet-fact-tag" data-semantic-fact={fact}>
                {fact.replace(/_/g, ' ')}
              </span>
            ))}
          </div>
        )}
        {styleTokens.length > 0 && (
          <div className="flypet-episode-list" aria-label="각인된 말투 토큰">
            {styleTokens.map((tok) => (
              <span key={tok} className="flypet-style-tag" data-style-token={tok}>
                #{tok}
              </span>
            ))}
          </div>
        )}
        {episodes.length > 0 && (
          <div className="flypet-episode-list" aria-label="최근 에피소드 기억">
            {episodes.map((ep, idx) => (
              <span key={`${ep}-${idx}`} className="flypet-episode-tag" data-episode-tag={ep}>
                {ep}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* 7. v2.5~v4.0 Learned Vocabulary (KC <-> WTA synaptic memory, top 24) */}
      <div className="flypet-vocab-block" aria-label="학습된 단어 기억">
        <div className="flypet-sub-head">
          <span>KC · WTA 학습 단어장</span>
          <span>{(snap.vocab ?? []).length}/24</span>
        </div>
        {(snap.vocab ?? []).length === 0 ? (
          <div className="flypet-vocab-empty">
            아직 학습된 단어 없음 · 말 걸고 5초 안에 보상해 보세요
          </div>
        ) : (
          <div className="flypet-vocab-list">
            {(snap.vocab ?? []).slice(0, 8).map((entry) => {
              const pct = Math.min(100, Math.round(entry.strength * 100));
              const slotName = WTA_SLOT_LABELS[entry.slot] ?? 'Owner';
              return (
                <div key={entry.hash} className="flypet-vocab-item" data-vocab-word={entry.label}>
                  <div className="flypet-vocab-head">
                    <span className="flypet-vocab-label">{entry.label}</span>
                    <span className="flypet-vocab-meta">
                      {slotName} · {pct}%
                    </span>
                  </div>
                  <div className="flypet-bar">
                    <div className="flypet-bar-fill is-primary" style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="flypet-dn-foot">
        <span>DNa02 L/R: {snap.dna02_l.toFixed(2)} / {snap.dna02_r.toFixed(2)}</span>
        <span>CPG {snap.cpg_wave >= 0 ? '+' : ''}{snap.cpg_wave.toFixed(2)}{snap.vocal_active ? ' · 발성' : ''}</span>
      </div>
    </aside>
  );
}
