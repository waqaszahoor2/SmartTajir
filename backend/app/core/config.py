import os
import tempfile
from pathlib import Path
from typing import Literal

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="forbid",
        case_sensitive=False,
    )

    app_name: str = "SMART TAJIR"
    app_env: Literal["development", "test", "production"] = "development"
    debug: bool = False
    log_level: Literal["DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"] = "INFO"
    cors_origins: list[str] = Field(default_factory=lambda: ["http://localhost:5173"])
    host: str = "127.0.0.1"
    port: int = Field(default=8000, ge=1, le=65535)
    database_path: Path | None = None
    test_database_path: Path = Field(
        default_factory=lambda: Path(tempfile.gettempdir()) / "smart_tajir_test.db"
    )
    database_busy_timeout_ms: int = Field(default=5000, ge=100, le=120000)
    database_wal_enabled: bool = True
    session_ttl_hours: int = Field(default=12, ge=1, le=168)
    login_max_attempts: int = Field(default=5, ge=1, le=100)
    login_window_minutes: int = Field(default=15, ge=1, le=1440)
    backup_dir: Path | None = None
    backup_key_file: Path | None = None
    backup_master_key: str | None = None
    backup_retention_count: int = Field(default=10, ge=1, le=365)
    backup_interval_hours: int = Field(default=0, ge=0, le=24 * 30)
    drive_credentials_file: Path | None = None
    drive_token_file: Path | None = None
    drive_token_key_file: Path | None = None
    drive_folder_id: str | None = None
    drive_auto_upload: bool = False
    drive_upload_interval_minutes: int = Field(default=30, ge=5, le=1440)
    drive_callback_url: str = (
        "http://127.0.0.1:8000/api/v1/backups/drive/callback"
    )
    recovery_verifier_file: Path | None = None

    @property
    def effective_database_path(self) -> Path:
        if self.app_env == "test":
            return self.test_database_path
        if self.database_path is not None:
            return self.database_path.expanduser().resolve()

        local_app_data = os.environ.get("LOCALAPPDATA")
        base = (
            Path(local_app_data).expanduser()
            if local_app_data
            else Path.home() / ".local" / "share"
        )
        return (base / "SMART_TAJIR" / "smart_tajir.db").resolve()

    @field_validator("cors_origins")
    @classmethod
    def validate_origins(cls, origins: list[str]) -> list[str]:
        if not origins:
            raise ValueError("CORS_ORIGINS must contain at least one origin")
        for origin in origins:
            if origin == "*":
                raise ValueError(
                    "Wildcard CORS origin is not allowed with credentialed requests"
                )
            if origin != "*" and not origin.startswith(("http://", "https://")):
                raise ValueError("CORS origins must use http or https")
        return origins
