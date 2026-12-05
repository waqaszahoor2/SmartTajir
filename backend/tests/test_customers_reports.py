from datetime import datetime, timedelta, timezone
from decimal import Decimal

from fastapi.testclient import TestClient

from app.core.config import Settings
from app.db.database import Database
from app.main import create_app
from app.models import (
    AuditEvent,
    Base,
    Customer,
    Expense,
    InventoryBalance,
    Product,
    Sale,
    SaleItem,
)
from app.models import Role, UserRole
from sqlalchemy import select


def prepare_business_database(tmp_path, name: str) -> Settings:
    settings = Settings(app_env="test", test_database_path=tmp_path / name)
    database = Database(settings)
    database.initialize()
    Base.metadata.create_all(database.engine)
    now = datetime.now(timezone.utc)

    with database.transaction() as db:
        customer = Customer(name="Real Customer")
        product = Product(
            sku="REPORT-001",
            name="Reported Product",
            selling_price=Decimal("100"),
            cost_price=Decimal("60"),
            minimum_stock=Decimal("2"),
        )
        db.add_all([customer, product])
        db.flush()
        db.add(
            InventoryBalance(
                product_id=product.id,
                branch_id=None,
                quantity=Decimal("10"),
                reserved_quantity=Decimal("0"),
            )
        )
        sale = Sale(
            customer_id=customer.id,
            subtotal=Decimal("200"),
            discount_total=Decimal("20"),
            tax_total=Decimal("18"),
            total_amount=Decimal("198"),
            created_at=now,
        )
        db.add(sale)
        db.flush()
        db.add(
            SaleItem(
                sale_id=sale.id,
                product_id=product.id,
                line_number=1,
                quantity=Decimal("2"),
                unit_price=Decimal("100"),
                discount_amount=Decimal("0"),
                line_total=Decimal("180"),
            )
        )
        db.add(
            Expense(
                category="Rent",
                amount=Decimal("50"),
                description="Monthly rent",
                incurred_at=now,
            )
        )
        db.add(
            AuditEvent(
                event_type="employee.sale.created",
                resource_type="sale",
                resource_id=sale.id,
                created_at=now,
            )
        )
    database.dispose()
    return settings


def setup_owner(client: TestClient) -> str:
    response = client.post(
        "/api/v1/auth/setup-owner",
        json={"username": "owner", "password": "strong-owner-password"},
    )
    assert response.status_code == 200
    return response.json()["csrf_token"]


def test_customer_search_history_and_duplicate(tmp_path) -> None:
    settings = prepare_business_database(tmp_path, "customers.db")

    with TestClient(create_app(settings)) as client:
        csrf = setup_owner(client)
        search = client.get(
            "/api/v1/customers",
            params={"q": "real", "page": 1, "page_size": 10},
        )
        assert search.status_code == 200
        assert search.json()["total"] == 1

        customer_id = search.json()["items"][0]["id"]
        history = client.get(
            f"/api/v1/customers/{customer_id}/purchases",
        )
        assert history.status_code == 200
        assert history.json()["total"] == 1

        duplicate = client.post(
            "/api/v1/customers",
            headers={"X-CSRF-Token": csrf},
            json={"name": "real customer"},
        )
        assert duplicate.status_code == 409
        assert duplicate.json()["error"]["code"] == "DUPLICATE_CUSTOMER"


def test_expense_creation_and_summary(tmp_path) -> None:
    settings = prepare_business_database(tmp_path, "expenses.db")

    with TestClient(create_app(settings)) as client:
        csrf = setup_owner(client)
        created = client.post(
            "/api/v1/expenses",
            headers={"X-CSRF-Token": csrf},
            json={
                "category": "Utilities",
                "amount": "25.50",
                "description": "Electricity",
                "incurred_at": datetime.now(timezone.utc).isoformat(),
            },
        )
        assert created.status_code == 200

        listed = client.get("/api/v1/expenses", params={"category": "rent"})
        assert listed.status_code == 200
        assert listed.json()["total"] == 1


def test_accountant_cannot_create_expense(tmp_path) -> None:
    settings = prepare_business_database(tmp_path, "accountant_expense.db")

    with TestClient(create_app(settings)) as client:
        csrf = setup_owner(client)
        owner_id = client.get("/api/v1/auth/me").json()["id"]

        database = Database(settings)
        database.initialize()
        with database.transaction() as db:
            owner_role = db.scalar(select(Role).where(Role.name == "Owner"))
            accountant_role = db.scalar(select(Role).where(Role.name == "Accountant"))
            owner_assignment = db.scalar(
                select(UserRole).where(
                    UserRole.user_id == owner_id,
                    UserRole.role_id == owner_role.id,
                )
            )
            db.delete(owner_assignment)
            db.add(UserRole(user_id=owner_id, role_id=accountant_role.id))
        database.dispose()

        response = client.post(
            "/api/v1/expenses",
            headers={"X-CSRF-Token": csrf},
            json={
                "category": "Unauthorized",
                "amount": "99999",
                "incurred_at": datetime.now(timezone.utc).isoformat(),
            },
        )
        assert response.status_code == 403
        assert response.json()["error"]["code"] == "FORBIDDEN"


