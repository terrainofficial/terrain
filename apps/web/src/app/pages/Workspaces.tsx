import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { RepoRef, Workspace } from '@terrain/shared';
import { useAgents, usePlain, useStore, useTasks } from '../../data/hooks';
import { connectFolder, fsSupported } from '../../agent/tools';
import type { Doc } from '../../data/store';
import { newWorkspace } from '../../session';
import { useActiveWorkspace } from '../workspace';
import { RepoControl } from '../RepoControl';
import { Badge, Button, ConfirmDialog, Dialog, Empty, Field, Input, Panel, Textarea, useToast } from '../../ui';

function FolderField({ wsId }: { wsId: string }) {
  const store = useStore(); const toast = useToast();
  const rec = usePlain<{ id: string; name: string } | null>('handles', (s) => s.plainGet<{ id: string; name: string }>('handles', wsId).then((r) => r ?? null), null);
  const connect = async () => {
    try { const n = await connectFolder(store, wsId); toast(`Connected “${n}”`, 'ok'); }
    catch (e) { if ((e as Error).name !== 'AbortError') toast('Couldn’t open that folder.', 'bad'); }
  };
  return (
    <Field label="Local folder" hint="Lets agents with the Files tool read and write inside this one folder, only after you approve each action. The folder stays on this device and is never synced.">
      {() => !fsSupported() ? <div className="mute">Your browser can’t give websites access to folders. Try a Chromium-based browser such as Chrome, Edge or Arc.</div> : (
        <div className="row wrap">
          {rec ? <><Badge tone="ok">{rec.name}</Badge><span className="grow" /><Button size="sm" onClick={() => void connect()}>Change</Button><Button size="sm" variant="danger" onClick={() => void store.plainDelete('handles', wsId)}>Disconnect</Button></>
            : <><span className="mute grow">No folder connected.</span><Button size="sm" onClick={() => void connect()}>Connect folder…</Button></>}
        </div>)}
    </Field>
  );
}

function EditDialog({ initial, onClose }: { initial: (Workspace & Doc) | null; onClose: () => void }) {
  const store = useStore(); const toast = useToast(); const { select } = useActiveWorkspace();
  const [name, setName] = useState(initial?.name ?? '');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [context, setContext] = useState(initial?.context ?? '');
  const [repos, setRepos] = useState<RepoRef[]>(initial?.repos ?? []);
  const [repoText, setRepoText] = useState('');
  const [env, setEnv] = useState(Object.entries(initial?.env ?? {}).map(([k, v]) => `${k}=${v}`).join('\n'));
  const addRepo = () => {
    const m = /^(?:https:\/\/github\.com\/)?([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:#([\w./-]+))?\/?$/.exec(repoText.trim());
    if (!m) { toast('Use the form owner/name or a github.com URL', 'bad'); return; }
    setRepos((r) => [...r.filter((x) => !(x.owner === m[1] && x.name === m[2])), { owner: m[1]!, name: m[2]!, branch: m[3] }]); setRepoText('');
  };
  const save = () => {
    if (!name.trim()) return;
    const envObj: Record<string, string> = {};
    for (const line of env.split('\n')) { const i = line.indexOf('='); if (i > 0) envObj[line.slice(0, i).trim()] = line.slice(i + 1).trim(); }
    const base = initial ?? newWorkspace(name.trim());
    const saved = store.put('workspaces', { ...base, name: name.trim(), description: description.trim(), context, repos, env: envObj });
    if (!initial) select(saved.id);
    toast(initial ? 'Workspace saved' : 'Workspace created', 'ok'); onClose();
  };
  return (
    <Dialog wide title={initial ? 'Edit workspace' : 'New workspace'} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!name.trim()} onClick={save}>Save</Button></>}>
      <Field label="Name">{(id) => <Input id={id} data-autofocus value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />}</Field>
      <Field label="Description">{(id) => <Input id={id} value={description} maxLength={300} onChange={(e) => setDescription(e.target.value)} />}</Field>
      <Field label="Repositories" hint="Agents in this workspace can use these repos through GitHub, within the permissions you grant.">
        {(id) => (<>
          <div className="row"><Input id={id} className="mono" placeholder="owner/name  or  owner/name#branch" value={repoText} onChange={(e) => setRepoText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), addRepo())} /><Button onClick={addRepo}>Add</Button></div>
          <div className="row wrap">{repos.map((r) => <Badge key={`${r.owner}/${r.name}`}>{r.owner}/{r.name}{r.branch ? `#${r.branch}` : ''} <button className="btn ghost sm icon" style={{ height: 16, width: 16 }} aria-label={`Remove ${r.owner}/${r.name}`} onClick={() => setRepos((x) => x.filter((y) => y !== r))}>✕</button></Badge>)}</div>
        </>)}
      </Field>
      {initial && <Field label="Repository zip" hint="Stored only in this browser. Agents can read, search and edit it; download it to get your changes back. Uploading a new zip replaces it.">{() => <RepoControl key={initial.id} wsId={initial.id} />}</Field>}
      {initial ? <FolderField wsId={initial.id} /> : <Field label="Local folder" hint="Save the workspace first, then edit it to connect a folder.">{() => <span className="mute">Not connected.</span>}</Field>}
      <Field label="Project context" hint="Free text included in agent prompts for this workspace.">{(id) => <Textarea id={id} value={context} onChange={(e) => setContext(e.target.value)} />}</Field>
      <Field label="Environment (non-secret)" hint="KEY=value per line. Shown to agents. Never put secrets here — they sync.">{(id) => <Textarea id={id} className="mono" value={env} onChange={(e) => setEnv(e.target.value)} />}</Field>
    </Dialog>
  );
}

