from pathlib import Path

from app.core.config import Settings


def test_sql_injection_login_payload_is_not_authenticated(owner_client) -> None:
    client, _ = owner_client
    response = client.post(
        "/api/v1/auth/login",
        json={
            "username": "' OR 1=1 --",
            "password": "anything",
        },
    )
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "INVALID_CREDENTIALS"


def test_sensitive_mutation_requires_csrf(owner_client) -> None:
    client, _ = owner_client
    response = client.post(
        "/api/v1/catalog/products",
        json={
            "sku": "NO-CSRF",
            "name": "No CSRF",
            "selling_price": "10",
        },
    )
    assert response.status_code == 403
    assert response.json()["error"]["code"] == "CSRF_VALIDATION_FAILED"


def test_current_user_response_never_exposes_secrets(owner_client) -> None:
    client, _ = owner_client
    response = client.get("/api/v1/auth/me")
    payload = response.json()
    assert response.status_code == 200
    serialized = str(payload).lower()
    assert "password_hash" not in serialized
    assert "session_token" not in serialized
    assert "csrf" not in serialized


def test_nlp_response_never_exposes_sqlalchemy_or_sql(
    owner_client,
) -> None:
    client, _ = owner_client
    response = client.get(
        "/api/v1/nlp/products/missing-product/stock"
    )
    assert response.status_code == 200
    serialized = str(response.json()).lower()
    assert "sqlalchemy" not in serialized
    assert "select " not in serialized
    assert "sqlite" not in serialized


def test_restore_path_traversal_is_rejected(
    test_settings: Settings,
    tmp_path: Path,
    owner_client,
) -> None:
    client, csrf = owner_client
    response = client.post(
        "/api/v1/backups/../../outside.stajir/restore-target",
        headers={"X-CSRF-Token": csrf},
        json={"target_path": str(tmp_path / "restored.db")},
    )
    assert response.status_code in (400, 404)
