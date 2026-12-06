import { createContext, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { SyncEngine, type Codec, type SyncState } from './sync';
import { useSession } from '../session';
import { useOnline } from '../lib/useOnline';
import { useSettings } from './hooks';
import { useCodec } from './contextCrypto';

interface SyncApi {
  state: SyncState;
  tone: 'ok' | 'running' | 'waiting' | 'bad' | 'offline';
  label: string; detail: string;
  syncNow: () => Promise<void>;
}
const Ctx = createContext<SyncApi | null>(null);
export const useSync = () => { const c = useContext(Ctx); if (!c) throw new Error('no sync'); return c; };

const IDLE: SyncState = { phase: 'signed-out', lastSync: null, pending: 0, conflicts: 0 };

export function SyncProvider({ children }: { children: ReactNode }) {
  const { store, user, serverReachable } = useSession();
  const online = useOnline();
  const settings = useSettings();
  void settings;
  const codec: Codec | undefined = useCodec(store);
  const [engine, setEngine] = useState<SyncEngine | null>(null);
  const signedIn = !!user;

  useEffect(() => {
    if (!store || !signedIn) { setEngine(null); return; }
    const e = new SyncEngine(store, {
      enabled: () => signedIn,
      optIn: () => localStorage.getItem(`terrain.syncContext.${user!.id}`) === '1',
      codec,
    });
    e.start(); setEngine(e);
    return () => e.stop();
  }, [store, signedIn, user, codec]);

  const state = useSyncExternalStore((cb) => (engine ? engine.subscribe(cb) : () => {}), () => engine?.state ?? IDLE);

  const api = useMemo<SyncApi>(() => {
    const offline = !online || !serverReachable;
    let tone: SyncApi['tone'] = 'ok', label = 'Synced', detail = state.lastSync ? `Last synced ${new Date(state.lastSync).toLocaleTimeString()}` : 'Up to date';
    if (!signedIn) { tone = 'offline'; label = 'Local only'; detail = 'Sign in to sync across devices. Data is stored on this device.'; }
    else if (offline) { tone = 'offline'; label = 'Offline'; detail = `Changes are saved locally${state.pending ? ` (${state.pending} waiting to sync)` : ''}.`; }
    else if (state.phase === 'syncing') { tone = 'running'; label = 'Syncing…'; detail = 'Sending and receiving changes'; }
    else if (state.phase === 'error') { tone = 'bad'; label = 'Sync error'; detail = state.error ?? 'Sync failed. Will retry.'; }
    else if (state.pending) { tone = 'waiting'; label = `${state.pending} pending`; detail = 'Changes waiting to sync'; }
    else if (state.conflicts) { tone = 'waiting'; label = 'Synced · conflicts'; detail = `${state.conflicts} field conflict(s) kept for review in Settings`; }
    return { state, tone, label, detail, syncNow: () => engine?.syncNow() ?? Promise.resolve() };
  }, [state, online, serverReachable, signedIn, engine]);

  return <Ctx.Provider value={api}>{children}</Ctx.Provider>;
}
