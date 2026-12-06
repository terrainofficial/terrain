/**
 * Agent runtime — runs in the browser. One loop per running task:
 *   model turn → tool calls → policy check → (approval) → execute → result → next turn.
 * All state transitions are written to the Store so the UI never shows anything the runtime does not know.
 */
import type { Agent, Approval, Capability, Message, Task, McpServerConfig, ActivityEvent } from '@terrain/shared';
import { evaluate, nowIso, repoKey } from '@terrain/shared';
import type { Store } from './store';
import type { McpManager } from './mcp';
import type { SecretStore } from './secrets';
import { secretNames } from './secrets';
import type { FsAccess } from './fsAccess';
import { complete as defaultComplete, ProviderError, type CompleteArgs, type Completion, type Turn, type ToolSpec } from './providers';
import { BUILTIN_TOOLS, toolById, toolSpec } from './tools';
import { isOnline } from './net';
import { newId } from './ids';

export interface RuntimeDeps { store: Store; mcp: McpManager; secrets: SecretStore; fs: FsAccess; complete?: (a: CompleteArgs) => Promise<Completion>; online?: () => boolean }
interface Run { taskId: string; abort: AbortController; paused: boolean; resume?: () => void }
const MAX_STEPS = 25;
const mcpToolName = (serverId: string, tool: string) => `mcp__${serverId.slice(0, 8)}__${tool}`.slice(0, 64);

export class AgentRuntime {
  private runs = new Map<string, Run>(); // by agentId
  private waiters = new Map<string, (d: Approval['status']) => void>();
  constructor(private d: RuntimeDeps) {}
  private get online() { return (this.d.online ?? isOnline)(); }

  /** Called once at startup: nothing survives a reload, so reflect that honestly. */
  recoverAfterReload() {
    const { store } = this.d;
    for (const a of store.all('approvals')) if (a.status === 'pending') store.put('approvals', { ...a, status: 'cancelled', resolvedAt: nowIso() }, { sync: false });
    for (const t of store.all('tasks')) if (t.status === 'Running' || t.status === 'Waiting') {
      store.put('tasks', { ...t, status: 'Blocked', error: 'Interrupted: the page was closed or reloaded while this task was running. Press Retry to run it again.' });
    }
    for (const ag of store.all('agents')) if (ag.status !== 'Completed' && ag.status !== 'Failed' && ag.status !== 'Offline') store.put('agents', { ...ag, status: 'Paused', statusDetail: 'Interrupted by reload', currentTaskId: undefined }, { sync: false });
  }

  isRunning(agentId: string) { return this.runs.has(agentId); }
  private setAgent(id: string, p: Partial<Agent>) { this.d.store.patch('agents', id, p, { sync: false }); }
  private activity(workspaceId: string, type: ActivityEvent["type"], message: string, extra: { agentId?: string; taskId?: string; data?: Record<string, unknown> } = {}) {
    this.d.store.create('activity', { workspaceId, type, message, ...extra });
  }
  private msg(m: Omit<Message, 'id' | 'createdAt' | 'updatedAt'>) { return this.d.store.create('messages', m); }

  /** Send a user message to an agent as a new task. */
  startTask(agentId: string, title: string, description = title): Task {
    const { store } = this.d;
    const agent = store.get('agents', agentId); if (!agent) throw new Error('Agent not found');
    const task = store.create('tasks', { workspaceId: agent.workspaceId, agentId, title, description, status: 'Queued', repo: agent.repo, toolsUsed: [], files: [] });
    this.activity(agent.workspaceId, 'task.created', `Task created: ${title}`, { agentId, taskId: task.id });
    void this.run(task.id);
    return task;
  }
  retry(taskId: string) { const t = this.d.store.get('tasks', taskId); if (t) { this.d.store.patch('tasks', taskId, { status: 'Queued', error: undefined, result: undefined, finishedAt: undefined }); void this.run(taskId); } }

  pause(agentId: string) { const r = this.runs.get(agentId); if (r) { r.paused = true; this.setAgent(agentId, { status: 'Paused', statusDetail: 'Pausing after the current step' }); } }
  resume(agentId: string) { const r = this.runs.get(agentId); if (r) { r.paused = false; r.resume?.(); this.setAgent(agentId, { status: 'Running', statusDetail: undefined }); } }
  stop(agentId: string) { const r = this.runs.get(agentId); if (r) { r.abort.abort(); r.resume?.(); } }

