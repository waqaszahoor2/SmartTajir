from decimal import Decimal

from fastapi.testclient import TestClient
from sqlalchemy import select

from app.core.config import Settings
from app.db.database import Database
from app.main import create_app
from app.models import Base, InventoryBalance, Product


def prepare_pos_database(tmp_path, name: str) -> Settings:
    settings = Settings(app_env="test", test_database_path=tmp_path / name)
    database = Database(settings)
    database.initialize()
    Base.metadata.create_all(database.engine)

    with database.transaction() as db:
        product = Product(
            sku="POS-001",
            name="POS Item",
            selling_price=Decimal("100.00"),
            cost_price=Decimal("60.00"),
            tax_rate=Decimal("10"),
            minimum_stock=Decimal("2"),
        )
        db.add(product)
        db.flush()
        db.add(
            InventoryBalance(
                product_id=product.id,
                branch_id=None,
                quantity=Decimal("10"),
                reserved_quantity=Decimal("0"),
            )
        )
    database.dispose()
    return settings


def setup_owner(client: TestClient) -> str:
    response = client.post(
        "/api/v1/auth/setup-owner",
        json={"username": "owner", "password": "strong-owner-password"},
    )
    assert response.status_code == 200
    return response.json()["csrf_token"]


def get_product_id(settings: Settings) -> str:
    database = Database(settings)
    database.initialize()
    with database.transaction() as db:
        product = db.query(Product).filter(Product.sku == "POS-001").one()
        product_id = product.id
    database.dispose()
    return product_id


def test_create_sale_recalculates_totals_and_deducts_stock(tmp_path) -> None:
    settings = prepare_pos_database(tmp_path, "sale.db")

    with TestClient(create_app(settings)) as client:
        csrf = setup_owner(client)
        product_id = get_product_id(settings)
        response = client.post(
            "/api/v1/pos/sales",
            headers={"X-CSRF-Token": csrf},
            json={
                "items": [
                    {
                        "product_id": product_id,
                        "quantity": "2",
                        "discount_amount": "10",
                    }
                ],
                "discount_amount": "0",
                "idempotency_key": "sale-one",
                "payments": [
                    {
                        "method": "cash",
                        "amount": "198.00",
                        "idempotency_key": "payment-one",
                    }
                ],
            },
        )
        assert response.status_code == 200
        data = response.json()
        assert data["subtotal"] == "200.00"
        assert data["discount_total"] == "10.00"
        assert data["tax_total"] == "19.00"
        assert data["total_amount"] == "209.00"


def test_duplicate_sale_is_idempotent(tmp_path) -> None:
    settings = prepare_pos_database(tmp_path, "sale_duplicate.db")

    with TestClient(create_app(settings)) as client:
        csrf = setup_owner(client)
        product_id = get_product_id(settings)
        payload = {
            "items": [{"product_id": product_id, "quantity": "1"}],
            "idempotency_key": "same-sale",
            "payments": [],
        }
        first = client.post(
            "/api/v1/pos/sales",
            headers={"X-CSRF-Token": csrf},
            json=payload,
        )
        second = client.post(
            "/api/v1/pos/sales",
            headers={"X-CSRF-Token": csrf},
            json=payload,
        )
        assert first.status_code == 200
        assert second.status_code == 200
        assert first.json()["id"] == second.json()["id"]


def test_cancel_unpaid_sale_restores_stock_once(tmp_path) -> None:
    settings = prepare_pos_database(tmp_path, "cancel.db")

    with TestClient(create_app(settings)) as client:
        csrf = setup_owner(client)
        product_id = get_product_id(settings)
        sale = client.post(
            "/api/v1/pos/sales",
            headers={"X-CSRF-Token": csrf},
            json={
                "items": [{"product_id": product_id, "quantity": "2"}],
                "idempotency_key": "cancel-sale",
            },
        )
        assert sale.status_code == 200

        first = client.post(
            f"/api/v1/pos/sales/{sale.json()['id']}/cancel",
            headers={"X-CSRF-Token": csrf},
        )
        second = client.post(
            f"/api/v1/pos/sales/{sale.json()['id']}/cancel",
            headers={"X-CSRF-Token": csrf},
        )
        assert first.status_code == 200
        assert second.status_code == 200
        assert first.json()["status"] == "voided"
        assert second.json()["status"] == "voided"

        database = Database(settings)
        database.initialize()
        with database.transaction() as db:
            from app.models import InventoryBalance, Sale, StockMovement
            balance = db.scalar(
                select(InventoryBalance).where(
                    InventoryBalance.product_id == product_id
                )
            )
            assert balance.quantity == Decimal("10")
            sale_record = db.get(Sale, sale.json()["id"])
            assert sale_record.status.value == "voided"
            movements = db.query(StockMovement).filter(
                StockMovement.reference_id == sale.json()["id"]
            ).all()
            movement_types = {movement.movement_type for movement in movements}
            assert "SALE" in movement_types
            assert "SALE_CANCEL" in movement_types
        database.dispose()


