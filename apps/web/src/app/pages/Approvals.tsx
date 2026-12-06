import { useApprovals } from '../../data/hooks';
import { useActiveWorkspace } from '../workspace';
import { Badge, Empty, Panel, timeAgo } from '../../ui';
import { ApprovalButtons } from './Chat';
import { useAgents } from '../../data/hooks';

export function Approvals() {
  const { ws } = useActiveWorkspace();
  const list = useApprovals(ws?.id); const agents = useAgents(ws?.id);
  const name = (id: string) => agents.find((a) => a.id === id)?.name ?? 'Agent';
  const pending = list.filter((a) => a.state === 'pending'); const done = list.filter((a) => a.state !== 'pending');
  return (
    <div className="page">
      <div className="page-h"><div className="grow"><h1>Approvals</h1><div className="sub">Agents ask here before they change anything. “Always allow” adds a scoped rule to that agent only.</div></div></div>
      <Panel title={`Pending · ${pending.length}`} flush>
        {pending.length === 0 ? <div className="panel-b"><Empty title="Nothing waiting">When an agent needs permission, it appears here and in the conversation.</Empty></div> : pending.map((a) => (
          <div key={a.id} className="panel-b" style={{ borderBottom: '1px solid var(--line)' }}><div className="col">
            <div className="row"><Badge tone="warn">{a.category}</Badge><strong className="grow">{a.summary}</strong><span className="mute">{name(a.agentId)} · {timeAgo(a.createdAt)}</span></div>
            {a.scope && <div className="dim">Scope: <span className="mono">{a.scope}</span></div>}
            <pre className="mono" style={{ margin: 0, padding: 10, background: 'var(--bg-2)', fontSize: 12, maxHeight: 140, overflow: 'auto', whiteSpace: 'pre-wrap' }}>{a.argsPreview}</pre>
            <div className="row wrap"><ApprovalButtons id={a.id} size="sm" /></div>
          </div></div>
        ))}
      </Panel>
      <Panel title="History" flush>
        {done.length === 0 ? <div className="panel-b mute">No decisions yet.</div> : (
          <table className="table"><thead><tr><th>Action</th><th>Agent</th><th>Decision</th><th>When</th></tr></thead><tbody>{done.slice(0, 100).map((a) => (
            <tr key={a.id}><td className="trunc" style={{ maxWidth: 380 }}>{a.summary}</td><td className="dim">{name(a.agentId)}</td>
              <td><Badge tone={a.state === 'denied' || a.state === 'expired' ? 'bad' : 'ok'}>{a.state.replace('_', ' ')}</Badge></td><td className="mute">{timeAgo(a.decidedAt ?? a.updatedAt)}</td></tr>))}</tbody></table>
        )}
      </Panel>
    </div>
  );
}
