import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { defaultPolicy } from '@terrain/shared';
import type { Agent, AgentEvent, Approval, Task } from '@terrain/shared';
import { Store, type Doc } from '../data/store';
import { newWorkspace } from '../session';
import { AgentRuntime, decideApproval, eventsToMessages } from './runtime';
import type { LlmDriver, StreamEvent, StreamRequest } from './drivers';
import type { Tool } from './tools';

let n = 0;
async function setup(script: (req: StreamRequest, turn: number) => StreamEvent[], tools: Tool[], policy = defaultPolicy()) {
  const store = await Store.open(`t${Date.now()}${n++}`);
  const ws = store.put('workspaces', newWorkspace('W'));
  const agent = store.put('agents', { id: 'agent_1', createdAt: 1, updatedAt: 1, ws: ws.id, name: 'A', icon: '', providerId: 'p', model: 'm', status: 'offline', systemPrompt: '', mcpServerIds: [], nativeServers: [], policy, usePersonalContext: false, tokens: { input: 0, output: 0 } } as Agent & Doc);
  const reqs: StreamRequest[] = []; let turn = 0;
  const driver: LlmDriver = { async *stream(req) { reqs.push(structuredClone(req)); for (const e of script(req, turn++)) yield e; } };
  const rt = new AgentRuntime({ store, driverFor: async () => driver, buildTools: async () => ({ tools, errors: [] }) });
  return { store, agent, rt, reqs };
}
const tool = (over: Partial<Tool> = {}): Tool => ({ name: 'github__create_issue', qualified: 'github.create_issue', server: 'github', category: 'github.write', description: 'd', schema: {}, summary: (a) => `create ${a.title}`, run: async (a) => `made ${a.title}`, scope: () => 'o/r', ...over });
const call = (name = 'github__create_issue', args: Record<string, unknown> = { title: 'T' }): StreamEvent => ({ type: 'tool_call', call: { id: `c${Math.random()}`, name, args } });
const evs = (s: Store) => (s.list<AgentEvent & Doc>('events')).sort((a, b) => a.ts - b.ts);
const waitFor = async (f: () => boolean) => { for (let i = 0; i < 200 && !f(); i++) await new Promise((r) => setTimeout(r, 5)); if (!f()) throw new Error('timeout'); };

