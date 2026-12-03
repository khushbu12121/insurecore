import pytest
from fastapi.testclient import TestClient

from app.main import app

H = {"x-api-key": "dev-engine-key"}


@pytest.fixture
def client():
    return TestClient(app)


@pytest.fixture
def motor_req():
    return {
        "category": "MOTOR", "base_premium": "4500.00", "sum_insured": "600000.00", "min_sum_insured": "100000.00",
        "max_sum_insured": "2500000.00", "term_months": 12, "coverages": [{"code": "OWN_DAMAGE", "loading_pct": "0"}, {"code": "THEFT", "loading_pct": "5"}],
        "insured_age": 35, "risk_factors": {"claims_last_3y": 0, "vehicle_age": 3},
    }
