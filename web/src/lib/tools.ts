/** Built-in tool catalogue. Each tool declares the capability it needs; the runtime enforces policy before running it. */
import type { Capability, RepoRef } from '@terrain/shared';
import { repoKey } from '@terrain/shared';
import type { ToolSpec } from './providers';
import type { FsAccess } from './fsAccess';
import { gh } from './github';

export interface ToolCtx { workspaceId: string; repos: RepoRef[]; fs: Pick<FsAccess, 'list' | 'read' | 'write'>; signal?: AbortSignal }
export interface BuiltinTool {
  id: string; label: string; description: string; capability: Capability;
  schema: Record<string, unknown>;
  /** resource string used for policy matching + display */
  resource(input: Record<string, unknown>): string;
  fileOp?: 'read' | 'write' | 'list';
  run(input: Record<string, unknown>, ctx: ToolCtx): Promise<string>;
}
const str = (v: unknown, name: string): string => { if (typeof v !== 'string' || !v) throw new Error(`"${name}" is required`); return v; };
const obj = (properties: Record<string, unknown>, required: string[]) => ({ type: 'object', properties, required });
function repoOf(input: Record<string, unknown>, ctx: ToolCtx): RepoRef {
  const key = `${str(input['owner'], 'owner')}/${str(input['repo'], 'repo')}`;
  const r = ctx.repos.find((x) => repoKey(x).toLowerCase() === key.toLowerCase());
  if (!r) throw new Error(`Repository ${key} is not attached to this workspace. Attach it in Workspaces first.`);
  return r;
}
const repoProps = { owner: { type: 'string' }, repo: { type: 'string' } };
const clip = (s: string, n = 12000) => (s.length > n ? s.slice(0, n) + `\n…[truncated ${s.length - n} chars]` : s);

export const BUILTIN_TOOLS: BuiltinTool[] = [
  { id: 'fs_list', label: 'List files', description: 'List files in a directory of the workspace folder (relative path, "" for root).', capability: 'fs.read', schema: obj({ path: { type: 'string' } }, []), resource: (i) => String(i['path'] ?? ''), fileOp: 'list',
    run: async (i, c) => (await c.fs.list(c.workspaceId, String(i['path'] ?? ''))).map((e) => `${e.kind === 'directory' ? 'd' : '-'} ${e.name}`).join('\n') || '(empty)' },
  { id: 'fs_read', label: 'Read file', description: 'Read a text file from the workspace folder.', capability: 'fs.read', schema: obj({ path: { type: 'string' } }, ['path']), resource: (i) => String(i['path'] ?? ''), fileOp: 'read',
    run: async (i, c) => { const r = await c.fs.read(c.workspaceId, str(i['path'], 'path')); return clip(r.text) + (r.truncated ? `\n[file truncated, ${r.size} bytes total]` : ''); } },
  { id: 'fs_write', label: 'Write file', description: 'Create or overwrite a text file in the workspace folder.', capability: 'fs.write', schema: obj({ path: { type: 'string' }, content: { type: 'string' } }, ['path', 'content']), resource: (i) => String(i['path'] ?? ''), fileOp: 'write',
    run: async (i, c) => { const r = await c.fs.write(c.workspaceId, str(i['path'], 'path'), typeof i['content'] === 'string' ? i['content'] : ''); return `wrote ${r.bytes} bytes to ${i['path']}`; } },
  { id: 'github_list_files', label: 'GitHub: list files', description: 'List a directory in an attached GitHub repository.', capability: 'github.read', schema: obj({ ...repoProps, path: { type: 'string' }, ref: { type: 'string' } }, ['owner', 'repo']), resource: (i) => `${i['owner']}/${i['repo']}`,
    run: async (i, c) => { const r = repoOf(i, c); const x = await gh.contents(r.owner, r.name, String(i['path'] ?? ''), i['ref'] as string | undefined); return x.type === 'dir' ? (x as { entries: { type: string; path: string }[] }).entries.map((e) => `${e.type} ${e.path}`).join('\n') : 'not a directory'; } },
  { id: 'github_read_file', label: 'GitHub: read file', description: 'Read a file from an attached GitHub repository.', capability: 'github.read', schema: obj({ ...repoProps, path: { type: 'string' }, ref: { type: 'string' } }, ['owner', 'repo', 'path']), resource: (i) => `${i['owner']}/${i['repo']}`,
    run: async (i, c) => { const r = repoOf(i, c); const x = await gh.contents(r.owner, r.name, str(i['path'], 'path'), i['ref'] as string | undefined); return x.type === 'file' ? clip((x as { content: string | null }).content ?? '[binary or too large]') : 'not a file'; } },
  { id: 'github_list_prs', label: 'GitHub: pull requests', description: 'List pull requests of an attached repository.', capability: 'github.read', schema: obj({ ...repoProps, state: { type: 'string', enum: ['open', 'closed', 'all'] } }, ['owner', 'repo']), resource: (i) => `${i['owner']}/${i['repo']}`,
    run: async (i, c) => { const r = repoOf(i, c); return (await gh.pulls(r.owner, r.name, String(i['state'] ?? 'open'))).map((p) => `#${p.number} [${p.state}${p.draft ? ',draft' : ''}] ${p.title} (${p.head}→${p.base}) by ${p.author}`).join('\n') || 'none'; } },
  { id: 'github_list_issues', label: 'GitHub: issues', description: 'List issues of an attached repository.', capability: 'github.read', schema: obj({ ...repoProps, state: { type: 'string', enum: ['open', 'closed', 'all'] } }, ['owner', 'repo']), resource: (i) => `${i['owner']}/${i['repo']}`,
    run: async (i, c) => { const r = repoOf(i, c); return (await gh.issues(r.owner, r.name, String(i['state'] ?? 'open'))).map((p) => `#${p.number} [${p.state}] ${p.title} ${p.labels.length ? `{${p.labels.join(',')}}` : ''}`).join('\n') || 'none'; } },
  { id: 'github_create_issue', label: 'GitHub: create issue', description: 'Open an issue in an attached repository (needs approval by default).', capability: 'github.write', schema: obj({ ...repoProps, title: { type: 'string' }, body: { type: 'string' } }, ['owner', 'repo', 'title']), resource: (i) => `${i['owner']}/${i['repo']}`,
    run: async (i, c) => { const r = repoOf(i, c); const x = await gh.createIssue(r.owner, r.name, str(i['title'], 'title'), String(i['body'] ?? '')); return `created #${x.number} ${x.url}`; } },
  { id: 'github_comment', label: 'GitHub: comment', description: 'Comment on an issue or pull request in an attached repository.', capability: 'github.write', schema: obj({ ...repoProps, number: { type: 'number' }, body: { type: 'string' } }, ['owner', 'repo', 'number', 'body']), resource: (i) => `${i['owner']}/${i['repo']}`,
    run: async (i, c) => { const r = repoOf(i, c); const x = await gh.comment(r.owner, r.name, Number(i['number']), str(i['body'], 'body')); return `commented ${x.url}`; } },
];
export const toolById = (id: string) => BUILTIN_TOOLS.find((t) => t.id === id);
export const toolSpec = (t: BuiltinTool): ToolSpec => ({ name: t.id, description: t.description, inputSchema: t.schema });
export const DEFAULT_AGENT_TOOLS = BUILTIN_TOOLS.map((t) => t.id);
