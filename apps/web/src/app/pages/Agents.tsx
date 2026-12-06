import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAgents, useStore } from '../../data/hooks';
import { useActiveWorkspace } from '../workspace';
import { AgentForm } from '../AgentForm';
import { Badge, Button, Empty, StatusDot, timeAgo } from '../../ui';

export function Agents() {
  const { ws } = useActiveWorkspace();
  const agents = useAgents(ws?.id);
  const store = useStore();
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const [creating, setCreating] = useState(!!params.get('new'));
  const close = () => { setCreating(false); if (params.has('new')) { params.delete('new'); setParams(params, { replace: true }); } };
  if (!ws) return null;
  return (
    <div className="page">
      <div className="page-h"><div className="grow"><h1>Agents</h1><div className="sub">Each agent has a model, tools and its own permission policy.</div></div><Button variant="primary" onClick={() => setCreating(true)}>New agent</Button></div>
      {agents.length === 0 ? (
        <Empty title="No agents yet" action={<Button variant="primary" onClick={() => setCreating(true)}>Create your first agent</Button>}>An agent is a model with tools. You will talk to it here, and it asks before it changes anything.</Empty>
      ) : (
        <div className="panel"><table className="table"><thead><tr><th>Agent</th><th>Status</th><th className="hide-sm">Model</th><th className="hide-sm">Tools</th><th>Updated</th></tr></thead><tbody>
          {agents.map((a) => (
            <tr key={a.id} className="click" onClick={() => nav(`/app/agents/${a.id}`)}>
              <td><Link to={`/app/agents/${a.id}`} onClick={(e) => e.stopPropagation()} style={{ fontWeight: 500 }}>{a.name}</Link></td>
              <td><StatusDot status={a.status} label /></td>
              <td className="hide-sm mono dim">{a.model}</td>
              <td className="hide-sm"><div className="row wrap" style={{ gap: 4 }}>{[...a.nativeServers, ...a.mcpServerIds.map(() => 'mcp')].slice(0, 4).map((t, i) => <Badge key={i}>{t}</Badge>)}</div></td>
              <td className="mute">{timeAgo(a.updatedAt)}</td>
            </tr>
          ))}
        </tbody></table></div>
      )}
      {creating && <AgentForm ws={ws.id} onClose={close} onSaved={(a) => { nav(`/app/agents/${a.id}`); void store; }} />}
    </div>
  );
}
