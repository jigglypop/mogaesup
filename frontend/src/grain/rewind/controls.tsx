import { useEffect, useRef, useSyncExternalStore, type SyntheticEvent } from 'react';
import { environment } from '../materials/environment';
import { Pulse, effects } from '../materials/effects';
import { Protection } from '../materials/table';
import { kickIslandBody } from '../../saju/scene/sajuPhysics';
import { HZ, Q, S, type TimeEntity } from './index';
import { timeWorld, releaseIslandTime } from './island';
import './controls.css';

const listeners = new Set<() => void>();
let active = false;
let globalMode = false;
const windowTicks=()=>globalMode?timeWorld.globalAvailable:timeWorld.available;
let interaction: 'wheel' | 'drag' | 'play' | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
let replayTick = 0;
function listen(change: () => void) {
  listeners.add(change);
  return () => { listeners.delete(change); };
}
function notify() { for (const fn of listeners) fn(); }
function snapshot() {
  const body = timeWorld.get(timeWorld.selected);
  return [active, globalMode, effects.snow, timeWorld.globalHeld, interaction, timeWorld.held, timeWorld.selected, timeWorld.age, windowTicks(),
    body?.destroyed, body?.detached, body?.protected, !!body?.state[S.DEFORM]].join('/');
}

function release() {
  clearTimeout(timer);
  interaction = null;
  releaseIslandTime();
  notify();
}
function begin(action: NonNullable<typeof interaction>) {
  if (!active || (!globalMode&&!timeWorld.selected) || !windowTicks()) return false;
  clearTimeout(timer);
  interaction = action;
  if(globalMode)timeWorld.holdGlobal();
  else timeWorld.hold();
  notify();
  return true;
}

/** The stage routes an actual GPU ID here. No screen-space guesses or test targets. */
export const mode = {
  get enabled() { return active; },
  set enabled(enabled: boolean) {
    active = enabled;
    if (!enabled) {
      release();
      globalMode=false;
      timeWorld.select(null);
    }
    notify();
  },
  pick(id: string | null) {
    if (!active) return;
    if (timeWorld.selected !== id||globalMode) release();
    if(id)globalMode=false;
    timeWorld.select(id);
    notify();
  },
  /** Positive wheel increments go further back. A burst is a single gesture. */
  scrub(deltaTicks: number) {
    if (!Number.isInteger(deltaTicks) || !deltaTicks || !begin('wheel')) return false;
    timeWorld.scrub(deltaTicks);
    timer = setTimeout(release, 240);
    notify();
    return true;
  },
  release,
};

function nameOf(e: TimeEntity) {
  if (e.kind === 'fluid') return '물결';
  if (e.attachedTo) return e.detached ? '분리된 소품' : '소품';
  if (e.id === 'island-ball') return '공';
  if (e.id === 'walker') return '캐릭터';
  if (e.id === 'bowl') return '먹이 그릇';
  if (e.id === 'plant') return '화분';
  if (e.id.startsWith('lantern:')) return '석등';
  if (e.id.startsWith('bridge:stones:')) return '징검돌';
  if (e.id.startsWith('bridge:')) return '다리';
  if (e.kind === 'kinematic') return '캐릭터';
  return '기물';
}

function play() {
  if (interaction === 'play') { release(); return; }
  if (!begin('play')) return;
  if (!timeWorld.age) timeWorld.seek(timeWorld.available);
  replayTick = timeWorld.tick;
  notify();
}
function refresh() {
  // Use the existing physics clock. A slow paint or a background tab cannot
  // advance the history cursor beyond what the rest of the world simulated.
  if (interaction === 'play') {
    if (!timeWorld.held&&!timeWorld.globalHeld) { release(); return; }
    const elapsed = globalMode?Math.min(2,timeWorld.age):timeWorld.tick - replayTick;
    if (elapsed > 0) {
      timeWorld.play(elapsed);
      replayTick = timeWorld.tick;
    }
    if (!timeWorld.age) { release(); return; }
  }
  notify();
}
function endDrag() { if (interaction === 'drag') release(); }
function stop(e: SyntheticEvent) { e.stopPropagation(); }
function seconds(ticks: number) {
  if(ticks<3600)return (ticks/HZ).toFixed(2)+'초';
  const s=Math.floor(ticks/HZ);
  return [Math.floor(s/3600),Math.floor(s/60)%60,s%60].map(n=>String(n).padStart(2,'0')).join(':');
}
function scope(global:boolean) {
  release();
  globalMode=global;
  notify();
}
function demo(kind:Pulse) {
  if(interaction)release();
  environment.trigger(kind);
  notify();
}

