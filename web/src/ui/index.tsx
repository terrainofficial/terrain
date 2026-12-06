import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/* ---------------- icons (square-cap stroke set) ---------------- */
const P: Record<string, string> = {
  overview: 'M3 3h7v7H3zM14 3h7v4h-7zM14 10h7v11h-7zM3 13h7v8H3z',
  agents: 'M4 5h16v11H4zM9 20h6M12 16v4M8 10h.01M16 10h.01',
  tasks: 'M4 6h16M4 12h16M4 18h10M18 17l2 2 3-4',
  mcp: 'M8 3v6M16 3v6M5 9h14v4a7 7 0 0 1-14 0zM12 20v1',
  workspaces: 'M3 7h18v13H3zM3 7l3-4h6l2 4',
  github: 'M9 19c-4 1-4-2-6-2m12 4v-3.5a3 3 0 0 0-.8-2.3c2.700-.3 5.500-1.300 5.500-6a4.700 4.700 0 0 0-1.300-3.300 4.400 4.400 0 0 0-.1-3.300s-1-.3-3.400 1.300a11.600 11.600 0 0 0-6 0C6.500 2.300 5.500 2.600 5.500 2.600a4.400 4.400 0 0 0-.1 3.300A4.700 4.700 0 0 0 4 9.200c0 4.600 2.800 5.700 5.500 6A3 3 0 0 0 8.700 17.500V21',
  activity: 'M3 12h4l3-8 4 16 3-8h4',
  approvals: 'M12 3l8 3v6c0 5-3.500 8-8 9-4.500-1-8-4-8-9V6zM8.500 12l2.500 2.500 4.500-5',
  context: 'M5 3h10l4 4v14H5zM15 3v4h4M8 12h8M8 16h8',
  settings: 'M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0M14 4v4M8 10v4M16 16v4',
  plus: 'M12 5v14M5 12h14', x: 'M5 5l14 14M19 5L5 19', check: 'M4 12l5 5L20 6', search: 'M10 4a6 6 0 1 0 0 12 6 6 0 0 0 0-12zM15 15l6 6',
  play: 'M7 4l13 8-13 8z', pause: 'M7 4h3v16H7zM14 4h3v16h-3z', stop: 'M6 6h12v12H6z', refresh: 'M20 12a8 8 0 1 1-2.500-5.800M20 4v5h-5',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14', edit: 'M4 20h4L19 9l-4-4L4 16zM13 7l4 4', cloud: 'M7 18a4 4 0 0 1-.5-8A6 6 0 0 1 18 11a3.500 3.500 0 0 1-.5 7z',
  offline: 'M3 3l18 18M7 18a4 4 0 0 1-.5-8M10 6a6 6 0 0 1 8 5 3.500 3.500 0 0 1 1.500 5', lock: 'M6 11h12v10H6zM8 11V7a4 4 0 0 1 8 0v4', download: 'M12 3v12M7 10l5 5 5-5M4 21h16',
  external: 'M14 4h6v6M20 4l-9 9M18 14v6H4V6h6', menu: 'M3 6h18M3 12h18M3 18h18', chevron: 'M9 6l6 6-6 6', branch: 'M6 3v12M6 15a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM18 9c0 6-12 3-12 6',
  folder: 'M3 6h7l2 2h9v11H3z', file: 'M6 3h9l4 4v14H6zM15 3v4h4', terminal: 'M3 5h18v14H3zM7 10l3 2-3 2M12 15h5', warn: 'M12 3l10 18H2zM12 10v5M12 18h.01', user: 'M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM4 21a8 8 0 0 1 16 0',
};
export function Icon({ name, className = '' }: { name: string; className?: string }) {
  return <svg className={`icon ${className}`} viewBox="0 0 24 24" aria-hidden="true"><path d={P[name] ?? P['file']} /></svg>;
}

