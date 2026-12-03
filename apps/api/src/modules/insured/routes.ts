import { Router } from 'express';
import { z } from 'zod';
import { and, desc, eq, ilike, or } from 'drizzle-orm';
import { db } from '../../db/client';
import { insuredParties } from '../../db/schema';
import { asyncHandler, ok, uuidParam } from '../../lib/http';
import { decryptField, encryptField, maskEmail, maskPhone } from '../../lib/crypto';
import { notFound } from '../../lib/errors';
import { audit } from '../../lib/audit';
import { authorize } from '../../middleware/auth';
import { validate } from '../../middleware/validate';
import { verifyIdentity } from '../../integrations/identity';
import { assertInsuredAccess, insuredOnlyScope } from '../access';
import type { Role } from '../../middleware/auth';

export const insuredRouter = Router();

/** Sensitive-field handling: national ID never leaves the DB unencrypted; finance sees masked contact data. */
export function presentInsured(p: typeof insuredParties.$inferSelect, viewerRole: Role) {
  const { nationalIdEncrypted: _omit, ...rest } = p;
  const maskContact = viewerRole === 'FINANCE_OFFICER';
  return { ...rest, nationalIdMasked: `XXXX-XXXX-${p.nationalIdLast4}`, email: maskContact ? maskEmail(p.email) : p.email, phone: maskContact ? maskPhone(p.phone) : p.phone };
}

insuredRouter.get('/', asyncHandler(async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.slice(0, 60) : '';
  const scope = insuredOnlyScope(req.user!);
  const search = q ? or(ilike(insuredParties.fullName, `%${q}%`), ilike(insuredParties.email, `%${q}%`)) : undefined;
  const rows = await db.select().from(insuredParties).where(and(scope, search)).orderBy(desc(insuredParties.createdAt)).limit(100);
  ok(res, rows.map((r) => presentInsured(r, req.user!.role)));
}));

const createSchema = z.object({
  fullName: z.string().trim().min(3).max(120),
  email: z.string().email().max(255).transform((s) => s.toLowerCase()),
  phone: z.string().regex(/^\+?[0-9]{10,15}$/, 'Phone must be 10–15 digits'),
  dateOfBirth: z.string().date().refine((d) => {
    const age = (Date.now() - new Date(d).getTime()) / (365.25 * 86400_000);
    return age >= 18 && age <= 100;
  }, 'Insured party must be between 18 and 100 years old'),
  address: z.string().trim().min(5).max(300),
  nationalId: z.string().regex(/^[0-9]{12}$/, 'National ID must be 12 digits (synthetic only)'),
});

insuredRouter.post('/', authorize('AGENT', 'ADMIN'), validate(createSchema), asyncHandler(async (req, res) => {
  const b = req.body as z.infer<typeof createSchema>;
  const kyc = await verifyIdentity(b);
  const row = await db.transaction(async (tx) => {
    const [r] = await tx.insert(insuredParties).values({
      fullName: b.fullName, email: b.email, phone: b.phone, dateOfBirth: b.dateOfBirth, address: b.address,
      nationalIdEncrypted: encryptField(b.nationalId), nationalIdLast4: b.nationalId.slice(-4),
      kycStatus: kyc.status, kycReference: kyc.reference, agentId: req.user!.role === 'AGENT' ? req.user!.id : null,
    }).returning();
    await audit(req, { action: 'INSURED_CREATED', entityType: 'InsuredParty', entityId: r.id, metadata: { kyc: kyc.status } }, tx);
    return r;
  });
  ok(res, presentInsured(row, req.user!.role), 201);
}));

/** Re-run identity verification (mock provider). */
insuredRouter.post('/:id/verify', authorize('AGENT', 'ADMIN', 'UNDERWRITER'), validate(uuidParam, 'params'), asyncHandler(async (req, res) => {
  const [p] = await db.select().from(insuredParties).where(eq(insuredParties.id, req.params.id)).limit(1);
  if (!p) throw notFound('Insured party');
  assertInsuredAccess(req.user!, p);
  const kyc = await verifyIdentity({ fullName: p.fullName, dateOfBirth: p.dateOfBirth, nationalId: decryptField(p.nationalIdEncrypted) });
  const [row] = await db.update(insuredParties).set({ kycStatus: kyc.status, kycReference: kyc.reference }).where(eq(insuredParties.id, p.id)).returning();
  await audit(req, { action: 'INSURED_KYC_VERIFIED', entityType: 'InsuredParty', entityId: p.id, metadata: { result: kyc.status } });
  ok(res, presentInsured(row, req.user!.role));
}));
