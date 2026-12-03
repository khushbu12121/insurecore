# InsureCore — Digital Insurance Policy, Underwriting & Claims Platform

Project 12 assessment build. Customers request quotes, manage policies, submit claims with evidence and track
decisions; staff underwrite quotes, assess claims, resolve appeals and record settlements. **All data is synthetic
and every third-party integration is a clearly labelled sandbox/mock** (see [Integrations](docs/INTEGRATIONS.md)).

| Layer | Technology |
|---|---|
| Frontend | Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS, TanStack Query, React Hook Form + Zod, Recharts |
| Business API | Node.js 22, Express 4, REST (`/api/v1`), JWT + rotating refresh tokens, RBAC + record-level authorization, Zod |
| Database | PostgreSQL 16 (system of record), Drizzle ORM + versioned SQL migrations |
| Rating / analytics service | Python 3, FastAPI, Pydantic v2, `Decimal` money, versioned rules, pytest |
| Infra | Redis (cache, login rate-limit, document-scan queue), Docker, Docker Compose, GitHub Actions |
| Tests | Vitest + Supertest, React Testing Library, pytest + HTTPX TestClient, Playwright, Newman (Postman) |

> **ORM choice:** the brief suggested Prisma. Prisma's engine binaries could not be downloaded in the build
> environment, so Drizzle ORM (pure TypeScript, no native engine) was chosen — it gives typed queries, SQL-first
> migrations committed to git, `SELECT … FOR UPDATE` and transactions. Rationale in [ARCHITECTURE.md](docs/ARCHITECTURE.md#5-key-design-decisions).

---

## 1. Quick start (Docker)

```bash
./scripts/init-env.sh          # creates .env with random secrets (never committed)
docker compose up --build      # postgres, redis, engine, api, worker, seed (one-shot), web
```

| Service | URL |
|---|---|
| Web app | http://localhost:3000 |
| Business API / Swagger UI | http://localhost:4000/api/docs  (OpenAPI JSON: `/api/openapi.json`) |
| Engine (FastAPI docs) | http://localhost:8000/docs |
| PostgreSQL / Redis (host, localhost-bound) | `localhost:5433` / `localhost:6380` |

Host ports deliberately avoid a locally installed Postgres (5432) / Redis (6379); all are overridable in `.env`.
Migrations run automatically when the API starts; the `seed` container loads demo data only if the DB is empty.

### Demo accounts — password `Demo@12345`

| Role | Email | What to try |
|---|---|---|
| Policyholder | `policyholder@insurecore.test` | Get a quote, issue an approved quote, file a claim, upload evidence, appeal a rejection |
| Policyholder 2 | `policyholder2@insurecore.test` | Proves record-level isolation (cannot see Rohan's data) |
| Insurance Agent | `agent@insurecore.test` | Add client (mock KYC), quote for clients, endorse/renew policies |
| Underwriter | `underwriter@insurecore.test` | Underwriting queue with engine referral flags, approve/decline |
| Claims Officer | `claims@insurecore.test` / `claims2@insurecore.test` | Start review, notes, approve/reject, resolve appeals (segregation of duties) |
| Finance Officer | `finance@insurecore.test` | Record settlements (idempotent), payment ledger, retry failed payouts |
| Administrator | `admin@insurecore.test` | Users/roles, products, immutable audit log, system monitor |

Sandbox "magic values": a payout of exactly **₹4,040.40** is declined by the payment sandbox; a national ID ending
in **0000** fails mock KYC (the seeded client *Test Failkyc*).

## 2. Local development (without Docker)

Prerequisites: Node 22, Python 3.11+, PostgreSQL 16, Redis 7 (optional — the API degrades gracefully without it).

```bash
# database
createuser -s insurecore; createdb -O insurecore insurecore; createdb -O insurecore insurecore_test
# engine
cd services/engine && pip install -r requirements-dev.txt && uvicorn app.main:app --port 8000
# api  (defaults point at localhost; see apps/api/src/config/env.ts)
cd apps/api && npm ci && npm run db:migrate && npm run db:seed && npm run dev
# web
cd apps/web && npm ci && npm run dev            # NEXT_PUBLIC_API_URL defaults to http://localhost:4000
```

Useful scripts: `npm run db:generate` (new migration from `schema.ts`), `npm run db:seed -- --reset` (dev reseed),
`npm run worker` (standalone document worker), `python benchmark.py` (engine benchmark).

## 3. Tests — all executed, results in [`docs/test-results/`](docs/test-results)

| Suite | Command | Result |
|---|---|---|
| Engine unit + API (pytest, HTTPX TestClient) | `cd services/engine && pytest --cov=app` | **47 passed**, 97 % coverage |
| Business API (Vitest + Supertest, real Postgres + real engine) | `cd apps/api && npm test` | **70 passed** (8 files) |
| Web components (Vitest + RTL) | `cd apps/web && npm test` | **11 passed** |
| End-to-end (Playwright, running stack) | `cd apps/web && npx playwright test` | **6 passed** |
| Postman collection (Newman) | `newman run docs/postman/InsureCore.postman_collection.json` | **47 requests, 27 assertions, 0 failed** |
| Lint / typecheck | `ruff check .`, `npm run lint` (tsc) | clean |
| Dependency audit | `npm audit --omit=dev`, `pip-audit` | 0 vulnerabilities |
| Backup → restore drill | `scripts/backup.sh` + `scripts/restore-drill.sh` | passed |

Details, coverage map and how to re-run: [docs/TESTING.md](docs/TESTING.md).

## 4. Documentation

| Document | Contents |
|---|---|
| [ARCHITECTURE.md](docs/ARCHITECTURE.md) | Architecture, service/data ownership, **ER diagram**, **service & data-flow diagrams**, claim state machine, design decisions |
| [SECURITY.md](docs/SECURITY.md) | AuthN/AuthZ, permission matrix, sensitive data, document security, audit trail |
| [INTEGRATIONS.md](docs/INTEGRATIONS.md) | Payment, storage, KYC and notification adapters — what is mocked and how |
| [TESTING.md](docs/TESTING.md) | Test strategy, requirement → test mapping, actual results |
| [GOVERNANCE.md](docs/GOVERNANCE.md) | Branch protection, reviews/CODEOWNERS, rule-change & migration governance, release tags |
| [RELEASE_CHECKLIST.md](docs/RELEASE_CHECKLIST.md) | Pre-release / approval / post-release checklist |
| [DEPLOYMENT.md](docs/DEPLOYMENT.md) | Deployment readiness, HTTPS proxy, restricted DB, encrypted backups, restore drill, monitoring |
| [INCIDENTS.md](docs/INCIDENTS.md) | Incident runbooks (duplicate settlement, wrong premium, missing evidence, unauthorized access, stuck workflow) |
| [ASSESSMENTS.md](docs/ASSESSMENTS.md) | Coverage of all 15 assessments, partial items and known limitations |
| API | [`apps/api/openapi.yaml`](apps/api/openapi.yaml), [Postman collection](docs/postman), engine [`/docs`](services/engine/README.md) |

## 5. Repository layout

```
apps/api            Express business API (modules: auth, products, insured, quotes, policies, claims,
                    documents, finance, dashboard, admin), Drizzle schema + migrations, seed, worker
apps/web            Next.js app — 8 sections: Dashboard, Products & Quotes, Policies, Claims & Appeals,
                    Underwriting & Assessment, Settlements & Finance, Analytics, Administration
services/engine     FastAPI premium/eligibility/claims-calculation + claims analytics (Decimal, versioned rules)
infra               Production compose override + Caddy (HTTPS) config
scripts             init-env, encrypted backup, restore drill
.github             CI, release (approval-gated) workflows, CODEOWNERS, PR/issue templates
docs                Architecture, security, governance, deployment, incidents, test results, Postman
```

## 6. Scope notes

This is a local build: nothing was deployed, committed or pushed. Deployment (Assessment 14) is delivered as
deployment-ready configuration, runbooks and a working backup/restore drill — see
[ASSESSMENTS.md](docs/ASSESSMENTS.md) for the honest status of every assessment.
