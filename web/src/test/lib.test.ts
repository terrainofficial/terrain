import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { Store } from '../lib/store';
import { SecretStore } from '../lib/secrets';
import { deriveKey, encryptJson, decryptJson, newSalt } from '../lib/e2ee';
import { toAnthropicMessages, toOpenAIMessages, complete, ProviderError } from '../lib/providers';
import { deriveContext } from '../lib/context';

describe('store', () => {
  it('persists across instances and marks synced records dirty', async () => {
    const idb = new IDBFactory(); const a = new Store({ persist: true, dbName: 'x', idb }); await a.ready;
    const w = a.create('workspaces', { name: 'one', description: '', repos: [], env: {} });
    a.create('activity', { workspaceId: w.id, type: 'system', message: 'm' });
    await a.flush();
    expect(a.getMeta('workspaces', w.id)?.dirty).toBe(true);
    expect(a.getMeta('activity', 'nope')).toBeUndefined();
    const b = new Store({ persist: true, dbName: 'x', idb }); await b.ready;
    expect(b.get('workspaces', w.id)?.name).toBe('one'); expect(b.all('activity')).toHaveLength(1);
    expect(b.getMeta('workspaces', w.id)?.dirty).toBe(true);
  });
  it('clearAll wipes everything', async () => {
    const idb = new IDBFactory(); const a = new Store({ persist: true, dbName: 'y', idb }); await a.ready;
    a.create('workspaces', { name: 'one', description: '', repos: [], env: {} }); await a.flush(); await a.clearAll();
    const b = new Store({ persist: true, dbName: 'y', idb }); await b.ready; expect(b.all('workspaces')).toHaveLength(0);
  });
});
describe('secrets', () => {
  it('round-trips and never stores plaintext', async () => {
    const idb = new IDBFactory(); const s = new SecretStore('sec', idb);
    await s.set('provider:anthropic', 'sk-secret-123'); expect(await s.get('provider:anthropic')).toBe('sk-secret-123');
    const raw = await new Promise<unknown>((res) => { const r = idb.open('sec'); r.onsuccess = () => { const tx = r.result.transaction('secrets'); const g = tx.objectStore('secrets').get('provider:anthropic'); g.onsuccess = () => res(g.result); }; });
    expect(JSON.stringify(raw)).not.toContain('sk-secret-123');
    await s.del('provider:anthropic'); expect(await s.get('provider:anthropic')).toBeNull();
  });
});
describe('e2ee', () => {
  it('decrypts with the right passphrase+aad only', async () => {
    const salt = newSalt(); const k = await deriveKey('correct horse battery', salt, 1000);
    const blob = await encryptJson(k, salt, 'context/1', { text: 'secret' }, 1000);
    expect(JSON.stringify(blob)).not.toContain('secret');
    expect(await decryptJson(k, 'context/1', blob)).toEqual({ text: 'secret' });
    expect(await decryptJson(k, 'context/2', blob)).toBeNull();
    expect(await decryptJson(await deriveKey('wrong passphrase!!', salt, 1000), 'context/1', blob)).toBeNull();
  });
});
describe('providers', () => {
  const turns = [{ role: 'user' as const, text: 'hi' }, { role: 'assistant' as const, text: '', toolCalls: [{ id: 'c1', name: 'fs_read', input: { path: 'a' } }] }, { role: 'tool' as const, results: [{ id: 'c1', name: 'fs_read', content: 'x', isError: false }] }];
  it('maps tool turns for both APIs', () => {
    expect(toAnthropicMessages(turns)[2]).toMatchObject({ role: 'user', content: [{ type: 'tool_result', tool_use_id: 'c1' }] });
    const o = toOpenAIMessages('sys', turns); expect(o[2]).toMatchObject({ role: 'assistant', tool_calls: [{ id: 'c1' }] }); expect(o[3]).toMatchObject({ role: 'tool', tool_call_id: 'c1' });
  });
  it('parses anthropic responses and classifies errors', async () => {
    const ok = await complete({ provider: 'anthropic', model: 'm', apiKey: 'k', system: '', turns: [{ role: 'user', text: 'x' }], tools: [], fetchImpl: (async () => new Response(JSON.stringify({ content: [{ type: 'text', text: 'hey' }, { type: 'tool_use', id: 'a', name: 'n', input: { q: 1 } }], usage: { input_tokens: 3, output_tokens: 4 }, stop_reason: 'tool_use' }))) as typeof fetch });
    expect(ok.text).toBe('hey'); expect(ok.toolCalls[0]).toEqual({ id: 'a', name: 'n', input: { q: 1 } }); expect(ok.usage).toEqual({ input: 3, output: 4 });
    await expect(complete({ provider: 'openai', model: 'm', apiKey: 'k', system: '', turns: [], tools: [], fetchImpl: (async () => new Response('{"error":{"message":"bad key"}}', { status: 401 })) as typeof fetch })).rejects.toMatchObject({ kind: 'auth' });
    await expect(complete({ provider: 'openai', model: 'm', apiKey: 'k', system: '', turns: [], tools: [], fetchImpl: (async () => { throw new TypeError('fail'); }) as typeof fetch })).rejects.toBeInstanceOf(ProviderError);
  });
});
describe('context derivation', () => {
  it('only suggests with evidence and thresholds', () => {
    const s = new Store({ persist: false });
    const ws = s.create('workspaces', { name: 'w', description: '', repos: [], env: {} });
    for (let i = 0; i < 3; i++) s.create('tasks', { workspaceId: ws.id, agentId: 'a', title: 't', description: '', status: 'Completed', toolsUsed: ['github_list_prs'], files: [] });
    const d = deriveContext(s); expect(d).toHaveLength(1); expect(d[0]!.evidence).toMatch(/3 of your tasks/);
  });
});
