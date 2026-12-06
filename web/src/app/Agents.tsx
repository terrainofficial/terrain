import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { CAPABILITIES, defaultPolicy, type Agent, type Capability, type Decision, type Provider } from '@terrain/shared';
import { Badge, Callout, Confirm, Dialog, Empty, Field, Icon, PageHead, Panel, Status, Tabs, Thinking, useToast } from '../ui';
import { useCollection, useRecord, useSettings, useStore } from '../lib/store';
import { useWorkspaceData } from './hooks';
import { useServices } from './services';
import { useMcp } from '../lib/mcp';
import { DEFAULT_MODELS, providerLabel } from '../lib/providers';
import { BUILTIN_TOOLS, DEFAULT_AGENT_TOOLS } from '../lib/tools';
import { relTime, timeFmt } from '../lib/ids';
import { secretNames } from '../lib/secrets';
import { ActivityFeed } from './Activity';

export function AgentForm({ agent, onClose }: { agent?: Agent; onClose: () => void }) {
  const store = useStore(); const { ws, servers } = useWorkspaceData(); const nav = useNavigate(); const settings = useSettings();
  const [f, setF] = useState(() => agent ?? { name: '', provider: 'anthropic' as Provider, model: DEFAULT_MODELS.anthropic[0]!, baseUrl: '', instructions: 'You are a careful engineering agent. Explain what you intend to do before you use a tool.', tools: DEFAULT_AGENT_TOOLS, mcpServerIds: [] as string[], repo: undefined as Agent['repo'] });
  const [err, setErr] = useState('');
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const save = () => {
    if (!f.name.trim()) return setErr('Name is required.'); if (!f.model.trim()) return setErr('Model is required.');
    if (f.provider === 'openai-compatible' && !f.baseUrl) return setErr('Base URL is required for OpenAI-compatible providers.');
    if (!ws) return setErr('Create a workspace first.');
    if (agent) { store.patch('agents', agent.id, { name: f.name.trim(), provider: f.provider, model: f.model.trim(), baseUrl: f.baseUrl || undefined, instructions: f.instructions, tools: f.tools, mcpServerIds: f.mcpServerIds, repo: f.repo }); onClose(); }
    else { const a = store.create('agents', { workspaceId: ws.id, name: f.name.trim(), icon: 'agents', provider: f.provider, model: f.model.trim(), baseUrl: f.baseUrl || undefined, instructions: f.instructions, mcpServerIds: f.mcpServerIds, tools: f.tools, repo: f.repo, permissions: structuredClone(settings.defaultPolicy), status: 'Offline', statusDetail: 'Idle — give it a task', tokens: { input: 0, output: 0 } }); store.create('activity', { workspaceId: ws.id, agentId: a.id, type: 'agent.created', message: `Agent “${a.name}” created` }); onClose(); nav(`/app/agents/${a.id}`); }
  };
  return <Dialog title={agent ? 'Edit agent' : 'New agent'} onClose={onClose} wide foot={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={save}>{agent ? 'Save' : 'Create agent'}</button></>}>
    <div className="grid2"><Field label="Name"><input className="input" value={f.name} onChange={(e) => set('name', e.target.value)} autoFocus /></Field>
      <Field label="Provider"><select className="select" value={f.provider} onChange={(e) => { const p = e.target.value as Provider; setF((x) => ({ ...x, provider: p, model: DEFAULT_MODELS[p][0] ?? x.model })); }}>{(Object.keys(providerLabel) as Provider[]).map((p) => <option key={p} value={p}>{providerLabel[p]}</option>)}</select></Field>
      <Field label="Model"><input className="input mono" value={f.model} onChange={(e) => set('model', e.target.value)} list="am" /><datalist id="am">{DEFAULT_MODELS[f.provider].map((m) => <option key={m} value={m} />)}</datalist></Field>
      {(f.provider === 'openai-compatible' || f.provider === 'anthropic') && <Field label={`Base URL${f.provider === 'anthropic' ? ' (optional)' : ''}`}><input className="input mono" value={f.baseUrl ?? ''} onChange={(e) => set('baseUrl', e.target.value)} placeholder={f.provider === 'anthropic' ? 'https://api.anthropic.com' : 'https://host/v1'} /></Field>}</div>
    <Field label="Instructions"><textarea className="textarea" rows={4} value={f.instructions} onChange={(e) => set('instructions', e.target.value)} /></Field>
    <Field label="Repository" hint="Limits GitHub tools to one repository. Leave empty to allow all repositories attached to the workspace.">
      <select className="select" value={f.repo ? `${f.repo.owner}/${f.repo.name}` : ''} onChange={(e) => set('repo', ws?.repos.find((r) => `${r.owner}/${r.name}` === e.target.value))}><option value="">Any attached repository</option>{ws?.repos.map((r) => <option key={`${r.owner}/${r.name}`} value={`${r.owner}/${r.name}`}>{r.owner}/{r.name}</option>)}</select></Field>
    <div className="label" style={{ marginBottom: 6 }}>Built-in tools</div>
    <div className="grid2" style={{ marginBottom: 12 }}>{BUILTIN_TOOLS.map((t) => <label key={t.id} className="check"><input type="checkbox" checked={f.tools.includes(t.id)} onChange={(e) => set('tools', e.target.checked ? [...f.tools, t.id] : f.tools.filter((x) => x !== t.id))} />{t.label}</label>)}</div>
    <div className="label" style={{ marginBottom: 6 }}>MCP servers</div>
    {servers.length ? <div className="grid2">{servers.map((s) => <label key={s.id} className="check"><input type="checkbox" checked={f.mcpServerIds.includes(s.id)} onChange={(e) => set('mcpServerIds', e.target.checked ? [...f.mcpServerIds, s.id] : f.mcpServerIds.filter((x) => x !== s.id))} />{s.name}</label>)}</div> : <div className="hint">No MCP servers in this workspace yet. Add one on the MCP page.</div>}
    {err && <div className="err" style={{ marginTop: 8 }}>{err}</div>}
  </Dialog>;
}

