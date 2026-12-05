from fastapi import Depends
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.core.config import Settings
from app.core.rbac import (
    PERMISSIONS,
    ROLE_PERMISSION_MATRIX,
    Principal,
    change_user_role,
    ensure_rbac,
    require_permission,
)
from app.db.database import Database
from app.main import create_app
from app.models import Base, Role, User, UserRole


def prepare_rbac_database(tmp_path, name: str) -> Settings:
    settings = Settings(app_env="test", test_database_path=tmp_path / name)
    database = Database(settings)
    database.initialize()
    Base.metadata.create_all(database.engine)
    database.dispose()
    return settings


def test_permission_matrix_covers_all_roles() -> None:
    assert set(ROLE_PERMISSION_MATRIX) == {"Owner", "Manager", "Accountant", "Employee"}
    assert ROLE_PERMISSION_MATRIX["Owner"] == PERMISSIONS
    assert "users.manage" not in ROLE_PERMISSION_MATRIX["Manager"]
    assert "users.manage" not in ROLE_PERMISSION_MATRIX["Accountant"]
    assert "users.manage" not in ROLE_PERMISSION_MATRIX["Employee"]
    assert "procurement.approve" in ROLE_PERMISSION_MATRIX["Manager"]
    assert "procurement.approve" not in ROLE_PERMISSION_MATRIX["Accountant"]
    assert "procurement.approve" not in ROLE_PERMISSION_MATRIX["Employee"]


def test_owner_setup_seeds_roles_and_permissions(tmp_path) -> None:
    settings = prepare_rbac_database(tmp_path, "seed.db")

    with TestClient(create_app(settings)) as client:
        response = client.post(
            "/api/v1/auth/setup-owner",
            json={"username": "owner", "password": "strong-owner-password"},
        )
        assert response.status_code == 200

    database = Database(settings)
    database.initialize()
    with database.transaction() as db:
        roles = set(db.scalars(select(Role.name)))
        assert roles == {"Owner", "Manager", "Accountant", "Employee"}
        owner = db.scalar(select(User).where(User.username == "owner"))
        owner_role = db.scalar(select(Role).where(Role.name == "Owner"))
        assert db.scalar(
            select(UserRole).where(
                UserRole.user_id == owner.id,
                UserRole.role_id == owner_role.id,
            )
        )
    database.dispose()


def test_permission_dependency_accepts_owner_and_rejects_employee(tmp_path) -> None:
    settings = prepare_rbac_database(tmp_path, "dependency.db")
    app = create_app(settings)

    @app.get("/api/test/owner-only", dependencies=[Depends(require_permission("users.manage"))])
    async def owner_only() -> dict[str, str]:
        return {"ok": "owner"}

    with TestClient(app) as client:
        setup = client.post(
            "/api/v1/auth/setup-owner",
            json={"username": "owner", "password": "strong-owner-password"},
        )
        assert setup.status_code == 200
        allowed = client.get("/api/test/owner-only")
        assert allowed.status_code == 200

        employee = client.post(
            "/api/v1/auth/login",
            json={"username": "owner", "password": "strong-owner-password"},
        )
        assert employee.status_code == 200

        database = Database(settings)
        database.initialize()
        with database.transaction() as db:
            owner = db.scalar(select(User).where(User.username == "owner"))
            employee_role = db.scalar(select(Role).where(Role.name == "Employee"))
            owner_role = db.scalar(select(Role).where(Role.name == "Owner"))
            owner_assignment = db.scalar(
                select(UserRole).where(
                    UserRole.user_id == owner.id,
                    UserRole.role_id == owner_role.id,
                )
            )
            db.delete(owner_assignment)
            db.add(UserRole(user_id=owner.id, role_id=employee_role.id))
        database.dispose()

        denied = client.get("/api/test/owner-only")
        assert denied.status_code == 403
        assert denied.json()["error"]["code"] == "FORBIDDEN"


def test_direct_unauthorized_request_is_rejected(tmp_path) -> None:
    settings = prepare_rbac_database(tmp_path, "unauthorized.db")
    app = create_app(settings)

    @app.get(
        "/api/test/financial-report",
        dependencies=[Depends(require_permission("reports.financial"))],
    )
    async def financial_report() -> dict[str, str]:
        return {"ok": "authorized"}

    with TestClient(app) as client:
        setup = client.post(
            "/api/v1/auth/setup-owner",
            json={"username": "owner", "password": "strong-owner-password"},
        )
        assert setup.status_code == 200

        database = Database(settings)
        database.initialize()
        with database.transaction() as db:
            owner = db.scalar(select(User).where(User.username == "owner"))
            owner_role = db.scalar(select(Role).where(Role.name == "Owner"))
            owner_assignment = db.scalar(
                select(UserRole).where(
                    UserRole.user_id == owner.id,
                    UserRole.role_id == owner_role.id,
                )
            )
            db.delete(owner_assignment)

            employee_role = db.scalar(select(Role).where(Role.name == "Employee"))
            db.add(UserRole(user_id=owner.id, role_id=employee_role.id))
        database.dispose()

        response = client.get("/api/test/financial-report")
        assert response.status_code == 403
        assert response.json()["error"]["details"]["required_permission"] == "reports.financial"


def test_self_promotion_is_forbidden(tmp_path) -> None:
    settings = prepare_rbac_database(tmp_path, "self.db")
    database = Database(settings)
    database.initialize()
    Base.metadata.create_all(database.engine)

    with database.transaction() as db:
        roles = ensure_rbac(db)
        user = User(username="owner", password_hash="test")
        db.add(user)
        db.flush()
        db.add(UserRole(user_id=user.id, role_id=roles["Owner"].id))
        principal = Principal(
            user=user,
            roles=("Owner",),
            permissions=frozenset(PERMISSIONS),
        )

        try:
            change_user_role(db, principal, user.id, "Manager", True)
        except Exception as exc:
            assert getattr(exc, "code", None) == "SELF_ROLE_CHANGE_FORBIDDEN"
        else:
            raise AssertionError("Self role change was accepted")

    database.dispose()


def test_role_admin_endpoint_prevents_self_promotion(tmp_path) -> None:
    settings = prepare_rbac_database(tmp_path, "admin.db")

    with TestClient(create_app(settings)) as client:
        setup = client.post(
            "/api/v1/auth/setup-owner",
            json={"username": "owner", "password": "strong-owner-password"},
        )
        assert setup.status_code == 200

        owner_id = client.get("/api/v1/auth/me").json()["id"]
        response = client.post(
            f"/api/v1/auth/users/{owner_id}/roles/Manager",
            headers={"X-CSRF-Token": setup.json()["csrf_token"]},
        )
        assert response.status_code == 403
        assert response.json()["error"]["code"] == "SELF_ROLE_CHANGE_FORBIDDEN"
