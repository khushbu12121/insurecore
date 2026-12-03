import { Router } from 'express';
import { z } from 'zod';
import { and, count, desc, eq, ilike, or } from 'drizzle-orm';
import { db } from '../../db/client';
import { claims, coverages, endorsements, insuredParties, payments, policies, products, quotes } from '../../db/schema';
import { asyncHandler, ok, pageMeta, paginationSchema, uuidParam } from '../../lib/http';
import { conflict, notFound, unprocessable } from '../../lib/errors';
import { policyNumber } from '../../lib/ids';
import { audit } from '../../lib/audit';
import { invalidate } from '../../lib/redis';
import { authorize } from '../../middleware/auth';
import { validate } from '../../middleware/validate';
import { idempotent } from '../../middleware/idempotency';
import { assertInsuredAccess, insuredScope } from '../access';
import { paymentSandbox } from '../../integrations/paymentSandbox';
import { notify } from '../../integrations/notifications';
import { engine } from '../../integrations/engineClient';
import { priceQuote, type RiskFactors } from '../quotes/service';
import { addDays, addMonths, expireLapsedPolicies, paidOnPolicy, today } from './service';

export const policiesRouter = Router();

async function loadPolicy(id: string) {
  const [r] = await db.select({ policy: policies, party: insuredParties, product: products }).from(policies)
    .innerJoin(insuredParties, eq(insuredParties.id, policies.insuredPartyId)).innerJoin(products, eq(products.id, policies.productId))
    .where(eq(policies.id, id)).limit(1);
  if (!r) throw notFound('Policy');
  return r;
}

const issueSchema = z.object({ quoteId: z.string().uuid(), effectiveDate: z.string().date().optional() });

/** Issue a policy from an APPROVED quote: quote lock → policy insert → premium charge, in one transaction. */
policiesRouter.post('/', authorize('POLICYHOLDER', 'AGENT', 'ADMIN'), idempotent(), validate(issueSchema), asyncHandler(async (req, res) => {
  const { quoteId, effectiveDate = today() } = req.body as z.infer<typeof issueSchema>;
  if (effectiveDate < today()) throw unprocessable('INVALID_EFFECTIVE_DATE', 'Effective date cannot be in the past');
  if (effectiveDate > addDays(today(), 60)) throw unprocessable('INVALID_EFFECTIVE_DATE', 'Effective date must be within 60 days');
  const policy = await db.transaction(async (tx) => {
    const [r] = await tx.select({ quote: quotes, party: insuredParties, product: products }).from(quotes)
      .innerJoin(insuredParties, eq(insuredParties.id, quotes.insuredPartyId)).innerJoin(products, eq(products.id, quotes.productId))
      .where(eq(quotes.id, quoteId)).for('update', { of: quotes }).limit(1);
    if (!r) throw notFound('Quote');
    if (!(req.user!.role === 'AGENT' && r.quote.createdById === req.user!.id)) assertInsuredAccess(req.user!, r.party);
    if (r.quote.status === 'CONVERTED') throw conflict('ALREADY_ISSUED', 'A policy has already been issued for this quote');
    if (r.quote.status !== 'APPROVED') throw unprocessable('QUOTE_NOT_APPROVED', 'Only underwriter-approved quotes can be issued');
    if (r.quote.validUntil < new Date()) throw unprocessable('QUOTE_EXPIRED', 'Quote validity has lapsed');
    if (r.party.kycStatus !== 'VERIFIED') throw unprocessable('KYC_NOT_VERIFIED', 'Identity verification must pass before a policy can be issued');
    await tx.update(quotes).set({ status: 'CONVERTED', updatedAt: new Date() }).where(eq(quotes.id, quoteId));
    const [p] = await tx.insert(policies).values({
      policyNumber: policyNumber(), quoteId, productId: r.product.id, insuredPartyId: r.party.id,
      agentId: r.party.agentId ?? (req.user!.role === 'AGENT' ? req.user!.id : null),
      sumInsured: r.quote.sumInsured, premium: r.quote.premium, deductible: r.product.deductible, coverageCodes: r.quote.coverageCodes,
      riskFactors: r.quote.riskFactors, effectiveDate, expiryDate: addMonths(effectiveDate, r.product.termMonths),
    }).returning();
    const idem = `premium:${p.id}`;
    const charge = await paymentSandbox.charge({ amount: p.premium, idempotencyKey: idem, reference: p.policyNumber });
    await tx.insert(payments).values({ type: 'PREMIUM', policyId: p.id, amount: p.premium, status: charge.status, provider: paymentSandbox.name, providerRef: charge.providerRef, idempotencyKey: idem, createdById: req.user!.id });
    await audit(req, { action: 'POLICY_ISSUED', entityType: 'Policy', entityId: p.id, metadata: { policyNumber: p.policyNumber, quoteId, premium: p.premium } }, tx);
    return { ...p, party: r.party };
  });
  await notify({ userId: policy.party.userId, channel: 'EMAIL', recipient: policy.party.email, subject: `Policy ${policy.policyNumber} issued`, body: `Your policy ${policy.policyNumber} is effective from ${policy.effectiveDate} to ${policy.expiryDate}.` });
  await invalidate('dash:*');
  const { party: _p, ...out } = policy;
  ok(res, out, 201);
}));

