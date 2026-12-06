import { useSyncExternalStore } from 'react';
import type { ActivityEvent, Agent, Approval, ContextEntry, McpServerConfig, Message, Settings, SyncCollection, Task, Workspace } from '@terrain/shared';
import { defaultPolicy, nowIso } from '@terrain/shared';
import { Database } from './idb';
import { newId } from './ids';

export interface Collections {
  workspaces: Workspace; agents: Agent; tasks: Task; messages: Message; mcpServers: McpServerConfig;
  approvals: Approval; activity: ActivityEvent; context: ContextEntry; settings: Settings;
}
export type CollectionName = keyof Collections;
export const COLLECTIONS: CollectionName[] = ['workspaces', 'agents', 'tasks', 'messages', 'mcpServers', 'approvals', 'activity', 'context', 'settings'];
/** Which collections participate in cloud sync (context is encrypted client-side first). */
export const SYNCED: ReadonlySet<CollectionName> = new Set<SyncCollection>(['workspaces', 'agents', 'tasks', 'messages', 'mcpServers', 'settings', 'context']);

export interface SyncMeta {
  rev: number;
  /** last server copy both sides agreed on (wire format) */
  base: Record<string, unknown> | null;
  dirty: boolean;
  deleted?: boolean;
  conflict?: { fields: { field: string; local: unknown; remote: unknown }[]; remote: Record<string, unknown> | null; remoteRev: number; remoteDeleted: boolean };
}
const META_STORE = 'syncmeta', KV_STORE = 'kv';
const metaKey = (c: string, id: string) => `${c}/${id}`;

export const DEFAULT_SETTINGS_ID = 'settings';
export function defaultSettings(): Settings {
  const t = nowIso();
  return {
    id: DEFAULT_SETTINGS_ID, createdAt: t, updatedAt: t, quality: 'auto', telemetry: { errors: false, performance: false },
    contextEnabled: true, deriveContext: false, syncContext: false, approximateLocation: null, reducedMotion: 'system', onboarded: false, defaultPolicy: defaultPolicy(),
  };
}

type Listener = () => void;
export class Store {
  private data = new Map<CollectionName, Map<string, unknown>>();
  private meta = new Map<string, SyncMeta>();
  private listeners = new Set<Listener>();
  private pending: { store: string; key: string; value?: unknown; del?: boolean }[] = [];
  private flushing: Promise<void> | null = null;
  private version = 0;
  private db: Database | null = null;
  readonly ready: Promise<void>;
  readonly kv = { get: async <T,>(k: string): Promise<T | undefined> => (this.db ? ((await this.db.store(KV_STORE).get(k)) as T | undefined) : this.mem.get(k) as T | undefined), set: async (k: string, v: unknown) => { if (this.db) await this.db.store(KV_STORE).set(k, v); else this.mem.set(k, v); } };
  private mem = new Map<string, unknown>();

  constructor(readonly opts: { persist: boolean; dbName?: string; idb?: IDBFactory } = { persist: true }) {
    for (const c of COLLECTIONS) this.data.set(c, new Map());
    this.ready = opts.persist ? this.load() : Promise.resolve();
  }

  private async load() {
    this.db = new Database(this.opts.dbName ?? 'terrain', [...COLLECTIONS, META_STORE, KV_STORE], this.opts.idb);
    await Promise.all(COLLECTIONS.map(async (c) => { for (const [k, v] of await this.db!.store(c).all()) this.data.get(c)!.set(k, v); }));
    for (const [k, v] of await this.db.store<SyncMeta>(META_STORE).all()) this.meta.set(k, v);
    this.bump();
  }

  // ---- subscription
  subscribe = (l: Listener) => { this.listeners.add(l); return () => { this.listeners.delete(l); }; };
  getVersion = () => this.version;
  private bump() { this.version++; for (const l of this.listeners) l(); }

  // ---- reads
  all<K extends CollectionName>(c: K): Collections[K][] { return [...this.data.get(c)!.values()] as Collections[K][]; }
  get<K extends CollectionName>(c: K, id: string): Collections[K] | undefined { return this.data.get(c)!.get(id) as Collections[K] | undefined; }
  settings(): Settings { return this.get('settings', DEFAULT_SETTINGS_ID) ?? defaultSettings(); }
  getMeta(c: CollectionName, id: string): SyncMeta | undefined { return this.meta.get(metaKey(c, id)); }
  allMeta(): [string, SyncMeta][] { return [...this.meta]; }

