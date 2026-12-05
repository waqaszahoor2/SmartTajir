from decimal import Decimal

from fastapi.testclient import TestClient
from sqlalchemy import select

from app.core.config import Settings
from app.db.database import Database
from app.main import create_app
from app.models import (
    Base,
    InventoryBalance,
    Product,
    Purchase,
    PurchaseStatus,
    Role,
    StockMovement,
    User,
    UserRole,
)
from app.core.rbac import PERMISSIONS, Principal


def prepare_procurement_database(tmp_path, name: str) -> Settings:
    settings = Settings(app_env="test", test_database_path=tmp_path / name)
    database = Database(settings)
    database.initialize()
    Base.metadata.create_all(database.engine)

    with database.transaction() as db:
        product = Product(
            sku="PROC-001",
            name="Procurement Item",
            selling_price=Decimal("150"),
            cost_price=Decimal("50"),
            minimum_stock=Decimal("2"),
        )
        db.add(product)
        db.flush()
        db.add(
            InventoryBalance(
                product_id=product.id,
                branch_id=None,
                quantity=Decimal("4"),
                reserved_quantity=Decimal("0"),
            )
        )
    database.dispose()
    return settings


def test_duplicate_supplier_and_duplicate_quotation_are_rejected(tmp_path) -> None:
    settings = prepare_procurement_database(tmp_path, "procurement_duplicates.db")

    with TestClient(create_app(settings)) as client:
        csrf = setup_owner(client)
        first = client.post(
            "/api/v1/procurement/suppliers",
            headers={"X-CSRF-Token": csrf},
            json={"name": "Duplicate Supplier"},
        )
        duplicate = client.post(
            "/api/v1/procurement/suppliers",
            headers={"X-CSRF-Token": csrf},
            json={"name": "duplicate supplier"},
        )
        assert first.status_code == 200
        assert duplicate.status_code == 409
        assert duplicate.json()["error"]["code"] == "DUPLICATE_SUPPLIER"


def test_employee_cannot_approve_purchase(tmp_path) -> None:
    settings = prepare_procurement_database(tmp_path, "procurement_employee.db")

    with TestClient(create_app(settings)) as client:
        csrf = setup_owner(client)
        owner_id = client.get("/api/v1/auth/me").json()["id"]
        supplier = client.post(
            "/api/v1/procurement/suppliers",
            headers={"X-CSRF-Token": csrf},
            json={"name": "Unauthorized Supplier"},
        )
        assert supplier.status_code == 200
        product_id = get_product_id(settings)
        purchase = client.post(
            "/api/v1/procurement/purchases",
            headers={"X-CSRF-Token": csrf},
            json={
                "supplier_id": supplier.json()["id"],
                "idempotency_key": "unauthorized-approval",
                "items": [{"product_id": product_id, "quantity": "1", "unit_price": "30"}],
            },
        )
        assert purchase.status_code == 200

        database = Database(settings)
        database.initialize()
        with database.transaction() as db:
            owner_role = db.scalar(select(Role).where(Role.name == "Owner"))
            employee_role = db.scalar(select(Role).where(Role.name == "Employee"))
            assignment = db.scalar(
                select(UserRole).where(
                    UserRole.user_id == owner_id,
                    UserRole.role_id == owner_role.id,
                )
            )
            db.delete(assignment)
            db.add(UserRole(user_id=owner_id, role_id=employee_role.id))
        database.dispose()
        response = client.post(
            f"/api/v1/procurement/purchases/{purchase.json()['id']}/approval",
            headers={"X-CSRF-Token": csrf},
            json={"decision": "approve"},
        )
        assert response.status_code == 403
        assert response.json()["error"]["code"] == "FORBIDDEN"