const listQuery = paginationSchema.extend({ status: z.enum(['ACTIVE', 'EXPIRED', 'CANCELLED']).optional(), q: z.string().max(60).optional() });

policiesRouter.get('/', validate(listQuery, 'query'), asyncHandler(async (req, res) => {
  await expireLapsedPolicies();
  const { page, pageSize, status, q } = req.query as unknown as z.infer<typeof listQuery>;
  const where = and(insuredScope(req.user!), status ? eq(policies.status, status) : undefined,
    q ? or(ilike(policies.policyNumber, `%${q}%`), ilike(insuredParties.fullName, `%${q}%`)) : undefined);
  const [rows, [{ total }]] = await Promise.all([
    db.select({ policy: policies, insuredName: insuredParties.fullName, productName: products.name, category: products.category }).from(policies)
      .innerJoin(insuredParties, eq(insuredParties.id, policies.insuredPartyId)).innerJoin(products, eq(products.id, policies.productId))
      .where(where).orderBy(desc(policies.createdAt)).limit(pageSize).offset((page - 1) * pageSize),
    db.select({ total: count() }).from(policies).innerJoin(insuredParties, eq(insuredParties.id, policies.insuredPartyId)).where(where),
  ]);
  ok(res, rows.map((r) => ({ ...r.policy, insuredName: r.insuredName, productName: r.productName, category: r.category })), 200, pageMeta(page, pageSize, total));
}));

policiesRouter.get('/:id', validate(uuidParam, 'params'), asyncHandler(async (req, res) => {
  await expireLapsedPolicies();
  const r = await loadPolicy(req.params.id);
  assertInsuredAccess(req.user!, r.party, r.policy.agentId);
  const [ends, cls, pays, covs] = await Promise.all([
    db.select().from(endorsements).where(eq(endorsements.policyId, r.policy.id)).orderBy(desc(endorsements.createdAt)),
    db.select({ id: claims.id, claimNumber: claims.claimNumber, status: claims.status, claimedAmount: claims.claimedAmount, submittedAt: claims.submittedAt, category: claims.category }).from(claims).where(eq(claims.policyId, r.policy.id)).orderBy(desc(claims.submittedAt)),
    db.select().from(payments).where(eq(payments.policyId, r.policy.id)).orderBy(desc(payments.createdAt)),
    db.select().from(coverages).where(eq(coverages.productId, r.product.id)),
  ]);
  ok(res, {
    ...r.policy, product: { ...r.product, coverages: covs }, insured: { id: r.party.id, fullName: r.party.fullName, kycStatus: r.party.kycStatus, address: r.party.address },
    endorsements: ends, claims: cls, payments: pays, paidOnPolicy: await paidOnPolicy(r.policy.id),
  });
}));

const eligibilityQuery = z.object({
  incidentDate: z.string().date(), category: z.string().regex(/^[A-Z_]{2,40}$/),
  amount: z.string().regex(/^\d+(\.\d{1,2})?$/).default('1.00'),
});
/** Coverage & date eligibility pre-check (engine rules). */
policiesRouter.get('/:id/eligibility', validate(uuidParam, 'params'), validate(eligibilityQuery, 'query'), asyncHandler(async (req, res) => {
  const r = await loadPolicy(req.params.id);
  assertInsuredAccess(req.user!, r.party, r.policy.agentId);
  const q = req.query as unknown as z.infer<typeof eligibilityQuery>;
  ok(res, await engine.claimEligibility(eligibilityInput(r.policy, r.product, q.incidentDate, q.category, q.amount, await paidOnPolicy(r.policy.id))));
}));

export function eligibilityInput(policy: typeof policies.$inferSelect, product: typeof products.$inferSelect, incidentDate: string, category: string, amount: string, alreadyPaid: string) {
  return {
    policy_status: policy.status, effective_date: policy.effectiveDate, expiry_date: policy.expiryDate,
    incident_date: incidentDate, submission_date: today(), category, product_category: product.category,
    allowed_categories: policy.coverageCodes.filter((c) => product.claimCategories.includes(c)),
    claimed_amount: amount, sum_insured: policy.sumInsured, already_paid: alreadyPaid,
  };
}

