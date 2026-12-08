import json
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
    assert "legacy_procurement_archive" in tables
    assert not {
        "suppliers",
        "supplier_quotations",
        "purchases",
        "purchase_items",
        "purchase_approvals",
    } & tables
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


def test_procurement_rows_are_archived_before_legacy_tables_are_removed(
    monkeypatch,
    tmp_path,
) -> None:
    database_path = tmp_path / "procurement_archive.db"
    monkeypatch.setenv("APP_ENV", "test")
    monkeypatch.setenv("TEST_DATABASE_PATH", str(database_path))
    config = alembic_config()
    command.upgrade(config, "8cfb3b564c00")

    database = Database(Settings(app_env="test", test_database_path=database_path))
    database.initialize()
    with database.transaction() as session:
        session.execute(
            text(
                "INSERT INTO users "
                "(id, branch_id, username, password_hash, status, is_active, "
                "created_at, updated_at) VALUES "
                "('history-user', NULL, 'history-user', 'unused', 'ACTIVE', "
                "1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)"
            )
        )
        session.execute(
            text(
                "INSERT INTO products "
                "(id, branch_id, category_id, sku, name, selling_price, "
                "cost_price, tax_rate, minimum_stock, is_active, created_at, "
                "updated_at) VALUES ('history-product', NULL, NULL, "
                "'HISTORY-001', 'Historical', 10, 5, 0, 0, 1, "
                "CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)"
            )
        )
        session.execute(
            text(
                "INSERT INTO suppliers "
                "(id, name, contact_name, phone, email, is_active, created_at) "
                "VALUES ('history-supplier', 'Historical supplier', NULL, NULL, "
                "NULL, 1, CURRENT_TIMESTAMP)"
            )
        )
        session.execute(
            text(
                "INSERT INTO supplier_quotations "
                "(id, supplier_id, product_id, supplier_sku, unit_price, "
                "valid_from, valid_until, created_at) VALUES "
                "('history-quotation', 'history-supplier', 'history-product', "
                "'HS-1', 4.25, CURRENT_TIMESTAMP, NULL, CURRENT_TIMESTAMP)"
            )
        )
        session.execute(
            text(
                "INSERT INTO purchases "
                "(id, branch_id, supplier_id, status, total_amount, "
                "idempotency_key, created_by_user_id, created_at, received_at) "
                "VALUES ('history-purchase', NULL, 'history-supplier', 'RECEIVED', "
                "8.50, 'history-key', 'history-user', CURRENT_TIMESTAMP, "
                "CURRENT_TIMESTAMP)"
            )
        )
        session.execute(
            text(
                "INSERT INTO purchase_items "
                "(id, purchase_id, product_id, line_number, quantity, unit_price, "
                "line_total) VALUES ('history-item', 'history-purchase', "
                "'history-product', 1, 2, 4.25, 8.50)"
            )
        )
        session.execute(
            text(
                "INSERT INTO purchase_approvals "
                "(id, purchase_id, actor_user_id, decision, reason, created_at) "
                "VALUES ('history-approval', 'history-purchase', 'history-user', "
                "'approve', NULL, CURRENT_TIMESTAMP)"
            )
        )
    database.dispose()

    command.upgrade(config, "head")

    database = Database(Settings(app_env="test", test_database_path=database_path))
    database.initialize()
    with database.transaction() as session:
        archived = session.execute(
            text(
                "SELECT record_type, source_id, payload_json "
                "FROM legacy_procurement_archive ORDER BY record_type"
            )
        ).all()
        assert {row.record_type for row in archived} == {
            "supplier",
            "supplier_quotation",
            "purchase",
            "purchase_item",
            "purchase_approval",
        }
        purchase = next(row for row in archived if row.record_type == "purchase")
        payload = json.loads(purchase.payload_json)
        assert payload["supplier_id"] == "history-supplier"
        assert payload["total_amount"] == "8.50"
        table_names = set(inspect(database.engine).get_table_names())
        assert not {
            "suppliers",
            "supplier_quotations",
            "purchases",
            "purchase_items",
            "purchase_approvals",
        } & table_names
    database.dispose()
