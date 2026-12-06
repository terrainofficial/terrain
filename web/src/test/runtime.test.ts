import 'fake-indexeddb/auto';
import { describe, expect, it, beforeEach } from 'vitest';
import { defaultPolicy } from '@terrain/shared';
import { Store } from '../lib/store';
import { SecretStore, secretNames } from '../lib/secrets';
import { McpManager } from '../lib/mcp';
import { AgentRuntime } from '../lib/runtime';
import type { Completion } from '../lib/providers';
import { FsAccess } from '../lib/fsAccess';

const wait = async (fn: () => boolean, ms = 3000) => { const t = Date.now(); while (!fn()) { if (Date.now() - t > ms) throw new Error('timeout'); await new Promise((r) => setTimeout(r, 5)); } };

function setup(script: Completion[]) {
  const store = new Store({ persist: false });
  const secrets = new SecretStore(`s-${Math.random()}`);
  const mcp = new McpManager(secrets);
  const written: Record<string, string> = {};
  const fs = { list: async () => [], read: async () => ({ text: 'hello', truncated: false, size: 5 }), write: async (_w: string, p: string, c: string) => { written[p] = c; return { bytes: c.length }; }, name: async () => 'x', forget: async () => {}, pick: async () => 'x' } as unknown as FsAccess;
  const calls: unknown[] = [];
  const runtime = new AgentRuntime({ store, mcp, secrets, fs, online: () => true, complete: async (a) => { calls.push(a.turns.length); const n = script.shift(); if (!n) throw new Error('script exhausted'); return n; } });
  const ws = store.create('workspaces', { name: 'w', description: '', repos: [], env: {} });
  const agent = store.create('agents', { workspaceId: ws.id, name: 'a', icon: 'agents', provider: 'anthropic', model: 'm', instructions: '', mcpServerIds: [], tools: ['fs_write', 'fs_read'], permissions: defaultPolicy(), status: 'Offline', tokens: { input: 0, output: 0 } });
  return { store, secrets, runtime, agent, written };
}
const done = (text: string): Completion => ({ text, toolCalls: [], usage: { input: 10, output: 5 }, stop: 'end_turn' });
const tool = (name: string, input: Record<string, unknown>): Completion => ({ text: '', toolCalls: [{ id: 't1', name, input }], usage: { input: 10, output: 5 }, stop: 'tool_use' });

