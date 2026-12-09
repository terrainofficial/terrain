import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type { AgentEvent, Agent, Approval } from '@terrain/shared';
import { useDoc, useDocs, useStore } from '../../data/hooks';
import type { Doc } from '../../data/store';
import { Badge, Button, ConfirmDialog, Dots, Empty, Menu, StatusDot, useToast } from '../../ui';
import { Markdown } from '../../lib/markdown';
import { AgentForm } from '../AgentForm';
import { RepoControl } from '../RepoControl';
import { NATIVE_SERVERS, useRuntime } from '../../agent/RuntimeProvider';
import { decideApproval } from '../../agent/runtime';
import { INIT_PROMPT, helpText, parseInput, suggest } from '../../agent/commands';
import { runShell } from '../../agent/node';
import { downloadRepo } from '../../agent/repo';
import { listProviders } from '../../agent/providers';
import { effortToSend, effortsFor, isNvidia, nvidiaModels } from '../../agent/models';
import { THEME_NAMES } from '../../lib/theme';
import { DEFAULT_SETTINGS, useSettings } from '../../data/hooks';
import { newId } from '../../data/ids';

const SUGGESTIONS = ['Summarize the open issues in my repository', 'Explain this workspace to a new teammate', 'Draft release notes from the latest commits', 'Review my project context for gaps'];

type Item =
  | { k: 'user'; ev: AgentEvent & Doc } | { k: 'ai'; ev: AgentEvent & Doc } | { k: 'tool'; call: AgentEvent & Doc; result?: AgentEvent & Doc }
  | { k: 'approval'; ev: AgentEvent & Doc } | { k: 'error'; ev: AgentEvent & Doc } | { k: 'sys'; ev: AgentEvent & Doc };

function toItems(events: (AgentEvent & Doc)[]): Item[] {
  const items: Item[] = []; const byCall = new Map<string, Item & { k: 'tool' }>();
  for (const e of events) {
    if (e.kind === 'user') items.push({ k: 'user', ev: e });
    else if (e.kind === 'assistant') { if (e.text) items.push({ k: 'ai', ev: e }); }
    else if (e.kind === 'tool_call') { const it = { k: 'tool' as const, call: e }; items.push(it); if (e.callId) byCall.set(e.callId, it); }
    else if (e.kind === 'tool_result') { const it = e.callId ? byCall.get(e.callId) : undefined; if (it) it.result = e; }
    else if (e.kind === 'approval') items.push({ k: 'approval', ev: e });
    else if (e.kind === 'error') items.push({ k: 'error', ev: e });
    else if (e.kind === 'system' || e.kind === 'mcp') items.push({ k: 'sys', ev: e });
  }
  return items;
}

function ToolRow({ call, result }: { call: AgentEvent & Doc; result?: AgentEvent & Doc }) {
  const state = !result ? 'running' : result.ok === false ? 'failed' : 'completed';
  return (
    <details className="tool-row" open={call.server === 'you' || undefined}>
      <summary><StatusDot status={state} /><span className="tn">{call.tool}</span><span className="trunc">{call.server}</span><span className="tc">{state === 'running' ? <Dots label="Running tool" /> : state === 'failed' ? 'failed' : 'done'}</span></summary>
      <div className="tb">
        <div><div className="tl">Arguments</div><pre>{JSON.stringify(call.args ?? {}, null, 2)}</pre></div>
        {result && <div><div className="tl">{result.ok === false ? 'Error' : 'Result'}</div><pre>{result.text}</pre></div>}
      </div>
    </details>
  );
}

export function ApprovalButtons({ id, size }: { id: string; size?: 'sm' }) {
  const store = useStore();
  return <>
    <Button size={size} variant="danger" onClick={() => decideApproval(store, id, 'denied')}>Deny</Button>
    <Button size={size} onClick={() => decideApproval(store, id, 'allowed_once')}>Allow once</Button>
    <Button size={size} variant="primary" onClick={() => decideApproval(store, id, 'always')}>Always allow</Button>
  </>;
}