/** Renewal: new policy term starting the day after expiry; premium re-rated with current claims history. */
policiesRouter.post('/:id/renew', authorize('POLICYHOLDER', 'AGENT', 'ADMIN'), idempotent(), validate(uuidParam, 'params'), asyncHandler(async (req, res) => {
  await expireLapsedPolicies();
  const r = await loadPolicy(req.params.id);
  assertInsuredAccess(req.user!, r.party, r.policy.agentId);
  if (r.policy.status === 'CANCELLED') throw unprocessable('NOT_RENEWABLE', 'Cancelled policies cannot be renewed');
  if (r.policy.expiryDate > addDays(today(), 60)) throw unprocessable('TOO_EARLY', 'Renewal opens 60 days before expiry');
  if (r.policy.expiryDate < addDays(today(), -30)) throw unprocessable('GRACE_PERIOD_ELAPSED', 'Renewal grace period (30 days after expiry) has elapsed');
  if (r.party.kycStatus !== 'VERIFIED') throw unprocessable('KYC_NOT_VERIFIED', 'Identity verification required');
  const [{ n }] = await db.select({ n: count() }).from(claims).where(and(eq(claims.policyId, r.policy.id), or(eq(claims.status, 'SETTLED'), eq(claims.status, 'APPROVED'), eq(claims.status, 'SETTLEMENT_PENDING'))));
  const risk = { ...(r.policy.riskFactors as RiskFactors), claimsLast3Years: Math.min(10, ((r.policy.riskFactors as RiskFactors).claimsLast3Years ?? 0) + n) };
  const priced = await priceQuote({ productId: r.product.id, sumInsured: r.policy.sumInsured, coverageCodes: r.policy.coverageCodes, riskFactors: risk, dateOfBirth: r.party.dateOfBirth });
  const effectiveDate = r.policy.expiryDate < today() ? today() : addDays(r.policy.expiryDate, 1);
  const renewed = await db.transaction(async (tx) => {
    const [p] = await tx.insert(policies).values({
      policyNumber: policyNumber(), productId: r.product.id, insuredPartyId: r.party.id, agentId: r.policy.agentId,
      sumInsured: r.policy.sumInsured, premium: priced.result.gross_premium, deductible: r.product.deductible, coverageCodes: priced.coverageCodes,
      riskFactors: risk, effectiveDate, expiryDate: addMonths(effectiveDate, r.product.termMonths), renewedFromId: r.policy.id,
    }).returning(); // unique(renewed_from_id) prevents double renewal under concurrency
    const idem = `premium:${p.id}`;
    const charge = await paymentSandbox.charge({ amount: p.premium, idempotencyKey: idem, reference: p.policyNumber });
    await tx.insert(payments).values({ type: 'PREMIUM', policyId: p.id, amount: p.premium, status: charge.status, provider: paymentSandbox.name, providerRef: charge.providerRef, idempotencyKey: idem, createdById: req.user!.id });
    await audit(req, { action: 'POLICY_RENEWED', entityType: 'Policy', entityId: p.id, metadata: { from: r.policy.policyNumber, premium: p.premium, ruleVersion: priced.result.rule_version } }, tx);
    return p;
  }).catch((e) => { if ((e as { code?: string; cause?: { code?: string } }).cause?.code === '23505' || (e as { code?: string }).code === '23505') throw conflict('ALREADY_RENEWED', 'This policy has already been renewed'); throw e; });
  await invalidate('dash:*');
  ok(res, { ...renewed, premiumBreakdown: priced.result }, 201);
}));

const endorseSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('SUM_INSURED_CHANGE'), version: z.number().int(), newSumInsured: z.string().regex(/^\d+(\.\d{1,2})?$/), effectiveDate: z.string().date().optional() }),
  z.object({ type: z.literal('ADD_COVERAGE'), version: z.number().int(), coverageCode: z.string().regex(/^[A-Z_]{2,32}$/), effectiveDate: z.string().date().optional() }),
  z.object({ type: z.literal('ADDRESS_CHANGE'), version: z.number().int(), address: z.string().trim().min(5).max(300), effectiveDate: z.string().date().optional() }),
]);