def test_sales_report_separates_revenue_cost_profit_expenses(tmp_path) -> None:
    settings = prepare_business_database(tmp_path, "reports.db")
    start = (datetime.now(timezone.utc) - timedelta(days=1)).isoformat()
    end = (datetime.now(timezone.utc) + timedelta(days=1)).isoformat()

    with TestClient(create_app(settings)) as client:
        setup_owner(client)
        report = client.get(
            "/api/v1/reports/sales",
            params={"start": start, "end": end},
        )
        assert report.status_code == 200
        assert report.json()["revenue"] == "180.00"
        assert report.json()["cost"] == "120.00"
        assert report.json()["gross_profit"] == "60.00"
        assert report.json()["expenses"] == "50.00"
        assert report.json()["estimated_net_profit"] == "10.00"
        assert "revenue" in report.json()["profit_methodology"]


def test_top_products_inventory_and_employee_activity(tmp_path) -> None:
    settings = prepare_business_database(tmp_path, "analytics.db")
    start = (datetime.now(timezone.utc) - timedelta(days=1)).isoformat()
    end = (datetime.now(timezone.utc) + timedelta(days=1)).isoformat()

    with TestClient(create_app(settings)) as client:
        setup_owner(client)
        top = client.get(
            "/api/v1/reports/products/top",
            params={"start": start, "end": end},
        )
        assert top.status_code == 200
        assert top.json()["items"][0]["product_id"]
        assert top.json()["items"][0]["quantity"] == "2"

        inventory = client.get("/api/v1/reports/inventory")
        assert inventory.status_code == 200
        assert len(inventory.json()["items"]) == 1

        activity = client.get(
            "/api/v1/reports/employee-activity",
            params={"start": start, "end": end},
        )
        assert activity.status_code == 200
        event_types = {
            item["event_type"] for item in activity.json()["items"]
        }
        assert "employee.sale.created" in event_types


def test_invalid_report_date_range_is_rejected(tmp_path) -> None:
    settings = prepare_business_database(tmp_path, "date_range.db")

    with TestClient(create_app(settings)) as client:
        setup_owner(client)
        start = datetime.now(timezone.utc).isoformat()
        end = (datetime.now(timezone.utc) - timedelta(days=1)).isoformat()
        response = client.get(
            "/api/v1/reports/sales",
            params={"start": start, "end": end},
        )
        assert response.status_code == 422
        assert response.json()["error"]["code"] == "INVALID_DATE_RANGE"

        naive_start = datetime.now().isoformat()
        naive_end = (datetime.now() + timedelta(days=1)).isoformat()
        top = client.get(
            "/api/v1/reports/products/top",
            params={"start": naive_start, "end": naive_end},
        )
        assert top.status_code == 422
        assert top.json()["error"]["code"] == "INVALID_DATE_RANGE"


def test_expense_update_is_audited(tmp_path) -> None:
    settings = prepare_business_database(tmp_path, "expense_update.db")

    with TestClient(create_app(settings)) as client:
        csrf = setup_owner(client)
        database = Database(settings)
        database.initialize()
        with database.transaction() as db:
            expense = db.query(Expense).first()
            expense_id = expense.id
        database.dispose()

        response = client.patch(
            f"/api/v1/expenses/{expense_id}",
            headers={"X-CSRF-Token": csrf},
            json={"amount": "75.25", "category": "Updated Rent"},
        )
        assert response.status_code == 200
        assert response.json()["amount"] == "75.25"
        assert response.json()["category"] == "Updated Rent"

        database = Database(settings)
        database.initialize()
        with database.transaction() as db:
            audit = db.query(AuditEvent).filter(
                AuditEvent.event_type == "expense.updated"
            ).first()
            assert audit is not None
        database.dispose()


def test_daily_weekly_monthly_sales_reports(tmp_path) -> None:
    settings = prepare_business_database(tmp_path, "period_reports.db")

    with TestClient(create_app(settings)) as client:
        setup_owner(client)
        for path in (
            "/api/v1/reports/sales/daily",
            "/api/v1/reports/sales/weekly",
            "/api/v1/reports/sales/monthly",
        ):
            response = client.get(path)
            assert response.status_code == 200
            assert "revenue" in response.json()
            assert "gross_profit" in response.json()
            assert "estimated_net_profit" in response.json()
