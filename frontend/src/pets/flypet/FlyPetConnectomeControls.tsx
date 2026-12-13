import './flypet.css';

import { useCallback, useEffect, useState, useSyncExternalStore, type FormEvent } from 'react';

import { BrainOverlay } from './BrainOverlay';
import { LANGUAGE_STAGE_LABEL, clampLanguageStage, type LanguageMode } from './brocaTranslator';
import {
  ACTION,
  BEHAVIOR_LABEL,
  WTA_SLOT_LABELS,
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
  type PetCognitionDecision,
  type PetCortexSummary,
  type PrimarchId,
} from './flypetClient';
import {
  clearPetCortexMemory,
  converseWithIslandPet,
  loadPetCortexMemory,
  type PetCortexMemory,
} from './petCortexLexicon';
import type { EcoConnectionStatus, EcoDogState, EcoIslandState } from './ecoWsClient';
import type { EcoIslandActions } from './useEcoIsland';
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
   * Compact streamlined mode kept for standalone legacy/plain embeds.
   */
  plain?: boolean;
  /**
   * Full island pet panel mode exposing natural FlyPet interactions & genetics in 2 clean sub-tabs:
   * 교감·대화 and 유전자·관리 (no manual hunger/bladder sliders, no X-Ray overlay).
   */
  fullPanel?: boolean;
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
  /** Optional live 24/7 `primarch-eco-server` state & WebSocket command actions. */
  ecoState?: EcoIslandState | null;
  ecoDog?: EcoDogState | null;
  ecoStatus?: EcoConnectionStatus;
  ecoActions?: EcoIslandActions;
  /** Separated walk-together follow mode (`산책하기` ON/OFF). */
  walkTogether?: boolean;
  onToggleWalkTogether?: () => void;
  /** Guided toilet outing (`화장실 같이 가기`): walks owner + dog together to the PeePad. */
  onAccompanyToilet?: () => void;
  /** Enters island click-to-place mode for moving & filling the food bowl. */
  onPlaceBowl?: () => void;
  placingBowl?: boolean;
  /** Live temperature (°C) & snowfall toggle so pets feel seasonal weather. */
  tempC?: number | null;
  snowActive?: boolean;
  onToggleSnow?: () => void;
}

type FullSubTab = 'interact' | 'genetics';

const ACTIONS: readonly { code: ActionCode; label: string; guestAllowed?: boolean }[] = [
  { code: ACTION.CALL, label: '부르기', guestAllowed: true },
  { code: ACTION.PET, label: '쓰다듬기', guestAllowed: true },
  { code: ACTION.TREAT, label: '간식', guestAllowed: true },
  { code: ACTION.PLAY, label: '놀아주기', guestAllowed: true },
  { code: ACTION.STARTLE, label: '놀래키기' },
];

