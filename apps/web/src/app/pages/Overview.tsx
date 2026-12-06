import { Link } from 'react-router-dom';
import { useAgents, useApprovals, useEvents, useMcpConfigs, useTasks } from '../../data/hooks';
import { useActiveWorkspace } from '../workspace';
import { useWorld } from '../../world/WorldProvider';
import { Button, Empty, Panel, StatusDot, timeAgo } from '../../ui';
import { AGENT_STATUSES, TASK_STATES } from '@terrain/shared';

export function Overview() {
  const { ws } = useActiveWorkspace();
  const agents = useAgents(ws?.id), tasks = useTasks(ws?.id), approvals = useApprovals(ws?.id), mcp = useMcpConfigs(ws?.id);
  const events = useEvents(ws?.id);
  const { env } = useWorld();
  const pending = approvals.filter((a) => a.state === 'pending');
  const count = <T extends string>(xs: { [k: string]: unknown }[], key: string, v: T) => xs.filter((x) => x[key] === v).length;
  const fresh = agents.length === 0;

  return (
    <div className="page">
      <div className="page-h"><div className="grow"><h1>Overview</h1><div className="sub">{ws?.name}</div></div>
        <Link to="/app/agents?new=1"><Button variant="primary">New agent</Button></Link></div>

      {fresh && (
        <Panel title="Your workspace is ready." glass>
          <div className="col">
            <p className="dim">Create an agent, connect an MCP server and give it a task. Everything is saved on this device first.</p>
            <ol className="dim" style={{ margin: 0, paddingLeft: 20, lineHeight: 1.9 }}>
              <li><Link to="/app/settings#providers">Add a model provider key</Link> (stored encrypted on this device).</li>
              <li><Link to="/app/agents?new=1">Create an agent</Link>.</li>
              <li><Link to="/app/mcp?new=1">Connect an MCP server</Link> (optional).</li>
              <li><Link to="/app/tasks?new=1">Start a task</Link>.</li>
            </ol>
          </div>
        </Panel>
      )}

      <div className="grid-3">
        <Panel title="Agents" actions={<Link to="/app/agents">View</Link>}>
          <div className="col" style={{ gap: 6 }}>
            {AGENT_STATUSES.map((s) => <div key={s} className="row"><StatusDot status={s} /><span className="grow dim">{s}</span><span className="mono">{count(agents as never, 'status', s)}</span></div>)}
          </div>
        </Panel>
        <Panel title="Tasks" actions={<Link to="/app/tasks">View</Link>}>
          <div className="col" style={{ gap: 6 }}>
            {TASK_STATES.map((s) => <div key={s} className="row"><StatusDot status={s} /><span className="grow dim">{s}</span><span className="mono">{count(tasks as never, 'state', s)}</span></div>)}
          </div>
        </Panel>
        <Panel title="Needs you" actions={<Link to="/app/approvals">View</Link>}>
          {pending.length === 0 ? <p className="dim">No pending approvals.</p> : (
            <div className="col">{pending.slice(0, 4).map((a) => <div key={a.id}><div className="trunc">{a.summary}</div><div className="mute mono" style={{ fontSize: 11.5 }}>{a.category} · {timeAgo(a.createdAt)}</div></div>)}</div>
          )}
          <hr style={{ border: 0, borderTop: '1px solid var(--line)', margin: '12px 0' }} />
          <div className="row"><span className="grow dim">MCP servers</span><span className="mono">{mcp.filter((m) => m.enabled).length}/{mcp.length}</span></div>
        </Panel>
      </div>

      <div className="grid-2">
        <Panel title="Recent activity" actions={<Link to="/app/activity">All</Link>} flush>
          {events.length === 0 ? <div className="panel-b"><Empty title="Nothing yet">Agent messages, tool calls and approvals appear here as they happen.</Empty></div> : (
            <table className="table"><tbody>{events.slice(-8).reverse().map((e) => (
              <tr key={e.id}><td className="mono mute" style={{ width: 90 }}>{timeAgo(e.ts)}</td><td className="mono dim" style={{ width: 90 }}>{e.kind}</td><td className="trunc" style={{ maxWidth: 360 }}>{e.text ?? e.tool ?? ''}</td></tr>
            ))}</tbody></table>
          )}
        </Panel>
        <Panel title="The world right now">
          {env ? (
            <div className="col" style={{ gap: 6 }}>
              <div className="row"><span className="dim grow">Phase</span><span>{env.label}</span></div>
              <div className="row"><span className="dim grow">Sun altitude</span><span className="mono">{env.sunAlt.toFixed(1)}°</span></div>
              <div className="row"><span className="dim grow">Moon</span><span>{env.moonPhase} · {Math.round(env.moonIllumination * 100)}%</span></div>
              <div className="row"><span className="dim grow">Place</span><span>{env.place.label}</span></div>
              <p className="mute" style={{ fontSize: 12 }}>Computed from your clock and {env.place.source === 'timezone' ? 'timezone' : 'approximate location'}. Adjust in Settings.</p>
            </div>
          ) : <p className="dim">The world view is not running (WebGL unavailable or still loading).</p>}
        </Panel>
      </div>
    </div>
  );
}
