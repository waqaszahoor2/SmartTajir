from fastapi import Depends
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.core.rbac import ROLE_PERMISSION_MATRIX, require_permission
from app.db.database import Database
from app.main import create_app
from app.models import Base, Role, UserRole


def test_owner_manager_accountant_employee_role_matrix_is_complete() -> None:
    assert set(ROLE_PERMISSION_MATRIX) == {
        "Owner",
        "Manager",
        "Accountant",
        "Employee",
    }
    assert "expenses.write" in ROLE_PERMISSION_MATRIX["Manager"]
    assert "expenses.write" not in ROLE_PERMISSION_MATRIX["Accountant"]
    assert not any(
        permission.startswith("procurement.")
        for permissions in ROLE_PERMISSION_MATRIX.values()
        for permission in permissions
    )
    assert "reports.employee" not in ROLE_PERMISSION_MATRIX["Employee"]
    assert "users.manage" not in ROLE_PERMISSION_MATRIX["Employee"]


def test_unknown_role_cannot_override_backend_permission(test_settings) -> None:
    database = Database(test_settings)
    database.initialize()
    Base.metadata.create_all(database.engine)
    database.dispose()
    app = create_app(test_settings)

    @app.get(
        "/api/test/admin",
        dependencies=[Depends(require_permission("users.manage"))],
    )
    async def admin_probe() -> dict[str, str]:
        return {"ok": "authorized"}

    with TestClient(app) as client:
        setup = client.post(
            "/api/v1/auth/setup-owner",
            json={"username": "owner", "password": "strong-owner-password"},
        )
        assert setup.status_code == 200

        owner_id = client.get("/api/v1/auth/me").json()["id"]
        database = Database(test_settings)
        database.initialize()
        with database.transaction() as db:
            owner_role = db.scalar(select(Role).where(Role.name == "Owner"))
            employee_role = db.scalar(select(Role).where(Role.name == "Employee"))
            assignment = db.scalar(
                select(UserRole).where(
                    UserRole.user_id == owner_id,
                    UserRole.role_id == owner_role.id,
                )
            )
            db.delete(assignment)
            db.add(UserRole(user_id=owner_id, role_id=employee_role.id))
        database.dispose()

        direct = client.get(
            "/api/test/admin",
            headers={"X-Role": "Owner", "Role": "Owner"},
        )
        assert direct.status_code == 403
        assert direct.json()["error"]["code"] == "FORBIDDEN"


def test_employee_cannot_revoke_owner_role(owner_client) -> None:
    client, csrf = owner_client
    owner_id = client.get("/api/v1/auth/me").json()["id"]

    response = client.delete(
        f"/api/v1/auth/users/{owner_id}/roles/Owner",
        headers={"X-CSRF-Token": csrf},
    )
    assert response.status_code == 403
    assert response.json()["error"]["code"] == "SELF_ROLE_CHANGE_FORBIDDEN"


def test_direct_financial_and_employee_requests_are_denied_without_auth(
    client: TestClient,
) -> None:
    financial = client.get("/api/v1/reports/sales")
    employee = client.get(
        "/api/v1/reports/employee-activity",
        params={
            "start": "2026-12-05T00:00:00+00:00",
            "end": "2026-12-06T00:00:00+00:00",
        },
    )
    assert financial.status_code == 401
    assert employee.status_code == 401


def test_owner_setup_rejection_and_login_unknown_user(owner_client) -> None:
    client, _ = owner_client
    duplicate = client.post(
        "/api/v1/auth/setup-owner",
        json={"username": "second", "password": "strong-owner-password"},
    )
    assert duplicate.status_code == 409
    assert duplicate.json()["error"]["code"] == "OWNER_ALREADY_CONFIGURED"

    unknown = client.post(
        "/api/v1/auth/login",
        json={"username": "missing-user", "password": "strong-password"},
    )
    assert unknown.status_code == 401
    assert unknown.json()["error"]["code"] == "INVALID_CREDENTIALS"


def test_production_owner_setup_is_blocked_for_remote_client(
    test_settings,
    tmp_path,
) -> None:
    production_settings = test_settings.model_copy(
        update={
            "app_env": "production",
            "database_path": tmp_path / "production.db",
        }
    )
    database = Database(production_settings)
    database.initialize()
    Base.metadata.create_all(database.engine)
    database.dispose()

    app = create_app(production_settings)
    with TestClient(app) as client:
        response = client.post(
            "/api/v1/auth/setup-owner",
            json={"username": "remote-owner", "password": "strong-owner-password"},
        )
    assert response.status_code == 403
    assert response.json()["error"]["code"] == "OWNER_SETUP_NOT_ALLOWED"
