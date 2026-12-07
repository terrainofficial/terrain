import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useEffect } from 'react';
import { useSession } from '../../session';
import { Button, Panel } from '../../ui';
import { Logo } from '../Logo';
import { SITE_URL } from '../../lib/links';

const ERRORS: Record<string, string> = {
  access_denied: 'Sign-in was cancelled.', state_mismatch: 'That sign-in link expired. Please try again.',
  not_configured: 'This sign-in method is not configured on this server.', identity_linked_elsewhere: 'That account is already linked to a different Terrain user.',
};

export function SignIn() {
  const { user, providers, status } = useSession();
  const [p] = useSearchParams(); const nav = useNavigate();
  const add = p.get('add') === '1'; const err = p.get('error');
  useEffect(() => { if (user && !add && status === 'ready') nav('/app', { replace: true }); }, [user, add, status, nav]);
  const mode = add ? 'add' : 'login';
  const rawRet = p.get('return'); const ret = rawRet && rawRet.startsWith('/') && !rawRet.startsWith('//') ? rawRet : '/app';
  const href = (prov: string) => `/auth/${prov}/start?mode=${mode}&return=${encodeURIComponent(ret)}`;
  return (
    <div style={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', padding: 16 }}>
      <Panel glass className="" title={<span className="row"><Logo size={16} /> {add ? 'Add an account' : 'Sign in to Terrain'}</span>}>
        <div className="col" style={{ width: 'min(380px, 80vw)' }}>
          <p className="dim">Signing in turns on sync across devices. Terrain works without an account; your data then stays on this device.</p>
          {err && <div className="badge bad" role="alert" style={{ height: 'auto', padding: '6px 8px', textTransform: 'none' }}>{ERRORS[err] ?? 'Sign-in failed. Please try again.'}</div>}
          <a href={href('google')} style={{ pointerEvents: providers.google ? undefined : 'none' }}><Button className="lg" disabled={!providers.google} style={{ width: '100%' }}>Continue with Google</Button></a>
          <a href={href('github')} style={{ pointerEvents: providers.github ? undefined : 'none' }}><Button className="lg" disabled={!providers.github} style={{ width: '100%' }}>Continue with GitHub</Button></a>
          {!providers.google && !providers.github && <p className="mute" style={{ fontSize: 12 }}>No OAuth provider is configured on this server. See docs/OAUTH_SETUP.md.</p>}
          <p className="mute" style={{ fontSize: 12 }}>We request the minimum scopes. GitHub repository access is asked for separately, only if you choose it. <a className="link" href={`${SITE_URL}/legal/privacy`}>Privacy</a></p>
          <Link to="/app"><Button variant="ghost" style={{ width: '100%' }}>Continue without an account</Button></Link>
        </div>
      </Panel>
    </div>
  );
}
