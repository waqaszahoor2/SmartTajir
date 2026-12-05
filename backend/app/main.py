from contextlib import asynccontextmanager
import asyncio
from typing import AsyncIterator

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.exceptions import RequestValidationError

from app.api.v1.health import router as health_router
from app.api.v1.database import router as database_router
from app.core.config import Settings
from app.core.errors import (
    AppError,
    app_error_handler,
    http_error_handler,
    unhandled_error_handler,
    validation_error_handler,
)
from app.core.logging import configure_logging
from app.db.database import Database
from app.db.dependencies import configure_database


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or Settings()
    configure_logging(settings)
    database = Database(settings)
    app_settings = settings

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        del app
        import logging

        database.initialize()
        configure_database(database)
        logging.getLogger(__name__).info("%s startup complete", settings.app_name)
        scheduled_task = None
        if settings.backup_interval_hours > 0:
            async def scheduled_backups() -> None:
                from app.services.backup_service import BackupService

                interval = settings.backup_interval_hours * 60 * 60
                while True:
                    await asyncio.sleep(interval)
                    try:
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
        try:
            yield
        finally:
            if scheduled_task is not None:
                scheduled_task.cancel()
                try:
                    await scheduled_task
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
    from app.api.v1.procurement import router as procurement_router
    app.include_router(procurement_router, prefix="/api/v1")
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
    return app


app = create_app()
