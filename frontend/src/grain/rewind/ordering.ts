/** Total UTF-16 code-unit order, independent of locale and insertion history. */
export const byId = (a:string,b:string) => a < b ? -1 : a === b ? 0 : 1;
export function sortedEntries<T>(map:ReadonlyMap<string,T>) {
  return Array.from(map).sort((a,b) => byId(a[0],b[0]));
}
export function sortedValues<T>(map:ReadonlyMap<string,T>) {
  return sortedEntries(map).map(pair => pair[1]);
}

/** Small active worklists keep canonical traversal order without sorting every tick. */
export class EntityOrder<T extends {readonly id:string}> {
  private readonly order:T[] = [];
  get size() { return this.order.length; }
  private find(id:string) {
    let lo=0, hi=this.order.length;
    while(lo<hi) {
      const mid=(lo+hi)>>>1;
      if(this.order[mid]!.id < id) lo=mid+1;
      else hi=mid;
    }
    return lo;
  }
  add(entity:T) {
    const i=this.find(entity.id);
    if(this.order[i]?.id !== entity.id) this.order.splice(i,0,entity);
  }
  delete(entity:T) {
    const i=this.find(entity.id);
    if(this.order[i] === entity) this.order.splice(i,1);
  }
  clear() { this.order.length=0; }
  [Symbol.iterator]() { return this.order[Symbol.iterator](); }
}
