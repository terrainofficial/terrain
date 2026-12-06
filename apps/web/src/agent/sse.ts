/** Parse a Server-Sent-Events body into `{event, data}` records. Handles chunk boundaries and CRLF. */
export async function* parseSse(body: ReadableStream<Uint8Array>, signal?: AbortSignal): AsyncGenerator<{ event: string; data: string }> {
  const reader = body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  const onAbort = () => void reader.cancel().catch(() => undefined);
  signal?.addEventListener('abort', onAbort);
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true }).replace(/\r\n/g, '\n');
      let i: number;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const raw = buf.slice(0, i); buf = buf.slice(i + 2);
        const rec = readRecord(raw);
        if (rec) yield rec;
      }
    }
    buf += dec.decode();
    const rec = buf.trim() ? readRecord(buf) : null;
    if (rec) yield rec;
  } finally {
    signal?.removeEventListener('abort', onAbort);
    reader.releaseLock?.();
  }
}

function readRecord(raw: string): { event: string; data: string } | null {
  let event = 'message'; const data: string[] = [];
  for (const line of raw.split('\n')) {
    if (!line || line.startsWith(':')) continue;
    const c = line.indexOf(':');
    const field = c < 0 ? line : line.slice(0, c);
    const val = c < 0 ? '' : line.slice(c + 1).replace(/^ /, '');
    if (field === 'event') event = val; else if (field === 'data') data.push(val);
  }
  return data.length ? { event, data: data.join('\n') } : null;
}
