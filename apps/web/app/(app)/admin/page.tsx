'use client';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { CheckCircle2, Database, Plus, RefreshCw, Server, XCircle } from 'lucide-react';
import { api, type Role } from '@/lib/api';
import { ROLE_LABEL, useAuth } from '@/lib/auth';
import { ago, dateTime, humanize, money } from '@/lib/format';
import type { Product } from '@/lib/types';
import { ApiErrorAlert, Button, Card, ErrorState, Field, Input, KeyValue, Modal, PageHeader, Pagination, Select, Skeleton, StatusBadge, Table, Tabs, Tag, cn, toast } from '@/components/ui';

type Tab = 'users' | 'roles' | 'products' | 'audit' | 'system';
export default function AdminPage() {
  const [tab, setTab] = useState<Tab>('users');
  return <>
    <PageHeader title="Administration" description="Users, roles, products, the immutable audit trail and system health." />
    <Tabs value={tab} onChange={setTab} tabs={[{ id: 'users', label: 'Users' }, { id: 'roles', label: 'Roles & permissions' }, { id: 'products', label: 'Products' }, { id: 'audit', label: 'Audit log' }, { id: 'system', label: 'System monitor' }]} />
    {tab === 'users' && <Users />}{tab === 'roles' && <Roles />}{tab === 'products' && <Products />}{tab === 'audit' && <Audit />}{tab === 'system' && <System />}
  </>;
}

interface U { id: string; email: string; name: string; role: Role; isActive: boolean; lastLoginAt: string | null }
const ROLES = Object.keys(ROLE_LABEL) as Role[];
const userSchema = z.object({ name: z.string().trim().min(2), email: z.string().email(), role: z.enum(ROLES as [Role, ...Role[]]), password: z.string().min(10, '≥10 chars').regex(/[A-Z]/, 'Needs uppercase').regex(/[0-9]/, 'Needs a digit') });

function Users() {
  const { user: me } = useAuth(); const qc = useQueryClient();
  const q = useQuery({ queryKey: ['admin', 'users'], queryFn: () => api<U[]>('/admin/users').then((r) => r.data) });
  const patch = useMutation({ mutationFn: ({ id, body }: { id: string; body: Partial<U> }) => api(`/admin/users/${id}`, { method: 'PATCH', body }), onSuccess: () => { toast('User updated · sessions revoked where required'); qc.invalidateQueries({ queryKey: ['admin', 'users'] }); }, onError: (e: Error) => toast(e.message, 'error') });
  const [open, setOpen] = useState(false);
  const f = useForm<z.infer<typeof userSchema>>({ resolver: zodResolver(userSchema), defaultValues: { role: 'AGENT' } });
  const create = useMutation({ mutationFn: (v: z.infer<typeof userSchema>) => api('/admin/users', { body: v }), onSuccess: () => { toast('User created'); setOpen(false); f.reset(); qc.invalidateQueries({ queryKey: ['admin', 'users'] }); } });
  return <Card bodyClass="p-0" title="Users" actions={<Button size="sm" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setOpen(true)}>New user</Button>}>
    {q.isError ? <ErrorState error={q.error} /> : !q.data ? <div className="p-5"><Skeleton className="h-60" /></div> :
      <Table head={<><th className="th">Name</th><th className="th">Email</th><th className="th">Role</th><th className="th">Last login</th><th className="th">Status</th><th className="th" /></>}>
        {q.data.map((u) => <tr key={u.id}><td className="td font-medium">{u.name}</td><td className="td text-xs">{u.email}</td>
          <td className="td"><Select value={u.role} disabled={u.id === me!.id} onChange={(e) => patch.mutate({ id: u.id, body: { role: e.target.value as Role } })} className="w-44 py-1 text-xs" aria-label={`Role for ${u.name}`}>{ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</Select></td>
          <td className="td text-xs text-slate-500">{u.lastLoginAt ? ago(u.lastLoginAt) : 'never'}</td><td className="td">{u.isActive ? <Tag tone="green">Active</Tag> : <Tag tone="rose">Disabled</Tag>}</td>
          <td className="td text-right">{u.id !== me!.id && <Button size="sm" variant={u.isActive ? 'secondary' : 'success'} onClick={() => patch.mutate({ id: u.id, body: { isActive: !u.isActive } })}>{u.isActive ? 'Deactivate' : 'Activate'}</Button>}</td></tr>)}
      </Table>}
    <Modal open={open} onClose={() => setOpen(false)} title="Create user" footer={<><Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button><Button loading={create.isPending} onClick={f.handleSubmit((v) => create.mutate(v))}>Create</Button></>}>
      <form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => e.preventDefault()}><div className="sm:col-span-2"><ApiErrorAlert error={create.error} /></div>
        <Field label="Name" error={f.formState.errors.name?.message}><Input {...f.register('name')} /></Field>
        <Field label="Role"><Select {...f.register('role')}>{ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</Select></Field>
        <Field label="Email" error={f.formState.errors.email?.message} className="sm:col-span-2"><Input {...f.register('email')} /></Field>
        <Field label="Initial password" error={f.formState.errors.password?.message} hint="≥10 chars, an uppercase letter and a digit · stored as bcrypt hash" className="sm:col-span-2"><Input type="password" {...f.register('password')} /></Field></form>
    </Modal>
  </Card>;
}

