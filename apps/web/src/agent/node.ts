/**
 * Node.js and npm through StackBlitz WebContainers (free for personal and non-commercial use;
 * commercial production use needs a licence). It runs on its own origin, away from Terrain's data.
 */
import type { FileSystemTree, WebContainer } from '@webcontainer/api';
import type { Files } from './repo';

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

export async function runNode(command: string, files: Files, signal: AbortSignal): Promise<string> {
  if (!nodeSupported()) throw new Error('Node.js needs Chrome, Edge, Arc or Firefox. Safari is not supported yet.');
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('The command timed out after 3 minutes.')), TIMEOUT);
    signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
  });
  let kill = () => {};
  try {
    return await Promise.race([limit, (async () => {
      const wc = await boot();
      await wc.mount(toTree(files));
      const proc = await wc.spawn('jsh', ['-c', command]);
      kill = () => proc.kill();
      let out = '';
      const piped = proc.output.pipeTo(new WritableStream({ write: (s) => { out = (out + s).slice(-30_000); } })).catch(() => undefined);
      const code = await proc.exit;
      await piped;
      // Strip terminal colour and cursor codes.
      return `${out.replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '').trim()}\n[exit code ${code}]`;
    })()]);
  } finally {
    clearTimeout(timer);
    kill();
  }
}
