import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';

const Env = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().default(8787),
  /** Public origin users see, e.g. https://terrain.example. OAuth redirect URIs derive from it. */
  PUBLIC_URL: z.string().url().default('http://localhost:5173'),
  DATA_DIR: z.string().default('.data'),
  TERRAIN_SECRET: z.string().optional(),
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  GITHUB_CLIENT_ID: z.string().optional(),
  GITHUB_CLIENT_SECRET: z.string().optional(),
  TRUST_PROXY: z.enum(['0', '1']).default('0'),
  WEB_DIST: z.string().optional(),
});

export interface Config {
  env: 'development' | 'production' | 'test';
  isProd: boolean;
  port: number;
  publicUrl: string;
  origin: string;
  secure: boolean;
  dataDir: string;
  secret: Buffer;
  google: { id: string; secret: string } | null;
  github: { id: string; secret: string } | null;
  trustProxy: boolean;
  webDist: string | null;
}

export function loadConfig(source: Record<string, string | undefined> = process.env, overrides: Partial<Config> = {}): Config {
  const e = Env.parse(source);
  const isProd = e.NODE_ENV === 'production';
  const dataDir = e.DATA_DIR;
  let secretB64 = e.TERRAIN_SECRET;
  if (!secretB64) {
    if (isProd) throw new Error('TERRAIN_SECRET is required in production (32+ random bytes, base64). Generate: openssl rand -base64 48');
    // Development convenience: persist a random secret so sessions survive restarts.
    if (e.NODE_ENV === 'development') {
      mkdirSync(dataDir, { recursive: true });
      const f = join(dataDir, 'dev-secret');
      if (!existsSync(f)) writeFileSync(f, randomBytes(48).toString('base64'), { mode: 0o600 });
      secretB64 = readFileSync(f, 'utf8').trim();
    } else secretB64 = randomBytes(48).toString('base64');
  }
  const secret = Buffer.from(secretB64, 'base64');
  if (secret.length < 32) throw new Error('TERRAIN_SECRET must decode to at least 32 bytes');
  const url = new URL(e.PUBLIC_URL);
  const cfg: Config = {
    env: e.NODE_ENV, isProd, port: e.PORT, publicUrl: e.PUBLIC_URL.replace(/\/$/, ''), origin: url.origin,
    secure: url.protocol === 'https:', dataDir, secret,
    google: e.GOOGLE_CLIENT_ID && e.GOOGLE_CLIENT_SECRET ? { id: e.GOOGLE_CLIENT_ID, secret: e.GOOGLE_CLIENT_SECRET } : null,
    github: e.GITHUB_CLIENT_ID && e.GITHUB_CLIENT_SECRET ? { id: e.GITHUB_CLIENT_ID, secret: e.GITHUB_CLIENT_SECRET } : null,
    trustProxy: e.TRUST_PROXY === '1', webDist: e.WEB_DIST ?? null,
  };
  if (isProd && !cfg.secure) throw new Error('PUBLIC_URL must be https in production');
  return { ...cfg, ...overrides };
}
