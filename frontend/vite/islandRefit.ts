import type MagicString from 'magic-string';

// Supplement the SDK's binary TLAS only. The compressed trace view is separate.
// The vendor refitter stays available for physics, rebuilds and unknown writers.
export function islandRefit(source: string, edit: MagicString) {
  function locate(key: string) {
    const at = source.indexOf(key);
    if (at < 0 || source.indexOf(key, at + 1) >= 0) throw Error('Review Thousand TLAS refit ' + key);
    return at;
  }
  function prepend(method: string, code: string) {
    edit.appendLeft(locate(method) + method.length, '\n' + code);
  }
  for (const setter of [
    'setInstanceTrs(e, t, n, r, i, a, o) {',
    'setInstancePose(e, t, n, r, i, a, o, s, c, l, u, d, f) {',
    'setInstanceLocalAabbOverride(e, t) {',
    'setInstancePositionM(e, t, n, r) {',
  ]) prepend(setter, 'this.markIsland(e);');
  prepend('buildMortonSubtreeAt(e, t) {', 'this.islandTree = null;');
  prepend('rebuildPartitionedMorton() {', 'this.islandTree = null; this.islandIds.length = 0;');
  prepend('refitInPlace() {', 'this.islandIds.length = 0;');

  // Reuse the exact SDK implementation of the leaf copy and parent union.
  const loop = 'for (let t = this.nodeCount - 1; t >= 0; --t) {';
  const begin = locate(loop) + loop.length;
  const end = source.indexOf('\n\t\t}', begin);
  const refitNode = source.slice(begin,end);
  if (end < begin || !refitNode.includes('r = e[n + 7]') || !refitNode.includes('i = e[r + 3] * 8') ||
      !refitNode.includes('e[n + 6] = this.wMaxZ[r]')) throw Error('Review Thousand TLAS node layout');

  edit.appendLeft(locate('refitInPlace() {'), `
    islandIds = [];
    markIsland(id) {
      // Bound pending work even if another SDK mode never calls refitIsland.
      if (this.islandIds.length <= this.instanceCount) this.islandIds.push(id);
    }
    indexIsland() {
      const count = this.nodeCount, words = this.nodeWords;
      if (count !== this.instanceCount * 2 - 1 || words.length < count * 8 || words[3] !== count) return null;
      const leaves = new Int32Array(this.instanceCount).fill(-1);
      const parents = new Int32Array(count).fill(-1);
      for (let node = 0; node < count; ++node) {
        const end = words[node * 8 + 3], id = words[node * 8 + 7];
        if (node && parents[node] < 0) return null;
        if (id >= 0) {
          if (id >= leaves.length || leaves[id] !== -1 || end !== node + 1) return null;
          leaves[id] = node;
        } else {
          const left = node + 1, right = words[left * 8 + 3];
          if (end > count || left >= end || right <= left || right >= end ||
              words[right * 8 + 3] !== end || parents[left] !== -1 || parents[right] !== -1) return null;
          parents[left] = parents[right] = node;
        }
      }
      return { words, leaves, parents, marked: new Uint32Array((count + 31) >>> 5) };
    }
    refitIsland() {
      const ids = this.islandIds, e = this.nodeWords;
      if (!ids.length || ids.length > this.instanceCount || this.localAabbOverrides.size ||
          (this.physNodeOff >= 0 && this.physInstList.length > 1 && !(this.refitCounter & 7))) {
        return this.refitInPlace();
      }
      const tree = this.islandTree ??= this.indexIsland();
      if (!tree || tree.words !== e || tree.parents.length !== this.nodeCount ||
          tree.leaves.length !== this.instanceCount) {
        this.islandTree = null;
        return this.refitInPlace();
      }
      const { leaves, parents, marked } = tree;
      let high = 0;
      for (let k = 0; k < ids.length; k++) {
        const id = ids[k];
        if (!Number.isInteger(id) || id < 0 || id >= leaves.length) {
          this.islandTree = null;
          return this.refitInPlace();
        }
        let node = leaves[id];
        if (marked[node >>> 5] & (1 << node)) continue;
        this.computeWorldAabb(id);
        high = Math.max(high, node >>> 5);
        while (node >= 0 && !(marked[node >>> 5] & (1 << node))) {
          marked[node >>> 5] |= 1 << node;
          node = parents[node];
        }
      }
      ids.length = 0;
      this.refitCounter++;
      // Descending preorder puts both children before their common parent.
      for (let group = high; group >= 0; group--) {
        let bits = marked[group];
        if (!bits) continue;
        marked[group] = 0;
        while (bits) {
          const bit = 31 - Math.clz32(bits), t = group * 32 + bit;
          bits ^= 1 << bit;
          ${refitNode}
        }
      }
    }
  `);
}
