/**
 * Personal Context: short, user-visible facts that are added to agent prompts when enabled.
 * "Derived" entries come only from local, observable behaviour and always carry their evidence.
 */
import type { ContextEntry, ContextKind } from '@terrain/shared';
import type { Store } from './store';

export function deriveContext(store: Store): { kind: ContextKind; text: string; evidence: string }[] {
  const out: { kind: ContextKind; text: string; evidence: string }[] = [];
  const have = new Set(store.all('context').map((c) => c.text));
  const tools = new Map<string, number>();
  for (const t of store.all('tasks')) for (const u of t.toolsUsed) tools.set(u, (tools.get(u) ?? 0) + 1);
  for (const [tool, n] of tools) if (n >= 3 && !tool.startsWith('fs_')) { const text = `Frequently uses the tool “${tool}”.`; if (!have.has(text)) out.push({ kind: 'tool', text, evidence: `Used in ${n} of your tasks on this device.` }); }
  const exts = new Map<string, number>();
  for (const t of store.all('tasks')) for (const f of t.files) { const m = /\.([a-z0-9]{1,5})$/i.exec(f.path); if (m) exts.set(m[1]!.toLowerCase(), (exts.get(m[1]!.toLowerCase()) ?? 0) + 1); }
  const LANG: Record<string, string> = { ts: 'TypeScript', tsx: 'TypeScript', js: 'JavaScript', py: 'Python', rs: 'Rust', go: 'Go', java: 'Java', rb: 'Ruby', cs: 'C#', php: 'PHP', swift: 'Swift', kt: 'Kotlin' };
  const langs = new Map<string, number>();
  for (const [e, n] of exts) if (LANG[e]) langs.set(LANG[e]!, (langs.get(LANG[e]!) ?? 0) + n);
  for (const [l, n] of langs) if (n >= 5) { const text = `Works with ${l} files.`; if (!have.has(text)) out.push({ kind: 'language', text, evidence: `${n} ${l} file accesses across your tasks.` }); }
  const repos = new Map<string, number>();
  for (const t of store.all('tasks')) if (t.repo) repos.set(`${t.repo.owner}/${t.repo.name}`, (repos.get(`${t.repo.owner}/${t.repo.name}`) ?? 0) + 1);
  for (const [r, n] of repos) if (n >= 3) { const text = `Often works in the repository ${r}.`; if (!have.has(text)) out.push({ kind: 'project', text, evidence: `${n} tasks targeted it.` }); }
  return out;
}
export const contextExport = (store: Store) => ({ exportedAt: new Date().toISOString(), format: 'terrain-context@1', entries: store.all('context') });
