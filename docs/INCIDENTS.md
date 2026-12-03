# Incident simulation runbooks (Assessment 15 & capstone)

General method (capstone): **reproduce → inspect logs/data → root cause → fix → regression test → prevent recurrence.**
Correlate using the `X-Request-Id` returned in every error body/header; it is in API logs, engine logs and `audit_logs.request_id`.

---
## 1. Duplicate settlement
**Symptom**: finance reports a claim paid twice / user double-clicked "Pay".
**Investigate**
```sql
SELECT claim_id, count(*) FROM payments WHERE type='CLAIM_SETTLEMENT' GROUP BY claim_id HAVING count(*) > 1;  -- must be empty (UNIQUE)
SELECT * FROM idempotency_records WHERE endpoint LIKE '%/settlement' ORDER BY created_at DESC LIMIT 20;
SELECT * FROM audit_logs WHERE action IN ('SETTLEMENT_INITIATED','SETTLEMENT_COMPLETED','PAYOUT_RETRIED') AND entity_id = '<claimId>';
SELECT * FROM webhook_events WHERE payload->'data'->>'paymentId' = '<paymentId>';
```
**Root-cause candidates**: client retry with a new key (blocked by row lock + state CAS → 409), concurrent officers (blocked by `FOR UPDATE` + `UNIQUE(claim_id)`), webhook redelivery (blocked by `webhook_events.event_id` + SUCCEEDED guard), provider retry (blocked by deterministic provider key `payout:<claimId>`).
**Regression tests**: `settlement.test.ts` — replay, new key 409, 5 concurrent → 1 row, duplicate webhook.

## 2. Incorrect premium
**Symptom**: customer disputes a premium.
**Investigate**: `SELECT premium, rule_version, premium_breakdown, risk_factors FROM quotes WHERE quote_number='QT-…'`; replay the stored inputs against `POST /v1/premium/calculate` with the same `rule_version` — results are deterministic (Decimal, HALF_UP). Compare with the current `DEFAULT_VERSION` to see whether a rule change explains the difference.
**Typical root causes**: wrong rule value (fix by adding a new rule version — never edit history), wrong risk inputs captured, product price changed between quote and issue (policy copies the quote premium so the customer pays what was approved).
**Regression tests**: `test_premium.py::test_motor_premium_exact_decimal`, rule-version tests, sum-insured boundaries; API `prices a quote through the Python engine`.

## 3. Missing evidence
**Symptom**: claim stuck in SUBMITTED / officer cannot start review.
**Investigate**: `SELECT id, file_name, scan_status FROM documents WHERE claim_id = '<id>'`; API returns `422 MISSING_EVIDENCE` when no non-rejected document exists. If documents are `PENDING` for long → check Admin → System monitor (queue depth, failed jobs) and Redis health.
**Fix / recovery**: ask customer to upload (UI banner shows the requirement); if the worker was down, `POST /admin/jobs/requeue-scans`. Quarantined (`REJECTED`) files are never served.
**Regression tests**: `blocks review when evidence is missing`, `quarantines files that fail the malware scan`.

## 4. Unauthorized document access
**Symptom**: security alert on `DOCUMENT_ACCESS_DENIED` bursts or a report of a leaked file.
**Investigate**
```sql
SELECT created_at, actor_id, actor_role, ip, request_id, metadata FROM audit_logs
 WHERE action IN ('DOCUMENT_ACCESS_DENIED','DOCUMENT_DOWNLOADED') AND entity_id = '<documentId>' ORDER BY created_at;
```
Every successful download is audited with actor + IP, so exposure can be scoped precisely. Contain: deactivate the account (revokes all sessions instantly via `token_version`), rotate secrets if tokens were stolen.
**Regression tests**: `documents.test.ts` (4 unauthorised roles denied and audited), `rbac.test.ts`.

## 5. Failed claim workflow (stuck settlement / engine outage)
**Symptoms**: claim stuck in `SETTLEMENT_PENDING`; quotes/claims failing with `503 ENGINE_UNAVAILABLE`.
**Investigate**
```sql
SELECT c.claim_number, p.status, p.failure_reason, p.updated_at FROM claims c JOIN payments p ON p.claim_id = c.id
 WHERE c.status = 'SETTLEMENT_PENDING' AND p.updated_at < now() - interval '15 minutes';
SELECT * FROM claim_events WHERE claim_id = '<id>' ORDER BY created_at;
```
`/ready` shows engine status; engine logs carry the same request ID.
**Recovery**: FAILED payout → Finance "Retry" (same payment row, same provider key — cannot double pay). Missing webhook → provider re-sends (dedupe-safe). Engine outage → no partial writes occur because the engine is called **before** the transaction; restart engine, users retry.
**Regression tests**: `records a declined payout as FAILED and recovers…`, `returns 503 ENGINE_UNAVAILABLE…`, `rejects invalid transitions`.

---
### Recurrence prevention checklist
Add the reproducing test first · fix · add an alert/metric if detection was slow · update this runbook · link the incident issue in the fix PR.
