export const Q = 1 << 16;
export const HZ = 60;
export const absInt = (n:number) => n < 0 ? -n : n;
export const signInt = (n:number) => n < 0 ? -1 : n > 0 ? 1 : 0;
export const smaller = (a:number,b:number,c = a) => a < b ? (a < c ? a : c) : (b < c ? b : c);
export const larger = (a:number,b:number,c = a) => a > b ? (a > c ? a : c) : (b > c ? b : c);

export function word(value: number) {
  if ((value | 0) !== value) throw new RangeError('Expected a signed 32-bit integer');
  return value | 0;
}
export function natural(value: number) {
  if ((value | 0) !== value || value < 0) throw new RangeError('Expected a non-negative integer');
  return value;
}
export function positive(value: number) {
  if (!natural(value)) throw new RangeError('Expected a positive integer');
  return value;
}
export const clamp = (v: number, lo: number, hi: number) => v < lo ? lo : v > hi ? hi : v;
export const sat = (v: number) => clamp(v, -2147483648, 2147483647);
// Truncation toward zero keeps flux(x, y) == -flux(y, x) even for odd values.
export const shr = (v: number, bits: number) => v < 0 ? -(-v >>> bits) : v >>> bits;
export const div = (a: number, b: number) => Number(BigInt(a) / BigInt(b));
export const mulDiv = (a: number, b: number, c: number) => Number(BigInt(a) * BigInt(b) / BigInt(c));
/** Restoring binary algorithm for the integral length. Distances are compared
 * as squared integers before normalizing any vector. */
export function normFromSquare(n:bigint) {
  if (n < 0n) throw new RangeError('Negative squared length');
  if (n < 2n) return Number(n);
  let bit = 1n << BigInt((n.toString(2).length - 1) & ~1);
  let result = 0n;
  while (bit) {
    const next = result + bit;
    result >>= 1n;
    if (n >= next) { n -= next; result += bit; }
    bit >>= 2n;
  }
  return Number(result);
}
export const square = (value:number) => BigInt(value) * BigInt(value);
export function length2(x:number,z:number) {
  return normFromSquare(square(x) + square(z));
}
