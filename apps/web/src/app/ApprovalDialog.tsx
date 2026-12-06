import { useState } from 'react';
import { useAgents, useApprovals } from '../data/hooks';
import { Dialog, Badge } from '../ui';
import { ApprovalButtons } from './pages/Chat';

/** The permission prompt: appears for the oldest pending approval, anywhere in the app. */
export function ApprovalDialog() {
  const all = useApprovals(); const agents = useAgents();
  const [snoozed, setSnoozed] = useState<string | null>(null);
  const a = all.filter((x) => x.state === 'pending').sort((x, y) => x.createdAt - y.createdAt)[0];
  if (!a || a.id === snoozed) return null;
  const agent = agents.find((g) => g.id === a.agentId);
  return (
    <Dialog title="Permission needed" dismissable onClose={() => setSnoozed(a.id)} footer={<ApprovalButtons id={a.id} />}>
      <div><strong>{agent?.name ?? 'An agent'}</strong> wants to:</div>
      <div style={{ fontSize: 18, letterSpacing: '-0.02em' }}>{a.summary}</div>
      <dl className="perm-meta"><dt>Capability</dt><dd><Badge tone="warn">{a.category}</Badge></dd><dt>Tool</dt><dd className="mono">{a.tool}</dd>{a.scope && <><dt>Scope</dt><dd className="mono">{a.scope}</dd></>}</dl>
      <pre className="mono" style={{ margin: 0, padding: 10, background: 'var(--bg-2)', fontSize: 12, maxHeight: 180, overflow: 'auto', whiteSpace: 'pre-wrap' }}>{a.argsPreview}</pre>
      <div className="mute" style={{ fontSize: 12.5 }}>Deny stops this action. Allow once runs it this time. Always allow adds a rule for this tool{a.scope ? ' and scope' : ''} on this agent. Closing this window leaves the agent waiting.</div>
    </Dialog>
  );
}
