/** fetch with timeout + bounded retries. Only use retries for idempotent/pure calls. */
export class UpstreamError extends Error {
  constructor(public status: number | null, message: string, public body?: unknown) { super(message); }
}

export async function fetchJson<T>(url: string, init: RequestInit & { timeoutMs?: number; retries?: number } = {}): Promise<T> {
  const { timeoutMs = 3000, retries = 0, ...rest } = init;
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, { ...rest, signal: ctrl.signal, headers: { 'content-type': 'application/json', ...(rest.headers ?? {}) } });
      const text = await res.text();
      const body = text ? JSON.parse(text) : null;
      if (res.ok) return body as T;
      if (res.status < 500) throw new UpstreamError(res.status, `Upstream rejected request (${res.status})`, body); // do not retry 4xx
      lastErr = new UpstreamError(res.status, `Upstream error ${res.status}`, body);
    } catch (e) {
      if (e instanceof UpstreamError && e.status && e.status < 500) throw e;
      lastErr = e instanceof UpstreamError ? e : new UpstreamError(null, (e as Error).name === 'AbortError' ? 'Upstream timeout' : 'Upstream unreachable');
    } finally { clearTimeout(timer); }
    if (attempt < retries) await new Promise((r) => setTimeout(r, 150 * 2 ** attempt));
  }
  throw lastErr;
}
