import asyncio
from datetime import datetime, timezone

from fastapi.testclient import TestClient
from sqlalchemy.exc import IntegrityError, OperationalError

from app.core.errors import integrity_error_handler, operational_error_handler


def _create_user_and_login(
    client: TestClient,
    owner_csrf: str,
    username: str,
    password: str,
    role: str,
) -> str:
    created = client.post(
        "/api/v1/auth/users",
        headers={"X-CSRF-Token": owner_csrf},
        json={"username": username, "password": password, "role": role},
    )
    assert created.status_code == 200, created.text
    login = client.post(
        "/api/v1/auth/login",
        json={"username": username, "password": password},
    )
    assert login.status_code == 200, login.text
    return login.json()["csrf_token"]


def test_pos_bank_and_ewallet_payments_succeed(owner_client) -> None:
    client, csrf = owner_client
    product = client.post(
        "/api/v1/catalog/products",
        headers={"X-CSRF-Token": csrf},
        json={"sku": "QA-PAY-1", "name": "Pay Test Item", "selling_price": "100.00"},
    ).json()
    client.post(
        f"/api/v1/inventory/adjustments/{product['id']}",
        headers={"X-CSRF-Token": csrf},
        json={"quantity_delta": "10", "reason": "seed", "idempotency_key": "qa-pay-seed"},
    )

    for idx, method in enumerate(("bank", "e-wallet"), start=1):
        sale = client.post(
            "/api/v1/pos/sales",
            headers={"X-CSRF-Token": csrf},
            json={
                "items": [{"product_id": product["id"], "quantity": "1"}],
                "idempotency_key": f"qa-sale-{idx}",
                "payments": [],
            },
        )
        assert sale.status_code == 200
        sale_data = sale.json()
        pay = client.post(
            f"/api/v1/pos/sales/{sale_data['id']}/payments",
            headers={"X-CSRF-Token": csrf},
            json={
                "method": method,
                "amount": sale_data["total_amount"],
                "idempotency_key": f"qa-pay-{idx}",
            },
        )
        assert pay.status_code == 200, pay.text
        assert pay.json()["method"] == method


def test_period_reports_include_profit_methodology(owner_client) -> None:
    client, _ = owner_client
    for period in ("daily", "weekly", "monthly"):
        resp = client.get(f"/api/v1/reports/sales/{period}")
        assert resp.status_code == 200
        assert "profit_methodology" in resp.json()


def test_manager_can_create_and_update_expenses(owner_client) -> None:
    client, owner_csrf = owner_client
    mgr_csrf = _create_user_and_login(
        client, owner_csrf, "qa_mgr_exp", "ManagerPass123!", "Manager"
    )
    created = client.post(
        "/api/v1/expenses",
        headers={"X-CSRF-Token": mgr_csrf},
        json={
            "category": "Supplies",
            "amount": "250.00",
            "description": "Paper rolls",
            "incurred_at": datetime.now(timezone.utc).isoformat(),
        },
    )
    assert created.status_code == 200, created.text
    exp_id = created.json()["id"]

    updated = client.patch(
        f"/api/v1/expenses/{exp_id}",
        headers={"X-CSRF-Token": mgr_csrf},
        json={"amount": "300.00", "description": "Thermal rolls"},
    )
    assert updated.status_code == 200
    assert updated.json()["amount"] == "300.00"

    listed = client.get("/api/v1/expenses?category=Supplies")
    assert listed.status_code == 200
    assert listed.json()["total"] == 1


def test_mutation_origin_enforced_on_logout_and_nlp_posts(owner_client) -> None:
    client, csrf = owner_client
    bad_headers = {"X-CSRF-Token": csrf, "Origin": "https://evil.example"}

    logout_resp = client.post("/api/v1/auth/logout", headers=bad_headers)
    assert logout_resp.status_code == 403
    assert logout_resp.json()["error"]["code"] == "ORIGIN_NOT_ALLOWED"

    nlp_resp = client.post(
        "/api/v1/nlp/products",
        headers=bad_headers,
        json={"sku": "X", "name": "X", "selling_price": "10", "confirmation": True},
    )
    assert nlp_resp.status_code == 403
    assert nlp_resp.json()["error"]["code"] == "ORIGIN_NOT_ALLOWED"


def test_catalog_and_customer_update_paths(owner_client) -> None:
    client, csrf = owner_client
    cat = client.post(
        "/api/v1/catalog/categories",
        headers={"X-CSRF-Token": csrf},
        json={"name": "Snacks"},
    ).json()
    cat_upd = client.patch(
        f"/api/v1/catalog/categories/{cat['id']}",
        headers={"X-CSRF-Token": csrf},
        json={"name": "Dry Snacks", "is_active": True},
    )
    assert cat_upd.status_code == 200
    assert cat_upd.json()["name"] == "Dry Snacks"

    self_parent = client.patch(
        f"/api/v1/catalog/categories/{cat['id']}",
        headers={"X-CSRF-Token": csrf},
        json={"parent_id": cat["id"]},
    )
    assert self_parent.status_code == 422

    prod = client.post(
        "/api/v1/catalog/products",
        headers={"X-CSRF-Token": csrf},
        json={
            "sku": "UPD-1",
            "barcode": "111222333",
            "name": "Chips",
            "selling_price": "50.00",
            "category_id": cat["id"],
        },
    ).json()
    prod_upd = client.patch(
        f"/api/v1/catalog/products/{prod['id']}",
        headers={"X-CSRF-Token": csrf},
        json={"name": "Salted Chips", "selling_price": "60.00"},
    )
    assert prod_upd.status_code == 200
    assert prod_upd.json()["name"] == "Salted Chips"

    cust = client.post(
        "/api/v1/customers",
        headers={"X-CSRF-Token": csrf},
        json={"name": "Sara"},
    ).json()
    cust_upd = client.patch(
        f"/api/v1/customers/{cust['id']}",
        headers={"X-CSRF-Token": csrf},
        json={"phone": "03001112223"},
    )
    assert cust_upd.status_code == 200
    assert cust_upd.json()["phone"] == "03001112223"

    hist = client.get(f"/api/v1/customers/{cust['id']}/purchases")
    assert hist.status_code == 200
    assert hist.json()["total"] == 0


