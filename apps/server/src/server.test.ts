import { describe, expect, it } from 'vitest';
import { createApp } from './app';
import { loadConfig } from './config';
import { isBlockedAddress, validateTarget } from './ssrf';

const ORIGIN = 'http://localhost:5173';
const env = { NODE_ENV: 'test', TERRAIN_SECRET: 'x'.repeat(40), PUBLIC_URL: ORIGIN, GITHUB_CLIENT_ID: 'gh-id', GITHUB_CLIENT_SECRET: 'gh-secret', GOOGLE_CLIENT_ID: 'g-id', GOOGLE_CLIENT_SECRET: 'g-secret' } as NodeJS.ProcessEnv;

function jar() {
  const store = new Map<string, string>();
  return {
    absorb(res: Response) {
      for (const sc of res.headers.getSetCookie()) {
        const [pair, ...attrs] = sc.split(';');
        const [k, ...v] = pair.split('=');
        if (attrs.some((a) => /max-age=0/i.test(a)) || v.join('=') === '') store.delete(k.trim());
        else store.set(k.trim(), v.join('='));
      }
    },
    header: () => [...store].map(([k, v]) => `${k}=${v}`).join('; '),
  };
}

function ghFetch(calls: { url: string; auth?: string }[] = []): typeof fetch {
  return (async (input: any, init?: any) => {
    const url = String(input);
    calls.push({ url, auth: init?.headers?.authorization });
    if (url.endsWith('/login/oauth/access_token')) return Response.json({ access_token: 'gho_secret_token', scope: 'read:user,user:email,public_repo,read:org' });
    if (url === 'https://api.github.com/user') return Response.json({ id: 4242, login: 'octo', name: 'Octo Cat', avatar_url: 'https://avatars.githubusercontent.com/u/1' });
    if (url.endsWith('/user/emails')) return Response.json([{ email: 'octo@example.com', primary: true, verified: true }]);
    if (url.startsWith('https://api.github.com/repos/')) return Response.json({ full_name: 'acme/app' });
    return new Response('nope', { status: 404 });
  }) as typeof fetch;
}

async function signIn(t: ReturnType<typeof createApp>, cookies = jar()) {
  const start = await t.app.request('/auth/github/start?tier=public&return=/app/github');
  expect(start.status).toBe(302);
  cookies.absorb(start);
  const loc = new URL(start.headers.get('location')!);
  const res = await t.app.request(`/auth/github/callback?code=abc&state=${loc.searchParams.get('state')}`, { headers: { cookie: cookies.header() } });
  cookies.absorb(res);
  return { res, loc, cookies };
}
const post = (t: ReturnType<typeof createApp>, path: string, cookies: ReturnType<typeof jar>, csrf: string | null, body: unknown, origin: string | null = ORIGIN) =>
  t.app.request(path, { method: 'POST', headers: { cookie: cookies.header(), 'content-type': 'application/json', ...(origin ? { origin } : {}), ...(csrf ? { 'x-terrain-csrf': csrf } : {}) }, body: JSON.stringify(body) });

