from contextlib import asynccontextmanager
import asyncio
from pathlib import Path
import sys
from typing import AsyncIterator

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy.exc import IntegrityError, OperationalError

from app.api.v1.health import router as health_router
from app.api.v1.database import router as database_router
from app.core.config import Settings
from app.core.errors import (
    AppError,
    app_error_handler,
    http_error_handler,
    integrity_error_handler,
    operational_error_handler,
    unhandled_error_handler,
    validation_error_handler,
)
from app.core.logging import configure_logging
from app.core.restore_guard import RestoreCoordinationMiddleware, RestoreCoordinator
from app.db.database import Database
from app.db.dependencies import configure_database


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or Settings()
    configure_logging(settings)
    database = Database(settings)
    restore_coordinator = RestoreCoordinator()
    app_settings = settings

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        del app
        import logging

        database.initialize()
        configure_database(database)
        logging.getLogger(__name__).info("%s startup complete", settings.app_name)
        scheduled_task = None
        drive_task = None
        if settings.backup_interval_hours > 0:
            async def scheduled_backups() -> None:
                from app.services.backup_service import BackupService

                interval = settings.backup_interval_hours * 60 * 60
                while True:
                    await asyncio.sleep(interval)
                    try:
                        async with restore_coordinator.request():
                            with database.transaction() as db_session:
                                BackupService(
                                    database,
                                    settings,
                                    db_session,
                                    None,
                                ).create_backup()
                    except Exception as exc:
                        logging.getLogger(__name__).error(
                            "Scheduled backup failed: %s",
                            exc,
                        )

            scheduled_task = asyncio.create_task(scheduled_backups())
        if settings.drive_auto_upload:
            async def upload_pending_backups() -> None:
                from datetime import datetime, timezone
                from sqlalchemy import select
                from app.models import AuditEvent, BackupMetadata
                from app.services.drive_service import DriveService

                interval = settings.drive_upload_interval_minutes * 60
                while True:
                    await asyncio.sleep(interval)
                    token_file = (
                        settings.drive_token_file
                        if settings.drive_token_file is not None
                        else settings.effective_database_path.parent / "google_drive_token.json"
                    )
                    backup_dir = (
                        settings.backup_dir
                        if settings.backup_dir is not None
                        else settings.effective_database_path.parent / "backups"
                    )
                    service = DriveService(
                        settings.drive_credentials_file,
                        token_file,
                        settings.drive_folder_id,
                        settings.drive_callback_url,
                        (
                            settings.drive_token_key_file
                            if settings.drive_token_key_file is not None
                            else settings.effective_database_path.parent / "google_drive_token.key"
                        ),
                    )
                    if not await service.is_online():
                        continue
                    try:
                        async with restore_coordinator.request():
                            with database.transaction() as db_session:
                                records = db_session.scalars(
                                    select(BackupMetadata).where(
                                        BackupMetadata.drive_file_id.is_(None)
                                    )
                                ).all()
                                for record in records:
                                    file_path = backup_dir / record.file_name
                                    if not file_path.is_file():
                                        continue
                                    try:
                                        uploaded = await service.upload_encrypted(file_path)
                                        record.drive_file_id = uploaded["id"]
                                        record.drive_uploaded_at = datetime.now(timezone.utc)
                                        db_session.add(
                                            AuditEvent(
                                                actor_user_id=None,
                                                event_type="backup.drive_uploaded",
                                                resource_type="backup",
                                                resource_id=record.id,
                                                details=f'{{"file_name":"{record.file_name}","drive_file_id":"{uploaded["id"]}"}}',
                                            )
                                        )
                                    except Exception as exc:
                                        logging.getLogger(__name__).warning(
                                            "Pending backup Drive upload failed: %s",
                                            exc,
                                        )
                    except Exception as exc:
                        logging.getLogger(__name__).warning(
                            "Drive upload loop failed: %s",
                            exc,
                        )

            drive_task = asyncio.create_task(upload_pending_backups())
        try:
            yield
        finally:
            if scheduled_task is not None:
                scheduled_task.cancel()
                try:
                    await scheduled_task
                except asyncio.CancelledError:
                    pass
            if drive_task is not None:
                drive_task.cancel()
                try:
                    await drive_task
                except asyncio.CancelledError:
                    pass
            database.dispose()
            logging.getLogger(__name__).info("%s shutdown complete", settings.app_name)

    app = FastAPI(
        title=settings.app_name,
        debug=settings.debug,
        lifespan=lifespan,
    )
    app.state.settings = app_settings
    app.state.restore_coordinator = restore_coordinator

    app.add_middleware(
        RestoreCoordinationMiddleware,
        coordinator=restore_coordinator,
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type", "X-CSRF-Token"],
    )
    app.add_exception_handler(AppError, app_error_handler)
    app.add_exception_handler(RequestValidationError, validation_error_handler)
    app.add_exception_handler(HTTPException, http_error_handler)
    app.add_exception_handler(IntegrityError, integrity_error_handler)
    app.add_exception_handler(OperationalError, operational_error_handler)
    app.add_exception_handler(Exception, unhandled_error_handler)
    app.include_router(health_router, prefix="/api/v1")
    app.include_router(database_router, prefix="/api/v1")
    from app.api.v1.auth import router as auth_router
    app.include_router(auth_router, prefix="/api/v1")
    from app.api.v1.catalog import router as catalog_router
    app.include_router(catalog_router, prefix="/api/v1")
    from app.api.v1.inventory import router as inventory_router
    app.include_router(inventory_router, prefix="/api/v1")
    from app.api.v1.pos import router as pos_router
    app.include_router(pos_router, prefix="/api/v1")
    from app.api.v1.customers import router as customers_router
    app.include_router(customers_router, prefix="/api/v1")
    from app.api.v1.expenses import router as expenses_router
    app.include_router(expenses_router, prefix="/api/v1")
    from app.api.v1.reports import router as reports_router
    app.include_router(reports_router, prefix="/api/v1")
    from app.api.v1.nlp import router as nlp_router
    app.include_router(nlp_router, prefix="/api/v1")
    from app.api.v1.backups import router as backups_router
    app.include_router(backups_router, prefix="/api/v1")
    from app.api.v1.settings import router as settings_router
    app.include_router(settings_router, prefix="/api/v1")
    bundle_root = getattr(sys, "_MEIPASS", None)
    project_root = Path(bundle_root) if bundle_root else Path(__file__).resolve().parents[2]
    frontend_build = project_root / "frontend" / "dist"
    frontend_assets = frontend_build / "assets"
    if frontend_assets.is_dir():
        app.mount(
            "/assets",
            StaticFiles(directory=frontend_assets),
            name="frontend-assets",
        )

    @app.get("/", include_in_schema=False)
    async def frontend_index() -> FileResponse:
        index_file = frontend_build / "index.html"
        if not index_file.is_file():
            raise HTTPException(
                status_code=503,
                detail="Frontend build is missing. Run npm run build in frontend/client.",
            )
        return FileResponse(index_file)

    return app


app = create_app()
