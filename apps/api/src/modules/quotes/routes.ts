import { Router } from 'express';
import { z } from 'zod';
import { and, count, desc, eq, sql } from 'drizzle-orm';
import { db } from '../../db/client';
import { insuredParties, products, quotes, users } from '../../db/schema';
import { asyncHandler, ok, pageMeta, paginationSchema, uuidParam } from '../../lib/http';
import { conflict, forbidden, notFound, unprocessable } from '../../lib/errors';
import { quoteNumber } from '../../lib/ids';
import { audit } from '../../lib/audit';
import { invalidate } from '../../lib/redis';
import { authorize } from '../../middleware/auth';
import { validate } from '../../middleware/validate';
import { idempotent } from '../../middleware/idempotency';
import { assertInsuredAccess, insuredOnlyScope } from '../access';
import { priceQuote } from './service';
import { notify } from '../../integrations/notifications';

export const quotesRouter = Router();

const money = z.union([z.string(), z.number()]).transform(String).refine((v) => /^\d+(\.\d{1,2})?$/.test(v) && Number(v) > 0, 'Must be a positive amount with ≤2 decimals');
const riskSchema = z.object({
  claimsLast3Years: z.coerce.number().int().min(0).max(10),
  smoker: z.boolean().optional(),
  vehicleAge: z.coerce.number().int().min(0).max(30).optional(),
  propertyAge: z.coerce.number().int().min(0).max(150).optional(),
  tripDays: z.coerce.number().int().min(1).max(180).optional(),
});
const quoteSchema = z.object({
  productId: z.string().uuid(),
  insuredPartyId: z.string().uuid().optional(),
  sumInsured: money,
  coverageCodes: z.array(z.string().regex(/^[A-Z_]{2,32}$/)).max(20).default([]),
  riskFactors: riskSchema,
});

async function resolveInsured(req: Parameters<Parameters<typeof asyncHandler>[0]>[0], insuredPartyId?: string) {
  const user = req.user!;
  let party;
  if (user.role === 'POLICYHOLDER') {
    [party] = await db.select().from(insuredParties).where(eq(insuredParties.userId, user.id)).limit(1);
    if (!party) throw unprocessable('NO_INSURED_PROFILE', 'Your account has no insured profile');
  } else {
    if (!insuredPartyId) throw unprocessable('INSURED_REQUIRED', 'insuredPartyId is required');
    [party] = await db.select().from(insuredParties).where(eq(insuredParties.id, insuredPartyId)).limit(1);
    if (!party) throw notFound('Insured party');
    assertInsuredAccess(user, party);
  }
  return party;
}

/** Live estimate — nothing is persisted. */
quotesRouter.post('/estimate', authorize('POLICYHOLDER', 'AGENT', 'UNDERWRITER', 'ADMIN'), validate(quoteSchema), asyncHandler(async (req, res) => {
  const b = req.body as z.infer<typeof quoteSchema>;
  const party = await resolveInsured(req, b.insuredPartyId);
  const { coverageCodes, result } = await priceQuote({ ...b, dateOfBirth: party.dateOfBirth });
  ok(res, { coverageCodes, ...result });
}));

quotesRouter.post('/', authorize('POLICYHOLDER', 'AGENT'), idempotent(), validate(quoteSchema), asyncHandler(async (req, res) => {
  const b = req.body as z.infer<typeof quoteSchema>;
  const party = await resolveInsured(req, b.insuredPartyId);
  const { product, coverageCodes, result } = await priceQuote({ ...b, dateOfBirth: party.dateOfBirth });
  const row = await db.transaction(async (tx) => {
    const [q] = await tx.insert(quotes).values({
      quoteNumber: quoteNumber(), productId: product.id, insuredPartyId: party.id, createdById: req.user!.id,
      sumInsured: b.sumInsured, coverageCodes, riskFactors: b.riskFactors, premium: result.gross_premium,
      premiumBreakdown: result, ruleVersion: result.rule_version, validUntil: new Date(Date.now() + 30 * 86400_000),
    }).returning();
    await audit(req, { action: 'QUOTE_CREATED', entityType: 'Quote', entityId: q.id, metadata: { quoteNumber: q.quoteNumber, premium: q.premium, ruleVersion: q.ruleVersion } }, tx);
    return q;
  });
  await invalidate('dash:*');
  ok(res, row, 201);
}));

const listQuery = paginationSchema.extend({ status: z.enum(['PENDING_REVIEW', 'APPROVED', 'REJECTED', 'CONVERTED', 'EXPIRED']).optional() });

