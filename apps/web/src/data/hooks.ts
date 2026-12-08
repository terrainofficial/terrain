import { createContext, createElement, useContext, useMemo, useSyncExternalStore, type ReactNode } from 'react';
import type { Agent, AgentEvent, Approval, ContextItem, McpServerConfig, SettingsDoc, SyncCollection, Task, Workspace } from '@terrain/shared';
import type { Doc, Store } from './store';

const StoreCtx = createContext<Store | null>(null);
export function StoreProvider({ store, children }: { store: Store | null; children: ReactNode }) {
  return createElement(StoreCtx.Provider, { value: store }, children);
}
export function useStore(): Store {
  const s = useContext(StoreCtx);
  if (!s) throw new Error('Store not ready');
  return s;
}
export function useMaybeStore() {
  return useContext(StoreCtx);
}

const noop = () => () => {};
function useVersion(store: Store | null, key: string) {
  return useSyncExternalStore(
    (cb) => (store ? store.subscribe(key, cb) : noop()),
    () => (store ? store.version(key) : -1),
  );
}

const EMPTY: never[] = [];
export function useDocs<T extends Doc>(col: SyncCollection): T[] {
  const store = useMaybeStore();
  useVersion(store, col);
  return store ? store.list<T>(col) : (EMPTY as T[]);
}
export function useDoc<T extends Doc>(col: SyncCollection, id: string | undefined): T | undefined {
  const store = useMaybeStore();
  useVersion(store, col);
  return store && id ? store.get<T>(col, id) : undefined;
}

export const useWorkspaces = () => useDocs<Workspace & Doc>('workspaces');
export const useAgents = (ws?: string) => {
  const all = useDocs<Agent & Doc>('agents');
  return useMemo(() => (ws ? all.filter((a) => a.ws === ws) : all), [all, ws]);
};
export const useTasks = (ws?: string) => {
  const all = useDocs<Task & Doc>('tasks');
  return useMemo(() => (ws ? all.filter((a) => a.ws === ws) : all).sort((a, b) => b.createdAt - a.createdAt), [all, ws]);
};
export const useEvents = (ws?: string) => {
  const all = useDocs<AgentEvent & Doc>('events');
  return useMemo(() => (ws ? all.filter((a) => a.ws === ws) : all).sort((a, b) => a.ts - b.ts), [all, ws]);
};
export const useApprovals = (ws?: string) => {
  const all = useDocs<Approval & Doc>('approvals');
  return useMemo(() => (ws ? all.filter((a) => a.ws === ws) : all).sort((a, b) => b.createdAt - a.createdAt), [all, ws]);
};
export const useMcpConfigs = (ws?: string) => {
  const all = useDocs<McpServerConfig & Doc>('mcpServers');
  return useMemo(() => (ws ? all.filter((a) => a.ws === ws) : all), [all, ws]);
};
export const useContextItems = () => useDocs<ContextItem & Doc>('context');
export function useSettings(): SettingsDoc & Doc {
  const docs = useDocs<SettingsDoc & Doc>('settings');
  return docs[0] ?? DEFAULT_SETTINGS;
}
export const DEFAULT_SETTINGS: SettingsDoc & Doc = {
  id: 'settings', createdAt: 0, updatedAt: 0, theme: 'auto', quality: 'auto', reduceMotion: false, timeOverride: 'auto',
};

/** Subscribe to the plain (non-doc) stores, e.g. conflicts. */
export function usePlain<T>(store: 'conflicts' | 'kv' | 'diagnostics' | 'handles', load: (s: Store) => Promise<T>, initial: T): T {
  const s = useMaybeStore();
  const v = useVersion(s, `plain:${store}`);
  return useAsync(s, v, load, initial);
}
import { useEffect, useState } from 'react';
function useAsync<T>(store: Store | null, dep: number, load: (s: Store) => Promise<T>, initial: T): T {
  const [val, setVal] = useState<T>(initial);
  useEffect(() => {
    let live = true;
    if (store) void load(store).then((v) => live && setVal(v));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store, dep]);
  return val;
}
