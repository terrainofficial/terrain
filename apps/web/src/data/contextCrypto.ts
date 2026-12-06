/**
 * Optional end-to-end encryption of Personal Context. A passphrase is stretched with PBKDF2
 * (SHA-256) into an AES-GCM key. The salt and a small check value live in the (unencrypted)
 * settings doc so any device can verify the passphrase; the passphrase and key never leave the
 * browser. Losing the passphrase makes synced context unrecoverable — by design.
 */
import { useMemo, useSyncExternalStore } from 'react';
import type { Codec } from './sync';
import type { Doc, Store } from './store';
import type { SettingsDoc } from '@terrain/shared';
import { DEFAULT_SETTINGS } from './hooks';

const ITER = 600_000;
const enc = new TextEncoder(), dec = new TextDecoder();
const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function derive(pass: string, salt: Uint8Array, iter: number): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', enc.encode(pass), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations: iter }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function seal(key: CryptoKey, plain: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(plain)));
  return { iv: b64(iv), ct: b64(ct) };
}
async function open(key: CryptoKey, iv: string, ct: string) {
  return dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) as BufferSource }, key, unb64(ct) as BufferSource));
}

const keys = new WeakMap<Store, CryptoKey>();
const subs = new Set<() => void>();
let rev = 0;
const bump = () => { rev++; subs.forEach((f) => f()); };

export type E2EStatus = 'off' | 'locked' | 'unlocked';
const settingsOf = (s: Store) => (s.get<SettingsDoc & Doc>('settings', 'settings') ?? DEFAULT_SETTINGS) as SettingsDoc & Doc;

export function e2eStatus(store: Store): E2EStatus {
  if (!settingsOf(store).e2e) return 'off';
  return keys.has(store) ? 'unlocked' : 'locked';
}

export async function e2eEnable(store: Store, pass: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await derive(pass, salt, ITER);
  const check = JSON.stringify(await seal(key, 'terrain-e2e-check'));
  store.put('settings', { ...settingsOf(store), id: 'settings', e2e: { salt: b64(salt), check, iter: ITER } } as never);
  keys.set(store, key); bump();
}
export async function e2eUnlock(store: Store, pass: string, remember = false): Promise<boolean> {
  const e = settingsOf(store).e2e;
  if (!e) return false;
  try {
    const key = await derive(pass, unb64(e.salt), e.iter);
    const c = JSON.parse(e.check) as { iv: string; ct: string };
    if ((await open(key, c.iv, c.ct)) !== 'terrain-e2e-check') return false;
    keys.set(store, key);
    if (remember) await store.kvSet('e2e.key', key); // non-extractable CryptoKey, stays in this browser profile
    bump();
    return true;
  } catch { return false; }
}
export async function e2eRestore(store: Store) {
  const k = await store.kvGet<CryptoKey>('e2e.key');
  if (k && settingsOf(store).e2e) { keys.set(store, k); bump(); }
}
export async function e2eLock(store: Store) { keys.delete(store); await store.kvDelete('e2e.key'); bump(); }
export async function e2eDisable(store: Store) {
  keys.delete(store); await store.kvDelete('e2e.key');
  const { e2e: _e, ...rest } = settingsOf(store);
  void _e;
  store.put('settings', { ...rest, id: 'settings' } as never); bump();
}

export function makeCodec(store: Store): Codec {
  return {
    ready: () => keys.has(store),
    async encode(_c, doc) {
      const { iv, ct } = await seal(keys.get(store)!, JSON.stringify(doc));
      return { v: 1, iv, ct };
    },
    async decode(_c, data) {
      try {
        const key = keys.get(store); if (!key) return null;
        return JSON.parse(await open(key, String(data.iv), String(data.ct))) as Doc;
      } catch { return null; }
    },
  };
}

/** A codec that is stable per unlock state, so the sync engine restarts when the key appears. */
export function useCodec(store: Store | null): Codec | undefined {
  const r = useSyncExternalStore((cb) => { subs.add(cb); return () => subs.delete(cb); }, () => rev);
  return useMemo(() => (store && keys.has(store) ? makeCodec(store) : undefined), [store, r]);
}
export function useE2EStatus(store: Store | null): E2EStatus {
  useSyncExternalStore((cb) => { subs.add(cb); return () => subs.delete(cb); }, () => rev);
  return store ? e2eStatus(store) : 'off';
}
