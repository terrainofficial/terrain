import { useMemo, useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useApprovals, useStore, useDocs } from '../data/hooks';
import { useSession } from '../session';
import { useOnline } from '../lib/useOnline';
import { useWorld } from '../world/WorldProvider';
import { Button, Menu, Select, StatusDot } from '../ui';
import { CommandPalette, useShortcuts, type Command } from './Palette';
import { useActiveWorkspace } from './workspace';
import { useSync } from '../data/syncContext';
import { Logo } from './Logo';

export const NAV = [
  { to: '/app', label: 'Overview', key: 'o', end: true },
  { to: '/app/agents', label: 'Agents', key: 'a' },
  { to: '/app/tasks', label: 'Tasks', key: 't' },
  { to: '/app/mcp', label: 'MCP', key: 'm' },
  { to: '/app/workspaces', label: 'Workspaces', key: 'w' },
  { to: '/app/github', label: 'GitHub', key: 'h' },
  { to: '/app/activity', label: 'Activity', key: 'y' },
  { to: '/app/approvals', label: 'Approvals', key: 'p' },
  { to: '/app/context', label: 'Personal Context', key: 'c' },
  { to: '/app/settings', label: 'Settings', key: 's' },
] as const;

export function Shell() {
  const [side, setSide] = useState(false);
  const [pal, setPal] = useState(false);
  const nav = useNavigate();
  const online = useOnline();
  const { user, signOut, accounts, switchAccount, serverReachable } = useSession();
  const { ws, all, select } = useActiveWorkspace();
  const approvals = useApprovals(ws?.id).filter((a) => a.state === 'pending').length;
  const sync = useSync();
  const { env, stats } = useWorld();
  const store = useStore();
  void useDocs;

  const goto = useMemo(() => Object.fromEntries(NAV.map((n) => [n.key, n.to])), []);
  useShortcuts(() => setPal(true), goto);

  const commands = useMemo<Command[]>(() => [
    ...NAV.map((n) => ({ id: `go-${n.to}`, label: `Go to ${n.label}`, group: 'Navigate', hint: `g ${n.key}`, run: () => nav(n.to) })),
    { id: 'new-ws', label: 'New workspace', group: 'Create', run: () => nav('/app/workspaces?new=1') },
    { id: 'new-agent', label: 'New agent', group: 'Create', run: () => nav('/app/agents?new=1') },
    { id: 'new-task', label: 'New task', group: 'Create', run: () => nav('/app/tasks?new=1') },
    { id: 'add-mcp', label: 'Add MCP server', group: 'Create', run: () => nav('/app/mcp?new=1') },
    { id: 'sync', label: 'Sync now', group: 'Data', run: () => void sync.syncNow() },
    { id: 'export', label: 'Export local data (JSON)', group: 'Data', run: () => void download(store) },
    { id: 'home', label: 'Open landing page', group: 'Navigate', run: () => nav('/') },
    ...all.map((w) => ({ id: `ws-${w.id}`, label: `Switch to workspace: ${w.name}`, group: 'Workspace', run: () => select(w.id) })),
  ], [nav, sync, store, all, select]);

  return (
    <div className="shell">
      <a className="skip" href="#main">Skip to content</a>
      <header className="topbar">
        <Button className="menu-btn" variant="ghost" icon aria-label="Toggle navigation" onClick={() => setSide((s) => !s)}>☰</Button>
        <Link to="/" className="brand"><Logo /> <span className="hide-sm">Terrain</span></Link>
        <Select aria-label="Active workspace" value={ws?.id ?? ''} onChange={(e) => select(e.target.value)} style={{ width: 'auto', maxWidth: 200, height: 28, minHeight: 28, padding: '0 8px' }}>
          {all.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
        </Select>
        <span className="grow" />
        <Button size="sm" variant="ghost" className="hide-sm" onClick={() => setPal(true)}>Search commands <kbd className="kbd">Ctrl K</kbd></Button>
        <button className="sync-pill" onClick={() => void sync.syncNow()} title={sync.detail} aria-label={`Sync status: ${sync.label}. ${sync.detail}`}>
          <i className={`dot ${sync.tone}`} /> <span>{sync.label}</span>
        </button>
        <Menu align="right" trigger={(p) => (
          <Button variant="ghost" size="sm" {...p}>{user ? <>{user.avatarUrl && <img src={user.avatarUrl} alt="" width={18} height={18} referrerPolicy="no-referrer" />}<span className="hide-sm">{user.displayName}</span></> : 'Local mode'}</Button>
        )}>
          {(close) => (<>
            {user ? <div style={{ padding: '6px 10px' }} className="dim">{user.email ?? user.displayName}</div> : <div style={{ padding: '6px 10px' }} className="dim">Data stays on this device.</div>}
            {accounts.filter((a) => a.id !== user?.id).map((a) => <button key={a.id} role="menuitem" onClick={() => { close(); void switchAccount(a.id); }}>Switch to {a.displayName ?? a.email ?? a.id}</button>)}
            {user ? <>
              <button role="menuitem" onClick={() => { close(); nav('/signin?add=1'); }}>Add another account</button>
              <hr />
              <button role="menuitem" onClick={() => { close(); void signOut(); }}>Sign out</button>
            </> : <button role="menuitem" onClick={() => { close(); nav('/signin'); }}>Sign in to sync</button>}
          </>)}
        </Menu>
      </header>

      <nav className={`sidebar ${side ? 'open' : ''}`} aria-label="Main" onClick={() => setSide(false)}>
        {NAV.map((n, i) => (
          <div key={n.to}>
            {i === 9 && <div className="nav-sep" />}
            <NavLink to={n.to} end={'end' in n} className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
              {n.label}{n.to === '/app/approvals' && approvals > 0 && <span className="count" aria-label={`${approvals} pending`}>{approvals}</span>}
            </NavLink>
          </div>
        ))}
      </nav>

      <main id="main" className="main" tabIndex={-1}>
        {(!online || !serverReachable) && user && <div className="offline-banner" role="status" style={{ margin: '-24px -24px 16px' }}>Offline — changes saved locally</div>}
        {!online && !user && <div className="offline-banner" role="status" style={{ margin: '-24px -24px 16px' }}>Offline — changes saved locally</div>}
        <Outlet />
      </main>

      <footer className="footbar">
        <span><StatusDot status={sync.tone} /> {sync.label}</span>
        {env && <span className="hide-sm">{env.label} · {env.place.label}{env.overridden ? ' · time override' : ''}</span>}
        {stats && <span className="hide-sm">{stats.quality} · {Math.round(stats.fps)} fps</span>}
        <span className="grow" />
        <Link to="/docs">Docs</Link><Link to="/legal/privacy">Privacy</Link><Link to="/legal/terms">Terms</Link>
        <a href="https://github.com/terrainofficial" target="_blank" rel="noreferrer">GitHub</a>
      </footer>
      {pal && <CommandPalette commands={commands} onClose={() => setPal(false)} />}
    </div>
  );
}

async function download(store: ReturnType<typeof useStore>) {
  const data = await store.exportAll();
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: `terrain-export-${new Date().toISOString().slice(0, 10)}.json` });
  a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
