from decimal import Decimal as D

import pytest

from app.calculations import calculate_claim, claim_eligibility
from app.schemas import ClaimCalcRequest, ClaimEligibilityRequest

BASE = dict(policy_status="ACTIVE", effective_date="2026-01-01", expiry_date="2026-12-31", incident_date="2026-06-10", submission_date="2026-06-12",
            category="OWN_DAMAGE", allowed_categories=["OWN_DAMAGE", "THEFT"], claimed_amount=D("50000"), sum_insured=D("600000"))


def elig(**kw):
    return claim_eligibility(ClaimEligibilityRequest(**{**BASE, **kw}))


def test_eligible_claim():
    r = elig()
    assert r.eligible and r.reasons == []


@pytest.mark.parametrize("incident,submitted,ok", [("2026-01-01", "2026-01-02", True), ("2026-12-31", "2027-01-02", True),
                                                   ("2025-12-31", "2026-01-02", False), ("2027-01-01", "2027-01-02", False)])
def test_policy_period_boundaries(incident, submitted, ok):
    assert elig(incident_date=incident, submission_date=submitted).eligible is ok


def test_expired_policy_incident_inside_period_still_eligible():
    assert elig(policy_status="EXPIRED", submission_date="2027-01-15", incident_date="2026-12-20").eligible


def test_expired_policy_incident_after_expiry_rejected():
    r = elig(policy_status="EXPIRED", incident_date="2027-01-05", submission_date="2027-01-06")
    assert not r.eligible and any("after the policy expired" in x for x in r.reasons)


def test_cancelled_policy():
    assert "Policy is cancelled" in elig(policy_status="CANCELLED").reasons


def test_uncovered_category():
    assert any("not covered" in x for x in elig(category="FLOOD").reasons)


def test_future_incident():
    assert any("future" in x for x in elig(incident_date="2026-06-20").reasons)


def test_late_notification():
    assert any("90 days" in x for x in elig(incident_date="2026-02-01", submission_date="2026-06-01").reasons)


def test_waiting_period():
    r = elig(category="HOSPITALISATION", allowed_categories=["HOSPITALISATION"], incident_date="2026-01-20", submission_date="2026-01-21")
    assert any("waiting period" in x for x in r.reasons)
    assert elig(category="HOSPITALISATION", allowed_categories=["HOSPITALISATION"], incident_date="2026-01-31", submission_date="2026-02-01").eligible


def test_aggregate_limit():
    assert elig(claimed_amount=D("100000"), already_paid=D("550000")).eligible is False
    assert elig(claimed_amount=D("50000"), already_paid=D("550000")).eligible is True
    assert any("exhausted" in x for x in elig(already_paid=D("600000")).reasons)


def calc(**kw):
    base = dict(claimed_amount=D("80000"), assessed_amount=D("70000"), sum_insured=D("600000"), coverage_limit_pct=D("100"), deductible=D("2500"))
    return calculate_claim(ClaimCalcRequest(**{**base, **kw}))


def test_claim_payable_with_deductible():
    r = calc()
    assert r.payable_amount == "67500.00" and r.deductible_applied == "2500.00" and not r.capped


def test_claim_capped_by_coverage_limit():
    r = calc(coverage_limit_pct=D("10"))  # cap 60000
    assert r.coverage_cap == "60000.00" and r.payable_amount == "57500.00" and r.capped


def test_claim_capped_by_remaining_aggregate():
    r = calc(already_paid=D("580000"))
    assert r.remaining_aggregate == "20000.00" and r.payable_amount == "17500.00"


def test_deductible_exceeds_loss_pays_zero():
    r = calc(assessed_amount=D("1000"), claimed_amount=D("1000"))
    assert r.payable_amount == "0.00"


def test_assessed_above_claimed_invalid():
    with pytest.raises(ValueError):
        calc(assessed_amount=D("90000"))
