/** Exact decimal arithmetic on 2-dp money strings using BigInt paise. Heavy rating math lives in the Python engine. */
export function toPaise(v: string | number): bigint {
  const s = typeof v === 'number' ? v.toFixed(2) : v.trim();
  if (!/^-?\d+(\.\d{1,2})?$/.test(s)) throw new Error(`Invalid money value: ${v}`);
  const neg = s.startsWith('-');
  const [i, f = ''] = s.replace('-', '').split('.');
  const p = BigInt(i) * 100n + BigInt((f + '00').slice(0, 2));
  return neg ? -p : p;
}
export function fromPaise(p: bigint): string {
  const neg = p < 0n; const a = neg ? -p : p;
  return `${neg ? '-' : ''}${a / 100n}.${(a % 100n).toString().padStart(2, '0')}`;
}
export const addMoney = (...v: (string | number)[]) => fromPaise(v.reduce<bigint>((s, x) => s + toPaise(x), 0n));
export const cmpMoney = (a: string, b: string) => { const d = toPaise(a) - toPaise(b); return d === 0n ? 0 : d > 0n ? 1 : -1; };
