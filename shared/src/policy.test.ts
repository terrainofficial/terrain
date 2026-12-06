import { describe, expect, it } from 'vitest';
import { defaultPolicy, evaluate, globMatch } from './policy';
import { threeWayMerge } from './merge';

describe('policy', () => {
  it('uses defaults', () => {
    const p = defaultPolicy();
    expect(evaluate(p, { capability: 'terminal.exec', resource: 'ls' }).decision).toBe('deny');
    expect(evaluate(p, { capability: 'fs.write', resource: 'a.ts' }).decision).toBe('ask');
  });
  it('deny beats allow', () => {
    const p = defaultPolicy();
    const base = { createdAt: '', capability: 'fs.write' as const };
    p.rules.push({ ...base, id: '1', resource: 'src/*', decision: 'allow' }, { ...base, id: '2', resource: 'src/secret*', decision: 'deny' });
    expect(evaluate(p, { capability: 'fs.write', resource: 'src/a.ts' }).decision).toBe('allow');
    expect(evaluate(p, { capability: 'fs.write', resource: 'src/secret.env' }).decision).toBe('deny');
  });
  it('globs', () => {
    expect(globMatch('company/*', 'company/project')).toBe(true);
    expect(globMatch('company/*', 'other/project')).toBe(false);
    expect(globMatch('a.b', 'aXb')).toBe(false);
  });
});

describe('threeWayMerge', () => {
  const base = { id: 'x', createdAt: 'a', updatedAt: '2', name: 'A', model: 'm1', tools: ['a'] };
  it('takes non-overlapping changes from both sides', () => {
    const r = threeWayMerge(base, { ...base, name: 'Local' }, { ...base, model: 'm2', updatedAt: '3' });
    expect(r.conflicts).toEqual([]);
    expect(r.merged).toMatchObject({ name: 'Local', model: 'm2' });
  });
  it('flags divergent edits instead of overwriting', () => {
    const r = threeWayMerge(base, { ...base, name: 'Local' }, { ...base, name: 'Remote' });
    expect(r.conflicts).toEqual([{ field: 'name', local: 'Local', remote: 'Remote' }]);
    expect(r.merged.name).toBe('Local');
  });
  it('treats identical edits as agreement', () => {
    expect(threeWayMerge(base, { ...base, name: 'Z' }, { ...base, name: 'Z' }).conflicts).toEqual([]);
  });
  it('works without a base (first sync of an existing record)', () => {
    const r = threeWayMerge(null, { ...base, name: 'L' }, { ...base, name: 'R' });
    expect(r.conflicts.length).toBe(1);
  });
});
