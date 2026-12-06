import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Dialog, Empty, Field, Icon, PageHead, Panel, Status } from '../ui';
import { useCollection, useRecord } from '../lib/store';
import { useWorkspaceData } from './hooks';
import { useServices } from './services';
import { relTime, timeFmt } from '../lib/ids';

export function TasksPage() {
  const { tasks, agents } = useWorkspaceData(); const { runtime } = useServices(); const [sp, setSp] = useSearchParams(); const nav = useNavigate();
  const [f, setF] = useState({ agentId: '', title: '', description: '' }); const [err, setErr] = useState(''); const [filter, setFilter] = useState('all');
  const sorted = [...tasks].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).filter((t) => filter === 'all' || t.status === filter);
  const create = () => {
    const agentId = f.agentId || agents[0]?.id; if (!agentId) return setErr('Create an agent first.'); if (!f.title.trim()) return setErr('Title is required.');
    const t = runtime.startTask(agentId, f.title.trim(), f.description.trim() || f.title.trim()); setSp({}); nav(`/app/tasks/${t.id}`);
  };
  return <div className="page">
    <PageHead title="Tasks" sub="Units of work an agent runs. Each task shows what it touched."><button className="btn primary" disabled={!agents.length} onClick={() => setSp({ new: '1' })}><Icon name="plus" />New task</button></PageHead>
    <Panel flush title={<select className="select" style={{ width: 140 }} aria-label="Status filter" value={filter} onChange={(e) => setFilter(e.target.value)}><option value="all">All statuses</option>{['Queued', 'Running', 'Waiting', 'Blocked', 'Completed', 'Failed'].map((s) => <option key={s}>{s}</option>)}</select>}>
      {!sorted.length ? <Empty title={tasks.length ? 'No tasks match' : 'No tasks yet'} action={agents.length ? <button className="btn primary" onClick={() => setSp({ new: '1' })}>New task</button> : <Link className="btn primary" to="/app/agents?new=1">Create an agent first</Link>}>Tasks also appear when you message an agent.</Empty> :
        <table className="table"><thead><tr><th>Task</th><th>Agent</th><th>Status</th><th>Created</th></tr></thead><tbody>{sorted.map((t) => <tr key={t.id} className="click" onClick={() => nav(`/app/tasks/${t.id}`)}><td className="truncate" style={{ maxWidth: 380 }}>{t.title}</td><td>{agents.find((a) => a.id === t.agentId)?.name ?? '—'}</td><td><Status status={t.status} /></td><td className="muted">{relTime(t.createdAt)}</td></tr>)}</tbody></table>}
    </Panel>
    {sp.get('new') === '1' && <Dialog title="New task" onClose={() => setSp({})} foot={<><button className="btn" onClick={() => setSp({})}>Cancel</button><button className="btn primary" onClick={create}>Run task</button></>}>
      <Field label="Agent"><select className="select" value={f.agentId || agents[0]?.id} onChange={(e) => setF({ ...f, agentId: e.target.value })}>{agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
      <Field label="Title"><input className="input" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} autoFocus /></Field>
      <Field label="Instructions" hint="Defaults to the title."><textarea className="textarea" rows={4} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>{err && <div className="err">{err}</div>}</Dialog>}
  </div>;
}

export function TaskDetail() {
  const { id } = useParams(); const task = useRecord('tasks', id); const { runtime } = useServices();
  const agent = useRecord('agents', task?.agentId); const ws = useRecord('workspaces', task?.workspaceId);
  const msgs = useCollection('messages').filter((m) => m.taskId === id).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  if (!task) return <Empty title="Task not found" action={<Link className="btn" to="/app/tasks">Back to tasks</Link>} />;
  const mcpTools = task.toolsUsed.filter((t) => t.includes('/')); const files = task.files;
  const active = ['Running', 'Waiting', 'Queued'].includes(task.status);
  const stage = (on: boolean, done: boolean) => `pipe ${done ? 'done' : on ? 'on' : ''}`;
  return <div className="page">
    <PageHead title={task.title} sub={<span className="row"><Status status={task.status} />{task.startedAt && <span className="muted">started {relTime(task.startedAt)}</span>}</span>}>
      {['Failed', 'Blocked', 'Completed'].includes(task.status) && <button className="btn" onClick={() => runtime.retry(task.id)}><Icon name="refresh" />Run again</button>}
      {active && agent && <button className="btn danger" onClick={() => runtime.stop(agent.id)}><Icon name="stop" />Stop</button>}
    </PageHead>
    <Panel title="Pipeline"><div className="pipeline">
      <div className={stage(true, true)}><div className="k">Task</div><div className="v">{task.title}</div></div>
      <div className={stage(true, true)}><div className="k">Workspace</div><div className="v">{ws?.name ?? '—'}</div></div>
      <div className={stage(!!task.repo, !!task.repo)}><div className="k">Repository</div><div className="v">{task.repo ? `${task.repo.owner}/${task.repo.name}` : 'none'}</div></div>
      <div className={stage(active && mcpTools.length > 0, mcpTools.length > 0)}><div className="k">MCP tools</div><div className="v">{mcpTools.length ? [...new Set(mcpTools)].join(', ') : 'none used'}</div></div>
      <div className={stage(active && files.length > 0, files.length > 0)}><div className="k">Files</div><div className="v">{files.length ? `${files.length} touched` : 'none'}</div></div>
      <div className={stage(active, task.status === 'Completed')}><div className="k">Result</div><div className="v">{task.status === 'Completed' ? 'Completed' : task.status === 'Failed' ? 'Failed' : active ? 'In progress' : task.status}</div></div>
    </div></Panel>
    {task.error && <div className={`callout ${task.status === 'Failed' ? 'danger' : 'warn'}`}>{task.error}</div>}
    <div className="grid2">
      <Panel title="Result" solid>{task.result ? <div style={{ whiteSpace: 'pre-wrap' }}>{task.result}</div> : <div className="muted">No result yet.</div>}</Panel>
      <Panel title="Files touched" flush>{!files.length ? <Empty title="No files">Files read or written by the agent are listed here.</Empty> : <table className="table"><tbody>{files.map((f, i) => <tr key={i}><td className="mono">{f.path || '/'}</td><td className="muted">{f.op}</td></tr>)}</tbody></table>}</Panel>
    </div>
    <Panel title="Transcript" flush><div className="feed">{msgs.map((m) => <div key={m.id} className="ev" style={{ gridTemplateColumns: '64px 90px 1fr' }}><span className="t">{timeFmt(m.createdAt)}</span><span className="ty">{m.kind === 'text' ? m.role : m.kind}</span><span style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{m.kind === 'tool_call' ? `${m.toolName} ${JSON.stringify(m.toolInput)}` : m.content.slice(0, 600)}</span></div>)}{!msgs.length && <div className="muted" style={{ padding: 12 }}>Empty.</div>}</div></Panel>
  </div>;
}
