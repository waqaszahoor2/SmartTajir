from dataclasses import dataclass

from fastapi import Depends, Request
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.errors import AppError
from app.db.dependencies import get_db_session
from app.models import Permission, Role, RolePermission, User, UserRole
from app.services.auth_service import SESSION_COOKIE_NAME, get_authenticated_session


PERMISSIONS = {
    "catalog.read",
    "catalog.write",
    "inventory.read",
    "inventory.write",
    "inventory.adjust",
    "sales.read",
    "sales.write",
    "sales.return",
    "reports.sales",
    "reports.financial",
    "expenses.write",
    "reports.employee",
    "procurement.read",
    "procurement.write",
    "procurement.approve",
    "users.read",
    "users.write",
    "users.manage",
    "audit.read",
    "settings.manage",
}


ROLE_PERMISSION_MATRIX = {
    "Owner": PERMISSIONS,
    "Manager": {
        "catalog.read",
        "catalog.write",
        "inventory.read",
        "inventory.write",
        "inventory.adjust",
        "sales.read",
        "sales.write",
        "sales.return",
        "reports.sales",
        "reports.financial",
        "expenses.write",
        "procurement.read",
        "procurement.write",
        "procurement.approve",
        "users.read",
    },
    "Accountant": {
        "catalog.read",
        "inventory.read",
        "sales.read",
        "reports.sales",
        "reports.financial",
        "procurement.read",
    },
    "Employee": {
        "catalog.read",
        "inventory.read",
        "sales.read",
        "sales.write",
    },
}


@dataclass(frozen=True)
class Principal:
    user: User
    roles: tuple[str, ...]
    permissions: frozenset[str]


def ensure_rbac(db: Session) -> dict[str, Role]:
    roles: dict[str, Role] = {}
    for role_name in ROLE_PERMISSION_MATRIX:
        role = db.scalar(select(Role).where(Role.name == role_name))
        if role is None:
            role = Role(name=role_name)
            db.add(role)
            db.flush()
        roles[role_name] = role

    for code in PERMISSIONS:
        permission = db.scalar(select(Permission).where(Permission.code == code))
        if permission is None:
            permission = Permission(code=code)
            db.add(permission)
            db.flush()

    db.flush()
    for role_name, permission_codes in ROLE_PERMISSION_MATRIX.items():
        role = roles[role_name]
        existing_codes = set(
            db.scalars(
                select(Permission.code)
                .join(RolePermission, RolePermission.permission_id == Permission.id)
                .where(RolePermission.role_id == role.id)
            )
        )
        for code in permission_codes - existing_codes:
            permission = db.scalar(select(Permission).where(Permission.code == code))
            db.add(RolePermission(role_id=role.id, permission_id=permission.id))
    db.flush()
    return roles


def get_principal(db: Session, request: Request) -> Principal:
    user, _ = get_authenticated_session(
        db,
        request.cookies.get(SESSION_COOKIE_NAME),
    )
    ensure_rbac(db)
    role_names = tuple(
        db.scalars(
            select(Role.name)
            .join(UserRole, UserRole.role_id == Role.id)
            .where(UserRole.user_id == user.id)
        )
    )
    permission_codes = frozenset(
        db.scalars(
            select(Permission.code)
            .join(RolePermission, RolePermission.permission_id == Permission.id)
            .join(Role, Role.id == RolePermission.role_id)
            .join(UserRole, UserRole.role_id == Role.id)
            .where(UserRole.user_id == user.id)
        )
    )
    return Principal(user=user, roles=role_names, permissions=permission_codes)


def require_permission(permission_code: str):
    if permission_code not in PERMISSIONS:
        raise ValueError(f"Unknown permission code: {permission_code}")

    async def dependency(
        request: Request,
        db: Session = Depends(get_db_session),
    ) -> Principal:
        principal = get_principal(db, request)
        if permission_code not in principal.permissions:
            raise AppError(
                code="FORBIDDEN",
                message="Insufficient permission",
                status_code=403,
                details={"required_permission": permission_code},
            )
        return principal

    return dependency


def change_user_role(
    db: Session,
    actor: Principal,
    target_user_id: str,
    role_name: str,
    grant: bool,
) -> None:
    if role_name not in ROLE_PERMISSION_MATRIX:
        raise AppError(
            code="ROLE_NOT_FOUND",
            message="Role not found",
            status_code=404,
        )
    if target_user_id == actor.user.id:
        raise AppError(
            code="SELF_ROLE_CHANGE_FORBIDDEN",
            message="Users cannot change their own role assignments",
            status_code=403,
        )
    if "users.manage" not in actor.permissions:
        raise AppError(
            code="FORBIDDEN",
            message="Insufficient permission",
            status_code=403,
        )

    target = db.get(User, target_user_id)
    if target is None:
        raise AppError(
            code="USER_NOT_FOUND",
            message="User not found",
            status_code=404,
        )
    role = db.scalar(select(Role).where(Role.name == role_name))
    if role is None:
        raise AppError(
            code="ROLE_NOT_FOUND",
            message="Role not found",
            status_code=404,
        )

    assignment = db.scalar(
        select(UserRole).where(
            UserRole.user_id == target_user_id,
            UserRole.role_id == role.id,
        )
    )
    if grant:
        if assignment is None:
            db.add(UserRole(user_id=target_user_id, role_id=role.id))
    elif assignment is not None:
        owner_count = db.scalar(
            select(func.count(UserRole.id))
            .join(Role, Role.id == UserRole.role_id)
            .where(Role.name == "Owner")
        )
        if role_name == "Owner" and owner_count <= 1:
            raise AppError(
                code="LAST_OWNER_FORBIDDEN",
                message="The final Owner role cannot be removed",
                status_code=409,
            )
        db.delete(assignment)

    from app.services.auth_service import audit

    audit(
        db,
        "rbac.role_assignment_changed",
        actor.user.id,
        {
            "target_user_id": target_user_id,
            "role": role_name,
            "grant": grant,
        },
    )
