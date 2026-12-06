// Renders the SVG brand assets in web/public to PNG sizes + favicon.ico using the Playwright chromium.
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const require = createRequire(process.env.PLAYWRIGHT_PATH ?? '/opt/node22/lib/node_modules/');
const { chromium } = require('playwright');
const pub = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'web', 'public');
const browser = await chromium.launch();
const page = await browser.newPage();
async function render(svgFile, size) {
  const svg = readFileSync(path.join(pub, svgFile), 'utf8');
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<style>html,body{margin:0;background:transparent}svg{width:${size}px;height:${size}px;display:block}</style>${svg}`);
  return page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
}
const out = {};
for (const s of [16, 32, 48, 64, 128, 180, 192, 256, 512]) { out[s] = await render('app-icon.svg', s); writeFileSync(path.join(pub, s === 180 ? 'icon-180.png' : s === 32 ? 'favicon-32.png' : `icon-${s}.png`), out[s]); }
writeFileSync(path.join(pub, 'github-avatar.png'), await render('github-avatar.svg', 500));
writeFileSync(path.join(pub, 'logo-512.png'), await render('logo.svg', 512));
// favicon.ico (PNG-compressed entries: 16, 32, 48)
const sizes = [16, 32, 48]; const head = Buffer.alloc(6); head.writeUInt16LE(1, 2); head.writeUInt16LE(sizes.length, 4);
let offset = 6 + 16 * sizes.length; const dir = []; const imgs = [];
for (const s of sizes) { const b = out[s]; const e = Buffer.alloc(16); e[0] = s; e[1] = s; e.writeUInt16LE(1, 4); e.writeUInt16LE(32, 6); e.writeUInt32LE(b.length, 8); e.writeUInt32LE(offset, 12); offset += b.length; dir.push(e); imgs.push(b); }
writeFileSync(path.join(pub, 'favicon.ico'), Buffer.concat([head, ...dir, ...imgs]));
await browser.close();
console.log('icons written to', pub);
