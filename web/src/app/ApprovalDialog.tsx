import type { Approval } from '@terrain/shared';
import { CAPABILITIES } from '@terrain/shared';
import { Dialog, Badge } from '../ui';
import { useServices } from './services';
import { useRecord } from '../lib/store';

export function ApprovalDialog({ approval, queued }: { approval: Approval; queued: number }) {
  const { runtime } = useServices();
  const agent = useRecord('agents', approval.agentId);
  const cap = CAPABILITIES.find((c) => c.id === approval.capability);
  const live = runtime.isRunning(approval.agentId);
  return <Dialog title="Permission request" dismissable={false} onClose={() => {}} foot={<>
    <button className="btn danger" onClick={() => runtime.resolveApproval(approval.id, 'denied')}>DENY</button>
    <button className="btn" onClick={() => runtime.resolveApproval(approval.id, 'allowed_once')}>ALLOW ONCE</button>
    <button className="btn primary" onClick={() => runtime.resolveApproval(approval.id, 'always_allowed')}>ALWAYS ALLOW</button>
  </>}>
    <div className="stack">
      <div><b>{agent?.name ?? 'An agent'}</b> wants to:</div>
      <div className="pre" style={{ fontSize: 13 }}>{approval.summary}</div>
      <dl className="kv"><dt>Capability</dt><dd>{cap?.label ?? approval.capability}</dd><dt>Resource</dt><dd className="mono">{approval.resource || '/'}</dd></dl>
      {approval.detail && <details><summary className="muted">Request details</summary><pre className="pre">{approval.detail}</pre></details>}
      <div className="hint">“Always allow” adds a rule for <span className="mono">{approval.resource || '*'}</span> to this agent’s permissions. You can remove it in the agent’s Permissions tab.</div>
      {!live && <Badge tone="warn">The agent is no longer running — your answer is recorded but nothing will continue</Badge>}
      {queued > 1 && <div className="hint">{queued - 1} more waiting</div>}
    </div>
  </Dialog>;
}
