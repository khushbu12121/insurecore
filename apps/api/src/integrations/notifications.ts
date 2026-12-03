import { db } from '../db/client';
import { notifications } from '../db/schema';
import { logger } from '../lib/logger';
import { randomCode } from '../lib/crypto';

/**
 * EMAIL/SMS NOTIFICATION — SANDBOX ADAPTER. Messages are NOT delivered; they are recorded in the
 * `notifications` table (visible in Admin → System) and logged. Failures never break the business flow.
 */
export async function notify(input: { userId?: string | null; channel: 'EMAIL' | 'SMS'; recipient: string; subject: string; body: string }) {
  try {
    await db.insert(notifications).values({ ...input, userId: input.userId ?? null, status: 'SENT', providerRef: `SBX-${input.channel}-${randomCode(10)}` });
    logger.info({ channel: input.channel, subject: input.subject }, 'sandbox notification recorded');
  } catch (e) {
    logger.warn({ err: (e as Error).message }, 'notification sandbox failed (non-fatal)');
  }
}
