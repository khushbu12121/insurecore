'use client';
/** Typed fetch wrapper: bearer auth, transparent refresh-token rotation, consistent ApiError. */
export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown, public requestId?: string) { super(message); }
}

type Tokens = { accessToken: string; refreshToken: string };
const KEY = 'insurecore.session';
export const session = {
  get(): (Tokens & { user: SessionUser }) | null {
    if (typeof window === 'undefined') return null;
    try { return JSON.parse(localStorage.getItem(KEY) ?? 'null'); } catch { return null; }
  },
  set(v: (Tokens & { user: SessionUser }) | null) {
    if (v) localStorage.setItem(KEY, JSON.stringify(v)); else localStorage.removeItem(KEY);
    window.dispatchEvent(new Event('insurecore:session'));
  },
};
export type Role = 'POLICYHOLDER' | 'AGENT' | 'UNDERWRITER' | 'CLAIMS_OFFICER' | 'FINANCE_OFFICER' | 'ADMIN';
export interface SessionUser { id: string; email: string; name: string; role: Role }

let refreshing: Promise<boolean> | null = null;
async function refresh(): Promise<boolean> {
  const s = session.get();
  if (!s?.refreshToken) return false;
  refreshing ??= fetch(`${API_URL}/api/v1/auth/refresh`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ refreshToken: s.refreshToken }) })
    .then(async (r) => { if (!r.ok) return false; const b = await r.json(); session.set({ ...b.data }); return true; })
    .catch(() => false)
    .finally(() => { setTimeout(() => { refreshing = null; }, 0); });
  return refreshing;
}

export interface ApiOptions { method?: string; body?: unknown; idempotencyKey?: string; form?: FormData; raw?: boolean }

export async function api<T = unknown>(path: string, opts: ApiOptions = {}, retried = false): Promise<{ data: T; meta?: { page: number; pageSize: number; total: number; totalPages: number } }> {
  const s = session.get();
  const headers: Record<string, string> = {};
  if (s) headers.Authorization = `Bearer ${s.accessToken}`;
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  if (opts.idempotencyKey) headers['Idempotency-Key'] = opts.idempotencyKey;
  let res: Response;
  try {
    res = await fetch(`${API_URL}/api/v1${path}`, { method: opts.method ?? (opts.body || opts.form ? 'POST' : 'GET'), headers, body: opts.form ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined) });
  } catch {
    throw new ApiError(0, 'NETWORK', 'Cannot reach the InsureCore API. Check that the backend is running.');
  }
  if (res.status === 401 && s && !retried && !path.startsWith('/auth/')) {
    if (await refresh()) return api<T>(path, opts, true);
    session.set(null);
  }
  const text = await res.text();
  const body = text ? JSON.parse(text) : {};
  if (!res.ok) throw new ApiError(res.status, body?.error?.code ?? 'ERROR', body?.error?.message ?? `Request failed (${res.status})`, body?.error?.details, body?.error?.requestId);
  return body;
}

export async function download(path: string, filename: string) {
  const s = session.get();
  const res = await fetch(`${API_URL}/api/v1${path}`, { headers: s ? { Authorization: `Bearer ${s.accessToken}` } : {} });
  if (!res.ok) { const b = await res.json().catch(() => ({})); throw new ApiError(res.status, b?.error?.code ?? 'ERROR', b?.error?.message ?? 'Download failed'); }
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a'); a.href = url; a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const newIdempotencyKey = (prefix = 'web') => `${prefix}-${crypto.randomUUID()}`;
