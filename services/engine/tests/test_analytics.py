from datetime import datetime, timezone
from decimal import Decimal as D

from app.analytics import analyse, synthetic_claims
from app.schemas import ClaimRecord


def rec(i, **kw):
    base = dict(id=f"c{i}", category="THEFT", status="SETTLED", claimed_amount=D("10000"), payable_amount=D("9000"), submitted_at="2026-05-01T00:00:00+00:00",
                decided_at="2026-05-05T00:00:00+00:00", settled_at="2026-05-07T00:00:00+00:00", incident_date="2026-04-28", policy_effective_date="2026-01-01",
                sum_insured=D("500000"), policy_id=f"p{i}")
    return ClaimRecord(**{**base, **kw})


def test_rates_and_processing_time():
    claims = [rec(1), rec(2), rec(3, status="REJECTED", settled_at=None, payable_amount=None), rec(4, status="SUBMITTED", decided_at=None, settled_at=None)]
    r = analyse(claims, now=datetime(2026, 6, 1, tzinfo=timezone.utc))
    assert r["volumes"]["total"] == 4
    assert r["rates"]["approval_rate"] == round(2 / 3, 3)
    assert r["processing_time_days"]["avg_decision"] == 4.0
    assert r["processing_time_days"]["avg_settlement"] == 2.0
    assert r["pending"]["count"] == 1 and r["pending"]["oldest_days"] == 31


def test_anomaly_indicators():
    claims = [rec(i, claimed_amount=D("10000") + i) for i in range(10)]
    claims.append(rec(99, claimed_amount=D("500000"), incident_date="2026-01-05"))  # outlier, early, round, ≥90% SI
    claims.append(rec(100, policy_id="p1", incident_date="2026-05-10"))  # 2nd claim on p1 within 30 days
    r = analyse(claims)
    top = r["anomalies"]["top"][0]
    assert top["claim_id"] == "c99" and len(top["reasons"]) >= 3
    assert any(a["claim_id"] == "c100" for a in r["anomalies"]["top"])


def test_empty_dataset():
    r = analyse([])
    assert r["volumes"]["total"] == 0 and r["rates"]["approval_rate"] is None


def test_synthetic_is_deterministic():
    a, b = synthetic_claims(100, seed=7), synthetic_claims(100, seed=7)
    assert [c.claimed_amount for c in a] == [c.claimed_amount for c in b]
