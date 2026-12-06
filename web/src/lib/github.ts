import { api, ApiError } from './session';

export interface GhStatus { connected: boolean; login?: string; avatarUrl?: string; scopes?: string[]; reason?: string }
export interface GhOrg { login: string; avatarUrl: string; description: string | null }
export interface GhRepo { owner: string; name: string; private: boolean; description: string | null; defaultBranch: string; permission: 'admin' | 'maintain' | 'push' | 'triage' | 'pull'; pushedAt: string | null; openIssues: number; fork: boolean; language: string | null; archived: boolean }
export interface GhPull { number: number; title: string; state: string; draft: boolean; author: string; head: string; base: string; updatedAt: string; url: string }
export interface GhIssue { number: number; title: string; state: string; author: string; labels: string[]; comments: number; updatedAt: string; url: string }
export interface GhCommit { sha: string; message: string; author: string; date: string | null; url: string }
export interface GhBranch { name: string; protected: boolean; sha: string }
export type GhContent = { type: 'dir'; entries: { name: string; path: string; type: string; size: number }[] } | { type: 'file'; path: string; size: number; sha: string; content: string | null; truncated?: boolean } | { type: string; path?: string };

const enc = (s: string) => encodeURIComponent(s);
export const gh = {
  status: () => api<GhStatus>('GET', '/github/status'),
  orgs: async () => (await api<{ orgs: GhOrg[] }>('GET', '/github/orgs')).orgs,
  repos: (owner?: string, page = 1) => api<{ repos: GhRepo[]; hasMore: boolean }>('GET', `/github/repos?${new URLSearchParams({ ...(owner ? { owner } : {}), page: String(page) })}`),
  repo: async (o: string, r: string) => (await api<{ repo: GhRepo }>('GET', `/github/repos/${enc(o)}/${enc(r)}`)).repo,
  branches: async (o: string, r: string) => (await api<{ branches: GhBranch[] }>('GET', `/github/repos/${enc(o)}/${enc(r)}/branches`)).branches,
  pulls: async (o: string, r: string, state = 'open') => (await api<{ pulls: GhPull[] }>('GET', `/github/repos/${enc(o)}/${enc(r)}/pulls?state=${state}`)).pulls,
  issues: async (o: string, r: string, state = 'open') => (await api<{ issues: GhIssue[] }>('GET', `/github/repos/${enc(o)}/${enc(r)}/issues?state=${state}`)).issues,
  commits: async (o: string, r: string, sha?: string) => (await api<{ commits: GhCommit[] }>('GET', `/github/repos/${enc(o)}/${enc(r)}/commits${sha ? `?sha=${enc(sha)}` : ''}`)).commits,
  contents: (o: string, r: string, path = '', ref?: string) => api<GhContent>('GET', `/github/repos/${enc(o)}/${enc(r)}/contents?${new URLSearchParams({ path, ...(ref ? { ref } : {}) })}`),
  createIssue: (o: string, r: string, title: string, body: string) => api<{ number: number; url: string }>('POST', `/github/repos/${enc(o)}/${enc(r)}/issues`, { title, body }),
  comment: (o: string, r: string, n: number, body: string) => api<{ id: number; url: string }>('POST', `/github/repos/${enc(o)}/${enc(r)}/issues/${n}/comments`, { body }),
};
export const ghErrorText = (e: unknown): string => {
  if (!(e instanceof ApiError)) return e instanceof Error ? e.message : 'Request failed';
  return ({ github_not_connected: 'GitHub is not connected. Connect it in the GitHub page.', github_token_invalid: 'GitHub rejected the stored token. Reconnect GitHub.', github_forbidden: 'GitHub denied access — you may lack permission, or an organisation restricts OAuth apps.', github_rate_limited: 'GitHub rate limit reached. Try again later.', github_not_found: 'Not found, or you do not have access to it.', unauthenticated: 'Sign in to use GitHub.' } as Record<string, string>)[e.code] ?? `Request failed (${e.code})`;
};
