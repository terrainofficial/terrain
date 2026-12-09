import { getRepo, isText, text as text_ } from './repo';
/**
 * Agent runtime. One run = one user turn: stream the model, execute tool calls (each gated by the
 * permission engine and, when needed, a human approval), feed results back, repeat until the model
 * stops asking for tools. Everything is persisted as AgentEvent documents, so the conversation,
 * the activity feed and sync all see the same truth, and a run can be replayed after a reload.
 */
import { evaluatePermission } from '@terrain/shared';
import type { Agent, AgentEvent, AgentStatus, Approval, ContextItem, McpServerConfig, Task, Workspace } from '@terrain/shared';
import type { Doc, Store } from '../data/store';
import { newId, monotonicNow } from '../data/ids';
import type { LlmDriver, Msg, ToolCall } from './drivers';
import { activeContext } from './context';
import { clip, toSpec, type Tool, type ToolCtx } from './tools';

export const MAX_STEPS = 12;
export const HISTORY_LIMIT = 80;

export interface RuntimeDeps {
  store: Store;
  driverFor: (providerId: string) => Promise<LlmDriver>;
  buildTools: (agent: Agent & Doc, ws: Workspace & Doc, signal: AbortSignal) => Promise<{ tools: Tool[]; errors: { server: string; message: string }[] }>;
}

/** The only tool categories offered in Plan mode. */
const PLAN_SAFE = new Set<string>(['filesystem.read', 'github.read', 'network', 'mcp.read', 'workspace']);

export function systemPrompt(agent: Agent, ws: Workspace, personal: ContextItem[], now = new Date()): string {
  const parts = [agent.systemPrompt.trim() || 'You are a careful, capable assistant working inside Terrain.'];
  parts.push(`Current date: ${now.toISOString().slice(0, 10)}.`);
  parts.push(`Workspace: ${ws.name}${ws.description ? ` — ${ws.description}` : ''}.`);
  if (ws.repos.length) parts.push(`Repositories: ${ws.repos.map((r) => `${r.owner}/${r.name}${r.branch ? `#${r.branch}` : ''}`).join(', ')}.`);
  if (ws.context.trim()) parts.push(`Project context:\n${ws.context.trim()}`);
  const mine = personal.filter((c) => c.enabled && (!c.ws || c.ws === ws.id));
  if (agent.usePersonalContext && mine.length) parts.push(`User preferences (apply when relevant):\n${mine.map((c) => `- ${c.text}`).join('\n')}`);
  if (agent.mode === 'plan') parts.push('You are in Plan mode. You can read and search but cannot change files or run code. Investigate what you need, then reply with a short numbered plan. The user switches to Build mode to have it carried out.');
  parts.push('Tools may require the user to approve them. If a call is denied, do not retry it; explain what you could not do.');
  return parts.join('\n\n');
}

/** Rebuild provider messages from the event log; drops tool calls that never got a result. */
export function eventsToMessages(events: AgentEvent[]): Msg[] {
  const sorted = [...events].sort((a, b) => a.ts - b.ts || a.createdAt - b.createdAt);
  const out: Msg[] = [];
  for (const e of sorted) {
    if (e.kind === 'user') out.push({ role: 'user', content: e.text ?? '' });
    else if (e.kind === 'assistant') out.push({ role: 'assistant', content: e.text ?? '' });
    else if (e.kind === 'tool_call' && e.callId && e.tool) {
      let last = out[out.length - 1];
      if (!last || last.role !== 'assistant') { last = { role: 'assistant', content: '' }; out.push(last); }
      (last.toolCalls ??= []).push({ id: e.callId, name: e.tool, args: (e.args as Record<string, unknown>) ?? {} });
    } else if (e.kind === 'tool_result' && e.callId) out.push({ role: 'tool', toolCallId: e.callId, name: e.tool ?? '', content: e.text ?? '', isError: e.ok === false });
  }
  const answered = new Set(out.filter((m) => m.role === 'tool').map((m) => (m as { toolCallId: string }).toolCallId));
  const cleaned: Msg[] = [];
  for (const m of out) {
    if (m.role === 'assistant' && m.toolCalls) m.toolCalls = m.toolCalls.filter((c) => answered.has(c.id));
    if (m.role === 'assistant' && !m.content && !m.toolCalls?.length) continue;
    if (m.role === 'tool' && !cleaned.some((x) => x.role === 'assistant' && x.toolCalls?.some((c) => c.id === m.toolCallId))) continue;
    cleaned.push(m);
  }
  // Keep the newest messages, starting on a user turn so tool pairs are never split.
  if (cleaned.length > HISTORY_LIMIT) {
    const tail = cleaned.slice(-HISTORY_LIMIT);
    const i = tail.findIndex((m) => m.role === 'user');
    return i < 0 ? tail : tail.slice(i);
  }
  return cleaned;
}

