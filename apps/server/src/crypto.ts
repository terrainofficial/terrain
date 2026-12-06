import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';

export class Crypto {
  private readonly encKey: Buffer;
  private readonly macKey: Buffer;
  constructor(secret: Buffer) {
    this.encKey = Buffer.from(hkdfSync('sha256', secret, Buffer.alloc(0), 'terrain/enc/v1', 32));
    this.macKey = Buffer.from(hkdfSync('sha256', secret, Buffer.alloc(0), 'terrain/mac/v1', 32));
  }
  /** AES-256-GCM, output `v1.<iv>.<tag>.<ct>` (base64url). `aad` binds the ciphertext to its purpose. */
  encrypt(plain: string, aad = ''): string {
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', this.encKey, iv);
    c.setAAD(Buffer.from(aad));
    const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
    return ['v1', iv.toString('base64url'), c.getAuthTag().toString('base64url'), ct.toString('base64url')].join('.');
  }
  decrypt(blob: string, aad = ''): string | null {
    try {
      const [v, iv, tag, ct] = blob.split('.');
      if (v !== 'v1' || !iv || !tag || !ct) return null;
      const d = createDecipheriv('aes-256-gcm', this.encKey, Buffer.from(iv, 'base64url'));
      d.setAAD(Buffer.from(aad));
      d.setAuthTag(Buffer.from(tag, 'base64url'));
      return Buffer.concat([d.update(Buffer.from(ct, 'base64url')), d.final()]).toString('utf8');
    } catch {
      return null;
    }
  }
  hmac(data: string): string {
    return createHmac('sha256', this.macKey).update(data).digest('base64url');
  }
  /** Stable, non-reversible pseudonym for IPs in logs. */
  pseudonym(value: string): string {
    return this.hmac('pseudonym:' + value).slice(0, 16);
  }
}

export const randomToken = (bytes = 32) => randomBytes(bytes).toString('base64url');
export const sha256 = (s: string) => createHash('sha256').update(s).digest('base64url');
export const sha256Raw = (s: string) => createHash('sha256').update(s).digest();
export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}
export const newId = () => randomBytes(12).toString('base64url');