  resolveApproval(id: string, decision: 'allowed_once' | 'always_allowed' | 'denied') {
    const { store } = this.d;
    const ap = store.get('approvals', id); if (!ap || ap.status !== 'pending') return;
    store.put('approvals', { ...ap, status: decision, resolvedAt: nowIso() }, { sync: false });
    if (decision === 'always_allowed') {
      const ag = store.get('agents', ap.agentId);
      if (ag) store.put('agents', { ...ag, permissions: { ...ag.permissions, rules: [...ag.permissions.rules, { id: newId(), capability: ap.capability, resource: ap.resource, decision: 'allow', createdAt: nowIso() }] } });
    }
    this.activity(ap.workspaceId, 'approval.resolved', `${decision.replace('_', ' ')}: ${ap.summary}`, { agentId: ap.agentId, taskId: ap.taskId });
    this.waiters.get(id)?.(decision); this.waiters.delete(id);
  }

  private async approve(agent: Agent, task: Task, capability: Capability, resource: string, summary: string, detail: string | undefined, signal: AbortSignal): Promise<boolean> {
    const ev = evaluate(agent.permissions, { capability, resource });
    if (ev.decision === 'allow') return true;
    if (ev.decision === 'deny') return false;
    const { store } = this.d;
    const ap = store.create('approvals', { agentId: agent.id, taskId: task.id, workspaceId: agent.workspaceId, capability, resource, summary, detail, status: 'pending' });
    this.msg({ agentId: agent.id, taskId: task.id, role: 'system', kind: 'approval', content: summary, approvalId: ap.id });
    this.activity(agent.workspaceId, 'approval.requested', `Approval requested: ${summary}`, { agentId: agent.id, taskId: task.id });
    this.setAgent(agent.id, { status: 'Waiting', statusDetail: `Waiting for approval: ${summary}` });
    store.patch('tasks', task.id, { status: 'Waiting' });
    const decision = await new Promise<Approval['status']>((res) => {
      this.waiters.set(ap.id, res);
      signal.addEventListener('abort', () => { const cur = store.get('approvals', ap.id); if (cur?.status === 'pending') store.put('approvals', { ...cur, status: 'cancelled', resolvedAt: nowIso() }, { sync: false }); this.waiters.delete(ap.id); res('cancelled'); }, { once: true });
    });
    store.patch('tasks', task.id, { status: 'Running' });
    this.setAgent(agent.id, { status: 'Running', statusDetail: undefined });
    return decision === 'allowed_once' || decision === 'always_allowed';
  }

  private collectTools(agent: Agent): { specs: ToolSpec[]; mcp: Map<string, { server: McpServerConfig; tool: string }> } {
    const specs: ToolSpec[] = []; const mcp = new Map<string, { server: McpServerConfig; tool: string }>();
    for (const id of agent.tools) { const t = toolById(id); if (t) specs.push(toolSpec(t)); }
    for (const sid of agent.mcpServerIds) {
      const server = this.d.store.get('mcpServers', sid); const conn = this.d.mcp.get(sid);
      if (!server || conn.state !== 'connected') continue;
      for (const t of conn.tools) { const name = mcpToolName(sid, t.name); mcp.set(name, { server, tool: t.name }); specs.push({ name, description: `[${server.name}] ${t.description ?? ''}`.trim(), inputSchema: t.inputSchema }); }
    }
    return { specs, mcp };
  }

  private async waitOnline(agent: Agent, task: Task, signal: AbortSignal) {
    if (this.online) return;
    this.setAgent(agent.id, { status: 'Offline', statusDetail: 'Offline — will resume when the connection returns' });
    this.d.store.patch('tasks', task.id, { status: 'Blocked', error: 'Offline — waiting for connection' });
    await new Promise<void>((res) => { const done = () => { window.removeEventListener('online', done); signal.removeEventListener('abort', done); res(); }; window.addEventListener('online', done); signal.addEventListener('abort', done); });
    if (signal.aborted) return;
    this.d.store.patch('tasks', task.id, { status: 'Running', error: undefined });
    this.setAgent(agent.id, { status: 'Running', statusDetail: undefined });
  }

