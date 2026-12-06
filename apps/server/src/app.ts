import { existsSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { Hono } from 'hono';
import { serveStatic } from '@hono/node-server/serve-static';
import type { Config } from './config';
import { Crypto } from './crypto';
import { Db } from './db';
import { oauthRoutes } from './oauth';
import { apiRoutes } from './routes';
import { originGuard, RateLimiter, rateLimit, securityHeaders, clientIp } from './security';
import { Sessions, type Vars } from './session';

export function createApp(cfg: Config, opts: { db?: Db; fetch?: typeof fetch } = {}) {
  const db = opts.db ?? new Db(cfg.env === 'test' ? ':memory:' : cfg.dataDir);
  const crypto = new Crypto(cfg.secret);
  const sessions = new Sessions(cfg, db, crypto);
  const rl = new RateLimiter();
  db.deleteExpiredSessions(Date.now());
  db.purgeOld(Date.now());

  const app = new Hono<{ Variables: Vars }>();
  app.use('*', async (c, next) => {
    const t0 = Date.now();
    const id = crypto.pseudonym(String(t0) + Math.random()).slice(0, 8);
    c.header('x-request-id', id);
    await next();
    if (cfg.env !== 'test' && !c.req.path.startsWith('/assets/')) {
      // Structured request log: no query strings, no IPs, no user ids.
      console.log(JSON.stringify({ level: 'info', id, method: c.req.method, path: c.req.path, status: c.res.status, ms: Date.now() - t0 }));
    }
  });
  app.use('*', securityHeaders(cfg));
  app.use('*', originGuard(cfg));
  app.use('*', sessions.middleware());
  app.use('/auth/*', rateLimit(rl, cfg, 'auth', 40));

  app.route('/', oauthRoutes(cfg, db, crypto, sessions, opts.fetch));
  app.route('/api', apiRoutes(cfg, db, crypto, sessions, rl, opts.fetch));

  // Static SPA (production).
  if (existsSync(join(cfg.webDist, 'index.html'))) {
    const index = readFileSync(join(cfg.webDist, 'index.html'), 'utf8');
    app.use('/assets/*', async (c, next) => {
      await next();
      c.header('Cache-Control', 'public, max-age=31536000, immutable');
    });
    app.use('*', serveStatic({ root: relative(process.cwd(), cfg.webDist) || '.' }));
    app.get('*', (c) => {
      if (c.req.path.startsWith('/api/') || c.req.path.startsWith('/auth/')) return c.json({ error: 'not_found' }, 404);
      c.header('Cache-Control', 'no-cache');
      return c.html(index);
    });
  } else {
    app.get('/', (c) => c.text('Terrain API server. Run the web app with `npm run dev` or build it with `npm run build`.'));
  }
  void clientIp;
  return { app, db, crypto, sessions };
}