function Roles() {
  const q = useQuery({ queryKey: ['admin', 'roles'], queryFn: () => api<{ role: Role; permissions: string[] }[]>('/admin/roles').then((r) => r.data) });
  return <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{q.data?.map((r) => <Card key={r.role} title={ROLE_LABEL[r.role]} subtitle="Enforced server-side by authorize() + record scoping"><div className="flex flex-wrap gap-1.5">{r.permissions.map((p) => <Tag key={p} tone="blue">{p}</Tag>)}</div></Card>) ?? <Skeleton className="h-40" />}</div>;
}

function Products() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['products', 'all'], queryFn: () => api<Product[]>('/products?all=true').then((r) => r.data) });
  const m = useMutation({ mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) => api(`/products/${id}`, { method: 'PATCH', body: { isActive } }), onSuccess: () => { toast('Product updated'); qc.invalidateQueries({ queryKey: ['products'] }); } });
  return <Card bodyClass="p-0" title="Product catalogue" subtitle="Deactivated products stop accepting new quotes; existing policies are unaffected.">
    {!q.data ? <div className="p-5"><Skeleton className="h-40" /></div> : <Table head={<><th className="th">Code</th><th className="th">Name</th><th className="th">Category</th><th className="th text-right">Base premium</th><th className="th">Coverages</th><th className="th">Status</th><th className="th" /></>}>
      {q.data.map((p) => <tr key={p.id}><td className="td font-mono text-xs">{p.code}</td><td className="td font-medium">{p.name}</td><td className="td">{p.category}</td><td className="td tabular text-right">{money(p.basePremium)}</td>
        <td className="td text-xs">{p.coverages.length}</td><td className="td">{p.isActive ? <Tag tone="green">Active</Tag> : <Tag>Inactive</Tag>}</td>
        <td className="td text-right"><Button size="sm" variant="secondary" onClick={() => m.mutate({ id: p.id, isActive: !p.isActive })}>{p.isActive ? 'Deactivate' : 'Activate'}</Button></td></tr>)}</Table>}
  </Card>;
}

interface Log { id: string; action: string; entityType: string; entityId: string | null; actorName: string | null; actorRole: string | null; metadata: unknown; ip: string | null; requestId: string | null; createdAt: string }
function Audit() {
  const [page, setPage] = useState(1); const [action, setAction] = useState(''); const [entity, setEntity] = useState(''); const [applied, setApplied] = useState({ action: '', entity: '' });
  const q = useQuery({ queryKey: ['audit', page, applied], queryFn: () => api<Log[]>(`/admin/audit-logs?page=${page}&pageSize=20${applied.action ? `&action=${applied.action}` : ''}${applied.entity ? `&entityType=${applied.entity}` : ''}`) });
  const [sel, setSel] = useState<Log | null>(null);
  return <Card bodyClass="p-0" title="Immutable audit trail" subtitle="Append-only — UPDATE/DELETE are blocked by a PostgreSQL trigger">
    <form className="flex flex-wrap gap-3 border-b border-slate-100 p-4" onSubmit={(e) => { e.preventDefault(); setApplied({ action, entity }); setPage(1); }}>
      <Input value={action} onChange={(e) => setAction(e.target.value.toUpperCase())} placeholder="Action contains… (e.g. CLAIM)" className="max-w-xs" aria-label="Action filter" />
      <Select value={entity} onChange={(e) => setEntity(e.target.value)} className="w-44" aria-label="Entity filter"><option value="">All entities</option>{['Claim', 'Policy', 'Quote', 'Payment', 'Document', 'User', 'Product', 'InsuredParty', 'System'].map((x) => <option key={x}>{x}</option>)}</Select>
      <Button type="submit" variant="secondary">Apply</Button></form>
    {q.isError ? <ErrorState error={q.error} /> : !q.data ? <div className="p-5"><Skeleton className="h-60" /></div> : <>
      <Table empty={!q.data.data.length} head={<><th className="th">Time</th><th className="th">Action</th><th className="th">Entity</th><th className="th">Actor</th><th className="th">Request ID</th></>}>
        {q.data.data.map((l) => <tr key={l.id} className="cursor-pointer hover:bg-slate-50" onClick={() => setSel(l)}><td className="td whitespace-nowrap text-xs">{dateTime(l.createdAt)}</td>
          <td className="td"><span className={cn('font-mono text-xs font-semibold', l.action.includes('DENIED') || l.action.includes('FAILED') ? 'text-rose-600' : 'text-navy-800')}>{l.action}</span></td>
          <td className="td text-xs">{l.entityType}<span className="block font-mono text-[10px] text-slate-400">{l.entityId?.slice(0, 13)}</span></td><td className="td text-xs">{l.actorName ?? 'System'}<span className="block text-[10px] text-slate-400">{l.actorRole ? humanize(l.actorRole) : ''}</span></td>
          <td className="td font-mono text-[10px] text-slate-400">{l.requestId?.slice(0, 13)}</td></tr>)}
      </Table><Pagination meta={q.data.meta} onPage={setPage} /></>}
    <Modal open={!!sel} onClose={() => setSel(null)} title={sel?.action ?? ''}>{sel && <div className="space-y-4"><KeyValue items={[['When', dateTime(sel.createdAt)], ['Actor', sel.actorName ?? 'System'], ['Entity', `${sel.entityType} ${sel.entityId ?? ''}`], ['IP', sel.ip ?? '—'], ['Request ID', <span key="r" className="font-mono text-[11px]">{sel.requestId}</span>]]} />
      <pre className="max-h-64 overflow-auto rounded-lg bg-navy-950 p-3 text-[11px] text-navy-100">{JSON.stringify(sel.metadata, null, 2)}</pre></div>}</Modal>
  </Card>;
}

