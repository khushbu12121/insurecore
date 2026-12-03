'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { BarChart3, ClipboardCheck, FileText, LayoutDashboard, LogOut, Menu, Package, Scale, Settings2, ShieldCheck, Wallet, X } from 'lucide-react';
import { useAuth, ROLE_LABEL } from '@/lib/auth';
import type { Role } from '@/lib/api';
import { cn, Spinner } from './ui';

const ALL: Role[] = ['POLICYHOLDER', 'AGENT', 'UNDERWRITER', 'CLAIMS_OFFICER', 'FINANCE_OFFICER', 'ADMIN'];
export const NAV: { href: string; label: string; icon: typeof LayoutDashboard; roles: Role[] }[] = [
  { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard, roles: ALL },
  { href: '/products', label: 'Products & Quotes', icon: Package, roles: ['POLICYHOLDER', 'AGENT', 'UNDERWRITER', 'ADMIN'] },
  { href: '/policies', label: 'Policies', icon: FileText, roles: ALL },
  { href: '/claims', label: 'Claims & Appeals', icon: ShieldCheck, roles: ['POLICYHOLDER', 'AGENT', 'CLAIMS_OFFICER', 'FINANCE_OFFICER', 'ADMIN'] },
  { href: '/underwriting', label: 'Underwriting & Assessment', icon: ClipboardCheck, roles: ['UNDERWRITER', 'CLAIMS_OFFICER', 'ADMIN'] },
  { href: '/finance', label: 'Settlements & Finance', icon: Wallet, roles: ['FINANCE_OFFICER', 'ADMIN'] },
  { href: '/analytics', label: 'Analytics', icon: BarChart3, roles: ['UNDERWRITER', 'CLAIMS_OFFICER', 'FINANCE_OFFICER', 'ADMIN'] },
  { href: '/admin', label: 'Administration', icon: Settings2, roles: ['ADMIN'] },
];

export function Logo({ light }: { light?: boolean }) {
  return <div className="flex items-center gap-2.5"><div className="grid h-9 w-9 place-items-center rounded-xl bg-gradient-to-br from-brand-400 to-brand-700 shadow-lg shadow-brand-900/30"><Scale className="h-5 w-5 text-white" /></div>
    <div><p className={cn('text-[15px] font-bold leading-none tracking-tight', light ? 'text-white' : 'text-navy-950')}>InsureCore</p><p className={cn('mt-1 text-[10px] font-medium uppercase tracking-[0.14em]', light ? 'text-navy-300' : 'text-slate-400')}>Policy · Claims</p></div></div>;
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const { user, ready, logout } = useAuth();
  const router = useRouter();
  const path = usePathname();
  const [open, setOpen] = useState(false);
  useEffect(() => { if (ready && !user) router.replace(`/login?next=${encodeURIComponent(path)}`); }, [ready, user, router, path]);
  useEffect(() => setOpen(false), [path]);
  if (!ready || !user) return <Spinner label="Checking session…" />;
  const items = NAV.filter((n) => n.roles.includes(user.role));
  const allowed = items.some((n) => path.startsWith(n.href));

  const sidebar = (
    <nav className="flex h-full flex-col bg-navy-950 px-3 py-5" aria-label="Main">
      <div className="px-2"><Logo light /></div>
      <ul className="mt-8 flex-1 space-y-0.5">{items.map(({ href, label, icon: Icon }) => {
        const active = path.startsWith(href);
        return <li key={href}><Link href={href} className={cn('group flex items-center gap-3 rounded-lg px-3 py-2.5 text-[13px] font-medium transition',
          active ? 'bg-white/10 text-white shadow-inner' : 'text-navy-300 hover:bg-white/5 hover:text-white')}>
          <Icon className={cn('h-[18px] w-[18px]', active ? 'text-brand-300' : 'text-navy-400 group-hover:text-navy-200')} />{label}
          {active && <span className="ml-auto h-1.5 w-1.5 rounded-full bg-brand-400" />}</Link></li>;
      })}</ul>
      <div className="rounded-xl bg-white/5 p-3">
        <div className="flex items-center gap-3"><div className="grid h-9 w-9 place-items-center rounded-full bg-brand-600 text-xs font-bold text-white">{user.name.split(' ').map((p) => p[0]).join('').slice(0, 2)}</div>
          <div className="min-w-0"><p className="truncate text-sm font-semibold text-white">{user.name}</p><p className="truncate text-[11px] text-navy-300">{ROLE_LABEL[user.role]}</p></div></div>
        <button onClick={async () => { await logout(); router.replace('/login'); }} className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg border border-white/10 py-1.5 text-xs font-medium text-navy-200 hover:bg-white/10 hover:text-white">
          <LogOut className="h-3.5 w-3.5" />Sign out</button>
      </div>
    </nav>
  );

  return (
    <div className="min-h-screen lg:pl-64">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 lg:block">{sidebar}</aside>
      {open && <div className="fixed inset-0 z-40 lg:hidden"><div className="absolute inset-0 bg-navy-950/50" onClick={() => setOpen(false)} /><aside className="absolute inset-y-0 left-0 w-64">{sidebar}</aside></div>}
      <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-slate-200/80 bg-white/80 px-4 backdrop-blur lg:px-8">
        <button className="rounded-md p-1.5 text-slate-600 hover:bg-slate-100 lg:hidden" onClick={() => setOpen(!open)} aria-label="Toggle navigation">{open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}</button>
        <div className="lg:hidden"><Logo /></div>
        <div className="ml-auto flex items-center gap-3 text-xs text-slate-500">
          <span className="hidden rounded-full bg-amber-50 px-2.5 py-1 font-medium text-amber-700 ring-1 ring-amber-600/20 sm:inline">Synthetic data · Sandbox integrations</span>
          <span className="rounded-full bg-navy-50 px-2.5 py-1 font-semibold text-navy-700">{ROLE_LABEL[user.role]}</span>
        </div>
      </header>
      <main className="mx-auto max-w-[1400px] px-4 py-6 lg:px-8 lg:py-8">{allowed ? children : <div className="card p-10 text-center"><p className="font-semibold text-slate-800">Access denied</p><p className="mt-1 text-sm text-slate-500">Your role ({ROLE_LABEL[user.role]}) cannot open this section.</p></div>}</main>
    </div>
  );
}
