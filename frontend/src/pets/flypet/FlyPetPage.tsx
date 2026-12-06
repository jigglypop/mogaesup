import './flypet.css';

import { useCallback, useEffect, useRef, useState } from 'react';

import { BrainOverlay } from './BrainOverlay';
import {
  ACTION,
  BEHAVIOR_LABEL,
  clearPetState,
  createFlyPet,
  DEMO_USERS,
  ensureFlyPetWasm,
  readConnectomeInfo,
  savePetState,
  type ActionCode,
  type FlyPet,
  type FlyPetConnectomeInfo,
  type FlyPetPreset,
  type FlyPetSnapshot,
} from './flypetClient';

const WORLD_HALF_X = 3.8;
const WORLD_HALF_Y = 2.4;
const DOOR_POS = { x: 3.0, y: 0.0 };
const BOWL_POS = { x: -2.0, y: 1.5 };

interface TimedPulse {
  action: ActionCode;
  strength: number;
  untilMs: number;
  x?: number;
  y?: number;
}

function worldToCanvas(wx: number, wy: number, w: number, h: number): [number, number] {
  const sx = (wx + WORLD_HALF_X) / (2 * WORLD_HALF_X);
  const sy = (WORLD_HALF_Y - wy) / (2 * WORLD_HALF_Y);
  return [sx * w, sy * h];
}

function canvasToWorld(cx: number, cy: number, w: number, h: number): [number, number] {
  const wx = (cx / Math.max(1, w)) * (2 * WORLD_HALF_X) - WORLD_HALF_X;
  const wy = WORLD_HALF_Y - (cy / Math.max(1, h)) * (2 * WORLD_HALF_Y);
  return [Math.max(-3.6, Math.min(3.6, wx)), Math.max(-2.2, Math.min(2.2, wy))];
}

