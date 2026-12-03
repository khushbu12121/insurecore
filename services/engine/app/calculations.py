"""Pure, deterministic insurance calculations. All money is Decimal; no floats anywhere."""
from datetime import timedelta
from decimal import Decimal as D

from .money import q2, s
from .rules import get_rules
from .schemas import ClaimCalcRequest, ClaimCalcResponse, ClaimEligibilityRequest, ClaimEligibilityResponse, CoverageValidationRequest, DeductibleRequest, EndorsementDeltaRequest, PremiumRequest, PremiumResponse


class RuleError(ValueError):
    """Business-rule rejection (mapped to HTTP 422)."""


def _resolve(version):
    try:
        return get_rules(version)
    except KeyError:
        raise RuleError(f"Unknown rule_version '{version}'") from None


def _band(bands, value) -> D:
    for lo, hi, f in bands:
        if lo <= value <= hi:
            return f
    return D("0")


def calculate_premium(req: PremiumRequest) -> PremiumResponse:
    version, r = _resolve(req.rule_version)
    if not (req.min_sum_insured <= req.sum_insured <= req.max_sum_insured):
        raise RuleError(f"sum_insured must be between {req.min_sum_insured} and {req.max_sum_insured}")

    rf = req.risk_factors
    base = req.base_premium + (req.sum_insured - req.min_sum_insured) * r["marginal_rate"][req.category]
    factors: dict[str, str] = {}

    cov_pct = sum((c.loading_pct for c in req.coverages), D("0")) / D(100)
    coverage_loading = base * cov_pct
    factors["coverage_loading_pct"] = str(cov_pct * 100)

    risk_pct = D("0")
    age_f = _band(r["age_bands"].get(req.category, []), req.insured_age)
    if age_f:
        factors["age_loading_pct"] = str(age_f * 100)
    risk_pct += age_f
    claims = min(rf.claims_last_3y, r["max_claims_counted"])
    if claims:
        cl = r["claim_loading_each"] * claims
        factors["claims_history_loading_pct"] = str(cl * 100)
        risk_pct += cl
    if rf.smoker and req.category in ("HEALTH", "LIFE"):
        factors["smoker_loading_pct"] = str(r["smoker_loading"] * 100)
        risk_pct += r["smoker_loading"]
    if req.category == "MOTOR" and rf.vehicle_age is not None:
        for min_age, f in r["vehicle_age_loading"]:
            if rf.vehicle_age >= min_age:
                factors["vehicle_age_loading_pct"] = str(f * 100); risk_pct += f; break
    if req.category == "HOME" and rf.property_age is not None:
        for min_age, f in r["property_age_loading"]:
            if rf.property_age >= min_age:
                factors["property_age_loading_pct"] = str(f * 100); risk_pct += f; break
    if req.category == "TRAVEL" and rf.trip_days:
        extra = max(0, rf.trip_days - r["trip_free_days"])
        f = min(D(extra) * r["trip_day_loading"], D("1.00"))
        if f:
            factors["trip_length_loading_pct"] = str(f * 100); risk_pct += f
    risk_loading = base * risk_pct

    discount = base * r["no_claim_discount"] if rf.claims_last_3y == 0 else D("0")
    if discount:
        factors["no_claim_discount_pct"] = str(r["no_claim_discount"] * 100)

    term = D(req.term_months) / D(12)
    net = max((base + coverage_loading + risk_loading - discount) * term, r["min_premium"])
    net = q2(net)
    tax = q2(net * r["tax_rate"])
    factors["term_factor"] = str(q2(term))
    factors["tax_rate_pct"] = str(r["tax_rate"] * 100)

    flags = []
    if req.sum_insured > req.max_sum_insured * D("0.8"):
        flags.append("HIGH_SUM_INSURED")
    if req.insured_age >= 60:
        flags.append("SENIOR_APPLICANT")
    if rf.claims_last_3y >= 3:
        flags.append("ADVERSE_CLAIMS_HISTORY")
    if rf.smoker and req.category in ("HEALTH", "LIFE"):
        flags.append("SMOKER")
    if req.category == "MOTOR" and (rf.vehicle_age or 0) >= 12:
        flags.append("OLD_VEHICLE")

    return PremiumResponse(
        rule_version=version, base_premium=s(base * term), coverage_loading=s(coverage_loading * term),
        risk_loading=s(risk_loading * term), discount=s(discount * term), net_premium=s(net), tax=s(tax),
        gross_premium=s(net + tax), factors=factors, referral_flags=flags,
    )


