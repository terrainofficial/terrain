import { Link } from 'react-router-dom';
import { Empty, PageHead, Panel, Stat, Status } from '../ui';
import { useWorkspaceData } from './hooks';
import { useServices } from './services';
import { useMcp } from '../lib/mcp';
import { relTime } from '../lib/ids';
import { ActivityFeed } from './Activity';

export function Overview() {
  const { ws, agents, tasks, servers, approvals, activity } = useWorkspaceData();
  const { mcp } = useServices(); useMcp(mcp);
  const connected = servers.filter((s) => mcp.get(s.id).state === 'connected').length;
  const running = agents.filter((a) => ['Running', 'Thinking', 'Waiting'].includes(a.status)).length;
  const pending = approvals.filter((a) => a.status === 'pending').length;
  if (!ws) return <Empty title="No workspace yet" action={<Link className="btn primary" to="/app/workspaces?new=1">Create workspace</Link>}>Workspaces hold agents, MCP servers and repositories.</Empty>;
  return <div className="page">
    <PageHead title={ws.name} sub={ws.description || 'Workspace overview'}><Link className="btn" to="/app/tasks?new=1">New task</Link><Link className="btn primary" to="/app/agents?new=1">New agent</Link></PageHead>
    <div className="grid4">
      <Stat n={agents.length} l="Agents" sub={`${running} active`} />
      <Stat n={tasks.filter((t) => ['Running', 'Queued', 'Waiting', 'Blocked'].includes(t.status)).length} l="Open tasks" sub={`${tasks.filter((t) => t.status === 'Completed').length} completed`} />
      <Stat n={`${connected}/${servers.length}`} l="MCP connected" />
      <Stat n={pending} l="Approvals pending" sub={pending ? <Link to="/app/approvals">Review</Link> : 'Nothing waiting'} />
    </div>
    <div className="grid2">
      <Panel title="Agents" actions={<Link to="/app/agents" className="muted">All</Link>} flush>
        {agents.length === 0 ? <Empty title="No agents in this workspace" action={<Link className="btn primary" to="/app/agents?new=1">Create agent</Link>}>An agent is a model plus instructions, tools and permissions.</Empty>
          : <table className="table"><tbody>{agents.map((a) => <tr key={a.id} className="click"><td><Link to={`/app/agents/${a.id}`}>{a.name}</Link></td><td><Status status={a.status} detail={a.statusDetail} /></td><td className="muted mono">{a.model}</td></tr>)}</tbody></table>}
      </Panel>
      <Panel title="Recent tasks" actions={<Link to="/app/tasks" className="muted">All</Link>} flush>
        {tasks.length === 0 ? <Empty title="No tasks yet">Tasks are created when you message an agent.</Empty>
          : <table className="table"><tbody>{[...tasks].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 6).map((t) => <tr key={t.id} className="click"><td className="truncate" style={{ maxWidth: 260 }}><Link to={`/app/tasks/${t.id}`}>{t.title}</Link></td><td><Status status={t.status} /></td><td className="muted">{relTime(t.createdAt)}</td></tr>)}</tbody></table>}
      </Panel>
    </div>
    <Panel title="Activity" actions={<Link to="/app/activity" className="muted">Timeline</Link>} flush><ActivityFeed events={activity.slice(0, 10)} /></Panel>
  </div>;
}
