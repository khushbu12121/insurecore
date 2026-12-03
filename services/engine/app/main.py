"""InsureCore Premium, Eligibility & Claims Analytics engine (FastAPI).

Stateless: owns no business data. Express (system of record = PostgreSQL) sends inputs; the engine returns
deterministic Decimal calculations tagged with a rule version.
"""
import logging
import os
import time
import uuid

from fastapi import Depends, FastAPI, Header, HTTPException, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from . import analytics as an
from .calculations import RuleError, calculate_claim, calculate_deductible, calculate_premium, claim_eligibility, endorsement_delta, validate_coverage
from .rules import DEFAULT_VERSION, RULES
from .schemas import AnalyticsRequest, ClaimCalcRequest, ClaimCalcResponse, ClaimEligibilityRequest, ClaimEligibilityResponse, CoverageValidationRequest, DeductibleRequest, EndorsementDeltaRequest, PremiumRequest, PremiumResponse

logging.basicConfig(level=os.getenv("LOG_LEVEL", "INFO"), format='{"ts":"%(asctime)s","level":"%(levelname)s","service":"engine","msg":"%(message)s"}')
log = logging.getLogger("engine")
API_KEY = os.getenv("ENGINE_API_KEY", "dev-engine-key")

app = FastAPI(title="InsureCore Engine", version="1.0.0",
              description="Premium, eligibility and claims analytics service. All money uses Python Decimal.")


def require_key(x_api_key: str | None = Header(default=None)):
    if x_api_key != API_KEY:
        raise HTTPException(status_code=401, detail="Invalid or missing API key")


@app.middleware("http")
async def request_id(request: Request, call_next):
    rid = request.headers.get("x-request-id") or str(uuid.uuid4())
    t = time.perf_counter()
    response = await call_next(request)
    response.headers["x-request-id"] = rid
    if request.url.path != "/health":
        log.info(f"{request.method} {request.url.path} {response.status_code} {round((time.perf_counter() - t) * 1000, 1)}ms rid={rid}")
    return response


@app.exception_handler(RuleError)
async def rule_error(_req: Request, exc: RuleError):
    return JSONResponse(status_code=422, content={"detail": str(exc), "code": "RULE_VIOLATION"})


@app.exception_handler(RequestValidationError)
async def validation_error(_req: Request, exc: RequestValidationError):
    errs = [{"field": ".".join(str(p) for p in e["loc"][1:]), "message": e["msg"]} for e in exc.errors()]
    return JSONResponse(status_code=422, content={"detail": errs, "code": "VALIDATION_ERROR"})


@app.exception_handler(Exception)
async def unhandled(_req: Request, exc: Exception):
    log.exception("unhandled error")
    return JSONResponse(status_code=500, content={"detail": "Internal engine error", "code": "INTERNAL_ERROR"})


@app.get("/health")
def health():
    return {"status": "ok", "service": "insurecore-engine", "default_rule_version": DEFAULT_VERSION}


v1 = [Depends(require_key)]


@app.get("/v1/rules", dependencies=v1)
def rules():
    return {"default": DEFAULT_VERSION, "versions": [{"version": k, "effective_from": v["effective_from"], "tax_rate": str(v["tax_rate"]),
             "no_claim_discount": str(v["no_claim_discount"]), "waiting_period_days": v["waiting_period_days"]} for k, v in RULES.items()]}


@app.post("/v1/premium/calculate", response_model=PremiumResponse, dependencies=v1)
def premium(req: PremiumRequest):
    return calculate_premium(req)


@app.post("/v1/premium/endorsement-delta", dependencies=v1)
def premium_delta(req: EndorsementDeltaRequest):
    return endorsement_delta(req)


@app.post("/v1/deductible/calculate", dependencies=v1)
def deductible(req: DeductibleRequest):
    return calculate_deductible(req)


@app.post("/v1/coverage/validate", dependencies=v1)
def coverage(req: CoverageValidationRequest):
    return validate_coverage(req)


@app.post("/v1/eligibility/claim", response_model=ClaimEligibilityResponse, dependencies=v1)
def eligibility(req: ClaimEligibilityRequest):
    return claim_eligibility(req)


@app.post("/v1/claims/calculate", response_model=ClaimCalcResponse, dependencies=v1)
def claim_calc(req: ClaimCalcRequest):
    return calculate_claim(req)


@app.post("/v1/analytics/claims", dependencies=v1)
def analytics(req: AnalyticsRequest):
    return an.analyse(req.claims)


@app.get("/v1/analytics/synthetic", dependencies=v1)
def analytics_synthetic(n: int = Query(500, ge=50, le=5000), seed: int = Query(42)):
    return {"dataset": {"synthetic": True, "size": n, "seed": seed}, **an.analyse(an.synthetic_claims(n, seed))}
