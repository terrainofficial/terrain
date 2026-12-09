/** Reads commits from the `.git` folder inside an uploaded zip, without writing anything. */
import { Buffer } from 'buffer';
import type { Commit } from './gitgraph';
import type { Files } from './repo';

const missing = (p: string) => Object.assign(new Error(`ENOENT: ${p}`), { code: 'ENOENT' });
const norm = (p: string) => p.split('/').filter((x) => x && x !== '.').join('/');

/** The small read-only part of a filesystem that isomorphic-git needs. `files` are paths inside .git. */
function memoryFs(files: Files) {
  const dirs = new Map<string, Set<string>>([['', new Set()]]);
  for (const path of Object.keys(files)) {
    const parts = path.split('/');
    for (let i = 0; i < parts.length; i++) {
      const parent = parts.slice(0, i).join('/');
      if (!dirs.has(parent)) dirs.set(parent, new Set());
      dirs.get(parent)!.add(parts[i]!);
    }
  }
  const stat = async (p: string) => {
    const k = norm(p), file = files[k];
    if (!file && !dirs.has(k)) throw missing(p);
    return { isFile: () => !!file, isDirectory: () => !file, isSymbolicLink: () => false, size: file?.length ?? 0, mode: file ? 0o100644 : 0o040000, mtimeMs: 0, ctimeMs: 0, uid: 0, gid: 0, dev: 0, ino: 0 };
  };
  const refuse = async () => { throw new Error('read-only'); };
  return {
    promises: {
      readFile: async (p: string, opts?: string | { encoding?: string }) => {
        const f = files[norm(p)];
        if (!f) throw missing(p);
        const enc = typeof opts === 'string' ? opts : opts?.encoding;
        return enc ? new TextDecoder().decode(f) : Buffer.from(f);
      },
      readdir: async (p: string) => { const d = dirs.get(norm(p)); if (!d) throw missing(p); return [...d]; },
      stat, lstat: stat, writeFile: refuse, unlink: refuse, mkdir: refuse, rmdir: refuse, readlink: refuse, symlink: refuse,
    },
  };
}

export async function readHistory(gitFiles: Files, depth = 500): Promise<Commit[]> {
  (globalThis as { Buffer?: typeof Buffer }).Buffer ??= Buffer;
  const git = await import('isomorphic-git');
  const fs = memoryFs(gitFiles);
  const gitdir = '/';
  const refs: { ref: string; label: string }[] = [];
  const current = await git.currentBranch({ fs, gitdir }).catch(() => undefined);
  for (const b of await git.listBranches({ fs, gitdir }).catch(() => [])) refs.push({ ref: `refs/heads/${b}`, label: b === current ? `HEAD → ${b}` : b });
  for (const b of await git.listBranches({ fs, gitdir, remote: 'origin' }).catch(() => [])) if (b !== 'HEAD') refs.push({ ref: `refs/remotes/origin/${b}`, label: `origin/${b}` });
  for (const t of await git.listTags({ fs, gitdir }).catch(() => [])) refs.push({ ref: `refs/tags/${t}`, label: `tag: ${t}` });
  if (!current) refs.push({ ref: 'HEAD', label: 'HEAD' });
  const all = new Map<string, Commit>();
  const cache = {};
  for (const { ref, label } of refs.slice(0, 30)) {
    const log = await git.log({ fs, gitdir, ref, depth, cache }).catch(() => []);
    for (const e of log) {
      if (!all.has(e.oid)) all.set(e.oid, { oid: e.oid, parents: e.commit.parent, message: e.commit.message.split('\n')[0] ?? '', author: e.commit.author.name, date: e.commit.author.timestamp * 1000, refs: [] });
    }
    if (log[0]) all.get(log[0].oid)!.refs.push(label);
  }
  return [...all.values()].sort((a, b) => b.date - a.date).slice(0, 1000);
}
