# External integrations (Assessment 08) — all sandbox / mock

> **No real third-party service is connected.** Each adapter is a functional sandbox implemented in
> `apps/api/src/integrations/` behind an interface, so a real provider can be swapped in without touching business code.

| Integration | Adapter | Behaviour | Safety mechanisms |
|---|---|---|---|
| **Payment gateway** | `paymentSandbox.ts` (`sandbox-pay`) | `charge()` for premiums succeeds synchronously; `createPayout()` returns `PROCESSING` and ~1.5 s later POSTs a **signed** `payment.succeeded` webhook to `/api/v1/webhooks/payments`. A payout of exactly `4040.40` is declined. | Provider-side idempotency (same key → same result, never a 2nd payout); deterministic keys `premium:<policyId>`, `payout:<claimId>`; HMAC-SHA256 webhook signature with timestamp tolerance; event de-duplication table; FAILED payouts recoverable via controlled retry. |
| **Object storage** | `storage.ts` (`LocalObjectStorage`) | S3-style `putObject/getObject/deleteObject` on a private Docker volume. | Random keys, traversal guard, `0600` files, never served statically, SHA-256 integrity on read, encrypted backups. Replace with an S3/MinIO client implementing the same interface. |
| **Identity verification (KYC)** | `identity.ts` | Deterministic mock: national IDs ending `0000` → `FAILED`, otherwise `VERIFIED`, with a `KYC-MOCK-…` reference. | Policy issue and renewal are blocked unless KYC is `VERIFIED`; re-verification endpoint audited. |
| **Email / SMS** | `notifications.ts` | Messages are **recorded** in the `notifications` table (visible in Admin → System monitor) — nothing is delivered. | Notification failures never break the business transaction (sent after commit, errors swallowed and logged). |
| **Rating engine** (internal) | `engineClient.ts` | HTTP client to FastAPI. | `x-api-key`, 3 s timeout (`AbortController`), 2 retries with exponential backoff on network/5xx only (pure calculations → retry-safe), 4xx mapped to 422, outage → 503 `ENGINE_UNAVAILABLE`. |

Retry policy: only idempotent operations are retried automatically (engine calculations, provider calls carrying an
idempotency key). Non-idempotent work (state transitions) is never blindly retried — it is protected by CAS + unique constraints instead.
