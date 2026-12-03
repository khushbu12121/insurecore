'use client';
import Link from 'next/link';
import { use, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Check, Download, FileText, Gavel, HandCoins, Loader2, MessageSquarePlus, PlayCircle, Scale, Trash2, Upload, X } from 'lucide-react';
import { api, download, newIdempotencyKey } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { date, dateTime, humanize, money } from '@/lib/format';
import { Alert, ApiErrorAlert, Button, Card, EmptyState, ErrorState, Field, Input, KeyValue, Modal, PageHeader, Spinner, StatusBadge, Tag, Textarea, cn, toast } from '@/components/ui';

interface ClaimDetail {
  id: string; claimNumber: string; status: string; category: string; incidentDate: string; description: string; claimedAmount: string; approvedAmount: string | null; deductibleApplied: string | null; payableAmount: string | null;
  assessmentNotes?: string | null; decisionReason: string | null; submittedAt: string; decidedAt: string | null; settledAt: string | null; officerName: string | null; assignedOfficerId: string | null;
  policy: { id: string; policyNumber: string; sumInsured: string; deductible: string; effectiveDate: string; expiryDate: string; status: string; coverageCodes: string[] };
  product: { name: string; category: string; exclusions: string[] }; insured: { fullName: string };
  events: { id: string; fromStatus: string | null; toStatus: string; note: string | null; actorName: string; actorRole: string; createdAt: string }[];
  decisions: { id: string; decision: string; amount: string | null; reason: string; decidedByName: string; ruleVersion: string | null; createdAt: string; decidedById: string }[];
  documents: { id: string; fileName: string; mimeType: string; sizeBytes: number; scanStatus: string; uploadedByName: string; createdAt: string; uploadedById: string }[];
  appeal: null | { id: string; reason: string; status: string; resolution: string | null; createdAt: string };
  payment: null | { id: string; amount: string; status: string; providerRef: string | null; failureReason: string | null; idempotencyKey: string; createdAt: string };
}

const STEPS = ['SUBMITTED', 'UNDER_REVIEW', 'DECISION', 'SETTLEMENT_PENDING', 'SETTLED'];
function stepIndex(s: string) { return { SUBMITTED: 0, UNDER_REVIEW: 1, APPEALED: 2, APPROVED: 2, REJECTED: 2, SETTLEMENT_PENDING: 3, SETTLED: 4 }[s] ?? 0; }

function Stepper({ status }: { status: string }) {
  const idx = stepIndex(status);
  const rejected = status === 'REJECTED' || status === 'APPEALED';
  return <ol className="flex items-center gap-2 overflow-x-auto py-1">{STEPS.map((s, i) => {
    const label = s === 'DECISION' ? (status === 'REJECTED' ? 'Rejected' : status === 'APPEALED' ? 'Appealed' : 'Approved') : humanize(s);
    const done = i < idx || (i === idx && status === 'SETTLED'); const current = i === idx && status !== 'SETTLED';
    return <li key={s} className="flex flex-1 items-center gap-2"><span className={cn('grid h-7 w-7 shrink-0 place-items-center rounded-full text-xs font-bold ring-2',
      done ? 'bg-emerald-500 text-white ring-emerald-500' : current ? (rejected && i === 2 ? 'bg-rose-500 text-white ring-rose-500' : 'bg-navy-900 text-white ring-navy-900') : 'bg-white text-slate-400 ring-slate-200')}>
      {done ? <Check className="h-3.5 w-3.5" /> : current && rejected && i === 2 ? <X className="h-3.5 w-3.5" /> : i + 1}</span>
      <span className={cn('whitespace-nowrap text-xs font-medium', current || done ? 'text-slate-800' : 'text-slate-400')}>{label}</span>{i < STEPS.length - 1 && <span className={cn('h-0.5 min-w-4 flex-1 rounded', i < idx ? 'bg-emerald-400' : 'bg-slate-200')} />}</li>;
  })}</ol>;
}

