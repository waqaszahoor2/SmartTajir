from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient
from sqlalchemy import select

from app.core.config import Settings
from app.db.database import Database
from app.main import create_app
from app.models import AuditEvent, Base


def prepare_nlp_database(tmp_path, name: str) -> Settings:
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


def test_nlp_read_services_require_authenticated_session(tmp_path) -> None:
    settings = prepare_nlp_database(tmp_path, "nlp_reads.db")

    with TestClient(create_app(settings)) as client:
        start = (datetime.now(timezone.utc) - timedelta(days=1)).isoformat()
        end = (datetime.now(timezone.utc) + timedelta(days=1)).isoformat()

        unauthenticated = client.get(
            "/api/v1/nlp/sales-report",
            params={"start": start, "end": end},
        )
        assert unauthenticated.status_code == 401

        csrf = setup_owner(client)
        assert csrf
        authorized = client.get(
            "/api/v1/nlp/sales-report",
            params={"start": start, "end": end},
        )
        assert authorized.status_code == 200
        assert authorized.json()["ok"] is True


def test_nlp_sensitive_write_requires_confirmation(tmp_path) -> None:
    settings = prepare_nlp_database(tmp_path, "nlp_confirmation.db")

    with TestClient(create_app(settings)) as client:
        csrf = setup_owner(client)
        response = client.post(
            "/api/v1/nlp/products",
            headers={"X-CSRF-Token": csrf},
            json={
                "sku": "NLP-001",
                "name": "NLP Product",
                "selling_price": "50",
                "confirmation": False,
            },
        )
        assert response.status_code == 422


def test_nlp_write_is_confirmed_validated_and_audited(tmp_path) -> None:
    settings = prepare_nlp_database(tmp_path, "nlp_write.db")

    with TestClient(create_app(settings)) as client:
        csrf = setup_owner(client)
        response = client.post(
            "/api/v1/nlp/products",
            headers={"X-CSRF-Token": csrf},
            json={
                "sku": "NLP-002",
                "name": "Confirmed NLP Product",
                "selling_price": "75.50",
                "cost_price": "40",
                "tax_rate": "5",
                "minimum_stock": "3",
                "confirmation": True,
            },
        )
        assert response.status_code == 200
        assert response.json()["ok"] is True
        assert response.json()["data"]["sku"] == "NLP-002"

    database = Database(settings)
    database.initialize()
    with database.transaction() as db:
        events = db.scalars(
            select(AuditEvent).where(
                AuditEvent.event_type == "nlp.catalog.product.created"
            )
        ).all()
        assert len(events) == 1
        assert events[0].actor_user_id is not None
    database.dispose()


def test_nlp_structured_error_contract(tmp_path) -> None:
    settings = prepare_nlp_database(tmp_path, "nlp_errors.db")

    with TestClient(create_app(settings)) as client:
        csrf = setup_owner(client)
        response = client.get(
            "/api/v1/nlp/products/does-not-exist/stock",
        )
        del csrf
        assert response.status_code == 200
        assert response.json()["ok"] is False
        assert response.json()["error"]["code"] == "PRODUCT_NOT_FOUND"
