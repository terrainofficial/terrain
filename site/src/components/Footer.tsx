import { SiteLink as Link } from './SiteLink';
import { Logo } from './Logo';

const COLS = [
  { h: 'Product', l: [['Open the app', '/app'], ['Log in', '/signin'], ['Agents', '/app/agents'], ['MCP', '/app/mcp'], ['Workspaces', '/app/workspaces'], ['Approvals', '/app/approvals'], ['Personal context', '/app/context']] },
  { h: 'Developers', l: [['Documentation', '/docs/getting-started'], ['API', '/docs/api'], ['Sync and offline', '/docs/sync'], ['Self-hosting', '/docs/self-hosting'], ['GitHub', 'https://github.com/terrainofficial/terrain']] },
  { h: 'Trust', l: [['Security', '/docs/security'], ['Privacy', '/legal/privacy'], ['Cookies', '/legal/cookies'], ['OAuth disclosures', '/legal/oauth']] },
  { h: 'Legal', l: [['Terms', '/legal/terms'], ['Open-source licenses', '/legal/licenses']] },
] as const;

export function Footer() {
  return (
    <footer className="ftr">
      <div className="ftr-in">
        <div className="ftr-grid">
          <div className="ftr-brand"><Logo size={20} /></div>
          {COLS.map((c) => (
            <div key={c.h}><h4>{c.h}</h4><ul>{c.l.map(([t, to]) => <li key={t}><Link to={to}>{t}</Link></li>)}</ul></div>
          ))}
        </div>
        <div className="ftr-bot"><span>© {new Date().getFullYear()} Terrain</span><span className="grow" /><Link to="https://github.com/terrainofficial/terrain" aria-label="Terrain on GitHub"><svg width="18" height="18" viewBox="0 0 16 16" fill="currentColor" aria-hidden><path d="M8 0a8 8 0 0 0-2.53 15.59c.4.07.55-.17.55-.38v-1.34c-2.23.48-2.7-1.07-2.7-1.07-.36-.92-.89-1.17-.89-1.17-.73-.5.05-.49.05-.49.8.06 1.23.83 1.23.83.72 1.22 1.88.87 2.34.66.07-.52.28-.87.5-1.07-1.78-.2-3.65-.89-3.65-3.96 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.6 7.6 0 0 1 4 0c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.28.82 2.15 0 3.08-1.88 3.76-3.66 3.96.29.25.54.73.54 1.48v2.2c0 .21.15.46.55.38A8 8 0 0 0 8 0z" /></svg></Link></div>
      </div>
    </footer>
  );
}
