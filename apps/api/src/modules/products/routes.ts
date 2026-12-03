import { Router } from 'express';
import { z } from 'zod';
import { asc, eq } from 'drizzle-orm';
import { db } from '../../db/client';
import { coverages, products } from '../../db/schema';
import { asyncHandler, ok, uuidParam } from '../../lib/http';
import { notFound, badRequest } from '../../lib/errors';
import { cached, invalidate } from '../../lib/redis';
import { audit } from '../../lib/audit';
import { authorize } from '../../middleware/auth';
import { validate } from '../../middleware/validate';

export const productsRouter = Router();
const moneyStr = z.union([z.string(), z.number()]).transform(String).refine((v) => /^\d+(\.\d{1,2})?$/.test(v), 'Must be a positive amount with ≤2 decimals');

async function listProducts(includeInactive: boolean) {
  const rows = await db.query.products.findMany({ orderBy: [asc(products.category), asc(products.name)] });
  const covs = await db.select().from(coverages);
  return rows.filter((p) => includeInactive || p.isActive).map((p) => ({ ...p, coverages: covs.filter((c) => c.productId === p.id) }));
}

productsRouter.get('/', asyncHandler(async (req, res) => {
  const includeInactive = req.user!.role === 'ADMIN' && req.query.all === 'true';
  ok(res, includeInactive ? await listProducts(true) : await cached('products:active', 60, () => listProducts(false)));
}));

productsRouter.get('/:id', validate(uuidParam, 'params'), asyncHandler(async (req, res) => {
  const p = (await listProducts(true)).find((x) => x.id === req.params.id);
  if (!p) throw notFound('Product');
  ok(res, p);
}));

const coverageSchema = z.object({
  code: z.string().regex(/^[A-Z_]{2,32}$/), name: z.string().min(2).max(120), description: z.string().min(2).max(500),
  limitPct: z.coerce.number().min(1).max(100), premiumLoadingPct: z.coerce.number().min(0).max(100), isOptional: z.boolean().default(false),
});
const productSchema = z.object({
  code: z.string().regex(/^[A-Z0-9_-]{3,32}$/), name: z.string().min(3).max(120),
  category: z.enum(['MOTOR', 'HEALTH', 'HOME', 'TRAVEL', 'LIFE']), description: z.string().min(10).max(2000),
  basePremium: moneyStr, minSumInsured: moneyStr, maxSumInsured: moneyStr, deductible: moneyStr,
  termMonths: z.coerce.number().int().min(1).max(60).default(12),
  exclusions: z.array(z.string().min(2).max(200)).max(30).default([]),
  claimCategories: z.array(z.string().regex(/^[A-Z_]{2,40}$/)).min(1).max(20),
  coverages: z.array(coverageSchema).min(1).max(20),
}).refine((p) => Number(p.maxSumInsured) >= Number(p.minSumInsured), { message: 'maxSumInsured must be ≥ minSumInsured', path: ['maxSumInsured'] });

productsRouter.post('/', authorize('ADMIN'), validate(productSchema), asyncHandler(async (req, res) => {
  const { coverages: covs, ...p } = req.body as z.infer<typeof productSchema>;
  const created = await db.transaction(async (tx) => {
    const [row] = await tx.insert(products).values(p).returning();
    await tx.insert(coverages).values(covs.map((c) => ({ ...c, productId: row.id, limitPct: String(c.limitPct), premiumLoadingPct: String(c.premiumLoadingPct) })));
    await audit(req, { action: 'PRODUCT_CREATED', entityType: 'Product', entityId: row.id, metadata: { code: p.code } }, tx);
    return row;
  });
  await invalidate('products:*');
  ok(res, created, 201);
}));

const patchSchema = z.object({
  name: z.string().min(3).max(120).optional(), description: z.string().min(10).max(2000).optional(),
  basePremium: moneyStr.optional(), deductible: moneyStr.optional(), isActive: z.boolean().optional(),
  exclusions: z.array(z.string().min(2).max(200)).max(30).optional(),
});
productsRouter.patch('/:id', authorize('ADMIN'), validate(uuidParam, 'params'), validate(patchSchema), asyncHandler(async (req, res) => {
  if (!Object.keys(req.body).length) throw badRequest('No changes supplied');
  const [row] = await db.transaction(async (tx) => {
    const r = await tx.update(products).set({ ...req.body, updatedAt: new Date() }).where(eq(products.id, req.params.id)).returning();
    if (!r.length) throw notFound('Product');
    await audit(req, { action: 'PRODUCT_UPDATED', entityType: 'Product', entityId: req.params.id, metadata: { changes: req.body } }, tx);
    return r;
  });
  await invalidate('products:*');
  ok(res, row);
}));
