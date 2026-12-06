import { useState } from 'react';
import { Dialog, Field, Icon, Switch, Callout } from '../ui';
import { useStore } from '../lib/store';
import { useServices } from './services';
import { DEFAULT_MODELS, providerLabel } from '../lib/providers';
import { secretNames } from '../lib/secrets';
import { signInUrl, useSession } from '../lib/session';
import type { Provider } from '@terrain/shared';
import { DEFAULT_AGENT_TOOLS } from '../lib/tools';
import { requestApproximateLocation } from '../world/skyClock';

const STEPS = ['Welcome', 'Account', 'Workspace', 'Model key', 'Agent', 'Location', 'Privacy', 'Ready'];
export function Onboarding({ onDone }: { onDone: () => void }) {
  const store = useStore(); const { secrets } = useServices(); const session = useSession();
  const [step, setStep] = useState(0);
  const [wsName, setWsName] = useState('My workspace');
  const [provider, setProvider] = useState<Provider>('anthropic'); const [key, setKey] = useState(''); const [model, setModel] = useState(DEFAULT_MODELS.anthropic[0]!); const [baseUrl, setBaseUrl] = useState('');
  const [agentName, setAgentName] = useState('Builder');
  const [err, setErr] = useState('');
  const [geoState, setGeoState] = useState<'idle' | 'ok' | 'denied'>('idle');
  const [tel, setTel] = useState({ errors: false, performance: false });
  const [wsId, setWsId] = useState<string | null>(null);

  const next = () => { setErr(''); setStep((s) => s + 1); };
  const makeWorkspace = () => {
    if (!wsName.trim()) return setErr('Give the workspace a name.');
    const existing = wsId && store.get('workspaces', wsId);
    if (existing) store.patch('workspaces', wsId!, { name: wsName.trim() });
    else { const w = store.create('workspaces', { name: wsName.trim(), description: '', repos: [], env: {} }); setWsId(w.id); store.saveSettings({ activeWorkspaceId: w.id }); store.create('activity', { workspaceId: w.id, type: 'system', message: `Workspace “${w.name}” created` }); }
    next();
  };
  const saveKey = async () => { if (key.trim()) await secrets.set(secretNames.provider(provider), key.trim()); next(); };
  const makeAgent = () => {
    if (!wsId) return next();
    if (agentName.trim()) { const a = store.create('agents', { workspaceId: wsId, name: agentName.trim(), icon: 'agents', provider, model, baseUrl: baseUrl || undefined, instructions: 'You are a careful engineering agent. Explain what you intend to do before you use a tool.', mcpServerIds: [], tools: DEFAULT_AGENT_TOOLS, permissions: structuredClone(store.settings().defaultPolicy), status: 'Offline', statusDetail: 'Idle — give it a task', tokens: { input: 0, output: 0 } }); store.create('activity', { workspaceId: wsId, agentId: a.id, type: 'agent.created', message: `Agent “${a.name}” created` }); }
    next();
  };
  const finish = () => { store.saveSettings({ onboarded: true, telemetry: tel }); onDone(); };
  return <Dialog title={`Set up Terrain — ${step + 1} of ${STEPS.length}`} dismissable={false} onClose={() => {}} wide foot={<>
    {step > 0 && step < STEPS.length - 1 && <button className="btn" onClick={() => setStep(step - 1)}>Back</button>}
    {step === 0 && <button className="btn primary" onClick={next}>Start</button>}
    {step === 1 && <button className="btn primary" onClick={next}>{session.data?.user ? 'Continue' : 'Continue without an account'}</button>}
    {step === 2 && <button className="btn primary" onClick={makeWorkspace}>Create workspace</button>}
    {step === 3 && <><button className="btn" onClick={next}>Skip for now</button><button className="btn primary" onClick={() => void saveKey()}>Save key on this device</button></>}
    {step === 4 && <><button className="btn" onClick={next}>Skip</button><button className="btn primary" onClick={makeAgent}>Create agent</button></>}
    {step === 5 && <button className="btn primary" onClick={next}>Continue</button>}
    {step === 6 && <button className="btn primary" onClick={next}>Continue</button>}
    {step === 7 && <button className="btn primary" onClick={finish}>Open workspace</button>}
  </>}>
    <div className="onb-steps" style={{ margin: '-16px -16px 16px' }}>{STEPS.map((s, i) => <div key={s} style={{ color: i === step ? 'var(--ink)' : undefined, boxShadow: i === step ? 'inset 0 -2px var(--grass)' : undefined }}>{s}</div>)}</div>
    <div className="stack" style={{ minHeight: 230 }}>
      {step === 0 && <><h2>Welcome to Terrain</h2><p className="ink2">Terrain runs and supervises coding agents, connects them to MCP servers and GitHub, and asks before anything risky. Everything works offline first: your data is stored on this device until you choose to sync it.</p><Callout>No account is required to use Terrain. Agents run in this browser tab; closing the tab pauses them.</Callout></>}
      {step === 1 && <><h2>Account <span className="muted" style={{ fontSize: 13 }}>(optional)</span></h2><p className="ink2">Sign in to sync workspaces across devices and to browse GitHub repositories you have access to. Without an account everything stays local.</p>
        {!session.reachable ? <Callout tone="warn">The Terrain server is not reachable from this page, so sign-in and sync are unavailable. Local mode works fully.</Callout>
          : session.data?.user ? <Callout>Signed in as <b>{session.data.user.displayName}</b>.</Callout>
          : <div className="row"><a className="btn" href={signInUrl('google', { returnTo: '/app' })} onClick={() => store.saveSettings({ onboarded: false })}>Continue with Google</a><a className="btn" href={signInUrl('github', { returnTo: '/app' })}>Continue with GitHub</a></div>}</>}
      {step === 2 && <><h2>Create a workspace</h2><p className="ink2">A workspace groups agents, MCP servers, repositories and a local folder.</p><Field label="Name"><input className="input" value={wsName} onChange={(e) => setWsName(e.target.value)} autoFocus /></Field></>}
      {step === 3 && <><h2>Model provider key</h2><p className="ink2">Agents call the model provider directly from your browser. The key is encrypted with a non-extractable key and stored only on this device; it is never sent to Terrain’s server or synced.</p>
        <div className="grid2"><Field label="Provider"><select className="select" value={provider} onChange={(e) => { const p = e.target.value as Provider; setProvider(p); setModel(DEFAULT_MODELS[p][0] ?? ''); }}>{(Object.keys(providerLabel) as Provider[]).map((p) => <option key={p} value={p}>{providerLabel[p]}</option>)}</select></Field>
          <Field label="Model"><input className="input mono" value={model} onChange={(e) => setModel(e.target.value)} list="models" /><datalist id="models">{DEFAULT_MODELS[provider].map((m) => <option key={m} value={m} />)}</datalist></Field></div>
        {provider === 'openai-compatible' && <Field label="Base URL"><input className="input mono" placeholder="https://host/v1" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} /></Field>}
        <Field label="API key" hint="You can add or change this later in Settings."><input className="input mono" type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} /></Field></>}
      {step === 4 && <><h2>Create your first agent</h2><p className="ink2">It starts with safe defaults: reading GitHub is allowed; file writes, network and MCP tools ask first; terminal commands are denied.</p><Field label="Agent name"><input className="input" value={agentName} onChange={(e) => setAgentName(e.target.value)} /></Field></>}
      {step === 5 && <><h2>Sky location <span className="muted" style={{ fontSize: 13 }}>(optional)</span></h2><p className="ink2">The background shows the real sun, moon and stars for your local time. By default Terrain infers a rough position from your timezone — nothing is requested. You may share an approximate location (rounded to about 1°, stored only on this device) for a more accurate sky.</p>
        <div className="row"><button className="btn" onClick={() => void requestApproximateLocation().then((g) => { if (g) { store.saveSettings({ approximateLocation: g }); setGeoState('ok'); } else setGeoState('denied'); })}><Icon name="external" />Use approximate location</button>{geoState === 'ok' && <span className="muted">Saved on this device.</span>}{geoState === 'denied' && <span className="muted">Not shared — using your timezone.</span>}</div></>}
      {step === 6 && <><h2>Diagnostics</h2><p className="ink2">Both are off by default. If enabled, Terrain sends only an anonymous error message or a performance timing — no content, no identifiers. You can see exactly what was sent in Settings.</p><Switch checked={tel.errors} onChange={(v) => setTel({ ...tel, errors: v })} label="Send anonymous error reports" /><Switch checked={tel.performance} onChange={(v) => setTel({ ...tel, performance: v })} label="Send anonymous performance timings" /></>}
      {step === 7 && <><h2>Your workspace is ready.</h2><p className="ink2">Next: open Agents and give your agent a task. Connect an MCP server or a GitHub repository from their pages when you need them.</p>{err && <div className="err">{err}</div>}</>}
      {err && step !== 7 && <div className="err">{err}</div>}
    </div>
  </Dialog>;
}