export class AgentRuntime {
  private running = new Map<string, AbortController>();
  constructor(private d: RuntimeDeps) {}

  private chains = new Map<string, Promise<void>>();
  private cancelled = new Set<string>();

  /** Queue a task run behind whatever the agent is already doing (runs are strictly sequential per agent). */
  enqueue(agentId: string, text: string, taskId: string): Promise<void> {
    this.cancelled.delete(taskId);
    this.patchTask(taskId, 'queued', this.running.has(agentId) ? 'Waiting for the agent to finish its current work' : undefined);
    const prev = this.chains.get(agentId) ?? Promise.resolve();
    const next = prev.then(async () => {
      if (this.cancelled.delete(taskId)) return;
      await this.run(agentId, text, { taskId });
    }).catch(() => undefined);
    this.chains.set(agentId, next);
    void next.then(() => { if (this.chains.get(agentId) === next) this.chains.delete(agentId); });
    return next;
  }
  /** Cancel a task that has not started yet. Returns false if it is already running. */
  cancelQueued(taskId: string): boolean {
    const t = this.d.store.get<Task & Doc>('tasks', taskId);
    if (!t || t.state !== 'queued') return false;
    this.cancelled.add(taskId);
    this.patchTask(taskId, 'blocked', 'Cancelled before it started');
    return true;
  }
  private patchTask(taskId: string | undefined, state: Task['state'], detail?: string) {
    const t = taskId ? this.d.store.get<Task & Doc>('tasks', taskId) : undefined;
    if (t && (t.state !== state || t.stateDetail !== detail)) this.d.store.put('tasks', { ...t, state, stateDetail: detail });
  }
  isRunning(agentId: string) { return this.running.has(agentId); }
  stop(agentId: string) { this.running.get(agentId)?.abort(); }

  private setStatus(agent: Agent & Doc, status: AgentStatus, detail?: string, extra: Partial<Agent> = {}) {
    const cur = this.d.store.get<Agent & Doc>('agents', agent.id);
    if (!cur) return;
    this.d.store.put('agents', { ...cur, status, statusDetail: detail, ...extra });
  }
  private log(agent: Agent, kind: AgentEvent['kind'], p: Partial<AgentEvent> = {}): AgentEvent & Doc {
    const ts = monotonicNow();
    return this.d.store.put('events', { id: newId('ev'), createdAt: ts, updatedAt: ts, ws: agent.ws, agentId: agent.id, ts, kind, ...p } as AgentEvent & Doc);
  }

