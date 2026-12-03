import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { api, auth, login, PASSWORD, clearTokenCache } from './helpers';
import { db } from '../src/db/client';
import { users } from '../src/db/schema';

describe('Authentication', () => {
  it('logs in with valid demo credentials and returns tokens + role', async () => {
    const r = await api().post('/api/v1/auth/login').send({ email: 'underwriter@insurecore.test', password: PASSWORD }).expect(200);
    expect(r.body.data.user.role).toBe('UNDERWRITER');
    expect(r.body.data.accessToken).toBeTruthy();
    expect(r.body.data.user.passwordHash).toBeUndefined();
  });

  it('rejects a wrong password with a generic 401', async () => {
    const r = await api().post('/api/v1/auth/login').send({ email: 'admin@insurecore.test', password: 'wrong-password' }).expect(401);
    expect(r.body.error.code).toBe('UNAUTHORIZED');
    expect(r.body.error.message).toBe('Invalid email or password');
  });

  it('validates login input', async () => {
    const r = await api().post('/api/v1/auth/login').send({ email: 'not-an-email' }).expect(400);
    expect(r.body.error.code).toBe('VALIDATION_ERROR');
    expect(r.body.error.details.length).toBeGreaterThan(0);
  });

  it('requires a token for protected routes and rejects tampered tokens', async () => {
    await api().get('/api/v1/policies').expect(401);
    const t = await login('agent');
    await api().get('/api/v1/policies').set(auth(`${t}x`)).expect(401);
  });

  it('returns the current user from /me', async () => {
    const r = await api().get('/api/v1/auth/me').set(auth(await login('policyholder'))).expect(200);
    expect(r.body.data.email).toBe('policyholder@insurecore.test');
    expect(r.body.data.insuredParty.fullName).toBe('Rohan Mehta');
  });

  it('rotates refresh tokens and rejects reuse of a spent refresh token', async () => {
    const l = await api().post('/api/v1/auth/login').send({ email: 'finance@insurecore.test', password: PASSWORD }).expect(200);
    const r1 = await api().post('/api/v1/auth/refresh').send({ refreshToken: l.body.data.refreshToken }).expect(200);
    expect(r1.body.data.refreshToken).not.toBe(l.body.data.refreshToken);
    await api().post('/api/v1/auth/refresh').send({ refreshToken: l.body.data.refreshToken }).expect(401);
  });

  it('logout-all revokes existing access tokens immediately', async () => {
    const l = await api().post('/api/v1/auth/login').send({ email: 'agent2@insurecore.test', password: PASSWORD }).expect(200);
    const t = l.body.data.accessToken;
    await api().get('/api/v1/auth/me').set(auth(t)).expect(200);
    await api().post('/api/v1/auth/logout-all').set(auth(t)).expect(200);
    await api().get('/api/v1/auth/me').set(auth(t)).expect(401);
    clearTokenCache();
  });

  it('blocks deactivated users', async () => {
    const admin = await login('admin');
    const [u] = await db.select().from(users).where(eq(users.email, 'policyholder2@insurecore.test'));
    await api().patch(`/api/v1/admin/users/${u.id}`).set(auth(admin)).send({ isActive: false }).expect(200);
    await api().post('/api/v1/auth/login').send({ email: 'policyholder2@insurecore.test', password: PASSWORD }).expect(401);
    await api().patch(`/api/v1/admin/users/${u.id}`).set(auth(admin)).send({ isActive: true }).expect(200);
    clearTokenCache();
  });
});
