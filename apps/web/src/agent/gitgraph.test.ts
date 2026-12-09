import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { layout, type Commit } from './gitgraph';
import { readHistory } from './githistory';
import { readZip, status } from './repo';
import { diffLines } from '../lib/diff';

const c = (oid: string, parents: string[], date: number): Commit => ({ oid, parents, date, message: oid, author: 'a', refs: [] });

describe('commit graph', () => {
  it('gives a side branch its own lane and joins it back', () => {
    const { rows, width } = layout([c('a', [], 1), c('b', ['a'], 2), c('f', ['a'], 3), c('m', ['b', 'f'], 4)]);
    expect(rows.map((r) => r.commit.oid)).toEqual(['m', 'f', 'b', 'a']);
    expect(width).toBe(2);
    expect(rows.map((r) => r.col)).toEqual([0, 1, 0, 0]);
  });

  it('reads branches and merges from a real zipped repository, loose or packed', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'g-'));
    const git = (...a: string[]) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t.test', '-c', 'commit.gpgsign=false', ...a], { stdio: 'pipe' }).toString();
    const commit = (name: string) => { writeFileSync(join(dir, name), name); git('add', '.'); git('commit', '-qm', name); };
    git('init', '-qb', 'main'); commit('one'); git('checkout', '-qb', 'side'); commit('two'); git('checkout', '-q', 'main'); commit('three'); git('merge', '-q', '--no-ff', '-m', 'merge', 'side');
    for (const pack of [false, true]) {
      if (pack) git('gc', '-q');
      const entries: Record<string, Uint8Array> = {};
      for (const f of execFileSync('find', [dir, '-type', 'f']).toString().trim().split('\n')) entries[`proj/${f.slice(dir.length + 1)}`] = new Uint8Array(readFileSync(f));
      const zip = readZip(zipSync(entries));
      expect(Object.keys(zip.files).sort()).toEqual(['one', 'three', 'two']);
      const log = await readHistory(zip.git);
      expect(log.map((x) => x.message).sort()).toEqual(['merge', 'one', 'three', 'two']);
      expect(log.find((x) => x.message === 'merge')!.parents).toHaveLength(2);
      expect(log.flatMap((x) => x.refs).sort()).toEqual(['HEAD → main', 'side']);
    }
  });

  it('reports changes and diffs them', () => {
    const e = new TextEncoder();
    const base = { a: e.encode('1\n2'), b: e.encode('x') };
    expect(status({ base, files: { a: e.encode('1\n3'), c: e.encode('n') } })).toEqual([{ path: 'a', mark: 'M' }, { path: 'b', mark: 'D' }, { path: 'c', mark: 'A' }]);
    expect(diffLines('1\n2', '1\n3')).toEqual([{ kind: ' ', text: '1' }, { kind: '-', text: '2' }, { kind: '+', text: '3' }]);
  });
});
