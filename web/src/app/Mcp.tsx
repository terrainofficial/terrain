import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { Decision, McpServerConfig } from '@terrain/shared';
import { Badge, Callout, Confirm, Dialog, Empty, Field, Icon, PageHead, Panel, Status, Tabs } from '../ui';
import { useCollection, useStore } from '../lib/store';
import { useWorkspaceData } from './hooks';
import { useServices } from './services';
import { useMcp } from '../lib/mcp';
import { secretNames } from '../lib/secrets';
import { timeFmt } from '../lib/ids';

const label = (s: string) => (s === 'connected' ? 'Connected' : s === 'connecting' ? 'Connecting' : s === 'error' ? 'Error' : s === 'needs-bridge' ? 'Blocked' : 'Offline');

function ServerForm({ server, onClose }: { server?: McpServerConfig; onClose: () => void }) {
  const store = useStore(); const { ws } = useWorkspaceData(); const { secrets, mcp } = useServices();
  const [name, setName] = useState(server?.name ?? ''); const [type, setType] = useState<'http' | 'stdio'>(server?.transport.type ?? 'http');
  const [url, setUrl] = useState(server?.transport.type === 'http' ? server.transport.url : ''); const [cmd, setCmd] = useState(server?.transport.type === 'stdio' ? server.transport.command : ''); const [args, setArgs] = useState(server?.transport.type === 'stdio' ? server.transport.args.join(' ') : '');
  const [hdrs, setHdrs] = useState<{ name: string; value: string }[]>((server?.headerNames ?? []).map((n) => ({ name: n, value: '' })));
  const [auto, setAuto] = useState(server?.autoConnect ?? false); const [err, setErr] = useState('');
  const save = async () => {
    if (!name.trim()) return setErr('Name is required.'); if (!ws) return setErr('Create a workspace first.');
    let transport: McpServerConfig['transport'];
    if (type === 'http') { try { const u = new URL(url); if (!/^https?:$/.test(u.protocol)) throw 0; } catch { return setErr('Enter a valid http(s) URL.'); } transport = { type: 'http', url }; } else { if (!cmd.trim()) return setErr('Command is required.'); transport = { type: 'stdio', command: cmd.trim(), args: args.split(/\s+/).filter(Boolean) }; }
    const names = hdrs.filter((h) => h.name.trim()).map((h) => h.name.trim());
    if (new Set(names.map((n) => n.toLowerCase())).size !== names.length) return setErr('Duplicate header names.');
    for (const h of hdrs) if (h.name.trim() && h.value) await secrets.set(secretNames.mcpHeader(server?.id ?? 'pending', h.name.trim()), h.value);
    let rec: McpServerConfig;
    if (server) {
      for (const old of server.headerNames) if (!names.includes(old)) await secrets.del(secretNames.mcpHeader(server.id, old));
      rec = store.patch('mcpServers', server.id, { name: name.trim(), transport, headerNames: names, autoConnect: auto })!;
    } else {
      rec = store.create('mcpServers', { workspaceId: ws.id, name: name.trim(), transport, headerNames: names, autoConnect: auto, toolPolicy: {} });
      for (const h of hdrs) if (h.name.trim() && h.value) { await secrets.set(secretNames.mcpHeader(rec.id, h.name.trim()), h.value); await secrets.del(secretNames.mcpHeader('pending', h.name.trim())); }
    }
    onClose(); if (rec.transport.type === 'http') void mcp.connect(rec); else void mcp.connect(rec);
  };
  return <Dialog title={server ? 'Edit MCP server' : 'Add MCP server'} onClose={onClose} wide foot={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={() => void save()}>{server ? 'Save & reconnect' : 'Add & connect'}</button></>}>
    <Field label="Name"><input className="input" value={name} onChange={(e) => setName(e.target.value)} autoFocus /></Field>
    <Field label="Transport"><select className="select" value={type} onChange={(e) => setType(e.target.value as 'http' | 'stdio')}><option value="http">Remote — Streamable HTTP / SSE</option><option value="stdio">Local — stdio (needs Terrain Bridge)</option></select></Field>
    {type === 'http' ? <>
      <Field label="Endpoint URL" hint={`The server must allow cross-origin requests from ${location.origin}.`}><input className="input mono" placeholder="https://example.com/mcp" value={url} onChange={(e) => setUrl(e.target.value)} /></Field>
      <div className="label" style={{ marginBottom: 6 }}>Headers (e.g. Authorization)</div>
      {hdrs.map((h, i) => <div key={i} className="split" style={{ marginBottom: 6 }}><input className="input mono" style={{ width: 170 }} placeholder="Authorization" value={h.name} onChange={(e) => setHdrs(hdrs.map((x, k) => (k === i ? { ...x, name: e.target.value } : x)))} aria-label="Header name" /><input className="input mono grow" type="password" autoComplete="off" placeholder={server?.headerNames.includes(h.name) ? '•••••• (unchanged — type to replace)' : 'value'} value={h.value} onChange={(e) => setHdrs(hdrs.map((x, k) => (k === i ? { ...x, value: e.target.value } : x)))} aria-label="Header value" /><button className="btn icon" aria-label="Remove header" onClick={() => setHdrs(hdrs.filter((_, k) => k !== i))}><Icon name="x" /></button></div>)}
      <button className="btn sm" onClick={() => setHdrs([...hdrs, { name: '', value: '' }])}><Icon name="plus" />Add header</button>
      <div className="hint" style={{ marginTop: 6 }}>Header values are encrypted and stay on this device. Only the header names are synced.</div></> :
      <><Callout tone="warn">Browsers cannot start local processes. stdio servers need the Terrain Bridge, a local helper that is not part of this build. You can save the configuration, but it cannot connect until the Bridge exists.</Callout>
        <Field label="Command"><input className="input mono" value={cmd} onChange={(e) => setCmd(e.target.value)} placeholder="npx" /></Field><Field label="Arguments"><input className="input mono" value={args} onChange={(e) => setArgs(e.target.value)} placeholder="-y @modelcontextprotocol/server-filesystem ." /></Field></>}
    <label className="check" style={{ marginTop: 8 }}><input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} />Connect automatically when Terrain opens</label>
    {err && <div className="err" style={{ marginTop: 8 }}>{err}</div>}
  </Dialog>;
}

