import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { getRepo, isText, saveRepo, status, text, type RepoRecord } from '../../agent/repo';
import { usePlain, useStore } from '../../data/hooks';
import { useActiveWorkspace } from '../workspace';
import { diffLines } from '../../lib/diff';
import { Button, Empty, Panel, Tabs } from '../../ui';
import { RepoControl } from '../RepoControl';
import { CommitGraph } from '../CommitGraph';

type Node = { name: string; path: string; mark?: string; children?: Node[] };

/** Folders first, then files; a folder is marked when anything inside it changed. */
function tree(paths: string[], marks: Map<string, string>): Node[] {
  const root: Node = { name: '', path: '', children: [] };
  for (const path of paths) {
    let at = root;
    const parts = path.split('/');
    parts.forEach((name, i) => {
      const sub = parts.slice(0, i + 1).join('/');
      const leaf = i === parts.length - 1;
      let next = at.children!.find((c) => c.name === name && !!c.children === !leaf);
      if (!next) { next = { name, path: sub, children: leaf ? undefined : [] }; at.children!.push(next); }
      if (marks.has(path)) next.mark = leaf ? marks.get(path) : '•';
      at = next;
    });
  }
  const sort = (n: Node) => { n.children?.sort((a, b) => Number(!!b.children) - Number(!!a.children) || a.name.localeCompare(b.name)); n.children?.forEach(sort); };
  sort(root);
  return root.children!;
}

function Tree({ nodes, open, toggle, selected, select, depth = 0 }: { nodes: Node[]; open: Set<string>; toggle: (p: string) => void; selected: string; select: (p: string) => void; depth?: number }) {
  return <>{nodes.map((n) => (
    <div key={`${n.path}${n.children ? '/' : ''}`}>
      <button className={`tree-item ${n.path === selected ? 'on' : ''}`} style={{ paddingLeft: 8 + depth * 14 }} aria-expanded={n.children ? open.has(n.path) : undefined} onClick={() => (n.children ? toggle(n.path) : select(n.path))}>
        <span className="tree-arrow">{n.children ? (open.has(n.path) ? '▾' : '▸') : ''}</span><span className="trunc grow">{n.name}</span>
        {n.mark && <span className={`tree-mark ${n.mark}`}>{n.mark}</span>}
      </button>
      {n.children && open.has(n.path) && <Tree nodes={n.children} open={open} toggle={toggle} selected={selected} select={select} depth={depth + 1} />}
    </div>
  ))}</>;
}

function FileView({ repo, path, onRevert }: { repo: RepoRecord; path: string; onRevert: () => void }) {
  const now = repo.files[path], before = repo.base?.[path];
  const data = now ?? before;
  if (!data) return <Empty title="Pick a file">Select a file in the tree to read it or see what changed.</Empty>;
  const changed = !!repo.base && status(repo).some((c) => c.path === path);
  const binary = !isText(data) || data.length > 300_000;
  const diff = !binary && changed ? diffLines(before ? text(before) : '', now ? text(now) : '') : null;
  return (
    <div className="col" style={{ minWidth: 0 }}>
      <div className="row wrap"><span className="mono grow trunc">{path}</span>{changed && <Button size="sm" variant="danger" onClick={onRevert}>Undo changes to this file</Button>}</div>
      {binary ? <div className="mute">This file is too large or not text.</div>
        : <pre className="code-view">{(diff ?? text(data).split('\n').map((t) => ({ kind: ' ' as const, text: t }))).map((l, i) => <div key={i} className={l.kind === '+' ? 'add' : l.kind === '-' ? 'del' : ''}>{diff ? `${l.kind} ` : ''}{l.text || ' '}</div>)}</pre>}
    </div>
  );
}

export function Repo() {
  const { ws } = useActiveWorkspace();
  const store = useStore();
  const repo = usePlain<RepoRecord | null>('handles', (s) => (ws ? getRepo(s, ws.id).then((r) => r ?? null) : Promise.resolve(null)), null);
  const [tab, setTab] = useState<'files' | 'changes' | 'history'>('files');
  const [open, setOpen] = useState(new Set<string>());
  const [selected, setSelected] = useState('');
  const changes = useMemo(() => (repo ? status(repo) : []), [repo]);
  const marks = useMemo(() => new Map(changes.map((c) => [c.path, c.mark])), [changes]);
  const nodes = useMemo(() => (repo ? tree([...new Set([...Object.keys(repo.files), ...changes.map((c) => c.path)])], marks) : []), [repo, changes, marks]);
  const toggle = (p: string) => setOpen((o) => { const n = new Set(o); if (!n.delete(p)) n.add(p); return n; });
  const revert = async () => {
    const r = ws && (await getRepo(store, ws.id));
    if (!r?.base) return;
    const files = { ...r.files };
    const old = r.base[selected];
    if (old) files[selected] = old; else delete files[selected];
    await saveRepo(store, { ...r, files });
  };
  if (!ws) return null;
  return (
    <div className="page">
      <div className="page-h"><div className="grow"><h1>Repo</h1><div className="sub">{repo ? `${repo.name} · ${Object.keys(repo.files).length} files · ${changes.length} changed since upload` : 'Upload a zip of a project to browse it.'}</div></div></div>
      <RepoControl key={ws.id} wsId={ws.id} />
      {repo && <Panel flush>
        <Tabs value={tab} onChange={setTab} items={[{ id: 'files', label: 'Files' }, { id: 'changes', label: `Changes (${changes.length})` }, { id: 'history', label: 'History' }]} />
        <div className="panel-b" role="tabpanel">
          {tab === 'history' ? (repo.history?.length ? <CommitGraph commits={repo.history} /> : <Empty title="No git history in this zip">Zip the whole project folder, including its hidden .git folder (a zip downloaded from GitHub does not have one), then use Replace. For a GitHub repo, <Link className="link" to="/app/github">open it here</Link> and choose Graph.</Empty>)
            : tab === 'changes' && !changes.length ? <Empty title="Nothing changed">{repo.base ? 'Edits by you or an agent show up here.' : 'Upload the zip again to start tracking changes.'}</Empty>
            : <div className="repo-split">
              <div className="tree">{tab === 'files' ? <Tree nodes={nodes} open={open} toggle={toggle} selected={selected} select={setSelected} />
                : changes.map((c) => <button key={c.path} className={`tree-item ${c.path === selected ? 'on' : ''}`} onClick={() => setSelected(c.path)}><span className={`tree-mark ${c.mark}`}>{c.mark}</span><span className="trunc grow">{c.path}</span></button>)}</div>
              <FileView repo={repo} path={selected} onRevert={() => void revert()} />
            </div>}
        </div>
      </Panel>}
    </div>
  );
}
