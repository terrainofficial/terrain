import { Link } from 'react-router-dom';
import { Logo } from '../app/Logo';

const COLS = [
  { h: 'Product', l: [['Agents', '/app/agents'], ['MCP', '/app/mcp'], ['Workspaces', '/app/workspaces'], ['Approvals', '/app/approvals'], ['Personal Context', '/app/context']] },
  { h: 'Developers', l: [['Documentation', '/docs'], ['API', '/docs/api'], ['Sync & offline', '/docs/sync'], ['GitHub', 'https://github.com/terrainofficial/terrain']] },
  { h: 'Trust', l: [['Security', '/docs/security'], ['Privacy', '/legal/privacy'], ['Cookies', '/legal/cookies'], ['Licenses', '/legal/licenses']] },
  { h: 'Legal', l: [['Terms', '/legal/terms'], ['OAuth disclosures', '/legal/oauth']] },
] as const;

export function Footer() {
  return (
    <footer className="ftr">
      <div className="wrapx">
        <div className="ftr-grid">
          <div className="col"><Logo size={22} /><p className="dim" style={{ maxWidth: '30ch' }}>Control your agents. Own your workflow.</p></div>
          {COLS.map((c) => (
            <div key={c.h}><h4>{c.h}</h4><ul>{c.l.map(([t, to]) => <li key={t}>{to.startsWith('http') ? <a href={to} target="_blank" rel="noreferrer">{t}</a> : <Link to={to}>{t}</Link>}</li>)}</ul></div>
          ))}
        </div>
        <div className="ftr-bot"><span>© {new Date().getFullYear()} Terrain</span><span>Open source · local-first</span></div>
      </div>
    </footer>
  );
}
