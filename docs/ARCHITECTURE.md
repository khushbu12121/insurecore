
# InsureCore — System Architecture

## 1. System Architecture

```mermaid
flowchart LR
  subgraph Client
    B["Browser<br/>Next.js App Router<br/>TanStack Query · RHF + Zod"]
  end

  subgraph Edge["Production only"]
    C["Caddy Reverse Proxy<br/>HTTPS · HSTS · Security Headers"]
  end

  subgraph Core["Internal Network"]
    API["Express Business API<br/>/api/v1 · JWT · RBAC · Zod<br/>Idempotency · Audit"]
    W["Document Worker<br/>Scanning · Checksum · Policy Expiry"]
    ENG["FastAPI Engine<br/>Premium · Eligibility · Claim Calculation<br/>Analytics · Decimal"]
    PG[("PostgreSQL 16<br/>System of Record")]
    R[("Redis<br/>Cache · Rate Limits · Queue")]
    S[("Object Storage<br/>Private Volume · S3-style Adapter")]
  end

  subgraph Sandbox["Sandbox / Mock Adapters"]
    PAY["Payment Gateway Sandbox<br/>Idempotent · HMAC Webhooks"]
    KYC["Identity Verification Mock"]
    NOTI["Email / SMS Sandbox Outbox"]
  end

  B -->|"HTTPS JSON"| C
  C --> API
  B -.->|"Local development"| API
  API -->|"SQL transactions"| PG
  API -->|"API key · Timeout · Retry"| ENG
  API --> R
  API --> S
  W --> R
  W --> PG
  W --> S
  API --> PAY
  PAY -->|"Signed webhook"| API
  API --> KYC
  API --> NOTI
```

### Service Boundaries

| Service | Responsibilities | Does Not Own |
|---|---|---|
| Next.js Web | User interface, client-side state and form handling | Trusted business rules or authoritative data |
| Express API | Users, products, quotes, policies, endorsements, claims, documents, decisions, appeals, payments and audit logs | Rating calculations |
| FastAPI Engine | Premium, deductible, eligibility, claim payable and analytics calculations | Persistent business data or PostgreSQL writes |
| Worker | Asynchronous document scanning and policy expiry jobs | User-facing business workflows |
| PostgreSQL | Authoritative system of record | — |
| Redis | Cache, counters, rate limits and queues | Authoritative business data |

The API is responsible for validating business rules and persisting authoritative data. The rating engine is stateless and receives calculation inputs from the API.

Analytics use a de-identified snapshot without names or contact details. Results are cached for 60 seconds and are not written back as authoritative records.

---

## 2. Database ER Diagram

```mermaid
erDiagram
  users ||--o| insured_parties : policyholder
  users ||--o{ insured_parties : manages
  users ||--o{ refresh_tokens : has
  products ||--|{ coverages : offers
  products ||--o{ quotes : prices
  insured_parties ||--o{ quotes : requests
  quotes ||--o| policies : converts_to
  products ||--o{ policies : written_on
  insured_parties ||--o{ policies : insured
  policies ||--o| policies : renewed_from
  policies ||--o{ endorsements : amended_by
  policies ||--o{ claims : claimed_under
  policies ||--o{ payments : premiums
  claims ||--o{ claim_events : history
  claims ||--o{ claim_decisions : decisions
  claims ||--o| appeals : appeal
  claims ||--o{ documents : evidence
  claims ||--o| payments : settlement
  users ||--o{ audit_logs : performs

  users {
    uuid id PK
    varchar email UK
    text password_hash
    role role
    int token_version
    boolean is_active
  }

  insured_parties {
    uuid id PK
    uuid user_id FK
    uuid agent_id FK
    text national_id_encrypted
    varchar national_id_last4
    kyc_status kyc_status
  }

  products {
    uuid id PK
    varchar code UK
    product_category category
    numeric base_premium
    numeric min_sum_insured
    numeric max_sum_insured
    numeric deductible
  }

  coverages {
    uuid id PK
    uuid product_id FK
    varchar code
    numeric limit_pct
    numeric premium_loading_pct
    boolean is_optional
  }

  quotes {
    uuid id PK
    varchar quote_number UK
    numeric sum_insured
    numeric premium
    jsonb premium_breakdown
    varchar rule_version
    quote_status status
    timestamptz valid_until
  }

  policies {
    uuid id PK
    varchar policy_number UK
    uuid quote_id FK
    uuid renewed_from_id FK
    numeric sum_insured
    numeric premium
    date effective_date
    date expiry_date
    policy_status status
    int version
  }

  endorsements {
    uuid id PK
    uuid policy_id FK
    varchar type
    jsonb changes
    numeric premium_delta
  }

  claims {
    uuid id PK
    varchar claim_number UK
    varchar dedupe_key UK
    claim_status status
    date incident_date
    numeric claimed_amount
    numeric payable_amount
    int version
  }

  claim_events {
    uuid id PK
    uuid claim_id FK
    claim_status from_status
    claim_status to_status
    uuid actor_id FK
  }

  claim_decisions {
    uuid id PK
    uuid claim_id FK
    varchar decision
    numeric amount
    text reason
    varchar rule_version
  }

  appeals {
    uuid id PK
    uuid claim_id FK
    appeal_status status
    uuid resolved_by_id FK
  }

  documents {
    uuid id PK
    uuid claim_id FK
    varchar storage_key UK
    varchar sha256
    scan_status scan_status
  }

  payments {
    uuid id PK
    payment_type type
    uuid claim_id FK
    varchar idempotency_key UK
    varchar provider_ref UK
    payment_status status
    numeric amount
  }

  audit_logs {
    uuid id PK
    uuid actor_id FK
    varchar action
    varchar entity_type
    jsonb metadata
    varchar request_id
  }
```

