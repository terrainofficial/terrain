// Renders brand/mark.svg into the PNG/ICO icons used by the app and the site. Needs Playwright's Chromium.
import { chromium } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const svg = readFileSync(new URL('../brand/mark.svg', import.meta.url), 'utf8');
const BG = '#1f1f1f';
const inner = svg.replace(/^<svg[^>]*>|<\/svg>$/g, '');
const tile = (pad) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="${BG}"/><g transform="translate(${32 - 32 * (1 - pad)} ${32 - 32 * (1 - pad)}) scale(${1 - pad})">${inner.replace(/<rect width="64" height="64"[^>]*\/>/, '')}</g></svg>`;

const jobs = [
  ['icons/icon-16.png', 16, svg], ['icons/icon-32.png', 32, svg], ['icons/icon-48.png', 48, svg],
  ['icons/icon-180.png', 180, svg], ['icons/icon-192.png', 192, svg], ['icons/icon-512.png', 512, svg],
  ['icons/maskable-512.png', 512, tile(0.2)], // 20% safe-zone padding for adaptive icons
];
const browser = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
const page = await browser.newPage();
const render = async (size, markup) => {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<style>html,body{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${markup}`);
  return page.screenshot({ type: 'png', clip: { x: 0, y: 0, width: size, height: size } });
};
const out = {};
for (const [name, size, markup] of jobs) out[name] = await render(size, markup);

// OpenGraph card for the marketing site.
await page.setViewportSize({ width: 1200, height: 630 });
await page.setContent(`<style>html,body{margin:0}body{width:1200px;height:630px;background:#fffaeb;display:flex;flex-direction:column;justify-content:space-between;padding:72px;box-sizing:border-box;font-family:Inter,Arial,sans-serif;color:#1f1f1f}
h1{font-size:104px;letter-spacing:-5px;line-height:.98;margin:0;font-weight:400;max-width:900px}p{font-size:30px;margin:0;color:#5a5648}svg{width:72px;height:72px}</style>
<svg viewBox="0 0 64 64">${inner}</svg><h1>Control your agents. Own your workflow.</h1><p>Terrain · local-first control for AI agents, MCP and GitHub</p>`);
const og = await page.screenshot({ type: 'png' });
await browser.close();

// A single-image ICO wrapping the 48px PNG (PNG-in-ICO is supported by every current browser).
const png = out['icons/icon-48.png'];
const hdr = Buffer.alloc(22);
hdr.writeUInt16LE(1, 2); hdr.writeUInt16LE(1, 4); hdr[6] = 48; hdr[7] = 48; hdr.writeUInt16LE(1, 10); hdr.writeUInt16LE(32, 12); hdr.writeUInt32LE(png.length, 14); hdr.writeUInt32LE(22, 18);
const ico = Buffer.concat([hdr, png]);

for (const dir of ['apps/web/public', 'site/public']) {
  mkdirSync(new URL(`../${dir}/icons`, import.meta.url), { recursive: true });
  for (const [name, buf] of Object.entries(out)) writeFileSync(new URL(`../${dir}/${name}`, import.meta.url), buf);
  writeFileSync(new URL(`../${dir}/favicon.ico`, import.meta.url), ico);
  writeFileSync(new URL(`../${dir}/favicon.svg`, import.meta.url), svg);
}
writeFileSync(new URL('../site/public/og.png', import.meta.url), og);
console.log('icons written');
