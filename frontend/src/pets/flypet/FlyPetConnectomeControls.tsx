import './flypet.css';

import { useCallback, useEffect, useState, useSyncExternalStore, type FormEvent } from 'react';

import { BrainOverlay } from './BrainOverlay';
import {
  buildBrocaInput,
  extractWordTokens,
  translateSpeech,
  type LanguageMode,
} from './brocaTranslator';
import {
  ACTION,
  BEHAVIOR_LABEL,
  flyPetManager,
  formatMotorComboKo,
  hashUserId,
  inferPresetFromBreed,
  PRIMARCH_PRESETS,
  readConnectomeInfo,
  type ActionCode,
  type BreedResult,
  type ClickerResult,
  type FlyPetConnectomeInfo,
  type FlyPetPreset,
  type FlyPetSnapshot,
  type PrimarchId,
} from './flypetClient';
import { petMood } from './petMood';

export interface FlyPetConnectomeControlsProps {
  islandId: string;
  petId: string;
  breed?: string | null;
  /** Explicit server species (`dog` | `cat` | `bird`); falls back to `inferPresetFromBreed(breed)`. */
  species?: FlyPetPreset | null;
  /** Pet display name used for peer references and aria labels. */
  petName?: string | null;
  userId?: string | null;
  /** True when the current viewer owns this island's pet; guests only see friendly interactions & chat. */
  isOwner?: boolean;
  /** Initial language mode (`'pure'` by default for backwards-compatible lab/tests; `'broca'` on live island). */
  defaultLangMode?: LanguageMode;
  /**
   * For the island's own card: the pet's state is said as its mood, in plain words, and the engine's workings (the
   * circuit readout, its stages, its language modes, the named movement combinations) are left to the lab.
   */
  plain?: boolean;
  disabled?: boolean;
  /** Optional hook called whenever a user triggers an action button (for syncing legacy controllers). */
  onAction?: (action: ActionCode) => void;
  /** Optional hook called when the user fills the food bowl (e.g. to record daily server feed). */
  onFillBowl?: () => void;
  /** Optional target coordinates in FlyPet metres for Treat / Fill Bowl (e.g. bowl position). */
  treatTarget?: readonly [number, number];
  /** Optional island peer invitation controls (enables in-yard peer play & Gen N+1 breeding). */
  peerActive?: boolean;
  peerPrimarch?: PrimarchId;
  onTogglePeer?: () => void;
  onPeerPrimarchChange?: (presetId: PrimarchId) => void;
}

const ACTIONS: readonly { code: ActionCode; label: string; guestAllowed?: boolean }[] = [
  { code: ACTION.CALL, label: '부르기', guestAllowed: true },
  { code: ACTION.PET, label: '쓰다듬기', guestAllowed: true },
  { code: ACTION.TREAT, label: '간식' },
  { code: ACTION.PLAY, label: '놀아주기' },
  { code: ACTION.STARTLE, label: '놀래키기' },
];

