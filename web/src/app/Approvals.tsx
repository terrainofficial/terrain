import { CAPABILITIES } from '@terrain/shared';
import { Badge, Empty, PageHead, Panel } from '../ui';
import { useWorkspaceData, useServices } from './hooks';
import { relTime } from '../lib/ids';
import { useCollection } from '../lib/store';

export function ApprovalsPage() {
  const { approvals } = useWorkspaceData(); const { runtime } = useServices(); const agents = useCollection('agents');
  const sorted = [...approvals].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const name = (id: string) => agents.find((a) => a.id === id)?.name ?? 'deleted agent';
  return <div className="page">
    <PageHead title="Approvals" sub="Requests from agents that need your decision. History is kept locally." />
    <Panel flush>
      {!sorted.length ? <Empty title="No approval requests">When an agent needs permission it appears here and in a dialog.</Empty> :
        <table className="table"><thead><tr><th>Agent</th><th>Request</th><th>Capability</th><th>Status</th><th>When</th><th /></tr></thead><tbody>
          {sorted.map((a) => <tr key={a.id}><td>{name(a.agentId)}</td><td className="truncate" style={{ maxWidth: 360 }}>{a.summary}</td><td className="muted">{CAPABILITIES.find((c) => c.id === a.capability)?.label}</td>
            <td><Badge tone={a.status === 'pending' ? 'warn' : a.status === 'denied' || a.status === 'cancelled' ? 'danger' : 'ok'}>{a.status.replace('_', ' ')}</Badge></td><td className="muted">{relTime(a.createdAt)}</td>
            <td>{a.status === 'pending' && <span className="row"><button className="btn sm danger" onClick={() => runtime.resolveApproval(a.id, 'denied')}>Deny</button><button className="btn sm" onClick={() => runtime.resolveApproval(a.id, 'allowed_once')}>Allow once</button><button className="btn sm primary" onClick={() => runtime.resolveApproval(a.id, 'always_allowed')}>Always</button></span>}</td></tr>)}
        </tbody></table>}
    </Panel>
  </div>;
}
