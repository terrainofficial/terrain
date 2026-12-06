import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import type { McpServerConfig } from '@terrain/shared';
import { useSyncExternalStore } from 'react';
import { secretNames, type SecretStore } from './secrets';

export type McpState = 'disconnected' | 'connecting' | 'connected' | 'error' | 'needs-bridge';
export interface McpTool { name: string; description?: string; inputSchema: { type: 'object'; properties?: Record<string, unknown>; required?: string[] } & Record<string, unknown> }
export interface McpResource { uri: string; name: string; description?: string; mimeType?: string }
export interface McpPrompt { name: string; description?: string; arguments?: { name: string; description?: string; required?: boolean }[] }
export interface McpLog { ts: number; level: 'info' | 'warn' | 'error'; message: string }
export interface McpConn {
  id: string; state: McpState; error?: string; transport?: 'streamable-http' | 'sse';
  serverInfo?: { name: string; version: string }; capabilities?: Record<string, unknown>; instructions?: string;
  tools: McpTool[]; resources: McpResource[]; prompts: McpPrompt[]; logs: McpLog[]; connectedAt?: number; latencyMs?: number;
}

const emptyConn = (id: string): McpConn => ({ id, state: 'disconnected', tools: [], resources: [], prompts: [], logs: [] });

export function explainConnectError(e: unknown, url: string): string {
  const msg = e instanceof Error ? e.message : String(e);
  const status = (e as { code?: number })?.code;
  if (status === 401 || status === 403) return `The server rejected the request (${status}). Add the required authorization header in the server settings.`;
  if (status === 404) return `Not found (404). Check the MCP endpoint path for ${url}.`;
  if (e instanceof TypeError || /failed to fetch|networkerror|load failed/i.test(msg))
    return `Could not reach the server from the browser. Either it is offline, or it does not allow cross-origin requests: it must permit Origin ${location.origin}, allow the Authorization/Content-Type/Mcp-Session-Id/Mcp-Protocol-Version headers, and expose Mcp-Session-Id.`;
  return msg;
}

export class McpManager {
  private conns = new Map<string, McpConn>();
  private clients = new Map<string, Client>();
  private listeners = new Set<() => void>();
  private version = 0;
  onEvent: (e: { serverId: string; type: 'connected' | 'disconnected' | 'error'; message: string }) => void = () => {};
  constructor(private secrets: SecretStore) {}

  subscribe = (l: () => void) => { this.listeners.add(l); return () => { this.listeners.delete(l); }; };
  getVersion = () => this.version;
  private emit() { this.version++; for (const l of this.listeners) l(); }
  get(id: string): McpConn { return this.conns.get(id) ?? emptyConn(id); }
  private update(id: string, p: Partial<McpConn>) { this.conns.set(id, { ...this.get(id), ...p }); this.emit(); }
  private log(id: string, level: McpLog['level'], message: string) {
    const c = this.get(id);
    this.conns.set(id, { ...c, logs: [...c.logs.slice(-199), { ts: Date.now(), level, message }] });
    this.emit();
  }

  private async headers(server: McpServerConfig): Promise<Record<string, string>> {
    const h: Record<string, string> = {};
    for (const name of server.headerNames) { const v = await this.secrets.get(secretNames.mcpHeader(server.id, name)); if (v) h[name] = v; }
    return h;
  }

