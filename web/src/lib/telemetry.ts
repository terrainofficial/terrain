/**
 * Opt-in, anonymous diagnostics. Nothing is sent unless the user enabled it in Settings → Privacy.
 * Payload is exactly what you see in the Settings preview: kind, a truncated message, coarse route, app version and timing. No IDs, no content.
 */
import { api } from './session';
export const APP_VERSION = '0.1.0';
type Kind = 'error' | 'perf';
let enabled = { errors: false, performance: false };
export const setTelemetry = (v: { errors: boolean; performance: boolean }) => { enabled = v; };
export const lastSent: { at: number; payload: unknown }[] = [];
async function send(kind: Kind, name: string, value?: number) {
  if ((kind === 'error' && !enabled.errors) || (kind === 'perf' && !enabled.performance) || !navigator.onLine) return;
  const payload = { kind, name: kind === 'error' ? 'error' : name.slice(0, 80), message: kind === 'error' ? name.slice(0, 500) : undefined, value, route: location.pathname.split('/').slice(0, 3).join('/'), appVersion: APP_VERSION };
  lastSent.push({ at: Date.now(), payload }); if (lastSent.length > 20) lastSent.shift();
  try { await api('POST', '/telemetry', payload); } catch { /* telemetry must never surface errors */ }
}
export function installTelemetry() {
  addEventListener('error', (e) => void send('error', e.message));
  addEventListener('unhandledrejection', (e) => void send('error', String((e.reason as Error)?.message ?? e.reason)));
  if ('PerformanceObserver' in window) {
    try { new PerformanceObserver((l) => { const e = l.getEntries().at(-1); if (e) void send('perf', 'lcp', Math.round(e.startTime)); }).observe({ type: 'largest-contentful-paint', buffered: true }); } catch { /* unsupported */ }
  }
}