export function AgentsPage() {
  const { agents } = useWorkspaceData(); const [sp, setSp] = useSearchParams(); const nav = useNavigate();
  const creating = sp.get('new') === '1';
  return <div className="page">
    <PageHead title="Agents" sub="A model with instructions, tools and a permission policy."><button className="btn primary" onClick={() => setSp({ new: '1' })}><Icon name="plus" />New agent</button></PageHead>
    {!agents.length ? <Panel><Empty title="No agents yet" action={<button className="btn primary" onClick={() => setSp({ new: '1' })}>Create your first agent</button>}>Agents run in this browser using your own provider key. They ask before reading or writing files, using the network or calling MCP tools.</Empty></Panel>
      : <div className="cards">{agents.map((a) => <div key={a.id} className="card click" onClick={() => nav(`/app/agents/${a.id}`)}>
        <div className="card-title"><span className="avatar"><Icon name="agents" /></span><span className="grow truncate">{a.name}</span><Status status={a.status} detail={a.statusDetail} /></div>
        <div className="hint truncate">{a.statusDetail ?? '—'}</div>
        <div className="card-meta"><span>{providerLabel[a.provider]} · {a.model}</span><span>{a.tokens.input + a.tokens.output} tokens</span><span>{a.tools.length} tools · {a.mcpServerIds.length} MCP</span></div></div>)}</div>}
    {creating && <AgentForm onClose={() => setSp({})} />}
  </div>;
}