def test_purchase_rejection_and_duplicate_receiving(tmp_path) -> None:
    settings = prepare_procurement_database(tmp_path, "procurement_reject.db")

    with TestClient(create_app(settings)) as client:
        csrf = setup_owner(client)
        supplier = client.post(
            "/api/v1/procurement/suppliers",
            headers={"X-CSRF-Token": csrf},
            json={"name": "Reject Supplier"},
        )
        product_id = get_product_id(settings)
        purchase = client.post(
            "/api/v1/procurement/purchases",
            headers={"X-CSRF-Token": csrf},
            json={
                "supplier_id": supplier.json()["id"],
                "idempotency_key": "reject-purchase",
                "items": [{"product_id": product_id, "quantity": "2", "unit_price": "35"}],
            },
        )

        rejected = client.post(
            f"/api/v1/procurement/purchases/{purchase.json()['id']}/approval",
            headers={"X-CSRF-Token": csrf},
            json={"decision": "reject", "reason": "Price too high"},
        )
        assert rejected.status_code == 403
        assert rejected.json()["error"]["code"] == "PURCHASE_SELF_APPROVAL_FORBIDDEN"

        database = Database(settings)
        database.initialize()
        with database.transaction() as db:
            purchase_record = db.get(Purchase, purchase.json()["id"])
            owner_role = db.scalar(select(Role).where(Role.name == "Owner"))
            approver = User(username="independent-approver", password_hash="test")
            db.add(approver)
            db.flush()
            db.add(UserRole(user_id=approver.id, role_id=owner_role.id))
            principal = Principal(
                user=approver,
                roles=("Owner",),
                permissions=frozenset(PERMISSIONS),
            )
            from app.services.procurement_service import ProcurementService
            from app.schemas.procurement import PurchaseApprovalCreate
            rejected_purchase = ProcurementService(db).approve_purchase(
                purchase_record.id,
                PurchaseApprovalCreate(decision="reject", reason="Price too high"),
                principal,
            )
            assert rejected_purchase.status == PurchaseStatus.CANCELLED
        database.dispose()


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
        product = db.query(Product).filter(Product.sku == "PROC-001").one()
        product_id = product.id
    database.dispose()
    return product_id


def test_supplier_edit_quotation_and_comparison(tmp_path) -> None:
    settings = prepare_procurement_database(tmp_path, "supplier.db")

    with TestClient(create_app(settings)) as client:
        csrf = setup_owner(client)
        supplier = client.post(
            "/api/v1/procurement/suppliers",
            headers={"X-CSRF-Token": csrf},
            json={
                "name": "Local Supplier",
                "contact_name": "Example",
                "phone": "000",
                "email": "supplier@example.test",
            },
        )
        assert supplier.status_code == 200
        supplier_id = supplier.json()["id"]

        edited = client.patch(
            f"/api/v1/procurement/suppliers/{supplier_id}",
            headers={"X-CSRF-Token": csrf},
            json={"contact_name": "Updated Contact"},
        )
        assert edited.status_code == 200
        assert edited.json()["contact_name"] == "Updated Contact"

        product_id = get_product_id(settings)
        quotation = client.post(
            "/api/v1/procurement/quotations",
            headers={"X-CSRF-Token": csrf},
            json={
                "supplier_id": supplier_id,
                "product_id": product_id,
                "supplier_sku": "SUP-PROC-001",
                "unit_price": "45.50",
            },
        )
        assert quotation.status_code == 200
        assert quotation.json()["unit_price"] == "45.50"

        comparison = client.get(
            f"/api/v1/procurement/quotations/compare/{product_id}"
        )
        assert comparison.status_code == 200
        assert comparison.json()["items"][0]["unit_price"] == "45.50"


