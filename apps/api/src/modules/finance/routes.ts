import { Router } from 'express';
import { z } from 'zod';
import { and, count, desc, eq, sql, sum } from 'drizzle-orm';
import { db } from '../../db/client';
import { claims, insuredParties, payments, policies, webhookEvents } from '../../db/schema';
import { asyncHandler, ok, pageMeta, paginationSchema, uuidParam } from '../../lib/http';
import { conflict, notFound, unauthorized, unprocessable } from '../../lib/errors';
import { audit } from '../../lib/audit';
import { invalidate } from '../../lib/redis';
import { logger } from '../../lib/logger';
import { authorize } from '../../middleware/auth';
import { validate } from '../../middleware/validate';
import { idempotent } from '../../middleware/idempotency';
import { paymentSandbox, PaymentDeclinedError, verifyWebhookSignature } from '../../integrations/paymentSandbox';
import { notify } from '../../integrations/notifications';
import { transition } from '../claims/routes';

export const settlementRouter = Router({ mergeParams: true });
export const paymentsRouter = Router();
export const webhooksRouter = Router();

async function dispatchPayout(paymentId: string) {
  const [p] = await db.select({ p: payments, claimNumber: claims.claimNumber }).from(payments).innerJoin(claims, eq(claims.id, payments.claimId)).where(eq(payments.id, paymentId)).limit(1);
  try {
    const r = await paymentSandbox.createPayout({ amount: p.p.amount, idempotencyKey: p.p.idempotencyKey, reference: p.claimNumber, paymentId });
    const [u] = await db.update(payments).set({ status: 'PROCESSING', providerRef: r.providerRef, failureReason: null, updatedAt: new Date() })
      .where(and(eq(payments.id, paymentId), sql`${payments.status} IN ('PENDING','FAILED')`)).returning();
    return u ?? p.p;
  } catch (e) {
    const reason = e instanceof PaymentDeclinedError ? e.message : 'Payment provider unavailable';
    const [u] = await db.update(payments).set({ status: 'FAILED', failureReason: reason, updatedAt: new Date() }).where(eq(payments.id, paymentId)).returning();
    logger.warn({ paymentId, reason }, 'payout failed');
    return u;
  }
}

const settleSchema = z.object({ notes: z.string().trim().max(500).optional() });

/**
 * Record a settlement. Duplicate payouts are prevented in 3 layers:
 *  1) Idempotency-Key header (required) — retries replay the original response;
 *  2) row lock + APPROVED→SETTLEMENT_PENDING compare-and-set transition;
 *  3) UNIQUE(payments.claim_id) and UNIQUE(payments.idempotency_key) in PostgreSQL.
 * The provider call uses a deterministic idempotency key, so a retried dispatch never pays twice.
 */
settlementRouter.post('/', authorize('FINANCE_OFFICER'), idempotent({ required: true }), validate(uuidParam, 'params'), validate(settleSchema), asyncHandler(async (req, res) => {
  const claimId = req.params.id;
  const payment = await db.transaction(async (tx) => {
    const [c] = await tx.select().from(claims).where(eq(claims.id, claimId)).for('update').limit(1);
    if (!c) throw notFound('Claim');
    if (c.status === 'SETTLEMENT_PENDING' || c.status === 'SETTLED') throw conflict('ALREADY_SETTLED', `Settlement already ${c.status === 'SETTLED' ? 'completed' : 'in progress'} for ${c.claimNumber}`);
    if (c.status !== 'APPROVED') throw unprocessable('CLAIM_NOT_APPROVED', 'Only approved claims can be settled');
    if (!c.payableAmount || Number(c.payableAmount) <= 0) throw unprocessable('NOTHING_PAYABLE', 'No payable amount on claim');
    const [p] = await tx.insert(payments).values({
      type: 'CLAIM_SETTLEMENT', claimId: c.id, policyId: c.policyId, amount: c.payableAmount, status: 'PENDING',
      provider: paymentSandbox.name, idempotencyKey: `payout:${c.id}`, createdById: req.user!.id,
    }).returning();
    await transition(tx, c.id, 'APPROVED', 'SETTLEMENT_PENDING', req.user!.id, req.body.notes ?? 'Settlement initiated');
    await audit(req, { action: 'SETTLEMENT_INITIATED', entityType: 'Claim', entityId: c.id, metadata: { paymentId: p.id, amount: p.amount } }, tx);
    return p;
  }).catch((e) => { if ((e as { cause?: { code?: string } }).cause?.code === '23505') throw conflict('DUPLICATE_PAYOUT', 'A payout already exists for this claim'); throw e; });
  const dispatched = await dispatchPayout(payment.id);
  await invalidate('dash:*');
  ok(res, dispatched, 201);
}));

