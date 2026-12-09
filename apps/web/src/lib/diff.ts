export interface DiffLine { kind: ' ' | '+' | '-'; text: string }

/** Line diff by longest common subsequence; null when the files are too large to compare. */
export function diffLines(a: string, b: string): DiffLine[] | null {
  const x = a ? a.split('\n') : [], y = b ? b.split('\n') : [];
  let s = 0, e = 0;
  while (s < x.length && s < y.length && x[s] === y[s]) s++;
  while (e < x.length - s && e < y.length - s && x[x.length - 1 - e] === y[y.length - 1 - e]) e++;
  const m = x.slice(s, x.length - e), n = y.slice(s, y.length - e);
  if (m.length * n.length > 4_000_000) return null;
  const t = Array.from({ length: m.length + 1 }, () => new Uint32Array(n.length + 1));
  for (let i = m.length - 1; i >= 0; i--) for (let j = n.length - 1; j >= 0; j--) t[i]![j] = m[i] === n[j] ? t[i + 1]![j + 1]! + 1 : Math.max(t[i + 1]![j]!, t[i]![j + 1]!);
  const out: DiffLine[] = x.slice(0, s).map((text) => ({ kind: ' ', text }));
  let i = 0, j = 0;
  while (i < m.length || j < n.length) {
    if (i < m.length && j < n.length && m[i] === n[j]) { out.push({ kind: ' ', text: m[i]! }); i++; j++; }
    else if (i < m.length && (j >= n.length || t[i + 1]![j]! >= t[i]![j + 1]!)) out.push({ kind: '-', text: m[i++]! });
    else out.push({ kind: '+', text: n[j++]! });
  }
  return [...out, ...x.slice(x.length - e).map((text) => ({ kind: ' ' as const, text }))];
}