quotesRouter.get('/', validate(listQuery, 'query'), asyncHandler(async (req, res) => {
  const { page, pageSize, status } = req.query as unknown as z.infer<typeof listQuery>;
  const scope = req.user!.role === 'AGENT'
    ? sql`(${insuredParties.agentId} = ${req.user!.id} OR ${quotes.createdById} = ${req.user!.id})`
    : insuredOnlyScope(req.user!);
  if (req.user!.role === 'CLAIMS_OFFICER') throw forbidden();
  const where = and(scope, status ? eq(quotes.status, status) : undefined);
  const base = db.select({
    quote: quotes, productName: products.name, productCategory: products.category, insuredName: insuredParties.fullName,
    kycStatus: insuredParties.kycStatus, createdByName: users.name,
  }).from(quotes).innerJoin(products, eq(products.id, quotes.productId)).innerJoin(insuredParties, eq(insuredParties.id, quotes.insuredPartyId))
    .innerJoin(users, eq(users.id, quotes.createdById)).where(where);
  const [rows, [{ total }]] = await Promise.all([
    base.orderBy(desc(quotes.createdAt)).limit(pageSize).offset((page - 1) * pageSize),
    db.select({ total: count() }).from(quotes).innerJoin(insuredParties, eq(insuredParties.id, quotes.insuredPartyId)).where(where),
  ]);
  ok(res, rows.map((r) => ({ ...r.quote, productName: r.productName, productCategory: r.productCategory, insuredName: r.insuredName, kycStatus: r.kycStatus, createdByName: r.createdByName })), 200, pageMeta(page, pageSize, total));
}));

quotesRouter.get('/:id', validate(uuidParam, 'params'), asyncHandler(async (req, res) => {
  const [r] = await db.select({ quote: quotes, party: insuredParties, product: products }).from(quotes)
    .innerJoin(insuredParties, eq(insuredParties.id, quotes.insuredPartyId)).innerJoin(products, eq(products.id, quotes.productId))
    .where(eq(quotes.id, req.params.id)).limit(1);
  if (!r) throw notFound('Quote');
  if (!(req.user!.role === 'AGENT' && r.quote.createdById === req.user!.id)) assertInsuredAccess(req.user!, r.party);
  ok(res, { ...r.quote, product: r.product, insuredName: r.party.fullName, kycStatus: r.party.kycStatus });
}));

const decisionSchema = z.object({ decision: z.enum(['APPROVE', 'REJECT']), notes: z.string().trim().min(5, 'Underwriting notes are required').max(2000) });

/** Underwriting decision — a human decision; engine referral flags are decision support only. */
quotesRouter.post('/:id/decision', authorize('UNDERWRITER'), validate(uuidParam, 'params'), validate(decisionSchema), asyncHandler(async (req, res) => {
  const { decision, notes } = req.body as z.infer<typeof decisionSchema>;
  const row = await db.transaction(async (tx) => {
    const [cur] = await tx.select().from(quotes).where(eq(quotes.id, req.params.id)).for('update').limit(1);
    if (!cur) throw notFound('Quote');
    if (cur.status !== 'PENDING_REVIEW') throw conflict('INVALID_STATE', `Quote is already ${cur.status}`);
    if (decision === 'APPROVE' && cur.validUntil < new Date()) throw unprocessable('QUOTE_EXPIRED', 'Quote validity has lapsed; request a new quote');
    const [u] = await tx.update(quotes).set({
      status: decision === 'APPROVE' ? 'APPROVED' : 'REJECTED', underwriterId: req.user!.id, underwriterNotes: notes, decidedAt: new Date(), updatedAt: new Date(),
    }).where(and(eq(quotes.id, cur.id), eq(quotes.status, 'PENDING_REVIEW'))).returning();
    await audit(req, { action: decision === 'APPROVE' ? 'QUOTE_APPROVED' : 'QUOTE_REJECTED', entityType: 'Quote', entityId: cur.id, metadata: { notes, referralFlags: (cur.premiumBreakdown as { referral_flags?: string[] }).referral_flags } }, tx);
    return u;
  });
  const [party] = await db.select().from(insuredParties).where(eq(insuredParties.id, row.insuredPartyId)).limit(1);
  await notify({ userId: party?.userId, channel: 'EMAIL', recipient: party?.email ?? 'unknown', subject: `Quote ${row.quoteNumber} ${row.status.toLowerCase()}`, body: `Your quote ${row.quoteNumber} was ${row.status.toLowerCase()} by underwriting.` });
  await invalidate('dash:*');
  ok(res, row);
}));
