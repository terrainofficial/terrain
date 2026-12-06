import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';

export const b64u = (b: Buffer) => b.toString('base64url');
export const sha256 = (s: string | Buffer) => createHash('sha256').update(s).digest();
export const sha256hex = (s: string) => sha256(s).toString('hex');
export const randomToken = (bytes = 32) => b64u(randomBytes(bytes));
export const uuid = () => crypto.randomUUID();

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a), bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

export class Keys {
  private cache = new Map<string, Buffer>();
  constructor(private secret: Buffer) {}
  derive(purpose: string): Buffer {
    let k = this.cache.get(purpose);
    if (!k) { k = Buffer.from(hkdfSync('sha256', this.secret, Buffer.alloc(0), `terrain:${purpose}`, 32)); this.cache.set(purpose, k); }
    return k;
  }
  /** AES-256-GCM seal. `aad` binds the ciphertext to a context (e.g. the user id). */
  seal(purpose: string, plaintext: string, aad = ''): string {
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', this.derive(purpose), iv);
    c.setAAD(Buffer.from(aad));
    const ct = Buffer.concat([c.update(plaintext, 'utf8'), c.final()]);
    return b64u(Buffer.concat([Buffer.from([1]), iv, c.getAuthTag(), ct]));
  }
  open(purpose: string, sealed: string, aad = ''): string | null {
    try {
      const buf = Buffer.from(sealed, 'base64url');
      if (buf[0] !== 1) return null;
      const iv = buf.subarray(1, 13), tag = buf.subarray(13, 29), ct = buf.subarray(29);
      const d = createDecipheriv('aes-256-gcm', this.derive(purpose), iv);
      d.setAAD(Buffer.from(aad));
      d.setAuthTag(tag);
      return Buffer.concat([d.update(ct), d.final()]).toString('utf8');
    } catch { return null; }
  }
  csrf(sessionId: string): string {
    return b64u(createHmac('sha256', this.derive('csrf')).update(sessionId).digest());
  }
}

export const pkceChallenge = (verifier: string) => b64u(sha256(verifier));
