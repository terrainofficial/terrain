import { Empty } from '../../ui';
export function NotBuilt({ name }: { name: string }) {
  return <div className="page"><div className="page-h"><h1>{name}</h1></div><Empty title="Under construction">This page is not implemented yet.</Empty></div>;
}
