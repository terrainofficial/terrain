import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { PushOp, ServerRecord } from '@terrain/shared';

export interface UserRow {
  id: string;
  display_name: string;
  email: string | null;
  avatar_url: string | null;
  created_at: number;
}
export interface IdentityRow {
  provider: 'google' | 'github';
  provider_user_id: string;
  user_id: string;
  login: string | null;
  email: string | null;
  avatar_url: string | null;
  token_enc: string | null;
  scopes: string | null;
  created_at: number;
}
export interface SessionRow {
  id_hash: string;
  user_id: string;
  created_at: number;
  last_seen: number;
  expires_at: number;
  user_agent: string | null;
  ip_pseudonym: string | null;
}

const MAX_RECORDS_PER_USER = 50_000;

/**
 * SQLite storage. Every query that touches user data is scoped by `user_id` —
 * that is the workspace/organisation isolation boundary for cloud data.
 * Swap this class for a Postgres/Supabase implementation without touching routes.
 */
export class Db {
  readonly sql: DatabaseSync;
  constructor(dataDir: string | ':memory:') {
    if (dataDir !== ':memory:') mkdirSync(dataDir, { recursive: true });
    this.sql = new DatabaseSync(dataDir === ':memory:' ? ':memory:' : join(dataDir, 'terrain.sqlite'));
    this.sql.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
    this.migrate();
  }

