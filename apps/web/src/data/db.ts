import { SYNC_COLLECTIONS, type SyncCollection } from '@terrain/shared';

export type PlainStore = 'syncmeta' | 'kv' | 'conflicts' | 'diagnostics' | 'handles';
export const DB_VERSION = 1;

export function dbName(principal: string) {
  return `terrain:${principal}`;
}

export function openDb(principal: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(dbName(principal), DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const c of SYNC_COLLECTIONS) {
        const s = db.createObjectStore(c, { keyPath: 'id' });
        s.createIndex('updatedAt', 'updatedAt');
        if (c !== 'workspaces' && c !== 'settings' && c !== 'context') s.createIndex('ws', 'ws');
        if (c === 'events') s.createIndex('agentId', 'agentId');
      }
      db.createObjectStore('syncmeta', { keyPath: 'key' });
      db.createObjectStore('kv', { keyPath: 'key' });
      db.createObjectStore('conflicts', { keyPath: 'id' });
      db.createObjectStore('diagnostics', { autoIncrement: true });
      db.createObjectStore('handles', { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('Database upgrade blocked by another tab'));
  });
}

export function reqP<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((res, rej) => {
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
export function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((res, rej) => {
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
    tx.onabort = () => rej(tx.error);
  });
}

export function deleteDb(principal: string): Promise<void> {
  return new Promise((res, rej) => {
    const r = indexedDB.deleteDatabase(dbName(principal));
    r.onsuccess = () => res();
    r.onerror = () => rej(r.error);
    r.onblocked = () => res();
  });
}

export type { SyncCollection };