  /** Run one turn for `agentId`. Resolves when the model is done, the user stops it, or it fails. */
  async run(agentId: string, userText: string, opts: { taskId?: string } = {}): Promise<void> {
    const { store } = this.d;
    const agent0 = store.get<Agent & Doc>('agents', agentId);
    if (!agent0) throw new Error('Agent not found');
    if (this.running.has(agentId)) throw new Error('This agent is already working');
    const ws = store.get<Workspace & Doc>('workspaces', agent0.ws);
    if (!ws) throw new Error('Workspace not found');
    const ac = new AbortController();
    this.running.set(agentId, ac);
    const trace = { tools: new Map<string, { name: string; server: string; count: number }>(), files: [] as { path: string; op: 'read' | 'write' | 'create' | 'delete'; repo?: string }[] };
    const setTask = (state: Task['state'], detail?: string, extra: Partial<Task> = {}, result?: string) => {
      const t = opts.taskId ? store.get<Task & Doc>('tasks', opts.taskId) : undefined;
      if (t) store.put('tasks', { ...t, ...extra, state, stateDetail: detail, trace: { tools: [...trace.tools.values()], files: trace.files, result: result ?? t.trace.result } });
    };
    this.log(agent0, 'user', { text: userText, taskId: opts.taskId });
    this.setStatus(agent0, 'thinking', 'Preparing', { currentTaskId: opts.taskId });
    setTask('running', undefined, { startedAt: Date.now() });

    let finalText = '';
    try {
      const provider = await this.d.driverFor(agent0.providerId).catch((e) => { throw new Error(`Model provider unavailable: ${(e as Error).message}`); });
      const { tools, errors } = await this.d.buildTools(agent0, ws, ac.signal);
      for (const er of errors) this.log(agent0, 'mcp', { text: `MCP server “${er.server}” unavailable: ${er.message}`, ok: false, server: er.server });
      const personal = activeContext(store);
      // Like OpenCode, instructions in the repo's AGENTS.md are part of the prompt.
      const agentsFile = (await getRepo(store, ws.id).catch(() => undefined))?.files['AGENTS.md'];
      const rules = agentsFile && isText(agentsFile) ? `\n\nInstructions from the repository's AGENTS.md:\n${text_(agentsFile).slice(0, 12_000)}` : '';

      for (let step = 0; step < MAX_STEPS; step++) {
        if (ac.signal.aborted) throw new DOMException('Stopped', 'AbortError');
        const agent = store.get<Agent & Doc>('agents', agentId) ?? agent0;
        // Filtered each step, so switching to Plan mid-run takes effect and a hidden tool cannot be called.
        const usable = agent.mode === 'plan' ? tools.filter((t) => PLAN_SAFE.has(t.category)) : tools;
        const byName = new Map(usable.map((t) => [t.name, t]));
        const history = eventsToMessages(store.rawList('events').filter((e) => !e.deletedAt && (e as unknown as AgentEvent).agentId === agentId) as unknown as AgentEvent[]);
        this.setStatus(agent, 'thinking', step === 0 ? 'Thinking' : 'Reading results');

        let assistant: (AgentEvent & Doc) | undefined; let text = ''; let lastFlush = 0;
        const calls: ToolCall[] = []; let usage = { input: 0, output: 0 };
        const flush = (force = false) => {
          const now = Date.now();
          if (!assistant || (!force && now - lastFlush < 90)) return;
          lastFlush = now; assistant = store.put('events', { ...assistant, text, updatedAt: now }, { touch: false }) as AgentEvent & Doc;
        };
        try {
          for await (const ev of provider.stream({ model: agent.model, system: systemPrompt(agent, ws, personal) + rules, messages: history, tools: usable.map(toSpec), maxTokens: 4096, effort: agent.effort }, ac.signal)) {
            if (ev.type === 'text') {
              if (!assistant) { assistant = this.log(agent, 'assistant', { text: '', taskId: opts.taskId }); this.setStatus(agent, 'running', 'Writing'); }
              text += ev.delta; flush();
            } else if (ev.type === 'tool_call') calls.push(ev.call);
            else usage = ev;
          }
        } finally { flush(true); }
        const cur = store.get<Agent & Doc>('agents', agentId);
        if (cur) store.put('agents', { ...cur, tokens: { input: cur.tokens.input + usage.input, output: cur.tokens.output + usage.output } });
        finalText = text || finalText;
        if (!calls.length) break;

        for (const call of calls) {
          if (ac.signal.aborted) throw new DOMException('Stopped', 'AbortError');
          await this.execute(agentId, ws, call, byName.get(call.name), ac.signal, opts.taskId, trace);
        }
        if (step === MAX_STEPS - 1) this.log(agent, 'system', { text: `Stopped after ${MAX_STEPS} steps. Send a message to continue.` });
      }
      this.setStatus(agent0, 'completed', undefined, { currentTaskId: undefined });
      setTask('completed', undefined, { finishedAt: Date.now() }, finalText.slice(0, 2000));
    } catch (e) {
      const aborted = (e as Error).name === 'AbortError' || ac.signal.aborted;
      if (aborted) {
        this.log(agent0, 'system', { text: 'Stopped by you.' });
        this.setStatus(agent0, 'paused', 'Stopped', { currentTaskId: undefined });
        setTask('blocked', 'Stopped by you');
      } else {
        const msg = friendlyError(e);
        this.log(agent0, 'error', { text: msg, ok: false });
        this.setStatus(agent0, 'failed', msg, { currentTaskId: undefined });
        setTask('failed', msg, { finishedAt: Date.now() });
      }
    } finally {
      this.running.delete(agentId);
      for (const a of store.list<Approval & Doc>('approvals')) if (a.agentId === agentId && a.state === 'pending') store.put('approvals', { ...a, state: 'expired', decidedAt: Date.now() });
    }
  }

