import type { Context, MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { Config } from './config';
import { Crypto, randomToken, safeEqual, sha256 } from './crypto';
import type { Db, SessionRow, UserRow } from './db';
import { clientIp } from './security';

export const SESSION_TTL_MS = 30 * 864e5;
export interface Vars {
  user?: UserRow;
  userId?: string;
  sessionHash?: string;
}

export class Sessions {
  readonly sidName: string;
  readonly acctName: string;
  constructor(private cfg: Config, private db: Db, private crypto: Crypto) {
    const p = cfg.secure ? '__Host-' : '';
    this.sidName = `${p}terrain_sid`;
    this.acctName = `${p}terrain_accts`;
  }
  private cookieOpts(maxAge = SESSION_TTL_MS / 1000) {
    return { httpOnly: true, secure: this.cfg.secure, sameSite: 'Lax' as const, path: '/', maxAge };
  }

  /** The browser's signed-in accounts: encrypted list of `{u: userId, t: token}`. */
  private readAccounts(c: Context): { u: string; t: string }[] {
    const raw = getCookie(c, this.acctName);
    if (!raw) return [];
    const plain = this.crypto.decrypt(raw, 'accounts');
    if (!plain) return [];
    try {
      const arr = JSON.parse(plain);
      return Array.isArray(arr) ? arr.filter((x) => typeof x?.u === 'string' && typeof x?.t === 'string').slice(0, 8) : [];
    } catch {
      return [];
    }
  }
  private writeAccounts(c: Context, list: { u: string; t: string }[]) {
    if (!list.length) return deleteCookie(c, this.acctName, { path: '/', secure: this.cfg.secure });
    setCookie(c, this.acctName, this.crypto.encrypt(JSON.stringify(list), 'accounts'), this.cookieOpts());
  }

  create(c: Context, userId: string): string {
    const token = randomToken();
    const now = Date.now();
    const row: SessionRow = {
      id_hash: sha256(token),
      user_id: userId,
      created_at: now,
      last_seen: now,
      expires_at: now + SESSION_TTL_MS,
      user_agent: c.req.header('user-agent')?.slice(0, 200) ?? null,
      ip_pseudonym: this.crypto.pseudonym(clientIp(c, this.cfg)),
    };
    this.db.createSession(row);
    setCookie(c, this.sidName, token, this.cookieOpts());
    const list = this.readAccounts(c).filter((a) => a.u !== userId);
    list.push({ u: userId, t: token });
    this.writeAccounts(c, list);
    return token;
  }

  private lookup(token: string | undefined): { row: SessionRow; user: UserRow } | null {
    if (!token) return null;
    const row = this.db.getSession(sha256(token));
    if (!row || row.expires_at < Date.now()) return null;
    const user = this.db.getUser(row.user_id);
    return user ? { row, user } : null;
  }

  middleware(): MiddlewareHandler<{ Variables: Vars }> {
    return async (c, next) => {
      const found = this.lookup(getCookie(c, this.sidName));
      if (found) {
        c.set('user', found.user);
        c.set('userId', found.user.id);
        c.set('sessionHash', found.row.id_hash);
        if (Date.now() - found.row.last_seen > 60_000) this.db.touchSession(found.row.id_hash, Date.now());
      }
      await next();
    };
  }

  csrfToken(sessionHash: string): string {
    return this.crypto.hmac('csrf:' + sessionHash);
  }
  /** CSRF layer 2: the SPA echoes a per-session token in a custom header. */
  requireAuth(): MiddlewareHandler<{ Variables: Vars }> {
    return async (c, next) => {
      const h = c.get('sessionHash');
      if (!h || !c.get('user')) return c.json({ error: 'unauthenticated' }, 401);
      const m = c.req.method;
      if (m !== 'GET' && m !== 'HEAD') {
        const t = c.req.header('x-terrain-csrf');
        if (!t || !safeEqual(t, this.csrfToken(h))) return c.json({ error: 'bad_csrf' }, 403);
      }
      await next();
    };
  }

  accounts(c: Context) {
    return this.readAccounts(c)
      .map((a) => {
        const f = this.lookup(a.t);
        return f ? { userId: f.user.id, displayName: f.user.display_name, avatarUrl: f.user.avatar_url } : null;
      })
      .filter((x): x is NonNullable<typeof x> => !!x);
  }

  switchTo(c: Context, userId: string): boolean {
    const entry = this.readAccounts(c).find((a) => a.u === userId);
    if (!entry || !this.lookup(entry.t)) return false;
    setCookie(c, this.sidName, entry.t, this.cookieOpts());
    return true;
  }

  /** End the current session (and optionally every session of every account in this browser). */
  logout(c: Context, all: boolean) {
    const token = getCookie(c, this.sidName);
    const list = this.readAccounts(c);
    if (all) {
      for (const a of list) this.db.deleteSession(sha256(a.t));
      this.writeAccounts(c, []);
      deleteCookie(c, this.sidName, { path: '/', secure: this.cfg.secure });
      return;
    }
    if (token) this.db.deleteSession(sha256(token));
    const rest = list.filter((a) => a.t !== token && this.lookup(a.t));
    this.writeAccounts(c, rest);
    if (rest.length) setCookie(c, this.sidName, rest[rest.length - 1].t, this.cookieOpts());
    else deleteCookie(c, this.sidName, { path: '/', secure: this.cfg.secure });
  }
}
