/**
 * Local-first document store. IndexedDB is the source of truth; every collection is also
 * held in memory (documents are small) so reads are synchronous and React can subscribe
 * cheaply. Writes update memory immediately and persist on a serial queue, then notify
 * other tabs over a BroadcastChannel.
 */
import { SYNC_COLLECTIONS, type SyncCollection } from '@terrain/shared';
import { openDb, reqP, txDone, type PlainStore } from './db';
import { monotonicNow } from './ids';

export interface Doc {
  id: string;
  updatedAt: number;
  createdAt?: number;
  deletedAt?: number;
  [k: string]: unknown;
}
export interface SyncMeta {
  key: string; // `${collection}/${id}`
  collection: SyncCollection;
  id: string;
  serverVersion: number;
  base?: Record<string, unknown>;
  dirty: boolean;
}
export interface Conflict {
  id: string;
  collection: SyncCollection;
  docId: string;
  field: string;
  local: unknown;
  remote: unknown;
  at: number;
  resolved?: boolean;
}

type Listener = () => void;

export class Store {
  readonly principal: string;
  private db!: IDBDatabase;
  private docs = new Map<SyncCollection, Map<string, Doc>>();
  private snaps = new Map<SyncCollection, { v: number; list: Doc[] }>();
  private versions = new Map<string, number>();
  private listeners = new Map<string, Set<Listener>>();
  private metaMap = new Map<string, SyncMeta>();
  private chain: Promise<unknown> = Promise.resolve();
  private channel?: BroadcastChannel;
  private closed = false;

  constructor(principal: string) {
    this.principal = principal;
  }

  static async open(principal: string): Promise<Store> {
    const s = new Store(principal);
    s.db = await openDb(principal);
    await s.loadAll();
    if (typeof BroadcastChannel !== 'undefined') {
      s.channel = new BroadcastChannel(`terrain:${principal}`);
      s.channel.onmessage = (e) => { if (!s.closed) void s.reloadFromOther(e.data as { col: string }); };
    }
    return s;
  }

  private async loadAll() {
    const tx = this.db.transaction([...SYNC_COLLECTIONS, 'syncmeta'], 'readonly');
    await Promise.all(
      SYNC_COLLECTIONS.map(async (c) => {
        const rows = (await reqP(tx.objectStore(c).getAll())) as Doc[];
        this.docs.set(c, new Map(rows.map((d) => [d.id, d])));
      }),
    );
    const metas = (await reqP(tx.objectStore('syncmeta').getAll())) as SyncMeta[];
    this.metaMap = new Map(metas.map((m) => [m.key, m]));
  }

  private async reloadFromOther(msg: { col: string }) {
    const col = msg.col as SyncCollection | 'syncmeta';
    if (col === 'syncmeta') {
      const metas = (await reqP(this.db.transaction('syncmeta').objectStore('syncmeta').getAll())) as SyncMeta[];
      this.metaMap = new Map(metas.map((m) => [m.key, m]));
      return;
    }
    if (!SYNC_COLLECTIONS.includes(col as SyncCollection)) { this.emit(col); return; }
    const rows = (await reqP(this.db.transaction(col).objectStore(col).getAll())) as Doc[];
    this.docs.set(col as SyncCollection, new Map(rows.map((d) => [d.id, d])));
    this.bump(col);
  }

  close() {
    this.closed = true;
    this.channel?.close();
    this.db.close();
  }

  // ---------------------------------------------------------------- reactivity
  subscribe(key: string, cb: Listener): () => void {
    let s = this.listeners.get(key);
    if (!s) this.listeners.set(key, (s = new Set()));
    s.add(cb);
    return () => s!.delete(cb);
  }
  private emit(key: string) {
    this.listeners.get(key)?.forEach((cb) => cb());
  }
  private bump(col: string) {
    this.versions.set(col, (this.versions.get(col) ?? 0) + 1);
    this.emit(col);
    this.emit('*');
  }
  version(col: string) {
    return this.versions.get(col) ?? 0;
  }

