import { useEffect, useMemo, useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { Brand, Confirm, Dialog, Icon, Menu, Status, useToast } from '../ui';
import { useCollection, useSettings, useStore } from '../lib/store';
import { useServices } from './services';
import { useSyncState } from '../lib/sync';
import { useOnline } from '../lib/net';
import { signInUrl, signOut, switchAccount, useSession } from '../lib/session';
import { useActiveWorkspace } from './hooks';
import { CommandPalette } from './CommandPalette';
import { Onboarding } from './Onboarding';
import { ApprovalDialog } from './ApprovalDialog';
import { relTime } from '../lib/ids';

const NAV: [string, string, string][] = [['overview', 'Overview', 'overview'], ['agents', 'Agents', 'agents'], ['tasks', 'Tasks', 'tasks'], ['mcp', 'MCP', 'mcp'], ['workspaces', 'Workspaces', 'workspaces'], ['github', 'GitHub', 'github'], ['activity', 'Activity', 'activity'], ['approvals', 'Approvals', 'approvals'], ['context', 'Personal Context', 'context'], ['settings', 'Settings', 'settings']];

export function SyncPill() {
  const { sync } = useServices(); const st = useSyncState(sync); const online = useOnline(); const session = useSession();
  const nav = useNavigate();
  let tone = 'ok', text = '';
  if (!online) { tone = 'warn'; text = `Offline — changes saved locally${st.pending ? ` (${st.pending} pending)` : ''}`; }
  else if (!session.data?.user) { tone = ''; text = 'Local only · not signed in'; }
  else if (st.status === 'syncing') text = 'Syncing…';
  else if (st.status === 'conflict' || st.conflicts) { tone = 'warn'; text = `${st.conflicts} sync conflict${st.conflicts === 1 ? '' : 's'} need review`; }
  else if (st.status === 'error') { tone = 'err'; text = `Sync error: ${st.error ?? 'unknown'}`; }
  else if (st.pending) { tone = 'warn'; text = `${st.pending} change${st.pending === 1 ? '' : 's'} waiting to sync`; }
  else text = st.lastSync ? `Synced ${relTime(st.lastSync)}` : 'Connected';
  return <button className={`sync-pill ${tone}`} onClick={() => nav('/app/settings#sync')} title="Open sync settings"><Icon name={!online ? 'offline' : 'cloud'} />{text}</button>;
}

function AccountMenu() {
  const session = useSession(); const toast = useToast(); const nav = useNavigate();
  const d = session.data;
  if (!session.reachable || !d) return <button className="btn sm" onClick={() => nav('/app/settings#account')}>Local mode</button>;
  if (!d.user) return <button className="btn sm primary" onClick={() => nav('/app/settings#account')}>Sign in</button>;
  const u = d.user;
  return <Menu align="right" trigger={(p) => <button className="btn ghost" {...p}><span className="avatar" style={{ width: 22, height: 22 }}>{u.avatarUrl ? <img src={u.avatarUrl} alt="" referrerPolicy="no-referrer" /> : <Icon name="user" />}</span><span className="truncate" style={{ maxWidth: 110 }}>{u.displayName}</span></button>}>
    {(close) => <>
      <div className="sub">Signed in</div>
      {d.accounts.filter((a) => a.id !== u.id).map((a) => <button key={a.id} onClick={() => { close(); void switchAccount(a.id).then(() => { toast(`Switched to ${a.displayName}`); location.reload(); }); }}>Switch to {a.displayName}</button>)}
      <a href={signInUrl('google', { intent: 'login', returnTo: '/app' })}>Add Google account</a>
      <a href={signInUrl('github', { intent: 'login', returnTo: '/app' })}>Add GitHub account</a>
      <hr /><button onClick={() => { close(); nav('/app/settings#account'); }}>Account settings</button>
      <button onClick={() => { close(); void signOut().then(() => toast('Signed out. Local data stays on this device.')); }}>Sign out</button>
    </>}
  </Menu>;
}

export function Shell() {
  const store = useStore(); const settings = useSettings(); const ws = useActiveWorkspace(); const workspaces = useCollection('workspaces');
  const approvals = useCollection('approvals').filter((a) => a.status === 'pending');
  const [palette, setPalette] = useState(false); const [welcome, setWelcome] = useState(false);
  const nav = useNavigate();
  useEffect(() => { const k = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette((p) => !p); } }; addEventListener('keydown', k); return () => removeEventListener('keydown', k); }, []);
  const counts = useMemo(() => ({ approvals: approvals.length }), [approvals.length]);
  const needsOnboarding = !settings.onboarded;
  return <div className="shell">
    <header className="topbar">
      <Brand to="/app" />
      <span style={{ width: 12 }} />
      <Menu trigger={(p) => <button className="btn" {...p}><Icon name="workspaces" />{ws?.name ?? 'No workspace'}</button>}>
        {(close) => <>{workspaces.map((w) => <button key={w.id} onClick={() => { store.saveSettings({ activeWorkspaceId: w.id }); close(); }}>{w.name}{w.id === ws?.id ? ' ✓' : ''}</button>)}<hr /><button onClick={() => { close(); nav('/app/workspaces?new=1'); }}><Icon name="plus" />New workspace</button></>}
      </Menu>
      <span className="grow" style={{ flex: 1 }} />
      <button className="btn" onClick={() => setPalette(true)} aria-label="Open command palette"><Icon name="search" />Search or run <span className="kbar"><kbd>Ctrl</kbd><kbd>K</kbd></span></button>
      <AccountMenu />
    </header>
    <nav className="sidenav" aria-label="Main">
      {NAV.map(([to, label, icon]) => <NavLink key={to} to={`/app/${to === 'overview' ? '' : to}`} end={to === 'overview'} className={({ isActive }) => (isActive ? 'active' : '')}><Icon name={icon} /><span>{label}</span>{to === 'approvals' && counts.approvals > 0 && <span className="count">{counts.approvals}</span>}</NavLink>)}
      <span style={{ flex: 1 }} />
      <a href="/docs" target="_blank" rel="noreferrer"><Icon name="file" /><span>Docs</span></a>
    </nav>
    <main className="main" id="main"><Outlet /></main>
    <footer className="statusbar"><SyncPill /><span className="grow" /><span>{ws ? `${ws.name}` : ''}</span><span>v0.1.0</span></footer>
    {palette && <CommandPalette onClose={() => setPalette(false)} />}
    {needsOnboarding && <Onboarding onDone={() => setWelcome(true)} />}
    {welcome && <WelcomeToast onGone={() => setWelcome(false)} />}
    {!needsOnboarding && approvals[0] && <ApprovalDialog approval={approvals[0]} queued={approvals.length} />}
  </div>;
}
function WelcomeToast({ onGone }: { onGone: () => void }) {
  useEffect(() => { const t = setTimeout(onGone, 4500); return () => clearTimeout(t); }, [onGone]);
  return <div className="toast welcome-toast" role="status" style={{ fontSize: 15, padding: '10px 18px' }}>Your workspace is ready.</div>;
}
export { Confirm, Dialog, Status };
