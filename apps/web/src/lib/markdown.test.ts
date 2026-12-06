import { describe, expect, it } from 'vitest';
import { parseBlocks, safeUrl } from './markdown';

describe('parseBlocks', () => {
  it('parses headings, lists, quotes, rules and paragraphs', () => {
    const b = parseBlocks('# Title\n\nHello\nworld\n\n- a\n- b\n  more\n\n1. x\n2. y\n\n> q\n\n---');
    expect(b.map((x) => x.t)).toEqual(['h', 'p', 'ul', 'ol', 'quote', 'hr']);
    expect(b[2]).toEqual({ t: 'ul', items: ['a', 'b more'] });
    expect(b[1]).toEqual({ t: 'p', text: 'Hello\nworld' });
  });
  it('keeps markdown-looking text inside a code fence verbatim', () => {
    const b = parseBlocks('```ts\n# not a heading\n- not a list\n```\nafter');
    expect(b[0]).toEqual({ t: 'code', lang: 'ts', code: '# not a heading\n- not a list', open: false });
    expect(b[1]).toEqual({ t: 'p', text: 'after' });
  });
  it('treats an unterminated fence (mid-stream) as an open code block', () => {
    expect(parseBlocks('text\n\n```py\nprint(1)')[1]).toEqual({ t: 'code', lang: 'py', code: 'print(1)', open: true });
  });
  it('parses GFM tables', () => {
    const t = parseBlocks('| a | b |\n|---|:-:|\n| 1 | 2 |\n| 3 | 4 |')[0];
    expect(t).toEqual({ t: 'table', head: ['a', 'b'], rows: [['1', '2'], ['3', '4']] });
  });
});
describe('safeUrl', () => {
  it('allows http(s) and mailto only', () => {
    expect(safeUrl('https://a.b/c')).toBe('https://a.b/c');
    expect(safeUrl('javascript:alert(1)')).toBeNull();
    expect(safeUrl('data:text/html,x')).toBeNull();
  });
});