const QUICK_PHRASES: readonly string[] = ['맘마', '이리와', '놀자', '물놀이', '산책', '기분 어때?'];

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
  fullPanel = false,
  disabled = false,
  onAction,
  onFillBowl,
  treatTarget,
  peerActive = false,
  peerPrimarch = 1,
  onTogglePeer,
  onPeerPrimarchChange,
  ecoState = null,
  ecoDog = null,
  ecoStatus = 'disconnected',
  ecoActions,
  walkTogether = false,
  onToggleWalkTogether,
  onAccompanyToilet,
  onPlaceBowl,
  placingBowl = false,
  tempC = null,
  snowActive = false,
  onToggleSnow,
}: FlyPetConnectomeControlsProps) {
  const [subTab, setSubTab] = useState<FullSubTab>('interact');
  const [xrayOpen, setXrayOpen] = useState(false);
  const [geneticsOpen, setGeneticsOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [stage5Unlocked, setStage5Unlocked] = useState(false);
  const langMode: LanguageMode = defaultLangMode === 'broca' ? 'broca' : 'pure';
  const [chatInput, setChatInput] = useState('');
  const [replyText, setReplyText] = useState<string | null>(null);
  const [translating, setTranslating] = useState(false);
  const [clickerNotice, setClickerNotice] = useState<{ kind: 'reward' | 'correct'; label: string } | null>(null);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [lastBreed, setLastBreed] = useState<BreedResult | null>(null);
  const [cortexMem, setCortexMem] = useState<PetCortexMemory>(() => loadPetCortexMemory(islandId, petId));
  const [ready, setReady] = useState(() => flyPetManager.isReady());
  const [info, setInfo] = useState<FlyPetConnectomeInfo | null>(() =>
    flyPetManager.isReady() ? readConnectomeInfo() : null,
  );
  const resolvedSpecies: FlyPetPreset = explicitSpecies ?? inferPresetFromBreed(breed);

  // Reload cortex memory & reset transient notices when switching active pet
  useEffect(() => {
    setCortexMem(loadPetCortexMemory(islandId, petId));
    setReplyText(null);
    setClickerNotice(null);
    setSaveNotice(null);
    setLastBreed(null);
  }, [islandId, petId]);

  const ecoLive = Boolean(ecoDog && ecoState && ecoStatus === 'connected');
  const needsLiveBrain = fullPanel || xrayOpen || geneticsOpen || flyPetManager.isReady();

  // Lazily initialize WASM and bind the island pet when panel / X-Ray / Genetics opens or WASM is warm.
  useEffect(() => {
    if (!needsLiveBrain) return undefined;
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
        // Warm up pet cortex + preloaded primarch binary synchronously during boot so 0 steady-state Long Tasks fire!
        flyPetManager.warmupPetCortex(islandId, petId);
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
  }, [islandId, petId, breed, resolvedSpecies, petName, userId, needsLiveBrain]);

  const brainStreaming = xrayOpen;

  // If X-Ray is open and no 3D render loop is currently driving this pet, step gently at 15 Hz.
  useEffect(() => {
    if (!brainStreaming || !ready) return undefined;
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
  }, [brainStreaming, ready, islandId, petId, userId]);

  const subscribe = useCallback(
    (listener: () => void) => flyPetManager.subscribe(islandId, petId, listener),
    [islandId, petId],
  );
  const getSnapshot = useCallback(
    (): FlyPetSnapshot | null => flyPetManager.getSnapshot(islandId, petId),
    [islandId, petId],
  );
  const getCortexSummary = useCallback(
    (): PetCortexSummary | null => flyPetManager.getCortexSummary(islandId, petId),
    [islandId, petId],
  );
  const getCortexDecision = useCallback(
    (): PetCognitionDecision | null => flyPetManager.getCortexDecision(islandId, petId),
    [islandId, petId],
  );
  const snap = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const cortexSummary = useSyncExternalStore(subscribe, getCortexSummary, getCortexSummary);
  const cortexDecision = useSyncExternalStore(subscribe, getCortexDecision, getCortexDecision);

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
    ensureReadyAndRun(() => {
      if (code === ACTION.TREAT) {
        flyPetManager.triggerFoodCue(islandId, petId, {
          minHungerIfBowlFilled: 0.26,
          userIdHash: userHash,
        });
      }
    });
    if (ecoLive && ecoDog && ecoActions) {
      if (code === ACTION.CALL) {
        ecoActions.callDog(0, 0, ecoDog.dog_id);
      } else if (code === ACTION.TREAT) {
        ecoActions.dropFood(ecoDog.x_q8 / 256 + 0.35, ecoDog.z_q8 / 256, 'treat');
      }
    }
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

  const handleKickBall = () => {
    ensureReadyAndRun(() => {
      flyPetManager.kickIslandBall(islandId, petId);
      flyPetManager.stepPetEnv(
        islandId,
        petId,
        {
          ball_dist: 1.1,
          ball_speed: 3.4,
          ball_interaction: true,
          allow_speak: true,
        },
        { force: true },
      );
    });
  };

  const handleFillBowl = () => {
    ensureReadyAndRun(() => {
      if (treatTarget) {
        flyPetManager.fillFoodBowl(islandId, petId, treatTarget[0], treatTarget[1], 1.0);
      } else {
        flyPetManager.fillFoodBowlPreservingCoords(islandId, petId, 1.0, {
          fallbackX: 1.18,
          fallbackY: 0.47,
          stimulateAppetite: true,
        });
      }
    });
    if (ecoLive && ecoActions) {
      ecoActions.dropFood(-2.0, 1.5, 'meal');
    }
    onFillBowl?.();
  };

  const handleEmptyBowl = () => {
    ensureReadyAndRun(() => {
      if (treatTarget) {
        flyPetManager.emptyFoodBowl(islandId, petId, treatTarget[0], treatTarget[1]);
      } else {
        flyPetManager.fillFoodBowlPreservingCoords(islandId, petId, 0.0, {
          fallbackX: 1.18,
          fallbackY: 0.47,
        });
      }
    });
  };

  const handleRelieve = () => {
    if (onAccompanyToilet) {
      onAccompanyToilet();
      return;
    }
    const userHash = hashUserId(userId);
    ensureReadyAndRun(() => {
      flyPetManager.relieveBladder(islandId, petId, userHash);
    });
  };

  const handleToggleAbsent = () => {
    const userHash = hashUserId(userId);
    ensureReadyAndRun(() => {
      const cur = flyPetManager.isAbsent(islandId, petId);
      flyPetManager.setAbsent(islandId, petId, !cur, userHash);
    });
  };

  const handleToggleSleep = () => {
    const userHash = hashUserId(userId);
    ensureReadyAndRun(() => {
      const sleeping = Boolean(flyPetManager.getSnapshot(islandId, petId)?.is_sleeping);
      if (sleeping) {
        flyPetManager.setSleepPressure(islandId, petId, 0.05);
        flyPetManager.triggerAction(islandId, petId, ACTION.CALL, {
          strength: 0.65,
          durationMs: 1200,
          userIdHash: userHash,
        });
      } else {
        flyPetManager.setSleepPressure(islandId, petId, 0.88);
      }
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

  const handleManualSave = () => {
    ensureReadyAndRun(() => {
      const bytes = flyPetManager.flushSave(islandId, petId);
      setSaveNotice(bytes !== null ? `저장 완료 (${(bytes / 1024).toFixed(2)} KB)` : '저장 완료');
    });
  };

  const handleResetBrain = () => {
    ensureReadyAndRun(() => {
      flyPetManager.resetPet(islandId, petId, resolvedSpecies);
      clearPetCortexMemory(islandId, petId);
      setCortexMem(loadPetCortexMemory(islandId, petId));
      setReplyText(null);
      setClickerNotice(null);
      setLastBreed(null);
      setStage5Unlocked(false);
      setSaveNotice('뇌 기억을 초기화했어요');
    });
  };

  const sendUtterance = (rawText: string) => {
    const utterance = rawText.trim().slice(0, 240);
    if (!utterance) return;
    setChatInput('');
    if (ecoLive && ecoDog && ecoActions) {
      ecoActions.ownerChat(utterance, ecoDog.dog_id);
      if (/이리와|이리\s*와/.test(utterance)) {
        flyPetManager.triggerAction(islandId, petId, ACTION.CALL, { userIdHash: hashUserId(userId) });
        onAction?.(ACTION.CALL);
      } else if (/맘마|밥|간식/.test(utterance)) {
        flyPetManager.triggerFoodCue(islandId, petId, {
          minHungerIfBowlFilled: 0.24,
          userIdHash: hashUserId(userId),
        });
      } else if (/공|놀자|놀아/.test(utterance)) {
        flyPetManager.kickIslandBall(islandId, petId);
      }
      return;
    }
    const speakerLabel = isOwner ? '주인' : '방문자';

    const runWord = () => {
      setTranslating(true);
      void converseWithIslandPet({
        islandId,
        petId,
        species: resolvedSpecies,
        petName,
        breed,
        utterance,
        langMode,
        isOwner,
        speakerLabel,
        userId,
        onCallMotion: () => onAction?.(ACTION.CALL),
      })
        .then((res) => {
          if (!res) return;
          const nextText = res.reply.text.trim();
          setReplyText(nextText ? nextText : null);
          setCortexMem({ ...res.memory });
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

  const handleChatSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    sendUtterance(chatInput);
  };

  const stateLabel = snap
    ? plain
      ? petMood(snap, resolvedSpecies)
      : (BEHAVIOR_LABEL[snap.behavior_state] ?? snap.behavior_state)
    : null;
  const moodLabel = snap ? petMood(snap, resolvedSpecies) : null;
  const phenotype = flyPetManager.getPhenotype(islandId, petId);
  const islandPeers = flyPetManager.getIslandPeers(islandId, petId);
  const canBreed = islandPeers.length > 0 && (snap?.peer_bond ?? 0) > 0.5;
  const visibleActions = isOwner ? ACTIONS : ACTIONS.filter((item) => item.guestAllowed);
  const bowlAmount = snap?.food_amount ?? 0;
  const bowlHasFood = bowlAmount > 0.05;
  const hungerVal = snap?.hunger ?? 0.25;
  const bladderVal = snap?.bladder ?? 0.1;
  const ownerAbsent = flyPetManager.isAbsent(islandId, petId);
  const isSleeping = Boolean(snap?.is_sleeping);
  const savedBytes = flyPetManager.getSavedBytes(islandId, petId);
  const dialogueHistory = flyPetManager.getDialogueHistory(islandId, petId);
  const bladderUrgent = Boolean(
    snap && (snap.bladder > 0.55 || (snap.gaze_alert_target && snap.gaze_alert_target !== 'none')),
  );
  const hasLiveCombo =
    Boolean(snap) &&
    ((snap?.ch_locomotion ?? 0) > 0 || (snap?.ch_posture ?? 0) > 0 || (snap?.ch_head_vocal ?? 0) > 0);
  const hasHabits = Boolean(snap?.motor_habits && snap.motor_habits.length > 0);
  const effectiveLangStage = clampLanguageStage(
    Math.max(
      snap?.language_stage ?? 0,
      stage5Unlocked ? 5 : cortexMem.turnCount >= 6 || cortexMem.facts.length > 0 ? 4 : 3,
    ),
  );
  const pureMemoryCount = cortexMem.facts.length + (snap?.vocab?.length ?? 0);
  const stageBadge =
    langMode === 'pure'
      ? `순수 뇌${pureMemoryCount > 0 ? ` · 기억 ${pureMemoryCount}` : ''}`
      : LANGUAGE_STAGE_LABEL[effectiveLangStage];

  const handleIslandBreed = () => {
    ensureReadyAndRun(() => {
      const res = flyPetManager.breedWithPeer(islandId, petId, { adoptChild: true });
      if (res) setLastBreed(res);
    });
  };

  const renderGeneticsBody = () => (
    <div className="flypet-embed-genetics" data-embed-genetics>
      {phenotype && (
        <div className="flypet-genetics-summary">
          <span
            className="flypet-swatch"
            style={{ backgroundColor: phenotype.morphology.coat_hex }}
            title={`모색 HUE ${Math.round(phenotype.morphology.coat_hue)}°`}
          />
          <strong data-lineage-gen>
            {plain ? `${phenotype.generation}세대` : `Gen ${phenotype.generation}`}
          </strong>
          {plain ? (
            phenotype.primarch_id !== null && (
              <span className="flypet-genetics-meta">
                {PRIMARCH_PRESETS[phenotype.primarch_id]?.labelKo.split(' ')[0]}
              </span>
            )
          ) : (
            <span className="flypet-genetics-meta">
              #{phenotype.lineage_id.toString(16).slice(-6).toUpperCase()} · {phenotype.primarch_name}
            </span>
          )}
          {phenotype.epistasis_mode !== 'normal' && (
            <span className="flypet-v3-pill is-anticipate" data-epistasis-badge>
              {phenotype.epistasis_mode === 'albino_mask' ? '알비노 마스킹' : '파스텔 희석'}
            </span>
          )}
          {phenotype.inbreeding_warning ? (
            <span className="flypet-inbreed-warn" data-inbreeding-warning>
              {plain ? '근친 주의' : `근친 주의 F=${Math.round(phenotype.inbreeding_coeff * 100)}%`}
            </span>
          ) : (
            !plain && (
              <span className="flypet-genetics-meta" data-inbreeding-coeff>
                근친도 F={Math.round(phenotype.inbreeding_coeff * 100)}%
              </span>
            )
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
          <span>귀크기 {Math.round(phenotype.morphology.ear_scale * 100)}%</span>
          <span>귀접힘 {Math.round(phenotype.morphology.ear_droop * 100)}%</span>
          <span>꼬리길이 {Math.round(phenotype.morphology.tail_len * 100)}%</span>
          <span>꼬리말림 {Math.round(phenotype.morphology.tail_curl * 100)}%</span>
          <span>보폭 ×{phenotype.morphology.stride_scale.toFixed(2)}</span>
          <span>HUE {Math.round(phenotype.morphology.coat_hue)}°</span>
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

      {islandPeers.length > 0 && (
        <div className="flypet-embed-actions" data-island-breed-bar>
          <button
            type="button"
            className="mg-btn is-small is-good"
            disabled={disabled || !canBreed}
            data-breed-next-gen
            title={
              !canBreed
                ? '동료 유대감(peer_bond)이 50%를 넘으면 교배할 수 있어요'
                : '두 펫의 이배체 염색체를 감수분열 교차해 다음 세대를 탄생시켜요'
            }
            onClick={handleIslandBreed}
          >
            다음 세대 탄생 (교배)
            {!canBreed ? ` · 유대 ${Math.round((snap?.peer_bond ?? 0) * 100)}%` : ''}
          </button>
        </div>
      )}

      {lastBreed && (
        <div className="flypet-breed-result" data-breed-result>
          <strong>
            Gen {lastBreed.generation} 탄생 · 근친도 F={Math.round(lastBreed.inbreedingCoeff * 100)}%
          </strong>
          <div className="flypet-blend-row">
            <span>
              부모 A{' '}
              <span
                className="flypet-swatch-sm"
                style={{ backgroundColor: lastBreed.parentAPhenotype.morphology.coat_hex }}
              />
              ({Math.round(lastBreed.parentAPhenotype.morphology.chubbiness * 100)}%)
            </span>
            <span>×</span>
            <span>
              부모 B{' '}
              <span
                className="flypet-swatch-sm"
                style={{ backgroundColor: lastBreed.parentBPhenotype?.morphology.coat_hex ?? '#ccc' }}
              />
              ({Math.round((lastBreed.parentBPhenotype?.morphology.chubbiness ?? 0.5) * 100)}%)
            </span>
            <span>→</span>
            <span>
              자식 Gen {lastBreed.generation}{' '}
              <span
                className="flypet-swatch-sm"
                style={{ backgroundColor: lastBreed.childPhenotype.morphology.coat_hex }}
              />
              ({Math.round(lastBreed.childPhenotype.morphology.chubbiness * 100)}%, 보폭 ×
              {lastBreed.childPhenotype.morphology.stride_scale.toFixed(2)})
            </span>
          </div>
          {lastBreed.inbreedingWarning && (
            <span className="flypet-inbreed-warn" role="alert">
              근친교배 경고 (F={Math.round(lastBreed.inbreedingCoeff * 100)}%): 다른 계통의 동료와 교배하세요.
            </span>
          )}
        </div>
      )}
    </div>
  );

  // -------------------------------------------------------------------------
  // FULL ISLAND PANEL MODE: Complete FlyPet feature set in clean sub-tabs
  // -------------------------------------------------------------------------
  if (fullPanel) {
    const activeCortexAction = cortexDecision?.action_label ?? cortexSummary?.action_label ?? null;
    const livePeerBondPct = Math.round(
      Math.max((cortexSummary?.max_peer_bond_q8 ?? 0) / 256, snap?.peer_bond ?? 0) * 100,
    );
    const liveBrocaUtterance =
      (ecoLive && ecoDog?.last_utterance?.trim()) ||
      (replyText && replyText.trim()) ||
      (cortexSummary?.last_utterance?.trim() ? cortexSummary.last_utterance.trim() : null);
    const liveBrocaTag = ecoLive ? null : replyText && replyText.trim() ? '브로카 v0.8.1' : '자율 발화';
    const pctOfQ8 = (q8: number) => Math.max(0, Math.min(100, Math.round((q8 / 256) * 100)));
    const ecoChatTurns = ecoState
      ? ecoState.events.filter((ev) => ev.kind === 'owner_chat' || ev.kind === 'dog_chat').slice(-8)
      : [];

    const effectiveTempC = tempC ?? (ecoState ? ecoState.weather.temp_c_x10 / 10 : null);
    const isSnowingNow = snowActive || ecoState?.weather.kind === 'Snow';
    const tempFeelLabel =
      effectiveTempC !== null
        ? isSnowingNow
          ? `❄️ 눈이 내려요 · 추워해요 (${effectiveTempC.toFixed(1)}°C)`
          : effectiveTempC <= 7
            ? `🌬️ 쌀쌀해요 · 방석을 좋아해요 (${effectiveTempC.toFixed(1)}°C)`
            : effectiveTempC <= 21
              ? `🌤️ 산책하기 딱 좋아요 (${effectiveTempC.toFixed(1)}°C)`
              : `☀️ 따뜻해요 · 물놀이를 좋아해요 (${effectiveTempC.toFixed(1)}°C)`
        : isSnowingNow
          ? '❄️ 눈이 내려요 · 신나게 뛰어놀아요'
          : null;

    return (
      <div className="flypet-embed is-full" data-flypet-key={`${islandId}.${petId}`} data-flypet-full>
        {/* Clean user-friendly pet care status, temperature feel & gauges (ZERO developer debug numbers!) */}
        {ecoLive && ecoDog && ecoState && (
          <div className="flypet-full-metrics mg-eco-metrics" data-flypet-metrics data-eco-dog-metrics>
            <div className="flypet-full-status-row">
              <span className="flypet-embed-status">{ecoDog.emotion_label}</span>
              <span className="flypet-genetics-meta">
                {activeCortexAction ?? ecoDog.action_label}
              </span>
              <span className="flypet-stage-badge">{ecoDog.stage_label}</span>
            </div>
            {tempFeelLabel && (
              <div className="flypet-temp-feel-row" data-pet-temp-feel>
                <span>{tempFeelLabel}</span>
                {onToggleSnow && (
                  <button
                    type="button"
                    className={snowActive ? 'mg-btn is-small is-active' : 'mg-btn is-small'}
                    aria-pressed={snowActive}
                    data-snow-toggle
                    onClick={onToggleSnow}
                  >
                    {snowActive ? '❄️ 눈 그치기' : '❄️ 눈 내리기'}
                  </button>
                )}
              </div>
            )}
            <div className="mg-eco-gauges" role="group" aria-label="강아지 컨디션">
              {[
                { label: '배고픔', pct: pctOfQ8(ecoDog.physiology.hunger_q8), tone: 'hunger' },
                { label: '졸림', pct: pctOfQ8(ecoDog.physiology.fatigue_q8), tone: 'fatigue' },
                { label: '배변', pct: pctOfQ8(ecoDog.physiology.bladder_q8), tone: 'bladder' },
                { label: '포만감', pct: pctOfQ8(ecoDog.physiology.satiety_q8), tone: 'satiety' },
              ].map((g) => (
                <div key={g.label} className="mg-eco-gauge-row">
                  <span className="mg-eco-gauge-label">{g.label}</span>
                  <div className="mg-eco-gauge-track">
                    <div className={`mg-eco-gauge-fill is-${g.tone}`} style={{ width: `${g.pct}%` }} />
                  </div>
                  <span className="mg-eco-gauge-val">{g.pct}%</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Live local WASM status metrics strip (fallback when eco server offline) */}
        {!ecoLive && snap && (
          <div className="flypet-full-metrics" data-flypet-metrics>
            <div className="flypet-full-status-row">
              <span className="flypet-embed-status">{moodLabel}</span>
              <span className="flypet-genetics-meta">{activeCortexAction ?? stateLabel}</span>
              <span className="flypet-stage-badge" data-full-lang-stage>
                {stageBadge}
              </span>
            </div>
            {tempFeelLabel && (
              <div className="flypet-temp-feel-row" data-pet-temp-feel>
                <span>{tempFeelLabel}</span>
                {onToggleSnow && (
                  <button
                    type="button"
                    className={snowActive ? 'mg-btn is-small is-active' : 'mg-btn is-small'}
                    aria-pressed={snowActive}
                    data-snow-toggle
                    onClick={onToggleSnow}
                  >
                    {snowActive ? '❄️ 눈 그치기' : '❄️ 눈 내리기'}
                  </button>
                )}
              </div>
            )}
            <div className="flypet-metric-pills">
              <span>애착 {snap.valence >= 0 ? '+' : ''}{snap.valence.toFixed(2)}</span>
              <span>밥그릇 {Math.round(bowlAmount * 100)}%</span>
              <span>배고픔 {Math.round(hungerVal * 100)}%</span>
              <span className={bladderUrgent ? 'is-urgent' : undefined}>
                배변 {Math.round(bladderVal * 100)}%
              </span>
              <span>WTA {WTA_SLOT_LABELS[snap.wta_winner] ?? 'Owner'}</span>
              {activeCortexAction && <span data-cortex-action>자율 {activeCortexAction}</span>}
              {(peerActive || livePeerBondPct > 0) && <span data-cortex-bond>유대 {livePeerBondPct}%</span>}
              {cortexSummary && (
                <span data-cortex-broca>
                  해마 {cortexSummary.ca3_engrams} · 브로카 {cortexSummary.broca_synapses}
                </span>
              )}
            </div>
          </div>
        )}

        {/* Sub-tab navigation (Owner sees 2 clean tabs: 교감·대화 and 유전자·관리; guest stays on interact) */}
        {isOwner && (
          <div className="flypet-subtabs" role="tablist" aria-label="펫 기능">
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'interact'}
              className={subTab === 'interact' ? 'is-active' : undefined}
              data-pet-subtab="interact"
              onClick={() => setSubTab('interact')}
            >
              교감·대화
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'genetics'}
              className={subTab === 'genetics' ? 'is-active' : undefined}
              data-pet-subtab="genetics"
              data-genetics-toggle
              onClick={() => setSubTab('genetics')}
            >
              유전자·관리{phenotype && phenotype.generation > 1 ? ` G${phenotype.generation}` : ''}
            </button>
          </div>
        )}

        {/* TAB 1: 교감·대화 */}
        {(!isOwner || subTab === 'interact') && (
          <div className="flypet-subtab-body" data-subtab-panel="interact">
            <div className="flypet-embed-actions" role="group" aria-label="교감">
              {visibleActions.map((item) => (
                <button
                  key={item.code}
                  type="button"
                  className="mg-btn is-small"
                  disabled={disabled || ownerAbsent}
                  data-flypet-action={item.code}
                  onClick={() => handleAction(item.code)}
                >
                  {item.label}
                </button>
              ))}
            </div>

            <div className="flypet-embed-actions" role="group" aria-label="놀이 및 생활 행동">
              {isOwner && (
                <>
                  {onPlaceBowl && (
                    <button
                      type="button"
                      className={placingBowl ? 'mg-btn is-small is-active' : 'mg-btn is-small'}
                      aria-pressed={placingBowl}
                      disabled={disabled}
                      data-yard-place="bowl"
                      onClick={onPlaceBowl}
                    >
                      {placingBowl ? '밥그릇 위치 선택 중' : '밥그릇 놓기'}
                    </button>
                  )}
                  <button
                    type="button"
                    className="mg-btn is-small is-good"
                    disabled={disabled}
                    data-flypet-v2="fill-bowl"
                    onClick={handleFillBowl}
                  >
                    밥그릇 채우기
                  </button>
                  <button
                    type="button"
                    className="mg-btn is-small"
                    disabled={disabled || bowlAmount <= 0.01}
                    data-flypet-v2="empty-bowl"
                    onClick={handleEmptyBowl}
                  >
                    밥그릇 비우기
                  </button>
                  <button
                    type="button"
                    className={bladderUrgent ? 'mg-btn is-small is-good' : 'mg-btn is-small'}
                    disabled={disabled}
                    data-flypet-v2="relieve"
                    onClick={handleRelieve}
                  >
                    화장실 같이 가기
                  </button>
                  {onToggleWalkTogether && (
                    <button
                      type="button"
                      className={walkTogether ? 'mg-btn is-small is-active' : 'mg-btn is-small'}
                      aria-pressed={walkTogether}
                      disabled={disabled || ownerAbsent}
                      data-flypet-v2="walk-together"
                      onClick={onToggleWalkTogether}
                    >
                      {walkTogether ? '산책 마침' : '산책하기'}
                    </button>
                  )}
                </>
              )}
              <button
                type="button"
                className="mg-btn is-small"
                disabled={disabled || ownerAbsent}
                data-flypet-v2="kick-ball"
                onClick={handleKickBall}
              >
                공 굴리기
              </button>
              <button
                type="button"
                className="mg-btn is-small"
                disabled={disabled || ownerAbsent}
                data-flypet-v2="toy-throw"
                onClick={handleToyThrow}
              >
                장난감 던지기
              </button>
              <button
                type="button"
                className="mg-btn is-small"
                disabled={disabled || ownerAbsent}
                data-flypet-v2="toy-wiggle"
                onClick={handleToyWiggle}
              >
                장난감 흔들기
              </button>
              {isOwner && onTogglePeer && (
                <button
                  type="button"
                  className={peerActive ? 'mg-btn is-small is-active' : 'mg-btn is-small'}
                  aria-pressed={peerActive}
                  disabled={disabled}
                  data-interact-peer-toggle
                  onClick={onTogglePeer}
                >
                  {peerActive ? '친구 함께 중' : '친구 초대'}
                </button>
              )}
              {isOwner && (
                <>
                  <button
                    type="button"
                    className={ownerAbsent ? 'mg-btn is-small is-active' : 'mg-btn is-small'}
                    aria-pressed={ownerAbsent}
                    disabled={disabled}
                    data-flypet-extra="absent"
                    onClick={handleToggleAbsent}
                  >
                    {ownerAbsent ? '귀가 (재회)' : '외출'}
                  </button>
                  <button
                    type="button"
                    className={isSleeping ? 'mg-btn is-small is-active' : 'mg-btn is-small'}
                    disabled={disabled}
                    data-flypet-extra="sleep"
                    onClick={handleToggleSleep}
                  >
                    {isSleeping ? '깨우기' : '재우기'}
                  </button>
                </>
              )}
            </div>

            {isOwner && (
              <div className="flypet-embed-actions" role="group" aria-label="클리커 훈련">
                <button
                  type="button"
                  className="mg-btn is-small is-good"
                  disabled={disabled || ownerAbsent}
                  data-flypet-clicker="reward"
                  title="최근 2.5초 이내 창발 동작 조합을 PAM 도파민으로 강화"
                  onClick={handleClickerReward}
                >
                  딸깍! 칭찬
                </button>
                <button
                  type="button"
                  className="mg-btn is-small"
                  disabled={disabled || ownerAbsent}
                  data-flypet-clicker="correct"
                  title="최근 2.5초 이내 원치 않는 동작을 부드럽게 억제"
                  onClick={handleClickerCorrect}
                >
                  안돼
                </button>
              </div>
            )}

            {(clickerNotice || hasLiveCombo || hasHabits) && (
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
                    {clickerNotice.label}
                  </span>
                )}
                {hasLiveCombo && snap && (
                  <span className="flypet-habit-badge is-live" data-motor-combo>
                    창발: {formatMotorComboKo(snap.ch_locomotion ?? 0, snap.ch_posture ?? 0, snap.ch_head_vocal ?? 0)}
                  </span>
                )}
                {snap?.motor_habits?.map((h, idx) => (
                  <span
                    key={`${h.context_hash}-${h.locomotion}-${h.posture}-${h.head_vocal}-${idx}`}
                    className={h.consolidated ? 'flypet-habit-badge is-consolidated' : 'flypet-habit-badge'}
                    data-motor-habit
                  >
                    {formatMotorComboKo(h.locomotion, h.posture, h.head_vocal)}
                  </span>
                ))}
              </div>
            )}

            {/* Language brain header (shown only in local lab/non-eco mode) + quick phrase chips + chat form */}
            {!ecoLive && (
              <div className="flypet-lang-toolbar">
                <div className="flypet-seg" role="group" aria-label="언어 출력 모드">
                  <button
                    type="button"
                    className="mg-btn is-small is-active"
                    aria-pressed="true"
                    data-lang-mode="pure"
                  >
                    브로카 뇌
                  </button>
                </div>
                {isOwner && (
                  <button
                    type="button"
                    className={stage5Unlocked ? 'mg-btn is-small is-active' : 'mg-btn is-small'}
                    aria-pressed={stage5Unlocked}
                    data-stage5-toggle
                    disabled={disabled}
                    onClick={() => {
                      const next = !stage5Unlocked;
                      setStage5Unlocked(next);
                      ensureReadyAndRun(() => {
                        flyPetManager.unlockStage5(islandId, petId, next);
                      });
                    }}
                  >
                    {stage5Unlocked ? 'Lv.5 ON' : 'Lv.5 해금'}
                  </button>
                )}
              </div>
            )}

            <div className="flypet-quick-phrases" role="group" aria-label="빠른 말 걸기">
              {QUICK_PHRASES.map((phrase) => (
                <button
                  key={phrase}
                  type="button"
                  className="flypet-quick-chip"
                  disabled={disabled || translating}
                  data-quick-phrase={phrase}
                  onClick={() => sendUtterance(phrase)}
                >
                  {phrase}
                </button>
              ))}
            </div>

            <form className="flypet-chat-bar" onSubmit={handleChatSubmit}>
              <input
                type="text"
                className="flypet-chat-input"
                aria-label="펫에게 말 걸기"
                placeholder={
                  petName
                    ? `${petName}에게 말 걸기 (맘마, 내 이름은 ○○이야, 사과는 과일이야)`
                    : '펫에게 말 걸기 (맘마, 놀자, 사과는 과일이야)'
                }
                maxLength={240}
                disabled={disabled}
                value={chatInput}
                onKeyDown={(e) => e.stopPropagation()}
                onChange={(e) => setChatInput(e.target.value)}
              />
              <button
                type="submit"
                className="mg-btn is-small is-primary"
                disabled={disabled || translating || !chatInput.trim()}
                data-flypet-chat-send
              >
                말 걸기
              </button>
            </form>

            {liveBrocaUtterance && (
              <div className="flypet-speech-bubble" role="status" data-flypet-speech>
                <span>{liveBrocaUtterance}</span>
                {liveBrocaTag && <span className="flypet-speech-tag">{liveBrocaTag}</span>}
              </div>
            )}

            {(cortexMem.ownerName || cortexMem.facts.length > 0 || (snap?.vocab && snap.vocab.length > 0)) && (
              <div className="flypet-cortex-chips" data-cortex-memory>
                {cortexMem.ownerName && (
                  <span className="flypet-fact-tag">주인: {cortexMem.ownerName}</span>
                )}
                {cortexMem.facts.slice(-4).map((f) => (
                  <span key={`${f.subject}:${f.relation}`} className="flypet-fact-tag">
                    {f.subject === '좋아하는것' ? `선호: ${f.object}` : `${f.subject}=${f.object}`}
                  </span>
                ))}
                {snap?.vocab?.slice(0, 4).map((v) => (
                  <span key={`${v.hash}:${v.label}`} className="flypet-style-tag">
                    #{v.label}
                  </span>
                ))}
              </div>
            )}

            {ecoLive && ecoChatTurns.length > 0 && (
              <details className="flypet-chat-log-details" data-eco-chat-log>
                <summary>최근 대화 ({ecoChatTurns.length})</summary>
                <ul className="flypet-chat-log">
                  {ecoChatTurns.map((ev) => (
                    <li key={ev.seq} className={ev.kind === 'owner_chat' ? 'is-user' : 'is-pet'}>
                      <b>{ev.kind === 'owner_chat' ? (isOwner ? '나' : '방문자') : ev.speaker_name}</b>
                      <span>{ev.text}</span>
                    </li>
                  ))}
                </ul>
              </details>
            )}

            {!ecoLive && dialogueHistory.length > 0 && (
              <details className="flypet-chat-log-details">
                <summary>최근 대화 기록 ({dialogueHistory.length})</summary>
                <ul className="flypet-chat-log">
                  {dialogueHistory.slice(-6).map((turn, idx) => (
                    <li key={`${turn.role}-${idx}`} className={turn.role === 'user' ? 'is-user' : 'is-pet'}>
                      <b>{turn.role === 'user' ? (isOwner ? '나' : '방문자') : (petName || '펫')}</b>
                      <span>{turn.text}</span>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        )}

        {/* TAB 2: 유전자·관리 (Primarchs, 교배, 뇌 메모리 저장/초기화 — 배고픔/배변 수동 조절 & 뇌 X-Ray 제거) */}
        {isOwner && subTab === 'genetics' && (
          <div className="flypet-subtab-body" data-subtab-panel="genetics">
            {renderGeneticsBody()}

            <div className="flypet-storage-bar">
              <span className="flypet-genetics-meta">
                뇌 메모리 {savedBytes !== null ? `${(savedBytes / 1024).toFixed(2)} KB` : '대기 중'} · 기억 사실 {cortexMem.facts.length}개
              </span>
              <div className="flypet-embed-actions">
                <button
                  type="button"
                  className="mg-btn is-small"
                  disabled={disabled}
                  data-flypet-save
                  onClick={handleManualSave}
                >
                  저장
                </button>
                <button
                  type="button"
                  className="mg-btn is-small"
                  disabled={disabled}
                  data-flypet-reset
                  onClick={handleResetBrain}
                >
                  뇌 초기화
                </button>
              </div>
              {saveNotice && (
                <p className="flypet-genetics-meta" role="status">
                  {saveNotice}
                </p>
              )}
            </div>
          </div>
        )}
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // COMPACT & PLAIN MODES (Backwards-compatible with lab embeds & unit tests)
  // -------------------------------------------------------------------------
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
              {plain
                ? `유전자${phenotype && phenotype.generation > 1 ? ` ${phenotype.generation}세대` : ''}`
                : `유전자${phenotype ? ` Gen ${phenotype.generation}` : ''}`}
            </button>
            {!plain && (
              <button
                type="button"
                className={stage5Unlocked ? 'mg-btn is-small is-active' : 'mg-btn is-small'}
                aria-pressed={stage5Unlocked}
                data-stage5-toggle
                disabled={disabled}
                onClick={() => {
                  const next = !stage5Unlocked;
                  setStage5Unlocked(next);
                  ensureReadyAndRun(() => {
                    flyPetManager.unlockStage5(islandId, petId, next);
                  });
                }}
              >
                {stage5Unlocked ? 'Lv.5 ON' : 'Lv.5 해금'}
              </button>
            )}
            {!plain && (
              <button
                type="button"
                className="mg-btn is-small flypet-xray-toggle"
                aria-pressed={xrayOpen}
                onClick={() => setXrayOpen((open) => !open)}
              >
                뇌 활동 X-Ray
              </button>
            )}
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
          {!plain &&
            snap?.motor_habits?.map((h, idx) => (
              <span
                key={`${h.context_hash}-${h.locomotion}-${h.posture}-${h.head_vocal}-${idx}`}
                className={h.consolidated ? 'flypet-habit-badge is-consolidated' : 'flypet-habit-badge'}
                data-motor-habit
              >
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
          maxLength={240}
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
        {!plain && (
          <div className="flypet-seg" role="group" aria-label="언어 출력 모드">
            <button
              type="button"
              className="mg-btn is-small is-active"
              aria-pressed="true"
              data-lang-mode="pure"
            >
              브로카 뇌
            </button>
          </div>
        )}
      </form>

      {replyText && (
        <div className="flypet-speech-bubble" role="status" data-flypet-speech>
          <span>{replyText}</span>
          {!plain && <span className="flypet-speech-tag">브로카 v0.8.1</span>}
        </div>
      )}

      {isOwner && geneticsOpen && renderGeneticsBody()}

      {!plain && isOwner && xrayOpen && snap && <BrainOverlay snap={snap} info={info} phenotype={phenotype} inline />}
    </div>
  );
}
