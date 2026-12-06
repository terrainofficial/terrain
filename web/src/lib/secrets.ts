/**
 * Device-local secret store for API keys and MCP header values.
 * Values are AES-GCM encrypted with a NON-EXTRACTABLE CryptoKey kept in IndexedDB. This protects the stored
 * bytes from casual disk inspection and from being exported/synced. It does NOT protect against script
 * running in this origin (XSS) — the CSP is the control for that — and it is not a passphrase vault.
 */
import { Database } from './idb';

const b64 = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b instanceof Uint8Array ? b : new Uint8Array(b))));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export class SecretStore {
  private db: Database;
  private key: Promise<CryptoKey>;
  constructor(name = 'terrain-secrets', idb?: IDBFactory) {
    this.db = new Database(name, ['keys', 'secrets'], idb);
    this.key = this.loadKey();
  }
  private async loadKey(): Promise<CryptoKey> {
    const ks = this.db.store<CryptoKey>('keys');
    const existing = await ks.get('device');
    if (existing) return existing;
    const k = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    await ks.set('device', k);
    return k;
  }
  async set(name: string, value: string) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(name) }, await this.key, new TextEncoder().encode(value));
    await this.db.store('secrets').set(name, { iv: b64(iv), ct: b64(ct) });
  }
  async get(name: string): Promise<string | null> {
    const rec = (await this.db.store<{ iv: string; ct: string }>('secrets').get(name));
    if (!rec) return null;
    try {
      const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(rec.iv), additionalData: new TextEncoder().encode(name) }, await this.key, unb64(rec.ct));
      return new TextDecoder().decode(pt);
    } catch { return null; }
  }
  async has(name: string) { return !!(await this.db.store('secrets').get(name)); }
  async del(name: string) { await this.db.store('secrets').del(name); }
  async names() { return (await this.db.store('secrets').all()).map(([k]) => k); }
  async clear() { await this.db.store('secrets').clear(); }
}
export const secretNames = {
  provider: (p: string) => `provider:${p}`,
  mcpHeader: (serverId: string, header: string) => `mcp:${serverId}:${header}`,
};
