# InsureCore Engine (FastAPI) — premium, eligibility, claim calculation & analytics

Stateless service; owns no data. All money uses `Decimal` with `ROUND_HALF_UP` to 2 dp. Every response carries
`rule_version`. Auth: `x-api-key` header (`ENGINE_API_KEY`). Interactive docs: `http://localhost:8000/docs`.

| Endpoint | Purpose |
|---|---|
| `GET /health` | liveness |
| `GET /v1/rules` | rule versions (`2025.1`, `2026.1` default) |
| `POST /v1/premium/calculate` | base + coverage loading + risk loading (age band, claims history, smoker, vehicle/property age, trip length) − no-claim discount, × term, min premium, + GST; referral flags (decision support) |
| `POST /v1/premium/endorsement-delta` | pro-rata premium difference for mid-term changes |
| `POST /v1/deductible/calculate` | flat or percentage deductible |
| `POST /v1/coverage/validate` | sum-insured range + offered/mandatory coverages |
| `POST /v1/eligibility/claim` | policy status, effective/expiry dates, future dates, 90-day notification window, covered category, waiting periods, remaining aggregate |
| `POST /v1/claims/calculate` | payable = min(assessed, coverage cap, remaining aggregate) − deductible |
| `POST /v1/analytics/claims` | volumes, approval/rejection rates, processing times, pending ageing, category risk, anomaly indicators |
| `GET /v1/analytics/synthetic?n=` | same analytics on a deterministic synthetic dataset |

Errors: `422 {"code":"VALIDATION_ERROR","detail":[{field,message}]}` for bad input, `422 {"code":"RULE_VIOLATION"}` for business-rule rejections, `401` for a missing key; never a stack trace.

```bash
pip install -r requirements-dev.txt
uvicorn app.main:app --port 8000
pytest --cov=app        # 47 tests
python benchmark.py     # performance + correctness benchmark
ruff check .
```
Sample requests/responses: [`samples/`](samples) (e.g. `premium_motor.json` → gross premium `16254.50`).
Benchmark (this build): 20 000 premium calculations in 0.16 s (~8 µs each); 5 000-claim analytics in ~35 ms.
