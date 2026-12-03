import type { Request } from 'express';
import { auditLogs } from '../db/schema';
import type { Executor } from '../db/client';
import { db } from '../db/client';

export interface AuditInput { action: string; entityType: string; entityId?: string | null; metadata?: Record<string, unknown> }

/** Writes an immutable audit row. Pass the transaction so the audit commits atomically with the change. */
export async function audit(req: Request | null, input: AuditInput, exec: Executor = db) {
  await exec.insert(auditLogs).values({
    actorId: req?.user?.id ?? null,
    actorRole: req?.user?.role ?? null,
    action: input.action,
    entityType: input.entityType,
    entityId: input.entityId ?? null,
    metadata: input.metadata ?? null,
    ip: req?.ip ?? null,
    requestId: req?.id != null ? String(req.id) : null,
  });
}
