import { Router } from 'express';
import { z } from 'zod';
import { and, count, desc, eq, ilike, or } from 'drizzle-orm';
import { db, type Tx } from '../../db/client';
import { appeals, claimDecisions, claimEvents, claims, coverages, documents, insuredParties, payments, policies, products, users } from '../../db/schema';
import { asyncHandler, ok, pageMeta, paginationSchema, uuidParam } from '../../lib/http';
import { conflict, forbidden, notFound, unprocessable } from '../../lib/errors';
import { claimNumber } from '../../lib/ids';
import { audit } from '../../lib/audit';
import { invalidate } from '../../lib/redis';
import { authorize } from '../../middleware/auth';
import { validate } from '../../middleware/validate';
import { idempotent } from '../../middleware/idempotency';
import { assertInsuredAccess, insuredScope } from '../access';
import { engine } from '../../integrations/engineClient';
import { notify } from '../../integrations/notifications';
import { eligibilityInput } from '../policies/routes';
import { expireLapsedPolicies, paidOnPolicy } from '../policies/service';

export const claimsRouter = Router();
type ClaimStatus = typeof claims.$inferSelect['status'];

/** Explicit state machine — every transition is validated here and enforced atomically in SQL. */
export const TRANSITIONS: Record<ClaimStatus, ClaimStatus[]> = {
  SUBMITTED: ['UNDER_REVIEW'],
  UNDER_REVIEW: ['APPROVED', 'REJECTED'],
  APPROVED: ['SETTLEMENT_PENDING'],
  REJECTED: ['APPEALED'],
  APPEALED: ['UNDER_REVIEW', 'REJECTED'],
  SETTLEMENT_PENDING: ['SETTLED'],
  SETTLED: [],
};

/** Atomic compare-and-set transition. Returns the updated row or throws 409 if another request won the race. */
export async function transition(tx: Tx, claimId: string, from: ClaimStatus, to: ClaimStatus, actorId: string, note: string | null, patch: Partial<typeof claims.$inferInsert> = {}) {
  if (!TRANSITIONS[from].includes(to)) throw conflict('INVALID_TRANSITION', `Cannot move claim from ${from} to ${to}`);
  const [cur] = await tx.select({ version: claims.version }).from(claims).where(eq(claims.id, claimId)).limit(1);
  const [row] = await tx.update(claims).set({ ...patch, status: to, version: (cur?.version ?? 0) + 1, updatedAt: new Date() })
    .where(and(eq(claims.id, claimId), eq(claims.status, from))).returning();
  if (!row) throw conflict('CONCURRENT_MODIFICATION', `Claim is no longer ${from}; it was already processed`);
  await tx.insert(claimEvents).values({ claimId, fromStatus: from, toStatus: to, actorId, note });
  return row;
}

async function loadClaim(id: string) {
  const [r] = await db.select({ claim: claims, policy: policies, party: insuredParties, product: products }).from(claims)
    .innerJoin(policies, eq(policies.id, claims.policyId)).innerJoin(insuredParties, eq(insuredParties.id, policies.insuredPartyId))
    .innerJoin(products, eq(products.id, policies.productId)).where(eq(claims.id, id)).limit(1);
  if (!r) throw notFound('Claim');
  return r;
}
export async function loadClaimForUser(id: string, user: NonNullable<Express.Request['user']>) {
  const r = await loadClaim(id);
  if (user.role === 'UNDERWRITER') throw forbidden('Underwriters do not have access to claim files');
  assertInsuredAccess(user, r.party, r.policy.agentId);
  return r;
}

const money = z.union([z.string(), z.number()]).transform(String).refine((v) => /^\d+(\.\d{1,2})?$/.test(v) && Number(v) > 0, 'Must be a positive amount with ≤2 decimals');
const submitSchema = z.object({
  policyId: z.string().uuid(),
  category: z.string().regex(/^[A-Z_]{2,40}$/),
  incidentDate: z.string().date(),
  description: z.string().trim().min(20, 'Please describe the incident (min 20 characters)').max(4000),
  claimedAmount: money,
});

