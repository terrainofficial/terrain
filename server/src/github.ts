import { Hono } from 'hono';
import { z } from 'zod';
import { audit, type Deps, type Env } from './context';
import { csrfProtection, requireAuth } from './security';

const NAME = /^[A-Za-z0-9_.-]{1,100}$/;
const GH = 'https://api.github.com';

class GhError extends Error { constructor(public status: number, public code: string) { super(code); } }

function tokenFor(deps: Deps, userId: string): { token: string; scopes: string[]; login: string } | null {
  const row = deps.db.get<{ token_enc: string | null; provider_user_id: string; scopes: string; handle: string }>("SELECT token_enc, provider_user_id, scopes, handle FROM identities WHERE user_id = ? AND provider = 'github'", userId);
  if (!row || !row.token_enc) return null;
  const token = deps.keys.open('github-token', String(row.token_enc), String(row.provider_user_id));
  return token ? { token, scopes: String(row.scopes).split(',').filter(Boolean), login: String(row.handle) } : null;
}

async function gh(deps: Deps, userId: string, path: string, init: RequestInit = {}) {
  const t = tokenFor(deps, userId);
  if (!t) throw new GhError(409, 'github_not_connected');
  const res = await deps.fetch(`${GH}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${t.token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'terrain', ...(init.body ? { 'content-type': 'application/json' } : {}) },
  });
  if (res.status === 401) throw new GhError(401, 'github_token_invalid');
  if (res.status === 403 || res.status === 429) {
    const remaining = res.headers.get('x-ratelimit-remaining');
    throw new GhError(remaining === '0' ? 429 : 403, remaining === '0' ? 'github_rate_limited' : 'github_forbidden');
  }
  if (res.status === 404) throw new GhError(404, 'github_not_found');
  if (!res.ok) throw new GhError(502, 'github_error');
  return { res, scopes: t.scopes };
}

const perm = (p?: { admin?: boolean; maintain?: boolean; push?: boolean; triage?: boolean; pull?: boolean }) =>
  p?.admin ? 'admin' : p?.maintain ? 'maintain' : p?.push ? 'push' : p?.triage ? 'triage' : 'pull';

interface GhRepo { name: string; owner: { login: string }; private: boolean; description: string | null; default_branch: string; permissions?: Parameters<typeof perm>[0]; pushed_at: string | null; open_issues_count: number; fork: boolean; language: string | null; archived: boolean }
const mapRepo = (r: GhRepo) => ({ owner: r.owner.login, name: r.name, private: r.private, description: r.description, defaultBranch: r.default_branch, permission: perm(r.permissions), pushedAt: r.pushed_at, openIssues: r.open_issues_count, fork: r.fork, language: r.language, archived: r.archived });

export function githubRoutes() {
  const app = new Hono<Env>();
  app.use('*', requireAuth, csrfProtection);
  app.onError((e, c) => {
    if (e instanceof GhError) return c.json({ error: e.code }, e.status as 401 | 403 | 404 | 409 | 429 | 502);
    throw e;
  });

  const owner = (c: { req: { param: (k: string) => string } }) => { const v = c.req.param('owner'); if (!NAME.test(v)) throw new GhError(400, 'bad_request'); return v; };
  const repo = (c: { req: { param: (k: string) => string } }) => { const v = c.req.param('repo'); if (!NAME.test(v)) throw new GhError(400, 'bad_request'); return v; };
  const page = (c: { req: { query: (k: string) => string | undefined } }) => Math.min(Math.max(parseInt(c.req.query('page') ?? '1', 10) || 1, 1), 50);

  app.get('/status', async (c) => {
    const deps = c.get('deps');
    const userId = c.get('auth')!.user.id;
    const t = tokenFor(deps, userId);
    if (!t) return c.json({ connected: false });
    try {
      const { res } = await gh(deps, userId, '/user');
      const me = (await res.json()) as { login: string; avatar_url: string };
      const scopes = (res.headers.get('x-oauth-scopes') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
      deps.db.run("UPDATE identities SET scopes = ? WHERE user_id = ? AND provider = 'github'", scopes.join(','), userId);
      return c.json({ connected: true, login: me.login, avatarUrl: me.avatar_url, scopes });
    } catch (e) {
      if (e instanceof GhError && e.status === 401) return c.json({ connected: false, reason: 'token_invalid' });
      throw e;
    }
  });

  app.get('/orgs', async (c) => {
    const { res } = await gh(c.get('deps'), c.get('auth')!.user.id, '/user/orgs?per_page=100');
    const orgs = (await res.json()) as { login: string; avatar_url: string; description: string | null }[];
    return c.json({ orgs: orgs.map((o) => ({ login: o.login, avatarUrl: o.avatar_url, description: o.description })) });
  });

  app.get('/repos', async (c) => {
    const deps = c.get('deps');
    const userId = c.get('auth')!.user.id;
    const ownerQ = c.req.query('owner');
    const self = tokenFor(deps, userId)?.login;
    let path: string;
    if (!ownerQ || ownerQ === self) path = `/user/repos?affiliation=owner,collaborator,organization_member&sort=pushed&per_page=50&page=${page(c)}`;
    else if (NAME.test(ownerQ)) path = `/orgs/${ownerQ}/repos?type=all&sort=pushed&per_page=50&page=${page(c)}`;
    else return c.json({ error: 'bad_request' }, 400);
    const { res } = await gh(deps, userId, path);
    const repos = (await res.json()) as GhRepo[];
    const list = ownerQ && ownerQ !== self ? repos : ownerQ ? repos.filter((r) => r.owner.login === self) : repos;
    return c.json({ repos: list.map(mapRepo), hasMore: (res.headers.get('link') ?? '').includes('rel="next"') });
  });

  app.get('/repos/:owner/:repo', async (c) => {
    const { res } = await gh(c.get('deps'), c.get('auth')!.user.id, `/repos/${owner(c)}/${repo(c)}`);
    return c.json({ repo: mapRepo((await res.json()) as GhRepo) });
  });

  app.get('/repos/:owner/:repo/branches', async (c) => {
    const { res } = await gh(c.get('deps'), c.get('auth')!.user.id, `/repos/${owner(c)}/${repo(c)}/branches?per_page=50&page=${page(c)}`);
    const b = (await res.json()) as { name: string; protected: boolean; commit: { sha: string } }[];
    return c.json({ branches: b.map((x) => ({ name: x.name, protected: x.protected, sha: x.commit.sha })) });
  });

  app.get('/repos/:owner/:repo/pulls', async (c) => {
    const state = z.enum(['open', 'closed', 'all']).catch('open').parse(c.req.query('state'));
    const { res } = await gh(c.get('deps'), c.get('auth')!.user.id, `/repos/${owner(c)}/${repo(c)}/pulls?state=${state}&per_page=30&page=${page(c)}`);
    const p = (await res.json()) as { number: number; title: string; state: string; draft: boolean; user: { login: string } | null; head: { ref: string }; base: { ref: string }; updated_at: string; merged_at: string | null; html_url: string }[];
    return c.json({ pulls: p.map((x) => ({ number: x.number, title: x.title, state: x.merged_at ? 'merged' : x.state, draft: x.draft, author: x.user?.login ?? 'ghost', head: x.head.ref, base: x.base.ref, updatedAt: x.updated_at, url: x.html_url })) });
  });

  app.get('/repos/:owner/:repo/issues', async (c) => {
    const state = z.enum(['open', 'closed', 'all']).catch('open').parse(c.req.query('state'));
    const { res } = await gh(c.get('deps'), c.get('auth')!.user.id, `/repos/${owner(c)}/${repo(c)}/issues?state=${state}&per_page=30&page=${page(c)}`);
    const i = (await res.json()) as { number: number; title: string; state: string; user: { login: string } | null; labels: ({ name?: string } | string)[]; updated_at: string; html_url: string; pull_request?: unknown; comments: number }[];
    return c.json({ issues: i.filter((x) => !x.pull_request).map((x) => ({ number: x.number, title: x.title, state: x.state, author: x.user?.login ?? 'ghost', labels: x.labels.map((l) => (typeof l === 'string' ? l : l.name ?? '')), comments: x.comments, updatedAt: x.updated_at, url: x.html_url })) });
  });

  app.get('/repos/:owner/:repo/commits', async (c) => {
    const sha = c.req.query('sha');
    const qs = new URLSearchParams({ per_page: '30', page: String(page(c)) });
    if (sha && /^[\w./-]{1,200}$/.test(sha)) qs.set('sha', sha);
    const { res } = await gh(c.get('deps'), c.get('auth')!.user.id, `/repos/${owner(c)}/${repo(c)}/commits?${qs}`);
    const k = (await res.json()) as { sha: string; commit: { message: string; author: { name: string; date: string } | null }; author: { login: string } | null; html_url: string }[];
    return c.json({ commits: k.map((x) => ({ sha: x.sha, message: x.commit.message.split('\n')[0], author: x.author?.login ?? x.commit.author?.name ?? 'unknown', date: x.commit.author?.date ?? null, url: x.html_url })) });
  });

  app.get('/repos/:owner/:repo/contents', async (c) => {
    const p = (c.req.query('path') ?? '').replace(/^\/+/, '');
    if (p.split('/').some((s) => s === '..')) return c.json({ error: 'bad_request' }, 400);
    const ref = c.req.query('ref');
    const qs = ref && /^[\w./-]{1,200}$/.test(ref) ? `?ref=${encodeURIComponent(ref)}` : '';
    const { res } = await gh(c.get('deps'), c.get('auth')!.user.id, `/repos/${owner(c)}/${repo(c)}/contents/${p.split('/').map(encodeURIComponent).join('/')}${qs}`);
    const j = (await res.json()) as unknown;
    if (Array.isArray(j)) return c.json({ type: 'dir', entries: (j as { name: string; path: string; type: string; size: number }[]).map((e) => ({ name: e.name, path: e.path, type: e.type, size: e.size })) });
    const f = j as { type: string; path: string; size: number; sha: string; content?: string; encoding?: string };
    if (f.type !== 'file') return c.json({ type: f.type, path: f.path });
    if (f.size > 512 * 1024 || !f.content) return c.json({ type: 'file', path: f.path, size: f.size, sha: f.sha, content: null, truncated: true });
    return c.json({ type: 'file', path: f.path, size: f.size, sha: f.sha, content: Buffer.from(f.content, 'base64').toString('utf8') });
  });

  const writeAudit = (c: { get: (k: 'deps') => Deps; req: { param: (k: string) => string } }, userId: string, action: string, extra: Record<string, unknown>) =>
    audit(c.get('deps').db, userId, action, { repo: `${c.req.param('owner')}/${c.req.param('repo')}`, ...extra });

  app.post('/repos/:owner/:repo/issues', async (c) => {
    const body = z.object({ title: z.string().min(1).max(256), body: z.string().max(20000).default('') }).safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: 'bad_request' }, 400);
    const userId = c.get('auth')!.user.id;
    const { res } = await gh(c.get('deps'), userId, `/repos/${owner(c)}/${repo(c)}/issues`, { method: 'POST', body: JSON.stringify(body.data) });
    const i = (await res.json()) as { number: number; html_url: string };
    writeAudit(c, userId, 'github.issue.create', { number: i.number });
    return c.json({ number: i.number, url: i.html_url }, 201);
  });

  app.post('/repos/:owner/:repo/issues/:number/comments', async (c) => {
    const n = parseInt(c.req.param('number'), 10);
    const body = z.object({ body: z.string().min(1).max(20000) }).safeParse(await c.req.json().catch(() => null));
    if (!body.success || !Number.isInteger(n) || n < 1) return c.json({ error: 'bad_request' }, 400);
    const userId = c.get('auth')!.user.id;
    const { res } = await gh(c.get('deps'), userId, `/repos/${owner(c)}/${repo(c)}/issues/${n}/comments`, { method: 'POST', body: JSON.stringify(body.data) });
    const r = (await res.json()) as { id: number; html_url: string };
    writeAudit(c, userId, 'github.comment.create', { issue: n });
    return c.json({ id: r.id, url: r.html_url }, 201);
  });

  return app;
}
