import { useEffect, useState } from 'react';
import { useSettings, useStore, DEFAULT_SETTINGS } from '../../data/hooks';
import { useSession } from '../../session';
import { Badge, Button, ConfirmDialog, Dialog, Field, Input, Panel, Select, SwitchRow, useToast } from '../../ui';
import { PRESETS, deleteProvider, listProviders, providerConfig, saveProvider, type ProviderRecord } from '../../agent/providers';
import { THEME_NAMES } from '../../lib/theme';
import { isNvidia, nvidiaModels } from '../../agent/models';
import { makeDriver } from '../../agent/drivers';
import { friendlyError } from '../../agent/runtime';
import { ConnectionsSection, DeleteAccountSection, DiagnosticsSection, PrivacySection, SessionsSection, SyncSection } from './SettingsSections';

export function ProviderDialog({ initial, onClose, onSaved }: { initial?: ProviderRecord; onClose: () => void; onSaved: () => void }) {
  const store = useStore(); const toast = useToast();
  const [preset, setPreset] = useState(0);
  const [name, setName] = useState(initial?.name ?? PRESETS[0]!.label);
  const [kind, setKind] = useState<ProviderRecord['kind']>(initial?.kind ?? PRESETS[0]!.kind);
  const [baseUrl, setBaseUrl] = useState(initial?.baseUrl ?? PRESETS[0]!.baseUrl);
  const [models, setModels] = useState((initial?.models ?? PRESETS[0]!.models).join(', '));
  const [key, setKey] = useState('');
  const [viaServer, setViaServer] = useState(initial?.viaServer ?? false);
  const pick = (i: number) => { const p = PRESETS[i]!; setPreset(i); setName(p.label); setKind(p.kind); setBaseUrl(p.baseUrl); setModels(p.models.join(', ')); setViaServer(!!p.viaServer); };
  const nvidia = isNvidia(baseUrl);
  useEffect(() => {
    if (!nvidia || initial) return;
    let stale = false;
    void nvidiaModels(PRESETS.find((p) => isNvidia(p.baseUrl))!.models).then((list) => { if (!stale && list.length) setModels(list.join(', ')); }).catch(() => undefined);
    return () => { stale = true; };
  }, [nvidia, initial]);
  const valid = name.trim() && /^https?:\/\//.test(baseUrl) && (initial || !PRESETS[preset]!.needsKey || key.trim());
  const save = async () => {
    await saveProvider(store, { id: initial?.id, name: name.trim(), kind, baseUrl, models: models.split(',').map((m) => m.trim()).filter(Boolean), apiKey: key.trim() || undefined, viaServer });
    toast('Provider saved', 'ok'); onSaved(); onClose();
  };
  return (
    <Dialog title={initial ? 'Edit provider' : 'Add model provider'} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!valid} onClick={() => void save()}>Save</Button></>}>
      {!initial && <Field label="Preset">{(id) => <Select id={id} value={preset} onChange={(e) => pick(+e.target.value)}>{PRESETS.map((p, i) => <option key={p.label} value={i}>{p.label}</option>)}</Select>}</Field>}
      <Field label="Name">{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
      <div className="grid-2">
        <Field label="API style">{(id) => <Select id={id} value={kind} onChange={(e) => setKind(e.target.value as ProviderRecord['kind'])}><option value="anthropic">Anthropic Messages</option><option value="openai">OpenAI-compatible</option></Select>}</Field>
        <Field label="Models" hint={nvidia ? 'All free with an NVIDIA key (rate limited). Pick one when you make an agent.' : 'Comma separated suggestions.'}>{(id) => <Input id={id} value={models} onChange={(e) => setModels(e.target.value)} className="mono" />}</Field>
      </div>
      <Field label="Base URL">{(id) => <Input id={id} value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} className="mono" />}</Field>
      <Field label="API key" hint={initial ? 'Leave empty to keep the saved key.' : 'Stays on this device. Not required for local models.'}>{(id) => <Input id={id} type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} className="mono" />}</Field>
      <SwitchRow title="Send through the Terrain server" desc="For APIs that block browsers, such as NVIDIA. Needs sign-in and an https URL. Your key passes through the server but isn’t stored there." checked={viaServer} onChange={setViaServer} />
      <div className="mute" style={{ fontSize: 12.5 }}>{viaServer ? 'Requests go through the Terrain server to this URL.' : 'Requests go straight from your browser to this URL.'} The key is encrypted at rest on this device, but anything running in this page could read it, so use a key with a spending limit.</div>
    </Dialog>
  );
}