  async run(taskId: string): Promise<void> {
    const { store, secrets } = this.d;
    const task0 = store.get('tasks', taskId); if (!task0) return;
    const agent0 = store.get('agents', task0.agentId); if (!agent0) return;
    if (this.runs.has(agent0.id)) { store.patch('tasks', taskId, { status: 'Queued' }); return; }
    const run: Run = { taskId, abort: new AbortController(), paused: false };
    this.runs.set(agent0.id, run);
    const signal = run.abort.signal;
    const fail = (msg: string) => {
      store.patch('tasks', taskId, { status: 'Failed', error: msg, finishedAt: nowIso() });
      this.setAgent(agent0.id, { status: 'Failed', statusDetail: msg, currentTaskId: undefined });
      this.msg({ agentId: agent0.id, taskId, role: 'system', kind: 'error', content: msg, isError: true });
      this.activity(agent0.workspaceId, 'agent.failed', `${agent0.name} failed: ${msg}`, { agentId: agent0.id, taskId });
    };
    try {
      const key = await secrets.get(secretNames.provider(agent0.provider));
      if (!key) return fail(`No API key saved for ${agent0.provider}. Add it in Settings → Model providers. Keys stay on this device.`);
      store.patch('tasks', taskId, { status: 'Running', startedAt: nowIso(), error: undefined });
      this.setAgent(agent0.id, { status: 'Thinking', statusDetail: undefined, currentTaskId: taskId });
      this.activity(agent0.workspaceId, 'agent.started', `${agent0.name} started: ${task0.title}`, { agentId: agent0.id, taskId });
      this.msg({ agentId: agent0.id, taskId, role: 'user', kind: 'text', content: task0.description });

      const ctxText = store.settings().contextEnabled ? store.all('context').filter((c) => !c.workspaceId || c.workspaceId === agent0.workspaceId).map((c) => `- ${c.text}`).join('\n') : '';
      const ws = store.get('workspaces', agent0.workspaceId);
      const system = [agent0.instructions || 'You are a helpful engineering agent.', ws ? `Workspace: ${ws.name}. Attached repositories: ${(agent0.repo ? [agent0.repo] : ws.repos).map(repoKey).join(', ') || 'none'}.` : '', ctxText ? `User preferences (user-controlled):\n${ctxText}` : '', 'Use tools when needed. If a tool is denied, explain what you could not do instead of retrying.'].filter(Boolean).join('\n\n');
      const turns: Turn[] = [];
      for (const m of store.all('messages').filter((m) => m.agentId === agent0.id && m.taskId !== taskId && (m.kind === 'text')).sort((a, b) => a.createdAt.localeCompare(b.createdAt)).slice(-12)) turns.push(m.role === 'user' ? { role: 'user', text: m.content } : { role: 'assistant', text: m.content, toolCalls: [] });
      if (turns.length && turns[turns.length - 1]!.role === 'user') turns.push({ role: 'assistant', text: '(previous task ended)', toolCalls: [] });
      turns.push({ role: 'user', text: task0.description });

      for (let step = 0; step < MAX_STEPS; step++) {
        if (signal.aborted) break;
        while (run.paused && !signal.aborted) await new Promise<void>((r) => { run.resume = r; });
        await this.waitOnline(agent0, store.get('tasks', taskId)!, signal);
        if (signal.aborted) break;
        const agent = store.get('agents', agent0.id) ?? agent0;
        const { specs, mcp } = this.collectTools(agent);
        this.setAgent(agent.id, { status: 'Thinking' });
        let out: Completion;
        try { out = await (this.d.complete ?? defaultComplete)({ provider: agent.provider, model: agent.model, baseUrl: agent.baseUrl, apiKey: key, system, turns, tools: specs, signal }); }
        catch (e) {
          if (signal.aborted) break;
          if (e instanceof ProviderError && e.kind === 'network' && !this.online) { step--; continue; }
          return fail(e instanceof Error ? e.message : String(e));
        }
        this.setAgent(agent.id, { status: 'Running', tokens: { input: agent.tokens.input + out.usage.input, output: agent.tokens.output + out.usage.output } });
        if (out.text) this.msg({ agentId: agent.id, taskId, role: 'assistant', kind: 'text', content: out.text });
        turns.push({ role: 'assistant', text: out.text, toolCalls: out.toolCalls });
        if (!out.toolCalls.length) {
          store.patch('tasks', taskId, { status: 'Completed', result: out.text, finishedAt: nowIso() });
          this.setAgent(agent.id, { status: 'Completed', statusDetail: undefined, currentTaskId: undefined });
          this.activity(agent.workspaceId, 'agent.completed', `${agent.name} completed: ${task0.title}`, { agentId: agent.id, taskId });
          return;
        }
        const results: Extract<Turn, { role: 'tool' }>['results'] = [];
        for (const call of out.toolCalls) {
          if (signal.aborted) break;
          this.msg({ agentId: agent.id, taskId, role: 'assistant', kind: 'tool_call', content: call.name, toolName: call.name, toolInput: call.input, toolUseId: call.id });
          const res = await this.execTool(agent, store.get('tasks', taskId)!, call.name, call.input, mcp, signal);
          this.msg({ agentId: agent.id, taskId, role: 'tool', kind: 'tool_result', content: res.text.slice(0, 20000), toolName: call.name, toolUseId: call.id, isError: res.isError });
          results.push({ id: call.id, name: call.name, content: res.text.slice(0, 20000), isError: res.isError });
        }
        if (results.length) turns.push({ role: 'tool', results });
      }
      if (signal.aborted) {
        store.patch('tasks', taskId, { status: 'Blocked', error: 'Stopped by you.', finishedAt: nowIso() });
        this.setAgent(agent0.id, { status: 'Paused', statusDetail: 'Stopped', currentTaskId: undefined });
      } else fail(`Stopped after ${MAX_STEPS} steps without finishing. Break the task into smaller parts.`);
    } finally {
      this.runs.delete(agent0.id);
      // start next queued task for this agent, if any
      const next = store.all('tasks').filter((t) => t.agentId === agent0.id && t.status === 'Queued').sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];
      if (next && !signal.aborted) void this.run(next.id);
    }
  }

  private async execTool(agent: Agent, task: Task, name: string, input: Record<string, unknown>, mcp: Map<string, { server: McpServerConfig; tool: string }>, signal: AbortSignal): Promise<{ text: string; isError: boolean }> {
    const { store } = this.d;
    const note = (used: string, file?: { path: string; op: 'read' | 'write' | 'list' }) => {
      const t = store.get('tasks', task.id); if (!t) return;
      store.patch('tasks', task.id, { toolsUsed: t.toolsUsed.includes(used) ? t.toolsUsed : [...t.toolsUsed, used], files: file ? [...t.files, file].slice(-100) : t.files });
    };
    try {
      const m = mcp.get(name);
      if (m) {
        const toolDecision = m.server.toolPolicy[m.tool];
        if (toolDecision === 'deny') return { text: 'Denied by the tool policy for this MCP server.', isError: true };
        const resource = `${m.server.name}/${m.tool}`;
        const ok = toolDecision === 'allow' || await this.approve(agent, task, 'mcp.tool', resource, `Call MCP tool ${resource}`, JSON.stringify(input, null, 2), signal);
        if (!ok) return { text: 'The user denied this tool call.', isError: true };
        this.activity(agent.workspaceId, 'tool.invoked', `${agent.name} → ${resource}`, { agentId: agent.id, taskId: task.id });
        note(resource);
        const r = await this.d.mcp.callTool(m.server.id, m.tool, input, signal);
        this.activity(agent.workspaceId, 'tool.result', `${resource} ${r.isError ? 'failed' : 'ok'}`, { agentId: agent.id, taskId: task.id });
        return { text: r.text, isError: r.isError };
      }
      const t = toolById(name);
      if (!t || !agent.tools.includes(t.id)) return { text: `Unknown or disabled tool "${name}".`, isError: true };
      const resource = t.resource(input);
      const ok = await this.approve(agent, task, t.capability, resource, `${t.label}: ${resource || '/'}`, JSON.stringify(input, null, 2).slice(0, 2000), signal);
      if (!ok) return { text: 'The user denied this action (or policy forbids it). Do not retry; explain what you could not do.', isError: true };
      this.activity(agent.workspaceId, 'tool.invoked', `${agent.name} → ${t.label} ${resource}`, { agentId: agent.id, taskId: task.id });
      const ws = store.get('workspaces', agent.workspaceId);
      const repos = agent.repo ? [agent.repo] : ws?.repos ?? [];
      const text = await t.run(input, { workspaceId: agent.workspaceId, repos, fs: this.d.fs, signal });
      note(t.id, t.fileOp ? { path: String(input['path'] ?? resource), op: t.fileOp } : undefined);
      if (t.fileOp === 'write') this.activity(agent.workspaceId, 'file.modified', `${agent.name} wrote ${String(input['path'])}`, { agentId: agent.id, taskId: task.id });
      else if (t.fileOp) this.activity(agent.workspaceId, 'file.read', `${agent.name} read ${String(input['path'] ?? '/')}`, { agentId: agent.id, taskId: task.id });
      return { text, isError: false };
    } catch (e) { return { text: e instanceof Error ? e.message : String(e), isError: true }; }
  }
}
export { BUILTIN_TOOLS };
