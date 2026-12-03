# Git Change Governance (Assessment 10) & CI/CD (Assessment 11)

> Configured locally only — no remote repository or GitHub settings were created or modified.

## Branching
- `main` — always releasable; only receives squash-merged PRs. `develop` optional integration branch.
- Feature branches `feat/<issue-id>-short-name`, fixes `fix/<issue-id>-…`, rules `rules/<issue-id>-…`.
- **Every PR must reference an issue** (`Closes #123`) — enforced by the PR template and reviewer checklist; commit messages follow Conventional Commits with the issue key (`feat(claims): appeal SoD (#123)`).

## Branch protection for `main` (to apply in GitHub → Settings → Branches)
- Require a pull request; **≥2 approvals**, dismiss stale approvals on new commits, **require review from Code Owners**.
- Required status checks (from `.github/workflows/ci.yml`): `engine`, `api`, `web`, `e2e`, `security`, `docker-build`; branches must be up to date.
- Require signed commits, linear history, conversation resolution; block force pushes and deletions; include administrators.
- Tag protection: `v*` tags may only be created by the Release Managers group.

## Code ownership (`.github/CODEOWNERS`)
| Path | Required reviewers |
|---|---|
| `services/engine/app/rules.py`, `calculations.py` | Pricing & Actuarial + Tech lead |
| `apps/api/migrations/`, `src/db/schema.ts` | DBA + Tech lead |
| finance module, integrations, auth/access | Security (+ Finance systems) |
| `.github/`, compose, `infra/` | Platform |

## Rating / eligibility rule changes
1. Open a **Rule change** issue (template) with business justification, proposed values and effective date.
2. Add a **new** entry in `RULES` (e.g. `2026.2`) — existing versions are immutable so historical quotes/decisions remain reproducible (every quote and claim decision stores its `rule_version`).
3. Add/extend pytest cases with before/after premiums for every product; CI must stay ≥90 % coverage.
4. Pricing/actuarial CODEOWNER approval + CHANGELOG entry under *Rules*; switch `DEFAULT_VERSION` only in a release PR.

## Migration governance
- Migrations are generated (`npm run db:generate`) from `schema.ts`; hand-written SQL only for things the ORM cannot express (triggers, CHECKs) in a separate custom migration file.
- CI runs `drizzle-kit check` (schema ↔ migration drift) and the full API suite against a fresh database.
- **Expand → migrate → contract**: never drop/rename a column in the same release that stops using it.
- Each migration PR documents rollback (restore from the pre-deploy encrypted backup) and is approved by the DBA owner. The release pipeline takes a backup before migrating.

## CI/CD pipelines
- `ci.yml` (PR + push): engine lint/tests/coverage/benchmark · API typecheck, migration drift, Vitest+Supertest on Postgres · web typecheck, RTL, build · Playwright E2E on the compose stack · `npm audit`, `pip-audit`, gitleaks secret scan · Docker builds + Trivy image scan.
- `release.yml` (tag `vX.Y.Z`): re-runs CI → builds & pushes images with SBOM/provenance → **deploys to `staging`** (backup, deploy, smoke test) → **waits for approval on the `production` environment** (required reviewers: Release Manager + Head of Claims Ops, 15-min wait timer) → backup → deploy → verification. Deploy steps are templates (no infrastructure is connected).

## Releases
Semantic versioning; annotated, signed tags `vMAJOR.MINOR.PATCH` cut from `main`; `CHANGELOG.md` updated in the
release PR; follow [RELEASE_CHECKLIST.md](RELEASE_CHECKLIST.md).
