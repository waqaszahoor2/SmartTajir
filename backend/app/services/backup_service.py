import hashlib
import os
import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from uuid import uuid4


from app.core.config import Settings
from app.core.errors import AppError
from app.core.rbac import Principal
from app.db.database import Database
from app.models import AuditEvent, BackupMetadata, BackupQueue, BackupQueueStatus
from app.services.encryption_service import (
    EncryptionService,
    get_recovery_passphrase,
)
from app.services.retention_service import RetentionService


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


class BackupService:
    def __init__(
        self,
        database: Database,
        settings: Settings,
        db_session,
        principal: Principal | None,
    ) -> None:
        self.database = database
        self.settings = settings
        self.db = db_session
        self.principal = principal
        self.backup_dir = (
            settings.backup_dir
            if settings.backup_dir is not None
            else (
                settings.effective_database_path.parent / "backups"
            )
        ).expanduser().resolve()
        self.backup_dir.mkdir(mode=0o700, parents=True, exist_ok=True)
        self.key_file = (
            settings.backup_key_file
            if settings.backup_key_file is not None
            else settings.effective_database_path.parent / "backup.key"
        ).expanduser().resolve()

    def create_backup(self) -> BackupMetadata:
        if self.database.path == Path(":memory:"):
            raise AppError("BACKUP_UNAVAILABLE", "In-memory databases cannot be backed up", 409)

        timestamp = utc_now().strftime("%Y%m%dT%H%M%SZ")
        file_name = f"smart-tajir-{timestamp}-{uuid4().hex[:8]}.stajir"
        target = self.backup_dir / file_name
        temp_snapshot = target.with_suffix(".snapshot.db")
        temp_encrypted = target.with_suffix(".partial")

        try:
            source = sqlite3.connect(str(self.database.path), timeout=30)
            destination = sqlite3.connect(str(temp_snapshot), timeout=30)
            try:
                source.backup(destination)
                os.chmod(temp_snapshot, 0o600)
                integrity = destination.execute(
                    "PRAGMA integrity_check"
                ).fetchall()
                if integrity != [("ok",)]:
                    raise AppError(
                        "BACKUP_SNAPSHOT_FAILED",
                        "SQLite snapshot integrity check failed",
                        500,
                    )
            finally:
                destination.close()
                source.close()

            plaintext = temp_snapshot.read_bytes()
            passphrase = get_recovery_passphrase()
            if passphrase is not None:
                encryption = EncryptionService.load_or_create(
                    self.key_file,
                    self.settings.backup_master_key,
                )
                envelope = encryption.encrypt_passphrase(plaintext, passphrase)
                encryption_version = "aes-256-gcm-argon2id-v2"
            else:
                encryption = EncryptionService.load_or_create(
                    self.key_file,
                    self.settings.backup_master_key,
                )
                envelope = encryption.encrypt(plaintext)
                encryption_version = "aes-256-gcm-v1"
            temp_encrypted.write_bytes(envelope)
            os.chmod(temp_encrypted, 0o600)
            temp_encrypted.replace(target)
            os.chmod(target, 0o600)
        except Exception:
            temp_snapshot.unlink(missing_ok=True)
            temp_encrypted.unlink(missing_ok=True)
            target.unlink(missing_ok=True)
            raise
        finally:
            temp_snapshot.unlink(missing_ok=True)

        cipher_sha256 = hashlib.sha256(target.read_bytes()).hexdigest()
        metadata = BackupMetadata(
            file_name=file_name,
            checksum_sha256=cipher_sha256,
            encryption_algorithm=encryption_version,
            size_bytes=target.stat().st_size,
        )
        self.db.add(metadata)
        self.db.flush()
        queue = BackupQueue(
            backup_id=metadata.id,
            backup_metadata_id=metadata.id,
            local_file_path=str(target),
            file_name=file_name,
            checksum_sha256=cipher_sha256,
            file_size=target.stat().st_size,
            encryption_version=encryption_version,
            status=BackupQueueStatus.PENDING,
        )
        self.db.add(queue)
        self.db.add(
            AuditEvent(
                actor_user_id=self.principal.user.id if self.principal is not None else None,
                event_type="backup.created",
                resource_type="backup",
                resource_id=metadata.id,
                details=f'{{"file_name":"{file_name}"}}',
            )
        )
        self.db.flush()
        RetentionService(self.db, self.backup_dir).apply(
            self.settings.backup_retention_count
        )
        return metadata
