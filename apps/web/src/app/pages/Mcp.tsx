import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import type { McpServerConfig, PermissionEffect } from '@terrain/shared';
import { useDoc, useMcpConfigs, useStore } from '../../data/hooks';
import type { Doc } from '../../data/store';
import { newId } from '../../data/ids';
import { useActiveWorkspace } from '../workspace';
import { useRuntime } from '../../agent/RuntimeProvider';
import { sealSecret } from '../../agent/providers';
import type { McpClient, McpPrompt, McpResource, McpTool } from '../../agent/mcp';
import { Badge, Button, ConfirmDialog, Dialog, Empty, Field, Input, Panel, Select, StatusDot, SwitchRow, Tabs, Textarea, timeAgo, useToast } from '../../ui';

type Cfg = McpServerConfig & Doc;
type Conn = { state: 'idle' | 'connecting' | 'connected' | 'error'; error?: string; at?: number };

// ---------------------------------------------------------------- add / edit
function ServerDialog({ ws, initial, onClose, onSaved }: { ws: string; initial?: Cfg; onClose: () => void; onSaved?: (c: Cfg) => void }) {
  const store = useStore(); const { mcp } = useRuntime();
  const [name, setName] = useState(initial?.name ?? '');
  const [url, setUrl] = useState(initial?.url ?? 'https://');
  const [route, setRoute] = useState<Cfg['route']>(initial?.route ?? 'auto');
  const [header, setHeader] = useState(initial?.authHeader ?? 'Authorization');
  const [secret, setSecret] = useState('');
  const [enabled, setEnabled] = useState(initial?.enabled ?? true);
  const urlOk = /^https?:\/\/[^\s/]+/.test(url);
  const save = async () => {
    const now = Date.now();
    const id = initial?.id ?? newId('mcp');
    let hasSecret = initial?.hasSecret ?? false;
    if (secret.trim()) { await store.kvSet(`mcp.secret.${id}`, await sealSecret(store, secret.trim())); hasSecret = true; }
    const base: Cfg = initial ?? { id, createdAt: now, updatedAt: now, ws, name: '', url: '', hasSecret: false, route: 'auto', enabled: true, toolEffects: {} };
    const saved = store.put('mcpServers', { ...base, name: name.trim(), url: url.trim(), route, enabled, authHeader: hasSecret ? header.trim() || 'Authorization' : undefined, hasSecret });
    mcp.forget(id); onClose(); onSaved?.(saved);
  };
  return (
    <Dialog title={initial ? 'Edit MCP server' : 'Add MCP server'} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!name.trim() || !urlOk} onClick={() => void save()}>Save</Button></>}>
      <Field label="Name">{(id) => <Input id={id} data-autofocus value={name} maxLength={40} onChange={(e) => setName(e.target.value)} placeholder="e.g. Docs search" />}</Field>
      <Field label="Server URL" hint="A Streamable HTTP MCP endpoint.">{(id) => <Input id={id} className="mono" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com/mcp" />}</Field>
      <Field label="Connection route" hint="Direct goes browser → server and needs CORS. Proxy goes through Terrain’s server (sign-in required) and works for most remote servers. Auto uses direct for localhost, proxy otherwise.">
        {(id) => <Select id={id} value={route} onChange={(e) => setRoute(e.target.value as Cfg['route'])}><option value="auto">Auto</option><option value="direct">Direct</option><option value="proxy">Proxy</option></Select>}
      </Field>
      <div className="grid-2">
        <Field label="Auth header">{(id) => <Input id={id} className="mono" value={header} onChange={(e) => setHeader(e.target.value)} />}</Field>
        <Field label="Secret" hint={initial?.hasSecret ? 'Saved. Leave empty to keep it.' : 'Optional. Stored encrypted on this device only; never synced.'}>{(id) => <Input id={id} type="password" autoComplete="off" className="mono" value={secret} onChange={(e) => setSecret(e.target.value)} />}</Field>
      </div>
      <SwitchRow title="Enabled" desc="Disabled servers are never contacted." checked={enabled} onChange={setEnabled} />
    </Dialog>
  );
}