export default function ClaimDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { user, can } = useAuth();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['claim', id], queryFn: () => api<ClaimDetail>(`/claims/${id}`).then((r) => r.data), refetchInterval: (d) => (d.state.data?.status === 'SETTLEMENT_PENDING' ? 2500 : false) });
  const [modal, setModal] = useState<'approve' | 'reject' | 'appeal' | 'resolve' | 'settle' | null>(null);
  const refresh = () => { qc.invalidateQueries({ queryKey: ['claim', id] }); qc.invalidateQueries({ queryKey: ['claims'] }); qc.invalidateQueries({ queryKey: ['dashboard'] }); };
  const act = useMutation({ mutationFn: (path: string) => api(`/claims/${id}/${path}`, { method: 'POST' }), onSuccess: () => { toast('Review started — claim assigned to you'); refresh(); } });
  if (q.isError) return <Card><ErrorState error={q.error} retry={q.refetch} /></Card>;
  if (!q.data) return <Spinner />;
  const c = q.data;
  const officer = can('CLAIMS_OFFICER'); const customer = can('POLICYHOLDER', 'AGENT');
  const lastReject = [...c.decisions].reverse().find((d) => d.decision === 'REJECT');
  return (
    <>
      <Link href="/claims" className="mb-3 inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-700"><ArrowLeft className="h-3.5 w-3.5" />All claims</Link>
      <PageHeader title={c.claimNumber} description={`${humanize(c.category)} · ${c.product.name} · ${c.insured.fullName}`} actions={<>
        <StatusBadge status={c.status} className="text-xs" />
        {officer && c.status === 'SUBMITTED' && <Button icon={<PlayCircle className="h-4 w-4" />} loading={act.isPending} onClick={() => act.mutate('review')}>Start review</Button>}
        {officer && c.status === 'UNDER_REVIEW' && <><Button variant="danger" icon={<X className="h-4 w-4" />} onClick={() => setModal('reject')}>Reject</Button><Button variant="success" icon={<Check className="h-4 w-4" />} onClick={() => setModal('approve')}>Approve</Button></>}
        {officer && c.status === 'APPEALED' && <Button icon={<Scale className="h-4 w-4" />} onClick={() => setModal('resolve')}>Resolve appeal</Button>}
        {customer && c.status === 'REJECTED' && !c.appeal && <Button icon={<Gavel className="h-4 w-4" />} onClick={() => setModal('appeal')}>Appeal decision</Button>}
        {can('FINANCE_OFFICER') && c.status === 'APPROVED' && <Button icon={<HandCoins className="h-4 w-4" />} onClick={() => setModal('settle')}>Record settlement</Button>}
      </>} />
      <ApiErrorAlert error={act.error} />
      <Card className="mb-6" bodyClass="px-5 py-4"><Stepper status={c.status} /></Card>
      <div className="grid gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          <Card title="Claim details">
            <KeyValue cols={4} items={[['Incident date', date(c.incidentDate)], ['Claimed', money(c.claimedAmount)], ['Assessed', money(c.approvedAmount)], ['Deductible', money(c.deductibleApplied)],
              ['Payable', <span key="p" className="text-emerald-700">{money(c.payableAmount)}</span>], ['Submitted', dateTime(c.submittedAt)], ['Decided', dateTime(c.decidedAt)], ['Assigned officer', c.officerName ?? 'Unassigned']]} />
            <p className="label mt-5">Description</p><p className="text-sm leading-relaxed text-slate-700">{c.description}</p>
            {c.decisionReason && <div className="mt-4"><Alert tone={c.status === 'REJECTED' || c.status === 'APPEALED' ? 'warning' : 'success'}><b>Decision reason:</b> {c.decisionReason}</Alert></div>}
          </Card>
          <Documents c={c} canUpload={(customer || officer) && !['SETTLED', 'SETTLEMENT_PENDING'].includes(c.status)} userId={user!.id} onChange={refresh} />
          {c.assessmentNotes !== undefined && <AssessmentNotes c={c} canAdd={officer && c.status === 'UNDER_REVIEW'} onChange={refresh} />}
          {c.appeal && <Card title="Appeal" actions={<StatusBadge status={c.appeal.status} />}><p className="text-sm text-slate-700">{c.appeal.reason}</p><p className="mt-1 text-xs text-slate-400">Lodged {dateTime(c.appeal.createdAt)}</p>
            {c.appeal.resolution && <div className="mt-3"><Alert tone={c.appeal.status === 'UPHELD' ? 'success' : 'warning'}><b>Resolution:</b> {c.appeal.resolution}</Alert></div>}</Card>}
        </div>
        <div className="space-y-6">
          <Card title="Policy">
            <KeyValue items={[['Policy', <Link key="l" href={`/policies/${c.policy.id}`} className="font-mono text-xs text-brand-700 hover:underline">{c.policy.policyNumber}</Link>], ['Status', <StatusBadge key="s" status={c.policy.status} />],
              ['Sum insured', money(c.policy.sumInsured)], ['Deductible', money(c.policy.deductible)], ['Period', `${date(c.policy.effectiveDate)} – ${date(c.policy.expiryDate)}`]]} />
            <div className="mt-4 flex flex-wrap gap-1.5">{c.policy.coverageCodes.map((x) => <Tag key={x} tone={x === c.category ? 'blue' : 'slate'}>{humanize(x)}</Tag>)}</div>
          </Card>
          {c.payment && <Card title="Settlement" actions={<StatusBadge status={c.payment.status} />}>
            <KeyValue items={[['Amount', money(c.payment.amount)], ['Provider ref', <span key="r" className="font-mono text-xs">{c.payment.providerRef ?? '—'}</span>], ['Idempotency key', <span key="k" className="font-mono text-[11px]">{c.payment.idempotencyKey}</span>], ['Initiated', dateTime(c.payment.createdAt)]]} />
            {c.payment.status === 'PROCESSING' && <p className="mt-3 flex items-center gap-2 text-xs text-slate-500"><Loader2 className="h-3.5 w-3.5 animate-spin" />Awaiting signed webhook from sandbox gateway…</p>}
            {c.payment.failureReason && <div className="mt-3"><Alert>{c.payment.failureReason}</Alert></div>}</Card>}
          <Card title="History" subtitle="Every state transition is recorded" bodyClass="px-5 py-4">
            <ol className="relative space-y-4 border-l border-slate-200 pl-5">{c.events.map((e) => (
              <li key={e.id} className="relative"><span className="absolute -left-[25px] top-1 h-2.5 w-2.5 rounded-full bg-brand-500 ring-4 ring-white" />
                <div className="flex items-center gap-2"><StatusBadge status={e.toStatus} /><span className="text-[11px] text-slate-400">{dateTime(e.createdAt)}</span></div>
                <p className="mt-1 text-xs text-slate-600">{e.note}</p><p className="text-[11px] text-slate-400">{e.actorName} · {humanize(e.actorRole)}</p></li>))}</ol>
          </Card>
          {c.decisions.length > 0 && <Card title="Decisions" bodyClass="p-0"><ul className="divide-y divide-slate-100">{c.decisions.map((d) => (
            <li key={d.id} className="px-5 py-3"><div className="flex items-center justify-between"><span className="text-sm font-semibold text-slate-800">{humanize(d.decision)}</span>{d.amount && <span className="tabular text-sm">{money(d.amount)}</span>}</div>
              <p className="text-xs text-slate-500">{d.reason}</p><p className="mt-0.5 text-[11px] text-slate-400">{d.decidedByName} · {dateTime(d.createdAt)}{d.ruleVersion && ` · rules v${d.ruleVersion}`}</p></li>))}</ul></Card>}
        </div>
      </div>
      {modal === 'approve' && <ApproveModal c={c} onClose={() => setModal(null)} onDone={refresh} />}
      {modal === 'reject' && <ReasonModal title="Reject claim" label="Rejection reason (shared with the customer)" path={`/claims/${id}/decision`} extra={{ decision: 'REJECT' }} field="reason" danger onClose={() => setModal(null)} onDone={refresh} min={10} />}
      {modal === 'appeal' && <ReasonModal title="Appeal decision" label="Grounds for appeal" path={`/claims/${id}/appeal`} field="reason" onClose={() => setModal(null)} onDone={refresh} min={20} idem />}
      {modal === 'resolve' && <ResolveModal id={id} sameOfficer={lastReject?.decidedById === user!.id} onClose={() => setModal(null)} onDone={refresh} />}
      {modal === 'settle' && <SettleModal c={c} onClose={() => setModal(null)} onDone={refresh} />}
    </>
  );
}