function Providers() {
  const store = useStore(); const toast = useToast();
  const [list, setList] = useState<ProviderRecord[]>([]);
  const [dlg, setDlg] = useState<ProviderRecord | 'new' | null>(null); const [del, setDel] = useState<ProviderRecord | null>(null);
  const [testing, setTesting] = useState<string | null>(null);
  const load = () => void listProviders(store).then(setList);
  useEffect(load, [store]);
  const test = async (p: ProviderRecord) => {
    setTesting(p.id);
    try {
      const cfg = await providerConfig(store, p.id); const d = makeDriver(cfg!);
      let got = false;
      for await (const e of d.stream({ model: p.models[0] ?? '', system: '', messages: [{ role: 'user', content: 'Reply with the single word: ok' }], tools: [], maxTokens: 512 }, AbortSignal.timeout(60_000))) if (e.type === 'text') got = true;
      toast(got ? `${p.name} works` : `${p.name} answered without text`, got ? 'ok' : 'bad');
    } catch (e) { toast(friendlyError(e), 'bad'); } finally { setTesting(null); }
  };
  return (
    <Panel title="Model providers" actions={<Button size="sm" onClick={() => setDlg('new')}>Add provider</Button>} flush>
      <div id="providers" />
      {list.length === 0 ? <div className="panel-b mute">No providers yet. Add one to create agents.</div> : (
        <table className="table"><tbody>{list.map((p) => (
          <tr key={p.id}><td><strong>{p.name}</strong><div className="mono mute" style={{ fontSize: 12 }}>{p.baseUrl}</div></td><td className="hide-sm">{p.key ? <Badge tone="ok">key saved</Badge> : <Badge>no key</Badge>}</td>
            <td style={{ textAlign: 'right' }}><div className="row" style={{ justifyContent: 'flex-end' }}><Button size="sm" disabled={testing === p.id || !p.models[0]} onClick={() => void test(p)}>{testing === p.id ? 'Testing…' : 'Test'}</Button><Button size="sm" variant="ghost" onClick={() => setDlg(p)}>Edit</Button><Button size="sm" variant="ghost" onClick={() => setDel(p)}>Remove</Button></div></td></tr>))}</tbody></table>
      )}
      {dlg && <ProviderDialog initial={dlg === 'new' ? undefined : dlg} onClose={() => setDlg(null)} onSaved={load} />}
      {del && <ConfirmDialog danger title="Remove provider" confirmLabel="Remove" body={`Remove ${del.name} and its saved key from this device? Agents using it will need another provider.`} onConfirm={async () => { await deleteProvider(store, del.id); load(); }} onClose={() => setDel(null)} />}
    </Panel>
  );
}

export function Settings() {
  const store = useStore(); const settings = useSettings(); const { user } = useSession(); const toast = useToast();
  const [wipe, setWipe] = useState(false);
  const set = (p: Partial<typeof settings>) => store.put('settings', { ...(store.get('settings', 'settings') ?? DEFAULT_SETTINGS), ...p, id: 'settings' } as never);
  return (
    <div className="page">
      <div className="page-h"><div className="grow"><h1>Settings</h1><div className="sub">{user ? user.email ?? user.displayName : 'Local mode — data stays on this device'}</div></div></div>
      <Providers />
      <SyncSection />
      <ConnectionsSection />
      <SessionsSection />
      <Panel title="Appearance & motion">
        <div className="col" style={{ gap: 16 }}>
          <div className="grid-2">
            <Field label="Mode">{(id) => <Select id={id} value={settings.theme} onChange={(e) => set({ theme: e.target.value as 'auto' | 'light' | 'dark' })}><option value="auto">Match my device</option><option value="light">Light</option><option value="dark">Dark</option></Select>}</Field>
            <Field label="Theme" hint="Colour themes from OpenCode.">{(id) => <Select id={id} value={settings.palette ?? 'terrain'} onChange={(e) => set({ palette: e.target.value })}>{THEME_NAMES.map((n) => <option key={n} value={n}>{n === 'terrain' ? 'Terrain (default)' : n}</option>)}</Select>}</Field>
          </div>
          <SwitchRow title="Reduce motion" desc="Turns off non-essential animation." checked={settings.reduceMotion} onChange={(v) => set({ reduceMotion: v })} />
        </div>
      </Panel>
      <Panel title="Your data">
        <div className="col"><p className="dim">Everything lives in this browser’s database first. You can take it with you or erase it.</p>
          <div className="row wrap">
            <Button onClick={async () => { const d = await store.exportAll(); const u = URL.createObjectURL(new Blob([JSON.stringify(d, null, 2)], { type: 'application/json' })); Object.assign(document.createElement('a'), { href: u, download: 'terrain-export.json' }).click(); setTimeout(() => URL.revokeObjectURL(u), 500); toast('Exported', 'ok'); }}>Export everything (JSON)</Button>
            <Button variant="danger" onClick={() => setWipe(true)}>Erase local data</Button>
          </div></div>
      </Panel>
      <PrivacySection />
      <DiagnosticsSection />
      {user && <DeleteAccountSection />}
      <Panel title="Welcome tour"><Button onClick={() => set({ onboarded: false })}>Show the walkthrough again</Button></Panel>
      {wipe && <ConfirmDialog danger title="Erase local data" confirmLabel="Erase" typeToConfirm="ERASE" body="Deletes every workspace, agent, conversation and saved provider key stored in this browser. Synced copies on the server are not touched." onConfirm={async () => { await store.wipe(); location.href = '/app'; }} onClose={() => setWipe(false)} />}
    </div>
  );
}
