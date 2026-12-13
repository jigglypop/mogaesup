import { useEffect, useMemo, useRef, useState } from 'react';

import { problemText } from '../../api/client';
import { petApi } from '../../api/endpoints';
import type { PetBreed } from '../../api/types';
import { BreedPicture, PET_NAME_MAX, petNameOk } from '../../pets/AdoptPet';
import { FlyPetConnectomeControls } from '../../pets/flypet/FlyPetConnectomeControls';
import {
  ACTION,
  flyPetManager,
  type ActionCode,
  type PrimarchId,
} from '../../pets/flypet/flypetClient';
import {
  MAX_ISLAND_COMPANIONS,
  getPetCatalog,
  registerCustomPetModel,
  type PetCatalogEntry,
} from '../../pets/flypet/petRoster';
import type { EcoConnectionStatus, EcoIslandState } from '../../pets/flypet/ecoWsClient';
import type { EcoIslandActions, SyncedIslandPet } from '../../pets/flypet/useEcoIsland';
import { careApi, growthStep, plantNames, plantStage, type HomeCare, type PlantSpecies, type useHomeCare } from '../care';
import {
  MAX_YARD_ITEMS,
  YARD_ITEM_CATALOG,
  yardItemMeta,
  type IslandYardLayout,
  type YardPlacementKind,
} from '../scene/yardPlayground';

