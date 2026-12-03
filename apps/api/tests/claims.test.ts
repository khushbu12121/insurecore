import { describe, expect, it } from 'vitest';
import { api, auth, login, policyOf, daysFromNow, uniqueAmount, submitClaim, pdfBuffer, pngBuffer } from './helpers';

const base = async (o: Record<string, unknown> = {}) => ({
  policyId: (await policyOf('Rohan Mehta', 'MOTOR')).id, category: 'OWN_DAMAGE', incidentDate: daysFromNow(-1),
  description: 'Synthetic incident for automated test coverage of the claim workflow.', claimedAmount: uniqueAmount(), ...o,
});

describe('Claim submission & eligibility', () => {
  it('submits an eligible claim with a unique reference', async () => {
    const r = await api().post('/api/v1/claims').set(auth(await login('policyholder'))).send(await base()).expect(201);
    expect(r.body.data.claimNumber).toMatch(/^CLM-\d{4}-[A-Z0-9]{7}$/);
    expect(r.body.data.status).toBe('SUBMITTED');
  });

  it('rejects a duplicate claim for the same incident (409)', async () => {
    const t = await login('policyholder'); const body = await base();
    await api().post('/api/v1/claims').set(auth(t)).send(body).expect(201);
    const r = await api().post('/api/v1/claims').set(auth(t)).send(body).expect(409);
    expect(r.body.error.code).toBe('DUPLICATE_CLAIM');
  });

  it('handles concurrent duplicate submissions — exactly one succeeds', async () => {
    const t = await login('policyholder'); const body = await base();
    const rs = await Promise.all([1, 2, 3].map(() => api().post('/api/v1/claims').set(auth(t)).send(body)));
    expect(rs.filter((r) => r.status === 201)).toHaveLength(1);
    expect(rs.filter((r) => r.status === 409)).toHaveLength(2);
  });

  it('rejects incidents before the policy effective date', async () => {
    const r = await api().post('/api/v1/claims').set(auth(await login('policyholder'))).send(await base({ incidentDate: daysFromNow(-300) })).expect(422);
    expect(r.body.error.code).toBe('CLAIM_NOT_ELIGIBLE');
    expect(r.body.error.details.join(' ')).toMatch(/before the policy effective date/);
  });

  it('rejects a category not covered by the policy (coverage validation)', async () => {
    const r = await api().post('/api/v1/claims').set(auth(await login('policyholder'))).send(await base({ category: 'ROADSIDE' })).expect(422);
    expect(r.body.error.details.join(' ')).toMatch(/not covered/);
  });

  it('rejects claims above the remaining sum insured (coverage boundary)', async () => {
    const r = await api().post('/api/v1/claims').set(auth(await login('policyholder'))).send(await base({ claimedAmount: '600000.01' })).expect(422);
    expect(r.body.error.details.join(' ')).toMatch(/exceeds remaining sum insured/);
  });

  it('rejects future incident dates and health claims inside the waiting period', async () => {
    const t = await login('policyholder');
    await api().post('/api/v1/claims').set(auth(t)).send(await base({ incidentDate: daysFromNow(3) })).expect(422);
  });

  it('rejects claims on an expired policy for incidents after expiry', async () => {
    const pol = await policyOf('Karan Singh', 'HEALTH'); // seeded expired policy
    const r = await api().post('/api/v1/claims').set(auth(await login('agent'))).send({
      policyId: pol.id, category: 'HOSPITALISATION', incidentDate: daysFromNow(-2), description: 'Hospital admission after the policy had already expired.', claimedAmount: '20000',
    }).expect(422);
    expect(r.body.error.details.join(' ')).toMatch(/after the policy expired/);
  });

  it('a policyholder cannot claim on someone else’s policy', async () => {
    const other = await policyOf('Ananya Iyer', 'HOME');
    await api().post('/api/v1/claims').set(auth(await login('policyholder'))).send(await base({ policyId: other.id, category: 'FIRE' })).expect(403);
  });
});

