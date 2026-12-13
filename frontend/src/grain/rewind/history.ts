import { clamp, natural, positive, smaller, word } from './fixed';

// Two bits in the existing per-tick length identify prescribed morph/damage
// steps. A deterministic interior needs no delta bytes, even for fractional rates.
// Unsigned de Bruijn lookup on an isolated one-bit mask.
const bitTable = Uint8Array.of(0, 1, 28, 2, 29, 14, 24, 3, 30, 22, 20, 15, 25, 17, 4, 8, 31, 27, 13, 23, 21, 19, 16, 7, 26, 12, 18, 6, 11, 5, 10, 9);
const bitIndex = (bit:number) => bitTable[Math.imul(bit,0x077cb531) >>> 27]!;
const SIZE_MASK = 0x3fffffff;
type Predictor = (state: Int32Array, mask: number, reverse: boolean) => void;

type Staging = {
  // Pending signed differences, never old or new snapshots.
  delta: Int32Array;
  // Instantaneous signed seam derivative. The mask names nonzero derivatives
  // or words touched during the current tick until flush compacts it.
  rate: Int32Array;
  pending: boolean;
  masks: Uint32Array;
  groups: Uint32Array;
  groupCount: number;
  wordCount: number;
};

export interface RingMemory {
  usedBytes: number;
  storageBytes: number;
  indexBytes: number;
  stagingBytes: number;
  allocatedBytes: number;
}

/**
 * One physical state's reversible journal. Index entries are packet byte counts,
 * separate from the wrapping byte stream. Each packet contains only derivative transitions:
 * (group index, 32-bit change mask, zigzag(d[t]-d[t-1]) for each set bit), unsigned LEB128.
 * The cursor holds x[t] and d[t]. A run with constant velocity needs no payload.
 * Forward: add the transition to d, then add d to x. Reverse: subtract d from x,
 * then subtract the transition from d. Integer residues, destructive flags and
 * fluid state are ordinary channels subject to the very same reversible rule.
 * All additions/subtractions use the same Z/(2^32) arithmetic as Int32Array.
 */
export class DeltaRing {
  private staging?: Staging;
  private lengths?: Uint32Array;
  private data?: Uint8Array;
  private head = 0;       // oldest payload in data
  private used = 0;
  private next = 0;       // next time slot in lengths
  private ticks = 0;
  private future = 0;     // number of bytes after the cursor
  private predicted = 0; // slots integrating a prescribed transition
  private predictedFuture = 0;
  private cursor = 0;     // ticks before latest state

  constructor(readonly state: Int32Array, readonly capacity = 600, private readonly predict?: Predictor) {
    positive(capacity);
    if (!state.length || capacity > 1 << 20) throw new RangeError('Invalid local time journal size');
  }

  get age() { return this.cursor; }
  get available() { return this.ticks; }
  get pending() { return !!this.staging?.pending; }
  get moving() { return !!this.staging?.groupCount; }
  get hasHistory() { return !!(this.predicted || this.used || this.moving); }
  get usedBytes() { return this.used; }

  set(index: number, value: number) {
    if (this.cursor) throw new Error('Branch or replay before changing a past state');
    if (natural(index) >= this.state.length) throw new RangeError('Invalid state word');
    const old = this.state[index]!;
    if (old === word(value)) return;
    const n = (this.state.length + 31) >>> 5;
    const w = this.staging ??= {
      delta: new Int32Array(this.state.length), masks: new Uint32Array(n), groups: new Uint32Array(n),
      groupCount: 0, wordCount: 0, rate: new Int32Array(this.state.length), pending: false,
    };
    w.pending = true;
    const group = index >>> 5;
    const bit = 1 << (index & 31);
    if (!(w.masks[group]! & bit)) {
      if (!w.masks[group]) w.groups[w.groupCount++] = group;
      w.masks[group] = w.masks[group]! | bit;
      w.wordCount++;
    }
    w.delta[index] = (w.delta[index]! + value - old) | 0;
    this.state[index] = value;
  }

