import type { Context, MiddlewareHandler } from 'hono';
import type { Config } from './config';

export class RateLimiter {
  private hits = new Map<string, number[]>();
  constructor(private readonly windowMs = 60_000) {
    setInterval(() => this.sweep(), this.windowMs).unref();
  }
  /** Returns true when the call is allowed. */
  take(key: string, limit: number): boolean {
    const now = Date.now();
    const arr = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (arr.length >= limit) {
      this.hits.set(key, arr);
      return false;
    }
    arr.push(now);
    this.hits.set(key, arr);
    return true;
  }
  private sweep() {
    const now = Date.now();
    for (const [k, v] of this.hits) if (!v.some((t) => now - t < this.windowMs)) this.hits.delete(k);
  }
}

export function clientIp(c: Context, cfg: Config): string {
  if (cfg.trustProxy) {
    const xf = c.req.header('x-forwarded-for');
    if (xf) return xf.split(',')[0].trim();
  }
  return (c.env as any)?.incoming?.socket?.remoteAddress ?? 'unknown';
}

export function rateLimit(rl: RateLimiter, cfg: Config, bucket: string, limit: number): MiddlewareHandler {
  return async (c, next) => {
    const userId = (c.get as any)('userId') as string | undefined;
    const key = `${bucket}:${userId ?? clientIp(c, cfg)}`;
    if (!rl.take(key, limit)) {
      c.header('Retry-After', '30');
      return c.json({ error: 'rate_limited' }, 429);
    }
    await next();
  };
}

export function securityHeaders(cfg: Config): MiddlewareHandler {
  // connect-src has to admit user-configured LLM and MCP endpoints, so https: is allowed.
  // Everything else is locked to this origin. See docs/security.md.
  const csp = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https://avatars.githubusercontent.com https://*.googleusercontent.com",
    "font-src 'self'",
    "connect-src 'self' https: http://localhost:* http://127.0.0.1:* http://[::1]:*" + (cfg.env === 'development' ? ' ws://localhost:*' : ''),
    "worker-src 'self' blob:",
    // Python sandbox (this origin) and the WebContainers runtime that powers Node.js.
    "frame-src 'self' https://stackblitz.com https://*.webcontainer.io https://*.webcontainer-api.io",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self' https://accounts.google.com https://github.com",
    "frame-ancestors 'none'",
  ].join('; ');
  // Agent-written Python runs in this page: opaque origin, and it can only reach the package hosts.
  const sandboxCsp = [
    'sandbox allow-scripts',
    "default-src 'none'",
    "script-src 'unsafe-inline' 'unsafe-eval' blob: https://cdn.jsdelivr.net",
    'worker-src blob:',
    'connect-src https://cdn.jsdelivr.net https://pypi.org https://files.pythonhosted.org',
    "frame-ancestors 'self'",
  ].join('; ');
  return async (c, next) => {
    await next();
    // Cross-origin isolation, which Node.js in the browser requires.
    c.header('Cross-Origin-Embedder-Policy', 'credentialless');
    c.header('Content-Security-Policy', csp);
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    c.header('X-Frame-Options', 'DENY');
    c.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=(self), payment=(), usb=()');
    c.header('Cross-Origin-Opener-Policy', 'same-origin');
    if (cfg.secure) c.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    if (c.req.path.startsWith('/sandbox/')) {
      c.header('Content-Security-Policy', sandboxCsp);
      c.header('X-Frame-Options', 'SAMEORIGIN');
      c.header('Cross-Origin-Resource-Policy', 'cross-origin');
    }
  };
}

/** Origin / fetch-metadata check for state-changing requests (CSRF layer 1). */
export function originGuard(cfg: Config): MiddlewareHandler {
  const origin = new URL(cfg.publicUrl).origin;
  return async (c, next) => {
    const m = c.req.method;
    if (m === 'GET' || m === 'HEAD' || m === 'OPTIONS') return next();
    const o = c.req.header('origin');
    if (o) {
      if (o !== origin) return c.json({ error: 'bad_origin' }, 403);
    } else {
      const site = c.req.header('sec-fetch-site');
      if (site !== 'same-origin' && site !== 'none') return c.json({ error: 'bad_origin' }, 403);
    }
    await next();
  };
}
