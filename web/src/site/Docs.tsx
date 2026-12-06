import { useMemo } from 'react';
import { Link, Navigate, useParams, useLocation } from 'react-router-dom';
import { marked } from 'marked';
import { Footer, SiteNav } from './Chrome';
import { DOCS, type DocPage } from '../docs/content';
import { LEGAL, LEGAL_NOTICE } from '../docs/legal';

marked.setOptions({ gfm: true });
function Prose({ page, notice }: { page: DocPage; notice?: string }) {
  const html = useMemo(() => marked.parse(page.body, { async: false }) as string, [page]);
  return <article className="prose">{notice && <div className="draft-banner" role="note"><b>{notice}</b></div>}<div dangerouslySetInnerHTML={{ __html: html }} /></article>;
}
function Layout({ pages, base, current, notice }: { pages: DocPage[]; base: string; current: DocPage; notice?: string }) {
  const groups = [...new Set(pages.map((p) => p.group))];
  return <><SiteNav /><main className="docs" id="main"><aside><nav aria-label="Documentation">{groups.map((g) => <div key={g}><div className="label" style={{ padding: '12px 14px 4px' }}>{g}</div>{pages.filter((p) => p.group === g).map((p) => <Link key={p.slug} to={`${base}/${p.slug}`} aria-current={p.slug === current.slug ? 'page' : undefined} style={{ display: 'block', padding: '6px 14px', fontSize: 13, color: p.slug === current.slug ? 'var(--ink)' : 'var(--ink-2)', borderLeft: `2px solid ${p.slug === current.slug ? 'var(--grass)' : 'transparent'}` }}>{p.title}</Link>)}</div>)}</nav></aside><Prose page={current} notice={notice} /></main><Footer /></>;
}
export function Docs() {
  const { slug } = useParams(); const p = DOCS.find((d) => d.slug === slug);
  if (!slug) return <Navigate to="/docs/getting-started" replace />;
  return <Layout pages={DOCS} base="/docs" current={p ?? { slug: '', title: 'Not found', group: '', body: '# Page not found\n\nTry the sidebar.' }} />;
}
export function Legal() {
  const { page } = useParams(); const loc = useLocation(); const p = LEGAL.find((d) => d.slug === page);
  if (!page) return <Navigate to="/legal/terms" replace state={loc.state} />;
  return <Layout pages={LEGAL} base="/legal" current={p ?? { slug: '', title: 'Not found', group: '', body: '# Page not found' }} notice={LEGAL_NOTICE} />;
}
