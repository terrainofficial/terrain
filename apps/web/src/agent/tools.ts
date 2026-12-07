import type { Agent, ContextItem, McpServerConfig, PermissionEffect, ToolCategory, Workspace } from '@terrain/shared';
import type { ToolSpec } from './drivers';
import { McpClient } from './mcp';
import { api } from '../lib/api';
import type { Doc, Store } from '../data/store';
import { openSecret, type ProviderRecord } from './providers';

export interface ToolCtx { signal: AbortSignal; agent: Agent & Doc; ws: Workspace & Doc; store: Store }
export interface Tool {
  /** Provider-safe name (`[a-zA-Z0-9_-]`). */
  name: string;
  /** Dotted name used by permission rules, e.g. `github.create_issue`. */
  qualified: string;
  server: string;
  description: string;
  schema: Record<string, unknown>;
  category: ToolCategory;
  override?: PermissionEffect;
  scope?: (args: Record<string, unknown>) => string | undefined;
  summary: (args: Record<string, unknown>) => string;
  run: (args: Record<string, unknown>, ctx: ToolCtx) => Promise<string>;
  /** Files touched, for the task trace. */
  files?: (args: Record<string, unknown>) => { path: string; op: 'read' | 'write' | 'create' | 'delete'; repo?: string }[];
}
export const toSpec = (t: Tool): ToolSpec => ({ name: t.name, description: t.description, schema: t.schema });
export const MAX_RESULT = 20_000;
export const clip = (s: string, n = MAX_RESULT) => (s.length > n ? `${s.slice(0, n)}\n…[truncated ${s.length - n} characters]` : s);
const str = (v: unknown, k: string) => { if (typeof v !== 'string' || !v) throw new Error(`Missing argument: ${k}`); return v; };
const obj = (props: Record<string, unknown>, required: string[] = []) => ({ type: 'object', properties: props, required, additionalProperties: false });
const S = (description: string) => ({ type: 'string', description });
export const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 24) || 'x';

// ------------------------------------------------------------------ workspace
export function workspaceTools(ws: Workspace, ctxItems: (ContextItem & Doc)[], usePersonal: boolean): Tool[] {
  const t: Tool[] = [{
    name: 'workspace__get_context', qualified: 'workspace.get_context', server: 'workspace', category: 'workspace',
    description: 'Get this workspace: name, description, project context, repositories and non-secret environment.',
    schema: obj({}), summary: () => 'Read workspace context',
    run: async () => JSON.stringify({ name: ws.name, description: ws.description, context: ws.context, repos: ws.repos, env: ws.env }, null, 2),
  }];
  if (usePersonal) t.push({
    name: 'workspace__get_personal_context', qualified: 'workspace.get_personal_context', server: 'workspace', category: 'workspace',
    description: "Get the user's saved preferences and patterns that apply to this workspace.",
    schema: obj({}), summary: () => 'Read personal context',
    run: async () => JSON.stringify(ctxItems.filter((c) => c.enabled && (!c.ws || c.ws === ws.id)).map((c) => ({ kind: c.kind, text: c.text })), null, 2),
  });
  return t;
}

// ------------------------------------------------------------------ GitHub (through the server proxy; the token never reaches the browser)
export async function gh<T>(path: string, init?: { method?: string; json?: unknown; signal?: AbortSignal }): Promise<T> {
  try {
    return await api<T>(`/api/github/${path}`, { method: init?.method ?? 'GET', json: init?.json, signal: init?.signal });
  } catch (e) {
    const code = (e as { code?: string; status?: number });
    if (code.status === 401) throw new Error('Not signed in. Sign in to Terrain and connect GitHub to use GitHub tools.');
    if (code.status === 403 || code.code === 'github_not_connected') throw new Error('GitHub is not connected, or the connection lacks the needed permission. Connect it in Settings → Connections.');
    throw new Error(`GitHub request failed (${code.status ?? 'network'}${code.code ? `: ${code.code}` : ''})`);
  }
}
const repoScope = (a: Record<string, unknown>) => (a.owner && a.repo ? `${a.owner}/${a.repo}` : undefined);
const repoSchema = { owner: S('Repository owner'), repo: S('Repository name') };

