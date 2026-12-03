from decimal import ROUND_HALF_UP, Decimal

CENT = Decimal("0.01")


def q2(v: Decimal) -> Decimal:
    """Round to 2dp using banker-safe HALF_UP (insurance convention), never floats."""
    return v.quantize(CENT, rounding=ROUND_HALF_UP)


def s(v: Decimal) -> str:
    return str(q2(v))