// ---------------------------------------------------------------- connection hook
function useConnection(cfg: Cfg | undefined) {
  const { mcp } = useRuntime();
  const [conn, setConn] = useState<Conn>({ state: 'idle' });
  const [client, setClient] = useState<McpClient | null>(null);
  const [, bump] = useState(0);
  const connect = useCallback(async () => {
    if (!cfg) return null;
    setConn({ state: 'connecting' });
    try { const c = await mcp.client(cfg); await c.connect(); setClient(c); setConn({ state: 'connected', at: Date.now() }); return c; }
    catch (e) { setConn({ state: 'error', error: (e as Error).message }); return null; } finally { bump((n) => n + 1); }
  }, [cfg, mcp]);
  const disconnect = useCallback(() => { if (cfg) mcp.forget(cfg.id); setClient(null); setConn({ state: 'idle' }); }, [cfg, mcp]);
  const restart = useCallback(async () => { disconnect(); return connect(); }, [disconnect, connect]);
  useEffect(() => { setConn({ state: 'idle' }); setClient(null); }, [cfg?.id, cfg?.url, cfg?.route]);
  return { conn, client, connect, disconnect, restart, refresh: () => bump((n) => n + 1) };
}

// ---------------------------------------------------------------- detail panels
function ToolsTab({ cfg, client }: { cfg: Cfg; client: McpClient }) {
  const store = useStore(); const toast = useToast();
  const [tools, setTools] = useState<McpTool[] | null>(null); const [err, setErr] = useState<string>();
  const [test, setTest] = useState<McpTool | null>(null);
  useEffect(() => { setTools(null); client.listTools().then(setTools).catch((e) => setErr((e as Error).message)); }, [client]);
  const setEffect = (tool: string, v: PermissionEffect | '') => {
    const te = { ...cfg.toolEffects }; if (v) te[tool] = v; else delete te[tool];
    store.put('mcpServers', { ...cfg, toolEffects: te });
  };
  if (err) return <div className="err-block" role="alert"><span>⚠</span><div className="grow">{err}</div></div>;
  if (!tools) return <div className="mute">Loading tools…</div>;
  if (!tools.length) return <Empty title="No tools">This server does not expose any tools.</Empty>;
  return (<>
    <table className="table"><thead><tr><th>Tool</th><th className="hide-sm">Kind</th><th>Policy</th><th /></tr></thead><tbody>
      {tools.map((t) => (
        <tr key={t.name}><td><span className="mono" style={{ fontWeight: 500 }}>{t.name}</span><div className="dim" style={{ fontSize: 13, maxWidth: 520 }}>{t.description}</div></td>
          <td className="hide-sm">{t.annotations?.readOnlyHint ? <Badge tone="ok">read-only</Badge> : t.annotations?.destructiveHint ? <Badge tone="bad">destructive</Badge> : <Badge>writes</Badge>}</td>
          <td><Select aria-label={`Policy for ${t.name}`} style={{ width: 120, minHeight: 28, height: 28, padding: '0 6px' }} value={cfg.toolEffects[t.name] ?? ''} onChange={(e) => { setEffect(t.name, e.target.value as PermissionEffect | ''); toast(`${t.name}: ${e.target.value || 'agent default'}`, 'ok'); }}>
            <option value="">Default</option><option value="allow">Allow</option><option value="ask">Ask</option><option value="deny">Deny</option></Select></td>
          <td style={{ textAlign: 'right' }}><Button size="sm" onClick={() => setTest(t)}>Test</Button></td></tr>))}
    </tbody></table>
    {test && <TestDialog tool={test} client={client} onClose={() => setTest(null)} />}
  </>);
}