  private reserve(required: number) {
    const prev = this.data;
    if (prev && prev.length >= required) return;
    let capacity = 64;
    while (capacity < required) capacity *= 2;
    if (capacity > 0x40000000) throw new RangeError('Local time journal exceeds 1 GiB');
    const next = new Uint8Array(capacity);
    if (prev && this.used) {
      const first = smaller(prev.length - this.head, this.used);
      next.set(prev.subarray(this.head, this.head + first));
      next.set(prev.subarray(0, this.used - first), first);
    }
    this.head = 0;
    this.data = next;
    this.lengths ??= new Uint32Array(this.capacity);
  }

  private put(word: number) {
    const data = this.data!;
    let x = word >>> 0;
    while (x >= 128) {
      data[(this.head + this.used++) & (data.length - 1)] = 128 | (x & 127);
      x >>>= 7;
    }
    data[(this.head + this.used++) & (data.length - 1)] = x;
  }

  private flush(w: Staging) {
    this.reserve(this.used + 5 * w.wordCount + 10 * w.groupCount);
    let keep = 0;
    for (let i = 0; i < w.groupCount; i++) {
      const group = w.groups[i]!;
      const base = group << 5;
      let changed = 0, active = 0;
      for (let bits = w.masks[group]!; bits; bits &= bits - 1) {
        const bit = bits & -bits;
        const index = base + bitIndex(bit);
        const rate = w.delta[index]!;
        const transition = (rate - w.rate[index]!) | 0;
        w.rate[index] = rate;
        w.delta[index] = transition;
        if (rate) active |= bit;
        else w.wordCount--;
        if (transition) changed |= bit;
      }
      w.masks[group] = active;
      if (active) w.groups[keep++] = group;
      if (!changed) continue;
      this.put(group);
      this.put(changed);
      for (let bits = changed; bits; bits &= bits - 1) {
        const index = base + bitIndex(bits & -bits);
        const delta = w.delta[index]!;
        this.put((delta << 1) ^ (delta >> 31));
        w.delta[index] = 0;
      }
    }
    w.groupCount = keep;
    w.pending = false;
  }

  private integrate(ticks: number) {
    const w = this.staging;
    if (!w) return;
    for (let j = 0; j < w.groupCount; j++) {
      const g = w.groups[j]!;
      for (let bits = w.masks[g]!; bits; bits &= bits - 1) {
        const i = (g << 5) + bitIndex(bits & -bits);
        this.state[i] = (this.state[i]! + Math.imul(ticks, w.rate[i]!)) | 0;
      }
    }
  }

  /** Finalize one local 60 Hz tick. Even an empty packet consumes a time slot. */
  commit(mask = 0) {
    if (mask && (!this.predict || mask !== (mask & 3))) throw new RangeError('Invalid curve step mask');
    if (this.cursor) throw new Error('Cannot append in the past');
    if (this.ticks === this.capacity) {
      if (this.lengths) {
        const slot = this.lengths[this.next]!;
        const expired = slot & SIZE_MASK;
        if (slot >>> 30) this.predicted--;
        this.used -= expired;
        this.head = (this.head + expired) & (this.data!.length - 1);
      }
    } else this.ticks++;
    const before = this.used;
    if (this.staging?.groupCount) this.flush(this.staging);
    if (mask) {
      this.predicted++;
      this.reserve(1);
    }
    if (this.lengths) this.lengths[this.next] = (this.used - before) | (mask << 30);
    this.next = (this.next + 1) % this.capacity;
    if (!this.hasHistory) this.clearStorage();
  }

  /** Age out untouched static objects lazily. No allocations for an idle island. */
  idle(count: number) {
    if (!natural(count)) return;
    if (this.cursor || this.pending) throw new Error('Expected an idle live journal');
    if (!this.hasHistory || count >= this.capacity) {
      this.ticks = smaller(this.capacity, this.ticks + count);
      this.next = (this.next + count) % this.capacity;
      if (this.hasHistory) this.clearStorage();
      return;
    }
    for (let i = 0; i < count; i++) this.commit();
  }

