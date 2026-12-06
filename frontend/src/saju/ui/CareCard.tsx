import { useEffect, useRef, useState } from 'react';

import { problemText } from '../../api/client';
import { petApi } from '../../api/endpoints';
import type { PetBreed } from '../../api/types';
import { BreedPicture, PET_NAME_MAX, petNameOk } from '../../pets/AdoptPet';
import { FlyPetConnectomeControls } from '../../pets/flypet/FlyPetConnectomeControls';
import { ACTION, flyPetManager, hashUserId } from '../../pets/flypet/flypetClient';
import { careApi, growthStep, plantNames, plantStage, type HomeCare, type PlantSpecies, type useHomeCare } from '../care';

const BOWL_FLY_TARGET: readonly [number, number] = [0.85 / 0.72, 0.34 / 0.72];

export function CareCard({
  username,
  ownerId,
  viewerId = null,
  care,
}: {
  username: string;
  ownerId: string | null;
  viewerId?: string | null;
  care: ReturnType<typeof useHomeCare>;
}) {
  const state = care.value;
  const [breeds, setBreeds] = useState<PetBreed[]>([]);
  const [breedId, setBreedId] = useState('');
  const [name, setName] = useState('');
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
  const breed = breeds.find(item => item.id === breedId) || breeds[0];
  if (state && !ownerId && !pet && !plant && !state.lastHarvest) return null;
  return <section className="mg-saju-card mg-saju-care" aria-label="강아지와 식물">
    <h2 className="mg-heading">강아지와 식물</h2>
    {!state && !problem && <p role="status">돌봄 기록 불러오는 중…</p>}
    {problem && <p className="mg-error" role="alert">{problem} <button type="button" className="mg-btn is-small" disabled={busy} onClick={refresh}>다시 확인</button></p>}
    {pet && <div className="mg-care-item">
      <div className="mg-care-summary">
        <span className="mg-care-picture"><BreedPicture key={pet.id} breed={pet} /></span>
        <div><h3>{pet.name} <small>{pet.breed}</small></h3><p>돌본 날 {pet.careDays}일 · {pet.careDays >= 7 ? '단짝' : pet.careDays >= 3 ? '친해지는 중' : '알아가는 중'}</p>
          <p>{pet.fedToday ? '오늘 먹이 먹음' : '오늘 먹이 기다리는 중'} · {pet.pattedToday ? '오늘 쓰다듬음' : '오늘 쓰다듬기 전'}</p></div>
      </div>
      {ownerId && <div className="mg-care-actions">
        <button
          type="button"
          className="mg-btn is-small"
          disabled={busy || pet.fedToday}
          onClick={() => {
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
        userId={viewerId ?? ownerId}
        treatTarget={BOWL_FLY_TARGET}
      />
    </div>}
    {needsBreeds && ownerId && <form className="mg-care-item" onSubmit={event => {
      event.preventDefault();
      if (breed && petNameOk(name)) void change(async () => {
        await petApi.adopt({ breedId: breed.id, name: name.trim(), home: { x: 0, z: 0 }, expectedOwnerId: ownerId });
        return careApi.read(username);
      });
    }}>
      <h3>강아지 입양</h3>
      {breedProblem && <p className="mg-error" role="alert">{breedProblem} <button type="button" className="mg-btn is-small" onClick={refresh}>품종 다시 확인</button></p>}
      <div className="mg-care-actions">
        <select className="mg-field" aria-label="강아지 품종" disabled={busy || !breed} value={breed?.id || ''} onChange={event => setBreedId(event.target.value)}>
          {breeds.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select>
        <input className="mg-field" aria-label="강아지 이름" placeholder="강아지 이름" maxLength={PET_NAME_MAX * 2} disabled={busy} value={name} onChange={event => setName(event.target.value)} />
        <button className="mg-btn is-small" disabled={busy || !breed || !petNameOk(name)}>입양하기</button>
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
