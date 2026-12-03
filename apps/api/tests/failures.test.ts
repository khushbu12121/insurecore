import { describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { api, auth, login, productId, insuredId } from './helpers';
import { env } from '../src/config/env';
import { db } from '../src/db/client';

describe('Failure scenarios & safe errors', () => {
  it('returns 503 ENGINE_UNAVAILABLE (no stack trace) when the Python engine is down', async () => {
    const original = env.ENGINE_URL;
    env.ENGINE_URL = 'http://127.0.0.1:59999';
    try {
      const r = await api().post('/api/v1/quotes/estimate').set(auth(await login('agent'))).send({
        productId: await productId('MOTOR-COMP'), insuredPartyId: await insuredId('Karan Singh'), sumInsured: '600000', riskFactors: { claimsLast3Years: 0 },
      });
      expect(r.status).toBe(503);
      expect(r.body.error.code).toBe('ENGINE_UNAVAILABLE');
      expect(JSON.stringify(r.body)).not.toMatch(/at .*\.ts:\d+/);
    } finally { env.ENGINE_URL = original; }
  });

  it('returns 400 for malformed JSON and 404 for unknown routes, always with a request id', async () => {
    const t = await login('agent');
    const r = await api().post('/api/v1/quotes').set(auth(t)).set('content-type', 'application/json').send('{"bad json');
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('INVALID_JSON');
    const n = await api().get('/api/v1/nope').set(auth(t)).expect(404);
    expect(n.body.error.requestId).toBeTruthy();
    expect(n.headers['x-request-id']).toBe(n.body.error.requestId);
  });

  it('rejects invalid UUID path params', async () => {
    const r = await api().get('/api/v1/claims/not-a-uuid').set(auth(await login('claims'))).expect(400);
    expect(r.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('enforces an append-only audit trail at the database level', async () => {
    await expect(db.execute(sql`UPDATE audit_logs SET action = 'TAMPERED'`)).rejects.toThrow();
    await expect(db.execute(sql`DELETE FROM audit_logs`)).rejects.toThrow();
  });

  it('enforces money constraints in PostgreSQL even if application validation is bypassed', async () => {
    await expect(db.execute(sql`UPDATE claims SET claimed_amount = -1 WHERE id = (SELECT id FROM claims LIMIT 1)`)).rejects.toThrow();
  });

  it('exposes health, readiness and metrics endpoints', async () => {
    await api().get('/health').expect(200);
    const r = await api().get('/ready').expect(200);
    expect(r.body.checks.database).toBe(true);
    const m = await api().get('/metrics').expect(200);
    expect(m.text).toContain('insurecore_http_requests_total');
  });

  it('serves the OpenAPI document', async () => {
    const r = await api().get('/api/openapi.json').expect(200);
    expect(r.body.openapi).toMatch(/^3\./);
  });
});
