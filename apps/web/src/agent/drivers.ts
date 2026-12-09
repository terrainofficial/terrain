import { parseSse } from './sse';
import { effortToSend } from './models';

export interface ToolCall { id: string; name: string; args: Record<string, unknown> }
export type Msg =
  | { role: 'user'; content: string }
  | { role: 'assistant'; content: string; toolCalls?: ToolCall[] }
  | { role: 'tool'; toolCallId: string; name: string; content: string; isError?: boolean };
export interface ToolSpec { name: string; description: string; schema: Record<string, unknown> }
export type StreamEvent =
  | { type: 'text'; delta: string }
  | { type: 'tool_call'; call: ToolCall }
  | { type: 'usage'; input: number; output: number };
export interface StreamRequest { model: string; system: string; messages: Msg[]; tools: ToolSpec[]; maxTokens: number; effort?: string }
export interface LlmDriver { stream(req: StreamRequest, signal: AbortSignal): AsyncGenerator<StreamEvent> }
export interface ProviderCfg { kind: 'anthropic' | 'openai'; baseUrl: string; apiKey?: string; fetch?: typeof fetch }

export class LlmError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

/** Models differ in whether they take an effort setting, so a refusal is retried without it. */
async function postWithEffort(f: typeof fetch, url: string, init: RequestInit, body: object, effort: object | null): Promise<Response> {
  const res = await f(url, { ...init, body: JSON.stringify({ ...body, ...effort }) });
  if (!effort || (res.status !== 400 && res.status !== 422)) return res;
  return f(url, { ...init, body: JSON.stringify(body) });
}

async function fail(res: Response): Promise<never> {
  let msg = `HTTP ${res.status}`;
  try {
    const j = (await res.json()) as { error?: { message?: string } | string };
    msg = typeof j.error === 'string' ? j.error : j.error?.message ?? msg;
  } catch { /* not json */ }
  throw new LlmError(res.status, msg);
}
const parseArgs = (s: string): Record<string, unknown> => {
  if (!s.trim()) return {};
  try { const v = JSON.parse(s); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; }
};

// ------------------------------------------------------------------ Anthropic
export function anthropicDriver(cfg: ProviderCfg): LlmDriver {
  const f = cfg.fetch ?? fetch.bind(globalThis);
  return {
    async *stream(req, signal) {
      const messages: { role: 'user' | 'assistant'; content: unknown[] }[] = [];
      const push = (role: 'user' | 'assistant', block: unknown) => {
        const last = messages[messages.length - 1];
        if (last && last.role === role) last.content.push(block); else messages.push({ role, content: [block] });
      };
      for (const m of req.messages) {
        if (m.role === 'user') push('user', { type: 'text', text: m.content });
        else if (m.role === 'assistant') {
          if (m.content) push('assistant', { type: 'text', text: m.content });
          for (const c of m.toolCalls ?? []) push('assistant', { type: 'tool_use', id: c.id, name: c.name, input: c.args });
        } else push('user', { type: 'tool_result', tool_use_id: m.toolCallId, content: m.content, is_error: m.isError ?? false });
      }
      const res = await postWithEffort(f, `${cfg.baseUrl.replace(/\/$/, '')}/v1/messages`, {
        method: 'POST', signal,
        headers: { 'content-type': 'application/json', 'x-api-key': cfg.apiKey ?? '', 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
      }, {
        model: req.model, max_tokens: req.maxTokens, stream: true, system: req.system || undefined, messages,
        tools: req.tools.length ? req.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.schema })) : undefined,
      }, req.effort ? { output_config: { effort: req.effort } } : null);
      if (!res.ok || !res.body) await fail(res);
      const blocks = new Map<number, { id: string; name: string; json: string }>();
      let input = 0, output = 0;
      for await (const { data } of parseSse(res.body!, signal)) {
        let j: any; try { j = JSON.parse(data); } catch { continue; }
        switch (j.type) {
          case 'message_start': input = j.message?.usage?.input_tokens ?? 0; output = j.message?.usage?.output_tokens ?? 0; break;
          case 'content_block_start':
            if (j.content_block?.type === 'tool_use') blocks.set(j.index, { id: j.content_block.id, name: j.content_block.name, json: '' });
            break;
          case 'content_block_delta':
            if (j.delta?.type === 'text_delta') yield { type: 'text', delta: j.delta.text };
            else if (j.delta?.type === 'input_json_delta') { const b = blocks.get(j.index); if (b) b.json += j.delta.partial_json; }
            break;
          case 'content_block_stop': {
            const b = blocks.get(j.index);
            if (b) { blocks.delete(j.index); yield { type: 'tool_call', call: { id: b.id, name: b.name, args: parseArgs(b.json) } }; }
            break;
          }
          case 'message_delta': output = j.usage?.output_tokens ?? output; break;
          case 'error': throw new LlmError(500, j.error?.message ?? 'stream error');
        }
      }
      yield { type: 'usage', input, output };
    },
  };
}