  // ---- writes
  create<K extends CollectionName>(c: K, rec: Omit<Collections[K], 'id' | 'createdAt' | 'updatedAt'> & { id?: string }): Collections[K] {
    const t = nowIso();
    const full = { ...rec, id: rec.id ?? newId(), createdAt: t, updatedAt: t } as unknown as Collections[K];
    this.write(c, full, true);
    return full;
  }
  put<K extends CollectionName>(c: K, rec: Collections[K], opts: { touch?: boolean; sync?: boolean } = {}) {
    const r = (opts.touch === false ? rec : { ...rec, updatedAt: nowIso() }) as Collections[K];
    this.write(c, r, opts.sync !== false);
    return r;
  }
  patch<K extends CollectionName>(c: K, id: string, partial: Partial<Collections[K]>, opts: { touch?: boolean; sync?: boolean } = {}): Collections[K] | undefined {
    const cur = this.get(c, id);
    if (!cur) return undefined;
    return this.put(c, { ...cur, ...partial } as Collections[K], opts);
  }
  saveSettings(partial: Partial<Settings>) { return this.put('settings', { ...this.settings(), ...partial }); }
  remove(c: CollectionName, id: string) {
    this.data.get(c)!.delete(id);
    this.pending.push({ store: c, key: id, del: true });
    if (SYNCED.has(c)) {
      const k = metaKey(c, id);
      const m = this.meta.get(k);
      if (m && m.rev > 0) { const nm: SyncMeta = { ...m, dirty: true, deleted: true }; this.meta.set(k, nm); this.pending.push({ store: META_STORE, key: k, value: nm }); }
      else { this.meta.delete(k); this.pending.push({ store: META_STORE, key: k, del: true }); }
    }
    this.schedule(); this.bump();
  }
  /** Apply a record received from the server without marking it dirty. */
  applyRemote<K extends CollectionName>(c: K, rec: Collections[K] | null, id: string, meta: SyncMeta) {
    if (rec) this.data.get(c)!.set(id, rec); else this.data.get(c)!.delete(id);
    this.pending.push(rec ? { store: c, key: id, value: rec } : { store: c, key: id, del: true });
    this.setMeta(c, id, meta, rec === null && !meta.dirty);
    this.schedule(); this.bump();
  }
  setMeta(c: CollectionName, id: string, m: SyncMeta, drop = false) {
    const k = metaKey(c, id);
    if (drop) { this.meta.delete(k); this.pending.push({ store: META_STORE, key: k, del: true }); }
    else { this.meta.set(k, m); this.pending.push({ store: META_STORE, key: k, value: m }); }
    this.schedule(); this.bump();
  }

  private write(c: CollectionName, rec: unknown, sync: boolean) {
    const id = (rec as { id: string }).id;
    this.data.get(c)!.set(id, rec);
    this.pending.push({ store: c, key: id, value: rec });
    if (sync && SYNCED.has(c)) {
      const k = metaKey(c, id);
      const m = this.meta.get(k) ?? { rev: 0, base: null, dirty: true };
      const nm: SyncMeta = { ...m, dirty: true, deleted: false };
      this.meta.set(k, nm); this.pending.push({ store: META_STORE, key: k, value: nm });
    }
    this.schedule(); this.bump();
  }

  private schedule() {
    if (!this.db || this.flushing) return;
    this.flushing = Promise.resolve().then(async () => {
      const ops = this.pending; this.pending = [];
      try { await this.db!.batch(ops); } catch (e) { console.error('local persistence failed', e); }
      this.flushing = null;
      if (this.pending.length) this.schedule();
    });
  }
  async flush() { while (this.flushing) await this.flushing; }

  /** Delete everything stored on this device. */
  async clearAll() {
    await this.flush();
    for (const c of COLLECTIONS) this.data.get(c)!.clear();
    this.meta.clear();
    if (this.db) { await Promise.all([...COLLECTIONS, META_STORE, KV_STORE].map((s) => this.db!.store(s).clear())); }
    this.bump();
  }
  /** Delete only some collections locally (e.g. personal context). */
  async clearCollection(c: CollectionName) {
    for (const id of [...this.data.get(c)!.keys()]) this.remove(c, id);
    await this.flush();
  }
  exportAll() {
    const out: Record<string, unknown> = { exportedAt: nowIso(), format: 'terrain-local-export@1' };
    for (const c of COLLECTIONS) out[c] = this.all(c);
    return out;
  }
  pendingCount() { let n = 0; for (const m of this.meta.values()) if (m.dirty && !m.conflict) n++; return n; }
  conflictCount() { let n = 0; for (const m of this.meta.values()) if (m.conflict) n++; return n; }
  dirtyKeys() { return [...this.meta].filter(([, m]) => m.dirty && !m.conflict).map(([k]) => k); }
  async dispose() { await this.flush(); await this.db?.close(); }
}

// ---- React bindings -------------------------------------------------------
import { createContext, useContext, useMemo, createElement, type ReactNode } from 'react';
const Ctx = createContext<Store | null>(null);
export const StoreProvider = ({ store, children }: { store: Store; children: ReactNode }) => createElement(Ctx.Provider, { value: store }, children);
export const useStore = (): Store => { const s = useContext(Ctx); if (!s) throw new Error('StoreProvider missing'); return s; };
export function useCollection<K extends CollectionName>(c: K): Collections[K][] {
  const s = useStore();
  const v = useSyncExternalStore(s.subscribe, s.getVersion);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => s.all(c), [s, c, v]);
}
export function useRecord<K extends CollectionName>(c: K, id: string | undefined): Collections[K] | undefined {
  const s = useStore();
  useSyncExternalStore(s.subscribe, s.getVersion);
  return id ? s.get(c, id) : undefined;
}
export function useSettings(): Settings {
  const s = useStore();
  useSyncExternalStore(s.subscribe, s.getVersion);
  return s.settings();
}
export function useStoreVersion(): number { const s = useStore(); return useSyncExternalStore(s.subscribe, s.getVersion); }
export const useDerived = <T,>(fn: (s: Store) => T): T => { const s = useStore(); const v = useSyncExternalStore(s.subscribe, s.getVersion); return useMemo(() => fn(s), [s, v]); }; // eslint-disable-line react-hooks/exhaustive-deps
