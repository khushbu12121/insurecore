import type { Request, Response, NextFunction } from 'express';
import { and, eq } from 'drizzle-orm';
import { db } from '../db/client';
import { idempotencyRecords } from '../db/schema';
import { badRequest, conflict, unprocessable } from '../lib/errors';
import { sha256 } from '../lib/crypto';

/**
 * Duplicate-request protection. Same Idempotency-Key + same body → the stored response is replayed.
 * Same key + different body → 422. Concurrent in-flight duplicates collide on the unique (key,user) index.
 */
export const idempotent = (opts: { required?: boolean } = {}) => async (req: Request, res: Response, next: NextFunction) => {
  try {
    const key = req.header('Idempotency-Key');
    if (!key) { if (opts.required) throw badRequest('Idempotency-Key header is required for this operation'); return next(); }
    if (!/^[A-Za-z0-9_\-:.]{8,128}$/.test(key)) throw badRequest('Idempotency-Key must be 8-128 safe characters');
    const userId = req.user!.id;
    const requestHash = sha256(`${req.method}:${req.originalUrl}:${JSON.stringify(req.body ?? {})}`);
    const [existing] = await db.select().from(idempotencyRecords)
      .where(and(eq(idempotencyRecords.key, key), eq(idempotencyRecords.userId, userId))).limit(1);
    if (existing) {
      if (existing.requestHash !== requestHash) throw unprocessable('IDEMPOTENCY_KEY_REUSED', 'Idempotency-Key was already used with a different request');
      res.setHeader('Idempotent-Replayed', 'true');
      return res.status(existing.responseStatus).json(existing.responseBody);
    }
    const originalJson = res.json.bind(res);
    res.json = (body: unknown) => {
      if (res.statusCode < 500) {
        db.insert(idempotencyRecords).values({ key, userId, endpoint: req.originalUrl, requestHash, responseStatus: res.statusCode, responseBody: body as object })
          .onConflictDoNothing().catch(() => undefined);
      }
      return originalJson(body);
    };
    next();
  } catch (e) { next(e instanceof Error && 'code' in e && (e as { code?: string }).code === '23505' ? conflict('DUPLICATE_REQUEST', 'Duplicate request in progress') : e); }
};