export function McpPage() {
  const { servers } = useWorkspaceData(); const { mcp, secrets } = useServices(); useMcp(mcp); const store = useStore();
  const [sp, setSp] = useSearchParams(); const [sel, setSel] = useState<string | null>(null); const [edit, setEdit] = useState<McpServerConfig | null>(null); const [del, setDel] = useState<McpServerConfig | null>(null);
  const [tab, setTab] = useState<'tools' | 'resources' | 'prompts' | 'logs' | 'diag'>('tools'); const [read, setRead] = useState<string | null>(null);
  const cur = servers.find((s) => s.id === (sel ?? servers[0]?.id)); const c = cur ? mcp.get(cur.id) : null;
  void useCollection;
  const setPol = (tool: string, d: Decision) => cur && store.patch('mcpServers', cur.id, { toolPolicy: { ...cur.toolPolicy, [tool]: d } });
  return <div className="page">
    <PageHead title="MCP" sub="Model Context Protocol servers your agents can use."><button className="btn primary" onClick={() => setSp({ new: '1' })}><Icon name="plus" />Add server</button></PageHead>
    {!servers.length ? <Panel><Empty title="No MCP servers" action={<button className="btn primary" onClick={() => setSp({ new: '1' })}>Add a server</button>}>Connect a remote MCP server over Streamable HTTP or SSE to give agents extra tools. Terrain inspects it and lets you set a policy per tool.</Empty></Panel> :
      <div className="grid2" style={{ gridTemplateColumns: 'minmax(260px,340px) 1fr', alignItems: 'start' }}>
        <Panel flush title="Servers"><div>{servers.map((s) => { const k = mcp.get(s.id); return <div key={s.id} className="card click" style={{ border: 0, borderBottom: '1px solid var(--line)', borderRadius: 0, background: s.id === cur?.id ? 'rgba(255,255,255,.07)' : undefined }} onClick={() => setSel(s.id)}>
          <div className="card-title"><span className="grow truncate">{s.name}</span><Status status={label(k.state)} /></div><div className="hint truncate mono">{s.transport.type === 'http' ? s.transport.url : `${s.transport.command} ${s.transport.args.join(' ')}`}</div><div className="card-meta"><span>{k.tools.length} tools</span><span>{k.resources.length} resources</span><span>{k.prompts.length} prompts</span></div></div>; })}</div></Panel>
        {cur && c && <Panel flush title={cur.name} actions={<span className="row">
          {c.state === 'connected' ? <button className="btn sm" onClick={() => void mcp.disconnect(cur.id)}>Disconnect</button> : <button className="btn sm primary" disabled={c.state === 'connecting'} onClick={() => void mcp.connect(cur)}>Connect</button>}
          <button className="btn sm" onClick={() => void mcp.restart(cur)} disabled={c.state === 'connecting'}>Restart</button><button className="btn sm" onClick={() => setEdit(cur)}>Edit</button><button className="btn sm danger" onClick={() => setDel(cur)}>Remove</button></span>}>
          {c.error && <div className="panel-body"><Callout tone={c.state === 'needs-bridge' ? 'warn' : 'danger'}>{c.error}</Callout></div>}
          <Tabs value={tab} onChange={setTab} tabs={[{ id: 'tools', label: `Tools ${c.tools.length}` }, { id: 'resources', label: `Resources ${c.resources.length}` }, { id: 'prompts', label: `Prompts ${c.prompts.length}` }, { id: 'logs', label: 'Logs' }, { id: 'diag', label: 'Diagnostics' }]} />
          {tab === 'tools' && (!c.tools.length ? <Empty title={c.state === 'connected' ? 'This server exposes no tools' : 'Not connected'}>Connect to inspect available tools.</Empty> : <table className="table"><thead><tr><th>Tool</th><th>Description</th><th>Policy</th></tr></thead><tbody>{c.tools.map((t) => <tr key={t.name}><td className="mono">{t.name}</td><td className="muted" style={{ maxWidth: 360 }}><div className="truncate">{t.description}</div></td><td style={{ width: 110 }}><select className="select" aria-label={`Policy for ${t.name}`} value={cur.toolPolicy[t.name] ?? 'ask'} onChange={(e) => setPol(t.name, e.target.value as Decision)}><option value="allow">Allow</option><option value="ask">Ask</option><option value="deny">Deny</option></select></td></tr>)}</tbody></table>)}
          {tab === 'resources' && (!c.resources.length ? <Empty title="No resources" /> : <table className="table"><tbody>{c.resources.map((r) => <tr key={r.uri}><td className="mono">{r.uri}</td><td className="muted">{r.name}</td><td><button className="btn sm" onClick={() => void mcp.readResource(cur.id, r.uri).then(setRead).catch((e) => setRead(String(e)))}>Read</button></td></tr>)}</tbody></table>)}
          {tab === 'prompts' && (!c.prompts.length ? <Empty title="No prompts" /> : <table className="table"><tbody>{c.prompts.map((p) => <tr key={p.name}><td className="mono">{p.name}</td><td className="muted">{p.description}</td><td className="muted mono">{p.arguments?.map((a) => a.name).join(', ')}</td></tr>)}</tbody></table>)}
          {tab === 'logs' && <div className="feed" style={{ maxHeight: 360, overflow: 'auto' }}>{[...c.logs].reverse().map((l, i) => <div key={i} className={`ev ${l.level === 'error' ? 'bad' : l.level === 'warn' ? 'warn' : ''}`}><span className="t">{timeFmt(l.ts)}</span><span className="ty">{l.level}</span><span>{l.message}</span></div>)}{!c.logs.length && <div className="muted" style={{ padding: 12 }}>No log entries yet.</div>}</div>}
          {tab === 'diag' && <div className="panel-body"><dl className="kv"><dt>State</dt><dd>{c.state}</dd><dt>Transport</dt><dd>{c.transport ?? '—'}</dd><dt>Server</dt><dd>{c.serverInfo ? `${c.serverInfo.name} ${c.serverInfo.version}` : '—'}</dd><dt>Connect time</dt><dd>{c.latencyMs != null ? `${c.latencyMs} ms` : '—'}</dd><dt>Capabilities</dt><dd className="mono">{c.capabilities ? Object.keys(c.capabilities).join(', ') || 'none' : '—'}</dd><dt>Instructions</dt><dd>{c.instructions ?? '—'}</dd><dt>Origin</dt><dd className="mono">{location.origin}</dd></dl><div className="hint" style={{ marginTop: 10 }}>Browser connections require CORS. If a server only works from desktop clients, put it behind an HTTP gateway that allows this origin and exposes <span className="mono">Mcp-Session-Id</span>.</div></div>}
        </Panel>}
      </div>}
    {sp.get('new') === '1' && <ServerForm onClose={() => setSp({})} />}
    {edit && <ServerForm server={edit} onClose={() => setEdit(null)} />}
    {del && <Confirm danger title="Remove server" confirmLabel="Remove" onClose={() => setDel(null)} onConfirm={() => { void mcp.disconnect(del.id); for (const h of del.headerNames) void secrets.del(secretNames.mcpHeader(del.id, h)); store.remove('mcpServers', del.id); }}>Remove “{del.name}”? Stored header values on this device are deleted too.</Confirm>}
    {read != null && <Dialog title="Resource contents" wide onClose={() => setRead(null)}><pre className="pre" style={{ maxHeight: 420 }}>{read}</pre></Dialog>}
  </div>;
}
void Badge;
