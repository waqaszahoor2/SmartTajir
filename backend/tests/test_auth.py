from datetime import timedelta
from fastapi.testclient import TestClient

from app.core.auth import hash_password, verify_password
from app.core.config import Settings
from app.db.database import Database
from app.main import create_app
from app.models import Base
from app.models import Session as AuthSession
from app.services.auth_service import CSRF_COOKIE_NAME, SESSION_COOKIE_NAME, utc_now


def prepare_database(tmp_path, name: str) -> Settings:
    settings = Settings(
        app_env="test",
        test_database_path=tmp_path / name,
        login_max_attempts=5,
        login_window_minutes=15,
    )
    database = Database(settings)
    database.initialize()
    Base.metadata.create_all(database.engine)
    database.dispose()
    return settings


def test_password_hash_is_argon2id() -> None:
    password_hash = hash_password("strong-owner-password")

    assert password_hash.startswith("$argon2id$")
    assert verify_password(password_hash, "strong-owner-password")
    assert not verify_password(password_hash, "wrong-password")
    assert not verify_password("malformed-password-hash", "password")


def test_owner_setup_and_duplicate_prevention(tmp_path) -> None:
    settings = prepare_database(tmp_path, "owner.db")

    with TestClient(create_app(settings)) as client:
        response = client.post(
            "/api/v1/auth/setup-owner",
            json={"username": "  Owner  ", "password": "strong-owner-password"},
            headers={"Origin": "http://testserver"},
        )

        assert response.status_code == 200
        assert "csrf_token" in response.json()
        assert SESSION_COOKIE_NAME in client.cookies
        assert CSRF_COOKIE_NAME in client.cookies
        csrf_cookie = next(
            value
            for value in response.headers.get_list("set-cookie")
            if value.startswith(f"{CSRF_COOKIE_NAME}=")
        )
        assert "; Path=/;" in csrf_cookie

        duplicate = client.post(
            "/api/v1/auth/setup-owner",
            json={"username": "owner", "password": "another-strong-password"},
        )
        assert duplicate.status_code == 409
        assert duplicate.json()["error"]["code"] == "OWNER_ALREADY_CONFIGURED"


def test_login_failures_password_verification_and_me(tmp_path) -> None:
    settings = prepare_database(tmp_path, "login.db")

    with TestClient(create_app(settings)) as client:
        setup = client.post(
            "/api/v1/auth/setup-owner",
            json={"username": "owner", "password": "strong-owner-password"},
        )
        assert setup.status_code == 200

        client.post("/api/v1/auth/logout", headers={"X-CSRF-Token": setup.json()["csrf_token"]})

        failure = client.post(
            "/api/v1/auth/login",
            json={"username": "owner", "password": "wrong-password"},
        )
        assert failure.status_code == 401
        assert failure.json()["error"]["code"] == "INVALID_CREDENTIALS"

        success = client.post(
            "/api/v1/auth/login",
            json={"username": "owner", "password": "strong-owner-password"},
        )
        assert success.status_code == 200

        me = client.get("/api/v1/auth/me")
        assert me.status_code == 200
        assert me.json()["username"] == "owner"
        assert "csrf_token" not in me.json()
        assert "password_hash" not in me.json()


def test_login_rate_limiting(tmp_path) -> None:
    settings = prepare_database(tmp_path, "rate.db")

    with TestClient(create_app(settings)) as client:
        setup = client.post(
            "/api/v1/auth/setup-owner",
            json={"username": "owner", "password": "strong-owner-password"},
        )
        assert setup.status_code == 200
        client.post("/api/v1/auth/logout", headers={"X-CSRF-Token": setup.json()["csrf_token"]})

        for _ in range(5):
            response = client.post(
                "/api/v1/auth/login",
                json={"username": "owner", "password": "wrong-password"},
            )
            assert response.status_code == 401

        limited = client.post(
            "/api/v1/auth/login",
            json={"username": "owner", "password": "wrong-password"},
        )
        assert limited.status_code == 429
        assert limited.json()["error"]["code"] == "LOGIN_RATE_LIMITED"


def test_csrf_protection_and_logout(tmp_path) -> None:
    settings = prepare_database(tmp_path, "csrf.db")

    with TestClient(create_app(settings)) as client:
        setup = client.post(
            "/api/v1/auth/setup-owner",
            json={"username": "owner", "password": "strong-owner-password"},
        )
        assert setup.status_code == 200

        missing = client.post("/api/v1/auth/logout")
        assert missing.status_code == 403
        assert missing.json()["error"]["code"] == "CSRF_VALIDATION_FAILED"

        logout = client.post(
            "/api/v1/auth/logout",
            headers={"X-CSRF-Token": setup.json()["csrf_token"]},
        )
        assert logout.status_code == 200
        assert logout.json() == {"ok": True}
        assert client.get("/api/v1/auth/me").status_code == 401


def test_session_expiration(tmp_path) -> None:
    settings = prepare_database(tmp_path, "expired.db")

    with TestClient(create_app(settings)) as client:
        setup = client.post(
            "/api/v1/auth/setup-owner",
            json={"username": "owner", "password": "strong-owner-password"},
        )
        assert setup.status_code == 200

        database = Database(settings)
        database.initialize()
        with database.transaction() as db:
            auth_session = db.query(AuthSession).one()
            auth_session.created_at = utc_now() - timedelta(hours=2)
            auth_session.expires_at = utc_now() - timedelta(seconds=1)
        database.dispose()

        me = client.get("/api/v1/auth/me")
        assert me.status_code == 401
        assert me.json()["error"]["code"] == "SESSION_EXPIRED"


def test_session_listing_and_revocation(tmp_path) -> None:
    settings = prepare_database(tmp_path, "sessions.db")

    with TestClient(create_app(settings)) as client:
        setup = client.post(
            "/api/v1/auth/setup-owner",
            json={"username": "owner", "password": "strong-owner-password"},
        )
        assert setup.status_code == 200

        sessions = client.get("/api/v1/auth/sessions")
        assert sessions.status_code == 200
        assert len(sessions.json()) == 1
        assert sessions.json()[0]["is_current"] is True

        session_id = sessions.json()[0]["id"]
        revoked = client.delete(
            f"/api/v1/auth/sessions/{session_id}",
            headers={"X-CSRF-Token": setup.json()["csrf_token"]},
        )
        assert revoked.status_code == 200
        assert revoked.json() == {"ok": True}
        assert client.get("/api/v1/auth/me").status_code == 401


def test_login_prevents_session_fixation(tmp_path) -> None:
    settings = prepare_database(tmp_path, "fixation.db")

    with TestClient(create_app(settings)) as client:
        setup = client.post(
            "/api/v1/auth/setup-owner",
            json={"username": "owner", "password": "strong-owner-password"},
        )
        setup_token = client.cookies.get(SESSION_COOKIE_NAME)
        assert setup.status_code == 200

        client.post("/api/v1/auth/logout", headers={"X-CSRF-Token": setup.json()["csrf_token"]})
        login = client.post(
            "/api/v1/auth/login",
            json={"username": "owner", "password": "strong-owner-password"},
        )
        login_token = client.cookies.get(SESSION_COOKIE_NAME)

        assert login.status_code == 200
        assert login_token
        assert login_token != setup_token
