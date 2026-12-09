import { layout, type Commit } from '../agent/gitgraph';

import { Badge, timeAgo } from '../ui';

const LANE = 16, ROW = 34;
const COLORS = ['var(--accent)', 'var(--ok)', 'var(--warn)', 'var(--danger)', 'var(--info)', 'var(--hl-keyword)', 'var(--hl-string)'];
const color = (lane: number) => COLORS[lane % COLORS.length]!;
const x = (col: number) => col * LANE + LANE / 2;

export function CommitGraph({ commits, href }: { commits: Commit[]; href?: (oid: string) => string }) {
  const { rows, width } = layout(commits);
  const shown = Math.min(width, 12);
  return (
    <div className="graph" role="list" aria-label="Commit graph">
      {rows.map(({ commit: c, col, lines }) => (
        <div className="graph-row" role="listitem" key={c.oid} title={`${c.oid}\n${c.author} · ${new Date(c.date).toLocaleString()}`}>
          <svg width={shown * LANE} height={ROW} aria-hidden="true">
            {lines.map((l, i) => {
              const [y1, y2] = l.half === 'top' ? [0, ROW / 2] : [ROW / 2, ROW];
              return <path key={i} d={`M${x(l.from)} ${y1} C${x(l.from)} ${(y1 + y2) / 2} ${x(l.to)} ${(y1 + y2) / 2} ${x(l.to)} ${y2}`} fill="none" stroke={color(l.lane)} strokeWidth="2" />;
            })}
            <circle cx={x(col)} cy={ROW / 2} r={c.parents.length > 1 ? 5 : 4} fill={c.parents.length > 1 ? 'var(--surface)' : color(col)} stroke={color(col)} strokeWidth="2" />
          </svg>
          {href ? <a className="link mono" href={href(c.oid)} target="_blank" rel="noopener noreferrer">{c.oid.slice(0, 7)}</a> : <span className="mono mute">{c.oid.slice(0, 7)}</span>}
          <span className="trunc grow">{c.refs.map((r) => <Badge key={r} tone="info">{r}</Badge>)} {c.message}</span>
          <span className="mute hide-sm trunc" style={{ maxWidth: 140 }}>{c.author}</span>
          <span className="mute hide-sm">{timeAgo(c.date)}</span>
        </div>
      ))}
    </div>
  );
}
