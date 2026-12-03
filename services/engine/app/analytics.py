"""Claims analytics — DECISION SUPPORT ONLY.

Indicators flag claims for human attention; they never approve, reject or price anything automatically.
"""
import random
import statistics
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from decimal import Decimal as D

from .money import s
from .schemas import ClaimRecord

APPROVED = {"APPROVED", "SETTLEMENT_PENDING", "SETTLED"}
PENDING = {"SUBMITTED", "UNDER_REVIEW", "APPEALED"}
DISCLAIMER = "Decision-support indicators only. No underwriting or claim decision is made automatically; every flag requires human review."


def _dt(v: str | None):
    if not v:
        return None
    return datetime.fromisoformat(v.replace("Z", "+00:00"))


def analyse(claims: list[ClaimRecord], now: datetime | None = None) -> dict:
    now = now or datetime.now(timezone.utc)
    total = len(claims)
    by_status = Counter(c.status for c in claims)
    by_cat: dict[str, list[ClaimRecord]] = defaultdict(list)
    for c in claims:
        by_cat[c.category].append(c)
    approved = sum(by_status[x] for x in APPROVED)
    rejected = by_status["REJECTED"]
    decided = approved + rejected

    proc_days = [(_dt(c.decided_at) - _dt(c.submitted_at)).total_seconds() / 86400 for c in claims if c.decided_at]
    settle_days = [(_dt(c.settled_at) - _dt(c.decided_at)).total_seconds() / 86400 for c in claims if c.settled_at and c.decided_at]
    pending = [c for c in claims if c.status in PENDING]
    ages = [(now - _dt(c.submitted_at)).days for c in pending]

    monthly = Counter(_dt(c.submitted_at).strftime("%Y-%m") for c in claims)

    # ---- anomaly indicators ----
    flags: dict[str, dict] = {}

    def flag(c: ClaimRecord, reason: str, weight: int):
        f = flags.setdefault(c.id, {"claim_id": c.id, "claim_number": c.claim_number, "category": c.category, "claimed_amount": s(c.claimed_amount), "status": c.status, "reasons": [], "score": 0})
        f["reasons"].append(reason); f["score"] += weight

    for cat, items in by_cat.items():
        amts = [float(c.claimed_amount) for c in items]  # z-score is a statistical indicator, not money arithmetic
        if len(amts) >= 5:
            mu, sd = statistics.mean(amts), statistics.pstdev(amts)
            for c in items:
                if sd and (float(c.claimed_amount) - mu) / sd > 2.5:
                    flag(c, f"Amount is >2.5σ above {cat} mean", 40)
    for c in claims:
        if (c.incident_date - c.policy_effective_date).days <= 15:
            flag(c, "Incident within 15 days of policy start", 30)
        if c.claimed_amount >= D("50000") and c.claimed_amount % D("10000") == 0:
            flag(c, "Large round-number amount", 15)
        if c.sum_insured and c.claimed_amount >= c.sum_insured * D("0.9"):
            flag(c, "Claim ≥90% of sum insured", 25)
    per_policy: dict[str, list[ClaimRecord]] = defaultdict(list)
    for c in claims:
        per_policy[c.policy_id].append(c)
    for items in per_policy.values():
        items.sort(key=lambda x: x.incident_date)
        for a, b in zip(items, items[1:], strict=False):
            if (b.incident_date - a.incident_date).days <= 30:
                flag(b, "Multiple claims on the same policy within 30 days", 35)

    anomalies = sorted(flags.values(), key=lambda f: -f["score"])

    categories = []
    for cat, items in sorted(by_cat.items()):
        a = sum(1 for c in items if c.status in APPROVED); r_ = sum(1 for c in items if c.status == "REJECTED")
        claimed = sum((c.claimed_amount for c in items), D("0"))
        payable = sum((c.payable_amount or D("0") for c in items if c.status in APPROVED), D("0"))
        flagged = sum(1 for c in items if c.id in flags)
        flag_rate = flagged / len(items)
        # small samples are reported as such rather than labelled high/low risk
        risk = "INSUFFICIENT_DATA" if len(items) < 3 else "HIGH" if flag_rate > 0.25 else "MEDIUM" if flag_rate > 0.10 else "LOW"
        categories.append({
            "category": cat, "count": len(items), "approved": a, "rejected": r_,
            "approval_rate": round(a / (a + r_), 3) if a + r_ else None,
            "total_claimed": s(claimed), "total_payable": s(payable), "avg_claimed": s(claimed / len(items)),
            "flagged": flagged, "risk_level": risk,
        })

    return {
        "generated_at": now.isoformat(),
        "disclaimer": DISCLAIMER,
        "volumes": {"total": total, "by_status": dict(by_status), "by_month": [{"month": k, "count": v} for k, v in sorted(monthly.items())]},
        "rates": {"approval_rate": round(approved / decided, 3) if decided else None, "rejection_rate": round(rejected / decided, 3) if decided else None, "decided": decided},
        "processing_time_days": {
            "avg_decision": round(statistics.mean(proc_days), 2) if proc_days else None,
            "median_decision": round(statistics.median(proc_days), 2) if proc_days else None,
            "avg_settlement": round(statistics.mean(settle_days), 2) if settle_days else None,
        },
        "pending": {"count": len(pending), "oldest_days": max(ages) if ages else None, "over_14_days": sum(1 for a in ages if a > 14)},
        "categories": categories,
        "anomalies": {"count": len(anomalies), "top": anomalies[:25]},
    }