describe('oauth + session', () => {
  it('runs the GitHub flow with PKCE, state and least-privilege scopes', async () => {
    const t = createApp(loadConfig(env), { fetch: ghFetch() });
    const { res, loc, cookies } = await signIn(t);
    expect(loc.origin + loc.pathname).toBe('https://github.com/login/oauth/authorize');
    expect(loc.searchParams.get('scope')).toBe('read:user user:email read:org public_repo');
    expect(loc.searchParams.get('code_challenge_method')).toBe('S256');
    expect(loc.searchParams.get('redirect_uri')).toBe(`${ORIGIN}/auth/github/callback`);
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/app/github');
    const s = await (await t.app.request('/api/session', { headers: { cookie: cookies.header() } })).json() as any;
    expect(s.user.displayName).toBe('Octo Cat');
    expect(s.user.identities[0]).toMatchObject({ provider: 'github', login: 'octo' });
    expect(JSON.stringify(s)).not.toContain('gho_secret_token');
    expect(typeof s.csrf).toBe('string');
  });

  it('rejects a callback with a wrong state', async () => {
    const t = createApp(loadConfig(env), { fetch: ghFetch() });
    const c = jar();
    c.absorb(await t.app.request('/auth/github/start'));
    const res = await t.app.request('/auth/github/callback?code=abc&state=forged', { headers: { cookie: c.header() } });
    expect(res.headers.get('location')).toContain('/signin?error=invalid_state');
  });

  it('refuses open redirects in `return`', async () => {
    const t = createApp(loadConfig(env), { fetch: ghFetch() });
    const c = jar();
    const s = await t.app.request('/auth/github/start?return=//evil.example');
    c.absorb(s);
    const state = new URL(s.headers.get('location')!).searchParams.get('state');
    const res = await t.app.request(`/auth/github/callback?code=1&state=${state}`, { headers: { cookie: c.header() } });
    expect(res.headers.get('location')).toBe('/app');
  });

  it('reports unconfigured providers instead of pretending', async () => {
    const t = createApp(loadConfig({ NODE_ENV: 'test', TERRAIN_SECRET: 'x'.repeat(40), PUBLIC_URL: ORIGIN } as NodeJS.ProcessEnv));
    const s = await (await t.app.request('/api/session')).json() as any;
    expect(s.providers).toEqual({ google: false, github: false });
    const r = await t.app.request('/auth/google/start');
    expect(r.headers.get('location')).toBe('/signin?error=not_configured');
  });

  it('supports multiple accounts, switching and logout', async () => {
    let ghId = 1;
    const base = ghFetch();
    const f = (async (i: any, n: any) => (String(i) === 'https://api.github.com/user' ? Response.json({ id: ghId, login: 'user' + ghId, name: 'User ' + ghId }) : base(i, n))) as typeof fetch;
    const t = createApp(loadConfig(env), { fetch: f });
    const cookies = jar();
    await signIn(t, cookies);
    const first = await (await t.app.request('/api/session', { headers: { cookie: cookies.header() } })).json() as any;
    // add a second, separate account in the same browser
    ghId = 2;
    const start = await t.app.request('/auth/github/start?mode=add');
    cookies.absorb(start);
    const state = new URL(start.headers.get('location')!).searchParams.get('state');
    cookies.absorb(await t.app.request(`/auth/github/callback?code=x&state=${state}`, { headers: { cookie: cookies.header() } }));
    const second = await (await t.app.request('/api/session', { headers: { cookie: cookies.header() } })).json() as any;
    expect(second.user.id).not.toBe(first.user.id);
    expect(second.accounts.map((a: any) => a.userId).sort()).toEqual([first.user.id, second.user.id].sort());
    // switch back
    expect((await post(t, '/api/session/switch', cookies, second.csrf, { userId: first.user.id })).status).toBe(200);
    expect((await post(t, '/api/session/switch', cookies, second.csrf, { userId: 'someone-else' })).status).toBe(400);
    const sw = await post(t, '/api/session/switch', cookies, second.csrf, { userId: first.user.id });
    cookies.absorb(sw);
    const back = await (await t.app.request('/api/session', { headers: { cookie: cookies.header() } })).json() as any;
    expect(back.user.id).toBe(first.user.id);
    // logout of the active account leaves the other signed in
    cookies.absorb(await post(t, '/api/auth/logout', cookies, back.csrf, {}));
    const after = await (await t.app.request('/api/session', { headers: { cookie: cookies.header() } })).json() as any;
    expect(after.user.id).toBe(second.user.id);
    // sign out everywhere
    cookies.absorb(await post(t, '/api/auth/logout', cookies, after.csrf, { all: true }));
    expect((await (await t.app.request('/api/session', { headers: { cookie: cookies.header() } })).json() as any).user).toBeNull();
  });
});

describe('csrf + origin', () => {
  it('rejects cross-origin and missing-token writes', async () => {
    const t = createApp(loadConfig(env), { fetch: ghFetch() });
    const { cookies } = await signIn(t);
    const s = await (await t.app.request('/api/session', { headers: { cookie: cookies.header() } })).json() as any;
    const body = { ops: [{ collection: 'workspaces', id: 'ws_000001', baseVersion: 0, deleted: false, updatedAt: 1, data: { name: 'x' } }] };
    expect((await post(t, '/api/sync/push', cookies, s.csrf, body, 'https://evil.example')).status).toBe(403);
    expect((await post(t, '/api/sync/push', cookies, null, body)).status).toBe(403);
    expect((await post(t, '/api/sync/push', cookies, 'wrong', body)).status).toBe(403);
    expect((await post(t, '/api/sync/push', cookies, s.csrf, body)).status).toBe(200);
  });
  it('requires a session for data routes', async () => {
    const t = createApp(loadConfig(env));
    expect((await t.app.request('/api/sync/pull')).status).toBe(401);
    expect((await t.app.request('/api/export')).status).toBe(401);
  });
});

