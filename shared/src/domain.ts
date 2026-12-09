/** Domain model shared by the web app and the server. */

export type Id = string;

export interface BaseRecord { id: Id; createdAt: string; updatedAt: string }

export type Provider = 'anthropic' | 'openai' | 'openai-compatible';
export type AgentStatus = 'Running' | 'Thinking' | 'Waiting' | 'Paused' | 'Completed' | 'Failed' | 'Offline';
export type TaskStatus = 'Queued' | 'Running' | 'Waiting' | 'Blocked' | 'Completed' | 'Failed';

export interface RepoRef {
  owner: string;
  name: string;
  defaultBranch?: string;
  private?: boolean;
  /** Permission GitHub reported for the signed-in user when the repo was attached. Informational only. */
  permission?: 'admin' | 'maintain' | 'push' | 'triage' | 'pull';
}
export const repoKey = (r: Pick<RepoRef, 'owner' | 'name'>) => `${r.owner}/${r.name}`;

export interface Workspace extends BaseRecord {
  name: string;
  description: string;
  repos: RepoRef[];
  /** Non-secret environment configuration (never put secrets here: it is synced). */
  env: Record<string, string>;
  /** GitHub organisation or user the workspace is associated with, if any. */
  githubOwner?: string;
}

export type Capability =
  | 'fs.read' | 'fs.write' | 'terminal.exec' | 'network.fetch'
  | 'github.read' | 'github.write' | 'mcp.tool' | 'external.api';
export type Decision = 'allow' | 'ask' | 'deny';
export interface PermissionRule {
  id: Id;
  capability: Capability;
  /** glob over the resource (path, repo, tool name, host). `*` matches anything. */
  resource: string;
  decision: Decision;
  createdAt: string;
}
export interface PermissionPolicy {
  defaults: Record<Capability, Decision>;
  rules: PermissionRule[];
}

export interface Agent extends BaseRecord {
  workspaceId: Id;
  name: string;
  /** key into the icon set */
  icon: string;
  provider: Provider;
  model: string;
  /** base URL for openai-compatible providers */
  baseUrl?: string;
  instructions: string;
  mcpServerIds: Id[];
  /** built-in tool ids enabled for this agent */
  tools: string[];
  repo?: RepoRef;
  permissions: PermissionPolicy;
  status: AgentStatus;
  statusDetail?: string;
  currentTaskId?: Id;
  tokens: { input: number; output: number };
}

export interface Task extends BaseRecord {
  workspaceId: Id;
  agentId: Id;
  title: string;
  description: string;
  status: TaskStatus;
  repo?: RepoRef;
  toolsUsed: string[];
  files: { path: string; op: 'read' | 'write' | 'list' }[];
  result?: string;
  error?: string;
  startedAt?: string;
  finishedAt?: string;
}

export type MessageKind = 'text' | 'tool_call' | 'tool_result' | 'approval' | 'file' | 'progress' | 'error';
export interface Message extends BaseRecord {
  agentId: Id;
  taskId?: Id;
  role: 'user' | 'assistant' | 'tool' | 'system';
  kind: MessageKind;
  content: string;
  toolName?: string;
  toolInput?: unknown;
  /** provider tool_use id so the transcript can be replayed */
  toolUseId?: string;
  isError?: boolean;
  approvalId?: Id;
}

export type McpTransport =
  | { type: 'http'; url: string }
  /** Requires the local Terrain Bridge (not part of the browser build). */
  | { type: 'stdio'; command: string; args: string[] };

export interface McpServerConfig extends BaseRecord {
  workspaceId: Id;
  name: string;
  transport: McpTransport;
  /** Header *names* configured for this server. Values live only in the device-local secret store. */
  headerNames: string[];
  autoConnect: boolean;
  /** per-tool decisions; missing = ask */
  toolPolicy: Record<string, Decision>;
}

export interface Approval extends BaseRecord {
  agentId: Id;
  taskId?: Id;
  workspaceId: Id;
  capability: Capability;
  /** what is being requested, e.g. `git push origin feature/auth` or a tool name */
  summary: string;
  detail?: string;
  resource: string;
  repo?: string;
  status: 'pending' | 'allowed_once' | 'always_allowed' | 'denied' | 'cancelled';
  resolvedAt?: string;
}

export interface ActivityEvent extends BaseRecord {
  workspaceId: Id;
  agentId?: Id;
  taskId?: Id;
  type:
    | 'agent.created' | 'agent.started' | 'agent.status' | 'agent.completed' | 'agent.failed'
    | 'task.created' | 'task.status' | 'mcp.connected' | 'mcp.disconnected' | 'mcp.error' | 'tool.invoked' | 'tool.result'
    | 'file.read' | 'file.modified' | 'approval.requested' | 'approval.resolved' | 'sync' | 'github' | 'system';
  message: string;
  data?: Record<string, unknown>;
}

export type ContextKind = 'preference' | 'language' | 'tool' | 'pattern' | 'workflow' | 'project' | 'ui';
export interface ContextEntry extends BaseRecord {
  kind: ContextKind;
  text: string;
  source: 'manual' | 'derived';
  workspaceId?: Id;
  /** For derived entries: what observed behaviour produced it. Shown to the user. */
  evidence?: string;
}

export type QualityTier = 'auto' | 'high' | 'balanced' | 'performance' | 'minimal';
export interface Settings extends BaseRecord {
  quality: QualityTier;
  telemetry: { errors: boolean; performance: boolean };
  contextEnabled: boolean;
  deriveContext: boolean;
  /** user opted in to uploading the (end-to-end encrypted) personal context */
  syncContext: boolean;
  approximateLocation: { lat: number; lon: number } | null;
  reducedMotion: 'system' | 'on' | 'off';
  /** Gaussian blur + frosted-glass strength applied over the 3D background. Missing = 'soft'. */
  backgroundBlur?: 'off' | 'soft' | 'strong';
  onboarded: boolean;
  activeWorkspaceId?: Id;
  defaultPolicy: PermissionPolicy;
}

/** Collections that can leave the device (context only as ciphertext). */
export const SYNC_COLLECTIONS = ['workspaces', 'agents', 'tasks', 'messages', 'mcpServers', 'settings', 'context'] as const;
export type SyncCollection = (typeof SYNC_COLLECTIONS)[number];

export interface EncryptedBlob { v: 1; alg: 'AES-256-GCM'; kdf: 'PBKDF2-SHA256'; iter: number; salt: string; iv: string; ct: string }

export const nowIso = () => new Date().toISOString();