  async connect(server: McpServerConfig): Promise<void> {
    if (server.transport.type === 'stdio') {
      this.update(server.id, { state: 'needs-bridge', error: 'stdio servers need the local Terrain Bridge, which is not part of the browser build. Use an HTTP (Streamable HTTP/SSE) endpoint, or run the server behind an HTTP bridge.' });
      return;
    }
    await this.disconnect(server.id, true);
    const url = server.transport.url;
    this.update(server.id, { state: 'connecting', error: undefined });
    this.log(server.id, 'info', `connecting to ${url}`);
    const t0 = performance.now();
    const headers = await this.headers(server);
    const attempts: ('streamable-http' | 'sse')[] = /\/sse\/?$/.test(new URL(url).pathname) ? ['sse', 'streamable-http'] : ['streamable-http', 'sse'];
    let lastErr: unknown;
    for (const kind of attempts) {
      const client = new Client({ name: 'terrain', version: '0.1.0' }, { capabilities: {} });
      try {
        const transport = kind === 'streamable-http'
          ? new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers } })
          : new SSEClientTransport(new URL(url), { requestInit: { headers } });
        client.onclose = () => { if (this.clients.get(server.id) === client) { this.clients.delete(server.id); this.log(server.id, 'warn', 'connection closed'); this.update(server.id, { state: 'disconnected' }); this.onEvent({ serverId: server.id, type: 'disconnected', message: `${server.name} disconnected` }); } };
        client.onerror = (e) => this.log(server.id, 'error', e.message);
        await client.connect(transport);
        this.clients.set(server.id, client);
        const caps = client.getServerCapabilities() ?? {};
        const info = client.getServerVersion();
        this.log(server.id, 'info', `connected via ${kind} · ${info?.name ?? 'server'} ${info?.version ?? ''}`);
        this.update(server.id, { state: 'connected', transport: kind, serverInfo: info ? { name: info.name, version: info.version } : undefined, capabilities: caps as Record<string, unknown>, instructions: client.getInstructions(), connectedAt: Date.now(), latencyMs: Math.round(performance.now() - t0), error: undefined });
        await this.refresh(server.id);
        this.onEvent({ serverId: server.id, type: 'connected', message: `${server.name} connected (${this.get(server.id).tools.length} tools)` });
        return;
      } catch (e) {
        lastErr = e;
        this.log(server.id, 'warn', `${kind} failed: ${explainConnectError(e, url)}`);
        try { await client.close(); } catch { /* ignore */ }
      }
    }
    const message = explainConnectError(lastErr, url);
    this.update(server.id, { state: 'error', error: message });
    this.onEvent({ serverId: server.id, type: 'error', message: `${server.name}: ${message}` });
  }

  async refresh(id: string) {
    const c = this.clients.get(id);
    if (!c) return;
    const caps = this.get(id).capabilities ?? {};
    const tools: McpTool[] = [], resources: McpResource[] = [], prompts: McpPrompt[] = [];
    try {
      if (caps['tools']) { let cursor: string | undefined; do { const r = await c.listTools({ cursor }); tools.push(...(r.tools as McpTool[])); cursor = r.nextCursor; } while (cursor); }
      if (caps['resources']) { let cursor: string | undefined; do { const r = await c.listResources({ cursor }); resources.push(...(r.resources as McpResource[])); cursor = r.nextCursor; } while (cursor); }
      if (caps['prompts']) { let cursor: string | undefined; do { const r = await c.listPrompts({ cursor }); prompts.push(...(r.prompts as McpPrompt[])); cursor = r.nextCursor; } while (cursor); }
      this.log(id, 'info', `inspected: ${tools.length} tools, ${resources.length} resources, ${prompts.length} prompts`);
    } catch (e) { this.log(id, 'error', `inspection failed: ${e instanceof Error ? e.message : String(e)}`); }
    this.update(id, { tools, resources, prompts });
  }

  async disconnect(id: string, quiet = false) {
    const c = this.clients.get(id);
    this.clients.delete(id);
    if (c) { try { await c.close(); } catch { /* ignore */ } }
    if (!quiet) { this.log(id, 'info', 'disconnected by user'); this.update(id, { state: 'disconnected', tools: [], resources: [], prompts: [], error: undefined }); this.onEvent({ serverId: id, type: 'disconnected', message: 'disconnected' }); }
  }
  async restart(server: McpServerConfig) { this.log(server.id, 'info', 'restarting'); await this.disconnect(server.id, true); await this.connect(server); }

  async callTool(id: string, name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<{ text: string; isError: boolean; raw: unknown }> {
    const c = this.clients.get(id);
    if (!c) throw new Error('MCP server is not connected');
    const t0 = performance.now();
    this.log(id, 'info', `tools/call ${name} ${JSON.stringify(args).slice(0, 160)}`);
    const r = await c.callTool({ name, arguments: args }, undefined, { signal, timeout: 120_000 });
    const content = (r.content as { type: string; text?: string }[] | undefined) ?? [];
    const text = content.map((p) => (p.type === 'text' ? p.text ?? '' : `[${p.type}]`)).join('\n') || JSON.stringify(r.structuredContent ?? {});
    this.log(id, r.isError ? 'error' : 'info', `${name} → ${r.isError ? 'error' : 'ok'} in ${Math.round(performance.now() - t0)}ms`);
    return { text, isError: !!r.isError, raw: r };
  }
  async readResource(id: string, uri: string) {
    const c = this.clients.get(id); if (!c) throw new Error('MCP server is not connected');
    const r = await c.readResource({ uri });
    return (r.contents as { uri: string; text?: string; mimeType?: string; blob?: string }[]).map((x) => x.text ?? `[binary ${x.mimeType ?? ''} ${x.blob?.length ?? 0} base64 chars]`).join('\n');
  }
  async getPrompt(id: string, name: string, args: Record<string, string>) {
    const c = this.clients.get(id); if (!c) throw new Error('MCP server is not connected');
    const r = await c.getPrompt({ name, arguments: args });
    return r.messages.map((m) => `${m.role}: ${m.content.type === 'text' ? m.content.text : `[${m.content.type}]`}`).join('\n');
  }
  async closeAll() { await Promise.all([...this.clients.keys()].map((id) => this.disconnect(id, true))); }
}
export function useMcp(m: McpManager) { useSyncExternalStore(m.subscribe, m.getVersion); return m; }