function ApprovalCard({ ev }: { ev: AgentEvent & Doc }) {
  const a = useDoc<Approval & Doc>('approvals', ev.approvalId);
  if (!a) return <div className="sys-line">{ev.text}</div>;
  const pending = a.state === 'pending';
  const label = { pending: 'Needs approval', allowed_once: 'Allowed once', always: 'Always allowed', denied: 'Denied', expired: 'Expired' }[a.state];
  return (
    <div className={`approval-card ${pending ? '' : 'done'}`} role={pending ? 'alert' : undefined}>
      <div className="ah"><Badge tone={pending ? 'warn' : a.state === 'denied' || a.state === 'expired' ? 'bad' : 'ok'}>{label}</Badge><span className="grow trunc">{a.summary}</span><span className="mono mute" style={{ fontSize: 11.5 }}>{a.category}</span></div>
      {pending && <><div className="ab">{a.scope && <div className="dim">Scope: <span className="mono">{a.scope}</span></div>}<pre>{a.argsPreview}</pre></div><div className="af"><ApprovalButtons id={a.id} /></div></>}
    </div>
  );
}

function Composer({ busy, disabled, onSend, onStop, agent, initial }: { busy: boolean; disabled?: string; onSend: (t: string) => void; onStop: () => void; agent: Agent & Doc; initial: string }) {
  const [text, setText] = useState(initial);
  const [files, setFiles] = useState<{ name: string; text: string }[]>([]);
  const ref = useRef<HTMLTextAreaElement>(null);
  const [pick, setPick] = useState(0);
  const matches = suggest(text);
  const store = useStore();
  const toast = useToast();
  useEffect(() => { setText(initial); ref.current?.focus(); }, [initial]);
  useEffect(() => { const t = ref.current; if (t) { t.style.height = 'auto'; t.style.height = `${Math.min(240, t.scrollHeight)}px`; } }, [text]);
  const send = () => {
    const body = [text.trim(), ...files.map((f) => `\n\nAttached file \`${f.name}\`:\n\`\`\`\n${f.text}\n\`\`\``)].join('');
    if (!text.trim() && !files.length) return;
    onSend(body); setText(''); setFiles([]);
  };
  const attach = async (list: FileList | null) => {
    for (const f of Array.from(list ?? [])) {
      if (f.size > 200_000) { toast(`${f.name} is larger than 200 KB`, 'bad'); continue; }
      const t = await f.text();
      if (t.includes('\u0000')) { toast(`${f.name} is not a text file`, 'bad'); continue; }
      setFiles((x) => [...x, { name: f.name, text: t }]);
    }
  };
  const toggleTool = (id: string) => store.put('agents', { ...agent, nativeServers: agent.nativeServers.includes(id) ? agent.nativeServers.filter((x) => x !== id) : [...agent.nativeServers, id] });
  return (
    <div className="composer-wrap">
      <div className="composer">
        {files.length > 0 && <div className="row wrap" style={{ padding: '10px 12px 0' }}>{files.map((f, i) => <span key={i} className="attach-chip">{f.name}<button aria-label={`Remove ${f.name}`} onClick={() => setFiles((x) => x.filter((_, j) => j !== i))}>✕</button></span>)}</div>}
        {matches.length > 0 && <div className="cmd-list" role="listbox" aria-label="Commands">{matches.map((c, i) => <button key={c.name} role="option" aria-selected={i === pick} onMouseDown={(e) => { e.preventDefault(); setText(`/${c.name} `); ref.current?.focus(); }}><span className="mono">/{c.name}</span><span className="mute">{c.desc}</span></button>)}</div>}
        <textarea ref={ref} rows={1} value={text} placeholder={disabled ?? `Message ${agent.name}`} disabled={!!disabled} aria-label="Message"
          onChange={(e) => { setText(e.target.value); setPick(0); }} onKeyDown={(e) => {
            if (matches.length) {
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setPick((i) => (i + (e.key === 'ArrowDown' ? 1 : matches.length - 1)) % matches.length); return; }
              const chosen = matches[pick] ?? matches[0]!;
              if (e.key === 'Tab' || (e.key === 'Enter' && text !== `/${chosen.name}`)) { e.preventDefault(); setText(`/${chosen.name} `); return; }
            }
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); if (!busy) send(); } }} />
        <div className="composer-bar">
          <label className="btn ghost sm icon" title="Attach text files" aria-label="Attach text files" style={{ cursor: 'pointer' }}>＋<input type="file" multiple hidden onChange={(e) => { void attach(e.target.files); e.target.value = ''; }} /></label>
          <Menu trigger={(p) => <Button size="sm" variant="ghost" {...p}>Tools · {agent.nativeServers.length + agent.mcpServerIds.length}</Button>}>
            {() => <>{NATIVE_SERVERS.map(({ id, label }) => <button key={id} role="menuitemcheckbox" aria-checked={agent.nativeServers.includes(id)} onClick={() => toggleTool(id)}><span style={{ width: 14 }}>{agent.nativeServers.includes(id) ? '✓' : ''}</span>{label}</button>)}</>}
          </Menu>
          <RepoControl key={agent.ws} wsId={agent.ws} compact />
          <Link className="btn sm ghost" to="/app/repo" title="File tree, changes and git history">Tree</Link>
          <Button size="sm" variant={agent.mode === 'plan' ? 'primary' : 'ghost'} aria-pressed={agent.mode === 'plan'} title="Plan only reads and searches. Build can make changes." onClick={() => store.put('agents', { ...agent, mode: agent.mode === 'plan' ? 'build' : 'plan' })}>{agent.mode === 'plan' ? 'Plan mode' : 'Build mode'}</Button>
          <span className="grow" />
          <span className="mono mute hide-sm" style={{ fontSize: 11.5, marginRight: 8 }}>{agent.model}</span>
          {busy ? <button className="send" onClick={onStop} aria-label="Stop"><span style={{ width: 10, height: 10, background: 'currentColor' }} /></button>
            : <button className="send" onClick={send} disabled={!!disabled || (!text.trim() && !files.length)} aria-label="Send">↑</button>}
        </div>
      </div>
      <div className="composer-note">Enter to send · / for commands · ! to run a shell command</div>
    </div>
  );
}

