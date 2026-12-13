// Legacy scene/API boundary only. Coordinates and normalized channels here
// are consumed by host attachment, picking, or scene display APIs. No model
// integration or GPU deformation runs against these display values.
const UNIT = 1 << 20;
export const displayQ20 = (v:number) => v / UNIT;
export const displayQ44 = (v:bigint) => Number(v) / 2**44;
export const displayQ56 = (v:bigint) => Number(v) / 2**56;
export const displayWeight = (v:number) => v / 64;
export const displayUNorm16 = (v:number) => v / 65535;
export const displaySeconds = (ticks:number,hz:number) => ticks/hz;
export const captureQ20 = (v:number) => Math.round(v * UNIT);
export const displayWorld = (a: Int32Array, i=0) => [
  displayQ20(a[i]!), displayQ20(a[i+3]!), displayQ20(a[i+6]!), 0,
  displayQ20(a[i+1]!), displayQ20(a[i+4]!), displayQ20(a[i+7]!), 0,
  displayQ20(a[i+2]!), displayQ20(a[i+5]!), displayQ20(a[i+8]!), 0,
  displayQ20(a[i+9]!), displayQ20(a[i+10]!), displayQ20(a[i+11]!), 1,
];
// Public mixer API uses seconds. Its fixed-step core consumes whole ticks.
export const captureSubticks = (seconds:number) => Math.round(seconds * 60 * 65536);
export const captureTicks = (seconds:number) => Math.round(seconds * 60);
export const displaySubticks = (subticks:number) => subticks / (60 * 65536);
export const captureRate = (rate:number) => Math.round(rate * 65536);
export const displayRate = (rate:number) => rate / 65536;
