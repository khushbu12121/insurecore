# InsureCore — Digital Insurance Policy, Underwriting & Claims Platform

**InsureCore** is a full-stack digital insurance platform developed as a Project 12 technical assessment. It brings together policyholders, agents, underwriters, claims officers, finance officers, and administrators in one centralized system.

Customers can request insurance quotes, manage policies, submit claims with supporting evidence, and track claim decisions. Staff can review applications, assess risks, process claims, resolve appeals, and record settlements.

> **Data and integrations:** All application data is synthetic. Third-party integrations are implemented as clearly labelled sandbox/mock adapters. See [Integrations](docs/INTEGRATIONS.md).

## Technology Stack

| Layer | Technology |
|---|---|
| Frontend | Next.js 15 App Router, React 19, TypeScript, Tailwind CSS, TanStack Query, React Hook Form, Zod, Recharts |
| Business API | Node.js 22, Express 4, REST API, JWT, rotating refresh tokens, RBAC, Zod |
| Database | PostgreSQL 16, Drizzle ORM, versioned SQL migrations |
| Rating & Analytics Engine | Python, FastAPI, Pydantic v2, Decimal-based calculations, pytest |
| Infrastructure | Redis, Docker, Docker Compose |
| Testing | Vitest, Supertest, React Testing Library, pytest, HTTPX, Playwright, Newman |
| CI/CD | GitHub Actions, automated tests, dependency/security scans, Docker image builds |

### Why Drizzle ORM?

The original assessment brief suggested Prisma. Prisma engine binaries could not be downloaded in the build environment, so Drizzle ORM was selected as an alternative.

Drizzle provides typed queries, SQL-first version-controlled migrations, transaction support, and `SELECT ... FOR UPDATE` without requiring a separate native query engine.

