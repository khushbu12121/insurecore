# Testing (Assessments 05, 06, 12)

All numbers below come from real runs captured in [`test-results/`](test-results).

| Suite | Tool | Where | Result |
|---|---|---|---|
| Rating engine unit + API | pytest, FastAPI TestClient (HTTPX) | `services/engine/tests` | 47 passed · 97 % line coverage |
| Engine benchmark | `benchmark.py` | `services/engine` | ~120k premium calcs/s (~8 µs each), 5 000-claim analytics in ~35 ms |
| Business API (integration) | Vitest + Supertest against **real PostgreSQL + real FastAPI engine** | `apps/api/tests` | 70 passed |
| Web components | Vitest + React Testing Library | `apps/web/tests` | 11 passed |
| End-to-end | Playwright (Chrome) against the running stack | `apps/web/e2e` | 6 passed |
| API contract smoke | Newman (Postman collection) | `docs/postman` | 47 requests · 27 assertions · 0 failed |

## How to run
```bash
cd services/engine && pytest --cov=app && python benchmark.py
cd apps/api && npm test          # needs Postgres (DB insurecore_test) + python3 with engine deps; starts the engine itself
cd apps/web && npm test
# E2E: start the stack (docker compose up) then
cd apps/web && npx playwright test         # CHROME_PATH=/usr/bin/google-chrome to use a system Chrome
newman run docs/postman/InsureCore.postman_collection.json --folder "0. Auth" ... (see README)
```
The API suite's global setup spawns the engine on port 8101 and **reseeds** `insurecore_test`; tests run serially
because they share one database. Each file uses random claim amounts so duplicate-claim keys never collide.

## Requirement → test mapping

| Requirement | Tests |
|---|---|
| Authentication | `auth.test.ts` (login, wrong password, validation, tampered token, refresh rotation + reuse, logout-all revocation, deactivated user); e2e `rejects bad credentials`, `protected routes redirect` |
| Role-based & record-level permissions | `rbac.test.ts` (6 role/route denials, underwriter-only decisions, own-policies scoping, cross-customer 403, agent client scoping, national-ID masking); e2e role navigation + cross-customer claim |
| Quote creation & premium | `quotes-policies.test.ts` (exact Decimal premium 16254.50 via engine, out-of-range SI, invalid coverage, validation, idempotent replay + key reuse); `test_premium.py` (exact breakdown, rule versions, unknown version, SI boundaries, NCD/loading, floor, no float artefacts, >2dp rejected) |
| Policy issue / expiry / renewal / endorsement | `quotes-policies.test.ts` (full journey, double issue 409, double decision 409, KYC failure, endorsement pro-rata + stale version 409, renewal once + re-rating, too-early renewal, auto-EXPIRED); `test_claims.py` expired-policy cases |
| Coverage boundaries | `test_claims.py` (period start/end ±1 day, waiting period day 29/30, aggregate limit, coverage cap, remaining aggregate, deductible ≥ loss); `claims.test.ts` (uncovered category, amount > remaining SI) |
| Claim submission & duplicate claims | `claims.test.ts` (eligible claim, duplicate 409, **3 concurrent duplicates → exactly 1 created**, before-effective, future date, expired policy, other customer's policy) |
| Claim approval/rejection & concurrency | `claims.test.ts` (missing evidence, role checks, engine payable with deductible + history, **4 concurrent approvals → exactly 1 decision**, rejection reason, appeal + segregation of duties, invalid transitions) |
| Duplicate settlement prevention / payout idempotency | `settlement.test.ts` (key required, role, replay returns same payment, new key → 409, **5 concurrent settlements → 1 payout row**, signed webhook + duplicate delivery, forged/stale signature, declined payout → FAILED → controlled retry still 1 row) |
| Unauthorized document access | `documents.test.ts` (owner + officer download with audit, **4 unauthorised roles denied and audited**, storage key hidden, EICAR quarantine + idempotent scan); `claims.test.ts` upload type/spoof/size validation |
| Invalid input | validation tests in every API file; `test_api.py` field-level 422s; RTL login validation |
| Failure scenarios | `failures.test.ts` (**engine down → 503 without stack trace**, malformed JSON, 404 with request ID, bad UUID, **audit log UPDATE/DELETE blocked by DB**, CHECK constraint bypass attempt, health/ready/metrics, OpenAPI served); settlement decline path; e2e webhook-driven settlement |
| Analytics (decision support) | `test_analytics.py` (rates, processing time, pending age, anomaly indicators, empty dataset, deterministic synthetic data); `admin-dashboard.test.ts` analytics via API |

## Defects found and fixed during testing (regression-tested)
1. **Stale product cache after reseed** — E2E quote estimate returned 404 because Redis still held product IDs from before `--reset`. Fix: seed `--reset` now invalidates `products:*`, `dash:*`, `analytics:*`. Covered by the E2E quote journey.
2. **Aggregate sum-insured limit** surfaced when test claims accumulated on one policy — confirmed correct business behaviour; test data adjusted to realistic amounts.
3. **Non-deterministic test helper** — `policyOf()` could pick a newly issued policy instead of the seeded one, making the renewal/claims-history test order-dependent. Fixed with explicit ordering; suite re-run twice green.
4. **Dependency vulnerabilities** (zod < 4.6.6, postcss) found by `npm audit` — upgraded to zod 4 / patched postcss, all suites re-run green.
