import { useEffect, useRef, useState } from 'react';
import { SiteLink as Link } from './SiteLink';
import { Logo } from './Logo';
import { NAV_GROUPS } from './nav';

export function Header() {
  const [open, setOpen] = useState<string | null>(null);
  const [mobile, setMobile] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const ref = useRef<HTMLElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => {
    const on = () => setScrolled(scrollY > 12);
    const click = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(null); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(null); setMobile(false); } };
    on(); addEventListener('scroll', on, { passive: true }); addEventListener('mousedown', click); addEventListener('keydown', key);
    return () => { removeEventListener('scroll', on); removeEventListener('mousedown', click); removeEventListener('keydown', key); };
  }, []);
  useEffect(() => { document.body.style.overflow = mobile ? 'hidden' : ''; return () => { document.body.style.overflow = ''; }; }, [mobile]);
  const hover = (l: string | null) => { clearTimeout(timer.current); timer.current = setTimeout(() => setOpen(l), l ? 40 : 140); };

  return (
    <header className={`hdr ${scrolled || mobile ? 'scrolled' : ''}`} ref={ref}>
      <a className="skip" href="#main">Skip to content</a>
      <div className="hdr-in">
        <Link to="/" aria-label="Terrain home" onClick={() => setMobile(false)} className="hdr-logo"><Logo size={20} /></Link>
        <nav aria-label="Primary" onMouseLeave={() => hover(null)}>
          {NAV_GROUPS.map((g) => (
            <div className="nav-item" key={g.label} onMouseEnter={() => hover(g.label)}>
              <button className="nav-btn" aria-expanded={open === g.label} aria-haspopup="true" onClick={() => setOpen(open === g.label ? null : g.label)}>{g.label}<i className="caret" /></button>
              {open === g.label && (
                <div className="drop" role="menu">
                  {g.items.map((i) => <Link key={i.to} to={i.to} role="menuitem" onClick={() => setOpen(null)}><b>{i.title}</b><span>{i.desc}</span></Link>)}
                </div>
              )}
            </div>
          ))}
          <div className="nav-item"><Link className="nav-btn" to="/docs/security">Security</Link></div>
        </nav>
        <div className="hdr-cta">
          <Link to="/signin" className="hdr-login">Log in</Link>
          <Link to="/app" className="pill-btn dark">Open app</Link>
          <button className="burger" aria-label={mobile ? 'Close menu' : 'Open menu'} aria-expanded={mobile} onClick={() => setMobile((m) => !m)}><i /><i /></button>
        </div>
      </div>
      {mobile && (
        <div className="mnav">
          {NAV_GROUPS.map((g) => <details key={g.label}><summary>{g.label}</summary>{g.items.map((i) => <Link key={i.to} to={i.to} onClick={() => setMobile(false)}>{i.title}</Link>)}</details>)}
          <Link to="/docs/security" onClick={() => setMobile(false)}>Security</Link>
          <Link to="/signin" onClick={() => setMobile(false)}>Log in</Link>
        </div>
      )}
    </header>
  );
}
