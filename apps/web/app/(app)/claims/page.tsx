'use client';
import Link from 'next/link';
import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Plus, Search } from 'lucide-react';
import { api, newIdempotencyKey } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { date, humanize, money, today } from '@/lib/format';
import type { Claim, Policy } from '@/lib/types';
import { ApiErrorAlert, Button, Card, ErrorState, Field, Input, Modal, PageHeader, Pagination, Select, Skeleton, StatusBadge, Table, Textarea, toast } from '@/components/ui';

const STATUSES = ['SUBMITTED', 'UNDER_REVIEW', 'APPROVED', 'REJECTED', 'APPEALED', 'SETTLEMENT_PENDING', 'SETTLED'];

function ClaimsInner() {
  const { can } = useAuth();
  const params = useSearchParams();
  const [page, setPage] = useState(1); const [status, setStatus] = useState(params.get('status') ?? ''); const [q, setQ] = useState(''); const [term, setTerm] = useState('');
  const [creating, setCreating] = useState(false);
  useEffect(() => { if (params.get('new') && can('POLICYHOLDER', 'AGENT')) setCreating(true); }, [params, can]);
  const r = useQuery({ queryKey: ['claims', page, status, term], queryFn: () => api<Claim[]>(`/claims?page=${page}&pageSize=15${status ? `&status=${status}` : ''}${term ? `&q=${encodeURIComponent(term)}` : ''}`) });
  return (
    <>
      <PageHeader title="Claims & Appeals" description="Submitted → Under review → Approved / Rejected → Settlement pending → Settled. Rejections can be appealed within 30 days."
        actions={can('POLICYHOLDER', 'AGENT') && <Button icon={<Plus className="h-4 w-4" />} onClick={() => setCreating(true)}>File a claim</Button>} />
      <div className="mb-4 flex flex-wrap gap-2">{['', ...STATUSES].map((s) => (
        <button key={s || 'all'} onClick={() => { setStatus(s); setPage(1); }} className={`rounded-full px-3 py-1 text-xs font-medium ring-1 transition ${status === s ? 'bg-navy-900 text-white ring-navy-900' : 'bg-white text-slate-600 ring-slate-200 hover:bg-slate-50'}`}>{s ? humanize(s) : 'All'}</button>))}</div>
      <Card bodyClass="p-0">
        <form className="border-b border-slate-100 p-4" onSubmit={(e) => { e.preventDefault(); setTerm(q); setPage(1); }}>
          <div className="relative max-w-md"><Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" /><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search claim no., policy no. or insured…" className="pl-9" aria-label="Search claims" /></div>
        </form>
        {r.isError ? <ErrorState error={r.error} retry={r.refetch} /> : !r.data ? <div className="p-5"><Skeleton className="h-60" /></div> : <>
          <Table empty={!r.data.data.length} head={<><th className="th">Claim</th><th className="th">Policy / insured</th><th className="th">Category</th><th className="th">Incident</th><th className="th text-right">Claimed</th><th className="th text-right">Payable</th><th className="th">Officer</th><th className="th">Status</th></>}>
            {r.data.data.map((c) => (
              <tr key={c.id} className="hover:bg-slate-50/60">
                <td className="td"><Link href={`/claims/${c.id}`} className="font-mono text-xs font-semibold text-brand-700 hover:underline">{c.claimNumber}</Link><span className="block text-[11px] text-slate-400">{date(c.submittedAt)}</span></td>
                <td className="td"><span className="block font-mono text-xs">{c.policyNumber}</span><span className="text-xs text-slate-500">{c.insuredName}</span></td>
                <td className="td">{humanize(c.category)}</td><td className="td text-xs">{date(c.incidentDate)}</td>
                <td className="td tabular text-right">{money(c.claimedAmount)}</td><td className="td tabular text-right font-medium">{money(c.payableAmount)}</td>
                <td className="td text-xs text-slate-500">{c.officerName ?? '—'}</td><td className="td"><StatusBadge status={c.status} /></td>
              </tr>))}
          </Table><Pagination meta={r.data.meta} onPage={setPage} /></>}
      </Card>
      {creating && <NewClaimModal onClose={() => setCreating(false)} />}
    </>
  );
}
export default function ClaimsPage() { return <Suspense><ClaimsInner /></Suspense>; }

