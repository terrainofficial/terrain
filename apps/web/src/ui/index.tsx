import {
  createContext, useCallback, useContext, useEffect, useLayoutEffect, useId, useMemo, useRef, useState,
  type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes,
} from 'react';
import { createPortal } from 'react-dom';

const cx = (...a: (string | false | undefined | null)[]) => a.filter(Boolean).join(' ');

// ---------------------------------------------------------------- buttons
type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'danger' | 'ghost'; size?: 'sm' | 'lg'; icon?: boolean };
export function Button({ variant, size, icon, className, type = 'button', ...p }: BtnProps) {
  return <button type={type} className={cx('btn', variant, size, icon && 'icon', className)} {...p} />;
}

// ---------------------------------------------------------------- surfaces
export function Panel({ title, actions, glass, children, className, flush }: { title?: ReactNode; actions?: ReactNode; glass?: boolean; children?: ReactNode; className?: string; flush?: boolean }) {
  return (
    <section className={cx('panel', glass && 'glass', className)}>
      {title !== undefined && (
        <header className="panel-h"><span className="grow">{title}</span>{actions}</header>
      )}
      {flush ? children : <div className="panel-b">{children}</div>}
    </section>
  );
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty" role="status">
      <h3>{title}</h3>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}

export function Badge({ tone, children }: { tone?: 'ok' | 'warn' | 'bad' | 'info'; children: ReactNode }) {
  return <span className={cx('badge', tone)}>{children}</span>;
}
export function StatusDot({ status, label }: { status: string; label?: boolean }) {
  return (
    <span className="row" style={{ gap: 6 }}>
      <i className={cx('dot', status)} aria-hidden />
      {label ? <span>{status}</span> : <span className="sr-only">{status}</span>}
    </span>
  );
}
export function Dots({ label = 'Working' }: { label?: string }) {
  return <span className="dots" role="status" aria-label={label}><i /><i /><i /></span>;
}
export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="kbd">{children}</kbd>;
}

// ---------------------------------------------------------------- forms
export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children(id)}
      {hint && <span className="hint">{hint}</span>}
    </div>
  );
}
export const Input = ({ className, ...p }: InputHTMLAttributes<HTMLInputElement>) => <input className={cx('input', className)} {...p} />;
export const Textarea = ({ className, ...p }: TextareaHTMLAttributes<HTMLTextAreaElement>) => <textarea className={cx('textarea', className)} {...p} />;
export const Select = ({ className, ...p }: SelectHTMLAttributes<HTMLSelectElement>) => <select className={cx('select', className)} {...p} />;

export function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} className="switch" onClick={() => onChange(!checked)} />;
}
export function SwitchRow({ title, desc, checked, onChange, disabled }: { title: string; desc?: ReactNode; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <div className="row" style={{ alignItems: 'flex-start' }}>
      <div className="grow"><div>{title}</div>{desc && <div className="dim" style={{ fontSize: 12.5 }}>{desc}</div>}</div>
      <Switch checked={checked} onChange={onChange} label={title} disabled={disabled} />
    </div>
  );
}

