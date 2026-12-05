from fastapi.testclient import TestClient

from app.db.database import Database


def test_database_fixture_is_isolated(test_database: Database) -> None:
    assert test_database.health()["status"] == "ok"


def test_client_fixture_health(client: TestClient) -> None:
    response = client.get("/api/v1/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


def test_owner_fixture_creates_owner(owner_client) -> None:
    client, csrf_token = owner_client
    assert csrf_token
    me = client.get("/api/v1/auth/me")
    assert me.status_code == 200
    assert me.json()["username"] == "owner"
