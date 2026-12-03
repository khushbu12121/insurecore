'use client';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Car, Calculator, ChevronDown, HeartPulse, Home, Plane, Plus, ShieldPlus, UserPlus } from 'lucide-react';
import { api, newIdempotencyKey } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { date, humanize, money, today } from '@/lib/format';
import type { Breakdown, Insured, Product, Quote } from '@/lib/types';
import { ApiErrorAlert, Button, Card, ErrorState, Field, Input, Modal, PageHeader, Pagination, Select, Skeleton, StatusBadge, Table, Tabs, Tag, cn, toast } from '@/components/ui';
import { BreakdownView } from '@/components/BreakdownView';

const ICON = { MOTOR: Car, HEALTH: HeartPulse, HOME: Home, TRAVEL: Plane, LIFE: ShieldPlus };

export default function ProductsPage() {
  const { user, can } = useAuth();
  const [tab, setTab] = useState<'catalog' | 'quotes'>('catalog');
  const [quoting, setQuoting] = useState<Product | null>(null);
  const [addClient, setAddClient] = useState(false);
  const products = useQuery({ queryKey: ['products'], queryFn: () => api<Product[]>('/products').then((r) => r.data) });
  const canQuote = can('POLICYHOLDER', 'AGENT');
  return (
    <>
      <PageHeader title="Products & Quotes" description="Browse cover, get an instant premium from the rating engine and submit for underwriting."
        actions={can('AGENT') && <Button variant="secondary" icon={<UserPlus className="h-4 w-4" />} onClick={() => setAddClient(true)}>Add client</Button>} />
      <Tabs value={tab} onChange={setTab} tabs={[{ id: 'catalog', label: 'Product catalogue' }, { id: 'quotes', label: user?.role === 'UNDERWRITER' ? 'All quotes' : 'My quotes' }]} />
      {tab === 'catalog' ? (
        products.isError ? <Card><ErrorState error={products.error} retry={products.refetch} /></Card> :
          <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
            {!products.data ? [1, 2, 3].map((i) => <Skeleton key={i} className="h-80" />) : products.data.map((p) => <ProductCard key={p.id} p={p} onQuote={canQuote ? () => setQuoting(p) : undefined} />)}
          </div>
      ) : <QuotesTable />}
      {quoting && <QuoteBuilder product={quoting} onClose={() => setQuoting(null)} onDone={() => { setQuoting(null); setTab('quotes'); }} />}
      <AddClientModal open={addClient} onClose={() => setAddClient(false)} />
    </>
  );
}

function ProductCard({ p, onQuote }: { p: Product; onQuote?: () => void }) {
  const [open, setOpen] = useState(false);
  const Icon = ICON[p.category];
  return (
    <div className="card flex flex-col overflow-hidden">
      <div className="relative bg-gradient-to-br from-navy-900 to-navy-700 p-5 text-white">
        <div className="absolute right-4 top-4 rounded-xl bg-white/10 p-2.5"><Icon className="h-5 w-5 text-brand-200" /></div>
        <Tag tone="blue">{p.category}</Tag>
        <h3 className="mt-3 text-lg font-semibold">{p.name}</h3>
        <p className="mt-1 line-clamp-2 pr-10 text-xs text-navy-200">{p.description}</p>
      </div>
      <div className="flex flex-1 flex-col p-5">
        <dl className="grid grid-cols-2 gap-3 text-xs">
          <div><dt className="text-slate-400">Premium from</dt><dd className="tabular mt-0.5 text-sm font-semibold text-navy-950">{money(p.basePremium)}<span className="text-xs font-normal text-slate-400"> + GST</span></dd></div>
          <div><dt className="text-slate-400">Deductible</dt><dd className="tabular mt-0.5 text-sm font-semibold text-navy-950">{money(p.deductible)}</dd></div>
          <div className="col-span-2"><dt className="text-slate-400">Sum insured range</dt><dd className="tabular mt-0.5 font-medium text-slate-700">{money(p.minSumInsured)} – {money(p.maxSumInsured)} · {p.termMonths} month term</dd></div>
        </dl>
        <p className="mt-4 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Coverage</p>
        <ul className="mt-1.5 space-y-1">{p.coverages.map((c) => (
          <li key={c.code} className="flex items-center justify-between gap-2 text-sm"><span className="text-slate-700">{c.name}</span>{c.isOptional ? <Tag tone="blue">Add-on +{Number(c.premiumLoadingPct)}%</Tag> : <Tag tone="green">Included</Tag>}</li>))}</ul>
        <button onClick={() => setOpen(!open)} className="mt-4 flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-700" aria-expanded={open}>
          <ChevronDown className={cn('h-3.5 w-3.5 transition', open && 'rotate-180')} />{p.exclusions.length} exclusions</button>
        {open && <ul className="mt-2 list-disc space-y-0.5 pl-5 text-xs text-slate-500">{p.exclusions.map((e) => <li key={e}>{e}</li>)}</ul>}
        <div className="mt-auto pt-5">{onQuote && <Button className="w-full" icon={<Calculator className="h-4 w-4" />} onClick={onQuote}>Get a quote</Button>}</div>
      </div>
    </div>
  );
}

