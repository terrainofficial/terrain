/**
 * Domain model shared by the web app (local database) and the server (sync).
 * Every synced record is a plain JSON document with an `id` and `updatedAt`.
 */

export type PermissionEffect = 'allow' | 'ask' | 'deny';

/** What kind of capability a tool call needs. Drives the permission engine. */
export type ToolCategory =
  | 'filesystem.read'
  | 'filesystem.write'
  | 'terminal'
  | 'network'
  | 'github.read'
  | 'github.write'
  | 'workspace'
  | 'mcp.read'
  | 'mcp.write';

export const TOOL_CATEGORIES: readonly ToolCategory[] = [
  'filesystem.read',
  'filesystem.write',
  'terminal',
  'network',
  'github.read',
  'github.write',
  'workspace',
  'mcp.read',
  'mcp.write',
];

export interface PermissionRule {
  id: string;
  /** Glob over the qualified tool name, e.g. `github.*` or `fs.write_file`. */
  tool: string;
  /** Optional glob over the call's scope (repository `owner/name`, path, host…). */
  scope?: string;
  effect: PermissionEffect;
  createdAt: number;
}

export interface PermissionPolicy {
  /** Default effect per category. Anything missing is `ask`. */
  defaults: Partial<Record<ToolCategory, PermissionEffect>>;
  /** Explicit rules. Evaluated before defaults; `deny` beats `allow` beats `ask`. */
  rules: PermissionRule[];
}

export type AgentStatus =
  | 'running'
  | 'thinking'
  | 'waiting'
  | 'paused'
  | 'completed'
  | 'failed'
  | 'offline';

export const AGENT_STATUSES: readonly AgentStatus[] = [
  'running',
  'thinking',
  'waiting',
  'paused',
  'completed',
  'failed',
  'offline',
];

export type TaskState = 'queued' | 'running' | 'waiting' | 'blocked' | 'completed' | 'failed';
export const TASK_STATES: readonly TaskState[] = [
  'queued',
  'running',
  'waiting',
  'blocked',
  'completed',
  'failed',
];

export interface RepoRef {
  owner: string;
  name: string;
  branch?: string;
}

interface Base {
  id: string;
  createdAt: number;
  updatedAt: number;
  /** Soft-delete tombstone (needed so deletions sync). */
  deletedAt?: number;
}

export interface Workspace extends Base {
  name: string;
  description: string;
  repos: RepoRef[];
  /** Non-secret environment configuration shown to agents. */
  env: Record<string, string>;
  /** Project-level context, free text, included in agent prompts. */
  context: string;
  defaultPolicy: PermissionPolicy;
}

export interface Agent extends Base {
  ws: string;
  name: string;
  icon: string;
  providerId: string;
  model: string;
  /** Reasoning effort, for models that accept one. */
  effort?: string;
  /** Plan mode only reads and searches; build (the default) can change things. */
  mode?: 'plan' | 'build';
  status: AgentStatus;
  statusDetail?: string;
  currentTaskId?: string;
  systemPrompt: string;
  /** Ids of MCP server configs (remote) this agent may use. Native servers use `nativeServers`. */
  mcpServerIds: string[];
  nativeServers: string[];
  repo?: RepoRef;
  policy: PermissionPolicy;
  usePersonalContext: boolean;
  tokens: { input: number; output: number };
}

export interface TaskTrace {
  tools: { name: string; server: string; count: number }[];
  files: { path: string; op: 'read' | 'write' | 'create' | 'delete'; repo?: string }[];
  result?: string;
}

export interface Task extends Base {
  ws: string;
  title: string;
  description: string;
  agentId: string;
  repo?: RepoRef;
  state: TaskState;
  stateDetail?: string;
  startedAt?: number;
  finishedAt?: number;
  trace: TaskTrace;
}

export type EventKind =
  | 'user'
  | 'assistant'
  | 'tool_call'
  | 'tool_result'
  | 'approval'
  | 'file'
  | 'mcp'
  | 'system'
  | 'error';

export interface AgentEvent extends Base {
  ws: string;
  agentId?: string;
  taskId?: string;
  ts: number;
  kind: EventKind;
  text?: string;
  tool?: string;
  server?: string;
  args?: unknown;
  /** Provider tool-call id, so a replayed history stays valid for the model. */
  callId?: string;
  ok?: boolean;
  approvalId?: string;
}

export type ApprovalState = 'pending' | 'allowed_once' | 'always' | 'denied' | 'expired';

export interface Approval extends Base {
  ws: string;
  agentId: string;
  taskId?: string;
  tool: string;
  category: ToolCategory;
  summary: string;
  scope?: string;
  argsPreview: string;
  state: ApprovalState;
  decidedAt?: number;
}

export interface McpServerConfig extends Base {
  ws: string;
  name: string;
  url: string;
  /** Header name for the secret (value lives only in local encrypted storage). */
  authHeader?: string;
  hasSecret: boolean;
  route: 'auto' | 'direct' | 'proxy';
  enabled: boolean;
  /** Per-tool effect override, e.g. `{ "delete_repo": "deny" }`. */
  toolEffects: Record<string, PermissionEffect>;
}

export type ContextKind = 'preference' | 'language' | 'tool' | 'pattern' | 'workflow' | 'project';

export interface ContextItem extends Base {
  kind: ContextKind;
  text: string;
  source: 'user' | 'suggestion-accepted';
  /** When set the item applies to one workspace only. */
  ws?: string;
  enabled: boolean;
}

export interface SettingsDoc extends Base {
  /** Singleton: id is always `settings`. */
  theme: 'auto' | 'light' | 'dark';
  /** Colour theme name; undefined is Terrain's own. */
  palette?: string;
  quality: 'auto' | 'high' | 'balanced' | 'performance' | 'minimal';
  reduceMotion: boolean;
  timeOverride: 'auto' | 'morning' | 'day' | 'evening' | 'night';
  activeWorkspaceId?: string;
  /** Master switch for Personal Context. Undefined means enabled. */
  contextEnabled?: boolean;
  /** Set once the first-run walkthrough has been finished or skipped. */
  onboarded?: boolean;
  /** Non-secret parameters of the optional end-to-end encryption of Personal Context. */
  e2e?: { salt: string; check: string; iter: number };
}

export const SYNC_COLLECTIONS = [
  'workspaces',
  'agents',
  'tasks',
  'events',
  'approvals',
  'mcpServers',
  'context',
  'settings',
] as const;
export type SyncCollection = (typeof SYNC_COLLECTIONS)[number];

/** Collections whose payload is end-to-end encrypted before leaving the device. */
export const ENCRYPTED_COLLECTIONS: readonly SyncCollection[] = ['context'];

/** Collections that stay on the device unless the user opts in. */
export const OPT_IN_COLLECTIONS: readonly SyncCollection[] = ['context'];
