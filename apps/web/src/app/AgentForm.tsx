import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { defaultPolicy } from '@terrain/shared';
import type { Agent } from '@terrain/shared';
import { useMcpConfigs, useStore } from '../data/hooks';
import type { Doc } from '../data/store';
import { newId } from '../data/ids';
import { listProviders, type ProviderRecord } from '../agent/providers';
import { effortToSend, effortsFor, isNvidia, nvidiaModels } from '../agent/models';
import { NATIVE_SERVERS } from '../agent/RuntimeProvider';
import { Button, Dialog, Field, Input, Select, SwitchRow, Textarea } from '../ui';

export function AgentForm({ ws, initial, onClose, onSaved }: { ws: string; initial?: Agent & Doc; onClose: () => void; onSaved?: (a: Agent & Doc) => void }) {
  const store = useStore();
  const mcp = useMcpConfigs(ws);
  const [providers, setProviders] = useState<ProviderRecord[] | null>(null);
  const [name, setName] = useState(initial?.name ?? '');
  const [providerId, setProviderId] = useState(initial?.providerId ?? '');
  const [model, setModel] = useState(initial?.model ?? '');
  const [effort, setEffort] = useState(initial?.effort ?? '');
  const [prompt, setPrompt] = useState(initial?.systemPrompt ?? '');
  const [native, setNative] = useState<string[]>(initial?.nativeServers ?? ['workspace', 'repo', 'code', 'web']);
  const [mcpIds, setMcpIds] = useState<string[]>(initial?.mcpServerIds ?? []);
  const [personal, setPersonal] = useState(initial?.usePersonalContext ?? false);
  useEffect(() => { void listProviders(store).then((p) => { setProviders(p); if (!providerId && p[0]) { setProviderId(p[0].id); setModel(p[0].models[0] ?? ''); } }); }, [store]); // eslint-disable-line react-hooks/exhaustive-deps
  const prov = providers?.find((p) => p.id === providerId);
  const nvidia = !!prov && isNvidia(prov.baseUrl);
  const [live, setLive] = useState<string[] | null>(null);
  useEffect(() => { if (nvidia && prov) void nvidiaModels(prov.models).then(setLive).catch(() => setLive(null)); }, [nvidia, providerId]); // eslint-disable-line react-hooks/exhaustive-deps
  const choices = [...new Set([...(live ?? prov?.models ?? []), ...(model ? [model] : [])])];
  const efforts = prov ? effortsFor(prov.baseUrl, model) : [];
  const toggle = (list: string[], v: string, set: (x: string[]) => void) => set(list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const valid = name.trim() && providerId && model.trim();
  const save = () => {
    const now = Date.now();
    const base: Agent & Doc = initial ?? { id: newId('agent'), createdAt: now, updatedAt: now, ws, name: '', icon: '', providerId, model, status: 'offline', systemPrompt: '', mcpServerIds: [], nativeServers: [], policy: defaultPolicy(), usePersonalContext: false, tokens: { input: 0, output: 0 } };
    const saved = store.put('agents', { ...base, name: name.trim(), providerId, model: model.trim(), effort: prov ? effortToSend(prov.baseUrl, model, effort) : effort || undefined, systemPrompt: prompt, nativeServers: native, mcpServerIds: mcpIds, usePersonalContext: personal });
    onClose(); onSaved?.(saved);
  };
  return (
    <Dialog wide title={initial ? 'Agent settings' : 'New agent'} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!valid} onClick={save}>{initial ? 'Save' : 'Create agent'}</Button></>}>
      <Field label="Name">{(id) => <Input id={id} data-autofocus value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="e.g. Release helper" />}</Field>
      {providers && providers.length === 0 ? (
        <div className="empty"><h3>Add a model provider first</h3><p>Agents need a model. Keys stay on this device.</p><Link to="/app/settings#providers"><Button variant="primary" onClick={onClose}>Open Settings</Button></Link></div>
      ) : (
        <div className="grid-2">
          <Field label="Provider">{(id) => <Select id={id} value={providerId} onChange={(e) => { setProviderId(e.target.value); setModel(providers?.find((p) => p.id === e.target.value)?.models[0] ?? ''); }}>{providers?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select>}</Field>
          {nvidia ? <Field label="Model" hint="All free to try with your NVIDIA key (rate limited, for testing). It has no paid ones.">{(id) => <Select id={id} value={model} onChange={(e) => setModel(e.target.value)}>{choices.map((m) => <option key={m} value={m}>{live && !live.includes(m) ? `${m} · no longer listed` : `${m} · Free`}</option>)}</Select>}</Field> : <Field label="Model" hint={prov?.models.length ? 'Pick one or type any model id.' : 'Type the model id.'}>{(id) => <><Input id={id} list={`${id}-m`} value={model} onChange={(e) => setModel(e.target.value)} className="mono" /><datalist id={`${id}-m`}>{prov?.models.map((m) => <option key={m} value={m} />)}</datalist></>}</Field>}
        </div>
      )}
      {prov && <Field label="Effort" hint="How long it thinks before answering. Lower is quicker. Models without this setting ignore it.">{(id) => <Select id={id} value={effortToSend(prov.baseUrl, model, effort) ?? ''} onChange={(e) => setEffort(e.target.value)}>{!effortToSend(prov.baseUrl, model) && <option value="">Model default</option>}{efforts.map((v) => <option key={v} value={v}>{v[0]!.toUpperCase() + v.slice(1)}</option>)}</Select>}</Field>}
      <Field label="Instructions" hint="Optional system prompt. Workspace context is added automatically.">{(id) => <Textarea id={id} value={prompt} onChange={(e) => setPrompt(e.target.value)} />}</Field>
      <div className="col" style={{ gap: 14 }}>
        <div className="label">Tools</div>
        {NATIVE_SERVERS.map((s) => <SwitchRow key={s.id} title={s.label} desc={s.desc} checked={native.includes(s.id)} onChange={() => toggle(native, s.id, setNative)} />)}
        {mcp.map((m) => <SwitchRow key={m.id} title={`MCP · ${m.name}`} desc={m.url} checked={mcpIds.includes(m.id)} onChange={() => toggle(mcpIds, m.id, setMcpIds)} />)}
        <SwitchRow title="Use Personal Context" desc="Lets the agent read your saved preferences. Nothing is sent unless the agent asks for it." checked={personal} onChange={setPersonal} />
      </div>
    </Dialog>
  );
}