/** Controlled recovery path for FAILED payouts — re-dispatches the SAME payment with the SAME provider key. */
paymentsRouter.post('/:id/retry', authorize('FINANCE_OFFICER'), validate(uuidParam, 'params'), asyncHandler(async (req, res) => {
  const [p] = await db.select().from(payments).where(eq(payments.id, req.params.id)).limit(1);
  if (!p) throw notFound('Payment');
  if (p.status !== 'FAILED') throw conflict('INVALID_STATE', `Only FAILED payments can be retried (current: ${p.status})`);
  await audit(req, { action: 'PAYOUT_RETRIED', entityType: 'Payment', entityId: p.id });
  ok(res, await dispatchPayout(p.id));
}));

const listQuery = paginationSchema.extend({ status: z.enum(['PENDING', 'PROCESSING', 'SUCCEEDED', 'FAILED']).optional(), type: z.enum(['PREMIUM', 'CLAIM_SETTLEMENT']).optional() });
paymentsRouter.get('/', authorize('FINANCE_OFFICER', 'ADMIN'), validate(listQuery, 'query'), asyncHandler(async (req, res) => {
  const { page, pageSize, status, type } = req.query as unknown as z.infer<typeof listQuery>;
  const where = and(status ? eq(payments.status, status) : undefined, type ? eq(payments.type, type) : undefined);
  const [rows, [{ total }]] = await Promise.all([
    db.select({ p: payments, claimNumber: claims.claimNumber, policyNumber: policies.policyNumber, insuredName: insuredParties.fullName }).from(payments)
      .leftJoin(claims, eq(claims.id, payments.claimId)).leftJoin(policies, eq(policies.id, payments.policyId)).leftJoin(insuredParties, eq(insuredParties.id, policies.insuredPartyId))
      .where(where).orderBy(desc(payments.createdAt)).limit(pageSize).offset((page - 1) * pageSize),
    db.select({ total: count() }).from(payments).where(where),
  ]);
  ok(res, rows.map((r) => ({ ...r.p, claimNumber: r.claimNumber, policyNumber: r.policyNumber, insuredName: r.insuredName })), 200, pageMeta(page, pageSize, total));
}));

paymentsRouter.get('/summary', authorize('FINANCE_OFFICER', 'ADMIN'), asyncHandler(async (_req, res) => {
  const rows = await db.select({ type: payments.type, status: payments.status, n: count(), total: sum(payments.amount) }).from(payments).groupBy(payments.type, payments.status);
  const monthly = await db.execute(sql`
    SELECT to_char(date_trunc('month', created_at), 'YYYY-MM') AS month,
      COALESCE(SUM(amount) FILTER (WHERE type='PREMIUM' AND status='SUCCEEDED'),0)::text AS premium,
      COALESCE(SUM(amount) FILTER (WHERE type='CLAIM_SETTLEMENT' AND status='SUCCEEDED'),0)::text AS settlements
    FROM payments WHERE created_at > now() - interval '12 months' GROUP BY 1 ORDER BY 1`);
  const [awaiting] = await db.select({ n: count(), total: sum(claims.payableAmount) }).from(claims).where(eq(claims.status, 'APPROVED'));
  const pick = (t: string, s: string) => rows.find((r) => r.type === t && r.status === s);
  ok(res, {
    premiumRevenue: pick('PREMIUM', 'SUCCEEDED')?.total ?? '0',
    settlementsPaid: pick('CLAIM_SETTLEMENT', 'SUCCEEDED')?.total ?? '0',
    settlementsPaidCount: pick('CLAIM_SETTLEMENT', 'SUCCEEDED')?.n ?? 0,
    payoutsInFlight: rows.filter((r) => r.type === 'CLAIM_SETTLEMENT' && ['PENDING', 'PROCESSING'].includes(r.status)).reduce((s, r) => s + r.n, 0),
    payoutsFailed: pick('CLAIM_SETTLEMENT', 'FAILED')?.n ?? 0,
    awaitingSettlement: { count: awaiting.n, amount: awaiting.total ?? '0' },
    monthly: monthly.rows,
  });
}));