  private migrate() {
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY, display_name TEXT NOT NULL, email TEXT, avatar_url TEXT, created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS identities (
        provider TEXT NOT NULL, provider_user_id TEXT NOT NULL,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        login TEXT, email TEXT, avatar_url TEXT, token_enc TEXT, scopes TEXT, created_at INTEGER NOT NULL,
        PRIMARY KEY (provider, provider_user_id)
      );
      CREATE INDEX IF NOT EXISTS identities_user ON identities(user_id);
      CREATE TABLE IF NOT EXISTS sessions (
        id_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at INTEGER NOT NULL, last_seen INTEGER NOT NULL, expires_at INTEGER NOT NULL,
        user_agent TEXT, ip_pseudonym TEXT
      );
      CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
      CREATE TABLE IF NOT EXISTS user_seq (user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, seq INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS records (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        collection TEXT NOT NULL, id TEXT NOT NULL,
        version INTEGER NOT NULL, seq INTEGER NOT NULL, deleted INTEGER NOT NULL,
        updated_at INTEGER NOT NULL, data TEXT NOT NULL,
        PRIMARY KEY (user_id, collection, id)
      );
      CREATE INDEX IF NOT EXISTS records_seq ON records(user_id, seq);
      CREATE TABLE IF NOT EXISTS audit (
        id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT, ts INTEGER NOT NULL, action TEXT NOT NULL,
        ip_pseudonym TEXT, user_agent TEXT, meta TEXT
      );
      CREATE INDEX IF NOT EXISTS audit_user ON audit(user_id, ts);
      CREATE TABLE IF NOT EXISTS client_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, kind TEXT NOT NULL, payload TEXT NOT NULL
      );
    `);
  }

  tx<T>(fn: () => T): T {
    this.sql.exec('BEGIN IMMEDIATE');
    try {
      const r = fn();
      this.sql.exec('COMMIT');
      return r;
    } catch (e) {
      this.sql.exec('ROLLBACK');
      throw e;
    }
  }
  private get<T>(q: string, ...p: SQLInputValue[]): T | undefined {
    return this.sql.prepare(q).get(...p) as T | undefined;
  }
  private all<T>(q: string, ...p: SQLInputValue[]): T[] {
    return this.sql.prepare(q).all(...p) as T[];
  }
  private run(q: string, ...p: SQLInputValue[]) {
    return this.sql.prepare(q).run(...p);
  }

  // ---- users & identities
  createUser(u: UserRow) {
    this.run('INSERT INTO users (id, display_name, email, avatar_url, created_at) VALUES (?,?,?,?,?)', u.id, u.display_name, u.email, u.avatar_url, u.created_at);
  }
  getUser(id: string) {
    return this.get<UserRow>('SELECT * FROM users WHERE id = ?', id);
  }
  updateUserProfile(id: string, display: string, email: string | null, avatar: string | null) {
    this.run('UPDATE users SET display_name = ?, email = COALESCE(?, email), avatar_url = COALESCE(?, avatar_url) WHERE id = ?', display, email, avatar, id);
  }
  findIdentity(provider: string, providerUserId: string) {
    return this.get<IdentityRow>('SELECT * FROM identities WHERE provider = ? AND provider_user_id = ?', provider, providerUserId);
  }
  identitiesOf(userId: string) {
    return this.all<IdentityRow>('SELECT * FROM identities WHERE user_id = ? ORDER BY created_at', userId);
  }
  upsertIdentity(i: IdentityRow) {
    this.run(
      `INSERT INTO identities (provider, provider_user_id, user_id, login, email, avatar_url, token_enc, scopes, created_at)
       VALUES (?,?,?,?,?,?,?,?,?)
       ON CONFLICT(provider, provider_user_id) DO UPDATE SET login=excluded.login, email=excluded.email,
         avatar_url=excluded.avatar_url, token_enc=excluded.token_enc, scopes=excluded.scopes`,
      i.provider, i.provider_user_id, i.user_id, i.login, i.email, i.avatar_url, i.token_enc, i.scopes, i.created_at,
    );
  }
  deleteIdentity(userId: string, provider: string) {
    this.run('DELETE FROM identities WHERE user_id = ? AND provider = ?', userId, provider);
  }

  // ---- sessions
  createSession(s: SessionRow) {
    this.run('INSERT INTO sessions (id_hash,user_id,created_at,last_seen,expires_at,user_agent,ip_pseudonym) VALUES (?,?,?,?,?,?,?)', s.id_hash, s.user_id, s.created_at, s.last_seen, s.expires_at, s.user_agent, s.ip_pseudonym);
  }
  getSession(idHash: string) {
    return this.get<SessionRow>('SELECT * FROM sessions WHERE id_hash = ?', idHash);
  }
  touchSession(idHash: string, now: number) {
    this.run('UPDATE sessions SET last_seen = ? WHERE id_hash = ?', now, idHash);
  }
  sessionsOf(userId: string) {
    return this.all<SessionRow>('SELECT * FROM sessions WHERE user_id = ? AND expires_at > ? ORDER BY last_seen DESC', userId, Date.now());
  }
  deleteSession(idHash: string) {
    this.run('DELETE FROM sessions WHERE id_hash = ?', idHash);
  }
  deleteSessionOwned(userId: string, idHash: string) {
    return Number(this.run('DELETE FROM sessions WHERE id_hash = ? AND user_id = ?', idHash, userId).changes) > 0;
  }
  deleteExpiredSessions(now: number) {
    this.run('DELETE FROM sessions WHERE expires_at < ?', now);
  }

  // ---- sync records
  private nextSeq(userId: string): number {
    this.run('INSERT INTO user_seq (user_id, seq) VALUES (?, 1) ON CONFLICT(user_id) DO UPDATE SET seq = seq + 1', userId);
    return this.get<{ seq: number }>('SELECT seq FROM user_seq WHERE user_id = ?', userId)!.seq;
  }
  private toRecord(r: any): ServerRecord {
    return { collection: r.collection, id: r.id, version: r.version, seq: r.seq, deleted: !!r.deleted, updatedAt: r.updated_at, data: JSON.parse(r.data) };
  }
  getRecord(userId: string, collection: string, id: string): ServerRecord | undefined {
    const r = this.get<any>('SELECT * FROM records WHERE user_id = ? AND collection = ? AND id = ?', userId, collection, id);
    return r ? this.toRecord(r) : undefined;
  }
  recordCount(userId: string) {
    return this.get<{ n: number }>('SELECT COUNT(*) AS n FROM records WHERE user_id = ?', userId)!.n;
  }
  /** Optimistic-concurrency write. Returns the new record or the current server record on conflict. */
  applyOp(userId: string, op: PushOp): { ok: true; version: number; seq: number } | { ok: false; reason: 'conflict'; server: ServerRecord } | { ok: false; reason: 'quota' } {
    const cur = this.getRecord(userId, op.collection, op.id);
    const curVersion = cur?.version ?? 0;
    if (curVersion !== op.baseVersion) return { ok: false, reason: 'conflict', server: cur! };
    if (!cur && this.recordCount(userId) >= MAX_RECORDS_PER_USER) return { ok: false, reason: 'quota' };
    const seq = this.nextSeq(userId);
    const version = curVersion + 1;
    this.run(
      `INSERT INTO records (user_id, collection, id, version, seq, deleted, updated_at, data) VALUES (?,?,?,?,?,?,?,?)
       ON CONFLICT(user_id, collection, id) DO UPDATE SET version=excluded.version, seq=excluded.seq, deleted=excluded.deleted, updated_at=excluded.updated_at, data=excluded.data`,
      userId, op.collection, op.id, version, seq, op.deleted ? 1 : 0, op.updatedAt, JSON.stringify(op.data),
    );
    return { ok: true, version, seq };
  }
  pull(userId: string, since: number, limit: number) {
    const rows = this.all<any>('SELECT * FROM records WHERE user_id = ? AND seq > ? ORDER BY seq ASC LIMIT ?', userId, since, limit + 1);
    const hasMore = rows.length > limit;
    const records = rows.slice(0, limit).map((r) => this.toRecord(r));
    return { records, hasMore, cursor: records.length ? records[records.length - 1].seq : since };
  }
  allRecords(userId: string) {
    return this.all<any>('SELECT * FROM records WHERE user_id = ? ORDER BY seq', userId).map((r) => this.toRecord(r));
  }

  // ---- audit & telemetry
  audit(userId: string | null, action: string, ipPseudonym: string | null, ua: string | null, meta?: unknown) {
    this.run('INSERT INTO audit (user_id, ts, action, ip_pseudonym, user_agent, meta) VALUES (?,?,?,?,?,?)', userId, Date.now(), action, ipPseudonym, ua?.slice(0, 200) ?? null, meta ? JSON.stringify(meta).slice(0, 2000) : null);
  }
  auditOf(userId: string, limit = 200) {
    return this.all<any>('SELECT id, ts, action, ip_pseudonym, user_agent, meta FROM audit WHERE user_id = ? ORDER BY id DESC LIMIT ?', userId, limit).map((r) => ({ ...r, meta: r.meta ? JSON.parse(r.meta) : null }));
  }
  purgeOld(now: number) {
    this.run('DELETE FROM audit WHERE ts < ?', now - 180 * 864e5);
    this.run('DELETE FROM client_events WHERE ts < ?', now - 30 * 864e5);
  }
  addClientEvent(kind: string, payload: unknown) {
    this.run('INSERT INTO client_events (ts, kind, payload) VALUES (?,?,?)', Date.now(), kind, JSON.stringify(payload).slice(0, 8000));
    this.run('DELETE FROM client_events WHERE id <= (SELECT MAX(id) FROM client_events) - 5000');
  }

  /** Remove every row belonging to the user. Audit rows are deleted too. */
  deleteUser(userId: string) {
    this.tx(() => {
      this.run('DELETE FROM audit WHERE user_id = ?', userId);
      this.run('DELETE FROM users WHERE id = ?', userId); // cascades identities, sessions, records, seq
    });
  }
}
