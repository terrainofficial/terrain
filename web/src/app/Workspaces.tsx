import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { repoKey, type RepoRef, type Workspace } from '@terrain/shared';
import { Callout, Confirm, Dialog, Empty, Field, Icon, PageHead, Panel, useToast } from '../ui';
import { useCollection, useSettings, useStore } from '../lib/store';
import { useServices } from './services';
import { fsSupported } from '../lib/fsAccess';
import { useSession } from '../lib/session';
import { gh, ghErrorText, type GhRepo } from '../lib/github';

function WsForm({ ws, onClose }: { ws?: Workspace; onClose: () => void }) {
  const store = useStore(); const [name, setName] = useState(ws?.name ?? ''); const [desc, setDesc] = useState(ws?.description ?? ''); const [env, setEnv] = useState(Object.entries(ws?.env ?? {}).map(([k, v]) => `${k}=${v}`).join('\n')); const [err, setErr] = useState('');
  const save = () => {
    if (!name.trim()) return setErr('Name is required.');
    const e: Record<string, string> = {}; for (const line of env.split('\n').map((l) => l.trim()).filter(Boolean)) { const i = line.indexOf('='); if (i < 1) return setErr(`Invalid line “${line}”. Use KEY=value.`); e[line.slice(0, i).trim()] = line.slice(i + 1); }
    if (ws) store.patch('workspaces', ws.id, { name: name.trim(), description: desc, env: e });
    else { const w = store.create('workspaces', { name: name.trim(), description: desc, repos: [], env: e }); store.saveSettings({ activeWorkspaceId: w.id }); store.create('activity', { workspaceId: w.id, type: 'system', message: `Workspace “${w.name}” created` }); }
    onClose();
  };
  return <Dialog title={ws ? 'Edit workspace' : 'New workspace'} onClose={onClose} foot={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={save}>{ws ? 'Save' : 'Create'}</button></>}>
    <Field label="Name"><input className="input" value={name} onChange={(e) => setName(e.target.value)} autoFocus /></Field><Field label="Description"><input className="input" value={desc} onChange={(e) => setDesc(e.target.value)} /></Field>
    <Field label="Environment (non-secret)" hint="KEY=value per line. This is synced to the cloud — never put secrets here."><textarea className="textarea mono" rows={4} value={env} onChange={(e) => setEnv(e.target.value)} /></Field>{err && <div className="err">{err}</div>}</Dialog>;
}

export function AttachRepo({ ws, onClose }: { ws: Workspace; onClose: () => void }) {
  const store = useStore(); const session = useSession(); const [repos, setRepos] = useState<GhRepo[] | null>(null); const [err, setErr] = useState(''); const [q, setQ] = useState(''); const [manual, setManual] = useState('');
  useEffect(() => { if (!session.data?.user) return; gh.repos().then((r) => setRepos(r.repos)).catch((e) => setErr(ghErrorText(e))); }, [session.data?.user]);
  const add = (r: RepoRef) => { if (!ws.repos.some((x) => repoKey(x) === repoKey(r))) store.patch('workspaces', ws.id, { repos: [...ws.repos, r] }); onClose(); };
  const addManual = async () => { const [o, n] = manual.trim().split('/'); if (!o || !n) return setErr('Use owner/name.'); try { const r = await gh.repo(o, n); add({ owner: r.owner, name: r.name, defaultBranch: r.defaultBranch, private: r.private, permission: r.permission }); } catch (e) { setErr(ghErrorText(e)); } };
  return <Dialog title="Attach repository" onClose={onClose} wide>
    {!session.data?.user ? <Callout tone="warn">Sign in and connect GitHub to browse your repositories. Terrain never assumes you own a repository — only ones GitHub says you can access are listed.</Callout> : <>
      <Field label="Find by owner/name" hint="Any repository your GitHub account can access."><span className="split"><input className="input mono grow" placeholder="owner/name" value={manual} onChange={(e) => setManual(e.target.value)} /><button className="btn" onClick={() => void addManual()}>Check & attach</button></span></Field>
      <input className="input" placeholder="Filter your repositories…" value={q} onChange={(e) => setQ(e.target.value)} style={{ marginBottom: 8 }} aria-label="Filter repositories" />
      {err && <div className="err">{err}</div>}{!repos && !err && <div className="muted">Loading…</div>}
      {repos && <table className="table"><tbody>{repos.filter((r) => `${r.owner}/${r.name}`.toLowerCase().includes(q.toLowerCase())).slice(0, 60).map((r) => <tr key={`${r.owner}/${r.name}`}><td className="mono">{r.owner}/{r.name}</td><td className="muted">{r.private ? 'private' : 'public'} · {r.permission}</td><td><button className="btn sm" disabled={ws.repos.some((x) => repoKey(x) === `${r.owner}/${r.name}`)} onClick={() => add({ owner: r.owner, name: r.name, defaultBranch: r.defaultBranch, private: r.private, permission: r.permission })}>Attach</button></td></tr>)}</tbody></table>}</>}
  </Dialog>;
}