### Supporting Tables

Additional supporting tables include:

- `idempotency_records` — stores request idempotency keys and user associations.
- `webhook_events` — stores unique webhook event IDs to prevent replay processing.
- `notifications` — stores notification records.
- `failed_jobs` — tracks failed asynchronous jobs.

### Database Integrity Rules

The database enforces important integrity rules using constraints and indexes:

- `UNIQUE(claims.dedupe_key)` prevents duplicate claims.
- `UNIQUE(payments.claim_id)` prevents multiple claim payouts.
- `UNIQUE(payments.idempotency_key)` prevents duplicate payment operations.
- `UNIQUE(policies.quote_id)` allows one policy per quote.
- `UNIQUE(policies.renewed_from_id)` prevents duplicate renewals from the same policy.
- `UNIQUE(appeals.claim_id)` allows one appeal per claim.
- `UNIQUE(webhook_events.event_id)` prevents duplicate webhook processing.
- CHECK constraints validate money and date ranges.
- A database trigger prevents UPDATE and DELETE operations on audit logs.

All monetary values use `NUMERIC(14,2)` in PostgreSQL and are represented as strings across service boundaries to avoid floating-point precision errors.

Indexes cover status filters, foreign-key joins, policy expiry queries and audit log filters.

---

## 3. Claim Workflow — Explicit State Machine

```mermaid
stateDiagram-v2
  direction TB

  [*] --> SUBMITTED : Claim submitted
  SUBMITTED --> UNDER_REVIEW : Evidence verified and officer assigned
  UNDER_REVIEW --> APPROVED : Claim approved
  UNDER_REVIEW --> REJECTED : Claim rejected
  REJECTED --> APPEALED : Appeal submitted
  APPEALED --> UNDER_REVIEW : Appeal upheld
  APPEALED --> REJECTED : Appeal dismissed
  APPROVED --> SETTLEMENT_PENDING : Finance initiates settlement
  SETTLEMENT_PENDING --> SETTLED : Signed payment webhook
  SETTLED --> [*]
```

Every claim transition is validated through the `transition()` function in:

`apps/api/src/modules/claims/routes.ts`

The transition logic validates the requested state change against the allowed `TRANSITIONS` map.

It uses an atomic compare-and-set database update:

`UPDATE ... WHERE id = ? AND status = <from_status>`

If two officers attempt the same transition simultaneously, only one update succeeds. The other receives a `409 CONCURRENT_MODIFICATION` response.

Every successful transition creates:

- A `claim_events` history record.
- An audit log entry.
- Both records within the same database transaction.

Additional workflow rules include:

- At least one non-rejected document is required before review.
- Rejection requires a meaningful reason.
- Appeals are limited to the configured appeal window.
- The officer who rejected a claim cannot resolve its appeal.
- Settlement requires an approved claim.

---

## 4. Data Flows

### 4.1 Quote to Policy

