import { useEffect, useState } from 'react';
import { CAPABILITIES, type Decision, type Provider, type QualityTier } from '@terrain/shared';
import { Badge, Callout, Confirm, Dialog, Empty, Field, PageHead, Panel, Switch, Tabs, download, useToast } from '../ui';
import { useCollection, useSettings, useStore } from '../lib/store';
import { useServices } from './services';
import { useSyncState } from '../lib/sync';
import { api, authErrorText, refreshSession, signInUrl, signOut, useSession } from '../lib/session';
import { DEFAULT_MODELS, providerLabel } from '../lib/providers';
import { secretNames } from '../lib/secrets';
import { relTime } from '../lib/ids';
import { lastSent, setTelemetry } from '../lib/telemetry';
import { requestApproximateLocation, resolveTimezoneLocation } from '../world/skyClock';
import { worldRef, onWorld } from './World';
import { useSyncExternalStore } from 'react';

type Tab = 'account' | 'providers' | 'appearance' | 'privacy' | 'sync' | 'permissions' | 'data';
const TABS: { id: Tab; label: string }[] = [{ id: 'account', label: 'Account' }, { id: 'providers', label: 'Model providers' }, { id: 'appearance', label: 'Appearance' }, { id: 'privacy', label: 'Privacy' }, { id: 'sync', label: 'Sync' }, { id: 'permissions', label: 'Permissions' }, { id: 'data', label: 'Your data' }];

