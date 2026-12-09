/**
 * A repository uploaded as a zip. It lives only in this browser's IndexedDB (never synced),
 * one record per workspace, and agents reach it through the `repo.*` tools.
 */
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import type { Store } from '../data/store';
import type { Commit } from './gitgraph';

export type Files = Record<string, Uint8Array>;
export interface RepoRecord {
  id: string; name: string; files: Files; updatedAt: number;
  /** The files as uploaded, for showing what changed. Unchanged entries share memory with `files`. */
  base?: Files;
  /** Commits read from the zip's .git folder, if it had one. */
  history?: Commit[];
}

export const LIMITS = { zip: 50_000_000, total: 100_000_000, file: 5_000_000, count: 10_000 };
export const SKIP = /(^|\/)(\.git|node_modules|__MACOSX|\.venv|__pycache__|target)(\/|$)|(^|\/)\.DS_Store$/;
const key = (wsId: string) => `zip:${wsId}`;

/** Normalises a relative path and refuses anything that could point outside the repository. */
export function cleanPath(path: string): string {
  const parts = path.replace(/\\/g, '/').split('/').filter((p) => p && p !== '.');
  if (parts.some((p) => p === '..' || p === '__proto__')) throw new Error(`Invalid path: ${path}`);
  return parts.join('/');
}

export function readZip(data: Uint8Array): { files: Files; skipped: number; git: Files } {
  if (data.length > LIMITS.zip) throw new Error('That zip is over 50 MB.');
  let skipped = 0, total = 0, count = 0;
  const raw = unzipSync(data, {
    filter: (f) => {
      if (f.name.endsWith('/')) return false;
      if (SKIP.test(f.name) || f.originalSize > LIMITS.file) { skipped++; return false; }
      total += f.originalSize; count++;
      if (total > LIMITS.total || count > LIMITS.count) throw new Error('That repository is too big once unzipped (limit 100 MB, 10,000 files).');
      return true;
    },
  });
  let entries = Object.entries(raw).map(([n, b]) => [cleanPath(n), b] as const);
  // GitHub-style zips wrap everything in one folder; drop it.
  const top = entries[0]?.[0].split('/')[0];
  if (top && entries.every(([n]) => n.startsWith(`${top}/`))) entries = entries.map(([n, b]) => [n.slice(top.length + 1), b] as const);
  return { files: Object.fromEntries(entries), skipped, git: readGitFolder(data) };
}

