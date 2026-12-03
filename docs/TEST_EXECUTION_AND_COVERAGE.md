# InsureCore - Test Execution & Coverage Report

**Project:** InsureCore
**Report date:** 3 December 2026
**Evidence date:** 2 December 2026
**Status:** All recorded automated test suites passed

## 1. Executive Summary

InsureCore was validated through API unit/integration tests, frontend tests, Python engine tests, browser-based end-to-end tests, and Postman/Newman API checks.

The recorded automated test suites completed with **134 passed tests and zero failures**.

| Test suite | Passed | Failed | Result |
|---|---:|---:|---|
| API - Vitest | 70 | 0 | PASS |
| Frontend - Vitest | 11 | 0 | PASS |
| Python Engine - Pytest | 47 | 0 | PASS |
| Playwright E2E | 6 | 0 | PASS |
| **Total** | **134** | **0** | **PASS** |

Postman/Newman was executed separately: 47 requests, 0 failed requests, 27 assertions, and 0 failed assertions.

## 2. Test Execution Details

### API Tests

- Framework: Vitest
- Test files: 8 passed
- Tests: 70 passed
- Duration: 13.78 seconds
- Coverage areas include claims, settlement, failure handling, quote and policy workflows, audit trail constraints, money constraints, health endpoints, and OpenAPI availability.

### Frontend Tests

- Framework: Vitest
- Test files: 2 passed
- Tests: 11 passed
- Duration: 1.95 seconds
- Coverage areas include login behavior, API error handling, and premium breakdown rendering.

### Python Engine Tests

- Framework: Pytest
- Tests: 47 passed
- Duration: 0.20 seconds
- Coverage includes analytics, premium calculations, application entry points, money utilities, rules, and schemas.

### End-to-End Tests

- Framework: Playwright
- Tests: 6 passed
- Workers: 1
- Duration: 19.2 seconds

## 3. Code Coverage

The available Python engine coverage report records the following results:

| Module | Statements | Missed | Coverage |
|---|---:|---:|---:|
| app/__init__.py | 0 | 0 | 100% |
| app/analytics.py | 86 | 1 | 99% |
| app/calculations.py | 125 | 3 | 98% |
| app/main.py | 69 | 7 | 90% |
| app/money.py | 6 | 0 | 100% |
| app/rules.py | 9 | 0 | 100% |
| app/schemas.py | 124 | 1 | 99% |
| **TOTAL** | **419** | **12** | **97%** |

**Coverage interpretation:** 407 of 419 measured statements were covered. The Python engine achieved 97% statement coverage.

**Coverage limitation:** The available evidence does not provide equivalent statement, branch, function, or line coverage percentages for the API and frontend. These percentages are therefore not claimed in this report.

## 4. Postman / Newman API Validation

Recorded execution summary:

| Metric | Result |
|---|---:|
| Requests executed | 47 |
| Failed requests | 0 |
| Assertions | 27 |
| Failed assertions | 0 |
| Iterations | 1 |
| Duration | 1,724 ms |
| Average response time | 24 ms |

This is a separate API validation run and is not added to the 134 automated test count.

## 5. Performance Evidence

Recorded Python engine benchmark:

- Premium calculations: 20,000 calculations in 0.22 seconds.
- Throughput: approximately 92,946 calculations per second.
- Average calculation time: approximately 10.8 microseconds.
- Analytics benchmark: 5,000 claims analysed in 63 ms.
- 482 claims were flagged for human review.

The benchmark also demonstrates the use of Decimal arithmetic to avoid floating-point precision errors in financial calculations.

## 6. Security Audit

Recorded dependency audit results:

| Component | Audit result |
|---|---|
| API production dependencies | 0 vulnerabilities |
| Web production dependencies | 0 vulnerabilities |
| Python engine | No known vulnerabilities found |

Tools recorded: npm audit and pip-audit.

## 7. Additional Verification Evidence

- Database backup restore drill: passed for backup `20261202T160619Z`.
- API failure handling tests include engine-unavailable responses, malformed JSON, unknown routes, invalid UUIDs, and database-level constraints.
- Audit trail immutability and financial data constraints were included in API tests.

## 8. Evidence Files

The execution logs are retained under `docs/test-results/`:

- `api-vitest.txt`
- `web-vitest.txt`
- `engine-pytest.txt`
- `e2e-playwright.txt`
- `postman-newman.txt`
- `engine-benchmark.txt`
- `security-audit.txt`
- `restore-drill.txt`

## 9. Limitations and Notes

1. The 97% coverage figure applies only to the Python engine coverage report.
2. API and frontend coverage percentages are not available in the recorded evidence.
3. Results in this document are based on the retained execution logs dated 2 December 2026; they are not represented as a new test run on the report date.
4. Postman/Newman results are reported separately from the 134 automated tests.
5. Benchmark results are recorded measurements and may vary across hardware and execution environments.

## 10. Final Result

**Automated test execution: 134/134 passed.**

**Python engine statement coverage: 97%.**

**Postman/Newman: 47 requests, 0 failures.**

**Recorded dependency security audits: no reported vulnerabilities.**

InsureCore's recorded test evidence demonstrates successful execution across its API, frontend, Python engine, and end-to-end test suites.
