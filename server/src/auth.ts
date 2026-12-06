import { Hono } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { z } from 'zod';
import { GITHUB_SCOPE_TIERS, type AuthProvider, type GithubTier, type PublicUser, type SessionResponse } from '@terrain/shared';
import { audit, type Env } from './context';
import { pkceChallenge, randomToken, safeEqual, uuid } from './crypto';
import { createSession, cookieName, destroySessions, switchAccount } from './sessions';
import { csrfProtection, requireAuth } from './security';

const GOOGLE_JWKS = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));

interface OAuthCookie { p: AuthProvider; state: string; verifier: string; nonce: string; intent: 'login' | 'link'; userId?: string; tier?: GithubTier; returnTo: string; exp: number }

const safeReturn = (v: string | undefined) => (v && /^\/(?!\/)[\w\-./?=&%#]*$/.test(v) ? v : '/app');
const errRedirect = (to: string, code: string) => `${to}${to.includes('?') ? '&' : '?'}auth_error=${encodeURIComponent(code)}`;

export function publicUser(db: import('./db').Db, userId: string): PublicUser | null {
  const u = db.get<{ id: string; display_name: string; avatar_url: string | null }>('SELECT id, display_name, avatar_url FROM users WHERE id = ?', userId);
  if (!u) return null;
  const ids = db.all<{ provider: AuthProvider; handle: string; scopes: string }>('SELECT provider, handle, scopes FROM identities WHERE user_id = ?', userId);
  return {
    id: String(u.id), displayName: String(u.display_name), avatarUrl: (u.avatar_url as string | null) ?? null,
    identities: ids.map((i) => ({ provider: i.provider, handle: String(i.handle), scopes: i.provider === 'github' ? String(i.scopes).split(',').filter(Boolean) : undefined })),
  };
}

export function authRoutes() {
  const app = new Hono<Env>();

  app.get('/session', (c) => {
    const deps = c.get('deps');
    const auth = c.get('auth');
    const body: SessionResponse = {
      user: auth ? publicUser(deps.db, auth.user.id) : null,
      accounts: auth ? auth.accounts.map((a) => ({ id: a.id, displayName: a.displayName, avatarUrl: a.avatarUrl })) : [],
      csrf: auth ? deps.keys.csrf(auth.sessionId) : null,
      providers: { google: !!deps.config.google, github: !!deps.config.github },
      cloud: { sync: !!auth },
    };
    c.header('Cache-Control', 'no-store');
    return c.json(body);
  });

  const StartQuery = z.object({
    intent: z.enum(['login', 'link']).default('login'),
    tier: z.enum(['identity', 'public', 'orgs', 'private']).default('identity'),
    returnTo: z.string().optional(),
  });

  app.get('/:provider/start', (c) => {
    const deps = c.get('deps');
    const provider = c.req.param('provider') as AuthProvider;
    if (provider !== 'google' && provider !== 'github') return c.json({ error: 'unknown_provider' }, 404);
    const q = StartQuery.safeParse(c.req.query());
    if (!q.success) return c.json({ error: 'bad_request' }, 400);
    const returnTo = safeReturn(q.data.returnTo);
    const creds = provider === 'google' ? deps.config.google : deps.config.github;
    if (!creds) return c.redirect(errRedirect(returnTo, `${provider}_not_configured`), 302);
    const auth = c.get('auth');
    if (q.data.intent === 'link' && !auth) return c.redirect(errRedirect(returnTo, 'login_required'), 302);

    const verifier = randomToken(48);
    const payload: OAuthCookie = {
      p: provider, state: randomToken(24), verifier, nonce: randomToken(16), intent: q.data.intent,
      userId: q.data.intent === 'link' ? auth!.user.id : undefined, tier: q.data.tier, returnTo, exp: Date.now() + 10 * 60_000,
    };
    setCookie(c, cookieName(deps, 'terrain_oauth'), deps.keys.seal('oauth-cookie', JSON.stringify(payload)), {
      httpOnly: true, secure: deps.config.secure, sameSite: 'Lax', path: '/', maxAge: 600,
    });
    const redirectUri = `${deps.config.publicUrl}/api/auth/${provider}/callback`;
    let url: URL;
    if (provider === 'google') {
      url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      url.search = new URLSearchParams({
        client_id: creds.id, redirect_uri: redirectUri, response_type: 'code', scope: 'openid profile',
        state: payload.state, nonce: payload.nonce, code_challenge: pkceChallenge(verifier), code_challenge_method: 'S256',
        prompt: 'select_account', access_type: 'online', include_granted_scopes: 'false',
      }).toString();
    } else {
      url = new URL('https://github.com/login/oauth/authorize');
      const scopes = GITHUB_SCOPE_TIERS[q.data.tier].scopes.join(' ');
      url.search = new URLSearchParams({
        client_id: creds.id, redirect_uri: redirectUri, scope: scopes, state: payload.state,
        code_challenge: pkceChallenge(verifier), code_challenge_method: 'S256', allow_signup: 'true',
      }).toString();
    }
    return c.redirect(url.toString(), 302);
  });

  app.get('/:provider/callback', async (c) => {
    const deps = c.get('deps');
    const provider = c.req.param('provider') as AuthProvider;
    const cookieKey = cookieName(deps, 'terrain_oauth');
    const sealed = getCookie(c, cookieKey);
    deleteCookie(c, cookieKey, { path: '/', secure: deps.config.secure });
    const opened = sealed ? deps.keys.open('oauth-cookie', sealed) : null;
    let ck: OAuthCookie | null = null;
    try { ck = opened ? (JSON.parse(opened) as OAuthCookie) : null; } catch { ck = null; }
    const fail = (code: string) => c.redirect(errRedirect(ck ? ck.returnTo : '/app', code), 302);
    if (!ck || ck.p !== provider || ck.exp < Date.now()) return fail('state_expired');
    const q = c.req.query();
    if (q['error']) return fail(q['error'] === 'access_denied' ? 'access_denied' : 'provider_error');
    if (!q['code'] || !q['state'] || !safeEqual(q['state'], ck.state)) return fail('state_mismatch');
    const creds = provider === 'google' ? deps.config.google : deps.config.github;
    if (!creds) return fail(`${provider}_not_configured`);
    const redirectUri = `${deps.config.publicUrl}/api/auth/${provider}/callback`;

    let providerUserId: string, handle: string, displayName: string, avatarUrl: string | null, tokenEnc: string | null = null, scopes = '';
    try {
      if (provider === 'google') {
        const res = await deps.fetch('https://oauth2.googleapis.com/token', {
          method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ code: q['code'], client_id: creds.id, client_secret: creds.secret, redirect_uri: redirectUri, grant_type: 'authorization_code', code_verifier: ck.verifier }),
        });
        if (!res.ok) return fail('token_exchange_failed');
        const tok = (await res.json()) as { id_token?: string };
        if (!tok.id_token) return fail('token_exchange_failed');
        const { payload } = await jwtVerify(tok.id_token, GOOGLE_JWKS, { issuer: ['https://accounts.google.com', 'accounts.google.com'], audience: creds.id });
        if (payload['nonce'] !== ck.nonce) return fail('nonce_mismatch');
        providerUserId = String(payload.sub);
        displayName = String(payload['name'] ?? 'Google account').slice(0, 80);
        handle = displayName;
        avatarUrl = typeof payload['picture'] === 'string' ? payload['picture'] : null;
        // We deliberately discard the Google access token and do not store the email address.
      } else {
        const res = await deps.fetch('https://github.com/login/oauth/access_token', {
          method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/json' },
          body: JSON.stringify({ code: q['code'], client_id: creds.id, client_secret: creds.secret, redirect_uri: redirectUri, code_verifier: ck.verifier }),
        });
        const tok = (await res.json()) as { access_token?: string; scope?: string; error?: string };
        if (!res.ok || !tok.access_token) return fail('token_exchange_failed');
        const me = await deps.fetch('https://api.github.com/user', { headers: { authorization: `Bearer ${tok.access_token}`, accept: 'application/vnd.github+json', 'user-agent': 'terrain' } });
        if (!me.ok) return fail('profile_failed');
        const u = (await me.json()) as { id: number; login: string; name?: string | null; avatar_url?: string };
        providerUserId = String(u.id);
        handle = u.login;
        displayName = (u.name || u.login).slice(0, 80);
        avatarUrl = u.avatar_url ?? null;
        scopes = (me.headers.get('x-oauth-scopes') ?? tok.scope ?? '').split(',').map((s) => s.trim()).filter(Boolean).join(',');
        tokenEnc = deps.keys.seal('github-token', tok.access_token, providerUserId);
      }
    } catch {
      return fail('provider_error');
    }

    const db = deps.db;
    const existing = db.get<{ id: string; user_id: string }>('SELECT id, user_id FROM identities WHERE provider = ? AND provider_user_id = ?', provider, providerUserId);
    let userId: string;
    try {
      userId = db.tx(() => {
        if (ck!.intent === 'link') {
          const uid = ck!.userId!;
          if (existing && String(existing.user_id) !== uid) throw new Error('identity_in_use');
          if (!db.get('SELECT 1 FROM users WHERE id = ?', uid)) throw new Error('login_required');
          if (existing) db.run('UPDATE identities SET handle = ?, token_enc = COALESCE(?, token_enc), scopes = ? WHERE id = ?', handle, tokenEnc, scopes, existing.id);
          else db.run('INSERT INTO identities(id, user_id, provider, provider_user_id, handle, token_enc, scopes, created_at) VALUES (?,?,?,?,?,?,?,?)', uuid(), uid, provider, providerUserId, handle, tokenEnc, scopes, new Date().toISOString());
          audit(db, uid, `identity.${existing ? 'refresh' : 'link'}`, { provider, scopes });
          return uid;
        }
        if (existing) {
          const uid = String(existing.user_id);
          db.run('UPDATE identities SET handle = ?, token_enc = COALESCE(?, token_enc), scopes = ? WHERE id = ?', handle, tokenEnc, scopes, existing.id);
          db.run('UPDATE users SET avatar_url = COALESCE(?, avatar_url) WHERE id = ?', avatarUrl, uid);
          audit(db, uid, 'auth.login', { provider });
          return uid;
        }
        const uid = uuid();
        db.run('INSERT INTO users(id, display_name, avatar_url, created_at) VALUES (?,?,?,?)', uid, displayName, avatarUrl, new Date().toISOString());
        db.run('INSERT INTO identities(id, user_id, provider, provider_user_id, handle, token_enc, scopes, created_at) VALUES (?,?,?,?,?,?,?,?)', uuid(), uid, provider, providerUserId, handle, tokenEnc, scopes, new Date().toISOString());
        audit(db, uid, 'auth.signup', { provider });
        return uid;
      });
    } catch (e) {
      return fail(e instanceof Error && ['identity_in_use', 'login_required'].includes(e.message) ? e.message : 'server_error');
    }
    if (ck.intent === 'login' || !c.get('auth')) createSession(c, userId);
    return c.redirect(ck.returnTo, 302);
  });

  const mutating = new Hono<Env>();
  mutating.use('*', csrfProtection);

  mutating.post('/logout', (c) => {
    const auth = c.get('auth');
    const all = c.req.query('all') === '1';
    if (auth) audit(c.get('deps').db, auth.user.id, 'auth.logout', { all });
    if (auth) destroySessions(c, all ? { all: true } : { userId: auth.user.id });
    return c.json({ ok: true });
  });

  mutating.post('/switch', requireAuth, async (c) => {
    const body = z.object({ userId: z.string().max(64) }).safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: 'bad_request' }, 400);
    return switchAccount(c, body.data.userId) ? c.json({ ok: true }) : c.json({ error: 'not_signed_in' }, 404);
  });

  mutating.get('/sessions', requireAuth, (c) => {
    const { db } = c.get('deps');
    const auth = c.get('auth')!;
    const rows = db.all<{ id: string; created_at: number; last_seen: number; user_agent: string | null }>('SELECT id, created_at, last_seen, user_agent FROM sessions WHERE user_id = ? ORDER BY last_seen DESC', auth.user.id);
    return c.json({ sessions: rows.map((r) => ({ id: String(r.id).slice(0, 16), createdAt: Number(r.created_at) * 1000, lastSeen: Number(r.last_seen) * 1000, userAgent: r.user_agent, current: String(r.id) === auth.sessionId })) });
  });
  mutating.delete('/sessions/:id', requireAuth, (c) => {
    const { db } = c.get('deps');
    const auth = c.get('auth')!;
    const prefix = c.req.param('id');
    if (!/^[a-f0-9]{16}$/.test(prefix)) return c.json({ error: 'bad_request' }, 400);
    const r = db.run("DELETE FROM sessions WHERE user_id = ? AND substr(id,1,16) = ? AND id != ?", auth.user.id, prefix, auth.sessionId);
    audit(db, auth.user.id, 'session.revoke');
    return c.json({ revoked: Number(r.changes) });
  });

  app.route('/', mutating);
  return app;
}
