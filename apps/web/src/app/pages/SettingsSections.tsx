import { useEffect, useState } from 'react';
import { useSession } from '../../session';
import { useSync } from '../../data/syncContext';
import { usePlain, useStore } from '../../data/hooks';
import type { Conflict } from '../../data/store';
import { api } from '../../lib/api';
import { setTelemetry, telemetryOn } from '../../lib/telemetry';
import { Badge, Button, ConfirmDialog, Panel, SwitchRow, useToast, timeAgo } from '../../ui';
import { friendlyError } from '../../agent/runtime';

const show = (v: unknown) => { const s = typeof v === 'string' ? v : JSON.stringify(v); return s === undefined ? '(empty)' : s.length > 120 ? s.slice(0, 120) + '…' : s; };

export function SyncSection() {
  const store = useStore(); const sync = useSync(); const { user } = useSession();
  const conflicts = usePlain<Conflict[]>('conflicts', (s) => s.plainAll<Conflict>('conflicts'), []).filter((c) => !c.resolved);
  const useRemote = async (c: Conflict) => {
    const d = store.get(c.collection, c.docId);
    if (d) store.put(c.collection, { ...d, [c.field]: c.remote } as never);
    await store.plainPut('conflicts', { ...c, resolved: true });
  };
  const keepMine = (c: Conflict) => store.plainPut('conflicts', { ...c, resolved: true });
  return (
    <Panel title="Sync" actions={user ? <Button size="sm" onClick={() => void sync.syncNow()}>Sync now</Button> : undefined}>
      <div className="col">
        <div className="row"><Badge tone={sync.tone === 'ok' ? 'ok' : sync.tone === 'bad' ? 'bad' : sync.tone === 'waiting' ? 'warn' : 'info'}>{sync.label}</Badge><span className="dim">{sync.detail}</span></div>
        {conflicts.length > 0 && (
          <div className="col">
            <strong>Conflicts · {conflicts.length}</strong>
            <div className="dim">Two devices changed the same field. Your version was kept; the other is saved here so nothing is lost.</div>
            {conflicts.map((c) => (
              <div key={c.id} className="row wrap" style={{ borderTop: '1px solid var(--line)', paddingTop: 8 }}>
                <div className="grow"><span className="mono">{c.collection}.{c.field}</span> <span className="mute">{timeAgo(c.at)}</span>
                  <div>Kept: <span className="mono">{show(c.local)}</span></div><div>Other device: <span className="mono">{show(c.remote)}</span></div></div>
                <Button size="sm" onClick={() => void keepMine(c)}>Keep mine</Button><Button size="sm" onClick={() => void useRemote(c)}>Use other</Button>
              </div>))}
          </div>)}
      </div>
    </Panel>
  );
}

export function ConnectionsSection() {
  const { user, providers, refresh } = useSession(); const toast = useToast();
  const [ids, setIds] = useState<{ provider: string; login?: string; scopes?: string[] }[]>([]);
  useEffect(() => { if (user) api<{ user: { identities?: typeof ids } | null }>('/api/session').then((s) => setIds(s.user?.identities ?? [])).catch(() => undefined); }, [user]);
  if (!user) return <Panel title="Account"><div className="col"><p className="dim" style={{ margin: 0 }}>You’re in local mode. Sign in to sync and to use GitHub.</p><div><a className="btn" href="/signin">Sign in</a></div></div></Panel>;
  const remove = async (p: string) => { try { await api(`/api/identities/${p}`, { method: 'DELETE' }); await refresh(); toast(`${p} disconnected`, 'ok'); } catch (e) { toast((e as { code?: string }).code === 'last_identity' ? 'That’s your only sign-in method.' : friendlyError(e), 'bad'); } };
  return (
    <Panel title="Connected accounts" flush>
      {(['google', 'github'] as const).map((p) => { const i = ids.find((x) => x.provider === p); return (
        <div key={p} className="panel-b row" style={{ borderBottom: '1px solid var(--line)' }}>
          <strong style={{ textTransform: 'capitalize' }}>{p}</strong>
          <span className="grow dim">{i ? `${i.login ?? 'Connected'}${i.scopes?.length ? ' · ' + i.scopes.join(', ') : ''}` : providers[p] ? 'Not connected' : 'Not configured on this server'}</span>
          {i ? <Button size="sm" variant="danger" onClick={() => void remove(p)}>Disconnect</Button>
            : providers[p] ? <a className="btn sm" href={`/auth/${p}/start?mode=link&return=/app/settings`}>Connect</a> : null}
        </div>); })}
    </Panel>
  );
}

