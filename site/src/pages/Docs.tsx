import { Link, Navigate, useParams } from 'react-router-dom';
import { useEffect } from 'react';
import { Markdown } from '@web/lib/markdown';
import { Header } from '../components/Header';
import { Footer } from '../components/Footer';
import { DOCS, docBySlug } from '../content/docs';
import { LEGAL, legalBySlug } from '../content/legal';
import licenses from '../content/licenses.json';

function Shell({ title, nav, children }: { title: string; nav: { to: string; label: string; active: boolean }[]; children: React.ReactNode }) {
  useEffect(() => { document.title = `${title} · Terrain`; }, [title]);
  return (
    <div className="site">
      <Header />
      <main className="wrapx doc-wrap">
        <aside className="doc-nav" aria-label="Section"><ul>{nav.map((n) => <li key={n.to}><Link to={n.to} aria-current={n.active ? 'page' : undefined}>{n.label}</Link></li>)}</ul></aside>
        <article className="doc-body"><h1>{title}</h1>{children}</article>
      </main>
      <div className="wrapx"><Footer /></div>
    </div>
  );
}

export function DocsPage() {
  const { slug } = useParams();
  if (!slug) return <Navigate to="/docs/getting-started" replace />;
  const d = docBySlug(slug);
  if (!d) return <Navigate to="/docs/getting-started" replace />;
  return (
    <Shell title={d.title} nav={DOCS.map((x) => ({ to: `/docs/${x.slug}`, label: x.title, active: x.slug === slug }))}>
      <p className="doc-sum">{d.summary}</p>
      <Markdown text={d.body.trim()} />
    </Shell>
  );
}

export function LegalPage() {
  const { slug } = useParams();
  const nav = [...LEGAL.map((x) => ({ to: `/legal/${x.slug}`, label: x.title, active: x.slug === slug })), { to: '/legal/licenses', label: 'Open-source licenses', active: slug === 'licenses' }];
  if (slug === 'licenses') {
    return (
      <Shell title="Open-source licenses" nav={nav}>
        <p className="doc-sum">Terrain is Apache-2.0. These are the direct dependencies it ships with.</p>
        <table className="table"><thead><tr><th>Package</th><th>Version</th><th>License</th></tr></thead><tbody>{licenses.map((l) => <tr key={l.name}><td className="mono">{l.name}</td><td className="mono">{l.version}</td><td>{l.license}</td></tr>)}</tbody></table>
      </Shell>
    );
  }
  const p = slug ? legalBySlug(slug) : undefined;
  if (!p) return <Navigate to="/legal/privacy" replace />;
  return <Shell title={p.title} nav={nav}><Markdown text={p.body.trim()} /></Shell>;
}