export function CareCard({
  id,
  mode = 'all',
  username,
  ownerId,
  viewerId = null,
  care,
  mountedPets,
  activePetId = null,
  onSelectPet,
  onAddCompanion,
  onRemoveCompanion,
  onRenameCompanion,
  onSwapAppearance,
  onFocusPet,
  onCallPet,
  peerActive = false,
  peerPrimarch = 1,
  onTogglePeer,
  onPeerPrimarchChange,
  ecoState = null,
  ecoStatus = 'disconnected',
  ecoActions,
  yardLayout,
  yardPlacing = null,
  onStartYardPlace,
  onRemoveYardItem,
  onResetYard,
  walkTogether = false,
  onToggleWalkTogether,
  onAccompanyToilet,
  tempC = null,
  snowActive = false,
  onToggleSnow,
  canBringVisitorPet = false,
  bringVisitorPet = false,
  onToggleBringVisitorPet,
}: {
  id?: string;
  /** Which section(s) to render: dedicated `'pet'` tab, `'plant'` card in Home, or `'all'` combined. */
  mode?: 'all' | 'pet' | 'plant';
  username: string;
  ownerId: string | null;
  viewerId?: string | null;
  care: ReturnType<typeof useHomeCare>;
  /** Full island multi-pet roster (primary + any mounted companion pets + 24/7 eco dogs). */
  mountedPets?: readonly SyncedIslandPet[];
  /** Currently selected pet ID in the Left Pet Panel. */
  activePetId?: string | null;
  onSelectPet?: (petId: string) => void;
  onAddCompanion?: (entry: PetCatalogEntry, name: string, stage?: 0 | 1) => void;
  onRemoveCompanion?: (petId: string) => void;
  onRenameCompanion?: (petId: string, nextName: string) => void;
  onSwapAppearance?: (petId: string, isPrimary: boolean, entry: PetCatalogEntry) => void;
  onFocusPet?: () => void;
  /** Called whenever the user invokes `부르기` (`ACTION.CALL`) so the owner's avatar performs the call motion. */
  onCallPet?: () => void;
  peerActive?: boolean;
  peerPrimarch?: PrimarchId;
  onTogglePeer?: () => void;
  onPeerPrimarchChange?: (presetId: PrimarchId) => void;
  ecoState?: EcoIslandState | null;
  ecoStatus?: EcoConnectionStatus;
  ecoActions?: EcoIslandActions;
  yardLayout?: IslandYardLayout;
  yardPlacing?: YardPlacementKind | null;
  onStartYardPlace?: (kind: YardPlacementKind | null) => void;
  onRemoveYardItem?: (itemId: string) => void;
  onResetYard?: () => void;
  walkTogether?: boolean;
  onToggleWalkTogether?: () => void;
  onAccompanyToilet?: () => void;
  tempC?: number | null;
  snowActive?: boolean;
  onToggleSnow?: () => void;
  canBringVisitorPet?: boolean;
  bringVisitorPet?: boolean;
  onToggleBringVisitorPet?: () => void;
}) {
  const showPet = mode !== 'plant';
  const showPlant = mode !== 'pet';
  const state = care.value;
  const [breeds, setBreeds] = useState<PetBreed[]>([]);
  const [breedId, setBreedId] = useState('');
  const [name, setName] = useState('');
  const [manageOpen, setManageOpen] = useState(false);
  const [yardOpen, setYardOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [renameText, setRenameText] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerTab, setPickerTab] = useState<'dogs' | 'custom'>('dogs');
  const [catalogVersion, setCatalogVersion] = useState(0);
  const [pickedSlug, setPickedSlug] = useState<string>('bichon-frise');
  const [companionName, setCompanionName] = useState('');
  const [companionStage, setCompanionStage] = useState<0 | 1>(0);
  const [customName, setCustomName] = useState('');
  const [customUrl, setCustomUrl] = useState('');
  const [pickerError, setPickerError] = useState('');
  const [species, setSpecies] = useState<PlantSpecies>('sunflower');
  const [saveProblem, setProblem] = useState(''), [breedProblem, setBreedProblem] = useState('');
  const problem = saveProblem || care.problem;
  const [busy, setBusy] = useState(false), lock = useRef(false);
  const [reload, setReload] = useState(0);
  const refresh = () => { setProblem(''); setReload(value => value + 1); care.reload(); };
  const alive = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  const primaryPet = state?.pet ?? null;
  const rosterPets = useMemo<readonly SyncedIslandPet[]>(() => {
    if (mountedPets && mountedPets.length > 0) return mountedPets;
    if (primaryPet) return [{ ...primaryPet, isPrimary: true }];
    return [];
  }, [mountedPets, primaryPet]);

  const activePet: SyncedIslandPet | null =
    rosterPets.find((p) => p.id === activePetId) ?? rosterPets[0] ?? null;
  const companionCount = rosterPets.filter((p) => !p.isPrimary).length;
  const ecoLive = Boolean(ecoState && ecoStatus === 'connected');

  const catalog = useMemo(() => {
    void catalogVersion;
    return getPetCatalog();
  }, [catalogVersion]);

  const selectedEntry: PetCatalogEntry | null =
    catalog.find((c) => c.slug === pickedSlug) ?? catalog[0] ?? null;

  const needsBreeds = showPet && !!ownerId && !!state && !state.pet;
  useEffect(() => {
    if (!needsBreeds) return;
    const controller = new AbortController();
    void petApi.breeds(controller.signal).then(value => {
      if (!controller.signal.aborted) { setBreeds(value.breeds); setBreedProblem(''); }
    }, error => {
      if (!controller.signal.aborted) { setBreeds([]); setBreedProblem(problemText(error)); }
    });
    return () => controller.abort();
  }, [needsBreeds, reload]);

  async function change(work: () => Promise<HomeCare>) {
    if (lock.current || !ownerId) return;
    lock.current = true;
    setBusy(true); setProblem('');
    try {
      const updated = await work();
      care.replace(updated);
    } catch (error) {
      if (alive.current) setProblem(problemText(error));
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }

  const plant = state?.plant;
  useEffect(() => {
    setManageOpen(false);
    setRenaming(false);
    setRenameText(activePet?.name ?? '');
  }, [activePet?.id, activePet?.name]);

  // Dogs only on the island (filtered cleanly in case the server catalog includes other species).
  const offered = breeds.filter((entry) => (entry.species ?? 'dog') === 'dog');
  const breed = offered.find((item) => item.id === breedId) || offered[0];

  if (mode === 'plant' && state && !ownerId && !plant && !state.lastHarvest) return null;
  if (mode === 'all' && state && !ownerId && rosterPets.length === 0 && !plant && !state.lastHarvest) return null;

  const heading = mode === 'pet' ? (ownerId ? '내 펫' : '섬의 펫') : mode === 'plant' ? '식물' : '펫과 식물';

  const handleConnectomeAction = (code: ActionCode) => {
    if (code === ACTION.CALL) {
      onCallPet?.();
      return;
    }
    if (code === ACTION.PET && ownerId && primaryPet && activePet?.isPrimary && !primaryPet.pattedToday) {
      void change(() => careApi.change(ownerId, { action: 'pat', petId: primaryPet.id }));
    }
  };

  const handleConnectomeFillBowl = () => {
    if (ownerId && primaryPet && activePet?.isPrimary && !primaryPet.fedToday) {
      void change(() => careApi.change(ownerId, { action: 'feed', petId: primaryPet.id }));
    }
  };

  const handleAddMountedPet = () => {
    if (!selectedEntry || !onAddCompanion) return;
    try {
      setPickerError('');
      onAddCompanion(selectedEntry, companionName.trim() || selectedEntry.name, companionStage);
      setCompanionName('');
      setPickerOpen(false);
    } catch (err) {
      setPickerError(err instanceof Error ? err.message : '추가하지 못했어요.');
    }
  };

  const handleRegisterCustomGlb = () => {
    try {
      setPickerError('');
      const created = registerCustomPetModel({
        name: customName,
        species: 'dog',
        modelUrl: customUrl,
      });
      setCatalogVersion((v) => v + 1);
      setPickerTab('dogs');
      setPickedSlug(created.slug);
      setCustomName('');
      setCustomUrl('');
    } catch (err) {
      setPickerError(err instanceof Error ? err.message : '등록하지 못했어요.');
    }
  };

  return <section id={id} className="mg-saju-card mg-saju-care" aria-label={heading}>
    <div className="mg-care-head">
      <h2 className="mg-heading">
        {heading}
        {showPet && rosterPets.length > 1 && <> <small>{rosterPets.length}마리</small></>}
      </h2>
      <div className="mg-care-head-actions">
        {showPet && ownerId && (onAddCompanion || onSwapAppearance) && (
          <button
            type="button"
            className={pickerOpen ? 'mg-btn is-small is-active' : 'mg-btn is-small'}
            aria-expanded={pickerOpen}
            data-pet-mount-toggle
            onClick={() => {
              setPickerOpen((v) => !v);
              setYardOpen(false);
              setPickerError('');
            }}
          >
            + 펫 추가
          </button>
        )}
        {showPet && ownerId && onStartYardPlace && (
          <button
            type="button"
            className={yardOpen || yardPlacing ? 'mg-btn is-small is-active' : 'mg-btn is-small'}
            aria-expanded={yardOpen}
            data-yard-drawer-toggle
            onClick={() => {
              setYardOpen((v) => !v);
              setPickerOpen(false);
            }}
          >
            마당 소품
          </button>
        )}
        {showPet && !ownerId && canBringVisitorPet && onToggleBringVisitorPet && (
          <button
            type="button"
            className={bringVisitorPet ? 'mg-btn is-small is-active' : 'mg-btn is-small is-primary'}
            aria-pressed={bringVisitorPet}
            data-bring-visitor-pet
            onClick={onToggleBringVisitorPet}
          >
            {bringVisitorPet ? '🐾 내 펫 함께 중' : '🐾 내 펫 데려오기'}
          </button>
        )}
        {showPet && activePet && onFocusPet && (
          <button type="button" className="mg-btn is-small" data-focus-pet onClick={onFocusPet}>
            펫 보기
          </button>
        )}
      </div>
    </div>

    {/* Interactive 3D Yard Playground Drawer: Food Bowl, Pee Pad, 장독, 사과, 풀덤불, 공, 장난감, 박스, 방석 */}
    {showPet && ownerId && (yardOpen || yardPlacing) && onStartYardPlace && (
      <div className="mg-care-mount-drawer mg-yard-drawer" data-yard-drawer>
        <div className="mg-care-mount-head">
          <strong>밥그릇 · 마당 놀이 소품 배치</strong>
          <small>
            {yardLayout ? `${yardLayout.items.length}/${MAX_YARD_ITEMS}개 배치됨` : '바닥을 눌러 놓기'}
          </small>
        </div>

        <div className="mg-yard-place-grid" role="group" aria-label="마당 소품 선택">
          <button
            type="button"
            className={yardPlacing === 'bowl' ? 'mg-btn is-small is-active' : 'mg-btn is-small'}
            aria-pressed={yardPlacing === 'bowl'}
            data-yard-pick="bowl"
            onClick={() => onStartYardPlace(yardPlacing === 'bowl' ? null : 'bowl')}
          >
            🍽️ 밥그릇 놓기
          </button>
          <button
            type="button"
            className={yardPlacing === 'pad' ? 'mg-btn is-small is-active' : 'mg-btn is-small'}
            aria-pressed={yardPlacing === 'pad'}
            data-yard-pick="pad"
            onClick={() => onStartYardPlace(yardPlacing === 'pad' ? null : 'pad')}
          >
            🚽 패드 놓기
          </button>
          {YARD_ITEM_CATALOG.map((item) => {
            const full = (yardLayout?.items.length ?? 0) >= MAX_YARD_ITEMS;
            const active = yardPlacing === item.kind;
            return (
              <button
                key={item.kind}
                type="button"
                className={active ? 'mg-btn is-small is-active' : 'mg-btn is-small'}
                aria-pressed={active}
                disabled={full && !active}
                data-yard-pick={item.kind}
                onClick={() => onStartYardPlace(active ? null : item.kind)}
              >
                {item.emoji} {item.label}
              </button>
            );
          })}
        </div>

        {yardPlacing && (
          <div className="mg-yard-hint-row" role="status">
            <span>
              섬 바닥을 눌러{' '}
              <b>
                {yardPlacing === 'bowl'
                  ? '밥그릇'
                  : yardPlacing === 'pad'
                    ? '화장실 패드'
                    : yardItemMeta(yardPlacing).label}
              </b>
              을 놓아 주세요!
            </span>
            <button type="button" className="mg-btn is-small" onClick={() => onStartYardPlace(null)}>
              배치 완료
            </button>
          </div>
        )}

        {yardLayout && yardLayout.items.length > 0 && onRemoveYardItem && (
          <div className="mg-yard-placed-list" aria-label="놓여 있는 소품">
            {yardLayout.items.map((item) => {
              const meta = yardItemMeta(item.kind);
              return (
                <span key={item.id} className="mg-yard-chip">
                  <span>
                    {meta.emoji} {meta.label}
                  </span>
                  <button
                    type="button"
                    aria-label={`${meta.label} 치우기`}
                    onClick={() => onRemoveYardItem(item.id)}
                  >
                    ×
                  </button>
                </span>
              );
            })}
            {onResetYard && (
              <button type="button" className="mg-btn is-small" onClick={onResetYard}>
                기본 소품으로
              </button>
            )}
          </div>
        )}
      </div>
    )}

    {!state && !problem && !ecoState && <p role="status">돌봄 기록 불러오는 중…</p>}
    {problem && <p className="mg-error" role="alert">{problem} <button type="button" className="mg-btn is-small" disabled={busy} onClick={refresh}>다시 확인</button></p>}
    {mode === 'pet' && state && !ownerId && rosterPets.length === 0 && <p className="mg-muted">아직 이 섬에 펫이 없어요.</p>}

    {/* Multi-pet switcher strip */}
    {showPet && rosterPets.length > 1 && (
      <div className="mg-care-roster-strip" role="tablist" aria-label="탑재된 펫 목록" data-pet-roster>
        {rosterPets.map((entry) => (
          <button
            key={entry.id}
            type="button"
            role="tab"
            aria-selected={entry.id === activePet?.id}
            data-roster-pet={entry.id}
            className={entry.id === activePet?.id ? 'mg-care-breed-chip is-active' : 'mg-care-breed-chip'}
            onClick={() => onSelectPet?.(entry.id)}
          >
            <span className="mg-care-breed-thumb"><BreedPicture breed={entry} /></span>
            <span>
              {entry.name}
              {entry.ecoDog ? ` (${entry.ecoDog.stage_label})` : ''}
            </span>
          </button>
        ))}
      </div>
    )}

    {/* Extensible Multi-Dog Mounting & 19-Breed 3D Appearance Switcher */}
    {showPet && ownerId && pickerOpen && (
      <div className="mg-care-mount-drawer" data-pet-mount-drawer>
        <div className="mg-care-mount-head">
          <strong>새 강아지 추가 · 3D 외형 선택</strong>
          <small>총 {catalog.length}종 · 현재 {rosterPets.length}마리 (계속 추가 가능)</small>
        </div>

        <div className="flypet-seg" role="tablist" aria-label="강아지 도감 분류">
          <button
            type="button"
            role="tab"
            aria-selected={pickerTab === 'dogs'}
            data-mount-tab="dogs"
            className={pickerTab === 'dogs' ? 'mg-btn is-small is-active' : 'mg-btn is-small'}
            onClick={() => setPickerTab('dogs')}
          >
            강아지 ({catalog.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={pickerTab === 'custom'}
            data-mount-tab="custom"
            className={pickerTab === 'custom' ? 'mg-btn is-small is-active' : 'mg-btn is-small'}
            onClick={() => setPickerTab('custom')}
          >
            직접 추가
          </button>
        </div>

        {pickerTab === 'custom' ? (
          <div className="mg-care-custom-form" data-custom-pet-form>
            <input
              className="mg-field"
              aria-label="새 모델 이름"
              placeholder="예: 웰시코기 커스텀, 포메라니안"
              maxLength={20}
              value={customName}
              onKeyDown={(e) => e.stopPropagation()}
              onChange={(e) => setCustomName(e.target.value)}
            />
            <input
              className="mg-field"
              aria-label="GLB 모델 주소"
              placeholder="/gltf/pets/custom.glb 또는 https://...glb"
              value={customUrl}
              onKeyDown={(e) => e.stopPropagation()}
              onChange={(e) => setCustomUrl(e.target.value)}
            />
            <button
              type="button"
              className="mg-btn is-small is-primary"
              data-custom-pet-register
              onClick={handleRegisterCustomGlb}
            >
              도감에 등록
            </button>
          </div>
        ) : (
          <>
            <div className="mg-care-breed-grid" role="radiogroup" aria-label="3D 강아지 모델 도감">
              {catalog.map((entry) => (
                <button
                  key={entry.slug}
                  type="button"
                  role="radio"
                  aria-checked={selectedEntry?.slug === entry.slug}
                  data-catalog-slug={entry.slug}
                  className={selectedEntry?.slug === entry.slug ? 'mg-care-breed-chip is-active' : 'mg-care-breed-chip'}
                  onClick={() => setPickedSlug(entry.slug)}
                >
                  <span className="mg-care-breed-thumb">
                    {entry.thumbnailUrl ? (
                      <img src={entry.thumbnailUrl} alt="" loading="lazy" />
                    ) : (
                      <span>{entry.emoji}</span>
                    )}
                  </span>
                  <span>{entry.name}</span>
                </button>
              ))}
            </div>

            <div className="mg-care-actions">
              <input
                className="mg-field"
                aria-label="추가할 펫 이름"
                placeholder={selectedEntry ? `이름 (기본: ${selectedEntry.name})` : '이름'}
                maxLength={16}
                value={companionName}
                onKeyDown={(e) => e.stopPropagation()}
                onChange={(e) => setCompanionName(e.target.value)}
              />
              {ecoLive && (
                <select
                  className="mg-field"
                  aria-label="성장 단계"
                  value={companionStage}
                  onChange={(e) => setCompanionStage(Number(e.target.value) === 1 ? 1 : 0)}
                >
                  <option value={0}>유년기 (η 1.8×)</option>
                  <option value={1}>성체기</option>
                </select>
              )}
              {onAddCompanion && (
                <button
                  type="button"
                  className="mg-btn is-small is-primary"
                  data-mount-add-btn
                  disabled={!selectedEntry || (!ecoLive && companionCount >= MAX_ISLAND_COMPANIONS)}
                  onClick={handleAddMountedPet}
                >
                  섬에 추가 ({rosterPets.length}마리)
                </button>
              )}
              {activePet && onSwapAppearance && selectedEntry && (
                <button
                  type="button"
                  className="mg-btn is-small"
                  data-mount-swap-btn
                  onClick={() => {
                    onSwapAppearance(activePet.id, activePet.isPrimary, selectedEntry);
                    setPickerOpen(false);
                  }}
                >
                  현재 펫 외형 변경
                </button>
              )}
            </div>
          </>
        )}

        {pickerError && (
          <p className="mg-error" role="alert">
            {pickerError}
          </p>
        )}
      </div>
    )}

    {showPet && activePet && <div className="mg-care-item">
      <div className="mg-care-summary">
        <span className="mg-care-picture"><BreedPicture key={`${activePet.id}:${activePet.modelUrl}`} breed={activePet} /></span>
        <div className="mg-care-who">
          {renaming && ownerId ? (
            <form
              className="mg-care-rename"
              onSubmit={(event) => {
                event.preventDefault();
                const nextName = renameText.trim();
                if (!petNameOk(nextName) || nextName === activePet.name) {
                  setRenaming(false);
                  return;
                }
                if (activePet.isPrimary) {
                  void change(async () => {
                    await petApi.update({ name: nextName, expectedOwnerId: ownerId, petId: activePet.id });
                    return careApi.read(username);
                  }).then(() => {
                    if (alive.current) {
                      setRenaming(false);
                      setManageOpen(false);
                    }
                  });
                } else {
                  onRenameCompanion?.(activePet.id, nextName);
                  setRenaming(false);
                  setManageOpen(false);
                }
              }}
            >
              <input
                className="mg-field"
                aria-label="새 이름"
                maxLength={PET_NAME_MAX * 2}
                disabled={busy}
                value={renameText}
                onKeyDown={(e) => e.stopPropagation()}
                onChange={(e) => setRenameText(e.target.value)}
              />
              <button type="submit" className="mg-btn is-small" disabled={busy || !petNameOk(renameText)}>저장</button>
              <button type="button" className="mg-btn is-small" disabled={busy} onClick={() => setRenaming(false)}>취소</button>
            </form>
          ) : (
            <div className="mg-care-title-row">
              <h3>{activePet.name} <small>{activePet.breed}</small></h3>
              {ownerId && (
                <button
                  type="button"
                  className={manageOpen ? 'mg-btn is-small is-active' : 'mg-btn is-small'}
                  aria-expanded={manageOpen}
                  data-pet-manage
                  disabled={busy}
                  onClick={() => setManageOpen((v) => !v)}
                >
                  관리
                </button>
              )}
            </div>
          )}
          <p>
            {activePet.ecoDog
              ? `${activePet.ecoDog.stage_label} · ${activePet.ecoDog.emotion_label} · ${activePet.ecoDog.action_label}`
              : activePet.isPrimary
                ? `돌본 날 ${activePet.careDays}일 · ${activePet.careDays >= 7 ? '단짝' : activePet.careDays >= 3 ? '친해지는 중' : '알아가는 중'}`
                : '섬에서 함께 지내는 친구 강아지'}
          </p>
          {activePet.isPrimary && !activePet.ecoDog && (
            <p>{activePet.fedToday ? '오늘 먹이 먹음' : '오늘 먹이 기다리는 중'} · {activePet.pattedToday ? '오늘 쓰다듬음' : '오늘 쓰다듬기 전'}</p>
          )}
        </div>
      </div>

      {/* NOTE: "떠나보내기" intentionally omitted per user directive */}
      {manageOpen && !renaming && ownerId && (
        <div className="mg-care-actions mg-care-manage" data-pet-manage-panel>
          <button
            type="button"
            className="mg-btn is-small"
            data-pet-rename
            disabled={busy}
            onClick={() => {
              setRenameText(activePet.name);
              setRenaming(true);
            }}
          >
            이름 변경
          </button>
          <button
            type="button"
            className="mg-btn is-small"
            data-pet-appearance-open
            disabled={busy}
            onClick={() => {
              setPickerTab('dogs');
              setPickerOpen(true);
              setManageOpen(false);
            }}
          >
            3D 외형 변경
          </button>
          {!activePet.isPrimary && onRemoveCompanion && (
            <button
              type="button"
              className="mg-btn is-small"
              data-companion-remove
              disabled={busy}
              onClick={() => {
                onRemoveCompanion(activePet.id);
                setManageOpen(false);
              }}
            >
              동반 펫 빼기
            </button>
          )}
        </div>
      )}

      {ownerId && activePet.isPrimary && <div className="mg-care-actions">
        <button
          type="button"
          className="mg-btn is-small"
          disabled={busy || activePet.fedToday}
          onClick={() => {
            flyPetManager.fillFoodBowlPreservingCoords(username, activePet.id, 1.0, {
              stimulateAppetite: true,
            });
            void change(() => careApi.change(ownerId, { action: 'feed', petId: activePet.id }));
          }}
        >먹이 주기</button>
      </div>}

      <FlyPetConnectomeControls
        islandId={username}
        petId={activePet.id}
        breed={activePet.breed}
        species="dog"
        petName={activePet.name}
        userId={viewerId ?? ownerId}
        isOwner={!!ownerId}
        defaultLangMode="pure"
        fullPanel
        onAction={handleConnectomeAction}
        onFillBowl={handleConnectomeFillBowl}
        peerActive={peerActive}
        peerPrimarch={peerPrimarch}
        onTogglePeer={ownerId ? onTogglePeer : undefined}
        onPeerPrimarchChange={ownerId ? onPeerPrimarchChange : undefined}
        ecoState={ecoState}
        ecoDog={activePet.ecoDog ?? null}
        ecoStatus={ecoStatus}
        ecoActions={ecoActions}
        walkTogether={walkTogether}
        onToggleWalkTogether={ownerId ? onToggleWalkTogether : undefined}
        onAccompanyToilet={ownerId ? onAccompanyToilet : undefined}
        onPlaceBowl={ownerId && onStartYardPlace ? () => onStartYardPlace(yardPlacing === 'bowl' ? null : 'bowl') : undefined}
        placingBowl={yardPlacing === 'bowl'}
        tempC={tempC}
        snowActive={snowActive}
        onToggleSnow={onToggleSnow}
      />
    </div>}

    {needsBreeds && ownerId && <form className="mg-care-item" onSubmit={event => {
      event.preventDefault();
      if (breed && petNameOk(name)) void change(async () => {
        await petApi.adopt({ breedId: breed.id, name: name.trim(), home: { x: 0, z: 0 }, expectedOwnerId: ownerId });
        return careApi.read(username);
      });
    }}>
      <h3>펫 입양</h3>
      {breedProblem && <p className="mg-error" role="alert">{breedProblem} <button type="button" className="mg-btn is-small" onClick={refresh}>품종 다시 확인</button></p>}
      {offered.length > 1 && (
        <div className="mg-care-breed-grid" role="radiogroup" aria-label="품종 목록">
          {offered.map(item => (
            <button
              key={item.id}
              type="button"
              role="radio"
              aria-checked={item.id === breed?.id}
              className={item.id === breed?.id ? 'mg-care-breed-chip is-active' : 'mg-care-breed-chip'}
              disabled={busy}
              onClick={() => setBreedId(item.id)}
            >
              <span className="mg-care-breed-thumb"><BreedPicture breed={item} /></span>
              <span>{item.label}</span>
            </button>
          ))}
        </div>
      )}
      {breed && offered.length <= 1 && <div className="mg-care-summary">
        <span className="mg-care-picture"><BreedPicture key={breed.id} breed={breed} /></span>
      </div>}
      <div className="mg-care-actions">
        <select className="mg-field" aria-label="품종" disabled={busy || !breed} value={breed?.id || ''} onChange={event => setBreedId(event.target.value)}>
          {offered.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select>
        <input className="mg-field" aria-label="이름" placeholder="이름" maxLength={PET_NAME_MAX * 2} disabled={busy} value={name} onKeyDown={(e) => e.stopPropagation()} onChange={event => setName(event.target.value)} />
        <button className="mg-btn is-small is-primary" disabled={busy || !breed || !petNameOk(name)}>입양하기</button>
      </div>
    </form>}
    {showPlant && plant && <div className="mg-care-item">
      <h3>{plantNames[plant.species]} <small>{plantStage(plant)}</small></h3>
      <p>물 준 날 {plant.wateredDays}일 · {growthStep(plant.wateredDays) === 4 ? '수확할 때예요' : plant.wateredToday ? '오늘 물 줌' : '오늘 물 주기 전'}</p>
      {ownerId && <div className="mg-care-actions">{growthStep(plant.wateredDays) === 4
        ? <button type="button" className="mg-btn is-small" disabled={busy} onClick={() => void change(() => careApi.change(ownerId, { action: 'harvest', plantId: plant.id }))}>수확하기</button>
        : <button type="button" className="mg-btn is-small" disabled={busy || plant.wateredToday} onClick={() => void change(() => careApi.change(ownerId, { action: 'water', plantId: plant.id }))}>물 주기</button>}</div>}
    </div>}
    {showPlant && state?.lastHarvest && <p>{state.lastHarvest.today ? '오늘' : state.lastHarvest.date} 수확 · {state.lastHarvest.species === 'sunflower' ? '해바라기 씨' : '방울토마토'}</p>}
    {showPlant && state && ownerId && !plant && <div className="mg-care-item">
      <h3>식물 심기</h3>
      <div className="mg-care-actions"><select aria-label="씨앗 종류" className="mg-field" value={species} disabled={busy} onChange={event => setSpecies(event.target.value as PlantSpecies)}>
        <option value="sunflower">해바라기</option><option value="tomato">방울토마토</option>
      </select>
      <button type="button" className="mg-btn is-small" disabled={busy} onClick={() => void change(() => careApi.change(ownerId, { action: 'plant', species }))}>씨앗 심기</button></div>
    </div>}
  </section>;
}
