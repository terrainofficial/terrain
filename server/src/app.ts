import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { Hono } from 'hono';
import { TelemetryBody } from '@terrain/shared';
import { accountRoutes } from './account';
import { authRoutes } from './auth';
import type { Deps, Env } from './context';
import { githubRoutes } from './github';
import { rateLimit } from './rateLimit';
import { csrfProtection, securityHeaders } from './security';
import { sessionMiddleware } from './sessions';
import { syncRoutes } from './sync';

const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.woff2': 'font/woff2', '.txt': 'text/plain', '.webmanifest': 'application/manifest+json', '.map': 'application/json' };

export function createApp(deps: Deps) {
  const app = new Hono<Env>();
  const { config, limiter } = deps;

  app.use('*', async (c, next) => { c.set('deps', deps); await next(); });
  app.use('*', securityHeaders);
  app.use('*', async (c, next) => {
    const t = performance.now();
    await next();
    if (config.env !== 'test' && c.req.path.startsWith('/api/')) {
      // structured log: no query strings, no IPs, no user identifiers
      console.log(JSON.stringify({ t: new Date().toISOString(), m: c.req.method, p: c.req.path, s: c.res.status, ms: Math.round(performance.now() - t) }));
    }
  });
  app.onError((e, c) => {
    console.error(JSON.stringify({ t: new Date().toISOString(), level: 'error', p: c.req.path, msg: e instanceof Error ? e.message : 'error' }));
    return c.json({ error: 'server_error' }, 500);
  });

  app.use('/api/*', sessionMiddleware);
  app.use('/api/auth/*', rateLimit(limiter, 'auth', 120, 60_000, config.trustProxy));
  app.use('/api/sync/*', rateLimit(limiter, 'sync', 240, 60_000, config.trustProxy));
  app.use('/api/github/*', rateLimit(limiter, 'github', 240, 60_000, config.trustProxy));
  app.use('/api/account/*', rateLimit(limiter, 'account', 30, 60_000, config.trustProxy));

  app.get('/api/health', (c) => c.json({ ok: true }));
  app.get('/api/ready', (c) => { deps.db.get('SELECT 1'); return c.json({ ok: true }); });

  app.route('/api/auth', authRoutes());
  app.route('/api/github', githubRoutes());
  app.route('/api/sync', syncRoutes());
  app.route('/api/account', accountRoutes());

  // Opt-in, anonymous diagnostics. No IP, no user id, no cookies read.
  app.post('/api/telemetry', rateLimit(limiter, 'telemetry', 30, 60_000, config.trustProxy), csrfProtection, async (c) => {
    const body = TelemetryBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: 'bad_request' }, 400);
    const t = body.data;
    deps.db.run('INSERT INTO telemetry(ts, kind, name, message, stack, value, route, app_version) VALUES (?,?,?,?,?,?,?,?)', new Date().toISOString(), t.kind, t.name, t.message ?? null, t.stack ?? null, t.value ?? null, t.route ?? null, t.appVersion ?? null);
    return c.body(null, 204);
  });

  app.all('/api/*', (c) => c.json({ error: 'not_found' }, 404));

  // Static SPA (production)
  if (config.webDist && existsSync(config.webDist)) {
    const root = config.webDist;
    app.get('*', async (c) => {
      const clean = normalize(decodeURIComponent(c.req.path)).replace(/^(\.\.[/\\])+/, '');
      let file = join(root, clean);
      if (!file.startsWith(root)) return c.notFound();
      if (!existsSync(file) || !extname(file)) file = join(root, 'index.html');
      const body = await readFile(file);
      const ext = extname(file);
      return new Response(body, { headers: { 'content-type': MIME[ext] ?? 'application/octet-stream', 'cache-control': clean.startsWith('/assets/') || clean.startsWith('assets/') ? 'public, max-age=31536000, immutable' : 'no-cache' } });
    });
  }
  return app;
}