claimsRouter.post('/', authorize('POLICYHOLDER', 'AGENT'), idempotent(), validate(submitSchema), asyncHandler(async (req, res) => {
  const b = req.body as z.infer<typeof submitSchema>;
  await expireLapsedPolicies();
  const [r] = await db.select({ policy: policies, party: insuredParties, product: products }).from(policies)
    .innerJoin(insuredParties, eq(insuredParties.id, policies.insuredPartyId)).innerJoin(products, eq(products.id, policies.productId))
    .where(eq(policies.id, b.policyId)).limit(1);
  if (!r) throw notFound('Policy');
  assertInsuredAccess(req.user!, r.party, r.policy.agentId);
  const elig = await engine.claimEligibility(eligibilityInput(r.policy, r.product, b.incidentDate, b.category, b.claimedAmount, await paidOnPolicy(r.policy.id)));
  if (!elig.eligible) throw unprocessable('CLAIM_NOT_ELIGIBLE', 'Claim is not eligible under this policy', elig.reasons);
  const dedupeKey = `${r.policy.id}|${b.incidentDate}|${b.category}|${Number(b.claimedAmount).toFixed(2)}`;
  const [dup] = await db.select({ claimNumber: claims.claimNumber }).from(claims).where(eq(claims.dedupeKey, dedupeKey)).limit(1);
  if (dup) throw conflict('DUPLICATE_CLAIM', `A claim for this incident already exists (${dup.claimNumber})`);
  const row = await db.transaction(async (tx) => {
    const [c] = await tx.insert(claims).values({
      claimNumber: claimNumber(), policyId: r.policy.id, submittedById: req.user!.id, category: b.category, incidentDate: b.incidentDate,
      description: b.description, claimedAmount: b.claimedAmount, dedupeKey,
    }).returning();
    await tx.insert(claimEvents).values({ claimId: c.id, fromStatus: null, toStatus: 'SUBMITTED', actorId: req.user!.id, note: 'Claim submitted' });
    await audit(req, { action: 'CLAIM_SUBMITTED', entityType: 'Claim', entityId: c.id, metadata: { claimNumber: c.claimNumber, amount: c.claimedAmount, ruleVersion: elig.rule_version } }, tx);
    return c;
  }).catch((e) => { if ((e as { cause?: { code?: string } }).cause?.code === '23505') throw conflict('DUPLICATE_CLAIM', 'A claim for this incident already exists'); throw e; });
  await notify({ userId: r.party.userId, channel: 'SMS', recipient: r.party.phone, subject: 'Claim received', body: `Claim ${row.claimNumber} received. Upload evidence to speed up review.` });
  await invalidate('dash:*');
  ok(res, row, 201);
}));

const listQuery = paginationSchema.extend({
  status: z.enum(['SUBMITTED', 'UNDER_REVIEW', 'APPROVED', 'REJECTED', 'APPEALED', 'SETTLEMENT_PENDING', 'SETTLED']).optional(),
  q: z.string().max(60).optional(), mine: z.enum(['true', 'false']).optional(),
});
claimsRouter.get('/', validate(listQuery, 'query'), asyncHandler(async (req, res) => {
  if (req.user!.role === 'UNDERWRITER') throw forbidden('Underwriters do not have access to claim files');
  const { page, pageSize, status, q, mine } = req.query as unknown as z.infer<typeof listQuery>;
  const where = and(insuredScope(req.user!), status ? eq(claims.status, status) : undefined,
    q ? or(ilike(claims.claimNumber, `%${q}%`), ilike(policies.policyNumber, `%${q}%`), ilike(insuredParties.fullName, `%${q}%`)) : undefined,
    mine === 'true' ? eq(claims.assignedOfficerId, req.user!.id) : undefined);
  const [rows, [{ total }]] = await Promise.all([
    db.select({ claim: claims, policyNumber: policies.policyNumber, insuredName: insuredParties.fullName, productName: products.name, officerName: users.name })
      .from(claims).innerJoin(policies, eq(policies.id, claims.policyId)).innerJoin(insuredParties, eq(insuredParties.id, policies.insuredPartyId))
      .innerJoin(products, eq(products.id, policies.productId)).leftJoin(users, eq(users.id, claims.assignedOfficerId))
      .where(where).orderBy(desc(claims.submittedAt)).limit(pageSize).offset((page - 1) * pageSize),
    db.select({ total: count() }).from(claims).innerJoin(policies, eq(policies.id, claims.policyId)).innerJoin(insuredParties, eq(insuredParties.id, policies.insuredPartyId)).where(where),
  ]);
  ok(res, rows.map((r) => ({ ...r.claim, dedupeKey: undefined, policyNumber: r.policyNumber, insuredName: r.insuredName, productName: r.productName, officerName: r.officerName })), 200, pageMeta(page, pageSize, total));
}));