describe('sync', () => {
  it('versions records, reports conflicts and pulls by cursor', async () => {
    const t = createApp(loadConfig(env), { fetch: ghFetch() });
    const { cookies } = await signIn(t);
    const s = await (await t.app.request('/api/session', { headers: { cookie: cookies.header() } })).json() as any;
    const op = (baseVersion: number, name: string) => ({ ops: [{ collection: 'workspaces', id: 'ws_abcdef', baseVersion, deleted: false, updatedAt: Date.now(), data: { name } }] });
    const r1 = await (await post(t, '/api/sync/push', cookies, s.csrf, op(0, 'one'))).json() as any;
    expect(r1.results[0]).toMatchObject({ status: 'ok', version: 1 });
    const r2 = await (await post(t, '/api/sync/push', cookies, s.csrf, op(1, 'two'))).json() as any;
    expect(r2.results[0]).toMatchObject({ status: 'ok', version: 2 });
    const stale = await (await post(t, '/api/sync/push', cookies, s.csrf, op(1, 'stale'))).json() as any;
    expect(stale.results[0].status).toBe('conflict');
    expect(stale.results[0].server.data.name).toBe('two');
    const pull = await (await t.app.request('/api/sync/pull?since=0', { headers: { cookie: cookies.header() } })).json() as any;
    expect(pull.records).toHaveLength(1);
    expect(pull.records[0].data.name).toBe('two');
    const empty = await (await t.app.request(`/api/sync/pull?since=${pull.cursor}`, { headers: { cookie: cookies.header() } })).json() as any;
    expect(empty.records).toHaveLength(0);
  });
  it('rejects unknown collections and malformed ids', async () => {
    const t = createApp(loadConfig(env), { fetch: ghFetch() });
    const { cookies } = await signIn(t);
    const s = await (await t.app.request('/api/session', { headers: { cookie: cookies.header() } })).json() as any;
    const bad = (collection: string, id: string) => post(t, '/api/sync/push', cookies, s.csrf, { ops: [{ collection, id, baseVersion: 0, deleted: false, updatedAt: 1, data: {} }] });
    expect((await bad('users', 'abcdefgh')).status).toBe(400);
    expect((await bad('workspaces', '../etc')).status).toBe(400);
  });
  it('isolates users from each other', async () => {
    const a = createApp(loadConfig(env), { fetch: ghFetch() });
    const { cookies } = await signIn(a);
    const s = await (await a.app.request('/api/session', { headers: { cookie: cookies.header() } })).json() as any;
    await post(a, '/api/sync/push', cookies, s.csrf, { ops: [{ collection: 'workspaces', id: 'ws_private', baseVersion: 0, deleted: false, updatedAt: 1, data: { name: 'secret' } }] });
    // second user on the same database
    const other = ghFetch();
    const b = createApp(loadConfig(env), { db: a.db, fetch: (async (i: any, n: any) => (String(i) === 'https://api.github.com/user' ? Response.json({ id: 999, login: 'mallory' }) : other(i, n))) as typeof fetch });
    const { cookies: c2 } = await signIn(b);
    const pull = await (await b.app.request('/api/sync/pull', { headers: { cookie: c2.header() } })).json() as any;
    expect(pull.records).toHaveLength(0);
  });
});

describe('github proxy', () => {
  it('injects the token server-side and only forwards allow-listed paths', async () => {
    const calls: { url: string; auth?: string }[] = [];
    const t = createApp(loadConfig(env), { fetch: ghFetch(calls) });
    const { cookies } = await signIn(t);
    const s = await (await t.app.request('/api/session', { headers: { cookie: cookies.header() } })).json() as any;
    const ok = await t.app.request('/api/github/repos/acme/app', { headers: { cookie: cookies.header() } });
    expect(ok.status).toBe(200);
    expect(calls.at(-1)?.auth).toBe('Bearer gho_secret_token');
    for (const p of ['/api/github/user/keys', '/api/github/repos/acme/app/hooks', '/api/github/repos/acme/app/../../admin']) {
      expect((await t.app.request(p, { headers: { cookie: cookies.header() } })).status).toBeGreaterThanOrEqual(400);
    }
    const del = await t.app.request('/api/github/repos/acme/app', { method: 'DELETE', headers: { cookie: cookies.header(), origin: ORIGIN, 'x-terrain-csrf': s.csrf } });
    expect(del.status).toBe(403);
  });
});

