import { describe, expect, it } from 'vitest';
import { api, auth, login, policyOf } from './helpers';

describe('Role-based and record-level access control', () => {
  it.each([
    ['policyholder', 'get', '/api/v1/admin/users'],
    ['agent', 'get', '/api/v1/admin/audit-logs'],
    ['claims', 'get', '/api/v1/payments'],
    ['underwriter', 'get', '/api/v1/claims'],
    ['finance', 'get', '/api/v1/admin/system'],
    ['policyholder', 'get', '/api/v1/analytics/claims'],
  ])('%s cannot %s %s (403)', async (who, method, path) => {
    const r = await (api() as unknown as Record<string, (p: string) => import('supertest').Test>)[method](path).set(auth(await login(who)));
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe('FORBIDDEN');
  });

  it('only underwriters can decide quotes (enforced on the backend)', async () => {
    const r = await api().post('/api/v1/quotes/00000000-0000-4000-8000-000000000000/decision').set(auth(await login('agent'))).send({ decision: 'APPROVE', notes: 'trying to self-approve' });
    expect(r.status).toBe(403);
  });

  it('policyholders only see their own policies', async () => {
    const r = await api().get('/api/v1/policies').set(auth(await login('policyholder'))).expect(200);
    expect(r.body.data.length).toBeGreaterThan(0);
    expect(new Set(r.body.data.map((p: { insuredName: string }) => p.insuredName))).toEqual(new Set(['Rohan Mehta']));
  });

  it('a policyholder cannot open another customer’s policy by id', async () => {
    const other = await policyOf('Ananya Iyer', 'HOME');
    const r = await api().get(`/api/v1/policies/${other.id}`).set(auth(await login('policyholder')));
    expect(r.status).toBe(403);
  });

  it('agents are scoped to their own clients', async () => {
    const othersClient = await policyOf('Farah Khan', 'HOME'); // belongs to agent2
    await api().get(`/api/v1/policies/${othersClient.id}`).set(auth(await login('agent'))).expect(403);
    await api().get(`/api/v1/policies/${othersClient.id}`).set(auth(await login('agent2'))).expect(200);
  });

  it('masks sensitive fields — national ID never leaves the API in clear text', async () => {
    const r = await api().get('/api/v1/insured-parties').set(auth(await login('agent'))).expect(200);
    for (const p of r.body.data) {
      expect(p.nationalIdEncrypted).toBeUndefined();
      expect(p.nationalIdMasked).toMatch(/^XXXX-XXXX-\d{4}$/);
    }
  });
});
