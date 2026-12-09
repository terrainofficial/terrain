/** Lays a commit history out in lanes, like `git log --graph`. */
export interface Commit { oid: string; parents: string[]; message: string; author: string; date: number; refs: string[] }
export interface Row { commit: Commit; col: number; lines: { from: number; to: number; half: 'top' | 'bottom'; lane: number }[] }

/** Newest first, but never a parent above one of its children (clocks can be wrong). */
export function order(commits: Commit[]): Commit[] {
  const byId = new Map(commits.map((c) => [c.oid, c]));
  const children = new Map<string, number>();
  for (const c of byId.values()) for (const p of c.parents) if (byId.has(p)) children.set(p, (children.get(p) ?? 0) + 1);
  const ready = [...byId.values()].filter((c) => !children.get(c.oid));
  const out: Commit[] = [];
  while (ready.length) {
    ready.sort((a, b) => a.date - b.date);
    const c = ready.pop()!;
    out.push(c);
    for (const p of c.parents) {
      const n = children.get(p);
      if (n === undefined) continue;
      children.set(p, n - 1);
      if (n === 1) ready.push(byId.get(p)!);
    }
  }
  return out;
}

export function layout(commits: Commit[]): { rows: Row[]; width: number } {
  const lanes: (string | null)[] = [];
  const free = () => { const i = lanes.indexOf(null); return i < 0 ? lanes.length : i; };
  let width = 1;
  const rows = order(commits).map((commit) => {
    let col = lanes.indexOf(commit.oid);
    if (col < 0) col = free();
    const lines: Row['lines'] = [];
    lanes.forEach((want, i) => {
      if (want === null) return;
      if (want === commit.oid) { lines.push({ from: i, to: col, half: 'top', lane: i }); lanes[i] = null; }
      else lines.push({ from: i, to: i, half: 'top', lane: i }, { from: i, to: i, half: 'bottom', lane: i });
    });
    lanes[col] = null;
    commit.parents.forEach((p, n) => {
      // The first parent carries straight on; two lanes waiting for one commit join when they reach it.
      let to = n === 0 ? -1 : lanes.indexOf(p);
      if (to < 0) { to = n === 0 ? col : free(); lanes[to] = p; }
      lines.push({ from: col, to, half: 'bottom', lane: n === 0 ? col : to });
    });
    while (lanes.length && lanes.at(-1) == null) lanes.pop();
    width = Math.max(width, lanes.length, col + 1);
    return { commit, col, lines };
  });
  return { rows, width };
}
