import { describe, expect, it } from 'vitest';
import { BlockedTarget, htmlToText, readPage, parseSearchReply } from './proxy';

describe('page reader', () => {
  it('turns HTML into text without scripts', () => {
    expect(htmlToText('<h1>Hi &amp; bye</h1><script>steal()</script><p>x &#39;y&#39;</p>')).toBe("Hi & bye\n\nx 'y'");
  });
  it('stays fast on a hostile page', () => {
    const t0 = Date.now();
    htmlToText('<script'.repeat(100_000) + '<!--'.repeat(100_000) + '<'.repeat(200_000));
    expect(Date.now() - t0).toBeLessThan(1000);
  });
  it('refuses internal and non-https targets', async () => {
    for (const u of ['http://example.com', 'https://127.0.0.1/', 'https://169.254.169.254/', 'https://foo.internal/', 'https://[::1]/', 'https://[::ffff:127.0.0.1]/']) {
      await expect(readPage(u)).rejects.toBeInstanceOf(BlockedTarget);
    }
  });
});

describe('web search reply', () => {
  const result = { jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: 'Title: A\nURL: https://a.test' }] } };
  it('reads both plain and event-stream replies', () => {
    expect(parseSearchReply(JSON.stringify(result))).toContain('https://a.test');
    expect(parseSearchReply(`event: message\ndata: ${JSON.stringify(result)}\n\n`)).toContain('Title: A');
    expect(() => parseSearchReply('data: {"error":{"message":"rate"}}')).toThrow();
  });
});