function Conversation({ agent }: { agent: Agent }) {
  const store = useStore(); const { runtime, secrets } = useServices(); const toast = useToast();
  const messages = useCollection('messages').filter((m) => m.agentId === agent.id).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const approvals = useCollection('approvals'); const [text, setText] = useState(''); const [hasKey, setHasKey] = useState(true);
  const log = useRef<HTMLDivElement>(null);
  useEffect(() => { void secrets.has(secretNames.provider(agent.provider)).then(setHasKey); }, [agent.provider, secrets]);
  useEffect(() => { log.current?.scrollTo({ top: log.current.scrollHeight }); }, [messages.length]);
  const busy = runtime.isRunning(agent.id);
  const send = () => { const t = text.trim(); if (!t) return; setText(''); runtime.startTask(agent.id, t.length > 70 ? t.slice(0, 67) + '…' : t, t); };
  return <div className="convo">
    {!hasKey && <Callout tone="warn">No {providerLabel[agent.provider]} API key on this device. Add one in <Link to="/app/settings#providers">Settings → Model providers</Link> before running tasks.</Callout>}
    <div className="convo-log" ref={log} role="log" aria-live="polite">
      {!messages.length && <div className="muted" style={{ padding: 12 }}>No messages. Describe a task below — for example “List the open pull requests in the attached repository and summarise them.”</div>}
      {messages.map((m) => {
        if (m.kind === 'tool_call') return <div key={m.id} className="msg"><div className="who">Tool call · {timeFmt(m.createdAt)}</div><details><summary className="mono">{m.toolName}</summary><pre className="pre">{JSON.stringify(m.toolInput, null, 2)}</pre></details></div>;
        if (m.kind === 'tool_result') return <div key={m.id} className="msg" style={{ borderLeftColor: m.isError ? 'var(--danger)' : 'var(--grass-dim)' }}><div className="who">Result{m.isError ? ' · error' : ''}</div><details><summary className="mono">{m.content.slice(0, 80).replace(/\n/g, ' ') || '(empty)'}</summary><pre className="pre">{m.content}</pre></details></div>;
        if (m.kind === 'approval') { const ap = approvals.find((a) => a.id === m.approvalId); return <div key={m.id} className="msg" style={{ borderLeftColor: 'var(--warn)' }}><div className="who">Permission</div>{m.content} <Badge tone={ap?.status === 'pending' ? 'warn' : ap?.status === 'denied' || ap?.status === 'cancelled' ? 'danger' : 'ok'}>{(ap?.status ?? 'unknown').replace('_', ' ')}</Badge></div>; }
        if (m.kind === 'error') return <div key={m.id} className="msg" style={{ borderLeftColor: 'var(--danger)' }}><div className="who">Error</div><span className="err">{m.content}</span></div>;
        return <div key={m.id} className="msg" style={{ borderLeftColor: m.role === 'user' ? 'var(--sky)' : 'var(--grass)' }}><div className="who">{m.role === 'user' ? 'You' : agent.name} · {timeFmt(m.createdAt)}</div><div style={{ whiteSpace: 'pre-wrap' }}>{m.content}</div></div>;
      })}
      {(agent.status === 'Thinking' || agent.status === 'Running') && busy && <div className="msg"><div className="who">{agent.name}</div><Thinking /></div>}
    </div>
    <div className="composer">
      <textarea className="textarea" rows={1} placeholder={busy ? 'Queue another task for this agent…' : 'Describe a task…'} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }} aria-label="Message" />
      <button className="btn primary" onClick={send} disabled={!text.trim()}>Send</button>
    </div>
  </div>;
}

function Permissions({ agent }: { agent: Agent }) {
  const store = useStore();
  const setDef = (c: Capability, d: Decision) => store.patch('agents', agent.id, { permissions: { ...agent.permissions, defaults: { ...agent.permissions.defaults, [c]: d } } });
  return <div className="stack">
    <table className="table"><thead><tr><th>Capability</th><th>Default</th><th /></tr></thead><tbody>{CAPABILITIES.map((c) => <tr key={c.id}><td><div>{c.label}</div><div className="hint">{c.description}</div></td>
      <td style={{ width: 140 }}><select className="select" aria-label={c.label} value={agent.permissions.defaults[c.id]} onChange={(e) => setDef(c.id, e.target.value as Decision)}><option value="allow">Allow</option><option value="ask">Ask</option><option value="deny">Deny</option></select></td>
      <td>{c.needsBridge && <Badge tone="warn">Needs Terrain Bridge</Badge>}</td></tr>)}</tbody></table>
    <div className="label">Saved rules</div>
    {!agent.permissions.rules.length ? <div className="hint">No rules. “Always allow” in a permission dialog adds one here.</div> :
      <table className="table"><tbody>{agent.permissions.rules.map((r) => <tr key={r.id}><td className="mono">{r.capability}</td><td className="mono truncate" style={{ maxWidth: 320 }}>{r.resource}</td><td><Badge tone={r.decision === 'deny' ? 'danger' : 'ok'}>{r.decision}</Badge></td><td><button className="btn sm danger" onClick={() => store.patch('agents', agent.id, { permissions: { ...agent.permissions, rules: agent.permissions.rules.filter((x) => x.id !== r.id) } })}>Remove</button></td></tr>)}</tbody></table>}
  </div>;
}

