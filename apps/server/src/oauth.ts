import { createHash, randomBytes } from 'node:crypto';
import { Hono } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { Config } from './config';
import type { Crypto } from './crypto';
import { newId } from './crypto';
import type { Db, IdentityRow } from './db';
import type { Sessions, Vars } from './session';
import { clientIp } from './security';

/**
 * GitHub scope tiers (least privilege, incremental):
 *  signin  – identify the user only
 *  public  – + organisations and write access to PUBLIC repositories
 *  private – + full repo scope (GitHub OAuth Apps have no narrower private-repo scope)
 */
export const GITHUB_TIERS = {
  signin: ['read:user', 'user:email'],
  public: ['read:user', 'user:email', 'read:org', 'public_repo'],
  private: ['read:user', 'user:email', 'read:org', 'repo'],
} as const;
export type GithubTier = keyof typeof GITHUB_TIERS;
export const GOOGLE_SCOPES = ['openid', 'email', 'profile'];

const b64 = (b: Buffer) => b.toString('base64url');
const challenge = (verifier: string) => b64(createHash('sha256').update(verifier).digest());

export function safeReturn(raw: string | undefined | null): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\') || raw.includes('\n')) return '/app';
  return raw;
}

interface OAuthState {
  p: 'google' | 'github';
  s: string;
  v: string;
  n: string;
  r: string;
  m: 'login' | 'link' | 'add';
  t: GithubTier;
  exp: number;
}

export function oauthRoutes(cfg: Config, db: Db, crypto: Crypto, sessions: Sessions, fetchImpl: typeof fetch = fetch) {
  const app = new Hono<{ Variables: Vars }>();
  const stateCookie = cfg.secure ? '__Host-terrain_oauth' : 'terrain_oauth';
  const redirectUri = (p: string) => `${cfg.publicUrl}/auth/${p}/callback`;
  const fail = (c: any, code: string) => {
    deleteCookie(c, stateCookie, { path: '/', secure: cfg.secure });
    return c.redirect(`/signin?error=${encodeURIComponent(code)}`);
  };

  app.get('/auth/:provider/start', (c) => {
    const provider = c.req.param('provider');
    if (provider !== 'google' && provider !== 'github') return c.json({ error: 'unknown_provider' }, 404);
    const creds = provider === 'google' ? cfg.google : cfg.github;
    if (!creds) return c.redirect('/signin?error=not_configured');

    const signedIn = !!c.get('user');
    const modeParam = c.req.query('mode');
    const mode: OAuthState['m'] = modeParam === 'add' ? 'add' : signedIn && modeParam !== 'login' ? 'link' : 'login';
    const tierParam = c.req.query('tier') as GithubTier | undefined;
    const tier: GithubTier = tierParam && tierParam in GITHUB_TIERS ? tierParam : 'signin';

    const st: OAuthState = {
      p: provider, s: b64(randomBytes(24)), v: b64(randomBytes(48)), n: b64(randomBytes(16)),
      r: safeReturn(c.req.query('return')), m: mode, t: tier, exp: Date.now() + 10 * 60_000,
    };
    setCookie(c, stateCookie, crypto.encrypt(JSON.stringify(st), 'oauth-state'), {
      httpOnly: true, secure: cfg.secure, sameSite: 'Lax', path: '/', maxAge: 600,
    });

    const u = new URL(provider === 'google' ? 'https://accounts.google.com/o/oauth2/v2/auth' : 'https://github.com/login/oauth/authorize');
    u.searchParams.set('client_id', creds.clientId);
    u.searchParams.set('redirect_uri', redirectUri(provider));
    u.searchParams.set('state', st.s);
    u.searchParams.set('code_challenge', challenge(st.v));
    u.searchParams.set('code_challenge_method', 'S256');
    if (provider === 'google') {
      u.searchParams.set('response_type', 'code');
      u.searchParams.set('scope', GOOGLE_SCOPES.join(' '));
      u.searchParams.set('nonce', st.n);
      u.searchParams.set('prompt', 'select_account');
    } else {
      u.searchParams.set('scope', GITHUB_TIERS[tier].join(' '));
      u.searchParams.set('allow_signup', 'true');
    }
    return c.redirect(u.toString());
  });

  app.get('/auth/:provider/callback', async (c) => {
    const provider = c.req.param('provider') as 'google' | 'github';
    const creds = provider === 'google' ? cfg.google : provider === 'github' ? cfg.github : undefined;
    if (!creds) return fail(c, 'not_configured');
    if (c.req.query('error')) return fail(c, c.req.query('error') === 'access_denied' ? 'access_denied' : 'provider_error');

    const raw = getCookie(c, stateCookie);
    const plain = raw ? crypto.decrypt(raw, 'oauth-state') : null;
    let st: OAuthState | null = null;
    try { st = plain ? JSON.parse(plain) : null; } catch { st = null; }
    const code = c.req.query('code');
    if (!st || st.p !== provider || st.exp < Date.now() || !code || c.req.query('state') !== st.s) return fail(c, 'invalid_state');
    deleteCookie(c, stateCookie, { path: '/', secure: cfg.secure });

    try {
      const ident = provider === 'google'
        ? await googleIdentity(creds, code, st, redirectUri('google'), fetchImpl)
        : await githubIdentity(creds, code, st, redirectUri('github'), fetchImpl, crypto);

      const current = c.get('user');
      const existing = db.findIdentity(provider, ident.provider_user_id);
      let userId: string;
      let action: string;

      if (existing && st.m === 'link' && current && existing.user_id !== current.id) return fail(c, 'identity_in_use');
      if (existing) {
        userId = existing.user_id;
        action = 'login';
      } else if (st.m === 'link' && current) {
        userId = current.id;
        action = 'identity_linked';
      } else {
        userId = newId();
        db.createUser({ id: userId, display_name: ident.display, email: ident.email, avatar_url: ident.avatar_url, created_at: Date.now() });
        action = 'account_created';
      }
      db.upsertIdentity({ ...ident, user_id: userId, created_at: existing?.created_at ?? Date.now() });
      if (!existing && action === 'account_created') db.updateUserProfile(userId, ident.display, ident.email, ident.avatar_url);

      // Link mode keeps the current session; login/add create a new one.
      if (!(st.m === 'link' && current && current.id === userId)) sessions.create(c, userId);
      db.audit(userId, `auth.${action}.${provider}`, crypto.pseudonym(clientIp(c, cfg)), c.req.header('user-agent') ?? null, provider === 'github' ? { scopes: ident.scopes } : undefined);
      return c.redirect(st.r);
    } catch (e) {
      console.error(JSON.stringify({ level: 'error', msg: 'oauth_callback_failed', provider, err: String((e as Error).message) }));
      return fail(c, 'exchange_failed');
    }
  });

  return app;
}