  private async execute(agentId: string, ws: Workspace & Doc, call: ToolCall, tool: Tool | undefined, signal: AbortSignal, taskId: string | undefined, trace: { tools: Map<string, { name: string; server: string; count: number }>; files: { path: string; op: 'read' | 'write' | 'create' | 'delete'; repo?: string }[] }) {
    const { store } = this.d;
    const agent = store.get<Agent & Doc>('agents', agentId)!;
    this.log(agent, 'tool_call', { tool: call.name, server: tool?.server, args: call.args, callId: call.id, taskId });
    const result = (text: string, ok: boolean) => this.log(agent, 'tool_result', { tool: call.name, server: tool?.server, callId: call.id, text: clip(text), ok, taskId });
    if (!tool) { result(`Unknown tool: ${call.name}`, false); return; }

    const decision = evaluatePermission(agent.policy, { tool: tool.qualified, category: tool.category, scope: tool.scope?.(call.args) }, tool.override);
    let effect = decision.effect;
    if (effect === 'ask') {
      const approval = await this.ask(agent, tool, call, taskId, signal);
      effect = approval === 'denied' ? 'deny' : 'allow';
      this.patchTask(taskId, 'running');
    }
    if (effect === 'deny') { result(decision.effect === 'deny' ? `Denied by policy (${decision.reason}).` : 'The user denied this action.', false); return; }

    this.setStatus(agent, 'running', tool.summary(call.args));
    this.patchTask(taskId, 'running');
    const ctx: ToolCtx = { signal, agent, ws, store };
    try {
      const out = await tool.run(call.args, ctx);
      const t = trace.tools.get(tool.qualified) ?? { name: call.name, server: tool.server, count: 0 }; t.count++; trace.tools.set(tool.qualified, t);
      for (const f of tool.files?.(call.args) ?? []) { trace.files.push(f); if (f.op !== 'read') this.log(agent, 'file', { text: `${f.op} ${f.path}`, taskId }); }
      result(out, true);
    } catch (e) {
      if (signal.aborted) throw e;
      result(`Error: ${(e as Error).message}`, false);
    }
  }

  private ask(agent: Agent & Doc, tool: Tool, call: ToolCall, taskId: string | undefined, signal: AbortSignal): Promise<'allowed_once' | 'always' | 'denied'> {
    const { store } = this.d;
    const now = monotonicNow();
    const approval = store.put('approvals', {
      id: newId('ap'), createdAt: now, updatedAt: now, ws: agent.ws, agentId: agent.id, taskId, tool: tool.qualified, category: tool.category,
      summary: tool.summary(call.args), scope: tool.scope?.(call.args), argsPreview: clip(JSON.stringify(call.args, null, 2), 2000), state: 'pending',
    } as Approval & Doc);
    this.log(agent, 'approval', { text: approval.summary, approvalId: approval.id, tool: tool.qualified, taskId });
    this.setStatus(agent, 'waiting', `Waiting for approval: ${approval.summary}`);
    this.patchTask(taskId, 'waiting', `Waiting for approval: ${approval.summary}`);
    return new Promise((resolve) => {
      const check = () => {
        const a = store.getRaw('approvals', approval.id) as (Approval & Doc) | undefined;
        if (a && a.state !== 'pending') { done(); resolve(a.state === 'allowed_once' ? 'allowed_once' : a.state === 'always' ? 'always' : 'denied'); }
      };
      const onAbort = () => { done(); store.put('approvals', { ...(store.getRaw('approvals', approval.id) as Approval & Doc), state: 'expired', decidedAt: Date.now() }); resolve('denied'); };
      const unsub = store.subscribe('approvals', check);
      const done = () => { unsub(); signal.removeEventListener('abort', onAbort); };
      signal.addEventListener('abort', onAbort); check();
    });
  }
}

/** Apply the user's decision. "Always allow" adds a scoped allow rule to the agent's policy. */
export function decideApproval(store: Store, approvalId: string, decision: 'allowed_once' | 'always' | 'denied') {
  const a = store.get<Approval & Doc>('approvals', approvalId);
  if (!a || a.state !== 'pending') return false;
  if (decision === 'always') {
    const agent = store.get<Agent & Doc>('agents', a.agentId);
    if (agent) store.put('agents', { ...agent, policy: { ...agent.policy, rules: [...agent.policy.rules, { id: newId('rule'), tool: a.tool, scope: a.scope, effect: 'allow', createdAt: Date.now() }] } });
  }
  store.put('approvals', { ...a, state: decision, decidedAt: Date.now() });
  const ev = store.list<AgentEvent & Doc>('events').find((e) => e.approvalId === a.id);
  if (ev) store.put('events', { ...ev, ok: decision !== 'denied' });
  return true;
}

export function friendlyError(e: unknown): string {
  const err = e as { status?: number; message?: string; name?: string };
  if (err.status === 401 || err.status === 403) return 'The model provider rejected the API key. Check it in Settings → Model providers.';
  if (err.status === 429) return 'The model provider is rate limiting requests. Try again in a moment.';
  if (err.status && err.status >= 500) return `The model provider had a problem (${err.status}). Try again.`;
  if (err instanceof TypeError || /fetch|network/i.test(err.message ?? '')) return 'Could not reach the model provider. Check your connection, the base URL, and that the provider allows browser requests (CORS).';
  return err.message || 'Something went wrong.';
}
