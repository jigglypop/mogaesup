import { useCallback, useEffect, useRef, useState } from 'react';

import { api, problemText } from '../api/client';
import type { PetSpecies } from '../api/types';

export type PlantSpecies = 'sunflower' | 'tomato';
export type HomeCare = {
  nextDayAt: string;
  pet: { id: string; name: string; breed: string; species?: PetSpecies; modelUrl: string; thumbnailUrl: string | null; emoji: string; fedToday: boolean; pattedToday: boolean; careDays: number } | null;
  plant: { id: string; species: PlantSpecies; wateredDays: number; wateredToday: boolean } | null;
  lastHarvest: { species: PlantSpecies; date: string; today: boolean } | null;
};
export type CareAction = { action: 'feed' | 'pat'; petId: string } | { action: 'plant'; species: PlantSpecies } | { action: 'water' | 'harvest'; plantId: string };

export const careApi = {
  read: (username: string, signal?: AbortSignal) => api<HomeCare>(`/homes/${encodeURIComponent(username)}/saju/care`, { signal }),
  change: (expectedOwnerId: string, action: CareAction) => api<HomeCare>('/homes/me/saju/care', {
    method: 'POST', body: { expectedOwnerId, ...action },
  }),
};

export const plantNames: Record<PlantSpecies, string> = { sunflower: '해바라기', tomato: '방울토마토' };
export const growthStep = (days: number) => days >= 7 ? 4 : days >= 4 ? 3 : days >= 2 ? 2 : days >= 1 ? 1 : 0;
export function plantStage(plant: Pick<NonNullable<HomeCare['plant']>, 'species' | 'wateredDays'>) {
  return ['씨앗', '새싹', '본잎', '꽃봉오리', plant.species === 'sunflower' ? '활짝 핀 해바라기' : '익은 열매'][growthStep(plant.wateredDays)]!;
}

/** Both the yard and its control panel use the same snapshot, scoped to the home and visiting account. */
export function useHomeCare(username: string | null, viewerId: string | null) {
  const key = JSON.stringify([username, viewerId]);
  const [snapshot, setSnapshot] = useState<{ key: string; value: HomeCare | null; problem: string }>();
  const [attempt, setAttempt] = useState(0);
  const revision = useRef(0);
  const active = useRef<string | null>(key);
  useEffect(() => {
    active.current = key;
    return () => { active.current = null; };
  }, [key]);
  const reload = useCallback(() => setAttempt(value => value + 1), []);
  const replace = useCallback((value: HomeCare) => {
    if (active.current !== key) return;
    revision.current++;
    setSnapshot({ key, value, problem: '' });
  }, [key]);
  useEffect(() => {
    if (!username) return;
    const controller = new AbortController(), started = ++revision.current;
    void careApi.read(username, controller.signal).then(value => {
      if (!controller.signal.aborted && started === revision.current) setSnapshot({ key, value, problem: '' });
    }, error => {
      if (!controller.signal.aborted && started === revision.current) setSnapshot({ key, value: null, problem: problemText(error) });
    });
    return () => controller.abort();
  }, [username, key, attempt]);
  const value = snapshot?.key === key ? snapshot.value : null;
  useEffect(() => {
    if (!username) return;
    const wake = () => { if (!document.hidden) reload(); };
    const timer = value && setTimeout(wake, Math.max(1_000, Date.parse(value.nextDayAt) - Date.now() + 100));
    document.addEventListener('visibilitychange', wake);
    return () => { document.removeEventListener('visibilitychange', wake); if (timer) clearTimeout(timer); };
  }, [username, value, reload]);
  return { value, problem: snapshot?.key === key ? snapshot.problem : '', reload, replace };
}
