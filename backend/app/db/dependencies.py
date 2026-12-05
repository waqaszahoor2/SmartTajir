from collections.abc import Iterator

from sqlalchemy.orm import Session

from app.db.database import Database

_database: Database | None = None


def configure_database(database: Database) -> None:
    global _database
    _database = database


def get_database() -> Database:
    if _database is None:
        raise RuntimeError("Database has not been initialized")
    return _database


def get_db_session() -> Iterator[Session]:
    database = get_database()
    with database.transaction() as session:
        yield session
