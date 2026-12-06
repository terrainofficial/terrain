import type { Context, MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { randomToken, sha256hex } from './crypto';
import type { AuthUser, Deps, Env } from './context';

const SESSION_TTL = 30 * 24 * 3600;
const IDLE_TTL = 7 * 24 * 3600;
const MAX_ACCOUNTS = 5;

export const cookieName = (deps: Deps, name: string) => (deps.config.secure ? `__Host-${name}` : name);

function cookieOpts(deps: Deps, maxAge: number) {
  return { httpOnly: true, secure: deps.config.secure, sameSite: 'Lax' as const, path: '/', maxAge };
}

const parseTokens = (raw: string | undefined) => (raw ? raw.split('~').filter((t) => /^[A-Za-z0-9_-]{20,64}$/.test(t)).slice(0, MAX_ACCOUNTS) : []);

export const sessionMiddleware: MiddlewareHandler<Env> = async (c, next) => {
  const deps = c.get('deps');
  const tokens = parseTokens(getCookie(c, cookieName(deps, 'terrain_s')));
  const now = Math.floor(Date.now() / 1000);
  const valid: { token: string; sessionId: string; user: AuthUser; lastSeen: number }[] = [];
  for (const token of tokens) {
    const sessionId = sha256hex(token);
    const row = deps.db.get<{ user_id: string; last_seen: number; expires_at: number; display_name: string; avatar_url: string | null }>(
      'SELECT s.user_id, s.last_seen, s.expires_at, u.display_name, u.avatar_url FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?', sessionId);
    if (!row || Number(row.expires_at) < now || Number(row.last_seen) + IDLE_TTL < now) {
      if (row) deps.db.run('DELETE FROM sessions WHERE id = ?', sessionId);
      continue;
    }
    valid.push({ token, sessionId, lastSeen: Number(row.last_seen), user: { id: String(row.user_id), displayName: String(row.display_name), avatarUrl: (row.avatar_url as string | null) ?? null } });
  }
  if (valid.length !== tokens.length) {
    if (valid.length) setCookie(c, cookieName(deps, 'terrain_s'), valid.map((v) => v.token).join('~'), cookieOpts(deps, SESSION_TTL));
    else deleteCookie(c, cookieName(deps, 'terrain_s'), { path: '/', secure: deps.config.secure });
  }
  const active = valid[0];
  if (active) {
    if (now - active.lastSeen > 300) deps.db.run('UPDATE sessions SET last_seen = ? WHERE id = ?', now, active.sessionId);
    c.set('auth', { sessionId: active.sessionId, user: active.user, accounts: valid.map((v) => v.user) });
  } else c.set('auth', null);
  await next();
};

export function createSession(c: Context<Env>, userId: string) {
  const deps = c.get('deps');
  const token = randomToken(32);
  const now = Math.floor(Date.now() / 1000);
  deps.db.run('INSERT INTO sessions(id, user_id, created_at, last_seen, expires_at, user_agent) VALUES (?,?,?,?,?,?)',
    sha256hex(token), userId, now, now, now + SESSION_TTL, (c.req.header('user-agent') ?? '').slice(0, 200));
  // newest session becomes active (first); drop earlier sessions for the same user, cap total accounts
  const existing = parseTokens(getCookie(c, cookieName(deps, 'terrain_s')));
  const kept: string[] = [];
  for (const t of existing) {
    const row = deps.db.get<{ user_id: string }>('SELECT user_id FROM sessions WHERE id = ?', sha256hex(t));
    if (row && String(row.user_id) === userId) { deps.db.run('DELETE FROM sessions WHERE id = ?', sha256hex(t)); continue; }
    if (row) kept.push(t);
  }
  const list = [token, ...kept].slice(0, MAX_ACCOUNTS);
  setCookie(c, cookieName(deps, 'terrain_s'), list.join('~'), cookieOpts(deps, SESSION_TTL));
}

/** Make `userId` the active account. Returns false if this browser holds no valid session for it. */
export function switchAccount(c: Context<Env>, userId: string): boolean {
  const deps = c.get('deps');
  const tokens = parseTokens(getCookie(c, cookieName(deps, 'terrain_s')));
  const match = tokens.find((t) => deps.db.get<{ user_id: string }>('SELECT user_id FROM sessions WHERE id = ?', sha256hex(t))?.user_id === userId);
  if (!match) return false;
  setCookie(c, cookieName(deps, 'terrain_s'), [match, ...tokens.filter((t) => t !== match)].join('~'), cookieOpts(deps, SESSION_TTL));
  return true;
}

/** Remove the session of `userId` (or all) from this browser and the database. */
export function destroySessions(c: Context<Env>, opts: { userId?: string; all?: boolean }) {
  const deps = c.get('deps');
  const tokens = parseTokens(getCookie(c, cookieName(deps, 'terrain_s')));
  const remaining: string[] = [];
  for (const t of tokens) {
    const id = sha256hex(t);
    const row = deps.db.get<{ user_id: string }>('SELECT user_id FROM sessions WHERE id = ?', id);
    if (opts.all || (row && String(row.user_id) === opts.userId)) deps.db.run('DELETE FROM sessions WHERE id = ?', id);
    else if (row) remaining.push(t);
  }
  if (remaining.length) setCookie(c, cookieName(deps, 'terrain_s'), remaining.join('~'), cookieOpts(deps, SESSION_TTL));
  else deleteCookie(c, cookieName(deps, 'terrain_s'), { path: '/', secure: deps.config.secure });
}
