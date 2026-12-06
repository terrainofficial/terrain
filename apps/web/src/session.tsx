import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, setCsrf } from './lib/api';
import { Store } from './data/store';
import { StoreProvider } from './data/hooks';
import { newId } from './data/ids';
import { defaultPolicy } from '@terrain/shared';
import type { Workspace } from '@terrain/shared';
import type { Doc } from './data/store';

export interface Identity { provider: 'google' | 'github'; login: string | null; avatarUrl: string | null; scopes: string[] }
export interface User { id: string; displayName: string; email: string | null; avatarUrl: string | null; identities: Identity[] }
export interface AccountRef { id: string; displayName?: string; email?: string | null; avatarUrl?: string | null }
interface SessionInfo {
  user: User | null; csrf: string | null; accounts: AccountRef[];
  providers: { google: boolean; github: boolean };
  scopes: { github: Record<string, string[]> } & Record<string, unknown>;
}
interface Ctx {
  user: User | null; accounts: AccountRef[]; providers: { google: boolean; github: boolean };
  status: 'loading' | 'ready'; serverReachable: boolean;
  principal: string; store: Store | null;
  refresh: () => Promise<void>;
  signOut: (all?: boolean) => Promise<void>;
  switchAccount: (id: string) => Promise<void>;
}
const SessionCtx = createContext<Ctx | null>(null);
export const useSession = () => { const c = useContext(SessionCtx); if (!c) throw new Error('no session'); return c; };

const CACHE_KEY = 'terrain.session.v1';
const readCache = (): SessionInfo | null => { try { return JSON.parse(localStorage.getItem(CACHE_KEY) ?? 'null'); } catch { return null; } };

export function newWorkspace(name: string, description = ''): Workspace & Doc {
  const now = Date.now();
  return { id: newId('ws'), createdAt: now, updatedAt: now, name, description, repos: [], env: {}, context: '', defaultPolicy: defaultPolicy() };
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [info, setInfo] = useState<SessionInfo | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready'>('loading');
  const [reachable, setReachable] = useState(true);
  const [store, setStore] = useState<Store | null>(null);

  const refresh = useCallback(async () => {
    try {
      const s = await api<SessionInfo>('/api/session');
      setCsrf(s.csrf); setInfo(s); setReachable(true);
      // Cache only what is needed to open the right local database offline. No tokens.
      localStorage.setItem(CACHE_KEY, JSON.stringify({ ...s, csrf: null }));
    } catch {
      // Offline or no server: fall back to the last known account so local data stays reachable.
      setReachable(false);
      setInfo((cur) => cur ?? readCache() ?? { user: null, csrf: null, accounts: [], providers: { google: false, github: false }, scopes: { github: {} } });
    } finally { setStatus('ready'); }
  }, []);
  useEffect(() => { void refresh(); const f = () => void refresh(); addEventListener('online', f); return () => removeEventListener('online', f); }, [refresh]);

  const principal = info?.user?.id ?? 'local';
  useEffect(() => {
    if (status !== 'ready') return;
    let live = true; let opened: Store | null = null;
    setStore(null);
    void Store.open(principal).then(async (s) => {
      if (!live) { s.close(); return; }
      opened = s;
      if (s.list('workspaces').length === 0 && !s.getRaw('workspaces', 'first-run-done')) {
        const ws = newWorkspace('My workspace', 'Your first workspace.');
        s.put('workspaces', ws);
        s.put('settings', { id: 'settings', createdAt: Date.now(), updatedAt: Date.now(), theme: 'auto', quality: 'auto', reduceMotion: false, timeOverride: 'auto', activeWorkspaceId: ws.id } as never);
      }
      setStore(s);
    });
    return () => { live = false; opened?.close(); };
  }, [principal, status]);

  const signOut = useCallback(async (all = false) => {
    await api('/api/auth/logout', { method: 'POST', json: { all } }).catch(() => undefined);
    localStorage.removeItem(CACHE_KEY); setCsrf(null);
    await refresh();
  }, [refresh]);
  const switchAccount = useCallback(async (id: string) => { await api('/api/session/switch', { method: 'POST', json: { userId: id } }); await refresh(); }, [refresh]);

  const value = useMemo<Ctx>(() => ({
    user: info?.user ?? null, accounts: info?.accounts ?? [], providers: info?.providers ?? { google: false, github: false },
    status, serverReachable: reachable, principal, store, refresh, signOut, switchAccount,
  }), [info, status, reachable, principal, store, refresh, signOut, switchAccount]);
  return <SessionCtx.Provider value={value}><StoreProvider store={store}>{children}</StoreProvider></SessionCtx.Provider>;
}
