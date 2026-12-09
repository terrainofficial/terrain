import { CommitGraph } from '../CommitGraph';
import type { Commit } from '../../agent/gitgraph';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useSession } from '../../session';
import { useStore } from '../../data/hooks';
import { gh } from '../../agent/tools';
import { api } from '../../lib/api';
import { useActiveWorkspace } from '../workspace';
import { Badge, Button, ConfirmDialog, Empty, Input, Panel, Select, Tabs, timeAgo, useToast } from '../../ui';
import { CodeBlock, Markdown } from '../../lib/markdown';

// ---------------------------------------------------------------- data hook
function useGh<T>(path: string | null, deps: unknown[] = []) {
  const [state, setState] = useState<{ data?: T; error?: string; loading: boolean }>({ loading: !!path });
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!path) { setState({ loading: false }); return; }
    let live = true; setState((s) => ({ data: s.data, loading: true }));
    gh<T>(path).then((data) => live && setState({ data, loading: false })).catch((e) => live && setState({ error: (e as Error).message, loading: false }));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, n, ...deps]);
  return { ...state, reload: () => setN((x) => x + 1) };
}
const ErrorBox = ({ msg, retry }: { msg: string; retry?: () => void }) => <div className="err-block" role="alert"><span>⚠</span><div className="grow">{msg}</div>{retry && <Button size="sm" onClick={retry}>Retry</Button>}</div>;
const decode = (b64: string) => new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\n/g, '')), (c) => c.charCodeAt(0)));

interface Repo { full_name: string; name: string; owner: { login: string }; private: boolean; description: string | null; language: string | null; pushed_at: string; default_branch: string; stargazers_count: number; open_issues_count: number; html_url: string; fork: boolean }

// ---------------------------------------------------------------- connection panel
function Connection() {
  const { user, refresh } = useSession(); const toast = useToast(); const [off, setOff] = useState(false);
  const id = user?.identities.find((i) => i.provider === 'github');
  const scopes = id?.scopes ?? [];
  const tier = scopes.includes('repo') ? 'private' : scopes.includes('public_repo') ? 'public' : id ? 'sign-in only' : 'none';
  const link = (t: string) => `/auth/github/start?mode=link&tier=${t}&return=${encodeURIComponent('/app/github')}`;
  if (!user) return <Panel title="GitHub"><Empty title="Sign in to use GitHub" action={<Link to="/signin?return=/app/github"><Button variant="primary">Sign in</Button></Link>}>GitHub access runs through your Terrain account so the token never reaches your browser.</Empty></Panel>;
  return (
    <Panel title="Connection" actions={id ? <Badge tone="ok">connected</Badge> : <Badge>not connected</Badge>}>
      <div className="col">
        {id ? <div className="row wrap" style={{ gap: 16 }}>{id.avatarUrl && <img src={id.avatarUrl} alt="" width={32} height={32} referrerPolicy="no-referrer" />}<div className="grow"><strong>{id.login}</strong><div className="mute" style={{ fontSize: 13 }}>Access level: {tier}{scopes.length ? ` · scopes: ${scopes.join(', ')}` : ''}</div></div></div>
          : <p className="dim">Connect GitHub to browse repositories and let agents read them. Terrain starts with the minimum and only asks for more when you choose.</p>}
        <div className="row wrap">
          {!id && <a href={link('signin')}><Button variant="primary">Connect GitHub</Button></a>}
          {id && tier === 'sign-in only' && <a href={link('public')}><Button variant="primary">Allow public repositories</Button></a>}
          {id && tier !== 'private' && <a href={link('private')}><Button>Allow private repositories</Button></a>}
          {id && <Button variant="danger" onClick={() => setOff(true)}>Disconnect</Button>}
        </div>
        {id && tier !== 'private' && <p className="mute" style={{ fontSize: 12.5 }}>GitHub OAuth Apps have no private-only scope: “private” grants full <span className="mono">repo</span> access, including write. Agents still ask before any write.</p>}
      </div>
      {off && <ConfirmDialog danger title="Disconnect GitHub" confirmLabel="Disconnect" body="This revokes Terrain’s grant at GitHub and deletes the stored token. Agents lose GitHub tools until you reconnect." onConfirm={async () => { try { await api('/api/identities/github', { method: 'DELETE' }); await refresh(); toast('GitHub disconnected', 'ok'); } catch (e) { toast((e as { code?: string }).code === 'last_identity' ? 'Connect another sign-in method first.' : 'Could not disconnect', 'bad'); } }} onClose={() => setOff(false)} />}
    </Panel>
  );
}

