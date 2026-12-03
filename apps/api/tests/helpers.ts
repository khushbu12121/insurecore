import request from 'supertest';
import { eq, and, asc } from 'drizzle-orm';
import { createApp } from '../src/app';
import { db } from '../src/db/client';
import * as s from '../src/db/schema';

export const app = createApp();
export const api = () => request(app);
export const PASSWORD = 'Demo@12345';

const cache = new Map<string, string>();
export async function login(who: string) {
  const email = who.includes('@') ? who : `${who}@insurecore.test`;
  if (cache.has(email)) return cache.get(email)!;
  const r = await api().post('/api/v1/auth/login').send({ email, password: PASSWORD });
  if (r.status !== 200) throw new Error(`login failed for ${email}: ${r.status}`);
  cache.set(email, r.body.data.accessToken);
  return r.body.data.accessToken as string;
}
export const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
export const clearTokenCache = () => cache.clear();

export const daysFromNow = (n: number) => { const d = new Date(); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
let amt = 5000 + Math.floor(Math.random() * 20000); // random base per test file avoids cross-file dedupe collisions
/** unique amounts so claim de-duplication keys don't collide across tests */
export const uniqueAmount = () => `${(amt += 37)}.00`;

export async function policyOf(holderName: string, category: string) {
  const [r] = await db.select({ p: s.policies }).from(s.policies)
    .innerJoin(s.insuredParties, eq(s.insuredParties.id, s.policies.insuredPartyId))
    .innerJoin(s.products, eq(s.products.id, s.policies.productId))
    .where(and(eq(s.insuredParties.fullName, holderName), eq(s.products.category, category as never)))
    .orderBy(asc(s.policies.createdAt)).limit(1); // deterministic: the seeded (oldest) policy
  return r.p;
}
export async function productId(code: string) {
  return (await db.select().from(s.products).where(eq(s.products.code, code)))[0].id;
}
export async function insuredId(name: string) {
  return (await db.select().from(s.insuredParties).where(eq(s.insuredParties.fullName, name)))[0].id;
}
export const pdfBuffer = () => Buffer.from('%PDF-1.4\n% synthetic test evidence\n%%EOF');
export const pngBuffer = () => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]);

/** Submits a claim on Rohan's motor policy and returns the claim body. */
export async function submitClaim(opts: { amount?: string; withDoc?: boolean; category?: string } = {}) {
  const t = await login('policyholder');
  const pol = await policyOf('Rohan Mehta', 'MOTOR');
  const r = await api().post('/api/v1/claims').set(auth(t)).send({
    policyId: pol.id, category: opts.category ?? 'OWN_DAMAGE', incidentDate: daysFromNow(-2),
    description: 'Synthetic test incident: vehicle damaged in a parking structure collision.', claimedAmount: opts.amount ?? uniqueAmount(),
  });
  if (r.status !== 201) throw new Error(`submit failed ${r.status} ${JSON.stringify(r.body)}`);
  if (opts.withDoc !== false) {
    const u = await api().post(`/api/v1/claims/${r.body.data.id}/documents`).set(auth(t)).attach('file', pdfBuffer(), { filename: 'photos.pdf', contentType: 'application/pdf' });
    if (u.status !== 201) throw new Error(`upload failed ${u.status}`);
  }
  return r.body.data as { id: string; claimNumber: string; claimedAmount: string };
}

export async function approveClaim(id: string, assessedAmount: string) {
  const t = await login('claims');
  await api().post(`/api/v1/claims/${id}/review`).set(auth(t)).expect(200);
  const r = await api().post(`/api/v1/claims/${id}/decision`).set(auth(t)).send({ decision: 'APPROVE', assessedAmount, reason: 'Verified with surveyor report.' });
  if (r.status !== 200) throw new Error(`approve failed ${r.status} ${JSON.stringify(r.body)}`);
  return r.body.data;
}