export function githubTools(): Tool[] {
  const mk = (name: string, description: string, category: ToolCategory, schema: Record<string, unknown>, summary: (a: Record<string, unknown>) => string, run: Tool['run'], files?: Tool['files']): Tool => ({
    name: `github__${name}`, qualified: `github.${name}`, server: 'github', description, category, schema, scope: repoScope, summary, run, files,
  });
  return [
    mk('get_repo', 'Get repository metadata.', 'github.read', obj(repoSchema, ['owner', 'repo']), (a) => `Read ${repoScope(a)}`,
      async (a, c) => { const r = await gh<any>(`repos/${str(a.owner, 'owner')}/${str(a.repo, 'repo')}`, { signal: c.signal }); return JSON.stringify({ full_name: r.full_name, description: r.description, default_branch: r.default_branch, private: r.private, open_issues: r.open_issues_count, language: r.language, pushed_at: r.pushed_at }, null, 2); }),
    mk('list_issues', 'List open issues (and pull requests) of a repository.', 'github.read', obj({ ...repoSchema, state: { type: 'string', enum: ['open', 'closed', 'all'] } }, ['owner', 'repo']), (a) => `List issues in ${repoScope(a)}`,
      async (a, c) => { const r = await gh<any[]>(`repos/${a.owner}/${a.repo}/issues?per_page=30&state=${a.state ?? 'open'}`, { signal: c.signal }); return JSON.stringify(r.map((i) => ({ number: i.number, title: i.title, state: i.state, pr: !!i.pull_request, user: i.user?.login, labels: i.labels?.map((l: any) => l.name) })), null, 2); }),
    mk('list_pulls', 'List pull requests.', 'github.read', obj({ ...repoSchema, state: { type: 'string', enum: ['open', 'closed', 'all'] } }, ['owner', 'repo']), (a) => `List pull requests in ${repoScope(a)}`,
      async (a, c) => { const r = await gh<any[]>(`repos/${a.owner}/${a.repo}/pulls?per_page=30&state=${a.state ?? 'open'}`, { signal: c.signal }); return JSON.stringify(r.map((p) => ({ number: p.number, title: p.title, state: p.state, user: p.user?.login, head: p.head?.ref, base: p.base?.ref, draft: p.draft })), null, 2); }),
    mk('list_commits', 'List recent commits on a branch.', 'github.read', obj({ ...repoSchema, branch: S('Branch (default: default branch)') }, ['owner', 'repo']), (a) => `List commits in ${repoScope(a)}`,
      async (a, c) => { const r = await gh<any[]>(`repos/${a.owner}/${a.repo}/commits?per_page=20${a.branch ? `&sha=${encodeURIComponent(String(a.branch))}` : ''}`, { signal: c.signal }); return JSON.stringify(r.map((x) => ({ sha: x.sha.slice(0, 7), message: String(x.commit?.message).split('\n')[0], author: x.commit?.author?.name, date: x.commit?.author?.date })), null, 2); }),
    mk('read_file', 'Read a text file from a repository (or list a directory).', 'github.read', obj({ ...repoSchema, path: S('Path inside the repository'), ref: S('Branch, tag or SHA') }, ['owner', 'repo', 'path']), (a) => `Read ${a.path} in ${repoScope(a)}`,
      async (a, c) => {
        const r = await gh<any>(`repos/${a.owner}/${a.repo}/contents/${String(a.path).replace(/^\/+/, '')}${a.ref ? `?ref=${encodeURIComponent(String(a.ref))}` : ''}`, { signal: c.signal });
        if (Array.isArray(r)) return JSON.stringify(r.map((x) => ({ name: x.name, type: x.type, size: x.size })), null, 2);
        if (r.encoding !== 'base64') return 'Unsupported file encoding';
        return clip(new TextDecoder().decode(Uint8Array.from(atob(String(r.content).replace(/\n/g, '')), (ch) => ch.charCodeAt(0))));
      }, (a) => [{ path: String(a.path), op: 'read', repo: repoScope(a) }]),
    mk('create_issue', 'Create an issue.', 'github.write', obj({ ...repoSchema, title: S('Issue title'), body: S('Issue body (markdown)') }, ['owner', 'repo', 'title']), (a) => `Create issue “${a.title}” in ${repoScope(a)}`,
      async (a, c) => { const r = await gh<any>(`repos/${a.owner}/${a.repo}/issues`, { method: 'POST', json: { title: str(a.title, 'title'), body: a.body }, signal: c.signal }); return `Created issue #${r.number}: ${r.html_url}`; }),
    mk('comment', 'Comment on an issue or pull request.', 'github.write', obj({ ...repoSchema, number: { type: 'integer' }, body: S('Comment (markdown)') }, ['owner', 'repo', 'number', 'body']), (a) => `Comment on #${a.number} in ${repoScope(a)}`,
      async (a, c) => { const r = await gh<any>(`repos/${a.owner}/${a.repo}/issues/${a.number}/comments`, { method: 'POST', json: { body: str(a.body, 'body') }, signal: c.signal }); return `Commented: ${r.html_url}`; }),
  ];
}

