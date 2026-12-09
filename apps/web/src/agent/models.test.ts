import { describe, expect, it } from 'vitest';
import { makeDriver } from './drivers';
import { chatModels, effortToSend, isNvidia } from './models';

describe('nvidia models', () => {
  it('drops models an agent cannot use and keeps preferred ones first', () => {
    const ids = ['z-ai/glm', 'nvidia/embed-qa-4', 'nvidia/nvclip', 'a/chat', 'nvidia/x-safety-guard', 'moonshotai/kimi'];
    expect(chatModels(ids, ['moonshotai/kimi', 'gone/model'])).toEqual(['moonshotai/kimi', 'a/chat', 'z-ai/glm']);
  });
  it('defaults documented models to their fastest effort and leaves others alone unless chosen', () => {
    const url = 'https://integrate.api.nvidia.com/v1';
    expect(effortToSend(url, 'z-ai/glm-5.3-flash')).toBe('low');
    expect(effortToSend(url, 'moonshotai/kimi-k3.1-pro', 'max')).toBe('max');
    expect(effortToSend(url, 'moonshotai/kimi-k3.1-pro', 'medium')).toBe('low');
    expect(effortToSend(url, 'google/gemma-3-4b-it')).toBeUndefined();
    expect(effortToSend('https://api.openai.com/v1', 'gpt-4o', 'high')).toBe('high');
  });
  it('only matches the NVIDIA host', () => {
    expect(isNvidia('https://integrate.api.nvidia.com/v1')).toBe(true);
    expect(isNvidia('https://integrate.api.nvidia.com.evil.test/v1')).toBe(false);
  });
});

describe('effort', () => {
  for (const kind of ['openai', 'anthropic'] as const) it(`${kind}: resends without effort when the model refuses it`, async () => {
    const bodies: Record<string, unknown>[] = [];
    const fake = (async (_: unknown, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return bodies.length === 1 ? Response.json({ error: 'unsupported' }, { status: 400 }) : new Response('data: [DONE]\n\n');
    }) as typeof fetch;
    for await (const _ of makeDriver({ kind, baseUrl: 'https://x.test', fetch: fake }).stream({ model: 'm', system: '', messages: [], tools: [], maxTokens: 10, effort: 'high' }, new AbortController().signal)) { /* drain */ }
    expect(bodies).toHaveLength(2);
    expect(JSON.stringify(bodies[0])).toContain('"high"');
    expect(JSON.stringify(bodies[1])).not.toContain('"high"');
  });
});