interface Sys { dependencies: Record<string, { ok: boolean; latencyMs?: number }>; process: { uptimeSec: number; memoryMb: number; node: string }; queue: { documentScanDepth: number | null; pendingScans: number }; failedJobs: { id: string; queue: string; error: string; attempts: number; createdAt: string }[]; failedPayouts: number;
  notifications: { id: string; channel: string; recipient: string; subject: string; status: string; providerRef: string; createdAt: string }[]; activity24h: { action: string; n: number }[]; counts: Record<string, number> }
function System() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['admin', 'system'], queryFn: () => api<Sys>('/admin/system').then((r) => r.data), refetchInterval: 15000 });
  const requeue = useMutation({ mutationFn: () => api<{ pending: number; queued: number }>('/admin/jobs/requeue-scans', { method: 'POST' }).then((r) => r.data), onSuccess: (r) => { toast(`Re-queued ${r.queued} of ${r.pending} pending scans`); qc.invalidateQueries({ queryKey: ['admin', 'system'] }); } });
  if (q.isError) return <Card><ErrorState error={q.error} retry={q.refetch} /></Card>;
  const d = q.data; if (!d) return <Skeleton className="h-60" />;
  return <div className="space-y-6">
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{Object.entries(d.dependencies).map(([k, v]) => <div key={k} className="card flex items-center gap-3 p-4">
      {v.ok ? <CheckCircle2 className="h-6 w-6 text-emerald-500" /> : <XCircle className="h-6 w-6 text-rose-500" />}<div><p className="text-sm font-semibold capitalize text-slate-800">{k === 'engine' ? 'Python engine' : k}</p><p className="text-xs text-slate-500">{v.ok ? 'Healthy' : 'Unavailable'}{v.latencyMs !== undefined ? ` · ${v.latencyMs} ms` : ''}</p></div></div>)}</div>
    <div className="grid gap-6 xl:grid-cols-3">
      <Card title="Runtime" actions={<Server className="h-4 w-4 text-slate-400" />}><KeyValue items={[['Uptime', `${Math.floor(d.process.uptimeSec / 60)} min`], ['Memory', `${d.process.memoryMb} MB`], ['Node', d.process.node], ['Failed payouts', d.failedPayouts], ...Object.entries(d.counts).map(([k, v]) => [humanize(k), v] as [string, number])]} /></Card>
      <Card title="Document worker" actions={<Button size="sm" variant="secondary" icon={<RefreshCw className="h-3.5 w-3.5" />} loading={requeue.isPending} onClick={() => requeue.mutate()}>Requeue pending</Button>}>
        <KeyValue items={[['Queue depth', d.queue.documentScanDepth ?? 'Redis offline'], ['Pending scans', d.queue.pendingScans], ['Unrecovered failed jobs', d.failedJobs.length]]} />
        {d.failedJobs.length > 0 && <ul className="mt-3 space-y-1 text-xs text-rose-600">{d.failedJobs.map((j) => <li key={j.id}>{j.error} ({j.attempts}×)</li>)}</ul>}</Card>
      <Card title="Activity (24h)" actions={<Database className="h-4 w-4 text-slate-400" />} bodyClass="p-0"><ul className="divide-y divide-slate-100">{d.activity24h.map((a) => <li key={a.action} className="flex justify-between px-5 py-2 text-xs"><span className="font-mono">{a.action}</span><span className="font-semibold">{a.n}</span></li>)}</ul></Card>
    </div>
    <Card title="Notification sandbox outbox" subtitle="Email/SMS are recorded here — nothing is actually delivered" bodyClass="p-0">
      <Table empty={!d.notifications.length} head={<><th className="th">When</th><th className="th">Channel</th><th className="th">Recipient</th><th className="th">Subject</th><th className="th">Sandbox ref</th><th className="th">Status</th></>}>
        {d.notifications.map((n) => <tr key={n.id}><td className="td text-xs">{ago(n.createdAt)}</td><td className="td"><Tag tone="blue">{n.channel}</Tag></td><td className="td text-xs">{n.recipient}</td><td className="td text-sm">{n.subject}</td><td className="td font-mono text-[10px] text-slate-400">{n.providerRef}</td><td className="td"><StatusBadge status={n.status === 'SENT' ? 'SUCCEEDED' : 'FAILED'} /></td></tr>)}
      </Table></Card>
  </div>;
}