// ---------------------------------------------------------------- repo list
function RepoList() {
  const { user } = useSession(); const store = useStore(); const toast = useToast(); const { ws } = useActiveWorkspace(); const nav = useNavigate();
  const connected = !!user?.identities.some((i) => i.provider === 'github');
  const [owner, setOwner] = useState(''); const [q, setQ] = useState(''); const [page, setPage] = useState(1); const [acc, setAcc] = useState<Repo[]>([]);
  const orgs = useGh<{ login: string }[]>(connected ? 'user/orgs' : null);
  const path = connected ? (owner ? `orgs/${owner}/repos?per_page=30&sort=updated&page=${page}` : `user/repos?per_page=30&sort=updated&affiliation=owner,collaborator,organization_member&page=${page}`) : null;
  const repos = useGh<Repo[]>(path);
  useEffect(() => { setPage(1); setAcc([]); }, [owner]);
  useEffect(() => { if (repos.data) setAcc((a) => (page === 1 ? repos.data! : [...a, ...repos.data!.filter((r) => !a.some((x) => x.full_name === r.full_name))])); }, [repos.data, page]);
  const shown = useMemo(() => acc.filter((r) => r.full_name.toLowerCase().includes(q.toLowerCase()) || (r.description ?? '').toLowerCase().includes(q.toLowerCase())), [acc, q]);
  if (!connected) return null;
  const add = (r: Repo) => { if (!ws) return; if (ws.repos.some((x) => x.owner === r.owner.login && x.name === r.name)) { toast('Already in this workspace'); return; } store.put('workspaces', { ...ws, repos: [...ws.repos, { owner: r.owner.login, name: r.name, branch: r.default_branch }] }); toast(`Added ${r.full_name} to ${ws.name}`, 'ok'); };
  return (
    <Panel title="Repositories" flush actions={<Select aria-label="Owner" style={{ width: 180, minHeight: 28, height: 28, padding: '0 6px' }} value={owner} onChange={(e) => setOwner(e.target.value)}><option value="">Your repositories</option>{orgs.data?.map((o) => <option key={o.login} value={o.login}>{o.login}</option>)}</Select>}>
      <div className="panel-b" style={{ borderBottom: '1px solid var(--line)' }}><Input aria-label="Search repositories" placeholder="Search loaded repositories…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      {repos.error && <div className="panel-b"><ErrorBox msg={repos.error} retry={repos.reload} /></div>}
      {!repos.error && repos.loading && acc.length === 0 && <div className="panel-b mute">Loading repositories…</div>}
      {!repos.loading && !repos.error && acc.length === 0 && <div className="panel-b"><Empty title="No repositories visible">Terrain can only see what your current access level allows. Allow public or private repositories above to see more.</Empty></div>}
      {shown.length > 0 && <table className="table"><tbody>{shown.map((r) => (
        <tr key={r.full_name} className="click" onClick={() => nav(`/app/github/${r.owner.login}/${r.name}`)}>
          <td><strong>{r.full_name}</strong> {r.private && <Badge>private</Badge>} {r.fork && <Badge>fork</Badge>}<div className="dim trunc" style={{ maxWidth: 520, fontSize: 13 }}>{r.description}</div></td>
          <td className="hide-sm mute">{r.language}</td><td className="hide-sm mute">{timeAgo(Date.parse(r.pushed_at))}</td>
          <td style={{ textAlign: 'right' }} onClick={(e) => e.stopPropagation()}><Button size="sm" onClick={() => add(r)}>Add to workspace</Button></td></tr>))}</tbody></table>}
      {acc.length > 0 && acc.length % 30 === 0 && !repos.error && <div className="panel-b"><Button disabled={repos.loading} onClick={() => setPage((p) => p + 1)}>{repos.loading ? 'Loading…' : 'Load more'}</Button></div>}
    </Panel>
  );
}

