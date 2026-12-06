import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import type { EventKind } from '@terrain/shared';
import { useAgents, useEvents } from '../../data/hooks';
import { useActiveWorkspace } from '../workspace';
import { Badge, Empty, Select } from '../../ui';

const KINDS: { id: EventKind | 'all'; label: string }[] = [
  { id: 'all', label: 'Everything' }, { id: 'user', label: 'Messages you sent' }, { id: 'assistant', label: 'Agent replies' }, { id: 'tool_call', label: 'Tool calls' },
  { id: 'approval', label: 'Approvals' }, { id: 'file', label: 'File changes' }, { id: 'mcp', label: 'MCP' }, { id: 'error', label: 'Errors' },
];

export function Activity() {
  const { ws } = useActiveWorkspace(); const events = useEvents(ws?.id); const agents = useAgents(ws?.id);
  const [kind, setKind] = useState<EventKind | 'all'>('all'); const [agent, setAgent] = useState('');
  const shown = useMemo(() => events.filter((e) => e.kind !== 'tool_result' && (kind === 'all' || e.kind === kind) && (!agent || e.agentId === agent)).reverse().slice(0, 300), [events, kind, agent]);
  const groups = useMemo(() => { const m = new Map<string, typeof shown>(); for (const e of shown) { const d = new Date(e.ts).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' }); m.set(d, [...(m.get(d) ?? []), e]); } return [...m]; }, [shown]);
  return (
    <div className="page">
      <div className="page-h"><div className="grow"><h1>Activity</h1><div className="sub">Everything agents did in this workspace, newest first.</div></div>
        <Select aria-label="Filter by type" style={{ width: 200 }} value={kind} onChange={(e) => setKind(e.target.value as EventKind | 'all')}>{KINDS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}</Select>
        <Select aria-label="Filter by agent" style={{ width: 180 }} value={agent} onChange={(e) => setAgent(e.target.value)}><option value="">All agents</option>{agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</Select></div>
      {groups.length === 0 ? <Empty title="No activity">Messages, tool calls, approvals and errors show up here.</Empty> : groups.map(([day, list]) => (
        <section key={day}><div className="eyebrow" style={{ marginBottom: 10 }}>{day}</div>
          <div className="panel"><table className="table"><tbody>{list.map((e) => (
            <tr key={e.id}><td className="mono mute" style={{ width: 80 }}>{new Date(e.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</td>
              <td style={{ width: 110 }}><Badge tone={e.kind === 'error' ? 'bad' : e.kind === 'approval' ? 'warn' : undefined}>{e.kind.replace('_', ' ')}</Badge></td>
              <td className="dim hide-sm" style={{ width: 140 }}>{e.agentId ? <Link className="link" to={`/app/agents/${e.agentId}`}>{agents.find((a) => a.id === e.agentId)?.name ?? 'Agent'}</Link> : ''}</td>
              <td className="trunc" style={{ maxWidth: 520 }}>{e.tool && <span className="mono">{e.tool} </span>}{(e.text ?? '').slice(0, 200)}</td></tr>))}</tbody></table></div></section>
      ))}
    </div>
  );
}
