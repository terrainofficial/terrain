/** Minimal promise wrapper over IndexedDB. Local-first persistence layer. */
export interface Kv<T = unknown> { get(key: string): Promise<T | undefined>; set(key: string, v: T): Promise<void>; del(key: string): Promise<void>; all(): Promise<[string, T][]>; clear(): Promise<void> }

const req = <T,>(r: IDBRequest<T>) => new Promise<T>((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export class Database {
  private dbp: Promise<IDBDatabase>;
  constructor(readonly name: string, readonly stores: readonly string[], idb: IDBFactory = indexedDB) {
    this.dbp = new Promise((resolve, reject) => {
      const open = idb.open(name, 1);
      open.onupgradeneeded = () => { for (const s of stores) if (!open.result.objectStoreNames.contains(s)) open.result.createObjectStore(s); };
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
      open.onblocked = () => reject(new Error('IndexedDB blocked'));
    });
  }
  store<T = unknown>(store: string): Kv<T> {
    const tx = async (mode: IDBTransactionMode) => (await this.dbp).transaction(store, mode).objectStore(store);
    return {
      get: async (k) => req((await tx('readonly')).get(k)) as Promise<T | undefined>,
      set: async (k, v) => { await req((await tx('readwrite')).put(v, k)); },
      del: async (k) => { await req((await tx('readwrite')).delete(k)); },
      all: async () => { const s = await tx('readonly'); const [keys, vals] = await Promise.all([req(s.getAllKeys()), req(s.getAll())]); return keys.map((k, i) => [String(k), vals[i] as T]); },
      clear: async () => { await req((await tx('readwrite')).clear()); },
    };
  }
  /** Batch put/delete across stores in one transaction. */
  async batch(ops: { store: string; key: string; value?: unknown; del?: boolean }[]): Promise<void> {
    if (!ops.length) return;
    const db = await this.dbp;
    const names = [...new Set(ops.map((o) => o.store))];
    await new Promise<void>((res, rej) => {
      const t = db.transaction(names, 'readwrite');
      for (const o of ops) { const s = t.objectStore(o.store); if (o.del) s.delete(o.key); else s.put(o.value, o.key); }
      t.oncomplete = () => res(); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
    });
  }
  async close() { (await this.dbp).close(); }
  static destroy(name: string, idb: IDBFactory = indexedDB) { return new Promise<void>((res) => { const r = idb.deleteDatabase(name); r.onsuccess = r.onerror = r.onblocked = () => res(); }); }
}