function drawRoomAndPet(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  preset: FlyPetPreset,
  snap: FlyPetSnapshot,
  ownerPos: { x: number; y: number },
  ownerAbsent: boolean,
  trail: Array<[number, number]>,
  pulse: TimedPulse | null,
  nowMs: number,
) {
  ctx.clearRect(0, 0, w, h);

  ctx.fillStyle = '#f8f6fc';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = 'rgba(29, 24, 48, 0.06)';
  ctx.lineWidth = 1;
  for (let gx = -3; gx <= 3; gx++) {
    const [px] = worldToCanvas(gx, 0, w, h);
    ctx.beginPath();
    ctx.moveTo(px, 0);
    ctx.lineTo(px, h);
    ctx.stroke();
  }
  for (let gy = -2; gy <= 2; gy++) {
    const [, py] = worldToCanvas(0, gy, w, h);
    ctx.beginPath();
    ctx.moveTo(0, py);
    ctx.lineTo(w, py);
    ctx.stroke();
  }

  const [doorCx, doorCy] = worldToCanvas(DOOR_POS.x, DOOR_POS.y, w, h);
  ctx.fillStyle = ownerAbsent ? 'rgba(106, 77, 224, 0.16)' : 'rgba(29, 24, 48, 0.08)';
  ctx.strokeStyle = ownerAbsent ? '#6a4de0' : 'rgba(29, 24, 48, 0.25)';
  ctx.lineWidth = 2;
  ctx.fillRect(doorCx - 8, doorCy - 28, 16, 56);
  ctx.strokeRect(doorCx - 8, doorCy - 28, 16, 56);
  ctx.fillStyle = '#5d5675';
  ctx.font = '600 11px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('문', doorCx, doorCy + 42);

  const [bowlCx, bowlCy] = worldToCanvas(BOWL_POS.x, BOWL_POS.y, w, h);
  ctx.beginPath();
  ctx.arc(bowlCx, bowlCy, 13, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255, 122, 89, 0.18)';
  ctx.fill();
  ctx.strokeStyle = '#ff7a59';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.fillStyle = '#5d5675';
  ctx.fillText('밥그릇', bowlCx, bowlCy + 26);

  const [owCx, owCy] = worldToCanvas(ownerPos.x, ownerPos.y, w, h);
  if (!ownerAbsent) {
    const rTargetM = preset === 'dog' ? 0.2 : 1.1;
    const pxPerM = w / (2 * WORLD_HALF_X);
    ctx.save();
    ctx.setLineDash([5, 5]);
    ctx.beginPath();
    ctx.arc(owCx, owCy, rTargetM * pxPerM, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(106, 77, 224, 0.26)';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.restore();

    ctx.beginPath();
    ctx.arc(owCx, owCy, 11, 0, Math.PI * 2);
    ctx.fillStyle = '#6a4de0';
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  if (pulse && nowMs < pulse.untilMs) {
    const [rx, ry] = worldToCanvas(pulse.x ?? ownerPos.x, pulse.y ?? ownerPos.y, w, h);
    const frac = 1 - (pulse.untilMs - nowMs) / 900;
    const rad = 14 + Math.max(0, frac) * 44;
    ctx.beginPath();
    ctx.arc(rx, ry, rad, 0, Math.PI * 2);
    ctx.strokeStyle =
      pulse.action === ACTION.STARTLE
        ? 'rgba(194, 58, 51, 0.65)'
        : pulse.action === ACTION.TREAT
          ? 'rgba(255, 122, 89, 0.7)'
          : 'rgba(19, 118, 79, 0.6)';
    ctx.lineWidth = 2.2;
    ctx.stroke();
  }

  if (trail.length > 1) {
    ctx.beginPath();
    for (let i = 0; i < trail.length; i++) {
      const pt = trail[i];
      if (!pt) continue;
      const [tx, ty] = worldToCanvas(pt[0], pt[1], w, h);
      if (i === 0) ctx.moveTo(tx, ty);
      else ctx.lineTo(tx, ty);
    }
    ctx.strokeStyle = 'rgba(106, 77, 224, 0.22)';
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  const [petCx, petCy] = worldToCanvas(snap.x, snap.y, w, h);
  const epgScreenAng = -snap.epg_heading;
  ctx.save();
  ctx.translate(petCx, petCy);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.arc(0, 0, 38, epgScreenAng - 0.26, epgScreenAng + 0.26);
  ctx.closePath();
  ctx.fillStyle = snap.is_sleeping ? 'rgba(93, 86, 117, 0.08)' : 'rgba(106, 77, 224, 0.14)';
  ctx.fill();

  if (snap.purr_amp > 0.12) {
    ctx.beginPath();
    ctx.arc(0, 0, 24 + Math.abs(snap.purr_osc) * 14, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(19, 118, 79, 0.35)';
    ctx.lineWidth = 1.6;
    ctx.stroke();
  }

  ctx.rotate(-snap.heading);

  const tailWag = snap.cpg_wave * 16;
  ctx.beginPath();
  ctx.moveTo(-14, 0);
  ctx.quadraticCurveTo(-24, tailWag * 0.6, preset === 'dog' ? -30 : -34, tailWag);
  ctx.strokeStyle = preset === 'dog' ? '#8a5a12' : '#4a4360';
  ctx.lineWidth = preset === 'dog' ? 4 : 3;
  ctx.lineCap = 'round';
  ctx.stroke();

  ctx.beginPath();
  ctx.ellipse(0, 0, 16, 12, 0, 0, Math.PI * 2);
  ctx.fillStyle = preset === 'dog' ? '#e3b06b' : '#b8b0c9';
  ctx.fill();
  ctx.strokeStyle = '#1d1830';
  ctx.lineWidth = 1.8;
  ctx.stroke();

  ctx.fillStyle = preset === 'dog' ? '#9e6b2b' : '#6d6485';
  if (preset === 'dog') {
    ctx.beginPath();
    ctx.ellipse(6, -11, 5, 3.2, -0.4, 0, Math.PI * 2);
    ctx.ellipse(6, 11, 5, 3.2, 0.4, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.beginPath();
    ctx.moveTo(5, -9);
    ctx.lineTo(13, -15);
    ctx.lineTo(11, -5);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(5, 9);
    ctx.lineTo(13, 15);
    ctx.lineTo(11, 5);
    ctx.closePath();
    ctx.fill();
  }

  ctx.fillStyle = '#1d1830';
  if (snap.is_sleeping) {
    ctx.beginPath();
    ctx.moveTo(8, -5);
    ctx.lineTo(12, -5);
    ctx.moveTo(8, 5);
    ctx.lineTo(12, 5);
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.arc(10, -4.5, 2, 0, Math.PI * 2);
    ctx.arc(10, 4.5, 2, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  ctx.font = '700 12px sans-serif';
  ctx.textAlign = 'center';
  if (snap.is_sleeping) {
    ctx.fillStyle = '#5d5675';
    ctx.fillText('Zzz', petCx, petCy - 24);
  } else if (snap.vocal_active) {
    ctx.fillStyle = '#c23a33';
    ctx.fillText(preset === 'dog' ? '멍!' : '야옹!', petCx, petCy - 24);
  } else if (snap.overstim > 0.35) {
    ctx.fillStyle = '#8a5a12';
    ctx.fillText('잠깐!', petCx, petCy - 24);
  }
}

export default function FlyPetPage() {
  const [preset, setPreset] = useState<FlyPetPreset>('dog');
  const [activeUserId, setActiveUserId] = useState<number>(0);
  const [ownerAbsent, setOwnerAbsent] = useState<boolean>(false);
  const [needLevel, setNeedLevel] = useState<number>(0.15);
  const [showBrain, setShowBrain] = useState<boolean>(true);
  const [savedBytes, setSavedBytes] = useState<number | null>(null);
  const [info, setInfo] = useState<FlyPetConnectomeInfo | null>(null);
  const [snap, setSnap] = useState<FlyPetSnapshot | null>(null);
  const [userValences, setUserValences] = useState<Record<number, number>>({});
  const [error, setError] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const petRef = useRef<FlyPet | null>(null);
  const presetRef = useRef<FlyPetPreset>(preset);
  const ownerRef = useRef<{ x: number; y: number }>({ x: 0.0, y: 0.0 });
  const userIdRef = useRef<number>(activeUserId);
  const absentRef = useRef<boolean>(ownerAbsent);
  const pulseRef = useRef<TimedPulse | null>(null);
  const pointerDownRef = useRef<boolean>(false);
  const trailRef = useRef<Array<[number, number]>>([]);
  const snapRef = useRef<FlyPetSnapshot | null>(null);

  presetRef.current = preset;
  userIdRef.current = activeUserId;
  absentRef.current = ownerAbsent;

  const refreshValences = useCallback(() => {
    const pet = petRef.current;
    if (!pet) return;
    const next: Record<number, number> = {};
    for (const u of DEMO_USERS) {
      next[u.id] = pet.probe_user_valence(u.id);
    }
    setUserValences(next);
  }, []);

  const triggerAction = useCallback((action: ActionCode, durationMs = 900, strength = 1.0, pos?: { x: number; y: number }) => {
    pulseRef.current = {
      action,
      strength,
      untilMs: performance.now() + durationMs,
      ...(pos ? { x: pos.x, y: pos.y } : {}),
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        await ensureFlyPetWasm();
        if (cancelled) return;
        const old = petRef.current;
        if (old) old.free();
        const { pet, restoredBytes } = createFlyPet(preset);
        pet.set_need(needLevel);
        petRef.current = pet;
        trailRef.current = [];
        setInfo(readConnectomeInfo());
        setSavedBytes(restoredBytes ?? savePetState(preset, pet));
        refreshValences();
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      }
    })();

    return () => {
      cancelled = true;
      const cur = petRef.current;
      if (cur) {
        savePetState(preset, cur);
        cur.free();
        petRef.current = null;
      }
    };
  }, [preset, refreshValences]);

  useEffect(() => {
    petRef.current?.set_need(needLevel);
  }, [needLevel]);

  useEffect(() => {
    let rafId = 0;
    let lastMs = performance.now();
    let lastUiMs = 0;
    let lastSaveMs = performance.now();

    const frame = (nowMs: number) => {
      const dt = Math.min(0.05, Math.max(0.004, (nowMs - lastMs) / 1000));
      lastMs = nowMs;

      const pet = petRef.current;
      const canvas = canvasRef.current;
      if (pet && canvas) {
        let action: ActionCode = absentRef.current ? ACTION.ABSENT : ACTION.IDLE;
        let strength = 0.0;
        let ox = ownerRef.current.x;
        let oy = ownerRef.current.y;

        const pulse = pulseRef.current;
        if (pulse && nowMs < pulse.untilMs && !absentRef.current) {
          action = pulse.action;
          strength = pulse.strength;
          if (pulse.x !== undefined && pulse.y !== undefined) {
            ox = pulse.x;
            oy = pulse.y;
          }
        } else if (pointerDownRef.current && !absentRef.current) {
          const curSnap = snapRef.current;
          const dist = curSnap ? Math.hypot(curSnap.x - ox, curSnap.y - oy) : 2.0;
          action = dist < 0.85 ? ACTION.PET : ACTION.CALL;
          strength = 1.0;
        }

        const nextSnap = pet.step(dt, ox, oy, strength, userIdRef.current, action) as FlyPetSnapshot;
        snapRef.current = nextSnap;

        const trail = trailRef.current;
        const prev = trail[trail.length - 1];
        if (!prev || Math.hypot(prev[0] - nextSnap.x, prev[1] - nextSnap.y) > 0.04) {
          trail.push([nextSnap.x, nextSnap.y]);
          if (trail.length > 90) trail.shift();
        }

        const rect = canvas.getBoundingClientRect();
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const bw = Math.max(1, Math.round(rect.width * dpr));
        const bh = Math.max(1, Math.round(rect.height * dpr));
        if (canvas.width !== bw || canvas.height !== bh) {
          canvas.width = bw;
          canvas.height = bh;
        }
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.save();
          ctx.scale(dpr, dpr);
          drawRoomAndPet(
            ctx,
            rect.width,
            rect.height,
            presetRef.current,
            nextSnap,
            ownerRef.current,
            absentRef.current,
            trail,
            pulseRef.current,
            nowMs,
          );
          ctx.restore();
        }

        if (nowMs - lastUiMs >= 66) {
          lastUiMs = nowMs;
          setSnap(nextSnap);
          refreshValences();
        }
        if (nowMs - lastSaveMs >= 4000) {
          lastSaveMs = nowMs;
          setSavedBytes(savePetState(presetRef.current, pet));
        }
      }
      rafId = requestAnimationFrame(frame);
    };

    rafId = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(rafId);
  }, [refreshValences]);

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const [wx, wy] = canvasToWorld(e.clientX - rect.left, e.clientY - rect.top, rect.width, rect.height);
    ownerRef.current = { x: wx, y: wy };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    pointerDownRef.current = true;
    const rect = e.currentTarget.getBoundingClientRect();
    const [wx, wy] = canvasToWorld(e.clientX - rect.left, e.clientY - rect.top, rect.width, rect.height);
    ownerRef.current = { x: wx, y: wy };
    if (ownerAbsent) return;
    const cur = snapRef.current;
    const dist = cur ? Math.hypot(cur.x - wx, cur.y - wy) : 2.0;
    triggerAction(dist < 0.85 ? ACTION.PET : ACTION.CALL, 850, 1.0, { x: wx, y: wy });
  };

  const handlePointerUp = () => {
    pointerDownRef.current = false;
  };

  const toggleAbsence = () => {
    if (!ownerAbsent) {
      setOwnerAbsent(true);
      pulseRef.current = null;
    } else {
      setOwnerAbsent(false);
      ownerRef.current = { x: DOOR_POS.x - 0.25, y: DOOR_POS.y };
      triggerAction(ACTION.DOOR_REUNION, 1400, 1.0, { x: DOOR_POS.x - 0.25, y: DOOR_POS.y });
    }
  };

  const handleReset = () => {
    clearPetState(preset);
    const old = petRef.current;
    if (old) old.free();
    const { pet } = createFlyPet(preset);
    pet.set_need(needLevel);
    petRef.current = pet;
    trailRef.current = [];
    setSavedBytes(savePetState(preset, pet));
    refreshValences();
  };

  const handleManualSave = () => {
    const pet = petRef.current;
    if (!pet) return;
    setSavedBytes(savePetState(preset, pet));
  };

  return (
    <main className="flypet-page">
      <header className="flypet-topbar">
        <div className="flypet-brand">
          <h1 className="flypet-title">FlyWire 352 커넥톰 펫</h1>
          <span className="flypet-pill">
            {info ? `${info.source} · ${info.real_contacts.toLocaleString()} contacts` : 'WASM 초기화 중'}
          </span>
        </div>

        <div className="flypet-control-group">
          <div className="flypet-seg" role="group" aria-label="종 프리셋">
            <button
              type="button"
              className={preset === 'dog' ? 'flypet-btn is-active' : 'flypet-btn'}
              onClick={() => setPreset('dog')}
            >
              강아지
            </button>
            <button
              type="button"
              className={preset === 'cat' ? 'flypet-btn is-active' : 'flypet-btn'}
              onClick={() => setPreset('cat')}
            >
              고양이
            </button>
          </div>

          <button
            type="button"
            className={showBrain ? 'flypet-btn is-active' : 'flypet-btn'}
            onClick={() => setShowBrain((v) => !v)}
          >
            뇌 활동 X-Ray
          </button>
        </div>
      </header>

      {error && <div className="flypet-error">{error}</div>}

      <section className="flypet-stage-wrap">
        <canvas
          ref={canvasRef}
          className="flypet-canvas"
          onPointerMove={handlePointerMove}
          onPointerDown={handlePointerDown}
          onPointerUp={handlePointerUp}
          onPointerLeave={handlePointerUp}
        />

        {snap && (
          <div className="flypet-hud-strip">
            <span className="flypet-hud-chip">
              상태: <code>{BEHAVIOR_LABEL[snap.behavior_state] ?? snap.behavior_state}</code>
            </span>
            <span className="flypet-hud-chip">
              거리: <code>{snap.dist_owner.toFixed(2)} m</code>
            </span>
            <span className="flypet-hud-chip">
              애착: <code>{snap.valence >= 0 ? '+' : ''}{snap.valence.toFixed(2)}</code>
            </span>
            <span className="flypet-hud-chip">
              습관화 자원: <code>{Math.round(snap.x_hab * 100)}%</code>
            </span>
          </div>
        )}

        {showBrain && snap && <BrainOverlay snap={snap} info={info} />}
      </section>

      <footer className="flypet-controls">
        <div className="flypet-control-group">
          <button
            type="button"
            className="flypet-btn"
            disabled={ownerAbsent}
            onClick={() => triggerAction(ACTION.CALL, 1100, 1.0)}
          >
            부르기
          </button>
          <button
            type="button"
            className="flypet-btn is-good"
            disabled={ownerAbsent}
            onClick={() => triggerAction(ACTION.PET, 1400, 1.0)}
          >
            쓰다듬기
          </button>
          <button
            type="button"
            className="flypet-btn is-warn"
            disabled={ownerAbsent}
            onClick={() => triggerAction(ACTION.TREAT, 1600, 1.0, BOWL_POS)}
          >
            간식
          </button>
          <button
            type="button"
            className="flypet-btn"
            disabled={ownerAbsent}
            onClick={() => triggerAction(ACTION.PLAY, 1400, 1.0)}
          >
            놀아주기
          </button>
          <button
            type="button"
            className="flypet-btn is-bad"
            disabled={ownerAbsent}
            onClick={() => triggerAction(ACTION.STARTLE, 900, 1.0)}
          >
            놀래키기
          </button>
          <button
            type="button"
            className={ownerAbsent ? 'flypet-btn is-active' : 'flypet-btn'}
            onClick={toggleAbsence}
          >
            {ownerAbsent ? '귀가 (재회)' : '외출'}
          </button>
        </div>

        <div className="flypet-control-group">
          <div className="flypet-seg" role="group" aria-label="접속 유저">
            {DEMO_USERS.map((u) => {
              const v = userValences[u.id] ?? 0;
              return (
                <button
                  key={u.id}
                  type="button"
                  className={activeUserId === u.id ? 'flypet-btn is-active' : 'flypet-btn'}
                  onClick={() => setActiveUserId(u.id)}
                >
                  {u.label} ({v >= 0 ? '+' : ''}{v.toFixed(2)})
                </button>
              );
            })}
          </div>

          <label className="flypet-slider-wrap">
            <span>욕구 {Math.round(needLevel * 100)}%</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={needLevel}
              onChange={(e) => setNeedLevel(Number(e.target.value))}
            />
          </label>

          <div className="flypet-storage">
            <span>저장 {savedBytes !== null ? `${(savedBytes / 1024).toFixed(2)} KB` : '-'}</span>
            <button type="button" className="flypet-btn" onClick={handleManualSave}>
              저장
            </button>
            <button type="button" className="flypet-btn" onClick={handleReset}>
              초기화
            </button>
          </div>
        </div>
      </footer>
    </main>
  );
}
