import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

// node:sqlite is loaded through createRequire so bundlers/test runners don't try to resolve it.
const require_ = createRequire(import.meta.url);
type SqlValue = string | number | bigint | null | Uint8Array;
interface Stmt { run(...a: SqlValue[]): { changes: number | bigint; lastInsertRowid: number | bigint }; get(...a: SqlValue[]): Record<string, SqlValue> | undefined; all(...a: SqlValue[]): Record<string, SqlValue>[] }
interface RawDb { exec(sql: string): void; prepare(sql: string): Stmt; close(): void }

export class Db {
  private raw: RawDb;
  private stmts = new Map<string, Stmt>();
  constructor(file: string) {
    const { DatabaseSync } = require_('node:sqlite') as { DatabaseSync: new (f: string) => RawDb };
    this.raw = new DatabaseSync(file);
    this.raw.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
    this.migrate();
  }
  static open(dataDir: string): Db {
    if (dataDir === ':memory:') return new Db(':memory:');
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    return new Db(join(dataDir, 'terrain.db'));
  }
  private st(sql: string): Stmt {
    let s = this.stmts.get(sql);
    if (!s) { s = this.raw.prepare(sql); this.stmts.set(sql, s); }
    return s;
  }
  run(sql: string, ...a: SqlValue[]) { return this.st(sql).run(...a); }
  get<T = Record<string, SqlValue>>(sql: string, ...a: SqlValue[]): T | undefined { return this.st(sql).get(...a) as T | undefined; }
  all<T = Record<string, SqlValue>>(sql: string, ...a: SqlValue[]): T[] { return this.st(sql).all(...a) as T[]; }
  tx<T>(fn: () => T): T {
    this.raw.exec('BEGIN IMMEDIATE');
    try { const r = fn(); this.raw.exec('COMMIT'); return r; } catch (e) { this.raw.exec('ROLLBACK'); throw e; }
  }
  close() { this.raw.close(); }

  private migrate() {
    this.raw.exec(`
      CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY, display_name TEXT NOT NULL, avatar_url TEXT, created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS identities (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        provider TEXT NOT NULL CHECK (provider IN ('google','github')),
        provider_user_id TEXT NOT NULL, handle TEXT NOT NULL,
        token_enc TEXT, scopes TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL,
        UNIQUE (provider, provider_user_id));
      CREATE INDEX IF NOT EXISTS identities_user ON identities(user_id);
      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at INTEGER NOT NULL, last_seen INTEGER NOT NULL, expires_at INTEGER NOT NULL, user_agent TEXT);
      CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
      CREATE TABLE IF NOT EXISTS user_seq (user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, seq INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS records (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        collection TEXT NOT NULL, id TEXT NOT NULL,
        rev INTEGER NOT NULL, seq INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0,
        data TEXT NOT NULL, bytes INTEGER NOT NULL, updated_at TEXT NOT NULL, device_id TEXT,
        PRIMARY KEY (user_id, collection, id));
      CREATE INDEX IF NOT EXISTS records_seq ON records(user_id, seq);
      CREATE TABLE IF NOT EXISTS audit (
        id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT, ts TEXT NOT NULL, action TEXT NOT NULL, detail TEXT);
      CREATE INDEX IF NOT EXISTS audit_user ON audit(user_id, id);
      CREATE TABLE IF NOT EXISTS telemetry (
        id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL,
        message TEXT, stack TEXT, value REAL, route TEXT, app_version TEXT);
      INSERT OR IGNORE INTO meta(k, v) VALUES ('schema', '1');
    `);
  }
}