export function Tabs<T extends string>({ value, onChange, items }: { value: T; onChange: (v: T) => void; items: { id: T; label: ReactNode }[] }) {
  const onKey = (e: React.KeyboardEvent) => {
    const i = items.findIndex((x) => x.id === value);
    if (e.key === 'ArrowRight') onChange(items[(i + 1) % items.length]!.id);
    if (e.key === 'ArrowLeft') onChange(items[(i - 1 + items.length) % items.length]!.id);
  };
  return (
    <div className="tabs" role="tablist" onKeyDown={onKey}>
      {items.map((t) => (
        <button key={t.id} role="tab" aria-selected={t.id === value} tabIndex={t.id === value ? 0 : -1} className="tab" onClick={() => onChange(t.id)}>{t.label}</button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- dialogs
const FOCUSABLE = 'a[href],button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),[tabindex]:not([tabindex="-1"])';
export function Dialog({ title, onClose, children, footer, wide, dismissable = true }: { title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean; dismissable?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const el = ref.current!;
    (el.querySelector<HTMLElement>('[data-autofocus]') ?? el.querySelector<HTMLElement>(FOCUSABLE))?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && dismissable) { e.stopPropagation(); onClose(); }
      if (e.key !== 'Tab') return;
      const f = [...el.querySelectorAll<HTMLElement>(FOCUSABLE)];
      if (!f.length) return;
      const first = f[0]!, last = f[f.length - 1]!;
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey, true);
    return () => { document.removeEventListener('keydown', onKey, true); prev?.focus?.(); };
  }, [onClose, dismissable]);
  return createPortal(
    <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget && dismissable) onClose(); }}>
      <div ref={ref} className={cx('panel glass dialog', wide && 'wide')} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <div className="dialog-h"><span id={titleId} className="grow">{title}</span>{dismissable && <Button variant="ghost" size="sm" icon aria-label="Close" onClick={onClose}>✕</Button>}</div>
        <div className="dialog-b">{children}</div>
        {footer && <div className="dialog-f">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

/** Imperative confirm dialog for destructive actions. */
export function ConfirmDialog({ title, body, confirmLabel = 'Confirm', danger, typeToConfirm, onConfirm, onClose }: { title: string; body: ReactNode; confirmLabel?: string; danger?: boolean; typeToConfirm?: string; onConfirm: () => void | Promise<void>; onClose: () => void }) {
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const ok = !typeToConfirm || typed === typeToConfirm;
  return (
    <Dialog title={title} onClose={onClose} footer={<>
      <Button onClick={onClose}>Cancel</Button>
      <Button variant={danger ? 'danger' : 'primary'} disabled={!ok || busy} onClick={async () => { setBusy(true); try { await onConfirm(); onClose(); } finally { setBusy(false); } }}>{confirmLabel}</Button>
    </>}>
      <div className="dim">{body}</div>
      {typeToConfirm && <Field label={`Type ${typeToConfirm} to confirm`}>{(id) => <Input id={id} data-autofocus value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />}</Field>}
    </Dialog>
  );
}

// ---------------------------------------------------------------- toasts
interface ToastItem { id: number; text: ReactNode; tone?: 'ok' | 'bad' }
const ToastCtx = createContext<(text: ReactNode, tone?: 'ok' | 'bad') => void>(() => {});
export const useToast = () => useContext(ToastCtx);
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const n = useRef(0);
  const push = useCallback((text: ReactNode, tone?: 'ok' | 'bad') => {
    const id = ++n.current;
    setItems((s) => [...s.slice(-3), { id, text, tone }]);
    setTimeout(() => setItems((s) => s.filter((x) => x.id !== id)), tone === 'bad' ? 7000 : 3800);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" role="region" aria-label="Notifications" aria-live="polite">
        {items.map((t) => <div key={t.id} className={cx('panel glass toast', t.tone)}>{t.text}</div>)}
      </div>
    </ToastCtx.Provider>
  );
}

// ---------------------------------------------------------------- menu
export function Menu({ trigger, children, align = 'left' }: { trigger: (p: { onClick: () => void; 'aria-haspopup': 'menu'; 'aria-expanded': boolean }) => ReactNode; children: (close: () => void) => ReactNode; align?: 'left' | 'right' }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown); document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);
  const close = useMemo(() => () => setOpen(false), []);
  // Open upwards when there isn't room below (e.g. the account menu at the bottom of the sidebar).
  const [up, setUp] = useState(false);
  const pop = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!open) { setUp(false); return; }
    const m = pop.current, a = ref.current;
    if (m && a) setUp(a.getBoundingClientRect().bottom + 4 + m.offsetHeight > window.innerHeight && a.getBoundingClientRect().top > m.offsetHeight);
  }, [open]);
  return (
    <div ref={ref} style={{ position: 'relative', display: 'inline-block' }}>
      {trigger({ onClick: () => setOpen((o) => !o), 'aria-haspopup': 'menu', 'aria-expanded': open })}
      {open && <div ref={pop} role="menu" className="panel glass menu" style={{ [up ? 'bottom' : 'top']: 'calc(100% + 4px)', [align]: 0 }}>{children(close)}</div>}
    </div>
  );
}

export function timeAgo(ts: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - ts) / 1000));
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}