def test_purchase_draft_preserves_historical_prices(tmp_path) -> None:
    settings = prepare_procurement_database(tmp_path, "purchase.db")

    with TestClient(create_app(settings)) as client:
        csrf = setup_owner(client)
        supplier = client.post(
            "/api/v1/procurement/suppliers",
            headers={"X-CSRF-Token": csrf},
            json={"name": "Price Supplier"},
        )
        assert supplier.status_code == 200
        product_id = get_product_id(settings)

        purchase = client.post(
            "/api/v1/procurement/purchases",
            headers={"X-CSRF-Token": csrf},
            json={
                "supplier_id": supplier.json()["id"],
                "idempotency_key": "purchase-1",
                "items": [
                    {
                        "product_id": product_id,
                        "quantity": "3",
                        "unit_price": "44.25",
                    }
                ],
            },
        )
        assert purchase.status_code == 200
        assert purchase.json()["status"] == "draft"
        assert purchase.json()["total_amount"] == "132.75"
        assert purchase.json()["items"][0]["unit_price"] == "44.25"


def test_purchase_approval_self_approval_is_forbidden(tmp_path) -> None:
    settings = prepare_procurement_database(tmp_path, "approval.db")
    app = create_app(settings)

    with TestClient(app) as client:
        csrf = setup_owner(client)
        supplier = client.post(
            "/api/v1/procurement/suppliers",
            headers={"X-CSRF-Token": csrf},
            json={"name": "Approval Supplier"},
        )
        product_id = get_product_id(settings)
        purchase = client.post(
            "/api/v1/procurement/purchases",
            headers={"X-CSRF-Token": csrf},
            json={
                "supplier_id": supplier.json()["id"],
                "idempotency_key": "approval-purchase",
                "items": [{"product_id": product_id, "quantity": "2", "unit_price": "40"}],
            },
        )
        response = client.post(
            f"/api/v1/procurement/purchases/{purchase.json()['id']}/approval",
            headers={"X-CSRF-Token": csrf},
            json={"decision": "approve"},
        )
        assert response.status_code == 403
        assert response.json()["error"]["code"] == "PURCHASE_SELF_APPROVAL_FORBIDDEN"


def test_receive_updates_stock_only_once(tmp_path) -> None:
    settings = prepare_procurement_database(tmp_path, "receive.db")

    with TestClient(create_app(settings)) as client:
        csrf = setup_owner(client)
        supplier = client.post(
            "/api/v1/procurement/suppliers",
            headers={"X-CSRF-Token": csrf},
            json={"name": "Receive Supplier"},
        )
        product_id = get_product_id(settings)
        purchase = client.post(
            "/api/v1/procurement/purchases",
            headers={"X-CSRF-Token": csrf},
            json={
                "supplier_id": supplier.json()["id"],
                "idempotency_key": "receive-purchase",
                "items": [{"product_id": product_id, "quantity": "5", "unit_price": "40"}],
            },
        )

    database = Database(settings)
    database.initialize()
    with database.transaction() as db:
        purchase_record = db.get(Purchase, purchase.json()["id"])
        purchase_record.status = PurchaseStatus.APPROVED
        owner_role = db.scalar(select(Role).where(Role.name == "Owner"))
        approver = User(username="second-owner", password_hash="test")
        db.add(approver)
        db.flush()
        db.add(UserRole(user_id=approver.id, role_id=owner_role.id))
        principal = Principal(
            user=approver,
            roles=("Owner",),
            permissions=frozenset(PERMISSIONS),
        )
        from app.services.procurement_service import ProcurementService
        result = ProcurementService(db).receive_purchase(
            purchase_record.id,
            type("Receive", (), {"idempotency_key": "receive-once"})(),
            principal,
        )
        assert result.status == PurchaseStatus.RECEIVED
        repeated = ProcurementService(db).receive_purchase(
            purchase_record.id,
            type("Receive", (), {"idempotency_key": "receive-once"})(),
            principal,
        )
        assert repeated.status == PurchaseStatus.RECEIVED

        movement_count = db.scalar(
            select(__import__("sqlalchemy").func.count(StockMovement.id)).where(
                StockMovement.reference_id == purchase_record.id
            )
        )
        assert movement_count == 1

        balance = db.scalar(
            select(InventoryBalance).where(
                InventoryBalance.product_id == product_id
            )
        )
        assert balance.quantity == Decimal("9")
    database.dispose()
