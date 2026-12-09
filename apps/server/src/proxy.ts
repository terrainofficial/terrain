/**
 * Outbound requests made for a signed-in user: model APIs that refuse browser calls, and
 * reading public web pages. Always https, and never to private or internal addresses.
 */
import { request as httpsRequest } from 'node:https';
import type { IncomingMessage } from 'node:http';
import { Readable } from 'node:stream';
import { guardedLookup, validateTarget } from './ssrf';

export function open(target: URL, init: { method: string; headers: Record<string, string>; body?: string; timeout: number }): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const headers = { ...init.headers, ...(init.body !== undefined ? { 'content-length': String(Buffer.byteLength(init.body)) } : {}) };
    const r = httpsRequest(target, { method: init.method, headers, lookup: guardedLookup(false) as any, timeout: init.timeout }, resolve);
    r.on('timeout', () => r.destroy(new Error('timeout')));
    r.on('error', reject);
    if (init.body !== undefined) r.write(init.body);
    r.end();
  });
}

export function streamBody(up: IncomingMessage, max: number): ReadableStream {
  const limited = Readable.from((async function* () {
    let total = 0;
    try {
      for await (const chunk of up) {
        total += (chunk as Buffer).length;
        if (total > max) return;
        yield chunk;
      }
    } finally { up.destroy(); }
  })());
  return Readable.toWeb(limited) as any;
}

/** Removes whole elements in one pass; a regex here would go quadratic on a hostile page. */
function dropBlocks(html: string): string {
  const low = html.toLowerCase();
  const open = /<(script|style|noscript|svg|template)\b|<!--/g;
  let out = '', at = 0;
  for (let m = open.exec(low); m; m = open.exec(low)) {
    const close = m[1] ? `</${m[1]}` : '-->';
    const end = low.indexOf(close, m.index + 1);
    out += `${html.slice(at, m.index)} `;
    if (end < 0) return out;
    const gt = m[1] ? low.indexOf('>', end) : end + 2;
    at = gt < 0 ? low.length : gt + 1;
    open.lastIndex = at;
  }
  return out + html.slice(at);
}

export function htmlToText(html: string): string {
  const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
  return dropBlocks(html)
    .replace(/<\/?(p|div|br|li|ul|ol|h[1-6]|tr|table|section|article|header|footer|nav|pre)\b[^<>]*>/gi, '\n')
    .replace(/<[^<>]*>/g, ' ')
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e: string) => {
      if (e[0] !== '#') return entities[e.toLowerCase()] ?? m;
      const n = e[1]?.toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
    })
    .replace(/[ \t\f\v\r]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export class BlockedTarget extends Error {}

/** Exa's public MCP endpoint, which needs no key (rate limited). The same one OpenCode uses. */
export function parseSearchReply(body: string): string {
  const json = body.trimStart().startsWith('{') ? body : body.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).find((l) => l.includes('"result"') || l.includes('"error"')) ?? '';
  const reply = JSON.parse(json) as { error?: { message?: string }; result?: { isError?: boolean; content?: { type: string; text?: string }[] } };
  const text = reply.result?.content?.find((c) => c.text)?.text;
  if (reply.error || reply.result?.isError || !text) throw new Error('search_failed');
  return text.slice(0, 30_000);
}

export async function searchWeb(query: string): Promise<string> {
  const up = await open(new URL('https://mcp.exa.ai/mcp'), {
    method: 'POST', timeout: 25_000,
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'accept-encoding': 'identity', 'user-agent': 'terrain-search' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'web_search_exa', arguments: { query, numResults: 8 } } }),
  });
  if ((up.statusCode ?? 502) >= 300) { up.destroy(); throw new Error('search_failed'); }
  return parseSearchReply(await new Response(streamBody(up, 1_000_000)).text());
}

export async function readPage(url: string): Promise<{ status: number; url: string; text: string }> {
  let current = url;
  for (let hop = 0; hop < 5; hop++) {
    const target = validateTarget(current, false);
    if (!target) throw new BlockedTarget('blocked_target');
    const up = await open(target, { method: 'GET', headers: { 'user-agent': 'terrain-reader', accept: 'text/html,text/plain,application/json;q=0.9', 'accept-encoding': 'identity' }, timeout: 20_000 });
    const status = up.statusCode ?? 502;
    const location = up.headers.location;
    if (status >= 300 && status < 400 && location) { up.destroy(); current = new URL(location, target).href; continue; }
    const type = up.headers['content-type'] ?? '';
    if (!/^(text\/|application\/(json|xml|xhtml|javascript|rss|atom))/i.test(type)) { up.destroy(); return { status, url: target.href, text: `Not a text page (${type || 'unknown type'}).` }; }
    const body = await new Response(streamBody(up, 2_000_000)).text();
    return { status, url: target.href, text: (type.includes('html') ? htmlToText(body) : body).slice(0, 60_000) };
  }
  throw new Error('too_many_redirects');
}
