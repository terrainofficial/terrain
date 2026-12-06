import type { Agent, ContextEntry, EncryptedBlob, SyncPullResponse, SyncPushResponse, SyncRecordOut } from '@terrain/shared';
import { nowIso, threeWayMerge } from '@terrain/shared';
import { useSyncExternalStore } from 'react';
import { blobSalt, decryptJson, deriveKey, encryptJson, newSalt, saltB64 } from './e2ee';
import { api, sessionStore } from './session';
import { COLLECTIONS, SYNCED, type CollectionName, type Store, type SyncMeta } from './store';
import { newId } from './ids';

export type SyncStatus = 'signed-out' | 'offline' | 'idle' | 'syncing' | 'synced' | 'conflict' | 'error';
export interface SyncState { status: SyncStatus; lastSync: number | null; pending: number; conflicts: number; error?: string; contextLocked: boolean; rejected: { collection: string; id: string; reason: string }[]; justSynced: number }
type Rec = Record<string, unknown>;

const RUNTIME_AGENT_FIELDS = ['status', 'statusDetail', 'currentTaskId', 'tokens'] as const;

/** What leaves the device: no runtime state, no device-specific location, personal context only as ciphertext. */
export function toPlain(c: CollectionName, rec: Rec): Rec {
  const r = { ...rec };
  if (c === 'agents') for (const f of RUNTIME_AGENT_FIELDS) delete r[f];
  if (c === 'settings') { delete r['approximateLocation']; }
  return r;
}
export function fromPlain(c: CollectionName, remote: Rec, local: Rec | undefined): Rec {
  if (c === 'agents') {
    const l = local as Partial<Agent> | undefined;
    return { ...remote, status: l?.status ?? 'Paused', statusDetail: l?.statusDetail ?? 'Synced from another device — ready', currentTaskId: l?.currentTaskId, tokens: l?.tokens ?? { input: 0, output: 0 } };
  }
  if (c === 'settings') return { ...remote, approximateLocation: (local as { approximateLocation?: unknown } | undefined)?.approximateLocation ?? null };
  return remote;
}

export class SyncEngine {
  private state: SyncState = { status: 'idle', lastSync: null, pending: 0, conflicts: 0, contextLocked: false, rejected: [], justSynced: 0 };
  private listeners = new Set<() => void>();
  private running = false; private again = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private ctxKey: { key: CryptoKey; salt: Uint8Array } | null = null;
  private lockedBlobs = new Map<string, { rev: number; data: Rec; deleted: boolean }>();
  private unsub: (() => void) | null = null;
  private interval: ReturnType<typeof setInterval> | null = null;
  readonly deviceId: string;

  constructor(private store: Store) {
    this.deviceId = localStorage.getItem('terrain.deviceId') ?? (() => { const d = newId(); localStorage.setItem('terrain.deviceId', d); return d; })();
  }
  subscribe = (l: () => void) => { this.listeners.add(l); return () => { this.listeners.delete(l); }; };
  getState = () => this.state;
  private set(p: Partial<SyncState>) { this.state = { ...this.state, ...p }; for (const l of this.listeners) l(); }

  start() {
    this.unsub = this.store.subscribe(() => { this.refreshCounts(); this.queue(1500); });
    addEventListener('online', this.onNet); addEventListener('offline', this.onNet);
    this.interval = setInterval(() => this.queue(0), 60_000);
    this.refreshCounts(); this.queue(800);
  }
  stop() { this.unsub?.(); removeEventListener('online', this.onNet); removeEventListener('offline', this.onNet); if (this.interval) clearInterval(this.interval); if (this.timer) clearTimeout(this.timer); }
  private onNet = () => { this.refreshCounts(); this.queue(300); };
  private refreshCounts() {
    const pending = this.store.pendingCount(), conflicts = this.store.conflictCount();
    const s = this.state.status;
    this.set({ pending, conflicts, status: !navigator.onLine && s !== 'signed-out' ? 'offline' : conflicts && s === 'synced' ? 'conflict' : s });
  }
  queue(ms: number) { if (this.timer) clearTimeout(this.timer); this.timer = setTimeout(() => void this.syncNow(), ms); }