export function FlyPetConnectomeControls({
  islandId,
  petId,
  breed,
  species: explicitSpecies,
  petName,
  userId,
  isOwner = true,
  defaultLangMode = 'pure',
  plain = false,
  disabled = false,
  onAction,
  onFillBowl,
  treatTarget,
  peerActive = false,
  peerPrimarch = 1,
  onTogglePeer,
  onPeerPrimarchChange,
}: FlyPetConnectomeControlsProps) {
  const [xrayOpen, setXrayOpen] = useState(false);
  const [geneticsOpen, setGeneticsOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [stage5Unlocked, setStage5Unlocked] = useState(false);
  const [langMode, setLangMode] = useState<LanguageMode>(defaultLangMode);
  const [chatInput, setChatInput] = useState('');
  const [replyText, setReplyText] = useState<string | null>(null);
  const [replySource, setReplySource] = useState<'pure' | 'broca-llm' | 'broca-local' | null>(null);
  const [translating, setTranslating] = useState(false);
  const [clickerNotice, setClickerNotice] = useState<{ kind: 'reward' | 'correct'; label: string } | null>(null);
  const [lastBreed, setLastBreed] = useState<BreedResult | null>(null);
  const [ready, setReady] = useState(() => flyPetManager.isReady());
  const [info, setInfo] = useState<FlyPetConnectomeInfo | null>(() =>
    flyPetManager.isReady() ? readConnectomeInfo() : null,
  );
  const resolvedSpecies: FlyPetPreset = explicitSpecies ?? inferPresetFromBreed(breed);

  // Lazily initialize WASM and bind the island pet when X-Ray/Genetics opens or if WASM is already warm.
  useEffect(() => {
    if (!xrayOpen && !geneticsOpen && !flyPetManager.isReady()) return undefined;
    let alive = true;
    let acquired = false;
    void flyPetManager
      .init()
      .then(() => {
        if (!alive) return;
        flyPetManager.acquire(islandId, petId, {
          breed: breed ?? null,
          preset: resolvedSpecies,
          displayName: petName ?? null,
        });
        acquired = true;
        setReady(true);
        setInfo(readConnectomeInfo());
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
  }, [islandId, petId, breed, resolvedSpecies, petName, userId, xrayOpen, geneticsOpen]);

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

  const ensureReadyAndRun = (fn: () => void) => {
    const userHash = hashUserId(userId);
    const run = () => {
      if (!flyPetManager.has(islandId, petId)) {
        flyPetManager.acquire(islandId, petId, {
          breed: breed ?? null,
          preset: resolvedSpecies,
          displayName: petName ?? null,
        });
      }
      fn();
      if (!flyPetManager.isExternallyDriven(islandId, petId)) {
        flyPetManager.step(islandId, petId, {
          dt: 0.05,
          ownerX: 0,
          ownerY: 0,
          userIdHash: userHash,
        });
      }
    };
    if (flyPetManager.isReady()) {
      run();
    } else {
      void flyPetManager
        .init()
        .then(() => {
          setReady(true);
          setInfo(readConnectomeInfo());
          run();
        })
        .catch(() => undefined);
    }
  };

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
    ensureReadyAndRun(() => undefined);
  };

  const handleToyThrow = () => {
    ensureReadyAndRun(() => {
      const ang = (Math.random() - 0.5) * Math.PI * 1.4;
      flyPetManager.throwToy(islandId, petId, Math.cos(ang) * 1.65, Math.sin(ang) * 1.25, 2.3);
    });
  };

  const handleToyWiggle = () => {
    ensureReadyAndRun(() => {
      flyPetManager.wiggleToy(islandId, petId, 0.9, 0.4, 2600);
    });
  };

  const handleFillBowl = () => {
    ensureReadyAndRun(() => {
      const bx = treatTarget?.[0] ?? 1.18;
      const by = treatTarget?.[1] ?? 0.47;
      flyPetManager.fillFoodBowl(islandId, petId, bx, by, 1.0);
    });
    onFillBowl?.();
  };

  const handleEmptyBowl = () => {
    ensureReadyAndRun(() => {
      const bx = treatTarget?.[0] ?? 1.18;
      const by = treatTarget?.[1] ?? 0.47;
      flyPetManager.emptyFoodBowl(islandId, petId, bx, by);
    });
  };

  const handleRelieve = () => {
    const userHash = hashUserId(userId);
    ensureReadyAndRun(() => {
      flyPetManager.relieveBladder(islandId, petId, userHash);
    });
  };

  const handleClickerReward = () => {
    ensureReadyAndRun(() => {
      const res: ClickerResult | null = flyPetManager.clickerReward(islandId, petId);
      setClickerNotice({
        kind: 'reward',
        label: res && res.delta_total > 0 ? `딸깍! +${res.delta_total}` : '딸깍! 칭찬',
      });
    });
  };

  const handleClickerCorrect = () => {
    ensureReadyAndRun(() => {
      const res: ClickerResult | null = flyPetManager.clickerCorrect(islandId, petId);
      setClickerNotice({
        kind: 'correct',
        label: res && res.delta_total < 0 ? `교정 ${res.delta_total}` : '교정',
      });
    });
  };

  const handleApplyPrimarch = (presetId: PrimarchId) => {
    ensureReadyAndRun(() => {
      flyPetManager.applyPrimarch(islandId, petId, presetId);
      setLastBreed(null);
    });
  };

  const handleChatSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const utterance = chatInput.trim().slice(0, 64);
    const tokens = extractWordTokens(utterance, 3);
    if (tokens.length === 0) return;
    setChatInput('');
    const userHash = hashUserId(userId);
    const speakerLabel = isOwner ? '주인' : '방문자';

    const runWord = () => {
      if (!flyPetManager.has(islandId, petId)) {
        flyPetManager.acquire(islandId, petId, {
          breed: breed ?? null,
          preset: resolvedSpecies,
          displayName: petName ?? null,
        });
      }
      const heard = flyPetManager.hearPhrase(islandId, petId, tokens);
      const nextSnap =
        flyPetManager.step(islandId, petId, {
          dt: 0.05,
          ownerX: 0,
          ownerY: 0,
          userIdHash: userHash,
        }) ?? flyPetManager.getSnapshot(islandId, petId);
      if (!nextSnap) return;
      const historySnapshot = [...flyPetManager.getDialogueHistory(islandId, petId)];
      const summarySnapshot = flyPetManager.getConversationSummary(islandId, petId);
      flyPetManager.pushDialogueTurn(islandId, petId, 'user', utterance);
      const input = buildBrocaInput(resolvedSpecies, nextSnap, isOwner && !!userId, {
        heardWord: heard?.label ?? tokens[0]!.label,
        ownerUtterance: utterance,
        dialogueHistory: historySnapshot,
        conversationSummary: summarySnapshot,
        speakerLabel,
        peerName: flyPetManager.getNearestPeerName(islandId, petId),
      });
      setTranslating(true);
      void translateSpeech(langMode, input)
        .then((res) => {
          flyPetManager.pushDialogueTurn(islandId, petId, 'pet', res.text);
          setReplyText(res.text);
          setReplySource(res.source);
          flyPetManager.setSpeech(islandId, petId, res.text, res.mode, 5200);
        })
        .finally(() => {
          setTranslating(false);
        });
    };

    if (flyPetManager.isReady()) {
      runWord();
    } else {
      void flyPetManager
        .init()
        .then(() => {
          setReady(true);
          setInfo(readConnectomeInfo());
          runWord();
        })
        .catch(() => undefined);
    }
  };

  const stateLabel = snap
    ? plain
      ? petMood(snap, resolvedSpecies)
      : (BEHAVIOR_LABEL[snap.behavior_state] ?? snap.behavior_state)
    : null;
  const phenotype = flyPetManager.getPhenotype(islandId, petId);
  const islandPeers = flyPetManager.getIslandPeers(islandId, petId);
  const canBreed = islandPeers.length > 0 && (snap?.peer_bond ?? 0) > 0.5;
  const visibleActions = isOwner ? ACTIONS : ACTIONS.filter((item) => item.guestAllowed);
  const bowlHasFood = (snap?.food_amount ?? 0) > 0.05;
  const bladderUrgent = Boolean(
    snap && (snap.bladder > 0.55 || (snap.gaze_alert_target && snap.gaze_alert_target !== 'none')),
  );
  const hasLiveCombo =
    Boolean(snap) &&
    ((snap?.ch_locomotion ?? 0) > 0 || (snap?.ch_posture ?? 0) > 0 || (snap?.ch_head_vocal ?? 0) > 0);
  const hasHabits = Boolean(snap?.motor_habits && snap.motor_habits.length > 0);

  const handleIslandBreed = () => {
    ensureReadyAndRun(() => {
      const res = flyPetManager.breedWithPeer(islandId, petId, { adoptChild: true });
      if (res) setLastBreed(res);
    });
  };

  return (
    <div className="flypet-embed" data-flypet-key={`${islandId}.${petId}`}>
      <div className="flypet-embed-head">
        <div className="flypet-embed-meta">
          {stateLabel && <span className="flypet-embed-status">{stateLabel}</span>}
          {snap && !plain && (
            <span>
              애착 {snap.valence >= 0 ? '+' : ''}
              {snap.valence.toFixed(2)} · 밥그릇 {Math.round((snap.food_amount ?? 0) * 100)}% · 배고픔{' '}
              {Math.round((snap.hunger ?? 0) * 100)}% · 배변 {Math.round((snap.bladder ?? 0) * 100)}%
            </span>
          )}
        </div>
        {isOwner && (
          <div className="flypet-control-group">
            {plain && (
              <button
                type="button"
                className={moreOpen ? 'mg-btn is-small is-active' : 'mg-btn is-small'}
                aria-pressed={moreOpen}
                data-more-toggle
                disabled={disabled}
                onClick={() => setMoreOpen((open) => !open)}
              >
                더보기
              </button>
            )}
            <button
              type="button"
              className={geneticsOpen ? 'mg-btn is-small is-active' : 'mg-btn is-small'}
              aria-pressed={geneticsOpen}
              data-genetics-toggle
              disabled={disabled}
              onClick={() => setGeneticsOpen((open) => !open)}
            >
              {plain ? `유전자${phenotype && phenotype.generation > 1 ? ` ${phenotype.generation}세대` : ''}` : `유전자${phenotype ? ` Gen ${phenotype.generation}` : ''}`}
            </button>
            {!plain && <button
              type="button"
              className={stage5Unlocked ? 'mg-btn is-small is-active' : 'mg-btn is-small'}
              aria-pressed={stage5Unlocked}
              data-stage5-toggle
              disabled={disabled}
              onClick={() => {
                const next = !stage5Unlocked;
                setStage5Unlocked(next);
                if (next) setLangMode('broca');
                ensureReadyAndRun(() => {
                  flyPetManager.unlockStage5(islandId, petId, next);
                });
              }}
            >
              {stage5Unlocked ? 'Lv.5 ON' : 'Lv.5 해금'}
            </button>}
            {!plain && <button
              type="button"
              className="mg-btn is-small flypet-xray-toggle"
              aria-pressed={xrayOpen}
              onClick={() => setXrayOpen((open) => !open)}
            >
              뇌 활동 X-Ray
            </button>}
          </div>
        )}
      </div>

      {plain ? (
        <>
          <div className="flypet-embed-actions is-plain" role="group" aria-label="교감">
            <button
              type="button"
              className="mg-btn is-small"
              disabled={disabled}
              data-flypet-action={ACTION.CALL}
              onClick={() => handleAction(ACTION.CALL)}
            >
              부르기
            </button>
            <button
              type="button"
              className="mg-btn is-small"
              disabled={disabled}
              data-flypet-action={ACTION.PET}
              onClick={() => handleAction(ACTION.PET)}
            >
              쓰다듬기
            </button>
            {isOwner && (
              <>
                <button
                  type="button"
                  className="mg-btn is-small"
                  disabled={disabled}
                  data-flypet-v2={bowlHasFood ? 'empty-bowl' : 'fill-bowl'}
                  onClick={bowlHasFood ? handleEmptyBowl : handleFillBowl}
                >
                  {bowlHasFood ? '밥 비우기' : '밥 채우기'}
                </button>
                {bladderUrgent && (
                  <button
                    type="button"
                    className="mg-btn is-small is-good"
                    disabled={disabled}
                    data-flypet-v2="relieve"
                    onClick={handleRelieve}
                  >
                    배변 해결
                  </button>
                )}
                <button
                  type="button"
                  className="mg-btn is-small is-good"
                  disabled={disabled}
                  data-flypet-clicker="reward"
                  onClick={handleClickerReward}
                >
                  칭찬
                </button>
                <button
                  type="button"
                  className="mg-btn is-small"
                  disabled={disabled}
                  data-flypet-clicker="correct"
                  onClick={handleClickerCorrect}
                >
                  안돼
                </button>
              </>
            )}
          </div>
          {isOwner && moreOpen && (
            <div className="flypet-embed-actions flypet-embed-more" role="group" aria-label="추가 행동" data-more-actions>
              <button
                type="button"
                className="mg-btn is-small"
                disabled={disabled}
                data-flypet-v2="toy-throw"
                onClick={handleToyThrow}
              >
                장난감 던지기
              </button>
              <button
                type="button"
                className="mg-btn is-small"
                disabled={disabled}
                data-flypet-v2="toy-wiggle"
                onClick={handleToyWiggle}
              >
                장난감 흔들기
              </button>
              <button
                type="button"
                className="mg-btn is-small"
                disabled={disabled}
                data-flypet-action={ACTION.TREAT}
                onClick={() => handleAction(ACTION.TREAT)}
              >
                간식
              </button>
              <button
                type="button"
                className="mg-btn is-small"
                disabled={disabled}
                data-flypet-action={ACTION.PLAY}
                onClick={() => handleAction(ACTION.PLAY)}
              >
                놀아주기
              </button>
              <button
                type="button"
                className="mg-btn is-small"
                disabled={disabled}
                data-flypet-v2="relieve"
                onClick={handleRelieve}
              >
                배변/산책 해결
              </button>
              <button
                type="button"
                className="mg-btn is-small"
                disabled={disabled}
                data-flypet-action={ACTION.STARTLE}
                onClick={() => handleAction(ACTION.STARTLE)}
              >
                놀래키기
              </button>
            </div>
          )}
        </>
      ) : (
        <>
          <div className="flypet-embed-actions" role="group" aria-label="교감">
            {visibleActions.map((item) => (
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

          {isOwner && (
            <div className="flypet-embed-actions" role="group" aria-label="생활 행동">
              <button
                type="button"
                className="mg-btn is-small"
                disabled={disabled}
                data-flypet-v2="toy-throw"
                onClick={handleToyThrow}
              >
                장난감 던지기
              </button>
              <button
                type="button"
                className="mg-btn is-small"
                disabled={disabled}
                data-flypet-v2="toy-wiggle"
                onClick={handleToyWiggle}
              >
                장난감 흔들기
              </button>
              <button
                type="button"
                className="mg-btn is-small"
                disabled={disabled}
                data-flypet-v2="fill-bowl"
                onClick={handleFillBowl}
              >
                밥그릇 채우기
              </button>
              <button
                type="button"
                className="mg-btn is-small"
                disabled={disabled || (snap?.food_amount ?? 0) <= 0.01}
                data-flypet-v2="empty-bowl"
                onClick={handleEmptyBowl}
              >
                밥그릇 비우기
              </button>
              <button
                type="button"
                className="mg-btn is-small"
                disabled={disabled}
                data-flypet-v2="relieve"
                onClick={handleRelieve}
              >
                배변/산책 해결
              </button>
              <button
                type="button"
                className="mg-btn is-small is-good"
                disabled={disabled}
                data-flypet-clicker="reward"
                title="최근 2.5초 이내 창발 동작 조합을 PAM 도파민으로 강화"
                onClick={handleClickerReward}
              >
                딸깍! 칭찬
              </button>
              <button
                type="button"
                className="mg-btn is-small"
                disabled={disabled}
                data-flypet-clicker="correct"
                title="최근 2.5초 이내 원치 않는 동작을 부드럽게 억제"
                onClick={handleClickerCorrect}
              >
                안돼
              </button>
            </div>
          )}
        </>
      )}

      {(plain ? clickerNotice : clickerNotice || hasLiveCombo || hasHabits) && (
        <div className="flypet-motor-strip" data-motor-habits>
          {clickerNotice && (
            <span
              className={
                clickerNotice.kind === 'reward'
                  ? 'flypet-clicker-flash is-good'
                  : 'flypet-clicker-flash is-warn'
              }
              data-clicker-feedback
            >
              {plain ? (clickerNotice.kind === 'reward' ? '칭찬했어요' : '안 된다고 했어요') : clickerNotice.label}
            </span>
          )}
          {!plain && hasLiveCombo && snap && (
            <span className="flypet-habit-badge is-live" data-motor-combo>
              창발: {formatMotorComboKo(snap.ch_locomotion ?? 0, snap.ch_posture ?? 0, snap.ch_head_vocal ?? 0)}
            </span>
          )}
          {!plain && snap?.motor_habits?.map((h, idx) => (
            <span
              key={`${h.context_hash}-${h.locomotion}-${h.posture}-${h.head_vocal}-${idx}`}
              className={h.consolidated ? 'flypet-habit-badge is-consolidated' : 'flypet-habit-badge'}
              data-motor-habit
            >
              {h.consolidated ? '★ ' : ''}
              {formatMotorComboKo(h.locomotion, h.posture, h.head_vocal)}
            </span>
          ))}
        </div>
      )}

      <form className="flypet-chat-bar" onSubmit={handleChatSubmit}>
        <input
          type="text"
          className="flypet-chat-input"
          aria-label="펫에게 말 걸기"
          placeholder={petName ? `${petName}에게 말 걸기 (예: 맘마, 놀자)` : '펫에게 말 걸기 (예: 맘마)'}
          maxLength={40}
          disabled={disabled}
          value={chatInput}
          onKeyDown={(e) => e.stopPropagation()}
          onChange={(e) => setChatInput(e.target.value)}
        />
        <button
          type="submit"
          className="mg-btn is-small"
          disabled={disabled || translating || !chatInput.trim()}
          data-flypet-chat-send
        >
          말 걸기
        </button>
        {!plain && <div className="flypet-seg" role="group" aria-label="언어 출력 모드">
          <button
            type="button"
            className={langMode === 'pure' ? 'mg-btn is-small is-active' : 'mg-btn is-small'}
            aria-pressed={langMode === 'pure'}
            data-lang-mode="pure"
            onClick={() => setLangMode('pure')}
          >
            순수 뇌
          </button>
          <button
            type="button"
            className={langMode === 'broca' ? 'mg-btn is-small is-active' : 'mg-btn is-small'}
            aria-pressed={langMode === 'broca'}
            data-lang-mode="broca"
            onClick={() => setLangMode('broca')}
          >
            로컬 자연어
          </button>
        </div>}
      </form>

      {replyText && (
        <div className="flypet-speech-bubble" role="status" data-flypet-speech>
          <span>{replyText}</span>
          {!plain && <span className="flypet-speech-tag">
            {replySource === 'broca-llm'
              ? '원격 LLM'
              : replySource === 'broca-local'
                ? '로컬 자연어'
                : '순수 뇌'}
          </span>}
        </div>
      )}

      {isOwner && geneticsOpen && (
        <div className="flypet-embed-genetics" data-embed-genetics>
          {phenotype && (
            <div className="flypet-genetics-summary">
              <span
                className="flypet-swatch"
                style={{ backgroundColor: phenotype.morphology.coat_hex }}
                title={`모색 HUE ${Math.round(phenotype.morphology.coat_hue)}°`}
              />
              <strong data-lineage-gen>{plain ? `${phenotype.generation}세대` : `Gen ${phenotype.generation}`}</strong>
              {plain
                ? phenotype.primarch_id !== null && <span className="flypet-genetics-meta">{PRIMARCH_PRESETS[phenotype.primarch_id]?.labelKo.split(' ')[0]}</span>
                : <span className="flypet-genetics-meta">{phenotype.primarch_name}</span>}
              {phenotype.epistasis_mode !== 'normal' && (
                <span className="flypet-v3-pill is-anticipate" data-epistasis-badge>
                  {phenotype.epistasis_mode === 'albino_mask' ? '알비노' : '파스텔'}
                </span>
              )}
              {phenotype.inbreeding_warning && (
                <span className="flypet-inbreed-warn" data-inbreeding-warning>
                  {plain ? '근친 주의' : `근친 주의 F=${Math.round(phenotype.inbreeding_coeff * 100)}%`}
                </span>
              )}
            </div>
          )}

          <div className="flypet-seg" role="group" aria-label="시조 원형">
            {PRIMARCH_PRESETS.map((pr) => (
              <button
                key={pr.id}
                type="button"
                data-primarch={pr.id}
                disabled={disabled}
                className={phenotype?.primarch_id === pr.id ? 'mg-btn is-small is-active' : 'mg-btn is-small'}
                title={pr.summaryKo}
                onClick={() => handleApplyPrimarch(pr.id)}
              >
                <span className="flypet-swatch-sm" style={{ backgroundColor: pr.swatchHex }} />
                {pr.labelKo.split(' ')[0]}
              </button>
            ))}
          </div>

          {phenotype && (
            <div className="flypet-genetics-traits">
              <span>체형 {Math.round(phenotype.morphology.chubbiness * 100)}%</span>
              <span>귀 {Math.round(phenotype.morphology.ear_scale * 100)}%</span>
              <span>꼬리 {Math.round(phenotype.morphology.tail_len * 100)}%</span>
              <span>보폭 ×{phenotype.morphology.stride_scale.toFixed(2)}</span>
              <span>무늬 {Math.round(phenotype.morphology.pattern_amp * 100)}%</span>
            </div>
          )}

          {onTogglePeer && (
            <div className="flypet-embed-actions" data-peer-controls>
              <button
                type="button"
                className={peerActive ? 'mg-btn is-small is-active' : 'mg-btn is-small'}
                aria-pressed={peerActive}
                data-island-peer-toggle
                disabled={disabled}
                onClick={onTogglePeer}
              >
                {peerActive ? '동료 펫 마당에 함께 중' : '동료 펫 마당 초대'}
              </button>
              {peerActive && onPeerPrimarchChange && (
                <div className="flypet-seg" role="group" aria-label="동료 시조 원형">
                  {PRIMARCH_PRESETS.map((pr) => (
                    <button
                      key={pr.id}
                      type="button"
                      data-peer-primarch={pr.id}
                      className={peerPrimarch === pr.id ? 'mg-btn is-small is-active' : 'mg-btn is-small'}
                      onClick={() => onPeerPrimarchChange(pr.id)}
                    >
                      {pr.labelKo.split(' ')[0]}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {isOwner && islandPeers.length > 0 && (
        <div className="flypet-embed-actions" data-island-breed-bar>
          <button
            type="button"
            className="mg-btn is-small is-good"
            disabled={disabled || !canBreed}
            data-breed-next-gen
            onClick={handleIslandBreed}
          >
            {plain ? '새끼 낳기' : '다음 세대 탄생 (교배)'}{!canBreed ? ` · ${plain ? '친해진 정도' : '유대'} ${Math.round((snap?.peer_bond ?? 0) * 100)}%` : ''}
          </button>
        </div>
      )}

      {lastBreed && (
        <div className="flypet-breed-result" data-breed-result>
          <span>
            {plain ? `${lastBreed.generation}세대가 태어났어요` : `Gen ${lastBreed.generation} 탄생 · 근친도 F=${Math.round(lastBreed.inbreedingCoeff * 100)}%`}
          </span>
          {lastBreed.inbreedingWarning && (
            <span className="flypet-inbreed-warn" role="alert">
              근친 주의!
            </span>
          )}
        </div>
      )}

      {!plain && isOwner && xrayOpen && snap && <BrainOverlay snap={snap} info={info} phenotype={phenotype} inline />}
    </div>
  );
}