const quoteSchema = z.object({
  insuredPartyId: z.string().optional(),
  sumInsured: z.string().regex(/^\d+(\.\d{1,2})?$/, 'Enter a valid amount'),
  coverageCodes: z.array(z.string()),
  claimsLast3Years: z.number({ error: 'Enter a number' }).int().min(0).max(10),
  smoker: z.boolean().optional(),
  vehicleAge: z.number({ error: 'Enter a number' }).int().min(0).max(30).optional(),
  propertyAge: z.number({ error: 'Enter a number' }).int().min(0).max(150).optional(),
  tripDays: z.number({ error: 'Enter a number' }).int().min(1).max(180).optional(),
});
type QF = z.infer<typeof quoteSchema>;

function QuoteBuilder({ product, onClose, onDone }: { product: Product; onClose: () => void; onDone: () => void }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const isAgent = can('AGENT');
  const clients = useQuery({ queryKey: ['insured'], queryFn: () => api<Insured[]>('/insured-parties').then((r) => r.data), enabled: isAgent });
  const [estimate, setEstimate] = useState<Breakdown | null>(null);
  const [idemKey] = useState(() => newIdempotencyKey('quote'));
  const f = useForm<QF>({ resolver: zodResolver(quoteSchema), defaultValues: { sumInsured: String(Number(product.minSumInsured) * 2 > Number(product.maxSumInsured) ? Number(product.minSumInsured) : Number(product.minSumInsured) * 2), coverageCodes: [], claimsLast3Years: 0, vehicleAge: 3, propertyAge: 10, tripDays: 10, smoker: false } });
  const toBody = (v: QF) => {
    if (isAgent && !v.insuredPartyId) throw new Error('Select a client');
    return {
      productId: product.id, insuredPartyId: isAgent ? v.insuredPartyId : undefined, sumInsured: v.sumInsured, coverageCodes: v.coverageCodes,
      riskFactors: { claimsLast3Years: v.claimsLast3Years, ...(product.category === 'MOTOR' && { vehicleAge: v.vehicleAge }), ...(product.category === 'HOME' && { propertyAge: v.propertyAge }),
        ...(product.category === 'TRAVEL' && { tripDays: v.tripDays }), ...(['HEALTH', 'LIFE'].includes(product.category) && { smoker: v.smoker }) },
    };
  };
  const est = useMutation({ mutationFn: (v: QF) => api<Breakdown>('/quotes/estimate', { body: toBody(v) }).then((r) => r.data), onSuccess: setEstimate });
  const create = useMutation({
    mutationFn: (v: QF) => api<Quote>('/quotes', { body: toBody(v), idempotencyKey: idemKey }).then((r) => r.data),
    onSuccess: (q) => { toast(`Quote ${q.quoteNumber} submitted for underwriting`); qc.invalidateQueries({ queryKey: ['quotes'] }); qc.invalidateQueries({ queryKey: ['dashboard'] }); onDone(); },
  });
  const optional = product.coverages.filter((c) => c.isOptional);
  const err = f.formState.errors;
  return (
    <Modal open onClose={onClose} title={`Quote — ${product.name}`} wide footer={<>
      <Button variant="secondary" onClick={onClose}>Cancel</Button>
      <Button variant="secondary" icon={<Calculator className="h-4 w-4" />} loading={est.isPending} onClick={f.handleSubmit((v) => est.mutate(v))}>Calculate premium</Button>
      <Button loading={create.isPending} disabled={!estimate} onClick={f.handleSubmit((v) => create.mutate(v))}>Submit for underwriting</Button></>}>
      <div className="grid gap-6 md:grid-cols-[1fr_300px]">
        <form className="space-y-4" onChange={() => setEstimate(null)} onSubmit={(e) => e.preventDefault()}>
          <ApiErrorAlert error={est.error ?? create.error} />
          {isAgent && <Field label="Client (insured party)" error={err.insuredPartyId?.message}>
            <Select {...f.register('insuredPartyId')} defaultValue=""><option value="" disabled>Select client…</option>
              {clients.data?.map((c) => <option key={c.id} value={c.id}>{c.fullName} · KYC {c.kycStatus.toLowerCase()}</option>)}</Select></Field>}
          <Field label="Sum insured (₹)" error={err.sumInsured?.message} hint={`Between ${money(product.minSumInsured)} and ${money(product.maxSumInsured)}`}><Input inputMode="decimal" {...f.register('sumInsured')} /></Field>
          {optional.length > 0 && <div><span className="label">Optional add-ons</span><div className="space-y-2">{optional.map((c) => (
            <label key={c.code} className="flex cursor-pointer items-start gap-3 rounded-lg border border-slate-200 p-3 hover:bg-slate-50">
              <input type="checkbox" value={c.code} {...f.register('coverageCodes')} className="mt-0.5 h-4 w-4 rounded border-slate-300 text-brand-600" />
              <span className="flex-1"><span className="block text-sm font-medium text-slate-800">{c.name} <span className="text-xs font-normal text-slate-500">(+{Number(c.premiumLoadingPct)}%)</span></span><span className="text-xs text-slate-500">{c.description}</span></span></label>))}</div></div>}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Claims in last 3 years" error={err.claimsLast3Years?.message}><Input type="number" min={0} max={10} {...f.register('claimsLast3Years', { valueAsNumber: true })} /></Field>
            {product.category === 'MOTOR' && <Field label="Vehicle age (years)" error={err.vehicleAge?.message}><Input type="number" min={0} max={30} {...f.register('vehicleAge', { valueAsNumber: true })} /></Field>}
            {product.category === 'HOME' && <Field label="Property age (years)" error={err.propertyAge?.message}><Input type="number" min={0} max={150} {...f.register('propertyAge', { valueAsNumber: true })} /></Field>}
            {product.category === 'TRAVEL' && <Field label="Trip length (days)" error={err.tripDays?.message}><Input type="number" min={1} max={180} {...f.register('tripDays', { valueAsNumber: true })} /></Field>}
            {['HEALTH', 'LIFE'].includes(product.category) && <label className="flex items-center gap-2 pt-6 text-sm text-slate-700"><input type="checkbox" {...f.register('smoker')} className="h-4 w-4 rounded border-slate-300" />Tobacco user</label>}
          </div>
        </form>
        <div>{estimate ? <BreakdownView b={estimate} /> : <div className="flex h-full min-h-48 flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 p-6 text-center"><Calculator className="h-6 w-6 text-slate-300" /><p className="mt-2 text-sm font-medium text-slate-600">Calculate to see your premium</p><p className="mt-1 text-xs text-slate-400">Priced by the Python Decimal rating engine with versioned rules.</p></div>}</div>
      </div>
    </Modal>
  );
}

