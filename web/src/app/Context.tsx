import { useState } from 'react';
import type { ContextKind } from '@terrain/shared';
import { Badge, Callout, Confirm, Empty, Field, Icon, PageHead, Panel, Switch, download, useToast } from '../ui';
import { useCollection, useSettings, useStore } from '../lib/store';
import { contextExport, deriveContext } from '../lib/context';
import { relTime } from '../lib/ids';

const KINDS: ContextKind[] = ['preference', 'language', 'tool', 'pattern', 'workflow', 'project', 'ui'];
export function ContextPage() {
  const store = useStore(); const settings = useSettings(); const entries = useCollection('context').sort((a, b) => b.createdAt.localeCompare(a.createdAt)); const toast = useToast();
  const [text, setText] = useState(''); const [kind, setKind] = useState<ContextKind>('preference'); const [clear, setClear] = useState(false); const [edit, setEdit] = useState<string | null>(null); const [editText, setEditText] = useState('');
  const [suggest, setSuggest] = useState<ReturnType<typeof deriveContext> | null>(null);
  return <div className="page">
    <PageHead title="Personal Context" sub="Short facts agents can use to work the way you do. You see, edit, export and delete all of it."><button className="btn" onClick={() => download('terrain-context.json', contextExport(store))} disabled={!entries.length}><Icon name="download" />Export</button><button className="btn danger" disabled={!entries.length} onClick={() => setClear(true)}>Clear all</button></PageHead>
    <Callout>Context is stored on this device. It is added to an agent’s instructions only while “Use context” is on. It is uploaded only if you turn on encrypted sync in Settings, and then only as ciphertext encrypted with your passphrase.</Callout>
    <div className="grid2">
      <Panel title="Controls"><div className="stack">
        <Switch checked={settings.contextEnabled} onChange={(v) => store.saveSettings({ contextEnabled: v })} label="Use context in agent prompts" />
        <Switch checked={settings.deriveContext} onChange={(v) => store.saveSettings({ deriveContext: v })} label="Suggest entries from my activity on this device" />
        <div className="hint">Suggestions are computed locally from your tasks (tools, file types, repositories). Nothing is added until you accept it, and every suggestion shows its evidence.</div>
        {settings.deriveContext && <button className="btn" onClick={() => setSuggest(deriveContext(store))}>Check for suggestions</button>}</div></Panel>
      <Panel title="Add an entry"><div className="stack"><Field label="Type"><select className="select" value={kind} onChange={(e) => setKind(e.target.value as ContextKind)}>{KINDS.map((k) => <option key={k}>{k}</option>)}</select></Field>
        <Field label="Text"><input className="input" value={text} maxLength={300} onChange={(e) => setText(e.target.value)} placeholder="e.g. Prefers small, focused commits" onKeyDown={(e) => { if (e.key === 'Enter' && text.trim()) { store.create('context', { kind, text: text.trim(), source: 'manual' }); setText(''); } }} /></Field>
        <div><button className="btn primary" disabled={!text.trim()} onClick={() => { store.create('context', { kind, text: text.trim(), source: 'manual' }); setText(''); }}>Add</button></div></div></Panel>
    </div>
    {suggest && <Panel title="Suggestions" actions={<button className="btn sm" onClick={() => setSuggest(null)}>Dismiss</button>}>{!suggest.length ? <div className="muted">Nothing to suggest yet.</div> : suggest.map((s, i) => <div key={i} className="split" style={{ marginBottom: 6 }}><div className="grow"><div>{s.text}</div><div className="hint">Evidence: {s.evidence}</div></div><button className="btn sm primary" onClick={() => { store.create('context', { kind: s.kind, text: s.text, source: 'derived', evidence: s.evidence }); setSuggest(suggest.filter((_, k) => k !== i)); }}>Accept</button></div>)}</Panel>}
    <Panel flush title={`Entries (${entries.length})`}>{!entries.length ? <Empty title="Nothing stored">Add entries above. With context off, nothing here is ever sent to a model.</Empty> :
      <table className="table"><tbody>{entries.map((e) => <tr key={e.id}><td style={{ width: 90 }}><Badge>{e.kind}</Badge></td><td>{edit === e.id ? <input className="input" value={editText} onChange={(x) => setEditText(x.target.value)} autoFocus onKeyDown={(x) => { if (x.key === 'Enter') { store.patch('context', e.id, { text: editText.trim() }); setEdit(null); } if (x.key === 'Escape') setEdit(null); }} /> : <>{e.text}{e.evidence && <div className="hint">Derived: {e.evidence}</div>}</>}</td><td className="muted">{e.source}</td><td className="muted">{relTime(e.createdAt)}</td>
        <td><span className="row"><button className="btn sm" onClick={() => { setEdit(e.id); setEditText(e.text); }}>Edit</button><button className="btn sm danger" onClick={() => store.remove('context', e.id)}>Delete</button></span></td></tr>)}</tbody></table>}</Panel>
    {clear && <Confirm danger title="Clear personal context" confirmLabel="Delete everything" onClose={() => setClear(false)} onConfirm={() => void store.clearCollection('context').then(() => toast('Personal context cleared'))}>Delete all {entries.length} entries on this device{settings.syncContext ? ' and from encrypted cloud sync' : ''}?</Confirm>}
  </div>;
}
