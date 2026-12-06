import { Link } from 'react-router-dom';
import { APP_URL } from '../env';

type P = { to: string } & React.AnchorHTMLAttributes<HTMLAnchorElement>;
/** Routes inside the site use the router; `/app`, `/signin` and external URLs are real links. */
export function SiteLink({ to, children, ...p }: P) {
  if (to.startsWith('http')) return <a href={to} target="_blank" rel="noreferrer" {...p}>{children}</a>;
  if (to.startsWith('/app') || to.startsWith('/signin')) return <a href={APP_URL + to} {...p}>{children}</a>;
  return <Link to={to} {...p}>{children}</Link>;
}
