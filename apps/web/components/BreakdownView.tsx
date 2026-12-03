import { AlertTriangle } from 'lucide-react';
import type { Breakdown } from '@/lib/types';
import { humanize, money } from '@/lib/format';
import { Tag } from './ui';

export function BreakdownView({ b }: { b: Breakdown }) {
  const rows: [string, string, boolean?][] = [['Base premium', b.base_premium], ['Coverage loading', b.coverage_loading], ['Risk loading', b.risk_loading], ['No-claim discount', `-${b.discount}`], ['Net premium', b.net_premium, true], ['GST', b.tax]];
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4">
      <div className="mb-3 flex items-center justify-between"><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Premium breakdown</p><Tag tone="blue">Rule v{b.rule_version}</Tag></div>
      <dl className="space-y-1.5 text-sm">{rows.map(([k, v, strong]) => (
        <div key={k} className={`flex justify-between ${strong ? 'border-t border-slate-200 pt-1.5 font-medium' : ''}`}><dt className="text-slate-600">{k}</dt><dd className="tabular text-slate-800">{v.startsWith('-') ? `− ${money(v.slice(1))}` : money(v)}</dd></div>))}
        <div className="flex items-baseline justify-between border-t border-slate-300 pt-2"><dt className="font-semibold text-navy-950">Total payable</dt><dd className="tabular text-xl font-bold text-navy-950">{money(b.gross_premium)}</dd></div>
      </dl>
      {Object.keys(b.factors).length > 0 && <div className="mt-3 flex flex-wrap gap-1.5">{Object.entries(b.factors).filter(([k]) => k !== 'seeded').map(([k, v]) => <Tag key={k}>{humanize(k.replace(/_pct$/, ''))}: {v}{k.endsWith('_pct') ? '%' : ''}</Tag>)}</div>}
      {b.referral_flags.length > 0 && <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900"><p className="flex items-center gap-1.5 font-semibold"><AlertTriangle className="h-3.5 w-3.5" />Underwriting referral flags (decision support)</p>
        <div className="mt-1.5 flex flex-wrap gap-1.5">{b.referral_flags.map((f) => <Tag key={f} tone="amber">{humanize(f)}</Tag>)}</div></div>}
    </div>
  );
}
