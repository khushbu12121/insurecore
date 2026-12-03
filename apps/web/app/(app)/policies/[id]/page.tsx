'use client';
import Link from 'next/link';
import { use, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CalendarCheck, FilePlus2, RefreshCcw, SearchCheck, XCircle } from 'lucide-react';
import { api, newIdempotencyKey } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { date, dateTime, humanize, money, today } from '@/lib/format';
import type { Coverage, Product } from '@/lib/types';
import { Alert, ApiErrorAlert, Button, Card, EmptyState, ErrorState, Field, Input, KeyValue, Modal, PageHeader, Select, Spinner, StatusBadge, Table, Tag, toast } from '@/components/ui';
import { useRouter } from 'next/navigation';

interface Detail {
  id: string; policyNumber: string; status: string; sumInsured: string; premium: string; deductible: string; coverageCodes: string[]; effectiveDate: string; expiryDate: string; version: number; renewedFromId: string | null; paidOnPolicy: string;
  product: Product & { coverages: Coverage[] }; insured: { id: string; fullName: string; kycStatus: string; address: string };
  endorsements: { id: string; type: string; description: string; changes: Record<string, unknown>; premiumDelta: string; effectiveDate: string; createdAt: string }[];
  claims: { id: string; claimNumber: string; status: string; claimedAmount: string; submittedAt: string; category: string }[];
  payments: { id: string; type: string; amount: string; status: string; providerRef: string; createdAt: string }[];
}

