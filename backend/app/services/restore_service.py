import hashlib
import os
import sqlite3
from pathlib import Path

from app.core.errors import AppError
from app.core.rbac import Principal
from app.models import AuditEvent
from app.services.encryption_service import (
    EncryptionError,
    EncryptionService,
    PASSPHRASE_MAGIC,
    get_recovery_passphrase,
)
from app.models import Base


class RestoreService:
    def __init__(self, backup_dir: Path, key_file: Path, configured_key: str | None, db_session) -> None:
        self.backup_dir = backup_dir.expanduser().resolve()
        self.key_file = key_file.expanduser().resolve()
        self.configured_key = configured_key
        self.db = db_session

    def decrypt_and_verify(
        self,
        file_name: str,
        expected_sha256: str | None = None,
    ) -> tuple[Path, bytes]:
        source = self.backup_dir / file_name
        if source.parent != self.backup_dir:
            raise AppError("INVALID_BACKUP_PATH", "Invalid backup path", 400)
        if not source.is_file():
            raise AppError("BACKUP_NOT_FOUND", "Backup not found", 404)
        cipher_sha256 = hashlib.sha256(source.read_bytes()).hexdigest()
        if expected_sha256 is not None and cipher_sha256 != expected_sha256:
            raise AppError("BACKUP_INTEGRITY_FAILED", "Backup checksum mismatch", 400)
        try:
            data = source.read_bytes()
            encryption = EncryptionService.load_or_create(
                self.key_file,
                self.configured_key,
            )
            if data.startswith(PASSPHRASE_MAGIC):
                passphrase = get_recovery_passphrase()
                if passphrase is None:
                    raise EncryptionError(
                        "Recovery passphrase must be unlocked before restore"
                    )
                plaintext = encryption.decrypt_passphrase(data, passphrase)
            else:
                plaintext = encryption.decrypt(data)
        except EncryptionError as exc:
            raise AppError("BACKUP_AUTHENTICATION_FAILED", str(exc), 400) from exc

        temp = source.with_name(source.name + ".restore.db")
        temp.write_bytes(plaintext)
        os.chmod(temp, 0o600)
        try:
            connection = sqlite3.connect(str(temp), timeout=30)
            try:
                integrity = connection.execute("PRAGMA integrity_check").fetchall()
                if integrity != [("ok",)]:
                    raise AppError(
                        "BACKUP_INTEGRITY_FAILED",
                        "SQLite integrity check failed",
                        400,
                    )
                foreign_keys = connection.execute("PRAGMA foreign_key_check").fetchall()
                if foreign_keys:
                    raise AppError(
                        "BACKUP_FOREIGN_KEY_FAILED",
                        "SQLite foreign-key verification failed",
                        400,
                    )
                tables = set(
                    row[0]
                    for row in connection.execute(
                        "SELECT name FROM sqlite_master WHERE type='table'"
                    ).fetchall()
                )
                missing_tables = set(Base.metadata.tables) - tables
                if missing_tables:
                    raise AppError(
                        "BACKUP_SCHEMA_INCOMPATIBLE",
                        "Backup schema is missing required tables",
                        400,
                    )
            finally:
                connection.close()
        except Exception:
            temp.unlink(missing_ok=True)
            raise
        return temp, hashlib.sha256(source.read_bytes()).digest()

    def restore_to_separate_target(
        self,
        file_name: str,
        target: Path,
        principal: Principal,
        expected_sha256: str | None = None,
        allowed_parent: Path | None = None,
    ) -> Path:
        temp, _ = self.decrypt_and_verify(file_name, expected_sha256)
        target = target.expanduser().resolve()
        if allowed_parent is not None:
            allowed_parent = allowed_parent.expanduser().resolve()
            if target.parent != allowed_parent:
                temp.unlink(missing_ok=True)
                raise AppError(
                    "INVALID_RESTORE_TARGET",
                    "Separate restore target must remain in private application data",
                    400,
                )
        if target.exists():
            temp.unlink(missing_ok=True)
            raise AppError(
                "RESTORE_TARGET_EXISTS",
                "Restore target must not exist",
                409,
            )
        target.parent.mkdir(parents=True, exist_ok=True)
        source_connection = sqlite3.connect(str(temp), timeout=30)
        target_connection = sqlite3.connect(str(target), timeout=30)
        try:
            source_connection.backup(target_connection)
        finally:
            target_connection.close()
            source_connection.close()
            temp.unlink(missing_ok=True)
        self.db.add(
            AuditEvent(
                actor_user_id=principal.user.id,
                event_type="backup.restored_to_target",
                resource_type="backup",
                resource_id=target.name,
                details=f'{{"file_name":"{file_name}"}}',
            )
        )
        self.db.flush()
        return target

    def replace_production(
        self,
        file_name: str,
        production_target: Path,
        confirmation: str,
        principal: Principal,
        expected_sha256: str | None = None,
        expected_production_target: Path | None = None,
    ) -> Path:
        if "settings.manage" not in principal.permissions:
            raise AppError("FORBIDDEN", "Insufficient permission", 403)
        if confirmation != "OVERWRITE_PRODUCTION":
            raise AppError(
                "RESTORE_CONFIRMATION_REQUIRED",
                "Explicit production replacement confirmation is required",
                400,
            )

        temp, _ = self.decrypt_and_verify(file_name, expected_sha256)
        production_target = production_target.expanduser().resolve()
        if expected_production_target is not None:
            expected = expected_production_target.expanduser().resolve()
            if production_target != expected:
                temp.unlink(missing_ok=True)
                raise AppError(
                    "INVALID_RESTORE_TARGET",
                    "Production restore target does not match the live database",
                    400,
                )
        recovery = production_target.with_suffix(production_target.suffix + ".recovery")
        if production_target.exists():
            if recovery.exists():
                raise AppError(
                    "RECOVERY_COPY_EXISTS",
                    "Existing recovery copy must be preserved or removed manually",
                    409,
                )
            production_target.replace(recovery)

        source_connection = sqlite3.connect(str(temp), timeout=30)
        target_connection = sqlite3.connect(str(production_target), timeout=30)
        try:
            source_connection.backup(target_connection)
        except Exception:
            target_connection.close()
            source_connection.close()
            temp.unlink(missing_ok=True)
            if production_target.exists():
                production_target.unlink(missing_ok=True)
            if recovery.exists():
                recovery.replace(production_target)
            raise
        finally:
            target_connection.close()
            source_connection.close()
            temp.unlink(missing_ok=True)

        self.db.add(
            AuditEvent(
                actor_user_id=principal.user.id,
                event_type="backup.production_restored",
                resource_type="backup",
                resource_id=production_target.name,
                details=f'{{"file_name":"{file_name}"}}',
            )
        )
        self.db.flush()
        return production_target