/** Basic endorsements with optimistic locking (policy.version) and pro-rata premium delta from the engine. */
policiesRouter.post('/:id/endorsements', authorize('AGENT', 'UNDERWRITER', 'ADMIN'), validate(uuidParam, 'params'), validate(endorseSchema), asyncHandler(async (req, res) => {
  const b = req.body as z.infer<typeof endorseSchema>;
  const r = await loadPolicy(req.params.id);
  assertInsuredAccess(req.user!, r.party, r.policy.agentId);
  if (r.policy.status !== 'ACTIVE') throw unprocessable('POLICY_NOT_ACTIVE', 'Endorsements require an active policy');
  const eff = b.effectiveDate ?? today();
  if (eff < r.policy.effectiveDate || eff > r.policy.expiryDate) throw unprocessable('INVALID_EFFECTIVE_DATE', 'Endorsement date must fall within the policy period');
  let changes: Record<string, unknown> = {}; let newPremium = r.policy.premium; let sumInsured = r.policy.sumInsured; let codes = r.policy.coverageCodes;
  if (b.type === 'ADDRESS_CHANGE') changes = { address: { from: r.party.address, to: b.address } };
  else {
    if (b.type === 'SUM_INSURED_CHANGE') { sumInsured = b.newSumInsured; changes = { sumInsured: { from: r.policy.sumInsured, to: b.newSumInsured } }; }
    if (b.type === 'ADD_COVERAGE') {
      if (codes.includes(b.coverageCode)) throw conflict('COVERAGE_EXISTS', 'Coverage already on policy');
      codes = [...codes, b.coverageCode]; changes = { coverageAdded: b.coverageCode };
    }
    const priced = await priceQuote({ productId: r.product.id, sumInsured, coverageCodes: codes, riskFactors: r.policy.riskFactors as RiskFactors, dateOfBirth: r.party.dateOfBirth });
    newPremium = priced.result.gross_premium; codes = priced.coverageCodes;
  }
  const delta = b.type === 'ADDRESS_CHANGE' ? { premium_delta: '0.00' } : await engine.endorsementDelta({
    old_annual_premium: r.policy.premium, new_annual_premium: newPremium, effective_date: r.policy.effectiveDate, expiry_date: r.policy.expiryDate, endorsement_date: eff,
  });
  const result = await db.transaction(async (tx) => {
    const upd = await tx.update(policies).set({ sumInsured, coverageCodes: codes, premium: newPremium, version: r.policy.version + 1, updatedAt: new Date() })
      .where(and(eq(policies.id, r.policy.id), eq(policies.version, b.version))).returning();
    if (!upd.length) throw conflict('STALE_VERSION', 'Policy was modified by someone else; reload and retry');
    if (b.type === 'ADDRESS_CHANGE') await tx.update(insuredParties).set({ address: b.address }).where(eq(insuredParties.id, r.party.id));
    const [e] = await tx.insert(endorsements).values({
      policyId: r.policy.id, type: b.type, description: b.type.replace(/_/g, ' ').toLowerCase(), changes, premiumDelta: delta.premium_delta, effectiveDate: eff, createdById: req.user!.id,
    }).returning();
    if (Number(delta.premium_delta) > 0) {
      const idem = `endorsement:${e.id}`;
      const charge = await paymentSandbox.charge({ amount: delta.premium_delta, idempotencyKey: idem, reference: r.policy.policyNumber });
      await tx.insert(payments).values({ type: 'PREMIUM', policyId: r.policy.id, amount: delta.premium_delta, status: charge.status, provider: paymentSandbox.name, providerRef: charge.providerRef, idempotencyKey: idem, createdById: req.user!.id });
    }
    await audit(req, { action: 'POLICY_ENDORSED', entityType: 'Policy', entityId: r.policy.id, metadata: { type: b.type, changes, premiumDelta: delta.premium_delta } }, tx);
    return { endorsement: e, policy: upd[0] };
  });
  await invalidate('dash:*');
  ok(res, result, 201);
}));

const cancelSchema = z.object({ reason: z.string().trim().min(5).max(500) });
policiesRouter.post('/:id/cancel', authorize('ADMIN'), validate(uuidParam, 'params'), validate(cancelSchema), asyncHandler(async (req, res) => {
  const [p] = await db.transaction(async (tx) => {
    const u = await tx.update(policies).set({ status: 'CANCELLED', updatedAt: new Date() }).where(and(eq(policies.id, req.params.id), eq(policies.status, 'ACTIVE'))).returning();
    if (!u.length) throw conflict('INVALID_STATE', 'Only active policies can be cancelled');
    await audit(req, { action: 'POLICY_CANCELLED', entityType: 'Policy', entityId: req.params.id, metadata: { reason: req.body.reason } }, tx);
    return u;
  });
  await invalidate('dash:*');
  ok(res, p);
}));