export default function PolicyDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { can } = useAuth();
  const router = useRouter();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['policy', id], queryFn: () => api<Detail>(`/policies/${id}`).then((r) => r.data) });
  const [modal, setModal] = useState<'endorse' | 'eligibility' | 'renew' | 'cancel' | null>(null);
  if (q.isError) return <Card><ErrorState error={q.error} retry={q.refetch} /></Card>;
  if (!q.data) return <Spinner />;
  const p = q.data;
  const remaining = (Number(p.sumInsured) - Number(p.paidOnPolicy)).toFixed(2);
  const daysLeft = Math.ceil((new Date(p.expiryDate).getTime() - Date.now()) / 86400000);
  const refresh = () => { qc.invalidateQueries({ queryKey: ['policy', id] }); qc.invalidateQueries({ queryKey: ['policies'] }); };
  return (
    <>
      <Link href="/policies" className="mb-3 inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-700"><ArrowLeft className="h-3.5 w-3.5" />All policies</Link>
      <PageHeader title={p.policyNumber} description={`${p.product.name} · ${p.insured.fullName}`} actions={<>
        <StatusBadge status={p.status} className="mr-2 text-xs" />
        <Button variant="secondary" icon={<SearchCheck className="h-4 w-4" />} onClick={() => setModal('eligibility')}>Check eligibility</Button>
        {can('AGENT', 'UNDERWRITER', 'ADMIN') && p.status === 'ACTIVE' && <Button variant="secondary" icon={<FilePlus2 className="h-4 w-4" />} onClick={() => setModal('endorse')}>Endorse</Button>}
        {can('POLICYHOLDER', 'AGENT', 'ADMIN') && p.status !== 'CANCELLED' && <Button icon={<RefreshCcw className="h-4 w-4" />} onClick={() => setModal('renew')}>Renew</Button>}
        {can('ADMIN') && p.status === 'ACTIVE' && <Button variant="danger" icon={<XCircle className="h-4 w-4" />} onClick={() => setModal('cancel')}>Cancel</Button>}
      </>} />
      <div className="grid gap-6 xl:grid-cols-3">
        <Card title="Policy summary" className="xl:col-span-2">
          <KeyValue cols={4} items={[['Sum insured', money(p.sumInsured)], ['Annual premium', money(p.premium)], ['Deductible', money(p.deductible)], ['Remaining aggregate', money(remaining)],
            ['Effective', date(p.effectiveDate)], ['Expiry', <span key="e">{date(p.expiryDate)}{p.status === 'ACTIVE' && <span className={`ml-2 text-[11px] ${daysLeft <= 30 ? 'text-amber-600' : 'text-slate-400'}`}>{daysLeft}d left</span>}</span>],
            ['Insured KYC', <StatusBadge key="k" status={p.insured.kycStatus} />], ['Version', `v${p.version}${p.renewedFromId ? ' · renewal' : ''}`]]} />
          <div className="mt-6"><p className="label">Coverage on this policy</p>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">{p.product.coverages.map((c) => { const on = p.coverageCodes.includes(c.code); return (
              <div key={c.code} className={`rounded-lg border p-3 ${on ? 'border-emerald-200 bg-emerald-50/50' : 'border-dashed border-slate-200 opacity-60'}`}>
                <div className="flex items-center justify-between"><span className="text-sm font-medium text-slate-800">{c.name}</span>{on ? <Tag tone="green">Covered</Tag> : <Tag>Not selected</Tag>}</div>
                <p className="mt-0.5 text-xs text-slate-500">Limit {Number(c.limitPct)}% of sum insured · {c.description}</p></div>); })}</div></div>
        </Card>
        <Card title="Exclusions" subtitle="Claims arising from these are not payable">
          <ul className="space-y-2 text-sm text-slate-600">{p.product.exclusions.map((e) => <li key={e} className="flex gap-2"><XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />{e}</li>)}</ul>
        </Card>
      </div>
      <div className="mt-6 grid gap-6 xl:grid-cols-2">
        <Card title="Claims on this policy" bodyClass="p-0">{p.claims.length === 0 ? <EmptyState title="No claims" /> :
          <Table head={<><th className="th">Claim</th><th className="th">Category</th><th className="th text-right">Amount</th><th className="th">Status</th></>}>
            {p.claims.map((c) => <tr key={c.id} className="hover:bg-slate-50"><td className="td"><Link className="font-mono text-xs font-semibold text-brand-700 hover:underline" href={`/claims/${c.id}`}>{c.claimNumber}</Link></td><td className="td">{humanize(c.category)}</td><td className="td tabular text-right">{money(c.claimedAmount)}</td><td className="td"><StatusBadge status={c.status} /></td></tr>)}
          </Table>}</Card>
        <Card title="Endorsements" bodyClass="p-0">{p.endorsements.length === 0 ? <EmptyState title="No endorsements" description="Mid-term changes appear here with their pro-rata premium." /> :
          <ul className="divide-y divide-slate-100">{p.endorsements.map((e) => <li key={e.id} className="flex items-center justify-between px-5 py-3"><div><p className="text-sm font-medium text-slate-800">{humanize(e.type)}</p><p className="text-xs text-slate-500">Effective {date(e.effectiveDate)} · {JSON.stringify(e.changes).replace(/[{}"]/g, ' ').slice(0, 80)}</p></div><span className="tabular text-sm font-semibold">{Number(e.premiumDelta) >= 0 ? '+' : ''}{money(e.premiumDelta)}</span></li>)}</ul>}</Card>
      </div>
      <Card title="Premium payments" className="mt-6" bodyClass="p-0">
        <Table empty={!p.payments.length} head={<><th className="th">Date</th><th className="th">Type</th><th className="th text-right">Amount</th><th className="th">Provider ref (sandbox)</th><th className="th">Status</th></>}>
          {p.payments.map((x) => <tr key={x.id}><td className="td text-xs">{dateTime(x.createdAt)}</td><td className="td">{humanize(x.type)}</td><td className="td tabular text-right">{money(x.amount)}</td><td className="td font-mono text-xs text-slate-500">{x.providerRef}</td><td className="td"><StatusBadge status={x.status} /></td></tr>)}
        </Table>
      </Card>
      {modal === 'eligibility' && <EligibilityModal p={p} onClose={() => setModal(null)} />}
      {modal === 'endorse' && <EndorseModal p={p} onClose={() => setModal(null)} onDone={refresh} />}
      {modal === 'renew' && <RenewModal p={p} onClose={() => setModal(null)} onDone={(newId) => { refresh(); router.push(`/policies/${newId}`); }} />}
      {modal === 'cancel' && <CancelModal p={p} onClose={() => setModal(null)} onDone={refresh} />}
    </>
  );
}

function EligibilityModal({ p, onClose }: { p: Detail; onClose: () => void }) {
  const [incidentDate, setD] = useState(today()); const [category, setC] = useState(p.coverageCodes[0]); const [amount, setA] = useState('10000');
  const m = useMutation({ mutationFn: () => api<{ eligible: boolean; reasons: string[]; rule_version: string }>(`/policies/${p.id}/eligibility?incidentDate=${incidentDate}&category=${category}&amount=${amount}`).then((r) => r.data) });
  return <Modal open onClose={onClose} title="Claim eligibility check" footer={<><Button variant="secondary" onClick={onClose}>Close</Button><Button loading={m.isPending} onClick={() => m.mutate()}>Check</Button></>}>
    <div className="space-y-4"><p className="text-sm text-slate-500">Validates effective dates, coverage, waiting periods, notification window and remaining sum insured using the rule engine.</p>
      <div className="grid gap-4 sm:grid-cols-3"><Field label="Incident date"><Input type="date" value={incidentDate} onChange={(e) => setD(e.target.value)} /></Field>
        <Field label="Category"><Select value={category} onChange={(e) => setC(e.target.value)}>{p.product.claimCategories.map((c) => <option key={c} value={c}>{humanize(c)}</option>)}</Select></Field>
        <Field label="Amount (₹)"><Input value={amount} onChange={(e) => setA(e.target.value)} /></Field></div>
      <ApiErrorAlert error={m.error} />
      {m.data && (m.data.eligible ? <Alert tone="success"><b>Eligible.</b> A claim with these details can be submitted (rules v{m.data.rule_version}).</Alert> :
        <Alert tone="warning"><b>Not eligible</b><ul className="mt-1 list-disc pl-5">{m.data.reasons.map((r) => <li key={r}>{r}</li>)}</ul></Alert>)}</div>
  </Modal>;
}

function EndorseModal({ p, onClose, onDone }: { p: Detail; onClose: () => void; onDone: () => void }) {
  const [type, setType] = useState<'SUM_INSURED_CHANGE' | 'ADD_COVERAGE' | 'ADDRESS_CHANGE'>('ADD_COVERAGE');
  const [val, setVal] = useState('');
  const avail = p.product.coverages.filter((c) => !p.coverageCodes.includes(c.code));
  const m = useMutation({
    mutationFn: () => api<{ endorsement: { premiumDelta: string } }>(`/policies/${p.id}/endorsements`, { body: { type, version: p.version, ...(type === 'SUM_INSURED_CHANGE' ? { newSumInsured: val } : type === 'ADD_COVERAGE' ? { coverageCode: val || avail[0]?.code } : { address: val }) } }).then((r) => r.data),
    onSuccess: (r) => { toast(`Endorsement applied · premium delta ${money(r.endorsement.premiumDelta)}`); onDone(); onClose(); },
  });
  return <Modal open onClose={onClose} title="Endorse policy" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={m.isPending} onClick={() => m.mutate()}>Apply endorsement</Button></>}>
    <div className="space-y-4"><ApiErrorAlert error={m.error} />
      <Field label="Endorsement type"><Select value={type} onChange={(e) => { setType(e.target.value as typeof type); setVal(''); }}><option value="ADD_COVERAGE">Add coverage</option><option value="SUM_INSURED_CHANGE">Change sum insured</option><option value="ADDRESS_CHANGE">Change address</option></Select></Field>
      {type === 'ADD_COVERAGE' && (avail.length ? <Field label="Coverage"><Select value={val || avail[0].code} onChange={(e) => setVal(e.target.value)}>{avail.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}</Select></Field> : <Alert tone="info">All available coverages are already on this policy.</Alert>)}
      {type === 'SUM_INSURED_CHANGE' && <Field label="New sum insured (₹)" hint={`${money(p.product.minSumInsured)} – ${money(p.product.maxSumInsured)}`}><Input value={val} onChange={(e) => setVal(e.target.value)} placeholder={p.sumInsured} /></Field>}
      {type === 'ADDRESS_CHANGE' && <Field label="New address"><Input value={val} onChange={(e) => setVal(e.target.value)} placeholder={p.insured.address} /></Field>}
      <p className="text-xs text-slate-500">Premium difference is pro-rated for the remaining days by the engine. Optimistic locking (v{p.version}) prevents conflicting edits.</p></div>
  </Modal>;
}

function RenewModal({ p, onClose, onDone }: { p: Detail; onClose: () => void; onDone: (id: string) => void }) {
  const [key] = useState(() => newIdempotencyKey('renew'));
  const m = useMutation({ mutationFn: () => api<{ id: string; policyNumber: string; premium: string }>(`/policies/${p.id}/renew`, { method: 'POST', idempotencyKey: key }).then((r) => r.data), onSuccess: (r) => { toast(`Renewed as ${r.policyNumber} · ${money(r.premium)}`); onDone(r.id); } });
  return <Modal open onClose={onClose} title="Renew policy" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button icon={<CalendarCheck className="h-4 w-4" />} loading={m.isPending} onClick={() => m.mutate()}>Renew & collect premium</Button></>}>
    <div className="space-y-3 text-sm text-slate-600"><ApiErrorAlert error={m.error} /><p>Renewal opens 60 days before expiry and stays open for a 30-day grace period. The premium is re-rated with the current rule version and this policy&apos;s claims history (no-claim discount may change).</p>
      <p>Current expiry: <b>{date(p.expiryDate)}</b>. New term starts the day after.</p></div></Modal>;
}

function CancelModal({ p, onClose, onDone }: { p: Detail; onClose: () => void; onDone: () => void }) {
  const [reason, setR] = useState('');
  const m = useMutation({ mutationFn: () => api(`/policies/${p.id}/cancel`, { body: { reason } }), onSuccess: () => { toast('Policy cancelled'); onDone(); onClose(); } });
  return <Modal open onClose={onClose} title="Cancel policy" footer={<><Button variant="secondary" onClick={onClose}>Back</Button><Button variant="danger" loading={m.isPending} onClick={() => m.mutate()}>Cancel policy</Button></>}>
    <div className="space-y-3"><ApiErrorAlert error={m.error} /><Field label="Reason (audited)"><Input value={reason} onChange={(e) => setR(e.target.value)} /></Field></div></Modal>;
}
