import type { RefObject } from 'react';
import { Icon } from '../../ui/icons';
import type { useBeachTrip } from '../scene/BeachBoat';
import type { StageHandle } from '../scene/Stage';

export function BeachControls({ ready, stage, trip }: {
  ready: boolean;
  stage: RefObject<StageHandle | null>;
  trip: ReturnType<typeof useBeachTrip>;
}) {
  const visit = () => stage.current?.focusItem({ x: trip.landing[0], z: trip.landing[2] });
  const board = () => {
    if (trip.ride) {
      trip.returnToBeach();
      visit();
    } else {
      trip.board();
      stage.current?.followSubject();
    }
  };
  return (
    <div className="mg-row" role="group" aria-label="서퍼비치">
      <button className="mg-btn is-small" type="button" disabled={!ready || !!trip.ride} onClick={visit}><Icon name="wave" /> 서퍼비치</button>
      <button className="mg-btn is-small" type="button" disabled={!ready} onClick={board}>{trip.ride ? '해변으로 돌아오기' : '배 타기'}</button>
    </div>
  );
}