describe('AgentRuntime', () => {
  it('streams text, persists the turn and tracks tokens', async () => {
    const { store, rt } = await setup(() => [{ type: 'text', delta: 'Hel' }, { type: 'text', delta: 'lo' }, { type: 'usage', input: 7, output: 2 }], []);
    await rt.run('agent_1', 'hi');
    expect(evs(store).map((e) => [e.kind, e.text])).toEqual([['user', 'hi'], ['assistant', 'Hello']]);
    const a = store.get<Agent & Doc>('agents', 'agent_1')!;
    expect(a.status).toBe('completed'); expect(a.tokens).toEqual({ input: 7, output: 2 });
  });

  it('read-only tools run without asking; the result goes back to the model', async () => {
    const t = tool({ name: 'github__get_repo', qualified: 'github.get_repo', category: 'github.read', run: async () => 'repo-info' });
    const { store, rt, reqs } = await setup((_r, turn) => (turn === 0 ? [call('github__get_repo', {})] : [{ type: 'text', delta: 'done' }]), [t]);
    await rt.run('agent_1', 'look');
    expect(store.list('approvals')).toHaveLength(0);
    expect(reqs[1]!.messages.at(-1)).toMatchObject({ role: 'tool', content: 'repo-info' });
    expect(reqs[1]!.messages.at(-2)).toMatchObject({ role: 'assistant' });
  });

  it('a write asks first; ALLOW ONCE runs it and a second call asks again', async () => {
    let ran = 0;
    const { store, rt } = await setup((_r, turn) => (turn < 2 ? [call()] : [{ type: 'text', delta: 'ok' }]), [tool({ run: async () => { ran++; return 'made'; } })]);
    const p = rt.run('agent_1', 'go');
    await waitFor(() => store.list<Approval & Doc>('approvals').some((a) => a.state === 'pending'));
    expect(store.get<Agent & Doc>('agents', 'agent_1')!.status).toBe('waiting');
    expect(ran).toBe(0);
    decideApproval(store, store.list<Approval & Doc>('approvals')[0]!.id, 'allowed_once');
    await waitFor(() => store.list('approvals').length === 2);
    decideApproval(store, store.list<Approval & Doc>('approvals').find((a) => a.state === 'pending')!.id, 'denied');
    await p;
    expect(ran).toBe(1);
    expect(evs(store).filter((e) => e.kind === 'tool_result').map((e) => e.ok)).toEqual([true, false]);
  });

  it('ALWAYS ALLOW stores a scoped rule so the next call does not ask', async () => {
    let ran = 0;
    const { store, rt } = await setup((_r, turn) => (turn < 2 ? [call()] : [{ type: 'text', delta: 'ok' }]), [tool({ run: async () => { ran++; return 'made'; } })]);
    const p = rt.run('agent_1', 'go');
    await waitFor(() => store.list<Approval & Doc>('approvals').some((a) => a.state === 'pending'));
    decideApproval(store, store.list<Approval & Doc>('approvals')[0]!.id, 'always');
    await p;
    expect(ran).toBe(2); expect(store.list('approvals')).toHaveLength(1);
    expect(store.get<Agent & Doc>('agents', 'agent_1')!.policy.rules[0]).toMatchObject({ tool: 'github.create_issue', scope: 'o/r', effect: 'allow' });
  });

  it('policy deny never runs the tool and never asks', async () => {
    const policy = defaultPolicy(); policy.rules.push({ id: 'r', tool: 'github.*', effect: 'deny', createdAt: 1 });
    let ran = 0;
    const { store, rt } = await setup((_r, turn) => (turn === 0 ? [call()] : [{ type: 'text', delta: 'sorry' }]), [tool({ run: async () => { ran++; return ''; } })], policy);
    await rt.run('agent_1', 'go');
    expect(ran).toBe(0); expect(store.list('approvals')).toHaveLength(0);
    expect(evs(store).find((e) => e.kind === 'tool_result')!.text).toMatch(/Denied by policy/);
  });

  it('Stop while waiting for approval expires it and pauses the agent', async () => {
    const { store, rt } = await setup(() => [call()], [tool()]);
    const p = rt.run('agent_1', 'go');
    await waitFor(() => store.list<Approval & Doc>('approvals').length === 1);
    rt.stop('agent_1'); await p;
    expect(store.list<Approval & Doc>('approvals')[0]!.state).toBe('expired');
    expect(store.get<Agent & Doc>('agents', 'agent_1')!.status).toBe('paused');
    expect(rt.isRunning('agent_1')).toBe(false);
  });

  it('provider failures become a readable error and a failed status', async () => {
    const store = await Store.open(`t${Date.now()}${n++}`);
    const ws = store.put('workspaces', newWorkspace('W'));
    store.put('agents', { id: 'agent_1', createdAt: 1, updatedAt: 1, ws: ws.id, name: 'A', icon: '', providerId: 'p', model: 'm', status: 'offline', systemPrompt: '', mcpServerIds: [], nativeServers: [], policy: defaultPolicy(), usePersonalContext: false, tokens: { input: 0, output: 0 } } as Agent & Doc);
    const rt = new AgentRuntime({ store, buildTools: async () => ({ tools: [], errors: [] }), driverFor: async () => ({ async *stream() { throw Object.assign(new Error('x'), { status: 401 }); } }) });
    await rt.run('agent_1', 'hi');
    expect(store.get<Agent & Doc>('agents', 'agent_1')!.status).toBe('failed');
    expect(evs(store).at(-1)!.text).toMatch(/rejected the API key/);
  });

  it('runs a task and records trace and result', async () => {
    const { store, rt, agent } = await setup((_r, turn) => (turn === 0 ? [call('github__get_repo', {})] : [{ type: 'text', delta: 'summary' }]), [tool({ name: 'github__get_repo', qualified: 'github.get_repo', category: 'github.read', run: async () => 'x' })]);
    const task = store.put('tasks', { id: 'task_1', createdAt: 1, updatedAt: 1, ws: agent.ws, title: 'T', description: 'do it', agentId: agent.id, state: 'queued', trace: { tools: [], files: [] } } as Task & Doc);
    await rt.run(agent.id, task.description, { taskId: task.id });
    const t = store.get<Task & Doc>('tasks', 'task_1')!;
    expect(t.state).toBe('completed'); expect(t.trace.tools).toEqual([{ name: 'github__get_repo', server: 'github', count: 1 }]); expect(t.trace.result).toBe('summary');
  });
});

