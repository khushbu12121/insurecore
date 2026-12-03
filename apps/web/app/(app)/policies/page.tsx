'use client';
import Link from 'next/link';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { api } from '@/lib/api';
import { date, humanize, money } from '@/lib/format';
import type { Policy } from '@/lib/types';
import { Card, ErrorState, Input, PageHeader, Pagination, Select, Skeleton, StatusBadge, Table } from '@/components/ui';

export default function PoliciesPage() {
  const [page, setPage] = useState(1); const [status, setStatus] = useState(''); const [q, setQ] = useState(''); const [term, setTerm] = useState('');
  const r = useQuery({ queryKey: ['policies', page, status, term], queryFn: () => api<Policy[]>(`/policies?page=${page}&pageSize=15${status ? `&status=${status}` : ''}${term ? `&q=${encodeURIComponent(term)}` : ''}`) });
  const soon = (d: string) => (new Date(d).getTime() - Date.now()) / 86400000 <= 30;
  return (
    <>
      <PageHeader title="Policies" description="Issued policies with coverage, term dates and status. Open a policy to renew, endorse or check claim eligibility." />
      <Card bodyClass="p-0">
        <form className="flex flex-wrap items-center gap-3 border-b border-slate-100 p-4" onSubmit={(e) => { e.preventDefault(); setTerm(q); setPage(1); }}>
          <div className="relative min-w-[240px] flex-1"><Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" /><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search policy number or insured name…" className="pl-9" aria-label="Search policies" /></div>
          <Select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} className="w-40" aria-label="Status filter"><option value="">All statuses</option><option value="ACTIVE">Active</option><option value="EXPIRED">Expired</option><option value="CANCELLED">Cancelled</option></Select>
        </form>
        {r.isError ? <ErrorState error={r.error} retry={r.refetch} /> : !r.data ? <div className="p-5"><Skeleton className="h-60" /></div> : <>
          <Table empty={!r.data.data.length} head={<><th className="th">Policy</th><th className="th">Insured</th><th className="th">Product</th><th className="th text-right">Sum insured</th><th className="th text-right">Premium</th><th className="th">Term</th><th className="th">Status</th></>}>
            {r.data.data.map((p) => (
              <tr key={p.id} className="cursor-pointer hover:bg-slate-50/60">
                <td className="td"><Link href={`/policies/${p.id}`} className="font-mono text-xs font-semibold text-brand-700 hover:underline">{p.policyNumber}</Link></td>
                <td className="td">{p.insuredName}</td><td className="td"><span className="block">{p.productName}</span><span className="text-[11px] text-slate-400">{humanize(p.category)}</span></td>
                <td className="td tabular text-right">{money(p.sumInsured)}</td><td className="td tabular text-right">{money(p.premium)}</td>
                <td className="td text-xs"><span className="block text-slate-600">{date(p.effectiveDate)} → {date(p.expiryDate)}</span>{p.status === 'ACTIVE' && soon(p.expiryDate) && <span className="text-[11px] font-semibold text-amber-600">Renewal due</span>}</td>
                <td className="td"><StatusBadge status={p.status} /></td>
              </tr>))}
          </Table><Pagination meta={r.data.meta} onPage={setPage} /></>}
      </Card>
    </>
  );
}