function Documents({ c, canUpload, userId, onChange }: { c: ClaimDetail; canUpload: boolean; userId: string; onChange: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [err, setErr] = useState<unknown>(null);
  const up = useMutation({
    mutationFn: (file: File) => { if (file.size > 5 * 1024 * 1024) throw new Error('File exceeds 5 MB'); const fd = new FormData(); fd.append('file', file); return api(`/claims/${c.id}/documents`, { form: fd }); },
    onSuccess: () => { toast('Document uploaded — queued for security scan'); setErr(null); onChange(); }, onError: setErr,
  });
  const del = useMutation({ mutationFn: (docId: string) => api(`/documents/${docId}`, { method: 'DELETE' }), onSuccess: () => { toast('Document removed'); onChange(); }, onError: setErr });
  return (
    <Card title="Evidence & documents" subtitle="PDF, PNG or JPEG · max 5 MB · access-controlled & audited"
      actions={canUpload && <><input ref={input} type="file" accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) up.mutate(f); e.target.value = ''; }} />
        <Button size="sm" variant="secondary" icon={<Upload className="h-3.5 w-3.5" />} loading={up.isPending} onClick={() => input.current?.click()}>Upload</Button></>} bodyClass="p-0">
      {!!err && <div className="p-4 pb-0"><ApiErrorAlert error={err} /></div>}
      {c.status === 'SUBMITTED' && c.documents.length === 0 && <div className="p-4 pb-0"><Alert tone="warning">At least one evidence document is required before this claim can be reviewed.</Alert></div>}
      {c.documents.length === 0 ? <EmptyState title="No documents yet" /> : <ul className="divide-y divide-slate-100">{c.documents.map((d) => (
        <li key={d.id} className="flex items-center gap-3 px-5 py-3"><div className="rounded-lg bg-navy-50 p-2"><FileText className="h-4 w-4 text-navy-600" /></div>
          <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium text-slate-800">{d.fileName}</p><p className="text-[11px] text-slate-400">{(d.sizeBytes / 1024).toFixed(1)} KB · {d.uploadedByName} · {dateTime(d.createdAt)}</p></div>
          <StatusBadge status={d.scanStatus} />
          <Button size="sm" variant="ghost" aria-label={`Download ${d.fileName}`} disabled={d.scanStatus === 'REJECTED'} onClick={() => download(`/documents/${d.id}/download`, d.fileName).catch((e) => setErr(e))}><Download className="h-4 w-4" /></Button>
          {c.status === 'SUBMITTED' && d.uploadedById === userId && <Button size="sm" variant="ghost" aria-label="Remove" onClick={() => del.mutate(d.id)}><Trash2 className="h-4 w-4 text-rose-500" /></Button>}</li>))}</ul>}
    </Card>
  );
}

