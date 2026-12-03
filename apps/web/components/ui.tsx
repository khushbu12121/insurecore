'use client';
import clsx from 'clsx';
import { forwardRef, useEffect, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { AlertTriangle, CheckCircle2, Inbox, Loader2, X } from 'lucide-react';
import { ApiError } from '@/lib/api';
import { humanize } from '@/lib/format';

export const cn = clsx;

type BtnVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'success';
export const Button = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { variant?: BtnVariant; size?: 'sm' | 'md'; loading?: boolean; icon?: ReactNode }>(
  ({ variant = 'primary', size = 'md', loading, icon, className, children, disabled, ...rest }, ref) => (
    <button ref={ref} disabled={disabled || loading} className={cn(
      'inline-flex items-center justify-center gap-2 rounded-lg font-medium transition focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/40 disabled:cursor-not-allowed disabled:opacity-50',
      size === 'sm' ? 'px-2.5 py-1.5 text-xs' : 'px-4 py-2 text-sm',
      { primary: 'bg-navy-800 text-white hover:bg-navy-900 shadow-sm', secondary: 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 shadow-sm',
        ghost: 'text-slate-600 hover:bg-slate-100', danger: 'bg-rose-600 text-white hover:bg-rose-700 shadow-sm', success: 'bg-emerald-600 text-white hover:bg-emerald-700 shadow-sm' }[variant], className)} {...rest}>
      {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : icon}{children}
    </button>
  ));
Button.displayName = 'Button';

export function Card({ title, subtitle, actions, children, className, bodyClass }: { title?: ReactNode; subtitle?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; bodyClass?: string }) {
  return (
    <section className={cn('card', className)}>
      {(title || actions) && (
        <header className="flex items-start justify-between gap-4 border-b border-slate-100 px-5 py-4">
          <div><h3 className="text-sm font-semibold text-slate-900">{title}</h3>{subtitle && <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p>}</div>
          {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={cn('p-5', bodyClass)}>{children}</div>
    </section>
  );
}

export function PageHeader({ title, description, actions }: { title: string; description?: string; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div><h1 className="text-2xl font-semibold tracking-tight text-navy-950">{title}</h1>{description && <p className="mt-1 text-sm text-slate-500">{description}</p>}</div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

const STATUS_STYLE: Record<string, string> = {
  ACTIVE: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20', APPROVED: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20', SETTLED: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20',
  SUCCEEDED: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20', VERIFIED: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20', CLEAN: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20', UPHELD: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20',
  PENDING_REVIEW: 'bg-amber-50 text-amber-700 ring-amber-600/20', SUBMITTED: 'bg-sky-50 text-sky-700 ring-sky-600/20', UNDER_REVIEW: 'bg-indigo-50 text-indigo-700 ring-indigo-600/20',
  APPEALED: 'bg-violet-50 text-violet-700 ring-violet-600/20', SETTLEMENT_PENDING: 'bg-cyan-50 text-cyan-700 ring-cyan-600/20', PROCESSING: 'bg-cyan-50 text-cyan-700 ring-cyan-600/20',
  PENDING: 'bg-amber-50 text-amber-700 ring-amber-600/20', OPEN: 'bg-amber-50 text-amber-700 ring-amber-600/20',
  REJECTED: 'bg-rose-50 text-rose-700 ring-rose-600/20', FAILED: 'bg-rose-50 text-rose-700 ring-rose-600/20', CANCELLED: 'bg-rose-50 text-rose-700 ring-rose-600/20', DISMISSED: 'bg-rose-50 text-rose-700 ring-rose-600/20',
  EXPIRED: 'bg-slate-100 text-slate-600 ring-slate-500/20', CONVERTED: 'bg-navy-50 text-navy-700 ring-navy-600/20',
};
export function StatusBadge({ status, className }: { status: string; className?: string }) {
  return <span className={cn('inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset', STATUS_STYLE[status] ?? 'bg-slate-100 text-slate-600 ring-slate-500/20', className)}>
    <span className="h-1.5 w-1.5 rounded-full bg-current opacity-70" />{humanize(status)}</span>;
}
export function Tag({ children, tone = 'slate' }: { children: ReactNode; tone?: 'slate' | 'blue' | 'amber' | 'rose' | 'green' }) {
  const t = { slate: 'bg-slate-100 text-slate-700', blue: 'bg-brand-50 text-brand-700', amber: 'bg-amber-50 text-amber-800', rose: 'bg-rose-50 text-rose-700', green: 'bg-emerald-50 text-emerald-700' }[tone];
  return <span className={cn('inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-medium', t)}>{children}</span>;
}

export function Field({ label, error, hint, children, className }: { label: string; error?: string; hint?: string; children: ReactNode; className?: string }) {
  return <label className={cn('block', className)}><span className="label">{label}</span>{children}
    {error ? <span role="alert" className="mt-1 block text-xs font-medium text-rose-600">{error}</span> : hint ? <span className="mt-1 block text-xs text-slate-400">{hint}</span> : null}</label>;
}
export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>((p, ref) => <input ref={ref} {...p} className={cn('input', p.className)} />);
Input.displayName = 'Input';
export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>((p, ref) => <select ref={ref} {...p} className={cn('input pr-8', p.className)} />);
Select.displayName = 'Select';
export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>((p, ref) => <textarea ref={ref} rows={3} {...p} className={cn('input', p.className)} />);
Textarea.displayName = 'Textarea';

export function Modal({ open, onClose, title, children, footer, wide }: { open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-navy-950/40 p-4 pt-[8vh] backdrop-blur-[2px]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={title} className={cn('w-full rounded-2xl bg-white shadow-pop', wide ? 'max-w-3xl' : 'max-w-lg')}>
        <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
          <h2 className="text-base font-semibold text-navy-950">{title}</h2>
          <button onClick={onClose} className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600" aria-label="Close"><X className="h-4 w-4" /></button>
        </div>
        <div className="px-6 py-5">{children}</div>
        {footer && <div className="flex justify-end gap-2 rounded-b-2xl border-t border-slate-100 bg-slate-50/60 px-6 py-3">{footer}</div>}
      </div>
    </div>
  );
}

export function Spinner({ label = 'Loading…' }: { label?: string }) {
  return <div className="flex items-center justify-center gap-2 py-12 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" />{label}</div>;
}
export function Skeleton({ className }: { className?: string }) { return <div className={cn('animate-pulse rounded-md bg-slate-200/70', className)} />; }
export function EmptyState({ title, description, action }: { title: string; description?: string; action?: ReactNode }) {
  return <div className="flex flex-col items-center justify-center px-6 py-12 text-center"><div className="mb-3 rounded-full bg-slate-100 p-3"><Inbox className="h-5 w-5 text-slate-400" /></div>
    <p className="text-sm font-semibold text-slate-700">{title}</p>{description && <p className="mt-1 max-w-sm text-sm text-slate-500">{description}</p>}{action && <div className="mt-4">{action}</div>}</div>;
}
export function ErrorState({ error, retry }: { error: unknown; retry?: () => void }) {
  const e = error as ApiError;
  return <div role="alert" className="flex flex-col items-center px-6 py-10 text-center"><div className="mb-3 rounded-full bg-rose-50 p-3"><AlertTriangle className="h-5 w-5 text-rose-500" /></div>
    <p className="text-sm font-semibold text-slate-800">{e?.status === 403 ? 'Access denied' : 'Something went wrong'}</p>
    <p className="mt-1 max-w-md text-sm text-slate-500">{e?.message ?? 'Unexpected error'}</p>{e?.requestId && <p className="mt-1 font-mono text-[11px] text-slate-400">Request ID: {e.requestId}</p>}
    {retry && <Button variant="secondary" size="sm" className="mt-4" onClick={retry}>Try again</Button>}</div>;
}
export function Alert({ tone = 'error', children }: { tone?: 'error' | 'success' | 'info' | 'warning'; children: ReactNode }) {
  const t = { error: 'border-rose-200 bg-rose-50 text-rose-800', success: 'border-emerald-200 bg-emerald-50 text-emerald-800', info: 'border-brand-200 bg-brand-50 text-navy-800', warning: 'border-amber-200 bg-amber-50 text-amber-900' }[tone];
  return <div role={tone === 'error' ? 'alert' : 'status'} className={cn('rounded-lg border px-3.5 py-2.5 text-sm', t)}>{children}</div>;
}
export function ApiErrorAlert({ error }: { error: unknown }) {
  if (!error) return null;
  const e = error as ApiError;
  const details = Array.isArray(e.details) ? e.details : null;
  return <Alert><p className="font-medium">{e.message}</p>{details && <ul className="mt-1 list-disc pl-5 text-xs">{details.map((d, i) => <li key={i}>{typeof d === 'string' ? d : `${(d as { path?: string }).path ? `${(d as { path: string }).path}: ` : ''}${(d as { message?: string }).message ?? JSON.stringify(d)}`}</li>)}</ul>}</Alert>;
}

export function Stat({ label, value, icon, hint, tone = 'navy' }: { label: string; value: ReactNode; icon?: ReactNode; hint?: ReactNode; tone?: 'navy' | 'blue' | 'green' | 'amber' | 'rose' | 'violet' }) {
  const t = { navy: 'bg-navy-50 text-navy-700', blue: 'bg-brand-50 text-brand-600', green: 'bg-emerald-50 text-emerald-600', amber: 'bg-amber-50 text-amber-600', rose: 'bg-rose-50 text-rose-600', violet: 'bg-violet-50 text-violet-600' }[tone];
  return <div className="card flex items-start gap-4 p-5"><div className={cn('rounded-xl p-2.5', t)}>{icon}</div>
    <div className="min-w-0"><p className="text-xs font-medium text-slate-500">{label}</p><p className="tabular mt-1 truncate text-xl font-semibold text-navy-950">{value}</p>{hint && <p className="mt-0.5 text-xs text-slate-400">{hint}</p>}</div></div>;
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { id: T; label: string; count?: number }[]; value: T; onChange: (v: T) => void }) {
  return <div role="tablist" className="mb-5 flex gap-1 overflow-x-auto border-b border-slate-200">{tabs.map((t) => (
    <button key={t.id} role="tab" aria-selected={value === t.id} onClick={() => onChange(t.id)} className={cn('-mb-px whitespace-nowrap border-b-2 px-3.5 py-2.5 text-sm font-medium transition',
      value === t.id ? 'border-brand-600 text-navy-900' : 'border-transparent text-slate-500 hover:text-slate-700')}>
      {t.label}{t.count !== undefined && <span className="ml-2 rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">{t.count}</span>}</button>))}</div>;
}

export function Pagination({ meta, onPage }: { meta?: { page: number; totalPages: number; total: number }; onPage: (p: number) => void }) {
  if (!meta || meta.totalPages <= 1) return null;
  return <div className="flex items-center justify-between border-t border-slate-100 px-4 py-3 text-xs text-slate-500"><span>{meta.total} records · page {meta.page} of {meta.totalPages}</span>
    <div className="flex gap-2"><Button size="sm" variant="secondary" disabled={meta.page <= 1} onClick={() => onPage(meta.page - 1)}>Previous</Button>
      <Button size="sm" variant="secondary" disabled={meta.page >= meta.totalPages} onClick={() => onPage(meta.page + 1)}>Next</Button></div></div>;
}

export function Table({ head, children, empty }: { head: ReactNode; children: ReactNode; empty?: boolean }) {
  return <div className="overflow-x-auto"><table className="min-w-full divide-y divide-slate-100"><thead className="bg-slate-50/70"><tr>{head}</tr></thead>
    <tbody className="divide-y divide-slate-100">{children}</tbody></table>{empty && <EmptyState title="No records found" description="Try adjusting filters or create a new record." />}</div>;
}

let pushToast: ((t: { msg: string; tone?: 'success' | 'error' }) => void) | null = null;
export const toast = (msg: string, tone: 'success' | 'error' = 'success') => pushToast?.({ msg, tone });
export function Toaster() {
  const [items, setItems] = useState<{ id: number; msg: string; tone?: 'success' | 'error' }[]>([]);
  useEffect(() => { pushToast = (t) => { const id = Date.now() + Math.random(); setItems((x) => [...x, { id, ...t }]); setTimeout(() => setItems((x) => x.filter((i) => i.id !== id)), 4000); }; return () => { pushToast = null; }; }, []);
  return <div aria-live="polite" className="fixed bottom-4 right-4 z-[60] flex flex-col gap-2">{items.map((t) => (
    <div key={t.id} className={cn('flex items-center gap-2 rounded-lg px-4 py-3 text-sm font-medium text-white shadow-pop', t.tone === 'error' ? 'bg-rose-600' : 'bg-navy-900')}>
      {t.tone === 'error' ? <AlertTriangle className="h-4 w-4" /> : <CheckCircle2 className="h-4 w-4 text-emerald-300" />}{t.msg}</div>))}</div>;
}

export function KeyValue({ items, cols = 2 }: { items: [string, ReactNode][]; cols?: 2 | 3 | 4 }) {
  return <dl className={cn('grid gap-x-6 gap-y-4', { 2: 'sm:grid-cols-2', 3: 'sm:grid-cols-3', 4: 'sm:grid-cols-2 lg:grid-cols-4' }[cols])}>{items.map(([k, v]) => (
    <div key={k}><dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">{k}</dt><dd className="tabular mt-0.5 text-sm font-medium text-slate-800">{v}</dd></div>))}</dl>;
}
