import { useMemo, useState } from 'react';
import type { ContextItem, ContextKind, SettingsDoc } from '@terrain/shared';
import { DEFAULT_SETTINGS, useContextItems, useEvents, useSettings, useStore } from '../../data/hooks';
import type { Doc } from '../../data/store';
import { newId } from '../../data/ids';
import { useSession } from '../../session';
import { e2eDisable, e2eEnable, e2eLock, e2eUnlock, useE2EStatus } from '../../data/contextCrypto';
import { useActiveWorkspace } from '../workspace';
import { CONTEXT_KINDS, suggestContext, type Suggestion } from '../../agent/context';
import { listProviders, providerConfig, type ProviderRecord } from '../../agent/providers';
import { makeDriver } from '../../agent/drivers';
import { friendlyError } from '../../agent/runtime';
import { Badge, Button, ConfirmDialog, Dialog, Empty, Field, Input, Panel, Select, SwitchRow, Textarea, useToast } from '../../ui';

const kindLabel = (k: ContextKind) => CONTEXT_KINDS.find((x) => x.id === k)?.label ?? k;

function ItemDialog({ initial, onClose }: { initial?: ContextItem & Doc; onClose: () => void }) {
  const store = useStore(); const { all } = useActiveWorkspace();
  const [kind, setKind] = useState<ContextKind>(initial?.kind ?? 'preference');
  const [text, setText] = useState(initial?.text ?? '');
  const [ws, setWs] = useState(initial?.ws ?? '');
  const save = () => {
    const t = text.trim(); if (!t) return;
    const now = Date.now();
    const base = initial ?? { id: newId('ctx_'), createdAt: now, updatedAt: now, source: 'user' as const, enabled: true };
    store.put('context', { ...base, kind, text: t.slice(0, 500), ws: ws || undefined } as ContextItem & Doc);
    onClose();
  };
  return (
    <Dialog title={initial ? 'Edit item' : 'Add context'} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save} disabled={!text.trim()}>Save</Button></>}>
      <div className="col">
        <Field label="Kind" hint={CONTEXT_KINDS.find((k) => k.id === kind)?.hint}>{(id) => <Select id={id} value={kind} onChange={(e) => setKind(e.target.value as ContextKind)}>{CONTEXT_KINDS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}</Select>}</Field>
        <Field label="What should agents know?" hint="Keep it short and don’t include secrets.">{(id) => <Textarea id={id} rows={3} maxLength={500} value={text} onChange={(e) => setText(e.target.value)} autoFocus />}</Field>
        <Field label="Applies to">{(id) => <Select id={id} value={ws} onChange={(e) => setWs(e.target.value)}><option value="">All workspaces</option>{all.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</Select>}</Field>
      </div>
    </Dialog>
  );
}

function E2EDialog({ mode, onClose }: { mode: 'enable' | 'unlock'; onClose: () => void }) {
  const store = useStore(); const toast = useToast();
  const [a, setA] = useState(''), [b, setB] = useState(''), [remember, setRemember] = useState(false), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const go = async () => {
    setBusy(true); setErr('');
    try {
      if (mode === 'enable') { await e2eEnable(store, a); toast('End-to-end encryption on', 'ok'); onClose(); }
      else if (await e2eUnlock(store, a, remember)) onClose(); else setErr('That passphrase doesn’t match.');
    } catch (e) { setErr(friendlyError(e)); } finally { setBusy(false); }
  };
  const bad = mode === 'enable' ? a.length < 8 || a !== b : !a;
  return (
    <Dialog title={mode === 'enable' ? 'Encrypt synced context' : 'Unlock context'} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={go} disabled={bad || busy}>{busy ? 'Working…' : mode === 'enable' ? 'Turn on' : 'Unlock'}</Button></>}>
      <div className="col">
        {mode === 'enable' && <p className="dim" style={{ margin: 0 }}>Your passphrase never leaves this browser. The server only stores ciphertext. <strong>If you lose the passphrase, synced context cannot be recovered.</strong></p>}
        <Field label="Passphrase" hint={mode === 'enable' ? 'At least 8 characters.' : undefined}>{(id) => <Input id={id} type="password" autoComplete="off" value={a} onChange={(e) => setA(e.target.value)} autoFocus />}</Field>
        {mode === 'enable' && <Field label="Confirm passphrase">{(id) => <Input id={id} type="password" autoComplete="off" value={b} onChange={(e) => setB(e.target.value)} />}</Field>}
        {mode === 'unlock' && <SwitchRow title="Remember on this device" desc="Keeps a non-extractable key in this browser profile." checked={remember} onChange={setRemember} />}
        {err && <div role="alert" style={{ color: 'var(--bad)' }}>{err}</div>}
      </div>
    </Dialog>
  );
}

