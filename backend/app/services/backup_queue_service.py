from datetime import datetime, timezone
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.models import (
    AuditEvent,
    BackupQueue,
    BackupQueueStatus,
)
from app.services.drive_service import DriveService


class BackupQueueService:
    def __init__(
        self,
        db: Session,
        settings: Settings,
    ) -> None:
        self.db = db
        self.settings = settings

    def get_status(self) -> list[BackupQueue]:
        return list(
            self.db.scalars(
                select(BackupQueue).order_by(BackupQueue.created_at.desc())
            )
        )

    def get_pending(self) -> list[BackupQueue]:
        return list(
            self.db.scalars(
                select(BackupQueue).where(
                    BackupQueue.status.in_((
                        BackupQueueStatus.PENDING,
                        BackupQueueStatus.RETRY_WAIT,
                        BackupQueueStatus.FAILED,
                    ))
                ).order_by(BackupQueue.created_at.asc())
            )
        )

    def retry(self, backup_id: str) -> BackupQueue:
        record = self.db.scalar(
            select(BackupQueue).where(BackupQueue.backup_id == backup_id)
        )
        if record is None:
            raise LookupError("Backup queue record not found")
        if record.status == BackupQueueStatus.UPLOADED:
            return record
        record.status = BackupQueueStatus.PENDING
        record.last_error = None
        record.retry_count += 1
        record.last_attempt_at = datetime.now(timezone.utc)
        self.db.flush()
        return record

    async def process_pending(self) -> list[str]:
        token_file = (
            self.settings.drive_token_file
            if self.settings.drive_token_file is not None
            else self.settings.effective_database_path.parent
            / "google_drive_token.json"
        )
        service = DriveService(
            self.settings.drive_credentials_file,
            token_file,
            self.settings.drive_folder_id,
            self.settings.drive_callback_url,
        )
        if not await service.is_online():
            return []

        processed: list[str] = []
        for record in self.get_pending():
            if record.status == BackupQueueStatus.UPLOADED:
                continue
            record.status = BackupQueueStatus.UPLOADING
            record.last_attempt_at = datetime.now(timezone.utc)
            self.db.flush()
            file_path = Path(record.local_file_path)
            if not file_path.is_file():
                record.status = BackupQueueStatus.FAILED
                record.last_error = "Local encrypted backup file is missing"
                record.retry_count += 1
                self.db.flush()
                continue
            try:
                upload = await service.upload_encrypted(
                    file_path,
                    backup_id=record.backup_id,
                )
                record.status = BackupQueueStatus.UPLOADED
                record.drive_file_id = upload["id"]
                record.uploaded_at = datetime.now(timezone.utc)
                record.last_error = None
                record.last_attempt_at = datetime.now(timezone.utc)
                if record.backup_metadata_id:
                    from app.models import BackupMetadata
                    metadata = self.db.get(
                        BackupMetadata,
                        record.backup_metadata_id,
                    )
                    if metadata is not None:
                        metadata.drive_file_id = upload["id"]
                        metadata.drive_uploaded_at = datetime.now(timezone.utc)
                self.db.add(
                    AuditEvent(
                        actor_user_id=None,
                        event_type="backup.drive_uploaded",
                        resource_type="backup",
                        resource_id=record.backup_id,
                        details=f'{{"file_name":"{record.file_name}","drive_file_id":"{upload["id"]}"}}',
                    )
                )
                processed.append(record.backup_id)
                self.db.flush()
            except Exception as exc:
                record.retry_count += 1
                record.status = BackupQueueStatus.RETRY_WAIT
                record.last_error = str(exc)[:1024]
                record.last_attempt_at = datetime.now(timezone.utc)
                delay = min(
                    3600,
                    30 * (2 ** min(record.retry_count - 1, 6)),
                )
                record.last_attempt_at = datetime.now(timezone.utc)
                record.last_error = f"Retry in {delay}s: {record.last_error}"
                self.db.flush()
        return processed
