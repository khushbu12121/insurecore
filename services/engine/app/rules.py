"""Versioned, reviewable rating & eligibility rules.

Every calculation response carries `rule_version`. Changing a number here is a rating change and must go
through the governance process in docs/GOVERNANCE.md (CODEOWNERS review + changelog + version bump).
"""
from decimal import Decimal as D

RULES: dict[str, dict] = {
    "2025.1": {
        "effective_from": "2025-01-01",
        "tax_rate": D("0.18"),
        "min_premium": D("500.00"),
        "marginal_rate": {"MOTOR": D("0.020"), "HEALTH": D("0.014"), "HOME": D("0.0012"), "TRAVEL": D("0.004"), "LIFE": D("0.003")},
        "age_bands": {
            "HEALTH": [(0, 29, D("0")), (30, 44, D("0.10")), (45, 59, D("0.30")), (60, 200, D("0.60"))],
            "LIFE": [(0, 29, D("0")), (30, 44, D("0.15")), (45, 59, D("0.45")), (60, 200, D("0.90"))],
            "MOTOR": [(0, 24, D("0.20")), (25, 64, D("0")), (65, 200, D("0.15"))],
        },
        "no_claim_discount": D("0.05"),
        "claim_loading_each": D("0.10"),
        "max_claims_counted": 5,
        "smoker_loading": D("0.25"),
        "vehicle_age_loading": [(11, D("0.15")), (6, D("0.075"))],
        "property_age_loading": [(41, D("0.10"))],
        "trip_day_loading": D("0.02"),
        "trip_free_days": 7,
        "waiting_period_days": {"HOSPITALISATION": 30, "CRITICAL_ILLNESS": 90},
        "late_notification_days": 90,
    },
}
RULES["2026.1"] = {
    **RULES["2025.1"],
    "effective_from": "2026-01-01",
    "marginal_rate": {**RULES["2025.1"]["marginal_rate"], "HEALTH": D("0.015")},
    "no_claim_discount": D("0.10"),
    "claim_loading_each": D("0.125"),
}
DEFAULT_VERSION = "2026.1"


def get_rules(version: str | None) -> tuple[str, dict]:
    v = version or DEFAULT_VERSION
    if v not in RULES:
        raise KeyError(v)
    return v, RULES[v]
