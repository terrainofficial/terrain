import type { MiddlewareHandler } from 'hono';

interface Bucket { count: number; reset: number }
/**
 * Fixed-window in-memory limiter. Suitable for a single instance; behind multiple instances
 * replace `store` with a shared (Redis) implementation — the interface is the seam.
 */
export class RateLimiter {
  private store = new Map<string, Bucket>();
  constructor(private now: () => number = Date.now) {}
  hit(key: string, limit: number, windowMs: number): { ok: boolean; remaining: number; retryAfter: number } {
    const t = this.now();
    if (this.store.size > 20000) for (const [k, b] of this.store) if (b.reset < t) this.store.delete(k);
    let b = this.store.get(key);
    if (!b || b.reset < t) { b = { count: 0, reset: t + windowMs }; this.store.set(key, b); }
    b.count++;
    return { ok: b.count <= limit, remaining: Math.max(0, limit - b.count), retryAfter: Math.ceil((b.reset - t) / 1000) };
  }
}

export function clientIp(headers: Headers, trustProxy: boolean, fallback = 'unknown'): string {
  if (trustProxy) {
    const xff = headers.get('x-forwarded-for');
    if (xff) return xff.split(',')[0]!.trim();
  }
  return fallback;
}

export const rateLimit = (rl: RateLimiter, name: string, limit: number, windowMs: number, trustProxy: boolean): MiddlewareHandler =>
  async (c, next) => {
    const ip = clientIp(c.req.raw.headers, trustProxy, (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming?.socket?.remoteAddress ?? 'local');
    const r = rl.hit(`${name}:${ip}`, limit, windowMs);
    c.header('RateLimit-Remaining', String(r.remaining));
    if (!r.ok) { c.header('Retry-After', String(r.retryAfter)); return c.json({ error: 'rate_limited' }, 429); }
    await next();
  };
