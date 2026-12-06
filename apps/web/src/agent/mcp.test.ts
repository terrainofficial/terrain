import { describe, expect, it } from 'vitest';
import { McpClient } from './mcp';

function server(opts: { sse?: boolean; auth?: string } = {}) {
  const seen: any[] = [];
  const fetchFn = (async (_url: string, init: RequestInit) => {
    const h = init.headers as Record<string, string>;
    if (opts.auth && h.authorization !== opts.auth) return new Response('no', { status: 401 });
    const b = JSON.parse(init.body as string); seen.push({ b, sid: h['mcp-session-id'] });
    if (!('id' in b)) return new Response(null, { status: 202 });
    const result: Record<string, unknown> =
      b.method === 'initialize' ? { serverInfo: { name: 'mock', version: '1' }, capabilities: { tools: {} } } :
      b.method === 'tools/list' ? (b.params.cursor ? { tools: [{ name: 'b' }] } : { tools: [{ name: 'a', annotations: { readOnlyHint: true } }], nextCursor: 'n' }) :
      b.method === 'tools/call' ? { content: [{ type: 'text', text: `ran ${b.params.name} ${JSON.stringify(b.params.arguments)}` }] } : {};
    const payload = { jsonrpc: '2.0', id: b.id, result };
    const headers: Record<string, string> = b.method === 'initialize' ? { 'mcp-session-id': 'S1' } : {};
    if (opts.sse) return new Response(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/x' })}\n\nevent: message\ndata: ${JSON.stringify(payload)}\n\n`, { headers: { ...headers, 'content-type': 'text/event-stream' } });
    return new Response(JSON.stringify(payload), { headers: { ...headers, 'content-type': 'application/json' } });
  }) as unknown as typeof fetch;
  return { fetchFn, seen };
}

describe('McpClient', () => {
  for (const sse of [false, true]) {
    it(`handshakes, keeps the session, pages tools and calls one (${sse ? 'SSE' : 'JSON'})`, async () => {
      const s = server({ sse });
      const c = new McpClient({ url: 'http://x/mcp', route: 'direct', fetch: s.fetchFn });
      const tools = await c.listTools();
      expect(tools.map((t) => t.name)).toEqual(['a', 'b']);
      expect(c.serverInfo?.name).toBe('mock');
      const r = await c.callTool('a', { q: 1 });
      expect(r).toEqual({ text: 'ran a {"q":1}', isError: false });
      expect(s.seen.find((x) => x.b.method === 'notifications/initialized')).toBeTruthy();
      expect(s.seen.at(-1).sid).toBe('S1');
    });
  }
  it('reports auth failures clearly', async () => {
    const c = new McpClient({ url: 'http://x', route: 'direct', fetch: server({ auth: 'Bearer ok' }).fetchFn, headers: { authorization: 'Bearer bad' } });
    await expect(c.connect()).rejects.toThrow(/Authentication failed/);
  });
});
