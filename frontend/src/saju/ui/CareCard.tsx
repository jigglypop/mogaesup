import { useEffect, useRef, useState } from 'react';

import { problemText } from '../../api/client';
import { petApi } from '../../api/endpoints';
import type { PetBreed, PetSpecies } from '../../api/types';
import { BreedPicture, PET_NAME_MAX, petNameOk } from '../../pets/AdoptPet';
import { FlyPetConnectomeControls } from '../../pets/flypet/FlyPetConnectomeControls';
import { ACTION, flyPetManager, hashUserId, type PrimarchId } from '../../pets/flypet/flypetClient';
import { careApi, growthStep, plantNames, plantStage, type HomeCare, type PlantSpecies, type useHomeCare } from '../care';

const BOWL_FLY_TARGET: readonly [number, number] = [0.85 / 0.72, 0.34 / 0.72];
/** The animals a pet may be, in the order they are offered. */
const SPECIES: readonly { id: PetSpecies; label: string }[] = [
  { id: 'dog', label: '강아지' },
  { id: 'cat', label: '고양이' },
  { id: 'bird', label: '새' },
];

export function CareCard({
  id,
  username,
  ownerId,
  viewerId = null,
  care,
  onFocusPet,
  peerActive = false,
  peerPrimarch = 1,
  onTogglePeer,
  onPeerPrimarchChange,
}: {
  id?: string;
  username: string;
  ownerId: string | null;
  viewerId?: string | null;
  care: ReturnType<typeof useHomeCare>;
  onFocusPet?: () => void;
  peerActive?: boolean;
  peerPrimarch?: PrimarchId;
  onTogglePeer?: () => void;
  onPeerPrimarchChange?: (presetId: PrimarchId) => void;
}) {
  const state = care.value;
  const [breeds, setBreeds] = useState<PetBreed[]>([]);
  const [kind, setKind] = useState<PetSpecies>('dog');
  const [breedId, setBreedId] = useState('');
  const [name, setName] = useState('');
  const [renaming, setRenaming] = useState(false);
  const [renameText, setRenameText] = useState('');
  const [confirmRelease, setConfirmRelease] = useState(false);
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
  const needsBreeds = !!ownerId && !!state && !state.pet;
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

  const pet = state?.pet, plant = state?.plant;
  useEffect(() => {
    setRenaming(false);
    setConfirmRelease(false);
    setRenameText(pet?.name ?? '');
  }, [pet?.id, pet?.name]);

  // The breeds of the animal chosen; an animal with no breed on offer is not offered.
  const kinds = SPECIES.filter(item => breeds.some(entry => (entry.species ?? 'dog') === item.id));
  const activeKind = kinds.length > 0 && !kinds.some(item => item.id === kind) ? kinds[0]!.id : kind;
  const offered = breeds.filter(item => (item.species ?? 'dog') === activeKind);
  const breed = offered.find(item => item.id === breedId) || offered[0];
  if (state && !ownerId && !pet && !plant && !state.lastHarvest) return null;
  return <section id={id} className="mg-saju-card mg-saju-care" aria-label="펫과 식물">
    <div className="mg-care-head">
      <h2 className="mg-heading">펫과 식물</h2>
      {pet && onFocusPet && (
        <button type="button" className="mg-btn is-small" data-focus-pet onClick={onFocusPet}>
          마당에서 보기
        </button>
      )}
    </div>
    {!state && !problem && <p role="status">돌봄 기록 불러오는 중…</p>}
    {problem && <p className="mg-error" role="alert">{problem} <button type="button" className="mg-btn is-small" disabled={busy} onClick={refresh}>다시 확인</button></p>}
    {pet && <div className="mg-care-item">
      <div className="mg-care-summary">
        <span className="mg-care-picture"><BreedPicture key={pet.id} breed={pet} /></span>
        <div className="mg-care-who">
          {renaming && ownerId ? (
            <form
              className="mg-care-rename"
              onSubmit={(event) => {
                event.preventDefault();
                const nextName = renameText.trim();
                if (!petNameOk(nextName) || nextName === pet.name) {
                  setRenaming(false);
                  return;
                }
                void change(async () => {
                  await petApi.update({ name: nextName, expectedOwnerId: ownerId, petId: pet.id });
                  return careApi.read(username);
                }).then(() => {
                  if (alive.current) setRenaming(false);
                });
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
              <h3>{pet.name} <small>{pet.breed}</small></h3>
              {ownerId && (
                <div className="mg-care-manage">
                  <button
                    type="button"
                    className="mg-btn is-small"
                    data-pet-rename
                    disabled={busy}
                    onClick={() => {
                      setRenameText(pet.name);
                      setConfirmRelease(false);
                      setRenaming(true);
                    }}
                  >
                    이름 변경
                  </button>
                  <button
                    type="button"
                    className="mg-btn is-small"
                    data-pet-release
                    disabled={busy}
                    onClick={() => {
                      setRenaming(false);
                      setConfirmRelease((v) => !v);
                    }}
                  >
                    떠나보내기
                  </button>
                </div>
              )}
            </div>
          )}
          <p>돌본 날 {pet.careDays}일 · {pet.careDays >= 7 ? '단짝' : pet.careDays >= 3 ? '친해지는 중' : '알아가는 중'}</p>
          <p>{pet.fedToday ? '오늘 먹이 먹음' : '오늘 먹이 기다리는 중'} · {pet.pattedToday ? '오늘 쓰다듬음' : '오늘 쓰다듬기 전'}</p>
        </div>
      </div>

      {confirmRelease && ownerId && (
        <div className="mg-care-confirm" role="alertdialog" aria-label="떠나보내기 확인" data-pet-release-confirm>
          <span>{pet.name}을(를) 떠나보내고 새 펫을 입양할까요?</span>
          <div className="mg-care-actions">
            <button type="button" className="mg-btn is-small" disabled={busy} onClick={() => setConfirmRelease(false)}>
              취소
            </button>
            <button
              type="button"
              className="mg-btn is-small is-danger"
              data-pet-release-submit
              disabled={busy}
              onClick={() => {
                void change(async () => {
                  await petApi.release({ expectedOwnerId: ownerId, petId: pet.id });
                  flyPetManager.resetPet(username, pet.id);
                  return careApi.read(username);
                });
              }}
            >
              떠나보내기 확인
            </button>
          </div>
        </div>
      )}

      {ownerId && <div className="mg-care-actions">
        <button
          type="button"
          className="mg-btn is-small"
          disabled={busy || pet.fedToday}
          onClick={() => {
            flyPetManager.fillFoodBowl(username, pet.id, BOWL_FLY_TARGET[0], BOWL_FLY_TARGET[1], 1.0);
            flyPetManager.triggerAction(username, pet.id, ACTION.TREAT, {
              targetX: BOWL_FLY_TARGET[0],
              targetY: BOWL_FLY_TARGET[1],
              userIdHash: hashUserId(viewerId ?? ownerId),
            });
            void change(() => careApi.change(ownerId, { action: 'feed', petId: pet.id }));
          }}
        >먹이 주기</button>
        <button
          type="button"
          className="mg-btn is-small"
          disabled={busy || pet.pattedToday}
          onClick={() => {
            flyPetManager.triggerAction(username, pet.id, ACTION.PET, {
              userIdHash: hashUserId(viewerId ?? ownerId),
            });
            void change(() => careApi.change(ownerId, { action: 'pat', petId: pet.id }));
          }}
        >쓰다듬기</button>
      </div>}
      <FlyPetConnectomeControls
        islandId={username}
        petId={pet.id}
        breed={pet.breed}
        species={pet.species ?? null}
        petName={pet.name}
        userId={viewerId ?? ownerId}
        isOwner={!!ownerId}
        defaultLangMode="broca"
        plain
        treatTarget={BOWL_FLY_TARGET}
        peerActive={peerActive}
        peerPrimarch={peerPrimarch}
        onTogglePeer={ownerId ? onTogglePeer : undefined}
        onPeerPrimarchChange={ownerId ? onPeerPrimarchChange : undefined}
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
      {kinds.length > 1 && <div className="mg-tabs" role="radiogroup" aria-label="동물">
        {kinds.map(item => <button key={item.id} type="button" role="radio" aria-checked={item.id === activeKind} disabled={busy} onClick={() => { setKind(item.id); setBreedId(''); }}>{item.label}</button>)}
      </div>}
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
    {plant && <div className="mg-care-item">
      <h3>{plantNames[plant.species]} <small>{plantStage(plant)}</small></h3>
      <p>물 준 날 {plant.wateredDays}일 · {growthStep(plant.wateredDays) === 4 ? '수확할 때예요' : plant.wateredToday ? '오늘 물 줌' : '오늘 물 주기 전'}</p>
      {ownerId && <div className="mg-care-actions">{growthStep(plant.wateredDays) === 4
        ? <button type="button" className="mg-btn is-small" disabled={busy} onClick={() => void change(() => careApi.change(ownerId, { action: 'harvest', plantId: plant.id }))}>수확하기</button>
        : <button type="button" className="mg-btn is-small" disabled={busy || plant.wateredToday} onClick={() => void change(() => careApi.change(ownerId, { action: 'water', plantId: plant.id }))}>물 주기</button>}</div>}
    </div>}
    {state?.lastHarvest && <p>{state.lastHarvest.today ? '오늘' : state.lastHarvest.date} 수확 · {state.lastHarvest.species === 'sunflower' ? '해바라기 씨' : '방울토마토'}</p>}
    {state && ownerId && !plant && <div className="mg-care-item">
      <h3>식물 심기</h3>
      <div className="mg-care-actions"><select aria-label="씨앗 종류" className="mg-field" value={species} disabled={busy} onChange={event => setSpecies(event.target.value as PlantSpecies)}>
        <option value="sunflower">해바라기</option><option value="tomato">방울토마토</option>
      </select>
      <button type="button" className="mg-btn is-small" disabled={busy} onClick={() => void change(() => careApi.change(ownerId, { action: 'plant', species }))}>씨앗 심기</button></div>
    </div>}
  </section>;
}