function AssessmentNotes({ c, canAdd, onChange }: { c: ClaimDetail; canAdd: boolean; onChange: () => void }) {
  const [notes, setNotes] = useState('');
  const m = useMutation({ mutationFn: () => api(`/claims/${c.id}/notes`, { body: { notes } }), onSuccess: () => { setNotes(''); toast('Note added'); onChange(); } });
  return <Card title="Assessment notes" subtitle="Internal — not visible to the customer">
    {c.assessmentNotes ? <pre className="whitespace-pre-wrap font-sans text-sm text-slate-700">{c.assessmentNotes}</pre> : <p className="text-sm text-slate-400">No notes yet.</p>}
    {canAdd && <div className="mt-4 flex gap-2"><Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Add surveyor findings, checks performed…" /><Button variant="secondary" icon={<MessageSquarePlus className="h-4 w-4" />} disabled={notes.trim().length < 5} loading={m.isPending} onClick={() => m.mutate()}>Add</Button></div>}
    <ApiErrorAlert error={m.error} /></Card>;
}

function ApproveModal({ c, onClose, onDone }: { c: ClaimDetail; onClose: () => void; onDone: () => void }) {
  const [assessed, setA] = useState(c.claimedAmount); const [reason, setR] = useState('Loss verified against evidence and surveyor report.');
  const m = useMutation({ mutationFn: () => api<{ payableAmount: string }>(`/claims/${c.id}/decision`, { body: { decision: 'APPROVE', assessedAmount: assessed, reason } }).then((r) => r.data),
    onSuccess: (r) => { toast(`Approved · payable ${money(r.payableAmount)}`); onDone(); onClose(); } });
  return <Modal open onClose={onClose} title="Approve claim" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button variant="success" loading={m.isPending} onClick={() => m.mutate()}>Approve</Button></>}>
    <div className="space-y-4"><ApiErrorAlert error={m.error} />
      <Field label="Assessed loss (₹)" hint={`Claimed ${money(c.claimedAmount)}. The engine applies coverage limit, remaining aggregate and the ${money(c.policy.deductible)} deductible.`}><Input value={assessed} onChange={(e) => setA(e.target.value)} /></Field>
      <Field label="Approval note"><Textarea value={reason} onChange={(e) => setR(e.target.value)} /></Field></div></Modal>;
}

