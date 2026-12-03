import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { api, auth, login, productId, insuredId, policyOf, daysFromNow } from './helpers';
import { db } from '../src/db/client';
import { policies } from '../src/db/schema';

const motorQuote = async (overrides: Record<string, unknown> = {}) => ({
  productId: await productId('MOTOR-COMP'), insuredPartyId: await insuredId('Karan Singh'), sumInsured: '600000',
  coverageCodes: ['THEFT'], riskFactors: { claimsLast3Years: 0, vehicleAge: 3 }, ...overrides,
});

describe('Quotes → underwriting → policy issue', () => {
  it('prices a quote through the Python engine with exact Decimal values', async () => {
    const r = await api().post('/api/v1/quotes').set(auth(await login('agent'))).send(await motorQuote()).expect(201);
    expect(r.body.data.premium).toBe('16254.50');
    expect(r.body.data.ruleVersion).toBe('2026.1');
    expect(r.body.data.status).toBe('PENDING_REVIEW');
    expect(r.body.data.coverageCodes).toEqual(expect.arrayContaining(['OWN_DAMAGE', 'THIRD_PARTY', 'THEFT']));
    expect(r.body.data.quoteNumber).toMatch(/^QT-\d{4}-[A-Z0-9]{6}$/);
  });

  it('rejects sum insured outside product limits (engine rule → 422)', async () => {
    const r = await api().post('/api/v1/quotes').set(auth(await login('agent'))).send(await motorQuote({ sumInsured: '50' })).expect(422);
    expect(r.body.error.code).toBe('RULE_ENGINE_REJECTED');
  });

  it('rejects coverages the product does not offer', async () => {
    const r = await api().post('/api/v1/quotes').set(auth(await login('agent'))).send(await motorQuote({ coverageCodes: ['FLOOD'] })).expect(422);
    expect(r.body.error.code).toBe('INVALID_COVERAGE');
  });

  it('validates request bodies server-side', async () => {
    const r = await api().post('/api/v1/quotes').set(auth(await login('agent'))).send({ productId: 'x', sumInsured: '-5', riskFactors: { claimsLast3Years: 99 } }).expect(400);
    expect(r.body.error.details.map((d: { path: string }) => d.path)).toEqual(expect.arrayContaining(['productId', 'sumInsured', 'riskFactors.claimsLast3Years']));
  });

  it('replays the same response for a repeated Idempotency-Key', async () => {
    const t = await login('agent'); const body = await motorQuote({ sumInsured: '610000' });
    const a = await api().post('/api/v1/quotes').set(auth(t)).set('Idempotency-Key', 'quote-test-key-0001').send(body).expect(201);
    const b = await api().post('/api/v1/quotes').set(auth(t)).set('Idempotency-Key', 'quote-test-key-0001').send(body).expect(201);
    expect(b.headers['idempotent-replayed']).toBe('true');
    expect(b.body.data.id).toBe(a.body.data.id);
    await api().post('/api/v1/quotes').set(auth(t)).set('Idempotency-Key', 'quote-test-key-0001').send({ ...body, sumInsured: '620000' }).expect(422);
  });

  it('runs the full quote → approve → issue journey and blocks double issue / double decision', async () => {
    const agent = await login('agent'); const uw = await login('underwriter');
    const q = (await api().post('/api/v1/quotes').set(auth(agent)).send(await motorQuote({ sumInsured: '700000' })).expect(201)).body.data;
    await api().post('/api/v1/policies').set(auth(agent)).send({ quoteId: q.id }).expect(422); // not approved yet
    await api().post(`/api/v1/quotes/${q.id}/decision`).set(auth(uw)).send({ decision: 'APPROVE', notes: 'Standard risk' }).expect(200);
    const again = await api().post(`/api/v1/quotes/${q.id}/decision`).set(auth(uw)).send({ decision: 'REJECT', notes: 'changed my mind' }).expect(409);
    expect(again.body.error.code).toBe('INVALID_STATE');
    const p = await api().post('/api/v1/policies').set(auth(agent)).send({ quoteId: q.id }).expect(201);
    expect(p.body.data.policyNumber).toMatch(/^POL-\d{4}-[A-Z0-9]{8}$/);
    expect(p.body.data.premium).toBe(q.premium);
    const dup = await api().post('/api/v1/policies').set(auth(agent)).send({ quoteId: q.id }).expect(409);
    expect(dup.body.error.code).toBe('ALREADY_ISSUED');
    const detail = await api().get(`/api/v1/policies/${p.body.data.id}`).set(auth(agent)).expect(200);
    expect(detail.body.data.payments[0]).toMatchObject({ type: 'PREMIUM', status: 'SUCCEEDED', amount: q.premium });
  });

  it('blocks policy issue when identity verification (mock KYC) failed', async () => {
    const agent = await login('agent'); const uw = await login('underwriter');
    const q = (await api().post('/api/v1/quotes').set(auth(agent)).send(await motorQuote({ insuredPartyId: await insuredId('Test Failkyc') })).expect(201)).body.data;
    await api().post(`/api/v1/quotes/${q.id}/decision`).set(auth(uw)).send({ decision: 'APPROVE', notes: 'ok on risk' }).expect(200);
    const r = await api().post('/api/v1/policies').set(auth(agent)).send({ quoteId: q.id }).expect(422);
    expect(r.body.error.code).toBe('KYC_NOT_VERIFIED');
  });

  it('applies an endorsement with pro-rata premium and rejects a stale version (optimistic locking)', async () => {
    const pol = await policyOf('Karan Singh', 'MOTOR');
    const agent = await login('agent');
    const r = await api().post(`/api/v1/policies/${pol.id}/endorsements`).set(auth(agent)).send({ type: 'ADD_COVERAGE', coverageCode: 'ROADSIDE', version: pol.version }).expect(201);
    expect(r.body.data.policy.coverageCodes).toContain('ROADSIDE');
    expect(Number(r.body.data.endorsement.premiumDelta)).toBeGreaterThan(0);
    const stale = await api().post(`/api/v1/policies/${pol.id}/endorsements`).set(auth(agent)).send({ type: 'ADDRESS_CHANGE', address: '99 New Road, Jaipur', version: pol.version }).expect(409);
    expect(stale.body.error.code).toBe('STALE_VERSION');
  });

  it('renews a policy near expiry exactly once', async () => {
    const pol = await policyOf('Karan Singh', 'MOTOR');
    await db.update(policies).set({ expiryDate: daysFromNow(10) }).where(eq(policies.id, pol.id));
    const agent = await login('agent');
    const r = await api().post(`/api/v1/policies/${pol.id}/renew`).set(auth(agent)).expect(201);
    expect(r.body.data.effectiveDate).toBe(daysFromNow(11));
    expect(r.body.data.renewedFromId).toBe(pol.id);
    // claims history (1 settled claim on this policy) removes the no-claim discount
    expect(r.body.data.premiumBreakdown.discount).toBe('0.00');
    const again = await api().post(`/api/v1/policies/${pol.id}/renew`).set(auth(agent)).expect(409);
    expect(again.body.error.code).toBe('ALREADY_RENEWED');
  });

  it('refuses renewal too early in the term', async () => {
    const pol = await policyOf('Aditya Kulkarni', 'MOTOR');
    const r = await api().post(`/api/v1/policies/${pol.id}/renew`).set(auth(await login('agent2'))).expect(422);
    expect(r.body.error.code).toBe('TOO_EARLY');
  });

  it('marks lapsed policies as EXPIRED (policy expiry)', async () => {
    const r = await api().get('/api/v1/policies?status=EXPIRED').set(auth(await login('admin'))).expect(200);
    expect(r.body.data.some((p: { insuredName: string; category: string }) => p.insuredName === 'Karan Singh' && p.category === 'HEALTH')).toBe(true);
  });
});
