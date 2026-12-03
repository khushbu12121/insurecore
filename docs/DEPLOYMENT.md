# Deployment readiness, backup & restore (Assessments 09, 14)

> Per the project instructions nothing was deployed. This document and the files it references make the stack
> deployable to a single cloud VM (or any Docker host) with HTTPS, restricted database access, encrypted backups
> and monitored health. Live URL / DNS / certificate evidence therefore does **not** exist for this submission.

## 1. Environments
| | Local | Staging / Production |
|---|---|---|
| Compose files | `docker-compose.yml` | `docker-compose.yml` + `infra/docker-compose.prod.yml` |
| Published ports | web 3000, api 4000, engine 8000, pg 5433 & redis 6380 (127.0.0.1 only) | **only 80/443 on Caddy** |
| Secrets | `scripts/init-env.sh` → `.env` | `.env` provisioned by the deploy user / secret manager; API refuses dev defaults in production |
| Seed data | auto (if DB empty) | disabled (`seed` service behind the `demo` profile) |

```bash
DOMAIN=insurecore.example docker compose -f docker-compose.yml -f infra/docker-compose.prod.yml up -d --build
```

## 2. HTTPS & network
- `infra/Caddyfile`: automatic Let's Encrypt certificates, HTTP→HTTPS redirect, HSTS (preload), `nosniff`, `DENY` framing, JSON access logs; `/api/*`, `/health`, `/ready` → API, everything else → web; `/metrics` blocked publicly.
- Database, Redis, engine and API are on the internal Docker network only (`ports: !reset []`). DB access for operators via SSH tunnel; VM firewall allows 22 (restricted IPs), 80, 443.
- Database role used by the API should be a non-superuser owning only the `insurecore` database.

## 3. Secure document storage
Claim documents live on the private `docstore` volume (or an S3 bucket with SSE + block-public-access when the S3 adapter is used). They are never served statically; every read is authorised, checksum-verified and audited.

## 4. Encrypted backups & restore drill
`scripts/backup.sh` — `pg_dump -Fc` + document volume tarball, each encrypted with AES-256 (openssl, PBKDF2 200k iterations, passphrase from `BACKUP_PASSPHRASE`), SHA-256 manifest, retention pruning. Schedule via cron (e.g. hourly) and copy off-host.

`scripts/restore-drill.sh` — verifies checksums, restores into a **throwaway** database, then checks row counts, that no claim has more than one payout, that the audit-immutability trigger survived, and that every document row has its file. Actual drill output from this build:

```
→ verifying checksums for 20261202T160619Z
db-20261202T160619Z.dump.enc: OK
docs-20261202T160619Z.tgz.enc: OK
→ restored in 0s; running verification
users=9  policies=11  claims=17  payments=18  audit_logs=21
documents rows=17 files=52
✔ restore drill passed for backup 20261202T160619Z
```
Targets: RPO ≤ 1 h (hourly backups), RTO ≤ 30 min (restore + redeploy). Run the drill monthly and before each release.

## 5. Observability
- Structured JSON logs (pino / Python logging) with `X-Request-Id` correlation across web → API → engine; secrets redacted.
- `/health` (liveness), `/ready` (DB, engine, Redis), `/metrics` (request count, 5xx, per-route latency) — scrape internally with Prometheus or uptime checks.
- Admin → System monitor: dependency health, queue depth, pending scans, failed jobs, failed payouts, sandbox notifications, 24 h activity from the audit log.
- Audit monitoring: alert on `DOCUMENT_ACCESS_DENIED`, `AUTH_LOGIN_FAILED` bursts, `PAYOUT_FAILED`.

## 6. Container verification in this environment
Docker Hub was not reachable from the build sandbox, so images could not be pulled/built here. Verified instead:
`docker compose config` (base and production override) is valid; the exact runtime commands of every image
(`node dist/server.js`, `node dist/worker.js`, `node dist/db/seed.js`, Next standalone `server.js`, `uvicorn app.main:app`)
were built and run natively; the production secret guard was confirmed to refuse insecure keys. CI's `docker-build`
job builds all three images and scans them with Trivy.
