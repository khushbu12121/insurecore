import { describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { api, auth, login, submitClaim } from './helpers';
import { db } from '../src/db/client';
import { auditLogs, documents } from '../src/db/schema';
import { processScan } from '../src/integrations/documentQueue';

describe('Document access control', () => {
  it('lets the owner and claims officers download, with integrity check and audit', async () => {
    const c = await submitClaim();
    const [doc] = await db.select().from(documents).where(eq(documents.claimId, c.id));
    const r = await api().get(`/api/v1/documents/${doc.id}/download`).set(auth(await login('policyholder'))).expect(200);
    expect(r.headers['content-type']).toBe('application/pdf');
    expect(r.headers['cache-control']).toContain('no-store');
    await api().get(`/api/v1/documents/${doc.id}/download`).set(auth(await login('claims'))).expect(200);
    const logs = await db.select().from(auditLogs).where(and(eq(auditLogs.action, 'DOCUMENT_DOWNLOADED'), eq(auditLogs.entityId, doc.id)));
    expect(logs.length).toBe(2);
  });

  it('denies another policyholder, an unrelated agent, finance and underwriting — and audits the attempt', async () => {
    const c = await submitClaim();
    const [doc] = await db.select().from(documents).where(eq(documents.claimId, c.id));
    for (const who of ['policyholder2', 'agent2', 'finance', 'underwriter']) {
      const r = await api().get(`/api/v1/documents/${doc.id}/download`).set(auth(await login(who)));
      expect(r.status, who).toBe(403);
    }
    const denied = await db.select().from(auditLogs).where(and(eq(auditLogs.action, 'DOCUMENT_ACCESS_DENIED'), eq(auditLogs.entityId, doc.id)));
    expect(denied.length).toBe(4);
  });

  it('hides storage keys from API responses', async () => {
    const c = await submitClaim();
    const r = await api().get(`/api/v1/claims/${c.id}`).set(auth(await login('policyholder'))).expect(200);
    expect(r.body.data.documents[0].storageKey).toBeUndefined();
    expect(r.body.data.dedupeKey).toBeUndefined();
  });

  it('quarantines files that fail the (simulated) malware scan', async () => {
    const c = await submitClaim({ withDoc: false });
    const t = await login('policyholder');
    const eicar = Buffer.from('%PDF-1.4\nX5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*\n%%EOF');
    const up = await api().post(`/api/v1/claims/${c.id}/documents`).set(auth(t)).attach('file', eicar, { filename: 'eicar.pdf', contentType: 'application/pdf' }).expect(201);
    expect(await processScan(up.body.data.id)).toBe('REJECTED');
    expect(await processScan(up.body.data.id)).toBe('REJECTED'); // idempotent re-run
    await api().get(`/api/v1/documents/${up.body.data.id}/download`).set(auth(t)).expect(422);
  });
});
