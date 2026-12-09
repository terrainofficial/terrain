import { Hono } from 'hono';
import { z } from 'zod';
import { MAX_DOC_BYTES, MAX_PUSH_OPS, pushRequestSchema, type PushResponse, type PushResult } from '@terrain/shared';
import { request as httpsRequest } from 'node:https';
import { request as httpRequest } from 'node:http';
import { Readable } from 'node:stream';
import type { Config } from './config';
import type { Crypto } from './crypto';
import { sha256 } from './crypto';
import type { Db } from './db';
import { GITHUB_TIERS, GOOGLE_SCOPES } from './oauth';
import { clientIp, rateLimit, type RateLimiter } from './security';
import type { Sessions, Vars } from './session';
import { guardedLookup, validateTarget } from './ssrf';
import { BlockedTarget, open, readPage, streamBody, searchWeb } from './proxy';

export function apiRoutes(cfg: Config, db: Db, crypto: Crypto, sessions: Sessions, rl: RateLimiter, fetchImpl: typeof fetch = fetch) {
  const app = new Hono<{ Variables: Vars }>();
  const auth = sessions.requireAuth();
  const ipOf = (c: any) => crypto.pseudonym(clientIp(c, cfg));
  const auditFor = (c: any, action: string, meta?: unknown) => db.audit(c.get('userId') ?? null, action, ipOf(c), c.req.header('user-agent') ?? null, meta);

  app.use('*', rateLimit(rl, cfg, 'api', 600));

  app.get('/health', (c) => c.json({ ok: true, time: Date.now() }));

  // ---------------------------------------------------------------- session
  app.get('/session', (c) => {
    const user = c.get('user');
    const hash = c.get('sessionHash');
    const identities = user ? db.identitiesOf(user.id) : [];
    return c.json({
      user: user ? {
        id: user.id, displayName: user.display_name, email: user.email, avatarUrl: user.avatar_url,
        identities: identities.map((i) => ({ provider: i.provider, login: i.login, avatarUrl: i.avatar_url, scopes: (i.scopes ?? '').split(' ').filter(Boolean) })),
      } : null,
      csrf: hash ? sessions.csrfToken(hash) : null,
      accounts: sessions.accounts(c),
      providers: { google: !!cfg.google, github: !!cfg.github },
      scopes: { google: GOOGLE_SCOPES, github: GITHUB_TIERS },
      serverTime: Date.now(),
    });
  });

  app.post('/session/switch', auth, async (c) => {
    const body = z.object({ userId: z.string().max(64) }).safeParse(await c.req.json().catch(() => null));
    if (!body.success || !sessions.switchTo(c, body.data.userId)) return c.json({ error: 'unknown_account' }, 400);
    return c.json({ ok: true });
  });

  app.post('/auth/logout', async (c) => {
    // Logout is allowed without the CSRF header (worst case: someone logs you out) but still origin-checked.
    const body = z.object({ all: z.boolean().optional() }).safeParse(await c.req.json().catch(() => ({})));
    const uid = c.get('userId');
    if (uid) db.audit(uid, 'auth.logout', ipOf(c), c.req.header('user-agent') ?? null, { all: !!(body.success && body.data.all) });
    sessions.logout(c, !!(body.success && body.data.all));
    return c.json({ ok: true });
  });

  app.get('/sessions', auth, (c) => {
    const cur = c.get('sessionHash');
    return c.json({
      sessions: db.sessionsOf(c.get('userId')!).map((s) => ({
        id: s.id_hash.slice(0, 16), current: s.id_hash === cur, createdAt: s.created_at, lastSeen: s.last_seen, userAgent: s.user_agent,
      })),
    });
  });
  app.delete('/sessions/:id', auth, (c) => {
    const prefix = c.req.param('id');
    const target = db.sessionsOf(c.get('userId')!).find((s) => s.id_hash.slice(0, 16) === prefix);
    if (!target) return c.json({ error: 'not_found' }, 404);
    db.deleteSessionOwned(c.get('userId')!, target.id_hash);
    auditFor(c, 'session.revoked');
    return c.json({ ok: true });
  });

  // ---------------------------------------------------------------- identities
  app.delete('/identities/:provider', auth, async (c) => {
    const provider = c.req.param('provider');
    const uid = c.get('userId')!;
    const ids = db.identitiesOf(uid);
    const target = ids.find((i) => i.provider === provider);
    if (!target) return c.json({ error: 'not_connected' }, 404);
    if (ids.length < 2) return c.json({ error: 'last_identity', message: 'Connect another sign-in method first, or delete your account.' }, 409);
    if (provider === 'github' && target.token_enc && cfg.github) {
      const token = crypto.decrypt(target.token_enc, 'github-token');
      if (token) {
        // Best effort: revoke the grant at GitHub so the token cannot be used again.
        fetchImpl(`https://api.github.com/applications/${cfg.github.clientId}/grant`, {
          method: 'DELETE',
          headers: { authorization: 'Basic ' + Buffer.from(`${cfg.github.clientId}:${cfg.github.clientSecret}`).toString('base64'), accept: 'application/vnd.github+json', 'user-agent': 'terrain', 'content-type': 'application/json' },
          body: JSON.stringify({ access_token: token }),
          signal: AbortSignal.timeout(10_000),
        }).catch(() => {});
      }
    }
    db.deleteIdentity(uid, provider);
    auditFor(c, `identity.disconnected.${provider}`);
    return c.json({ ok: true });
  });

  // ---------------------------------------------------------------- data ownership
  app.get('/export', auth, (c) => {
    const uid = c.get('userId')!;
    const user = db.getUser(uid)!;
    auditFor(c, 'account.export');
    const body = {
      exportedAt: new Date().toISOString(),
      format: 'terrain-export/1',
      account: { id: user.id, displayName: user.display_name, email: user.email, createdAt: user.created_at },
      identities: db.identitiesOf(uid).map((i) => ({ provider: i.provider, login: i.login, email: i.email, scopes: i.scopes })),
      sessions: db.sessionsOf(uid).map((s) => ({ createdAt: s.created_at, lastSeen: s.last_seen, userAgent: s.user_agent })),
      records: db.allRecords(uid),
      audit: db.auditOf(uid, 1000),
      note: 'Records in the "context" collection are end-to-end encrypted; they are exported as ciphertext because the server cannot read them.',
    };
    c.header('Content-Disposition', 'attachment; filename="terrain-export.json"');
    return c.json(body);
  });

  app.delete('/account', auth, async (c) => {
    const body = z.object({ confirm: z.literal('DELETE') }).safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: 'confirmation_required' }, 400);
    const uid = c.get('userId')!;
    const gh = db.identitiesOf(uid).find((i) => i.provider === 'github');
    const token = gh?.token_enc ? crypto.decrypt(gh.token_enc, 'github-token') : null;
    if (token && cfg.github) {
      fetchImpl(`https://api.github.com/applications/${cfg.github.clientId}/grant`, {
        method: 'DELETE',
        headers: { authorization: 'Basic ' + Buffer.from(`${cfg.github.clientId}:${cfg.github.clientSecret}`).toString('base64'), accept: 'application/vnd.github+json', 'user-agent': 'terrain', 'content-type': 'application/json' },
        body: JSON.stringify({ access_token: token }),
        signal: AbortSignal.timeout(10_000),
      }).catch(() => {});
    }
    db.deleteUser(uid);
    sessions.logout(c, false);
    return c.json({ ok: true });
  });

  app.get('/audit', auth, (c) => c.json({ entries: db.auditOf(c.get('userId')!, 200) }));

  // ---------------------------------------------------------------- sync
  app.post('/sync/push', auth, rateLimit(rl, cfg, 'sync', 240), async (c) => {
    const text = await c.req.text();
    if (text.length > 4 * 1024 * 1024) return c.json({ error: 'too_large' }, 413);
    let json: unknown;
    try { json = JSON.parse(text); } catch { return c.json({ error: 'bad_json' }, 400); }
    const parsed = pushRequestSchema.safeParse(json);
    if (!parsed.success) return c.json({ error: 'invalid', issues: parsed.error.issues.slice(0, 5) }, 400);
    const uid = c.get('userId')!;
    const results: PushResult[] = [];
    db.tx(() => {
      for (const op of parsed.data.ops.slice(0, MAX_PUSH_OPS)) {
        if (JSON.stringify(op.data).length > MAX_DOC_BYTES) {
          results.push({ collection: op.collection, id: op.id, status: 'rejected', reason: 'too_large' });
          continue;
        }
        const r = db.applyOp(uid, op);
        if (r.ok) results.push({ collection: op.collection, id: op.id, status: 'ok', version: r.version, seq: r.seq });
        else if (r.reason === 'conflict') results.push({ collection: op.collection, id: op.id, status: 'conflict', server: r.server });
        else results.push({ collection: op.collection, id: op.id, status: 'rejected', reason: 'quota' });
      }
    });
    const ok = results.filter((r) => r.status === 'ok').length;
    if (ok) auditFor(c, 'sync.push', { ok, conflicts: results.filter((r) => r.status === 'conflict').length });
    return c.json({ results } satisfies PushResponse);
  });

  app.get('/sync/pull', auth, rateLimit(rl, cfg, 'sync', 240), (c) => {
    const q = z.object({ since: z.coerce.number().int().min(0).default(0), limit: z.coerce.number().int().min(1).max(500).default(300) }).safeParse(c.req.query());
    if (!q.success) return c.json({ error: 'invalid' }, 400);
    return c.json(db.pull(c.get('userId')!, q.data.since, q.data.limit));
  });

  // ---------------------------------------------------------------- GitHub proxy
  // The OAuth token never reaches the browser. Only an allow-list of REST paths is forwarded;
  // GitHub itself enforces repository and organisation permissions for the signed-in user.
  const seg = '[A-Za-z0-9_.-]+';
  const ghAllow: { re: RegExp; methods: string[] }[] = [
    { re: /^user$/, methods: ['GET'] },
    { re: /^user\/orgs$/, methods: ['GET'] },
    { re: /^user\/repos$/, methods: ['GET'] },
    { re: new RegExp(`^orgs/${seg}/repos$`), methods: ['GET'] },
    { re: new RegExp(`^users/${seg}/repos$`), methods: ['GET'] },
    { re: new RegExp(`^repos/${seg}/${seg}$`), methods: ['GET'] },
    { re: new RegExp(`^repos/${seg}/${seg}/(branches|commits|pulls|issues|readme|languages|contributors|forks)$`), methods: ['GET', 'POST'] },
    { re: new RegExp(`^repos/${seg}/${seg}/(branches|commits|pulls|issues|comments)/[^/]+$`), methods: ['GET', 'PATCH'] },
    { re: new RegExp(`^repos/${seg}/${seg}/(pulls|issues)/\\d+/(comments|files|commits|reviews)$`), methods: ['GET', 'POST'] },
    { re: new RegExp(`^repos/${seg}/${seg}/compare/.+$`), methods: ['GET'] },
    { re: new RegExp(`^repos/${seg}/${seg}/contents(/.*)?$`), methods: ['GET', 'PUT'] },
    { re: new RegExp(`^repos/${seg}/${seg}/git/(trees|blobs|commits)(/.*)?$`), methods: ['GET'] },
    { re: new RegExp(`^repos/${seg}/${seg}/git/ref(s)?/heads(/.*)?$`), methods: ['GET', 'POST', 'PATCH'] },
    { re: new RegExp(`^repos/${seg}/${seg}/git/matching-refs/heads(/.*)?$`), methods: ['GET'] },
  ];
  app.all('/github/*', auth, rateLimit(rl, cfg, 'proxy', 240), async (c) => {
    const path = c.req.path.replace(/^\/api\/github\//, '');
    if (path.includes('..') || path.includes('//') || path.includes('%')) return c.json({ error: 'bad_path' }, 400);
    const rule = ghAllow.find((r) => r.re.test(path));
    if (!rule || !rule.methods.includes(c.req.method)) return c.json({ error: 'not_allowed' }, 403);
    const ident = db.identitiesOf(c.get('userId')!).find((i) => i.provider === 'github');
    const token = ident?.token_enc ? crypto.decrypt(ident.token_enc, 'github-token') : null;
    if (!token) return c.json({ error: 'github_not_connected' }, 409);

    const url = new URL(`https://api.github.com/${path}`);
    for (const [k, v] of Object.entries(c.req.query())) if (/^[a-z_]{1,30}$/.test(k)) url.searchParams.set(k, String(v).slice(0, 200));
    const isWrite = c.req.method !== 'GET';
    const body = isWrite ? await c.req.text() : undefined;
    if (body && body.length > 1_500_000) return c.json({ error: 'too_large' }, 413);
    const res = await fetchImpl(url, {
      method: c.req.method,
      headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'terrain', ...(body ? { 'content-type': 'application/json' } : {}) },
      body,
      signal: AbortSignal.timeout(25_000),
    }).catch(() => null);
    if (!res) return c.json({ error: 'upstream_unreachable' }, 502);
    if (isWrite) auditFor(c, 'github.write', { method: c.req.method, path: path.split('/').slice(0, 4).join('/'), status: res.status });
    const headers = new Headers({ 'content-type': res.headers.get('content-type') ?? 'application/json' });
    for (const h of ['x-ratelimit-remaining', 'x-ratelimit-reset', 'x-oauth-scopes', 'link']) {
      const v = res.headers.get(h);
      if (v) headers.set(h, v);
    }
    return new Response(await res.arrayBuffer(), { status: res.status, headers });
  });

  // ---------------------------------------------------------------- MCP proxy (Streamable HTTP)
  const hop = new Set(['host', 'connection', 'content-length', 'cookie', 'origin', 'referer', 'transfer-encoding', 'upgrade', 'x-terrain-csrf']);
  const proxySchema = z.object({
    url: z.string().max(2048),
    method: z.enum(['POST', 'DELETE']).default('POST'),
    headers: z.record(z.string().max(4096)).default({}),
    body: z.string().max(2_000_000).optional(),
  });
  app.post('/mcp/proxy', auth, rateLimit(rl, cfg, 'proxy', 240), async (c) => {
    const p = proxySchema.safeParse(await c.req.json().catch(() => null));
    if (!p.success) return c.json({ error: 'invalid' }, 400);
    const target = validateTarget(p.data.url, cfg.allowPrivateMcp);
    if (!target) return c.json({ error: 'blocked_target' }, 400);
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(p.data.headers)) {
      const lk = k.toLowerCase();
      if (!hop.has(lk) && /^[a-z0-9-]+$/.test(lk)) headers[lk] = v;
    }
    headers['user-agent'] = 'terrain-mcp-proxy';
    headers['content-length'] = String(Buffer.byteLength(p.data.body ?? ''));
    const reqFn = target.protocol === 'https:' ? httpsRequest : httpRequest;
    const result = await new Promise<Response>((resolve) => {
      const r = reqFn(target, { method: p.data.method, headers, lookup: guardedLookup(cfg.allowPrivateMcp) as any, timeout: 60_000 }, (up) => {
        const out = new Headers();
        for (const h of ['content-type', 'mcp-session-id', 'mcp-protocol-version', 'www-authenticate']) {
          const v = up.headers[h];
          if (typeof v === 'string') out.set(h, v);
        }
        let total = 0;
        const limited = Readable.from((async function* () {
          for await (const chunk of up) {
            total += (chunk as Buffer).length;
            if (total > 8 * 1024 * 1024) { up.destroy(); return; }
            yield chunk;
          }
        })());
        resolve(new Response(Readable.toWeb(limited) as any, { status: up.statusCode ?? 502, headers: out }));
      });
      r.on('timeout', () => r.destroy(new Error('timeout')));
      r.on('error', (e: any) => resolve(Response.json({ error: e?.code === 'EBLOCKED' ? 'blocked_target' : 'upstream_unreachable' }, { status: e?.code === 'EBLOCKED' ? 400 : 502 })));
      if (p.data.body) r.write(p.data.body);
      r.end();
    });
    auditFor(c, 'mcp.proxy', { host: target.hostname, status: result.status });
    return result;
  });

  // ---------------------------------------------------------------- model proxy (APIs that refuse browser calls)
  const llmSchema = z.object({ url: z.string().max(2048), headers: z.record(z.string().max(4096)).default({}), body: z.string().max(4_000_000) });
  const llmHeaders = new Set(['authorization', 'x-api-key', 'anthropic-version', 'content-type']);
  app.post('/llm/proxy', auth, rateLimit(rl, cfg, 'llm', 120), async (c) => {
    const p = llmSchema.safeParse(await c.req.json().catch(() => null));
    if (!p.success) return c.json({ error: 'invalid' }, 400);
    const target = validateTarget(p.data.url, false);
    if (!target || !/\/(chat\/completions|v1\/messages)$/.test(target.pathname)) return c.json({ error: 'blocked_target' }, 400);
    // The key is forwarded and never stored or logged.
    const headers: Record<string, string> = { 'user-agent': 'terrain-llm-proxy', 'accept-encoding': 'identity' };
    for (const [k, v] of Object.entries(p.data.headers)) if (llmHeaders.has(k.toLowerCase())) headers[k.toLowerCase()] = v;
    try {
      const up = await open(target, { method: 'POST', headers, body: p.data.body, timeout: 120_000 });
      auditFor(c, 'llm.proxy', { host: target.hostname, status: up.statusCode });
      const status = up.statusCode ?? 502;
      if (status >= 300 && status < 400) { up.destroy(); return c.json({ error: 'upstream_redirected' }, 502); }
      return new Response(streamBody(up, 16 * 1024 * 1024), { status, headers: { 'content-type': up.headers['content-type'] ?? 'application/json', 'cache-control': 'no-store', 'x-terrain-proxy': 'upstream' } });
    } catch (e) {
      return c.json({ error: (e as { code?: string }).code === 'EBLOCKED' ? 'blocked_target' : 'upstream_unreachable' }, 502);
    }
  });

  // ---------------------------------------------------------------- read a public web page
  app.post('/web/read', auth, rateLimit(rl, cfg, 'web', 60), async (c) => {
    const p = z.object({ url: z.string().max(2048) }).safeParse(await c.req.json().catch(() => null));
    if (!p.success) return c.json({ error: 'invalid' }, 400);
    try {
      const page = await readPage(p.data.url);
      auditFor(c, 'web.read', { host: new URL(page.url).hostname, status: page.status });
      return c.json(page);
    } catch (e) {
      const blocked = e instanceof BlockedTarget || (e as { code?: string }).code === 'EBLOCKED';
      return c.json({ error: blocked ? 'blocked_target' : 'upstream_unreachable' }, blocked ? 400 : 502);
    }
  });

  app.post('/web/search', auth, rateLimit(rl, cfg, 'web', 60), async (c) => {
    const p = z.object({ query: z.string().trim().min(1).max(500) }).safeParse(await c.req.json().catch(() => null));
    if (!p.success) return c.json({ error: 'invalid' }, 400);
    try {
      const text = await searchWeb(p.data.query);
      auditFor(c, 'web.search', {});
      return c.json({ text });
    } catch {
      return c.json({ error: 'search_unavailable' }, 502);
    }
  });

  // ---------------------------------------------------------------- opt-in telemetry
  const evt = z.object({
    kind: z.enum(['error', 'vitals', 'quality']),
    app: z.string().max(40),
    route: z.string().max(200).optional(),
    message: z.string().max(500).optional(),
    stack: z.string().max(3000).optional(),
    metrics: z.record(z.number()).optional(),
  });
  app.post('/telemetry', rateLimit(rl, cfg, 'telemetry', 30), async (c) => {
    const text = await c.req.text();
    if (text.length > 8000) return c.json({ error: 'too_large' }, 413);
    let j: unknown;
    try { j = JSON.parse(text); } catch { return c.json({ error: 'bad_json' }, 400); }
    const p = evt.safeParse(j);
    if (!p.success) return c.json({ error: 'invalid' }, 400);
    // No user id, no IP, no user agent: just the event. Query strings are stripped from the route.
    db.addClientEvent(p.data.kind, { ...p.data, route: p.data.route?.split('?')[0] });
    return c.json({ ok: true });
  });

  app.notFound((c) => c.json({ error: 'not_found' }, 404));
  void sha256;
  return app;
}
