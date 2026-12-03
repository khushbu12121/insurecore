import { and, eq } from 'drizzle-orm';
import { db } from '../db/client';
import { documents, failedJobs } from '../db/schema';
import { redis, ensureRedis } from '../lib/redis';
import { storage } from './storage';
import { sha256 } from '../lib/crypto';
import { logger } from '../lib/logger';

/**
 * Document worker: verifies stored object integrity (sha256) and runs a SIMULATED malware scan
 * (rejects files containing the EICAR test signature). Retry-safe: only PENDING documents are updated.
 * Failed jobs (after 3 attempts) are recorded in `failed_jobs` and can be re-queued from Admin.
 */
const QUEUE = 'insurecore:documents:scan';
const EICAR = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR';

export async function enqueueScan(documentId: string) {
  if (await ensureRedis()) {
    try { await redis.lpush(QUEUE, JSON.stringify({ documentId, attempts: 0 })); return true; } catch { /* fall through */ }
  }
  return false; // stays PENDING; recoverable via Admin "requeue pending scans"
}

export async function processScan(documentId: string) {
  const [doc] = await db.select().from(documents).where(eq(documents.id, documentId)).limit(1);
  if (!doc || doc.scanStatus !== 'PENDING') return doc?.scanStatus ?? 'MISSING'; // idempotent
  const body = await storage.getObject(doc.storageKey);
  const verdict = sha256(body) !== doc.sha256 || body.includes(Buffer.from(EICAR)) ? 'REJECTED' : 'CLEAN';
  await db.update(documents).set({ scanStatus: verdict }).where(and(eq(documents.id, documentId), eq(documents.scanStatus, 'PENDING')));
  return verdict;
}

export async function queueDepth() {
  if (redis.status !== 'ready') return null;
  try { return await redis.llen(QUEUE); } catch { return null; }
}

let running = false;
export async function startDocumentWorker() {
  if (running || !(await ensureRedis())) return;
  running = true;
  const conn = redis.duplicate({ enableOfflineQueue: true, maxRetriesPerRequest: null });
  logger.info('document scan worker started');
  (async function loop() {
    while (running) {
      try {
        const item = await conn.brpop(QUEUE, 5);
        if (!item) continue;
        const job = JSON.parse(item[1]) as { documentId: string; attempts: number };
        try { await processScan(job.documentId); }
        catch (e) {
          job.attempts += 1;
          if (job.attempts < 3) await conn.lpush(QUEUE, JSON.stringify(job));
          else await db.insert(failedJobs).values({ queue: QUEUE, payload: job, error: (e as Error).message, attempts: job.attempts });
        }
      } catch (e) { logger.warn({ err: (e as Error).message }, 'worker loop error'); await new Promise((r) => setTimeout(r, 2000)); }
    }
  })();
}
export function stopDocumentWorker() { running = false; }
