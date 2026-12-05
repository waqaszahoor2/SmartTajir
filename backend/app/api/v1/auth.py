from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.core.errors import AppError
from app.db.dependencies import get_db_session
from app.models import Session as AuthSession
from app.schemas.auth import (
    AuthResponse,
    AuthSessionResponse,
    AuthUserResponse,
    LoginRequest,
    OwnerSetupRequest,
)
from app.services.auth_service import (
    CSRF_COOKIE_NAME,
    SESSION_COOKIE_NAME,
    audit,
    get_authenticated_session,
    login,
    revoke_session,
    setup_owner,
    sha256_hex,
)
from app.core.rbac import Principal, change_user_role, require_permission

router = APIRouter(prefix="/auth", tags=["authentication"])


def get_settings(request: Request) -> Settings:
    settings = getattr(request.app.state, "settings", None)
    return settings if isinstance(settings, Settings) else Settings()


def validate_mutation_origin(request: Request, settings: Settings) -> None:
    origin = request.headers.get("Origin")
    if origin is None:
        return
    if "*" not in settings.cors_origins and origin not in settings.cors_origins:
        raise AppError(
            code="ORIGIN_NOT_ALLOWED",
            message="Origin is not allowed",
            status_code=403,
        )


def validate_owner_bootstrap(request: Request, settings: Settings) -> None:
    if settings.app_env != "production":
        return
    client_host = request.client.host if request.client else None
    if client_host not in ("127.0.0.1", "::1", "localhost"):
        raise AppError(
            code="OWNER_SETUP_NOT_ALLOWED",
            message="First-owner setup must be performed locally",
            status_code=403,
        )


def configure_auth_cookies(
    response: Response,
    settings: Settings,
    session_token: str,
    csrf_token: str,
) -> None:
    secure = settings.app_env == "production"
    response.set_cookie(
        SESSION_COOKIE_NAME,
        session_token,
        httponly=True,
        secure=secure,
        samesite="strict",
        max_age=settings.session_ttl_hours * 60 * 60,
        path="/api",
    )
    response.set_cookie(
        CSRF_COOKIE_NAME,
        csrf_token,
        httponly=False,
        secure=secure,
        samesite="strict",
        max_age=settings.session_ttl_hours * 60 * 60,
        path="/api",
    )


def validate_csrf(request: Request, db: Session) -> tuple:
    session_token = request.cookies.get(SESSION_COOKIE_NAME)
    csrf_cookie = request.cookies.get(CSRF_COOKIE_NAME)
    csrf_header = request.headers.get("X-CSRF-Token")
    if not csrf_cookie or not csrf_header or csrf_cookie != csrf_header:
        raise AppError(
            code="CSRF_VALIDATION_FAILED",
            message="CSRF validation failed",
            status_code=403,
        )
    settings = getattr(request.app.state, "settings", None)
    if settings is None:
        settings = Settings()
    user, auth_session = get_authenticated_session(db, session_token)
    if auth_session.csrf_hash != sha256_hex(csrf_header):
        raise AppError(
            code="CSRF_VALIDATION_FAILED",
            message="CSRF validation failed",
            status_code=403,
        )
    return user, auth_session


@router.post("/setup-owner", response_model=AuthResponse)
async def setup_owner_endpoint(
    payload: OwnerSetupRequest,
    response: Response,
    request: Request,
    db: Session = Depends(get_db_session),
) -> AuthResponse:
    settings = get_settings(request)
    validate_mutation_origin(request, settings)
    validate_owner_bootstrap(request, settings)
    user, auth_session, session_token, csrf_token = setup_owner(
        db, settings, payload.username, payload.password
    )
    del user, auth_session
    configure_auth_cookies(response, settings, session_token, csrf_token)
    return AuthResponse(csrf_token=csrf_token)


@router.post("/login", response_model=AuthResponse)
async def login_endpoint(
    payload: LoginRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db_session),
) -> AuthResponse:
    settings = get_settings(request)
    validate_mutation_origin(request, settings)
    user, auth_session, session_token, csrf_token = login(
        db, settings, request, payload.username, payload.password
    )
    del user, auth_session
    configure_auth_cookies(response, settings, session_token, csrf_token)
    return AuthResponse(csrf_token=csrf_token)


@router.post("/logout")
async def logout_endpoint(
    request: Request,
    response: Response,
    db: Session = Depends(get_db_session),
) -> dict[str, bool]:
    user, auth_session = validate_csrf(request, db)
    revoke_session(db, auth_session)
    audit(db, "auth.logout", user.id, {"session_id": auth_session.id})
    response.delete_cookie(SESSION_COOKIE_NAME, path="/api")
    response.delete_cookie(CSRF_COOKIE_NAME, path="/api")
    return {"ok": True}


@router.get("/me", response_model=AuthUserResponse)
async def me_endpoint(
    request: Request,
    db: Session = Depends(get_db_session),
) -> AuthUserResponse:
    user, auth_session = get_authenticated_session(
        db, request.cookies.get(SESSION_COOKIE_NAME)
    )
    del auth_session
    return AuthUserResponse(id=user.id, username=user.username, status=user.status.value)


@router.get("/sessions", response_model=list[AuthSessionResponse])
async def sessions_endpoint(
    request: Request,
    db: Session = Depends(get_db_session),
) -> list[AuthSessionResponse]:
    user, current = get_authenticated_session(
        db, request.cookies.get(SESSION_COOKIE_NAME)
    )
    auth_sessions = db.scalars(
        select(AuthSession).where(AuthSession.user_id == user.id).order_by(AuthSession.created_at.desc())
    )
    return [
        AuthSessionResponse(
            id=item.id,
            created_at=item.created_at,
            expires_at=item.expires_at,
            revoked_at=item.revoked_at,
            is_current=item.id == current.id,
        )
        for item in auth_sessions
    ]


@router.delete("/sessions/{session_id}")
async def revoke_session_endpoint(
    session_id: str,
    request: Request,
    db: Session = Depends(get_db_session),
) -> dict[str, bool]:
    user, current = validate_csrf(request, db)
    target = db.scalar(
        select(AuthSession).where(
            AuthSession.id == session_id,
            AuthSession.user_id == user.id,
        )
    )
    if target is None:
        raise AppError(
            code="SESSION_NOT_FOUND",
            message="Session not found",
            status_code=404,
        )
    revoke_session(db, target)
    audit(db, "auth.session_revoked", user.id, {"session_id": target.id})
    return {"ok": True}


@router.post("/users/{user_id}/roles/{role_name}")
async def grant_role_endpoint(
    user_id: str,
    role_name: str,
    request: Request,
    db: Session = Depends(get_db_session),
    principal: Principal = Depends(require_permission("users.manage")),
) -> dict[str, bool]:
    validate_csrf(request, db)
    change_user_role(db, principal, user_id, role_name, grant=True)
    return {"ok": True}


@router.delete("/users/{user_id}/roles/{role_name}")
async def revoke_role_endpoint(
    user_id: str,
    role_name: str,
    request: Request,
    db: Session = Depends(get_db_session),
    principal: Principal = Depends(require_permission("users.manage")),
) -> dict[str, bool]:
    validate_csrf(request, db)
    change_user_role(db, principal, user_id, role_name, grant=False)
    return {"ok": True}