  // ---------------------------------------------------------------- queue
  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.chain.then(fn, fn);
    this.chain = p.catch(() => undefined);
    return p;
  }
  flush(): Promise<unknown> {
    return this.chain;
  }

  // ---------------------------------------------------------------- reads
  get<T extends Doc = Doc>(col: SyncCollection, id: string): T | undefined {
    const d = this.docs.get(col)?.get(id);
    return d && !d.deletedAt ? (d as T) : undefined;
  }
  /** Include tombstones (sync needs them). */
  getRaw(col: SyncCollection, id: string): Doc | undefined {
    return this.docs.get(col)?.get(id);
  }
  /** Immutable snapshot of live documents; identity is stable until the collection changes. */
  list<T extends Doc = Doc>(col: SyncCollection): T[] {
    const v = this.version(col);
    const cached = this.snaps.get(col);
    if (cached && cached.v === v) return cached.list as T[];
    const list = [...(this.docs.get(col)?.values() ?? [])].filter((d) => !d.deletedAt);
    this.snaps.set(col, { v, list });
    return list as T[];
  }
  rawList(col: SyncCollection): Doc[] {
    return [...(this.docs.get(col)?.values() ?? [])];
  }

  // ---------------------------------------------------------------- writes
  /** Insert or replace a document; marks it dirty for sync. */
  put<T extends Doc>(col: SyncCollection, doc: T, opts: { remote?: { version: number; data: Record<string, unknown> }; touch?: boolean } = {}): T {
    const next = { ...doc } as T;
    if (!opts.remote && opts.touch !== false) next.updatedAt = monotonicNow();
    if (!next.createdAt) next.createdAt = next.updatedAt;
    let m = this.docs.get(col);
    if (!m) this.docs.set(col, (m = new Map()));
    m.set(next.id, next);
    this.bump(col);
    const key = `${col}/${next.id}`;
    const prev = this.metaMap.get(key);
    const meta: SyncMeta = opts.remote
      ? { key, collection: col, id: next.id, serverVersion: opts.remote.version, base: opts.remote.data, dirty: false }
      : { key, collection: col, id: next.id, serverVersion: prev?.serverVersion ?? 0, base: prev?.base, dirty: true };
    this.metaMap.set(key, meta);
    void this.enqueue(async () => {
      const tx = this.db.transaction([col, 'syncmeta'], 'readwrite');
      tx.objectStore(col).put(next);
      tx.objectStore('syncmeta').put(meta);
      await txDone(tx);
      this.channel?.postMessage({ col });
      this.channel?.postMessage({ col: 'syncmeta' });
    });
    if (!opts.remote) this.emit('dirty');
    return next;
  }

  /** Store a merged document that must be pushed again, based on a newer server version. */
  rebase<T extends Doc>(col: SyncCollection, doc: T, serverVersion: number, base: Record<string, unknown>): T {
    const next = { ...doc } as T;
    let m = this.docs.get(col);
    if (!m) this.docs.set(col, (m = new Map()));
    m.set(next.id, next);
    this.bump(col);
    const key = `${col}/${next.id}`;
    const meta: SyncMeta = { key, collection: col, id: next.id, serverVersion, base, dirty: true };
    this.metaMap.set(key, meta);
    void this.enqueue(async () => {
      const tx = this.db.transaction([col, 'syncmeta'], 'readwrite');
      tx.objectStore(col).put(next);
      tx.objectStore('syncmeta').put(meta);
      await txDone(tx);
      this.channel?.postMessage({ col });
    });
    return next;
  }

  /** Soft delete: a tombstone is kept so the deletion reaches other devices. */
  remove(col: SyncCollection, id: string) {
    const d = this.docs.get(col)?.get(id);
    if (!d || d.deletedAt) return;
    this.put(col, { ...d, deletedAt: monotonicNow() });
  }

  /** Mark a synced record as clean (after a successful push). */
  markSynced(col: SyncCollection, id: string, version: number, data: Record<string, unknown>, onlyIfUpdatedAt?: number) {
    const key = `${col}/${id}`;
    const d = this.docs.get(col)?.get(id);
    const stillSame = onlyIfUpdatedAt === undefined || d?.updatedAt === onlyIfUpdatedAt;
    const meta: SyncMeta = { key, collection: col, id, serverVersion: version, base: data, dirty: !stillSame };
    this.metaMap.set(key, meta);
    void this.enqueue(async () => {
      const tx = this.db.transaction('syncmeta', 'readwrite');
      tx.objectStore('syncmeta').put(meta);
      await txDone(tx);
    });
  }
  meta(col: SyncCollection, id: string) {
    return this.metaMap.get(`${col}/${id}`);
  }
  dirtyMetas(): SyncMeta[] {
    return [...this.metaMap.values()].filter((m) => m.dirty);
  }
  pendingCount() {
    return this.dirtyMetas().length;
  }
  /** Forget every sync association (used when signing out of an account that owns this DB). */
  async clearSyncState() {
    this.metaMap.clear();
    await this.enqueue(async () => {
      const tx = this.db.transaction(['syncmeta'], 'readwrite');
      tx.objectStore('syncmeta').clear();
      await txDone(tx);
    });
  }

  // ---------------------------------------------------------------- plain stores
  async plainGet<T>(store: PlainStore, key: IDBValidKey): Promise<T | undefined> {
    return (await reqP(this.db.transaction(store).objectStore(store).get(key))) as T | undefined;
  }
  async plainAll<T>(store: PlainStore): Promise<T[]> {
    return (await reqP(this.db.transaction(store).objectStore(store).getAll())) as T[];
  }
  plainPut(store: PlainStore, value: unknown, key?: IDBValidKey): Promise<void> {
    return this.enqueue(async () => {
      const tx = this.db.transaction(store, 'readwrite');
      tx.objectStore(store).put(value, key);
      await txDone(tx);
      this.bump(`plain:${store}`);
    });
  }
  plainDelete(store: PlainStore, key: IDBValidKey): Promise<void> {
    return this.enqueue(async () => {
      const tx = this.db.transaction(store, 'readwrite');
      tx.objectStore(store).delete(key);
      await txDone(tx);
      this.bump(`plain:${store}`);
    });
  }
  async kvGet<T>(key: string): Promise<T | undefined> {
    return (await this.plainGet<{ key: string; value: T }>('kv', key))?.value;
  }
  kvSet(key: string, value: unknown) {
    return this.plainPut('kv', { key, value });
  }
  kvDelete(key: string) {
    return this.plainDelete('kv', key);
  }
  async kvList(): Promise<{ key: string; value: unknown }[]> {
    return this.plainAll('kv');
  }

  /** Remove every local document of one collection permanently (e.g. "clear all context"). */
  async purgeCollection(col: SyncCollection) {
    for (const d of this.rawList(col)) {
      if (!d.deletedAt) this.remove(col, d.id);
    }
  }

  /** Wipe the entire local database. Irreversible. */
  async wipe() {
    for (const c of SYNC_COLLECTIONS) this.docs.set(c, new Map());
    this.metaMap.clear();
    await this.enqueue(async () => {
      const names = [...SYNC_COLLECTIONS, 'syncmeta', 'kv', 'conflicts', 'diagnostics', 'handles'] as const;
      const tx = this.db.transaction([...names], 'readwrite');
      for (const n of names) tx.objectStore(n).clear();
      await txDone(tx);
    });
    for (const c of SYNC_COLLECTIONS) this.bump(c);
    this.emit('plain:kv');
  }

  /** Complete JSON export of everything stored locally. */
  async exportAll() {
    const out: Record<string, unknown> = { format: 'terrain-local-export/1', exportedAt: new Date().toISOString() };
    for (const c of SYNC_COLLECTIONS) out[c] = this.rawList(c).filter((d) => !d.deletedAt);
    out.conflicts = await this.plainAll('conflicts');
    return out;
  }
}
