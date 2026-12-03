'use client';
import { Suspense, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { ArrowRight, BadgeCheck, FileLock2, Gauge, Lock, Mail } from 'lucide-react';
import { useAuth, ROLE_LABEL } from '@/lib/auth';
import { Logo } from '@/components/shell';
import { Button, Field, Input, ApiErrorAlert, cn } from '@/components/ui';
import type { Role } from '@/lib/api';

const schema = z.object({ email: z.string().email('Enter a valid email'), password: z.string().min(1, 'Password is required') });
type F = z.infer<typeof schema>;
const DEMO: { email: string; role: Role }[] = [
  { email: 'policyholder@insurecore.test', role: 'POLICYHOLDER' }, { email: 'agent@insurecore.test', role: 'AGENT' },
  { email: 'underwriter@insurecore.test', role: 'UNDERWRITER' }, { email: 'claims@insurecore.test', role: 'CLAIMS_OFFICER' },
  { email: 'finance@insurecore.test', role: 'FINANCE_OFFICER' }, { email: 'admin@insurecore.test', role: 'ADMIN' },
];

function LoginForm() {
  const { login } = useAuth();
  const router = useRouter();
  const next = useSearchParams().get('next');
  const [error, setError] = useState<unknown>(null);
  const { register, handleSubmit, setValue, formState: { errors, isSubmitting }, watch } = useForm<F>({ resolver: zodResolver(schema), defaultValues: { email: '', password: '' } });
  const email = watch('email');
  const onSubmit = async (v: F) => {
    setError(null);
    try { await login(v.email, v.password); router.replace(next && next.startsWith('/') ? next : '/dashboard'); } catch (e) { setError(e); }
  };
  return (
    <div className="grid min-h-screen lg:grid-cols-[1.1fr_1fr]">
      <div className="relative hidden overflow-hidden bg-navy-950 p-12 text-white lg:flex lg:flex-col">
        <div className="absolute -right-32 -top-32 h-[28rem] w-[28rem] rounded-full bg-brand-600/30 blur-3xl" />
        <div className="absolute -bottom-40 -left-20 h-[26rem] w-[26rem] rounded-full bg-navy-600/40 blur-3xl" />
        <div className="relative"><Logo light /></div>
        <div className="relative mt-auto max-w-lg">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-brand-300">Digital insurance operations</p>
          <h1 className="mt-4 text-4xl font-semibold leading-tight tracking-tight">Quote, underwrite, issue and settle — on one auditable platform.</h1>
          <p className="mt-4 text-navy-200">Every premium is calculated with exact decimals, every claim decision is traceable, and no claim can ever be paid twice.</p>
          <div className="mt-10 grid grid-cols-3 gap-4">
            {[{ i: Gauge, t: 'Decimal rating engine', d: 'Versioned rules' }, { i: BadgeCheck, t: 'Idempotent payouts', d: 'No double settlement' }, { i: FileLock2, t: 'Immutable audit', d: 'Every action logged' }].map(({ i: I, t, d }) => (
              <div key={t} className="rounded-xl border border-white/10 bg-white/5 p-4 backdrop-blur"><I className="h-5 w-5 text-brand-300" /><p className="mt-3 text-sm font-semibold">{t}</p><p className="text-xs text-navy-300">{d}</p></div>))}
          </div>
        </div>
        <p className="relative mt-10 text-[11px] text-navy-400">Educational assessment build · synthetic data only · sandbox payment, KYC and messaging providers</p>
      </div>
      <div className="flex items-center justify-center bg-white px-6 py-12">
        <div className="w-full max-w-sm">
          <div className="lg:hidden"><Logo /></div>
          <h2 className="mt-8 text-2xl font-semibold tracking-tight text-navy-950 lg:mt-0">Sign in</h2>
          <p className="mt-1 text-sm text-slate-500">Use a demo account below or your credentials.</p>
          <form onSubmit={handleSubmit(onSubmit)} className="mt-8 space-y-4" noValidate>
            <ApiErrorAlert error={error} />
            <Field label="Email" error={errors.email?.message}>
              <div className="relative"><Mail className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" /><Input {...register('email')} type="email" autoComplete="email" placeholder="you@insurecore.test" className="pl-9" /></div>
            </Field>
            <Field label="Password" error={errors.password?.message}>
              <div className="relative"><Lock className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" /><Input {...register('password')} type="password" autoComplete="current-password" placeholder="••••••••" className="pl-9" /></div>
            </Field>
            <Button type="submit" loading={isSubmitting} className="w-full py-2.5">Sign in <ArrowRight className="h-4 w-4" /></Button>
          </form>
          <div className="mt-8">
            <p className="label">Demo accounts · password <span className="font-mono normal-case text-navy-700">Demo@12345</span></p>
            <div className="mt-2 grid grid-cols-2 gap-2">{DEMO.map((d) => (
              <button key={d.email} type="button" onClick={() => { setValue('email', d.email); setValue('password', 'Demo@12345'); }}
                className={cn('rounded-lg border px-3 py-2 text-left text-xs transition hover:border-brand-400 hover:bg-brand-50', email === d.email ? 'border-brand-500 bg-brand-50' : 'border-slate-200')}>
                <span className="block font-semibold text-navy-900">{ROLE_LABEL[d.role]}</span><span className="block truncate text-slate-500">{d.email}</span></button>))}</div>
          </div>
        </div>
      </div>
    </div>
  );
}
export default function LoginPage() { return <Suspense><LoginForm /></Suspense>; }