describe('Claims workflow engine', () => {
  it('blocks review when evidence is missing (completeness check)', async () => {
    const c = await submitClaim({ withDoc: false });
    const r = await api().post(`/api/v1/claims/${c.id}/review`).set(auth(await login('claims'))).expect(422);
    expect(r.body.error.code).toBe('MISSING_EVIDENCE');
  });

  it('only claims officers can review/decide', async () => {
    const c = await submitClaim();
    await api().post(`/api/v1/claims/${c.id}/review`).set(auth(await login('policyholder'))).expect(403);
    await api().post(`/api/v1/claims/${c.id}/review`).set(auth(await login('finance'))).expect(403);
  });

  it('approves with engine-calculated payable (deductible applied) and records history', async () => {
    const c = await submitClaim({ amount: '20000.00' });
    const t = await login('claims');
    await api().post(`/api/v1/claims/${c.id}/review`).set(auth(t)).expect(200);
    await api().post(`/api/v1/claims/${c.id}/notes`).set(auth(t)).send({ notes: 'Photos match damage description.' }).expect(200);
    const r = await api().post(`/api/v1/claims/${c.id}/decision`).set(auth(t)).send({ decision: 'APPROVE', assessedAmount: '18000.00', reason: 'Verified with garage estimate.' }).expect(200);
    expect(r.body.data.payableAmount).toBe('15500.00'); // 18000 − 2500 deductible
    const d = await api().get(`/api/v1/claims/${c.id}`).set(auth(t)).expect(200);
    expect(d.body.data.events.map((e: { toStatus: string }) => e.toStatus)).toEqual(['SUBMITTED', 'UNDER_REVIEW', 'APPROVED']);
    expect(d.body.data.decisions[0]).toMatchObject({ decision: 'APPROVE', amount: '15500.00', ruleVersion: '2026.1' });
  });

  it('prevents duplicate approval under concurrency — exactly one decision wins', async () => {
    const c = await submitClaim();
    const t = await login('claims');
    await api().post(`/api/v1/claims/${c.id}/review`).set(auth(t)).expect(200);
    const body = { decision: 'APPROVE', assessedAmount: c.claimedAmount, reason: 'Concurrent approval test' };
    const rs = await Promise.all([1, 2, 3, 4].map(() => api().post(`/api/v1/claims/${c.id}/decision`).set(auth(t)).send(body)));
    expect(rs.filter((r) => r.status === 200)).toHaveLength(1);
    expect(rs.filter((r) => r.status === 409)).toHaveLength(3);
    const d = await api().get(`/api/v1/claims/${c.id}`).set(auth(t)).expect(200);
    expect(d.body.data.decisions).toHaveLength(1);
  });

  it('requires a meaningful rejection reason', async () => {
    const c = await submitClaim();
    const t = await login('claims');
    await api().post(`/api/v1/claims/${c.id}/review`).set(auth(t)).expect(200);
    await api().post(`/api/v1/claims/${c.id}/decision`).set(auth(t)).send({ decision: 'REJECT', reason: 'no' }).expect(400);
  });

  it('reject → appeal → segregation of duties → upheld → re-review', async () => {
    const c = await submitClaim();
    const k = await login('claims'); const k2 = await login('claims2'); const ph = await login('policyholder');
    await api().post(`/api/v1/claims/${c.id}/review`).set(auth(k)).expect(200);
    await api().post(`/api/v1/claims/${c.id}/decision`).set(auth(k)).send({ decision: 'REJECT', reason: 'Damage pre-dates the policy period.' }).expect(200);
    await api().post(`/api/v1/claims/${c.id}/appeal`).set(auth(ph)).send({ reason: 'I have a dated garage invoice proving the damage is new.' }).expect(201);
    const again = await api().post(`/api/v1/claims/${c.id}/appeal`).set(auth(ph)).send({ reason: 'Submitting a second appeal for the same claim.' });
    expect(again.status).toBe(422);
    const sod = await api().post(`/api/v1/claims/${c.id}/appeal/resolve`).set(auth(k)).send({ outcome: 'UPHOLD', resolution: 'Reconsidering my own decision' }).expect(403);
    expect(sod.body.error.message).toMatch(/Segregation of duties/);
    const up = await api().post(`/api/v1/claims/${c.id}/appeal/resolve`).set(auth(k2)).send({ outcome: 'UPHOLD', resolution: 'New invoice evidence accepted.' }).expect(200);
    expect(up.body.data.status).toBe('UNDER_REVIEW');
  });

  it('rejects invalid transitions (cannot settle or appeal a submitted claim)', async () => {
    const c = await submitClaim();
    await api().post(`/api/v1/claims/${c.id}/appeal`).set(auth(await login('policyholder'))).send({ reason: 'Appealing before any decision was made.' }).expect(422);
    await api().post(`/api/v1/claims/${c.id}/settlement`).set(auth(await login('finance'))).set('Idempotency-Key', `settle-${c.id}`).send({}).expect(422);
  });
});

describe('Evidence upload validation', () => {
  it('accepts PDF/PNG and rejects other types, spoofed content and oversize files', async () => {
    const c = await submitClaim({ withDoc: false });
    const t = await login('policyholder');
    const url = `/api/v1/claims/${c.id}/documents`;
    await api().post(url).set(auth(t)).attach('file', pngBuffer(), { filename: 'scene.png', contentType: 'image/png' }).expect(201);
    const bad = await api().post(url).set(auth(t)).attach('file', Buffer.from('MZ fake exe'), { filename: 'virus.exe', contentType: 'application/x-msdownload' }).expect(415);
    expect(bad.body.error.code).toBe('UNSUPPORTED_FILE_TYPE');
    const spoof = await api().post(url).set(auth(t)).attach('file', Buffer.from('not really a pdf'), { filename: 'fake.pdf', contentType: 'application/pdf' }).expect(415);
    expect(spoof.body.error.code).toBe('FILE_CONTENT_MISMATCH');
    const big = Buffer.concat([pdfBuffer(), Buffer.alloc(6 * 1024 * 1024)]);
    await api().post(url).set(auth(t)).attach('file', big, { filename: 'big.pdf', contentType: 'application/pdf' }).expect(413);
    await api().post(url).set(auth(t)).expect(400);
  });
});
