import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAgents, useSettings, useStore, useWorkspaces, DEFAULT_SETTINGS } from '../data/hooks';
import { useSession, newWorkspace } from '../session';
import { listProviders, type ProviderRecord } from '../agent/providers';
import { AgentForm } from './AgentForm';
import { ProviderDialog } from './pages/Settings';
import { Button, Field, Input, SwitchRow } from '../ui';
import { Mark } from './Logo';
import { useEffect } from 'react';

const STEPS = ['Welcome', 'Your data', 'Account', 'Workspace', 'Model', 'Permissions', 'First agent', 'Context', 'Done'] as const;

/** First-run walkthrough. Shown once to a brand-new, empty profile; always skippable. */
export function Onboarding() {
  const store = useStore(); const settings = useSettings(); const wss = useWorkspaces(); const agents = useAgents();
  const { user, providers } = useSession(); const nav = useNavigate();
  const [i, setI] = useState(0);
  const [name, setName] = useState(() => wss[0]?.name ?? 'My workspace');
  const [wsId, setWsId] = useState<string | null>(null);
  const [started] = useState(() => agents.length === 0 && wss.length <= 1);
  const [prov, setProv] = useState<ProviderRecord[]>([]);
  const [dlg, setDlg] = useState<'provider' | 'agent' | null>(null);
  const [ctxOn, setCtxOn] = useState(true);
  const loadProv = () => void listProviders(store).then(setProv);
  useEffect(loadProv, [store]);

  if (settings.onboarded || (!started && settings.onboarded !== false)) return null;

  const finish = (to?: string) => {
    store.put('settings', { ...(store.get('settings', 'settings') ?? DEFAULT_SETTINGS), id: 'settings', onboarded: true, contextEnabled: ctxOn } as never);
    if (to) nav(to);
  };
  const makeWs = () => {
    if (wsId) return;
    const nm = name.trim() || 'My workspace'; const cur = wss[0];
    const w = store.put('workspaces', cur ? { ...cur, name: nm } : newWorkspace(nm));
    store.put('settings', { ...(store.get('settings', 'settings') ?? DEFAULT_SETTINGS), id: 'settings', activeWorkspaceId: w.id } as never);
    setWsId(w.id);
  };
  const next = () => { if (STEPS[i] === 'Workspace') makeWs(); setI((x) => Math.min(x + 1, STEPS.length - 1)); };
  const step = STEPS[i]!;

  return (
    <div className="onb" role="dialog" aria-modal="true" aria-label="Welcome to Terrain">
      <div className="onb-card">
        <div className="onb-top"><Mark size={22} /><span className="mono mute">{i + 1} / {STEPS.length} · {step}</span><span className="grow" /><Button size="sm" variant="ghost" onClick={() => finish()}>Skip</Button></div>
        <div className="onb-body">
          {step === 'Welcome' && <><h2>Welcome to Terrain</h2><p className="dim">Run AI agents on your own projects, and decide exactly what each one is allowed to do. This takes about a minute and you can skip any step.</p></>}
          {step === 'Your data' && <><h2>Your data stays yours</h2><p className="dim">Everything is stored in this browser first and works offline. Nothing leaves your device unless you sign in and turn sync on. API keys are kept on this device only, and you can export or erase everything from Settings.</p></>}
          {step === 'Account' && <><h2>Sign in (optional)</h2><p className="dim">An account syncs your workspaces between devices and lets agents use GitHub without the token ever reaching your browser. You can keep using Terrain locally without one.</p>
            {user ? <p>Signed in as <strong>{user.email ?? user.displayName}</strong>.</p> : (providers.google || providers.github) ? <div className="row wrap">{providers.github && <a className="btn" href="/auth/github/start?mode=login&return=/app">Continue with GitHub</a>}{providers.google && <a className="btn" href="/auth/google/start?mode=login&return=/app">Continue with Google</a>}</div> : <p className="mute">Sign-in isn’t configured on this server, so you’ll stay in local mode.</p>}</>}
          {step === 'Workspace' && <><h2>Create a workspace</h2><p className="dim">A workspace groups agents, tasks and tools for one project.</p><Field label="Name">{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} disabled={!!wsId} autoFocus />}</Field></>}
          {step === 'Model' && <><h2>Connect a model</h2><p className="dim">Agents call a model provider directly from your browser with your own key, including local ones like Ollama.</p>
            {prov.length ? <p>Connected: <strong>{prov.map((p) => p.name).join(', ')}</strong></p> : <p className="mute">No provider yet.</p>}
            <div><Button onClick={() => setDlg('provider')}>{prov.length ? 'Add another' : 'Add a provider'}</Button></div></>}
          {step === 'Permissions' && <><h2>You approve what matters</h2><p className="dim">Before an agent writes a file, runs a command or changes GitHub, Terrain asks. You can <strong>Deny</strong>, <strong>Allow once</strong> or <strong>Always allow</strong> for that agent. Terminal access is never allowed implicitly, and every decision is logged under Approvals.</p></>}
          {step === 'First agent' && <><h2>Create your first agent</h2><p className="dim">Pick a name, a model and the tools it may use.</p>
            {agents.length ? <p>Created: <strong>{agents[0]!.name}</strong></p> : <div><Button variant="primary" disabled={!wsId || !prov.length} onClick={() => setDlg('agent')}>Create an agent</Button>{!prov.length && <div className="mute" style={{ marginTop: 6 }}>Add a model provider first.</div>}</div>}</>}
          {step === 'Context' && <><h2>Personal context</h2><p className="dim">You can tell agents about your preferences, such as languages and style. It is empty until you add something, it never syncs unless you opt in, and you can switch it off any time.</p><SwitchRow title="Let agents use personal context" checked={ctxOn} onChange={setCtxOn} /></>}
          {step === 'Done' && <><h2>You’re set</h2><p className="dim">Start a conversation, or explore MCP servers and GitHub from the sidebar. Press <span className="mono">Ctrl/⌘ K</span> for the command palette.</p>
            <div className="row wrap"><Button variant="primary" onClick={() => finish(agents[0] ? `/app/agents/${agents[0].id}` : '/app')}>{agents[0] ? 'Open chat' : 'Go to Terrain'}</Button></div></>}
        </div>
        <div className="onb-foot"><Button variant="ghost" disabled={i === 0} onClick={() => setI(i - 1)}>Back</Button><span className="grow" />{step !== 'Done' && <Button variant="primary" onClick={next} disabled={step === 'Workspace' && !name.trim()}>Continue</Button>}</div>
      </div>
      {dlg === 'provider' && <ProviderDialog onClose={() => setDlg(null)} onSaved={loadProv} />}
      {dlg === 'agent' && wsId && <AgentForm ws={wsId} onClose={() => setDlg(null)} onSaved={() => setDlg(null)} />}
    </div>
  );
}
