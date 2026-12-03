import { describe, expect, it } from 'vitest';
import { api, auth, login } from './helpers';

describe('Dashboard, analytics & administration', () => {
  it('returns role-scoped dashboard KPIs (underwriters get no claims block)', async () => {
    const admin = (await api().get('/api/v1/dashboard/summary').set(auth(await login('admin'))).expect(200)).body.data;
    const ph = (await api().get('/api/v1/dashboard/summary').set(auth(await login('policyholder'))).expect(200)).body.data;
    const uw = (await api().get('/api/v1/dashboard/summary').set(auth(await login('underwriter'))).expect(200)).body.data;
    expect(admin.policies.total).toBeGreaterThan(ph.policies.total);
    expect(uw.claims).toBeNull();
    expect(Number(admin.finance.premiumRevenue)).toBeGreaterThan(0);
  });

  it('produces decision-support claims analytics from the FastAPI engine', async () => {
    const r = await api().get('/api/v1/analytics/claims').set(auth(await login('claims'))).expect(200);
    expect(r.body.data.disclaimer).toMatch(/Decision-support/);
    expect(r.body.data.volumes.total).toBeGreaterThan(10);
    expect(r.body.data.categories.length).toBeGreaterThan(3);
  });

  it('lets admins manage users with password policy and prevents self-lockout', async () => {
    const t = await login('admin');
    const weak = await api().post('/api/v1/admin/users').set(auth(t)).send({ email: 'new@insurecore.test', name: 'New User', role: 'AGENT', password: 'short' }).expect(400);
    expect(weak.body.error.code).toBe('VALIDATION_ERROR');
    const u = await api().post('/api/v1/admin/users').set(auth(t)).send({ email: 'new.agent@insurecore.test', name: 'New Agent', role: 'AGENT', password: 'StrongPass123' }).expect(201);
    expect(u.body.data.passwordHash).toBeUndefined();
    await api().post('/api/v1/admin/users').set(auth(t)).send({ email: 'new.agent@insurecore.test', name: 'Dup', role: 'AGENT', password: 'StrongPass123' }).expect(409);
    const me = (await api().get('/api/v1/auth/me').set(auth(t))).body.data;
    await api().patch(`/api/v1/admin/users/${me.id}`).set(auth(t)).send({ role: 'AGENT' }).expect(409);
  });

  it('lists audit logs with filters and reports system health', async () => {
    const t = await login('admin');
    const r = await api().get('/api/v1/admin/audit-logs?action=CLAIM&pageSize=5').set(auth(t)).expect(200);
    expect(r.body.meta.pageSize).toBe(5);
    expect(r.body.data.every((a: { action: string }) => a.action.includes('CLAIM'))).toBe(true);
    const s = await api().get('/api/v1/admin/system').set(auth(t)).expect(200);
    expect(s.body.data.dependencies.database.ok).toBe(true);
    expect(s.body.data.dependencies.engine.ok).toBe(true);
  });

  it('lets admins create products with validation', async () => {
    const t = await login('admin');
    await api().post('/api/v1/products').set(auth(t)).send({ code: 'BAD', name: 'x' }).expect(400);
    const r = await api().post('/api/v1/products').set(auth(t)).send({
      code: 'PET-CARE', name: 'Pet Care', category: 'HEALTH', description: 'Synthetic pet health cover for testing.', basePremium: '1200', minSumInsured: '20000', maxSumInsured: '200000', deductible: '500',
      claimCategories: ['VET_VISIT'], coverages: [{ code: 'VET_VISIT', name: 'Vet visit', description: 'Consultations', limitPct: 50, premiumLoadingPct: 0 }],
    }).expect(201);
    expect(r.body.data.code).toBe('PET-CARE');
    await api().post('/api/v1/products').set(auth(await login('agent'))).send({}).expect(403);
  });
});
