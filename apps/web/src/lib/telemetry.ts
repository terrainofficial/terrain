/**
 * Opt-in error reporting. Off by default. When on, an uncaught error sends only: kind, app name,
 * route without query string, and a truncated message. No user id, no cookies, no content.
 */
const KEY = 'terrain.telemetry';
export const telemetryOn = () => localStorage.getItem(KEY) === '1';
export const setTelemetry = (v: boolean) => localStorage.setItem(KEY, v ? '1' : '0');

function send(message: string) {
  if (!telemetryOn()) return;
  const body = JSON.stringify({ kind: 'error', app: 'terrain-web', route: location.pathname, message: message.slice(0, 500) });
  fetch('/api/telemetry', { method: 'POST', headers: { 'content-type': 'application/json' }, body, keepalive: true, credentials: 'omit' }).catch(() => undefined);
}
let installed = false;
export function installTelemetry() {
  if (installed) return; installed = true;
  addEventListener('error', (e) => send(e.message || 'error'));
  addEventListener('unhandledrejection', (e) => send(String((e.reason as Error)?.message ?? e.reason)));
}