  // ---- context passphrase
  get contextUnlocked() { return !!this.ctxKey; }
  async setupContextPassphrase(pass: string) {
    const salt = newSalt();
    this.ctxKey = { key: await deriveKey(pass, salt), salt };
    await this.store.kv.set('context.salt', saltB64(salt));
    this.set({ contextLocked: false });
    for (const e of this.store.all('context')) { const m = this.store.getMeta('context', e.id); this.store.setMeta('context', e.id, { rev: m?.rev ?? 0, base: m?.base ?? null, dirty: true }); }
    this.queue(0);
  }
  async unlockContext(pass: string): Promise<boolean> {
    let salt: Uint8Array | null = null;
    const saved = await this.store.kv.get<string>('context.salt');
    if (saved) salt = Uint8Array.from(atob(saved), (c) => c.charCodeAt(0));
    else { const first = [...this.lockedBlobs.values()][0]; if (first) salt = blobSalt(first.data as unknown as EncryptedBlob); }
    if (!salt) { await this.setupContextPassphrase(pass); return true; }
    const key = await deriveKey(pass, salt);
    // verify against a stored blob if we have one
    const probe = [...this.lockedBlobs.values()][0];
    if (probe && (await decryptJson(key, `context/${probe.data['id']}`, probe.data as unknown as EncryptedBlob)) === null) return false;
    this.ctxKey = { key, salt };
    await this.store.kv.set('context.salt', saltB64(salt));
    for (const [id, b] of this.lockedBlobs) await this.handleRemote('context', id, { ...b, collection: 'context', id, seq: 0, updatedAt: String(b.data['updatedAt'] ?? '') });
    this.lockedBlobs.clear();
    this.set({ contextLocked: false });
    this.queue(0);
    return true;
  }
  lockContext() { this.ctxKey = null; this.set({ contextLocked: this.store.settings().syncContext }); }

  // ---- wire helpers
  private async toWire(c: CollectionName, rec: Rec): Promise<Rec | null> {
    if (c !== 'context') return toPlain(c, rec);
    if (!this.ctxKey || !this.store.settings().syncContext) return null;
    const blob = await encryptJson(this.ctxKey.key, this.ctxKey.salt, `context/${rec['id']}`, rec);
    return { id: rec['id'], createdAt: rec['createdAt'], updatedAt: rec['updatedAt'], ...blob };
  }
  private async fromWireRemote(c: CollectionName, data: Rec): Promise<Rec | null> {
    if (c !== 'context') return data;
    if (!this.ctxKey) return null;
    return decryptJson<Rec>(this.ctxKey.key, `context/${data['id']}`, data as unknown as EncryptedBlob);
  }

  // ---- main loop
  async syncNow() {
    if (this.running) { this.again = true; return; }
    this.running = true;
    try {
      await this.store.ready;
      const sess = sessionStore.get();
      if (!sess.data?.user) { this.set({ status: sess.reachable ? 'signed-out' : 'idle', error: undefined }); return; }
      if (!navigator.onLine) { this.set({ status: 'offline' }); return; }
      const uid = sess.data.user.id;
      const linked = await this.store.kv.get<string>('sync.userId');
      if (linked && linked !== uid) { this.set({ status: 'error', error: 'This device is linked to a different Terrain account. Switch back to that account, or clear local data in Settings → Data to use this one.' }); return; }
      if (!linked) { await this.adoptLocalData(); await this.store.kv.set('sync.userId', uid); }
      this.set({ status: 'syncing', error: undefined });
      await this.pull(uid);
      await this.push();
      await this.pull(uid);
      const conflicts = this.store.conflictCount();
      this.set({ status: conflicts ? 'conflict' : 'synced', lastSync: Date.now(), pending: this.store.pendingCount(), conflicts, justSynced: Date.now() });
    } catch (e) {
      const offline = !navigator.onLine || e instanceof TypeError;
      this.set({ status: offline ? 'offline' : 'error', error: offline ? undefined : e instanceof Error ? e.message : 'sync failed' });
    } finally {
      this.running = false;
      if (this.again) { this.again = false; this.queue(500); }
    }
  }

