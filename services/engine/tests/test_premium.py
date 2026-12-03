from decimal import Decimal as D

import pytest

from app.calculations import RuleError, calculate_deductible, calculate_premium, endorsement_delta, validate_coverage
from app.schemas import CoverageValidationRequest, DeductibleRequest, EndorsementDeltaRequest, PremiumRequest


def test_motor_premium_exact_decimal(motor_req):
    r = calculate_premium(PremiumRequest(**motor_req))
    # base = 4500 + 500000*0.02 = 14500 ; cov 5% = 725 ; NCD 10% = 1450 ; net = 13775 ; tax 18% = 2479.50
    assert r.rule_version == "2026.1"
    assert r.base_premium == "14500.00"
    assert r.coverage_loading == "725.00"
    assert r.discount == "1450.00"
    assert r.net_premium == "13775.00"
    assert r.tax == "2479.50"
    assert r.gross_premium == "16254.50"
    assert D(r.net_premium) + D(r.tax) == D(r.gross_premium)


def test_previous_rule_version_differs(motor_req):
    old = calculate_premium(PremiumRequest(**{**motor_req, "rule_version": "2025.1"}))
    new = calculate_premium(PremiumRequest(**motor_req))
    assert old.rule_version == "2025.1" and old.discount == "725.00"  # 5% NCD in 2025.1
    assert old.gross_premium != new.gross_premium


def test_unknown_rule_version_rejected(motor_req):
    with pytest.raises(RuleError):
        calculate_premium(PremiumRequest(**{**motor_req, "rule_version": "1999.9"}))


@pytest.mark.parametrize("si,ok", [("100000.00", True), ("2500000.00", True), ("99999.99", False), ("2500000.01", False)])
def test_sum_insured_boundaries(motor_req, si, ok):
    req = PremiumRequest(**{**motor_req, "sum_insured": si})
    if ok:
        assert D(calculate_premium(req).gross_premium) > 0
    else:
        with pytest.raises(RuleError):
            calculate_premium(req)


def test_claims_history_removes_ncd_and_loads(motor_req):
    r = calculate_premium(PremiumRequest(**{**motor_req, "risk_factors": {"claims_last_3y": 3, "vehicle_age": 3}}))
    assert r.discount == "0.00"
    assert r.factors["claims_history_loading_pct"] == "37.500"
    assert "ADVERSE_CLAIMS_HISTORY" in r.referral_flags


def test_health_age_and_smoker_loading():
    req = PremiumRequest(category="HEALTH", base_premium=D("8000"), sum_insured=D("500000"), min_sum_insured=D("300000"), max_sum_insured=D("2000000"),
                         term_months=12, coverages=[], insured_age=62, risk_factors={"claims_last_3y": 1, "smoker": True})
    r = calculate_premium(req)
    assert r.factors["age_loading_pct"] == "60.00"
    assert "SMOKER" in r.referral_flags and "SENIOR_APPLICANT" in r.referral_flags


def test_minimum_premium_floor():
    req = PremiumRequest(category="TRAVEL", base_premium=D("100"), sum_insured=D("10000"), min_sum_insured=D("10000"), max_sum_insured=D("50000"),
                         term_months=1, coverages=[], insured_age=30, risk_factors={"claims_last_3y": 0, "trip_days": 5})
    assert calculate_premium(req).net_premium == "500.00"


def test_no_float_artifacts():
    req = PremiumRequest(category="HOME", base_premium=D("0.10"), sum_insured=D("100000.03"), min_sum_insured=D("100000.00"), max_sum_insured=D("200000"),
                         term_months=12, coverages=[{"code": "FIRE", "loading_pct": D("0.1")}], insured_age=40, risk_factors={"claims_last_3y": 2, "property_age": 50})
    r = calculate_premium(req)
    for v in (r.base_premium, r.net_premium, r.tax, r.gross_premium):
        assert len(v.split(".")[1]) == 2


def test_more_than_two_decimals_rejected(motor_req):
    with pytest.raises(ValueError):
        PremiumRequest(**{**motor_req, "sum_insured": "600000.001"})


def test_endorsement_prorata():
    r = endorsement_delta(EndorsementDeltaRequest(old_annual_premium=D("12000"), new_annual_premium=D("15650"), effective_date="2026-01-01", expiry_date="2026-12-31", endorsement_date="2026-07-02"))
    # 183 of 365 days remaining → 3650 * 183/365 = 1830.00
    assert r["premium_delta"] == "1830.00" and r["days_remaining"] == 183


def test_endorsement_outside_period_invalid():
    with pytest.raises(ValueError):
        EndorsementDeltaRequest(old_annual_premium=D("1"), new_annual_premium=D("2"), effective_date="2026-01-01", expiry_date="2026-12-31", endorsement_date="2027-01-01")


def test_deductible_flat_and_percentage():
    assert calculate_deductible(DeductibleRequest(loss_amount=D("10000"), deductible=D("2500")))["net_loss"] == "7500.00"
    assert calculate_deductible(DeductibleRequest(loss_amount=D("100000"), deductible=D("2500"), deductible_pct=D("5")))["deductible_applied"] == "5000.00"
    assert calculate_deductible(DeductibleRequest(loss_amount=D("1000"), deductible=D("2500")))["net_loss"] == "0.00"


def test_coverage_validation():
    r = validate_coverage(CoverageValidationRequest(sum_insured=D("50"), min_sum_insured=D("100"), max_sum_insured=D("200"), requested_coverages=["X", "FIRE"], offered_coverages=["FIRE"], mandatory_coverages=["BASE"]))
    assert not r["valid"] and len(r["errors"]) == 2 and r["effective_coverages"] == ["BASE", "FIRE", "X"]
