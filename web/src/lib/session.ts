import { useSyncExternalStore } from 'react';
import type { SessionResponse } from '@terrain/shared';

export class ApiError extends Error {
  constructor(public status: number, public code: string, public detail?: unknown) { super(code); }
}

interface SessionState { loaded: boolean; reachable: boolean; data: SessionResponse | null }
let state: SessionState = { loaded: false, reachable: true, data: null };
const listeners = new Set<() => void>();
const set = (s: Partial<SessionState>) => { state = { ...state, ...s }; for (const l of listeners) l(); };
export const sessionStore = { get: () => state, subscribe: (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; } };
export const useSession = () => useSyncExternalStore(sessionStore.subscribe, sessionStore.get);

export async function refreshSession(): Promise<SessionState> {
  try {
    const r = await fetch('/api/auth/session', { credentials: 'same-origin', cache: 'no-store' });
    if (!r.ok) throw new Error(String(r.status));
    const ct = r.headers.get('content-type') ?? '';
    if (!ct.includes('json')) throw new Error('no api'); // static host without the Terrain server
    set({ loaded: true, reachable: true, data: (await r.json()) as SessionResponse });
  } catch {
    set({ loaded: true, reachable: false, data: null });
  }
  return state;
}

export async function api<T = unknown>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (method !== 'GET' && state.data?.csrf) headers['x-terrain-csrf'] = state.data.csrf;
  const r = await fetch(`/api${path}`, { method, headers, credentials: 'same-origin', body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let json: unknown = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* not json */ }
  if (!r.ok) throw new ApiError(r.status, (json as { error?: string } | null)?.error ?? `http_${r.status}`, json);
  return json as T;
}

export const signInUrl = (provider: 'google' | 'github', opts: { intent?: 'login' | 'link'; tier?: string; returnTo?: string } = {}) => {
  const q = new URLSearchParams({ intent: opts.intent ?? 'login', returnTo: opts.returnTo ?? (location.pathname.startsWith('/app') ? location.pathname : '/app') });
  if (opts.tier) q.set('tier', opts.tier);
  return `/api/auth/${provider}/start?${q}`;
};

export async function signOut(all = false) { await api('POST', `/auth/logout${all ? '?all=1' : ''}`); await refreshSession(); }
export async function switchAccount(userId: string) { await api('POST', '/auth/switch', { userId }); await refreshSession(); }

export const authErrorText = (code: string): string => ({
  access_denied: 'Sign-in was cancelled.', state_mismatch: 'The sign-in could not be verified (state mismatch). Please try again.', state_expired: 'The sign-in link expired. Please try again.',
  token_exchange_failed: 'The provider rejected the sign-in. Check the OAuth app configuration.', provider_error: 'The provider returned an error.', identity_in_use: 'That account is already linked to a different Terrain user.',
  login_required: 'Sign in before connecting another account.', nonce_mismatch: 'The sign-in could not be verified.', profile_failed: 'Could not read your profile from the provider.',
  google_not_configured: 'Google sign-in is not configured on this server yet.', github_not_configured: 'GitHub sign-in is not configured on this server yet.', server_error: 'Something went wrong on the server.',
} as Record<string, string>)[code] ?? 'Sign-in failed.';