export function GitHubHome() {
  return <div className="page"><div className="page-h"><div className="grow"><h1>GitHub</h1><div className="sub">Browse what your account can see. GitHub itself enforces repository and organization permissions.</div></div></div><Connection /><RepoList /></div>;
}

// ---------------------------------------------------------------- repo detail
type Tab = 'overview' | 'pulls' | 'issues' | 'commits' | 'graph' | 'branches' | 'files';
interface Item { number: number; title: string; state: string; user?: { login: string }; created_at: string; updated_at: string; html_url: string; draft?: boolean; pull_request?: unknown; labels?: { name: string }[]; head?: { ref: string }; base?: { ref: string } }

function ItemList({ path, empty }: { path: string; empty: string }) {
  const r = useGh<Item[]>(path);
  if (r.error) return <ErrorBox msg={r.error} retry={r.reload} />;
  if (!r.data) return <div className="mute">Loading…</div>;
  const rows = r.data.filter((i) => !path.includes('/issues') || !i.pull_request);
  if (!rows.length) return <Empty title={empty} />;
  return <table className="table"><tbody>{rows.map((i) => <tr key={i.number}><td className="mono mute" style={{ width: 70 }}>#{i.number}</td><td><a className="link" href={i.html_url} target="_blank" rel="noopener noreferrer">{i.title}</a> {i.draft && <Badge>draft</Badge>} {i.labels?.map((l) => <Badge key={l.name}>{l.name}</Badge>)}<div className="mute" style={{ fontSize: 12.5 }}>{i.user?.login} · {timeAgo(Date.parse(i.updated_at))}{i.head ? ` · ${i.head.ref} → ${i.base?.ref}` : ''}</div></td><td><Badge tone={i.state === 'open' ? 'ok' : undefined}>{i.state}</Badge></td></tr>)}</tbody></table>;
}

function Commits({ base, def }: { base: string; def: string }) {
  const br = useGh<{ name: string }[]>(`${base}/branches?per_page=100`); const [branch, setBranch] = useState(def);
  const r = useGh<{ sha: string; html_url: string; commit: { message: string; author?: { name: string; date: string } } }[]>(`${base}/commits?per_page=30&sha=${encodeURIComponent(branch)}`, [branch]);
  return <div className="col">
    <Select aria-label="Branch" style={{ width: 240 }} value={branch} onChange={(e) => setBranch(e.target.value)}>{(br.data ?? [{ name: def }]).map((b) => <option key={b.name}>{b.name}</option>)}</Select>
    {r.error ? <ErrorBox msg={r.error} retry={r.reload} /> : !r.data ? <div className="mute">Loading…</div> : r.data.length === 0 ? <Empty title="No commits" /> :
      <table className="table"><tbody>{r.data.map((c) => <tr key={c.sha}><td className="mono" style={{ width: 80 }}><a className="link" href={c.html_url} target="_blank" rel="noopener noreferrer">{c.sha.slice(0, 7)}</a></td><td>{c.commit.message.split('\n')[0]}</td><td className="mute hide-sm">{c.commit.author?.name}</td><td className="mute">{c.commit.author ? timeAgo(Date.parse(c.commit.author.date)) : ''}</td></tr>)}</tbody></table>}
  </div>;
}

interface ApiCommit { sha: string; parents: { sha: string }[]; commit: { message: string; author?: { name: string; date: string } } }

/** The latest commits of up to eight branches (default first), drawn as one graph. */
function Graph({ base, def, web }: { base: string; def: string; web: string }) {
  const [state, setState] = useState<{ commits?: Commit[]; total?: number; error?: string }>({});
  useEffect(() => {
    let live = true;
    const get = <T,>(path: string) => gh<T>(path);
    (async () => {
      const branches = await get<{ name: string; commit: { sha: string } }[]>(`${base}/branches?per_page=100`);
      const pick = [...branches].sort((a, b) => Number(b.name === def) - Number(a.name === def)).slice(0, 8);
      const logs = await Promise.all(pick.map((b) => get<ApiCommit[]>(`${base}/commits?per_page=60&sha=${encodeURIComponent(b.name)}`)));
      const all = new Map<string, Commit>();
      for (const c of logs.flat()) all.set(c.sha, { oid: c.sha, parents: c.parents.map((p) => p.sha), message: c.commit.message.split('\n')[0] ?? '', author: c.commit.author?.name ?? '', date: Date.parse(c.commit.author?.date ?? '') || 0, refs: [] });
      for (const b of pick) all.get(b.commit.sha)?.refs.push(b.name);
      if (live) setState({ commits: [...all.values()], total: branches.length });
    })().catch((e) => { if (live) setState({ error: `Couldn’t load the graph (${(e as Error).message}).` }); });
    return () => { live = false; };
  }, [base, def]);
  if (state.error) return <ErrorBox msg={state.error} />;
  if (!state.commits) return <div className="mute">Loading…</div>;
  if (!state.commits.length) return <Empty title="No commits" />;
  return <div className="col"><div className="mute" style={{ fontSize: 12.5 }}>Latest 60 commits from {Math.min(8, state.total!)} of {state.total} branches.</div><CommitGraph commits={state.commits} href={(oid) => `${web}/commit/${oid}`} /></div>;
}

function Files({ base, def }: { base: string; def: string }) {
  const [sp, setSp] = useSearchParams(); const path = sp.get('path') ?? '';
  const r = useGh<any>(`${base}/contents/${path}?ref=${encodeURIComponent(def)}`, [path]);
  const go = (p: string) => { const n = new URLSearchParams(sp); if (p) n.set('path', p); else n.delete('path'); setSp(n); };
  const crumbs = path.split('/').filter(Boolean);
  if (/[^A-Za-z0-9_./-]/.test(path)) return <ErrorBox msg="Paths with spaces or special characters can’t be browsed here yet." />;
  return <div className="col">
    <div className="row wrap mono" style={{ fontSize: 13 }}><button className="btn ghost sm" onClick={() => go('')}>root</button>{crumbs.map((c, i) => <span key={i} className="row" style={{ gap: 4 }}>/<button className="btn ghost sm" onClick={() => go(crumbs.slice(0, i + 1).join('/'))}>{c}</button></span>)}</div>
    {r.error ? <ErrorBox msg={r.error} retry={r.reload} /> : !r.data ? <div className="mute">Loading…</div> : Array.isArray(r.data) ? (
      <table className="table"><tbody>{[...r.data].sort((a: any, b: any) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'dir' ? -1 : 1)).map((f: any) => <tr key={f.path} className="click" onClick={() => go(f.path)}><td className="mono">{f.type === 'dir' ? '▸ ' : ''}{f.name}</td><td className="mute" style={{ textAlign: 'right' }}>{f.type === 'file' ? `${(f.size / 1024).toFixed(1)} KB` : ''}</td></tr>)}</tbody></table>
    ) : r.data.encoding === 'base64' && r.data.size < 200_000 ? (
      <CodeBlock lang={path.split('.').pop() ?? ''} code={decode(r.data.content)} />
    ) : <Empty title="File not shown">This file is too large or not text. <a className="link" href={r.data.html_url} target="_blank" rel="noopener noreferrer">Open on GitHub</a>.</Empty>}
  </div>;
}

export function GitHubRepo() {
  const { owner, repo } = useParams(); const [sp, setSp] = useSearchParams(); const tab = (sp.get('tab') as Tab) ?? 'overview';
  const store = useStore(); const toast = useToast(); const { ws } = useActiveWorkspace();
  const base = `repos/${owner}/${repo}`;
  const info = useGh<Repo & { description: string | null; topics?: string[] }>(base);
  const readme = useGh<{ content: string; encoding: string }>(tab === 'overview' ? `${base}/readme` : null);
  const langs = useGh<Record<string, number>>(tab === 'overview' ? `${base}/languages` : null);
  const [state, setState] = useState<'open' | 'closed' | 'all'>('open');
  const setTab = (t: Tab) => { const n = new URLSearchParams(); if (t !== 'overview') n.set('tab', t); setSp(n); };
  const inWs = ws?.repos.some((r) => r.owner === owner && r.name === repo);
  const total = Object.values(langs.data ?? {}).reduce((a, b) => a + b, 0);
  return (
    <div className="page">
      <div className="page-h"><div className="grow"><div className="mute" style={{ fontSize: 13 }}><Link to="/app/github" className="link">GitHub</Link> / {owner}</div><h1>{repo}</h1>{info.data && <div className="sub">{info.data.description}</div>}</div>
        <div className="row wrap">{info.data && <a href={info.data.html_url} target="_blank" rel="noopener noreferrer"><Button>Open on GitHub</Button></a>}
          <Button variant="primary" disabled={!ws || inWs || !info.data} onClick={() => { if (ws && info.data) { store.put('workspaces', { ...ws, repos: [...ws.repos, { owner: owner!, name: repo!, branch: info.data.default_branch }] }); toast('Added to workspace', 'ok'); } }}>{inWs ? 'In workspace' : 'Add to workspace'}</Button></div></div>
      {info.error && <ErrorBox msg={info.error} retry={info.reload} />}
      <Panel flush>
        <Tabs value={tab} onChange={setTab} items={[{ id: 'overview', label: 'Overview' }, { id: 'pulls', label: 'Pull requests' }, { id: 'issues', label: 'Issues' }, { id: 'commits', label: 'Commits' }, { id: 'graph', label: 'Graph' }, { id: 'branches', label: 'Branches' }, { id: 'files', label: 'Files' }]} />
        <div className="panel-b" role="tabpanel">
          {tab === 'overview' && <div className="col" style={{ gap: 20 }}>
            {info.data && <div className="row wrap" style={{ gap: 20 }}>{info.data.private && <Badge>private</Badge>}<span className="dim">Default branch <span className="mono">{info.data.default_branch}</span></span><span className="dim">{info.data.stargazers_count} stars</span><span className="dim">{info.data.open_issues_count} open issues &amp; PRs</span></div>}
            {total > 0 && <div><div className="eyebrow" style={{ marginBottom: 8 }}>Languages</div><div className="row wrap" style={{ gap: 12 }}>{Object.entries(langs.data!).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, v]) => <span key={k} className="mono dim" style={{ fontSize: 13 }}>{k} {Math.round((v / total) * 100)}%</span>)}</div></div>}
            {readme.error ? <div className="mute">No README available.</div> : readme.data ? <div className="msg-ai"><Markdown text={decode(readme.data.content).slice(0, 60_000)} /></div> : <div className="mute">Loading README…</div>}
          </div>}
          {tab === 'pulls' && <div className="col"><Select aria-label="State" style={{ width: 140 }} value={state} onChange={(e) => setState(e.target.value as typeof state)}><option value="open">Open</option><option value="closed">Closed</option><option value="all">All</option></Select><ItemList key={state} path={`${base}/pulls?per_page=30&state=${state}`} empty="No pull requests" /></div>}
          {tab === 'issues' && <div className="col"><Select aria-label="State" style={{ width: 140 }} value={state} onChange={(e) => setState(e.target.value as typeof state)}><option value="open">Open</option><option value="closed">Closed</option><option value="all">All</option></Select><ItemList key={state} path={`${base}/issues?per_page=30&state=${state}`} empty="No issues" /></div>}
          {tab === 'commits' && info.data && <Commits base={base} def={info.data.default_branch} />}
          {tab === 'graph' && info.data && <Graph base={base} def={info.data.default_branch} web={info.data.html_url} />}
          {tab === 'branches' && <BranchList base={base} />}
          {tab === 'files' && info.data && <Files base={base} def={info.data.default_branch} />}
        </div>
      </Panel>
    </div>
  );
}

function BranchList({ base }: { base: string }) {
  const r = useGh<{ name: string; protected: boolean; commit: { sha: string } }[]>(`${base}/branches?per_page=100`);
  if (r.error) return <ErrorBox msg={r.error} retry={r.reload} />;
  if (!r.data) return <div className="mute">Loading…</div>;
  return <table className="table"><tbody>{r.data.map((b) => <tr key={b.name}><td className="mono">{b.name}</td><td>{b.protected && <Badge>protected</Badge>}</td><td className="mono mute">{b.commit.sha.slice(0, 7)}</td></tr>)}</tbody></table>;
}
void useCallback;
