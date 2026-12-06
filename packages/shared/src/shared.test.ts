import { describe, expect, it } from 'vitest';
import { defaultPolicy, evaluatePermission, globMatch, threeWayMerge } from './index';

describe('threeWayMerge', () => {
  it('keeps local-only and remote-only edits', () => {
    const base = { a: 1, b: 1, c: 1 };
    const r = threeWayMerge(base, { a: 2, b: 1, c: 1 }, { a: 1, b: 9, c: 1 });
    expect(r.merged).toEqual({ a: 2, b: 9, c: 1 });
    expect(r.conflicts).toEqual([]);
  });
  it('keeps local on a same-field conflict and reports the remote value', () => {
    const r = threeWayMerge({ name: 'x' }, { name: 'local' }, { name: 'remote' });
    expect(r.merged.name).toBe('local');
    expect(r.conflicts).toEqual([{ field: 'name', local: 'local', remote: 'remote' }]);
  });
  it('treats identical concurrent edits as no conflict', () => {
    const r = threeWayMerge({ n: 1 }, { n: 2 }, { n: 2 });
    expect(r.conflicts).toEqual([]);
  });
  it('merges when there is no base (both sides created offline)', () => {
    const r = threeWayMerge(undefined, { a: 1 }, { b: 2 });
    expect(r.merged).toEqual({ a: 1, b: 2 });
  });
  it('compares nested values structurally', () => {
    const r = threeWayMerge({ env: { A: '1' } }, { env: { A: '1' } }, { env: { A: '2' } });
    expect(r.merged.env).toEqual({ A: '2' });
  });
  it('propagates the newest updatedAt', () => {
    const r = threeWayMerge({ updatedAt: 1, x: 1 }, { updatedAt: 5, x: 2 }, { updatedAt: 9, x: 1 });
    expect(r.merged.updatedAt).toBe(9);
  });
});

describe('permissions', () => {
  const policy = defaultPolicy();
  it('globs', () => {
    expect(globMatch('github.*', 'github.commit_file')).toBe(true);
    expect(globMatch('github.get_?ile', 'github.get_file')).toBe(true);
    expect(globMatch('fs.*', 'github.x')).toBe(false);
    expect(globMatch('a.b', 'aXb')).toBe(false);
  });
  it('applies category defaults', () => {
    expect(evaluatePermission(policy, { tool: 'github.get_file', category: 'github.read' }).effect).toBe('allow');
    expect(evaluatePermission(policy, { tool: 'github.commit_file', category: 'github.write' }).effect).toBe('ask');
  });
  it('lets deny beat allow', () => {
    const p = {
      ...policy,
      rules: [
        { id: '1', tool: 'github.*', effect: 'allow' as const, createdAt: 0 },
        { id: '2', tool: 'github.delete_*', effect: 'deny' as const, createdAt: 0 },
      ],
    };
    expect(evaluatePermission(p, { tool: 'github.delete_branch', category: 'github.write' }).effect).toBe('deny');
    expect(evaluatePermission(p, { tool: 'github.commit_file', category: 'github.write' }).effect).toBe('allow');
  });
  it('scopes rules to a repository', () => {
    const p = { ...policy, rules: [{ id: '1', tool: 'github.*', scope: 'acme/app', effect: 'allow' as const, createdAt: 0 }] };
    const req = { tool: 'github.commit_file', category: 'github.write' as const };
    expect(evaluatePermission(p, { ...req, scope: 'acme/app' }).effect).toBe('allow');
    expect(evaluatePermission(p, { ...req, scope: 'other/app' }).effect).toBe('ask');
    expect(evaluatePermission(p, req).effect).toBe('ask');
  });
  it('never implicitly allows the terminal', () => {
    const p = { defaults: { terminal: 'allow' as const }, rules: [] };
    expect(evaluatePermission(p, { tool: 'terminal.run', category: 'terminal' }).effect).toBe('ask');
  });
  it('honours a per-tool deny override over an allow rule', () => {
    const p = { ...policy, rules: [{ id: '1', tool: '*', effect: 'allow' as const, createdAt: 0 }] };
    expect(evaluatePermission(p, { tool: 'x.y', category: 'mcp.write' }, 'deny').effect).toBe('deny');
  });
});