// ------------------------------------------------------------------ OpenAI-compatible (also Ollama, vLLM, LM Studio…)
export function openaiDriver(cfg: ProviderCfg): LlmDriver {
  const f = cfg.fetch ?? fetch.bind(globalThis);
  return {
    async *stream(req, signal) {
      const messages: unknown[] = [];
      if (req.system) messages.push({ role: 'system', content: req.system });
      for (const m of req.messages) {
        if (m.role === 'user') messages.push({ role: 'user', content: m.content });
        else if (m.role === 'assistant') messages.push({
          role: 'assistant', content: m.content || null,
          tool_calls: m.toolCalls?.length ? m.toolCalls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } })) : undefined,
        });
        else messages.push({ role: 'tool', tool_call_id: m.toolCallId, content: m.content });
      }
      const headers: Record<string, string> = { 'content-type': 'application/json' };
      if (cfg.apiKey) headers.authorization = `Bearer ${cfg.apiKey}`;
      const effort = effortToSend(cfg.baseUrl, req.model, req.effort);
      const res = await postWithEffort(f, `${cfg.baseUrl.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST', signal, headers,
      }, {
        model: req.model, messages, stream: true, stream_options: { include_usage: true }, max_tokens: req.maxTokens,
        tools: req.tools.length ? req.tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.schema } })) : undefined,
      }, effort ? { reasoning_effort: effort } : null);
      if (!res.ok || !res.body) await fail(res);
      const calls = new Map<number, { id: string; name: string; json: string }>();
      let input = 0, output = 0;
      for await (const { data } of parseSse(res.body!, signal)) {
        if (data === '[DONE]') break;
        let j: any; try { j = JSON.parse(data); } catch { continue; }
        if (j.usage) { input = j.usage.prompt_tokens ?? input; output = j.usage.completion_tokens ?? output; }
        const d = j.choices?.[0]?.delta;
        if (d?.content) yield { type: 'text', delta: d.content };
        for (const tc of d?.tool_calls ?? []) {
          const c = calls.get(tc.index ?? 0) ?? { id: '', name: '', json: '' };
          if (tc.id) c.id = tc.id;
          if (tc.function?.name) c.name += tc.function.name;
          if (tc.function?.arguments) c.json += tc.function.arguments;
          calls.set(tc.index ?? 0, c);
        }
      }
      for (const [i, c] of [...calls.entries()].sort((a, b) => a[0] - b[0])) {
        yield { type: 'tool_call', call: { id: c.id || `call_${i}_${Date.now()}`, name: c.name, args: parseArgs(c.json) } };
      }
      yield { type: 'usage', input, output };
    },
  };
}

export const makeDriver = (cfg: ProviderCfg): LlmDriver => (cfg.kind === 'anthropic' ? anthropicDriver(cfg) : openaiDriver(cfg));
