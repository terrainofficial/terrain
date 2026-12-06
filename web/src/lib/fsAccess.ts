/**
 * Workspace folder access through the File System Access API (Chromium browsers).
 * The user picks a folder; the handle is stored in IndexedDB. Agents can only reach paths inside it.
 */
import { Database } from './idb';

type DirHandle = FileSystemDirectoryHandle;
declare global { interface Window { showDirectoryPicker?: (o?: { mode?: 'read' | 'readwrite' }) => Promise<FileSystemDirectoryHandle> } }

export const fsSupported = () => typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function';

export class FsAccess {
  private db: Database;
  constructor(name = 'terrain-fs', idb?: IDBFactory) { this.db = new Database(name, ['handles'], idb); }
  async pick(workspaceId: string): Promise<string> {
    if (!fsSupported()) throw new Error('Your browser does not support the File System Access API. Use a Chromium-based browser, or the Terrain Bridge (planned).');
    const h = await window.showDirectoryPicker!({ mode: 'readwrite' });
    await this.db.store('handles').set(workspaceId, h);
    return h.name;
  }
  async name(workspaceId: string): Promise<string | null> { return ((await this.db.store<DirHandle>('handles').get(workspaceId)) as DirHandle | undefined)?.name ?? null; }
  async forget(workspaceId: string) { await this.db.store('handles').del(workspaceId); }
  private async root(workspaceId: string, write: boolean): Promise<DirHandle> {
    const h = await this.db.store<DirHandle>('handles').get(workspaceId);
    if (!h) throw new Error('No folder is attached to this workspace. Attach one in Workspaces → Folder.');
    const mode = write ? 'readwrite' : 'read';
    const q = (h as unknown as { queryPermission(o: { mode: string }): Promise<string> }).queryPermission;
    if (q && (await q.call(h, { mode })) !== 'granted') {
      const r = await (h as unknown as { requestPermission(o: { mode: string }): Promise<string> }).requestPermission({ mode });
      if (r !== 'granted') throw new Error('Folder permission was not granted by the browser.');
    }
    return h;
  }
  /** Reject absolute paths and traversal; returns clean segments. */
  static segments(path: string): string[] {
    const parts = path.replace(/\\/g, '/').split('/').filter((p) => p && p !== '.');
    if (path.startsWith('/') || /^[a-zA-Z]:/.test(path) || parts.some((p) => p === '..')) throw new Error('Path must be relative to the workspace folder and may not contain "..".');
    return parts;
  }
  private async dir(root: DirHandle, segs: string[], create = false): Promise<DirHandle> {
    let d = root;
    for (const s of segs) d = await d.getDirectoryHandle(s, { create });
    return d;
  }
  async list(workspaceId: string, path: string) {
    const segs = FsAccess.segments(path);
    const d = await this.dir(await this.root(workspaceId, false), segs);
    const out: { name: string; kind: 'file' | 'directory' }[] = [];
    for await (const [name, h] of (d as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries()) out.push({ name, kind: h.kind });
    return out.sort((a, b) => a.name.localeCompare(b.name)).slice(0, 500);
  }
  async read(workspaceId: string, path: string, maxBytes = 200_000) {
    const segs = FsAccess.segments(path);
    const name = segs.pop();
    if (!name) throw new Error('A file path is required.');
    const d = await this.dir(await this.root(workspaceId, false), segs);
    const f = await (await d.getFileHandle(name)).getFile();
    const text = await f.slice(0, maxBytes).text();
    return { text, truncated: f.size > maxBytes, size: f.size };
  }
  async write(workspaceId: string, path: string, content: string) {
    const segs = FsAccess.segments(path);
    const name = segs.pop();
    if (!name) throw new Error('A file path is required.');
    const d = await this.dir(await this.root(workspaceId, true), segs, true);
    const w = await (await d.getFileHandle(name, { create: true })).createWritable();
    await w.write(content); await w.close();
    return { bytes: new Blob([content]).size };
  }
}