  /** First sign-in on this device: every local record becomes an upload candidate. */
  private async adoptLocalData() {
    for (const c of COLLECTIONS) {
      if (!SYNCED.has(c)) continue;
      for (const r of this.store.all(c)) { const m = this.store.getMeta(c, (r as { id: string }).id); if (!m) this.store.setMeta(c, (r as { id: string }).id, { rev: 0, base: null, dirty: true }); }
    }
  }

  private async pull(uid: string) {
    let cursor = (await this.store.kv.get<number>(`sync.cursor.${uid}`)) ?? 0;
    for (let guard = 0; guard < 200; guard++) {
      const page = await api<SyncPullResponse>('GET', `/sync/pull?cursor=${cursor}`);
      for (const r of page.records) await this.handleRemote(r.collection as CollectionName, r.id, r);
      cursor = page.cursor;
      await this.store.kv.set(`sync.cursor.${uid}`, cursor);
      if (!page.more) break;
    }
  }

  private async push() {
    const rejected: SyncState['rejected'] = [];
    const keys = this.store.dirtyKeys();
    const batch: { collection: CollectionName; id: string; baseRev: number; deleted: boolean; data: Rec; plain: Rec }[] = [];
    for (const k of keys) {
      const [c, id] = [k.slice(0, k.indexOf('/')) as CollectionName, k.slice(k.indexOf('/') + 1)];
      const meta = this.store.getMeta(c, id)!;
      const rec = this.store.get(c, id) as Rec | undefined;
      if (meta.deleted) { batch.push({ collection: c, id, baseRev: meta.rev, deleted: true, data: { id, createdAt: nowIso(), updatedAt: nowIso() }, plain: {} }); continue; }
      if (!rec) continue;
      const wire = await this.toWire(c, rec);
      if (!wire) { if (c === 'context') this.set({ contextLocked: this.store.settings().syncContext }); continue; }
      batch.push({ collection: c, id, baseRev: meta.rev, deleted: false, data: wire, plain: toPlain(c, rec) });
    }
    for (let i = 0; i < batch.length; i += 50) {
      const part = batch.slice(i, i + 50);
      const res = await api<SyncPushResponse>('POST', '/sync/push', { deviceId: this.deviceId, records: part.map((b) => ({ collection: b.collection, id: b.id, baseRev: b.baseRev, deleted: b.deleted, data: b.data })) });
      for (const a of res.applied) {
        const b = part.find((p) => p.collection === a.collection && p.id === a.id)!;
        const c = a.collection as CollectionName;
        if (b.deleted) { this.store.setMeta(c, a.id, { rev: a.rev, base: null, dirty: false }, true); continue; }
        const cur = this.store.get(c, a.id) as Rec | undefined;
        const changedSince = cur && cur['updatedAt'] !== b.plain['updatedAt'];
        this.store.setMeta(c, a.id, { rev: a.rev, base: b.plain, dirty: !!changedSince });
      }
      for (const cf of res.conflicts) await this.handleRemote(cf.collection as CollectionName, cf.id, cf.server);
      for (const rj of res.rejected) { rejected.push(rj); this.store.setMeta(rj.collection as CollectionName, rj.id, { ...(this.store.getMeta(rj.collection as CollectionName, rj.id) ?? { rev: 0, base: null }), dirty: false } as SyncMeta); }
    }
    this.set({ rejected });
  }

