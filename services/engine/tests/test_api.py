from tests.conftest import H


def test_health(client):
    assert client.get("/health").json()["status"] == "ok"


def test_api_key_required(client, motor_req):
    assert client.post("/v1/premium/calculate", json=motor_req).status_code == 401
    assert client.post("/v1/premium/calculate", json=motor_req, headers={"x-api-key": "wrong"}).status_code == 401


def test_premium_endpoint(client, motor_req):
    r = client.post("/v1/premium/calculate", json=motor_req, headers=H)
    assert r.status_code == 200 and r.json()["gross_premium"] == "16254.50"
    assert r.headers["x-request-id"]


def test_invalid_input_meaningful_error(client, motor_req):
    r = client.post("/v1/premium/calculate", json={**motor_req, "insured_age": 12, "category": "BOAT"}, headers=H)
    assert r.status_code == 422
    fields = {e["field"] for e in r.json()["detail"]}
    assert {"insured_age", "category"} <= fields


def test_rule_violation_422(client, motor_req):
    r = client.post("/v1/premium/calculate", json={**motor_req, "sum_insured": "1.00"}, headers=H)
    assert r.status_code == 422 and r.json()["code"] == "RULE_VIOLATION"


def test_rules_listing(client):
    r = client.get("/v1/rules", headers=H).json()
    assert r["default"] == "2026.1" and {v["version"] for v in r["versions"]} == {"2025.1", "2026.1"}


def test_eligibility_endpoint(client):
    body = {"policy_status": "ACTIVE", "effective_date": "2026-01-01", "expiry_date": "2026-12-31", "incident_date": "2026-03-01", "submission_date": "2026-03-02",
            "category": "THEFT", "allowed_categories": ["THEFT"], "claimed_amount": "1000.00", "sum_insured": "5000.00"}
    assert client.post("/v1/eligibility/claim", json=body, headers=H).json()["eligible"] is True


def test_synthetic_analytics(client):
    r = client.get("/v1/analytics/synthetic?n=300", headers=H)
    assert r.status_code == 200
    d = r.json()
    assert d["dataset"]["synthetic"] and d["volumes"]["total"] == 300
    assert "Decision-support" in d["disclaimer"]


def test_synthetic_bounds(client):
    assert client.get("/v1/analytics/synthetic?n=10", headers=H).status_code == 422
