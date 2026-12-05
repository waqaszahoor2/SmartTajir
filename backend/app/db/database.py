import os
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any

from sqlalchemy import Engine, event, text
from sqlalchemy.engine import make_url
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import NullPool
from sqlalchemy import create_engine

from app.core.config import Settings


class DatabaseUnavailableError(RuntimeError):
    pass


class Database:
    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.path = settings.effective_database_path
        self.engine = self._create_engine()
        self._instance_lock_file = None
        self.sessions = sessionmaker(
            bind=self.engine,
            autocommit=False,
            autoflush=False,
            expire_on_commit=False,
        )

    def _create_engine(self) -> Engine:
        if self.settings.app_env != "test":
            self.path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)

        url = make_url(f"sqlite:///{self.path}")
        return create_engine(
            url,
            connect_args={
                "check_same_thread": False,
                "timeout": self.settings.database_busy_timeout_ms / 1000,
            },
            poolclass=NullPool,
            pool_pre_ping=True,
        )

    def configure_connection(self, dbapi_connection: Any, _record: object) -> None:
        cursor = dbapi_connection.cursor()
        try:
            cursor.execute("PRAGMA foreign_keys=ON")
            cursor.execute(
                f"PRAGMA busy_timeout={self.settings.database_busy_timeout_ms}"
            )
            if (
                self.settings.database_wal_enabled
                and self.settings.app_env != "test"
                and self.path != Path(":memory:")
            ):
                cursor.execute("PRAGMA journal_mode=WAL")
        finally:
            cursor.close()

    def bind(self) -> None:
        event.listen(self.engine, "connect", self.configure_connection)

    def initialize(self) -> None:
        self._acquire_instance_lock()
        self.bind()
        try:
            with self.engine.connect() as connection:
                connection.execute(text("SELECT 1"))
        except SQLAlchemyError as exc:
            self._release_instance_lock()
            raise DatabaseUnavailableError(
                f"Could not initialize SQLite database: {exc}"
            ) from exc

    def dispose(self, release_instance_lock: bool = True) -> None:
        self.engine.dispose()
        if release_instance_lock:
            self._release_instance_lock()

    def _acquire_instance_lock(self) -> None:
        if self.settings.app_env == "test" or self._instance_lock_file is not None:
            return

        lock_path = self.path.with_suffix(self.path.suffix + ".app.lock")
        lock_file = lock_path.open("a+b")
        try:
            if lock_file.seek(0, os.SEEK_END) == 0:
                lock_file.write(b"\0")
                lock_file.flush()
            lock_file.seek(0)
            if os.name == "nt":
                import msvcrt

                msvcrt.locking(lock_file.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl

                fcntl.flock(lock_file.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError as exc:
            lock_file.close()
            raise DatabaseUnavailableError(
                "Another backend process is already using this SQLite database"
            ) from exc
        self._instance_lock_file = lock_file

    def _release_instance_lock(self) -> None:
        lock_file = self._instance_lock_file
        if lock_file is None:
            return
        if os.name == "nt":
            import msvcrt

            lock_file.seek(0)
            msvcrt.locking(lock_file.fileno(), msvcrt.LK_UNLCK, 1)
        else:
            import fcntl

            fcntl.flock(lock_file.fileno(), fcntl.LOCK_UN)
        lock_file.close()
        self._instance_lock_file = None

    def session(self) -> Session:
        return self.sessions()

    @contextmanager
    def transaction(self) -> Iterator[Session]:
        session = self.session()
        try:
            yield session
            session.commit()
        except Exception:
            session.rollback()
            raise
        finally:
            session.close()

    def get_session(self) -> Iterator[Session]:
        with self.transaction() as session:
            yield session

    def health(self) -> dict[str, str]:
        try:
            with self.engine.connect() as connection:
                connection.execute(text("SELECT 1"))
                foreign_keys = connection.execute(
                    text("PRAGMA foreign_keys")
                ).scalar_one()
                journal_mode = connection.execute(
                    text("PRAGMA journal_mode")
                ).scalar_one()
            return {
                "status": "ok",
                "foreign_keys": "enabled" if foreign_keys == 1 else "disabled",
                "journal_mode": str(journal_mode),
            }
        except SQLAlchemyError as exc:
            raise DatabaseUnavailableError("SQLite health check failed") from exc
