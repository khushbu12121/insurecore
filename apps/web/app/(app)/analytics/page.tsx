'use client';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Activity, Clock, Gauge, Hourglass, Info, Percent } from 'lucide-react';
import { api } from '@/lib/api';
import { humanize, money } from '@/lib/format';
import { Alert, Card, EmptyState, ErrorState, PageHeader, Skeleton, Stat, Table, Tabs, Tag } from '@/components/ui';
import { Donut, HBar, VolumeLine } from '@/components/charts';

interface A {
  disclaimer: string; dataset?: { synthetic: boolean; size: number };
  volumes: { total: number; by_status: Record<string, number>; by_month: { month: string; count: number }[] };
  rates: { approval_rate: number | null; rejection_rate: number | null; decided: number };
  processing_time_days: { avg_decision: number | null; median_decision: number | null; avg_settlement: number | null };
  pending: { count: number; oldest_days: number | null; over_14_days: number };
  categories: { category: string; count: number; approved: number; rejected: number; approval_rate: number | null; total_claimed: string; total_payable: string; avg_claimed: string; flagged: number; risk_level: string }[];
  anomalies: { count: number; top: { claim_id: string; claim_number: string; category: string; claimed_amount: string; status: string; reasons: string[]; score: number }[] };
}
const pct = (v: number | null) => (v === null ? '—' : `${(v * 100).toFixed(1)}%`);

export default function AnalyticsPage() {
  const [src, setSrc] = useState<'live' | 'synthetic'>('live');
  const q = useQuery({ queryKey: ['analytics', src], queryFn: () => api<A>(src === 'live' ? '/analytics/claims' : '/analytics/synthetic?n=1500').then((r) => r.data) });
  const d = q.data;
  return <>
    <PageHeader title="Claims Analytics" description="Volumes, decision rates, processing times, anomaly indicators and category risk — computed by the FastAPI analytics service." />
    <Tabs value={src} onChange={setSrc} tabs={[{ id: 'live', label: 'Live portfolio' }, { id: 'synthetic', label: 'Synthetic dataset (1,500 claims)' }]} />
    <div className="mb-5"><Alert tone="info"><span className="flex items-start gap-2"><Info className="mt-0.5 h-4 w-4 shrink-0" />{d?.disclaimer ?? 'Decision-support indicators only. No underwriting or claim decision is made automatically.'}</span></Alert></div>
    {q.isError ? <Card><ErrorState error={q.error} retry={q.refetch} /></Card> : !d ? <div className="grid gap-4 sm:grid-cols-3">{[1, 2, 3].map((i) => <Skeleton key={i} className="h-24" />)}</div> : <>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <Stat label="Claim volume" value={d.volumes.total} icon={<Activity className="h-5 w-5" />} />
        <Stat label="Approval rate" value={pct(d.rates.approval_rate)} hint={`${d.rates.decided} decided`} icon={<Percent className="h-5 w-5" />} tone="green" />
        <Stat label="Rejection rate" value={pct(d.rates.rejection_rate)} icon={<Gauge className="h-5 w-5" />} tone="rose" />
        <Stat label="Avg. decision time" value={d.processing_time_days.avg_decision === null ? '—' : `${d.processing_time_days.avg_decision} days`} hint={`median ${d.processing_time_days.median_decision ?? '—'}d · settle ${d.processing_time_days.avg_settlement ?? '—'}d`} icon={<Clock className="h-5 w-5" />} tone="blue" />
        <Stat label="Pending claims" value={d.pending.count} hint={`${d.pending.over_14_days} older than 14 days`} icon={<Hourglass className="h-5 w-5" />} tone="amber" />
      </div>
      <div className="mt-6 grid gap-6 xl:grid-cols-3">
        <Card title="Claim volume by month" className="xl:col-span-2">{d.volumes.by_month.length ? <VolumeLine data={d.volumes.by_month} /> : <EmptyState title="No data" />}</Card>
        <Card title="Status mix"><Donut data={Object.entries(d.volumes.by_status).map(([name, value]) => ({ name, value }))} height={180} /></Card>
      </div>
      <div className="mt-6 grid gap-6 xl:grid-cols-3">
        <Card title="Claims by category">{<HBar data={d.categories.map((c) => ({ name: c.category, value: c.count })).sort((a, b) => b.value - a.value)} height={Math.max(200, d.categories.length * 34)} />}</Card>
        <Card title="Risk report by category" className="xl:col-span-2" bodyClass="p-0">
          <Table head={<><th className="th">Category</th><th className="th text-right">Claims</th><th className="th text-right">Approval</th><th className="th text-right">Avg claimed</th><th className="th text-right">Total payable</th><th className="th text-right">Flagged</th><th className="th">Risk</th></>}>
            {d.categories.map((c) => <tr key={c.category}><td className="td font-medium">{humanize(c.category)}</td><td className="td tabular text-right">{c.count}</td><td className="td tabular text-right">{pct(c.approval_rate)}</td>
              <td className="td tabular text-right">{money(c.avg_claimed)}</td><td className="td tabular text-right">{money(c.total_payable)}</td><td className="td tabular text-right">{c.flagged}</td>
              <td className="td"><Tag tone={c.risk_level === 'HIGH' ? 'rose' : c.risk_level === 'MEDIUM' ? 'amber' : c.risk_level === 'LOW' ? 'green' : 'slate'}>{humanize(c.risk_level)}</Tag></td></tr>)}
          </Table></Card>
      </div>
      <Card title={`Anomaly indicators (${d.anomalies.count} flagged)`} subtitle="Ranked by indicator score — for human review only" className="mt-6" bodyClass="p-0">
        <Table empty={!d.anomalies.top.length} head={<><th className="th">Claim</th><th className="th">Category</th><th className="th text-right">Amount</th><th className="th">Indicators</th><th className="th text-right">Score</th></>}>
          {d.anomalies.top.slice(0, 15).map((a) => <tr key={a.claim_id}><td className="td font-mono text-xs font-semibold">{a.claim_number}</td><td className="td">{humanize(a.category)}</td><td className="td tabular text-right">{money(a.claimed_amount)}</td>
            <td className="td"><div className="flex flex-wrap gap-1">{a.reasons.map((r) => <Tag key={r} tone="amber">{r}</Tag>)}</div></td><td className="td tabular text-right font-semibold">{a.score}</td></tr>)}
        </Table></Card>
    </>}
  </>;
}
