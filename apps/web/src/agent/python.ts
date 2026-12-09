/**
 * Python runs in /sandbox/python.html, an iframe the server marks `sandbox allow-scripts`.
 * It has an opaque origin, so code in it cannot read Terrain's cookies, storage or API.
 */
import type { Files } from './repo';

const TIMEOUT = 90_000;

export function runPython(code: string, files: Files, signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const frame = document.createElement('iframe');
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.style.display = 'none';
    frame.src = '/sandbox/python.html';
    const done = (fn: () => void) => { clearTimeout(timer); window.removeEventListener('message', onMsg); signal.removeEventListener('abort', onAbort); frame.remove(); fn(); };
    const onMsg = (e: MessageEvent) => {
      if (e.source !== frame.contentWindow) return;
      const m = e.data as { type?: string; output?: string };
      if (m.type === 'ready') frame.contentWindow!.postMessage({ type: 'run', code, files }, '*');
      else if (m.type === 'done') done(() => resolve(String(m.output ?? '') || '(no output)'));
    };
    const onAbort = () => done(() => reject(new DOMException('Aborted', 'AbortError')));
    const timer = setTimeout(() => done(() => reject(new Error('Python timed out after 90 seconds.'))), TIMEOUT);
    window.addEventListener('message', onMsg);
    signal.addEventListener('abort', onAbort);
    document.body.appendChild(frame);
  });
}
