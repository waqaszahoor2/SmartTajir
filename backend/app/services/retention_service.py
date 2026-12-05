from pathlib import Path

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import BackupMetadata


class RetentionService:
    def __init__(self, db: Session, backup_dir: Path) -> None:
        self.db = db
        self.backup_dir = backup_dir

    def apply(self, retention_count: int) -> list[BackupMetadata]:
        records = self.db.scalars(
            select(BackupMetadata).order_by(
                BackupMetadata.created_at.desc(),
                BackupMetadata.id.desc(),
            )
        ).all()
        remove = list(records[retention_count:])
        for metadata in remove:
            (self.backup_dir / metadata.file_name).unlink(missing_ok=True)
            self.db.delete(metadata)
        self.db.flush()
        return remove
