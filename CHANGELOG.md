# Changelog
All notable changes follow [Keep a Changelog](https://keepachangelog.com) and Semantic Versioning.

## [1.0.0] — 2026-12-02
### Features
- Quotes, underwriting, policy issue, renewals, endorsements, claims workflow with evidence, assessment, appeals and idempotent settlements.
- FastAPI premium/eligibility engine and claims analytics; Next.js portal for six roles; admin, audit and system monitor.
### Rules
- `2025.1` baseline; `2026.1` (default): HEALTH marginal rate 1.5 %, no-claim discount 10 %, claim loading 12.5 % per claim.
### Migrations
- `0000_init` schema; `0001_audit_immutability` audit trigger + CHECK constraints.
### Security
- Upgraded zod to v4 and patched postcss after `npm audit` findings.
