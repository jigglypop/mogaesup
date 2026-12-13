// h is a positive transition length in integer phase units. For signed D
// use Euclidean division so the carried remainder always lies in [0,h).
export function quotient(n:number,d:number) {
  return Number(BigInt(n) / BigInt(d));
}

export function seamDelta(d: number, h: number) {
  if (!Number.isSafeInteger(h) || h <= 0 || !Number.isSafeInteger(d)) throw RangeError('Invalid seam delta');
  const r = ((d % h) + h) % h;
  return { q: quotient(d-r,h), r };
}

export function seamStep(q: number, r: number, h: number, phase: number, reverse = false) {
  if (reverse) {
    const carry = Number(phase < r);
    return { delta: -q - carry, phase: phase - r + carry * h };
  }
  const carry = Number(phase + r >= h);
  return { delta: q + carry, phase: phase + r - carry * h };
}

export function seamAt(q: number, r: number, h: number, k: number) {
  const phase = (h >>> 1) + k * r;
  return k * q + quotient(phase - ((phase % h) + h) % h,h);
}
