// Lists the licence of every installed production dependency into web/public/licenses.json.
import { readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
const root = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
const nm = path.join(root, 'node_modules');
const out = [];
const scan = (dir, scope = '') => {
  for (const name of readdirSync(dir)) {
    if (name.startsWith('.')) continue;
    const p = path.join(dir, name);
    if (name.startsWith('@')) { scan(p, name + '/'); continue; }
    const pj = path.join(p, 'package.json');
    if (!existsSync(pj)) continue;
    const j = JSON.parse(readFileSync(pj, 'utf8'));
    if (j.name?.startsWith('@terrain/')) continue;
    out.push({ name: j.name ?? scope + name, version: j.version, license: typeof j.license === 'string' ? j.license : j.license?.type ?? (j.licenses ? j.licenses.map((l) => l.type).join(' OR ') : 'UNKNOWN'), homepage: j.homepage ?? null });
  }
};
scan(nm);
out.sort((a, b) => a.name.localeCompare(b.name));
writeFileSync(path.join(root, 'web', 'public', 'licenses.json'), JSON.stringify(out, null, 1));
console.log(`${out.length} packages → web/public/licenses.json (includes dev dependencies of the workspace install)`);
