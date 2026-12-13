import { larger } from './fixed';
import { sortedEntries, sortedValues } from './ordering';
import type { CeOpticsWorldEngine, CustomWorldSceneInput } from 'thousand/eye';
import { buildings, type BuildingGroup } from './buildingLayout';
import { separateBuildings } from './buildingGeometry';
import { islandHouse, timeWorld } from './island';
import { S, type TimeEntity } from './index';

type Engine = Pick<CeOpticsWorldEngine,'setCustomScene'|'setDynamicInstancePose'>;
type Link = { group: BuildingGroup; body: TimeEntity; scale: number };
type WorldRef = { current: CustomWorldSceneInput | null };

function scaleOf(body: TimeEntity) {
  if (body.destroyed) return 0;
  const s = body.state;
  return larger(32, 1024 - (larger(s[S.DEFORM]!,s[S.DAMAGE]!) >> 6));
}

/** A scene owns its buildings independently of the HTML/actor layer. */
export class BuildingTime {
  private scene?: CustomWorldSceneInput;
  private readonly links = new Map<string,Link>();
  private split = false;
  private pending = false;

  private bind(scene: CustomWorldSceneInput) {
    const groups = buildings.get(scene) ?? [];
    for (const [id,link] of sortedEntries(this.links)) {
      if (!groups.some(g => g.id === id)) {
        if (timeWorld.get(id) === link.body) timeWorld.remove(id);
        this.links.delete(id);
      }
    }
    this.scene = scene;
    this.split = groups.every(g => !g.pieces[0]!.rows.length);
    islandHouse(undefined);
    for (const group of groups) {
      const b = group.bounds;
      const body = timeWorld.get(group.id) ?? timeWorld.add({
        id: group.id, kind:'static', external:true,
        x:(b[0]! + b[3]!) * 32, y:(b[1]! + b[4]!) * 32, z:(b[2]! + b[5]!) * 32,
        halfX:(b[3]! - b[0]!) * 32, halfHeight:(b[4]! - b[1]!) * 32, halfZ:(b[5]! - b[2]!) * 32,
      });
      this.links.set(group.id,{group,body,scale:1024});
      if (group.owner) islandHouse(body);
    }
  }

  sync(engine: Engine, ref: WorldRef, onReload: () => void) {
    if (!ref.current) return;
    if (this.scene !== ref.current) this.bind(ref.current);
    const scene = ref.current;
    for (const link of sortedValues(this.links)) {
      const scale = scaleOf(link.body);
      if (scale === link.scale) continue;
      if (!this.split) {
        // Active rendering may still be encoding a frame. Never replace its resources mid-submit.
        if (!this.pending) {
          this.pending = true;
          queueMicrotask(() => {
            this.pending = false;
            if (this.scene !== scene || ref.current !== scene) return;
            const active = separateBuildings(scene);
            engine.setCustomScene(active);
            ref.current = active;
            this.bind(active);
            onReload();
            this.sync(engine,ref,onReload);
          });
        }
        return;
      }
      const { group } = link;
      const slot = group.pieces[0]!.slot;
      const desc = scene.instances[slot]!;
      const b = group.bounds;
      const x = (b[0]! + b[3]!) >> 1, y = b[1]!, z = (b[2]! + b[5]!) >> 1;
      // Uniform Q10 contraction about the foot of the original house. A destroyed
      // shell is parked below the island, retaining the same handle for replay.
      const at = (pivot:number, origin:number) => origin + (((pivot-origin)*(1024-scale)+512)>>10);
      engine.setDynamicInstancePose(slot,[at(x,desc.tx),scale ? at(y,desc.ty) : -65536,at(z,desc.tz)],
        [...desc.rotQ14],scale || 16);
      link.scale = scale;
    }
  }

  dispose() {
    this.scene = undefined;
    islandHouse(undefined);
    for (const [id,link] of sortedEntries(this.links)) if (timeWorld.get(id) === link.body) timeWorld.remove(id);
    this.links.clear();
  }
}
