import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { TASK_STATES } from '@terrain/shared';
import type { Agent, AgentEvent, RepoRef, Task, TaskState } from '@terrain/shared';
import { useAgents, useDoc, useDocs, useStore, useTasks } from '../../data/hooks';
import type { Doc } from '../../data/store';
import { newId } from '../../data/ids';
import { useActiveWorkspace } from '../workspace';
import { useRuntime } from '../../agent/RuntimeProvider';
import { Badge, Button, ConfirmDialog, Dialog, Dots, Empty, Field, Input, Panel, Select, StatusDot, Textarea, timeAgo, useToast } from '../../ui';
import { Markdown } from '../../lib/markdown';

const prompt = (t: Task) => (t.description.trim() ? `${t.title}\n\n${t.description.trim()}` : t.title);
const dur = (a?: number, b?: number) => { if (!a) return ''; const s = Math.round(((b ?? Date.now()) - a) / 1000); return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`; };

function TaskForm({ ws, onClose, onCreated }: { ws: string; onClose: () => void; onCreated: (t: Task & Doc) => void }) {
  const store = useStore(); const agents = useAgents(ws); const { runtime } = useRuntime(); const { ws: active } = useActiveWorkspace(); const toast = useToast();
  const [title, setTitle] = useState(''); const [desc, setDesc] = useState(''); const [agentId, setAgentId] = useState(agents[0]?.id ?? '');
  const [repo, setRepo] = useState(''); const [start, setStart] = useState(true);
  const repos = active?.repos ?? [];
  const create = () => {
    const now = Date.now(); const r: RepoRef | undefined = repos.find((x) => `${x.owner}/${x.name}` === repo);
    const t = store.put('tasks', { id: newId('task'), createdAt: now, updatedAt: now, ws, title: title.trim(), description: desc, agentId, repo: r, state: 'queued', trace: { tools: [], files: [] } } as Task & Doc);
    if (start) void runtime.enqueue(agentId, prompt({ ...t, description: `${desc}${r ? `\n\nRepository: ${r.owner}/${r.name}${r.branch ? ` (branch ${r.branch})` : ''}` : ''}` }), t.id).catch((e) => toast((e as Error).message, 'bad'));
    onClose(); onCreated(t);
  };
  return (
    <Dialog wide title="New task" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!title.trim() || !agentId} onClick={create}>{start ? 'Create and start' : 'Create'}</Button></>}>
      {agents.length === 0 ? <Empty title="Create an agent first" action={<Link to="/app/agents?new=1" onClick={onClose}><Button variant="primary">New agent</Button></Link>}>A task is run by an agent.</Empty> : <>
        <Field label="Title">{(id) => <Input id={id} data-autofocus value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Triage new issues" />}</Field>
        <Field label="Details" hint="What should the agent do, and what does done look like?">{(id) => <Textarea id={id} value={desc} onChange={(e) => setDesc(e.target.value)} />}</Field>
        <div className="grid-2">
          <Field label="Agent">{(id) => <Select id={id} value={agentId} onChange={(e) => setAgentId(e.target.value)}>{agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</Select>}</Field>
          <Field label="Repository" hint="From this workspace.">{(id) => <Select id={id} value={repo} onChange={(e) => setRepo(e.target.value)}><option value="">None</option>{repos.map((r) => <option key={`${r.owner}/${r.name}`} value={`${r.owner}/${r.name}`}>{r.owner}/{r.name}</option>)}</Select>}</Field>
        </div>
        <label className="row" style={{ cursor: 'pointer' }}><input type="checkbox" checked={start} onChange={(e) => setStart(e.target.checked)} /> Start immediately (queued behind the agent’s current work)</label>
      </>}
    </Dialog>
  );
}

const STATE_TONE: Record<TaskState, 'ok' | 'warn' | 'bad' | 'info' | undefined> = { queued: undefined, running: 'info', waiting: 'warn', blocked: 'warn', completed: 'ok', failed: 'bad' };
export const StateBadge = ({ s }: { s: TaskState }) => <Badge tone={STATE_TONE[s]}>{s}</Badge>;

export function Tasks() {
  const { ws } = useActiveWorkspace(); const tasks = useTasks(ws?.id); const agents = useAgents(ws?.id); const nav = useNavigate();
  const [params, setParams] = useSearchParams(); const [filter, setFilter] = useState<TaskState | 'all'>('all');
  const [creating, setCreating] = useState(!!params.get('new'));
  const close = () => { setCreating(false); if (params.has('new')) { params.delete('new'); setParams(params, { replace: true }); } };
  const shown = filter === 'all' ? tasks : tasks.filter((t) => t.state === filter);
  if (!ws) return null;
  return (
    <div className="page">
      <div className="page-h"><div className="grow"><h1>Tasks</h1><div className="sub">Work you hand to an agent, with a trace of what it touched.</div></div><Button variant="primary" onClick={() => setCreating(true)}>New task</Button></div>
      <div className="row wrap" role="group" aria-label="Filter by state">
        {(['all', ...TASK_STATES] as const).map((s) => <button key={s} className={`chip ${filter === s ? 'sel' : ''}`} aria-pressed={filter === s} style={filter === s ? { background: 'var(--ink)', color: 'var(--ink-fg)' } : undefined} onClick={() => setFilter(s)}>{s}{s !== 'all' && <span className="mono" style={{ marginLeft: 6, opacity: .6 }}>{tasks.filter((t) => t.state === s).length}</span>}</button>)}
      </div>
      {shown.length === 0 ? <Empty title={tasks.length ? 'No tasks in this state' : 'No tasks yet'} action={!tasks.length ? <Button variant="primary" onClick={() => setCreating(true)}>Create a task</Button> : undefined}>{tasks.length ? 'Try another filter.' : 'Describe the work, pick an agent, and watch each step in the trace.'}</Empty> : (
        <div className="panel"><table className="table"><thead><tr><th>Task</th><th>State</th><th className="hide-sm">Agent</th><th className="hide-sm">Repo</th><th>Updated</th></tr></thead><tbody>
          {shown.map((t) => <tr key={t.id} className="click" onClick={() => nav(`/app/tasks/${t.id}`)}>
            <td style={{ fontWeight: 500 }}>{t.title}{t.stateDetail && <div className="mute trunc" style={{ fontSize: 12.5, fontWeight: 400, maxWidth: 420 }}>{t.stateDetail}</div>}</td>
            <td><span className="row"><StatusDot status={t.state} /><span>{t.state}</span>{t.state === 'running' && <Dots />}</span></td>
            <td className="hide-sm dim">{agents.find((a) => a.id === t.agentId)?.name ?? '—'}</td><td className="hide-sm mono dim">{t.repo ? `${t.repo.owner}/${t.repo.name}` : '—'}</td><td className="mute">{timeAgo(t.updatedAt)}</td></tr>)}
        </tbody></table></div>
      )}
      {creating && <TaskForm ws={ws.id} onClose={close} onCreated={(t) => nav(`/app/tasks/${t.id}`)} />}
    </div>
  );
}

function Chain({ t, agent }: { t: Task & Doc; agent?: Agent }) {
  const { ws } = useActiveWorkspace();
  const tools = t.trace.tools; const files = t.trace.files;
  const cell = (label: string, body: React.ReactNode, on: boolean) => <div style={{ flex: '1 1 150px', padding: '12px 14px', borderRight: '1px solid var(--line)', opacity: on ? 1 : .45, minWidth: 0 }}><div className="eyebrow" style={{ marginBottom: 6 }}>{label}</div><div style={{ fontSize: 13.5, overflowWrap: 'anywhere' }}>{body}</div></div>;
  return (
    <div className="panel" style={{ display: 'flex', flexWrap: 'wrap' }} aria-label="Task chain">
      {cell('Task', t.title, true)}{cell('Workspace', ws?.name ?? '—', true)}{cell('Repo', t.repo ? `${t.repo.owner}/${t.repo.name}` : 'None', !!t.repo)}
      {cell('MCP & tools', tools.length ? tools.map((x) => `${x.server} · ${x.name.split('__').pop()} ×${x.count}`).join(', ') : agent ? 'None used yet' : '—', tools.length > 0)}
      {cell('Files', files.length ? `${files.length} touched` : 'None', files.length > 0)}
      {cell('Result', t.state === 'completed' ? 'Ready' : t.state === 'failed' ? 'Failed' : 'Pending', t.state === 'completed')}
    </div>
  );
}

export function TaskDetail() {
  const { id } = useParams(); const nav = useNavigate(); const store = useStore(); const { runtime } = useRuntime(); const toast = useToast();
  const t = useDoc<Task & Doc>('tasks', id); const agent = useDoc<Agent & Doc>('agents', t?.agentId);
  const all = useDocs<AgentEvent & Doc>('events');
  const events = useMemo(() => all.filter((e) => e.taskId === id).sort((a, b) => a.ts - b.ts), [all, id]);
  const [del, setDel] = useState(false);
  if (!t) return <div className="page"><Empty title="Task not found" action={<Link to="/app/tasks"><Button>Back to tasks</Button></Link>} /></div>;
  const active = ['running', 'waiting', 'queued'].includes(t.state);
  const run = () => { if (!agent) { toast('The agent for this task no longer exists', 'bad'); return; } runtime.enqueue(agent.id, prompt(t), t.id).catch((e) => toast((e as Error).message, 'bad')); };
  const stop = () => { if (!runtime.cancelQueued(t.id) && agent) runtime.stop(agent.id); };
  return (
    <div className="page">
      <div className="page-h"><div className="grow"><div className="mute" style={{ fontSize: 13 }}><Link to="/app/tasks" className="link">Tasks</Link> / {t.title}</div><h1>{t.title}</h1>
        <div className="row wrap sub" style={{ gap: 14 }}><StateBadge s={t.state} />{t.stateDetail && <span>{t.stateDetail}</span>}{t.startedAt && <span className="mono">{dur(t.startedAt, t.finishedAt)}</span>}</div></div>
        <div className="row wrap">
          {active ? <Button onClick={stop}>{t.state === 'queued' ? 'Cancel' : 'Stop'}</Button> : <Button variant="primary" onClick={run}>{t.state === 'completed' ? 'Run again' : t.state === 'failed' ? 'Retry' : 'Run'}</Button>}
          {agent && <Link to={`/app/agents/${agent.id}`}><Button>Open conversation</Button></Link>}
          <Button variant="danger" disabled={active} onClick={() => setDel(true)}>Delete</Button>
        </div></div>
      <Chain t={t} agent={agent} />
      {t.description && <Panel title="Details"><div className="dim" style={{ whiteSpace: 'pre-wrap' }}>{t.description}</div></Panel>}
      {t.trace.result && <Panel title="Result"><div className="msg-ai"><Markdown text={t.trace.result} /></div></Panel>}
      {t.trace.files.length > 0 && <Panel title="Files" flush><table className="table"><tbody>{t.trace.files.map((f, i) => <tr key={i}><td className="mono">{f.path}</td><td><Badge tone={f.op === 'read' ? undefined : 'warn'}>{f.op}</Badge></td><td className="mono dim">{f.repo ?? 'local'}</td></tr>)}</tbody></table></Panel>}
      <Panel title="Timeline" flush>
        {events.length === 0 ? <div className="panel-b mute">Nothing recorded yet.</div> : (
          <table className="table"><tbody>{events.map((e) => <tr key={e.id}><td className="mono mute" style={{ width: 90 }}>{new Date(e.ts).toLocaleTimeString()}</td><td className="mono dim" style={{ width: 100 }}>{e.kind}</td><td className="trunc" style={{ maxWidth: 520 }}>{e.tool ? <span className="mono">{e.tool}</span> : null} {e.text?.slice(0, 160)}</td></tr>)}</tbody></table>
        )}
      </Panel>
      {del && <ConfirmDialog danger title="Delete task" confirmLabel="Delete" body="Delete this task and its recorded timeline?" onConfirm={() => { for (const e of events) store.remove('events', e.id); store.remove('tasks', t.id); nav('/app/tasks'); }} onClose={() => setDel(false)} />}
    </div>
  );
}