function ReasonModal({ title, label, path, field, extra = {}, danger, onClose, onDone, min, idem }: { title: string; label: string; path: string; field: string; extra?: Record<string, string>; danger?: boolean; onClose: () => void; onDone: () => void; min: number; idem?: boolean }) {
  const [text, setText] = useState(''); const [key] = useState(() => newIdempotencyKey('act'));
  const m = useMutation({ mutationFn: () => api(path, { body: { ...extra, [field]: text }, idempotencyKey: idem ? key : undefined }), onSuccess: () => { toast(`${title} — done`); onDone(); onClose(); } });
  return <Modal open onClose={onClose} title={title} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button variant={danger ? 'danger' : 'primary'} disabled={text.trim().length < min} loading={m.isPending} onClick={() => m.mutate()}>{title}</Button></>}>
    <div className="space-y-3"><ApiErrorAlert error={m.error} /><Field label={label} hint={`Minimum ${min} characters`}><Textarea rows={4} value={text} onChange={(e) => setText(e.target.value)} /></Field></div></Modal>;
}

function ResolveModal({ id, sameOfficer, onClose, onDone }: { id: string; sameOfficer: boolean; onClose: () => void; onDone: () => void }) {
  const [outcome, setO] = useState<'UPHOLD' | 'DISMISS'>('UPHOLD'); const [resolution, setR] = useState('');
  const m = useMutation({ mutationFn: () => api(`/claims/${id}/appeal/resolve`, { body: { outcome, resolution } }), onSuccess: () => { toast(`Appeal ${outcome === 'UPHOLD' ? 'upheld — claim reopened' : 'dismissed'}`); onDone(); onClose(); } });
  return <Modal open onClose={onClose} title="Resolve appeal" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={m.isPending} disabled={resolution.trim().length < 10} onClick={() => m.mutate()}>Submit resolution</Button></>}>
    <div className="space-y-4">{sameOfficer && <Alert tone="warning">Segregation of duties: you rejected this claim, so a different claims officer must resolve the appeal. The server will refuse this action.</Alert>}<ApiErrorAlert error={m.error} />
      <div className="grid grid-cols-2 gap-2">{(['UPHOLD', 'DISMISS'] as const).map((o) => <button key={o} onClick={() => setO(o)} className={cn('rounded-lg border p-3 text-left text-sm', outcome === o ? 'border-brand-500 bg-brand-50' : 'border-slate-200')}><b>{o === 'UPHOLD' ? 'Uphold' : 'Dismiss'}</b><p className="text-xs text-slate-500">{o === 'UPHOLD' ? 'Reopen for review' : 'Rejection stands (final)'}</p></button>)}</div>
      <Field label="Resolution"><Textarea value={resolution} onChange={(e) => setR(e.target.value)} /></Field></div></Modal>;
}

function SettleModal({ c, onClose, onDone }: { c: ClaimDetail; onClose: () => void; onDone: () => void }) {
  const [key] = useState(() => `settle-${c.id}`); // deterministic per claim → double-clicks & retries replay
  const [notes, setNotes] = useState('EFT to registered bank account');
  const m = useMutation({ mutationFn: () => api<{ status: string }>(`/claims/${c.id}/settlement`, { body: { notes }, idempotencyKey: key }).then((r) => r.data),
    onSuccess: (p) => { toast(p.status === 'FAILED' ? 'Payout failed — see Finance to retry' : 'Settlement dispatched to sandbox gateway', p.status === 'FAILED' ? 'error' : 'success'); onDone(); onClose(); } });
  return <Modal open onClose={onClose} title="Record settlement" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={m.isPending} onClick={() => m.mutate()}>Pay {money(c.payableAmount)}</Button></>}>
    <div className="space-y-4"><ApiErrorAlert error={m.error} />
      <KeyValue items={[['Assessed', money(c.approvedAmount)], ['Deductible', money(c.deductibleApplied)], ['Payable', money(c.payableAmount)], ['Idempotency key', <span key="k" className="font-mono text-[11px]">{key}</span>]]} />
      <Field label="Settlement note"><Input value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
      <p className="text-xs text-slate-500">Paid via the <b>sandbox payment gateway</b> — no real funds move. Retries reuse the same idempotency key, and the database allows only one payout per claim.</p></div></Modal>;
}
