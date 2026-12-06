import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from './app';
import { loadConfig } from './config';
import { Keys } from './crypto';
import { Db } from './db';
import { RateLimiter } from './rateLimit';
import type { SessionResponse } from '@terrain/shared';

const ORIGIN = 'http://localhost:5173';
let calls: string[] = [];
let ghUser = { id: 1001, login: 'octo', name: 'Octo Cat', avatar_url: 'https://avatars.githubusercontent.com/u/1' };

const mockFetch: typeof fetch = async (input, init) => {
  const url = String(input);
  calls.push(`${init?.method ?? 'GET'} ${url}`);
  const json = (b: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json', ...headers } });
  if (url === 'https://github.com/login/oauth/access_token') return json({ access_token: 'gho_testtoken', scope: 'read:user' });
  if (url === 'https://api.github.com/user') return json(ghUser, 200, { 'x-oauth-scopes': 'read:user' });
  if (url.startsWith('https://api.github.com/user/orgs')) return json([{ login: 'acme', avatar_url: 'x', description: 'Acme' }]);
  if (url.includes('/repos/acme/app/issues') && init?.method === 'POST') return json({ number: 7, html_url: 'https://github.com/acme/app/issues/7' }, 201);
  if (url.includes('/applications/')) return new Response(null, { status: 204 });
  return json({ message: 'Not Found' }, 404);
};

function setup() {
  const config = loadConfig({ NODE_ENV: 'test', PUBLIC_URL: ORIGIN, GITHUB_CLIENT_ID: 'gid', GITHUB_CLIENT_SECRET: 'gsecret', GOOGLE_CLIENT_ID: 'goog', GOOGLE_CLIENT_SECRET: 'gs', DATA_DIR: ':memory:' });
  const db = Db.open(':memory:');
  const limiter = new RateLimiter();
  return { app: createApp({ config, db, keys: new Keys(config.secret), limiter, fetch: mockFetch }), db };
}

class Browser {
  jar = new Map<string, string>();
  csrf: string | null = null;
  constructor(private app: ReturnType<typeof setup>['app']) {}
  async req(path: string, init: RequestInit & { json?: unknown; noOrigin?: boolean; noCsrf?: boolean } = {}) {
    const headers = new Headers(init.headers);
    if (this.jar.size) headers.set('cookie', [...this.jar].map(([k, v]) => `${k}=${v}`).join('; '));
    const method = init.method ?? 'GET';
    if (method !== 'GET' && !init.noOrigin) headers.set('origin', ORIGIN);
    if (method !== 'GET' && this.csrf && !init.noCsrf) headers.set('x-terrain-csrf', this.csrf);
    let body = init.body;
    if (init.json !== undefined) { body = JSON.stringify(init.json); headers.set('content-type', 'application/json'); }
    const res = await this.app.request(path, { ...init, method, headers, body });
    for (const sc of res.headers.getSetCookie()) {
      const [pair, ...attrs] = sc.split('; ');
      const [k, v] = [pair!.slice(0, pair!.indexOf('=')), pair!.slice(pair!.indexOf('=') + 1)];
      if (attrs.some((a) => /^max-age=0$/i.test(a)) || v === '') this.jar.delete(k); else this.jar.set(k, v);
    }
    return res as Omit<Response, 'json'> & { json(): Promise<any> }; // eslint-disable-line @typescript-eslint/no-explicit-any
  }
  async session() { const r = (await (await this.req('/api/auth/session')).json()) as SessionResponse; this.csrf = r.csrf; return r; }
  /** Drives the GitHub OAuth dance against the mocked provider. */
  async loginGithub(intent: 'login' | 'link' = 'login') {
    const start = await this.req(`/api/auth/github/start?intent=${intent}&tier=identity&returnTo=/app`);
    expect(start.status).toBe(302);
    const loc = new URL(start.headers.get('location')!);
    expect(loc.origin + loc.pathname).toBe('https://github.com/login/oauth/authorize');
    const cb = await this.req(`/api/auth/github/callback?code=abc&state=${loc.searchParams.get('state')}`);
    return { start: loc, cb };
  }
}

let app: ReturnType<typeof setup>['app'];
let db: Db;
beforeEach(() => { calls = []; ghUser = { id: 1001, login: 'octo', name: 'Octo Cat', avatar_url: 'https://avatars.githubusercontent.com/u/1' }; ({ app, db } = setup()); });

describe('oauth', () => {
  it('uses PKCE S256, state, minimal scopes and the exact redirect URI', async () => {
    const b = new Browser(app);
    const { start } = await b.loginGithub();
    expect(start.searchParams.get('code_challenge_method')).toBe('S256');
    expect(start.searchParams.get('code_challenge')).toMatch(/^[\w-]{43}$/);
    expect(start.searchParams.get('scope')).toBe('read:user');
    expect(start.searchParams.get('redirect_uri')).toBe(`${ORIGIN}/api/auth/github/callback`);
  });
  it('google start requests only openid+profile and no offline access', async () => {
    const b = new Browser(app);
    const r = await b.req('/api/auth/google/start?returnTo=/app');
    const u = new URL(r.headers.get('location')!);
    expect(u.searchParams.get('scope')).toBe('openid profile');
    expect(u.searchParams.get('access_type')).toBe('online');
    expect(u.searchParams.get('nonce')).toBeTruthy();
    expect(u.searchParams.get('code_challenge_method')).toBe('S256');
  });
  it('rejects a callback with a mismatched state', async () => {
    const b = new Browser(app);
    await b.req('/api/auth/github/start');
    const r = await b.req('/api/auth/github/callback?code=abc&state=forged');
    expect(r.headers.get('location')).toContain('auth_error=state_mismatch');
    expect((await b.session()).user).toBeNull();
  });
  it('rejects a callback with no pending login', async () => {
    const r = await new Browser(app).req('/api/auth/github/callback?code=abc&state=x');
    expect(r.headers.get('location')).toContain('auth_error=state_expired');
  });
  it('signs in, sets an HttpOnly SameSite cookie and never stores the plaintext token', async () => {
    const b = new Browser(app);
    const { cb } = await b.loginGithub();
    expect(cb.headers.get('location')).toBe('/app');
    const sc = cb.headers.getSetCookie().find((c) => c.startsWith('terrain_s='))!;
    expect(sc).toMatch(/HttpOnly/i);
    expect(sc).toMatch(/SameSite=Lax/i);
    const s = await b.session();
    expect(s.user?.displayName).toBe('Octo Cat');
    expect(s.user?.identities[0]).toMatchObject({ provider: 'github', handle: 'octo' });
    const row = db.get<{ token_enc: string }>('SELECT token_enc FROM identities')!;
    expect(String(row.token_enc)).not.toContain('gho_testtoken');
  });
  it('reports unconfigured providers without crashing', async () => {
    const config = loadConfig({ NODE_ENV: 'test', PUBLIC_URL: ORIGIN, DATA_DIR: ':memory:' });
    const a = createApp({ config, db: Db.open(':memory:'), keys: new Keys(config.secret), limiter: new RateLimiter(), fetch: mockFetch });
    const r = await new Browser(a).req('/api/auth/google/start');
    expect(r.headers.get('location')).toContain('auth_error=google_not_configured');
  });
});

describe('csrf + origin', () => {
  it('blocks state-changing requests without Origin, or without the CSRF token', async () => {
    const b = new Browser(app);
    await b.loginGithub(); await b.session();
    expect((await b.req('/api/auth/logout', { method: 'POST', noOrigin: true })).status).toBe(403);
    expect((await b.req('/api/auth/logout', { method: 'POST', noCsrf: true })).status).toBe(403);
    expect((await b.req('/api/auth/logout', { method: 'POST' })).status).toBe(200);
    expect((await b.session()).user).toBeNull();
  });
  it('rejects a cross-site Origin', async () => {
    const b = new Browser(app);
    const r = await b.req('/api/telemetry', { method: 'POST', json: { kind: 'error', name: 'x' }, headers: { origin: 'https://evil.example' }, noOrigin: true });
    expect(r.status).toBe(403);
  });
});

describe('accounts', () => {
  it('supports two accounts in one browser and switching between them', async () => {
    const b = new Browser(app);
    await b.loginGithub();
    ghUser = { id: 2002, login: 'second', name: 'Second User', avatar_url: '' };
    await b.loginGithub();
    let s = await b.session();
    expect(s.user?.displayName).toBe('Second User');
    expect(s.accounts.length).toBe(2);
    const other = s.accounts.find((a) => a.id !== s.user!.id)!;
    expect((await b.req('/api/auth/switch', { method: 'POST', json: { userId: other.id } })).status).toBe(200);
    s = await b.session();
    expect(s.user?.displayName).toBe('Octo Cat');
    expect((await b.req('/api/auth/switch', { method: 'POST', json: { userId: 'nope' } })).status).toBe(404);
  });
  it('links an identity to the signed-in user and refuses one owned by another user', async () => {
    const a = new Browser(app);
    await a.loginGithub(); await a.session();
    const b = new Browser(app);
    ghUser = { id: 3003, login: 'other', name: 'Other', avatar_url: '' };
    await b.loginGithub(); await b.session();
    // b tries to link github id 1001 which belongs to a
    ghUser = { id: 1001, login: 'octo', name: 'Octo Cat', avatar_url: '' };
    const { cb } = await b.loginGithub('link');
    expect(cb.headers.get('location')).toContain('auth_error=identity_in_use');
  });
});

describe('sync', () => {
  const rec = (id: string, extra: Record<string, unknown> = {}) => ({ id, name: 'W', createdAt: '2025-01-01T00:00:00Z', updatedAt: '2025-01-01T00:00:00Z', ...extra });
  async function authed() { const b = new Browser(app); await b.loginGithub(); await b.session(); return b; }

  it('requires auth', async () => {
    expect((await new Browser(app).req('/api/sync/pull')).status).toBe(401);
  });
  it('round-trips a record and detects a stale write as a conflict', async () => {
    const b = await authed();
    let r = await (await b.req('/api/sync/push', { method: 'POST', json: { deviceId: 'dev1', records: [{ collection: 'workspaces', id: 'w1', baseRev: 0, data: rec('w1') }] } })).json();
    expect(r.applied[0]).toMatchObject({ id: 'w1', rev: 1 });
    r = await (await b.req('/api/sync/push', { method: 'POST', json: { deviceId: 'dev2', records: [{ collection: 'workspaces', id: 'w1', baseRev: 1, data: rec('w1', { name: 'X' }) }] } })).json();
    expect(r.applied[0].rev).toBe(2);
    const stale = await (await b.req('/api/sync/push', { method: 'POST', json: { deviceId: 'dev1', records: [{ collection: 'workspaces', id: 'w1', baseRev: 1, data: rec('w1', { name: 'Y' }) }] } })).json();
    expect(stale.applied).toEqual([]);
    expect(stale.conflicts[0].server).toMatchObject({ rev: 2, data: { name: 'X' } });
    const pull = await (await b.req('/api/sync/pull?cursor=0')).json();
    expect(pull.records.length).toBe(1);
    expect(pull.records[0].data.name).toBe('X');
    const none = await (await b.req(`/api/sync/pull?cursor=${pull.cursor}`)).json();
    expect(none.records).toEqual([]);
  });
  it('isolates users from each other', async () => {
    const a = await authed();
    await a.req('/api/sync/push', { method: 'POST', json: { deviceId: 'd', records: [{ collection: 'workspaces', id: 'w1', baseRev: 0, data: rec('w1') }] } });
    ghUser = { id: 9, login: 'mallory', name: 'Mallory', avatar_url: '' };
    const m = new Browser(app); await m.loginGithub(); await m.session();
    expect((await (await m.req('/api/sync/pull')).json()).records).toEqual([]);
    const r = await (await m.req('/api/sync/push', { method: 'POST', json: { deviceId: 'd', records: [{ collection: 'workspaces', id: 'w1', baseRev: 1, data: rec('w1') }] } })).json();
    expect(r.applied).toEqual([]);
  });
  it('refuses plaintext personal context and secrets', async () => {
    const b = await authed();
    const push = async (collection: string, data: Record<string, unknown>) => (await (await b.req('/api/sync/push', { method: 'POST', json: { deviceId: 'd', records: [{ collection, id: 'x1', baseRev: 0, data }] } })).json()).rejected[0]?.reason;
    expect(await push('context', rec('x1', { text: 'I use vim' }))).toBe('context_must_be_encrypted');
    expect(await push('context', rec('x1', { v: 1, alg: 'AES-256-GCM', iv: 'a', salt: 'b', ct: 'c', text: 'leak' }))).toBe('context_has_plaintext_fields');
    expect(await push('mcpServers', rec('x1', { headers: { Authorization: 'Bearer s' } }))).toBe('secrets_not_allowed');
    const ok = await (await b.req('/api/sync/push', { method: 'POST', json: { deviceId: 'd', records: [{ collection: 'context', id: 'ctx', baseRev: 0, data: { id: 'ctx', createdAt: 'x', updatedAt: 'x', v: 1, alg: 'AES-256-GCM', kdf: 'PBKDF2-SHA256', iter: 600000, iv: 'a', salt: 'b', ct: 'c' } }] } })).json();
    expect(ok.applied.length).toBe(1);
  });
  it('rejects malformed pushes and oversize records', async () => {
    const b = await authed();
    expect((await b.req('/api/sync/push', { method: 'POST', json: { nope: 1 } })).status).toBe(400);
    const big = await (await b.req('/api/sync/push', { method: 'POST', json: { deviceId: 'd', records: [{ collection: 'workspaces', id: 'big', baseRev: 0, data: rec('big', { blob: 'x'.repeat(300_000) }) }] } })).json();
    expect(big.rejected[0].reason).toBe('record_too_large');
  });
  it('deletes the cloud copy of a single collection', async () => {
    const b = await authed();
    await b.req('/api/sync/push', { method: 'POST', json: { deviceId: 'd', records: [{ collection: 'workspaces', id: 'w1', baseRev: 0, data: rec('w1') }] } });
    const r = await (await b.req('/api/sync/data?collection=workspaces', { method: 'DELETE' })).json();
    expect(r.deleted).toBe(1);
  });
});

describe('github proxy', () => {
  it('requires a connected account and talks to GitHub server-side with the stored token', async () => {
    const b = new Browser(app);
    await b.loginGithub(); await b.session();
    const orgs = await (await b.req('/api/github/orgs')).json();
    expect(orgs.orgs[0].login).toBe('acme');
    expect(calls.some((c) => c.includes('/user/orgs'))).toBe(true);
  });
  it('validates owner/repo names and audits writes', async () => {
    const b = new Browser(app);
    await b.loginGithub(); await b.session();
    expect((await b.req('/api/github/repos/..%2Fx/app/branches')).status).toBe(400);
    const r = await b.req('/api/github/repos/acme/app/issues', { method: 'POST', json: { title: 'Hi', body: 'b' } });
    expect(r.status).toBe(201);
    const audit = await (await b.req('/api/account/audit')).json();
    expect(audit.events.some((e: { action: string }) => e.action === 'github.issue.create')).toBe(true);
  });
  it('is unavailable to anonymous callers', async () => {
    expect((await new Browser(app).req('/api/github/orgs')).status).toBe(401);
  });
});

describe('account data ownership', () => {
  it('exports data without tokens, disconnects safely, and deletes everything', async () => {
    const b = new Browser(app);
    await b.loginGithub(); await b.session();
    await b.req('/api/sync/push', { method: 'POST', json: { deviceId: 'd', records: [{ collection: 'workspaces', id: 'w1', baseRev: 0, data: { id: 'w1', updatedAt: 'x', createdAt: 'x' } }] } });
    const exp = await (await b.req('/api/account/export')).text();
    expect(exp).toContain('"w1"');
    expect(exp).not.toContain('gho_testtoken');
    expect(exp).not.toContain('token_enc');
    expect((await b.req('/api/account/identities/github', { method: 'DELETE' })).status).toBe(409); // last identity
    expect((await b.req('/api/account', { method: 'DELETE', json: { confirm: 'nope' } })).status).toBe(400);
    expect((await b.req('/api/account', { method: 'DELETE', json: { confirm: 'DELETE' } })).status).toBe(200);
    expect(calls.some((c) => c.startsWith('DELETE https://api.github.com/applications/gid/grant'))).toBe(true);
    expect(db.get('SELECT COUNT(*) AS n FROM users')!['n']).toBe(0);
    expect(db.get('SELECT COUNT(*) AS n FROM records')!['n']).toBe(0);
    expect((await b.session()).user).toBeNull();
  });
});

describe('platform', () => {
  it('sends security headers', async () => {
    const r = await app.request('/api/health');
    expect(r.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    expect(r.headers.get('x-content-type-options')).toBe('nosniff');
  });
  it('rate limits', async () => {
    let last = 200;
    for (let i = 0; i < 35; i++) last = (await app.request('/api/telemetry', { method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'error', name: 'e' }) })).status;
    expect(last).toBe(429);
  });
  it('accepts valid telemetry and rejects junk', async () => {
    const h = { origin: ORIGIN, 'content-type': 'application/json' };
    expect((await app.request('/api/telemetry', { method: 'POST', headers: h, body: JSON.stringify({ kind: 'error', name: 'TypeError', message: 'x' }) })).status).toBe(204);
    expect((await app.request('/api/telemetry', { method: 'POST', headers: h, body: JSON.stringify({ kind: 'spy' }) })).status).toBe(400);
  });
});