// ------------------------------------------------------------------ local folder (File System Access API)
export const fsSupported = () => typeof window !== 'undefined' && 'showDirectoryPicker' in window;
export async function connectFolder(store: Store, wsId: string) {
  const handle = await (window as any).showDirectoryPicker({ mode: 'readwrite', id: 'terrain' });
  await store.plainPut('handles', { id: wsId, handle, name: handle.name });
  return handle.name as string;
}
async function dirOf(store: Store, wsId: string): Promise<any> {
  const rec = await store.plainGet<{ handle: any }>('handles', wsId);
  if (!rec) throw new Error('No local folder is connected to this workspace. Connect one in Workspaces → Edit.');
  const h = rec.handle;
  if ((await h.queryPermission({ mode: 'readwrite' })) !== 'granted' && (await h.requestPermission({ mode: 'readwrite' })) !== 'granted') throw new Error('Permission to the local folder was not granted.');
  return h;
}
async function resolve(root: any, path: string, create = false): Promise<{ dir: any; name: string }> {
  const parts = path.split('/').filter((p) => p && p !== '.');
  if (parts.some((p) => p === '..')) throw new Error('Paths may not contain ..');
  const name = parts.pop(); if (!name) throw new Error('Missing file name');
  let dir = root; for (const p of parts) dir = await dir.getDirectoryHandle(p, { create });
  return { dir, name };
}
export function fsTools(): Tool[] {
  const base = { server: 'fs' };
  return [
    { ...base, name: 'fs__list_dir', qualified: 'fs.list_dir', category: 'filesystem.read', description: 'List files in a folder of the connected local folder ("" is the root).', schema: obj({ path: S('Relative folder path') }), scope: (a) => String(a.path ?? ''), summary: (a) => `List ${a.path || '/'}`,
      async run(a, c) { let d = await dirOf(c.store, c.ws.id); for (const p of String(a.path ?? '').split('/').filter(Boolean)) d = await d.getDirectoryHandle(p); const out: string[] = []; for await (const [n, h] of d.entries()) out.push(`${h.kind === 'directory' ? 'dir ' : 'file'} ${n}`); return out.sort().join('\n') || '(empty)'; } },
    { ...base, name: 'fs__read_file', qualified: 'fs.read_file', category: 'filesystem.read', description: 'Read a text file from the connected local folder.', schema: obj({ path: S('Relative file path') }, ['path']), scope: (a) => String(a.path), summary: (a) => `Read ${a.path}`, files: (a) => [{ path: String(a.path), op: 'read' }],
      async run(a, c) { const { dir, name } = await resolve(await dirOf(c.store, c.ws.id), str(a.path, 'path')); return clip(await (await (await dir.getFileHandle(name)).getFile()).text()); } },
    { ...base, name: 'fs__write_file', qualified: 'fs.write_file', category: 'filesystem.write', description: 'Create or overwrite a text file in the connected local folder.', schema: obj({ path: S('Relative file path'), content: S('Full file content') }, ['path', 'content']), scope: (a) => String(a.path), summary: (a) => `Write ${a.path}`, files: (a) => [{ path: String(a.path), op: 'write' }],
      async run(a, c) { const { dir, name } = await resolve(await dirOf(c.store, c.ws.id), str(a.path, 'path'), true); const w = await (await dir.getFileHandle(name, { create: true })).createWritable(); await w.write(String(a.content ?? '')); await w.close(); return `Wrote ${a.path}`; } },
  ];
}