  private clearStorage() {
    this.data = undefined;
    this.lengths = undefined;
    this.staging = undefined;
    this.used = this.head = this.future = this.predicted = this.predictedFuture = 0;
  }

  private apply(length: number, sign: -1 | 1) {
    if (!length) return;
    const data = this.data!;
    const w = this.staging!;
    let at = this.head + this.used - this.future;
    const end = at + length;
    const read = () => {
      let x = 0;
      for (let shift = 0; shift <= 28; shift += 7) {
        const b = data[at++ & (data.length - 1)]!;
        x |= (b & 0x7f) << shift;
        if (b < 128) return x >>> 0;
      }
      throw new Error('Invalid local time delta');
    };
    while (at < end) {
      const group = read();
      const base = group << 5;
      let mask = w.masks[group]!;
      if (!mask) w.groups[w.groupCount++] = group;
      for (let bits = read(); bits; bits &= bits - 1) {
        const i = base + bitIndex(bits & -bits);
        const encoded = read();
        const delta = (encoded >>> 1) ^ -(encoded & 1);
        const rate = (w.rate[i]! + sign * delta) | 0;
        const bit = bits & -bits;
        if (!(mask & bit)) {
          mask |= bit;
          w.wordCount++;
        } else if (!rate) {
          mask &= ~bit;
          w.wordCount--;
        }
        w.rate[i] = rate;
      }
      w.masks[group] = mask;
    }
    let keep = 0;
    for (let i = 0; i < w.groupCount; i++) {
      const group = w.groups[i]!;
      if (w.masks[group]) w.groups[keep++] = group;
    }
    w.groupCount = keep;
    if (at !== end) throw new Error('Truncated local time delta');
  }

  /** One step into history subtracts the latest delta. Playback adds it back. */
  seek(ticksAgo: number) {
    if (this.pending) throw new Error('Commit pending changes before seeking');
    const target = clamp(word(ticksAgo), 0, this.ticks);
    if (!this.used && !this.predicted) {
      this.integrate(this.cursor - target);
      this.cursor = target;
    }
    while (this.cursor < target) {
      const slot = (this.next + this.capacity - 1 - this.cursor) % this.capacity;
      const entry = this.lengths![slot]!;
      const length = entry & SIZE_MASK;
      this.future += length;
      if (entry >>> 30) {
        this.predict!(this.state, entry >>> 30, true);
        this.predictedFuture++;
      }
      this.integrate(-1);
      this.apply(length, -1);
      this.cursor++;
    }
    while (this.cursor > target) {
      const slot = (this.next + this.capacity - this.cursor) % this.capacity;
      const entry = this.lengths![slot]!;
      const length = entry & SIZE_MASK;
      this.apply(length, 1);
      this.integrate(1);
      if (entry >>> 30) {
        this.predict!(this.state, entry >>> 30, false);
        this.predictedFuture--;
      }
      this.future -= length;
      this.cursor--;
    }
    return this.cursor;
  }

  /** Discard only the abandoned future of this entity. No state is re-sampled. */
  branch() {
    this.next = (this.next + this.capacity - this.cursor) % this.capacity;
    this.ticks -= this.cursor;
    this.used -= this.future;
    this.predicted -= this.predictedFuture;
    this.predictedFuture = 0;
    this.cursor = this.future = 0;
    if (!this.hasHistory) this.clearStorage();
  }

  memory(): RingMemory {
    const s = this.staging;
    const indexBytes = this.lengths?.byteLength ?? 0;
    const storageBytes = this.data?.byteLength ?? 0;
    const stagingBytes = s ? s.delta.byteLength + s.rate.byteLength + s.masks.byteLength + s.groups.byteLength : 0;
    return {
      usedBytes: this.used, storageBytes, indexBytes, stagingBytes,
      allocatedBytes: indexBytes + storageBytes + stagingBytes,
    };
  }
}
