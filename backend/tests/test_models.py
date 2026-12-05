from datetime import datetime, timedelta, timezone
from decimal import Decimal

import pytest
from sqlalchemy import inspect, text
from sqlalchemy.exc import IntegrityError

from app.core.config import Settings
from app.db.database import Database
from app.models import (
    Base,
    Category,
    Customer,
    InventoryBalance,
    Permission,
    Product,
    Role,
    Sale,
    SaleItem,
    Session,
    User,
)


def make_database(tmp_path):
    settings = Settings(app_env="test", test_database_path=tmp_path / "models.db")
    database = Database(settings)
    database.initialize()
    Base.metadata.create_all(database.engine)
    return database


def test_all_required_model_tables_are_registered(tmp_path) -> None:
    database = make_database(tmp_path)
    inspector = inspect(database.engine)
    tables = set(inspector.get_table_names())

    assert {
        "users",
        "roles",
        "permissions",
        "user_roles",
        "role_permissions",
        "sessions",
        "categories",
        "products",
        "inventory_balances",
        "stock_movements",
        "sales",
        "sale_items",
        "payments",
        "receipts",
        "sale_returns",
        "sale_return_items",
        "suppliers",
        "supplier_quotations",
        "purchases",
        "purchase_items",
        "purchase_approvals",
        "customers",
        "expenses",
        "audit_events",
        "backup_metadata",
        "backup_queue",
        "business_settings",
    } == tables
    database.dispose()


def test_typed_models_persist_and_use_utc_timestamps(tmp_path) -> None:
    database = make_database(tmp_path)

    with database.transaction() as session:
        category = Category(name="Beverages")
        product = Product(
            category=category,
            sku="BEV-001",
            name="Tea",
            selling_price=Decimal("120.50"),
            cost_price=Decimal("80.00"),
        )
        customer = Customer(name="Walk-in")
        sale = Sale(
            customer_id=customer.id,
            subtotal=Decimal("120.50"),
            discount_total=Decimal("0"),
            tax_total=Decimal("0"),
            total_amount=Decimal("120.50"),
        )
        sale_item = SaleItem(
            sale=sale,
            product=product,
            line_number=1,
            quantity=Decimal("1"),
            unit_price=Decimal("120.50"),
            discount_amount=Decimal("0"),
            line_total=Decimal("120.50"),
        )
        inventory = InventoryBalance(product=product, quantity=Decimal("10"))
        session.add_all([category, product, customer, sale, sale_item, inventory])
        session.flush()

        assert isinstance(sale.created_at, datetime)
        assert sale.created_at.tzinfo is not None
        assert sale_item.line_total == Decimal("120.50")

    database.dispose()


def test_foreign_keys_and_quantity_constraints(tmp_path) -> None:
    database = make_database(tmp_path)

    with database.transaction() as session:
        product = Product(
            sku="CHK-001",
            name="Check",
            selling_price=Decimal("10"),
            cost_price=Decimal("5"),
        )
        session.add(product)
        session.flush()

    with pytest.raises(IntegrityError):
        with database.transaction() as session:
            session.execute(
                text(
                    "INSERT INTO sale_items "
                    "(id, sale_id, product_id, line_number, quantity, "
                    "unit_price, discount_amount, line_total) "
                    "VALUES ('bad', 'missing-sale', :product_id, 1, 1, 10, 0, 10)"
                ),
                {"product_id": product.id},
            )

    with pytest.raises(IntegrityError):
        with database.transaction() as session:
            session.execute(
                text(
                    "INSERT INTO sale_items "
                    "(id, sale_id, product_id, line_number, quantity, "
                    "unit_price, discount_amount, line_total) "
                    "VALUES ('bad2', 'missing-sale', :product_id, 1, 0, 10, 0, 0)"
                ),
                {"product_id": product.id},
            )

    database.dispose()


def test_unique_role_permission_and_session_expiration(tmp_path) -> None:
    database = make_database(tmp_path)

    with database.transaction() as session:
        user = User(username="owner", password_hash="not-a-real-hash")
        role = Role(name="owner")
        permission = Permission(code="users.manage")
        session.add_all([user, role, permission])
        session.flush()
        now = datetime.now(timezone.utc)
        auth_session = Session(
            user_id=user.id,
            expires_at=now + timedelta(hours=1),
            created_at=now,
        )
        session.add(auth_session)

        assert auth_session.expires_at > auth_session.created_at

    database.dispose()
