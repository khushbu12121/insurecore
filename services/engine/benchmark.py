"""Small performance + correctness benchmark for the premium engine.  Run: python benchmark.py"""
import time
from decimal import Decimal as D

from app.analytics import analyse, synthetic_claims
from app.calculations import calculate_premium
from app.schemas import PremiumRequest

req = PremiumRequest(category="MOTOR", base_premium=D("4500"), sum_insured=D("600000"), min_sum_insured=D("100000"), max_sum_insured=D("2500000"),
                     term_months=12, coverages=[{"code": "THEFT", "loading_pct": D("5")}], insured_age=35, risk_factors={"claims_last_3y": 0, "vehicle_age": 3})
N = 20000
t = time.perf_counter()
for _ in range(N):
    r = calculate_premium(req)
dt = time.perf_counter() - t
assert r.gross_premium == "16254.50", "correctness check failed"
print(f"premium: {N} calculations in {dt:.2f}s → {N / dt:,.0f}/s, {dt / N * 1e6:.1f}µs each (result {r.gross_premium} ✔)")

# float vs Decimal correctness demo
f = 0.1 + 0.2; d = D("0.1") + D("0.2")
print(f"float 0.1+0.2 = {f!r}  |  Decimal 0.1+0.2 = {d}  → Decimal is exact")

claims = synthetic_claims(5000)
t = time.perf_counter(); res = analyse(claims); dt = time.perf_counter() - t
print(f"analytics: 5000 claims analysed in {dt * 1000:.0f}ms, {res['anomalies']['count']} flagged for human review")
