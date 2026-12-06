import type { PermissionEffect, PermissionPolicy, PermissionRule, ToolCategory } from './domain';

/** `*` matches any run of characters, `?` one character. Case-sensitive. */
export function globMatch(pattern: string, value: string): boolean {
  if (pattern === '*') return true;
  let re = '^';
  for (const ch of pattern) {
    if (ch === '*') re += '.*';
    else if (ch === '?') re += '.';
    else re += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(re + '$', 's').test(value);
}

export interface PermissionRequest {
  /** Qualified tool name, e.g. `github.commit_file`. */
  tool: string;
  category: ToolCategory;
  /** Repository, path or host the call touches, when known. */
  scope?: string;
}

export interface Decision {
  effect: PermissionEffect;
  reason: 'rule' | 'tool-override' | 'category-default' | 'fallback';
  rule?: PermissionRule;
}

const RANK: Record<PermissionEffect, number> = { deny: 3, allow: 2, ask: 1 };

/**
 * Least-privilege evaluation:
 *  1. a per-tool override from the MCP server config wins when stricter or equal
 *  2. matching rules: deny > allow > ask
 *  3. category default
 *  4. fallback `ask`
 * `terminal` has no implicit allow: without an explicit rule it is always `ask`.
 */
export function evaluatePermission(
  policy: PermissionPolicy,
  req: PermissionRequest,
  toolOverride?: PermissionEffect,
): Decision {
  const matches = policy.rules.filter(
    (r) => globMatch(r.tool, req.tool) && (!r.scope || (req.scope !== undefined && globMatch(r.scope, req.scope))),
  );
  let best: PermissionRule | undefined;
  for (const r of matches) if (!best || RANK[r.effect] > RANK[best.effect]) best = r;

  if (toolOverride === 'deny') return { effect: 'deny', reason: 'tool-override' };
  if (best?.effect === 'deny') return { effect: 'deny', reason: 'rule', rule: best };
  if (best) return { effect: best.effect, reason: 'rule', rule: best };
  if (toolOverride) return { effect: toolOverride, reason: 'tool-override' };

  const def = policy.defaults[req.category];
  if (req.category === 'terminal' && def === 'allow') return { effect: 'ask', reason: 'fallback' };
  if (def) return { effect: def, reason: 'category-default' };
  return { effect: 'ask', reason: 'fallback' };
}

/** Safe starting point: reads are allowed, everything that changes something asks. */
export function defaultPolicy(): PermissionPolicy {
  return {
    defaults: {
      'filesystem.read': 'allow',
      'filesystem.write': 'ask',
      terminal: 'ask',
      network: 'ask',
      'github.read': 'allow',
      'github.write': 'ask',
      workspace: 'allow',
      'mcp.read': 'ask',
      'mcp.write': 'ask',
    },
    rules: [],
  };
}
