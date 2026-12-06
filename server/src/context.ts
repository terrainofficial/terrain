import type { Config } from './config';
import type { Keys } from './crypto';
import type { Db } from './db';
import type { RateLimiter } from './rateLimit';

export interface Deps {
  config: Config;
  db: Db;
  keys: Keys;
  limiter: RateLimiter;
  fetch: typeof fetch;
}
export interface AuthUser { id: string; displayName: string; avatarUrl: string | null }
export interface AuthState {
  sessionId: string;
  user: AuthUser;
  accounts: AuthUser[];
}
export type Env = { Variables: { auth: AuthState | null; deps: Deps } };

export function audit(db: Db, userId: string | null, action: string, detail?: Record<string, unknown>) {
  db.run('INSERT INTO audit(user_id, ts, action, detail) VALUES (?,?,?,?)', userId, new Date().toISOString(), action, detail ? JSON.stringify(detail) : null);
}
