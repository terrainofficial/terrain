import type { Capability, Decision, PermissionPolicy, PermissionRule } from './domain';

export const CAPABILITIES: { id: Capability; label: string; description: string; needsBridge?: boolean }[] = [
  { id: 'fs.read', label: 'Filesystem — read', description: 'Read files inside the folder you granted to the workspace.' },
  { id: 'fs.write', label: 'Filesystem — write', description: 'Create or modify files inside the granted folder.' },
  { id: 'terminal.exec', label: 'Terminal commands', description: 'Run shell commands. Needs the local Terrain Bridge.', needsBridge: true },
  { id: 'network.fetch', label: 'Network access', description: 'Fetch URLs from the open internet.' },
  { id: 'github.read', label: 'GitHub — read', description: 'Read repositories, issues, pull requests and files you can access.' },
  { id: 'github.write', label: 'GitHub — write', description: 'Comment on or create issues and pull request activity.' },
  { id: 'mcp.tool', label: 'MCP tools', description: 'Call tools exposed by connected MCP servers.' },
  { id: 'external.api', label: 'External APIs', description: 'Call other third-party APIs on your behalf.' },
];

export function defaultPolicy(): PermissionPolicy {
  return {
    defaults: {
      'fs.read': 'ask', 'fs.write': 'ask', 'terminal.exec': 'deny', 'network.fetch': 'ask',
      'github.read': 'allow', 'github.write': 'ask', 'mcp.tool': 'ask', 'external.api': 'ask',
    },
    rules: [],
  };
}

export function globMatch(pattern: string, value: string): boolean {
  if (pattern === '*') return true;
  const re = new RegExp('^' + pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$');
  return re.test(value);
}

export interface PermissionRequest { capability: Capability; resource: string }
export interface Evaluation { decision: Decision; rule?: PermissionRule; reason: 'rule' | 'default' }

/** deny rules beat allow rules; allow rules beat the default; otherwise the capability default applies. */
export function evaluate(policy: PermissionPolicy, req: PermissionRequest): Evaluation {
  const matching = policy.rules.filter((r) => r.capability === req.capability && globMatch(r.resource, req.resource));
  const deny = matching.find((r) => r.decision === 'deny');
  if (deny) return { decision: 'deny', rule: deny, reason: 'rule' };
  const allow = matching.find((r) => r.decision === 'allow');
  if (allow) return { decision: 'allow', rule: allow, reason: 'rule' };
  const ask = matching.find((r) => r.decision === 'ask');
  if (ask) return { decision: 'ask', rule: ask, reason: 'rule' };
  return { decision: policy.defaults[req.capability] ?? 'ask', reason: 'default' };
}
