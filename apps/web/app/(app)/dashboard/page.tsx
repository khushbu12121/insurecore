'use client';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Activity, AlertCircle, BadgeCheck, CircleDollarSign, Clock, FileCheck2, FileText, HandCoins, ShieldCheck, XCircle } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { ago, humanize, money } from '@/lib/format';
import { Button, Card, EmptyState, ErrorState, PageHeader, Skeleton, Stat } from '@/components/ui';
import { ClaimsTrend, Donut, HBar } from '@/components/charts';

interface Summary {
  role: string;
  policies: { total: number; active: number; expired: number };
  quotes: { total: number; pending: number; approved: number };
  claims: null | { total: number; pending: number; approved: number; rejected: number; byStatus: { status: string; count: number }[]; byCategory: { category: string; count: number }[]; trend: { month: string; submitted: number; approved: number; rejected: number }[] };
  finance: { premiumRevenue: string; totalSettlements: string; settlementCount: number };
  recentActivity: { id: string; action: string; entityType: string; createdAt: string; actorName: string | null }[];
}

const GREETING: Record<string, string> = {
  POLICYHOLDER: 'Your policies, quotes and claims at a glance.', AGENT: 'Your client book — quotes, policies and open claims.',
  UNDERWRITER: 'Quotes awaiting your underwriting decision.', CLAIMS_OFFICER: 'Claims pipeline and assessment workload.',
  FINANCE_OFFICER: 'Premium income, settlements and payouts.', ADMIN: 'Platform-wide operations overview.',
};

export default function DashboardPage() {
  const { user } = useAuth();
  const q = useQuery({ queryKey: ['dashboard'], queryFn: () => api<Summary>('/dashboard/summary').then((r) => r.data) });
  const d = q.data;
  return (
    <>
      <PageHeader title={`Welcome back, ${user?.name.split(' ')[0]}`} description={GREETING[user!.role]}
        actions={<>
          {['POLICYHOLDER', 'AGENT'].includes(user!.role) && <Link href="/products"><Button variant="secondary">Get a quote</Button></Link>}
          {['POLICYHOLDER', 'AGENT'].includes(user!.role) && <Link href="/claims?new=1"><Button>File a claim</Button></Link>}
          {user!.role === 'UNDERWRITER' && <Link href="/underwriting"><Button>Open quote queue</Button></Link>}
          {user!.role === 'CLAIMS_OFFICER' && <Link href="/underwriting?tab=claims"><Button>Open assessment queue</Button></Link>}
          {user!.role === 'FINANCE_OFFICER' && <Link href="/finance"><Button>Settlements</Button></Link>}
        </>} />
      {q.isError ? <Card><ErrorState error={q.error} retry={q.refetch} /></Card> : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {!d ? Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-[92px]" />) : <>
              <Stat label="Total policies" value={d.policies.total} icon={<FileText className="h-5 w-5" />} hint={`${d.policies.expired} expired`} />
              <Stat label="Active policies" value={d.policies.active} icon={<BadgeCheck className="h-5 w-5" />} tone="green" />
              <Stat label="Pending quotes" value={d.quotes.pending} icon={<Clock className="h-5 w-5" />} tone="amber" hint={`${d.quotes.total} quotes total`} />
              <Stat label={user!.role === 'POLICYHOLDER' ? 'Premiums paid' : 'Premium revenue'} value={money(d.finance.premiumRevenue)} icon={<CircleDollarSign className="h-5 w-5" />} tone="blue" />
              {d.claims && <>
                <Stat label="Total claims" value={d.claims.total} icon={<ShieldCheck className="h-5 w-5" />} tone="violet" />
                <Stat label="Pending claims" value={d.claims.pending} icon={<AlertCircle className="h-5 w-5" />} tone="amber" hint="Submitted, in review or appealed" />
                <Stat label="Approved / Rejected" value={<span>{d.claims.approved} <span className="text-slate-300">/</span> {d.claims.rejected}</span>} icon={<FileCheck2 className="h-5 w-5" />} tone="green" />
                <Stat label={user!.role === 'POLICYHOLDER' ? 'Claims paid to you' : 'Total settlements'} value={money(d.finance.totalSettlements)} icon={<HandCoins className="h-5 w-5" />} hint={`${d.finance.settlementCount} payouts completed`} />
              </>}
              {!d.claims && <>
                <Stat label="Approved quotes" value={d.quotes.approved} icon={<FileCheck2 className="h-5 w-5" />} tone="green" />
                <Stat label="Quotes total" value={d.quotes.total} icon={<XCircle className="h-5 w-5" />} />
              </>}
            </>}
          </div>
          {d?.claims && (
            <div className="mt-6 grid gap-6 xl:grid-cols-3">
              <Card title="Claims analytics" subtitle="Submitted vs decided — last 6 months" className="xl:col-span-2">
                {d.claims.trend.length ? <ClaimsTrend data={d.claims.trend} /> : <EmptyState title="No claims yet" />}
              </Card>
              <Card title="Claims by status">{d.claims.byStatus.length ? <Donut data={d.claims.byStatus.map((s) => ({ name: s.status, value: s.count }))} height={180} /> : <EmptyState title="No claims yet" />}</Card>
            </div>
          )}
          <div className="mt-6 grid gap-6 xl:grid-cols-3">
            {d?.claims && <Card title="Claims by category" className="xl:col-span-2">{d.claims.byCategory.length ? <HBar data={d.claims.byCategory.map((c) => ({ name: c.category, value: c.count })).sort((a, b) => b.value - a.value)} /> : <EmptyState title="No claims yet" />}</Card>}
            <Card title="Recent activity" subtitle="From the immutable audit trail" className={d?.claims ? '' : 'xl:col-span-3'} bodyClass="p-0">
              {!d ? <div className="space-y-3 p-5">{[1, 2, 3].map((i) => <Skeleton key={i} className="h-8" />)}</div> : d.recentActivity.length === 0 ? <EmptyState title="No activity yet" /> :
                <ul className="divide-y divide-slate-100">{d.recentActivity.map((a) => (
                  <li key={a.id} className="flex items-start gap-3 px-5 py-3"><div className="mt-0.5 rounded-md bg-navy-50 p-1.5"><Activity className="h-3.5 w-3.5 text-navy-600" /></div>
                    <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium text-slate-800">{humanize(a.action)}</p><p className="text-xs text-slate-500">{a.actorName ?? 'System'} · {a.entityType}</p></div>
                    <span className="shrink-0 text-[11px] text-slate-400">{ago(a.createdAt)}</span></li>))}</ul>}
            </Card>
          </div>
        </>
      )}
    </>
  );
}
