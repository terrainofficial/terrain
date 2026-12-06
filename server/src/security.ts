import type { MiddlewareHandler } from 'hono';
import { safeEqual } from './crypto';
import type { Env } from './context';

export const securityHeaders: MiddlewareHandler<Env> = async (c, next) => {
  await next();
  const { config } = c.get('deps');
  const h = c.res.headers;
  // connect-src is intentionally broad: the browser app talks to user-configured MCP servers and model providers.
  h.set('Content-Security-Policy', [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https://avatars.githubusercontent.com https://*.googleusercontent.com",
    "font-src 'self'",
    "connect-src 'self' https: http://localhost:* http://127.0.0.1:* ws://localhost:* wss:",
    "worker-src 'self' blob:",
    "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'",
  ].join('; '));
  h.set('X-Content-Type-Options', 'nosniff');
  h.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  h.set('X-Frame-Options', 'DENY');
  h.set('Cross-Origin-Opener-Policy', 'same-origin');
  h.set('Permissions-Policy', 'geolocation=(self), camera=(), microphone=(), payment=(), usb=()');
  if (config.secure) h.set('Strict-Transport-Security', 'max-age=63072000; includeSubDomains');
};

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Origin check for every state-changing request, plus a per-session CSRF token when signed in. */
export const csrfProtection: MiddlewareHandler<Env> = async (c, next) => {
  if (SAFE.has(c.req.method)) return next();
  const deps = c.get('deps');
  const origin = c.req.header('origin');
  if (origin !== deps.config.origin) return c.json({ error: 'bad_origin' }, 403);
  const auth = c.get('auth');
  if (auth) {
    const sent = c.req.header('x-terrain-csrf') ?? '';
    if (!sent || !safeEqual(sent, deps.keys.csrf(auth.sessionId))) return c.json({ error: 'bad_csrf' }, 403);
  }
  return next();
};

export const requireAuth: MiddlewareHandler<Env> = async (c, next) => {
  if (!c.get('auth')) return c.json({ error: 'unauthenticated' }, 401);
  return next();
};
