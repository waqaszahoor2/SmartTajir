from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.core.config import Settings
from app.core.errors import AppError
from app.main import create_app


def test_health_endpoint_and_lifecycle() -> None:
    app = create_app(Settings(app_env="test"))

    with TestClient(app) as client:
        response = client.get("/api/v1/health")

    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


def test_invalid_configuration_is_rejected() -> None:
    try:
        Settings(port=70000)
    except ValidationError:
        pass
    else:
        raise AssertionError("Invalid port was accepted")


def test_environment_loading(monkeypatch) -> None:
    monkeypatch.setenv("APP_NAME", "Test Shop")
    monkeypatch.setenv("LOG_LEVEL", "DEBUG")
    settings = Settings()

    assert settings.app_name == "Test Shop"
    assert settings.log_level == "DEBUG"


def test_validation_error_contract() -> None:
    app = create_app(Settings(app_env="test"))

    @app.get("/api/v1/validated/{count}")
    async def validated(count: int) -> dict[str, int]:
        return {"count": count}

    with TestClient(app) as client:
        response = client.get("/api/v1/validated/not-an-int")

    assert response.status_code == 422
    assert response.json()["error"]["code"] == "VALIDATION_ERROR"


def test_cors_allowlist() -> None:
    app = create_app(Settings(cors_origins=["https://example.test"]))

    with TestClient(app) as client:
        response = client.options(
            "/api/v1/health",
            headers={
                "Origin": "https://example.test",
                "Access-Control-Request-Method": "GET",
            },
        )

    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == "https://example.test"


def test_wildcard_cors_is_rejected() -> None:
    try:
        Settings(cors_origins=["*"])
    except ValidationError:
        pass
    else:
        raise AssertionError("Wildcard CORS origin was accepted")


def test_application_import() -> None:
    app = create_app()

    assert app.title == "SMART TAJIR"


def test_app_error_shape() -> None:
    error = AppError(
        code="TEST_ERROR",
        message="Test failure",
        status_code=409,
        details={"field": "value"},
    )

    assert error.code == "TEST_ERROR"
    assert error.status_code == 409