claimsRouter.get('/:id', validate(uuidParam, 'params'), asyncHandler(async (req, res) => {
  const r = await loadClaimForUser(req.params.id, req.user!);
  const [events, decisions, docs, [appeal], [payment], covs] = await Promise.all([
    db.select({ e: claimEvents, actorName: users.name, actorRole: users.role }).from(claimEvents).innerJoin(users, eq(users.id, claimEvents.actorId)).where(eq(claimEvents.claimId, r.claim.id)).orderBy(claimEvents.createdAt),
    db.select({ d: claimDecisions, by: users.name }).from(claimDecisions).innerJoin(users, eq(users.id, claimDecisions.decidedById)).where(eq(claimDecisions.claimId, r.claim.id)).orderBy(claimDecisions.createdAt),
    db.select({ d: documents, by: users.name }).from(documents).innerJoin(users, eq(users.id, documents.uploadedById)).where(eq(documents.claimId, r.claim.id)).orderBy(documents.createdAt),
    db.select().from(appeals).where(eq(appeals.claimId, r.claim.id)).limit(1),
    db.select().from(payments).where(eq(payments.claimId, r.claim.id)).limit(1),
    db.select().from(coverages).where(eq(coverages.productId, r.product.id)),
  ]);
  const officer = r.claim.assignedOfficerId ? (await db.select({ name: users.name }).from(users).where(eq(users.id, r.claim.assignedOfficerId)))[0]?.name : null;
  const isCustomer = ['POLICYHOLDER', 'AGENT'].includes(req.user!.role);
  ok(res, {
    ...r.claim, dedupeKey: undefined, assessmentNotes: isCustomer ? undefined : r.claim.assessmentNotes, officerName: officer,
    policy: { id: r.policy.id, policyNumber: r.policy.policyNumber, sumInsured: r.policy.sumInsured, deductible: r.policy.deductible, effectiveDate: r.policy.effectiveDate, expiryDate: r.policy.expiryDate, status: r.policy.status, coverageCodes: r.policy.coverageCodes },
    product: { name: r.product.name, category: r.product.category, exclusions: r.product.exclusions, coverages: covs },
    insured: { fullName: r.party.fullName },
    events: events.map((e) => ({ ...e.e, actorName: e.actorName, actorRole: e.actorRole })),
    decisions: decisions.map((d) => ({ ...d.d, decidedByName: d.by })),
    documents: docs.map((d) => ({ ...d.d, storageKey: undefined, uploadedByName: d.by })),
    appeal: appeal ?? null, payment: payment ?? null,
  });
}));

/** Start review: completeness check (≥1 clean/pending evidence document) + assignment to the reviewing officer. */
claimsRouter.post('/:id/review', authorize('CLAIMS_OFFICER'), validate(uuidParam, 'params'), asyncHandler(async (req, res) => {
  const r = await loadClaim(req.params.id);
  const docs = await db.select({ s: documents.scanStatus }).from(documents).where(eq(documents.claimId, r.claim.id));
  const usable = docs.filter((d) => d.s !== 'REJECTED').length;
  if (r.claim.status === 'SUBMITTED' && usable === 0) throw unprocessable('MISSING_EVIDENCE', 'Claim is incomplete: at least one valid evidence document is required before review');
  const row = await db.transaction(async (tx) => {
    const c = await transition(tx, r.claim.id, r.claim.status, 'UNDER_REVIEW', req.user!.id, 'Review started; assigned to officer', { assignedOfficerId: req.user!.id });
    await audit(req, { action: 'CLAIM_REVIEW_STARTED', entityType: 'Claim', entityId: c.id }, tx);
    return c;
  });
  await invalidate('dash:*');
  ok(res, row);
}));

