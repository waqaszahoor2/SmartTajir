from concurrent.futures import ThreadPoolExecutor

import pytest
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from app.core.config import Settings
from app.db.database import Database


def test_database_connection_and_health(tmp_path) -> None:
    settings = Settings(app_env="test", test_database_path=tmp_path / "connection.db")
    database = Database(settings)

    database.initialize()
    health = database.health()

    assert health["status"] == "ok"
    assert health["foreign_keys"] == "enabled"
    database.dispose()


def test_foreign_keys_are_enforced(tmp_path) -> None:
    settings = Settings(app_env="test", test_database_path=tmp_path / "foreign.db")
    database = Database(settings)
    database.initialize()

    with database.transaction() as session:
        session.execute(text("CREATE TABLE parent (id INTEGER PRIMARY KEY)"))
        session.execute(
            text(
                "CREATE TABLE child (id INTEGER PRIMARY KEY, "
                "parent_id INTEGER NOT NULL REFERENCES parent(id))"
            )
        )

    with pytest.raises(IntegrityError):
        with database.transaction() as session:
            session.execute(text("INSERT INTO child (id, parent_id) VALUES (1, 999)"))

    database.dispose()


def test_transaction_rolls_back(tmp_path) -> None:
    settings = Settings(app_env="test", test_database_path=tmp_path / "rollback.db")
    database = Database(settings)
    database.initialize()

    with database.transaction() as session:
        session.execute(text("CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT)"))

    with pytest.raises(RuntimeError):
        with database.transaction() as session:
            session.execute(text("INSERT INTO items (id, name) VALUES (1, 'one')"))
            raise RuntimeError("forced rollback")

    with database.transaction() as session:
        count = session.execute(text("SELECT COUNT(*) FROM items")).scalar_one()

    assert count == 0
    database.dispose()


def test_database_persists_after_restart(tmp_path) -> None:
    path = tmp_path / "persistent.db"
    first = Database(Settings(app_env="test", test_database_path=path))
    first.initialize()

    with first.transaction() as session:
        session.execute(text("CREATE TABLE saved (id INTEGER PRIMARY KEY)"))
        session.execute(text("INSERT INTO saved (id) VALUES (42)"))
    first.dispose()

    second = Database(Settings(app_env="test", test_database_path=path))
    second.initialize()
    with second.transaction() as session:
        value = session.execute(text("SELECT id FROM saved")).scalar_one()
    second.dispose()

    assert value == 42


def test_concurrent_write_and_busy_timeout(tmp_path) -> None:
    path = tmp_path / "concurrent.db"
    database = Database(
        Settings(
            app_env="test",
            test_database_path=path,
            database_busy_timeout_ms=5000,
        )
    )
    database.initialize()

    with database.transaction() as session:
        session.execute(text("CREATE TABLE counters (id INTEGER PRIMARY KEY)"))

    def insert(id_value: int) -> None:
        local = Database(
            Settings(app_env="test", test_database_path=path, database_busy_timeout_ms=5000)
        )
        local.initialize()
        with local.transaction() as session:
            session.execute(text("INSERT INTO counters (id) VALUES (:id)"), {"id": id_value})
        local.dispose()

    with ThreadPoolExecutor(max_workers=4) as pool:
        futures = [pool.submit(insert, id_value) for id_value in range(20)]
        for future in futures:
            future.result(timeout=10)

    with database.transaction() as session:
        count = session.execute(text("SELECT COUNT(*) FROM counters")).scalar_one()

    assert count == 20
    database.dispose()
