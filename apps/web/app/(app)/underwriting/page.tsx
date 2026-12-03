'use client';
import Link from 'next/link';
import { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Check, X } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { ago, date, humanize, money } from '@/lib/format';
import type { Claim, Quote } from '@/lib/types';
import { Alert, ApiErrorAlert, Button, Card, EmptyState, ErrorState, Field, KeyValue, Modal, PageHeader, Skeleton, StatusBadge, Table, Tabs, Tag, Textarea, toast } from '@/components/ui';
import { BreakdownView } from '@/components/BreakdownView';

function Inner() {
  const { can } = useAuth();
  const initial = useSearchParams().get('tab') === 'claims' || !can('UNDERWRITER', 'ADMIN') ? 'claims' : 'quotes';
  const [tab, setTab] = useState<'quotes' | 'claims'>(initial);
  const tabs = [...(can('UNDERWRITER', 'ADMIN') ? [{ id: 'quotes' as const, label: 'Underwriting queue' }] : []), ...(can('CLAIMS_OFFICER', 'ADMIN') ? [{ id: 'claims' as const, label: 'Claims assessment queue' }] : [])];
  return <>
    <PageHeader title="Underwriting & Assessment" description="Human decisions supported by engine referral flags. Nothing is approved automatically." />
    <Tabs tabs={tabs} value={tab} onChange={setTab} />
    {tab === 'quotes' ? <QuoteQueue /> : <ClaimsQueue />}
  </>;
}
export default function Page() { return <Suspense><Inner /></Suspense>; }

function QuoteQueue() {
  const { can } = useAuth(); const qc = useQueryClient();
  const q = useQuery({ queryKey: ['quotes', 'queue'], queryFn: () => api<Quote[]>('/quotes?status=PENDING_REVIEW&pageSize=50').then((r) => r.data) });
  const [sel, setSel] = useState<Quote | null>(null);
  const [notes, setNotes] = useState('');
  const m = useMutation({ mutationFn: (decision: 'APPROVE' | 'REJECT') => api(`/quotes/${sel!.id}/decision`, { body: { decision, notes } }),
    onSuccess: (_d, decision) => { toast(`Quote ${sel!.quoteNumber} ${decision === 'APPROVE' ? 'approved' : 'rejected'}`); setSel(null); setNotes(''); qc.invalidateQueries(); } });
  if (q.isError) return <Card><ErrorState error={q.error} retry={q.refetch} /></Card>;
  if (!q.data) return <Skeleton className="h-60" />;
  if (!q.data.length) return <Card><EmptyState title="Queue is clear" description="No quotes are awaiting underwriting." /></Card>;
  return <div className="grid gap-4 lg:grid-cols-2">{q.data.map((x) => (
    <div key={x.id} className="card p-5">
      <div className="flex items-start justify-between gap-3"><div><p className="font-mono text-xs font-semibold text-navy-800">{x.quoteNumber}</p><p className="mt-1 font-semibold text-slate-900">{x.productName}</p><p className="text-sm text-slate-500">{x.insuredName} · by {x.createdByName} · {ago(x.createdAt)}</p></div>
        <div className="text-right"><p className="tabular text-lg font-bold text-navy-950">{money(x.premium)}</p><p className="tabular text-xs text-slate-500">SI {money(x.sumInsured)}</p></div></div>
      <div className="mt-3 flex flex-wrap gap-1.5"><StatusBadge status={x.kycStatus} />{x.premiumBreakdown.referral_flags.length ? x.premiumBreakdown.referral_flags.map((f) => <Tag key={f} tone="amber"><AlertTriangle className="mr-1 h-3 w-3" />{humanize(f)}</Tag>) : <Tag tone="green">No referral flags</Tag>}</div>
      {can('UNDERWRITER') && <div className="mt-4 flex justify-end"><Button size="sm" onClick={() => setSel(x)}>Review</Button></div>}
    </div>))}
    <Modal open={!!sel} onClose={() => setSel(null)} wide title={`Underwrite ${sel?.quoteNumber}`} footer={<><Button variant="secondary" onClick={() => setSel(null)}>Close</Button>
      <Button variant="danger" icon={<X className="h-4 w-4" />} disabled={notes.trim().length < 5} loading={m.isPending && m.variables === 'REJECT'} onClick={() => m.mutate('REJECT')}>Decline</Button>
      <Button variant="success" icon={<Check className="h-4 w-4" />} disabled={notes.trim().length < 5} loading={m.isPending && m.variables === 'APPROVE'} onClick={() => m.mutate('APPROVE')}>Approve</Button></>}>
      {sel && <div className="grid gap-6 md:grid-cols-2"><div className="space-y-4">
        <KeyValue items={[['Insured', sel.insuredName], ['KYC', <StatusBadge key="k" status={sel.kycStatus} />], ['Sum insured', money(sel.sumInsured)], ['Valid until', date(sel.validUntil)]]} />
        <div><p className="label">Risk factors</p><div className="flex flex-wrap gap-1.5">{Object.entries(sel.riskFactors).map(([k, v]) => <Tag key={k}>{humanize(k)}: {String(v)}</Tag>)}</div></div>
        <div><p className="label">Coverages</p><div className="flex flex-wrap gap-1.5">{sel.coverageCodes.map((c) => <Tag key={c} tone="blue">{humanize(c)}</Tag>)}</div></div>
        {sel.kycStatus !== 'VERIFIED' && <Alert tone="warning">Identity verification has not passed — the policy cannot be issued until KYC is verified.</Alert>}
        <Field label="Underwriting notes (required, audited)"><Textarea rows={4} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Rationale for the decision…" /></Field>
        <ApiErrorAlert error={m.error} /></div><BreakdownView b={sel.premiumBreakdown} /></div>}
    </Modal></div>;
}

function ClaimsQueue() {
  const [status, setStatus] = useState('SUBMITTED');
  const q = useQuery({ queryKey: ['claims', 'queue', status], queryFn: () => api<Claim[]>(`/claims?status=${status}&pageSize=50`).then((r) => r.data) });
  return <Card bodyClass="p-0" title="Assessment queue" subtitle="Open a claim to start review, add notes and decide."
    actions={<div className="flex gap-1">{['SUBMITTED', 'UNDER_REVIEW', 'APPEALED'].map((s) => <Button key={s} size="sm" variant={status === s ? 'primary' : 'secondary'} onClick={() => setStatus(s)}>{humanize(s)}</Button>)}</div>}>
    {q.isError ? <ErrorState error={q.error} retry={q.refetch} /> : !q.data ? <div className="p-5"><Skeleton className="h-40" /></div> :
      <Table empty={!q.data.length} head={<><th className="th">Claim</th><th className="th">Insured</th><th className="th">Category</th><th className="th text-right">Claimed</th><th className="th">Age</th><th className="th">Officer</th><th className="th">Status</th></>}>
        {q.data.map((c) => <tr key={c.id} className="hover:bg-slate-50"><td className="td"><Link className="font-mono text-xs font-semibold text-brand-700 hover:underline" href={`/claims/${c.id}`}>{c.claimNumber}</Link></td>
          <td className="td">{c.insuredName}</td><td className="td">{humanize(c.category)}</td><td className="td tabular text-right">{money(c.claimedAmount)}</td><td className="td text-xs text-slate-500">{ago(c.submittedAt)}</td><td className="td text-xs">{c.officerName ?? '—'}</td><td className="td"><StatusBadge status={c.status} /></td></tr>)}
      </Table>}
  </Card>;
}
