import { it, expect } from 'vitest';
import { readDrive, support, walkBasis, walkStep } from '../scene/seaWalker';
import { walkerTerrain } from '../scene/walkerTerrain';
import { villageShores } from '../scene/ocean/villageShore';
import { profileOf } from '../profile';
import { personOf } from './people';

it('회전한 카메라 기준 네 방향과 대각선의 이동 거리가 같다', () => {
  const forward = walkBasis(0,-16384);
  for (const [key,dx,dz] of [
    ['KeyW',-1,0],['ArrowUp',-1,0],['KeyA',0,1],['ArrowLeft',0,1],
    ['KeyS',1,0],['ArrowDown',1,0],['KeyD',0,-1],['ArrowRight',0,-1],
  ] as const) {
    const next = walkStep([0,0,0],null,readDrive(new Set([key])),forward,false,1/60,0)!;
    expect(next.x).toBeCloseTo(dx*4.2/60);
    expect(next.z).toBeCloseTo(dz*4.2/60);
  }
  const diag = walkStep([0,0,0],null,readDrive(new Set(['ArrowRight','KeyW'])),forward,false,1/60,0)!;
  expect(Math.hypot(diag.x,diag.z)).toBeCloseTo(4.2/60);
  expect(readDrive(new Set(['KeyW','ArrowDown']))).toBeNull();
});

it('실제 해변을 걸어서 입수하고 다시 모래사장으로 올라온다', () => {
  const home = {id:'sol',x:0,z:0,profile:profileOf(personOf('sol').birth)};
  const area = walkerTerrain(home,villageShores([home]),[],null,false);
  const forward = walkBasis(1,0);
  let at:[number,number,number] = [-9,0,25];
  for (const [key,finish] of [['KeyS','swim'],['KeyW','land']] as const) {
    const drive = readDrive(new Set([key]));
    const states = new Set<string>();
    for(let tick=0;tick<250;tick++){
      const feet=support(area.height(at[0],at[2]));
      states.add(feet.state);
      expect(feet.y).toBeGreaterThanOrEqual(-.98);
      if(feet.state===finish)break;
      const step=walkStep(at,null,drive,forward,false,1/60,feet.immersion,area)!;
      at=[step.x,0,step.z];
    }
    expect(states.has('wade')).toBe(true);
    expect(support(area.height(at[0],at[2])).state).toBe(finish);
    expect(walkStep(at,null,null,forward,false,1/60,0,area)).toBeNull();
  }
});