/** Payment provider webhook: HMAC signature + timestamp tolerance + event de-duplication + state guard. */
webhooksRouter.post('/payments', asyncHandler(async (req, res) => {
  const raw = req.rawBody?.toString('utf8') ?? '';
  if (!verifyWebhookSignature(raw, req.header('x-sandbox-signature'))) {
    logger.warn({ requestId: req.id }, 'webhook signature verification failed');
    throw unauthorized('Invalid webhook signature');
  }
  const evt = z.object({
    id: z.string().min(5).max(100), type: z.enum(['payment.succeeded', 'payment.failed']),
    data: z.object({ paymentId: z.string().uuid(), providerRef: z.string(), reason: z.string().optional() }),
  }).safeParse(req.body);
  if (!evt.success) throw unprocessable('INVALID_EVENT', 'Malformed webhook event');
  const { id, type, data } = evt.data;
  const result = await db.transaction(async (tx) => {
    const ins = await tx.insert(webhookEvents).values({ provider: 'sandbox-pay', eventId: id, type, payload: evt.data }).onConflictDoNothing().returning();
    if (!ins.length) return { duplicate: true };
    const [p] = await tx.select().from(payments).where(eq(payments.id, data.paymentId)).for('update').limit(1);
    if (!p || p.providerRef !== data.providerRef) throw unprocessable('UNKNOWN_PAYMENT', 'Webhook does not match a known payment');
    if (p.status === 'SUCCEEDED') return { duplicate: true };
    if (type === 'payment.failed') {
      await tx.update(payments).set({ status: 'FAILED', failureReason: data.reason ?? 'Provider reported failure', updatedAt: new Date() }).where(eq(payments.id, p.id));
      await audit(null, { action: 'PAYOUT_FAILED', entityType: 'Payment', entityId: p.id, metadata: { eventId: id } }, tx);
      return { processed: true };
    }
    await tx.update(payments).set({ status: 'SUCCEEDED', updatedAt: new Date() }).where(eq(payments.id, p.id));
    if (p.claimId) {
      await transition(tx, p.claimId, 'SETTLEMENT_PENDING', 'SETTLED', p.createdById, `Payout confirmed (${data.providerRef})`, { settledAt: new Date() });
    }
    await audit(null, { action: 'SETTLEMENT_COMPLETED', entityType: 'Payment', entityId: p.id, metadata: { eventId: id, claimId: p.claimId, providerRef: data.providerRef } }, tx);
    return { processed: true, claimId: p.claimId };
  });
  if ('claimId' in result && result.claimId) {
    const [c] = await db.select({ n: claims.claimNumber, amt: claims.payableAmount, uid: insuredParties.userId, email: insuredParties.email }).from(claims)
      .innerJoin(policies, eq(policies.id, claims.policyId)).innerJoin(insuredParties, eq(insuredParties.id, policies.insuredPartyId)).where(eq(claims.id, result.claimId));
    if (c) await notify({ userId: c.uid, channel: 'EMAIL', recipient: c.email, subject: `Claim ${c.n} settled`, body: `₹${c.amt} has been paid out.` });
    await invalidate('dash:*');
  }
  ok(res, { received: true, ...result });
}));
