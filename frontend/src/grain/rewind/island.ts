import { Mat } from '../materials/table';
import type { ThousandHandAdapter } from 'thousand/switch';
import { fallbackClock as fallback } from './bridge';
import { sortedEntries, sortedValues } from './ordering';
import type { IslandBody } from '../../saju/scene/sajuPhysics';
import { HOUR, HZ, LocalTimeWorld, Q, S, q16, type TimeEntity } from './index';

let current: IslandTimeline | undefined;
let ownerHouse: TimeEntity | undefined;
export function islandHouse(body: TimeEntity | undefined) { ownerHouse = body; }
const resumeHand = (body:TimeEntity) => current?.resume(body);
export const timeWorld = new LocalTimeWorld(HOUR,resumeHand,resumeHand,()=>current?.restoreAll());

type OnRestore = (b: IslandBody, state: Int32Array) => void;
type Binding = { body: IslandBody; entity: TimeEntity; sensor: boolean };
const visible = (b: IslandBody) => b.kind !== 'house' && b.kind !== 'floor' && b.kind !== 'shore';

// The SDK exposes a 14-word borrowed row. Consume it completely before the next
// native call. Positions are Q16 and angular orientation and rates are Q20.
// Keep four signed low nibbles so writing a Q16 presentation pose back to Hand
// reconstructs the exact native quaternion, without normalization or unit conversion.
const high = (q: number) => (q + 8) >> 4;
const low = (q: number) => q & 15;
const angularRate = (v: bigint) => Number((v * 60n + 8n) >> 4n);
const tickVelocity = (v: number, scale = 1n) => {
  const x = BigInt(v) * scale;
  return (x + (x < 0n ? -30n : 30n)) / 60n;
};
function poseAt(adapter: ThousandHandAdapter, body: IslandBody) {
  const r = adapter.world._state(body.rawIndex);
  const x = Number(r[0]), y = Number(r[1]), z = Number(r[2]);
  const qw = Number(r[3]), qx = Number(r[4]), qy = Number(r[5]), qz = Number(r[6]);
  return {
    x, y, z, qx: high(qx), qy: high(qy), qz: high(qz), qw: high(qw),
    qtail: low(qx) | (low(qy) << 4) | (low(qz) << 8) | (low(qw) << 12),
    vx: Number(r[7]) * HZ, vy: Number(r[8]) * HZ, vz: Number(r[9]) * HZ,
    wx: angularRate(r[10]!), wy: angularRate(r[11]!), wz: angularRate(r[12]!),
  };
}
function component(s: Int32Array, index: number) {
  const nibble = (s[S.QTAIL]! >>> ((index - S.QX) * 4)) & 15;
  return BigInt(s[index]! * 16 + (nibble < 8 ? nibble : nibble - 16));
}

/** Native and local trajectories share one fixed-tick clock and the original handles. */
export class IslandTimeline {
  private bindings = new Map<string, Binding>();
  private readonly plinths = new Map<string,number>();
  private disabledHouse = false;
  private readonly corrected = new Set<string>();

  constructor(private readonly adapter: ThousandHandAdapter, private readonly onRestore: OnRestore) {
    const raw = adapter.world._raw();
    if (raw.unit() !== Q || raw.quat_unit() !== Q * 16) throw new Error('Unexpected Thousand-Hand fixed point units');
    current?.dispose();
    current = this;
    fallback.reset();
  }

  attach(body: IslandBody) {
    if (body.kind === 'house') {
      this.plinths.set(body.id, body.rawIndex);
      if (this.disabledHouse) this.adapter.world._raw().set_sensor(body.rawIndex, true);
      return;
    }
    if (this !== current || !visible(body) || this.bindings.has(body.id)) return;
    const [hx, hy, hz] = body.halfExtents;
    const entity = timeWorld.get(body.id) ?? timeWorld.add({
      id: body.id, kind: body.motion, ...poseAt(this.adapter, body), external: true,
      matId: body.kind === 'walker' || body.kind === 'pet' ? Mat.Body
        : body.kind === 'bowl' ? Mat.Glass : Mat.Wood,
      radius: q16(hx), halfHeight: q16(hy),
      ...(body.shape === 'box' ? { halfX: q16(hx), halfZ: q16(hz) } : {}),
    });
    this.bindings.set(body.id, { body, entity, sensor: false });
  }

