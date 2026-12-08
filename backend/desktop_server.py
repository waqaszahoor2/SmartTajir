from pathlib import Path
import os
import secrets
import sys

from alembic import command
from alembic.config import Config
from fastapi import Header, HTTPException

from app.core.config import Settings


def resource_root() -> Path:
    bundle_root = getattr(sys, "_MEIPASS", None)
    if bundle_root is not None:
        return Path(bundle_root)
    return Path(__file__).resolve().parent


def upgrade_database(settings: Settings) -> None:
    settings.effective_database_path.parent.mkdir(
        mode=0o700, parents=True, exist_ok=True
    )
    root = resource_root()
    alembic_ini = root / "alembic.ini"
    migrations = root / "app" / "migrations"
    if not alembic_ini.is_file() or not migrations.is_dir():
        raise FileNotFoundError(
            "Bundled Alembic configuration or migrations are missing"
        )

    config = Config(str(alembic_ini))
    config.set_main_option("script_location", str(migrations))
    command.upgrade(config, "head")


def create_desktop_app(token: str):
    from app.main import app

    @app.get("/_desktop/health", include_in_schema=False)
    async def desktop_health(
        x_smart_tajir_instance: str | None = Header(default=None),
    ) -> dict[str, str]:
        if x_smart_tajir_instance is None or not secrets.compare_digest(
            x_smart_tajir_instance, token
        ):
            raise HTTPException(status_code=404, detail="Not found")
        return {"status": "ok"}

    return app


def main() -> None:
    settings = Settings()
    if settings.app_env != "production":
        raise RuntimeError("The desktop backend must run with APP_ENV=production")
    if settings.host != "127.0.0.1":
        raise RuntimeError("The desktop backend may only bind to 127.0.0.1")
    token = os.environ.get("SMART_TAJIR_DESKTOP_TOKEN")
    if not token:
        raise RuntimeError("SMART_TAJIR_DESKTOP_TOKEN must be provided")

    upgrade_database(settings)

    import uvicorn

    uvicorn.run(
        create_desktop_app(token),
        host=settings.host,
        port=settings.port,
        log_level=settings.log_level.lower(),
        loop="asyncio",
        http="h11",
        ws="none",
    )


if __name__ == "__main__":
    main()
