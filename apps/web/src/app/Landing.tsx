import { Link } from 'react-router-dom';
import { Button } from '../ui';
import { Logo } from './Logo';

/** Temporary landing: the scroll story replaces this. */
export function Landing() {
  return (
    <div style={{ position: 'relative', zIndex: 1, minHeight: '100dvh', display: 'grid', placeItems: 'center', textAlign: 'center', padding: 24 }}>
      <div className="col" style={{ alignItems: 'center', gap: 20 }}>
        <Logo size={44} />
        <h1 style={{ fontSize: 'clamp(32px, 6vw, 64px)' }}>Control your agents.<br />Own your workflow.</h1>
        <Link to="/app"><Button variant="primary" className="lg">Open Terrain</Button></Link>
      </div>
    </div>
  );
}
