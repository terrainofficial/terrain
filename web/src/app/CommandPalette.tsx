import { useMemo, useRef, useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { createPortal } from 'react-dom';
import { useCollection, useStore } from '../lib/store';
import { useServices } from './services';

interface Cmd { id: string; label: string; hint?: string; run: () => void }
export function CommandPalette({ onClose }: { onClose: () => void }) {
  const nav = useNavigate(); const store = useStore(); const { sync } = useServices();
  const agents = useCollection('agents'); const tasks = useCollection('tasks'); const workspaces = useCollection('workspaces');
  const [q, setQ] = useState(''); const [i, setI] = useState(0); const inp = useRef<HTMLInputElement>(null);
  useEffect(() => inp.current?.focus(), []);
  const go = (p: string) => () => nav(p);
  const cmds = useMemo<Cmd[]>(() => [
    ...(['', 'agents', 'tasks', 'mcp', 'workspaces', 'github', 'activity', 'approvals', 'context', 'settings'] as const).map((p) => ({ id: `go-${p}`, label: `Go to ${p === '' ? 'Overview' : p === 'mcp' ? 'MCP' : p === 'github' ? 'GitHub' : p[0]!.toUpperCase() + p.slice(1)}`, run: go(`/app/${p}`) })),
    { id: 'new-agent', label: 'Create agent', hint: 'Agents', run: go('/app/agents?new=1') },
    { id: 'new-task', label: 'Create task', hint: 'Tasks', run: go('/app/tasks?new=1') },
    { id: 'new-ws', label: 'Create workspace', hint: 'Workspaces', run: go('/app/workspaces?new=1') },
    { id: 'add-mcp', label: 'Add MCP server', hint: 'MCP', run: go('/app/mcp?new=1') },
    { id: 'sync', label: 'Sync now', hint: 'Cloud', run: () => void sync.syncNow() },
    { id: 'docs', label: 'Open documentation', run: () => window.open('/docs', '_blank') },
    ...workspaces.map((w) => ({ id: `ws-${w.id}`, label: `Switch workspace: ${w.name}`, run: () => store.saveSettings({ activeWorkspaceId: w.id }) })),
    ...agents.map((a) => ({ id: `ag-${a.id}`, label: `Agent: ${a.name}`, hint: a.status, run: go(`/app/agents/${a.id}`) })),
    ...tasks.slice(-30).map((t) => ({ id: `tk-${t.id}`, label: `Task: ${t.title}`, hint: t.status, run: go(`/app/tasks/${t.id}`) })),
  ], [agents, tasks, workspaces]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = useMemo(() => { const n = q.trim().toLowerCase(); return (n ? cmds.filter((c) => n.split(/\s+/).every((w) => c.label.toLowerCase().includes(w))) : cmds).slice(0, 12); }, [q, cmds]);
  useEffect(() => setI(0), [q]);
  const exec = (c?: Cmd) => { if (!c) return; onClose(); c.run(); };
  return createPortal(<div className="overlay top" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
    <div className="palette" role="dialog" aria-label="Command palette">
      <input ref={inp} placeholder="Type a command, agent or task…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Command" onKeyDown={(e) => {
        if (e.key === 'Escape') onClose(); else if (e.key === 'ArrowDown') { e.preventDefault(); setI((x) => Math.min(x + 1, shown.length - 1)); } else if (e.key === 'ArrowUp') { e.preventDefault(); setI((x) => Math.max(x - 1, 0)); } else if (e.key === 'Enter') exec(shown[i]);
      }} />
      <ul role="listbox" style={{ listStyle: 'none', margin: 0, padding: 0, maxHeight: 360, overflow: 'auto' }}>
        {shown.map((c, k) => <li key={c.id} role="option" aria-selected={k === i} onMouseEnter={() => setI(k)} onClick={() => exec(c)} style={{ display: 'flex', padding: '0 14px', height: 32, alignItems: 'center', cursor: 'pointer', background: k === i ? 'rgba(255,255,255,.1)' : undefined, borderLeft: `2px solid ${k === i ? 'var(--grass)' : 'transparent'}` }}><span style={{ flex: 1 }}>{c.label}</span>{c.hint && <span className="muted mono" style={{ fontSize: 11 }}>{c.hint}</span>}</li>)}
        {!shown.length && <li className="muted" style={{ padding: 14 }}>No matches</li>}
      </ul>
    </div></div>, document.body);
}