function TestDialog({ tool, client, onClose }: { tool: McpTool; client: McpClient; onClose: () => void }) {
  const [args, setArgs] = useState(() => { const p = (tool.inputSchema as { properties?: Record<string, { type?: string }> } | undefined)?.properties ?? {}; return JSON.stringify(Object.fromEntries(Object.entries(p).map(([k, v]) => [k, v.type === 'number' || v.type === 'integer' ? 0 : v.type === 'boolean' ? false : ''])), null, 2); });
  const [out, setOut] = useState<{ ok: boolean; text: string; ms: number } | null>(null); const [busy, setBusy] = useState(false);
  let parsed: Record<string, unknown> | null = null; try { const v = JSON.parse(args); parsed = v && typeof v === 'object' && !Array.isArray(v) ? v : null; } catch { parsed = null; }
  const run = async () => {
    if (!parsed) return; setBusy(true); const t0 = performance.now();
    try { const r = await client.callTool(tool.name, parsed); setOut({ ok: !r.isError, text: r.text || '(empty result)', ms: performance.now() - t0 }); }
    catch (e) { setOut({ ok: false, text: (e as Error).message, ms: performance.now() - t0 }); } finally { setBusy(false); }
  };
  return (
    <Dialog wide title={`Test ${tool.name}`} onClose={onClose} footer={<><Button onClick={onClose}>Close</Button><Button variant="primary" disabled={!parsed || busy} onClick={() => void run()}>{busy ? 'Running…' : 'Run'}</Button></>}>
      <div className="badge warn" style={{ height: 'auto', padding: '6px 8px', textTransform: 'none' }}>This calls the real tool on the server, with the arguments below. Approval rules do not apply to manual tests.</div>
      <Field label="Arguments (JSON)" hint={parsed ? undefined : 'Must be a JSON object.'}>{(id) => <Textarea id={id} className="mono" style={{ minHeight: 140 }} value={args} onChange={(e) => setArgs(e.target.value)} aria-invalid={!parsed} />}</Field>
      {tool.inputSchema && <details><summary className="dim" style={{ cursor: 'pointer' }}>Input schema</summary><pre className="mono" style={{ fontSize: 12, overflow: 'auto', maxHeight: 200 }}>{JSON.stringify(tool.inputSchema, null, 2)}</pre></details>}
      {out && <div><div className="row" style={{ marginBottom: 6 }}><Badge tone={out.ok ? 'ok' : 'bad'}>{out.ok ? 'ok' : 'error'}</Badge><span className="mono mute">{Math.round(out.ms)} ms</span></div><pre className="mono" style={{ margin: 0, padding: 10, background: 'var(--bg-2)', fontSize: 12.5, maxHeight: 260, overflow: 'auto', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{out.text}</pre></div>}
    </Dialog>
  );
}

function ListTab<T extends { name?: string; uri?: string; description?: string }>({ load, render, empty }: { load: () => Promise<T[]>; render: (x: T) => React.ReactNode; empty: string }) {
  const [items, setItems] = useState<T[] | null>(null); const [err, setErr] = useState<string>();
  useEffect(() => { setItems(null); load().then(setItems).catch((e) => setErr((e as Error).message)); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (err) return <div className="err-block"><span>⚠</span><div className="grow">{err}</div></div>;
  if (!items) return <div className="mute">Loading…</div>;
  return items.length ? <div className="col" style={{ gap: 0 }}>{items.map((x, i) => <div key={i} style={{ padding: '12px 0', borderBottom: '1px solid var(--line)' }}>{render(x)}</div>)}</div> : <Empty title={empty} />;
}

function ResourceRow({ r, client }: { r: McpResource; client: McpClient }) {
  const [text, setText] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  return <div className="col" style={{ gap: 6 }}>
    <div className="row"><div className="grow"><strong>{r.name ?? r.uri}</strong><div className="mono mute" style={{ fontSize: 12 }}>{r.uri}</div></div>
      <Button size="sm" disabled={busy} onClick={async () => { setBusy(true); try { setText((await client.readResource(r.uri)).slice(0, 20000)); } catch (e) { setText(`Error: ${(e as Error).message}`); } finally { setBusy(false); } }}>Read</Button></div>
    {r.description && <div className="dim" style={{ fontSize: 13 }}>{r.description}</div>}
    {text !== null && <pre className="mono" style={{ margin: 0, padding: 10, background: 'var(--bg-2)', fontSize: 12, maxHeight: 220, overflow: 'auto', whiteSpace: 'pre-wrap' }}>{text}</pre>}
  </div>;
}

function LogsTab({ client, tick }: { client: McpClient | null; tick: number }) {
  void tick;
  const [, force] = useState(0);
  useEffect(() => { const t = setInterval(() => force((n) => n + 1), 1500); return () => clearInterval(t); }, []);
  if (!client || !client.log.length) return <Empty title="No traffic yet">Requests and responses appear here once the server is connected. Secrets are never logged.</Empty>;
  return <div className="mono" style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 420, overflow: 'auto' }}>
    {[...client.log].reverse().map((l, i) => <div key={i} style={{ display: 'grid', gridTemplateColumns: '70px 36px 1fr', gap: 8, color: l.dir === 'error' ? 'var(--danger)' : undefined }}><span className="mute">{new Date(l.ts).toLocaleTimeString()}</span><span className="mute">{l.dir}</span><span style={{ overflowWrap: 'anywhere' }}>{l.text}</span></div>)}
  </div>;
}

// ---------------------------------------------------------------- detail page
export function McpDetail() {
  const { id } = useParams(); const nav = useNavigate(); const store = useStore();
  const cfg = useDoc<Cfg>('mcpServers', id);
  const { conn, client, connect, disconnect, restart, refresh } = useConnection(cfg);
  const [tab, setTab] = useState<'tools' | 'resources' | 'prompts' | 'logs'>('tools');
  const [edit, setEdit] = useState(false); const [del, setDel] = useState(false);
  if (!cfg) return <div className="page"><Empty title="Server not found" action={<Link to="/app/mcp"><Button>Back</Button></Link>} /></div>;
  const status = conn.state === 'connected' ? 'completed' : conn.state === 'connecting' ? 'thinking' : conn.state === 'error' ? 'failed' : 'offline';
  return (
    <div className="page">
      <div className="page-h"><div className="grow"><div className="mute" style={{ fontSize: 13 }}><Link to="/app/mcp" className="link">MCP</Link> / {cfg.name}</div><h1>{cfg.name}</h1><div className="sub mono" style={{ fontSize: 13 }}>{cfg.url}</div></div>
        <div className="row wrap">
          {conn.state === 'connected' ? <><Button onClick={() => void restart()}>Restart</Button><Button onClick={disconnect}>Disconnect</Button></> : <Button variant="primary" disabled={conn.state === 'connecting' || !cfg.enabled} onClick={() => void connect()}>{conn.state === 'connecting' ? 'Connecting…' : 'Connect'}</Button>}
          <Button onClick={() => setEdit(true)}>Edit</Button><Button variant="danger" onClick={() => setDel(true)}>Remove</Button>
        </div></div>
      <Panel flush>
        <div className="panel-b row wrap" style={{ gap: 24 }}>
          <span className="row"><StatusDot status={status} /> {conn.state === 'connected' ? 'Connected' : conn.state === 'connecting' ? 'Connecting' : conn.state === 'error' ? 'Error' : cfg.enabled ? 'Not connected' : 'Disabled'}</span>
          {client?.serverInfo?.name && <span className="dim">{client.serverInfo.name} {client.serverInfo.version}</span>}
          <span className="dim">Route: {cfg.route}</span>{cfg.hasSecret && <Badge tone="ok">secret saved</Badge>}
          {conn.at && <span className="mute">connected {timeAgo(conn.at)}</span>}
        </div>
        {conn.error && <div className="err-block" role="alert" style={{ margin: '0 16px 16px' }}><span>⚠</span><div className="grow">{conn.error}</div><Button size="sm" onClick={() => void connect()}>Retry</Button></div>}
        <Tabs value={tab} onChange={(t) => { setTab(t); refresh(); }} items={[{ id: 'tools', label: 'Tools' }, { id: 'resources', label: 'Resources' }, { id: 'prompts', label: 'Prompts' }, { id: 'logs', label: 'Logs' }]} />
        <div className="panel-b" role="tabpanel">
          {tab === 'logs' ? <LogsTab client={client} tick={0} />
            : !client ? <Empty title="Not connected">Connect to inspect tools, resources and prompts.</Empty>
            : tab === 'tools' ? <ToolsTab cfg={cfg} client={client} />
            : tab === 'resources' ? <ListTab<McpResource> key="r" load={() => client.listResources()} empty="No resources" render={(r) => <ResourceRow r={r} client={client} />} />
            : <ListTab<McpPrompt> key="p" load={() => client.listPrompts()} empty="No prompts" render={(p) => <div><strong>{p.name}</strong><div className="dim" style={{ fontSize: 13 }}>{p.description}</div>{p.arguments?.length ? <div className="row wrap" style={{ marginTop: 6 }}>{p.arguments.map((a) => <Badge key={a.name}>{a.name}{a.required ? '*' : ''}</Badge>)}</div> : null}</div>} />}
        </div>
      </Panel>
      {edit && <ServerDialog ws={cfg.ws} initial={cfg} onClose={() => setEdit(false)} />}
      {del && <ConfirmDialog danger title="Remove MCP server" confirmLabel="Remove" body={`Remove “${cfg.name}” and its saved secret? Agents using it will lose these tools.`} onConfirm={async () => { disconnect(); await store.kvDelete(`mcp.secret.${cfg.id}`); store.remove('mcpServers', cfg.id); nav('/app/mcp'); }} onClose={() => setDel(false)} />}
    </div>
  );
}

// ---------------------------------------------------------------- list page
export function Mcp() {
  const { ws } = useActiveWorkspace(); const list = useMcpConfigs(ws?.id); const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const [adding, setAdding] = useState(!!params.get('new'));
  const close = () => { setAdding(false); if (params.has('new')) { params.delete('new'); setParams(params, { replace: true }); } };
  if (!ws) return null;
  return (
    <div className="page">
      <div className="page-h"><div className="grow"><h1>MCP</h1><div className="sub">Connect Model Context Protocol servers, inspect what they offer, and decide what agents may call.</div></div><Button variant="primary" onClick={() => setAdding(true)}>Add server</Button></div>
      {list.length === 0 ? <Empty title="No MCP servers" action={<Button variant="primary" onClick={() => setAdding(true)}>Add a server</Button>}>Add a Streamable HTTP endpoint. Then enable it for an agent in the agent’s settings.</Empty> : (
        <div className="panel"><table className="table"><thead><tr><th>Server</th><th className="hide-sm">URL</th><th>State</th><th>Route</th></tr></thead><tbody>
          {list.map((m) => <tr key={m.id} className="click" onClick={() => nav(`/app/mcp/${m.id}`)}>
            <td style={{ fontWeight: 500 }}>{m.name}</td><td className="hide-sm mono dim trunc" style={{ maxWidth: 320 }}>{m.url}</td>
            <td>{m.enabled ? <Badge tone="ok">enabled</Badge> : <Badge>disabled</Badge>}</td><td className="dim">{m.route}</td></tr>)}
        </tbody></table></div>
      )}
      {adding && <ServerDialog ws={ws.id} onClose={close} onSaved={(c) => nav(`/app/mcp/${c.id}`)} />}
    </div>
  );
}
