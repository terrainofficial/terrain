let csrf: string | null = null;
export const setCsrf = (t: string | null) => { csrf = t; };
export const getCsrf = () => csrf;

export class ApiError extends Error {
  constructor(public status: number, public code: string) { super(code); }
}

export async function api<T = unknown>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.json !== undefined) headers.set('content-type', 'application/json');
  if (csrf) headers.set('x-terrain-csrf', csrf);
  const res = await fetch(path, { ...init, headers, credentials: 'same-origin', body: init.json !== undefined ? JSON.stringify(init.json) : init.body });
  if (!res.ok) {
    let code = `http_${res.status}`;
    try { code = ((await res.json()) as { error?: string }).error ?? code; } catch { /* not json */ }
    throw new ApiError(res.status, code);
  }
  const ct = res.headers.get('content-type') ?? '';
  return (ct.includes('json') ? res.json() : res.text()) as Promise<T>;
}