export function PersonalContext() {
  const store = useStore(); const { user } = useSession(); const toast = useToast();
  const items = useContextItems(); const settings = useSettings();
  const { ws, all } = useActiveWorkspace();
  const events = useEvents(ws?.id);
  const e2e = useE2EStatus(store);
  const enabled = settings.contextEnabled !== false;
  const syncKey = user ? `terrain.syncContext.${user.id}` : null;
  const [sync, setSync] = useState(() => (syncKey ? localStorage.getItem(syncKey) === '1' : false));
  const [edit, setEdit] = useState<(ContextItem & Doc) | 'new' | null>(null);
  const [e2eDlg, setE2eDlg] = useState<'enable' | 'unlock' | null>(null);
  const [confirm, setConfirm] = useState<'clear' | 'e2e-off' | null>(null);
  const [sugs, setSugs] = useState<Suggestion[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState<ContextKind | ''>('');

  const sorted = useMemo(() => [...items].sort((a, b) => b.updatedAt - a.updatedAt).filter((i) => !filter || i.kind === filter), [items, filter]);
  const wsName = (id?: string) => (id ? all.find((w) => w.id === id)?.name ?? 'Deleted workspace' : 'All workspaces');
  const setSettings = (patch: Partial<SettingsDoc>) => store.put('settings', { ...(store.get('settings', 'settings') ?? DEFAULT_SETTINGS), id: 'settings', ...patch } as never);
  const toggleSync = (v: boolean) => { if (!syncKey) return; localStorage.setItem(syncKey, v ? '1' : '0'); setSync(v); toast(v ? 'Context will sync to your account' : 'Context stays on this device', 'ok'); };

  const exportJson = () => {
    const blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), items: items.map(({ kind, text, ws: w, enabled: en, source, createdAt }) => ({ kind, text, workspace: w ? wsName(w) : null, enabled: en, source, createdAt })) }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'terrain-personal-context.json'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  const suggest = async () => {
    setBusy(true);
    try {
      const msgs = events.filter((e) => e.kind === 'user' && e.text).slice(-40).map((e) => e.text!);
      if (msgs.length < 3) { toast('Not enough conversation yet. Chat with an agent first.'); return; }
      const providers: ProviderRecord[] = await listProviders(store);
      const p = providers[0]; if (!p) { toast('Add a model provider in Settings first.'); return; }
      const cfg = await providerConfig(store, p.id); if (!cfg) { toast('That provider isn’t usable yet.', 'bad'); return; }
      const r = await suggestContext(makeDriver(cfg), p.models[0] ?? '', msgs, items.map((i) => i.text), AbortSignal.timeout(60_000));
      setSugs(r); if (!r.length) toast('Nothing new to suggest.');
    } catch (e) { toast(friendlyError(e), 'bad'); } finally { setBusy(false); }
  };
  const accept = (s: Suggestion) => {
    const now = Date.now();
    store.put('context', { id: newId('ctx_'), createdAt: now, updatedAt: now, kind: s.kind, text: s.text, source: 'suggestion-accepted', enabled: true } as ContextItem & Doc);
    setSugs((x) => x && x.filter((y) => y !== s));
  };

  return (
    <div className="page">
      <div className="page-h"><div className="grow"><h1>Personal context</h1><div className="sub">Things you want your agents to know about you. You choose what’s here, and you can see, edit, export or delete all of it.</div></div>
        <Button onClick={exportJson} disabled={!items.length}>Export</Button><Button variant="primary" onClick={() => setEdit('new')}>Add</Button></div>

      <Panel title="Privacy">
        <div className="col">
          <SwitchRow title="Let agents use personal context" desc="Master switch. When off, no agent sees any of this, whatever each agent’s own setting says." checked={enabled} onChange={(v) => setSettings({ contextEnabled: v })} />
          <p className="dim" style={{ margin: 0 }}>Nothing is added unless you add it or accept a suggestion. When an agent’s <em>personal context</em> setting is on, enabled items for the current workspace are available to it through a tool call; they are sent to your chosen model provider as part of that conversation. They are stored on this device and, only if you opt in, synced to your account.</p>
          <SwitchRow title="Sync to my account" desc={user ? 'Off by default. Lets you use this context on other devices.' : 'Sign in to sync across devices.'} checked={sync && !!user} onChange={toggleSync} disabled={!user} />
          {user && sync && (
            <div className="row wrap" style={{ paddingLeft: 2 }}>
              <Badge tone={e2e === 'unlocked' ? 'ok' : e2e === 'locked' ? 'warn' : 'info'}>{e2e === 'off' ? 'Encrypted in transit and at rest by the server' : e2e === 'locked' ? 'End-to-end encrypted · locked' : 'End-to-end encrypted'}</Badge>
              <span className="grow" />
              {e2e === 'off' && <Button size="sm" onClick={() => setE2eDlg('enable')}>Add end-to-end encryption</Button>}
              {e2e === 'locked' && <Button size="sm" onClick={() => setE2eDlg('unlock')}>Unlock</Button>}
              {e2e === 'unlocked' && <Button size="sm" onClick={() => void e2eLock(store)}>Lock</Button>}
              {e2e !== 'off' && <Button size="sm" variant="danger" onClick={() => setConfirm('e2e-off')}>Remove encryption</Button>}
            </div>
          )}
          {user && sync && e2e === 'locked' && <div className="mute">Synced context is paused until you unlock it on this device.</div>}
        </div>
      </Panel>

      <Panel title="Suggestions" actions={<Button size="sm" onClick={suggest} disabled={busy || !enabled}>{busy ? 'Reading…' : 'Suggest from recent chats'}</Button>}>
        {sugs === null ? <div className="dim">Terrain can propose items by sending your recent messages in this workspace to your model provider. Nothing is saved until you accept it.</div>
          : sugs.length === 0 ? <div className="mute">No pending suggestions.</div>
          : <div className="col">{sugs.map((s) => (
            <div key={s.text} className="row"><Badge>{kindLabel(s.kind)}</Badge><span className="grow">{s.text}</span><Button size="sm" onClick={() => setSugs((x) => x && x.filter((y) => y !== s))}>Dismiss</Button><Button size="sm" variant="primary" onClick={() => accept(s)}>Accept</Button></div>))}</div>}
      </Panel>

      <Panel title={`Your context · ${items.length}`} actions={<div className="row"><Select aria-label="Filter by kind" value={filter} onChange={(e) => setFilter(e.target.value as ContextKind | '')}><option value="">All kinds</option>{CONTEXT_KINDS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}</Select>{items.length > 0 && <Button size="sm" variant="danger" onClick={() => setConfirm('clear')}>Clear all</Button>}</div>} flush>
        {sorted.length === 0 ? <div className="panel-b"><Empty title={items.length ? 'No items of this kind' : 'Nothing saved'} action={!items.length ? <Button variant="primary" onClick={() => setEdit('new')}>Add the first item</Button> : undefined}>Agents only know what you put here.</Empty></div> : sorted.map((i) => (
          <div key={i.id} className="panel-b row" style={{ borderBottom: '1px solid var(--line)', opacity: i.enabled ? 1 : 0.55 }}>
            <Badge>{kindLabel(i.kind)}</Badge>
            <div className="grow"><div>{i.text}</div><div className="mute">{wsName(i.ws)}{i.source === 'suggestion-accepted' ? ' · from a suggestion' : ''}</div></div>
            <Button size="sm" onClick={() => store.put('context', { ...i, enabled: !i.enabled })}>{i.enabled ? 'Disable' : 'Enable'}</Button>
            <Button size="sm" onClick={() => setEdit(i)}>Edit</Button>
            <Button size="sm" variant="danger" onClick={() => store.remove('context', i.id)}>Delete</Button>
          </div>))}
      </Panel>

      {edit && <ItemDialog initial={edit === 'new' ? undefined : edit} onClose={() => setEdit(null)} />}
      {e2eDlg && <E2EDialog mode={e2eDlg} onClose={() => setE2eDlg(null)} />}
      {confirm === 'clear' && <ConfirmDialog title="Delete all personal context?" body="Every item is deleted here and, if sync is on, from your account." confirmLabel="Delete all" danger onConfirm={() => { items.forEach((i) => store.remove('context', i.id)); setSugs(null); }} onClose={() => setConfirm(null)} />}
      {confirm === 'e2e-off' && <ConfirmDialog title="Remove end-to-end encryption?" body="Synced context will be stored without your passphrase. Existing encrypted copies on the server become unreadable and are replaced on the next sync." confirmLabel="Remove" danger onConfirm={() => void e2eDisable(store)} onClose={() => setConfirm(null)} />}
    </div>
  );
}
