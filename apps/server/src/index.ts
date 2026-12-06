import { serve } from '@hono/node-server';
import { createApp } from './app';
import { loadConfig } from './config';

const cfg = loadConfig();
const { app } = createApp(cfg);
const server = serve({ fetch: app.fetch, port: cfg.port, hostname: process.env.HOST ?? '0.0.0.0' }, (info) => {
  console.log(JSON.stringify({ level: 'info', msg: 'listening', port: info.port, publicUrl: cfg.publicUrl, google: !!cfg.google, github: !!cfg.github, env: cfg.env }));
  if (!cfg.google) console.log(JSON.stringify({ level: 'warn', msg: 'Google sign-in disabled: set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET' }));
  if (!cfg.github) console.log(JSON.stringify({ level: 'warn', msg: 'GitHub sign-in disabled: set GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET' }));
});
for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => server.close(() => process.exit(0)));
