import { and, eq, inArray, lt, sql } from 'drizzle-orm';
import { db } from '../../db/client';
import { claims, payments, policies } from '../../db/schema';
import { fromPaise, toPaise } from '../../lib/money';

/** Marks lapsed ACTIVE policies as EXPIRED (idempotent; also run on a schedule). */
export async function expireLapsedPolicies() {
  const r = await db.update(policies).set({ status: 'EXPIRED', updatedAt: new Date() })
    .where(and(eq(policies.status, 'ACTIVE'), lt(policies.expiryDate, sql`CURRENT_DATE`))).returning({ id: policies.id });
  return r.length;
}

export const addDays = (iso: string, days: number) => {
  const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10);
};
export const addMonths = (iso: string, months: number) => {
  const d = new Date(`${iso}T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + months); d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10);
};
export const today = () => new Date().toISOString().slice(0, 10);

/** Sum of settlement payouts already paid/in-flight on a policy (for aggregate sum-insured limits). */
export async function paidOnPolicy(policyId: string, excludeClaimId?: string) {
  const rows = await db.select({ amount: payments.amount, claimId: payments.claimId }).from(payments)
    .innerJoin(claims, eq(claims.id, payments.claimId))
    .where(and(eq(claims.policyId, policyId), eq(payments.type, 'CLAIM_SETTLEMENT'), inArray(payments.status, ['PENDING', 'PROCESSING', 'SUCCEEDED'])));
  const approvedOpen = await db.select({ amount: claims.payableAmount, id: claims.id }).from(claims)
    .where(and(eq(claims.policyId, policyId), eq(claims.status, 'APPROVED')));
  const all = [...rows.map((r) => ({ id: r.claimId, amount: r.amount })), ...approvedOpen.map((r) => ({ id: r.id, amount: r.amount ?? '0' }))]
    .filter((r) => r.id !== excludeClaimId);
  return fromPaise(all.reduce((s, r) => s + toPaise(r.amount), 0n));
}