function QuotesTable() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');
  const [issuing, setIssuing] = useState<Quote | null>(null);
  const [eff, setEff] = useState(today());
  const q = useQuery({ queryKey: ['quotes', page, status], queryFn: () => api<Quote[]>(`/quotes?page=${page}&pageSize=15${status ? `&status=${status}` : ''}`) });
  const [idemKey, setIdemKey] = useState(() => newIdempotencyKey('issue'));
  const issue = useMutation({
    mutationFn: () => api<{ policyNumber: string }>('/policies', { body: { quoteId: issuing!.id, effectiveDate: eff }, idempotencyKey: idemKey }).then((r) => r.data),
    onSuccess: (p) => { toast(`Policy ${p.policyNumber} issued`); setIssuing(null); setIdemKey(newIdempotencyKey('issue')); qc.invalidateQueries(); },
  });
  return (
    <Card bodyClass="p-0" title="Quotes" subtitle="Quotes are valid for 30 days. Approved quotes can be issued as policies."
      actions={<Select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} className="w-44 py-1.5 text-xs" aria-label="Filter by status">
        <option value="">All statuses</option>{['PENDING_REVIEW', 'APPROVED', 'REJECTED', 'CONVERTED'].map((s) => <option key={s} value={s}>{humanize(s)}</option>)}</Select>}>
      {q.isError ? <ErrorState error={q.error} retry={q.refetch} /> : !q.data ? <div className="p-5"><Skeleton className="h-40" /></div> : (
        <>
          <Table empty={q.data.data.length === 0} head={<><th className="th">Quote</th><th className="th">Product</th><th className="th">Insured</th><th className="th text-right">Sum insured</th><th className="th text-right">Premium</th><th className="th">Status</th><th className="th">Created</th><th className="th" /></>}>
            {q.data.data.map((x) => (
              <tr key={x.id} className="hover:bg-slate-50/60">
                <td className="td font-mono text-xs font-semibold text-navy-800">{x.quoteNumber}</td><td className="td">{x.productName}</td><td className="td">{x.insuredName}</td>
                <td className="td tabular text-right">{money(x.sumInsured)}</td><td className="td tabular text-right font-semibold">{money(x.premium)}</td>
                <td className="td"><StatusBadge status={x.status} />{x.underwriterNotes && <p className="mt-1 max-w-[220px] truncate text-[11px] text-slate-400" title={x.underwriterNotes}>{x.underwriterNotes}</p>}</td>
                <td className="td text-xs text-slate-500">{date(x.createdAt)}</td>
                <td className="td text-right">{x.status === 'APPROVED' && can('POLICYHOLDER', 'AGENT', 'ADMIN') && <Button size="sm" onClick={() => setIssuing(x)}>Issue policy</Button>}</td>
              </tr>))}
          </Table>
          <Pagination meta={q.data.meta} onPage={setPage} />
        </>)}
      <Modal open={!!issuing} onClose={() => setIssuing(null)} title={`Issue policy from ${issuing?.quoteNumber}`} footer={<><Button variant="secondary" onClick={() => setIssuing(null)}>Cancel</Button><Button loading={issue.isPending} onClick={() => issue.mutate()}>Confirm & pay premium</Button></>}>
        <div className="space-y-4"><ApiErrorAlert error={issue.error} />
          <p className="text-sm text-slate-600">The premium of <b className="text-navy-950">{money(issuing?.premium)}</b> will be collected through the <b>sandbox payment gateway</b> (no real money moves). Identity verification must be complete.</p>
          <Field label="Effective date" hint="Today or up to 60 days ahead"><Input type="date" value={eff} min={today()} onChange={(e) => setEff(e.target.value)} /></Field></div>
      </Modal>
    </Card>
  );
}