function assembly(e: TimeEntity) { return /^(bridge|lantern):/.test(e.id); }

function hit(e: TimeEntity) {
  if (assembly(e)) {
    timeWorld.strike(e.id,e.grain.fracture_limit,Q,Q >> 2,Q >> 1);
    return;
  }
  if (e.kind === 'fluid') timeWorld.splash(e.id, e.state[S.X]!, e.state[S.Z]!, Q >> 2);
  else if (e.protected || e.grain.flags & Protection.DETACHABLE) timeWorld.strike(e.id,2200,Q,Q,Q >> 1);
  else if (e.external) kickIslandBody(e.id);
  else timeWorld.impulse(e.id, 3*Q, 2*Q, 2*Q);
}

export function RewindControls() {
  useSyncExternalStore(listen, snapshot, snapshot);
  const panel = useRef<HTMLDivElement>(null);
  const enabled = mode.enabled;
  const body = timeWorld.get(timeWorld.selected);
  const age = timeWorld.age;
  const available = windowTicks();
  const busy = !!timeWorld.held||timeWorld.globalHeld;
  const actionDisabled = busy || !!body?.destroyed;
  useEffect(() => {
    const element = panel.current;
    const wheel = (event: WheelEvent) => {
      event.stopPropagation();
      if (element && element.scrollHeight > element.clientHeight &&
          !(event.target instanceof HTMLInputElement)) return;
      if (mode.enabled && (globalMode||timeWorld.selected) && event.deltaY) {
        event.preventDefault();
        mode.scrub(Math.sign(event.deltaY) * (event.shiftKey ? HZ : 6));
      }
    };
    element?.addEventListener('wheel', wheel, { passive: false });
    return () => {
      element?.removeEventListener('wheel', wheel);
      mode.enabled = false;
    };
  }, []);
  useEffect(() => {
    if (!enabled) return;
    const handle = setInterval(refresh, 32);
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') mode.enabled = false; };
    window.addEventListener('blur',release);
    window.addEventListener('pointerup',endDrag);
    window.addEventListener('pointercancel',endDrag);
    window.addEventListener('keydown',escape);
    return () => {
      clearInterval(handle);
      window.removeEventListener('blur',release);
      window.removeEventListener('pointerup',endDrag);
      window.removeEventListener('pointercancel',endDrag);
      window.removeEventListener('keydown',escape);
    };
  }, [enabled]);

  return (
    <div ref={panel} className="mg-rewind mg-glass" data-open={enabled || undefined}
         data-entity-id={body?.id} data-scope={globalMode?"global":"local"} data-age={age} data-held={busy || undefined}
         role="group" aria-label="선택한 대상의 시간"
         onPointerDown={stop} onPointerMove={stop} onPointerUp={e => { stop(e); endDrag(); }}
         onPointerCancel={e => { stop(e); endDrag(); }} onClick={stop}
         onKeyDown={e => { if (e.key !== 'Escape') stop(e); }} onKeyUp={stop}>
      <button className="mg-rewind-toggle" type="button" aria-pressed={enabled} aria-expanded={enabled}
              data-testid="rewind-toggle" onClick={() => { mode.enabled = !enabled; }}>
        <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2"
             strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M3 11a9 9 0 1 1 2.5 7.2M3 5v6h6M12 7v5l3 2" />
        </svg>
        시간 되감기 · 환경 효과
        {enabled && <span className="mg-rewind-close" aria-hidden="true">×</span>}
      </button>
      {enabled && <div className="mg-experiments">
        <div className="mg-experiment-buttons">
          <button type="button" data-testid="effect-blast" onClick={()=>demo(Pulse.Blast)} disabled={busy}>
            <svg viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="M11 1 9 7 2 4l4 6-5 3 7-1 1 7 3-6 6 3-3-6 4-4-6 1z"/></svg>
            폭발 · 플라즈마 발사
          </button>
          <button type="button" data-testid="effect-gust" onClick={()=>demo(Pulse.Gust)} disabled={busy}>돌풍 펄스</button>
          <button type="button" data-testid="effect-snow" onClick={()=>demo(Pulse.Snow)} disabled={busy} aria-pressed={effects.snow}>{effects.snow?'눈 끄기':'눈 켜기'}</button>
          <button type="button" data-testid="effect-water" onClick={()=>demo(Pulse.DropWater)} disabled={busy}>물에 공 투하</button>
          <button type="button" data-testid="effect-sand" onClick={()=>demo(Pulse.DropSand)} disabled={busy}>모래에 공 투하</button>
        </div>
        <div className="mg-rewind-scope" aria-label="시간 범위">
          <button type="button" data-testid="scope-global" aria-pressed={globalMode} onClick={()=>scope(true)}>전역</button>
          <button type="button" data-testid="scope-local" aria-pressed={!globalMode} onClick={()=>scope(false)}>개체별</button>
        </div>
      </div>}
      {enabled && (!body && !globalMode ? <p className="mg-rewind-empty">캐릭터, 기물, 건물이나 물을 선택하세요</p> : (
        <div className="mg-rewind-body">
          <div className="mg-rewind-readout">
            <b>{globalMode?'섬 전체':body?nameOf(body):''}{!globalMode && body?.destroyed ? ' · 파괴됨' : ''}</b>
            <span>{age ? seconds(age) + ' 전' : '현재'}</span>
          </div>
          <input type="range" aria-label="되감을 시간" title="타임스톤 · 최대 1시간" data-testid="rewind-range"
            aria-valuetext={age ? seconds(age) + ' 전' : '현재'} min={0} max={available} step={1}
            value={available - age} disabled={!available}
            onPointerDown={() => begin('drag')} onBlur={endDrag}
            onChange={event => {
              if (begin('drag')) timeWorld.seek(Number(event.target.max) - event.target.valueAsNumber);
              notify();
            }}
            onKeyUp={endDrag} />
          <div className="mg-rewind-endpoints"><span>{seconds(available)} 전</span><span>현재</span></div>
          <div className="mg-rewind-actions">
            <button type="button" onClick={play} disabled={!available} aria-pressed={interaction === 'play'}
                    data-testid="rewind-play">{interaction === 'play' ? '여기서 계속' : '기록 재생'}</button>
            {!globalMode && body && (body.kind === 'dynamic' || body.kind === 'fluid' || body.kind === 'kinematic' || assembly(body)) && (
              <button type="button" disabled={actionDisabled} onClick={() => hit(body)} data-testid="rewind-impact">
                {body.kind === 'fluid' ? '물결' : '충격'}
              </button>
            )}
            {!globalMode && body && body.kind !== 'fluid' && <>
              <button type="button" disabled={actionDisabled} data-testid="rewind-morph"
                  onClick={() => timeWorld.morph(body.id,body.state[S.DEFORM] ? 0 : Q >> 1,24)}>변형</button>
              {!body.protected && !(body.grain.flags & Protection.DETACHABLE) &&
              <button type="button" className="mg-rewind-break" disabled={actionDisabled} data-testid="rewind-break"
                  onClick={() => timeWorld.damage(body.id,Q,24)}>파괴</button>}
            </>}
          </div>
        </div>
      ))}
    </div>
  );
}