```mermaid
sequenceDiagram
  autonumber

  actor A as Agent or Policyholder
  actor U as Underwriter
  participant W as Web
  participant API as Express API
  participant E as FastAPI Engine
  participant DB as PostgreSQL
  participant P as Payment Sandbox

  A->>W: Select product and coverage
  W->>API: POST /quotes/estimate
  API->>DB: Load product and coverage prices
  API->>E: Calculate premium
  E-->>API: Premium breakdown and referral flags
  API-->>W: Return estimate

  A->>API: POST /quotes with Idempotency-Key
  API->>DB: Insert quote and audit record
  API-->>A: Quote created

  U->>API: Submit underwriting decision
  API->>DB: Lock quote and validate decision
  API-->>U: Decision saved

  A->>API: POST /policies with quoteId
  API->>DB: Validate approval, validity and KYC
  API->>DB: Create policy and convert quote
  API->>P: Charge premium with idempotency key
  P-->>API: Payment result
  API->>DB: Save payment and audit record
  API-->>A: Policy issuance result
```

**Flow explanation:**

1. An agent or policyholder selects a product and coverage.
2. The API retrieves authoritative product and coverage prices from PostgreSQL.
3. The API sends calculation inputs to the FastAPI rating engine.
4. The engine returns the premium breakdown and referral flags.
5. The quote is created with an idempotency key.
6. An underwriter reviews and records the decision.
7. The API validates approval, quote validity and KYC before policy creation.
8. Premium payment is initiated through the payment sandbox.
9. The policy and payment records are persisted with audit information.

### 4.2 Claim to Settlement — Duplicate Payout Protection

```mermaid
sequenceDiagram
  autonumber

  actor F as Finance Officer
  participant API as Express API
  participant DB as PostgreSQL
  participant P as Payment Sandbox

  F->>API: POST /claims/id/settlement
  API->>DB: Check Idempotency-Key
  API->>DB: Begin transaction and lock claim
  API->>DB: Verify APPROVED status
  API->>DB: Insert payment with unique claim ID
  API->>DB: Update claim to SETTLEMENT_PENDING
  API->>DB: Save event and audit record
  API-->>F: Settlement initiated

  API->>P: Create payout with provider idempotency key
  P-->>API: Processing result and provider reference

  P->>API: Signed payment.succeeded webhook
  API->>API: Verify HMAC signature and timestamp
  API->>DB: Deduplicate webhook event
  API->>DB: Update payment to SUCCEEDED
  API->>DB: Update claim to SETTLED
  API->>DB: Save audit record
  API-->>P: Webhook acknowledged
```

**Failure handling:**

A declined or timed-out payout leaves the payment in a failed state with an associated failure reason.

Finance can use:

`POST /payments/:id/retry`

The retry operation re-dispatches the same payment record using the same provider idempotency key.

This prevents the creation of a second payout for the same claim.

---

## 5. Key Design Decisions

| Decision | Rationale and Trade-off |
|---|---|
| Drizzle ORM instead of Prisma | SQL-first migrations, typed queries, first-class transaction and locking support, and no Prisma native engine download dependency. |
| Separate Python rating engine | Isolates rating calculations, supports Decimal arithmetic and keeps versioned calculation rules independently maintainable. |
| Stateless engine | Avoids duplicate authoritative data and allows calculations to be retried safely. |
| Money represented as strings | Prevents floating-point precision errors across API and service boundaries. |
| PostgreSQL constraints for payment safety | Unique constraints, row locks and idempotency keys provide multiple layers of duplicate-payout protection. |
| Optimistic locking for endorsements | Uses `policies.version` to detect stale updates and return `409 STALE_VERSION`. |
| Redis as an optional dependency | Cache, rate limiting and scanning queues can degrade gracefully without losing authoritative data. |
| Short-lived access tokens and rotating refresh tokens | Supports logout-everywhere, account deactivation and token revocation using `token_version`. |
| Segregation of duties | Restricts sensitive operations between underwriters, claims officers and finance users. |

### Additional Implementation Details

**Rating engine**

- Uses Python `Decimal` for financial calculations.
- Maintains explicit rule versions.
- Receives authoritative inputs from the API.
- Uses a 3-second timeout and up to two retries with backoff.
- Returns `503 ENGINE_UNAVAILABLE` when unavailable.

**Redis failure handling**

- Rate limiting can degrade according to the configured fail-open behavior.
- Reads can continue without cached data.
- Document scans remain pending and can be recovered through the administrative requeue workflow.

**Authentication**

