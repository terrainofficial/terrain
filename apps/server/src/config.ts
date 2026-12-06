import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export interface Config {
  port: number;
  /** Public origin, e.g. `https://terrain.example` — OAuth redirect URIs derive from it. */
  publicUrl: string;
  secure: boolean;
  dataDir: string;
  secret: Buffer;
  google?: { clientId: string; clientSecret: string };
  github?: { clientId: string; clientSecret: string };
  allowPrivateMcp: boolean;
  trustProxy: boolean;
  webDist: string;
  env: 'development' | 'production' | 'test';
}

function secretFor(dataDir: string, fromEnv: string | undefined, env: string): Buffer {
  if (fromEnv) {
    if (fromEnv.length < 32) throw new Error('TERRAIN_SECRET must be at least 32 characters');
    return Buffer.from(fromEnv, 'utf8');
  }
  if (env === 'production') throw new Error('TERRAIN_SECRET is required in production (>= 32 chars)');
  // Development convenience: a random secret persisted next to the dev database.
  mkdirSync(dataDir, { recursive: true });
  const file = join(dataDir, '.dev-secret');
  if (existsSync(file)) return Buffer.from(readFileSync(file, 'utf8'), 'utf8');
  const s = randomBytes(48).toString('base64url');
  writeFileSync(file, s, { mode: 0o600 });
  return Buffer.from(s, 'utf8');
}

export function loadConfig(e: NodeJS.ProcessEnv = process.env): Config {
  const env = (e.NODE_ENV === 'production' ? 'production' : e.NODE_ENV === 'test' ? 'test' : 'development') as Config['env'];
  const port = Number(e.PORT ?? 8787);
  const publicUrl = (e.PUBLIC_URL ?? `http://localhost:${e.WEB_DEV_PORT ?? 5173}`).replace(/\/+$/, '');
  const dataDir = resolve(e.DATA_DIR ?? './.data');
  const pair = (id?: string, secret?: string) => (id && secret ? { clientId: id, clientSecret: secret } : undefined);
  return {
    port,
    publicUrl,
    secure: publicUrl.startsWith('https://'),
    dataDir,
    secret: secretFor(dataDir, e.TERRAIN_SECRET, env),
    google: pair(e.GOOGLE_CLIENT_ID, e.GOOGLE_CLIENT_SECRET),
    github: pair(e.GITHUB_CLIENT_ID, e.GITHUB_CLIENT_SECRET),
    allowPrivateMcp: e.TERRAIN_ALLOW_PRIVATE_MCP === '1',
    trustProxy: e.TRUST_PROXY === '1',
    webDist: resolve(e.WEB_DIST ?? '../web/dist'),
    env,
  };
}
