## Summary
<!-- What changes and why. Link the issue: every PR must reference one. -->
Closes #

## Type
- [ ] Feature  - [ ] Bug fix  - [ ] Rating/eligibility rule change  - [ ] Migration  - [ ] Infra/CI

## Checklist
- [ ] Tests added/updated (success, invalid input, authorization/boundary, failure path)
- [ ] `npm test` / `pytest` pass locally; CI green
- [ ] API contract changed? → `openapi.yaml` + Postman collection updated
- [ ] No secrets, real personal data or real financial data committed

### If this changes rating or eligibility rules (`services/engine/app/rules.py`)
- [ ] New `rule_version` added (existing versions are never edited in place)
- [ ] Before/after premium examples for each product attached
- [ ] Pricing/actuarial CODEOWNER approval obtained
- [ ] `CHANGELOG.md` entry under "Rules"

### If this adds a migration
- [ ] Generated with `npm run db:generate` (no hand-edited snapshots); `drizzle-kit check` passes
- [ ] Backwards compatible with the currently deployed API (expand → migrate → contract)
- [ ] Rollback / restore plan described; tested on a copy of staging data
- [ ] DBA CODEOWNER approval obtained