const clientSchema = z.object({
  fullName: z.string().trim().min(3, 'Min 3 characters'), email: z.string().email('Invalid email'), phone: z.string().regex(/^\+?[0-9]{10,15}$/, '10–15 digits'),
  dateOfBirth: z.string().min(1, 'Required'), address: z.string().trim().min(5, 'Min 5 characters'), nationalId: z.string().regex(/^[0-9]{12}$/, '12 digits (synthetic)'),
});
function AddClientModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const f = useForm<z.infer<typeof clientSchema>>({ resolver: zodResolver(clientSchema) });
  const m = useMutation({
    mutationFn: (v: z.infer<typeof clientSchema>) => api<Insured>('/insured-parties', { body: v }).then((r) => r.data),
    onSuccess: (c) => { toast(`${c.fullName} added · KYC ${c.kycStatus.toLowerCase()}`, c.kycStatus === 'VERIFIED' ? 'success' : 'error'); qc.invalidateQueries({ queryKey: ['insured'] }); f.reset(); onClose(); },
  });
  const e = f.formState.errors;
  return (
    <Modal open={open} onClose={onClose} title="Add client" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button icon={<Plus className="h-4 w-4" />} loading={m.isPending} onClick={f.handleSubmit((v) => m.mutate(v))}>Add & verify identity</Button></>}>
      <form className="grid gap-4 sm:grid-cols-2" onSubmit={(ev) => ev.preventDefault()}>
        <div className="sm:col-span-2"><ApiErrorAlert error={m.error} /></div>
        <Field label="Full name" error={e.fullName?.message}><Input {...f.register('fullName')} /></Field>
        <Field label="Date of birth" error={e.dateOfBirth?.message}><Input type="date" {...f.register('dateOfBirth')} /></Field>
        <Field label="Email" error={e.email?.message}><Input type="email" {...f.register('email')} /></Field>
        <Field label="Phone" error={e.phone?.message}><Input {...f.register('phone')} /></Field>
        <Field label="Address" error={e.address?.message} className="sm:col-span-2"><Input {...f.register('address')} /></Field>
        <Field label="National ID (synthetic)" error={e.nationalId?.message} hint="Encrypted at rest; only last 4 digits shown. IDs ending 0000 fail the mock KYC." className="sm:col-span-2"><Input {...f.register('nationalId')} /></Field>
      </form>
    </Modal>
  );
}
