'use client';
import Link from 'next/link';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertOctagon, Banknote, CircleDollarSign, HandCoins, RotateCcw, Timer } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { dateTime, humanize, money } from '@/lib/format';
import type { Claim, Payment } from '@/lib/types';
import { Button, Card, ErrorState, PageHeader, Pagination, Select, Skeleton, Stat, StatusBadge, Table, toast } from '@/components/ui';
import { MoneyArea } from '@/components/charts';

interface Summary { premiumRevenue: string; settlementsPaid: string; settlementsPaidCount: number; payoutsInFlight: number; payoutsFailed: number; awaitingSettlement: { count: number; amount: string }; monthly: { month: string; premium: string; settlements: string }[] }

export default function FinancePage() {
  const { can } = useAuth(); const qc = useQueryClient();
  const s = useQuery({ queryKey: ['finance', 'summary'], queryFn: () => api<Summary>('/payments/summary').then((r) => r.data) });
  const awaiting = useQuery({ queryKey: ['claims', 'APPROVED'], queryFn: () => api<Claim[]>('/claims?status=APPROVED&pageSize=50').then((r) => r.data) });
  const [page, setPage] = useState(1); const [status, setStatus] = useState(''); const [type, setType] = useState('');
  const pays = useQuery({ queryKey: ['payments', page, status, type], queryFn: () => api<Payment[]>(`/payments?page=${page}&pageSize=12${status ? `&status=${status}` : ''}${type ? `&type=${type}` : ''}`) });
  const retry = useMutation({ mutationFn: (id: string) => api<Payment>(`/payments/${id}/retry`, { method: 'POST' }).then((r) => r.data),
    onSuccess: (p) => { toast(p.status === 'FAILED' ? `Retry failed: ${p.failureReason}` : 'Payout re-dispatched', p.status === 'FAILED' ? 'error' : 'success'); qc.invalidateQueries(); }, onError: (e: Error) => toast(e.message, 'error') });
  return <>
    <PageHeader title="Settlements & Finance" description="Premium income, claim payouts and payment status. All payments run through the sandbox gateway." />
    {s.isError ? <Card><ErrorState error={s.error} retry={s.refetch} /></Card> : <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      {!s.data ? [1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-[92px]" />) : <>
        <Stat label="Premium revenue" value={money(s.data.premiumRevenue)} icon={<CircleDollarSign className="h-5 w-5" />} tone="blue" />
        <Stat label="Claims paid" value={money(s.data.settlementsPaid)} hint={`${s.data.settlementsPaidCount} settlements`} icon={<HandCoins className="h-5 w-5" />} tone="green" />
        <Stat label="Awaiting settlement" value={money(s.data.awaitingSettlement.amount)} hint={`${s.data.awaitingSettlement.count} approved claims`} icon={<Timer className="h-5 w-5" />} tone="amber" />
        <Stat label="Payouts in flight / failed" value={`${s.data.payoutsInFlight} / ${s.data.payoutsFailed}`} icon={<AlertOctagon className="h-5 w-5" />} tone={s.data.payoutsFailed ? 'rose' : 'navy'} />
      </>}</div>}
    <div className="mt-6 grid gap-6 xl:grid-cols-5">
      <Card title="Premium vs claims paid" subtitle="Last 12 months" className="xl:col-span-3">{s.data ? <MoneyArea data={s.data.monthly} /> : <Skeleton className="h-64" />}</Card>
      <Card title="Approved — awaiting settlement" className="xl:col-span-2" bodyClass="p-0">
        {!awaiting.data ? <div className="p-5"><Skeleton className="h-40" /></div> : <Table empty={!awaiting.data.length} head={<><th className="th">Claim</th><th className="th text-right">Payable</th><th className="th" /></>}>
          {awaiting.data.map((c) => <tr key={c.id}><td className="td"><span className="block font-mono text-xs font-semibold">{c.claimNumber}</span><span className="text-xs text-slate-500">{c.insuredName}</span></td><td className="td tabular text-right font-semibold">{money(c.payableAmount)}</td>
            <td className="td text-right">{can('FINANCE_OFFICER') && <Link href={`/claims/${c.id}`}><Button size="sm" icon={<Banknote className="h-3.5 w-3.5" />}>Settle</Button></Link>}</td></tr>)}</Table>}
      </Card>
    </div>
    <Card className="mt-6" title="Payment ledger" bodyClass="p-0" actions={<>
      <Select value={type} onChange={(e) => { setType(e.target.value); setPage(1); }} className="w-40 py-1.5 text-xs" aria-label="Type"><option value="">All types</option><option value="PREMIUM">Premium</option><option value="CLAIM_SETTLEMENT">Claim settlement</option></Select>
      <Select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} className="w-36 py-1.5 text-xs" aria-label="Status"><option value="">All statuses</option>{['PENDING', 'PROCESSING', 'SUCCEEDED', 'FAILED'].map((x) => <option key={x} value={x}>{humanize(x)}</option>)}</Select></>}>
      {pays.isError ? <ErrorState error={pays.error} /> : !pays.data ? <div className="p-5"><Skeleton className="h-40" /></div> : <>
        <Table empty={!pays.data.data.length} head={<><th className="th">Date</th><th className="th">Type</th><th className="th">Reference</th><th className="th text-right">Amount</th><th className="th">Provider ref (sandbox)</th><th className="th">Status</th><th className="th" /></>}>
          {pays.data.data.map((p) => <tr key={p.id}><td className="td text-xs">{dateTime(p.createdAt)}</td><td className="td">{humanize(p.type)}</td>
            <td className="td"><span className="block font-mono text-xs">{p.claimNumber ?? p.policyNumber}</span><span className="text-xs text-slate-500">{p.insuredName}</span></td>
            <td className="td tabular text-right font-medium">{money(p.amount)}</td><td className="td font-mono text-[11px] text-slate-500">{p.providerRef ?? '—'}{p.failureReason && <span className="block font-sans text-rose-600">{p.failureReason}</span>}</td>
            <td className="td"><StatusBadge status={p.status} /></td>
            <td className="td text-right">{p.status === 'FAILED' && can('FINANCE_OFFICER') && <Button size="sm" variant="secondary" icon={<RotateCcw className="h-3.5 w-3.5" />} loading={retry.isPending && retry.variables === p.id} onClick={() => retry.mutate(p.id)}>Retry</Button>}</td></tr>)}
        </Table><Pagination meta={pays.data.meta} onPage={setPage} /></>}
    </Card>
  </>;
}
