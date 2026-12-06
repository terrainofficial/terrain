import { useEffect, useState } from 'react';
import { GITHUB_SCOPE_TIERS, type GithubTier } from '@terrain/shared';
import { Badge, Callout, Empty, PageHead, Panel, Tabs, Icon } from '../ui';
import { signInUrl, useSession } from '../lib/session';
import { gh, ghErrorText, type GhBranch, type GhCommit, type GhContent, type GhIssue, type GhOrg, type GhPull, type GhRepo, type GhStatus } from '../lib/github';
import { relTime } from '../lib/ids';
import { useActiveWorkspace } from './hooks';
import { useStore } from '../lib/store';
import { repoKey } from '@terrain/shared';
import { useOnline } from '../lib/net';

function useAsync<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [s, set] = useState<{ data?: T; err?: string; loading: boolean }>({ loading: true });
  useEffect(() => { let dead = false; set({ loading: true }); fn().then((data) => !dead && set({ data, loading: false })).catch((e) => !dead && set({ err: ghErrorText(e), loading: false })); return () => { dead = true; }; }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  return s;
}
const Load = ({ s, children }: { s: { err?: string; loading: boolean }; children: React.ReactNode }) => s.loading ? <div className="panel-body muted">Loading…</div> : s.err ? <div className="panel-body"><Callout tone="danger">{s.err}</Callout></div> : <>{children}</>;