def test_nlp_boundary_low_stock_stock_adjust_and_audit(owner_client) -> None:
    client, csrf = owner_client
    prod = client.post(
        "/api/v1/catalog/products",
        headers={"X-CSRF-Token": csrf},
        json={"sku": "NLP-B1", "name": "Sugar", "selling_price": "150.00", "minimum_stock": "5"},
    ).json()

    low = client.get("/api/v1/nlp/low-stock")
    assert low.status_code == 200
    assert low.json()["ok"] is True

    unconfirmed = client.post(
        "/api/v1/nlp/stock-adjustments",
        headers={"X-CSRF-Token": csrf},
        json={
            "product_id": prod["id"],
            "quantity_delta": "10",
            "reason": "restock",
            "idempotency_key": "nlp-adj-1",
            "confirmation": False,
        },
    )
    assert unconfirmed.status_code == 422
    assert unconfirmed.json()["error"]["code"] == "VALIDATION_ERROR"

    confirmed = client.post(
        "/api/v1/nlp/stock-adjustments",
        headers={"X-CSRF-Token": csrf},
        json={
            "product_id": prod["id"],
            "quantity_delta": "10",
            "reason": "restock",
            "idempotency_key": "nlp-adj-2",
            "confirmation": True,
        },
    )
    assert confirmed.status_code == 200
    assert confirmed.json()["ok"] is True

    stock = client.get(f"/api/v1/nlp/products/{prod['id']}/stock")
    assert stock.status_code == 200
    assert stock.json()["data"]["quantity"] == "10.000"

    audit = client.get("/api/v1/nlp/audit")
    assert audit.status_code == 200
    assert len(audit.json()["items"]) >= 1


def test_sqlalchemy_error_handlers_return_409_on_conflict_and_lock() -> None:
    ie_resp = asyncio.run(
        integrity_error_handler(None, IntegrityError("stmt", {}, Exception("dup")))
    )
    assert ie_resp.status_code == 409

    lock_resp = asyncio.run(
        operational_error_handler(
            None, OperationalError("stmt", {}, Exception("database is locked"))
        )
    )
    assert lock_resp.status_code == 409


def test_nlp_command_endpoint_multilingual_rbac_and_confirmation(owner_client) -> None:
    client, csrf = owner_client

    # English read-only sales report
    r_sales = client.post(
        "/api/v1/nlp/command",
        headers={"X-CSRF-Token": csrf},
        json={"text": "Show today's sales"},
    )
    assert r_sales.status_code == 200
    assert r_sales.json()["ok"] is True
    assert r_sales.json()["data"]["intent"] == "GET_SALES_REPORT"
    assert "revenue" in r_sales.json()["data"]["result"]

    # Roman Urdu low stock
    r_low = client.post(
        "/api/v1/nlp/command",
        headers={"X-CSRF-Token": csrf},
        json={"text": "low stock walay products dikhao"},
    )
    assert r_low.status_code == 200
    assert r_low.json()["ok"] is True
    assert r_low.json()["data"]["intent"] == "GET_LOW_STOCK"

    # Urdu script product stock -> clarification_required
    r_urdu = client.post(
        "/api/v1/nlp/command",
        headers={"X-CSRF-Token": csrf},
        json={"text": "چینی کا اسٹاک دکھاؤ"},
    )
    assert r_urdu.status_code == 200
    assert r_urdu.json()["ok"] is True
    assert r_urdu.json()["data"]["status"] == "clarification_required"

    # Write command -> requires confirmation, does not execute
    r_write = client.post(
        "/api/v1/nlp/command",
        headers={"X-CSRF-Token": csrf},
        json={"text": "stock barhao"},
    )
    assert r_write.status_code == 200
    assert r_write.json()["data"]["status"] == "confirmation_required"
    assert r_write.json()["data"]["requires_confirmation"] is True

    # Unsupported intent -> rejected
    r_unsup = client.post(
        "/api/v1/nlp/command",
        headers={"X-CSRF-Token": csrf},
        json={"text": "change product price"},
    )
    assert r_unsup.status_code == 200
    assert r_unsup.json()["ok"] is False
    assert r_unsup.json()["error"]["code"] == "UNSUPPORTED_INTENT"

    # Employee cannot run GET_SALES_REPORT via NLP
    emp_csrf = _create_user_and_login(
        client, csrf, "qa_nlp_emp", "EmployeePass123!", "Employee"
    )
    r_emp = client.post(
        "/api/v1/nlp/command",
        headers={"X-CSRF-Token": emp_csrf},
        json={"text": "Show today's sales"},
    )
    assert r_emp.status_code == 200
    assert r_emp.json()["ok"] is False
    assert r_emp.json()["error"]["code"] == "FORBIDDEN"