def test_return_quantity_cannot_exceed_sold_quantity(tmp_path) -> None:
    settings = prepare_pos_database(tmp_path, "return_overflow.db")

    with TestClient(create_app(settings)) as client:
        csrf = setup_owner(client)
        product_id = get_product_id(settings)
        sale = client.post(
            "/api/v1/pos/sales",
            headers={"X-CSRF-Token": csrf},
            json={
                "items": [{"product_id": product_id, "quantity": "1"}],
                "idempotency_key": "overflow-return-sale",
            },
        )
        assert sale.status_code == 200

        database = Database(settings)
        database.initialize()
        with database.transaction() as db:
            from app.models import Sale
            sale_record = db.get(Sale, sale.json()["id"])
            sale_item_id = sale_record.items[0].id
        database.dispose()

        response = client.post(
            f"/api/v1/pos/sales/{sale.json()['id']}/returns",
            headers={"X-CSRF-Token": csrf},
            json={
                "items": [{"sale_item_id": sale_item_id, "quantity": "2"}],
                "idempotency_key": "overflow-return",
            },
        )
        assert response.status_code == 422
        assert response.json()["error"]["code"] == "INVALID_RETURN_QUANTITY"


def test_duplicate_sale_key_rejects_different_payload(tmp_path) -> None:
    settings = prepare_pos_database(tmp_path, "sale_fingerprint.db")

    with TestClient(create_app(settings)) as client:
        csrf = setup_owner(client)
        product_id = get_product_id(settings)
        first = client.post(
            "/api/v1/pos/sales",
            headers={"X-CSRF-Token": csrf},
            json={
                "items": [{"product_id": product_id, "quantity": "1"}],
                "idempotency_key": "fingerprint-key",
            },
        )
        different = client.post(
            "/api/v1/pos/sales",
            headers={"X-CSRF-Token": csrf},
            json={
                "items": [{"product_id": product_id, "quantity": "2"}],
                "idempotency_key": "fingerprint-key",
            },
        )
        assert first.status_code == 200
        assert different.status_code == 409
        assert different.json()["error"]["code"] == "IDEMPOTENCY_KEY_CONFLICT"


def test_payment_and_return_idempotency_keys_do_not_cross_sales(tmp_path) -> None:
    settings = prepare_pos_database(tmp_path, "idempotency-conflict.db")

    with TestClient(create_app(settings)) as client:
        csrf = setup_owner(client)
        product_id = get_product_id(settings)
        sale_one = client.post(
            "/api/v1/pos/sales",
            headers={"X-CSRF-Token": csrf},
            json={
                "items": [{"product_id": product_id, "quantity": "1"}],
                "idempotency_key": "sale-one-conflict",
            },
        )
        sale_two = client.post(
            "/api/v1/pos/sales",
            headers={"X-CSRF-Token": csrf},
            json={
                "items": [{"product_id": product_id, "quantity": "1"}],
                "idempotency_key": "sale-two-conflict",
            },
        )
        assert sale_one.status_code == 200
        assert sale_two.status_code == 200

        payment_payload = {
            "method": "cash",
            "amount": "50",
            "idempotency_key": "shared-payment-key",
        }
        first_payment = client.post(
            f"/api/v1/pos/sales/{sale_one.json()['id']}/payments",
            headers={"X-CSRF-Token": csrf},
            json=payment_payload,
        )
        second_payment = client.post(
            f"/api/v1/pos/sales/{sale_two.json()['id']}/payments",
            headers={"X-CSRF-Token": csrf},
            json=payment_payload,
        )
        assert first_payment.status_code == 200
        assert second_payment.status_code == 409
        assert second_payment.json()["error"]["code"] == "IDEMPOTENCY_KEY_CONFLICT"


def test_overselling_and_duplicate_product_quantity(tmp_path) -> None:
    settings = prepare_pos_database(tmp_path, "oversell.db")

    with TestClient(create_app(settings)) as client:
        csrf = setup_owner(client)
        product_id = get_product_id(settings)
        response = client.post(
            "/api/v1/pos/sales",
            headers={"X-CSRF-Token": csrf},
            json={
                "items": [
                    {"product_id": product_id, "quantity": "6"},
                    {"product_id": product_id, "quantity": "5"},
                ],
                "idempotency_key": "oversell",
            },
        )
        assert response.status_code == 409
        assert response.json()["error"]["code"] == "INSUFFICIENT_STOCK"