/* ---------------- brand ---------------- */
/** Mark: terrain steps rising left→right, a small square (the agent) on the ridge, and a thin water line. */
export function LogoMark({ size = 22, mono = false }: { size?: number; mono?: boolean }) {
  const g = mono ? 'currentColor' : '#86b35e', d = mono ? 'currentColor' : '#3f5c2a', s = mono ? 'currentColor' : '#8fb4cf';
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" role="img" aria-label="Terrain">
      <rect x="3" y="20" width="6" height="6" fill={d} /><rect x="9" y="15" width="6" height="11" fill={d} /><rect x="15" y="11" width="6" height="15" fill={g} /><rect x="21" y="7" width="6" height="19" fill={g} />
      <rect x="22.500" y="2.500" width="3" height="3" fill={mono ? 'currentColor' : '#e8eee9'} />
      <rect x="3" y="28" width="24" height="1.500" fill={s} />
    </svg>
  );
}
export const Brand = ({ to = '/' }: { to?: string }) => <a className="brand" href={to}><LogoMark /><span>Terrain</span></a>;

/* ---------------- status ---------------- */
export const StatusDot = ({ status }: { status: string }) => <span className={`dot ${status.toLowerCase().replace(/[^a-z]/g, '')}`} aria-hidden="true" />;
export const Status = ({ status, detail }: { status: string; detail?: string }) => <span className="status" title={detail}><StatusDot status={status} />{status}</span>;
export const Thinking = () => <span className="dots" aria-label="working"><span>.</span><span>.</span><span>.</span></span>;

/* ---------------- layout atoms ---------------- */
export function Panel({ title, actions, children, flush = false, solid = false }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; flush?: boolean; solid?: boolean }) {
  return <section className={`panel ${solid ? 'solid' : ''}`}>{title && <div className="panel-head"><span>{title}</span><span className="grow" />{actions}</div>}<div className={`panel-body ${flush ? 'flush' : ''}`}>{children}</div></section>;
}
export const PageHead = ({ title, sub, children }: { title: string; sub?: ReactNode; children?: ReactNode }) => <div className="page-head"><div><h1>{title}</h1>{sub && <div className="sub">{sub}</div>}</div><span className="grow" />{children}</div>;
export const Empty = ({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) => <div className="empty"><div className="t">{title}</div>{children && <div className="d">{children}</div>}{action}</div>;
export const Field = ({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) => <div className="field"><label>{label}</label>{children}{hint && <div className="hint">{hint}</div>}</div>;
export const Stat = ({ n, l, sub }: { n: ReactNode; l: string; sub?: ReactNode }) => <div className="panel stat"><div className="l">{l}</div><div className="n">{n}</div>{sub && <div className="hint">{sub}</div>}</div>;
export const Badge = ({ tone, children }: { tone?: 'ok' | 'warn' | 'danger'; children: ReactNode }) => <span className={`badge ${tone ?? ''}`}>{children}</span>;
export const Callout = ({ tone, children }: { tone?: 'warn' | 'danger'; children: ReactNode }) => <div className={`callout ${tone ?? ''}`}>{children}</div>;
export const Switch = ({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode; disabled?: boolean }) => <label className="switch"><input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />{label}</label>;
export const Check = ({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode }) => <label className="check"><input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />{label}</label>;

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { id: T; label: string }[]; value: T; onChange: (t: T) => void }) {
  return <div className="tabs" role="tablist">{tabs.map((t) => <button key={t.id} role="tab" className="tab" aria-selected={t.id === value} onClick={() => onChange(t.id)}>{t.label}</button>)}</div>;
}

