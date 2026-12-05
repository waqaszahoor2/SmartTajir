from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text

from app.core.config import Settings
from app.db.database import Database, DatabaseUnavailableError
from app.main import create_app


def test_lifespan_startup_and_shutdown(test_settings: Settings) -> None:
    app = create_app(test_settings)
    with TestClient(app) as client:
        response = client.get("/api/v1/health")
        assert response.status_code == 200
        assert response.json() == {"status": "ok"}


def test_database_health_endpoint(client: TestClient) -> None:
    response = client.get("/api/v1/database/health")
    assert response.status_code == 200
    assert response.json()["status"] == "ok"
    assert response.json()["foreign_keys"] == "enabled"


def test_missing_optional_database_path_uses_private_app_data(
    monkeypatch,
) -> None:
    monkeypatch.setenv("LOCALAPPDATA", "C:\\Users\\Test\\AppData\\Local")
    settings = Settings(app_env="production")
    assert settings.effective_database_path.name == "smart_tajir.db"
    assert settings.effective_database_path.parent.name == "SMART_TAJIR"


def test_invalid_database_busy_timeout_is_rejected() -> None:
    with pytest.raises(Exception):
        Settings(app_env="test", database_busy_timeout_ms=1)


def test_connection_survives_app_restart(tmp_path) -> None:
    path = tmp_path / "restart.db"
    settings = Settings(app_env="test", test_database_path=path)

    first = Database(settings)
    first.initialize()
    from app.models import Base
    Base.metadata.create_all(first.engine)
    with first.transaction() as db:
        db.execute(text("CREATE TABLE restart_marker (id INTEGER PRIMARY KEY)"))
        db.execute(text("INSERT INTO restart_marker (id) VALUES (7)"))
    first.dispose()

    second = Database(settings)
    second.initialize()
    with second.transaction() as db:
        value = db.execute(text("SELECT id FROM restart_marker")).scalar_one()
    assert value == 7
    second.dispose()


def test_production_database_rejects_a_second_backend_process(tmp_path) -> None:
    settings = Settings(
        app_env="production",
        database_path=tmp_path / "single-process.db",
    )
    first = Database(settings)
    first.initialize()
    second = Database(settings)

    with pytest.raises(DatabaseUnavailableError, match="Another backend process"):
        second.initialize()

    first.dispose(release_instance_lock=False)
    with pytest.raises(DatabaseUnavailableError, match="Another backend process"):
        second.initialize()

    first.dispose()
    second.initialize()
    second.dispose()


def test_concurrent_database_writers_use_busy_timeout(tmp_path) -> None:
    path = tmp_path / "concurrent.db"
    settings = Settings(
        app_env="test",
        test_database_path=path,
        database_busy_timeout_ms=5000,
    )
    database = Database(settings)
    database.initialize()
    from app.models import Base
    Base.metadata.create_all(database.engine)

    def insert(index: int) -> None:
        local = Database(settings)
        local.initialize()
        with local.transaction() as db:
            db.execute(
                text("CREATE TABLE IF NOT EXISTS writer_test (id INTEGER PRIMARY KEY)")
            )
            db.execute(
                text("INSERT OR IGNORE INTO writer_test (id) VALUES (:id)"),
                {"id": index},
            )
        local.dispose()

    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(insert, range(12)))

    with database.transaction() as db:
        count = db.execute(text("SELECT COUNT(*) FROM writer_test")).scalar_one()
    assert count == 12
    database.dispose()
