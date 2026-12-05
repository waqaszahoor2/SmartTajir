from fastapi.testclient import TestClient
from sqlalchemy import select

from app.core.config import Settings
from app.db.database import Database
from app.main import create_app
from app.models import AuditEvent, Base
from app.core.rbac import require_permission
from fastapi import Depends


def prepare_catalog_database(tmp_path, name: str) -> Settings:
    settings = Settings(app_env="test", test_database_path=tmp_path / name)
    database = Database(settings)
    database.initialize()
    Base.metadata.create_all(database.engine)
    database.dispose()
    return settings


def setup_owner(client: TestClient) -> str:
    response = client.post(
        "/api/v1/auth/setup-owner",
        json={"username": "owner", "password": "strong-owner-password"},
    )
    assert response.status_code == 200
    return response.json()["csrf_token"]


def test_create_update_search_and_activate_product(tmp_path) -> None:
    settings = prepare_catalog_database(tmp_path, "catalog.db")

    with TestClient(create_app(settings)) as client:
        csrf = setup_owner(client)
        category = client.post(
            "/api/v1/catalog/categories",
            json={"name": "Beverages", "is_active": True},
            headers={"X-CSRF-Token": csrf},
        )
        assert category.status_code == 200
        category_id = category.json()["id"]

        product = client.post(
            "/api/v1/catalog/products",
            headers={"X-CSRF-Token": csrf},
            json={
                "category_id": category_id,
                "sku": "BEV-001",
                "barcode": "1000000001",
                "name": "Tea",
                "selling_price": "120.50",
                "cost_price": "80.00",
                "tax_rate": "5.00",
                "minimum_stock": "10",
            },
        )
        assert product.status_code == 200
        product_data = product.json()
        product_id = product_data["id"]
        assert product_data["tax_rate"] == "5.00"

        update = client.patch(
            f"/api/v1/catalog/products/{product_id}",
            headers={"X-CSRF-Token": csrf},
            json={"name": "Premium Tea", "is_active": False},
        )
        assert update.status_code == 200
        assert update.json()["name"] == "Premium Tea"
        assert update.json()["is_active"] is False

        search = client.get(
            "/api/v1/catalog/products",
            params={"q": "tea", "category_id": category_id, "page": 1, "page_size": 10},
        )
        assert search.status_code == 200
        assert search.json()["total"] == 1
        assert search.json()["items"][0]["sku"] == "BEV-001"

        retrieve = client.get(f"/api/v1/catalog/products/{product_id}")
        assert retrieve.status_code == 200
        assert retrieve.json()["barcode"] == "1000000001"


def test_duplicate_sku_and_barcode_rejection(tmp_path) -> None:
    settings = prepare_catalog_database(tmp_path, "duplicates.db")

    with TestClient(create_app(settings)) as client:
        csrf = setup_owner(client)
        first = client.post(
            "/api/v1/catalog/products",
            headers={"X-CSRF-Token": csrf},
            json={
                "sku": "SKU-1",
                "barcode": "BAR-1",
                "name": "First",
                "selling_price": "10",
                "cost_price": "5",
            },
        )
        assert first.status_code == 200

        duplicate_sku = client.post(
            "/api/v1/catalog/products",
            headers={"X-CSRF-Token": csrf},
            json={
                "sku": "sku-1",
                "name": "Second",
                "selling_price": "10",
            },
        )
        assert duplicate_sku.status_code == 409
        assert duplicate_sku.json()["error"]["code"] == "DUPLICATE_SKU"

        duplicate_barcode = client.post(
            "/api/v1/catalog/products",
            headers={"X-CSRF-Token": csrf},
            json={
                "sku": "SKU-2",
                "barcode": "bar-1",
                "name": "Third",
                "selling_price": "10",
            },
        )
        assert duplicate_barcode.status_code == 409
        assert duplicate_barcode.json()["error"]["code"] == "DUPLICATE_BARCODE"


def test_catalog_audit_and_rbac(tmp_path) -> None:
    settings = prepare_catalog_database(tmp_path, "catalog_audit.db")

    with TestClient(create_app(settings)) as client:
        csrf = setup_owner(client)
        created = client.post(
            "/api/v1/catalog/products",
            headers={"X-CSRF-Token": csrf},
            json={
                "sku": "AUDIT-1",
                "name": "Audited",
                "selling_price": "25",
            },
        )
        assert created.status_code == 200

    database = Database(settings)
    database.initialize()
    with database.transaction() as db:
        events = db.scalars(
            select(AuditEvent).where(AuditEvent.event_type == "catalog.product.created")
        ).all()
        assert len(events) == 1
    database.dispose()

    app = create_app(settings)

    @app.get(
        "/api/test/catalog",
        dependencies=[Depends(require_permission("catalog.write"))],
    )
    async def catalog_probe() -> dict[str, str]:
        return {"ok": "authorized"}

    with TestClient(app) as client:
        direct = client.get("/api/test/catalog")
        assert direct.status_code == 401