export function AgentDetail() {
  const { id } = useParams(); const agent = useRecord('agents', id); const store = useStore(); const nav = useNavigate(); const { runtime, mcp } = useServices(); useMcp(mcp);
  const [tab, setTab] = useState<'chat' | 'tools' | 'perms' | 'logs'>('chat'); const [edit, setEdit] = useState(false); const [del, setDel] = useState(false);
  const activity = useCollection('activity').filter((a) => a.agentId === id).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const tasks = useCollection('tasks').filter((t) => t.agentId === id).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const servers = useCollection('mcpServers');
  if (!agent) return <Empty title="Agent not found" action={<Link className="btn" to="/app/agents">Back to agents</Link>} />;
  const busy = runtime.isRunning(agent.id);
  return <div className="page">
    <PageHead title={agent.name} sub={<span className="row"><Status status={agent.status} detail={agent.statusDetail} /><span className="muted">{agent.statusDetail}</span></span>}>
      {busy && agent.status !== 'Paused' && <button className="btn" onClick={() => runtime.pause(agent.id)}><Icon name="pause" />Pause</button>}
      {busy && agent.status === 'Paused' && <button className="btn" onClick={() => runtime.resume(agent.id)}><Icon name="play" />Resume</button>}
      {busy && <button className="btn danger" onClick={() => runtime.stop(agent.id)}><Icon name="stop" />Stop</button>}
      <button className="btn" onClick={() => setEdit(true)}><Icon name="edit" />Edit</button><button className="btn danger" onClick={() => setDel(true)}><Icon name="trash" /></button>
    </PageHead>
    <Panel flush><Tabs value={tab} onChange={setTab} tabs={[{ id: 'chat', label: 'Conversation' }, { id: 'tools', label: 'Tools & MCP' }, { id: 'perms', label: 'Permissions' }, { id: 'logs', label: 'Logs' }]} />
      <div className="panel-body flush">
        {tab === 'chat' && <Conversation agent={agent} />}
        {tab === 'tools' && <div className="panel-body stack"><dl className="kv"><dt>Provider</dt><dd>{providerLabel[agent.provider]} · <span className="mono">{agent.model}</span></dd><dt>Tokens</dt><dd className="mono">{agent.tokens.input} in / {agent.tokens.output} out</dd><dt>Repository</dt><dd>{agent.repo ? `${agent.repo.owner}/${agent.repo.name}` : 'any attached'}</dd><dt>Built-in tools</dt><dd>{agent.tools.map((t) => BUILTIN_TOOLS.find((b) => b.id === t)?.label ?? t).join(', ') || 'none'}</dd></dl>
          <div className="label">MCP servers</div>{!agent.mcpServerIds.length ? <div className="hint">None attached. Edit the agent to attach servers.</div> : agent.mcpServerIds.map((sid) => { const s = servers.find((x) => x.id === sid); const c = mcp.get(sid); return <div key={sid} className="split"><Status status={c.state === 'connected' ? 'Connected' : c.state === 'connecting' ? 'Connecting' : c.state === 'error' ? 'Error' : 'Offline'} /><span>{s?.name ?? 'removed server'}</span><span className="muted">{c.tools.length} tools</span>{c.state !== 'connected' && s && <button className="btn sm" onClick={() => void mcp.connect(s)}>Connect</button>}</div>; })}</div>}
        {tab === 'perms' && <div className="panel-body"><Permissions agent={agent} /></div>}
        {tab === 'logs' && <><ActivityFeed events={activity.slice(0, 200)} /><div className="panel-body"><div className="label" style={{ marginBottom: 6 }}>Tasks</div>{tasks.map((t) => <div key={t.id} className="split"><Status status={t.status} /><Link className="grow truncate" to={`/app/tasks/${t.id}`}>{t.title}</Link><span className="muted">{relTime(t.createdAt)}</span></div>)}{!tasks.length && <div className="hint">No tasks.</div>}</div></>}
      </div></Panel>
    {edit && <AgentForm agent={agent} onClose={() => setEdit(false)} />}
    {del && <Confirm danger title="Delete agent" confirmLabel="Delete" onClose={() => setDel(false)} onConfirm={() => { runtime.stop(agent.id); for (const m of store.all('messages').filter((m) => m.agentId === agent.id)) store.remove('messages', m.id); for (const t of tasks) store.remove('tasks', t.id); store.remove('agents', agent.id); nav('/app/agents'); }}>Delete “{agent.name}”, its {tasks.length} task(s) and its conversation from this device{`, and from cloud sync`}? This cannot be undone.</Confirm>}
  </div>;
}
void useMemo;
