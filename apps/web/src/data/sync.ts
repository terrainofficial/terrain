/**
 * Sync engine: push dirty documents with optimistic concurrency, then pull everything newer than
 * the cursor. Conflicts are merged field-by-field (local wins, the remote value is kept as a
 * conflict record the user can restore). Encrypted collections go through a codec and are skipped
 * entirely while no key is available.
 */
import { MAX_PUSH_OPS, OPT_IN_COLLECTIONS, SYNC_COLLECTIONS, ENCRYPTED_COLLECTIONS, threeWayMerge } from '@terrain/shared';
import type { PullResponse, PushOp, PushResponse, ServerRecord, SyncCollection } from '@terrain/shared';
import { api } from '../lib/api';
import { newId } from './ids';
import type { Conflict, Doc, Store } from './store';

export interface Codec {
  /** null while locked / disabled: the collection is neither pushed nor applied. */
  ready(col: SyncCollection): boolean;
  encode(col: SyncCollection, doc: Doc): Promise<Record<string, unknown>>;
  decode(col: SyncCollection, data: Record<string, unknown>): Promise<Doc | null>;
}

export type SyncPhase = 'signed-out' | 'idle' | 'syncing' | 'synced' | 'offline' | 'error';
export interface SyncState { phase: SyncPhase; lastSync: number | null; pending: number; conflicts: number; error?: string }

export class SyncEngine {
  state: SyncState = { phase: 'signed-out', lastSync: null, pending: 0, conflicts: 0 };
  private listeners = new Set<() => void>();
  private running: Promise<void> | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private unsub: (() => void)[] = [];

  constructor(private store: Store, private opts: { enabled: () => boolean; optIn: (c: SyncCollection) => boolean; codec?: Codec }) {}

  start() {
    this.unsub.push(this.store.subscribe('dirty', () => this.schedule(1200)));
    const on = () => this.schedule(200);
    addEventListener('online', on);
    const iv = setInterval(() => this.schedule(0), 30_000);
    this.unsub.push(() => { removeEventListener('online', on); clearInterval(iv); });
    this.set({ pending: this.store.pendingCount() });
    this.schedule(300);
  }
  stop() { this.unsub.forEach((f) => f()); this.unsub = []; clearTimeout(this.timer); }
  subscribe(cb: () => void) { this.listeners.add(cb); return () => this.listeners.delete(cb); }
  private set(p: Partial<SyncState>) { this.state = { ...this.state, ...p }; this.listeners.forEach((l) => l()); }
  private schedule(ms: number) { clearTimeout(this.timer); this.timer = setTimeout(() => void this.syncNow(), ms); }

  private allowed(col: SyncCollection) {
    if (OPT_IN_COLLECTIONS.includes(col) && !this.opts.optIn(col)) return false;
    if (ENCRYPTED_COLLECTIONS.includes(col)) return !!this.opts.codec?.ready(col);
    return true;
  }

  syncNow(): Promise<void> {
    if (this.running) return this.running;
    this.running = this.run().finally(() => { this.running = null; });
    return this.running;
  }

  private async run() {
    if (!this.opts.enabled()) { this.set({ phase: 'signed-out', pending: this.store.pendingCount() }); return; }
    if (!navigator.onLine) { this.set({ phase: 'offline', pending: this.store.pendingCount() }); return; }
    this.set({ phase: 'syncing', error: undefined });
    try {
      for (let round = 0; round < 4; round++) {
        const pushed = await this.push();
        await this.pull();
        if (!pushed) break; // nothing left that could conflict again
      }
      await this.store.flush();
      const pending = this.store.dirtyMetas().filter((m) => this.allowed(m.collection)).length;
      this.set({ phase: pending ? 'idle' : 'synced', lastSync: Date.now(), pending: this.store.pendingCount(), conflicts: (await this.store.plainAll<Conflict>('conflicts')).filter((c) => !c.resolved).length });
    } catch (e) {
      const offline = e instanceof TypeError || !navigator.onLine;
      this.set({ phase: offline ? 'offline' : 'error', error: offline ? undefined : String((e as Error).message ?? e), pending: this.store.pendingCount() });
    }
  }