/** The contents of the outermost .git folder, with paths relative to it. */
function readGitFolder(data: Uint8Array): Files {
  let total = 0;
  const raw = unzipSync(data, { filter: (f) => !f.name.endsWith('/') && /(^|\/)\.git\//.test(f.name) && !f.name.includes('__MACOSX') && (total += f.originalSize) <= LIMITS.total });
  const prefix = Object.keys(raw).filter((n) => n.endsWith('.git/HEAD')).sort((a, b) => a.length - b.length)[0]?.slice(0, -'HEAD'.length);
  return prefix === undefined ? {} : Object.fromEntries(Object.entries(raw).filter(([n]) => n.startsWith(prefix)).map(([n, b]) => [n.slice(prefix.length), b]));
}

/** Like `git status`, against the uploaded files. */
export function status(r: { files: Files; base?: Files }): { path: string; mark: 'A' | 'M' | 'D' }[] {
  const base = r.base;
  if (!base) return [];
  const out: { path: string; mark: 'A' | 'M' | 'D' }[] = [];
  for (const [path, data] of Object.entries(r.files)) {
    const old = base[path];
    if (!old) out.push({ path, mark: 'A' });
    else if (!same(old, data)) out.push({ path, mark: 'M' });
  }
  for (const path of Object.keys(base)) if (!(path in r.files)) out.push({ path, mark: 'D' });
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i]);

/**
 * Applies what a command changed (`before` → `after`) to the current files, so edits made
 * elsewhere while it ran are kept for anything the command did not touch.
 */
export function applyChanges(current: Files, before: Files, after: Files): { files: Files; changed: string[] } {
  const files = { ...current };
  const changed: string[] = [];
  for (const [path, data] of Object.entries(after)) {
    const old = before[path];
    if (!old || !same(old, data)) { files[path] = data; changed.push(`${old ? 'M' : 'A'} ${path}`); }
  }
  for (const path of Object.keys(before)) if (!(path in after)) { delete files[path]; changed.push(`D ${path}`); }
  const total = Object.values(files).reduce((n, b) => n + b.length, 0);
  if (changed.length && (total > LIMITS.total || Object.keys(files).length > LIMITS.count)) throw new Error('The command produced too many files to save (limit 100 MB, 10,000 files).');
  return { files, changed };
}

export const writeZip = (files: Files) => zipSync(files);
export const isText = (b: Uint8Array) => !b.subarray(0, 8000).includes(0);
export const text = (b: Uint8Array) => strFromU8(b);
export const bytes = (s: string) => strToU8(s);

export const getRepo = (store: Store, wsId: string) => store.plainGet<RepoRecord>('handles', key(wsId));
export async function requireRepo(store: Store, wsId: string) {
  const r = await getRepo(store, wsId);
  if (!r) throw new Error('No repository zip is uploaded for this workspace. Upload one in the chat toolbar or in Workspaces → Edit.');
  return r;
}
export const saveRepo = (store: Store, r: RepoRecord) => store.plainPut('handles', { ...r, updatedAt: Date.now() });
export const removeRepo = (store: Store, wsId: string) => store.plainDelete('handles', key(wsId));

export async function importZip(store: Store, wsId: string, file: File) {
  const { files, skipped, git } = readZip(new Uint8Array(await file.arrayBuffer()));
  const count = Object.keys(files).length;
  if (!count) throw new Error('No files found in that zip.');
  const history = git.HEAD ? await import('./githistory').then((m) => m.readHistory(git)).catch(() => []) : [];
  await saveRepo(store, { id: key(wsId), name: file.name.replace(/\.zip$/i, ''), files, base: { ...files }, history, updatedAt: Date.now() });
  return { count, skipped };
}

export async function downloadRepo(store: Store, wsId: string) {
  const r = await requireRepo(store, wsId);
  const url = URL.createObjectURL(new Blob([writeZip(r.files) as BlobPart], { type: 'application/zip' }));
  const a = document.createElement('a');
  a.href = url; a.download = `${r.name}.zip`; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

const globRe = (g: string) => new RegExp(`(^|/)${g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '\u0001').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]').replace(/\u0001/g, '.*')}$`);

/** ripgrep-style search: `path:line: text` for every match. */
export function searchFiles(files: Files, pattern: string, opts: { glob?: string; ignoreCase?: boolean; max?: number } = {}): string {
  let re: RegExp;
  try { re = new RegExp(pattern, opts.ignoreCase ? 'i' : ''); } catch { throw new Error('That is not a valid regular expression.'); }
  const only = opts.glob ? globRe(opts.glob) : null;
  const max = opts.max ?? 200;
  const out: string[] = [];
  for (const path of Object.keys(files).sort()) {
    if (only && !only.test(path)) continue;
    const b = files[path]!;
    if (!isText(b)) continue;
    const lines = text(b).split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (lines[i]!.length > 2000 || !re.test(lines[i]!)) continue;
      out.push(`${path}:${i + 1}: ${lines[i]!.slice(0, 300)}`);
      if (out.length >= max) return `${out.join('\n')}\n…more matches not shown`;
    }
  }
  return out.join('\n') || 'No matches.';
}

export function listFiles(files: Files, dir = ''): string {
  const prefix = dir ? `${cleanPath(dir)}/` : '';
  const names = new Set<string>();
  for (const p of Object.keys(files)) {
    if (!p.startsWith(prefix)) continue;
    const rest = p.slice(prefix.length);
    const i = rest.indexOf('/');
    names.add(i < 0 ? rest : `${rest.slice(0, i)}/`);
  }
  return [...names].sort().join('\n') || '(empty)';
}
