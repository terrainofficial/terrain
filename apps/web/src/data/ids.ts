const A = 'abcdefghijklmnopqrstuvwxyz0123456789';
export function newId(prefix = ''): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  let s = '';
  for (const b of bytes) s += A[b % A.length];
  return prefix ? `${prefix}_${s}` : s;
}
let last = 0;
/** Strictly increasing millisecond timestamps, so event order is stable even within one tick. */
export function monotonicNow(): number {
  const n = Date.now();
  last = n > last ? n : last + 1;
  return last;
}
