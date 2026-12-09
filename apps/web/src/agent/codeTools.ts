/** Tools that work on the uploaded repository, run code, and read web pages. */
import { bytes, cleanPath, isText, listFiles, requireRepo, saveRepo, searchFiles, text } from './repo';
import { runPython } from './python';
import { runNode } from './node';
import { api } from '../lib/api';
import { clip, type Tool } from './tools';

const obj = (props: Record<string, unknown>, required: string[] = []) => ({ type: 'object', properties: props, required, additionalProperties: false });
const S = (description: string) => ({ type: 'string', description });
const need = (v: unknown, k: string) => { if (typeof v !== 'string' || !v) throw new Error(`Missing argument: ${k}`); return v; };

export function repoTools(): Tool[] {
  const base = { server: 'repo' };
  return [
    { ...base, name: 'repo__list', qualified: 'repo.list', category: 'filesystem.read', description: 'List files and folders in the uploaded repository ("" is the root).', schema: obj({ path: S('Folder path') }), summary: (a) => `List ${a.path || '/'}`,
      run: async (a, c) => clip(listFiles((await requireRepo(c.store, c.ws.id)).files, String(a.path ?? ''))) },
    { ...base, name: 'repo__read', qualified: 'repo.read', category: 'filesystem.read', description: 'Read a text file from the uploaded repository.', schema: obj({ path: S('File path') }, ['path']), scope: (a) => String(a.path), summary: (a) => `Read ${a.path}`, files: (a) => [{ path: String(a.path), op: 'read' }],
      run: async (a, c) => { const b = (await requireRepo(c.store, c.ws.id)).files[cleanPath(need(a.path, 'path'))]; if (!b) throw new Error(`No such file: ${a.path}`); if (!isText(b)) throw new Error('That is a binary file.'); return clip(text(b)); } },
    { ...base, name: 'repo__search', qualified: 'repo.search', category: 'filesystem.read', description: 'Search the repository with a regular expression, like ripgrep. Returns path:line: text.', schema: obj({ pattern: S('Regular expression'), glob: S('Only files matching this glob, e.g. *.ts'), ignore_case: { type: 'boolean' } }, ['pattern']), summary: (a) => `Search for ${a.pattern}`,
      run: async (a, c) => clip(searchFiles((await requireRepo(c.store, c.ws.id)).files, need(a.pattern, 'pattern'), { glob: a.glob ? String(a.glob) : undefined, ignoreCase: a.ignore_case === true })) },
    { ...base, name: 'repo__write', qualified: 'repo.write', category: 'filesystem.write', description: 'Create or overwrite a text file in the uploaded repository.', schema: obj({ path: S('File path'), content: S('Full file content') }, ['path', 'content']), scope: (a) => String(a.path), summary: (a) => `Write ${a.path}`, files: (a) => [{ path: String(a.path), op: 'write' }],
      run: async (a, c) => { const r = await requireRepo(c.store, c.ws.id); const p = cleanPath(need(a.path, 'path')); if (!p) throw new Error('Missing file name'); r.files[p] = bytes(String(a.content ?? '')); await saveRepo(c.store, r); return `Wrote ${p}`; } },
    { ...base, name: 'repo__delete', qualified: 'repo.delete', category: 'filesystem.write', description: 'Delete one file from the uploaded repository.', schema: obj({ path: S('File path') }, ['path']), scope: (a) => String(a.path), summary: (a) => `Delete ${a.path}`, files: (a) => [{ path: String(a.path), op: 'delete' }],
      run: async (a, c) => { const r = await requireRepo(c.store, c.ws.id); const p = cleanPath(need(a.path, 'path')); if (!r.files[p]) throw new Error(`No such file: ${p}`); delete r.files[p]; await saveRepo(c.store, r); return `Deleted ${p}`; } },
  ];
}

export function codeRunTools(): Tool[] {
  return [
    { server: 'code', name: 'code__python', qualified: 'code.python', category: 'terminal', description: 'Run Python 3 in a browser sandbox. The uploaded repository is copied to /repo (the working directory). Changes made there are discarded; save with repo__write. Print what you want to see.', schema: obj({ code: S('Python source') }, ['code']), summary: (a) => `Run Python: ${clip(String(a.code), 80)}`,
      run: async (a, c) => { const r = await requireRepo(c.store, c.ws.id).catch(() => null); return clip(await runPython(need(a.code, 'code'), r?.files ?? {}, c.signal)); } },
    { server: 'code', name: 'code__node', qualified: 'code.node', category: 'terminal', description: 'Run a shell command with Node.js and npm in a browser sandbox, e.g. "npm install && npm test". The uploaded repository is the working directory. Changes made there are not saved back; use repo__write.', schema: obj({ command: S('Shell command') }, ['command']), summary: (a) => `Run: ${clip(String(a.command), 80)}`,
      run: async (a, c) => { const r = await requireRepo(c.store, c.ws.id).catch(() => null); return clip(await runNode(need(a.command, 'command'), r?.files ?? {}, c.signal)); } },
  ];
}

export function webTools(): Tool[] {
  return [
    { server: 'web', name: 'web__search', qualified: 'web.search', category: 'network', description: 'Search the web. Returns titles, URLs and excerpts. Use web__read_page to read a result in full.', schema: obj({ query: S('What to search for') }, ['query']), summary: (a) => `Search the web for ${a.query}`,
      run: async (a, c) => {
        try {
          const r = await api<{ text: string }>('/api/web/search', { method: 'POST', json: { query: need(a.query, 'query') }, signal: c.signal });
          return clip(r.text);
        } catch (e) {
          if ((e as { status?: number }).status === 401) throw new Error('Sign in to Terrain to search the web.');
          throw new Error(`Web search failed (${(e as Error).message}).`);
        }
      } },
    { server: 'web', name: 'web__read_page', qualified: 'web.read_page', category: 'network', description: 'Fetch a public https web page and return its text. Cannot click, log in or run scripts.', schema: obj({ url: S('https URL') }, ['url']), scope: (a) => String(a.url), summary: (a) => `Read ${a.url}`,
      run: async (a, c) => {
        try {
          const r = await api<{ status: number; url: string; text: string }>('/api/web/read', { method: 'POST', json: { url: need(a.url, 'url') }, signal: c.signal });
          return clip(`HTTP ${r.status} ${r.url}\n\n${r.text}`);
        } catch (e) {
          if ((e as { status?: number }).status === 401) throw new Error('Sign in to Terrain to read web pages.');
          throw new Error(`Could not read that page (${(e as Error).message}).`);
        }
      } },
  ];
}