export function Workspaces() {
  const { ws: active, all, select } = useActiveWorkspace();
  const store = useStore(); const toast = useToast();
  const agents = useAgents(), tasks = useTasks();
  const [params, setParams] = useSearchParams();
  const [edit, setEdit] = useState<(Workspace & Doc) | null | 'new'>(params.get('new') ? 'new' : null);
  const [del, setDel] = useState<(Workspace & Doc) | null>(null);
  const closeEdit = () => { setEdit(null); if (params.has('new')) { params.delete('new'); setParams(params, { replace: true }); } };

  const remove = (w: Workspace & Doc) => {
    for (const a of agents.filter((x) => x.ws === w.id)) store.remove('agents', a.id);
    for (const t of tasks.filter((x) => x.ws === w.id)) store.remove('tasks', t.id);
    for (const c of ['events', 'approvals', 'mcpServers'] as const) for (const d of store.list<Doc & { ws: string }>(c).filter((x) => x.ws === w.id)) store.remove(c, d.id);
    store.remove('workspaces', w.id);
    toast('Workspace deleted', 'ok');
  };

  return (
    <div className="page">
      <div className="page-h"><div className="grow"><h1>Workspaces</h1><div className="sub">Each workspace groups repos, agents, tasks and MCP servers.</div></div><Button variant="primary" onClick={() => setEdit('new')}>New workspace</Button></div>
      {all.length === 0 ? <Empty title="No workspaces" action={<Button variant="primary" onClick={() => setEdit('new')}>Create one</Button>}>A workspace holds the context an agent works in.</Empty> : (
        <div className="grid-2">{all.map((w) => (
          <Panel key={w.id} title={<span className="row">{w.name}{w.id === active?.id && <Badge tone="ok">active</Badge>}</span>} actions={<><Button size="sm" variant="ghost" onClick={() => setEdit(w)}>Edit</Button><Button size="sm" variant="ghost" disabled={all.length < 2} title={all.length < 2 ? 'Keep at least one workspace' : undefined} onClick={() => setDel(w)}>Delete</Button></>}>
            <div className="col">
              <p className="dim">{w.description || 'No description.'}</p>
              <div className="row wrap">{w.repos.length ? w.repos.map((r) => <Badge key={`${r.owner}/${r.name}`}>{r.owner}/{r.name}</Badge>) : <span className="mute">No repositories</span>}</div>
              <div className="row mute mono" style={{ fontSize: 12 }}>
                <span>{agents.filter((a) => a.ws === w.id).length} agents</span><span>·</span><span>{tasks.filter((t) => t.ws === w.id).length} tasks</span>
                <span className="grow" />{w.id !== active?.id && <Button size="sm" onClick={() => select(w.id)}>Switch to</Button>}
              </div>
            </div>
          </Panel>))}</div>
      )}
      {edit && <EditDialog initial={edit === 'new' ? null : edit} onClose={closeEdit} />}
      {del && <ConfirmDialog danger title="Delete workspace" confirmLabel="Delete" typeToConfirm={del.name} body={<>This deletes “{del.name}” with its agents, tasks, activity, approvals and MCP server entries on this device{store.principal === 'local' ? '.' : ' and, once synced, on your other devices.'}</>} onConfirm={() => remove(del)} onClose={() => setDel(null)} />}
    </div>
  );
}
