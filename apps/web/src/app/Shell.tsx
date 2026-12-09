import { applyTheme } from '../lib/theme';
import { useEffect, useMemo, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAgents, useApprovals, useStore, useSettings } from '../data/hooks';
import { useSession } from '../session';
import { useOnline } from '../lib/useOnline';
import { Button, Menu, Select, StatusDot } from '../ui';
import { CommandPalette, useShortcuts, type Command } from './Palette';
import { useActiveWorkspace } from './workspace';
import { useSync } from '../data/syncContext';
import { Logo } from './Logo';
import { ApprovalDialog } from './ApprovalDialog';
import { Onboarding } from './Onboarding';
import { SITE_URL } from '../lib/links';

export const NAV = [
  { to: '/app', label: 'Overview', key: 'o', end: true },
  { to: '/app/agents', label: 'Agents', key: 'a' },
  { to: '/app/tasks', label: 'Tasks', key: 't' },
  { to: '/app/mcp', label: 'MCP', key: 'm' },
  { to: '/app/workspaces', label: 'Workspaces', key: 'w' },
  { to: '/app/repo', label: 'Repo', key: 'r' },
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
  const store = useStore();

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
    { id: 'home', label: 'Open terrain website', group: 'Navigate', run: () => { location.href = SITE_URL; } },
    ...all.map((w) => ({ id: `ws-${w.id}`, label: `Switch to workspace: ${w.name}`, group: 'Workspace', run: () => select(w.id) })),
  ], [nav, sync, store, all, select]);

  // A prompt typed on the marketing site arrives as ?prompt=. It is never sent automatically: it
  // waits in the composer of the first agent (or after you create one).
  const loc = useLocation();
  useEffect(() => {
    const q = new URLSearchParams(loc.search).get('prompt');
    if (!q || loc.pathname !== '/app') return;
    sessionStorage.setItem('terrain.handoff', q.slice(0, 2000));
    nav(agents[0] ? `/app/agents/${agents[0].id}` : '/app/agents?new=1', { replace: true });
  }, [loc.pathname, loc.search]); // eslint-disable-line react-hooks/exhaustive-deps
  const { reduceMotion: reduce, theme, palette, createdAt } = useSettings();
  // createdAt is 0 until the saved settings have loaded; keep the cached theme until then.
  useEffect(() => { if (createdAt) applyTheme(theme, palette ?? 'terrain'); }, [theme, palette, createdAt]);
  useEffect(() => { document.documentElement.classList.toggle('reduce-motion', reduce); }, [reduce]);
  const initial = (user?.displayName ?? 'L').slice(0, 1).toUpperCase();
  const agents = useAgents(ws?.id);
  return (
    <div className="shell">
      <a className="skip" href="#main">Skip to content</a>
      <nav className={`sidebar ${side ? 'open' : ''}`} aria-label="Main">
        <div className="side-top">
          <a href={SITE_URL} aria-label="Terrain home"><Logo size={18} /></a>
          <Button className="menu-btn" variant="ghost" size="sm" icon aria-label="Close navigation" onClick={() => setSide(false)}>✕</Button>
        </div>
        <Button className="side-new" variant="primary" onClick={() => { setSide(false); nav('/app/agents?new=1'); }}>New conversation</Button>
        <div className="side-scroll" onClick={() => setSide(false)}>
          {NAV.slice(0, 10).map((n) => (
            <NavLink key={n.to} to={n.to} end={'end' in n} className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
              {n.label}{n.to === '/app/approvals' && approvals > 0 && <span className="count" aria-label={`${approvals} pending`}>{approvals}</span>}
            </NavLink>
          ))}
          <div className="side-label">Conversations</div>
          {agents.length === 0 && <div className="mute" style={{ padding: '4px 10px', fontSize: 13 }}>No conversations yet</div>}
          {agents.slice(0, 12).map((a) => (
            <NavLink key={a.id} to={`/app/agents/${a.id}`} className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
              <StatusDot status={a.status} /><span className="trunc">{a.name}</span>
            </NavLink>
          ))}
        </div>
        <div className="side-bottom">
          <NavLink to="/app/settings" className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`} onClick={() => setSide(false)}>Settings</NavLink>
          <Menu align="left" trigger={(p) => (
            <button className="acct" {...p}>
              <span className="avatar">{user?.avatarUrl ? <img src={user.avatarUrl} alt="" referrerPolicy="no-referrer" /> : initial}</span>
              <span className="grow"><div className="trunc" style={{ fontSize: 13.5, fontWeight: 500 }}>{user?.displayName ?? 'Local mode'}</div><div className="mute trunc" style={{ fontSize: 12 }}>{user?.email ?? 'Stored on this device'}</div></span>
            </button>
          )}>
            {(close) => (<>
              {accounts.filter((a) => a.id !== user?.id).map((a) => <button key={a.id} role="menuitem" onClick={() => { close(); void switchAccount(a.id); }}>Switch to {a.displayName ?? a.email ?? a.id}</button>)}
              {user ? <>
                <button role="menuitem" onClick={() => { close(); nav('/signin?add=1'); }}>Add another account</button>
                <hr /><button role="menuitem" onClick={() => { close(); void signOut(); }}>Sign out</button>
              </> : <button role="menuitem" onClick={() => { close(); nav('/signin'); }}>Sign in to sync</button>}
            </>)}
          </Menu>
        </div>
      </nav>
      <div className={`scrim ${side ? 'open' : ''}`} onClick={() => setSide(false)} />

      <div className="main">
        <header className="topbar">
          <Button className="menu-btn" variant="ghost" icon aria-label="Open navigation" onClick={() => setSide(true)}>☰</Button>
          <Select aria-label="Active workspace" value={ws?.id ?? ''} onChange={(e) => select(e.target.value)} style={{ width: 'auto', maxWidth: 220, height: 30, minHeight: 30, padding: '0 8px', border: 0, background: 'transparent', fontWeight: 500 }}>
            {all.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </Select>
          <span className="grow" />
          <Button size="sm" variant="ghost" className="hide-sm" onClick={() => setPal(true)}>Search <kbd className="kbd">Ctrl K</kbd></Button>
          <button className="sync-pill" onClick={() => void sync.syncNow()} title={sync.detail} aria-label={`Sync status: ${sync.label}. ${sync.detail}`}>
            <i className={`dot ${sync.tone}`} /> <span>{sync.label}</span>
          </button>
        </header>
        {(!online || !serverReachable) && (user || !online) && <div className="offline-banner" role="status">Offline — changes saved locally</div>}
        <main id="main" className="main-scroll" tabIndex={-1}><Outlet /></main>
      </div>

      <footer className="footbar">
        <span className="grow" />
        <a href={`${SITE_URL}/docs`}>Docs</a><a href={`${SITE_URL}/legal/privacy`}>Privacy</a><a href={`${SITE_URL}/legal/terms`}>Terms</a>
        <a href="https://github.com/terrainofficial" target="_blank" rel="noreferrer">GitHub</a>
      </footer>
      <ApprovalDialog />
      <Onboarding />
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
