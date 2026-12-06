/**
 * Client-side encryption for personal context before it can be synced.
 * PBKDF2-SHA256 (600k iterations) derives an AES-256-GCM key from a passphrase that never leaves the device.
 * The server only ever stores ciphertext; losing the passphrase means the cloud copy cannot be recovered.
 */
import type { EncryptedBlob } from '@terrain/shared';

const ITER = 600_000;
const b64 = (b: ArrayBuffer | Uint8Array) => { const u = b instanceof Uint8Array ? b : new Uint8Array(b); let s = ''; for (const x of u) s += String.fromCharCode(x); return btoa(s); };
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export async function deriveKey(passphrase: string, salt: Uint8Array, iter = ITER): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: salt as BufferSource, iterations: iter, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
export const newSalt = () => crypto.getRandomValues(new Uint8Array(16));
export const saltB64 = (s: Uint8Array) => b64(s);

export async function encryptJson(key: CryptoKey, salt: Uint8Array, aad: string, value: unknown, iter = ITER): Promise<EncryptedBlob> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(aad) }, key, new TextEncoder().encode(JSON.stringify(value)));
  return { v: 1, alg: 'AES-256-GCM', kdf: 'PBKDF2-SHA256', iter, salt: b64(salt), iv: b64(iv), ct: b64(ct) };
}
export async function decryptJson<T>(key: CryptoKey, aad: string, blob: EncryptedBlob): Promise<T | null> {
  try {
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(blob.iv), additionalData: new TextEncoder().encode(aad) }, key, unb64(blob.ct));
    return JSON.parse(new TextDecoder().decode(pt)) as T;
  } catch { return null; }
}
export const blobSalt = (blob: EncryptedBlob) => unb64(blob.salt);