  detach(id: string) {
    this.plinths.delete(id);
    const link = this.bindings.get(id);
    if (!link) return;
    if (timeWorld.get(id) === link.entity) timeWorld.remove(id);
    this.bindings.delete(id);
  }

  private sensor(link: Binding, enabled: boolean) {
    if (link.sensor === enabled) return;
    this.adapter.world._raw().set_sensor(link.body.rawIndex, enabled);
    link.sensor = enabled;
  }

  /** Native contacts for a held body would solve twice. The local swept boundary
   * controls those contacts until release, leaving all other native pairs live. */
  prepareHand() {
    if (current !== this || timeWorld.globalHeld) return;
    const disabled = !!ownerHouse && (ownerHouse.destroyed || ownerHouse.id === timeWorld.held);
    if (this.disabledHouse !== disabled) {
      for (const i of sortedValues(this.plinths)) this.adapter.world._raw().set_sensor(i,disabled);
      this.disabledHouse = disabled;
    }
    for (const link of sortedValues(this.bindings)) {
      this.sensor(link, link.entity.destroyed || link.body.id === timeWorld.held);
    }
  }

  capture() {
    if(timeWorld.globalHeld)return;
    for (const { body, entity } of sortedValues(this.bindings)) {
      if (body.id === timeWorld.held || entity.destroyed) continue;
      if (body.motion === 'static' && body.kind !== 'bowl') continue;
      timeWorld.drive(body.id, poseAt(this.adapter, body));
    }
  }

  private write(link: Binding) {
    const raw = this.adapter.world._raw();
    const { body, entity } = link;
    const i = body.rawIndex;
    const s = entity.state;
    raw.set_translation(i, BigInt(s[S.X]!), BigInt(s[S.Y]!), BigInt(s[S.Z]!), false);
    raw.set_rotation(i, component(s, S.QW), component(s, S.QX), component(s, S.QY), component(s, S.QZ), false);
    if (body.motion !== 'static') {
      raw.set_linvel(i, tickVelocity(s[S.VX]!), tickVelocity(s[S.VY]!), tickVelocity(s[S.VZ]!), true);
      raw.set_angvel(i, tickVelocity(s[S.WX]!, 16n), tickVelocity(s[S.WY]!, 16n), tickVelocity(s[S.WZ]!, 16n), false);
    }
    this.onRestore(body, s);
  }

  resume(entity: TimeEntity) {
    const link = this.bindings.get(entity.id);
    if (!link || link.entity !== entity) return;
    this.sensor(link, entity.destroyed);
    this.write(link);
    this.adapter.syncSharedRenderBuffer();
  }

  restoreAll() {
    for(const link of sortedValues(this.bindings)) {
      this.sensor(link,link.entity.destroyed);
      this.write(link);
    }
    this.adapter.syncSharedRenderBuffer();
  }

  restoreCorrections() {
    if(timeWorld.globalHeld)return;
    this.corrected.clear();
    for (const r of timeWorld.reactions) this.corrected.add(r.id);
    for (const link of sortedValues(this.bindings)) {
      if (link.entity.destroyed || link.body.id === timeWorld.held || this.corrected.has(link.body.id)) this.write(link);
    }
  }

  /** Called exactly once per native substep, after the island's existing constraints. */
  step() {
    if (current !== this || timeWorld.globalHeld) return;
    beforeIslandTick();
    timeWorld.step();
    afterIslandTick();
  }

  dispose() {
    if (current === this) {
      for (const [id] of sortedEntries(this.bindings)) this.detach(id);
      current = undefined;
      fallback.reset();
    }
    this.plinths.clear();
    this.bindings.clear();
  }
}

export function beforeIslandTick() { current?.capture(); }
export function afterIslandTick() { current?.restoreCorrections(); }
export function releaseIslandTime() { return timeWorld.release(); }

/** Use only when the page has no active Hand instance. Never double-step a frame. */
export function stepIslandFallback(seconds: number) {
  if (current || timeWorld.globalHeld) return 0;
  const n = fallback.advance(seconds);
  for (let i = 0; i < n; i++) timeWorld.step();
  return n;
}