export function SessionsSection() {
  const { user } = useSession(); const toast = useToast();
  const [list, setList] = useState<{ id: string; current: boolean; lastSeen: number; userAgent?: string }[]>([]);
  const load = () => api<{ sessions: typeof list }>('/api/sessions').then((r) => setList(r.sessions)).catch(() => undefined);
  useEffect(() => { if (user) void load(); }, [user]);
  if (!user) return null;
  return (
    <Panel title="Signed-in devices" flush>
      {list.map((s) => (
        <div key={s.id} className="panel-b row" style={{ borderBottom: '1px solid var(--line)' }}>
          <div className="grow trunc">{s.userAgent?.slice(0, 80) || 'Unknown browser'}<div className="mute">Last active {timeAgo(s.lastSeen)}</div></div>
          {s.current ? <Badge tone="ok">This device</Badge> : <Button size="sm" variant="danger" onClick={async () => { try { await api(`/api/sessions/${s.id}`, { method: 'DELETE' }); void load(); } catch (e) { toast(friendlyError(e), 'bad'); } }}>Sign out</Button>}
        </div>))}
    </Panel>
  );
}

export function PrivacySection() {
  const { user } = useSession(); const toast = useToast();
  const [on, setOn] = useState(telemetryOn());
  const [busy, setBusy] = useState(false);
  const exportServer = async () => {
    setBusy(true);
    try { const t = await api<string | object>('/api/export'); const u = URL.createObjectURL(new Blob([typeof t === 'string' ? t : JSON.stringify(t, null, 2)], { type: 'application/json' })); Object.assign(document.createElement('a'), { href: u, download: 'terrain-account-export.json' }).click(); setTimeout(() => URL.revokeObjectURL(u), 500); }
    catch (e) { toast(friendlyError(e), 'bad'); } finally { setBusy(false); }
  };
  return (
    <Panel title="Privacy">
      <div className="col">
        <SwitchRow title="Send anonymous error reports" desc="Off by default. If on, uncaught errors send the page path (no query), a short message and the app name. No account, IP address, content or keys are stored." checked={on} onChange={(v) => { setTelemetry(v); setOn(v); }} />
        {user && <div><Button onClick={() => void exportServer()} disabled={busy}>Download my account data from the server</Button></div>}
      </div>
    </Panel>
  );
}

export function DiagnosticsSection() {
  const sync = useSync();
  const rows = usePlain<{ ts: number; kind: string; payload: unknown }[]>('diagnostics', (s) => s.plainAll('diagnostics'), []);
  const [open, setOpen] = useState(false);
  const info = JSON.stringify({ app: 'terrain-web', ua: navigator.userAgent, online: navigator.onLine, sync: sync.state, recent: rows.slice(-20) }, null, 2);
  return (
    <Panel title="Diagnostics" actions={<Button size="sm" onClick={() => setOpen(!open)}>{open ? 'Hide' : 'Show'}</Button>}>
      <div className="dim">Technical details to attach to a bug report. Nothing is sent from here; copy it yourself.</div>
      {open && <><pre className="mono" style={{ margin: '10px 0', padding: 10, background: 'var(--bg-2)', fontSize: 12, maxHeight: 260, overflow: 'auto' }}>{info}</pre><Button size="sm" onClick={() => void navigator.clipboard?.writeText(info)}>Copy</Button></>}
    </Panel>
  );
}

export function DeleteAccountSection() {
  const { refresh } = useSession(); const store = useStore(); const [dlg, setDlg] = useState(false);
  return (
    <Panel title="Delete account">
      <div className="col"><p className="dim" style={{ margin: 0 }}>Deletes your account and everything synced to the server, and revokes Terrain’s GitHub access. Data in this browser is kept unless you erase it above.</p>
        <div><Button variant="danger" onClick={() => setDlg(true)}>Delete my account</Button></div></div>
      {dlg && <ConfirmDialog danger title="Delete account" confirmLabel="Delete forever" typeToConfirm="DELETE" body="This cannot be undone." onConfirm={async () => { await api('/api/account', { method: 'DELETE', json: { confirm: 'DELETE' } }); void store; await refresh(); location.href = '/app'; }} onClose={() => setDlg(false)} />}
    </Panel>
  );
}
