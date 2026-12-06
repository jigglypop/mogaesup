import './flypet.css';

import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

import { BrainOverlay } from './BrainOverlay';
import {
  ACTION,
  BEHAVIOR_LABEL,
  flyPetManager,
  hashUserId,
  inferPresetFromBreed,
  readConnectomeInfo,
  type ActionCode,
  type FlyPetConnectomeInfo,
  type FlyPetSnapshot,
} from './flypetClient';

export interface FlyPetConnectomeControlsProps {
  islandId: string;
  petId: string;
  breed?: string | null;
  userId?: string | null;
  disabled?: boolean;
  /** Optional hook called whenever a user triggers an action button (for syncing legacy controllers). */
  onAction?: (action: ActionCode) => void;
  /** Optional target coordinates in FlyPet metres for Treat (e.g. bowl position). */
  treatTarget?: readonly [number, number];
}

const ACTIONS: readonly { code: ActionCode; label: string; ariaLabel?: string }[] = [
  { code: ACTION.CALL, label: '부르기' },
  { code: ACTION.PET, label: '쓰다듬기' },
  { code: ACTION.TREAT, label: '간식' },
  { code: ACTION.PLAY, label: '놀아주기' },
  { code: ACTION.STARTLE, label: '놀래키기' },
];

export function FlyPetConnectomeControls({
  islandId,
  petId,
  breed,
  userId,
  disabled = false,
  onAction,
  treatTarget,
}: FlyPetConnectomeControlsProps) {
  const [xrayOpen, setXrayOpen] = useState(false);
  const [ready, setReady] = useState(() => flyPetManager.isReady());
  const [info, setInfo] = useState<FlyPetConnectomeInfo | null>(() =>
    flyPetManager.isReady() ? readConnectomeInfo() : null,
  );

  // Lazily initialize WASM and bind the island pet when X-Ray opens or if WASM is already warm.
  useEffect(() => {
    if (!xrayOpen && !flyPetManager.isReady()) return undefined;
    let alive = true;
    let acquired = false;
    void flyPetManager
      .init()
      .then(() => {
        if (!alive) return;
        flyPetManager.acquire(islandId, petId, { breed: breed ?? null });
        acquired = true;
        setReady(true);
        setInfo(readConnectomeInfo());
        // Produce an initial snapshot immediately if the 3D scene hasn't stepped yet.
        if (!flyPetManager.getSnapshot(islandId, petId)) {
          flyPetManager.step(islandId, petId, {
            dt: 0.05,
            ownerX: 0,
            ownerY: 0,
            userIdHash: hashUserId(userId),
          });
        }
      })
      .catch(() => {
        // Safe no-op: underlying patrol/panel keeps working if WASM fails to load.
      });
    return () => {
      alive = false;
      if (acquired) {
        flyPetManager.release(islandId, petId);
      }
    };
  }, [islandId, petId, breed, userId, xrayOpen]);

  // If X-Ray is open and no 3D render loop is currently driving this pet, step gently at 15 Hz.
  useEffect(() => {
    if (!xrayOpen || !ready) return undefined;
    const userHash = hashUserId(userId);
    const id = window.setInterval(() => {
      if (!flyPetManager.has(islandId, petId)) return;
      if (flyPetManager.isExternallyDriven(islandId, petId)) return;
      flyPetManager.step(islandId, petId, {
        dt: 0.05,
        ownerX: 0,
        ownerY: 0,
        userIdHash: userHash,
      });
    }, 66);
    return () => window.clearInterval(id);
  }, [xrayOpen, ready, islandId, petId, userId]);

  const subscribe = useCallback(
    (listener: () => void) => flyPetManager.subscribe(islandId, petId, listener),
    [islandId, petId],
  );
  const getSnapshot = useCallback(
    (): FlyPetSnapshot | null => flyPetManager.getSnapshot(islandId, petId),
    [islandId, petId],
  );
  const snap = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  const handleAction = (code: ActionCode) => {
    const userHash = hashUserId(userId);
    const opts = {
      userIdHash: userHash,
      ...(code === ACTION.TREAT && treatTarget
        ? { targetX: treatTarget[0], targetY: treatTarget[1] }
        : {}),
    };
    flyPetManager.triggerAction(islandId, petId, code, opts);
    onAction?.(code);

    // Ensure WASM is warmed on first user interaction even before X-Ray is opened.
    if (!flyPetManager.isReady()) {
      void flyPetManager
        .init()
        .then(() => {
          setReady(true);
          setInfo(readConnectomeInfo());
          if (!flyPetManager.has(islandId, petId)) {
            flyPetManager.acquire(islandId, petId, {
              breed: breed ?? null,
              preset: inferPresetFromBreed(breed),
            });
          }
          if (!flyPetManager.isExternallyDriven(islandId, petId)) {
            flyPetManager.step(islandId, petId, {
              dt: 0.05,
              ownerX: opts.targetX ?? 0,
              ownerY: opts.targetY ?? 0,
              userIdHash: userHash,
            });
          }
        })
        .catch(() => undefined);
    } else if (flyPetManager.has(islandId, petId) && !flyPetManager.isExternallyDriven(islandId, petId)) {
      flyPetManager.step(islandId, petId, {
        dt: 0.05,
        ownerX: opts.targetX ?? 0,
        ownerY: opts.targetY ?? 0,
        userIdHash: userHash,
      });
    }
  };

  const stateLabel = snap
    ? (BEHAVIOR_LABEL[snap.behavior_state] ?? snap.behavior_state)
    : null;

  return (
    <div className="flypet-embed" data-flypet-key={`${islandId}.${petId}`}>
      <div className="flypet-embed-head">
        <div className="flypet-embed-meta">
          {stateLabel && <span className="flypet-embed-status">{stateLabel}</span>}
          {snap && (
            <span>
              애착 {snap.valence >= 0 ? '+' : ''}
              {snap.valence.toFixed(2)} · 습관화 {Math.round(snap.x_hab * 100)}%
            </span>
          )}
        </div>
        <button
          type="button"
          className="mg-btn is-small flypet-xray-toggle"
          aria-pressed={xrayOpen}
          onClick={() => setXrayOpen((open) => !open)}
        >
          뇌 활동 X-Ray
        </button>
      </div>

      <div className="flypet-embed-actions" role="group" aria-label="교감">
        {ACTIONS.map((item) => (
          <button
            key={item.code}
            type="button"
            className="mg-btn is-small"
            disabled={disabled}
            data-flypet-action={item.code}
            onClick={() => handleAction(item.code)}
          >
            {item.label}
          </button>
        ))}
      </div>

      {xrayOpen && snap && <BrainOverlay snap={snap} info={info} inline />}
    </div>
  );
}