function RepoView({ repo, onBack }: { repo: GhRepo; onBack: () => void }) {
  const [tab, setTab] = useState<'pulls' | 'issues' | 'branches' | 'commits' | 'files'>('pulls'); const [path, setPath] = useState(''); const [ref, setRef] = useState<string | undefined>(); const ws = useActiveWorkspace(); const store = useStore();
  const attached = ws?.repos.some((r) => repoKey(r) === `${repo.owner}/${repo.name}`);
  const pulls = useAsync<GhPull[]>(() => tab === 'pulls' ? gh.pulls(repo.owner, repo.name) : Promise.resolve([]), [tab, repo.name]);
  const issues = useAsync<GhIssue[]>(() => tab === 'issues' ? gh.issues(repo.owner, repo.name) : Promise.resolve([]), [tab, repo.name]);
  const branches = useAsync<GhBranch[]>(() => tab === 'branches' ? gh.branches(repo.owner, repo.name) : Promise.resolve([]), [tab, repo.name]);
  const commits = useAsync<GhCommit[]>(() => tab === 'commits' ? gh.commits(repo.owner, repo.name) : Promise.resolve([]), [tab, repo.name]);
  const files = useAsync<GhContent | null>(() => tab === 'files' ? gh.contents(repo.owner, repo.name, path, ref) : Promise.resolve(null), [tab, path, ref, repo.name]);
  return <Panel flush title={<span className="row"><button className="btn sm" onClick={onBack}>← Repositories</button><span className="mono">{repo.owner}/{repo.name}</span><Badge>{repo.private ? 'private' : 'public'}</Badge><Badge tone={repo.permission === 'pull' ? 'warn' : 'ok'}>{repo.permission}</Badge></span>}
    actions={ws && <button className="btn sm" disabled={attached} onClick={() => store.patch('workspaces', ws.id, { repos: [...ws.repos, { owner: repo.owner, name: repo.name, defaultBranch: repo.defaultBranch, private: repo.private, permission: repo.permission }] })}>{attached ? 'Attached to workspace' : `Attach to ${ws.name}`}</button>}>
    <Tabs value={tab} onChange={setTab} tabs={[{ id: 'pulls', label: 'Pull requests' }, { id: 'issues', label: 'Issues' }, { id: 'branches', label: 'Branches' }, { id: 'commits', label: 'Commits' }, { id: 'files', label: 'Files' }]} />
    {tab === 'pulls' && <Load s={pulls}>{!pulls.data?.length ? <Empty title="No open pull requests" /> : <table className="table"><tbody>{pulls.data.map((p) => <tr key={p.number}><td className="mono">#{p.number}</td><td><a href={p.url} target="_blank" rel="noreferrer">{p.title}</a>{p.draft && <> <Badge>draft</Badge></>}</td><td className="muted mono">{p.head} → {p.base}</td><td className="muted">{p.author}</td><td className="muted">{relTime(p.updatedAt)}</td></tr>)}</tbody></table>}</Load>}
    {tab === 'issues' && <Load s={issues}>{!issues.data?.length ? <Empty title="No open issues" /> : <table className="table"><tbody>{issues.data.map((p) => <tr key={p.number}><td className="mono">#{p.number}</td><td><a href={p.url} target="_blank" rel="noreferrer">{p.title}</a> {p.labels.map((l) => <Badge key={l}>{l}</Badge>)}</td><td className="muted">{p.author}</td><td className="muted">{p.comments} comments</td><td className="muted">{relTime(p.updatedAt)}</td></tr>)}</tbody></table>}</Load>}
    {tab === 'branches' && <Load s={branches}><table className="table"><tbody>{branches.data?.map((b) => <tr key={b.name} className="click" onClick={() => { setRef(b.name); setPath(''); setTab('files'); }}><td className="mono">{b.name}</td><td>{b.protected && <Badge>protected</Badge>}{b.name === repo.defaultBranch && <Badge tone="ok">default</Badge>}</td><td className="muted mono">{b.sha.slice(0, 7)}</td></tr>)}</tbody></table></Load>}
    {tab === 'commits' && <Load s={commits}><table className="table"><tbody>{commits.data?.map((c) => <tr key={c.sha}><td className="mono"><a href={c.url} target="_blank" rel="noreferrer">{c.sha.slice(0, 7)}</a></td><td className="truncate" style={{ maxWidth: 480 }}>{c.message.split('\n')[0]}</td><td className="muted">{c.author}</td><td className="muted">{c.date ? relTime(c.date) : ''}</td></tr>)}</tbody></table></Load>}
    {tab === 'files' && <Load s={files}>
      <div className="panel-body" style={{ paddingBottom: 0 }}><span className="mono muted">{ref ? `[${ref}] ` : ''}/{path}</span>{path && <button className="btn sm" style={{ marginLeft: 8 }} onClick={() => setPath(path.split('/').slice(0, -1).join('/'))}>Up</button>}</div>
      {files.data?.type === 'dir' && <table className="table"><tbody>{(files.data as { entries: { name: string; path: string; type: string; size: number }[] }).entries.map((e) => <tr key={e.path} className={e.type === 'dir' ? 'click' : ''} onClick={() => e.type === 'dir' && setPath(e.path)}><td className="mono"><Icon name={e.type === 'dir' ? 'folder' : 'file'} /> {e.name}</td><td className="muted">{e.type === 'file' ? `${e.size} B` : ''}</td>{e.type === 'file' && <td><button className="btn sm" onClick={() => setPath(e.path)}>Open</button></td>}</tr>)}</tbody></table>}
      {files.data?.type === 'file' && <div className="panel-body"><pre className="pre" style={{ maxHeight: 420 }}>{(files.data as { content: string | null }).content ?? '[binary or too large to display]'}</pre></div>}</Load>}
  </Panel>;
}

export function GitHubPage() {
  const session = useSession(); const online = useOnline(); const user = session.data?.user; const [owner, setOwner] = useState(''); const [sel, setSel] = useState<GhRepo | null>(null); const [tier, setTier] = useState<GithubTier>('public');
  const status = useAsync<GhStatus>(() => user && online ? gh.status() : Promise.resolve({ connected: false } as GhStatus), [user?.id, online]);
  const orgs = useAsync<GhOrg[]>(() => status.data?.connected ? gh.orgs() : Promise.resolve([]), [status.data?.connected]);
  const repos = useAsync(() => status.data?.connected ? gh.repos(owner || undefined) : Promise.resolve({ repos: [], hasMore: false }), [status.data?.connected, owner]);
  return <div className="page">
    <PageHead title="GitHub" sub="Organisations, repositories and activity you have access to. Terrain never assumes you own anything." />
    {!session.reachable ? <Panel><Empty title="Server not reachable">GitHub features need the Terrain server (it holds the token so your browser never does). Local features keep working.</Empty></Panel>
      : !user ? <Panel><Empty title="Sign in to use GitHub" action={<a className="btn primary" href={signInUrl('github', { tier: 'public' })}>Sign in with GitHub</a>}>Or sign in with Google first and connect GitHub afterwards.</Empty></Panel>
      : !online ? <Callout tone="warn">Offline — GitHub data can’t be loaded right now.</Callout>
      : status.loading ? <div className="muted">Checking connection…</div>
      : !status.data?.connected ? <Panel title="Connect GitHub"><div className="stack"><div className="ink2">{status.data?.reason === 'token_invalid' ? 'GitHub rejected the stored token. Reconnect to continue.' : 'Choose how much access to grant. You can reconnect with different access at any time.'}</div>
        <Field2 tier={tier} setTier={setTier} /><div><a className="btn primary" href={signInUrl('github', { intent: 'link', tier })}>Connect GitHub</a></div></div></Panel>
      : <>
        <div className="split"><span className="mono">@{status.data.login}</span><span className="muted">scopes: {status.data.scopes?.join(', ') || 'none (public data only)'}</span>{!status.data.scopes?.includes('repo') && <a className="btn sm" href={signInUrl('github', { intent: 'link', tier: 'private' })}>Grant private-repo access</a>}</div>
        {sel ? <RepoView repo={sel} onBack={() => setSel(null)} /> :
          <Panel flush title="Repositories" actions={<select className="select" style={{ width: 200 }} value={owner} onChange={(e) => setOwner(e.target.value)} aria-label="Owner"><option value="">My account</option>{orgs.data?.map((o) => <option key={o.login} value={o.login}>{o.login}</option>)}</select>}>
            <Load s={repos}>{!repos.data?.repos.length ? <Empty title="No repositories">Nothing visible with the current access{!status.data.scopes?.includes('repo') ? ' — private repositories need the private access grant.' : '.'}</Empty> :
              <table className="table"><thead><tr><th>Repository</th><th>Access</th><th>Language</th><th>Updated</th></tr></thead><tbody>{repos.data.repos.map((r) => <tr key={`${r.owner}/${r.name}`} className="click" onClick={() => setSel(r)}><td className="mono">{r.owner}/{r.name} {r.archived && <Badge>archived</Badge>}</td><td className="muted">{r.private ? 'private' : 'public'} · {r.permission}</td><td className="muted">{r.language ?? ''}</td><td className="muted">{r.pushedAt ? relTime(r.pushedAt) : ''}</td></tr>)}</tbody></table>}</Load></Panel>}
      </>}
  </div>;
}
function Field2({ tier, setTier }: { tier: GithubTier; setTier: (t: GithubTier) => void }) {
  return <div className="stack" role="radiogroup" aria-label="GitHub access level">{(Object.entries(GITHUB_SCOPE_TIERS) as [GithubTier, (typeof GITHUB_SCOPE_TIERS)[GithubTier]][]).filter(([k]) => k !== 'identity').map(([k, t]) => <label key={k} className="check" style={{ alignItems: 'flex-start' }}><input type="radio" name="tier" checked={tier === k} onChange={() => setTier(k)} style={{ marginTop: 3 }} /><span><b>{t.label}</b> <span className="mono muted">{t.scopes.join(' ')}</span><div className="hint">{t.why}</div></span></label>)}</div>;
}
