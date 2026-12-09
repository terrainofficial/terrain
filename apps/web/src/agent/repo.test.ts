import { describe, expect, it } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import { cleanPath, listFiles, readZip, searchFiles, text, writeZip } from './repo';
import { toTree } from './node';

const zip = zipSync({
  'proj-main/src/a.ts': strToU8('export const Alpha = 1;\n// alpha again\n'),
  'proj-main/README.md': strToU8('# Proj'),
  'proj-main/node_modules/x/index.js': strToU8('x'),
  'proj-main/.git/config': strToU8('x'),
});

describe('repository zip', () => {
  it('drops the wrapper folder, dependencies and git data', () => {
    const r = readZip(zip);
    expect(Object.keys(r.files).sort()).toEqual(['README.md', 'src/a.ts']);
    expect(r.skipped).toBe(2);
  });
  it('refuses paths that leave the repository', () => {
    expect(() => cleanPath('../etc/passwd')).toThrow();
    expect(() => readZip(zipSync({ 'a/../../x': strToU8('x') }))).toThrow();
    expect(cleanPath('/a//./b')).toBe('a/b');
  });
  it('searches like ripgrep and filters by glob', () => {
    const { files } = readZip(zip);
    expect(searchFiles(files, 'alpha', { ignoreCase: true })).toBe('src/a.ts:1: export const Alpha = 1;\nsrc/a.ts:2: // alpha again');
    expect(searchFiles(files, 'Proj', { glob: '*.ts' })).toBe('No matches.');
    expect(listFiles(files)).toBe('README.md\nsrc/');
  });
  it('round-trips back to a zip and builds a file tree', () => {
    const { files } = readZip(zip);
    expect(text(readZip(writeZip(files)).files['README.md']!)).toBe('# Proj');
    expect(Object.keys(toTree(files))).toContain('src');
  });
});
