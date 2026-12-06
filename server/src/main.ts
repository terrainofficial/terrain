import { serve } from '@hono/node-server';
import { createApp } from './app';
import { loadConfig } from './config';
import { Keys } from './crypto';
import { Db } from './db';
import { RateLimiter } from './rateLimit';
import { resolve } from 'node:path';
import { existsSync } from 'node:fs';

const config = loadConfig();
if (!config.webDist) {
  const guess = resolve(import.meta.dirname, '../../web/dist');
  if (existsSync(guess)) config.webDist = guess;
}
const db = Db.open(config.dataDir);
const app = createApp({ config, db, keys: new Keys(config.secret), limiter: new RateLimiter(), fetch });

serve({ fetch: app.fetch, port: config.port }, (info) => {
  console.log(`Terrain server listening on :${info.port}  public=${config.publicUrl}`);
  console.log(`  Google OAuth: ${config.google ? 'configured' : 'NOT configured (set GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET)'}`);
  console.log(`  GitHub OAuth: ${config.github ? 'configured' : 'NOT configured (set GITHUB_CLIENT_ID / GITHUB_CLIENT_SECRET)'}`);
  console.log(`  Redirect URIs: ${config.publicUrl}/api/auth/google/callback , ${config.publicUrl}/api/auth/github/callback`);
});
