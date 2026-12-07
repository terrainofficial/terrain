// Writes site/src/content/licenses.json from the production dependencies of the app and site.
import { readFileSync, writeFileSync } from 'node:fs';
const root = new URL('../', import.meta.url);
const read = (p) => JSON.parse(readFileSync(new URL(p, root), 'utf8'));
const names = new Set();
for (const w of ['apps/web', 'apps/server', 'site']) for (const n of Object.keys(read(`${w}/package.json`).dependencies ?? {})) if (!n.startsWith('@terrain/')) names.add(n);
const rows = [];
for (const n of [...names].sort()) {
  let p; try { p = read(`node_modules/${n}/package.json`); } catch { continue; }
  const lic = typeof p.license === 'string' ? p.license : p.license?.type ?? 'See package';
  rows.push({ name: n, version: p.version, license: lic });
}
writeFileSync(new URL('site/src/content/licenses.json', root), JSON.stringify(rows, null, 2) + '\n');
console.log(`${rows.length} packages`);
