import { Link, NavLink } from 'react-router-dom';
import { LogoMark } from '../ui';

export function SiteNav() {
  return <header className="site-nav"><div className="bar">
    <Link to="/" className="brand" aria-label="Terrain home"><LogoMark /><span>Terrain</span></Link>
    <nav aria-label="Primary"><NavLink to="/docs">Documentation</NavLink><NavLink to="/docs/mcp">MCP</NavLink><NavLink to="/docs/github">GitHub</NavLink><NavLink to="/legal/security">Security</NavLink><a href="https://github.com/terrainofficial/terrain" target="_blank" rel="noreferrer">Open source</a></nav>
    <span style={{ flex: 1 }} /><Link className="btn primary" to="/app">Open Terrain</Link>
  </div></header>;
}

export function Footer() {
  const col = (title: string, links: [string, string][]) => <div><h4 className="label" style={{ marginBottom: 10 }}>{title}</h4><ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 6, fontSize: 13 }}>{links.map(([l, h]) => <li key={l}>{h.startsWith('http') ? <a href={h} target="_blank" rel="noreferrer">{l}</a> : <Link to={h}>{l}</Link>}</li>)}</ul></div>;
  return <footer className="footer"><div className="cols">
    <div><div className="brand" style={{ marginBottom: 10 }}><LogoMark /><span>Terrain</span></div><p className="muted" style={{ maxWidth: 34 + 'ch', fontSize: 13 }}>A control environment for MCP and coding agents. Local-first. Open source.</p></div>
    {col('Product', [['Agents', '/docs/agents'], ['MCP', '/docs/mcp'], ['GitHub', '/docs/github'], ['Open the app', '/app']])}
    {col('Resources', [['Documentation', '/docs'], ['Open Source', 'https://github.com/terrainofficial/terrain'], ['Security', '/legal/security'], ['Licenses', '/legal/licenses']])}
    {col('Legal', [['Privacy', '/legal/privacy'], ['Terms', '/legal/terms'], ['Cookies', '/legal/cookies'], ['OAuth & GitHub', '/legal/oauth']])}
    {col('Connect', [['Contact', 'https://github.com/terrainofficial/terrain/issues'], ['GitHub organisation', 'https://github.com/terrainofficial']])}
  </div><div style={{ borderTop: '1px solid var(--line)', padding: '10px 0', textAlign: 'center', font: '500 10.5px var(--mono)', color: 'var(--ink-3)' }}>Terrain v0.1.0 · Apache-2.0 · The sky behind this page is computed for your local time.</div></footer>;
}