def synthetic_claims(n: int, seed: int = 42) -> list[ClaimRecord]:
    """Deterministic synthetic dataset (no real people/policies)."""
    rnd = random.Random(seed)
    cats = {"OWN_DAMAGE": (15000, 9000), "THEFT": (60000, 25000), "HOSPITALISATION": (80000, 40000), "FIRE": (150000, 90000),
            "MEDICAL_EMERGENCY": (40000, 20000), "BAGGAGE_LOSS": (12000, 5000), "FLOOD": (120000, 60000)}
    statuses = ["SETTLED"] * 45 + ["REJECTED"] * 18 + ["UNDER_REVIEW"] * 12 + ["SUBMITTED"] * 10 + ["APPROVED"] * 8 + ["APPEALED"] * 3 + ["SETTLEMENT_PENDING"] * 4
    now = datetime(2026, 11, 30, tzinfo=timezone.utc)
    out = []
    for i in range(n):
        cat = rnd.choice(list(cats)); mu, sd = cats[cat]
        amt = max(D("1000"), D(str(round(abs(rnd.gauss(mu, sd)), -2))))
        if rnd.random() < 0.02:
            amt *= 5  # injected outliers
        submitted = now - timedelta(days=rnd.randint(1, 360))
        eff = (submitted - timedelta(days=rnd.randint(30, 330))).date()
        incident = min(submitted.date() - timedelta(days=rnd.randint(0, 20)), submitted.date())
        incident = max(incident, eff)
        st = rnd.choice(statuses)
        decided = submitted + timedelta(days=rnd.uniform(1, 21)) if st in APPROVED | {"REJECTED", "APPEALED"} else None
        settled = decided + timedelta(days=rnd.uniform(1, 7)) if st == "SETTLED" and decided else None
        out.append(ClaimRecord(
            id=f"syn-{i}", claim_number=f"SYN-{i:05d}", category=cat, status=st, claimed_amount=amt,
            payable_amount=(amt * D("0.85")).quantize(D("0.01")) if st in APPROVED else None,
            submitted_at=submitted.isoformat(), decided_at=decided.isoformat() if decided else None,
            settled_at=settled.isoformat() if settled else None, incident_date=incident, policy_effective_date=eff,
            sum_insured=D("500000"), policy_id=f"syn-pol-{rnd.randint(0, n)}",
        ))
    return out