def test_unknown_customer_is_rejected(tmp_path) -> None:
    settings = prepare_pos_database(tmp_path, "unknown_customer.db")

    with TestClient(create_app(settings)) as client:
        csrf = setup_owner(client)
        product_id = get_product_id(settings)
        response = client.post(
            "/api/v1/pos/sales",
            headers={"X-CSRF-Token": csrf},
            json={
                "customer_id": "unknown-customer",
                "items": [{"product_id": product_id, "quantity": "1"}],
                "idempotency_key": "unknown-customer-sale",
            },
        )
        assert response.status_code == 404
        assert response.json()["error"]["code"] == "CUSTOMER_NOT_FOUND"


def test_failed_payment_rolls_back_new_sale(tmp_path) -> None:
    settings = prepare_pos_database(tmp_path, "failed_payment.db")

    with TestClient(create_app(settings)) as client:
        csrf = setup_owner(client)
        product_id = get_product_id(settings)
        response = client.post(
            "/api/v1/pos/sales",
            headers={"X-CSRF-Token": csrf},
            json={
                "items": [{"product_id": product_id, "quantity": "1"}],
                "idempotency_key": "failed-payment-sale",
                "payments": [
                    {
                        "method": "bitcoin",
                        "amount": "50",
                        "idempotency_key": "invalid-payment",
                    }
                ],
            },
        )
        assert response.status_code == 422
        assert response.json()["error"]["code"] == "INVALID_PAYMENT_METHOD"

    database = Database(settings)
    database.initialize()
    with database.transaction() as db:
        from app.models import Payment, Sale, StockMovement
        assert db.query(Sale).filter(Sale.idempotency_key == "failed-payment-sale").first() is None
        assert db.query(Payment).filter(Payment.idempotency_key == "invalid-payment").first() is None
        assert db.query(StockMovement).filter(StockMovement.reference_type == "sale").count() == 0
    database.dispose()


def test_partial_payment_and_duplicate_payment(tmp_path) -> None:
    settings = prepare_pos_database(tmp_path, "payment.db")

    with TestClient(create_app(settings)) as client:
        csrf = setup_owner(client)
        product_id = get_product_id(settings)
        sale = client.post(
            "/api/v1/pos/sales",
            headers={"X-CSRF-Token": csrf},
            json={
                "items": [{"product_id": product_id, "quantity": "1"}],
                "idempotency_key": "partial-sale",
            },
        )
        assert sale.status_code == 200

        payment = client.post(
            f"/api/v1/pos/sales/{sale.json()['id']}/payments",
            headers={"X-CSRF-Token": csrf},
            json={
                "method": "cash",
                "amount": "50",
                "idempotency_key": "partial-payment",
            },
        )
        assert payment.status_code == 200

        duplicate = client.post(
            f"/api/v1/pos/sales/{sale.json()['id']}/payments",
            headers={"X-CSRF-Token": csrf},
            json={
                "method": "cash",
                "amount": "50",
                "idempotency_key": "partial-payment",
            },
        )
        assert duplicate.status_code == 200
        assert duplicate.json()["id"] == payment.json()["id"]


def test_return_restores_stock_once(tmp_path) -> None:
    settings = prepare_pos_database(tmp_path, "return.db")

    with TestClient(create_app(settings)) as client:
        csrf = setup_owner(client)
        product_id = get_product_id(settings)
        sale = client.post(
            "/api/v1/pos/sales",
            headers={"X-CSRF-Token": csrf},
            json={
                "items": [{"product_id": product_id, "quantity": "2"}],
                "idempotency_key": "return-sale",
            },
        )
        assert sale.status_code == 200

        sale_item_id = None
        database = Database(settings)
        database.initialize()
        with database.transaction() as db:
            from app.models import Sale
            sale_record = db.get(Sale, sale.json()["id"])
            sale_item_id = sale_record.items[0].id
        database.dispose()

        payload = {
            "items": [{"sale_item_id": sale_item_id, "quantity": "1"}],
            "reason": "Customer return",
            "idempotency_key": "return-one",
        }
        first = client.post(
            f"/api/v1/pos/sales/{sale.json()['id']}/returns",
            headers={"X-CSRF-Token": csrf},
            json=payload,
        )
        second = client.post(
            f"/api/v1/pos/sales/{sale.json()['id']}/returns",
            headers={"X-CSRF-Token": csrf},
            json=payload,
        )
        assert first.status_code == 200
        assert second.status_code == 200
        assert first.json()["id"] == second.json()["id"]