/* ---------------- dialog ---------------- */
export function Dialog({ title, onClose, children, foot, wide = false, top = false, dismissable = true }: { title: string; onClose: () => void; children: ReactNode; foot?: ReactNode; wide?: boolean; top?: boolean; dismissable?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>('input,textarea,select,button.primary,button')?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && dismissable) { e.stopPropagation(); onClose(); }
      if (e.key === 'Tab' && ref.current) {
        const f = [...ref.current.querySelectorAll<HTMLElement>('button,input,select,textarea,a[href],[tabindex]:not([tabindex="-1"])')].filter((x) => !x.hasAttribute('disabled'));
        if (!f.length) return; const first = f[0]!, last = f[f.length - 1]!;
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); } else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener('keydown', key, true);
    return () => { document.removeEventListener('keydown', key, true); prev?.focus?.(); };
  }, [onClose, dismissable]);
  return createPortal(
    <div className={`overlay ${top ? 'top' : ''}`} onMouseDown={(e) => { if (e.target === e.currentTarget && dismissable) onClose(); }}>
      <div className={`dialog ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <div className="dialog-title"><span className="grow">{title}</span>{dismissable && <button aria-label="Close" onClick={onClose}><Icon name="x" /></button>}</div>
        <div className="dialog-body">{children}</div>{foot && <div className="dialog-foot">{foot}</div>}
      </div>
    </div>, document.body);
}
export function Confirm({ title, children, confirmLabel = 'Confirm', danger = false, onConfirm, onClose }: { title: string; children: ReactNode; confirmLabel?: string; danger?: boolean; onConfirm: () => void; onClose: () => void }) {
  return <Dialog title={title} onClose={onClose} foot={<><button className="btn" onClick={onClose}>Cancel</button><button className={`btn ${danger ? 'danger' : 'primary'}`} onClick={() => { onConfirm(); onClose(); }}>{confirmLabel}</button></>}>{children}</Dialog>;
}

/* ---------------- menu ---------------- */
export function Menu({ trigger, children, align = 'left' }: { trigger: (p: { onClick: () => void; 'aria-expanded': boolean }) => ReactNode; children: (close: () => void) => ReactNode; align?: 'left' | 'right' }) {
  const [open, setOpen] = useState(false); const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { if (!open) return; const d = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); }; const k = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false); document.addEventListener('mousedown', d); document.addEventListener('keydown', k); return () => { document.removeEventListener('mousedown', d); document.removeEventListener('keydown', k); }; }, [open]);
  return <div ref={ref} style={{ position: 'relative' }}>{trigger({ onClick: () => setOpen((o) => !o), 'aria-expanded': open })}{open && <div className="menu" style={{ top: '100%', [align]: 0, marginTop: 2 }}>{children(() => setOpen(false))}</div>}</div>;
}

/* ---------------- toast ---------------- */
interface ToastItem { id: number; text: string; tone?: 'ok' | 'err' }
const ToastCtx = createContext<(t: string, tone?: 'ok' | 'err') => void>(() => {});
export const useToast = () => useContext(ToastCtx);
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]); const n = useRef(0);
  const push = useCallback((text: string, tone?: 'ok' | 'err') => { const id = ++n.current; setItems((i) => [...i, { id, text, tone }]); setTimeout(() => setItems((i) => i.filter((x) => x.id !== id)), tone === 'err' ? 7000 : 3800); }, []);
  return <ToastCtx.Provider value={push}>{children}<div className="toast-wrap" role="status" aria-live="polite">{items.map((t) => <div key={t.id} className="toast" style={t.tone === 'err' ? { borderLeftColor: 'var(--danger)' } : undefined}>{t.text}</div>)}</div></ToastCtx.Provider>;
}

/* ---------------- hooks ---------------- */
export function useMedia(q: string) { const [m, setM] = useState(() => matchMedia(q).matches); useEffect(() => { const l = matchMedia(q); const f = () => setM(l.matches); l.addEventListener('change', f); return () => l.removeEventListener('change', f); }, [q]); return m; }
export function download(name: string, data: unknown, type = 'application/json') {
  const blob = new Blob([typeof data === 'string' ? data : JSON.stringify(data, null, 2)], { type });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
export const useMemoList = useMemo;
