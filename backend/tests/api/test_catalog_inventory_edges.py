from decimal import Decimal

from sqlalchemy import select

from app.db.database import Database
from app.models import (
    InventoryBalance,
    StockMovement,
)


def test_invalid_product_values_are_rejected(owner_client) -> None:
    client, csrf = owner_client

    cases = [
        {
            "sku": "INVALID-NEG",
            "name": "Negative price",
            "selling_price": "-1",
        },
        {
            "sku": "INVALID-TAX",
            "name": "Invalid tax",
            "selling_price": "10",
            "tax_rate": "101",
        },
        {
            "sku": "INVALID-STOCK",
            "name": "Invalid stock",
            "selling_price": "10",
            "minimum_stock": "-1",
        },
        {
            "name": "Missing SKU",
            "selling_price": "10",
        },
    ]

    for payload in cases:
        response = client.post(
            "/api/v1/catalog/products",
            headers={"X-CSRF-Token": csrf},
            json=payload,
        )
        assert response.status_code == 422


def test_category_pagination_search_and_product_deactivation(
    owner_client,
    test_settings,
) -> None:
    client, csrf = owner_client

    category = client.post(
        "/api/v1/catalog/categories",
        headers={"X-CSRF-Token": csrf},
        json={"name": "Testing Category", "is_active": True},
    )
    assert category.status_code == 200

    for index in range(3):
        response = client.post(
            "/api/v1/catalog/products",
            headers={"X-CSRF-Token": csrf},
            json={
                "category_id": category.json()["id"],
                "sku": f"EDGE-{index}",
                "name": f"Edge Product {index}",
                "selling_price": "20",
                "cost_price": "10",
                "minimum_stock": "2",
                "is_active": True,
            },
        )
        assert response.status_code == 200

    search = client.get(
        "/api/v1/catalog/products",
        params={
            "q": "edge",
            "category_id": category.json()["id"],
            "page": 1,
            "page_size": 2,
        },
    )
    assert search.status_code == 200
    assert search.json()["total"] == 3
    assert len(search.json()["items"]) == 2

    product_id = search.json()["items"][0]["id"]
    deactivated = client.patch(
        f"/api/v1/catalog/products/{product_id}",
        headers={"X-CSRF-Token": csrf},
        json={"is_active": False},
    )
    assert deactivated.status_code == 200
    assert deactivated.json()["is_active"] is False

    active_only = client.get(
        "/api/v1/catalog/products",
        params={"is_active": "true", "category_id": category.json()["id"]},
    )
    assert active_only.status_code == 200
    assert active_only.json()["total"] == 2


def test_failed_adjustment_creates_no_movement_or_balance_change(
    owner_client,
    test_settings,
) -> None:
    client, csrf = owner_client

    product = client.post(
        "/api/v1/catalog/products",
        headers={"X-CSRF-Token": csrf},
        json={
            "sku": "ROLLBACK-001",
            "name": "Rollback Product",
            "selling_price": "15",
            "cost_price": "8",
        },
    )
    assert product.status_code == 200
    product_id = product.json()["id"]

    failed = client.post(
        f"/api/v1/inventory/adjustments/{product_id}",
        headers={"X-CSRF-Token": csrf},
        json={
            "quantity_delta": "-1",
            "reason": "Negative stock test",
            "idempotency_key": "rollback-adjustment",
        },
    )
    assert failed.status_code == 409
    assert failed.json()["error"]["code"] == "INSUFFICIENT_STOCK"

    database = Database(test_settings)
    database.initialize()
    with database.transaction() as db:
        balance = db.scalar(
            select(InventoryBalance).where(
                InventoryBalance.product_id == product_id
            )
        )
        movements = db.scalars(
            select(StockMovement).where(
                StockMovement.product_id == product_id
            )
        ).all()
        assert balance is None or balance.quantity == Decimal("0")
        assert movements == []
    database.dispose()


def test_duplicate_adjustment_key_is_not_processed_twice(
    owner_client,
    test_settings,
) -> None:
    client, csrf = owner_client

    product = client.post(
        "/api/v1/catalog/products",
        headers={"X-CSRF-Token": csrf},
        json={
            "sku": "DUP-ADJUST-001",
            "name": "Duplicate Adjustment",
            "selling_price": "20",
            "cost_price": "10",
        },
    )
    assert product.status_code == 200
    product_id = product.json()["id"]

    payload = {
        "quantity_delta": "5",
        "reason": "Opening inventory",
        "idempotency_key": "duplicate-opening-stock",
    }
    first = client.post(
        f"/api/v1/inventory/adjustments/{product_id}",
        headers={"X-CSRF-Token": csrf},
        json=payload,
    )
    second = client.post(
        f"/api/v1/inventory/adjustments/{product_id}",
        headers={"X-CSRF-Token": csrf},
        json=payload,
    )
    assert first.status_code == 200
    assert second.status_code == 200
    assert second.json()["quantity"] == "5.000"

    database = Database(test_settings)
    database.initialize()
    with database.transaction() as db:
        movements = db.scalars(
            select(StockMovement).where(
                StockMovement.product_id == product_id
            )
        ).all()
        assert len(movements) == 1
    database.dispose()


def test_low_stock_and_valuation_are_consistent(owner_client) -> None:
    client, csrf = owner_client

    product = client.post(
        "/api/v1/catalog/products",
        headers={"X-CSRF-Token": csrf},
        json={
            "sku": "LOW-VALUE-001",
            "name": "Low Value",
            "selling_price": "30",
            "cost_price": "12",
            "minimum_stock": "5",
        },
    )
    assert product.status_code == 200
    product_id = product.json()["id"]

    adjustment = client.post(
        f"/api/v1/inventory/adjustments/{product_id}",
        headers={"X-CSRF-Token": csrf},
        json={
            "quantity_delta": "3",
            "reason": "Initial stock",
            "idempotency_key": "low-value-opening",
        },
    )
    assert adjustment.status_code == 200

    low = client.get("/api/v1/inventory/low-stock")
    assert low.status_code == 200
    assert product_id in {item["product_id"] for item in low.json()["items"]}

    valuation = client.get("/api/v1/inventory/valuation")
    assert valuation.status_code == 200
    assert Decimal(valuation.json()["valuation"]) == Decimal("36")
