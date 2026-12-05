from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.db.database import Database
from app.main import create_app
from app.models import Base


@pytest.fixture
def test_settings(tmp_path: Path) -> Settings:
    return Settings(
        app_env="test",
        test_database_path=tmp_path / "smart_tajir_test.db",
        backup_dir=tmp_path / "backups",
        backup_key_file=tmp_path / "backup.key",
        backup_retention_count=3,
    )


@pytest.fixture
def test_database(test_settings: Settings) -> Iterator[Database]:
    database = Database(test_settings)
    database.initialize()
    Base.metadata.create_all(database.engine)
    try:
        yield database
    finally:
        database.dispose()


@pytest.fixture
def app(test_settings: Settings, test_database: Database):
    del test_database
    return create_app(test_settings)


@pytest.fixture
def client(app) -> Iterator[TestClient]:
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture
def owner_client(client: TestClient) -> Iterator[tuple[TestClient, str]]:
    response = client.post(
        "/api/v1/auth/setup-owner",
        json={
            "username": "owner",
            "password": "strong-owner-password",
        },
    )
    assert response.status_code == 200
    yield client, response.json()["csrf_token"]
