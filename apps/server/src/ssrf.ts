import { lookup as dnsLookup } from 'node:dns';
import { isIP } from 'node:net';

/** True for loopback, private, link-local, CGNAT, multicast, reserved and cloud-metadata addresses. */
export function isBlockedAddress(addr: string): boolean {
  const v = isIP(addr);
  if (v === 4) {
    const [a, b] = addr.split('.').map(Number);
    return (
      a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19))
    );
  }
  if (v === 6) {
    const s = addr.toLowerCase();
    if (s === '::1' || s === '::' ) return true;
    const mapped = s.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isBlockedAddress(mapped[1]);
    // URL parsing rewrites mapped addresses to hex (::ffff:7f00:1), and NAT64 can embed any IPv4: refuse both.
    if (s.startsWith('::') || s.startsWith('64:ff9b')) return true;
    return s.startsWith('fc') || s.startsWith('fd') || s.startsWith('fe8') || s.startsWith('fe9') || s.startsWith('fea') || s.startsWith('feb') || s.startsWith('ff');
  }
  return true;
}

/** A `lookup` for http(s).request that refuses to connect to blocked addresses (checked at connect time → no DNS rebinding gap). */
export function guardedLookup(allowPrivate: boolean) {
  return (hostname: string, options: any, cb: any) => {
    dnsLookup(hostname, { ...options, all: true }, (err, addrs: any) => {
      if (err) return cb(err);
      const list = (addrs as { address: string; family: number }[]).filter((a) => allowPrivate || !isBlockedAddress(a.address));
      if (!list.length) return cb(Object.assign(new Error('blocked_address'), { code: 'EBLOCKED' }));
      if (options?.all) return cb(null, list);
      cb(null, list[0].address, list[0].family);
    });
  };
}

export function validateTarget(raw: string, allowPrivate: boolean): URL | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.username || u.password) return null;
  if (u.protocol !== 'https:' && !(allowPrivate && u.protocol === 'http:')) return null;
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host) && !allowPrivate && isBlockedAddress(host)) return null;
  if (!allowPrivate && (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.internal') || host.endsWith('.local'))) return null;
  return u;
}
