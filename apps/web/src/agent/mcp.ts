/** Minimal MCP client over Streamable HTTP (JSON-RPC 2.0). Direct from the browser, or via the server proxy. */
import { parseSse } from './sse';

export const MCP_PROTOCOL = '2025-03-26';
export interface McpTool { name: string; description?: string; inputSchema?: Record<string, unknown>; annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean; title?: string } }
export interface McpResource { uri: string; name?: string; description?: string; mimeType?: string }
export interface McpPrompt { name: string; description?: string; arguments?: { name: string; description?: string; required?: boolean }[] }
export interface McpLogEntry { ts: number; dir: 'out' | 'in' | 'info' | 'error'; text: string }
export class McpError extends Error { constructor(message: string, public code?: number) { super(message); } }

export interface McpTransportOpts {
  url: string;
  headers?: Record<string, string>;
  route: 'direct' | 'proxy';
  fetch?: typeof fetch;
  csrf?: () => string | null;
  timeoutMs?: number;
}

export class McpClient {
  private sid: string | undefined;
  private nextId = 1;
  private ready: Promise<void> | null = null;
  serverInfo?: { name?: string; version?: string };
  capabilities: Record<string, unknown> = {};
  log: McpLogEntry[] = [];
  constructor(private o: McpTransportOpts) {}

  private note(dir: McpLogEntry['dir'], text: string) {
    this.log.push({ ts: Date.now(), dir, text: text.slice(0, 600) });
    if (this.log.length > 200) this.log.shift();
  }

