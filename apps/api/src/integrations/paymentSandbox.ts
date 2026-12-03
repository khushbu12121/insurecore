import { env } from '../config/env';
import { hmacSha256, randomCode, safeEqual } from '../lib/crypto';
import { logger } from '../lib/logger';

/**
 * PAYMENT GATEWAY — SANDBOX ADAPTER (no real money moves; no real gateway is connected).
 * Behaves like a hosted provider: idempotent by Idempotency-Key, returns PROCESSING for payouts and later
 * delivers an HMAC-signed webhook (`payment.succeeded` / `payment.failed`).
 * Sandbox magic value: a payout of exactly 4040.40 is declined (to exercise failure paths).
 */
const byKey = new Map<string, { providerRef: string; status: 'PROCESSING' | 'SUCCEEDED' }>();

export function signWebhook(payload: string, timestamp = Math.floor(Date.now() / 1000)) {
  return `t=${timestamp},v1=${hmacSha256(env.PAYMENT_WEBHOOK_SECRET, `${timestamp}.${payload}`)}`;
}

/** Verifies `t=…,v1=…` signature and rejects stale timestamps (replay protection, 5 min tolerance). */
export function verifyWebhookSignature(rawBody: string, header: string | undefined, toleranceSec = 300) {
  if (!header) return false;
  const parts = Object.fromEntries(header.split(',').map((p) => p.split('=') as [string, string]));
  const t = Number(parts.t);
  if (!t || !parts.v1 || Math.abs(Date.now() / 1000 - t) > toleranceSec) return false;
  return safeEqual(hmacSha256(env.PAYMENT_WEBHOOK_SECRET, `${t}.${rawBody}`), parts.v1);
}

export class PaymentDeclinedError extends Error {}

export const paymentSandbox = {
  name: 'sandbox-pay',
  /** Premium collection — completes synchronously in the sandbox. */
  async charge(input: { amount: string; idempotencyKey: string; reference: string }) {
    const existing = byKey.get(input.idempotencyKey);
    if (existing) return existing;
    const r = { providerRef: `SBX-CHG-${randomCode(12)}`, status: 'SUCCEEDED' as const };
    byKey.set(input.idempotencyKey, r);
    return r;
  },
  /** Claim payout — async; final status arrives through the signed webhook. */
  async createPayout(input: { amount: string; idempotencyKey: string; reference: string; paymentId: string }) {
    const existing = byKey.get(input.idempotencyKey);
    if (existing) return existing; // provider-side idempotency: a retried request never creates a 2nd payout
    if (input.amount === '4040.40') throw new PaymentDeclinedError('Payout declined by sandbox (magic amount 4040.40)');
    const r = { providerRef: `SBX-PO-${randomCode(12)}`, status: 'PROCESSING' as const };
    byKey.set(input.idempotencyKey, r);
    if (env.PAYMENT_SANDBOX_AUTO_WEBHOOK === 'true') {
      setTimeout(() => {
        const payload = JSON.stringify({
          id: `evt_${randomCode(16)}`, type: 'payment.succeeded',
          data: { paymentId: input.paymentId, providerRef: r.providerRef, amount: input.amount, reference: input.reference },
        });
        fetch(`${env.API_INTERNAL_URL}/api/v1/webhooks/payments`, {
          method: 'POST', body: payload, headers: { 'content-type': 'application/json', 'x-sandbox-signature': signWebhook(payload) },
        }).catch((e) => logger.warn({ err: (e as Error).message }, 'sandbox webhook delivery failed'));
      }, 1500);
    }
    return r;
  },
};