def endorsement_delta(req: EndorsementDeltaRequest) -> dict:
    total = (req.expiry_date - req.effective_date).days + 1
    remaining = (req.expiry_date - req.endorsement_date).days + 1
    delta = (req.new_annual_premium - req.old_annual_premium) * D(remaining) / D(total)
    return {"premium_delta": s(delta), "days_remaining": remaining, "days_total": total, "rule_version": _resolve(None)[0]}


def calculate_deductible(req: DeductibleRequest) -> dict:
    ded = req.deductible
    if req.deductible_pct is not None:
        ded = max(ded, req.loss_amount * req.deductible_pct / D(100))
    applied = min(ded, req.loss_amount)
    return {"deductible_applied": s(applied), "net_loss": s(req.loss_amount - applied)}


def validate_coverage(req: CoverageValidationRequest) -> dict:
    errors = []
    if not (req.min_sum_insured <= req.sum_insured <= req.max_sum_insured):
        errors.append(f"Sum insured must be between {req.min_sum_insured} and {req.max_sum_insured}")
    unknown = sorted(set(req.requested_coverages) - set(req.offered_coverages))
    if unknown:
        errors.append(f"Coverages not offered: {', '.join(unknown)}")
    effective = sorted(set(req.requested_coverages) | set(req.mandatory_coverages))
    return {"valid": not errors, "errors": errors, "effective_coverages": effective}


def claim_eligibility(req: ClaimEligibilityRequest) -> ClaimEligibilityResponse:
    version, r = _resolve(req.rule_version)
    reasons: list[str] = []
    if req.policy_status == "CANCELLED":
        reasons.append("Policy is cancelled")
    if req.incident_date > req.submission_date:
        reasons.append("Incident date cannot be in the future")
    if req.incident_date < req.effective_date:
        reasons.append(f"Incident occurred before the policy effective date ({req.effective_date})")
    if req.incident_date > req.expiry_date:
        reasons.append(f"Incident occurred after the policy expired ({req.expiry_date})")
    if (req.submission_date - req.incident_date).days > r["late_notification_days"]:
        reasons.append(f"Claim notified more than {r['late_notification_days']} days after the incident")
    if req.category not in req.allowed_categories:
        reasons.append(f"Category {req.category} is not covered by this policy")
    wait = r["waiting_period_days"].get(req.category)
    if wait and req.incident_date < req.effective_date + timedelta(days=wait):
        reasons.append(f"{req.category} has a {wait}-day waiting period from the policy start")
    remaining = req.sum_insured - req.already_paid
    if remaining <= 0:
        reasons.append("Aggregate sum insured has been exhausted")
    elif req.claimed_amount > remaining:
        reasons.append(f"Claimed amount exceeds remaining sum insured ({s(remaining)})")
    return ClaimEligibilityResponse(eligible=not reasons, reasons=reasons, rule_version=version)


def calculate_claim(req: ClaimCalcRequest) -> ClaimCalcResponse:
    version, _ = _resolve(req.rule_version)
    cap = q2(req.sum_insured * req.coverage_limit_pct / D(100))
    remaining = max(req.sum_insured - req.already_paid, D("0"))
    base = min(req.assessed_amount, cap, remaining)
    ded = min(req.deductible, base)
    return ClaimCalcResponse(
        rule_version=version, assessed_amount=s(req.assessed_amount), coverage_cap=s(cap), remaining_aggregate=s(remaining),
        deductible_applied=s(ded), payable_amount=s(base - ded), capped=base < req.assessed_amount,
    )