  private async handleRemote(c: CollectionName, id: string, remote: SyncRecordOut | { rev: number; data: Rec; deleted: boolean; collection?: string; id?: string; seq?: number; updatedAt?: string }) {
    const meta = this.store.getMeta(c, id) ?? { rev: 0, base: null, dirty: false };
    const local = this.store.get(c, id) as Rec | undefined;
    const rev = remote.rev;
    if (remote.deleted && remote.rev === 0 && !local) return; // conflict stub for a record the server never had
    if (remote.deleted) {
      if (!local) { this.store.setMeta(c, id, { rev, base: null, dirty: false }, true); return; }
      if (!meta.dirty) { this.store.applyRemote(c, null, id, { rev, base: null, dirty: false }); return; }
      this.store.setMeta(c, id, { ...meta, conflict: { fields: [], remote: null, remoteRev: rev, remoteDeleted: true } });
      return;
    }
    const plain = await this.fromWireRemote(c, remote.data as Rec);
    if (plain === null) { if (c === 'context') { this.lockedBlobs.set(id, { rev, data: remote.data as Rec, deleted: false }); this.set({ contextLocked: true }); } return; }
    if (!local) {
      if (meta.deleted && meta.dirty) { this.store.setMeta(c, id, { ...meta, conflict: { fields: [], remote: plain, remoteRev: rev, remoteDeleted: false } }); return; }
      this.store.applyRemote(c, fromPlain(c, plain, undefined) as never, id, { rev, base: plain, dirty: false });
      return;
    }
    if (!meta.dirty) { this.store.applyRemote(c, fromPlain(c, plain, local) as never, id, { rev, base: plain, dirty: false }); return; }
    const m = threeWayMerge(meta.base, toPlain(c, local), plain);
    if (m.conflicts.length) { this.store.setMeta(c, id, { ...meta, conflict: { fields: m.conflicts, remote: plain, remoteRev: rev, remoteDeleted: false } }); return; }
    this.store.applyRemote(c, fromPlain(c, m.merged, local) as never, id, { rev, base: plain, dirty: true });
  }

  /** User resolved a conflict from the UI. `mine` keeps local edits (and will overwrite the cloud copy). */
  async resolveConflict(c: CollectionName, id: string, choice: 'mine' | 'theirs') {
    const meta = this.store.getMeta(c, id);
    if (!meta?.conflict) return;
    const cf = meta.conflict;
    if (choice === 'mine') this.store.setMeta(c, id, { rev: cf.remoteRev, base: cf.remote, dirty: true, deleted: cf.remoteDeleted ? false : meta.deleted });
    else if (cf.remote === null) this.store.applyRemote(c, null, id, { rev: cf.remoteRev, base: null, dirty: false });
    else this.store.applyRemote(c, fromPlain(c, cf.remote, this.store.get(c, id) as Rec | undefined) as never, id, { rev: cf.remoteRev, base: cf.remote, dirty: false });
    this.refreshCounts();
    this.queue(100);
  }

  /** Remove the cloud copy of one collection (e.g. the encrypted personal context). Local data is untouched. */
  async deleteCloud(collection?: CollectionName) {
    await api('DELETE', `/sync/data${collection ? `?collection=${collection}` : ''}`);
    for (const [k, m] of this.store.allMeta()) {
      const [c, id] = [k.slice(0, k.indexOf('/')) as CollectionName, k.slice(k.indexOf('/') + 1)];
      if (collection && c !== collection) continue;
      if (this.store.get(c, id)) this.store.setMeta(c, id, { rev: 0, base: null, dirty: false, ...(m.deleted ? {} : {}) });
      else this.store.setMeta(c, id, m, true);
    }
    await this.store.kv.set(`sync.cursor.${sessionStore.get().data?.user?.id ?? ''}`, 0);
  }
}

export function useSyncState(engine: SyncEngine): SyncState { return useSyncExternalStore(engine.subscribe, engine.getState); }
export type { ContextEntry };