describe('agent runtime', () => {
  beforeEach(() => { /* fresh each */ });
  it('fails honestly without an API key', async () => {
    const { store, runtime, agent } = setup([done('x')]);
    const t = runtime.startTask(agent.id, 'hi');
    await wait(() => store.get('tasks', t.id)?.status === 'Failed');
    expect(store.get('tasks', t.id)?.error).toMatch(/No API key/);
    expect(store.get('agents', agent.id)?.status).toBe('Failed');
  });
  it('completes a simple task and records tokens', async () => {
    const { store, secrets, runtime, agent } = setup([done('all good')]);
    await secrets.set(secretNames.provider('anthropic'), 'k');
    const t = runtime.startTask(agent.id, 'hi');
    await wait(() => store.get('tasks', t.id)?.status === 'Completed');
    expect(store.get('tasks', t.id)?.result).toBe('all good');
    expect(store.get('agents', agent.id)?.tokens).toEqual({ input: 10, output: 5 });
  });
  it('waits for approval; ALLOW ONCE runs the tool', async () => {
    const { store, secrets, runtime, agent, written } = setup([tool('fs_write', { path: 'a.txt', content: 'X' }), done('written')]);
    await secrets.set(secretNames.provider('anthropic'), 'k');
    const t = runtime.startTask(agent.id, 'write');
    await wait(() => store.all('approvals').some((a) => a.status === 'pending'));
    expect(store.get('agents', agent.id)?.status).toBe('Waiting');
    expect(store.get('tasks', t.id)?.status).toBe('Waiting');
    expect(written['a.txt']).toBeUndefined();
    runtime.resolveApproval(store.all('approvals')[0]!.id, 'allowed_once');
    await wait(() => store.get('tasks', t.id)?.status === 'Completed');
    expect(written['a.txt']).toBe('X');
    expect(store.get('tasks', t.id)?.files).toEqual([{ path: 'a.txt', op: 'write' }]);
    expect(store.get('agents', agent.id)!.permissions.rules).toHaveLength(0);
  });
  it('DENY does not run the tool and tells the model', async () => {
    const { store, secrets, runtime, agent, written } = setup([tool('fs_write', { path: 'a.txt', content: 'X' }), done('could not')]);
    await secrets.set(secretNames.provider('anthropic'), 'k');
    const t = runtime.startTask(agent.id, 'write');
    await wait(() => store.all('approvals').some((a) => a.status === 'pending'));
    runtime.resolveApproval(store.all('approvals')[0]!.id, 'denied');
    await wait(() => store.get('tasks', t.id)?.status === 'Completed');
    expect(written['a.txt']).toBeUndefined();
    expect(store.all('messages').find((m) => m.kind === 'tool_result')?.isError).toBe(true);
  });
  it('ALWAYS ALLOW stores a rule so the next call does not ask', async () => {
    const { store, secrets, runtime, agent, written } = setup([tool('fs_write', { path: 'a.txt', content: '1' }), tool('fs_write', { path: 'a.txt', content: '2' }), done('ok')]);
    await secrets.set(secretNames.provider('anthropic'), 'k');
    const t = runtime.startTask(agent.id, 'write');
    await wait(() => store.all('approvals').some((a) => a.status === 'pending'));
    runtime.resolveApproval(store.all('approvals')[0]!.id, 'always_allowed');
    await wait(() => store.get('tasks', t.id)?.status === 'Completed');
    expect(written['a.txt']).toBe('2');
    expect(store.all('approvals')).toHaveLength(1);
    expect(store.get('agents', agent.id)!.permissions.rules[0]).toMatchObject({ capability: 'fs.write', resource: 'a.txt', decision: 'allow' });
  });
  it('terminal.exec-style denied capability never asks', async () => {
    const { store, secrets, runtime, agent } = setup([tool('fs_read', { path: 'x' }), done('ok')]);
    store.patch('agents', agent.id, { permissions: { ...defaultPolicy(), defaults: { ...defaultPolicy().defaults, 'fs.read': 'deny' } } });
    await secrets.set(secretNames.provider('anthropic'), 'k');
    const t = runtime.startTask(agent.id, 'read');
    await wait(() => store.get('tasks', t.id)?.status === 'Completed');
    expect(store.all('approvals')).toHaveLength(0);
    expect(store.all('messages').find((m) => m.kind === 'tool_result')?.isError).toBe(true);
  });
  it('recoverAfterReload cancels pending approvals and blocks running tasks', () => {
    const { store, runtime, agent } = setup([]);
    const t = store.create('tasks', { workspaceId: agent.workspaceId, agentId: agent.id, title: 't', description: '', status: 'Waiting', toolsUsed: [], files: [] });
    const ap = store.create('approvals', { agentId: agent.id, workspaceId: agent.workspaceId, capability: 'fs.write', resource: 'x', summary: 's', status: 'pending' });
    store.patch('agents', agent.id, { status: 'Waiting' });
    runtime.recoverAfterReload();
    expect(store.get('approvals', ap.id)?.status).toBe('cancelled');
    expect(store.get('tasks', t.id)?.status).toBe('Blocked');
    expect(store.get('agents', agent.id)?.status).toBe('Paused');
  });
});

describe('FsAccess.segments', () => {
  it('rejects traversal and absolute paths', () => {
    expect(() => FsAccess.segments('../x')).toThrow();
    expect(() => FsAccess.segments('/etc/passwd')).toThrow();
    expect(() => FsAccess.segments('C:\\x')).toThrow();
    expect(() => FsAccess.segments('a/../../b')).toThrow();
    expect(FsAccess.segments('a/./b.txt')).toEqual(['a', 'b.txt']);
  });
});