export function Chat() {
  const { id } = useParams(); const nav = useNavigate(); const toast = useToast();
  const store = useStore(); const { runtime } = useRuntime();
  const agent = useDoc<Agent & Doc>('agents', id);
  const all = useDocs<AgentEvent & Doc>('events');
  const events = useMemo(() => all.filter((e) => e.agentId === id).sort((a, b) => a.ts - b.ts || a.createdAt - b.createdAt), [all, id]);
  const items = useMemo(() => toItems(events), [events]);
  const [edit, setEdit] = useState(false); const [del, setDel] = useState(false); const [seed, setSeed] = useState(() => { const h = sessionStorage.getItem('terrain.handoff'); if (h) sessionStorage.removeItem('terrain.handoff'); return h ?? ''; });
  const scroller = useRef<HTMLDivElement>(null); const stick = useRef(true);
  const [shell, setShell] = useState<AbortController | null>(null);
  const settings = useSettings();
  const thinking = !!agent && ['running', 'thinking', 'waiting'].includes(agent.status) && runtime.isRunning(agent.id);
  const busy = thinking || !!shell;
  const lastText = events.at(-1)?.text?.length ?? 0;

  useEffect(() => { const el = scroller.current; if (el && stick.current) el.scrollTop = el.scrollHeight; }, [items.length, lastText, agent?.status]);
  useEffect(() => { stick.current = true; }, [id]);
  if (!agent) return <div className="page"><Empty title="Agent not found" action={<Link to="/app/agents"><Button>Back to agents</Button></Link>}>It may have been deleted on another device.</Empty></div>;

  const ask = (t: string) => { stick.current = true; runtime.run(agent.id, t).catch((e) => toast((e as Error).message, 'bad')); };
  const log = (kind: AgentEvent['kind'], p: Partial<AgentEvent>) => {
    const ts = Math.max(Date.now(), (events.at(-1)?.ts ?? 0) + 1);
    store.put('events', { id: newId('ev'), createdAt: ts, updatedAt: ts, ws: agent.ws, agentId: agent.id, ts, kind, ...p } as AgentEvent & Doc);
  };
  const say = (t: string) => log('system', { text: t });
  const clearAll = () => { for (const e of events) store.remove('events', e.id); };
  const saveLog = () => { const t = events.map((e) => `[${new Date(e.ts).toISOString()}] ${e.kind}${e.tool ? ` ${e.tool}` : ''}: ${e.text ?? JSON.stringify(e.args ?? '')}`).join('\n'); const u = URL.createObjectURL(new Blob([t])); Object.assign(document.createElement('a'), { href: u, download: `${agent.name}-log.txt` }).click(); setTimeout(() => URL.revokeObjectURL(u), 500); };

  const run = async (command: string) => {
    const ac = new AbortController(); setShell(ac); stick.current = true;
    const callId = newId('call'); const base = Date.now();
    const put = (offset: number, kind: AgentEvent['kind'], p: Partial<AgentEvent>) => store.put('events', { id: newId('ev'), createdAt: base + offset, updatedAt: base + offset, ws: agent.ws, agentId: agent.id, ts: base + offset, kind, ...p } as AgentEvent & Doc);
    put(0, 'user', { text: `!${command}` });
    put(1, 'tool_call', { tool: 'code__node', server: 'you', args: { command }, callId });
    let output: string, ok = true;
    try { output = await runShell(store, agent.ws, command, ac.signal); }
    catch (e) { ok = false; output = ac.signal.aborted ? 'Stopped.' : (e as Error).message; }
    put(Math.max(2, Date.now() - base), 'tool_result', { tool: 'code__node', server: 'you', callId, text: output.slice(-12_000), ok });
    setShell(null);
  };

  const command = async (name: string, arg: string) => {
    const set = (patch: Partial<Agent>) => store.put('agents', { ...agent, ...patch });
    const provider = (await listProviders(store)).find((p) => p.id === agent.providerId);
    const url = provider?.baseUrl ?? '';
    switch (name) {
      case 'help': return say(helpText());
      case 'new': case 'clear': return clearAll();
      case 'init': return ask(INIT_PROMPT);
      case 'plan': case 'build': set({ mode: name }); return say(`${name === 'plan' ? 'Plan' : 'Build'} mode.`);
      case 'models': {
        if (arg) { set({ model: arg, effort: effortToSend(url, arg, agent.effort) }); return say(`Model: ${arg}`); }
        const list = isNvidia(url) ? await nvidiaModels(provider!.models).catch(() => provider!.models) : provider?.models ?? [];
        return say(`Current: ${agent.model}\nSwitch with /models <id>\n${list.join('\n')}`);
      }
      case 'effort': {
        const all = effortsFor(url, agent.model);
        if (!all.includes(arg)) return say(`Effort: ${effortToSend(url, agent.model, agent.effort) ?? 'model default'}. Choose with /effort ${all.join('|')}`);
        set({ effort: arg }); return say(`Effort: ${arg}`);
      }
      case 'themes': case 'theme': {
        if (!THEME_NAMES.includes(arg)) return say(`Current: ${settings.palette ?? 'terrain'}\nSwitch with /themes <name>\n${THEME_NAMES.join('  ')}`);
        store.put('settings', { ...(store.get<typeof DEFAULT_SETTINGS>('settings', 'settings') ?? DEFAULT_SETTINGS), palette: arg }); return;
      }
      case 'mode': {
        if (arg !== 'light' && arg !== 'dark' && arg !== 'auto') return say('Use /mode light, /mode dark or /mode auto');
        store.put('settings', { ...(store.get<typeof DEFAULT_SETTINGS>('settings', 'settings') ?? DEFAULT_SETTINGS), theme: arg }); return;
      }
      case 'export': return saveLog();
      case 'download': return downloadRepo(store, agent.ws).catch((e) => toast((e as Error).message, 'bad'));
      default: return say(`Unknown command /${name}. Type /help.`);
    }
  };

  const send = (t: string) => {
    const p = parseInput(t);
    stick.current = true;
    if (p.kind === 'shell') void run(p.command);
    else if (p.kind === 'command') void command(p.name, p.arg);
    else ask(t);
  };
  const lastUser = [...events].reverse().find((e) => e.kind === 'user');
  const streamingId = thinking ? events.filter((e) => e.kind === 'assistant').at(-1)?.id : undefined;
  const waitingFirst = thinking && agent.status === 'thinking' && events.at(-1)?.kind !== 'assistant';

  return (
    <div className="chat" style={{ margin: '-8px -32px -48px', padding: '0 32px' }}>
      <div className="chat-head" style={{ paddingTop: 8 }}>
        <div className="grow"><h1 className="trunc">{agent.name}</h1>
          <div className="row mute" style={{ fontSize: 13, gap: 12 }}><StatusDot status={agent.status} label />{agent.statusDetail && <span className="trunc">{agent.statusDetail}</span>}<span className="mono hide-sm">{agent.tokens.input + agent.tokens.output} tokens</span></div></div>
        <Menu align="right" trigger={(p) => <Button size="sm" {...p}>Options</Button>}>
          {(close) => <>
            <button role="menuitem" onClick={() => { close(); setEdit(true); }}>Agent settings</button>
            <button role="menuitem" onClick={() => { close(); const t = events.map((e) => `[${new Date(e.ts).toISOString()}] ${e.kind}${e.tool ? ` ${e.tool}` : ''}: ${e.text ?? JSON.stringify(e.args ?? '')}`).join('\n'); const u = URL.createObjectURL(new Blob([t])); Object.assign(document.createElement('a'), { href: u, download: `${agent.name}-log.txt` }).click(); setTimeout(() => URL.revokeObjectURL(u), 500); }}>Download log</button>
            <button role="menuitem" disabled={busy} onClick={() => { close(); for (const e of events) store.remove('events', e.id); }}>Clear conversation</button>
            <hr /><button role="menuitem" onClick={() => { close(); setDel(true); }}>Delete agent</button>
          </>}
        </Menu>
      </div>

      <div className="chat-scroll" ref={scroller} onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; }}>
        <div className="chat-col" style={{ minHeight: '100%' }}>
          {items.length === 0 ? (
            <div className="empty-chat"><h2>How can I help?</h2><div className="chips">{SUGGESTIONS.map((s) => <button key={s} className="chip" onClick={() => setSeed(s + ' ')}>{s}</button>)}</div></div>
          ) : items.map((it, i) => {
            switch (it.k) {
              case 'user': return <div key={it.ev.id} className="msg-user">{it.ev.text}</div>;
              case 'ai': return <div key={it.ev.id} className={`msg-ai ${it.ev.id === streamingId ? 'streaming' : ''}`}><Markdown text={it.ev.text ?? ''} /></div>;
              case 'tool': return <ToolRow key={it.call.id} call={it.call} result={it.result} />;
              case 'approval': return <ApprovalCard key={it.ev.id} ev={it.ev} />;
              case 'error': return <div key={it.ev.id} className="err-block" role="alert"><span>⚠</span><div className="grow">{it.ev.text}</div>{i === items.length - 1 && lastUser && <Button size="sm" onClick={() => send(lastUser.text ?? '')}>Retry</Button>}</div>;
              case 'sys': return <div key={it.ev.id} className="sys-line" style={{ whiteSpace: 'pre-wrap', textAlign: it.ev.text?.includes('\n') ? 'left' : undefined }}>{it.ev.text}</div>;
            }
          })}
          {waitingFirst && <div className="msg-ai dim" aria-live="polite"><Dots label="Thinking" /></div>}
        </div>
      </div>

      <Composer agent={agent} busy={busy} initial={seed} onSend={send} onStop={() => { shell?.abort(); runtime.stop(agent.id); }} />
      {edit && <AgentForm ws={agent.ws} initial={agent} onClose={() => setEdit(false)} />}
      {del && <ConfirmDialog danger title="Delete agent" confirmLabel="Delete" body={`Delete “${agent.name}” and its conversation?`} onConfirm={() => { for (const e of events) store.remove('events', e.id); store.remove('agents', agent.id); nav('/app/agents'); }} onClose={() => setDel(false)} />}
    </div>
  );
}