const notesSchema = z.object({ notes: z.string().trim().min(5).max(4000) });
claimsRouter.post('/:id/notes', authorize('CLAIMS_OFFICER'), validate(uuidParam, 'params'), validate(notesSchema), asyncHandler(async (req, res) => {
  const r = await loadClaim(req.params.id);
  if (r.claim.status !== 'UNDER_REVIEW') throw unprocessable('INVALID_STATE', 'Assessment notes can only be added during review');
  const stamp = `[${new Date().toISOString().slice(0, 16).replace('T', ' ')} ${req.user!.name}] ${req.body.notes}`;
  const [row] = await db.update(claims).set({ assessmentNotes: r.claim.assessmentNotes ? `${r.claim.assessmentNotes}\n${stamp}` : stamp, updatedAt: new Date() }).where(eq(claims.id, r.claim.id)).returning();
  await audit(req, { action: 'CLAIM_NOTE_ADDED', entityType: 'Claim', entityId: r.claim.id });
  ok(res, { assessmentNotes: row.assessmentNotes });
}));

const decisionSchema = z.discriminatedUnion('decision', [
  z.object({ decision: z.literal('APPROVE'), assessedAmount: money, reason: z.string().trim().min(5).max(2000) }),
  z.object({ decision: z.literal('REJECT'), reason: z.string().trim().min(10, 'A rejection reason (min 10 chars) is required').max(2000) }),
]);

/** Approve/Reject. Approval amount is calculated by the engine (coverage cap, aggregate limit, deductible). */
claimsRouter.post('/:id/decision', authorize('CLAIMS_OFFICER'), validate(uuidParam, 'params'), validate(decisionSchema), asyncHandler(async (req, res) => {
  const b = req.body as z.infer<typeof decisionSchema>;
  const r = await loadClaim(req.params.id);
  if (r.claim.status !== 'UNDER_REVIEW') throw conflict('INVALID_STATE', `Claim is ${r.claim.status}; only claims under review can be decided`);
  if (r.claim.assignedOfficerId && r.claim.assignedOfficerId !== req.user!.id) throw forbidden('Only the assigned claims officer can decide this claim');
  let calc: Awaited<ReturnType<typeof engine.claimCalc>> | null = null;
  if (b.decision === 'APPROVE') {
    const cov = (await db.select().from(coverages).where(and(eq(coverages.productId, r.product.id), eq(coverages.code, r.claim.category))))[0];
    calc = await engine.claimCalc({
      claimed_amount: r.claim.claimedAmount, assessed_amount: b.assessedAmount, sum_insured: r.policy.sumInsured,
      coverage_limit_pct: cov?.limitPct ?? '100', deductible: r.policy.deductible, already_paid: await paidOnPolicy(r.policy.id, r.claim.id),
    });
    if (Number(calc.payable_amount) <= 0) throw unprocessable('NOTHING_PAYABLE', 'Payable amount after deductible is zero — reject the claim instead', calc);
  }
  const row = await db.transaction(async (tx) => {
    const to = b.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED';
    const c = await transition(tx, r.claim.id, 'UNDER_REVIEW', to, req.user!.id, b.reason, {
      decidedAt: new Date(), decisionReason: b.reason,
      ...(calc ? { approvedAmount: calc.assessed_amount, deductibleApplied: calc.deductible_applied, payableAmount: calc.payable_amount } : {}),
    });
    await tx.insert(claimDecisions).values({ claimId: c.id, decision: b.decision, amount: calc?.payable_amount ?? null, reason: b.reason, decidedById: req.user!.id, ruleVersion: calc?.rule_version ?? null });
    await audit(req, { action: b.decision === 'APPROVE' ? 'CLAIM_APPROVED' : 'CLAIM_REJECTED', entityType: 'Claim', entityId: c.id, metadata: { reason: b.reason, calc } }, tx);
    return c;
  });
  await notify({ userId: r.party.userId, channel: 'EMAIL', recipient: r.party.email, subject: `Claim ${row.claimNumber} ${row.status.toLowerCase()}`, body: b.decision === 'APPROVE' ? `Approved payable amount: ₹${row.payableAmount}` : `Reason: ${b.reason}. You may appeal within 30 days.` });
  await invalidate('dash:*');
  ok(res, { ...row, calculation: calc });
}));

