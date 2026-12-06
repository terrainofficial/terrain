import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { Kbd } from '../ui';

export interface Command { id: string; label: string; group: string; hint?: string; run: () => void; keywords?: string }

function score(q: string, c: Command) {
  const t = `${c.label} ${c.group} ${c.keywords ?? ''}`.toLowerCase();
  let i = 0, s = 0;
  for (const ch of q) { const j = t.indexOf(ch, i); if (j < 0) return -1; s += j === i ? 3 : 1; i = j + 1; }
  return s - t.indexOf(q[0]!) * 0.01;
}

export function CommandPalette({ commands, onClose }: { commands: Command[]; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const list = useMemo(() => {
    const n = q.trim().toLowerCase();
    if (!n) return commands;
    return commands.map((c) => [c, score(n, c)] as const).filter(([, s]) => s >= 0).sort((a, b) => b[1] - a[1]).map(([c]) => c);
  }, [q, commands]);
  const ref = useRef<HTMLUListElement>(null);
  useEffect(() => setSel(0), [q]);
  useEffect(() => { ref.current?.children[sel]?.scrollIntoView({ block: 'nearest' }); }, [sel]);
  const run = (c?: Command) => { if (!c) return; onClose(); setTimeout(c.run, 0); };
  return createPortal(
    <div className="overlay" style={{ alignItems: 'start' }} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="panel glass palette" role="dialog" aria-modal="true" aria-label="Command palette">
        <input autoFocus placeholder="Type a command or search…" value={q} onChange={(e) => setQ(e.target.value)} role="combobox" aria-expanded aria-controls="cmd-list"
          onKeyDown={(e) => {
            if (e.key === 'Escape') onClose();
            else if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => Math.min(list.length - 1, s + 1)); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => Math.max(0, s - 1)); }
            else if (e.key === 'Enter') run(list[sel]);
          }} />
        <ul id="cmd-list" ref={ref} role="listbox">
          {list.length === 0 && <li className="mute">No matching commands</li>}
          {list.map((c, i) => (
            <li key={c.id} role="option" aria-selected={i === sel} onMouseMove={() => setSel(i)} onClick={() => run(c)}>
              <span>{c.label}</span>{c.hint && <Kbd>{c.hint}</Kbd>}<span className="grp">{c.group}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>, document.body);
}

/** Global shortcuts: Ctrl/Cmd+K opens the palette; `g` then a letter navigates. */
export function useShortcuts(open: () => void, goto: Record<string, string>) {
  const nav = useNavigate();
  useEffect(() => {
    let g = 0;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); open(); return; }
      const t = e.target as HTMLElement;
      if (t.closest('input,textarea,select,[contenteditable],[role=dialog]') || e.metaKey || e.ctrlKey || e.altKey) return;
      if (g && Date.now() - g < 1200 && goto[e.key]) { nav(goto[e.key]!); g = 0; return; }
      g = e.key === 'g' ? Date.now() : 0;
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [open, goto, nav]);
}