  /** Returns true when a conflict forced a re-push. */
  private async push(): Promise<boolean> {
    const dirty = this.store.dirtyMetas().filter((m) => this.allowed(m.collection));
    let again = false;
    for (let i = 0; i < dirty.length; i += MAX_PUSH_OPS) {
      const batch = dirty.slice(i, i + MAX_PUSH_OPS);
      const sent = new Map<string, { updatedAt: number; data: Record<string, unknown> }>();
      const ops: PushOp[] = [];
      for (const m of batch) {
        const doc = this.store.getRaw(m.collection, m.id);
        if (!doc) continue;
        const data = ENCRYPTED_COLLECTIONS.includes(m.collection) ? await this.opts.codec!.encode(m.collection, doc) : { ...doc };
        sent.set(m.key, { updatedAt: doc.updatedAt, data: { ...doc } });
        ops.push({ collection: m.collection, id: m.id, baseVersion: m.serverVersion, deleted: !!doc.deletedAt, updatedAt: doc.updatedAt, data });
      }
      if (!ops.length) continue;
      const res = await api<PushResponse>('/api/sync/push', { method: 'POST', json: { ops } });
      for (const r of res.results) {
        const key = `${r.collection}/${r.id}`;
        const s = sent.get(key);
        const col = r.collection as SyncCollection;
        if (r.status === 'ok' && s) this.store.markSynced(col, r.id, r.version, s.data, s.updatedAt);
        else if (r.status === 'conflict') { await this.merge(col, r.server); again = true; }
        else if (r.status === 'rejected') await this.diag('sync.rejected', { key, reason: r.reason });
      }
    }
    return again;
  }

  private async pull() {
    let cursor = (await this.store.kvGet<number>('sync.cursor')) ?? 0;
    for (;;) {
      const page = await api<PullResponse>(`/api/sync/pull?since=${cursor}&limit=300`);
      for (const rec of page.records) {
        if (!SYNC_COLLECTIONS.includes(rec.collection) || !this.allowed(rec.collection)) continue;
        await this.apply(rec);
      }
      // Advance past records of locked collections only if nothing in the page was held back for them.
      const held = page.records.some((r) => !this.allowed(r.collection));
      if (!held) { cursor = page.cursor; await this.store.kvSet('sync.cursor', cursor); }
      if (!page.hasMore || held) break;
    }
  }

  private async decode(rec: ServerRecord): Promise<Doc | null> {
    if (ENCRYPTED_COLLECTIONS.includes(rec.collection)) return this.opts.codec!.decode(rec.collection, rec.data);
    return { ...(rec.data as Doc), id: rec.id };
  }

  private async apply(rec: ServerRecord) {
    const col = rec.collection;
    const meta = this.store.meta(col, rec.id);
    if (meta && rec.version <= meta.serverVersion && !meta.dirty) return;
    if (meta?.dirty) { await this.merge(col, rec); return; }
    const doc = await this.decode(rec);
    if (!doc) return;
    if (rec.deleted && !doc.deletedAt) doc.deletedAt = rec.updatedAt;
    this.store.put(col, doc, { remote: { version: rec.version, data: { ...doc } } });
  }

  private async merge(col: SyncCollection, rec: ServerRecord) {
    const local = this.store.getRaw(col, rec.id);
    const remote = await this.decode(rec);
    if (!remote) return;
    if (rec.deleted && !remote.deletedAt) remote.deletedAt = rec.updatedAt;
    if (!local) { this.store.put(col, remote, { remote: { version: rec.version, data: { ...remote } } }); return; }
    const base = this.store.meta(col, rec.id)?.base;
    const { merged, conflicts } = threeWayMerge(base, local, remote);
    for (const c of conflicts) {
      const rec2: Conflict = { id: newId('cf'), collection: col, docId: rec.id, field: c.field, local: c.local, remote: c.remote, at: Date.now() };
      await this.store.plainPut('conflicts', rec2);
    }
    this.store.rebase(col, merged as Doc, rec.version, { ...remote });
  }

  private async diag(kind: string, payload: unknown) {
    await this.store.plainPut('diagnostics', { ts: Date.now(), kind, payload });
  }
}