type Creds = { clientId: string; clientSecret: string };
type Ident = Omit<IdentityRow, 'user_id' | 'created_at'> & { display: string };

async function googleIdentity(creds: Creds, code: string, st: OAuthState, redirect: string, f: typeof fetch): Promise<Ident> {
  const res = await f('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ code, client_id: creds.clientId, client_secret: creds.clientSecret, redirect_uri: redirect, grant_type: 'authorization_code', code_verifier: st.v }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`google token ${res.status}`);
  const body = (await res.json()) as { id_token?: string };
  if (!body.id_token) throw new Error('no id_token');
  // The id_token arrives over TLS straight from Google's token endpoint, so signature
  // verification is optional per OIDC Core §3.1.3.7; we still validate every claim.
  const claims = JSON.parse(Buffer.from(body.id_token.split('.')[1], 'base64url').toString('utf8'));
  if (!['https://accounts.google.com', 'accounts.google.com'].includes(claims.iss)) throw new Error('bad iss');
  if (claims.aud !== creds.clientId) throw new Error('bad aud');
  if (typeof claims.exp !== 'number' || claims.exp * 1000 < Date.now()) throw new Error('expired');
  if (claims.nonce !== st.n) throw new Error('bad nonce');
  if (!claims.sub) throw new Error('no sub');
  // Only sub, verified email, name and avatar URL are kept. Google's access token is discarded.
  return {
    provider: 'google', provider_user_id: String(claims.sub), login: null,
    email: claims.email_verified ? String(claims.email ?? '') || null : null,
    avatar_url: typeof claims.picture === 'string' ? claims.picture : null,
    token_enc: null, scopes: GOOGLE_SCOPES.join(' '), display: String(claims.name ?? claims.email ?? 'Google user'),
  };
}

async function githubIdentity(creds: Creds, code: string, st: OAuthState, redirect: string, f: typeof fetch, crypto: Crypto): Promise<Ident> {
  const tok = await f('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ client_id: creds.clientId, client_secret: creds.clientSecret, code, redirect_uri: redirect, code_verifier: st.v }),
    signal: AbortSignal.timeout(15_000),
  });
  const t = (await tok.json()) as { access_token?: string; scope?: string; error?: string };
  if (!tok.ok || !t.access_token) throw new Error(`github token ${t.error ?? tok.status}`);
  const h = { authorization: `Bearer ${t.access_token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'terrain' };
  const meRes = await f('https://api.github.com/user', { headers: h, signal: AbortSignal.timeout(15_000) });
  if (!meRes.ok) throw new Error(`github user ${meRes.status}`);
  const me = (await meRes.json()) as { id: number; login: string; name?: string; email?: string; avatar_url?: string };
  let email: string | null = me.email ?? null;
  if ((t.scope ?? '').includes('user:email')) {
    const er = await f('https://api.github.com/user/emails', { headers: h, signal: AbortSignal.timeout(15_000) });
    if (er.ok) {
      const list = (await er.json()) as { email: string; primary: boolean; verified: boolean }[];
      email = list.find((e) => e.primary && e.verified)?.email ?? null;
    }
  }
  return {
    provider: 'github', provider_user_id: String(me.id), login: me.login, email,
    avatar_url: me.avatar_url ?? null, token_enc: crypto.encrypt(t.access_token, 'github-token'),
    scopes: (t.scope ?? '').split(/[ ,]+/).filter(Boolean).join(' '), display: me.name || me.login,
  };
}
