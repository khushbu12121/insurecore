'use client';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { humanize, moneyCompact } from '@/lib/format';

export const PALETTE = ['#1b5ff5', '#14223d', '#59a3ff', '#0ea5e9', '#6366f1', '#10b981', '#f59e0b', '#e11d48'];
const axis = { fontSize: 11, fill: '#64748b' };
const tip = { contentStyle: { borderRadius: 10, border: '1px solid #e2e8f0', fontSize: 12, boxShadow: '0 8px 24px -8px rgba(11,20,40,.2)' } };
const monthLabel = (m: string) => { const [y, mo] = m.split('-'); return new Date(Number(y), Number(mo) - 1).toLocaleString('en', { month: 'short' }); };

export function ClaimsTrend({ data }: { data: { month: string; submitted: number; approved: number; rejected: number }[] }) {
  return <ResponsiveContainer width="100%" height={260}><BarChart data={data} barGap={2}><CartesianGrid vertical={false} stroke="#eef2f7" />
    <XAxis dataKey="month" tickFormatter={monthLabel} tick={axis} axisLine={false} tickLine={false} /><YAxis allowDecimals={false} tick={axis} axisLine={false} tickLine={false} width={28} />
    <Tooltip {...tip} labelFormatter={monthLabel} /><Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
    <Bar dataKey="submitted" name="Submitted" fill="#c4d3ea" radius={[4, 4, 0, 0]} /><Bar dataKey="approved" name="Approved" fill="#1b5ff5" radius={[4, 4, 0, 0]} /><Bar dataKey="rejected" name="Rejected" fill="#14223d" radius={[4, 4, 0, 0]} />
  </BarChart></ResponsiveContainer>;
}

export function Donut({ data, height = 240 }: { data: { name: string; value: number }[]; height?: number }) {
  const total = data.reduce((s, d) => s + d.value, 0);
  return <div><div className="relative"><ResponsiveContainer width="100%" height={height}><PieChart>
    <Pie data={data} dataKey="value" nameKey="name" innerRadius="58%" outerRadius="85%" paddingAngle={2} stroke="none">{data.map((_, i) => <Cell key={i} fill={PALETTE[i % PALETTE.length]} />)}</Pie>
    <Tooltip {...tip} formatter={(v: number, n: string) => [v, humanize(n)]} /></PieChart></ResponsiveContainer>
    <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center"><span className="text-2xl font-semibold text-navy-950">{total}</span><span className="text-[11px] text-slate-500">total</span></div></div>
    <ul className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-xs">{data.map((d, i) => <li key={d.name} className="flex items-center gap-2 text-slate-600"><span className="h-2 w-2 rounded-full" style={{ background: PALETTE[i % PALETTE.length] }} />{humanize(d.name)}<span className="ml-auto font-semibold text-slate-800">{d.value}</span></li>)}</ul></div>;
}

export function HBar({ data, height = 240, money }: { data: { name: string; value: number }[]; height?: number; money?: boolean }) {
  return <ResponsiveContainer width="100%" height={height}><BarChart data={data} layout="vertical" margin={{ left: 8 }}><CartesianGrid horizontal={false} stroke="#eef2f7" />
    <XAxis type="number" tick={axis} axisLine={false} tickLine={false} tickFormatter={money ? (v) => moneyCompact(v) : undefined} allowDecimals={false} />
    <YAxis type="category" dataKey="name" tick={axis} axisLine={false} tickLine={false} width={120} tickFormatter={humanize} />
    <Tooltip {...tip} formatter={(v: number) => (money ? moneyCompact(v) : v)} labelFormatter={humanize} /><Bar dataKey="value" fill="#1b5ff5" radius={[0, 4, 4, 0]} barSize={14} /></BarChart></ResponsiveContainer>;
}

export function MoneyArea({ data }: { data: { month: string; premium: string; settlements: string }[] }) {
  const d = data.map((r) => ({ month: r.month, premium: Number(r.premium), settlements: Number(r.settlements) }));
  return <ResponsiveContainer width="100%" height={260}><AreaChart data={d}><defs>
    <linearGradient id="gp" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#1b5ff5" stopOpacity={0.3} /><stop offset="100%" stopColor="#1b5ff5" stopOpacity={0} /></linearGradient>
    <linearGradient id="gs" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#14223d" stopOpacity={0.25} /><stop offset="100%" stopColor="#14223d" stopOpacity={0} /></linearGradient></defs>
    <CartesianGrid vertical={false} stroke="#eef2f7" /><XAxis dataKey="month" tickFormatter={monthLabel} tick={axis} axisLine={false} tickLine={false} />
    <YAxis tick={axis} axisLine={false} tickLine={false} tickFormatter={(v) => moneyCompact(v)} width={60} /><Tooltip {...tip} labelFormatter={monthLabel} formatter={(v: number) => moneyCompact(v)} /><Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
    <Area type="monotone" dataKey="premium" name="Premium collected" stroke="#1b5ff5" strokeWidth={2} fill="url(#gp)" />
    <Area type="monotone" dataKey="settlements" name="Claims paid" stroke="#14223d" strokeWidth={2} fill="url(#gs)" /></AreaChart></ResponsiveContainer>;
}

export function VolumeLine({ data }: { data: { month: string; count: number }[] }) {
  return <ResponsiveContainer width="100%" height={240}><AreaChart data={data}><defs><linearGradient id="gv" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#1b5ff5" stopOpacity={0.3} /><stop offset="100%" stopColor="#1b5ff5" stopOpacity={0} /></linearGradient></defs>
    <CartesianGrid vertical={false} stroke="#eef2f7" /><XAxis dataKey="month" tickFormatter={monthLabel} tick={axis} axisLine={false} tickLine={false} /><YAxis allowDecimals={false} tick={axis} axisLine={false} tickLine={false} width={32} />
    <Tooltip {...tip} labelFormatter={(m: string) => m} /><Area type="monotone" dataKey="count" name="Claims" stroke="#1b5ff5" strokeWidth={2} fill="url(#gv)" /></AreaChart></ResponsiveContainer>;
}
