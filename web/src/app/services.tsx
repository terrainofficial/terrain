import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Store, StoreProvider } from '../lib/store';
import { SecretStore } from '../lib/secrets';
import { McpManager } from '../lib/mcp';
import { FsAccess } from '../lib/fsAccess';
import { AgentRuntime } from '../lib/runtime';
import { SyncEngine } from '../lib/sync';
import { refreshSession, useSession } from '../lib/session';
import { ToastProvider, useToast } from '../ui';

export interface Services { store: Store; secrets: SecretStore; mcp: McpManager; fs: FsAccess; runtime: AgentRuntime; sync: SyncEngine; demo: boolean }
const Ctx = createContext<Services | null>(null);
export const useServices = (): Services => { const s = useContext(Ctx); if (!s) throw new Error('Services missing'); return s; };

export function makeServices(opts: { persist: boolean; demo?: boolean }): Services {
  const store = new Store({ persist: opts.persist });
  const secrets = new SecretStore(opts.persist ? 'terrain-secrets' : `terrain-secrets-${Math.random()}`);
  const mcp = new McpManager(secrets);
  const fs = new FsAccess(opts.persist ? 'terrain-fs' : `terrain-fs-${Math.random()}`);
  const runtime = new AgentRuntime({ store, mcp, secrets, fs });
  const sync = new SyncEngine(store);
  return { store, secrets, mcp, fs, runtime, sync, demo: !!opts.demo };
}

function Boot({ s, children }: { s: Services; children: ReactNode }) {
  const toast = useToast();
  const [ready, setReady] = useState(false);
  const session = useSession();
  useEffect(() => {
    let dead = false;
    void (async () => {
      await s.store.ready;
      if (!s.demo) { s.runtime.recoverAfterReload(); await refreshSession(); }
      if (dead) return;
      s.mcp.onEvent = (e) => {
        const ws = s.store.get('mcpServers', e.serverId)?.workspaceId ?? s.store.settings().activeWorkspaceId ?? '';
        s.store.create('activity', { workspaceId: ws, type: e.type === 'connected' ? 'mcp.connected' : e.type === 'error' ? 'mcp.error' : 'mcp.disconnected', message: e.message });
        if (e.type === 'error') toast(e.message, 'err');
      };
      setReady(true);
      if (!s.demo) for (const m of s.store.all('mcpServers')) if (m.autoConnect && m.transport.type === 'http') void s.mcp.connect(m);
    })();
    return () => { dead = true; };
  }, [s, toast]);
  useEffect(() => {
    if (s.demo || !ready) return;
    if (session.data?.user) s.sync.start(); else s.sync.stop();
    return () => s.sync.stop();
  }, [s, ready, session.data?.user?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!ready) return <div style={{ position: 'fixed', inset: 0, display: 'grid', placeItems: 'center', font: '12px var(--mono)', color: 'var(--ink-3)' }}>Opening local workspace…</div>;
  return <>{children}</>;
}

export function ServicesProvider({ children, services, demo = false }: { children: ReactNode; services?: Services; demo?: boolean }) {
  const s = useMemo(() => services ?? makeServices({ persist: !demo, demo }), [services, demo]);
  return <ToastProvider><Ctx.Provider value={s}><StoreProvider store={s.store}><Boot s={s}>{children}</Boot></StoreProvider></Ctx.Provider></ToastProvider>;
}
