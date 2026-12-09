import { describe, expect, it } from 'vitest';
import { parseInput, suggest } from './commands';
import { applyChanges, bytes } from './repo';

describe('commands', () => {
  it('tells commands, shell and messages apart', () => {
    expect(parseInput('!npm test')).toEqual({ kind: 'shell', command: 'npm test' });
    expect(parseInput('/models a/b')).toEqual({ kind: 'command', name: 'models', arg: 'a/b' });
    expect(parseInput('/usr/bin is missing')).toEqual({ kind: 'message' });
    expect(parseInput('hello!')).toEqual({ kind: 'message' });
    expect(suggest('/th').map((c) => c.name)).toEqual(['themes']);
  });
  it('saves only what the command changed', () => {
    const before = { a: bytes('1'), b: bytes('2'), c: bytes('3') };
    const current = { ...before, c: bytes('edited meanwhile') };
    const r = applyChanges(current, before, { a: bytes('1'), c: bytes('3'), d: bytes('new') });
    expect(r.changed).toEqual(['A d', 'D b']);
    expect(Object.keys(r.files).sort()).toEqual(['a', 'c', 'd']);
    expect(r.files.c).toBe(current.c);
  });
});