const schema = z.object({
  policyId: z.string().min(1, 'Select a policy'), category: z.string().min(1, 'Select a category'),
  incidentDate: z.string().min(1, 'Required').refine((d) => d <= today(), 'Incident date cannot be in the future'),
  claimedAmount: z.string().regex(/^\d+(\.\d{1,2})?$/, 'Enter a valid amount').refine((v) => Number(v) > 0, 'Must be greater than zero'),
  description: z.string().trim().min(20, 'Please describe what happened (min 20 characters)').max(4000),
});
type F = z.infer<typeof schema>;

function NewClaimModal({ onClose }: { onClose: () => void }) {
  const router = useRouter(); const qc = useQueryClient();
  const [key] = useState(() => newIdempotencyKey('claim'));
  const pols = useQuery({ queryKey: ['policies', 'claimable'], queryFn: () => api<Policy[]>('/policies?pageSize=100').then((r) => r.data.filter((p) => p.status !== 'CANCELLED')) });
  const f = useForm<F>({ resolver: zodResolver(schema), defaultValues: { incidentDate: today(), policyId: '', category: '' } });
  const pol = pols.data?.find((p) => p.id === f.watch('policyId'));
  const m = useMutation({
    mutationFn: (v: F) => api<{ id: string; claimNumber: string }>('/claims', { body: v, idempotencyKey: key }).then((r) => r.data),
    onSuccess: (c) => { toast(`Claim ${c.claimNumber} submitted — please upload evidence`); qc.invalidateQueries(); router.push(`/claims/${c.id}`); },
  });
  const e = f.formState.errors;
  return (
    <Modal open onClose={onClose} title="File a claim" wide footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={m.isPending} onClick={f.handleSubmit((v) => m.mutate(v))}>Submit claim</Button></>}>
      <form className="grid gap-4 sm:grid-cols-2" onSubmit={(ev) => ev.preventDefault()}>
        <div className="sm:col-span-2"><ApiErrorAlert error={m.error} /></div>
        <Field label="Policy" error={e.policyId?.message} className="sm:col-span-2"><Select {...f.register('policyId')}><option value="">Select policy…</option>
          {pols.data?.map((p) => <option key={p.id} value={p.id}>{p.policyNumber} · {p.productName} · {p.insuredName} ({humanize(p.status)})</option>)}</Select></Field>
        <Field label="Claim category" error={e.category?.message} hint={pol ? 'Only coverages on this policy are claimable' : undefined}><Select {...f.register('category')} disabled={!pol}><option value="">Select…</option>
          {pol?.coverageCodes.map((c) => <option key={c} value={c}>{humanize(c)}</option>)}</Select></Field>
        <Field label="Incident date" error={e.incidentDate?.message} hint={pol ? `Policy period ${date(pol.effectiveDate)} – ${date(pol.expiryDate)}` : undefined}><Input type="date" max={today()} {...f.register('incidentDate')} /></Field>
        <Field label="Claimed amount (₹)" error={e.claimedAmount?.message} hint={pol ? `Sum insured ${money(pol.sumInsured)} · deductible ${money(pol.deductible)}` : undefined}><Input inputMode="decimal" {...f.register('claimedAmount')} /></Field>
        <Field label="What happened?" error={e.description?.message} className="sm:col-span-2"><Textarea rows={4} {...f.register('description')} placeholder="Describe the incident, location and any reports filed…" /></Field>
        <p className="text-xs text-slate-500 sm:col-span-2">Eligibility (policy dates, coverage, waiting periods, remaining sum insured) is validated by the rule engine on submission. Duplicate claims for the same incident are rejected.</p>
      </form>
    </Modal>
  );
}
