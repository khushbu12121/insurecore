from datetime import date
from decimal import Decimal
from typing import Literal, Optional

from pydantic import BaseModel, Field, field_validator, model_validator

Money = Decimal
Category = Literal["MOTOR", "HEALTH", "HOME", "TRAVEL", "LIFE"]


def _two_dp(v: Decimal) -> Decimal:
    if v.as_tuple().exponent < -2:  # type: ignore[operator]
        raise ValueError("monetary values allow at most 2 decimal places")
    return v


class CoverageIn(BaseModel):
    code: str = Field(pattern=r"^[A-Z_]{2,32}$")
    loading_pct: Decimal = Field(ge=0, le=100)


class RiskFactors(BaseModel):
    claims_last_3y: int = Field(ge=0, le=10)
    smoker: bool = False
    vehicle_age: Optional[int] = Field(default=None, ge=0, le=30)
    property_age: Optional[int] = Field(default=None, ge=0, le=150)
    trip_days: Optional[int] = Field(default=None, ge=1, le=180)


class PremiumRequest(BaseModel):
    rule_version: Optional[str] = None
    category: Category
    base_premium: Money = Field(gt=0)
    sum_insured: Money = Field(gt=0)
    min_sum_insured: Money = Field(gt=0)
    max_sum_insured: Money = Field(gt=0)
    term_months: int = Field(ge=1, le=60)
    coverages: list[CoverageIn] = Field(default_factory=list, max_length=20)
    insured_age: int = Field(ge=18, le=100)
    risk_factors: RiskFactors

    _m = field_validator("base_premium", "sum_insured", "min_sum_insured", "max_sum_insured")(_two_dp)

    @model_validator(mode="after")
    def _range(self):
        if self.max_sum_insured < self.min_sum_insured:
            raise ValueError("max_sum_insured must be >= min_sum_insured")
        return self


class PremiumResponse(BaseModel):
    rule_version: str
    base_premium: str
    coverage_loading: str
    risk_loading: str
    discount: str
    net_premium: str
    tax: str
    gross_premium: str
    factors: dict[str, str]
    referral_flags: list[str]


class EndorsementDeltaRequest(BaseModel):
    old_annual_premium: Money = Field(ge=0)
    new_annual_premium: Money = Field(ge=0)
    effective_date: date
    expiry_date: date
    endorsement_date: date

    @model_validator(mode="after")
    def _dates(self):
        if not (self.effective_date <= self.endorsement_date <= self.expiry_date):
            raise ValueError("endorsement_date must fall within the policy period")
        return self


class DeductibleRequest(BaseModel):
    loss_amount: Money = Field(ge=0)
    deductible: Money = Field(ge=0)
    deductible_pct: Optional[Decimal] = Field(default=None, ge=0, le=100)


class ClaimEligibilityRequest(BaseModel):
    rule_version: Optional[str] = None
    policy_status: Literal["ACTIVE", "EXPIRED", "CANCELLED"]
    effective_date: date
    expiry_date: date
    incident_date: date
    submission_date: date
    category: str = Field(pattern=r"^[A-Z_]{2,40}$")
    product_category: Optional[Category] = None
    allowed_categories: list[str]
    claimed_amount: Money = Field(gt=0)
    sum_insured: Money = Field(gt=0)
    already_paid: Money = Field(default=Decimal("0"), ge=0)


class ClaimEligibilityResponse(BaseModel):
    eligible: bool
    reasons: list[str]
    rule_version: str


class CoverageValidationRequest(BaseModel):
    sum_insured: Money = Field(gt=0)
    min_sum_insured: Money = Field(gt=0)
    max_sum_insured: Money = Field(gt=0)
    requested_coverages: list[str]
    offered_coverages: list[str]
    mandatory_coverages: list[str] = Field(default_factory=list)


class ClaimCalcRequest(BaseModel):
    rule_version: Optional[str] = None
    claimed_amount: Money = Field(gt=0)
    assessed_amount: Money = Field(gt=0)
    sum_insured: Money = Field(gt=0)
    coverage_limit_pct: Decimal = Field(gt=0, le=100)
    deductible: Money = Field(ge=0)
    already_paid: Money = Field(default=Decimal("0"), ge=0)

    _m = field_validator("claimed_amount", "assessed_amount", "sum_insured", "deductible", "already_paid")(_two_dp)

    @model_validator(mode="after")
    def _assessed(self):
        if self.assessed_amount > self.claimed_amount:
            raise ValueError("assessed_amount cannot exceed claimed_amount")
        return self


class ClaimCalcResponse(BaseModel):
    rule_version: str
    assessed_amount: str
    coverage_cap: str
    remaining_aggregate: str
    deductible_applied: str
    payable_amount: str
    capped: bool


class ClaimRecord(BaseModel):
    id: str
    claim_number: Optional[str] = None
    category: str
    status: str
    claimed_amount: Money
    payable_amount: Optional[Money] = None
    submitted_at: str
    decided_at: Optional[str] = None
    settled_at: Optional[str] = None
    incident_date: date
    policy_effective_date: date
    sum_insured: Optional[Money] = None
    policy_id: str


class AnalyticsRequest(BaseModel):
    claims: list[ClaimRecord] = Field(max_length=20000)
