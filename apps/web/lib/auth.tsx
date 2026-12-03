'use client';
import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api, session, type Role, type SessionUser } from './api';

interface AuthCtx { user: SessionUser | null; ready: boolean; login: (email: string, password: string) => Promise<SessionUser>; logout: () => Promise<void>; can: (...roles: Role[]) => boolean }
const Ctx = createContext<AuthCtx>(null as unknown as AuthCtx);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const sync = () => setUser(session.get()?.user ?? null);
    sync(); setReady(true);
    window.addEventListener('insurecore:session', sync);
    window.addEventListener('storage', sync);
    return () => { window.removeEventListener('insurecore:session', sync); window.removeEventListener('storage', sync); };
  }, []);
  const login = useCallback(async (email: string, password: string) => {
    const r = await api<{ user: SessionUser; accessToken: string; refreshToken: string }>('/auth/login', { body: { email, password } });
    session.set(r.data);
    return r.data.user;
  }, []);
  const logout = useCallback(async () => {
    const s = session.get();
    try { await api('/auth/logout', { body: { refreshToken: s?.refreshToken } }); } catch { /* ignore */ }
    session.set(null);
  }, []);
  const can = useCallback((...roles: Role[]) => !!user && roles.includes(user.role), [user]);
  return <Ctx.Provider value={{ user, ready, login, logout, can }}>{children}</Ctx.Provider>;
}
export const useAuth = () => useContext(Ctx);

export const ROLE_LABEL: Record<Role, string> = {
  POLICYHOLDER: 'Policyholder', AGENT: 'Insurance Agent', UNDERWRITER: 'Underwriter', CLAIMS_OFFICER: 'Claims Officer', FINANCE_OFFICER: 'Finance Officer', ADMIN: 'Administrator',
};