describe('task queue', () => {
  it('runs queued tasks one at a time per agent, and a cancelled queued task never runs', async () => {
    const order: string[] = [];
    let release!: () => void; const gate = new Promise<void>((r) => (release = r));
    const { store, rt, agent } = await setup((req, turn) => { order.push(`${req.messages[0]!.role === 'user' ? (req.messages[0] as { content: string }).content : '?'}:${turn}`); return [{ type: 'text', delta: 'k' }]; }, []);
    const mk = (id: string) => store.put('tasks', { id, createdAt: 1, updatedAt: 1, ws: agent.ws, title: id, description: id, agentId: agent.id, state: 'queued', trace: { tools: [], files: [] } } as Task & Doc);
    ['t_a1', 't_b2', 't_c3'].forEach(mk);
    const first = rt.enqueue(agent.id, 'A', 't_a1');
    const second = rt.enqueue(agent.id, 'B', 't_b2');
    const third = rt.enqueue(agent.id, 'C', 't_c3');
    expect(rt.cancelQueued('t_b2')).toBe(true);
    release(); void gate;
    await Promise.all([first, second, third]);
    const states = ['t_a1', 't_b2', 't_c3'].map((id) => store.get<Task & Doc>('tasks', id)!.state);
    expect(states).toEqual(['completed', 'blocked', 'completed']);
    expect(store.get<Task & Doc>('tasks', 't_b2')!.stateDetail).toMatch(/Cancelled/);
  });
  it('shows a task as waiting while an approval is pending', async () => {
    const { store, rt, agent } = await setup(() => [call()], [tool()]);
    store.put('tasks', { id: 't_w1', createdAt: 1, updatedAt: 1, ws: agent.ws, title: 'x', description: 'x', agentId: agent.id, state: 'queued', trace: { tools: [], files: [] } } as Task & Doc);
    const p = rt.enqueue(agent.id, 'x', 't_w1');
    await waitFor(() => store.get<Task & Doc>('tasks', 't_w1')?.state === 'waiting');
    rt.stop(agent.id); await p;
    expect(store.get<Task & Doc>('tasks', 't_w1')!.state).toBe('blocked');
  });
});

describe('eventsToMessages', () => {
  const e = (ts: number, kind: AgentEvent['kind'], p: Partial<AgentEvent> = {}) => ({ id: `e${ts}`, createdAt: ts, updatedAt: ts, ws: 'w', ts, kind, ...p }) as AgentEvent;
  it('pairs calls with results, drops dangling calls', () => {
    const m = eventsToMessages([e(1, 'user', { text: 'q' }), e(2, 'assistant', { text: 'a' }), e(3, 'tool_call', { callId: 'x', tool: 't', args: {} }), e(4, 'tool_result', { callId: 'x', tool: 't', text: 'r' }), e(5, 'tool_call', { callId: 'y', tool: 't', args: {} })]);
    expect(m.map((x) => x.role)).toEqual(['user', 'assistant', 'tool']);
    expect((m[1] as { toolCalls: unknown[] }).toolCalls).toHaveLength(1);
  });
});