- Access token lifetime: 15 minutes.
- Refresh tokens rotate on use.
- `token_version` supports revocation after logout, role changes or account deactivation.

**Concurrency**

- Pessimistic row locking is used for financial operations.
- Optimistic version checks are used for policy endorsements.
- Database constraints provide additional protection against duplicate records.

---

## 6. API Conventions

| Convention | Description |
|---|---|
| API Prefix | `/api/v1` |
| Success Response | `{ data, meta? }` |
| Error Response | `{ error: { code, message, details?, requestId } }` |
| Pagination | `page` and `pageSize`, with a maximum page size of 100 |
| Pagination Metadata | `meta.total` and `meta.totalPages` |
| Filtering | Query parameters |
| Request Correlation | `X-Request-Id` |
| Idempotency | `Idempotency-Key` on supported create operations |
| Health Check | `/health` |
| Readiness Check | `/ready` |
| Metrics | `/metrics` |

### Error Handling

API errors use a consistent structure containing:

- A machine-readable error code.
- A user-readable message.
- Optional validation details.
- A request ID for tracing and debugging.

### Observability

- Pino-based structured logging.
- Request ID correlation.
- Audit log records for sensitive business actions.
- Health and readiness endpoints.
- Metrics endpoint for service monitoring.

### Graceful Shutdown

On `SIGTERM`, the API stops accepting new requests, drains active connections and closes database and other service connections.

---

## 7. Security and Data Protection

InsureCore applies security controls across authentication, authorization, storage and external integrations.

- JWT-based authentication.
- Role-based access control.
- Password hashing.
- Encrypted sensitive identity information.
- Masked identity number display.
- Private document storage.
- Document scanning and checksum validation.
- HMAC verification for payment webhooks.
- Webhook replay protection.
- Idempotent financial operations.
- Immutable audit history.
- Input validation using Zod.
- CORS and security headers.
- Rate limiting for sensitive endpoints.

Sensitive claim documents are restricted by role. Underwriters cannot access claim evidence, and finance users cannot download evidence files.

---

## 8. External Integrations

| Integration | Purpose | Implementation |
|---|---|---|
| Payment Gateway | Premium collection and claim payouts | Sandbox adapter with idempotency and signed webhooks |
| Identity Verification | Policyholder identity verification | Mock KYC adapter |
| Email / SMS | Notifications and workflow updates | Sandbox outbox |
| FastAPI Engine | Premium, eligibility and claim calculations | Internal authenticated API |
| Object Storage | Private document and evidence storage | Storage adapter |

External integrations are isolated behind service adapters so that sandbox implementations can be replaced with production providers without changing the core business workflows.

---

## 9. Technology Stack

| Layer | Technology |
|---|---|
| Frontend | Next.js, React, TypeScript |
| UI Styling | Tailwind CSS |
| Form Validation | React Hook Form and Zod |
| API Backend | Node.js and Express |
| ORM | Drizzle ORM |
| Database | PostgreSQL 16 |
| Cache and Queue | Redis |
| Calculation Engine | Python and FastAPI |
| Authentication | JWT and refresh tokens |
| Containerization | Docker and Docker Compose |
| Reverse Proxy | Caddy |
| Testing | Vitest, Pytest and Playwright |
| API Testing | Postman |

---

## 10. Project Structure

```text
insurecore/
├── apps/
│   ├── api/
│   │   ├── src/
│   │   │   ├── modules/
│   │   │   ├── integrations/
│   │   │   └── ...
│   │   └── tests/
│   └── web/
│       ├── app/
│       ├── components/
│       └── ...
├── services/
│   └── engine/
│       ├── app/
│       └── tests/
├── docs/
│   ├── postman/
│   ├── screenshots/
│   └── test-results/
├── infra/
├── scripts/
├── docker-compose.yml
├── .env.example
├── .gitignore
├── CHANGELOG.md
└── README.md
```

*Note: This is a logical project structure overview. Individual module and file names may vary with the implementation.*

---

## 11. Architecture Summary

InsureCore follows a service-oriented architecture with a centralized Express API, a dedicated Python calculation engine, PostgreSQL as the authoritative database and Redis for derived data and background processing.

The architecture emphasizes:

- Clear separation of frontend, business logic and calculation responsibilities.
- Consistent API contracts.
- Transactional business operations.
- Financial precision and idempotency.
- Controlled claim state transitions.
- Secure document and identity data handling.
- Auditable business workflows.
- Containerized local development and testing.
