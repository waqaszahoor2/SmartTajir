from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from alembic.runtime.migration import MigrationContext
from alembic.autogenerate import compare_metadata
from sqlalchemy import inspect, text

from app.core.config import Settings
from app.db.database import Database
from app.models import Base


def alembic_config() -> Config:
    return Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))


def test_fresh_database_creation(monkeypatch, tmp_path) -> None:
    database_path = tmp_path / "fresh.db"
    monkeypatch.setenv("APP_ENV", "test")
    monkeypatch.setenv("TEST_DATABASE_PATH", str(database_path))

    command.upgrade(alembic_config(), "head")

    database = Database(Settings(app_env="test", test_database_path=database_path))
    database.initialize()
    tables = set(inspect(database.engine).get_table_names())
    assert "users" in tables
    assert "sales" in tables
    assert "purchases" in tables
    assert len(tables - {"alembic_version"}) == 27
    database.dispose()


def test_upgrade_persistence_and_safe_downgrade(monkeypatch, tmp_path) -> None:
    database_path = tmp_path / "upgrade.db"
    monkeypatch.setenv("APP_ENV", "test")
    monkeypatch.setenv("TEST_DATABASE_PATH", str(database_path))
    config = alembic_config()

    command.upgrade(config, "head")

    database = Database(Settings(app_env="test", test_database_path=database_path))
    database.initialize()
    with database.transaction() as session:
        session.execute(
            text(
                "INSERT INTO business_settings "
                "(id, branch_id, key, value, updated_at) "
                "VALUES ('setting-1', NULL, 'currency', 'PKR', "
                "CURRENT_TIMESTAMP)"
            )
        )
    database.dispose()

    with pytest.raises(RuntimeError, match="SAFE DOWNGRADE REFUSED"):
        command.downgrade(config, "base")

    database = Database(Settings(app_env="test", test_database_path=database_path))
    database.initialize()
    with database.transaction() as session:
        value = session.execute(
            text("SELECT value FROM business_settings WHERE key = 'currency'")
        ).scalar_one()
        assert value == "PKR"
    database.dispose()


def test_database_compatibility(monkeypatch, tmp_path) -> None:
    database_path = tmp_path / "compatibility.db"
    monkeypatch.setenv("APP_ENV", "test")
    monkeypatch.setenv("TEST_DATABASE_PATH", str(database_path))

    command.upgrade(alembic_config(), "head")

    database = Database(Settings(app_env="test", test_database_path=database_path))
    database.initialize()
    with database.engine.connect() as connection:
        context = MigrationContext.configure(connection)
        changes = compare_metadata(context, Base.metadata)

    assert changes == []
    database.dispose()


def test_schema_change_detection(monkeypatch, tmp_path) -> None:
    database_path = tmp_path / "detection.db"
    monkeypatch.setenv("APP_ENV", "test")
    monkeypatch.setenv("TEST_DATABASE_PATH", str(database_path))

    command.upgrade(alembic_config(), "head")

    database = Database(Settings(app_env="test", test_database_path=database_path))
    database.initialize()
    with database.transaction() as session:
        session.execute(text("CREATE TABLE unexpected_schema_marker (id INTEGER PRIMARY KEY)"))

    with database.engine.connect() as connection:
        context = MigrationContext.configure(connection)
        changes = compare_metadata(context, Base.metadata)

    removed_table_names = [
        operation[1].name
        for operation in changes
        if isinstance(operation, tuple)
        and operation
        and operation[0] == "remove_table"
        and getattr(operation[1], "name", None)
    ]
    assert "unexpected_schema_marker" in removed_table_names
    database.dispose()
