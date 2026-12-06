/** Model provider adapters. Non-streaming v1. Keys are read from the device-local SecretStore and sent only to the provider. */
import type { Provider } from '@terrain/shared';

export interface ToolSpec { name: string; description: string; inputSchema: Record<string, unknown> }
export type Turn =
  | { role: 'user'; text: string }
  | { role: 'assistant'; text: string; toolCalls: { id: string; name: string; input: Record<string, unknown> }[] }
  | { role: 'tool'; results: { id: string; name: string; content: string; isError: boolean }[] };
export interface Completion { text: string; toolCalls: { id: string; name: string; input: Record<string, unknown> }[]; usage: { input: number; output: number }; stop: string }
export interface CompleteArgs { provider: Provider; model: string; baseUrl?: string; apiKey: string; system: string; turns: Turn[]; tools: ToolSpec[]; signal?: AbortSignal; fetchImpl?: typeof fetch }

export class ProviderError extends Error {
  constructor(public kind: 'network' | 'auth' | 'rate' | 'bad_request' | 'server', message: string, public status?: number) { super(message); }
}

export const DEFAULT_MODELS: Record<Provider, string[]> = {
  anthropic: ['claude-sonnet-5-5', 'claude-opus-5-5', 'claude-haiku-5-5'],
  openai: ['gpt-5', 'gpt-5-mini'],
  'openai-compatible': [],
};
export const providerLabel: Record<Provider, string> = { anthropic: 'Anthropic', openai: 'OpenAI', 'openai-compatible': 'OpenAI-compatible' };

export function toAnthropicMessages(turns: Turn[]) {
  const out: { role: 'user' | 'assistant'; content: unknown[] }[] = [];
  for (const t of turns) {
    if (t.role === 'user') out.push({ role: 'user', content: [{ type: 'text', text: t.text }] });
    else if (t.role === 'assistant') out.push({ role: 'assistant', content: [...(t.text ? [{ type: 'text', text: t.text }] : []), ...t.toolCalls.map((c) => ({ type: 'tool_use', id: c.id, name: c.name, input: c.input }))] });
    else out.push({ role: 'user', content: t.results.map((r) => ({ type: 'tool_result', tool_use_id: r.id, content: r.content, is_error: r.isError })) });
  }
  return out;
}
export function toOpenAIMessages(system: string, turns: Turn[]) {
  const out: Record<string, unknown>[] = [{ role: 'system', content: system }];
  for (const t of turns) {
    if (t.role === 'user') out.push({ role: 'user', content: t.text });
    else if (t.role === 'assistant') out.push({ role: 'assistant', content: t.text || null, ...(t.toolCalls.length ? { tool_calls: t.toolCalls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.input) } })) } : {}) });
    else for (const r of t.results) out.push({ role: 'tool', tool_call_id: r.id, content: r.content });
  }
  return out;
}

async function post(f: typeof fetch, url: string, headers: Record<string, string>, body: unknown, signal?: AbortSignal) {
  let res: Response;
  try { res = await f(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal }); }
  catch (e) { if ((e as Error).name === 'AbortError') throw e; throw new ProviderError('network', 'Could not reach the model provider (offline, blocked by CORS, or wrong base URL).'); }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    let msg = text.slice(0, 300);
    try { const j = JSON.parse(text) as { error?: { message?: string } | string }; msg = typeof j.error === 'string' ? j.error : j.error?.message ?? msg; } catch { /* keep text */ }
    if (res.status === 401 || res.status === 403) throw new ProviderError('auth', `The provider rejected the API key (${res.status}). ${msg}`, res.status);
    if (res.status === 429) throw new ProviderError('rate', `Rate limited by the provider. ${msg}`, 429);
    if (res.status >= 500) throw new ProviderError('server', `Provider error (${res.status}). ${msg}`, res.status);
    throw new ProviderError('bad_request', `${res.status}: ${msg}`, res.status);
  }
  return res.json() as Promise<Record<string, unknown>>;
}

export async function complete(a: CompleteArgs): Promise<Completion> {
  const f = a.fetchImpl ?? fetch;
  if (a.provider === 'anthropic') {
    const base = (a.baseUrl || 'https://api.anthropic.com').replace(/\/$/, '');
    const j = await post(f, `${base}/v1/messages`, { 'x-api-key': a.apiKey, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' }, {
      model: a.model, max_tokens: 4096, system: a.system, messages: toAnthropicMessages(a.turns),
      ...(a.tools.length ? { tools: a.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema })) } : {}),
    }, a.signal);
    const content = (j['content'] as { type: string; text?: string; id?: string; name?: string; input?: Record<string, unknown> }[]) ?? [];
    const usage = (j['usage'] as { input_tokens?: number; output_tokens?: number }) ?? {};
    return {
      text: content.filter((c) => c.type === 'text').map((c) => c.text ?? '').join('\n'),
      toolCalls: content.filter((c) => c.type === 'tool_use').map((c) => ({ id: c.id!, name: c.name!, input: c.input ?? {} })),
      usage: { input: usage.input_tokens ?? 0, output: usage.output_tokens ?? 0 }, stop: String(j['stop_reason'] ?? ''),
    };
  }
  const base = (a.baseUrl || 'https://api.openai.com/v1').replace(/\/$/, '');
  const j = await post(f, `${base}/chat/completions`, { authorization: `Bearer ${a.apiKey}` }, {
    model: a.model, messages: toOpenAIMessages(a.system, a.turns),
    ...(a.tools.length ? { tools: a.tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.inputSchema } })) } : {}),
  }, a.signal);
  const choice = (j['choices'] as { message: { content?: string | null; tool_calls?: { id: string; function: { name: string; arguments: string } }[] }; finish_reason: string }[])[0];
  const usage = (j['usage'] as { prompt_tokens?: number; completion_tokens?: number }) ?? {};
  const calls = (choice?.message.tool_calls ?? []).map((c) => { let input: Record<string, unknown> = {}; try { input = JSON.parse(c.function.arguments || '{}') as Record<string, unknown>; } catch { /* bad JSON from model → empty */ } return { id: c.id, name: c.function.name, input }; });
  return { text: choice?.message.content ?? '', toolCalls: calls, usage: { input: usage.prompt_tokens ?? 0, output: usage.completion_tokens ?? 0 }, stop: choice?.finish_reason ?? '' };
}
