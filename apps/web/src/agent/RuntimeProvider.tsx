import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Agent, Approval, McpServerConfig, Workspace } from '@terrain/shared';
import { useSession } from '../session';
import type { Doc } from '../data/store';
import { AgentRuntime } from './runtime';
import { makeDriver } from './drivers';
import { providerConfig } from './providers';
import { McpManager, fsSupported, fsTools, githubTools, toSpec, workspaceTools, type Tool } from './tools';
import { api } from '../lib/api';
import { activeContext } from './context';
import { codeRunTools, repoTools, webTools } from './codeTools';

interface Ctx { runtime: AgentRuntime; mcp: McpManager }
const C = createContext<Ctx | null>(null);
export const useRuntime = () => { const c = useContext(C); if (!c) throw new Error('no runtime'); return c; };
export const NATIVE_SERVERS = [
  { id: 'workspace', label: 'Workspace', desc: 'Read workspace and project context' },
  { id: 'github', label: 'GitHub', desc: 'Repositories, issues, pull requests (needs sign-in and a GitHub connection)' },
  { id: 'repo', label: 'Uploaded repo', desc: 'List, search, read and edit the repository zip you upload' },
  { id: 'code', label: 'Run code', desc: 'Python and Node.js/npm in a browser sandbox (asks before each run)' },
  { id: 'web', label: 'Web search', desc: 'Search the web and read public pages (needs sign-in)' },
  { id: 'fs', label: 'Local folder', desc: 'Read and write files in a folder you connect (Chromium browsers)' },
] as const;

export function RuntimeProvider({ children }: { children: ReactNode }) {
  const { store } = useSession();
  const [ctx, setCtx] = useState<Ctx | null>(null);

  useEffect(() => {
    if (!store) { setCtx(null); return; }
    let csrf: string | null = null;
    void api<{ csrf: string | null }>('/api/session').then((s) => { csrf = s.csrf; }).catch(() => undefined);
    const mcp = new McpManager(store, () => csrf);
    const runtime = new AgentRuntime({
      store,
      driverFor: async (id) => {
        const cfg = await providerConfig(store, id);
        if (!cfg) throw new Error('The provider for this agent was removed. Pick another in the agent settings.');
        return makeDriver(cfg);
      },
      buildTools: async (agent: Agent & Doc, ws: Workspace & Doc, signal) => {
        const tools: Tool[] = [];
        const nat = new Set(agent.nativeServers);
        if (nat.has('workspace')) tools.push(...workspaceTools(ws, activeContext(store), agent.usePersonalContext));
        if (nat.has('github')) tools.push(...githubTools());
        if (nat.has('fs') && fsSupported()) tools.push(...fsTools());
        if (nat.has('repo')) tools.push(...repoTools());
        if (nat.has('code')) tools.push(...codeRunTools());
        if (nat.has('web')) tools.push(...webTools());
        const cfgs = store.list<McpServerConfig & Doc>('mcpServers').filter((m) => agent.mcpServerIds.includes(m.id));
        const r = await mcp.tools(cfgs, signal);
        tools.push(...r.tools);
        void toSpec;
        return { tools, errors: r.errors };
      },
    });
    // A reload kills in-flight runs: mark them honestly instead of showing a spinner forever.
    for (const a of store.list<Agent & Doc>('agents')) {
      if (['running', 'thinking', 'waiting'].includes(a.status)) store.put('agents', { ...a, status: 'paused', statusDetail: 'Interrupted when the page was closed', currentTaskId: undefined });
    }
    for (const a of store.list<Approval & Doc>('approvals')) if (a.state === 'pending') store.put('approvals', { ...a, state: 'expired', decidedAt: Date.now() });
    setCtx({ runtime, mcp });
  }, [store]);

  const v = useMemo(() => ctx, [ctx]);
  return v ? <C.Provider value={v}>{children}</C.Provider> : null;
}
