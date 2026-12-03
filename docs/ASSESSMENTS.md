# Assessment coverage (Project 12 — 15 mandatory assessments)

Legend: ✅ implemented & tested · 🟡 implemented with a documented limitation · ⚪ documentation/config only (by instruction, no remote/deploy actions)

| # | Assessment | Status | Where / evidence |
|---|---|---|---|
| 01 | Insurance frontend (portal, agent quotes, underwriter dashboard, claims review, uploads, admin reporting) | ✅ | `apps/web` — 8 sections, role-aware nav, loading/empty/error states, responsive; RTL 11 tests, Playwright 6 tests |
| 02 | Backend APIs (quotes, issue, renewal, endorsement, claims, evidence, assessment, appeal, settlement) | ✅ | `apps/api/src/modules/*`; 70 Vitest+Supertest tests; OpenAPI + Postman |
| 03 | Database (products, coverage, policies, premiums, insured parties, claims, documents, decisions, payments, immutable audit) | ✅ | `src/db/schema.ts`, `migrations/` (unique keys, CHECKs, indexes, audit trigger); ER diagram |
| 04 | Access security (RBAC, record-level, document permissions, sensitive fields, traceable approvals) | ✅ | `middleware/auth.ts`, `modules/access.ts`, AES-GCM national ID, audited decisions; `docs/SECURITY.md`; rbac/documents tests |
| 05 | Python premium & eligibility engine (Decimal, rule versions, sample I/O, benchmark) | ✅ | `services/engine` — 47 pytest, 97 % coverage, `samples/`, `benchmark.py` |
| 06 | FastAPI claims analytics (volumes, processing time, anomalies, risk; decision support only) | ✅ | `/v1/analytics/*`, Analytics page with live + synthetic dataset, explicit disclaimer; nothing auto-decides |
| 07 | Claims workflow engine (submission, completeness, assignment, approve/reject, appeal, settlement, idempotent transitions) | ✅ | state machine + CAS transitions; concurrency tests |
| 08 | Integrations (payment sandbox, object storage, KYC mock, email/SMS sandbox; signatures & retries) | 🟡 | All functional **sandbox/mock** adapters (no real providers — by design); HMAC webhooks, idempotency, timeouts/retries; `docs/INTEGRATIONS.md` |
| 09 | Docker stack (API, analytics, document worker, PostgreSQL, Redis, frontend; health checks; secure config) | 🟡 | Dockerfiles ×3, compose with health checks/volumes/worker/seed, prod override; compose validated and runtime commands verified natively — images not built here because Docker Hub was unreachable (CI builds + scans them) |
| 10 | Git change governance | ⚪ | CODEOWNERS, PR/issue templates, `docs/GOVERNANCE.md`, CHANGELOG, release checklist (no remote settings changed, no commits made — per instructions) |
| 11 | CI/CD (calculation tests, API tests, scans, image builds, staging, approval-controlled release) | ⚪/✅ | `.github/workflows/ci.yml`, `release.yml` (environment approval gate); every CI command was executed locally with passing results; workflows themselves not run on GitHub |
| 12 | Claims & policy testing (expiry, coverage boundaries, duplicate claims, concurrent approvals, payout idempotency, document authorization) | ✅ | `docs/TESTING.md` mapping; all listed scenarios have tests including real concurrency tests |
| 13 | API documentation (quote, policy, endorsement, claim, assessment, appeal, settlement, webhook contracts) | ✅ | `apps/api/openapi.yaml` (Swagger UI at `/api/docs`), engine `/docs`, Postman collection verified with Newman |
| 14 | Deployment (HTTPS, secure storage, restricted DB, encrypted backups, audit monitoring, restore drills) | 🟡 | Deployment-ready config (Caddy HTTPS, internal-only DB, prod compose), **working encrypted backup + restore drill (executed)**; no live deployment/URL by instruction |
| 15 | Incident simulation (duplicate settlement, incorrect premium, missing evidence, unauthorized access, failed workflow) | ✅ | `docs/INCIDENTS.md` runbooks with SQL, guards and regression tests; real defect found & fixed during testing (stale cache after reseed) |

## Known limitations
- **Mocked integrations**: payment, KYC, email/SMS and malware scanning are sandbox simulations; object storage is a local private volume behind an S3-style interface.
- **No deployment / no Git history**: per instructions nothing was committed, pushed or deployed; branch protection and environments are documented, not configured.
- **Docker images** were not built inside this sandbox (registry blocked); compose and runtime commands were verified separately.
- ORM is **Drizzle** rather than Prisma (Prisma engine download blocked) — justified in ARCHITECTURE.md.
- Tokens are stored in `localStorage` (simple SPA model); an httpOnly-cookie BFF would be stronger against XSS.
- The payment sandbox keeps provider-side idempotency in memory, so it resets when the API restarts (real providers persist it; our DB constraints still prevent double payouts).
- Login rate limiting fails open when Redis is down (availability over strictness — documented trade-off).
- Analytics anomaly thresholds are illustrative heuristics on synthetic data, not a fraud model.
- Single currency (INR), no multi-tenant support, no real document OCR.
