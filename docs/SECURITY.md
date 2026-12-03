# Security & Data Integrity (Assessment 04)

## Authentication
- Passwords hashed with **bcrypt** (`bcryptjs`, cost 10 for seed / 12 for admin-created users); password policy ≥10 chars, uppercase + digit.
- Login is rate-limited per IP (Redis fixed window, `LOGIN_RATE_LIMIT_PER_MIN`, default 10) and always runs a bcrypt compare to reduce user-enumeration timing differences. Failures return a generic message and are audited (`AUTH_LOGIN_FAILED`).
- Access token: JWT HS256, 15 min, `iss`/`aud` checked. Refresh token: 48 random bytes, stored only as SHA-256 hash, **rotated on every use** (re-use of a spent token → 401).
- Revocation: `logout` revokes the refresh token; `logout-all`, role change and deactivation bump `users.token_version`, which every request re-checks — existing access tokens die immediately.
- In `NODE_ENV=production` the API **refuses to start** with default/dev secrets.

## Authorization (enforced server-side)
1. **Role check** — `authorize(...roles)` middleware on every mutating route.
2. **Record-level scoping** — `modules/access.ts`: policyholders → records whose insured party is linked to their user; agents → their clients (`insured_parties.agent_id` / `policies.agent_id`); staff → all. Applied to list queries (SQL `WHERE`) *and* single-record loads (403 on mismatch).
3. **Segregation of duties** — underwriters have no access to claim files; finance cannot download evidence; the officer who rejected a claim cannot resolve the appeal; only the assigned officer can decide a claim; admins cannot change their own role or deactivate themselves.

| Capability | PH | Agent | UW | Claims | Finance | Admin |
|---|---|---|---|---|---|---|
| Quote create | own | clients | – | – | – | – |
| Quote approve/reject | – | – | ✔ | – | – | – |
| Issue / renew policy | own | clients | – | – | – | ✔ |
| Endorse | – | clients | ✔ | – | – | ✔ |
| Submit claim / appeal | own | clients | – | – | – | – |
| Review / decide claim, resolve appeal | – | – | – | ✔ | – | – |
| Download evidence | own | clients | – | ✔ | – | ✔ |
| Record settlement / retry payout | – | – | – | – | ✔ | – |
| Users, products, audit, system | – | – | – | – | – | ✔ |

## Sensitive data
- National ID: **AES-256-GCM** field encryption (`FIELD_ENCRYPTION_KEY`), only `last4` stored in clear, API returns `XXXX-XXXX-1234`.
- Finance officers see masked email/phone for insured parties.
- Assessment notes are hidden from policyholders/agents; storage keys and dedupe keys are never returned.
- Logs redact `authorization`, passwords, national IDs and webhook signatures (pino `redact`). Errors never include stack traces or SQL.

## Documents
Allow-list (PDF/PNG/JPEG) **+ extension check + magic-byte sniffing**, 5 MB limit, 10 per claim, sanitised file names,
random storage keys, path-traversal guard, private storage (no static serving). Every download is authorised against
the claim, **integrity-verified (SHA-256)**, served with `Content-Disposition: attachment`, `nosniff`, `no-store`
and audited; denied attempts are audited as `DOCUMENT_ACCESS_DENIED`. A worker runs a (simulated) malware scan —
files containing the EICAR signature are quarantined and never served.

## Integrity & traceability
- Immutable `audit_logs` (DB trigger blocks UPDATE/DELETE) with actor, role, IP, request ID and metadata — written in the **same transaction** as the change it describes. Approval actions (quote decisions, claim decisions, appeal resolutions, settlements) are all audited with reasons.
- Transactions for every multi-row change; `SELECT … FOR UPDATE` where money moves; compare-and-set state transitions; optimistic locking for endorsements.
- Duplicate protection: `Idempotency-Key` middleware (replay / 422 on key reuse with different body), DB unique keys for claims, payouts, policies, renewals, appeals and webhook events.
- Webhooks: HMAC-SHA256 over `timestamp.rawBody`, constant-time compare, 5-minute replay window, event-ID de-duplication.
- HTTP hardening: helmet headers, CORS allow-list, JSON body limit 256 KB, `x-powered-by` disabled; Next.js sends `X-Frame-Options: DENY`, `nosniff`, referrer policy; Caddy adds HSTS in production.