function Account() {
  const session = useSession(); const toast = useToast(); const d = session.data; const [sessions, setSessions] = useState<{ id: string; createdAt: number; lastSeen: number; userAgent: string | null; current: boolean }[] | null>(null); const [audit, setAudit] = useState<{ ts: string; action: string; detail: string | null }[] | null>(null);
  const err = new URLSearchParams(location.search).get('auth_error');
  const load = () => { if (!d?.user) return; api<{ sessions: typeof sessions }>('GET', '/auth/sessions').then((r) => setSessions(r.sessions)).catch(() => setSessions([])); };
  useEffect(load, [d?.user?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!session.reachable) return <Callout tone="warn">The Terrain server is not reachable, so accounts and sync are unavailable. Everything else works locally.</Callout>;
  if (!d) return null;
  return <div className="stack">
    {err && <Callout tone="danger">{authErrorText(err)}</Callout>}
    {!d.user ? <Panel title="Sign in"><div className="stack"><div className="ink2">Signing in is optional. It enables cloud sync and GitHub browsing. Terrain requests the minimum: Google asks only for your name and picture (no email, no offline access); GitHub scopes are chosen by you.</div>
      <div className="row"><a className={`btn ${d.providers.google ? '' : 'ghost'}`} aria-disabled={!d.providers.google} href={d.providers.google ? signInUrl('google') : undefined}>Continue with Google</a><a className="btn" aria-disabled={!d.providers.github} href={d.providers.github ? signInUrl('github', { tier: 'public' }) : undefined}>Continue with GitHub</a></div>
      {(!d.providers.google || !d.providers.github) && <div className="hint">Not configured on this server: {[!d.providers.google && 'Google', !d.providers.github && 'GitHub'].filter(Boolean).join(', ')}. See docs/OAUTH_SETUP.md.</div>}</div></Panel> : <>
      <Panel title="Signed in"><dl className="kv"><dt>Name</dt><dd>{d.user.displayName}</dd><dt>Linked</dt><dd>{d.user.identities.map((i) => <div key={i.provider}>{i.provider} · <span className="mono">{i.handle}</span> {i.scopes?.length ? <span className="muted">({i.scopes.join(', ')})</span> : null} <button className="btn sm" onClick={() => { void api('DELETE', `/account/identities/${i.provider}`).then(() => refreshSession()).then(() => toast(`${i.provider} unlinked`)).catch((e) => toast(e.code === 'last_identity' ? 'You cannot unlink your only sign-in method.' : 'Could not unlink', 'err')); }}>Unlink</button></div>)}</dd></dl>
        <div className="row" style={{ marginTop: 10 }}>{!d.user.identities.some((i) => i.provider === 'google') && <a className="btn" href={signInUrl('google', { intent: 'link' })}>Link Google</a>}{!d.user.identities.some((i) => i.provider === 'github') && <a className="btn" href={signInUrl('github', { intent: 'link', tier: 'public' })}>Link GitHub</a>}<a className="btn" href={signInUrl('google', { intent: 'login' })}>Add another Google account</a><a className="btn" href={signInUrl('github', { intent: 'login', tier: 'public' })}>Add another GitHub account</a><button className="btn" onClick={() => void signOut()}>Sign out</button><button className="btn" onClick={() => void signOut(true).then(() => toast('Signed out of all accounts'))}>Sign out everywhere on this browser</button></div></Panel>
      <Panel title="Active sessions" flush>{!sessions ? <div className="panel-body muted">Loading…</div> : <table className="table"><tbody>{sessions.map((s) => <tr key={s.id}><td className="truncate" style={{ maxWidth: 320 }}>{s.userAgent ?? 'unknown'} {s.current && <Badge tone="ok">this device</Badge>}</td><td className="muted">last active {relTime(s.lastSeen)}</td><td>{!s.current && <button className="btn sm danger" onClick={() => void api('DELETE', `/auth/sessions/${s.id}`).then(load)}>Revoke</button>}</td></tr>)}</tbody></table>}</Panel>
      <Panel title="Security log" actions={<button className="btn sm" onClick={() => void api<{ events: typeof audit }>('GET', '/account/audit').then((r) => setAudit(r.events))}>Load</button>} flush>{audit ? <div className="feed">{audit.map((a, i) => <div key={i} className="ev" style={{ gridTemplateColumns: '150px 160px 1fr' }}><span className="t">{new Date(a.ts).toLocaleString()}</span><span className="ty">{a.action}</span><span>{a.detail}</span></div>)}{!audit.length && <div className="muted" style={{ padding: 12 }}>Empty.</div>}</div> : <div className="panel-body hint">Sign-ins, GitHub writes, exports and deletions on your account.</div>}</Panel></>}
  </div>;
}

function Providers() {
  const { secrets } = useServices(); const [present, setPresent] = useState<Record<string, boolean>>({}); const [vals, setVals] = useState<Record<string, string>>({}); const toast = useToast();
  const refresh = async () => setPresent(Object.fromEntries(await Promise.all((Object.keys(providerLabel) as Provider[]).map(async (p) => [p, await secrets.has(secretNames.provider(p))] as const))));
  useEffect(() => { void refresh(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return <div className="stack"><Callout>Agents call the provider directly from this browser. Keys are encrypted with a non-extractable key and stay on this device — they are never synced, exported or sent to Terrain’s server. Anyone with access to this browser profile can use them; remove keys on shared computers.</Callout>
    {(Object.keys(providerLabel) as Provider[]).map((p) => <Panel key={p} title={providerLabel[p]} actions={present[p] ? <Badge tone="ok">key saved</Badge> : <Badge>no key</Badge>}><div className="split"><input className="input mono grow" type="password" autoComplete="off" placeholder={present[p] ? 'Enter a new key to replace' : `${providerLabel[p]} API key`} value={vals[p] ?? ''} onChange={(e) => setVals({ ...vals, [p]: e.target.value })} aria-label={`${providerLabel[p]} API key`} />
      <button className="btn primary" disabled={!vals[p]?.trim()} onClick={() => void secrets.set(secretNames.provider(p), vals[p]!.trim()).then(() => { setVals({ ...vals, [p]: '' }); void refresh(); toast('Key saved on this device'); })}>Save</button>
      {present[p] && <button className="btn danger" onClick={() => void secrets.del(secretNames.provider(p)).then(refresh)}>Remove</button>}</div></Panel>)}</div>;
}

function Appearance() {
  const s = useSettings(); const store = useStore(); const toast = useToast();
  const w = useSyncExternalStore(onWorld, () => worldRef.current); const [, force] = useState(0);
  useEffect(() => { const t = setInterval(() => force((x) => x + 1), 1000); return () => clearInterval(t); }, []);
  const stats = w?.getStats(); const loc = resolveTimezoneLocation();
  return <div className="stack">
    <Panel title="Quality"><div className="stack"><Field label="Graphics quality" hint="Auto picks a tier from your GPU and adapts resolution to keep the frame rate smooth."><select className="select" style={{ maxWidth: 260 }} value={s.quality} onChange={(e) => store.saveSettings({ quality: e.target.value as QualityTier })}><option value="auto">Auto</option><option value="high">High</option><option value="balanced">Balanced</option><option value="performance">Performance</option><option value="minimal">Minimal</option></select></Field>
      {stats ? <dl className="kv"><dt>Backend</dt><dd>{stats.backend.toUpperCase()} <span className="muted">(WebGPU not implemented)</span></dd><dt>Tier</dt><dd>{stats.quality} · render scale {stats.resolutionScale.toFixed(2)}</dd><dt>Frame rate</dt><dd className="mono">{stats.fps.toFixed(0)} fps · {stats.frameMs.toFixed(1)} ms</dd><dt>GPU</dt><dd className="mono">{stats.gpu}</dd></dl> : <div className="hint">The 3D background is not running (WebGL2 unavailable or disabled). A static fallback is shown.</div>}</div></Panel>
    <Panel title="Motion"><Field label="Reduced motion"><select className="select" style={{ maxWidth: 260 }} value={s.reducedMotion} onChange={(e) => store.saveSettings({ reducedMotion: e.target.value as 'system' | 'on' | 'off' })}><option value="system">Follow system</option><option value="on">Reduce</option><option value="off">Full motion</option></select></Field></Panel>
    <Panel title="Background"><Field label="Blur & frosted glass" hint="Gaussian blur and a frosted tint over the 3D sky and terrain. Lighter on the landing page, stronger inside the app."><select className="select" style={{ maxWidth: 260 }} value={s.backgroundBlur ?? 'soft'} onChange={(e) => store.saveSettings({ backgroundBlur: e.target.value as 'off' | 'soft' | 'strong' })}><option value="off">Off — sharp</option><option value="soft">Soft</option><option value="strong">Strong</option></select></Field></Panel>
    <Panel title="Sky location"><div className="stack"><div className="ink2">The sun, moon and stars are computed for {s.approximateLocation ? 'the approximate location you shared' : 'a position inferred from your timezone'}: <span className="mono">{(s.approximateLocation ?? loc.geo).lat.toFixed(1)}°, {(s.approximateLocation ?? loc.geo).lon.toFixed(1)}°</span>{!s.approximateLocation && <span className="muted"> ({loc.source})</span>}.</div>
      <div className="row"><button className="btn" onClick={() => void requestApproximateLocation().then((g) => { if (g) { store.saveSettings({ approximateLocation: g }); toast('Approximate location saved on this device'); } else toast('Location not shared — still using your timezone', 'err'); })}>Use approximate location</button>{s.approximateLocation && <button className="btn" onClick={() => store.saveSettings({ approximateLocation: null })}>Forget location</button>}</div><div className="hint">Rounded to about 1°, stored only on this device, and never uploaded.</div></div></Panel></div>;
}

function Privacy() {
  const s = useSettings(); const store = useStore();
  const set = (p: Partial<typeof s.telemetry>) => { const t = { ...s.telemetry, ...p }; store.saveSettings({ telemetry: t }); setTelemetry(t); };
  return <div className="stack"><Panel title="Diagnostics (opt-in)"><div className="stack"><Switch checked={s.telemetry.errors} onChange={(v) => set({ errors: v })} label="Send anonymous error reports" /><Switch checked={s.telemetry.performance} onChange={(v) => set({ performance: v })} label="Send anonymous performance timings" />
    <div className="hint">Payload: kind, a truncated message, coarse route, app version, one timing number. No account id, content, keys or repository names. Off by default.</div></div></Panel>
    <Panel title="Recently sent from this tab">{!lastSent.length ? <div className="muted">Nothing has been sent.</div> : <pre className="pre">{lastSent.map((x) => JSON.stringify(x.payload)).join('\n')}</pre>}</Panel></div>;
}

function Sync() {
  const { sync, store } = useServices(); const st = useSyncState(sync); const session = useSession(); const settings = useSettings(); const toast = useToast();
  const [pass, setPass] = useState(''); const [pass2, setPass2] = useState(''); const [err, setErr] = useState(''); const [wipe, setWipe] = useState(false);
  const conflicts = store.allMeta().filter(([, m]) => m.conflict);
  if (!session.data?.user) return <Callout>Sign in to sync. Without an account Terrain is fully local.</Callout>;
  return <div className="stack">
    <Panel title="Status" actions={<button className="btn sm" onClick={() => void sync.syncNow()} disabled={st.status === 'syncing'}>Sync now</button>}><dl className="kv"><dt>State</dt><dd>{st.status}</dd><dt>Last sync</dt><dd>{st.lastSync ? new Date(st.lastSync).toLocaleString() : 'never'}</dd><dt>Waiting to upload</dt><dd>{st.pending}</dd><dt>Conflicts</dt><dd>{st.conflicts}</dd>{st.error && <><dt>Error</dt><dd className="err">{st.error}</dd></>}</dl>
      {st.rejected.length > 0 && <Callout tone="warn">The server declined {st.rejected.length} record(s): {st.rejected.slice(0, 3).map((r) => `${r.collection} (${r.reason})`).join(', ')}.</Callout>}
      <div className="hint" style={{ marginTop: 8 }}>Synced: workspaces, agents (configuration, not run status), tasks, messages, MCP server settings (header names only), settings. Never synced: API keys, MCP header values, folder handles, approximate location. Local changes are never silently overwritten.</div></Panel>
    {conflicts.length > 0 && <Panel title={`Conflicts (${conflicts.length})`} flush><table className="table"><tbody>{conflicts.map(([k]) => { const i = k.indexOf('/'); const c = k.slice(0, i) as never; const id = k.slice(i + 1); const rec = store.get(c, id) as { name?: string; title?: string; text?: string } | undefined; return <tr key={k}><td>{rec?.name ?? rec?.title ?? rec?.text ?? id}<div className="hint mono">{k.slice(0, i)}</div></td><td><span className="row"><button className="btn sm" onClick={() => void sync.resolveConflict(c, id, 'mine')}>Keep mine</button><button className="btn sm" onClick={() => void sync.resolveConflict(c, id, 'theirs')}>Use cloud version</button></span></td></tr>; })}</tbody></table></Panel>}
    <Panel title="Personal context sync (end-to-end encrypted)"><div className="stack">
      <Switch checked={settings.syncContext} onChange={(v) => { if (!v) { store.saveSettings({ syncContext: false }); sync.lockContext(); } else store.saveSettings({ syncContext: true }); }} label="Sync personal context across devices" />
      {settings.syncContext && st.contextLocked && <><Callout tone="warn">Locked. Enter your context passphrase to encrypt and decrypt on this device. The passphrase never leaves this device; if you lose it, the cloud copy cannot be recovered (you can delete it).</Callout>
        <div className="grid2"><Field label="Passphrase"><input className="input" type="password" value={pass} onChange={(e) => setPass(e.target.value)} autoComplete="off" /></Field><Field label="Confirm (first time only)"><input className="input" type="password" value={pass2} onChange={(e) => setPass2(e.target.value)} autoComplete="off" /></Field></div>
        <div className="row"><button className="btn primary" onClick={() => { setErr(''); if (pass.length < 10) return setErr('Use at least 10 characters.'); void sync.unlockContext(pass).then((ok) => { if (!ok) setErr('Wrong passphrase for the existing cloud copy.'); else { setPass(''); setPass2(''); toast('Context unlocked'); } }); }}>Unlock / set passphrase</button></div>{err && <div className="err">{err}</div>}</>}
      {settings.syncContext && !st.contextLocked && <div className="row"><Badge tone="ok">unlocked on this device</Badge><button className="btn sm" onClick={() => sync.lockContext()}>Lock</button></div>}
      <div><button className="btn danger sm" onClick={() => setWipe(true)}>Delete cloud copy of personal context</button></div></div></Panel>
    {wipe && <Confirm danger title="Delete cloud context" confirmLabel="Delete from cloud" onClose={() => setWipe(false)} onConfirm={() => void sync.deleteCloud('context').then(() => toast('Cloud copy deleted. Local entries are untouched.'))}>This removes the encrypted copy from the server. Entries on this device stay.</Confirm>}
  </div>;
}

function Permissions() {
  const s = useSettings(); const store = useStore();
  return <div className="stack"><Callout>These are the defaults copied into <b>new</b> agents. Existing agents keep their own policy (Agents → Permissions).</Callout><Panel flush><table className="table"><thead><tr><th>Capability</th><th>Default</th></tr></thead><tbody>{CAPABILITIES.map((c) => <tr key={c.id}><td><div>{c.label}</div><div className="hint">{c.description}</div></td><td style={{ width: 140 }}><select className="select" aria-label={c.label} value={s.defaultPolicy.defaults[c.id]} onChange={(e) => store.saveSettings({ defaultPolicy: { ...s.defaultPolicy, defaults: { ...s.defaultPolicy.defaults, [c.id]: e.target.value as Decision } } })}><option value="allow">Allow</option><option value="ask">Ask</option><option value="deny">Deny</option></select></td></tr>)}</tbody></table></Panel></div>;
}

function Data() {
  const { store, secrets, sync } = useServices(); const session = useSession(); const toast = useToast(); const [dlg, setDlg] = useState<null | 'local' | 'cloud' | 'account'>(null); const [typed, setTyped] = useState('');
  return <div className="stack">
    <Panel title="Export"><div className="row"><button className="btn" onClick={() => download('terrain-local-export.json', store.exportAll())}>Export data on this device</button>{session.data?.user && <button className="btn" onClick={() => void api('GET', '/account/export').then((d) => download('terrain-account-export.json', d)).catch(() => toast('Export failed', 'err'))}>Export account data from server</button>}</div><div className="hint" style={{ marginTop: 8 }}>JSON. Keys and header values are never included. Context may be ciphertext in the account export.</div></Panel>
    <Panel title="Delete"><div className="stack">
      <div className="split"><div className="grow"><b>Delete everything on this device</b><div className="hint">Workspaces, agents, history, saved keys and folder links in this browser. Cloud data is untouched.</div></div><button className="btn danger" onClick={() => setDlg('local')}>Delete local data</button></div>
      {session.data?.user && <><div className="split"><div className="grow"><b>Delete synced data from the cloud</b><div className="hint">Removes all synced records on the server. Local data stays.</div></div><button className="btn danger" onClick={() => setDlg('cloud')}>Delete cloud data</button></div>
        <div className="split"><div className="grow"><b>Delete account</b><div className="hint">Deletes your Terrain account, sessions, synced data and revokes the GitHub grant. Local data stays until you delete it.</div></div><button className="btn danger" onClick={() => setDlg('account')}>Delete account</button></div></>}</div></Panel>
    {dlg && <Dialog title={dlg === 'local' ? 'Delete local data' : dlg === 'cloud' ? 'Delete cloud data' : 'Delete account'} onClose={() => { setDlg(null); setTyped(''); }} foot={<><button className="btn" onClick={() => { setDlg(null); setTyped(''); }}>Cancel</button><button className="btn danger" disabled={typed !== 'DELETE'} onClick={async () => { try { if (dlg === 'local') { await store.clearAll(); await secrets.clear(); localStorage.clear(); location.href = '/app'; return; } if (dlg === 'cloud') { await sync.deleteCloud(); toast('Cloud data deleted'); } else { await api('DELETE', '/account'); await refreshSession(); toast('Account deleted'); } } catch { toast('Deletion failed', 'err'); } setDlg(null); setTyped(''); }}>Delete permanently</button></>}>
      <p className="ink2">This cannot be undone. Type <b className="mono">DELETE</b> to confirm.</p><input className="input mono" value={typed} onChange={(e) => setTyped(e.target.value)} autoFocus aria-label="Type DELETE" /></Dialog>}
  </div>;
}

export function SettingsPage() {
  const [tab, setTab] = useState<Tab>(() => (TABS.find((t) => t.id === location.hash.slice(1))?.id ?? 'account'));
  useEffect(() => { const h = () => { const t = TABS.find((x) => x.id === location.hash.slice(1)); if (t) setTab(t.id); }; addEventListener('hashchange', h); return () => removeEventListener('hashchange', h); }, []);
  void useCollection; void Empty;
  return <div className="page"><PageHead title="Settings" /><Panel flush><Tabs tabs={TABS} value={tab} onChange={(t) => { setTab(t); history.replaceState(null, '', `#${t}`); }} /><div className="panel-body">
    {tab === 'account' && <Account />}{tab === 'providers' && <Providers />}{tab === 'appearance' && <Appearance />}{tab === 'privacy' && <Privacy />}{tab === 'sync' && <Sync />}{tab === 'permissions' && <Permissions />}{tab === 'data' && <Data />}</div></Panel></div>;
}
