from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal

import pytest
from sqlalchemy import select

from app.core.rbac import PERMISSIONS, ensure_rbac
from app.core.rbac import Principal
from app.db.database import Database
from app.models import (
    Base,
    InventoryBalance,
    Product,
    StockMovement,
    User,
)
from app.services.inventory_service import InventoryService
from app.core.config import Settings


def test_inventory_balance_list_exposes_live_catalog_stock(owner_client) -> None:
    client, csrf_token = owner_client
    product = client.post(
        "/api/v1/catalog/products",
        headers={"X-CSRF-Token": csrf_token},
        json={
            "sku": "BAL-001",
            "name": "Balance Item",
            "selling_price": "12.50",
            "minimum_stock": "4",
        },
    )
    assert product.status_code == 200

    response = client.get("/api/v1/inventory/balances")

    assert response.status_code == 200
    assert response.json()["items"] == [
        {
            "product_id": product.json()["id"],
            "name": "Balance Item",
            "sku": "BAL-001",
            "quantity": "0.000",
            "minimum_stock": "4.000",
            "low_stock": True,
        }
    ]


def prepare_inventory_database(tmp_path, name: str) -> tuple[Settings, Database, Principal]:
    settings = Settings(app_env="test", test_database_path=tmp_path / name)
    database = Database(settings)
    database.initialize()
    Base.metadata.create_all(database.engine)

    with database.transaction() as db:
        roles = ensure_rbac(db)
        user = User(username="inventory-owner", password_hash="test-only")
        db.add(user)
        db.flush()
        from app.models import UserRole
        db.add(UserRole(user_id=user.id, role_id=roles["Owner"].id))
        principal = Principal(
            user=user,
            roles=("Owner",),
            permissions=frozenset(PERMISSIONS),
        )
        product = Product(
            sku="INV-001",
            name="Inventory Item",
            selling_price=Decimal("120"),
            cost_price=Decimal("80"),
            tax_rate=Decimal("0"),
            minimum_stock=Decimal("5"),
        )
        db.add(product)
        db.flush()
        db.add(
            InventoryBalance(
                product_id=product.id,
                branch_id=None,
                quantity=Decimal("0"),
                reserved_quantity=Decimal("0"),
            )
        )
    return settings, database, principal


def test_stock_adjustment_movement_and_valuation(tmp_path) -> None:
    _, database, principal = prepare_inventory_database(tmp_path, "inventory.db")

    with database.transaction() as db:
        product = db.scalar(select(Product).where(Product.sku == "INV-001"))
        balance, movement = InventoryService(db).adjust(
            product.id,
            Decimal("10"),
            "Opening stock",
            "opening-stock-1",
            "ADJUSTMENT",
            principal,
        )
        assert balance.quantity == Decimal("10")
        assert movement is not None

        balance, duplicate = InventoryService(db).adjust(
            product.id,
            Decimal("10"),
            "Opening stock",
            "opening-stock-1",
            "ADJUSTMENT",
            principal,
        )
        assert balance.quantity == Decimal("10")
        assert duplicate is not None

        movements = db.scalars(select(StockMovement).where(StockMovement.product_id == product.id)).all()
        assert len(movements) == 1
        valuation = InventoryService(db).valuation()
        assert valuation == Decimal("800")

    database.dispose()


def test_negative_stock_and_rollback(tmp_path) -> None:
    _, database, principal = prepare_inventory_database(tmp_path, "negative.db")

    with pytest.raises(Exception) as exc:
        with database.transaction() as db:
            product = db.scalar(select(Product).where(Product.sku == "INV-001"))
            InventoryService(db).adjust(
                product.id,
                Decimal("-1"),
                "Negative check",
                "negative-check-1",
                "CORRECTION",
                principal,
            )
    assert getattr(exc.value, "code", None) == "INSUFFICIENT_STOCK"

    with database.transaction() as db:
        product = db.scalar(select(Product).where(Product.sku == "INV-001"))
        balance = db.scalar(
            select(InventoryBalance).where(InventoryBalance.product_id == product.id)
        )
        movements = db.scalars(
            select(StockMovement).where(StockMovement.product_id == product.id)
        ).all()
        assert balance is not None
        assert balance.quantity == Decimal("0")
        assert movements == []
    database.dispose()


def test_reconciliation_history_low_stock(tmp_path) -> None:
    _, database, principal = prepare_inventory_database(tmp_path, "reconcile.db")

    with database.transaction() as db:
        product = db.scalar(select(Product).where(Product.sku == "INV-001"))
        balance, movement = InventoryService(db).reconcile(
            product.id,
            Decimal("3"),
            "Physical count",
            "reconcile-1",
            principal,
        )
        assert balance.quantity == Decimal("3")
        assert movement is not None
        assert movement.quantity_delta == Decimal("3")

        history = InventoryService(db).history(product.id)
        assert len(history) == 1
        low = InventoryService(db).low_stock()
        assert product.id in [item.id for item in low]
    database.dispose()


def test_concurrent_adjustments_consistency(tmp_path) -> None:
    _, database, principal = prepare_inventory_database(tmp_path, "concurrent.db")

    with database.transaction() as db:
        product = db.scalar(select(Product).where(Product.sku == "INV-001"))
        product_id = product.id

    def add_one(index: int) -> None:
        with database.transaction() as db:
            InventoryService(db).adjust(
                product_id,
                Decimal("1"),
                "Concurrent adjustment",
                f"concurrent-{index}",
                "ADJUSTMENT",
                principal,
            )

    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(add_one, range(20)))

    with database.transaction() as db:
        balance = db.scalar(
            select(InventoryBalance).where(InventoryBalance.product_id == product_id)
        )
        movements = db.scalars(
            select(StockMovement).where(StockMovement.product_id == product_id)
        ).all()
        assert balance.quantity == Decimal("20")
        assert sum((movement.quantity_delta for movement in movements), Decimal("0")) == balance.quantity
    database.dispose()


def test_duplicate_idempotency_across_different_product(tmp_path) -> None:
    _, database, principal = prepare_inventory_database(tmp_path, "idempotency.db")

    with database.transaction() as db:
        first = db.scalar(select(Product).where(Product.sku == "INV-001"))
        InventoryService(db).adjust(
            first.id,
            Decimal("2"),
            "First",
            "shared-key",
            "ADJUSTMENT",
            principal,
        )
        second = Product(
            sku="INV-002",
            name="Second",
            selling_price=Decimal("10"),
            cost_price=Decimal("5"),
        )
        db.add(second)
        db.flush()

        with pytest.raises(Exception) as exc:
            InventoryService(db).adjust(
                second.id,
                Decimal("1"),
                "Second",
                "shared-key",
                "ADJUSTMENT",
                principal,
            )
        assert getattr(exc.value, "code", None) == "IDEMPOTENCY_KEY_CONFLICT"
    database.dispose()
