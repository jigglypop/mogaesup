// How a pet feels, in a few plain words: what the island shows of the engine's state in place of its circuits.
import type { FlyPetSnapshot } from './flypetClient';
import type { SpeciesId } from './speciesRegistry';

/** The part of a snapshot a mood is read from. */
export type MoodSignals = Pick<FlyPetSnapshot, 'is_sleeping' | 'sez_active' | 'hunger' | 'valence' | 'lc10a' | 'holding_toy'> &
  Partial<Pick<FlyPetSnapshot, 'wake_stretch_remaining' | 'is_darting' | 'gaze_alert_target' | 'ppl1' | 'overstim' | 'affection_behavior' | 'behavior_state'>>;

/** The pet's mood: the first of these that holds, what it is doing before how it feels. */
export function petMood(snap: MoodSignals, species: SpeciesId = 'dog'): string {
  if (snap.is_sleeping) return '자는 중';
  if ((snap.wake_stretch_remaining ?? 0) > 0) return '막 일어났어요';
  if (snap.is_darting) return '깜짝 놀랐어요';
  if (snap.sez_active) return '맛있게 먹는 중';
  if (snap.gaze_alert_target && snap.gaze_alert_target !== 'none') return species === 'dog' ? '산책 가고 싶어요' : '화장실에 가고 싶어요';
  if (snap.holding_toy) return '장난감을 물었어요';
  if (snap.lc10a > 0.6) return '신나게 노는 중';
  if ((snap.ppl1 ?? 0) > 0.16 || snap.valence < -0.15) return '경계하고 있어요';
  if ((snap.overstim ?? 0) > 0.35) return '혼자 있고 싶어요';
  if (snap.behavior_state === 'door_wait') return '주인을 기다려요';
  if (snap.hunger > 0.65) return '배고파요';
  if (snap.affection_behavior && snap.affection_behavior !== 'none') return '애교 부리는 중';
  if (snap.behavior_state === 'vocal_need') return species === 'bird' ? '지저귀는 중' : '관심 받고 싶어요';
  if (snap.valence > 0.5) return '기분 좋아요';
  return '편안해요';
}