describe('account ownership', () => {
  it('exports data and deletes everything', async () => {
    const t = createApp(loadConfig(env), { fetch: ghFetch() });
    const { cookies } = await signIn(t);
    const s = await (await t.app.request('/api/session', { headers: { cookie: cookies.header() } })).json() as any;
    await post(t, '/api/sync/push', cookies, s.csrf, { ops: [{ collection: 'workspaces', id: 'ws_export', baseVersion: 0, deleted: false, updatedAt: 1, data: { name: 'mine' } }] });
    const exp = await (await t.app.request('/api/export', { headers: { cookie: cookies.header() } })).json() as any;
    expect(exp.records[0].data.name).toBe('mine');
    expect(JSON.stringify(exp)).not.toContain('gho_secret_token');
    expect((await t.app.request('/api/account', { method: 'DELETE', headers: { cookie: cookies.header(), origin: ORIGIN, 'x-terrain-csrf': s.csrf, 'content-type': 'application/json' }, body: JSON.stringify({}) })).status).toBe(400);
    const del = await t.app.request('/api/account', { method: 'DELETE', headers: { cookie: cookies.header(), origin: ORIGIN, 'x-terrain-csrf': s.csrf, 'content-type': 'application/json' }, body: JSON.stringify({ confirm: 'DELETE' }) });
    expect(del.status).toBe(200);
    expect(t.db.sql.prepare('SELECT COUNT(*) n FROM records').get()).toEqual({ n: 0 });
    expect(t.db.sql.prepare('SELECT COUNT(*) n FROM users').get()).toEqual({ n: 0 });
    expect(t.db.sql.prepare('SELECT COUNT(*) n FROM identities').get()).toEqual({ n: 0 });
  });
});

describe('ssrf guard', () => {
  it('blocks private, loopback, link-local and metadata addresses', () => {
    for (const a of ['127.0.0.1', '10.1.2.3', '192.168.0.9', '172.16.0.1', '169.254.169.254', '100.64.0.1', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1', '0.0.0.0']) expect(isBlockedAddress(a), a).toBe(true);
    for (const a of ['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111']) expect(isBlockedAddress(a), a).toBe(false);
  });
  it('validates proxy targets', () => {
    expect(validateTarget('https://mcp.example.com/mcp', false)).not.toBeNull();
    expect(validateTarget('http://mcp.example.com/mcp', false)).toBeNull();
    expect(validateTarget('https://localhost/mcp', false)).toBeNull();
    expect(validateTarget('https://169.254.169.254/latest', false)).toBeNull();
    expect(validateTarget('https://user:pw@example.com', false)).toBeNull();
    expect(validateTarget('http://localhost:3000/mcp', true)).not.toBeNull();
  });
});

describe('security headers', () => {
  it('sets a strict CSP and friends', async () => {
    const t = createApp(loadConfig(env));
    const r = await t.app.request('/api/health');
    expect(r.headers.get('content-security-policy')).toContain("default-src 'self'");
    expect(r.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    expect(r.headers.get('x-content-type-options')).toBe('nosniff');
  });
});

describe('model proxy and page reader', () => {
  it('need a session and a CSRF token', async () => {
    const t = createApp(loadConfig(env), { fetch: ghFetch() });
    const body = { url: 'https://integrate.api.nvidia.com/v1/chat/completions', body: '{}' };
    expect((await post(t, '/api/llm/proxy', jar(), null, body)).status).toBe(401);
    expect((await post(t, '/api/web/read', jar(), null, { url: 'https://example.com' })).status).toBe(401);
    const { cookies } = await signIn(t);
    expect((await post(t, '/api/llm/proxy', cookies, null, body)).status).toBe(403);
  });
  it('refuse internal hosts and paths that are not model endpoints', async () => {
    const t = createApp(loadConfig(env), { fetch: ghFetch() });
    const { cookies } = await signIn(t);
    const s = await (await t.app.request('/api/session', { headers: { cookie: cookies.header() } })).json() as any;
    for (const url of ['https://127.0.0.1/v1/chat/completions', 'http://api.example.com/v1/chat/completions', 'https://api.github.com/user']) {
      expect((await post(t, '/api/llm/proxy', cookies, s.csrf, { url, body: '{}' })).status).toBe(400);
    }
    expect((await post(t, '/api/web/read', cookies, s.csrf, { url: 'https://169.254.169.254/' })).status).toBe(400);
  });
  it('sandboxes the Python page and isolates the app', async () => {
    const t = createApp(loadConfig(env));
    const box = await t.app.request('/sandbox/python.html');
    expect(box.headers.get('content-security-policy')).toContain('sandbox allow-scripts');
    expect(box.headers.get('content-security-policy')).not.toContain('allow-same-origin');
    const page = await t.app.request('/api/health');
    expect(page.headers.get('cross-origin-embedder-policy')).toBe('credentialless');
  });
});