See [Architecture — Key Design Decisions](docs/ARCHITECTURE.md#5-key-design-decisions).

---

## 1. Features

- **Authentication and authorization:** JWT authentication, rotating refresh tokens, role-based permissions, and record-level access control.
- **Customer and policy management:** Customer records, insurance products, quotes, policy issuance, endorsements, and renewals.
- **Underwriting:** Risk assessment, automated eligibility checks, referral flags, and approval/decline workflows.
- **Claims management:** Claim submission, evidence uploads, assessment notes, approval/rejection, and appeals.
- **Finance and settlements:** Settlement recording, payment ledger, idempotent operations, and failed-payout retries.
- **Analytics:** Premium calculations, claims analytics, risk indicators, and operational dashboards.
- **Administration:** User and role management, product configuration, audit logs, and system monitoring.
- **Document processing:** Document handling and a Redis-backed worker queue.

## 2. Quick Start — Docker

### Prerequisites

- Docker Desktop with Docker Compose
- Git

Clone the repository and open its directory:

```bash
git clone https://github.com/khushbu12121/insurecore.git
cd insurecore
```

Initialize the local environment and start the application:

```bash
sh ./scripts/init-env.sh
docker compose up --build
```

The initialization script creates a local `.env` file containing generated secrets. **Never commit `.env` or share its secrets.**

Docker Compose starts PostgreSQL, Redis, the FastAPI engine, the Express API, the worker, the seed service, and the Next.js web application.

### Application URLs

| Service | Local URL |
|---|---|
| Web application | http://localhost:3000 |
| Business API | http://localhost:4000 |
| Swagger UI | http://localhost:4000/api/docs |
| OpenAPI JSON | http://localhost:4000/api/openapi.json |
| FastAPI documentation | http://localhost:8000/docs |
| PostgreSQL | localhost:5433 |
| Redis | localhost:6380 |

Host ports are configurable through `.env` and are selected to avoid common local PostgreSQL and Redis port conflicts.

Database migrations run automatically when the API starts. The one-time seed service loads demo data when the database is empty.

## 3. Demo Accounts

**Demo password:** `Demo@12345`

| Role | Email | Suggested workflow |
|---|---|---|
| Policyholder | `policyholder@insurecore.test` | Request a quote, issue a policy, submit a claim, upload evidence, and appeal a rejection |
| Policyholder 2 | `policyholder2@insurecore.test` | Verify record-level data isolation |
| Insurance Agent | `agent@insurecore.test` | Add clients, perform mock KYC, create quotes, and manage renewals |
| Underwriter | `underwriter@insurecore.test` | Review underwriting queue and approve or decline applications |
| Claims Officer | `claims@insurecore.test` | Review claims, add notes, approve/reject claims, and resolve appeals |
| Claims Officer 2 | `claims2@insurecore.test` | Explore claims workflow and segregation of duties |
| Finance Officer | `finance@insurecore.test` | Record settlements and review payment ledger |
| Administrator | `admin@insurecore.test` | Manage users, roles, products, audit logs, and system monitoring |

### Sandbox test scenarios

- A payment sandbox transaction of exactly **₹4,040.40** is declined.
- A national ID ending in `0000` fails mock KYC. The seeded test client is named `Test Failkyc`.

These are intentional test scenarios, not real payment or identity-verification integrations.

---

## 4. Local Development Without Docker

### Prerequisites

- Node.js 22
- Python 3.11+
- PostgreSQL 16
- Redis 7 (optional; the API can continue without Redis)

### Database

```bash
createuser -s insurecore
createdb -O insurecore insurecore
createdb -O insurecore insurecore_test
```

### Python Engine

```bash
cd services/engine
pip install -r requirements-dev.txt
uvicorn app.main:app --port 8000
```

### Business API

```bash
cd apps/api
npm ci
npm run db:migrate
npm run db:seed
npm run dev
```

### Web Application

```bash
cd apps/web
npm ci
npm run dev
```

The web application uses `http://localhost:4000` as its default API URL. Check the relevant environment configuration before starting services.

### Useful Commands

| Command | Purpose |
|---|---|
| `npm run db:generate` | Generate a migration from the Drizzle schema |
| `npm run db:seed -- --reset` | Reset and reseed development data |
| `npm run worker` | Start the standalone document worker |
| `python benchmark.py` | Run the engine benchmark |

---

## 5. Testing and Quality

The following results are from the documented test execution. They are recorded results, not a claim that every suite was rerun during the latest CI run.

| Test Suite | Command | Recorded Result |
|---|---|---|
| Python engine unit and API tests | `cd services/engine && pytest --cov=app` | **47 passed**, 97% coverage |
| Business API | `cd apps/api && npm test` | **70 passed**, 8 test files |
| Web components | `cd apps/web && npm test` | **11 passed** |
| End-to-end | `cd apps/web && npx playwright test` | **6 passed** |
| Postman / Newman | `newman run docs/postman/InsureCore.postman_collection.json` | **47 requests, 27 assertions, 0 failed** |
| Lint and type checks | `ruff check .`, `npm run lint` | Recorded clean |
| Dependency audit | `npm audit --omit=dev`, `pip-audit` | Recorded 0 vulnerabilities |
| Backup and restore drill | `scripts/backup.sh` and `scripts/restore-drill.sh` | Recorded successful |

### Continuous Integration

GitHub Actions runs automated checks on repository pushes and pull requests.

The successful CI run includes:

- Engine calculation tests
- API tests
- Web type checks, RTL tests, and production build
- Playwright end-to-end tests against the Docker Compose stack
- Security and dependency scans
- Docker image builds and scans for the API, Web, and Engine services

See the [GitHub Actions workflow](.github/workflows/ci.yml) and the repository's Actions history for run-specific results.

For detailed test coverage, execution evidence, and instructions, see [Testing Documentation](docs/TESTING.md).

---

## 6. Documentation

| Document | Description |
|---|---|
| [Architecture](docs/ARCHITECTURE.md) | System architecture, service ownership, ER diagram, service/data-flow diagrams, claim state machine, and design decisions |
| [Security](docs/SECURITY.md) | Authentication, authorization, permissions, sensitive data, document security, and audit trail |
| [Integrations](docs/INTEGRATIONS.md) | Payment, storage, KYC, and notification adapters, including mock/sandbox behaviour |
| [Testing](docs/TESTING.md) | Test strategy, requirement-to-test mapping, execution results, and rerun instructions |
| [Governance](docs/GOVERNANCE.md) | Branch governance, reviews, CODEOWNERS, rule changes, migrations, and release tags |
| [Release Checklist](docs/RELEASE_CHECKLIST.md) | Pre-release, approval, and post-release checklist |
| [Deployment](docs/DEPLOYMENT.md) | Deployment readiness, HTTPS proxy, database restrictions, encrypted backups, restore drill, and monitoring |
| [Incidents](docs/INCIDENTS.md) | Runbooks for duplicate settlements, incorrect premiums, missing evidence, unauthorized access, and stuck workflows |
| [Assessments](docs/ASSESSMENTS.md) | Coverage of all 15 assessment areas, partial items, and known limitations |
| [OpenAPI](apps/api/openapi.yaml) | Business API specification |
| [Postman Collection](docs/postman) | API collection and local environment |

---

## 7. Repository Structure

```text
insurecore/
├── apps/
│   ├── api/                 # Express business API
│   │   ├── src/             # API modules and business logic
│   │   ├── migrations/      # Versioned SQL migrations
│   │   ├── tests/           # API tests
│   │   └── openapi.yaml     # OpenAPI specification
│   └── web/                 # Next.js frontend
├── services/
│   └── engine/              # FastAPI rating and analytics engine
├── infra/                   # Production Compose override and Caddy config
├── scripts/                 # Environment, backup, and restore scripts
├── docs/                    # Architecture, security, testing, and assessment docs
├── .github/
│   └── workflows/           # CI and release workflows
├── docker-compose.yml
└── README.md
```

### Main Application Areas

1. Dashboard
2. Products and Quotes
3. Policies
4. Claims and Appeals
5. Underwriting and Assessment
6. Settlements and Finance
7. Analytics
8. Administration

---

## 8. Security and Operational Considerations

- Role-based and record-level authorization
- JWT access authentication and rotating refresh tokens
- Password hashing and input validation
- Audit logging for sensitive operations
- Document handling and scan queue
- Database migrations and transactional operations
- Encrypted backup and restore-drill scripts
- CI security and dependency scanning
- Sandbox adapters for external integrations

See [SECURITY.md](docs/SECURITY.md) and [INCIDENTS.md](docs/INCIDENTS.md) for implementation details and operational procedures.

---

## 9. Project Status and Scope

InsureCore has been built as a local, assessment-focused application with automated tests, documentation, Docker-based infrastructure, and GitHub Actions CI.

The source code is committed and pushed to the public GitHub repository. **The application has not been deployed to a live hosting environment.**

Deployment-related configuration, readiness documentation, incident runbooks, and backup/restore evidence are included in the repository. These deliverables should not be interpreted as proof of a live production deployment.

All customer records and demo credentials are synthetic. External payment, KYC, storage, and notification integrations are sandbox/mock implementations, not live third-party services.

---

**Repository:** https://github.com/khushbu12121/insurecore  
**Project:** InsureCore — Digital Insurance Policy, Underwriting & Claims Platform  
**Assessment:** Project 12