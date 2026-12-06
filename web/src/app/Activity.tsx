import { useState } from 'react';
import type { ActivityEvent } from '@terrain/shared';
import { Empty, PageHead, Panel, download } from '../ui';
import { useWorkspaceData } from './hooks';
import { timeFmt } from '../lib/ids';

const tone = (t: ActivityEvent['type']) => (/failed|error/.test(t) ? 'bad' : /approval\.requested/.test(t) ? 'warn' : /completed|connected$/.test(t) ? 'good' : '');
export function ActivityFeed({ events }: { events: ActivityEvent[] }) {
  if (!events.length) return <Empty title="No activity yet">Agent, task, MCP and approval events appear here as they happen.</Empty>;
  return <div className="feed" role="log">{events.map((e) => <div key={e.id} className={`ev ${tone(e.type)}`}><span className="t">{timeFmt(e.createdAt)}</span><span className="ty">{e.type}</span><span>{e.message}</span></div>)}</div>;
}
export function ActivityPage() {
  const { activity, agents } = useWorkspaceData();
  const [type, setType] = useState('all'); const [agent, setAgent] = useState('all'); const [q, setQ] = useState('');
  const types = [...new Set(activity.map((a) => a.type.split('.')[0]!))];
  const shown = activity.filter((a) => (type === 'all' || a.type.startsWith(type)) && (agent === 'all' || a.agentId === agent) && (!q || a.message.toLowerCase().includes(q.toLowerCase())));
  return <div className="page">
    <PageHead title="Activity" sub="Everything the runtime recorded for this workspace, newest first."><button className="btn" disabled={!shown.length} onClick={() => download('terrain-activity.json', shown)}>Export JSON</button></PageHead>
    <Panel flush title={<span className="row"><select className="select" style={{ width: 130 }} value={type} onChange={(e) => setType(e.target.value)} aria-label="Type"><option value="all">All types</option>{types.map((t) => <option key={t}>{t}</option>)}</select>
      <select className="select" style={{ width: 150 }} value={agent} onChange={(e) => setAgent(e.target.value)} aria-label="Agent"><option value="all">All agents</option>{agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
      <input className="input" style={{ width: 200 }} placeholder="Filter…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Filter" /></span>}>
      <ActivityFeed events={shown.slice(0, 400)} />
    </Panel>
  </div>;
}