  private async send(body: unknown, signal?: AbortSignal, expectId?: number): Promise<unknown> {
    const f = this.o.fetch ?? fetch.bind(globalThis);
    const headers: Record<string, string> = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(this.o.headers ?? {}) };
    if (this.sid) headers['mcp-session-id'] = this.sid;
    if (this.sid || expectId !== 1) headers['mcp-protocol-version'] = MCP_PROTOCOL;
    const text = JSON.stringify(body);
    const timeout = AbortSignal.timeout(this.o.timeoutMs ?? 60_000);
    const sig = signal ? AbortSignal.any([signal, timeout]) : timeout;
    this.note('out', text);
    let res: Response;
    try {
      res = this.o.route === 'proxy'
        ? await f('/api/mcp/proxy', { method: 'POST', signal: sig, credentials: 'same-origin', headers: { 'content-type': 'application/json', ...(this.o.csrf?.() ? { 'x-terrain-csrf': this.o.csrf()! } : {}) }, body: JSON.stringify({ url: this.o.url, method: 'POST', headers, body: text }) })
        : await f(this.o.url, { method: 'POST', signal: sig, headers, body: text });
    } catch (e) {
      const msg = (e as Error).name === 'TimeoutError' ? 'Request timed out' : this.o.route === 'direct' ? 'Could not reach the server (network, CORS, or blocked by the browser). Try routing through the Terrain proxy.' : 'Could not reach the server through the proxy';
      this.note('error', msg); throw new McpError(msg);
    }
    const sid = res.headers.get('mcp-session-id'); if (sid) this.sid = sid;
    if (res.status === 202 || res.status === 204) return undefined;
    if (!res.ok) {
      let detail = ''; try { detail = (await res.text()).slice(0, 200); } catch { /* ignore */ }
      const msg = res.status === 401 || res.status === 403 ? `Authentication failed (${res.status}). Check the header and secret.` : `Server returned ${res.status}${detail ? `: ${detail}` : ''}`;
      this.note('error', msg); throw new McpError(msg, res.status);
    }
    const ct = res.headers.get('content-type') ?? '';
    if (ct.includes('text/event-stream') && res.body) {
      for await (const { data } of parseSse(res.body, sig)) {
        let j: any; try { j = JSON.parse(data); } catch { continue; }
        this.note('in', data);
        if (expectId === undefined || j.id === expectId) return j;
      }
      throw new McpError('Stream ended without a response');
    }
    const j = await res.json().catch(() => { throw new McpError('Server returned invalid JSON'); });
    this.note('in', JSON.stringify(j));
    return j;
  }

  private async rpc<T>(method: string, params?: unknown, signal?: AbortSignal): Promise<T> {
    const id = this.nextId++;
    const r = (await this.send({ jsonrpc: '2.0', id, method, params }, signal, id)) as { result?: T; error?: { code: number; message: string } } | undefined;
    if (!r) throw new McpError('Empty response');
    if (r.error) throw new McpError(r.error.message, r.error.code);
    return r.result as T;
  }

  connect(signal?: AbortSignal): Promise<void> {
    this.ready ??= (async () => {
      const r = await this.rpc<{ serverInfo?: { name?: string; version?: string }; capabilities?: Record<string, unknown> }>('initialize', {
        protocolVersion: MCP_PROTOCOL, capabilities: {}, clientInfo: { name: 'terrain', version: '0.1.0' },
      }, signal);
      this.serverInfo = r.serverInfo; this.capabilities = r.capabilities ?? {};
      await this.send({ jsonrpc: '2.0', method: 'notifications/initialized' }, signal);
      this.note('info', `Connected to ${r.serverInfo?.name ?? 'server'} ${r.serverInfo?.version ?? ''}`.trim());
    })().catch((e) => { this.ready = null; throw e; });
    return this.ready;
  }

  private async paged<T>(method: string, key: string, signal?: AbortSignal): Promise<T[]> {
    await this.connect(signal);
    const out: T[] = []; let cursor: string | undefined;
    for (let i = 0; i < 20; i++) {
      const r = await this.rpc<Record<string, unknown>>(method, cursor ? { cursor } : {}, signal);
      out.push(...((r[key] as T[]) ?? []));
      cursor = r.nextCursor as string | undefined;
      if (!cursor) break;
    }
    return out;
  }
  listTools(signal?: AbortSignal) { return this.paged<McpTool>('tools/list', 'tools', signal); }
  listResources(signal?: AbortSignal) { return this.has('resources') ? this.paged<McpResource>('resources/list', 'resources', signal) : Promise.resolve([]); }
  listPrompts(signal?: AbortSignal) { return this.has('prompts') ? this.paged<McpPrompt>('prompts/list', 'prompts', signal) : Promise.resolve([]); }
  private has(cap: string) { return cap in this.capabilities; }

  async callTool(name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<{ text: string; isError: boolean }> {
    await this.connect(signal);
    const r = await this.rpc<{ content?: { type: string; text?: string; uri?: string; mimeType?: string }[]; isError?: boolean; structuredContent?: unknown }>('tools/call', { name, arguments: args }, signal);
    const text = (r.content ?? []).map((c) => (c.type === 'text' ? c.text ?? '' : `[${c.type}${c.mimeType ? ` ${c.mimeType}` : ''}]`)).join('\n');
    return { text: text || (r.structuredContent ? JSON.stringify(r.structuredContent) : ''), isError: !!r.isError };
  }
  async readResource(uri: string, signal?: AbortSignal) {
    await this.connect(signal);
    const r = await this.rpc<{ contents?: { uri: string; text?: string; mimeType?: string }[] }>('resources/read', { uri }, signal);
    return (r.contents ?? []).map((c) => c.text ?? `[binary ${c.mimeType ?? ''}]`).join('\n');
  }
  async getPrompt(name: string, args: Record<string, string>, signal?: AbortSignal) {
    await this.connect(signal);
    return this.rpc<{ messages?: { role: string; content: { type: string; text?: string } }[] }>('prompts/get', { name, arguments: args }, signal);
  }
  async close() {
    if (this.sid) { try { await (this.o.fetch ?? fetch)(this.o.url, { method: 'DELETE', headers: { 'mcp-session-id': this.sid, ...(this.o.headers ?? {}) } }); } catch { /* best effort */ } }
    this.sid = undefined; this.ready = null;
  }
}
