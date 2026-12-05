import hashlib
import json
import secrets
import threading
from collections import defaultdict, deque
from datetime import datetime, timedelta, timezone
from time import monotonic

from fastapi import Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.auth import hash_password, verify_password
from app.core.config import Settings
from app.core.errors import AppError
from app.models import AuditEvent, Role, Session as AuthSession, User, UserRole, UserStatus


SESSION_COOKIE_NAME = "smart_tajir_session"
CSRF_COOKIE_NAME = "smart_tajir_csrf"


def sha256_hex(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def normalize_username(username: str) -> str:
    return username.strip().lower()


class LoginRateLimiter:
    def __init__(self, settings: Settings) -> None:
        self.max_attempts = settings.login_max_attempts
        self.window_seconds = settings.login_window_minutes * 60
        self._attempts: dict[str, deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()

    def is_limited(self, key: str) -> bool:
        now = monotonic()
        with self._lock:
            attempts = self._attempts[key]
            while attempts and now - attempts[0] >= self.window_seconds:
                attempts.popleft()
            return len(attempts) >= self.max_attempts

    def record_failure(self, key: str) -> None:
        now = monotonic()
        with self._lock:
            attempts = self._attempts[key]
            attempts.append(now)

    def clear(self, key: str) -> None:
        with self._lock:
            self._attempts.pop(key, None)


login_limiter: LoginRateLimiter | None = None
login_limiter_settings: Settings | None = None


def get_login_limiter(settings: Settings) -> LoginRateLimiter:
    global login_limiter, login_limiter_settings
    if login_limiter is None or login_limiter_settings is not settings:
        login_limiter = LoginRateLimiter(settings)
        login_limiter_settings = settings
    return login_limiter


def audit(db: Session, event_type: str, actor_user_id: str | None, details: dict) -> None:
    db.add(
        AuditEvent(
            actor_user_id=actor_user_id,
            event_type=event_type,
            resource_type="auth",
            details=json.dumps(details, sort_keys=True),
        )
    )


def create_session(
    db: Session,
    user: User,
    settings: Settings,
) -> tuple[AuthSession, str, str]:
    session_token = secrets.token_urlsafe(32)
    csrf_token = secrets.token_urlsafe(32)
    expires_at = utc_now() + timedelta(hours=settings.session_ttl_hours)
    auth_session = AuthSession(
        user_id=user.id,
        token_hash=sha256_hex(session_token),
        csrf_hash=sha256_hex(csrf_token),
        expires_at=expires_at,
    )
    db.add(auth_session)
    db.flush()
    return auth_session, session_token, csrf_token


def setup_owner(db: Session, settings: Settings, username: str, password: str) -> tuple[User, AuthSession, str, str]:
    owner = db.scalar(
        select(User)
        .join(UserRole, UserRole.user_id == User.id)
        .join(Role, Role.id == UserRole.role_id)
        .where(Role.name == "Owner")
        .limit(1)
    )
    if owner is not None:
        audit(db, "auth.owner_setup_blocked", None, {"reason": "owner_exists"})
        db.commit()
        raise AppError(
            code="OWNER_ALREADY_CONFIGURED",
            message="An owner account already exists",
            status_code=409,
        )

    normalized = normalize_username(username)
    existing = db.scalar(select(User).where(User.username == normalized))
    if existing is not None:
        audit(db, "auth.owner_setup_blocked", None, {"reason": "username_exists"})
        db.commit()
        raise AppError(
            code="USERNAME_ALREADY_EXISTS",
            message="That username is already in use",
            status_code=409,
        )

    user = User(
        username=normalized,
        password_hash=hash_password(password),
        status=UserStatus.ACTIVE,
        is_active=True,
    )
    db.add(user)
    db.flush()
    from app.core.rbac import ensure_rbac
    roles = ensure_rbac(db)
    owner_role = roles["Owner"]
    db.add(UserRole(user_id=user.id, role_id=owner_role.id))
    auth_session, session_token, csrf_token = create_session(db, user, settings)
    audit(db, "auth.owner_setup", user.id, {"username": normalized})
    db.flush()
    return user, auth_session, session_token, csrf_token


def login(db: Session, settings: Settings, request: Request, username: str, password: str) -> tuple[User, AuthSession, str, str]:
    normalized = normalize_username(username)
    limiter = get_login_limiter(settings)
    key = f"{request.client.host if request.client else 'unknown'}:{normalized}"
    if limiter.is_limited(key):
        audit(db, "auth.login_blocked", None, {"username": normalized})
        db.commit()
        raise AppError(
            code="LOGIN_RATE_LIMITED",
            message="Too many login attempts",
            status_code=429,
        )

    user = db.scalar(select(User).where(User.username == normalized))
    if user is None or not user.is_active or user.status != UserStatus.ACTIVE:
        limiter.record_failure(key)
        audit(db, "auth.login_failed", None, {"username": normalized})
        db.commit()
        raise AppError(
            code="INVALID_CREDENTIALS",
            message="Invalid username or password",
            status_code=401,
        )

    if not verify_password(user.password_hash, password):
        limiter.record_failure(key)
        audit(db, "auth.login_failed", user.id, {"username": normalized})
        db.commit()
        raise AppError(
            code="INVALID_CREDENTIALS",
            message="Invalid username or password",
            status_code=401,
        )

    from app.core.rbac import ensure_rbac
    ensure_rbac(db)

    now = utc_now()
    existing_sessions = db.scalars(
        select(AuthSession).where(
            AuthSession.user_id == user.id,
            AuthSession.revoked_at.is_(None),
        )
    )
    for existing in existing_sessions:
        existing.revoked_at = now

    limiter.clear(key)
    auth_session, session_token, csrf_token = create_session(db, user, settings)
    audit(db, "auth.login_success", user.id, {"username": normalized})
    db.flush()
    return user, auth_session, session_token, csrf_token


def get_authenticated_session(
    db: Session,
    session_token: str | None,
) -> tuple[User, AuthSession]:
    if not session_token:
        raise AppError(
            code="UNAUTHENTICATED",
            message="Authentication required",
            status_code=401,
        )

    token_hash = sha256_hex(session_token)
    auth_session = db.scalar(
        select(AuthSession).where(
            AuthSession.token_hash == token_hash,
            AuthSession.revoked_at.is_(None),
        )
    )
    if auth_session is None:
        raise AppError(
            code="UNAUTHENTICATED",
            message="Authentication required",
            status_code=401,
        )

    expires_at = auth_session.expires_at
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)
    if expires_at <= utc_now():
        auth_session.revoked_at = utc_now()
        raise AppError(
            code="SESSION_EXPIRED",
            message="Session has expired",
            status_code=401,
        )

    user = db.get(User, auth_session.user_id)
    if user is None or not user.is_active or user.status != UserStatus.ACTIVE:
        raise AppError(
            code="UNAUTHENTICATED",
            message="Authentication required",
            status_code=401,
        )
    return user, auth_session


def revoke_session(db: Session, auth_session: AuthSession) -> None:
    auth_session.revoked_at = utc_now()
