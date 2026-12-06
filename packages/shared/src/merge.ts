/**
 * Field-level three-way merge used when a push is rejected with a version
 * conflict. The goal is "never overwrite local changes unexpectedly":
 *
 *  - a field changed only locally keeps the local value
 *  - a field changed only remotely takes the remote value
 *  - a field changed on both sides keeps the LOCAL value and the remote value
 *    is returned as a conflict so the user can restore it later
 */

export type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
type Doc = Record<string, unknown>;

export interface MergeConflict {
  field: string;
  local: unknown;
  remote: unknown;
}

export interface MergeResult {
  merged: Doc;
  conflicts: MergeConflict[];
}

export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((v, i) => deepEqual(v, b[i]));
  }
  const ao = a as Doc;
  const bo = b as Doc;
  const ak = Object.keys(ao);
  const bk = Object.keys(bo);
  return ak.length === bk.length && ak.every((k) => k in bo && deepEqual(ao[k], bo[k]));
}

/** `base` may be undefined when the record was created offline on both sides. */
export function threeWayMerge(base: Doc | undefined, local: Doc, remote: Doc): MergeResult {
  const merged: Doc = {};
  const conflicts: MergeConflict[] = [];
  const keys = new Set([...Object.keys(local), ...Object.keys(remote), ...Object.keys(base ?? {})]);
  for (const key of keys) {
    const b = base?.[key];
    const l = local[key];
    const r = remote[key];
    const localChanged = !deepEqual(l, b);
    const remoteChanged = !deepEqual(r, b);
    let value: unknown;
    if (localChanged && remoteChanged) {
      value = l;
      if (!deepEqual(l, r)) conflicts.push({ field: key, local: l, remote: r });
    } else if (localChanged) value = l;
    else if (remoteChanged) value = r;
    else value = l;
    if (value !== undefined) merged[key] = value;
  }
  if (typeof merged.updatedAt === 'number') {
    merged.updatedAt = Math.max(Number(local.updatedAt ?? 0), Number(remote.updatedAt ?? 0));
  }
  return { merged, conflicts };
}
