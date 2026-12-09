/**
 * Model providers live only on this device. API keys are encrypted with a non-extractable
 * AES-GCM key kept in IndexedDB. That protects keys at rest from casual inspection and backups;
 * it does NOT protect them from script running in this page (XSS) — the UI says so.
 */
import type { Store } from '../data/store';
import { newId } from '../data/ids';
import type { ProviderCfg } from './drivers';
import { getCsrf } from '../lib/api';

export interface ProviderRecord { id: string; name: string; kind: 'anthropic' | 'openai'; baseUrl: string; models: string[]; key?: { iv: string; ct: string }; viaServer?: boolean }

export const PRESETS: { label: string; kind: ProviderRecord['kind']; baseUrl: string; models: string[]; needsKey: boolean; viaServer?: boolean }[] = [
  { label: 'Anthropic', kind: 'anthropic', baseUrl: 'https://api.anthropic.com', models: ['claude-sonnet-4-5', 'claude-haiku-4-5'], needsKey: true },
  { label: 'OpenAI', kind: 'openai', baseUrl: 'https://api.openai.com/v1', models: ['gpt-4o-mini', 'gpt-4o'], needsKey: true },
  { label: 'NVIDIA', kind: 'openai', baseUrl: 'https://integrate.api.nvidia.com/v1', models: ['moonshotai/kimi-k3.1-pro', 'nvidia/nemotron-3-ultra-550b-a55b', 'mistralai/mistral-large-4-1t-a52b'], needsKey: true, viaServer: true },
  { label: 'Ollama (local)', kind: 'openai', baseUrl: 'http://localhost:11434/v1', models: ['llama3.1'], needsKey: false },
  { label: 'Custom OpenAI-compatible', kind: 'openai', baseUrl: 'https://', models: [], needsKey: true },
];

const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function deviceKey(store: Store): Promise<CryptoKey> {
  const existing = await store.kvGet<CryptoKey>('device.key');
  if (existing) return existing;
  const k = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  await store.kvSet('device.key', k);
  return k;
}
export async function sealSecret(store: Store, plain: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await deviceKey(store), new TextEncoder().encode(plain)));
  return { iv: b64(iv), ct: b64(ct) };
}
export async function openSecret(store: Store, s: { iv: string; ct: string }) {
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(s.iv) as BufferSource }, await deviceKey(store), unb64(s.ct) as BufferSource));
}

export async function listProviders(store: Store): Promise<ProviderRecord[]> {
  return (await store.kvGet<ProviderRecord[]>('providers')) ?? [];
}
export async function saveProvider(store: Store, p: Omit<ProviderRecord, 'id' | 'key'> & { id?: string; apiKey?: string }) {
  const all = await listProviders(store);
  const prev = all.find((x) => x.id === p.id);
  const rec: ProviderRecord = { id: p.id ?? newId('prov'), name: p.name, kind: p.kind, baseUrl: p.baseUrl.trim(), models: p.models, key: prev?.key, viaServer: p.viaServer };
  if (p.apiKey) rec.key = await sealSecret(store, p.apiKey);
  await store.kvSet('providers', [...all.filter((x) => x.id !== rec.id), rec]);
  return rec;
}
export async function deleteProvider(store: Store, id: string) {
  await store.kvSet('providers', (await listProviders(store)).filter((x) => x.id !== id));
}
export async function providerConfig(store: Store, id: string): Promise<ProviderCfg | null> {
  const p = (await listProviders(store)).find((x) => x.id === id);
  if (!p) return null;
  return { kind: p.kind, baseUrl: p.baseUrl, apiKey: p.key ? await openSecret(store, p.key) : undefined, fetch: p.viaServer ? serverFetch : undefined };
}

/** Sends a model request through the Terrain server, for APIs that block calls from a browser. */
export const serverFetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
  const csrf = getCsrf();
  const res = await fetch('/api/llm/proxy', {
    method: 'POST', signal: init.signal, credentials: 'same-origin',
    headers: { 'content-type': 'application/json', ...(csrf ? { 'x-terrain-csrf': csrf } : {}) },
    body: JSON.stringify({ url: String(input), headers: init.headers ?? {}, body: String(init.body ?? '') }),
  });
  if (res.status === 401 && !res.headers.get('x-terrain-proxy')) return Response.json({ error: 'Sign in to Terrain to use this provider.' }, { status: 401 });
  return res;
}) as typeof fetch;
