/**
 * Node.js and npm through StackBlitz WebContainers (free for personal and non-commercial use;
 * commercial production use needs a licence). It runs on its own origin, away from Terrain's data.
 */
import type { FileSystemTree, WebContainer } from '@webcontainer/api';
import { LIMITS, SKIP, applyChanges, getRepo, saveRepo, type Files } from './repo';
import type { Store } from '../data/store';

const TIMEOUT = 180_000;
let booted: Promise<WebContainer> | null = null;

export const nodeSupported = () => typeof window !== 'undefined' && window.crossOriginIsolated;

export function toTree(files: Files): FileSystemTree {
  const root: FileSystemTree = {};
  for (const [path, contents] of Object.entries(files)) {
    const parts = path.split('/');
    let dir = root;
    for (const p of parts.slice(0, -1)) {
      const next = (dir[p] ??= { directory: {} });
      if (!('directory' in next)) break;
      dir = next.directory;
    }
    dir[parts.at(-1)!] = { file: { contents } };
  }
  return root;
}

function boot() {
  booted ??= import('@webcontainer/api').then((m) => m.WebContainer.boot({ coep: 'credentialless' }));
  booted.catch(() => { booted = null; });
  return booted;
}

/** Reads the working folder back, leaving out dependencies, git data and very large files. */
async function readTree(wc: WebContainer, root: string, rel = '', out: Files = {}): Promise<Files> {
  for (const e of await wc.fs.readdir(rel ? `${root}/${rel}` : root, { withFileTypes: true })) {
    const path = rel ? `${rel}/${e.name}` : e.name;
    if (SKIP.test(path)) continue;
    if (e.isDirectory()) await readTree(wc, root, path, out);
    else {
      const data = await wc.fs.readFile(`${root}/${path}`);
      if (data.length <= LIMITS.file) out[path] = data;
      if (Object.keys(out).length > LIMITS.count) throw new Error('Too many files to save.');
    }
  }
  return out;
}

/** Empties the folder except installed dependencies, so a deleted file does not come back. */
async function clearTree(wc: WebContainer, root: string) {
  for (const e of await wc.fs.readdir(root, { withFileTypes: true })) {
    if (e.name !== 'node_modules') await wc.fs.rm(`${root}/${e.name}`, { recursive: true, force: true });
  }
}

let queue: Promise<unknown> = Promise.resolve();

/** Runs a shell command in the workspace's repository and saves whatever it changed. One at a time. */
export function runShell(store: Store, wsId: string, command: string, signal: AbortSignal): Promise<string> {
  const next = queue.then(() => shell(store, wsId, command, signal));
  queue = next.catch(() => undefined);
  return next;
}

async function shell(store: Store, wsId: string, command: string, signal: AbortSignal): Promise<string> {
  if (!nodeSupported()) throw new Error('Commands need Chrome, Edge, Arc or Firefox. Safari is not supported yet.');
  if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
  const before = (await getRepo(store, wsId))?.files ?? {};
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('The command timed out after 3 minutes.')), TIMEOUT);
    signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
  });
  let kill = () => {};
  try {
    return await Promise.race([limit, (async () => {
      const wc = await boot();
      const dir = `ws-${wsId.replace(/[^\w-]/g, '')}`;
      await wc.fs.mkdir(dir, { recursive: true });
      await clearTree(wc, dir);
      await wc.mount(toTree(before), { mountPoint: dir });
      const proc = await wc.spawn('jsh', ['-c', command], { cwd: dir });
      kill = () => proc.kill();
      let out = '';
      const piped = proc.output.pipeTo(new WritableStream({ write: (s) => { out = (out + s).slice(-30_000); } })).catch(() => undefined);
      const code = await proc.exit;
      await piped;
      const after = await readTree(wc, dir);
      const repo = await getRepo(store, wsId);
      const { files, changed } = applyChanges(repo?.files ?? {}, before, after);
      if (changed.length && !signal.aborted) await saveRepo(store, { base: {}, ...repo, id: `zip:${wsId}`, name: repo?.name ?? 'project', files, updatedAt: Date.now() });
      const saved = changed.length ? `\n[saved ${changed.length} file change${changed.length > 1 ? 's' : ''}]\n${changed.slice(0, 30).join('\n')}` : '';
      // Strip terminal colour and cursor codes.
      return `${out.replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '').trim()}\n[exit code ${code}]${saved}`;
    })()]);
  } finally {
    clearTimeout(timer);
    kill();
  }
}