const appealSchema = z.object({ reason: z.string().trim().min(20, 'Explain the grounds for appeal (min 20 characters)').max(4000) });
claimsRouter.post('/:id/appeal', authorize('POLICYHOLDER', 'AGENT'), idempotent(), validate(uuidParam, 'params'), validate(appealSchema), asyncHandler(async (req, res) => {
  const r = await loadClaimForUser(req.params.id, req.user!);
  if (r.claim.status !== 'REJECTED') throw unprocessable('INVALID_STATE', 'Only rejected claims can be appealed');
  if (r.claim.decidedAt && Date.now() - r.claim.decidedAt.getTime() > 30 * 86400_000) throw unprocessable('APPEAL_WINDOW_CLOSED', 'Appeals must be lodged within 30 days of the decision');
  const result = await db.transaction(async (tx) => {
    const [a] = await tx.insert(appeals).values({ claimId: r.claim.id, reason: req.body.reason, submittedById: req.user!.id }).returning()
      .catch((e) => { if ((e as { cause?: { code?: string } }).cause?.code === '23505') throw conflict('APPEAL_EXISTS', 'An appeal has already been lodged for this claim'); throw e; });
    await transition(tx, r.claim.id, 'REJECTED', 'APPEALED', req.user!.id, 'Appeal lodged');
    await audit(req, { action: 'CLAIM_APPEALED', entityType: 'Claim', entityId: r.claim.id }, tx);
    return a;
  });
  await invalidate('dash:*');
  ok(res, result, 201);
}));

const resolveSchema = z.object({ outcome: z.enum(['UPHOLD', 'DISMISS']), resolution: z.string().trim().min(10).max(2000) });
/** Appeal resolution — segregation of duties: the officer who rejected the claim cannot decide its appeal. */
claimsRouter.post('/:id/appeal/resolve', authorize('CLAIMS_OFFICER'), validate(uuidParam, 'params'), validate(resolveSchema), asyncHandler(async (req, res) => {
  const b = req.body as z.infer<typeof resolveSchema>;
  const r = await loadClaim(req.params.id);
  if (r.claim.status !== 'APPEALED') throw conflict('INVALID_STATE', 'Claim has no open appeal');
  const [lastReject] = await db.select().from(claimDecisions).where(and(eq(claimDecisions.claimId, r.claim.id), eq(claimDecisions.decision, 'REJECT'))).orderBy(desc(claimDecisions.createdAt)).limit(1);
  if (lastReject?.decidedById === req.user!.id) throw forbidden('Segregation of duties: a different officer must resolve this appeal');
  const row = await db.transaction(async (tx) => {
    const upd = await tx.update(appeals).set({ status: b.outcome === 'UPHOLD' ? 'UPHELD' : 'DISMISSED', resolvedById: req.user!.id, resolution: b.resolution, resolvedAt: new Date() })
      .where(and(eq(appeals.claimId, r.claim.id), eq(appeals.status, 'OPEN'))).returning();
    if (!upd.length) throw conflict('APPEAL_RESOLVED', 'Appeal already resolved');
    const c = b.outcome === 'UPHOLD'
      ? await transition(tx, r.claim.id, 'APPEALED', 'UNDER_REVIEW', req.user!.id, `Appeal upheld: ${b.resolution}`, { assignedOfficerId: req.user!.id })
      : await transition(tx, r.claim.id, 'APPEALED', 'REJECTED', req.user!.id, `Appeal dismissed: ${b.resolution}`);
    await tx.insert(claimDecisions).values({ claimId: c.id, decision: b.outcome === 'UPHOLD' ? 'APPEAL_UPHELD' : 'APPEAL_DISMISSED', reason: b.resolution, decidedById: req.user!.id });
    await audit(req, { action: `CLAIM_APPEAL_${b.outcome === 'UPHOLD' ? 'UPHELD' : 'DISMISSED'}`, entityType: 'Claim', entityId: c.id, metadata: { resolution: b.resolution } }, tx);
    return c;
  });
  await notify({ userId: r.party.userId, channel: 'EMAIL', recipient: r.party.email, subject: `Appeal ${b.outcome === 'UPHOLD' ? 'upheld' : 'dismissed'} — ${row.claimNumber}`, body: b.resolution });
  await invalidate('dash:*');
  ok(res, row);
}));
