/**
 * Three-way field-level merge used by the sync engine.
 * `base` = last version both sides agreed on, `local` = this device now, `remote` = server now.
 * Fields changed on one side only are taken from that side. Fields changed differently on both
 * sides are reported as conflicts and are NEVER auto-resolved (the caller keeps the record local
 * and asks the user).
 */
export type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
type Rec = Record<string, unknown>;

export function stableStringify(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (Array.isArray(v)) return '[' + v.map(stableStringify).join(',') + ']';
  const o = v as Rec;
  return '{' + Object.keys(o).sort().filter((k) => o[k] !== undefined).map((k) => JSON.stringify(k) + ':' + stableStringify(o[k])).join(',') + '}';
}
const same = (a: unknown, b: unknown) => stableStringify(a) === stableStringify(b);

export interface MergeResult<T> { merged: T; conflicts: { field: string; local: unknown; remote: unknown }[]; localChanged: boolean; remoteChanged: boolean }

const META = new Set(['id', 'createdAt', 'updatedAt']);

export function threeWayMerge<T extends Rec>(base: T | null, local: T, remote: T): MergeResult<T> {
  const merged: Rec = { ...remote };
  const conflicts: MergeResult<T>['conflicts'] = [];
  const keys = new Set([...Object.keys(local), ...Object.keys(remote), ...Object.keys(base ?? {})]);
  let localChanged = false, remoteChanged = false;
  for (const k of keys) {
    if (META.has(k)) continue;
    const b = base?.[k], l = local[k], r = remote[k];
    const lChanged = !same(b, l), rChanged = !same(b, r);
    if (lChanged) localChanged = true;
    if (rChanged) remoteChanged = true;
    if (!lChanged && !rChanged) { merged[k] = l; continue; }
    if (lChanged && !rChanged) { merged[k] = l; continue; }
    if (!lChanged && rChanged) { merged[k] = r; continue; }
    if (same(l, r)) { merged[k] = l; continue; }
    // both changed differently: keep local in the merged preview, flag conflict
    merged[k] = l;
    conflicts.push({ field: k, local: l, remote: r });
  }
  merged['id'] = local['id'] ?? remote['id'];
  merged['createdAt'] = (local['createdAt'] ?? remote['createdAt']) as unknown;
  merged['updatedAt'] = [local['updatedAt'], remote['updatedAt']].filter(Boolean).sort().pop() as unknown;
  return { merged: merged as T, conflicts, localChanged, remoteChanged };
}