// ------------------------------------------------------------------ MCP
export class McpManager {
  private clients = new Map<string, { sig: string; client: McpClient }>();
  constructor(private store: Store, private csrf: () => string | null) {}
  async client(cfg: McpServerConfig & Doc): Promise<McpClient> {
    const secret = cfg.hasSecret ? await this.secret(cfg.id) : undefined;
    const sig = JSON.stringify([cfg.url, cfg.authHeader, cfg.route, secret]);
    const cur = this.clients.get(cfg.id);
    if (cur && cur.sig === sig) return cur.client;
    void cur?.client.close();
    const headers: Record<string, string> = {};
    if (cfg.authHeader && secret) headers[cfg.authHeader.toLowerCase()] = cfg.authHeader.toLowerCase() === 'authorization' && !/^(bearer|basic|token) /i.test(secret) ? `Bearer ${secret}` : secret;
    const local = /^https?:\/\/(localhost|127\.|\[::1\])/.test(cfg.url);
    // auto: localhost servers are reached directly; remote ones through the proxy when signed in (avoids CORS).
    const route = cfg.route === 'auto' ? (local || !this.csrf() ? 'direct' : 'proxy') : cfg.route;
    const client = new McpClient({ url: cfg.url, headers, route, csrf: this.csrf });
    this.clients.set(cfg.id, { sig, client });
    return client;
  }
  secret(id: string) { return this.store.kvGet<{ iv: string; ct: string }>(`mcp.secret.${id}`).then((s) => (s ? openSecret(this.store, s) : undefined)); }
  forget(id: string) { const c = this.clients.get(id); void c?.client.close(); this.clients.delete(id); }
  async tools(cfgs: (McpServerConfig & Doc)[], signal: AbortSignal): Promise<{ tools: Tool[]; errors: { server: string; message: string }[] }> {
    const tools: Tool[] = []; const errors: { server: string; message: string }[] = [];
    await Promise.all(cfgs.filter((c) => c.enabled).map(async (cfg) => {
      try {
        const client = await this.client(cfg);
        for (const t of await client.listTools(signal)) {
          const ro = t.annotations?.readOnlyHint === true;
          tools.push({
            name: `mcp_${slug(cfg.name)}__${t.name}`.slice(0, 64), qualified: `mcp.${slug(cfg.name)}.${t.name}`, server: cfg.name,
            description: t.description ?? t.annotations?.title ?? t.name, schema: (t.inputSchema as Record<string, unknown>) ?? obj({}),
            category: ro ? 'mcp.read' : 'mcp.write', override: cfg.toolEffects?.[t.name],
            summary: (a) => `${cfg.name}: ${t.name}(${clip(JSON.stringify(a), 80)})`,
            run: async (a, c) => { const r = await client.callTool(t.name, a, c.signal); if (r.isError) throw new Error(r.text || 'Tool reported an error'); return clip(r.text); },
          });
        }
      } catch (e) { errors.push({ server: cfg.name, message: (e as Error).message }); }
    }));
    return { tools, errors };
  }
}
export type { ProviderRecord };