export function WorkspacesPage() {
  const workspaces = useCollection('workspaces'); const settings = useSettings(); const store = useStore(); const { fs } = useServices(); const toast = useToast();
  const [sp, setSp] = useSearchParams(); const [edit, setEdit] = useState<Workspace | null>(null); const [del, setDel] = useState<Workspace | null>(null); const [attach, setAttach] = useState<Workspace | null>(null);
  const [folders, setFolders] = useState<Record<string, string | null>>({});
  useEffect(() => { void Promise.all(workspaces.map(async (w) => [w.id, await fs.name(w.id)] as const)).then((e) => setFolders(Object.fromEntries(e))); }, [workspaces, fs]);
  return <div className="page">
    <PageHead title="Workspaces" sub="Boundaries for agents: repositories, a local folder, MCP servers and environment."><button className="btn primary" onClick={() => setSp({ new: '1' })}><Icon name="plus" />New workspace</button></PageHead>
    {!workspaces.length ? <Panel><Empty title="No workspaces" action={<button className="btn primary" onClick={() => setSp({ new: '1' })}>Create workspace</button>} /></Panel> : workspaces.map((w) => <Panel key={w.id} title={<span>{w.name}{w.id === (settings.activeWorkspaceId ?? workspaces[0]?.id) && <span className="badge ok" style={{ marginLeft: 8 }}>active</span>}</span>} actions={<span className="row">{w.id !== settings.activeWorkspaceId && <button className="btn sm" onClick={() => store.saveSettings({ activeWorkspaceId: w.id })}>Make active</button>}<button className="btn sm" onClick={() => setEdit(w)}>Edit</button><button className="btn sm danger" onClick={() => setDel(w)}>Delete</button></span>}>
      <div className="stack">{w.description && <div className="ink2">{w.description}</div>}
        <div><div className="label" style={{ marginBottom: 6 }}>Local folder</div><div className="split"><Icon name="folder" /><span className="grow mono">{folders[w.id] ?? 'not attached'}</span>
          {fsSupported() ? <><button className="btn sm" onClick={() => void fs.pick(w.id).then((n) => { setFolders({ ...folders, [w.id]: n }); toast(`Folder “${n}” attached`); }).catch((e) => { if ((e as Error).name !== 'AbortError') toast((e as Error).message, 'err'); })}>{folders[w.id] ? 'Change' : 'Attach folder'}</button>{folders[w.id] && <button className="btn sm" onClick={() => void fs.forget(w.id).then(() => setFolders({ ...folders, [w.id]: null }))}>Detach</button>}</> : <span className="badge warn">Not supported in this browser</span>}</div>
          <div className="hint">Agents can only reach files inside this folder, and still ask before reading or writing.</div></div>
        <div><div className="label" style={{ marginBottom: 6 }}>Repositories</div>{!w.repos.length ? <div className="hint">None attached.</div> : w.repos.map((r) => <div key={repoKey(r)} className="split" style={{ marginBottom: 4 }}><Icon name="branch" /><span className="grow mono">{repoKey(r)}</span><span className="muted">{r.private ? 'private' : 'public'}{r.permission ? ` · ${r.permission}` : ''}</span><button className="btn sm" onClick={() => store.patch('workspaces', w.id, { repos: w.repos.filter((x) => repoKey(x) !== repoKey(r)) })}>Detach</button></div>)}<button className="btn sm" onClick={() => setAttach(w)}><Icon name="plus" />Attach repository</button></div>
        {Object.keys(w.env).length > 0 && <div><div className="label" style={{ marginBottom: 6 }}>Environment</div><pre className="pre">{Object.entries(w.env).map(([k, v]) => `${k}=${v}`).join('\n')}</pre></div>}</div></Panel>)}
    {sp.get('new') === '1' && <WsForm onClose={() => setSp({})} />}{edit && <WsForm ws={edit} onClose={() => setEdit(null)} />}{attach && <AttachRepo ws={attach} onClose={() => setAttach(null)} />}
    {del && <Confirm danger title="Delete workspace" confirmLabel="Delete workspace" onClose={() => setDel(null)} onConfirm={() => { for (const c of ['agents', 'tasks', 'mcpServers', 'approvals', 'activity'] as const) for (const r of store.all(c).filter((x) => (x as { workspaceId: string }).workspaceId === del.id)) { if (c === 'agents') for (const m of store.all('messages').filter((m) => m.agentId === r.id)) store.remove('messages', m.id); store.remove(c, r.id); } void fs.forget(del.id); store.remove('workspaces', del.id); if (settings.activeWorkspaceId === del.id) store.saveSettings({ activeWorkspaceId: undefined }); }}>Delete “{del.name}” with all of its agents, tasks, MCP servers and history? This cannot be undone.</Confirm>}
  </div>;
}
