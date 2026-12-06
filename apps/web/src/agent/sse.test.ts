import { describe, expect, it } from 'vitest';
import { parseSse } from './sse';
import { anthropicDriver, openaiDriver, type StreamEvent } from './drivers';

const stream = (chunks: string[]) => new ReadableStream<Uint8Array>({
  start(c) { const e = new TextEncoder(); for (const x of chunks) c.enqueue(e.encode(x)); c.close(); },
});
const collect = async <T,>(g: AsyncGenerator<T>) => { const o: T[] = []; for await (const x of g) o.push(x); return o; };
const resp = (chunks: string[]) => Promise.resolve(new Response(stream(chunks), { status: 200 }));

describe('parseSse', () => {
  it('reassembles records split across chunks and CRLF', async () => {
    const out = await collect(parseSse(stream(['event: a\r\ndata: {"x"', ':1}\r\n\r\ndata: two\n', '\ndata: l1\ndata: l2\n\n'])));
    expect(out).toEqual([{ event: 'a', data: '{"x":1}' }, { event: 'message', data: 'two' }, { event: 'message', data: 'l1\nl2' }]);
  });
});

describe('anthropic driver', () => {
  it('streams text, assembles a tool call from partial json, reports usage and maps tool results', async () => {
    let body: any;
    const ev = (o: unknown) => `data: ${JSON.stringify(o)}\n\n`;
    const d = anthropicDriver({ kind: 'anthropic', baseUrl: 'https://x', apiKey: 'k', fetch: ((_u: string, init: RequestInit) => { body = JSON.parse(init.body as string); return resp([
      ev({ type: 'message_start', message: { usage: { input_tokens: 11, output_tokens: 1 } } }),
      ev({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Hel' } }),
      ev({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'lo' } }),
      ev({ type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 't1', name: 'echo' } }),
      ev({ type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"a":' } }),
      ev({ type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '1}' } }),
      ev({ type: 'content_block_stop', index: 1 }),
      ev({ type: 'message_delta', usage: { output_tokens: 9 } }),
    ]); }) as never });
    const events = await collect(d.stream({ model: 'm', system: 's', maxTokens: 10, tools: [{ name: 'echo', description: 'd', schema: { type: 'object' } }], messages: [
      { role: 'user', content: 'hi' },
      { role: 'assistant', content: 'ok', toolCalls: [{ id: 'p', name: 'echo', args: { z: 1 } }] },
      { role: 'tool', toolCallId: 'p', name: 'echo', content: 'res' },
    ] }, new AbortController().signal));
    expect(events.filter((e) => e.type === 'text').map((e) => (e as { delta: string }).delta).join('')).toBe('Hello');
    expect(events).toContainEqual({ type: 'tool_call', call: { id: 't1', name: 'echo', args: { a: 1 } } });
    expect(events.at(-1)).toEqual({ type: 'usage', input: 11, output: 9 });
    expect(body.messages.map((m: any) => m.role)).toEqual(['user', 'assistant', 'user']);
    expect(body.messages[2].content[0]).toMatchObject({ type: 'tool_result', tool_use_id: 'p', content: 'res' });
  });
  it('surfaces API errors', async () => {
    const d = anthropicDriver({ kind: 'anthropic', baseUrl: 'https://x', fetch: (() => Promise.resolve(new Response(JSON.stringify({ error: { message: 'bad key' } }), { status: 401 }))) as never });
    await expect(collect(d.stream({ model: 'm', system: '', maxTokens: 1, tools: [], messages: [] }, new AbortController().signal))).rejects.toMatchObject({ status: 401, message: 'bad key' });
  });
});

describe('openai driver', () => {
  it('streams deltas and merges fragmented tool calls', async () => {
    const ev = (o: unknown) => `data: ${JSON.stringify(o)}\n\n`;
    const d = openaiDriver({ kind: 'openai', baseUrl: 'https://x/v1', fetch: (() => resp([
      ev({ choices: [{ delta: { content: 'A' } }] }),
      ev({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', function: { name: 'ec', arguments: '{"q"' } }] } }] }),
      ev({ choices: [{ delta: { tool_calls: [{ index: 0, function: { name: 'ho', arguments: ':"x"}' } }] } }] }),
      ev({ usage: { prompt_tokens: 5, completion_tokens: 3 }, choices: [] }), 'data: [DONE]\n\n',
    ])) as never });
    const events: StreamEvent[] = await collect(d.stream({ model: 'm', system: '', maxTokens: 1, tools: [], messages: [{ role: 'user', content: 'x' }] }, new AbortController().signal));
    expect(events).toEqual([
      { type: 'text', delta: 'A' },
      { type: 'tool_call', call: { id: 'c1', name: 'echo', args: { q: 'x' } } },
      { type: 'usage', input: 5, output: 3 },
    ]);
  });
});
