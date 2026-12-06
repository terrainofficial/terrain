import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '../ui';
import { Logo } from '../app/Logo';
import { NAV_GROUPS } from './nav';

const Item = ({ to, children, ...p }: { to: string; children: React.ReactNode } & React.AnchorHTMLAttributes<HTMLAnchorElement>) =>
  to.startsWith('http') ? <a href={to} target="_blank" rel="noreferrer" {...p}>{children}</a> : <Link to={to} {...p}>{children}</Link>;

export function Header() {
  const [open, setOpen] = useState<string | null>(null);
  const [mobile, setMobile] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const ref = useRef<HTMLElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => {
    const on = () => setScrolled(scrollY > 8);
    const click = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(null); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(null); setMobile(false); } };
    on(); addEventListener('scroll', on, { passive: true }); addEventListener('mousedown', click); addEventListener('keydown', key);
    return () => { removeEventListener('scroll', on); removeEventListener('mousedown', click); removeEventListener('keydown', key); };
  }, []);
  useEffect(() => { document.body.style.overflow = mobile ? 'hidden' : ''; return () => { document.body.style.overflow = ''; }; }, [mobile]);
  const hover = (l: string | null) => { clearTimeout(timer.current); timer.current = setTimeout(() => setOpen(l), l ? 40 : 160); };

  return (
    <header className={`hdr ${scrolled ? 'scrolled' : ''}`} ref={ref}>
      <div className="wrapx hdr-in">
        <Link to="/" aria-label="Terrain home" onClick={() => setMobile(false)}><Logo size={20} /></Link>
        <nav aria-label="Primary" onMouseLeave={() => hover(null)}>
          {NAV_GROUPS.map((g) => (
            <div className="nav-item" key={g.label} onMouseEnter={() => hover(g.label)}>
              <button className="nav-btn" aria-expanded={open === g.label} aria-haspopup="true" onClick={() => setOpen(open === g.label ? null : g.label)}>{g.label}<i className="caret" /></button>
              {open === g.label && (
                <div className="drop" role="menu">
                  {g.items.map((i) => <Item key={i.to} to={i.to} role="menuitem" onClick={() => setOpen(null)}><b>{i.title}</b><span>{i.desc}</span></Item>)}
                </div>
              )}
            </div>
          ))}
          <div className="nav-item"><Link className="nav-btn" to="/docs">Docs</Link></div>
        </nav>
        <div className="hdr-cta">
          <Link to="/signin" className="hide-m"><Button variant="ghost">Sign in</Button></Link>
          <Link to="/app"><Button variant="primary">Open app</Button></Link>
          <Button className="burger" variant="ghost" icon aria-label={mobile ? 'Close menu' : 'Open menu'} aria-expanded={mobile} onClick={() => setMobile((m) => !m)}>{mobile ? '✕' : '☰'}</Button>
        </div>
      </div>
      {mobile && (
        <div className="mnav">
          {NAV_GROUPS.map((g) => <details key={g.label}><summary>{g.label}</summary>{g.items.map((i) => <Item key={i.to} to={i.to} onClick={() => setMobile(false)}>{i.title}</Item>)}</details>)}
          <Link to="/docs" onClick={() => setMobile(false)}>Docs</Link>
          <Link to="/signin" onClick={() => setMobile(false)}>Sign in</Link>
        </div>
      )}
    </header>
  );
}
