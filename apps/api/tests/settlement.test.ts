import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { api, auth, login, submitClaim, approveClaim } from './helpers';
import { signWebhook } from '../src/integrations/paymentSandbox';
import { db } from '../src/db/client';
import { payments } from '../src/db/schema';

const settle = async (claimId: string, key: string) =>
  api().post(`/api/v1/claims/${claimId}/settlement`).set(auth(await login('finance'))).set('Idempotency-Key', key).send({ notes: 'EFT to registered account' });

const webhook = (payload: object, sig?: string) => {
  const raw = JSON.stringify(payload);
  return api().post('/api/v1/webhooks/payments').set('content-type', 'application/json').set('x-sandbox-signature', sig ?? signWebhook(raw)).send(raw);
};

describe('Settlement & payout idempotency', () => {
  it('requires an Idempotency-Key and the FINANCE_OFFICER role', async () => {
    const c = await submitClaim(); await approveClaim(c.id, c.claimedAmount);
    await api().post(`/api/v1/claims/${c.id}/settlement`).set(auth(await login('finance'))).send({}).expect(400);
    await api().post(`/api/v1/claims/${c.id}/settlement`).set(auth(await login('claims'))).set('Idempotency-Key', 'k-claims-officer-1').send({}).expect(403);
  });

  it('records a settlement, replays retries, and refuses a second payout', async () => {
    const c = await submitClaim({ amount: '30000.00' }); await approveClaim(c.id, '30000.00');
    const a = await settle(c.id, `settle-${c.id}`);
    expect(a.status).toBe(201);
    expect(a.body.data).toMatchObject({ status: 'PROCESSING', amount: '27500.00', type: 'CLAIM_SETTLEMENT' });
    const replay = await settle(c.id, `settle-${c.id}`);
    expect(replay.status).toBe(201);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.body.data.id).toBe(a.body.data.id);
    const second = await settle(c.id, `another-key-${c.id}`);
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe('ALREADY_SETTLED');
    expect(await db.select().from(payments).where(eq(payments.claimId, c.id))).toHaveLength(1);
  });

  it('concurrent settlement attempts with different keys create exactly one payout', async () => {
    const c = await submitClaim(); await approveClaim(c.id, c.claimedAmount);
    const rs = await Promise.all([1, 2, 3, 4, 5].map((i) => settle(c.id, `race-${i}-${c.id}`)));
    expect(rs.filter((r) => r.status === 201)).toHaveLength(1);
    expect(rs.filter((r) => r.status === 409)).toHaveLength(4);
    expect(await db.select().from(payments).where(eq(payments.claimId, c.id))).toHaveLength(1);
  });

  it('completes via a signed webhook and ignores duplicate deliveries', async () => {
    const c = await submitClaim(); await approveClaim(c.id, c.claimedAmount);
    const p = (await settle(c.id, `wh-${c.id}`)).body.data;
    const evt = { id: `evt_test_${p.id.slice(0, 8)}`, type: 'payment.succeeded', data: { paymentId: p.id, providerRef: p.providerRef } };
    const r1 = await webhook(evt).expect(200);
    expect(r1.body.data.processed).toBe(true);
    const r2 = await webhook(evt).expect(200);
    expect(r2.body.data.duplicate).toBe(true);
    const claim = await api().get(`/api/v1/claims/${c.id}`).set(auth(await login('claims'))).expect(200);
    expect(claim.body.data.status).toBe('SETTLED');
    expect(claim.body.data.payment.status).toBe('SUCCEEDED');
  });

  it('rejects webhooks with a bad or stale signature', async () => {
    const evt = { id: 'evt_forged_0001', type: 'payment.succeeded', data: { paymentId: '00000000-0000-4000-8000-000000000000', providerRef: 'x' } };
    await webhook(evt, 't=1700000000,v1=deadbeef').expect(401);
    const raw = JSON.stringify(evt);
    await webhook(evt, signWebhook(raw, Math.floor(Date.now() / 1000) - 3600)).expect(401); // replayed old signature
    await api().post('/api/v1/webhooks/payments').set('content-type', 'application/json').send(raw).expect(401);
  });

  it('records a declined payout as FAILED and recovers through the controlled retry path', async () => {
    const c = await submitClaim({ amount: '7000.00' }); await approveClaim(c.id, '6540.40'); // payable 4040.40 = sandbox decline
    const p = (await settle(c.id, `fail-${c.id}`)).body.data;
    expect(p.status).toBe('FAILED');
    expect(p.failureReason).toMatch(/declined/);
    const r = await api().post(`/api/v1/payments/${p.id}/retry`).set(auth(await login('finance'))).expect(200);
    expect(r.body.data.status).toBe('FAILED'); // deterministic sandbox decline persists — still only one payment row
    expect(await db.select().from(payments).where(eq(payments.claimId, c.id))).toHaveLength(1);
    await api().post(`/api/v1/payments/${p.id}/retry`).set(auth(await login('claims'))).expect(403);
  });

  it('exposes a finance summary to finance officers', async () => {
    const r = await api().get('/api/v1/payments/summary').set(auth(await login('finance'))).expect(200);
    expect(Number(r.body.data.premiumRevenue)).toBeGreaterThan(0);
    expect(Number(r.body.data.settlementsPaid)).toBeGreaterThan(0);
  });
});
