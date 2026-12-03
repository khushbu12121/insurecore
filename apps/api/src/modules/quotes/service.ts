import { eq } from 'drizzle-orm';
import { db } from '../../db/client';
import { coverages, products } from '../../db/schema';
import { engine } from '../../integrations/engineClient';
import { notFound, unprocessable } from '../../lib/errors';

export interface RiskFactors { claimsLast3Years: number; smoker?: boolean; vehicleAge?: number; propertyAge?: number; tripDays?: number }

export const ageOn = (dob: string, on = new Date()) => {
  const d = new Date(dob);
  let a = on.getFullYear() - d.getFullYear();
  if (on.getMonth() < d.getMonth() || (on.getMonth() === d.getMonth() && on.getDate() < d.getDate())) a--;
  return a;
};

/** Builds the engine request from authoritative DB product data (never from client-supplied prices). */
export async function priceQuote(input: { productId: string; sumInsured: string; coverageCodes: string[]; riskFactors: RiskFactors; dateOfBirth: string }) {
  const [product] = await db.select().from(products).where(eq(products.id, input.productId)).limit(1);
  if (!product || !product.isActive) throw notFound('Active product');
  const covs = await db.select().from(coverages).where(eq(coverages.productId, product.id));
  const mandatory = covs.filter((c) => !c.isOptional).map((c) => c.code);
  const codes = Array.from(new Set([...mandatory, ...input.coverageCodes]));
  const unknown = codes.filter((c) => !covs.some((x) => x.code === c));
  if (unknown.length) throw unprocessable('INVALID_COVERAGE', `Coverage not offered by this product: ${unknown.join(', ')}`);
  const result = await engine.premium({
    category: product.category,
    base_premium: product.basePremium,
    sum_insured: input.sumInsured,
    min_sum_insured: product.minSumInsured,
    max_sum_insured: product.maxSumInsured,
    term_months: product.termMonths,
    coverages: covs.filter((c) => codes.includes(c.code)).map((c) => ({ code: c.code, loading_pct: c.premiumLoadingPct })),
    insured_age: ageOn(input.dateOfBirth),
    risk_factors: {
      claims_last_3y: input.riskFactors.claimsLast3Years, smoker: input.riskFactors.smoker ?? false,
      vehicle_age: input.riskFactors.vehicleAge ?? null, property_age: input.riskFactors.propertyAge ?? null, trip_days: input.riskFactors.tripDays ?? null,
    },
  });
  return { product, coverageCodes: codes, result };
}
