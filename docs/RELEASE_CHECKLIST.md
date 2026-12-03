# Release checklist

## Before tagging
- [ ] All PRs in the release reference issues; CHANGELOG updated (Features / Fixes / **Rules** / **Migrations**)
- [ ] CI green on `main` (engine, api, web, e2e, security, docker-build)
- [ ] Rule changes: new `rule_version`, actuarial sign-off attached, before/after premium table reviewed
- [ ] Migrations: backwards compatible, DBA approved, rehearsed on staging data copy
- [ ] OpenAPI + Postman collection updated for any contract change
- [ ] No HIGH/CRITICAL vulnerabilities (npm audit, pip-audit, Trivy)
- [ ] Secrets rotated if due; `.env` values present in the target environment (never in git)

## Staging
- [ ] `release.yml` deployed to staging; pre-deploy backup succeeded
- [ ] Smoke: `/ready` OK, login per role, quote → policy, claim → settlement (sandbox), audit log entries visible
- [ ] Restore drill from the latest staging backup passed (`scripts/restore-drill.sh`)

## Production approval (GitHub environment `production`)
- [ ] Release Manager approval
- [ ] Head of Claims Operations approval (for claim/settlement changes)
- [ ] Change window agreed; rollback owner on call

## After deploy
- [ ] `/ready` green; error rate & 5xx in `/metrics` normal for 30 min
- [ ] No failed payouts / stuck `SETTLEMENT_PENDING` claims (Admin → System monitor)
- [ ] Release notes published; tag pushed; incident channel notified

## Rollback
Redeploy previous image tag. If a migration must be reverted: stop API, restore the pre-deploy encrypted backup, redeploy previous tag, verify with the restore-drill checks.
